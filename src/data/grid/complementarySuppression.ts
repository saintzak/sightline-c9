import { AGGREGATE_THRESHOLDS, snapshotKey, type AggregateProfile } from "@/domain/seriesSources";

/**
 * Complementary suppression for the committed snapshots.
 *
 * Withholding a small slice is not enough when its siblings are published: "all" minus "defense"
 * is "attack". Every published slice is therefore treated as a sum of disjoint cells (side x
 * economy, or side x stage). A group of cells is exposed when its indicator vector lies in the
 * span of the published slices, because its counts, rates and density then follow by subtraction.
 *
 * Two rules decide which groups must not be exposed:
 * - a slice the export withholds (including the stages too small to list): under minSnapshotRounds;
 * - any other mix of cells, which no screen or file names: under minMixedGroupRounds.
 * A cell that the published numbers prove to be empty changes nothing: a slice plus such a cell
 * counts as that slice.
 *
 * Mean positions (Operator anchors, setup centroids) are protected by `blurMeanPosition` instead.
 */

const CELL_SIDES = ["attack", "defense"] as const;
const TABLE_SIDES = [...CELL_SIDES, "all"] as const;
const ECONOMIES = ["pistol", "eco", "force", "full_buy"] as const;
const EPSILON = 1e-7;

type SnapshotMap = AggregateProfile["snapshots"];

interface TableSlice {
  key: string;
  /** `side|all` slices anchor the profile and are never withheld. */
  isTotal: boolean;
  cells: number[];
}

interface DisclosureTable {
  cellCount: number;
  slices: TableSlice[];
  /** Indicator vectors of the groups that are slices in their own right. */
  named: number[][];
  /** Totals that are public outside the snapshots: the round count of each listed stage. */
  publicTotals: Array<{ cells: number[]; rounds: number }>;
}

function buildTables(eventRounds: ReadonlyArray<{ name: string; rounds: number }>): DisclosureTable[] {
  const table = (columns: string[], keyOf: (side: (typeof TABLE_SIDES)[number], column: string) => string, extraColumn: boolean) => {
    const width = columns.length + (extraColumn ? 1 : 0);
    const cellsOf = (side: (typeof TABLE_SIDES)[number], column: number | null) =>
      CELL_SIDES.flatMap((cellSide) =>
        Array.from({ length: width }, (_, c) =>
          Number((side === "all" || side === cellSide) && (column === null || column === c))
        )
      );
    const slices = TABLE_SIDES.flatMap((side) => [
      { key: snapshotKey(side, "all"), isTotal: true, cells: cellsOf(side, null) },
      ...columns.map((column, c) => ({ key: keyOf(side, column), isTotal: false, cells: cellsOf(side, c) })),
    ]);
    const unlisted = extraColumn ? TABLE_SIDES.map((side) => cellsOf(side, columns.length)) : [];
    return {
      cellCount: width * CELL_SIDES.length,
      cellsOf,
      slices,
      named: [...slices.map((s) => s.cells), ...unlisted],
    };
  };

  const economy = table([...ECONOMIES], (side, e) => snapshotKey(side, e as (typeof ECONOMIES)[number]), false);
  const tables: DisclosureTable[] = [
    { cellCount: economy.cellCount, slices: economy.slices, named: economy.named, publicTotals: [] },
  ];
  if (eventRounds.length > 0) {
    // The extra column stands for the stages too small to be listed at all.
    const stages = table(eventRounds.map((e) => e.name), (side, name) => snapshotKey(side, "all", name), true);
    tables.push({
      cellCount: stages.cellCount,
      slices: stages.slices,
      named: stages.named,
      publicTotals: eventRounds.map((e, c) => ({ cells: stages.cellsOf("all", c), rounds: e.rounds })),
    });
  }
  return tables;
}

/** Reduced row echelon form; each row keeps the matching combination of right-hand sides. */
class Span {
  private readonly rows: Array<{ pivot: number; cells: number[]; value: number }> = [];

  /** Returns the remainder of a vector after removing everything the span explains. */
  private reduce(cells: number[], value: number): { cells: number[]; value: number } {
    const rest = [...cells];
    let v = value;
    for (const row of this.rows) {
      const factor = rest[row.pivot]!;
      if (Math.abs(factor) < EPSILON) continue;
      for (let i = 0; i < rest.length; i += 1) rest[i] = rest[i]! - factor * row.cells[i]!;
      v -= factor * row.value;
    }
    return { cells: rest, value: v };
  }

  add(cells: number[], value = 0): void {
    const rest = this.reduce(cells, value);
    const pivot = rest.cells.findIndex((c) => Math.abs(c) > EPSILON);
    if (pivot < 0) return;
    const scale = rest.cells[pivot]!;
    const row = { pivot, cells: rest.cells.map((c) => c / scale), value: rest.value / scale };
    for (const other of this.rows) {
      const factor = other.cells[pivot]!;
      if (Math.abs(factor) < EPSILON) continue;
      other.cells = other.cells.map((c, i) => c - factor * row.cells[i]!);
      other.value -= factor * row.value;
    }
    this.rows.push(row);
  }

  /** The value of a vector if the span determines it, otherwise null. */
  valueOf(cells: number[]): number | null {
    const rest = this.reduce(cells, 0);
    return rest.cells.every((c) => Math.abs(c) < EPSILON) ? -rest.value : null;
  }
}

const allCells = (cellCount: number): number[] => Array.from({ length: cellCount }, (_, i) => i);
const unitVector = (length: number, index: number): number[] => Array.from({ length }, (_, i) => Number(i === index));

/** Visits every non-empty group of the given cells. */
function forEachGroup(cellCount: number, cellIndexes: number[], visit: (cells: number[]) => void): void {
  for (let mask = 1; mask < 2 ** cellIndexes.length; mask += 1) {
    const cells = new Array<number>(cellCount).fill(0);
    cellIndexes.forEach((cell, bit) => {
      if ((mask >> bit) & 1) cells[cell] = 1;
    });
    visit(cells);
  }
}

/** Round threshold of a group, given the cells that are not known to be empty. */
function roundThresholds(table: DisclosureTable, open: number[]): (cells: number[]) => number {
  const keyOf = (cells: number[]) => open.map((i) => cells[i]).join("");
  const named = new Set(table.named.map(keyOf));
  return (cells) =>
    named.has(keyOf(cells)) ? AGGREGATE_THRESHOLDS.minSnapshotRounds : AGGREGATE_THRESHOLDS.minMixedGroupRounds;
}

/**
 * Adds every cell the span proves to be empty (sizes are never negative, so a group of size zero
 * has only empty cells) and returns the candidates that may still hold something. A caller that
 * knows the true sizes can pass just the empty cells as candidates.
 */
function resolveEmptyCells(span: Span, cellCount: number, candidates = allCells(cellCount)): number[] {
  let open = candidates;
  for (;;) {
    const empty = new Set<number>();
    forEachGroup(cellCount, open, (cells) => {
      const size = span.valueOf(cells);
      if (size !== null && Math.abs(size) < 0.5) cells.forEach((on, i) => on && empty.add(i));
    });
    if (empty.size === 0) return open;
    for (const i of empty) span.add(unitVector(cellCount, i), 0);
    open = open.filter((i) => !empty.has(i));
  }
}

export interface ExposedGroup {
  /** Rounds or casts in the group, depending on the layer. */
  size: number;
  layer: "slice" | "heatmap";
  cells: string;
}

/**
 * Attacker's view: works from the published profile alone and lists every group of cells whose
 * size can be computed and is above zero but under its threshold (rounds for a slice, casts for a
 * density grid).
 */
export function findExposedGroups(profile: Pick<AggregateProfile, "snapshots" | "events">): ExposedGroup[] {
  const exposed: ExposedGroup[] = [];
  const scan = (layer: ExposedGroup["layer"], span: Span, cellCount: number, minFor: (open: number[]) => (cells: number[]) => number) => {
    const open = resolveEmptyCells(span, cellCount);
    const min = minFor(open);
    forEachGroup(cellCount, open, (cells) => {
      const size = span.valueOf(cells);
      if (size !== null && size > 0.5 && size < min(cells) - 0.5) {
        exposed.push({ size: Math.round(size), layer, cells: cells.join("") });
      }
    });
  };

  for (const table of buildTables(profile.events ?? [])) {
    const rounds = new Span();
    const casts = new Span();
    for (const total of table.publicTotals) rounds.add(total.cells, total.rounds);
    for (const slice of table.slices) {
      const snap = profile.snapshots[slice.key];
      if (!snap) continue;
      rounds.add(slice.cells, snap.matchedRounds);
      if (snap.heatmap.encodedValues) casts.add(slice.cells, snap.heatmap.sampleCount);
    }
    scan("slice", rounds, table.cellCount, (open) => roundThresholds(table, open));
    scan("heatmap", casts, table.cellCount, () => () => AGGREGATE_THRESHOLDS.minHeatmapSamples);
  }
  return exposed;
}

interface SuppressionLayer {
  table: DisclosureTable;
  /** True size of every cell. */
  cellSizes: number[];
  /** Threshold of a group, given the cells that are not known to be empty; never above `largestMin`. */
  minFor: (open: number[]) => (cells: number[]) => number;
  largestMin: number;
  published: ReadonlySet<string>;
  cost: (key: string) => number;
  alsoPublic?: number[][];
}

/**
 * Cheapest set of extra slices to withhold so that no small group lies in the span of what stays
 * public, or null when no set is enough. Withholding more never exposes more, so the search can
 * stop extending a set as soon as it works.
 */
function cheapestSuppression(layer: SuppressionLayer): string[] | null {
  const { table, cellSizes, published, cost } = layer;
  const { cellCount } = table;
  const empty = allCells(cellCount).filter((i) => cellSizes[i] === 0);
  const sizeOf = (cells: number[]) => cells.reduce((sum, on, i) => sum + on * cellSizes[i]!, 0);
  const small: Array<{ cells: number[]; size: number }> = [];
  forEachGroup(cellCount, allCells(cellCount), (cells) => {
    const size = sizeOf(cells);
    if (size > 0 && size < layer.largestMin) small.push({ cells, size });
  });
  if (small.length === 0) return [];

  const isSafe = (withheld: ReadonlySet<string>) => {
    const span = new Span();
    for (const cells of layer.alsoPublic ?? []) span.add(cells, sizeOf(cells));
    for (const slice of table.slices) {
      if (published.has(slice.key) && !withheld.has(slice.key)) span.add(slice.cells, sizeOf(slice.cells));
    }
    const unproven = new Set(resolveEmptyCells(span, cellCount, empty));
    const min = layer.minFor(allCells(cellCount).filter((i) => cellSizes[i]! > 0 || unproven.has(i)));
    return small.every(({ cells, size }) => size >= min(cells) || span.valueOf(cells) === null);
  };
  const candidates = table.slices
    .filter((s) => published.has(s.key) && !s.isTotal)
    .map((s) => s.key)
    .sort((a, b) => cost(a) - cost(b) || a.localeCompare(b));

  let best: string[] | null = null;
  let bestCost = Number.POSITIVE_INFINITY;
  const extend = (from: number, chosen: string[], spent: number) => {
    if (isSafe(new Set(chosen))) {
      best = chosen;
      bestCost = spent;
      return;
    }
    for (let i = from; i < candidates.length; i += 1) {
      const next = spent + cost(candidates[i]!);
      if (next >= bestCost) break;
      extend(i + 1, [...chosen, candidates[i]!], next);
    }
  };
  if (!isSafe(new Set(candidates))) return null;
  extend(0, [], 0);
  return best;
}

export interface CellSize {
  rounds: number;
  casts: number;
}

/** True size of every cell, known only while exporting from the full profile. */
export type CellSizes = (side: "attack" | "defense", filter: { economy?: string; event?: string }) => CellSize;

export interface SuppressionResult {
  snapshots: SnapshotMap;
  withheldSlices: string[];
  withheldHeatmaps: string[];
}

/**
 * Returns the snapshots with the extra slices set to null and the extra density grids emptied, or
 * null when the profile cannot be published safely (one side is itself too small). `sizes` must
 * report the true cell sizes, including unpublished cells.
 */
export function suppressComplementary(
  snapshots: SnapshotMap,
  events: ReadonlyArray<{ name: string; rounds: number }>,
  sizes: CellSizes
): SuppressionResult | null {
  const result: SnapshotMap = { ...snapshots };
  const withheldSlices: string[] = [];
  const withheldHeatmaps: string[] = [];
  const tables = buildTables(events);
  const cellsByTable = tables.map((_, tableIndex) =>
    CELL_SIDES.flatMap((side): CellSize[] => {
      if (tableIndex === 0) return ECONOMIES.map((economy) => sizes(side, { economy }));
      const listed = events.map((e) => sizes(side, { event: e.name }));
      return [...listed, remainder(sizes(side, {}), listed)];
    })
  );
  const publishedKeys = (table: DisclosureTable, has: (snap: NonNullable<SnapshotMap[string]>) => boolean) =>
    new Set(table.slices.filter((s) => result[s.key] && has(result[s.key]!)).map((s) => s.key));

  for (const [t, table] of tables.entries()) {
    const extra = cheapestSuppression({
      table,
      cellSizes: cellsByTable[t]!.map((c) => c.rounds),
      minFor: (open) => roundThresholds(table, open),
      largestMin: AGGREGATE_THRESHOLDS.minSnapshotRounds,
      published: publishedKeys(table, () => true),
      cost: (key) => result[key]!.matchedRounds,
      alsoPublic: table.publicTotals.map((total) => total.cells),
    });
    if (!extra) return null;
    for (const key of extra) result[key] = null;
    withheldSlices.push(...extra);
  }

  for (const [t, table] of tables.entries()) {
    const extra = cheapestSuppression({
      table,
      cellSizes: cellsByTable[t]!.map((c) => c.casts),
      minFor: () => () => AGGREGATE_THRESHOLDS.minHeatmapSamples,
      largestMin: AGGREGATE_THRESHOLDS.minHeatmapSamples,
      published: publishedKeys(table, (snap) => snap.heatmap.encodedValues !== ""),
      cost: (key) => result[key]!.heatmap.sampleCount,
    });
    if (!extra) return null;
    for (const key of extra) {
      const snap = result[key]!;
      result[key] = { ...snap, heatmap: { ...snap.heatmap, hotspots: [], encodedValues: "" } };
    }
    withheldHeatmaps.push(...extra);
  }

  return { snapshots: result, withheldSlices, withheldHeatmaps };
}

/** What a side holds outside its listed stages. */
function remainder(total: CellSize, listed: CellSize[]): CellSize {
  const rest = (pick: (c: CellSize) => number) => pick(total) - listed.reduce((sum, c) => sum + pick(c), 0);
  return {
    rounds: rest((c) => c.rounds),
    casts: rest((c) => c.casts),
  };
}
