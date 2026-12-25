import type { LoadedSeries } from "@/domain/seriesSources";
import { findOptimalSmokePin, findOptimalSmokePlan } from "@/domain/engines/counterOptimizer";
import {
  SMOKE_DURATION_SEC,
  estimateSmokeWindowFraction,
  selectTakeawayAnchor,
} from "@/domain/engines/counterStrat";
import {
  rayCircleIntersection,
  raySegmentIntersection,
  computeSightlineOcclusion,
} from "@/domain/engines/sightlineRaycast";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { orderEventsChronologically } from "@/domain/engines/periodDrift";
import type {
  CounterPin,
  EventSample,
  OperatorAnchorProfile,
  ScoutAnalysisResult,
  Side,
  StageHoldoutBacktestResult,
  Vec2,
} from "@/domain/types";

interface BacktestOptions {
  smokeRadius?: number;
  pinCount?: 1 | 2;
  minDuels?: number;
}

interface RayTotals {
  hit: number;
  total: number;
}

function round1(value: number): number {
  return Number(value.toFixed(1));
}

function getStageEvents(bundle: LoadedSeries): EventSample[] {
  const events: EventSample[] =
    bundle.kind === "snapshot"
      ? (bundle.profile.events ?? []).map((event) => ({ ...event }))
      : (() => {
          const roundsByEvent = new Map<string, number>();
          for (const round of bundle.series.rounds) {
            if (round.event) {
              roundsByEvent.set(round.event, (roundsByEvent.get(round.event) ?? 0) + 1);
            }
          }
          return Array.from(roundsByEvent, ([name, rounds]) => ({ name, rounds }));
        })();
  const uniqueEvents = new Map<string, EventSample>();
  for (const event of events) {
    if (!uniqueEvents.has(event.name)) uniqueEvents.set(event.name, event);
  }
  return orderEventsChronologically([...uniqueEvents.values()], bundle.entry.tournament);
}

function analyzeSeriesEvents(
  bundle: Extract<LoadedSeries, { kind: "series" }>,
  side: Side | "all",
  eventNames: string[]
): ScoutAnalysisResult {
  const selectedEvents = new Set(eventNames);
  const rounds = bundle.series.rounds.filter(
    (round) => round.event !== undefined && selectedEvents.has(round.event)
  );
  return analyzeLoadedSeries(
    { ...bundle, series: { ...bundle.series, rounds } },
    { ...DEFAULT_SCOUT_FILTER, side }
  );
}

function analyzeSnapshotEvent(
  bundle: Extract<LoadedSeries, { kind: "snapshot" }>,
  side: Side | "all",
  event: string
): ScoutAnalysisResult {
  return analyzeLoadedSeries(bundle, { ...DEFAULT_SCOUT_FILTER, side, event });
}

function duelCount(analysis: ScoutAnalysisResult | undefined): number {
  const count = analysis?.operatorProfile.totalDuels ?? 0;
  return Number.isFinite(count) && count > 0 ? count : 0;
}

function makeInsufficientResult(
  side: Side | "all",
  stageCount: number,
  trainEvents: string[],
  holdoutEvent: string | null,
  trainDuels: number,
  holdoutDuels: number,
  reason: string
): StageHoldoutBacktestResult {
  return {
    status: "insufficient-data",
    side,
    stageCount,
    trainEvents,
    holdoutEvent,
    trainDuels,
    holdoutDuels,
    reason,
  };
}

function weightedCorridorOcclusion(
  anchors: OperatorAnchorProfile[],
  bundle: LoadedSeries,
  pins: CounterPin[]
): number {
  let weightedPct = 0;
  let totalDuels = 0;
  for (const anchor of anchors) {
    if (!Number.isFinite(anchor.duelCount) || anchor.duelCount <= 0) continue;
    const occlusion = computeSightlineOcclusion(
      anchor.anchor,
      anchor.aimAngleDeg,
      anchor.fovDeg,
      bundle.blueprint.wallSegments,
      pins
    ).occludedPct;
    weightedPct += occlusion * anchor.duelCount;
    totalDuels += anchor.duelCount;
  }
  return totalDuels > 0 ? round1(weightedPct / totalDuels) : 0;
}

function evaluateMappedRays(
  anchors: OperatorAnchorProfile[],
  bundle: LoadedSeries,
  pins: CounterPin[]
): RayTotals {
  let hit = 0;
  let total = 0;
  for (const anchor of anchors) {
    for (const bin of anchor.duelAngleBins ?? []) {
      if (
        !Number.isFinite(bin.angleDeg) ||
        !Number.isFinite(bin.count) ||
        bin.count <= 0 ||
        !Number.isFinite(bin.medianDist) ||
        bin.medianDist <= 0
      ) {
        continue;
      }

      const angleRad = (bin.angleDeg * Math.PI) / 180;
      const direction = { x: Math.cos(angleRad), y: Math.sin(angleRad) };
      let wallDistance = Number.POSITIVE_INFINITY;
      for (const wall of bundle.blueprint.wallSegments) {
        const distance = raySegmentIntersection(anchor.anchor, direction, wall);
        if (distance !== null && distance > 1e-4 && distance < wallDistance) {
          wallDistance = distance;
        }
      }

      let smokeDistance = Number.POSITIVE_INFINITY;
      for (const pin of pins) {
        if (pin.kind !== "smoke") continue;
        const distance = rayCircleIntersection(
          anchor.anchor,
          direction,
          { x: pin.x, y: pin.y },
          pin.radius
        );
        if (distance !== null && distance < smokeDistance) smokeDistance = distance;
      }

      total += bin.count;
      if (smokeDistance <= bin.medianDist && smokeDistance < wallDistance) {
        hit += bin.count;
      }
    }
  }
  return { hit, total };
}

function coveragePct(hit: number, total: number): number | null {
  return total > 0 ? round1((hit / total) * 100) : null;
}

function weightedWindowMatchPct(
  anchors: OperatorAnchorProfile[],
  pins: CounterPin[]
): number | null {
  if (pins.length === 0) return null;
  let weightedFraction = 0;
  let totalDuels = 0;
  for (const anchor of anchors) {
    if (!Number.isFinite(anchor.duelCount) || anchor.duelCount <= 0) continue;
    const fractions = pins
      .map((pin) =>
        estimateSmokeWindowFraction(
          pin.deployTimeSec,
          SMOKE_DURATION_SEC,
          anchor.p25PeekSec,
          anchor.medianPeekSec,
          anchor.p75PeekSec
        )
      )
      .filter((fraction): fraction is number => fraction !== null);
    if (fractions.length === 0) continue;
    const anchorFraction = fractions.reduce((sum, fraction) => sum + fraction, 0) / fractions.length;
    weightedFraction += anchorFraction * anchor.duelCount;
    totalDuels += anchor.duelCount;
  }
  return totalDuels > 0 ? round1((weightedFraction / totalDuels) * 100) : null;
}

function createMidpointBaseline(
  anchor: OperatorAnchorProfile,
  bundle: LoadedSeries,
  smokeRadius: number,
  deployTimeSec: number
): CounterPin {
  const angleRad = (anchor.aimAngleDeg * Math.PI) / 180;
  const direction: Vec2 = { x: Math.cos(angleRad), y: Math.sin(angleRad) };
  let wallHit = Number.POSITIVE_INFINITY;
  for (const wall of bundle.blueprint.wallSegments) {
    const distance = raySegmentIntersection(anchor.anchor, direction, wall);
    if (distance !== null && distance > 1e-4 && distance < wallHit) wallHit = distance;
  }
  if (!Number.isFinite(wallHit)) wallHit = 0.44;
  const distance = Math.min(wallHit * 0.5, 0.22);
  return {
    id: "baseline-midpoint",
    kind: "smoke",
    x: anchor.anchor.x + direction.x * distance,
    y: anchor.anchor.y + direction.y * distance,
    radius: smokeRadius,
    deployTimeSec,
  };
}

export function runStageHoldoutBacktest(
  bundle: LoadedSeries,
  side: Side | "all" = "defense",
  options?: BacktestOptions
): StageHoldoutBacktestResult {
  const smokeRadius =
    typeof options?.smokeRadius === "number" && Number.isFinite(options.smokeRadius)
      ? Math.max(0, options.smokeRadius)
      : 0.068;
  const pinCount: 1 | 2 = options?.pinCount === 2 ? 2 : 1;
  const minDuels =
    typeof options?.minDuels === "number" && Number.isFinite(options.minDuels)
      ? Math.max(0, Math.floor(options.minDuels))
      : 5;
  const stages = getStageEvents(bundle);
  const stageCount = stages.length;
  const trainStages = stages.slice(0, -1);
  const trainEvents = trainStages.map((stage) => stage.name);
  const lastStage = stages[stageCount - 1];
  const holdoutEvent = lastStage?.name ?? null;

  let trainDuels = 0;
  let holdoutAnalysis: ScoutAnalysisResult | undefined;
  let trainAnchors: OperatorAnchorProfile[] = [];

  if (bundle.kind === "snapshot") {
    const trainAnalyses = trainStages.map((stage) => ({
      stage,
      analysis: analyzeSnapshotEvent(bundle, side, stage.name),
    }));
    trainDuels = trainAnalyses.reduce((sum, stage) => sum + duelCount(stage.analysis), 0);
    const anchorStage = [...trainAnalyses]
      .filter((stage) => stage.analysis.operatorProfile.anchors.length > 0)
      .sort((a, b) => b.stage.rounds - a.stage.rounds)[0];
    trainAnchors = anchorStage?.analysis.operatorProfile.anchors ?? [];
    if (holdoutEvent) holdoutAnalysis = analyzeSnapshotEvent(bundle, side, holdoutEvent);
  } else {
    if (trainEvents.length > 0) {
      const analysis = analyzeSeriesEvents(bundle, side, trainEvents);
      trainDuels = duelCount(analysis);
      trainAnchors = analysis.operatorProfile.anchors;
    }
    if (holdoutEvent) holdoutAnalysis = analyzeSeriesEvents(bundle, side, [holdoutEvent]);
  }

  const holdoutDuels = duelCount(holdoutAnalysis);
  const holdoutAnchors = holdoutAnalysis?.operatorProfile.anchors ?? [];

  if (stageCount < 2) {
    return makeInsufficientResult(
      side,
      stageCount,
      trainEvents,
      holdoutEvent,
      trainDuels,
      holdoutDuels,
      `At least two stages are required for a leave-last-stage-out backtest; found ${stageCount}.`
    );
  }

  const reasons: string[] = [];
  if (trainDuels < minDuels) {
    reasons.push(`Training data has ${trainDuels} duels; at least ${minDuels} are required.`);
  }
  if (holdoutDuels < minDuels) {
    reasons.push(`Holdout stage has ${holdoutDuels} duels; at least ${minDuels} are required.`);
  }
  if (trainAnchors.length === 0) reasons.push("Training data has no Operator anchors.");
  if (holdoutAnchors.length === 0) reasons.push("Holdout stage has no Operator anchors.");
  if (reasons.length > 0) {
    return makeInsufficientResult(
      side,
      stageCount,
      trainEvents,
      holdoutEvent,
      trainDuels,
      holdoutDuels,
      reasons.join(" ")
    );
  }

  const primaryTrainAnchor = selectTakeawayAnchor(trainAnchors);
  if (!primaryTrainAnchor || !holdoutEvent) {
    return makeInsufficientResult(
      side,
      stageCount,
      trainEvents,
      holdoutEvent,
      trainDuels,
      holdoutDuels,
      "Training or holdout analysis did not provide a usable Operator anchor."
    );
  }

  const optimizedPins =
    pinCount === 1
      ? [findOptimalSmokePin(primaryTrainAnchor, bundle.blueprint, smokeRadius)]
      : findOptimalSmokePlan(trainAnchors, bundle.blueprint, smokeRadius, pinCount);
  const timingPin = optimizedPins[0] ?? findOptimalSmokePin(primaryTrainAnchor, bundle.blueprint, smokeRadius);
  const baselinePin = createMidpointBaseline(
    primaryTrainAnchor,
    bundle,
    smokeRadius,
    timingPin.deployTimeSec
  );

  const optimizedRays = evaluateMappedRays(holdoutAnchors, bundle, optimizedPins);
  const baselineRays = evaluateMappedRays(holdoutAnchors, bundle, [baselinePin]);
  const optimizedCorridorOccludedPct = weightedCorridorOcclusion(
    holdoutAnchors,
    bundle,
    optimizedPins
  );
  const baselineCorridorOccludedPct = weightedCorridorOcclusion(
    holdoutAnchors,
    bundle,
    [baselinePin]
  );

  return {
    status: "evaluated",
    side,
    trainEvents,
    holdoutEvent,
    trainDuels,
    holdoutDuels,
    smokeRadius,
    smokeDurationSec: SMOKE_DURATION_SEC,
    pinCount,
    optimizedPins,
    baselinePin,
    optimizedCorridorOccludedPct,
    baselineCorridorOccludedPct,
    corridorDeltaPct: round1(optimizedCorridorOccludedPct - baselineCorridorOccludedPct),
    holdoutRaysHit: optimizedRays.hit,
    holdoutRaysTotal: optimizedRays.total,
    holdoutRayCoveragePct: coveragePct(optimizedRays.hit, optimizedRays.total),
    baselineRaysHit: baselineRays.hit,
    baselineRayCoveragePct: coveragePct(baselineRays.hit, baselineRays.total),
    holdoutWindowMatchPct: weightedWindowMatchPct(holdoutAnchors, optimizedPins),
    baselineWindowMatchPct: weightedWindowMatchPct(holdoutAnchors, [baselinePin]),
  };
}