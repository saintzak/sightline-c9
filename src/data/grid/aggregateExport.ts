import type { EventSample, ScoutAnalysisResult, SeriesTelemetry, TacticalMapBlueprint } from "@/domain/types";
import { DEFAULT_SCOUT_FILTER, runScoutAnalysis } from "@/domain/engines/scoutPipeline";
import {
  AGGREGATE_THRESHOLDS,
  AGGREGATE_VERSION,
  HEATMAP_STEPS,
  SNAPSHOT_ECONOMIES,
  SNAPSHOT_SIDES,
  coarsenDensity,
  decodeHeatmapValues,
  encodeHeatmapValues,
  snapshotKey,
  type AggregateProfile,
  type AggregateSnapshot,
  type SeriesCatalogEntry,
} from "@/domain/seriesSources";
import { findBuyTrigger, mergeSmallCreditBuckets } from "@/domain/engines/operatorProfiler";
import { suppressComplementary, type CellSizes } from "@/data/grid/complementarySuppression";
import { recoverCasts, type RecoveredCast } from "@/data/grid/densityRecovery";

export {
  AGGREGATE_THRESHOLDS,
  decodeHeatmapValues,
  encodeHeatmapValues,
  snapshotKey,
} from "@/domain/seriesSources";

/**
 * Reduces a full per-cast profile to result snapshots (one per side x economy) that hold only
 * counts, rates, smoothed densities and summaries of groups above the thresholds in
 * AGGREGATE_THRESHOLDS. Slices and density grids that would let a withheld one be computed by
 * subtraction are withheld too, mean positions are blurred against the same attack, and a recovery
 * attempt runs against the density grids (see CONTRACT.md for what was tested). Returns null for a
 * profile that is too small to publish; throws when the recovery attempt pins down a cast.
 */
export function buildAggregateProfile(
  series: SeriesTelemetry,
  blueprint: TacticalMapBlueprint,
  entry: SeriesCatalogEntry
): AggregateProfile | null {
  if (series.rounds.length < AGGREGATE_THRESHOLDS.minProfileRounds) return null;

  const snapshots: Record<string, AggregateSnapshot | null> = {};
  /** True peak of every grid. Not published, but the recovery attempt below is given it. */
  const peaks: Record<string, number | undefined> = {};
  let availableAgents: string[] = [];
  let allEvents: AggregateProfile["events"] = [];
  for (const side of SNAPSHOT_SIDES) {
    for (const economy of SNAPSHOT_ECONOMIES) {
      const result = runScoutAnalysis(
        series,
        { ...DEFAULT_SCOUT_FILTER, side, economy, phase: "all", agent: "all", utilityCategory: "all", maxClockSec: 100 },
        [],
        blueprint
      );
      if (side === "all" && economy === "all") {
        availableAgents = result.availableAgents;
        allEvents = result.availableEvents;
      }
      peaks[snapshotKey(side, economy)] = result.heatmap.maxDensity;
      snapshots[snapshotKey(side, economy)] =
        result.matchedRounds < AGGREGATE_THRESHOLDS.minSnapshotRounds ? null : toSnapshot(result);
    }
  }

  // Period slices: one snapshot per side for each stage with enough rounds, all economies only.
  const events = listStages(allEvents ?? [], series.rounds.length);
  for (const { name } of events) {
    for (const side of SNAPSHOT_SIDES) {
      const result = runScoutAnalysis(
        series,
        { ...DEFAULT_SCOUT_FILTER, side, economy: "all", event: name, phase: "all", agent: "all", utilityCategory: "all", maxClockSec: 100 },
        [],
        blueprint
      );
      peaks[snapshotKey(side, "all", name)] = result.heatmap.maxDensity;
      snapshots[snapshotKey(side, "all", name)] =
        result.matchedRounds < AGGREGATE_THRESHOLDS.minSnapshotRounds ? null : toSnapshot(result);
    }
  }

  const sizes: CellSizes = (side, { economy, event }) => {
    const rounds = series.rounds.filter(
      (r) => r.side === side && (!economy || r.economy === economy) && (!event || r.event === event)
    );
    return { rounds: rounds.length, casts: rounds.reduce((sum, r) => sum + r.utilityEvents.length, 0) };
  };
  const suppressed = suppressComplementary(snapshots, events, sizes);
  if (!suppressed) return null;
  const recovered = findRecoverableCasts(suppressed.snapshots, peaks);
  if (recovered.length > 0) throw new Error(`${entry.seriesId}: ${recovered.length} cast positions can be recovered from the density grids`);

  return {
    kind: "sightline-aggregate",
    version: AGGREGATE_VERSION,
    entry: { ...entry, source: "aggregate" },
    availableAgents,
    events,
    snapshots: suppressed.snapshots,
  };
}

/**
 * Stages large enough to name. Their round counts are public, so what they leave out of the total
 * is public too: if that remainder is small, the smallest listed stage joins it.
 */
function listStages(stages: EventSample[], totalRounds: number): EventSample[] {
  const min = AGGREGATE_THRESHOLDS.minSnapshotRounds;
  const listed = stages.filter((e) => e.rounds >= min).sort((a, b) => b.rounds - a.rounds || a.name.localeCompare(b.name));
  const unlisted = totalRounds - listed.reduce((sum, e) => sum + e.rounds, 0);
  return unlisted > 0 && unlisted < min ? listed.slice(0, -1) : listed;
}

/** Uncertainty, in map widths, of the sum of the positions behind a published mean. */
const POSITION_SUM_STEP = 0.1;

/**
 * n * mean - (n - 1) * mean is one exact position, and slices that differ by a single duel or cast
 * are common. Rounding a mean over n positions to a grid of POSITION_SUM_STEP / n keeps large
 * groups sharp (n = 12: within 0.005) while any subtraction stays off by up to half the step.
 */
export function blurMeanPosition({ x, y }: { x: number; y: number }, n: number): { x: number; y: number } {
  const step = POSITION_SUM_STEP / n;
  const snap = (v: number) => Number((Math.round(v / step) * step).toFixed(4));
  return { x: snap(x), y: snap(y) };
}

/** Published clock times are rounded to this many seconds. */
export const CLOCK_STEP_SEC = 2;

/**
 * A median or quartile is the time of one duel or cast, and two slices that differ by a few duels
 * can tell which. Rounding leaves that time open within the step.
 */
export function coarsenClock(seconds: number): number {
  return Math.round(seconds / CLOCK_STEP_SEC) * CLOCK_STEP_SEC;
}

/** Largest grid the recovery attempt is run on. It pins down fewer casts the more of them overlap. */
export const RECOVERY_CHECK_MAX_CASTS = 200;
/** A recovered position counts when the fit places it more tightly than this, in map widths. */
export const RECOVERY_TOLERANCE = 0.01;

/**
 * Attacker's view of the density grids: every cast position that `recoverCasts` pins down from the
 * published values. `peaks` optionally hands the attacker the unpublished peak heights.
 */
export function findRecoverableCasts(
  snapshots: AggregateProfile["snapshots"],
  peaks: Record<string, number | undefined> = {}
): Array<RecoveredCast & { slice: string }> {
  return Object.entries(snapshots).flatMap(([slice, snap]) => {
    if (!snap?.heatmap.encodedValues || snap.heatmap.sampleCount > RECOVERY_CHECK_MAX_CASTS) return [];
    const { gridSize, bandwidth, sampleCount, encodedValues } = snap.heatmap;
    const peak = peaks[slice];
    const { casts } = recoverCasts({
      gridSize,
      bandwidth,
      sampleCount,
      values: decodeHeatmapValues(encodedValues, gridSize * gridSize),
      levels: HEATMAP_STEPS,
      overlapFloor: AGGREGATE_THRESHOLDS.minHeatmapOverlap,
      ...(peak ? { peak } : {}),
    });
    return casts.filter((c) => c.uncertainty < RECOVERY_TOLERANCE).map((c) => ({ ...c, slice }));
  });
}

function toSnapshot(result: ScoutAnalysisResult): AggregateSnapshot {
  const { values, maxDensity = 0, ...heatmapMeta } = result.heatmap;
  const denseEnough = result.heatmap.sampleCount >= AGGREGATE_THRESHOLDS.minHeatmapSamples;
  const { anchors, ...operatorSummary } = result.operatorProfile;
  const economyCurve = mergeSmallCreditBuckets(operatorSummary.economyCurve, AGGREGATE_THRESHOLDS.minCreditBucketRounds);

  return {
    matchedRounds: result.matchedRounds,
    totalRounds: result.totalRounds,
    matchedWinRatePct: result.matchedWinRatePct,
    heatmap: {
      ...heatmapMeta,
      hotspots: denseEnough ? heatmapMeta.hotspots.map((h) => ({ ...h, intensity: Number(coarsenDensity(h.intensity).toFixed(3)) })) : [],
      encodedValues: denseEnough ? encodeHeatmapValues(values, AGGREGATE_THRESHOLDS.minHeatmapOverlap / maxDensity) : "",
    },
    signatureSetups: result.signatureSetups
      .filter((s) => s.roundCount >= AGGREGATE_THRESHOLDS.minSetupRounds)
      .map((s) => ({
        ...s,
        centroid: blurMeanPosition(s.centroid, s.eventCount),
        medianTimestampSec: coarsenClock(s.medianTimestampSec),
        sampleEvents: [],
      })),
    operatorProfile: {
      ...operatorSummary,
      ...findBuyTrigger(economyCurve),
      economyCurve,
      anchors: anchors
        .filter((a) => a.duelCount >= AGGREGATE_THRESHOLDS.minAnchorDuels)
        .map((a) => {
          const copy: Partial<typeof a> = {
            ...a,
            anchor: blurMeanPosition(a.anchor, a.duelCount),
            medianPeekSec: a.medianPeekSec === null ? null : coarsenClock(a.medianPeekSec),
          };
          if (copy.p25PeekSec !== undefined) copy.p25PeekSec = coarsenClock(copy.p25PeekSec);
          if (copy.p75PeekSec !== undefined) copy.p75PeekSec = coarsenClock(copy.p75PeekSec);
          delete copy.sightline;
          if (a.duelCount < AGGREGATE_THRESHOLDS.minQuartileDuels) {
            delete copy.p25PeekSec;
            delete copy.p75PeekSec;
          }
          if (Array.isArray(copy.duelAngleBins)) {
            copy.duelAngleBins = copy.duelAngleBins
              .filter((b) => b.count >= AGGREGATE_THRESHOLDS.minBinDuels)
              .map((b) => ({
                angleDeg: (((Math.round(b.angleDeg / 30) * 30) % 360) + 360) % 360,
                count: b.count,
                medianDist: Math.round(b.medianDist * 100) / 100,
              }));
          }
          return copy as Omit<typeof a, "sightline">;
        }),
    },
  };
}

const BANNED_KEYS = new Set([
  "roundNumber",
  "utilityEvents",
  "operatorDuels",
  "duelDist",
  "filteredUtilityEvents",
  "filteredOperatorDuels",
  "sightline",
  "origin",
  "target",
  "values",
]);

/** Defence in depth for the exporter: names of any per-event or per-round fields left in the output. */
export function findEventRecordKeys(value: unknown, found = new Set<string>()): string[] {
  if (Array.isArray(value)) {
    for (const item of value) findEventRecordKeys(item, found);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (BANNED_KEYS.has(key)) found.add(key);
      findEventRecordKeys(child, found);
    }
  }
  return [...found].sort();
}

/** Defence in depth: counts any exported duelAngleBins entry with count below MIN_BIN_DUELS. */
export function findLowCountBins(value: unknown): number {
  let count = 0;
  if (Array.isArray(value)) {
    for (const item of value) count += findLowCountBins(item);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (key === "duelAngleBins" && Array.isArray(child)) {
        for (const bin of child) {
          if (
            bin &&
            typeof bin === "object" &&
            typeof (bin as { count?: unknown }).count === "number" &&
            (bin as { count: number }).count < AGGREGATE_THRESHOLDS.minBinDuels
          ) {
            count += 1;
          }
        }
      } else {
        count += findLowCountBins(child);
      }
    }
  }
  return count;
}
