import type {
  CounterPin,
  OperatorDuel,
  RoundPhase,
  RoundTelemetry,
  ScoutAnalysisResult,
  ScoutFilter,
  SeriesTelemetry,
  TacticalMapBlueprint,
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

/**
 * The scrubber covers the 100 s round timer. At its end ("Full") nothing is cut, so real GRID
 * post-plant utility (which can happen up to ~45 s after the timer stops) stays in the sample.
 */
function exceedsClock(timestampSec: number, maxClockSec: number): boolean {
  return maxClockSec < 100 && timestampSec > maxClockSec;
}

export function runScoutAnalysis(
  series: SeriesTelemetry,
  filter: ScoutFilter,
  counterPins: CounterPin[] = [],
  blueprint: TacticalMapBlueprint = getMapBlueprint(series.mapId)
): ScoutAnalysisResult {
  const agentSet = new Set<string>();
  const eventRounds = new Map<string, number>();

  for (const round of series.rounds) {
    if (round.event) eventRounds.set(round.event, (eventRounds.get(round.event) ?? 0) + 1);
    for (const ev of round.utilityEvents) agentSet.add(ev.agent);
    for (const duel of round.operatorDuels) agentSet.add(duel.agent);
  }

  const matchedRounds: RoundTelemetry[] = series.rounds.filter((round) => {
    if (filter.side !== "all" && round.side !== filter.side) return false;
    if (filter.economy !== "all" && round.economy !== filter.economy) return false;
    if (filter.event && filter.event !== "all" && round.event !== filter.event) return false;
    return true;
  });

  const filteredUtilityEvents: UtilityEvent[] = [];
  const filteredOperatorDuels: OperatorDuel[] = [];

  for (const round of matchedRounds) {
    for (const ev of round.utilityEvents) {
      if (exceedsClock(ev.timestampSec, filter.maxClockSec)) continue;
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
      if (exceedsClock(duel.timestampSec, filter.maxClockSec)) continue;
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
    blueprint,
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
    availableEvents: [...eventRounds.entries()]
      .map(([name, rounds]) => ({ name, rounds }))
      .sort((a, b) => b.rounds - a.rounds || a.name.localeCompare(b.name)),
    heatmap,
    signatureSetups,
    operatorProfile,
  };
}
