import type {
  EconomyTier,
  EventSample,
  KdeHeatmapGrid,
  OperatorAnchorProfile,
  OperatorProfileSummary,
  SeriesTelemetry,
  Side,
  SignatureSetupCluster,
  TacticalMapBlueprint,
} from "@/domain/types";

/**
 * Where a scouting profile comes from. See CONTRACT.md.
 * - "grid": full per-cast profile from a local `npm run ingest` (never committed).
 * - "aggregate": committed result snapshots: counts, rates and coarse densities, no event records.
 * - "imported": user-uploaded JSONL or Series State payload (unverified).
 * - "simulated": seeded demo telemetry on hand-drawn maps.
 */
export type SeriesSource = "grid" | "aggregate" | "imported" | "simulated";

export interface SeriesCatalogEntry {
  seriesId: string;
  source: SeriesSource;
  focus: "cloud9" | "opponent" | "demo";
  teamName: string;
  opponentName: string;
  mapId: string;
  mapName: string;
  circuit: string;
  tournament: string;
  gridSeriesRef: string;
  patch: string;
  date: string;
  rounds: number;
}

/** Short source name for anything that leaves the app: map images, Discord text, Markdown. */
export const SOURCE_LABELS: Record<SeriesSource, string> = {
  grid: "GRID match data",
  aggregate: "GRID team aggregates",
  imported: "IMPORTED upload (unverified)",
  simulated: "SIMULATED demo (not real match data)",
};

export interface CatalogGroup {
  label: string;
  entries: SeriesCatalogEntry[];
}

/** Selector groups. Every entry belongs to exactly one of them. */
export function groupCatalogBySource(entries: SeriesCatalogEntry[]): CatalogGroup[] {
  const isReal = (e: SeriesCatalogEntry) => e.source === "grid" || e.source === "aggregate";
  const groups: CatalogGroup[] = [
    { label: "Imported (unverified upload)", entries: entries.filter((e) => e.source === "imported") },
    { label: "Cloud9 · real GRID data", entries: entries.filter((e) => isReal(e) && e.focus === "cloud9") },
    { label: "Cloud9 opponents · real GRID data", entries: entries.filter((e) => isReal(e) && e.focus !== "cloud9") },
    { label: "Simulated demo (not real match data)", entries: entries.filter((e) => e.source === "simulated") },
  ];
  return groups.filter((g) => g.entries.length > 0);
}

/** Minimum group sizes below which nothing is exported (small-cell suppression). */
export const AGGREGATE_THRESHOLDS = {
  minProfileRounds: 40,
  minSnapshotRounds: 10,
  /** Smallest derivable mix of slices that nothing in the app names. */
  minMixedGroupRounds: 5,
  /** Casts behind a published density grid. */
  minHeatmapSamples: 80,
  /** Cells where fewer casts than this overlap are published as empty. */
  minHeatmapOverlap: 3,
  minSetupRounds: 3,
  minAnchorDuels: 2,
  minBinDuels: 3,
  minQuartileDuels: 4,
  minCreditBucketRounds: 3,
} as const;

export const SNAPSHOT_SIDES = ["attack", "defense", "all"] as const;
export const SNAPSHOT_ECONOMIES = ["all", "pistol", "eco", "force", "full_buy"] as const;

/** Key of one snapshot. A period (event) slice is only exported for all economies. */
export function snapshotKey(side: Side | "all", economy: EconomyTier | "all", event?: string): string {
  return event ? `${side}|${economy}|${event}` : `${side}|${economy}`;
}

/** Published density grids hold 0..HEATMAP_STEPS, so 16 levels: finer steps let single casts be solved for. */
export const HEATMAP_STEPS = 15;

export interface AggregateHeatmap extends Omit<KdeHeatmapGrid, "values" | "maxDensity"> {
  /** base64, one byte per cell: round(HEATMAP_STEPS * value), value in 0..1 of the peak. Empty when the slice is too sparse. */
  encodedValues: string;
}

export type AggregateAnchor = Omit<OperatorAnchorProfile, "sightline">;

export interface AggregateSnapshot {
  matchedRounds: number;
  totalRounds: number;
  matchedWinRatePct: number;
  heatmap: AggregateHeatmap;
  signatureSetups: SignatureSetupCluster[];
  operatorProfile: Omit<OperatorProfileSummary, "anchors"> & { anchors: AggregateAnchor[] };
}

/** Bump on a breaking change of the file format; the loader accepts only this version. */
export const AGGREGATE_VERSION = 3;

export interface AggregateProfile {
  kind: "sightline-aggregate";
  version: typeof AGGREGATE_VERSION;
  entry: SeriesCatalogEntry;
  availableAgents: string[];
  /** Tournament stages with at least AGGREGATE_THRESHOLDS.minSnapshotRounds rounds, and their round counts. */
  events?: EventSample[];
  snapshots: Record<string, AggregateSnapshot | null>;
}

export function isAggregateProfile(value: unknown): value is AggregateProfile {
  if (!value || typeof value !== "object") return false;
  const v = value as Partial<AggregateProfile>;
  return v.kind === "sightline-aggregate" && v.version === AGGREGATE_VERSION && typeof v.snapshots === "object" && v.snapshots !== null;
}

/** What the workbench and the API routes analyse: full telemetry or a result snapshot. */
export type LoadedSeries = { entry: SeriesCatalogEntry; blueprint: TacticalMapBlueprint } & (
  | { kind: "series"; series: SeriesTelemetry }
  | { kind: "snapshot"; profile: AggregateProfile }
);

/** The committed numbers for one slice, or null when they are withheld. A stage exists for all economies only. */
export function findSnapshot(
  profile: AggregateProfile,
  side: Side | "all",
  economy: EconomyTier | "all",
  event = "all"
): AggregateSnapshot | null {
  if (event === "all") return profile.snapshots[snapshotKey(side, economy)] ?? null;
  return economy === "all" ? profile.snapshots[snapshotKey(side, "all", event)] ?? null : null;
}

/** False when the public build has no numbers for this slice. Full telemetry can always be sliced. */
export function isSlicePublished(
  loaded: LoadedSeries,
  side: Side | "all",
  economy: EconomyTier | "all",
  event = "all"
): boolean {
  return loaded.kind !== "snapshot" || findSnapshot(loaded.profile, side, economy, event) !== null;
}

/** Stages a request may filter by. Snapshots list only the stages that are large enough to name. */
export function listEventNames(loaded: LoadedSeries): string[] {
  if (loaded.kind === "snapshot") return (loaded.profile.events ?? []).map((e) => e.name);
  return [...new Set(loaded.series.rounds.flatMap((r) => (r.event ? [r.event] : [])))];
}

/** A share of the peak rounded to the published steps. */
export function coarsenDensity(value: number): number {
  return Math.max(0, Math.min(HEATMAP_STEPS, Math.round(HEATMAP_STEPS * value))) / HEATMAP_STEPS;
}

/** `values` are relative to the peak (0..1). Cells under `floor` are stored as empty. */
export function encodeHeatmapValues(values: number[], floor = 0): string {
  const bytes = Uint8Array.from(values, (v) => (v < floor ? 0 : Math.round(coarsenDensity(v) * HEATMAP_STEPS)));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function decodeHeatmapValues(encoded: string, cellCount: number): number[] {
  const zeros = () => new Array<number>(cellCount).fill(0);
  if (!encoded) return zeros();
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    return zeros();
  }
  if (binary.length !== cellCount) return zeros();
  const out = new Array<number>(cellCount);
  for (let i = 0; i < cellCount; i += 1) out[i] = Math.min(1, binary.charCodeAt(i) / HEATMAP_STEPS);
  return out;
}
