import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  hasGridData,
  listSeriesCatalog,
  loadSeriesBundle,
} from "@/data/seriesRepository";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import { buildAggregateProfile } from "@/data/grid/aggregateExport";

const ORIGINAL = process.env.SIGHTLINE_DATA_DIR;
let tempDir: string | null = null;

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.SIGHTLINE_DATA_DIR;
  else process.env.SIGHTLINE_DATA_DIR = ORIGINAL;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  tempDir = null;
});

function writeSyntheticCache(): string {
  // Synthetic stand-in for an ingest output folder; no licensed GRID data is involved.
  const dir = mkdtempSync(path.join(tmpdir(), "sightline-cache-"));
  mkdirSync(path.join(dir, "maps"));
  mkdirSync(path.join(dir, "profiles"));
  const series = { ...CURATED_SERIES_LIST[0]!, seriesId: "grid:test-team:testmap", mapId: "testmap", teamName: "Test Team" };
  writeFileSync(path.join(dir, "profiles", "grid_test-team_testmap.json"), JSON.stringify(series));
  writeFileSync(
    path.join(dir, "maps", "testmap.json"),
    JSON.stringify({ ...getMapBlueprint("ascent"), id: "testmap", name: "Testmap" })
  );
  writeFileSync(
    path.join(dir, "catalog.json"),
    JSON.stringify({
      profiles: [
        {
          seriesId: series.seriesId,
          file: "grid_test-team_testmap.json",
          focus: "opponent",
          teamName: "Test Team",
          opponentName: "Cloud9",
          mapId: "testmap",
          mapName: "Testmap",
          circuit: "VCT",
          tournament: "Test Cup",
          gridSeriesRef: "GRID · 2 maps",
          patch: "10.04",
          date: "2025-08-01",
          rounds: series.rounds.length,
        },
      ],
    })
  );
  return dir;
}

describe("series repository", () => {
  it("falls back to clearly labelled simulated demo series when no GRID cache exists", () => {
    process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-does-not-exist");
    expect(hasGridData()).toBe(false);
    const catalog = listSeriesCatalog();
    expect(catalog.length).toBe(CURATED_SERIES_LIST.length);
    expect(catalog.every((e) => e.source === "simulated")).toBe(true);
    expect(catalog.every((e) => e.gridSeriesRef.includes("not real match data"))).toBe(true);
    const bundle = loadSeriesBundle("sim-ascent-demo");
    expect(bundle?.blueprint.id).toBe("ascent");
    expect(loadSeriesBundle("unknown")).toBeNull();
  });

  it("serves committed aggregate snapshots when no GRID cache exists, and prefers the cache when both do", () => {
    const n = CURATED_SERIES_LIST[0]!.rounds.length;
    const base = CURATED_SERIES_LIST[0]!;
    // Synthetic fixture: the simulated series tiled to 72 rounds.
    const tiled = {
      ...base,
      seriesId: "grid:test-team:testmap",
      mapId: "testmap",
      teamName: "Test Team",
      rounds: [0, 1, 2].flatMap((c) => base.rounds.map((r) => ({ ...r, roundNumber: r.roundNumber + c * n }))),
    };
    const blueprint = { ...getMapBlueprint("ascent"), id: "testmap", name: "Testmap" };
    const entry = {
      seriesId: tiled.seriesId,
      source: "aggregate" as const,
      focus: "opponent" as const,
      teamName: "Test Team",
      opponentName: "Cloud9",
      mapId: "testmap",
      mapName: "Testmap",
      circuit: "VCT" as const,
      tournament: "Test Cup",
      gridSeriesRef: "GRID · aggregate",
      patch: "10.04",
      date: "2025-08-01",
      rounds: 72,
    };
    const aggDir = mkdtempSync(path.join(tmpdir(), "sightline-agg-"));
    mkdirSync(path.join(aggDir, "maps"));
    mkdirSync(path.join(aggDir, "profiles"));
    writeFileSync(path.join(aggDir, "maps", "testmap.json"), JSON.stringify(blueprint));
    writeFileSync(
      path.join(aggDir, "profiles", "grid_test-team_testmap.json"),
      JSON.stringify(buildAggregateProfile(tiled, blueprint, entry))
    );
    writeFileSync(
      path.join(aggDir, "catalog.json"),
      JSON.stringify({ profiles: [{ ...entry, file: "grid_test-team_testmap.json" }] })
    );
    const ORIGINAL_AGG = process.env.SIGHTLINE_AGGREGATE_DIR;
    try {
      process.env.SIGHTLINE_AGGREGATE_DIR = aggDir;
      process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-does-not-exist");
      const catalog = listSeriesCatalog();
      expect(catalog[0]).toMatchObject({ seriesId: "grid:test-team:testmap", source: "aggregate" });
      const bundle = loadSeriesBundle("grid:test-team:testmap");
      expect(bundle?.kind).toBe("snapshot");
      expect(bundle?.blueprint.name).toBe("Testmap");
      expect(loadSeriesBundle("grid:../../etc/passwd")).toBeNull();

      tempDir = writeSyntheticCache();
      process.env.SIGHTLINE_DATA_DIR = tempDir;
      const merged = listSeriesCatalog().filter((e) => e.seriesId === "grid:test-team:testmap");
      expect(merged).toHaveLength(1);
      expect(merged[0]?.source).toBe("grid");
      expect(loadSeriesBundle("grid:test-team:testmap")?.kind).toBe("series");
    } finally {
      if (ORIGINAL_AGG === undefined) delete process.env.SIGHTLINE_AGGREGATE_DIR;
      else process.env.SIGHTLINE_AGGREGATE_DIR = ORIGINAL_AGG;
      rmSync(aggDir, { recursive: true, force: true });
    }
  });

  it("lists ingested GRID profiles before simulated demos and loads them with their learned map", () => {
    tempDir = writeSyntheticCache();
    process.env.SIGHTLINE_DATA_DIR = tempDir;
    expect(hasGridData()).toBe(true);
    const catalog = listSeriesCatalog();
    expect(catalog[0]).toMatchObject({ seriesId: "grid:test-team:testmap", source: "grid", focus: "opponent" });
    expect(catalog[0]).not.toHaveProperty("file");
    expect(catalog.at(-1)?.source).toBe("simulated");

    const bundle = loadSeriesBundle("grid:test-team:testmap");
    expect(bundle?.kind === "series" ? bundle.series.teamName : null).toBe("Test Team");
    expect(bundle?.blueprint.name).toBe("Testmap");
    expect(bundle?.entry.source).toBe("grid");
  });
});
