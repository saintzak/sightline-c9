import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLOCK_STEP_SEC,
  blurMeanPosition,
  coarsenClock,
  findEventRecordKeys,
  findLowCountBins,
  findRecoverableCasts,
} from "@/data/grid/aggregateExport";
import { findExposedGroups, suppressComplementary as trySuppress, type CellSizes } from "@/data/grid/complementarySuppression";
import { recoverCasts } from "@/data/grid/densityRecovery";
import { computeKdeHeatmap } from "@/domain/engines/kdeHeatmap";
import { buildOperatorProfile } from "@/domain/engines/operatorProfiler";
import type { UtilityEvent } from "@/domain/types";
import {
  AGGREGATE_THRESHOLDS,
  HEATMAP_STEPS,
  decodeHeatmapValues,
  encodeHeatmapValues,
  isAggregateProfile,
  type AggregateProfile,
  type AggregateSnapshot,
} from "@/domain/seriesSources";

const AGGREGATE_DIR = path.resolve("src", "data", "aggregates");
const MIN = AGGREGATE_THRESHOLDS.minSnapshotRounds;
const SIDES = ["attack", "defense", "all"] as const;
const ECONOMIES = ["pistol", "eco", "force", "full_buy"] as const;

type Rounds = Record<"attack" | "defense", Record<string, number>>;

function snapshot(rounds: number, casts: number): AggregateSnapshot | null {
  if (rounds < MIN) return null;
  return {
    matchedRounds: rounds,
    heatmap: { sampleCount: casts, encodedValues: casts >= AGGREGATE_THRESHOLDS.minHeatmapSamples ? "AA==" : "", hotspots: [] },
  } as unknown as AggregateSnapshot;
}

/** Builds the slices an export would publish for hand-written cell sizes, before suppression. */
function publish(economy: Rounds, stages?: Rounds, castsPerRound = 10) {
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  const snapshots: AggregateProfile["snapshots"] = {};
  const put = (key: string, rounds: number) => (snapshots[key] = snapshot(rounds, rounds * castsPerRound));
  for (const side of SIDES) {
    const pick = (table: Rounds, column: string) =>
      side === "all" ? (table.attack[column] ?? 0) + (table.defense[column] ?? 0) : (table[side][column] ?? 0);
    put(`${side}|all`, side === "all" ? sum(economy.attack) + sum(economy.defense) : sum(economy[side]));
    for (const e of ECONOMIES) put(`${side}|${e}`, pick(economy, e));
    if (stages) for (const s of Object.keys(stages.attack).filter((n) => n !== "rest")) put(`${side}|all|${s}`, pick(stages, s));
  }
  const events = Object.keys(stages?.attack ?? {})
    .filter((n) => n !== "rest")
    .map((name) => ({ name, rounds: stages!.attack[name]! + stages!.defense[name]! }));
  const sizes: CellSizes = (side, filter) => {
    const rounds = filter.event ? stages![side][filter.event]! : filter.economy ? economy[side][filter.economy]! : sum(economy[side]);
    return { rounds, casts: rounds * castsPerRound };
  };
  return { snapshots, events, sizes };
}

function suppressComplementary(...args: Parameters<typeof trySuppress>) {
  const result = trySuppress(...args);
  if (!result) throw new Error("expected a publishable profile");
  return result;
}

const even = (n: number) => ({ pistol: n, eco: n, force: n, full_buy: n });

describe("complementary suppression", () => {
  it("leaves a profile without small slices alone", () => {
    const { snapshots, events, sizes } = publish({ attack: even(20), defense: even(20) });
    expect(findExposedGroups({ snapshots, events })).toEqual([]);
    expect(suppressComplementary(snapshots, events, sizes).withheldSlices).toEqual([]);
  });

  it("finds a withheld slice that is total minus sibling and hides the cheapest helper", () => {
    const { snapshots, events, sizes } = publish({ attack: { ...even(20), eco: 3 }, defense: even(20) });
    expect(snapshots["attack|eco"]).toBeNull();
    expect(findExposedGroups({ snapshots, events }).map((g) => g.size)).toContain(3);

    const fixed = suppressComplementary(snapshots, events, sizes);
    expect(findExposedGroups({ snapshots: fixed.snapshots, events })).toEqual([]);
    // Row and column totals are public, so one hidden cell needs a full rectangle of four.
    expect([...fixed.withheldSlices].sort()).toEqual(["attack|force", "defense|eco", "defense|force"]);
    expect(fixed.snapshots["attack|all"]).not.toBeNull();
  });

  it("does not spend anything on an empty slice", () => {
    const { snapshots, events, sizes } = publish({ attack: { ...even(20), eco: 0 }, defense: even(20) });
    expect(suppressComplementary(snapshots, events, sizes).withheldSlices).toEqual([]);
  });

  it("protects a small stage that is not listed", () => {
    const stages = { attack: { A: 38, B: 38, rest: 4 }, defense: { A: 34, B: 34, rest: 12 } };
    const { snapshots, events, sizes } = publish({ attack: even(20), defense: even(20) }, stages);
    expect(findExposedGroups({ snapshots, events }).map((g) => g.size)).toContain(4);
    const fixed = suppressComplementary(snapshots, events, sizes);
    expect(findExposedGroups({ snapshots: fixed.snapshots, events })).toEqual([]);
  });

  it("protects a small stage slice when every stage is listed", () => {
    // The unlisted remainder is publicly empty, so total minus sibling is the hidden slice itself.
    const stages = { attack: { A: 7, B: 41 }, defense: { A: 24, B: 24 } };
    const { snapshots, events, sizes } = publish({ attack: even(12), defense: even(12) }, stages, 20);
    expect(snapshots["attack|all|A"]).toBeNull();
    expect(findExposedGroups({ snapshots, events })).toEqual([{ size: 7, layer: "slice", cells: "100000" }]);
    const fixed = suppressComplementary(snapshots, events, sizes);
    expect(findExposedGroups({ snapshots: fixed.snapshots, events })).toEqual([]);
  });

  it("accepts a small mix that an outsider cannot tell from two hidden slices", () => {
    // Pistol 8 and eco 0 are both hidden; only their sum of 8 follows, not that eco is empty.
    const { snapshots, events, sizes } = publish({ attack: { ...even(20), pistol: 8, eco: 0 }, defense: { ...even(20), pistol: 7, eco: 5 } });
    snapshots["all|pistol"] = null;
    expect(suppressComplementary(snapshots, events, sizes).withheldSlices).toEqual([]);
  });

  it("refuses a profile whose side totals are too small to protect", () => {
    const shortSide = publish({ attack: { pistol: 1, eco: 2, force: 2, full_buy: 3 }, defense: even(10) });
    expect(trySuppress(shortSide.snapshots, shortSide.events, shortSide.sizes)).toBeNull();
    const fewCasts = publish({ attack: even(3), defense: even(12) }, undefined, 6);
    expect(trySuppress(fewCasts.snapshots, fewCasts.events, fewCasts.sizes)).toBeNull();
  });

  it("hides a density grid that would reveal one with too few casts", () => {
    const { snapshots, events, sizes } = publish({ attack: { ...even(20), eco: 12 }, defense: even(20) }, undefined, 6);
    expect(snapshots["attack|eco"]!.heatmap.encodedValues).toBe("");
    expect(findExposedGroups({ snapshots, events }).some((g) => g.layer === "heatmap")).toBe(true);
    const fixed = suppressComplementary(snapshots, events, sizes);
    expect(findExposedGroups({ snapshots: fixed.snapshots, events })).toEqual([]);
    expect(fixed.withheldSlices).toEqual([]);
    expect(fixed.withheldHeatmaps.length).toBeGreaterThan(0);
  });
});

describe("blurred mean positions", () => {
  const point = (i: number) => ({ x: 0.337 + ((i * 0.618) % 1) * 0.12, y: 0.642 + ((i * 0.414) % 1) * 0.12 });
  const mean = (list: Array<{ x: number; y: number }>) => ({
    x: list.reduce((sum, p) => sum + p.x, 0) / list.length,
    y: list.reduce((sum, p) => sum + p.y, 0) / list.length,
  });

  it("place a single position no better than on a 0.1 grid when two groups are subtracted", () => {
    for (let n = 3; n <= 40; n += 1) {
      const points = Array.from({ length: n }, (_, i) => point(i));
      const all = blurMeanPosition(mean(points), n);
      const rest = blurMeanPosition(mean(points.slice(1)), n - 1);
      for (const axis of ["x", "y"] as const) {
        const tenths = (n * all[axis] - (n - 1) * rest[axis]) * 10;
        expect(Math.abs(tenths - Math.round(tenths)), `n=${n}`).toBeLessThan(0.05);
      }
    }
  });

  it("stay within half a step of the true mean", () => {
    for (const n of [2, 5, 12, 40]) {
      const exact = mean(Array.from({ length: n }, (_, i) => point(i)));
      const blurred = blurMeanPosition(exact, n);
      expect(Math.abs(blurred.x - exact.x)).toBeLessThanOrEqual(0.05 / n + 1e-4);
      expect(Math.abs(blurred.y - exact.y)).toBeLessThanOrEqual(0.05 / n + 1e-4);
    }
  });
});

describe("recovery of cast positions from a density grid", () => {
  // Casts scattered thinly over the map, many of them on their own: the case that is easiest to solve.
  const random = (() => {
    let seed = 11;
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  })();
  const casts = Array.from({ length: 80 }, () => ({ x: 0.05 + 0.9 * random(), y: 0.05 + 0.9 * random() }));
  const grid = computeKdeHeatmap(casts.map((target) => ({ target }) as unknown as UtilityEvent), "haven", 40);
  const attack = (values: number[], levels: number, overlapFloor = 0) => {
    const { casts: found } = recoverCasts({ ...grid, values, levels, overlapFloor, peak: grid.maxDensity! });
    const pinned = found.filter((c) => c.uncertainty < 0.01);
    return { pinned: pinned.length, correct: pinned.filter((p) => casts.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 0.01)).length };
  };

  it("works against a fine grid, so finding nothing means something", () => {
    const fine = attack(grid.values.map((v) => Math.round(v * 255) / 255), 255);
    expect(fine.correct).toBeGreaterThan(20);
  });

  it("still finds lone casts when only the number of levels is reduced", () => {
    const coarse = attack(grid.values.map((v) => Math.round(v * HEATMAP_STEPS) / HEATMAP_STEPS), HEATMAP_STEPS);
    expect(coarse.correct).toBeGreaterThan(0);
  });

  it("finds nothing in the published format, even with the true peak height", () => {
    const min = AGGREGATE_THRESHOLDS.minHeatmapOverlap;
    const values = decodeHeatmapValues(encodeHeatmapValues(grid.values, min / grid.maxDensity!), grid.values.length);
    expect(attack(values, HEATMAP_STEPS, min).pinned).toBe(0);
  });
});

describe("coarse clock times", () => {
  it("leave a lone duel's time open within the step when two groups are compared", () => {
    // Five duels against the four of one stage: the extra duel is itself the 25th percentile.
    const duel = (timestampSec: number, i: number) => ({
      id: `d${i}`, roundNumber: i, timestampSec, player: "P", agent: "Jett", anchor: { x: 0.5, y: 0.5 },
      aimAngleDeg: 0, fovDeg: 32, zone: "A", firstContact: true, killSecured: true, repositioned: false,
    });
    const p25 = (times: number[]) => buildOperatorProfile([], times.map(duel), []).anchors[0]!.p25PeekSec!;
    const stage = [20.4, 41.3, 55.2, 60.9];
    expect(p25([...stage, 37.7])).toBe(37.7);
    expect(coarsenClock(p25([...stage, 37.7]))).toBe(coarsenClock(37.1));
    for (let t = 0; t < 100; t += 0.1) {
      expect(coarsenClock(t) % CLOCK_STEP_SEC).toBe(0);
      expect(Math.abs(coarsenClock(t) - t)).toBeLessThanOrEqual(CLOCK_STEP_SEC / 2 + 1e-9);
    }
  });
});

describe("committed aggregate files", () => {
  const files = readdirSync(path.join(AGGREGATE_DIR, "profiles"));
  const catalog = JSON.parse(readFileSync(path.join(AGGREGATE_DIR, "catalog.json"), "utf8")) as {
    profiles: Array<{ seriesId: string; file: string; mapId: string; rounds: number }>;
  };

  it("match the catalog one to one", () => {
    expect(files.length).toBeGreaterThan(0);
    expect([...files].sort()).toEqual(catalog.profiles.map((p) => p.file).sort());
  });

  it("expose no small slice, event record or half-empty density grid", () => {
    for (const file of files) {
      const profile: unknown = JSON.parse(readFileSync(path.join(AGGREGATE_DIR, "profiles", file), "utf8"));
      if (!isAggregateProfile(profile)) throw new Error(`${file} is not a current aggregate profile`);
      expect(findExposedGroups(profile), file).toEqual([]);
      expect(findEventRecordKeys(profile), file).toEqual([]);
      expect(findLowCountBins(profile), file).toBe(0);
      for (const [key, snap] of Object.entries(profile.snapshots)) {
        if (!snap) continue;
        expect(snap.matchedRounds, `${file} ${key}`).toBeGreaterThanOrEqual(MIN);
        for (const anchor of snap.operatorProfile.anchors) {
          expect(blurMeanPosition(anchor.anchor, anchor.duelCount), `${file} ${key} ${anchor.zone}`).toEqual(anchor.anchor);
        }
        for (const setup of snap.signatureSetups) {
          expect(blurMeanPosition(setup.centroid, setup.eventCount), `${file} ${key} ${setup.id}`).toEqual(setup.centroid);
        }
        for (const bucket of snap.operatorProfile.economyCurve) {
          expect([1, 2], `${file} ${key} ${bucket.label}`).not.toContain(bucket.totalRounds);
        }
        const grid = snap.heatmap.encodedValues;
        if (grid) expect(Math.max(...Buffer.from(grid, "base64")), `${file} ${key}`).toBe(HEATMAP_STEPS);
        expect(snap.heatmap, `${file} ${key}`).not.toHaveProperty("maxDensity");
        for (const setup of snap.signatureSetups) expect(coarsenClock(setup.medianTimestampSec)).toBe(setup.medianTimestampSec);
        for (const anchor of snap.operatorProfile.anchors) {
          for (const t of [anchor.medianPeekSec, anchor.p25PeekSec, anchor.p75PeekSec]) {
            if (typeof t === "number") expect(coarsenClock(t), `${file} ${key} ${anchor.zone}`).toBe(t);
          }
        }
      }
    }
  });

  it("give up no cast position to the recovery attempt", { timeout: 60_000 }, () => {
    // The sparsest grids are the easiest to solve; the exporter repeats this up to 200 casts.
    const sparsest = files
      .flatMap((file) => {
        const { snapshots } = JSON.parse(readFileSync(path.join(AGGREGATE_DIR, "profiles", file), "utf8")) as AggregateProfile;
        return Object.entries(snapshots).map(([slice, snap]) => ({ slice: `${file} ${slice}`, snap }));
      })
      .filter(({ snap }) => snap?.heatmap.encodedValues)
      .sort((a, b) => a.snap!.heatmap.sampleCount - b.snap!.heatmap.sampleCount)
      .slice(0, 40);
    expect(sparsest).toHaveLength(40);
    expect(findRecoverableCasts(Object.fromEntries(sparsest.map(({ slice, snap }) => [slice, snap])))).toEqual([]);
  });
});
