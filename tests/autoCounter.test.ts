import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postBriefing } from "@/app/api/briefing/route";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import {
  findAutoCounterPin,
  findAutoCounterPlan,
  isSmokeOnPosition,
} from "@/domain/engines/autoCounter";
import { findOptimalSmokePin, findOptimalSmokePlan } from "@/domain/engines/counterOptimizer";
import { selectTakeawayAnchor, simulateCounterStrats, smokeForTiming } from "@/domain/engines/counterStrat";
import { computeStageShift } from "@/domain/engines/periodDrift";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { decodePinsParam, encodePinsParam } from "@/domain/urlState";
import type { CounterPin, Side } from "@/domain/types";

const RADIUS = 0.068;

beforeEach(() => {
  vi.stubEnv("SIGHTLINE_DATA_DIR", path.join(tmpdir(), "sightline-no-cache"));
  vi.stubEnv("SIGHTLINE_AGGREGATE_DIR", path.resolve("src", "data", "aggregates"));
});
afterEach(() => vi.unstubAllEnvs());

function slice(seriesId: string, side: Side | "all", event = "all") {
  const bundle = loadSeriesBundle(seriesId)!;
  const { anchors } = analyzeLoadedSeries(bundle, { ...DEFAULT_SCOUT_FILTER, side, event }).operatorProfile;
  return { blueprint: bundle.blueprint, anchors, main: selectTakeawayAnchor(anchors)! };
}

describe("Auto-Counter", () => {
  it("smokes the position when a wall leaves no useful smoke in front of the Operator", () => {
    const { blueprint, anchors, main } = slice("grid:sentinels:bind", "defense");
    const cover = (pin: ReturnType<typeof findAutoCounterPin>) =>
      simulateCounterStrats(anchors, blueprint.wallSegments, [pin]).totalCorridorOccludedPct;

    expect(cover(findOptimalSmokePin(main, blueprint, RADIUS))).toBe(0);
    const offered = findAutoCounterPin(main, blueprint, RADIUS);
    expect(isSmokeOnPosition(offered, anchors)).toBe(true);
    // The explanation has to survive a shared link, which gives every pin a new id.
    expect(isSmokeOnPosition(decodePinsParam(encodePinsParam([offered]))[0]!, anchors)).toBe(true);
    expect(cover(offered)).toBeGreaterThan(50);
  });

  it("keeps the crossing smoke whenever it covers something", () => {
    const { blueprint, anchors, main } = slice("grid:flyquest-red:haven", "defense");
    expect(isSmokeOnPosition(findAutoCounterPin(main, blueprint, RADIUS), [main])).toBe(false);
    expect(findAutoCounterPin(main, blueprint, RADIUS)).toEqual(
      findOptimalSmokePin(main, blueprint, RADIUS)
    );
    expect(findAutoCounterPlan(anchors, blueprint, RADIUS)).toEqual(
      findOptimalSmokePlan(anchors, blueprint, RADIUS, 2)
    );
  });

  it("keeps a smoke that cuts duel lines outside the average aim, and says what it does", () => {
    const { blueprint, anchors, main } = slice("grid:3:split", "all");
    const pin = findAutoCounterPin(main, blueprint, RADIUS);
    expect(pin).toEqual(findOptimalSmokePin(main, blueprint, RADIUS));
    const sim = simulateCounterStrats(anchors, blueprint.wallSegments, [pin]);
    expect(sim.duelRaysHitTotal).toBeGreaterThan(0);
    expect(sim.tacticalVerdict).toContain(`Cuts ${sim.duelRaysHitTotal} of ${sim.duelRaysEvaluatedTotal}`);
    expect(sim.tacticalVerdict).not.toContain("misses");
  });

  it("puts both smokes on Operator positions when the coach chose to smoke the position", () => {
    for (const seriesId of ["grid:flyquest-red:haven", "grid:cloud9:haven", "grid:g2-esports:haven"]) {
      const { blueprint, anchors, main } = slice(seriesId, "defense");
      const plan = findAutoCounterPlan(anchors, blueprint, RADIUS, "on-anchor");
      expect(plan).toHaveLength(2);
      expect(plan[0]).toEqual(findAutoCounterPin(main, blueprint, RADIUS, "on-anchor"));
      expect(plan.every((pin) => isSmokeOnPosition(pin, anchors))).toBe(true);
      expect(plan).not.toEqual(findAutoCounterPlan(anchors, blueprint, RADIUS));
    }
  });

  it("offers nothing when there is no Operator position", () => {
    const { blueprint } = slice("grid:flyquest-red:haven", "defense");
    expect(findAutoCounterPlan([], blueprint, RADIUS)).toEqual([]);
  });

  it("never offers a smoke without effect, or two smokes that cover less than one", () => {
    const empty: string[] = [];
    const worse: string[] = [];
    const slices: Array<[string, Side | "all", string]> = [
      ...listSeriesCatalog().flatMap(({ seriesId }) =>
        (["attack", "defense"] as const).map((side): [string, Side, string] => [seriesId, side, "all"])
      ),
      ["grid:cloud9-gc:summit", "all", "all"],
      // Here the optimizer ranks the Operators differently from Auto-Counter.
      ["grid:flyquest-red:haven", "defense", "Game Changers NA - Split 1 2025"],
    ];
    for (const [seriesId, side, event] of slices) {
      const { blueprint, anchors, main } = slice(seriesId, side, event);
      if (!main) continue;
      const simulate = (pins: CounterPin[]) =>
        simulateCounterStrats(anchors, blueprint.wallSegments, pins);
      const single = findAutoCounterPin(main, blueprint, RADIUS);
      const plan = findAutoCounterPlan(anchors, blueprint, RADIUS);
      expect(new Set(plan.map((pin) => pin.id)).size).toBe(plan.length);
      for (const pin of [single, ...plan]) {
        const sim = simulate([pin]);
        if (sim.totalCorridorOccludedPct === 0 && sim.duelRaysHitTotal === 0) {
          empty.push(`${seriesId} ${side} ${event}`);
        }
      }
      if (simulate(plan).totalCorridorOccludedPct < simulate([single]).totalCorridorOccludedPct) {
        worse.push(`${seriesId} ${side} ${event}`);
      }
    }
    expect(empty).toEqual([]);
    expect(worse).toEqual([]);
  }, 60_000);

  it("keeps the deploy time on the round clock, so the API accepts its own smoke", async () => {
    const { blueprint, main } = slice("grid:cloud9:lotus", "attack");
    expect(main.medianPeekSec).toBeGreaterThan(103);
    const pin = findAutoCounterPin(main, blueprint, RADIUS);
    expect(pin.deployTimeSec).toBe(100);
    const res = await postBriefing(
      new Request("http://localhost/api/briefing", {
        method: "POST",
        body: JSON.stringify({ seriesId: "grid:cloud9:lotus", side: "attack", pins: [pin] }),
      })
    );
    expect(res.status).toBe(200);
  });
});

describe("stage shift for a stage without published numbers", () => {
  const withheld = "Game Changers NA - Split 2 2026";

  it("names the chosen stage instead of silently comparing two others", () => {
    const shift = computeStageShift(loadSeriesBundle("grid:flyquest-red:haven")!, "defense", withheld);
    expect(shift.status).toBe("compared");
    if (shift.status !== "compared") return;
    expect(shift.unavailableEvent).toBe(withheld);
    expect([shift.fromEvent, shift.toEvent]).not.toContain(withheld);
  });

  it("stays quiet when the chosen stage is compared or none is chosen", () => {
    const bundle = loadSeriesBundle("grid:flyquest-red:haven")!;
    for (const event of [undefined, "all", "Game Changers NA - Split 1 2026"]) {
      expect(computeStageShift(bundle, "defense", event)).not.toHaveProperty("unavailableEvent");
    }
  });
});

describe("smoke timing for the selected position", () => {
  const smoke = (id: string, x: number, y: number, deployTimeSec: number): CounterPin => ({
    id,
    kind: "smoke",
    x,
    y,
    radius: RADIUS,
    deployTimeSec,
  });

  it.each([
    "grid:cloud9:haven",
    "grid:flyquest-red:split",
    "grid:g2-esports:pearl",
    "grid:3:ascent",
    "grid:leviat-n-esports:icebox",
  ])("uses the smoke that covers the position, not the first one on the board: %s", (id) => {
    const { blueprint, anchors, main } = slice(id, "defense");
    const impactOf = (pins: CounterPin[]) =>
      simulateCounterStrats(anchors, blueprint.wallSegments, pins).anchorImpacts.find(
        (i) => i.anchorId === main.id
      )!;
    const plan = findAutoCounterPlan(anchors, blueprint, RADIUS);
    const impact = impactOf(plan);
    const shown = smokeForTiming(impact, plan)!;

    expect(plan[0]!.deployTimeSec).not.toBe(impact.windowDeploySec);
    expect(shown.deployTimeSec).toBe(impact.windowDeploySec);
    const alone = impactOf([shown]);
    expect(alone.smokeOccludedPct + alone.duelRaysHit).toBeGreaterThan(0);
  });

  it.each([
    ["grid:cloud9:ascent", "defense"],
    ["grid:leviat-n-esports:haven", "defense"],
    ["grid:3:ascent", "attack"],
  ] as const)("keeps editing the same smoke while its time moves past the other one: %s %s", (id, side) => {
    const { blueprint, anchors, main } = slice(id, side);
    const shownFor = (pins: CounterPin[]) =>
      smokeForTiming(
        simulateCounterStrats(anchors, blueprint.wallSegments, pins).anchorImpacts.find(
          (i) => i.anchorId === main.id
        ),
        pins
      );
    const plan = findAutoCounterPlan(anchors, blueprint, RADIUS);
    expect(plan).toHaveLength(2);
    const first = shownFor(plan)!;
    // Both smokes cover this position; the one planned for it comes first on the board.
    expect(first.id).toBe(plan[0]!.id);
    for (const deployTimeSec of [2, 100]) {
      const moved = plan.map((pin) => (pin.id === first.id ? { ...pin, deployTimeSec } : pin));
      expect(shownFor(moved)).toEqual({ ...first, deployTimeSec });
    }
  });

  it("offers no smoke when several are placed and none covers the position", () => {
    const { blueprint, anchors, main } = slice("grid:cloud9:haven", "defense");
    const away = [smoke("a", 0.01, 0.01, 20), smoke("b", 0.99, 0.01, 40)];
    const impact = simulateCounterStrats(anchors, blueprint.wallSegments, away).anchorImpacts.find(
      (i) => i.anchorId === main.id
    )!;
    expect(impact.smokeOccludedPct).toBe(0);
    expect(smokeForTiming(impact, away)).toBeNull();
    // A lone smoke stays adjustable wherever it lands.
    expect(smokeForTiming(impact, [away[1]!])).toBe(away[1]);
  });
});
