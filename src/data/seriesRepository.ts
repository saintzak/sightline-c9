import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { MapId, SeriesTelemetry, TacticalMapBlueprint } from "@/domain/types";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { getMapBlueprint, isHandDrawnMap } from "@/domain/maps/blueprints";
import { relabelBlueprint, relabelLoadedSeries } from "@/domain/maps/siteLetters";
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

/**
 * The GRID data license ends with the hackathon's judging (3 February 2027, 3:00 pm Pacific). From
 * then on a hosted demo falls back to simulated profiles by itself. SIGHTLINE_GRID_LICENSE_END can
 * move the date if the licensor agrees in writing; it must be a full ISO date-time with a zone. A
 * value that cannot be read hides the data, because someone may have meant to switch it off.
 */
const GRID_LICENSE_END = "2027-02-03T15:00:00-08:00";

const LicenseEndSchema = z.iso.datetime({ offset: true });

function isHostedDeploy(): boolean {
  return Boolean(process.env.VERCEL);
}

/**
 * Raw replay profiles hold licensed per-cast records: never on Vercel, and on any other production
 * server only when someone asks for them explicitly.
 */
function canServeLocalGrid(): boolean {
  if (isHostedDeploy()) return false;
  return process.env.NODE_ENV !== "production" || process.env.SIGHTLINE_SERVE_LOCAL_GRID === "1";
}

function canServeAggregates(): boolean {
  if (!isHostedDeploy()) return true;
  const end = LicenseEndSchema.safeParse(process.env.SIGHTLINE_GRID_LICENSE_END || GRID_LICENSE_END);
  if (!end.success) {
    reportDataProblem("license_end_unreadable", "SIGHTLINE_GRID_LICENSE_END", "showing simulated profiles only");
    return false;
  }
  return Date.now() < Date.parse(end.data);
}

const reportedProblems = new Set<string>();

/** One log line per data problem and process: enough to notice it, without file paths or contents. */
function reportDataProblem(problem: string, subject: string, cause: string): void {
  const id = `${problem}:${subject}`;
  if (reportedProblems.has(id)) return;
  reportedProblems.add(id);
  console.error(`[sightline] ${problem} ${subject}: ${cause}`);
}

function gridDir(): string {
  return path.resolve(process.env.SIGHTLINE_DATA_DIR ?? ".grid-cache");
}

function aggregateDir(): string {
  return path.resolve(process.env.SIGHTLINE_AGGREGATE_DIR ?? path.join("src", "data", "aggregates"));
}

function readJson<T>(file: string, subject: string): T | null {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    reportDataProblem("data_file_unreadable", subject, code ?? "invalid JSON");
    return null;
  }
}

function readCatalog(dir: string, source: SeriesSource): FileEntry[] {
  if (source === "grid" ? !canServeLocalGrid() : !canServeAggregates()) return [];
  const file = path.join(dir, "catalog.json");
  if (!existsSync(file)) {
    // Having no local GRID cache is normal; a server without its aggregates only shows demos.
    if (source === "aggregate") reportDataProblem("catalog_missing", source, "showing simulated profiles only");
    return [];
  }
  const parsed = readJson<CatalogFile>(file, `${source} catalog`);
  if (!parsed) return [];
  if (!Array.isArray(parsed.profiles)) {
    reportDataProblem("catalog_invalid", source, "no profile list");
    return [];
  }
  return parsed.profiles.map((p) => ({ ...p, source }));
}

function withoutFile(entry: FileEntry): SeriesCatalogEntry {
  const copy: Partial<FileEntry> = { ...entry };
  delete copy.file;
  return copy as SeriesCatalogEntry;
}

/** Profile and map files are looked up by basename only, never by a path taken from input. */
function readLearnedMap(dir: string, mapId: string): TacticalMapBlueprint | null {
  return readJson<TacticalMapBlueprint>(path.join(dir, "maps", `${path.basename(mapId)}.json`), `map ${mapId}`);
}

/**
 * Floor plan for an uploaded series. Learned maps come from GRID positions, so they follow the same
 * license window as the aggregates; `null` means this server cannot draw the map.
 */
export function loadImportBlueprint(mapId: MapId): TacticalMapBlueprint | null {
  if (isHandDrawnMap(mapId)) return getMapBlueprint(mapId);
  if (!canServeAggregates()) return null;
  const learned = readLearnedMap(aggregateDir(), mapId);
  return learned && relabelBlueprint(mapId, learned);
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
    const series = readJson<SeriesTelemetry>(path.join(gridDir(), "profiles", path.basename(gridEntry.file)), `grid profile ${seriesId}`);
    const blueprint = readLearnedMap(gridDir(), gridEntry.mapId);
    if (series && blueprint) {
      return relabelLoadedSeries({ kind: "series", entry: withoutFile(gridEntry), series, blueprint });
    }
  }

  const aggEntry = readCatalog(aggregateDir(), "aggregate").find((e) => e.seriesId === seriesId);
  if (aggEntry) {
    const profile = readJson<unknown>(path.join(aggregateDir(), "profiles", path.basename(aggEntry.file)), `aggregate profile ${seriesId}`);
    const blueprint = readLearnedMap(aggregateDir(), aggEntry.mapId);
    if (profile && !isAggregateProfile(profile)) {
      reportDataProblem("profile_outdated", seriesId, "run npm run export:aggregates");
    }
    if (isAggregateProfile(profile) && blueprint) {
      return relabelLoadedSeries({ kind: "snapshot", entry: withoutFile(aggEntry), profile, blueprint });
    }
  }

  const simulated = CURATED_SERIES_LIST.find((s) => s.seriesId === seriesId);
  if (!simulated) return null;
  const entry = simulatedCatalog().find((e) => e.seriesId === seriesId)!;
  return { kind: "series", entry, series: simulated, blueprint: getMapBlueprint(simulated.mapId) };
}
