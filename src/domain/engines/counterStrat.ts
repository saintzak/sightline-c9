import type {
  AnchorCounterImpact,
  CoachBriefingReport,
  CoachBriefingSection,
  CounterPin,
  CounterSimResult,
  OperatorAnchorProfile,
  ScoutAnalysisResult,
  WallSegment,
  EconomyTier,
  ScoutFilter,
  StageShiftResult,
} from "@/domain/types";
import type { SeriesSource } from "@/domain/seriesSources";
import {
  computeSightlineOcclusion,
  hasUnobstructedLineOfSight,
} from "@/domain/engines/sightlineRaycast";
import { casterPinnedAbilitiesIn } from "@/domain/abilityLanding";

function angularDifferenceDeg(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 360) + 540) % 360 - 180);
  return diff;
}

function evaluateFlashDisruption(
  anchor: OperatorAnchorProfile,
  flashPins: CounterPin[],
  walls: WallSegment[]
): number {
  let maxDisruption = 0;

  for (const pin of flashPins) {
    const dist = Math.hypot(pin.x - anchor.anchor.x, pin.y - anchor.anchor.y);
    if (dist > 0.34) continue;
    if (!hasUnobstructedLineOfSight(anchor.anchor, { x: pin.x, y: pin.y }, walls)) {
      continue;
    }

    const angleToFlash =
      (((Math.atan2(pin.y - anchor.anchor.y, pin.x - anchor.anchor.x) * 180) / Math.PI) + 360) %
      360;
    const offAxis = angularDifferenceDeg(anchor.aimAngleDeg, angleToFlash);
    if (offAxis > 75) continue;

    const angleFactor = 1 - offAxis / 85;
    const distFactor = Math.max(0.25, 1 - dist / 0.38);
    const score = Math.min(92, angleFactor * distFactor * 95);
    if (score > maxDisruption) {
      maxDisruption = score;
    }
  }

  return Number(maxDisruption.toFixed(1));
}

function evaluateReconCoverage(
  anchor: OperatorAnchorProfile,
  reconPins: CounterPin[],
  walls: WallSegment[]
): number {
  let maxCoverage = 0;

  for (const pin of reconPins) {
    const dist = Math.hypot(pin.x - anchor.anchor.x, pin.y - anchor.anchor.y);
    if (dist > 0.28) continue;
    if (!hasUnobstructedLineOfSight(anchor.anchor, { x: pin.x, y: pin.y }, walls)) {
      continue;
    }

    const score = Math.min(90, Math.max(30, (1 - dist / 0.32) * 95));
    if (score > maxCoverage) {
      maxCoverage = score;
    }
  }

  return Number(maxCoverage.toFixed(1));
}

export function simulateCounterStrats(
  anchors: OperatorAnchorProfile[],
  walls: WallSegment[],
  pins: CounterPin[]
): CounterSimResult {
  const totalDuels = anchors.reduce((sum, a) => sum + a.duelCount, 0);
  const baselineWeightedFk =
    totalDuels === 0
      ? 0
      : anchors.reduce((sum, a) => sum + a.firstKillWinPct * a.duelCount, 0) / totalDuels;

  if (anchors.length === 0 || pins.length === 0) {
    return {
      pins,
      totalCorridorOccludedPct: 0,
      historicalEngagementsDenied: 0,
      baselineFirstKillPct: Number(baselineWeightedFk.toFixed(1)),
      projectedFirstKillPct: Number(baselineWeightedFk.toFixed(1)),
      estimatedFirstKillDropPct: 0,
      recommendedDeployWindowSec: null,
      anchorImpacts: [],
      tacticalVerdict:
        anchors.length === 0
          ? "No Operator anchors present under current filters. Broaden economy or side filters to run counter-strat occlusion."
          : "Click directly on the 2D tactical blueprint to deploy a Counter-Smoke, Flash, or Recon pin and compute geometric sightline denial.",
    };
  }

  const smokePins = pins.filter((p) => p.kind === "smoke");
  const flashPins = pins.filter((p) => p.kind === "flash");
  const reconPins = pins.filter((p) => p.kind === "recon");

  let weightedOccluded = 0;
  let weightedMitigation = 0;
  let totalDenied = 0;
  let earliestRecommendedSec: number | null = null;
  const rawCombinedByAnchor = new Map<string, number>();

  const anchorImpacts: AnchorCounterImpact[] = anchors.map((anchor) => {
    const sightline = computeSightlineOcclusion(
      anchor.anchor,
      anchor.aimAngleDeg,
      anchor.fovDeg,
      walls,
      smokePins
    );
    const smokeOccludedPct = sightline.occludedPct;
    const flashDisruptionPct = evaluateFlashDisruption(anchor, flashPins, walls);
    const reconCoveragePct = evaluateReconCoverage(anchor, reconPins, walls);

    // Combine orthogonal counter effects using probabilistic union (capped at 94%)
    const smokeFrac = smokeOccludedPct / 100;
    const flashFrac = (flashDisruptionPct / 100) * 0.72;
    const reconFrac = (reconCoveragePct / 100) * 0.45;
    const combined =
      (1 - (1 - smokeFrac) * (1 - flashFrac) * (1 - reconFrac)) * 100;
    rawCombinedByAnchor.set(anchor.id, combined);
    const combinedMitigationPct = Number(Math.min(94, combined).toFixed(1));

    const duelsDenied = Math.round((anchor.duelCount * combinedMitigationPct) / 100);
    const peekTargetSec = anchor.p25PeekSec ?? anchor.medianPeekSec;
    const recommendedDeploySec = Math.max(2, Math.round(peekTargetSec) - 3);

    if (combinedMitigationPct >= 25) {
      if (
        earliestRecommendedSec === null ||
        recommendedDeploySec < earliestRecommendedSec
      ) {
        earliestRecommendedSec = recommendedDeploySec;
      }
    }

    weightedOccluded += smokeOccludedPct * anchor.duelCount;
    weightedMitigation += combinedMitigationPct * anchor.duelCount;
    totalDenied += duelsDenied;

    return {
      anchorId: anchor.id,
      zone: anchor.zone,
      player: anchor.primaryPlayer,
      duelCount: anchor.duelCount,
      smokeOccludedPct,
      flashDisruptionPct,
      reconCoveragePct,
      combinedMitigationPct,
      medianPeekSec: anchor.medianPeekSec,
      recommendedDeploySec,
      duelsDenied,
      counteredPolygon: sightline.counteredPolygon,
    };
  });

  anchorImpacts.sort((a, b) => b.combinedMitigationPct - a.combinedMitigationPct);

  const totalCorridorOccludedPct =
    totalDuels === 0 ? 0 : Number((weightedOccluded / totalDuels).toFixed(1));
  const avgMitigationFrac =
    totalDuels === 0 ? 0 : weightedMitigation / totalDuels / 100;

  // Scale the sniper's Op duel win rate down with geometric denial. Counter-utility never fully
  // removes the threat (8% floor), but it can never raise the rate above the observed baseline.
  const projectedFirstKillPct = Number(
    Math.min(
      baselineWeightedFk,
      Math.max(8, baselineWeightedFk * (1 - avgMitigationFrac * 0.68))
    ).toFixed(1)
  );
  const estimatedFirstKillDropPct = Number(
    Math.max(0, baselineWeightedFk - projectedFirstKillPct).toFixed(1)
  );

  const topImpact = anchorImpacts[0];
  const topAnchor = topImpact
    ? anchors.find((anchor) => anchor.id === topImpact.anchorId)
    : undefined;
  const topComponents = topImpact
    ? [
        topImpact.smokeOccludedPct > 0 ? "smoke" : null,
        topImpact.flashDisruptionPct > 0 ? "flash" : null,
        topImpact.reconCoveragePct > 0 ? "recon" : null,
      ].filter((component): component is string => component !== null)
    : [];
  const componentLabel =
    topComponents.length === 1
      ? `${topComponents[0]} only`
      : topComponents.join(" + ");
  const capNote =
    topImpact && (rawCombinedByAnchor.get(topImpact.anchorId) ?? 0) > 94
      ? ", capped at 94%"
      : "";
  const peekBasis = topAnchor && Number.isFinite(topAnchor.p25PeekSec)
    ? `early p25 Op peek at T+${topAnchor.p25PeekSec}s`
    : `median Op peek at T+${topImpact?.medianPeekSec}s`;
  const tacticalVerdict =
    topImpact && topImpact.combinedMitigationPct >= 25
      ? `Primary impact on ${topImpact.zone} (${topImpact.player}): ${topImpact.combinedMitigationPct}% combined denial on this anchor (${componentLabel}${capNote}), est. ${topImpact.duelsDenied}/${topImpact.duelCount} duels in covered corridors using capped per-anchor combined mitigation (${totalDenied} estimated across ${anchors.length} anchors). Deploy counter-utility by T+${topImpact.recommendedDeploySec}s (clock ${formatRoundClock(topImpact.recommendedDeploySec)}) before ${peekBasis}.`
      : "Current pin placement misses the opponent's primary sniper corridors. Reposition smoke closer to the choke sightline or flash within line-of-sight of the active anchor.";

  return {
    pins,
    totalCorridorOccludedPct,
    historicalEngagementsDenied: totalDenied,
    baselineFirstKillPct: Number(baselineWeightedFk.toFixed(1)),
    projectedFirstKillPct,
    estimatedFirstKillDropPct,
    recommendedDeployWindowSec: earliestRecommendedSec,
    anchorImpacts,
    tacticalVerdict,
  };
}

export function formatRoundClock(elapsedSec: number): string {
  const remaining = Math.max(0, 100 - Math.round(elapsedSec));
  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

/** Below these sizes the report warns that rates are directional only. */
export const REPORT_THRESHOLDS = {
  smallSampleRounds: 20,
  lowSetupRounds: 5,
  lowDuels: 10,
} as const;

const ECONOMY_LABELS: Record<EconomyTier | "all", string> = {
  all: "all economies",
  pistol: "pistol rounds",
  eco: "eco rounds",
  force: "force-buy rounds",
  full_buy: "full-buy rounds",
};

/** One line that says which slice of the profile a report or KPI covers. */
export function describeScope(filter: ScoutFilter, analysis: ScoutAnalysisResult): string {
  const side = filter.side === "all" ? "Both sides" : `${filter.side[0]!.toUpperCase()}${filter.side.slice(1)} side`;
  const parts = [side, ECONOMY_LABELS[filter.economy]];
  if (filter.event && filter.event !== "all") parts.push(filter.event);
  if (!analysis.snapshot) {
    if (filter.agent !== "all") parts.push(filter.agent);
    if (filter.utilityCategory !== "all") parts.push(`${filter.utilityCategory} only`);
    if (filter.phase !== "all") parts.push(`${filter.phase} round`);
    else if (filter.maxClockSec < 100) parts.push(`first ${filter.maxClockSec}s`);
  }
  parts.push(`${analysis.matchedRounds} of ${analysis.totalRounds} rounds`);
  return parts.join(" · ");
}

export interface BriefingContext {
  source: SeriesSource;
  mapName: string;
  scope: string;
  /** Period filter in force; when set it replaces the profile's full list of stages in the report. */
  event: string;
  /** Team role in catalog ("cloud9" switches copy to self-scout framing). */
  focus?: "cloud9" | "opponent" | "demo";
  /** Optional cross-stage comparison computed by periodDrift.ts. */
  stageShift?: StageShiftResult | null;
}

const SOURCE_NOTES: Record<SeriesSource, string> = {
  grid: "Source: real GRID match data, every round and cast in this slice.",
  aggregate:
    "Source: real GRID match data, published as aggregates (densities, setup and Operator summaries; small groups withheld).",
  imported: "Source: IMPORTED JSONL/Series State telemetry (unverified user upload; not verified GRID data).",
  simulated: "Source: SIMULATED demo data. Not real match data; do not use for preparation.",
};

function pct(n: number): string {
  return `${n}%`;
}

function anchorKills(anchor: OperatorAnchorProfile): number {
  return Math.max(
    0,
    Math.min(anchor.duelCount, Math.round((anchor.firstKillWinPct / 100) * anchor.duelCount))
  );
}

export function selfScoutAnchorAdvice(player: string, kills: number, duelCount: number, winPct: number): string {
  if (winPct <= 35) {
    return `${player} loses this angle (${kills} of ${duelCount}): rotate off it or pair with support to trade.`;
  }
  if (winPct >= 55) {
    return "Keep anti-smoke support or an off-angle ready.";
  }
  return `Coin-flip duel (${kills} of ${duelCount}): vary timing or ask for utility before peeking.`;
}

export function opponentAnchorAdvice(
  player: string,
  zone: string,
  kills: number,
  duelCount: number,
  winPct: number,
  targetSec: number
): string {
  if (winPct <= 35) {
    return `Challenge ${zone} (${player}): loses this angle (${kills} of ${duelCount}), apply pressure or trade it.`;
  }
  if (winPct >= 55) {
    return `Deny ${zone} (${player}) before ${formatRoundClock(targetSec)}: strong hold (${kills} of ${duelCount}).`;
  }
  return `Contest ${zone} (${player}) with utility before ${formatRoundClock(targetSec)}: even matchup (${kills} of ${duelCount}).`;
}

export function selectTakeawayAnchor(anchors: OperatorAnchorProfile[]): OperatorAnchorProfile | undefined {
  if (anchors.length === 0) return undefined;
  const expectedImpact = (a: OperatorAnchorProfile) =>
    a.duelCount * ((anchorKills(a) + 1) / (a.duelCount + 2));
  const fivePlus = anchors.filter((a) => a.duelCount >= 5);
  const pool = fivePlus.length > 0 ? fivePlus : anchors;
  return [...pool].sort((a, b) =>
    fivePlus.length > 0
      ? expectedImpact(b) - expectedImpact(a) || b.duelCount - a.duelCount
      : b.duelCount - a.duelCount || expectedImpact(b) - expectedImpact(a)
  )[0];
}

export function generateCoachBriefing(
  analysis: ScoutAnalysisResult,
  counterSim: CounterSimResult,
  context: Partial<BriefingContext> = {}
): CoachBriefingReport {
  const { seriesMeta, matchedRounds, totalRounds, matchedWinRatePct, signatureSetups, operatorProfile, heatmap } =
    analysis;
  const source: SeriesSource =
    context.source ?? (/simulated/i.test(seriesMeta.gridSeriesRef) ? "simulated" : "grid");
  const mapName = context.mapName ?? seriesMeta.mapId.toUpperCase();
  const scope = context.scope ?? `${matchedRounds} of ${totalRounds} rounds`;
  const events = context.event && context.event !== "all" ? context.event : seriesMeta.tournament;
  const sourceNote = SOURCE_NOTES[source];
  const duels = operatorProfile.totalDuels;
  const isSelfScout = context.focus === "cloud9";
  const stageShift = context.stageShift ?? null;

  const warnings: string[] = [];
  if (analysis.suppressed) {
    warnings.push("This slice has too few rounds to publish in the aggregate build. Widen the economy filter.");
  } else if (matchedRounds < REPORT_THRESHOLDS.smallSampleRounds) {
    warnings.push(
      `Small sample: ${matchedRounds} rounds in this slice. Treat every rate as directional, not as a tendency.`
    );
  }
  if (duels === 0) {
    warnings.push("No Operator duels recorded in this slice, so the sniper section has nothing to report.");
  } else if (duels < REPORT_THRESHOLDS.lowDuels) {
    warnings.push(`Only ${duels} Operator duels in this slice. Sniper rates are low confidence.`);
  }

  const headline = `Scouting report: ${seriesMeta.teamName} on ${mapName}`;
  const summary =
    matchedRounds === 0
      ? `No rounds match this slice (${scope}).`
      : isSelfScout
        ? `Self-scout view: ${seriesMeta.teamName} won ${pct(matchedWinRatePct)} of ${matchedRounds} rounds in this slice (showing what opponents can read). Events: ${events}.`
        : `${seriesMeta.teamName} won ${pct(matchedWinRatePct)} of ${matchedRounds} rounds in this slice. Events: ${events}.`;

  // Priority-ordered deterministic key takeaways (max 3), each sample-gated and citing sample sizes.
  const keyTakeaways: string[] = [];
  if (!analysis.suppressed) {
    const primaryAnchor = selectTakeawayAnchor(operatorProfile.anchors);
    if (primaryAnchor && duels >= REPORT_THRESHOLDS.lowDuels) {
      const targetSec = Math.max(2, Math.round(primaryAnchor.p25PeekSec ?? primaryAnchor.medianPeekSec) - 3);
      const kills = anchorKills(primaryAnchor);
      const duelDetail = `won ${kills} of ${primaryAnchor.duelCount} Op duels there (${primaryAnchor.duelCount} of ${duels} Op duels)`;
      keyTakeaways.push(
        isSelfScout
          ? `Opponents can expect ${primaryAnchor.primaryPlayer} at ${primaryAnchor.zone} around ${formatRoundClock(primaryAnchor.medianPeekSec)}: ${duelDetail}. ${selfScoutAnchorAdvice(primaryAnchor.primaryPlayer, kills, primaryAnchor.duelCount, primaryAnchor.firstKillWinPct)}`
          : `${opponentAnchorAdvice(primaryAnchor.primaryPlayer, primaryAnchor.zone, kills, primaryAnchor.duelCount, primaryAnchor.firstKillWinPct, targetSec)} (${primaryAnchor.duelCount} of ${duels} Op duels)`
      );
    }

    const primarySetup = signatureSetups[0];
    if (primarySetup && primarySetup.roundCount >= REPORT_THRESHOLDS.lowSetupRounds && keyTakeaways.length < 3) {
      keyTakeaways.push(
        isSelfScout
          ? `Your ${primarySetup.label} setup repeats in ${pct(primarySetup.frequencyPct)} of rounds (${primarySetup.roundCount}/${matchedRounds} rounds, ${pct(primarySetup.winRatePct)} win rate): easy to anti-strat, add a timing variation.`
          : `Prep against ${primarySetup.label}: repeats in ${pct(primarySetup.frequencyPct)} of rounds (${primarySetup.roundCount}/${matchedRounds} rounds, ${pct(primarySetup.winRatePct)} win rate) around ${formatRoundClock(primarySetup.medianTimestampSec)}.`
      );
    }

    const buyTrigger = operatorProfile.economyCurve.find(
      (b) => b.minCredits === operatorProfile.buyTriggerCredits && b.opRounds >= 5
    );
    if (buyTrigger && keyTakeaways.length < 3) {
      keyTakeaways.push(
        isSelfScout
          ? `Your Operator enters play at ${buyTrigger.label} team credits: ${pct(buyTrigger.buyRatePct)} Op-in-hand rate (${buyTrigger.opRounds}/${buyTrigger.totalRounds} rounds).`
          : `Operator enters play at ${buyTrigger.label} team credits: ${pct(buyTrigger.buyRatePct)} Op-in-hand rate (${buyTrigger.opRounds}/${buyTrigger.totalRounds} rounds).`
      );
    }

    if (stageShift?.status === "compared" && keyTakeaways.length < 3) {
      if (stageShift.opBuyRate.notable) {
        keyTakeaways.push(
          `Stage shift (${stageShift.fromEvent} -> ${stageShift.toEvent}): Op buy rate moved ${pct(stageShift.opBuyRate.fromPct)} (${stageShift.opBuyRate.fromCount}/${stageShift.opBuyRate.fromTotal} rounds) -> ${pct(stageShift.opBuyRate.toPct)} (${stageShift.opBuyRate.toCount}/${stageShift.opBuyRate.toTotal} rounds).`
        );
      } else if (stageShift.winRate.notable) {
        keyTakeaways.push(
          `Stage shift (${stageShift.fromEvent} -> ${stageShift.toEvent}): round win rate moved ${pct(stageShift.winRate.fromPct)} (${stageShift.winRate.fromCount}/${stageShift.winRate.fromTotal} rounds) -> ${pct(stageShift.winRate.toPct)} (${stageShift.winRate.toCount}/${stageShift.winRate.toTotal} rounds).`
        );
      } else if (stageShift.persistentSetups.length > 0) {
        const topPersist = stageShift.persistentSetups[0]!;
        keyTakeaways.push(
          `Cross-stage habit (${stageShift.fromEvent} -> ${stageShift.toEvent}): ${topPersist.toLabel} persisted at ${pct(topPersist.fromFrequencyPct)} (${topPersist.fromRoundCount}/${stageShift.fromRounds} rounds) and ${pct(topPersist.toFrequencyPct)} (${topPersist.toRoundCount}/${stageShift.toRounds} rounds).`
        );
      }
    }
  }
  if (keyTakeaways.length === 0) {
    keyTakeaways.push(
      `Insufficient sample (${matchedRounds} rounds, ${duels} duels): widen economy or period filters before making match calls.`
    );
  }

  const utilityBullets: string[] = [];
  const topHotspot = heatmap.hotspots[0];
  if (topHotspot) {
    utilityBullets.push(
      `Most utility activity around ${topHotspot.nearestCallout} (remote and placed abilities counted at cast position): ${topHotspot.eventCount} of ${heatmap.sampleCount} casts across ${matchedRounds} rounds.`
    );
  }
  for (const setup of signatureSetups.slice(0, 3)) {
    const lowN = setup.roundCount < REPORT_THRESHOLDS.lowSetupRounds ? " (low n)" : "";
    const pinned = source !== "simulated" && source !== "imported" ? casterPinnedAbilitiesIn(setup.abilities) : [];
    const castNote = pinned.length > 0 ? ` [cast position: ${pinned.join(", ")}]` : "";
    utilityBullets.push(
      `${setup.label}${lowN}: used in ${pct(setup.frequencyPct)} of rounds (${setup.roundCount}/${matchedRounds} rounds), median clock ${formatRoundClock(setup.medianTimestampSec)} (T+${setup.medianTimestampSec}s), ${setup.abilities.join(", ")}${castNote}. ${seriesMeta.teamName} won ${pct(setup.winRatePct)} of those ${setup.roundCount} rounds.`
    );
  }
  if (stageShift?.status === "compared" && stageShift.persistentSetups.length > 0) {
    const topPersist = stageShift.persistentSetups[0]!;
    utilityBullets.push(
      `Recurring setup (${stageShift.fromEvent} -> ${stageShift.toEvent}): ${topPersist.toLabel} appeared in ${pct(topPersist.fromFrequencyPct)} (${topPersist.fromRoundCount}/${stageShift.fromRounds} rounds) vs ${pct(topPersist.toFrequencyPct)} (${topPersist.toRoundCount}/${stageShift.toRounds} rounds).`
    );
  }
  if (utilityBullets.length === 0) {
    utilityBullets.push("No utility setup repeats across enough rounds in this slice.");
  }

  const operatorBullets: string[] = [];
  if (duels === 0) {
    operatorBullets.push(
      `No Operator duels recorded. Operator bought in ${operatorProfile.opBuyRounds} of ${operatorProfile.totalRounds} rounds.`
    );
  } else {
    operatorBullets.push(
      `Operator bought in ${pct(operatorProfile.opBuyRatePct)} of rounds (${operatorProfile.opBuyRounds}/${operatorProfile.totalRounds} rounds). Op duel win rate ${pct(operatorProfile.overallFirstKillPct)} over ${duels} duels.`
    );
    const trigger = operatorProfile.economyCurve.find((b) => b.minCredits === operatorProfile.buyTriggerCredits && b.opRounds > 0);
    if (trigger) {
      operatorBullets.push(
        `Buy trigger: ${trigger.label} team credits, Operator in ${pct(trigger.buyRatePct)} of those rounds (${trigger.opRounds}/${trigger.totalRounds} rounds).`
      );
    }
    operatorBullets.push(
      `After first contact the sniper repositions in ${pct(operatorProfile.repositionRatePct)} of ${duels} duels.`
    );
    if (duels >= REPORT_THRESHOLDS.lowDuels) {
      operatorBullets.push(
        `Angle predictability ${operatorProfile.predictabilityIndex}/100 across ${duels} duels (100 = always the same anchor).`
      );
    }
    for (const anchor of operatorProfile.anchors.slice(0, 3)) {
      operatorBullets.push(
        `Anchor ${anchor.zone} (${anchor.primaryPlayer} on ${anchor.agents.join("/")}): ${anchor.duelCount} duels, Op duel win ${pct(anchor.firstKillWinPct)} of ${anchor.duelCount} duels, median peek ${formatRoundClock(anchor.medianPeekSec)} (T+${anchor.medianPeekSec}s).`
      );
    }
  }

  const counterBullets: string[] = [];
  const simDuels = counterSim.anchorImpacts.reduce((sum, a) => sum + a.duelCount, 0);
  if (counterSim.pins.length > 0 && simDuels > 0) {
    counterBullets.push(counterSim.tacticalVerdict);
    counterBullets.push(
      `Op corridors smoked: ${pct(counterSim.totalCorridorOccludedPct)} (smoke only, weighted by ${simDuels} duels). Projected Op duel win rate ${pct(counterSim.baselineFirstKillPct)} -> ${pct(counterSim.projectedFirstKillPct)} over the same ${simDuels} duels (model estimate).`
    );
  } else {
    const topAnchor = selectTakeawayAnchor(operatorProfile.anchors);
    if (topAnchor) {
      const targetSec = Math.max(2, Math.round(topAnchor.p25PeekSec ?? topAnchor.medianPeekSec) - 3);
      counterBullets.push(
        isSelfScout
          ? `Expect opponents to smoke ${topAnchor.zone} before clock ${formatRoundClock(targetSec)} (T+${targetSec}s) when ${seriesMeta.teamName} reaches ${operatorProfile.buyTriggerCredits.toLocaleString("en-US")}+ team credits (${topAnchor.duelCount} duels).`
          : `Deny ${topAnchor.zone} before clock ${formatRoundClock(targetSec)} (T+${targetSec}s) when ${seriesMeta.teamName} can afford the Operator (${operatorProfile.buyTriggerCredits.toLocaleString("en-US")}+ team credits, ${topAnchor.duelCount} duels).`
      );
    }
    const topSetup = signatureSetups[0];
    if (topSetup) {
      counterBullets.push(
        isSelfScout
          ? `Your ${topSetup.label} setup repeats around T+${topSetup.medianTimestampSec}s (${topSetup.roundCount}/${matchedRounds} rounds); vary timing or site assignment to reduce opponent counter-prep.`
          : `Bait or delay ${topSetup.label} around T+${topSetup.medianTimestampSec}s before committing site-hit utility (${topSetup.roundCount}/${matchedRounds} rounds).`
      );
    }
    if (counterBullets.length === 0) {
      counterBullets.push("Not enough repeated setups or Operator anchors in this slice to recommend a counter.");
    }
  }

  const sections: CoachBriefingSection[] = [
    { title: "1. Utility setups", bullets: utilityBullets },
    { title: "2. Operator profile", bullets: operatorBullets },
    { title: isSelfScout ? "3. Opponent counter-prep risks" : "3. Counter calls", bullets: counterBullets },
  ];

  const markdownLines: string[] = [
    `# ${headline}`,
    "",
    `- **Scope:** ${scope}`,
    `- **Events:** ${events} (${seriesMeta.circuit}, patch ${seriesMeta.patch})`,
    `- **Series reference:** \`${seriesMeta.gridSeriesRef}\``,
    `- **Matchup:** ${seriesMeta.teamName} vs ${seriesMeta.opponentName}`,
    "",
    `> ${sourceNote}`,
    "",
    summary,
    "",
  ];
  for (const w of warnings) markdownLines.push(`> Caution: ${w}`, "");
  markdownLines.push("## Key takeaways", "");
  for (const tk of keyTakeaways) markdownLines.push(`- ${tk}`);
  markdownLines.push("");
  for (const sec of sections) {
    markdownLines.push(`## ${sec.title}`, "");
    for (const bullet of sec.bullets) markdownLines.push(`- ${bullet}`);
    markdownLines.push("");
  }

  return {
    generatedAt: new Date().toISOString(),
    headline,
    scope,
    sourceNote,
    summary,
    keyTakeaways,
    warnings,
    sections,
    markdown: markdownLines.join("\n"),
  };
}
