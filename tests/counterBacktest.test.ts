import { describe, expect, it } from "vitest";
import flyQuestRedHavenProfile from "@/data/aggregates/profiles/grid_flyquest-red_haven.json";
import g2HavenProfile from "@/data/aggregates/profiles/grid_g2-esports_haven.json";
import cloud9LotusProfile from "@/data/aggregates/profiles/grid_cloud9-gc_lotus.json";
import havenMap from "@/data/aggregates/maps/haven.json";
import lotusMap from "@/data/aggregates/maps/lotus.json";
import {
  describeHoldoutComparison,
  runStageHoldoutBacktest,
} from "@/domain/engines/counterBacktest";
import type { AggregateProfile, LoadedSeries, SeriesCatalogEntry } from "@/domain/seriesSources";
import type {
  OperatorDuel,
  RoundTelemetry,
  SeriesTelemetry,
  TacticalMapBlueprint,
} from "@/domain/types";

const flyQuestProfile = flyQuestRedHavenProfile as unknown as AggregateProfile;
const g2Profile = g2HavenProfile as unknown as AggregateProfile;
const cloud9Profile = cloud9LotusProfile as unknown as AggregateProfile;
const havenBlueprint = havenMap as unknown as TacticalMapBlueprint;
const lotusBlueprint = lotusMap as unknown as TacticalMapBlueprint;

function snapshotBundle(
  profile: AggregateProfile,
  blueprint: TacticalMapBlueprint
): LoadedSeries {
  return { kind: "snapshot", entry: profile.entry, profile, blueprint };
}

function makeDuel(roundNumber: number, event: string, timestampSec: number, anchorX: number): OperatorDuel {
  return {
    id: `${event}-duel-${roundNumber}`,
    roundNumber,
    timestampSec,
    player: "Test Operator",
    agent: "Jett",
    anchor: { x: anchorX, y: 0.45 },
    aimAngleDeg: event === "Stage One" ? 0 : 180,
    fovDeg: 40,
    duelDist: 0.25,
    zone: "A",
    firstContact: true,
    killSecured: roundNumber % 2 === 0,
    repositioned: false,
  };
}

function seriesBundle(trainDuels: number, holdoutDuels: number): LoadedSeries {
  const rounds: RoundTelemetry[] = [];
  let roundNumber = 0;
  for (const [event, count, anchorX] of [
    ["Stage One", trainDuels, 0.2],
    ["Stage Two", holdoutDuels, 0.7],
  ] as const) {
    for (let index = 0; index < count; index += 1) {
      roundNumber += 1;
      rounds.push({
        roundNumber,
        side: "defense",
        economy: "full_buy",
        teamCredits: 9000,
        won: index % 2 === 0,
        operatorBought: true,
        event,
        utilityEvents: [],
        operatorDuels: [makeDuel(roundNumber, event, 8 + index * 2, anchorX)],
      });
    }
  }

  const series: SeriesTelemetry = {
    seriesId: "test:stage-holdout",
    gridSeriesRef: "test fixture",
    tournament: "Stage One · Stage Two",
    circuit: "VCT",
    patch: "test",
    date: "2026-01-01",
    teamName: "Test Team",
    opponentName: "Test Opponent",
    mapId: "haven",
    rounds,
  };
  const entry: SeriesCatalogEntry = {
    seriesId: series.seriesId,
    source: "simulated",
    focus: "demo",
    teamName: series.teamName,
    opponentName: series.opponentName,
    mapId: series.mapId,
    mapName: "Haven",
    circuit: series.circuit,
    tournament: series.tournament,
    gridSeriesRef: series.gridSeriesRef,
    patch: series.patch,
    date: series.date,
    rounds: rounds.length,
  };
  return { kind: "series", entry, series, blueprint: havenBlueprint };
}

describe("runStageHoldoutBacktest", () => {
  it("returns insufficient-data for a single-stage Cloud9 Lotus profile", () => {
    const result = runStageHoldoutBacktest(snapshotBundle(cloud9Profile, lotusBlueprint));

    expect(result.status).toBe("insufficient-data");
    if (result.status !== "insufficient-data") return;
    expect(result.stageCount).toBe(1);
    expect(result.trainEvents).toEqual([]);
    expect(result.holdoutEvent).toBe(cloud9Profile.events?.[0]?.name);
    expect(result.trainDuels).toBe(0);
    expect(result.reason).toContain("At least two stages");
  });

  it("reports exact train and holdout duel counts below the minimum", () => {
    const result = runStageHoldoutBacktest(seriesBundle(4, 2));

    expect(result.status).toBe("insufficient-data");
    if (result.status !== "insufficient-data") return;
    expect(result.stageCount).toBe(2);
    expect(result.trainEvents).toEqual(["Stage One"]);
    expect(result.holdoutEvent).toBe("Stage Two");
    expect(result.trainDuels).toBe(4);
    expect(result.holdoutDuels).toBe(2);
    expect(result.reason).toContain("Training data has 4 duels");
    expect(result.reason).toContain("Holdout stage has 2 duels");
  });

  it.each([
    ["FlyQuest Red Haven", flyQuestProfile, havenBlueprint],
    ["G2 Haven", g2Profile, havenBlueprint],
  ] as const)("is finite and deterministic for the %s aggregate", (_label, profile, blueprint) => {
    const bundle = snapshotBundle(profile, blueprint);
    const result = runStageHoldoutBacktest(bundle);
    const repeated = runStageHoldoutBacktest(bundle);

    expect(repeated).toEqual(result);
    expect(result.trainEvents.length + 1).toBeGreaterThanOrEqual(2);
    if (result.status === "insufficient-data") {
      expect(result.stageCount).toBe(result.trainEvents.length + 1);
      expect(result.trainDuels < 5 || result.holdoutDuels < 5).toBe(true);
      return;
    }

    const numericResults = [
      result.trainDuels,
      result.holdoutDuels,
      result.smokeRadius,
      result.smokeDurationSec,
      result.optimizedCorridorOccludedPct,
      result.baselineCorridorOccludedPct,
      result.corridorDeltaPct,
      result.holdoutRaysHit,
      result.holdoutRaysTotal,
      result.baselineRaysHit,
      ...result.optimizedPins.flatMap((pin) => [pin.x, pin.y, pin.deployTimeSec]),
      result.baselinePin.x,
      result.baselinePin.y,
      result.baselinePin.deployTimeSec,
    ];
    expect(numericResults.every(Number.isFinite)).toBe(true);
    expect(result.holdoutRayCoveragePct === null || Number.isFinite(result.holdoutRayCoveragePct)).toBe(true);
    expect(result.baselineRayCoveragePct === null || Number.isFinite(result.baselineRayCoveragePct)).toBe(true);
    expect(result.holdoutWindowMatchPct === null || Number.isFinite(result.holdoutWindowMatchPct)).toBe(true);
    expect(result.baselineWindowMatchPct === null || Number.isFinite(result.baselineWindowMatchPct)).toBe(true);
  });

  it("keeps train pins isolated from holdout changes and computes the corridor delta consistently", () => {
    const bundle = seriesBundle(6, 6);
    const result = runStageHoldoutBacktest(bundle);
    expect(result.status).toBe("evaluated");
    if (result.status !== "evaluated" || bundle.kind !== "series") return;

    const alteredBundle: LoadedSeries = {
      ...bundle,
      series: {
        ...bundle.series,
        rounds: bundle.series.rounds.map((round) =>
          round.event === result.holdoutEvent
            ? {
                ...round,
                operatorDuels: round.operatorDuels.map((duel, index) => ({
                  ...duel,
                  anchor: { x: 0.8, y: 0.75 },
                  aimAngleDeg: (duel.aimAngleDeg + 137) % 360,
                  timestampSec: 75 - index * 2,
                })),
              }
            : round
        ),
      },
    };
    const altered = runStageHoldoutBacktest(alteredBundle);
    expect(altered.status).toBe("evaluated");
    if (altered.status !== "evaluated") return;

    expect(altered.optimizedPins).toEqual(result.optimizedPins);
    expect(altered.baselinePin).toEqual(result.baselinePin);
    expect(result.baselinePin.deployTimeSec).toBe(result.optimizedPins[0]?.deployTimeSec);
    expect(result.corridorDeltaPct).toBe(
      Number((result.optimizedCorridorOccludedPct - result.baselineCorridorOccludedPct).toFixed(1))
    );
  });

  it("uses the requested two-pin train-only optimization plan", () => {
    const result = runStageHoldoutBacktest(seriesBundle(6, 6), "defense", { pinCount: 2 });

    expect(result.status).toBe("evaluated");
    if (result.status !== "evaluated") return;
    expect(result.pinCount).toBe(2);
    expect(result.optimizedPins.length).toBeGreaterThan(0);
    expect(result.baselinePins).toBeDefined();
    expect(result.baselinePins!.length).toBeLessThanOrEqual(2);
    expect(result.baselinePin.deployTimeSec).toBe(result.optimizedPins[0]?.deployTimeSec);
  });

  it("enforces crossing clearance on the midpoint baseline pin", () => {
    const bundle = seriesBundle(6, 6);
    const result = runStageHoldoutBacktest(bundle, "defense", { pinCount: 1 });
    expect(result.status).toBe("evaluated");
    if (result.status !== "evaluated") return;

    const minClearance = result.smokeRadius + 0.01 - 1e-6;
    const dist = Math.hypot(result.baselinePin.x - 0.2, result.baselinePin.y - 0.45);
    expect(dist).toBeGreaterThanOrEqual(minClearance);
  });

  it("selects the latest qualifying stage on FlyQuest Red Haven and records skipped later stages", () => {
    const result = runStageHoldoutBacktest(snapshotBundle(flyQuestProfile, havenBlueprint));
    expect(result.status).toBe("evaluated");
    if (result.status !== "evaluated") return;

    expect(result.holdoutEvent).toContain("Split 1 2026");
    expect(result.skippedLaterEvents?.some((ev) => ev.includes("Split 2 2026"))).toBe(true);
    expect(result.trainDuels).toBeGreaterThanOrEqual(20);
    expect(result.holdoutDuels).toBeGreaterThanOrEqual(35);
    expect(result.baselinePins?.length).toBe(result.optimizedPins.length);
  });

  it("matches baselinePins count to optimizedPins count for 2-pin evaluation on multi-anchor snapshots", () => {
    const result = runStageHoldoutBacktest(snapshotBundle(flyQuestProfile, havenBlueprint), "defense", {
      pinCount: 2,
    });
    expect(result.status).toBe("evaluated");
    if (result.status !== "evaluated") return;

    expect(result.baselinePins).toBeDefined();
    expect(result.baselinePins!.length).toBeLessThanOrEqual(2);
    expect(result.baselinePins!.length).toBe(result.optimizedPins.length);
  });
});

describe("holdout comparison wording", () => {
  it("claims no gain when both smokes cut the same number of duel lines", () => {
    expect(
      describeHoldoutComparison({ holdoutRaysHit: 4, baselineRaysHit: 4, corridorDeltaPct: 0.7 })
    ).toEqual({ tone: "neutral", text: "No clear difference from the baseline" });
  });

  it("reports a clear corridor gap in either direction when duel lines tie", () => {
    expect(
      describeHoldoutComparison({ holdoutRaysHit: 0, baselineRaysHit: 0, corridorDeltaPct: -23.6 })
    ).toEqual({ tone: "worse", text: "Covers 23.6 pts less corridor than the baseline" });
    expect(
      describeHoldoutComparison({ holdoutRaysHit: 0, baselineRaysHit: 0, corridorDeltaPct: 10.1 })
    ).toEqual({ tone: "better", text: "Covers 10.1 pts more corridor than the baseline" });
  });

  it("claims no gain when duel lines and corridor share disagree", () => {
    expect(
      describeHoldoutComparison({ holdoutRaysHit: 5, baselineRaysHit: 4, corridorDeltaPct: -0.4 }).tone
    ).toBe("neutral");
  });

  it("reports wins and losses in duel lines", () => {
    expect(
      describeHoldoutComparison({ holdoutRaysHit: 5, baselineRaysHit: 4, corridorDeltaPct: 3 })
    ).toEqual({ tone: "better", text: "Cuts 1 more duel line than the baseline" });
    expect(
      describeHoldoutComparison({ holdoutRaysHit: 1, baselineRaysHit: 4, corridorDeltaPct: -9 })
    ).toEqual({ tone: "worse", text: "Cuts 3 fewer duel lines than the baseline" });
  });
});
