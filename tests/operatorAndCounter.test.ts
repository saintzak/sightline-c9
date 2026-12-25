import { describe, expect, it } from "vitest";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import {
  DEFAULT_SCOUT_FILTER,
  runScoutAnalysis,
} from "@/domain/engines/scoutPipeline";
import {
  SMOKE_DURATION_SEC,
  estimateSmokeWindowFraction,
  generateCoachBriefing,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import { buildOperatorProfile } from "@/domain/engines/operatorProfiler";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import type { CounterPin } from "@/domain/types";

describe("operatorProfiler, counterStrat, and coach briefing pipeline", () => {
  it("computes Operator profile, economy curve, and counter-smoke delta across curated VCT Ascent series", () => {
    const ascentSeries = CURATED_SERIES_LIST[0];
    expect(ascentSeries).toBeDefined();
    if (!ascentSeries) return;

    const analysis = runScoutAnalysis(ascentSeries, DEFAULT_SCOUT_FILTER);
    expect(analysis.matchedRounds).toBe(12);
    expect(analysis.operatorProfile.anchors.length).toBeGreaterThanOrEqual(1);
    expect(analysis.operatorProfile.economyCurve).toHaveLength(5);
    expect(analysis.signatureSetups.length).toBeGreaterThanOrEqual(1);

    const topAnchor = analysis.operatorProfile.anchors[0];
    expect(topAnchor).toBeDefined();
    if (!topAnchor) return;

    // Place smoke directly down the primary sniper's aim vector
    const rad = (topAnchor.aimAngleDeg * Math.PI) / 180;
    const counterPin: CounterPin = {
      id: "pin-smoke-1",
      kind: "smoke",
      x: Math.min(0.9, Math.max(0.1, topAnchor.anchor.x + Math.cos(rad) * 0.1)),
      y: Math.min(0.9, Math.max(0.1, topAnchor.anchor.y + Math.sin(rad) * 0.1)),
      radius: 0.068,
      deployTimeSec: Math.max(2, (topAnchor.medianPeekSec ?? 15) - 3),
    };

    const blueprint = getMapBlueprint(ascentSeries.mapId);
    const sim = simulateCounterStrats(
      analysis.operatorProfile.anchors,
      blueprint.wallSegments,
      [counterPin]
    );

    expect(sim.totalCorridorOccludedPct).toBeGreaterThan(25);
    expect(sim.anchorImpacts[0]?.smokeOccludedPct ?? 0).toBeGreaterThan(60);
    expect(sim.projectedFirstKillPct).toBeLessThanOrEqual(
      sim.baselineFirstKillPct
    );
    expect(sim.tacticalVerdict).toContain("smoke only");
    expect(sim.tacticalVerdict).not.toContain("flash + recon");
    expect(sim.tacticalVerdict).toContain(", capped at 94%");

    const report = generateCoachBriefing(analysis, sim);
    expect(report.sections).toHaveLength(3);
    expect(report.markdown).toContain(ascentSeries.teamName);
    expect(report.markdown).toContain(ascentSeries.gridSeriesRef);
  });

  it("never projects a higher Operator first-kill rate than the baseline", () => {
    const ascent = CURATED_SERIES_LIST[0]!;
    const blueprint = getMapBlueprint(ascent.mapId);
    const analysis = runScoutAnalysis(ascent, { ...DEFAULT_SCOUT_FILTER, side: "all" }, [], blueprint);
    const anchor = analysis.operatorProfile.anchors[0]!;
    // A sniper who has not won a single opening duel yet (seen in real GRID samples).
    const cold = { ...anchor, firstKillWinPct: 0 };
    const pin: CounterPin = { id: "miss", kind: "smoke", x: 0.02, y: 0.02, radius: 0.03, deployTimeSec: 5 };
    const sim = simulateCounterStrats([cold], blueprint.wallSegments, [pin]);
    expect(sim.baselineFirstKillPct).toBe(0);
    expect(sim.projectedFirstKillPct).toBeLessThanOrEqual(sim.baselineFirstKillPct);
    expect(sim.estimatedFirstKillDropPct).toBe(0);
    expect(sim.tacticalVerdict).not.toContain("capped at 94%");
  });

  it("reports capped smoke denial and deploys against the early p25 peek when available", () => {
    const ascent = CURATED_SERIES_LIST[0]!;
    const blueprint = getMapBlueprint(ascent.mapId);
    const analysis = runScoutAnalysis(ascent, DEFAULT_SCOUT_FILTER);
    const baseAnchor = analysis.operatorProfile.anchors[0]!;
    const anchor = { ...baseAnchor, p25PeekSec: 18 };
    const pin: CounterPin = {
      id: "full-smoke",
      kind: "smoke",
      x: anchor.anchor.x,
      y: anchor.anchor.y,
      radius: 2,
      deployTimeSec: 5,
    };
    const sim = simulateCounterStrats([anchor], blueprint.wallSegments, [pin]);

    expect(sim.anchorImpacts[0]?.combinedMitigationPct).toBe(94);
    expect(sim.historicalEngagementsDenied).toBe(sim.anchorImpacts[0]?.duelsDenied);
    expect(sim.smokeDurationSec).toBe(SMOKE_DURATION_SEC);
    expect(sim.tacticalVerdict).toContain("smoke only");
    expect(sim.tacticalVerdict).toContain(", capped at 94%");
    expect(sim.tacticalVerdict).toContain("early p25 Op peek at T+18s");
    expect(sim.tacticalVerdict).toContain("by T+15s");
  });

  it("estimates 18s smoke-window overlap from quartiles and handles missing or degenerate inputs", () => {
    expect(estimateSmokeWindowFraction(15, 18, 20, 30, 40)).toBeGreaterThan(0.4);
    expect(estimateSmokeWindowFraction(15, 18, 20, 30, 40)).toBeLessThan(0.7);
    expect(estimateSmokeWindowFraction(80, 18, 10, 20, 30)).toBe(0);
    expect(estimateSmokeWindowFraction(10, 18, undefined, 25, 40)).toBeNull();
    expect(estimateSmokeWindowFraction(10, 18, 20, null, 40)).toBeNull();
    expect(estimateSmokeWindowFraction(10, 18, 20, 20, 20)).toBe(1);
    expect(estimateSmokeWindowFraction(30, 18, 20, 20, 20)).toBe(0);
  });

  it("counts only mapped 30-deg duel lines hit and returns null medianPeekSec when timestamps are missing", () => {
    const profile = buildOperatorProfile(
      [],
      [
        {
          id: "d1",
          roundNumber: 1,
          timestampSec: Number.NaN,
          player: "P1",
          agent: "Jett",
          anchor: { x: 0.2, y: 0.5 },
          aimAngleDeg: 0,
          fovDeg: 32,
          duelDist: 0.2,
          zone: "A",
          firstContact: true,
          killSecured: true,
          repositioned: false,
        },
        {
          id: "d2",
          roundNumber: 2,
          timestampSec: Number.NaN,
          player: "P1",
          agent: "Jett",
          anchor: { x: 0.2, y: 0.5 },
          aimAngleDeg: 5,
          fovDeg: 32,
          duelDist: 0.22,
          zone: "A",
          firstContact: true,
          killSecured: false,
          repositioned: false,
        },
        {
          id: "d3",
          roundNumber: 3,
          timestampSec: Number.NaN,
          player: "P1",
          agent: "Jett",
          anchor: { x: 0.2, y: 0.5 },
          aimAngleDeg: 355,
          fovDeg: 32,
          duelDist: 0.24,
          zone: "A",
          firstContact: true,
          killSecured: true,
          repositioned: false,
        },
      ],
      []
    );
    const anchor = profile.anchors[0]!;
    expect(anchor.medianPeekSec).toBeNull();
    expect(anchor.p25PeekSec).toBeUndefined();
    expect(anchor.p75PeekSec).toBeUndefined();
    expect(anchor.duelAngleBins).toEqual([{ angleDeg: 0, count: 3, medianDist: 0.22 }]);

    const pin: CounterPin = {
      id: "hit",
      kind: "smoke",
      x: 0.35,
      y: 0.5,
      radius: 0.068,
      deployTimeSec: 12,
    };
    const sim = simulateCounterStrats([anchor], [], [pin]);
    expect(sim.duelRaysHitTotal).toBe(3);
    expect(sim.duelRaysEvaluatedTotal).toBe(3);
    expect(sim.historicalEngagementsDenied).toBe(3);
    expect(sim.anchorImpacts[0]?.smokeWindowFraction).toBeNull();
    expect(sim.anchorImpacts[0]?.estimatedWindowDuels).toBeNull();
    expect(sim.tacticalVerdict).toContain("cuts 3/3 mapped duel lines");
  });

  it("includes all 5 competitive maps across both VCT and Game Changers circuits", () => {
    const maps = new Set(CURATED_SERIES_LIST.map((s) => s.mapId));
    const circuits = new Set(CURATED_SERIES_LIST.map((s) => s.circuit));
    expect(maps).toEqual(new Set(["ascent", "haven", "split", "bind", "lotus"]));
    expect(circuits.has("VCT")).toBe(true);
    expect(circuits.has("Game Changers")).toBe(true);
  });
});
