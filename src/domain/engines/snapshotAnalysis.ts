import type {
  CounterPin,
  CircuitType,
  ScoutAnalysisResult,
  ScoutFilter,
  TacticalMapBlueprint,
} from "@/domain/types";
import {
  decodeHeatmapValues,
  snapshotKey,
  type AggregateProfile,
  type LoadedSeries,
} from "@/domain/seriesSources";
import { computeKdeHeatmap } from "@/domain/engines/kdeHeatmap";
import { buildOperatorProfile, findBuyTrigger } from "@/domain/engines/operatorProfiler";
import { formatSetupLabels } from "@/domain/engines/setupCluster";
import { computeSightlineOcclusion } from "@/domain/engines/sightlineRaycast";
import { runScoutAnalysis } from "@/domain/engines/scoutPipeline";

/**
 * Rebuilds a ScoutAnalysisResult from a committed aggregate snapshot. Only `side`, `economy` and
 * the period (`event`, all economies only) select a snapshot; phase, clock, agent and utility
 * filters need per-cast data and are ignored.
 * Sightlines are recomputed so counter pins still clip the Operator corridors.
 */
export function analyzeSnapshot(
  profile: AggregateProfile,
  blueprint: TacticalMapBlueprint,
  filter: ScoutFilter,
  counterPins: CounterPin[] = []
): ScoutAnalysisResult {
  const { entry } = profile;
  const seriesMeta = {
    seriesId: entry.seriesId,
    gridSeriesRef: entry.gridSeriesRef,
    tournament: entry.tournament,
    circuit: entry.circuit as CircuitType,
    patch: entry.patch,
    date: entry.date,
    teamName: entry.teamName,
    opponentName: entry.opponentName,
    mapId: entry.mapId,
  };
  const period = filter.event && filter.event !== "all" ? filter.event : undefined;
  const snap = period
    ? filter.economy === "all"
      ? profile.snapshots[snapshotKey(filter.side, "all", period)] ?? null
      : null
    : profile.snapshots[snapshotKey(filter.side, filter.economy)] ?? null;
  const availableEvents = profile.events ?? [];

  if (!snap) {
    return {
      seriesMeta,
      matchedRounds: 0,
      totalRounds: entry.rounds,
      matchedWinRatePct: 0,
      filteredUtilityEvents: [],
      filteredOperatorDuels: [],
      availableAgents: profile.availableAgents,
      availableEvents,
      heatmap: computeKdeHeatmap([], blueprint, 0),
      signatureSetups: [],
      operatorProfile: buildOperatorProfile([], [], blueprint.wallSegments, counterPins),
      snapshot: true,
      suppressed: true,
    };
  }

  const { encodedValues, ...heatmapMeta } = snap.heatmap;
  return {
    seriesMeta,
    matchedRounds: snap.matchedRounds,
    totalRounds: snap.totalRounds,
    matchedWinRatePct: snap.matchedWinRatePct,
    filteredUtilityEvents: [],
    filteredOperatorDuels: [],
    availableAgents: profile.availableAgents,
    availableEvents,
    heatmap: {
      ...heatmapMeta,
      values: decodeHeatmapValues(encodedValues, heatmapMeta.gridSize * heatmapMeta.gridSize),
    },
    signatureSetups: formatSetupLabels(snap.signatureSetups),
    operatorProfile: {
      ...snap.operatorProfile,
      ...findBuyTrigger(snap.operatorProfile.economyCurve),
      anchors: snap.operatorProfile.anchors.map((a) => ({
        ...a,
        sightline: computeSightlineOcclusion(a.anchor, a.aimAngleDeg, a.fovDeg, blueprint.wallSegments, counterPins),
      })),
    },
    snapshot: true,
    suppressed: false,
  };
}

/** One entry point for the workbench and the API routes, whatever the profile's source. */
export function analyzeLoadedSeries(
  loaded: LoadedSeries,
  filter: ScoutFilter,
  counterPins: CounterPin[] = []
): ScoutAnalysisResult {
  return loaded.kind === "snapshot"
    ? analyzeSnapshot(loaded.profile, loaded.blueprint, filter, counterPins)
    : runScoutAnalysis(loaded.series, filter, counterPins, loaded.blueprint);
}
