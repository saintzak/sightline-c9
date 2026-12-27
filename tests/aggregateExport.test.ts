import { describe, expect, it } from "vitest";
import {
  AGGREGATE_THRESHOLDS,
  CLOCK_STEP_SEC,
  buildAggregateProfile,
  decodeHeatmapValues,
  encodeHeatmapValues,
  findLowCountBins,
  snapshotKey,
} from "@/data/grid/aggregateExport";
import { mergeSmallCreditBuckets } from "@/domain/engines/operatorProfiler";
import { describeScope, generateCoachBriefing, simulateCounterStrats } from "@/domain/engines/counterStrat";
import { analyzeSnapshot } from "@/domain/engines/snapshotAnalysis";
import { runScoutAnalysis, DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import {
  HEATMAP_STEPS,
  SNAPSHOT_ECONOMIES,
  SNAPSHOT_SIDES,
  coarsenDensity,
  isSlicePublished,
} from "@/domain/seriesSources";
import type { SeriesCatalogEntry } from "@/data/seriesRepository";
import type { SeriesTelemetry } from "@/domain/types";

// Synthetic fixture only: the simulated demo series tiled to clear the minimum profile size.
function tile(series: SeriesTelemetry, copies: number): SeriesTelemetry {
  const n = series.rounds.length;
  const rounds = Array.from({ length: copies }, (_, c) =>
    series.rounds.map((r) => ({
      ...r,
      roundNumber: r.roundNumber + c * n,
      utilityEvents: r.utilityEvents.map((e) => ({ ...e, id: `${e.id}-c${c}`, roundNumber: e.roundNumber + c * n })),
      operatorDuels: r.operatorDuels.map((d) => ({ ...d, id: `${d.id}-c${c}`, roundNumber: d.roundNumber + c * n })),
    }))
  ).flat();
  return { ...series, rounds };
}

const base = CURATED_SERIES_LIST[0]!;
const series = tile(base, 3);
const blueprint = getMapBlueprint(base.mapId);
const entry: SeriesCatalogEntry = {
  seriesId: series.seriesId,
  source: "aggregate",
  focus: "opponent",
  teamName: series.teamName,
  opponentName: series.opponentName,
  mapId: series.mapId,
  mapName: blueprint.name,
  circuit: series.circuit,
  tournament: series.tournament,
  gridSeriesRef: series.gridSeriesRef,
  patch: series.patch,
  date: series.date,
  rounds: series.rounds.length,
};

function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => collectKeys(v, keys));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      keys.add(k);
      collectKeys(v, keys);
    }
  }
  return keys;
}

describe("aggregate export (result snapshots)", () => {
  const profile = buildAggregateProfile(series, blueprint, entry);

  it("skips profiles below the minimum round count", () => {
    expect(buildAggregateProfile(base, blueprint, { ...entry, rounds: base.rounds.length })).toBeNull();
    expect(profile).not.toBeNull();
  });

  it("emits one slot per side x economy and nulls slices that are too small", () => {
    const keys = Object.keys(profile!.snapshots).sort();
    expect(keys).toHaveLength(15);
    expect(profile!.snapshots[snapshotKey("all", "all")]?.matchedRounds).toBe(72);
    // Simulated Ascent has 3 defense pistol rounds once tiled: below MIN_SNAPSHOT_ROUNDS.
    expect(profile!.snapshots[snapshotKey("defense", "pistol")]).toBeNull();
    for (const snap of Object.values(profile!.snapshots)) {
      if (snap) expect(snap.matchedRounds).toBeGreaterThanOrEqual(AGGREGATE_THRESHOLDS.minSnapshotRounds);
    }
  });

  it("contains no per-event, per-round or per-position records", () => {
    const json = JSON.stringify(profile);
    const keys = collectKeys(profile);
    for (const banned of ["roundNumber", "utilityEvents", "operatorDuels", "duelDist", "filteredUtilityEvents", "filteredOperatorDuels", "sightline", "origin", "target", "values"]) {
      expect(keys.has(banned), banned).toBe(false);
    }
    for (const ev of series.rounds.flatMap((r) => [...r.utilityEvents, ...r.operatorDuels])) {
      expect(json.includes(`"${ev.id}"`)).toBe(false);
    }
    for (const snap of Object.values(profile!.snapshots)) {
      if (!snap) continue;
      expect(snap.signatureSetups.every((s) => s.sampleEvents.length === 0)).toBe(true);
      expect(snap.signatureSetups.every((s) => s.roundCount >= AGGREGATE_THRESHOLDS.minSetupRounds)).toBe(true);
      expect(snap.operatorProfile.anchors.every((a) => a.duelCount >= AGGREGATE_THRESHOLDS.minAnchorDuels)).toBe(true);
      for (const anchor of snap.operatorProfile.anchors) {
        if (anchor.duelCount < AGGREGATE_THRESHOLDS.minQuartileDuels) {
          expect(anchor.p25PeekSec).toBeUndefined();
          expect(anchor.p75PeekSec).toBeUndefined();
        }
        for (const bin of anchor.duelAngleBins ?? []) {
          expect(bin.count).toBeGreaterThanOrEqual(AGGREGATE_THRESHOLDS.minBinDuels);
          expect(bin.angleDeg % 30).toBe(0);
          expect(bin.angleDeg).toBeGreaterThanOrEqual(0);
          expect(bin.angleDeg).toBeLessThan(360);
          expect(Math.abs(Math.round(bin.medianDist * 100) - bin.medianDist * 100)).toBeLessThan(1e-6);
        }
      }
    }
    expect(findLowCountBins(profile)).toBe(0);
    expect(
      findLowCountBins({
        snapshots: { "all|all": { operatorProfile: { anchors: [{ duelAngleBins: [{ angleDeg: 0, count: 2, medianDist: 0.1 }] }] } } },
      })
    ).toBe(1);
  });

  it("drops the density grid when the slice has too few casts", () => {
    const sparse: SeriesTelemetry = {
      ...series,
      rounds: series.rounds.map((r, i) => ({ ...r, utilityEvents: i < 5 ? r.utilityEvents.slice(0, 1) : [] })),
    };
    const p = buildAggregateProfile(sparse, blueprint, entry)!;
    const all = p.snapshots[snapshotKey("all", "all")]!;
    expect(all.heatmap.sampleCount).toBeLessThan(AGGREGATE_THRESHOLDS.minHeatmapSamples);
    expect(all.heatmap.encodedValues).toBe("");
  });

  it("round-trips the density grid within half a published step", () => {
    const values = [0, 0.1, 0.25, 0.5, 0.73, 1];
    const decoded = decodeHeatmapValues(encodeHeatmapValues(values), values.length);
    decoded.forEach((v, i) => expect(Math.abs(v - values[i]!)).toBeLessThanOrEqual(0.5 / HEATMAP_STEPS + 1e-9));
    expect(decodeHeatmapValues("", 4)).toEqual([0, 0, 0, 0]);
    expect(decodeHeatmapValues("AA==", 4)).toEqual([0, 0, 0, 0]);
  });

  it("uses all 16 levels for a dense slice and does not publish the peak height", () => {
    const grid = profile!.snapshots[snapshotKey("all", "all")]!.heatmap;
    expect(grid).not.toHaveProperty("maxDensity");
    expect(Math.max(...Buffer.from(grid.encodedValues, "base64"))).toBe(HEATMAP_STEPS);
    for (const spot of grid.hotspots) expect(coarsenDensity(spot.intensity)).toBeCloseTo(spot.intensity, 2);
  });

  it("publishes cells where fewer than 3 casts overlap as empty", () => {
    expect([...Buffer.from(encodeHeatmapValues([0.05, 0.29, 0.31, 1], 0.3), "base64")]).toEqual([0, 0, 5, HEATMAP_STEPS]);
  });

  it("rounds every published clock time", () => {
    const times = Object.values(profile!.snapshots).flatMap((snap) => [
      ...(snap?.signatureSetups ?? []).map((s) => s.medianTimestampSec),
      ...(snap?.operatorProfile.anchors ?? []).flatMap((a) => [a.medianPeekSec, a.p25PeekSec, a.p75PeekSec]),
    ]).filter((t): t is number => typeof t === "number");
    expect(times.length).toBeGreaterThan(0);
    for (const t of times) expect(t % CLOCK_STEP_SEC).toBe(0);
  });
});

describe("credit buckets", () => {
  const bucket = (label: string, minCredits: number, maxCredits: number, totalRounds: number, opRounds: number) => ({
    label, minCredits, maxCredits, totalRounds, opRounds, buyRatePct: totalRounds ? Number(((100 * opRounds) / totalRounds).toFixed(1)) : 0,
  });
  const curve = (counts: number[]) => [
    bucket("<10k", 0, 9999, counts[0]!, 0),
    bucket("10k-15k", 10000, 14999, counts[1]!, 1),
    bucket("15k-19.5k", 15000, 19499, counts[2]!, 2),
    bucket("19.5k-24k", 19500, 23999, counts[3]!, 3),
    bucket("24k+", 24000, 35000, counts[4]!, 1),
  ];

  it("joins a small bucket with its smaller neighbour and keeps every round", () => {
    const merged = mergeSmallCreditBuckets(curve([6, 2, 8, 9, 1]), 3);
    expect(merged.map((b) => [b.label, b.totalRounds, b.opRounds])).toEqual([["<15k", 8, 1], ["15k-19.5k", 8, 2], ["19.5k+", 10, 4]]);
    expect(merged[2]).toMatchObject({ minCredits: 19500, maxCredits: 35000, buyRatePct: 40 });
  });

  it("leaves empty and large buckets alone", () => {
    const rows = curve([0, 3, 8, 9, 4]);
    expect(mergeSmallCreditBuckets(rows, 3)).toEqual(rows);
  });
});

describe("analyzeSnapshot", () => {
  const profile = buildAggregateProfile(series, blueprint, entry)!;

  it("reproduces the full-data result for the stored side and economy", () => {
    const filter = { ...DEFAULT_SCOUT_FILTER, side: "attack" as const, economy: "all" as const, phase: "all" as const };
    const full = runScoutAnalysis(series, filter, [], blueprint);
    const snap = analyzeSnapshot(profile, blueprint, filter, []);
    expect(snap.snapshot).toBe(true);
    expect(snap.matchedRounds).toBe(full.matchedRounds);
    expect(snap.matchedWinRatePct).toBe(full.matchedWinRatePct);
    expect(snap.heatmap.sampleCount).toBe(full.heatmap.sampleCount);
    expect(snap.heatmap.values).toHaveLength(full.heatmap.values.length);
    const maxErr = Math.max(...snap.heatmap.values.map((v, i) => Math.abs(v - full.heatmap.values[i]!)));
    // Half a step of rounding, or an emptied cell where fewer than 3 casts overlap.
    const emptied = AGGREGATE_THRESHOLDS.minHeatmapOverlap / full.heatmap.maxDensity!;
    expect(maxErr).toBeLessThanOrEqual(Math.max(0.5 / HEATMAP_STEPS, emptied) + 1e-9);
    expect(snap.signatureSetups.map((s) => s.label)).toEqual(
      full.signatureSetups.filter((s) => s.roundCount >= AGGREGATE_THRESHOLDS.minSetupRounds).map((s) => s.label)
    );
    expect(snap.filteredUtilityEvents).toEqual([]);
    expect(snap.filteredOperatorDuels).toEqual([]);
  });

  it("ignores phase, clock, agent and utility filters, which need per-cast data", () => {
    const a = analyzeSnapshot(profile, blueprint, { ...DEFAULT_SCOUT_FILTER, side: "all" }, []);
    const b = analyzeSnapshot(profile, blueprint, { ...DEFAULT_SCOUT_FILTER, side: "all", phase: "early", agent: "Sova", utilityCategory: "smoke", maxClockSec: 20 }, []);
    expect(b.matchedRounds).toBe(a.matchedRounds);
    expect(b.signatureSetups).toEqual(a.signatureSetups);
  });

  it("recomputes anchor sightlines against the walls and the current smoke pins", () => {
    const filter = { ...DEFAULT_SCOUT_FILTER, side: "all" as const };
    const plain = analyzeSnapshot(profile, blueprint, filter, []);
    const anchor = plain.operatorProfile.anchors[0];
    expect(anchor).toBeDefined();
    expect(anchor!.sightline.baselineArea).toBeGreaterThan(0);
    const rad = (anchor!.aimAngleDeg * Math.PI) / 180;
    const pin = {
      id: "smoke-test",
      kind: "smoke" as const,
      x: anchor!.anchor.x + Math.cos(rad) * 0.05,
      y: anchor!.anchor.y + Math.sin(rad) * 0.05,
      radius: 0.06,
      deployTimeSec: 5,
    };
    const smoked = analyzeSnapshot(profile, blueprint, filter, [pin]);
    expect(smoked.operatorProfile.anchors[0]!.sightline.counteredArea).toBeLessThan(anchor!.sightline.baselineArea);
  });

  it("returns an empty, clearly sized result for a suppressed slice", () => {
    const res = analyzeSnapshot(profile, blueprint, { ...DEFAULT_SCOUT_FILTER, side: "defense", economy: "pistol" }, []);
    expect(res.suppressed).toBe(true);
    expect(res.matchedRounds).toBe(0);
    expect(res.totalRounds).toBe(72);
    expect(res.signatureSetups).toEqual([]);
    expect(res.operatorProfile.anchors).toEqual([]);
    expect(res.heatmap.values.every((v) => v === 0)).toBe(true);
  });

  it("never reports a withheld slice as zero rounds or zero duels", () => {
    const filter = { ...DEFAULT_SCOUT_FILTER, side: "defense" as const, economy: "pistol" as const };
    const res = analyzeSnapshot(profile, blueprint, filter, []);
    const report = generateCoachBriefing(res, simulateCounterStrats([], blueprint.wallSegments, []), {
      source: "aggregate",
      mapName: blueprint.name,
      scope: describeScope(filter, res),
    });
    expect(report.keyTakeaways).toEqual([expect.stringContaining("not published")]);
    expect(report.summary).toContain("not published");
    const text = JSON.stringify([report.keyTakeaways, report.summary, report.warnings, report.sections, report.markdown]);
    expect(text).not.toMatch(/\b0 (of \d+ )?(rounds|duels)|No Operator duels|No utility setup|Not enough/);
    for (const section of report.sections) expect(section.bullets.join(" ")).toContain("not published");
  });

  it("knows which slices have published numbers", () => {
    const loaded = { kind: "snapshot" as const, entry: profile.entry, blueprint, profile };
    for (const side of SNAPSHOT_SIDES) {
      for (const economy of SNAPSHOT_ECONOMIES) {
        const res = analyzeSnapshot(profile, blueprint, { ...DEFAULT_SCOUT_FILTER, side, economy }, []);
        expect(isSlicePublished(loaded, side, economy)).toBe(!res.suppressed);
      }
    }
    expect(isSlicePublished(loaded, "defense", "pistol")).toBe(false);
    expect(isSlicePublished(loaded, "defense", "all")).toBe(true);
    expect(isSlicePublished(loaded, "defense", "all", "No such stage")).toBe(false);
  });
});
