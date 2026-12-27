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
  rayCircleIntersection,
  raySegmentIntersection,
} from "@/domain/engines/sightlineRaycast";
import { casterPinnedAbilitiesIn } from "@/domain/abilityLanding";
import { countNoun } from "@/domain/countNoun";
import { describeOperatorEconomy, summarizeOperatorEconomy } from "@/domain/engines/operatorProfiler";
import { describeStageCount, setupUsePhrase } from "@/domain/engines/setupCluster";

export const SMOKE_DURATION_SEC = 18;

/**
 * Estimates the fraction [0..1] of an anchor's duel timestamps that fall inside
 * [deploySec, deploySec + smokeDurationSec] using a piecewise-linear CDF over
 * the exported quartile summary (p25, median, p75). Returns null when quartiles
 * are absent or incomplete.
 */
export function estimateSmokeWindowFraction(
  deploySec: number,
  smokeDurationSec: number,
  p25?: number,
  median?: number | null,
  p75?: number
): number | null {
  if (
    !Number.isFinite(deploySec) ||
    !Number.isFinite(smokeDurationSec) ||
    smokeDurationSec <= 0 ||
    typeof p25 !== "number" ||
    !Number.isFinite(p25) ||
    typeof median !== "number" ||
    !Number.isFinite(median) ||
    typeof p75 !== "number" ||
    !Number.isFinite(p75)
  ) {
    return null;
  }

  const windowStart = Math.max(0, deploySec);
  const windowEnd = Math.min(100, deploySec + smokeDurationSec);
  if (windowEnd <= windowStart) return 0;

  const q1 = Math.max(0, Math.min(100, Math.min(p25, median, p75)));
  const q3 = Math.max(0, Math.min(100, Math.max(p25, median, p75)));
  const q2 = Math.max(q1, Math.min(q3, median));
  const iqr = q3 - q1;

  if (iqr <= 1e-6) {
    return q2 >= windowStart && q2 <= windowEnd ? 1 : 0;
  }

  const minStart = Math.max(0, q1 - iqr * 0.5);
  const maxEnd = Math.min(100, q3 + iqr * 0.5);
  const xs = [minStart, q1, q2, q3, maxEnd];
  const ys = [0, 0.25, 0.5, 0.75, 1];

  const evalCdf = (t: number): number => {
    if (t <= xs[0]!) return 0;
    if (t >= xs[4]!) return 1;
    for (let i = 0; i < 4; i += 1) {
      const x0 = xs[i]!;
      const x1 = xs[i + 1]!;
      const y0 = ys[i]!;
      const y1 = ys[i + 1]!;
      if (t <= x1) {
        if (x1 <= x0 + 1e-9) return y1;
        return y0 + ((t - x0) / (x1 - x0)) * (y1 - y0);
      }
    }
    return 1;
  };

  const frac = Math.max(0, Math.min(1, evalCdf(windowEnd) - evalCdf(windowStart)));
  return Number(frac.toFixed(3));
}

function evaluateDuelRays(
  anchor: OperatorAnchorProfile,
  walls: WallSegment[],
  smokePins: CounterPin[]
): { hit: number; total: number; hitPin: CounterPin | null } {
  const bins = (anchor.duelAngleBins ?? []).filter(
    (bin) =>
      Number.isFinite(bin.angleDeg) &&
      Number.isFinite(bin.count) &&
      bin.count > 0 &&
      Number.isFinite(bin.medianDist) &&
      bin.medianDist > 0
  );
  if (bins.length === 0) {
    return { hit: 0, total: 0, hitPin: null };
  }

  let total = 0;
  let hit = 0;
  const hitPinIds = new Set<string>();

  for (const bin of bins) {
    total += bin.count;
    if (smokePins.length === 0) continue;

    const rad = (bin.angleDeg * Math.PI) / 180;
    const dir = { x: Math.cos(rad), y: Math.sin(rad) };
    let wallDistance = Number.POSITIVE_INFINITY;
    for (const wall of walls) {
      const t = raySegmentIntersection(anchor.anchor, dir, wall);
      if (t !== null && t > 1e-4 && t < wallDistance) {
        wallDistance = t;
      }
    }

    let binHit = false;
    for (const pin of smokePins) {
      const hitT = rayCircleIntersection(
        anchor.anchor,
        dir,
        { x: pin.x, y: pin.y },
        pin.radius
      );
      if (hitT !== null && hitT <= bin.medianDist && hitT < wallDistance) {
        binHit = true;
        hitPinIds.add(pin.id);
      }
    }
    if (binHit) hit += bin.count;
  }

  // Board order, not deploy time: moving one smoke's time must not hand its window to the other.
  return { hit, total, hitPin: smokePins.find((pin) => hitPinIds.has(pin.id)) ?? null };
}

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

function firstCoveringSmoke(
  anchor: OperatorAnchorProfile,
  walls: WallSegment[],
  smokePins: CounterPin[]
): CounterPin | null {
  if (smokePins.length === 1) return smokePins[0]!;
  return (
    smokePins.find(
      (pin) =>
        computeSightlineOcclusion(anchor.anchor, anchor.aimAngleDeg, anchor.fovDeg, walls, [pin]).occludedPct > 0
    ) ?? null
  );
}

/**
 * Smoke whose timing belongs to one Operator position. With several smokes placed it is the first
 * on the board that covers the position, or none; a lone smoke is always returned so that it stays adjustable.
 */
export function smokeForTiming(
  impact: AnchorCounterImpact | undefined,
  pins: CounterPin[]
): CounterPin | null {
  const smokes = pins.filter((pin) => pin.kind === "smoke");
  if (smokes.length === 1) return smokes[0]!;
  return smokes.find((pin) => pin.id === impact?.windowSmokePinId) ?? null;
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
      duelRaysHitTotal: 0,
      duelRaysEvaluatedTotal: 0,
      smokeDurationSec: SMOKE_DURATION_SEC,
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
  let duelRaysHitTotal = 0;
  let duelRaysEvaluatedTotal = 0;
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
    const duelRays = evaluateDuelRays(anchor, walls, smokePins);

    // Combine orthogonal counter effects using probabilistic union (capped at 94%)
    const smokeFrac = smokeOccludedPct / 100;
    const flashFrac = (flashDisruptionPct / 100) * 0.72;
    const reconFrac = (reconCoveragePct / 100) * 0.45;
    const combined =
      (1 - (1 - smokeFrac) * (1 - flashFrac) * (1 - reconFrac)) * 100;
    rawCombinedByAnchor.set(anchor.id, combined);
    const combinedMitigationPct = Number(Math.min(94, combined).toFixed(1));

    const peekTargetSec = anchor.p25PeekSec ?? anchor.medianPeekSec;
    const recommendedDeploySec =
      typeof peekTargetSec === "number" && Number.isFinite(peekTargetSec)
        ? Math.max(2, Math.round(peekTargetSec) - 3)
        : null;
    // The window share always belongs to the smoke on the board, or to the advice when none covers this hold.
    const windowSmoke =
      duelRays.hitPin ??
      (smokeOccludedPct > 0 ? firstCoveringSmoke(anchor, walls, smokePins) : null);
    const windowDeploySec = windowSmoke?.deployTimeSec ?? recommendedDeploySec;
    const smokeWindowFraction =
      windowDeploySec !== null
        ? estimateSmokeWindowFraction(
            windowDeploySec,
            SMOKE_DURATION_SEC,
            anchor.p25PeekSec,
            anchor.medianPeekSec,
            anchor.p75PeekSec
          )
        : null;

    // Report actual mapped duel rays intersected (never duelCount * FOV wedge area).
    const duelsDenied = duelRays.total > 0 ? duelRays.hit : 0;
    const estimatedWindowDuels =
      duelRays.total > 0 && smokeWindowFraction !== null
        ? Math.round(duelRays.hit * smokeWindowFraction)
        : null;

    if (combinedMitigationPct >= 25 && recommendedDeploySec !== null) {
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
    duelRaysHitTotal += duelRays.hit;
    duelRaysEvaluatedTotal += duelRays.total;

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
      duelRaysHit: duelRays.hit,
      duelRaysTotal: duelRays.total,
      windowDeploySec,
      windowSmokePinId: windowSmoke?.id ?? null,
      smokeWindowFraction,
      smokeDurationSec: SMOKE_DURATION_SEC,
      estimatedWindowDuels,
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
  const peekBasis =
    topAnchor && Number.isFinite(topAnchor.p25PeekSec)
      ? `early p25 Op peek at ${elapsedWithClock(topAnchor.p25PeekSec!)}`
      : topImpact && topImpact.medianPeekSec !== null
        ? `median Op peek at ${elapsedWithClock(topImpact.medianPeekSec)}`
        : "peek timing unavailable";
  const rayNote =
    topImpact && topImpact.duelRaysTotal > 0
      ? `cuts ${topImpact.duelRaysHit}/${topImpact.duelRaysTotal} mapped duel lines (30-deg bins, n>=3)`
      : "corridor coverage only (no 30-deg duel line with n>=3)";
  const windowNote =
    topImpact &&
    topImpact.smokeOccludedPct > 0 &&
    topImpact.smokeWindowFraction !== null &&
    topImpact.windowDeploySec !== null
      ? ` A smoke at ${elapsedWithClock(topImpact.windowDeploySec)} is up for ~${Math.round(topImpact.smokeWindowFraction * 100)}% of these duels (${SMOKE_DURATION_SEC}s window).`
      : "";
  const deployNote =
    topImpact && topImpact.recommendedDeploySec !== null
      ? ` Deploy counter-utility by ${elapsedWithClock(topImpact.recommendedDeploySec)} before ${peekBasis}.${windowNote}`
      : "";
  const tacticalVerdict =
    topImpact && topImpact.combinedMitigationPct >= 25
      ? `Primary impact on ${topImpact.zone} (${topImpact.player}): ${topImpact.combinedMitigationPct}% combined denial on this anchor (${componentLabel}${capNote}), ${rayNote}.${deployNote}`
      : duelRaysHitTotal > 0
        ? `Cuts ${duelRaysHitTotal} of ${duelRaysEvaluatedTotal} mapped duel lines, but covers little of the average aim corridor.`
        : "Current pin placement misses the opponent's primary sniper corridors. Reposition smoke closer to the choke sightline or flash within line-of-sight of the active anchor.";

  return {
    pins,
    totalCorridorOccludedPct,
    historicalEngagementsDenied: totalDenied,
    duelRaysHitTotal,
    duelRaysEvaluatedTotal,
    smokeDurationSec: SMOKE_DURATION_SEC,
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

/**
 * The clock of something that happens in a round. The timer ends at 100 s and the round goes on only
 * when the spike is down, so a peek or a smoke from then on has no clock to read.
 */
export function describeClock(elapsedSec: number): string {
  return isAfterTimer(elapsedSec) ? "post-plant" : formatRoundClock(elapsedSec);
}

/** "before 1:11", or "in post-plant" when the timer is over by then. */
export function clockPhrase(preposition: "before" | "around", elapsedSec: number): string {
  return isAfterTimer(elapsedSec) ? "in post-plant" : `${preposition} ${formatRoundClock(elapsedSec)}`;
}

export function isAfterTimer(elapsedSec: number): boolean {
  return Math.round(elapsedSec) >= 100;
}

function elapsedWithClock(elapsedSec: number): string {
  const clock = isAfterTimer(elapsedSec) ? "post-plant" : `clock ${formatRoundClock(elapsedSec)}`;
  return `T+${elapsedSec}s (${clock})`;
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
  parts.push(
    analysis.suppressed ? "not published" : `${analysis.matchedRounds} of ${countNoun(analysis.totalRounds, "round")}`
  );
  return parts.join(" · ");
}

export interface BriefingContext {
  source: SeriesSource;
  mapName: string;
  scope: string;
  /** Period filter in force; when set it replaces the profile's full list of stages in the report. */
  event: string;
  /** Economy filter in force. Stage comparisons always cover all economies, so a report on one tier says so. */
  economy?: EconomyTier | "all";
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

/** One reading of an Operator hold, shared by every report so two sections cannot give opposite advice. */
export function holdStance(winPct: number): "challenge" | "contest" | "deny" {
  if (winPct <= 35) return "challenge";
  return winPct >= 55 ? "deny" : "contest";
}

export function selfScoutAnchorAdvice(player: string, kills: number, duelCount: number, winPct: number): string {
  const stance = holdStance(winPct);
  if (stance === "challenge") {
    return `${player} loses this angle (${kills} of ${duelCount}): rotate off it or pair with support to trade.`;
  }
  if (stance === "deny") {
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
  targetSec: number | null
): string {
  const beforeClause = targetSec !== null ? ` ${clockPhrase("before", targetSec)}` : "";
  const stance = holdStance(winPct);
  if (duelCount < 5) {
    if (stance === "challenge") {
      return `Challenge ${zone} (${player}): early read (${kills} of ${duelCount}, small sample), apply pressure or trade it.`;
    }
    if (stance === "deny") {
      return `Deny ${zone} (${player})${beforeClause}: early read (${kills} of ${duelCount}, small sample).`;
    }
    return `Contest ${zone} (${player}) with utility${beforeClause}: early read (${kills} of ${duelCount}, small sample).`;
  }
  if (stance === "challenge") {
    return `Challenge ${zone} (${player}): loses this angle (${kills} of ${duelCount}), apply pressure or trade it.`;
  }
  if (stance === "deny") {
    if (duelCount < 10) {
      return `Deny ${zone} (${player})${beforeClause}: favorable hold (${kills} of ${duelCount}, moderate sample).`;
    }
    return `Deny ${zone} (${player})${beforeClause}: strong hold (${kills} of ${duelCount}).`;
  }
  return `Contest ${zone} (${player}) with utility${beforeClause}: even matchup (${kills} of ${duelCount}).`;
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
  const stageScope = context.economy && context.economy !== "all" ? ", all economies" : "";

  const warnings: string[] = [];
  if (analysis.suppressed) {
    warnings.push("This slice is not published in the aggregate build because it, or one it would reveal, has too few rounds. Widen the economy or stage filter.");
  } else if (matchedRounds < REPORT_THRESHOLDS.smallSampleRounds) {
    warnings.push(
      `Small sample: ${countNoun(matchedRounds, "round")} in this slice. Treat every rate as directional, not as a tendency.`
    );
  }
  if (duels === 0 && !analysis.suppressed) {
    warnings.push("No Operator duels recorded in this slice, so the sniper section has nothing to report.");
  } else if (duels > 0 && duels < REPORT_THRESHOLDS.lowDuels) {
    warnings.push(`Only ${countNoun(duels, "Operator duel")} in this slice. Sniper rates are low confidence.`);
  }

  const headline = `Scouting report: ${seriesMeta.teamName} on ${mapName}`;
  const summary = analysis.suppressed
    ? `No numbers for this slice: ${scope}.`
    : matchedRounds === 0
      ? `No rounds match this slice (${scope}).`
      : isSelfScout
        ? `Self-scout view: ${seriesMeta.teamName} won ${pct(matchedWinRatePct)} of ${countNoun(matchedRounds, "round")} in this slice (showing what opponents can read). Events: ${events}.`
        : `${seriesMeta.teamName} won ${pct(matchedWinRatePct)} of ${countNoun(matchedRounds, "round")} in this slice. Events: ${events}.`;

  // Priority-ordered deterministic key takeaways (max 3), each sample-gated and citing sample sizes.
  const keyTakeaways: string[] = [];
  if (!analysis.suppressed) {
    const primaryAnchor = selectTakeawayAnchor(operatorProfile.anchors);
    if (primaryAnchor && duels >= REPORT_THRESHOLDS.lowDuels) {
      const peekRef = primaryAnchor.p25PeekSec ?? primaryAnchor.medianPeekSec;
      const targetSec =
        typeof peekRef === "number" && Number.isFinite(peekRef)
          ? Math.max(2, Math.round(peekRef) - 3)
          : null;
      const kills = anchorKills(primaryAnchor);
      const duelDetail = `won ${kills} of ${countNoun(primaryAnchor.duelCount, "Op duel")} there (${primaryAnchor.duelCount} of ${countNoun(duels, "Op duel")})`;
      const timingPhrase =
        primaryAnchor.medianPeekSec !== null
          ? ` ${clockPhrase("around", primaryAnchor.medianPeekSec)}`
          : "";
      keyTakeaways.push(
        isSelfScout
          ? `Opponents can expect ${primaryAnchor.primaryPlayer} at ${primaryAnchor.zone}${timingPhrase}: ${duelDetail}. ${selfScoutAnchorAdvice(primaryAnchor.primaryPlayer, kills, primaryAnchor.duelCount, primaryAnchor.firstKillWinPct)}`
          : `${opponentAnchorAdvice(primaryAnchor.primaryPlayer, primaryAnchor.zone, kills, primaryAnchor.duelCount, primaryAnchor.firstKillWinPct, targetSec)} (${primaryAnchor.duelCount} of ${countNoun(duels, "Op duel")})`
      );
    }

    const primarySetup = signatureSetups[0];
    if (primarySetup && primarySetup.roundCount >= REPORT_THRESHOLDS.lowSetupRounds && keyTakeaways.length < 3) {
      keyTakeaways.push(
        isSelfScout
          ? `Your ${primarySetup.label}: ${setupUsePhrase(primarySetup.abilities)} ${pct(primarySetup.frequencyPct)} of rounds (${primarySetup.roundCount}/${matchedRounds} rounds, ${pct(primarySetup.winRatePct)} win rate). Easy to anti-strat, add a timing variation.`
          : `Prep against ${primarySetup.label}: ${setupUsePhrase(primarySetup.abilities)} ${pct(primarySetup.frequencyPct)} of rounds (${primarySetup.roundCount}/${matchedRounds} rounds, ${pct(primarySetup.winRatePct)} win rate) ${clockPhrase("around", primarySetup.medianTimestampSec)}.`
      );
    }

    const economy = summarizeOperatorEconomy(operatorProfile.economyCurve);
    const economyRounds = (economy.reachesHalf ?? economy.highest)?.opRounds ?? 0;
    if (economyRounds >= 5 && keyTakeaways.length < 3) {
      keyTakeaways.push(
        `${isSelfScout ? "Your" : "Their"} Op-in-hand rate ${describeOperatorEconomy(operatorProfile.economyCurve)}.`
      );
    }

    if (stageShift?.status === "compared" && keyTakeaways.length < 3) {
      if (stageShift.opBuyRate.notable) {
        keyTakeaways.push(
          `Stage shift (${stageShift.fromEvent} -> ${stageShift.toEvent}${stageScope}): rounds with an Operator in hand moved ${pct(stageShift.opBuyRate.fromPct)} (${stageShift.opBuyRate.fromCount}/${stageShift.opBuyRate.fromTotal} rounds) -> ${pct(stageShift.opBuyRate.toPct)} (${stageShift.opBuyRate.toCount}/${stageShift.opBuyRate.toTotal} rounds).`
        );
      } else if (stageShift.winRate.notable) {
        keyTakeaways.push(
          `Stage shift (${stageShift.fromEvent} -> ${stageShift.toEvent}${stageScope}): round win rate moved ${pct(stageShift.winRate.fromPct)} (${stageShift.winRate.fromCount}/${stageShift.winRate.fromTotal} rounds) -> ${pct(stageShift.winRate.toPct)} (${stageShift.winRate.toCount}/${stageShift.winRate.toTotal} rounds).`
        );
      } else if (stageShift.persistentSetups.length > 0) {
        const topPersist = stageShift.persistentSetups[0]!;
        keyTakeaways.push(
          `Cross-stage habit (${stageShift.fromEvent} -> ${stageShift.toEvent}${stageScope}): ${topPersist.label} persisted at ${pct(topPersist.fromFrequencyPct)} (${describeStageCount(topPersist, "from", stageShift.fromRounds)}) and ${pct(topPersist.toFrequencyPct)} (${describeStageCount(topPersist, "to", stageShift.toRounds)}).`
        );
      }
    }
  }
  if (keyTakeaways.length === 0) {
    keyTakeaways.push(
      analysis.suppressed
        ? "No calls for this slice: its numbers are not published. Widen economy or period filters."
        : `Insufficient sample (${countNoun(matchedRounds, "round")}, ${countNoun(duels, "duel")}): widen economy or period filters before making match calls.`
    );
  }

  const utilityBullets: string[] = [];
  const topHotspot = heatmap.hotspots[0];
  if (topHotspot) {
    utilityBullets.push(
      `Most utility activity around ${topHotspot.nearestCallout} (remote and placed abilities counted at cast position): ${topHotspot.eventCount} of ${countNoun(heatmap.sampleCount, "cast")} across ${countNoun(matchedRounds, "round")}.`
    );
  }
  for (const setup of signatureSetups.slice(0, 3)) {
    const lowN = setup.roundCount < REPORT_THRESHOLDS.lowSetupRounds ? " (low n)" : "";
    const pinned = source !== "simulated" && source !== "imported" ? casterPinnedAbilitiesIn(setup.abilities) : [];
    const castNote = pinned.length > 0 ? ` [cast position: ${pinned.join(", ")}]` : "";
    utilityBullets.push(
      `${setup.label}${lowN}: ${setupUsePhrase(setup.abilities)} ${pct(setup.frequencyPct)} of rounds (${setup.roundCount}/${matchedRounds} rounds), median clock ${describeClock(setup.medianTimestampSec)} (T+${setup.medianTimestampSec}s), ${setup.abilities.join(", ")}${castNote}. ${seriesMeta.teamName} won ${pct(setup.winRatePct)} of those ${setup.roundCount} rounds.`
    );
  }
  if (stageShift?.status === "compared" && stageShift.persistentSetups.length > 0) {
    const topPersist = stageShift.persistentSetups[0]!;
    utilityBullets.push(
      `Recurring setup (${stageShift.fromEvent} -> ${stageShift.toEvent}${stageScope}): ${topPersist.label} appeared in ${pct(topPersist.fromFrequencyPct)} (${describeStageCount(topPersist, "from", stageShift.fromRounds)}) vs ${pct(topPersist.toFrequencyPct)} (${describeStageCount(topPersist, "to", stageShift.toRounds)}).`
    );
  }
  if (utilityBullets.length === 0) {
    utilityBullets.push(
      analysis.suppressed
        ? "Utility setups are not published for this slice."
        : "No utility setup repeats across enough rounds in this slice."
    );
  }

  const operatorBullets: string[] = [];
  if (analysis.suppressed) {
    operatorBullets.push("Operator rounds and duels are not published for this slice.");
  } else if (duels === 0) {
    operatorBullets.push(
      `No Operator duels recorded. Operator in hand in ${operatorProfile.opBuyRounds} of ${countNoun(operatorProfile.totalRounds, "round")}.`
    );
  } else {
    operatorBullets.push(
      `Operator in hand in ${pct(operatorProfile.opBuyRatePct)} of rounds (${operatorProfile.opBuyRounds}/${operatorProfile.totalRounds} rounds). Op duel win rate ${pct(operatorProfile.overallFirstKillPct)} over ${countNoun(duels, "duel")}.`
    );
    const economyText = describeOperatorEconomy(operatorProfile.economyCurve);
    if (economyText) operatorBullets.push(`Op-in-hand rate ${economyText}.`);
    operatorBullets.push(
      `After first contact the sniper repositions in ${pct(operatorProfile.repositionRatePct)} of ${countNoun(duels, "duel")}.`
    );
    if (duels >= REPORT_THRESHOLDS.lowDuels) {
      operatorBullets.push(
        `Position concentration ${operatorProfile.predictabilityIndex}/100 across ${duels} duels (100 = always the same zone, 0 = spread evenly).`
      );
    }
    for (const anchor of operatorProfile.anchors.slice(0, 3)) {
      const peekText =
        anchor.medianPeekSec !== null
          ? `, median peek ${describeClock(anchor.medianPeekSec)} (T+${anchor.medianPeekSec}s)`
          : "";
      operatorBullets.push(
        `Anchor ${anchor.zone} (${anchor.primaryPlayer} on ${anchor.agents.join("/")}): ${countNoun(anchor.duelCount, "duel")}, Op duel win ${pct(anchor.firstKillWinPct)} of ${countNoun(anchor.duelCount, "duel")}${peekText}.`
      );
    }
  }

  const counterBullets: string[] = [];
  const simDuels = counterSim.anchorImpacts.reduce((sum, a) => sum + a.duelCount, 0);
  if (counterSim.pins.length > 0 && simDuels > 0) {
    counterBullets.push(counterSim.tacticalVerdict);
    const mappedLineSummary =
      counterSim.duelRaysEvaluatedTotal > 0
        ? ` Mapped duel lines cut: ${counterSim.duelRaysHitTotal} of ${countNoun(counterSim.duelRaysEvaluatedTotal, "duel")} (30-deg sectors, n>=3).`
        : " No 30-deg duel sectors meet the n>=3 threshold in this slice; corridor coverage only.";
    const deploySummary =
      counterSim.recommendedDeployWindowSec !== null
        ? ` Earliest deploy target: ${describeClock(counterSim.recommendedDeployWindowSec)} (T+${counterSim.recommendedDeployWindowSec}s, ${counterSim.smokeDurationSec}s smoke window).`
        : "";
    counterBullets.push(
      `Op corridors smoked: ${pct(counterSim.totalCorridorOccludedPct)} (smoke only, weighted by ${countNoun(simDuels, "duel")}).${mappedLineSummary}${deploySummary}`
    );
  } else {
    const topAnchor = selectTakeawayAnchor(operatorProfile.anchors);
    if (topAnchor) {
      const peekRef = topAnchor.p25PeekSec ?? topAnchor.medianPeekSec;
      const targetSec =
        typeof peekRef === "number" && Number.isFinite(peekRef)
          ? Math.max(2, Math.round(peekRef) - 3)
          : null;
      const deadline =
        targetSec !== null
          ? ` ${isAfterTimer(targetSec) ? "in post-plant" : `before clock ${formatRoundClock(targetSec)}`} (T+${targetSec}s)`
          : "";
      const kills = anchorKills(topAnchor);
      const { highest } = summarizeOperatorEconomy(operatorProfile.economyCurve);
      const whenArmed = highest
        ? ` Applies when ${seriesMeta.teamName} has an Operator in hand; that rate is highest at ${highest.label} team credits (${highest.opRounds}/${highest.totalRounds} rounds).`
        : "";
      const selfScoutRisk =
        holdStance(topAnchor.firstKillWinPct) === "challenge"
          ? `Expect opponents to challenge ${topAnchor.zone}: ${topAnchor.primaryPlayer} won ${kills} of ${countNoun(topAnchor.duelCount, "Op duel")} there.`
          : `Expect opponents to smoke ${topAnchor.zone}${deadline} (${countNoun(topAnchor.duelCount, "duel")}).`;
      counterBullets.push(
        `${
          isSelfScout
            ? selfScoutRisk
            : opponentAnchorAdvice(
                topAnchor.primaryPlayer,
                topAnchor.zone,
                kills,
                topAnchor.duelCount,
                topAnchor.firstKillWinPct,
                targetSec
              )
        }${whenArmed}`
      );
    }
    const topSetup = signatureSetups[0];
    if (topSetup) {
      counterBullets.push(
        isSelfScout
          ? `Your ${topSetup.label} repeats ${clockPhrase("around", topSetup.medianTimestampSec)} (${topSetup.roundCount}/${matchedRounds} rounds); vary timing or site assignment to reduce opponent counter-prep.`
          : `Bait or delay ${topSetup.label} ${clockPhrase("around", topSetup.medianTimestampSec)} before committing site-hit utility (${topSetup.roundCount}/${matchedRounds} rounds).`
      );
    }
    if (counterBullets.length === 0) {
      counterBullets.push(
        analysis.suppressed
          ? "No counter for this slice: its numbers are not published."
          : "Not enough repeated setups or Operator anchors in this slice to recommend a counter."
      );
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
