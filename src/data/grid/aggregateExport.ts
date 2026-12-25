import type { ScoutAnalysisResult, SeriesTelemetry, TacticalMapBlueprint } from "@/domain/types";
import { DEFAULT_SCOUT_FILTER, runScoutAnalysis } from "@/domain/engines/scoutPipeline";
import {
  AGGREGATE_THRESHOLDS,
  SNAPSHOT_ECONOMIES,
  SNAPSHOT_SIDES,
  encodeHeatmapValues,
  snapshotKey,
  type AggregateProfile,
  type AggregateSnapshot,
  type SeriesCatalogEntry,
} from "@/domain/seriesSources";

export {
  AGGREGATE_THRESHOLDS,
  decodeHeatmapValues,
  encodeHeatmapValues,
  snapshotKey,
} from "@/domain/seriesSources";

/**
 * Reduces a full per-cast profile to result snapshots (one per side x economy) that hold only
 * counts, rates, smoothed densities and summaries of groups above the thresholds in
 * AGGREGATE_THRESHOLDS. Nothing here identifies a single round, cast, kill or position, so the
 * output can be committed without redistributing the licensed GRID data (see CONTRACT.md).
 */
export function buildAggregateProfile(
  series: SeriesTelemetry,
  blueprint: TacticalMapBlueprint,
  entry: SeriesCatalogEntry
): AggregateProfile | null {
  if (series.rounds.length < AGGREGATE_THRESHOLDS.minProfileRounds) return null;

  const snapshots: Record<string, AggregateSnapshot | null> = {};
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
      snapshots[snapshotKey(side, economy)] =
        result.matchedRounds < AGGREGATE_THRESHOLDS.minSnapshotRounds ? null : toSnapshot(result);
    }
  }

  // Period slices: one snapshot per side for each stage with enough rounds, all economies only.
  const events = (allEvents ?? []).filter((e) => e.rounds >= AGGREGATE_THRESHOLDS.minSnapshotRounds);
  for (const { name } of events) {
    for (const side of SNAPSHOT_SIDES) {
      const result = runScoutAnalysis(
        series,
        { ...DEFAULT_SCOUT_FILTER, side, economy: "all", event: name, phase: "all", agent: "all", utilityCategory: "all", maxClockSec: 100 },
        [],
        blueprint
      );
      snapshots[snapshotKey(side, "all", name)] =
        result.matchedRounds < AGGREGATE_THRESHOLDS.minSnapshotRounds ? null : toSnapshot(result);
    }
  }

  return {
    kind: "sightline-aggregate",
    version: 1,
    entry: { ...entry, source: "aggregate" },
    availableAgents,
    events,
    snapshots,
  };
}

function toSnapshot(result: ScoutAnalysisResult): AggregateSnapshot {
  const { values, ...heatmapMeta } = result.heatmap;
  const denseEnough = result.heatmap.sampleCount >= AGGREGATE_THRESHOLDS.minHeatmapSamples;
  const { anchors, ...operatorSummary } = result.operatorProfile;

  return {
    matchedRounds: result.matchedRounds,
    totalRounds: result.totalRounds,
    matchedWinRatePct: result.matchedWinRatePct,
    heatmap: {
      ...heatmapMeta,
      hotspots: denseEnough ? heatmapMeta.hotspots : [],
      encodedValues: denseEnough ? encodeHeatmapValues(values, result.heatmap.maxDensity) : "",
    },
    signatureSetups: result.signatureSetups
      .filter((s) => s.roundCount >= AGGREGATE_THRESHOLDS.minSetupRounds)
      .map((s) => ({ ...s, sampleEvents: [] })),
    operatorProfile: {
      ...operatorSummary,
      anchors: anchors
        .filter((a) => a.duelCount >= AGGREGATE_THRESHOLDS.minAnchorDuels)
        .map((a) => {
          const copy: Partial<typeof a> = { ...a };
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
