import type { OperatorAnchorProfile, ScoutAnalysisResult, Side, StageShiftResult, Vec2 } from "@/domain/types";
import { countNoun } from "@/domain/countNoun";
import { SOURCE_LABELS, type LoadedSeries, type SeriesCatalogEntry } from "@/domain/seriesSources";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { computeStageShift, SETUP_CLUSTER_MAX_DIST } from "@/domain/engines/periodDrift";
import {
  REPORT_THRESHOLDS,
  clockPhrase,
  describeClock,
  isAfterTimer,
  holdStance,
  opponentAnchorAdvice,
  selectTakeawayAnchor,
  selfScoutAnchorAdvice,
} from "@/domain/engines/counterStrat";
import { summarizeOperatorEconomy } from "@/domain/engines/operatorProfiler";
import { describeStageCount, setupUsePhrase } from "@/domain/engines/setupCluster";
import { isStartArea } from "@/domain/maps/siteLetters";
import { casterPinnedAbilitiesIn } from "@/domain/abilityLanding";

export interface MatchPrepCall {
  tag: string;
  title: string;
  detail: string;
  evidence: string;
  timing?: string;
  /** Profile the call can be shown on. A call about a whole side of the game has no place and leaves it out. */
  targetSeriesId?: string;
  targetAnchorId?: string;
  /** Card in the target profile's default slice that holds the same setup. */
  targetSetupId?: string;
  targetZone?: string;
  /** Spot to mark on the map when the call is not about an Operator position. */
  targetPoint?: Vec2;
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
  /** Both teams' source labels and match dates. */
  sourceSummary: string;
  attackCalls: MatchPrepCall[];
  defenseCalls: MatchPrepCall[];
  warnings: string[];
  discordSummary: string;
  markdown: string;
}

const MAX_DISCORD_CHARS = 1800;

/** The team being prepared and its opponent. Kept apart from the profile on screen. */
export interface Matchup {
  ours: string;
  theirs: string;
}

/**
 * Turns the ids of a shared link into a matchup. The opponent has to be one the picker would offer, and
 * the board has to show one of the two teams; anything else is reported as broken instead of guessed.
 */
export function resolveLinkedMatchup(
  catalog: SeriesCatalogEntry[],
  link: { shownId: string | null; ourSeriesId?: string; vsSeriesId?: string }
): Matchup | null {
  const ours = catalog.find((entry) => entry.seriesId === (link.ourSeriesId ?? link.shownId));
  const theirs = link.vsSeriesId;
  if (!ours || !theirs || (link.shownId !== ours.seriesId && link.shownId !== theirs)) return null;
  const isOffered = findMatchupCandidates(catalog, ours).some((entry) => entry.seriesId === theirs);
  return isOffered ? { ours: ours.seriesId, theirs } : null;
}

/** First and last match behind a profile, or its single date when that is all it has. */
export function matchDates(entry: SeriesCatalogEntry): string {
  const range = /(\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})/.exec(entry.gridSeriesRef);
  if (!range) return entry.date;
  return range[1] === range[2] ? range[1]! : `${range[1]} to ${range[2]}`;
}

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

function describePeakEconomy(analysis: ScoutAnalysisResult): string {
  const { highest } = summarizeOperatorEconomy(analysis.operatorProfile.economyCurve);
  return highest
    ? `, highest at ${highest.label} team credits (${highest.buyRatePct}%, ${highest.opRounds}/${highest.totalRounds} rds)`
    : "";
}

/** Names what an attack setup is by its clock: utility at the barriers is not an execute. */
function attackPhase(medianSec: number): { tag: string; noun: string } {
  if (medianSec <= 20) return { tag: "STOP OPENING", noun: "opening utility" };
  if (medianSec <= 50) return { tag: "STOP MID-ROUND", noun: "mid-round utility" };
  return { tag: "STOP EXEC", noun: "late-round utility" };
}

function buildAttackCalls(
  oppDef: ScoutAnalysisResult,
  oppDefShift: StageShiftResult,
  oppTeam: string,
  oppSeriesId: string
): MatchPrepCall[] {
  const calls: MatchPrepCall[] = [];
  const topAnchor = selectTakeawayAnchor(oppDef.operatorProfile.anchors);

  if (topAnchor && oppDef.operatorProfile.totalDuels >= 2) {
    const wins = anchorWinCount(topAnchor);
    const targetSec = deploySecForAnchor(topAnchor);
    const timingTitle = targetSec !== null ? ` ${clockPhrase("before", targetSec)}` : "";
    // A hold they lose is one to take on, so it gets no smoke and no deadline.
    const isWeakHold = holdStance(topAnchor.firstKillWinPct) === "challenge";
    const record = `${oppTeam} holds ${topAnchor.zone} with ${topAnchor.primaryPlayer} (${topAnchor.agents.join("/")}) winning ${wins} of ${countNoun(topAnchor.duelCount, "Op duel")} (${topAnchor.firstKillWinPct}%).`;
    calls.push({
      tag: isWeakHold ? "OP DUEL" : "OP DENIAL",
      title: isWeakHold ? `Challenge the Operator at ${topAnchor.zone}` : `Smoke ${topAnchor.zone}${timingTitle}`,
      detail: isWeakHold
        ? `${record} ${opponentAnchorAdvice(topAnchor.primaryPlayer, topAnchor.zone, wins, topAnchor.duelCount, topAnchor.firstKillWinPct, targetSec)}`
        : record,
      evidence: `${topAnchor.duelCount}/${oppDef.operatorProfile.totalDuels} Op duels`,
      ...(targetSec !== null && !isWeakHold ? { timing: `T+${targetSec}s (${describeClock(targetSec)})` } : {}),
      targetSeriesId: oppSeriesId,
      targetAnchorId: topAnchor.id,
      targetZone: topAnchor.zone,
      targetSide: "defense",
      ...(isWeakHold ? {} : { placeSmoke: true }),
    });
  }

  const persistent =
    oppDefShift.status === "compared"
      ? oppDefShift.persistentSetups.find((s) => !isStartArea(s.zone))
      : undefined;
  // Where defenders stand at the barriers is no place to attack.
  const topSetup = oppDef.signatureSetups.find((s) => !isStartArea(s.zone));
  if (oppDefShift.status === "compared" && persistent) {
    const card = oppDef.signatureSetups.find(
      (s) =>
        s.zone === persistent.zone &&
        persistent.abilities.every((a) => s.abilities.includes(a)) &&
        Math.hypot(s.centroid.x - persistent.centroid.x, s.centroid.y - persistent.centroid.y) <= SETUP_CLUSTER_MAX_DIST
    );
    calls.push({
      tag: "ANTI-STRAT",
      title: `Punish recurring ${persistent.zone} setup`,
      detail: `${persistent.label} repeated across ${oppDefShift.fromEvent} (${describeStageCount(persistent, "from", oppDefShift.fromRounds)}) and ${oppDefShift.toEvent} (${describeStageCount(persistent, "to", oppDefShift.toRounds)}). Bait early before committing site execute.`,
      evidence: `${persistent.fromFrequencyPct}% to ${persistent.toFrequencyPct}% across stages`,
      targetSeriesId: oppSeriesId,
      ...(card ? { targetSetupId: card.id } : {}),
      targetZone: persistent.zone,
      targetPoint: card?.centroid ?? persistent.centroid,
      targetSide: "defense",
    });
  } else if (topSetup) {
    const setup = topSetup;
    calls.push({
      tag: "ANTI-STRAT",
      title: `Counter ${setup.label}`,
      detail: `${oppTeam} on defense: ${setupUsePhrase(setup.abilities)} ${setup.frequencyPct}% of rounds (${setup.winRatePct}% opp WR) ${clockPhrase("around", setup.medianTimestampSec)}.`,
      evidence: `${setup.roundCount}/${oppDef.matchedRounds} def rds`,
      timing: `T+${setup.medianTimestampSec}s (${describeClock(setup.medianTimestampSec)})`,
      targetSeriesId: oppSeriesId,
      targetSetupId: setup.id,
      targetZone: setup.zone,
      targetPoint: setup.centroid,
      targetSide: "defense",
    });
  }

  // A third call only helps when it names an area the calls above do not.
  const namedZones = new Set(calls.map((c) => c.targetZone));
  const secondaryHotspot = oppDef.heatmap.hotspots.find(
    (h) => !namedZones.has(h.nearestCallout) && !isStartArea(h.nearestCallout)
  );
  if (secondaryHotspot) {
    calls.push({
      tag: "MAP CONTROL",
      title: `Draw out utility at ${secondaryHotspot.nearestCallout}`,
      detail: `${oppTeam} cast ${secondaryHotspot.eventCount} of ${oppDef.heatmap.sampleCount} abilities near ${secondaryHotspot.nearestCallout} across ${countNoun(oppDef.matchedRounds, "defense round")}. Show presence there early, then commit elsewhere.`,
      evidence: `${secondaryHotspot.eventCount}/${oppDef.heatmap.sampleCount} casts`,
      targetSeriesId: oppSeriesId,
      targetZone: secondaryHotspot.nearestCallout,
      targetPoint: { x: secondaryHotspot.x, y: secondaryHotspot.y },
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
    const isWeakHold = holdStance(ourAnchor.firstKillWinPct) === "challenge";
    const smokeExpectation = isWeakHold
      ? selfScoutAnchorAdvice(ourAnchor.primaryPlayer, wins, ourAnchor.duelCount, ourAnchor.firstKillWinPct)
      : targetSec !== null
        ? `Expect ${isAfterTimer(targetSec) ? "" : "early "}smoke denial ${clockPhrase("around", targetSec)}; pair an off-angle or trade flash.`
        : "Pair an off-angle or trade flash for early contact.";
    calls.push({
      tag: "SELF-SCOUT",
      title: isWeakHold
        ? `Rework ${ourAnchor.primaryPlayer}'s hold at ${ourAnchor.zone}`
        : `Protect ${ourAnchor.primaryPlayer} at ${ourAnchor.zone}`,
      detail: `${ourTeam}'s most scoutable Operator hold is ${ourAnchor.zone} (${wins}/${ourAnchor.duelCount} Op duels won). ${smokeExpectation}`,
      evidence: `${ourAnchor.duelCount}/${ourDef.operatorProfile.totalDuels} Op duels`,
      ...(targetSec !== null ? { timing: `T+${targetSec}s (${describeClock(targetSec)})` } : {}),
      targetSeriesId: ourSeriesId,
      targetAnchorId: ourAnchor.id,
      targetZone: ourAnchor.zone,
      targetSide: "defense",
    });
  }

  const oppSetup = oppAtk.signatureSetups.find(
    (s) =>
      !isStartArea(s.zone) &&
      casterPinnedAbilitiesIn(s.abilities).length < s.abilities.length
  );
  if (oppSetup) {
    const phase = attackPhase(oppSetup.medianTimestampSec);
    calls.push({
      tag: phase.tag,
      title: `Answer ${oppTeam}'s ${phase.noun} at ${oppSetup.zone}`,
      detail: `${oppSetup.label} on attack: ${setupUsePhrase(oppSetup.abilities)} ${oppSetup.frequencyPct}% of rounds, ${clockPhrase("around", oppSetup.medianTimestampSec)} (${oppSetup.winRatePct}% opp WR). Hold counter-utility for that window.`,
      evidence: `${oppSetup.roundCount}/${oppAtk.matchedRounds} atk rds`,
      timing: `T+${oppSetup.medianTimestampSec}s (${describeClock(oppSetup.medianTimestampSec)})`,
      targetSeriesId: oppSeriesId,
      targetSetupId: oppSetup.id,
      targetZone: oppSetup.zone,
      targetPoint: oppSetup.centroid,
      targetSide: "attack",
    });
  } else if (oppAtk.heatmap.hotspots.length > 0) {
    const hs =
      oppAtk.heatmap.hotspots.find((h) => !isStartArea(h.nearestCallout)) ??
      oppAtk.heatmap.hotspots[0]!;
    calls.push({
      tag: "HEAVY LANE",
      title: `Anchor heavy lane: ${hs.nearestCallout}`,
      detail: `${oppTeam}'s attack utility peaks at ${hs.nearestCallout} (${hs.eventCount} of ${oppAtk.heatmap.sampleCount} casts). Keep early info or stall ready.`,
      evidence: `${hs.eventCount}/${oppAtk.heatmap.sampleCount} casts`,
      targetSeriesId: oppSeriesId,
      targetZone: hs.nearestCallout,
      targetPoint: { x: hs.x, y: hs.y },
      targetSide: "attack",
    });
  }

  const { opBuyRounds, totalRounds: atkRounds, opBuyRatePct } = oppAtk.operatorProfile;
  if (atkRounds > 0) {
    // "Low n" is about the rounds behind the rate. Few Operators in many rounds is a well-supported call.
    const isLowSample = atkRounds < REPORT_THRESHOLDS.smallSampleRounds;
    const tag = isLowSample ? "ECON CALL (LOW N)" : "ECON CALL";
    const evidence = `${opBuyRounds}/${atkRounds} atk rds${isLowSample ? " · low n" : ""}`;
    if (opBuyRounds >= 5) {
      calls.push({
        tag,
        title: `Track ${oppTeam} Operator rounds`,
        detail: `${oppTeam} holds an attack Operator in ${opBuyRatePct}% of rounds (${opBuyRounds}/${atkRounds} rds)${describePeakEconomy(oppAtk)}. Call jump-peeks and double-swings on those buys.`,
        evidence,
      });
    } else {
      calls.push({
        tag,
        title: `Expect rifles from ${oppTeam}`,
        detail: `${
          opBuyRounds === 0
            ? `No attack Operator from ${oppTeam} in ${countNoun(atkRounds, "round")}`
            : `${oppTeam} held an attack Operator in ${opBuyRounds} of ${countNoun(atkRounds, "round")}`
        }: prioritize anti-rifle crossfires and trade setups over Operator jump-peeks.`,
        evidence,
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
    []
  );
  const oppAtk = analyzeLoadedSeries(
    oppBundle,
    { ...DEFAULT_SCOUT_FILTER, side: "attack", economy: "all" },
    []
  );
  const oppDefShift = computeStageShift(oppBundle, "defense");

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
    warnings.push(`${oppTeam} defense has only ${countNoun(oppDef.operatorProfile.totalDuels, "Op duel")}.`);
  }

  const attackCalls = buildAttackCalls(
    oppDef,
    oppDefShift,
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
    .map((entry) => `${entry.teamName}: ${SOURCE_LABELS[entry.source]}, matches ${matchDates(entry)}`)
    .join(" | ");
  const generatedAt = new Date().toISOString();
  const generatedOn = generatedAt.slice(0, 10);
  const callCount = (calls: MatchPrepCall[]) => `${calls.length} ${calls.length === 1 ? "call" : "calls"}`;

  const discordLines: string[] = [
    `**${matchupTitle}**`,
    `Samples: ${sampleSummary}`,
    `Source: ${sourceSummary}`,
    `Generated: ${generatedOn}`,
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
    `- **Generated:** ${generatedOn}`,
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
    generatedAt,
    matchupTitle,
    ourTeam,
    opponentTeam: oppTeam,
    mapId: ourBundle.entry.mapId,
    mapName,
    sampleSummary,
    sourceSummary,
    attackCalls,
    defenseCalls,
    warnings,
    discordSummary,
    markdown: markdownLines.join("\n"),
  };
}
