import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { SeriesTelemetry, TacticalMapBlueprint } from "@/domain/types";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import { relabelLoadedSeries } from "@/domain/maps/siteLetters";
import {
  isAggregateProfile,
  type LoadedSeries,
  type SeriesCatalogEntry,
  type SeriesSource,
} from "@/domain/seriesSources";

export type { SeriesCatalogEntry, SeriesSource } from "@/domain/seriesSources";

/**
 * Server-side source of scouting profiles (see CONTRACT.md), best first:
 * - "grid": profiles built by `npm run ingest` from a local clone of the hackathon GRID data,
 *   in SIGHTLINE_DATA_DIR (default `.grid-cache/`, gitignored: the data may not be redistributed).
 * - "aggregate": committed result snapshots from `npm run export:aggregates`, in
 *   SIGHTLINE_AGGREGATE_DIR (default `src/data/aggregates/`). These are what a deployed demo shows.
 * - "simulated": seeded demo telemetry on hand-drawn maps, always available as a fallback.
 */
export type SeriesBundle = LoadedSeries;

interface CatalogFile {
  profiles: Array<Omit<SeriesCatalogEntry, "source"> & { file: string }>;
}

type FileEntry = SeriesCatalogEntry & { file: string };

/** Never expose local raw replay caches on a hosted Vercel deployment. */
function isHostedDeploy(): boolean {
  return Boolean(process.env.VERCEL);
}

function gridDir(): string {
  return path.resolve(process.env.SIGHTLINE_DATA_DIR ?? ".grid-cache");
}

function aggregateDir(): string {
  return path.resolve(process.env.SIGHTLINE_AGGREGATE_DIR ?? path.join("src", "data", "aggregates"));
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

function readCatalog(dir: string, source: SeriesSource): FileEntry[] {
  if (source === "grid" && isHostedDeploy()) return [];
  const file = path.join(dir, "catalog.json");
  if (!existsSync(file)) return [];
  const parsed = readJson<CatalogFile>(file);
  if (!parsed || !Array.isArray(parsed.profiles)) return [];
  return parsed.profiles.map((p) => ({ ...p, source }));
}

function withoutFile(entry: FileEntry): SeriesCatalogEntry {
  const copy: Partial<FileEntry> = { ...entry };
  delete copy.file;
  return copy as SeriesCatalogEntry;
}

/** Profile and map files are looked up by basename only, never by a path taken from input. */
function readLearnedMap(dir: string, mapId: string): TacticalMapBlueprint | null {
  return readJson<TacticalMapBlueprint>(path.join(dir, "maps", `${path.basename(mapId)}.json`));
}

function simulatedCatalog(): SeriesCatalogEntry[] {
  return CURATED_SERIES_LIST.map((s) => ({
    seriesId: s.seriesId,
    source: "simulated",
    focus: "demo",
    teamName: s.teamName,
    opponentName: s.opponentName,
    mapId: s.mapId,
    mapName: getMapBlueprint(s.mapId).name,
    circuit: s.circuit,
    tournament: s.tournament,
    gridSeriesRef: s.gridSeriesRef,
    patch: s.patch,
    date: s.date,
    rounds: s.rounds.length,
  }));
}

const FOCUS_ORDER = { cloud9: 0, opponent: 1, demo: 2 } as const;

/** Real profiles first (Cloud9 teams, then their opponents), simulated demos last. */
export function listSeriesCatalog(): SeriesCatalogEntry[] {
  const grid = readCatalog(gridDir(), "grid");
  const gridIds = new Set(grid.map((e) => e.seriesId));
  const aggregate = readCatalog(aggregateDir(), "aggregate").filter((e) => !gridIds.has(e.seriesId));
  const real = [...grid, ...aggregate]
    .map(withoutFile)
    .sort(
      (a, b) =>
        FOCUS_ORDER[a.focus] - FOCUS_ORDER[b.focus] ||
        a.teamName.localeCompare(b.teamName) ||
        b.rounds - a.rounds
    );
  return [...real, ...simulatedCatalog()];
}

export function hasGridData(): boolean {
  return readCatalog(gridDir(), "grid").length > 0;
}

export function loadSeriesBundle(seriesId: string): SeriesBundle | null {
  const gridEntry = readCatalog(gridDir(), "grid").find((e) => e.seriesId === seriesId);
  if (gridEntry) {
    const series = readJson<SeriesTelemetry>(path.join(gridDir(), "profiles", path.basename(gridEntry.file)));
    const blueprint = readLearnedMap(gridDir(), gridEntry.mapId);
    if (series && blueprint) {
      return relabelLoadedSeries({ kind: "series", entry: withoutFile(gridEntry), series, blueprint });
    }
  }

  const aggEntry = readCatalog(aggregateDir(), "aggregate").find((e) => e.seriesId === seriesId);
  if (aggEntry) {
    const profile = readJson<unknown>(path.join(aggregateDir(), "profiles", path.basename(aggEntry.file)));
    const blueprint = readLearnedMap(aggregateDir(), aggEntry.mapId);
    if (isAggregateProfile(profile) && blueprint) {
      return relabelLoadedSeries({ kind: "snapshot", entry: withoutFile(aggEntry), profile, blueprint });
    }
  }

  const simulated = CURATED_SERIES_LIST.find((s) => s.seriesId === seriesId);
  if (!simulated) return null;
  const entry = simulatedCatalog().find((e) => e.seriesId === seriesId)!;
  return { kind: "series", entry, series: simulated, blueprint: getMapBlueprint(simulated.mapId) };
}
