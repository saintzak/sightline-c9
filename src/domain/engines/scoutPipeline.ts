import type {
  CounterPin,
  OperatorDuel,
  RoundPhase,
  RoundTelemetry,
  ScoutAnalysisResult,
  ScoutFilter,
  SeriesTelemetry,
  UtilityEvent,
} from "@/domain/types";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import { computeKdeHeatmap } from "@/domain/engines/kdeHeatmap";
import { detectSignatureSetups } from "@/domain/engines/setupCluster";
import { buildOperatorProfile } from "@/domain/engines/operatorProfiler";

export const DEFAULT_SCOUT_FILTER: ScoutFilter = {
  side: "defense",
  economy: "all",
  phase: "all",
  agent: "all",
  utilityCategory: "all",
  maxClockSec: 100,
};

export function classifyRoundPhase(timestampSec: number): RoundPhase {
  if (timestampSec <= 20) return "early";
  if (timestampSec <= 50) return "mid";
  return "late";
}

function matchesPhase(timestampSec: number, phase: RoundPhase | "all"): boolean {
  if (phase === "all") return true;
  return classifyRoundPhase(timestampSec) === phase;
}

export function runScoutAnalysis(
  series: SeriesTelemetry,
  filter: ScoutFilter,
  counterPins: CounterPin[] = []
): ScoutAnalysisResult {
  const blueprint = getMapBlueprint(series.mapId);
  const agentSet = new Set<string>();

  for (const round of series.rounds) {
    for (const ev of round.utilityEvents) agentSet.add(ev.agent);
    for (const duel of round.operatorDuels) agentSet.add(duel.agent);
  }

  const matchedRounds: RoundTelemetry[] = series.rounds.filter((round) => {
    if (filter.side !== "all" && round.side !== filter.side) return false;
    if (filter.economy !== "all" && round.economy !== filter.economy) return false;
    return true;
  });

  const filteredUtilityEvents: UtilityEvent[] = [];
  const filteredOperatorDuels: OperatorDuel[] = [];

  for (const round of matchedRounds) {
    for (const ev of round.utilityEvents) {
      if (ev.timestampSec > filter.maxClockSec) continue;
      if (!matchesPhase(ev.timestampSec, filter.phase)) continue;
      if (filter.agent !== "all" && ev.agent !== filter.agent) continue;
      if (
        filter.utilityCategory !== "all" &&
        ev.category !== filter.utilityCategory
      ) {
        continue;
      }
      filteredUtilityEvents.push(ev);
    }

    for (const duel of round.operatorDuels) {
      if (duel.timestampSec > filter.maxClockSec) continue;
      if (!matchesPhase(duel.timestampSec, filter.phase)) continue;
      if (filter.agent !== "all" && duel.agent !== filter.agent) continue;
      filteredOperatorDuels.push(duel);
    }
  }

  const wins = matchedRounds.filter((r) => r.won).length;
  const matchedWinRatePct =
    matchedRounds.length === 0
      ? 0
      : Number(((wins / matchedRounds.length) * 100).toFixed(1));

  const heatmap = computeKdeHeatmap(
    filteredUtilityEvents,
    series.mapId,
    matchedRounds.length
  );

  const signatureSetups = detectSignatureSetups(
    filteredUtilityEvents,
    matchedRounds
  );

  const operatorProfile = buildOperatorProfile(
    matchedRounds,
    filteredOperatorDuels,
    blueprint.wallSegments,
    counterPins
  );

  return {
    seriesMeta: {
      seriesId: series.seriesId,
      gridSeriesRef: series.gridSeriesRef,
      tournament: series.tournament,
      circuit: series.circuit,
      patch: series.patch,
      date: series.date,
      teamName: series.teamName,
      opponentName: series.opponentName,
      mapId: series.mapId,
    },
    matchedRounds: matchedRounds.length,
    totalRounds: series.rounds.length,
    matchedWinRatePct,
    filteredUtilityEvents,
    filteredOperatorDuels,
    availableAgents: Array.from(agentSet).sort(),
    heatmap,
    signatureSetups,
    operatorProfile,
  };
}
