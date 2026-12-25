import type { CounterPin, OperatorAnchorProfile, ScoutAnalysisResult, Side, StageShiftResult } from "@/domain/types";
import { SOURCE_LABELS, type LoadedSeries, type SeriesCatalogEntry } from "@/domain/seriesSources";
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
  targetSeriesId?: string;
  targetAnchorId?: string;
  targetZone?: string;
  targetSide?: Side;
  /** The call tells the coach to smoke targetAnchorId, so the map view should place that smoke. */
  placeSmoke?: boolean;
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
 * Simulated profiles are only ever paired with each other, so invented and real teams never share a
 * plan. Cloud9 comes first when scouting an opponent.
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

  return [...sameMap].sort((a, b) => {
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

function deploySecForAnchor(anchor: OperatorAnchorProfile): number | null {
  const base =
    typeof anchor.p25PeekSec === "number" && Number.isFinite(anchor.p25PeekSec)
      ? anchor.p25PeekSec
      : anchor.medianPeekSec;
  return typeof base === "number" && Number.isFinite(base)
    ? Math.max(2, Math.round(base) - 3)
    : null;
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
  oppTeam: string,
  oppSeriesId: string
): MatchPrepCall[] {
  const calls: MatchPrepCall[] = [];
  const topAnchor = selectTakeawayAnchor(oppDef.operatorProfile.anchors);

  if (topAnchor && oppDef.operatorProfile.totalDuels >= 2) {
    const wins = anchorWinCount(topAnchor);
    const targetSec = deploySecForAnchor(topAnchor);
    const smokeNote =
      counterSim.pins.length > 0 && counterSim.totalCorridorOccludedPct > 0
        ? ` Your current pin covers ${counterSim.totalCorridorOccludedPct}% of their Operator corridors.`
        : "";
    const timingTitle = targetSec !== null ? ` before ${formatRoundClock(targetSec)}` : "";
    calls.push({
      tag: "OP DENIAL",
      title: `Smoke ${topAnchor.zone}${timingTitle}`,
      detail: `${oppTeam} holds ${topAnchor.zone} with ${topAnchor.primaryPlayer} (${topAnchor.agents.join("/")}) winning ${wins} of ${topAnchor.duelCount} Op duels (${topAnchor.firstKillWinPct}%).${smokeNote}`,
      evidence: `${topAnchor.duelCount}/${oppDef.operatorProfile.totalDuels} Op duels`,
      ...(targetSec !== null ? { timing: `T+${targetSec}s (${formatRoundClock(targetSec)})` } : {}),
      targetSeriesId: oppSeriesId,
      targetAnchorId: topAnchor.id,
      targetZone: topAnchor.zone,
      targetSide: "defense",
      placeSmoke: true,
    });
  }

  const persistent =
    oppDefShift.status === "compared" ? oppDefShift.persistentSetups[0] : undefined;
  if (oppDefShift.status === "compared" && persistent) {
    calls.push({
      tag: "ANTI-STRAT",
      title: `Punish recurring ${persistent.zone} setup`,
      detail: `${persistent.toLabel} repeated across ${oppDefShift.fromEvent} (${persistent.fromRoundCount}/${oppDefShift.fromRounds} rds) and ${oppDefShift.toEvent} (${persistent.toRoundCount}/${oppDefShift.toRounds} rds). Bait early before committing site execute.`,
      evidence: `${persistent.fromFrequencyPct}% to ${persistent.toFrequencyPct}% across stages`,
      targetSeriesId: oppSeriesId,
      targetZone: persistent.zone,
      targetSide: "defense",
    });
  } else if (oppDef.signatureSetups[0]) {
    const setup = oppDef.signatureSetups[0]!;
    calls.push({
      tag: "ANTI-STRAT",
      title: `Counter ${setup.label}`,
      detail: `${oppTeam} runs this defense setup in ${setup.frequencyPct}% of rounds (${setup.winRatePct}% opp WR) around ${formatRoundClock(setup.medianTimestampSec)}.`,
      evidence: `${setup.roundCount}/${oppDef.matchedRounds} def rds`,
      timing: `T+${setup.medianTimestampSec}s (${formatRoundClock(setup.medianTimestampSec)})`,
      targetSeriesId: oppSeriesId,
      targetZone: setup.zone,
      targetSide: "defense",
    });
  }

  const secondaryHotspot = oppDef.heatmap.hotspots.find(
    (h) => !topAnchor || h.nearestCallout !== topAnchor.zone
  ) ?? oppDef.heatmap.hotspots[0];
  if (secondaryHotspot) {
    calls.push({
      tag: "MAP CONTROL",
      title: `Probe opposite lane of ${secondaryHotspot.nearestCallout}`,
      detail: `High utility concentration in this slice: ${oppTeam} cast ${secondaryHotspot.eventCount} of ${oppDef.heatmap.sampleCount} abilities near ${secondaryHotspot.nearestCallout} across ${oppDef.matchedRounds} defense rounds.`,
      evidence: `${secondaryHotspot.eventCount}/${oppDef.heatmap.sampleCount} casts`,
      targetSeriesId: oppSeriesId,
      targetZone: secondaryHotspot.nearestCallout,
      targetSide: "defense",
    });
  }

  return calls.slice(0, 3);
}

function buildDefenseCalls(
  ourDef: ScoutAnalysisResult,
  oppAtk: ScoutAnalysisResult,
  ourTeam: string,
  oppTeam: string,
  ourSeriesId: string,
  oppSeriesId: string
): MatchPrepCall[] {
  const calls: MatchPrepCall[] = [];
  const ourAnchor = selectTakeawayAnchor(ourDef.operatorProfile.anchors);

  if (ourAnchor && ourDef.operatorProfile.totalDuels >= 2) {
    const wins = anchorWinCount(ourAnchor);
    const targetSec = deploySecForAnchor(ourAnchor);
    const smokeExpectation =
      targetSec !== null
        ? `Expect early smoke denial around ${formatRoundClock(targetSec)}; pair an off-angle or trade flash.`
        : "Pair an off-angle or trade flash for early contact.";
    calls.push({
      tag: "SELF-SCOUT",
      title: `Protect ${ourAnchor.primaryPlayer} at ${ourAnchor.zone}`,
      detail: `${ourTeam}'s most scoutable Operator hold is ${ourAnchor.zone} (${wins}/${ourAnchor.duelCount} Op duels won). ${smokeExpectation}`,
      evidence: `${ourAnchor.duelCount}/${ourDef.operatorProfile.totalDuels} Op duels`,
      ...(targetSec !== null ? { timing: `T+${targetSec}s (${formatRoundClock(targetSec)})` } : {}),
      targetSeriesId: ourSeriesId,
      targetAnchorId: ourAnchor.id,
      targetZone: ourAnchor.zone,
      targetSide: "defense",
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
      targetSeriesId: oppSeriesId,
      targetZone: oppSetup.zone,
      targetSide: "attack",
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
      targetSeriesId: oppSeriesId,
      targetZone: hs.nearestCallout,
      targetSide: "attack",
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
        targetSeriesId: oppSeriesId,
        targetSide: "attack",
      });
    } else {
      calls.push({
        tag: "ECON CALL (LOW N)",
        title: `Expect rifle executes from ${oppTeam}`,
        detail: `${oppTeam} rarely holds an attack Operator (${oppAtk.operatorProfile.opBuyRounds}/${oppAtk.operatorProfile.totalRounds} rds, low sample): prioritize anti-rifle crossfires and trade setups over Operator jump-peeks.`,
        evidence: `${oppAtk.operatorProfile.opBuyRounds}/${oppAtk.operatorProfile.totalRounds} atk rds · low n`,
        targetSeriesId: oppSeriesId,
        targetSide: "attack",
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

  const attackCalls = buildAttackCalls(
    oppDef,
    oppDefShift,
    counterSim,
    oppTeam,
    oppBundle.entry.seriesId
  );
  const defenseCalls = buildDefenseCalls(
    ourDef,
    oppAtk,
    ourTeam,
    oppTeam,
    ourBundle.entry.seriesId,
    oppBundle.entry.seriesId
  );

  const sourceSummary = [ourBundle.entry, oppBundle.entry]
    .map((entry) => `${entry.teamName}: ${SOURCE_LABELS[entry.source]}`)
    .join(" | ");
  const callCount = (calls: MatchPrepCall[]) => `${calls.length} ${calls.length === 1 ? "call" : "calls"}`;

  const discordLines: string[] = [
    `**${matchupTitle}**`,
    `Samples: ${sampleSummary}`,
    `Source: ${sourceSummary}`,
    "",
    `**Attack Plan (${callCount(attackCalls)})**`,
    ...attackCalls.map(
      (c, i) => `${i + 1}. [${c.tag}] ${c.title} (${c.evidence})`
    ),
    "",
    `**Defense Plan (${callCount(defenseCalls)})**`,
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
    `- **Source:** ${sourceSummary}`,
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
