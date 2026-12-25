import type { CounterPin, OperatorAnchorProfile, ScoutAnalysisResult, StageShiftResult } from "@/domain/types";
import type { LoadedSeries, SeriesCatalogEntry } from "@/domain/seriesSources";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { computeStageShift } from "@/domain/engines/periodDrift";
import {
  REPORT_THRESHOLDS,
  formatRoundClock,
  selectTakeawayAnchor,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import { casterPinnedAbilitiesIn } from "@/domain/abilityLanding";

export interface MatchPrepCall {
  tag: string;
  title: string;
  detail: string;
  evidence: string;
  timing?: string;
}

export interface MatchPrepGamePlan {
  generatedAt: string;
  matchupTitle: string;
  ourTeam: string;
  opponentTeam: string;
  mapId: string;
  mapName: string;
  sampleSummary: string;
  attackCalls: MatchPrepCall[];
  defenseCalls: MatchPrepCall[];
  warnings: string[];
  discordSummary: string;
  markdown: string;
}

const MAX_DISCORD_CHARS = 1800;

/**
 * Finds other same-map catalog entries suitable for head-to-head match preparation.
 * Prefers same data source tier (real GRID/aggregate vs simulated) and puts Cloud9 first
 * when scouting an opponent.
 */
export function findMatchupCandidates(
  catalog: SeriesCatalogEntry[],
  activeEntry: SeriesCatalogEntry
): SeriesCatalogEntry[] {
  const sameMap = catalog.filter(
    (entry) =>
      entry.seriesId !== activeEntry.seriesId &&
      entry.mapId === activeEntry.mapId &&
      (activeEntry.source === "simulated"
        ? entry.source === "simulated"
        : entry.source !== "simulated")
  );
  const pool =
    sameMap.length > 0
      ? sameMap
      : catalog.filter(
          (entry) =>
            entry.seriesId !== activeEntry.seriesId && entry.mapId === activeEntry.mapId
        );

  return [...pool].sort((a, b) => {
    const aC9 = a.focus === "cloud9" ? 0 : 1;
    const bC9 = b.focus === "cloud9" ? 0 : 1;
    if (activeEntry.focus !== "cloud9" && aC9 !== bC9) return aC9 - bC9;
    const aSameCircuit = a.circuit === activeEntry.circuit ? 0 : 1;
    const bSameCircuit = b.circuit === activeEntry.circuit ? 0 : 1;
    if (aSameCircuit !== bSameCircuit) return aSameCircuit - bSameCircuit;
    return b.rounds - a.rounds || a.teamName.localeCompare(b.teamName);
  });
}

function anchorWinCount(anchor: OperatorAnchorProfile): number {
  return Math.max(
    0,
    Math.min(anchor.duelCount, Math.round((anchor.firstKillWinPct / 100) * anchor.duelCount))
  );
}

function deploySecForAnchor(anchor: OperatorAnchorProfile): number {
  const base =
    typeof anchor.p25PeekSec === "number" && Number.isFinite(anchor.p25PeekSec)
      ? anchor.p25PeekSec
      : anchor.medianPeekSec;
  return Math.max(2, Math.round(base) - 3);
}

function formatTrigger(analysis: ScoutAnalysisResult): string {
  const bucket = analysis.operatorProfile.economyCurve.find(
    (b) => b.minCredits === analysis.operatorProfile.buyTriggerCredits && b.opRounds > 0
  );
  if (!bucket) return `${analysis.operatorProfile.buyTriggerCredits.toLocaleString("en-US")}+ credits`;
  return `${bucket.label} cr (${bucket.buyRatePct}%, ${bucket.opRounds}/${bucket.totalRounds} rds)`;
}

function buildAttackCalls(
  oppDef: ScoutAnalysisResult,
  oppDefShift: StageShiftResult,
  counterSim: ReturnType<typeof simulateCounterStrats>,
  oppTeam: string
): MatchPrepCall[] {
  const calls: MatchPrepCall[] = [];
  const topAnchor = selectTakeawayAnchor(oppDef.operatorProfile.anchors);

  if (topAnchor && oppDef.operatorProfile.totalDuels >= 2) {
    const wins = anchorWinCount(topAnchor);
    const targetSec = deploySecForAnchor(topAnchor);
    const smokeNote =
      counterSim.pins.length > 0 && counterSim.totalCorridorOccludedPct > 0
        ? ` Active pin smokes ${counterSim.totalCorridorOccludedPct}% of weighted corridors.`
        : "";
    calls.push({
      tag: "OP DENIAL",
      title: `Smoke ${topAnchor.zone} before ${formatRoundClock(targetSec)}`,
      detail: `${oppTeam} holds ${topAnchor.zone} with ${topAnchor.primaryPlayer} (${topAnchor.agents.join("/")}) winning ${wins} of ${topAnchor.duelCount} Op duels (${topAnchor.firstKillWinPct}%).${smokeNote}`,
      evidence: `${topAnchor.duelCount}/${oppDef.operatorProfile.totalDuels} Op duels`,
      timing: `T+${targetSec}s (${formatRoundClock(targetSec)})`,
    });
  }

  const persistent =
    oppDefShift.status === "compared" ? oppDefShift.persistentSetups[0] : undefined;
  if (oppDefShift.status === "compared" && persistent) {
    calls.push({
      tag: "ANTI-STRAT",
      title: `Punish recurring ${persistent.zone} setup`,
      detail: `${persistent.toLabel} repeated across ${oppDefShift.fromEvent} (${persistent.fromRoundCount}/${oppDefShift.fromRounds} rds) and ${oppDefShift.toEvent} (${persistent.toRoundCount}/${oppDefShift.toRounds} rds). Bait early before committing site execute.`,
      evidence: `${persistent.fromFrequencyPct}% -> ${persistent.toFrequencyPct}% across stages`,
    });
  } else if (oppDef.signatureSetups[0]) {
    const setup = oppDef.signatureSetups[0]!;
    calls.push({
      tag: "ANTI-STRAT",
      title: `Counter ${setup.label}`,
      detail: `${oppTeam} runs this defense setup in ${setup.frequencyPct}% of rounds (${setup.winRatePct}% opp WR) around ${formatRoundClock(setup.medianTimestampSec)}.`,
      evidence: `${setup.roundCount}/${oppDef.matchedRounds} def rds`,
      timing: `T+${setup.medianTimestampSec}s (${formatRoundClock(setup.medianTimestampSec)})`,
    });
  }

  const secondaryHotspot = oppDef.heatmap.hotspots.find(
    (h) => !topAnchor || h.nearestCallout !== topAnchor.zone
  ) ?? oppDef.heatmap.hotspots[0];
  if (secondaryHotspot) {
    calls.push({
      tag: "MAP CONTROL",
      title: `Probe opposite lane of ${secondaryHotspot.nearestCallout}`,
      detail: `${oppTeam} concentrates the highest utility activity near ${secondaryHotspot.nearestCallout} (${secondaryHotspot.eventCount} of ${oppDef.heatmap.sampleCount} casts). Conditioning early fakes pulls support off the main site.`,
      evidence: `${secondaryHotspot.eventCount}/${oppDef.heatmap.sampleCount} casts`,
    });
  }

  return calls.slice(0, 3);
}

function buildDefenseCalls(
  ourDef: ScoutAnalysisResult,
  oppAtk: ScoutAnalysisResult,
  ourTeam: string,
  oppTeam: string
): MatchPrepCall[] {
  const calls: MatchPrepCall[] = [];
  const ourAnchor = selectTakeawayAnchor(ourDef.operatorProfile.anchors);

  if (ourAnchor && ourDef.operatorProfile.totalDuels >= 2) {
    const wins = anchorWinCount(ourAnchor);
    calls.push({
      tag: "SELF-SCOUT",
      title: `Protect ${ourAnchor.primaryPlayer} at ${ourAnchor.zone}`,
      detail: `${ourTeam}'s most scoutable Operator hold is ${ourAnchor.zone} (${wins}/${ourAnchor.duelCount} Op duels won). Expect early smoke denial around ${formatRoundClock(deploySecForAnchor(ourAnchor))}; pair an off-angle or trade flash.`,
      evidence: `${ourAnchor.duelCount}/${ourDef.operatorProfile.totalDuels} Op duels`,
      timing: `T+${deploySecForAnchor(ourAnchor)}s (${formatRoundClock(deploySecForAnchor(ourAnchor))})`,
    });
  }

  const oppSetup = oppAtk.signatureSetups.find(
    (s) =>
      !/spawn/i.test(s.zone) &&
      casterPinnedAbilitiesIn(s.abilities).length < s.abilities.length
  );
  if (oppSetup) {
    calls.push({
      tag: "STOP EXEC",
      title: `Disrupt ${oppTeam}'s ${oppSetup.zone} entry`,
      detail: `On attack, ${oppTeam} repeats ${oppSetup.label} around ${formatRoundClock(oppSetup.medianTimestampSec)} (${oppSetup.winRatePct}% opp WR). Hold counter-utility for that window.`,
      evidence: `${oppSetup.roundCount}/${oppAtk.matchedRounds} atk rds`,
      timing: `T+${oppSetup.medianTimestampSec}s (${formatRoundClock(oppSetup.medianTimestampSec)})`,
    });
  } else if (oppAtk.heatmap.hotspots.length > 0) {
    const hs =
      oppAtk.heatmap.hotspots.find((h) => !/spawn/i.test(h.nearestCallout)) ??
      oppAtk.heatmap.hotspots[0]!;
    calls.push({
      tag: "STOP EXEC",
      title: `Anchor heavy lane: ${hs.nearestCallout}`,
      detail: `${oppTeam}'s attack utility peaks at ${hs.nearestCallout} (${hs.eventCount} of ${oppAtk.heatmap.sampleCount} casts). Keep early info or stall ready.`,
      evidence: `${hs.eventCount}/${oppAtk.heatmap.sampleCount} casts`,
    });
  }

  if (oppAtk.operatorProfile.totalRounds > 0) {
    if (oppAtk.operatorProfile.opBuyRounds >= 5) {
      const triggerText = formatTrigger(oppAtk);
      calls.push({
        tag: "ECON CALL",
        title: `Track ${oppTeam} Operator rounds`,
        detail: `${oppTeam} holds an attack Operator in ${oppAtk.operatorProfile.opBuyRatePct}% of rounds (${oppAtk.operatorProfile.opBuyRounds}/${oppAtk.operatorProfile.totalRounds} rds), spiking at ${triggerText}. Call jump-peeks and double-swings on full buys.`,
        evidence: `${oppAtk.operatorProfile.opBuyRounds}/${oppAtk.operatorProfile.totalRounds} atk rds`,
      });
    } else {
      calls.push({
        tag: "ECON CALL (LOW N)",
        title: `Expect rifle executes from ${oppTeam}`,
        detail: `${oppTeam} rarely holds an attack Operator (${oppAtk.operatorProfile.opBuyRounds}/${oppAtk.operatorProfile.totalRounds} rds, low sample): prioritize anti-rifle crossfires and trade setups over Operator jump-peeks.`,
        evidence: `${oppAtk.operatorProfile.opBuyRounds}/${oppAtk.operatorProfile.totalRounds} atk rds · low n`,
      });
    }
  }

  return calls.slice(0, 3);
}

/**
 * Generates a head-to-head 1-page Match Prep Game Plan combining both teams'
 * tactical tendencies on the same map, ready to copy to Discord or print as PDF.
 */
export function buildMatchPrepPlan(
  ourBundle: LoadedSeries,
  oppBundle: LoadedSeries,
  pins: CounterPin[] = [],
  shareUrl?: string
): MatchPrepGamePlan {
  const ourDef = analyzeLoadedSeries(
    ourBundle,
    { ...DEFAULT_SCOUT_FILTER, side: "defense", economy: "all" },
    []
  );
  const oppDef = analyzeLoadedSeries(
    oppBundle,
    { ...DEFAULT_SCOUT_FILTER, side: "defense", economy: "all" },
    pins
  );
  const oppAtk = analyzeLoadedSeries(
    oppBundle,
    { ...DEFAULT_SCOUT_FILTER, side: "attack", economy: "all" },
    []
  );
  const oppDefShift = computeStageShift(oppBundle, "defense");
  const counterSim = simulateCounterStrats(
    oppDef.operatorProfile.anchors,
    oppBundle.blueprint.wallSegments,
    pins
  );

  const ourTeam = ourBundle.entry.teamName;
  const oppTeam = oppBundle.entry.teamName;
  const mapName = ourBundle.blueprint.name;
  const matchupTitle = `Match Prep: ${ourTeam} vs ${oppTeam} on ${mapName}`;
  const sampleSummary = `${ourTeam}: ${ourDef.matchedRounds} def rds | ${oppTeam}: ${oppDef.matchedRounds} def rds, ${oppAtk.matchedRounds} atk rds`;

  const warnings: string[] = [];
  if (oppDef.matchedRounds < REPORT_THRESHOLDS.smallSampleRounds) {
    warnings.push(`${oppTeam} defense slice is small (${oppDef.matchedRounds} rds). Treat calls as directional.`);
  }
  if (oppAtk.matchedRounds < REPORT_THRESHOLDS.smallSampleRounds) {
    warnings.push(`${oppTeam} attack slice is small (${oppAtk.matchedRounds} rds). Treat calls as directional.`);
  }
  if (ourDef.matchedRounds < REPORT_THRESHOLDS.smallSampleRounds) {
    warnings.push(`${ourTeam} defense slice is small (${ourDef.matchedRounds} rds). Self-scout notes are directional.`);
  }
  if (oppDef.operatorProfile.totalDuels < REPORT_THRESHOLDS.lowDuels) {
    warnings.push(`${oppTeam} defense has only ${oppDef.operatorProfile.totalDuels} Op duels.`);
  }

  const attackCalls = buildAttackCalls(oppDef, oppDefShift, counterSim, oppTeam);
  const defenseCalls = buildDefenseCalls(ourDef, oppAtk, ourTeam, oppTeam);

  const discordLines: string[] = [
    `**${matchupTitle}**`,
    `Samples: ${sampleSummary}`,
    "",
    "**Attack Plan (3 calls)**",
    ...attackCalls.map(
      (c, i) => `${i + 1}. [${c.tag}] ${c.title} (${c.evidence})`
    ),
    "",
    "**Defense Plan (3 calls)**",
    ...defenseCalls.map(
      (c, i) => `${i + 1}. [${c.tag}] ${c.title} (${c.evidence})`
    ),
  ];
  if (warnings.length > 0) {
    discordLines.push("", `Note: ${warnings[0]}`);
  }
  if (shareUrl) {
    discordLines.push("", `Board link: ${shareUrl}`);
  }
  let discordSummary = discordLines.join("\n");
  if (discordSummary.length > MAX_DISCORD_CHARS) {
    discordSummary = `${discordSummary.slice(0, MAX_DISCORD_CHARS - 3)}...`;
  }

  const markdownLines: string[] = [
    `# ${matchupTitle}`,
    "",
    `- **Samples:** ${sampleSummary}`,
    `- **Source:** ${ourBundle.entry.source === "simulated" ? "SIMULATED demo" : "GRID team aggregates (non-reconstructable)"}`,
    "",
  ];
  for (const w of warnings) {
    markdownLines.push(`> Caution: ${w}`, "");
  }
  markdownLines.push("## Attack Plan (vs opponent defense)", "");
  for (const c of attackCalls) {
    markdownLines.push(`- **${c.tag}: ${c.title}** (${c.evidence}) - ${c.detail}`);
  }
  markdownLines.push("", "## Defense Plan (protect & counter)", "");
  for (const c of defenseCalls) {
    markdownLines.push(`- **${c.tag}: ${c.title}** (${c.evidence}) - ${c.detail}`);
  }
  if (shareUrl) {
    markdownLines.push("", `Shareable board: ${shareUrl}`);
  }

  return {
    generatedAt: new Date().toISOString(),
    matchupTitle,
    ourTeam,
    opponentTeam: oppTeam,
    mapId: ourBundle.entry.mapId,
    mapName,
    sampleSummary,
    attackCalls,
    defenseCalls,
    warnings,
    discordSummary,
    markdown: markdownLines.join("\n"),
  };
}
