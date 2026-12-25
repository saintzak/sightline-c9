import { describe, expect, it } from "vitest";
import {
  AGGREGATE_THRESHOLDS,
  buildAggregateProfile,
  decodeHeatmapValues,
  encodeHeatmapValues,
  findLowCountBins,
  snapshotKey,
} from "@/data/grid/aggregateExport";
import { analyzeSnapshot } from "@/domain/engines/snapshotAnalysis";
import { runScoutAnalysis, DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { getMapBlueprint } from "@/domain/maps/blueprints";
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

describe("aggregate export (non-reconstructable snapshots)", () => {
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

  it("round-trips the density grid within one quantization step", () => {
    const values = [0, 0.1, 0.25, 0.5, 1, 2];
    const decoded = decodeHeatmapValues(encodeHeatmapValues(values, 2), 2, values.length);
    decoded.forEach((v, i) => expect(Math.abs(v - values[i]!)).toBeLessThanOrEqual(2 / 255));
    expect(decodeHeatmapValues("", 2, 4)).toEqual([0, 0, 0, 0]);
    expect(decodeHeatmapValues("AA==", 2, 4)).toEqual([0, 0, 0, 0]);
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
    expect(maxErr).toBeLessThanOrEqual(full.heatmap.maxDensity / 255 + 1e-9);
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
});
