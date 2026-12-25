import type {
  MapCallout,
  MapZonePolygon,
  TacticalMapBlueprint,
  Vec2,
  WallSegment,
} from "../../domain/types.ts";

export interface MapBounds {
  min: Vec2;
  max: Vec2;
}

/**
 * Square, aspect-preserving frame from GRID `map.bounds` (centimetres) to Sightline's
 * normalized [0, 1] canvas space. Screen y grows downward, so game +y maps to smaller y.
 */
export interface MapFrame {
  originX: number;
  originY: number;
  sideCm: number;
}

export function createMapFrame(bounds: MapBounds): MapFrame {
  const width = bounds.max.x - bounds.min.x;
  const height = bounds.max.y - bounds.min.y;
  if (!(width > 0) || !(height > 0)) {
    throw new Error("Map bounds must have a positive width and height.");
  }
  const sideCm = Math.max(width, height);
  const cx = (bounds.min.x + bounds.max.x) / 2;
  const cy = (bounds.min.y + bounds.max.y) / 2;
  return { originX: cx - sideCm / 2, originY: cy + sideCm / 2, sideCm };
}

export function toNormalized(frame: MapFrame, point: Vec2): Vec2 {
  return {
    x: (point.x - frame.originX) / frame.sideCm,
    y: (frame.originY - point.y) / frame.sideCm,
  };
}

/** Converts a game-space direction (x, y) into normalized canvas space (y flipped). */
export function toNormalizedDirection(dir: Vec2): Vec2 | null {
  const len = Math.hypot(dir.x, dir.y);
  if (len < 1e-6) return null;
  return { x: dir.x / len, y: -dir.y / len };
}

export function cmToNormalized(frame: MapFrame, cm: number): number {
  return cm / frame.sideCm;
}

/** Walkable-area mask learned from where players have actually stood. */
export interface OccupancyGrid {
  size: number;
  cells: Uint8Array;
}

export interface OccupancyOptions {
  size?: number;
  minSamplesPerCell?: number;
  closingRadius?: number;
  minComponentCells?: number;
}

function cellIndex(size: number, cx: number, cy: number): number {
  return cy * size + cx;
}

function toCell(size: number, v: number): number {
  return Math.min(size - 1, Math.max(0, Math.floor(v * size)));
}

function dilate(src: Uint8Array, size: number, radius: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!src[cellIndex(size, x, y)]) continue;
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          out[cellIndex(size, nx, ny)] = 1;
        }
      }
    }
  }
  return out;
}

function erode(src: Uint8Array, size: number, radius: number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let keep = 1;
      for (let dy = -radius; dy <= radius && keep; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size || !src[cellIndex(size, nx, ny)]) {
            keep = 0;
            break;
          }
        }
      }
      out[cellIndex(size, x, y)] = keep;
    }
  }
  return out;
}

function removeSmallComponents(cells: Uint8Array, size: number, minCells: number): Uint8Array {
  const out = new Uint8Array(cells);
  const seen = new Uint8Array(cells.length);
  const stack: number[] = [];
  for (let start = 0; start < cells.length; start += 1) {
    if (!out[start] || seen[start]) continue;
    const component: number[] = [];
    stack.push(start);
    seen[start] = 1;
    while (stack.length > 0) {
      const idx = stack.pop()!;
      component.push(idx);
      const x = idx % size;
      const y = Math.floor(idx / size);
      const neighbours = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ];
      for (const [nx, ny] of neighbours) {
        if (nx! < 0 || ny! < 0 || nx! >= size || ny! >= size) continue;
        const n = cellIndex(size, nx!, ny!);
        if (out[n] && !seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    if (component.length < minCells) {
      for (const idx of component) out[idx] = 0;
    }
  }
  return out;
}

/**
 * Builds the walkable mask: a cell is walkable when enough position samples fall in it,
 * then a morphological closing bridges sampling gaps inside corridors and tiny
 * disconnected specks (noise, ability-displaced positions) are dropped.
 */
export function buildOccupancyGrid(points: Vec2[], options: OccupancyOptions = {}): OccupancyGrid {
  const size = options.size ?? 128;
  const counts = new Uint32Array(size * size);
  for (const p of points) addSampleToCounts(counts, size, p);
  return occupancyFromCounts(counts, size, options);
}

/** Adds one normalized position to a size×size count raster (ignored when off-map). */
export function addSampleToCounts(counts: Uint32Array, size: number, p: Vec2): void {
  if (!(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return;
  counts[cellIndex(size, toCell(size, p.x), toCell(size, p.y))]! += 1;
}

export function occupancyFromCounts(
  counts: Uint32Array,
  size: number,
  options: OccupancyOptions = {}
): OccupancyGrid {
  const minSamples = options.minSamplesPerCell ?? 2;
  const closingRadius = options.closingRadius ?? 1;
  const minComponent = options.minComponentCells ?? 12;
  let cells: Uint8Array = new Uint8Array(size * size);
  for (let i = 0; i < counts.length; i += 1) {
    cells[i] = counts[i]! >= minSamples ? 1 : 0;
  }
  if (closingRadius > 0) {
    cells = erode(dilate(cells, size, closingRadius), size, closingRadius);
  }
  cells = removeSmallComponents(cells, size, minComponent);
  return { size, cells };
}

export function isWalkable(grid: OccupancyGrid, point: Vec2): boolean {
  if (!(point.x >= 0 && point.x < 1 && point.y >= 0 && point.y < 1)) return false;
  return grid.cells[cellIndex(grid.size, toCell(grid.size, point.x), toCell(grid.size, point.y))] === 1;
}

export function walkableCellCount(grid: OccupancyGrid): number {
  let n = 0;
  for (const c of grid.cells) n += c;
  return n;
}

/**
 * Marches from `origin` along `dir` (normalized space) and returns the last walkable point
 * before the ray leaves the learned floor, or the point at `maxDist`, whichever comes first.
 */
export function marchToWall(grid: OccupancyGrid, origin: Vec2, dir: Vec2, maxDist: number): Vec2 {
  const step = 0.5 / grid.size;
  let last = { ...origin };
  for (let t = step; t <= maxDist; t += step) {
    const p = { x: origin.x + dir.x * t, y: origin.y + dir.y * t };
    if (!isWalkable(grid, p)) return last;
    last = p;
  }
  return last;
}

/** Nearest walkable cell centre to `point` (spiral search), or the point itself if none. */
export function snapToWalkable(grid: OccupancyGrid, point: Vec2): Vec2 {
  if (isWalkable(grid, point)) return point;
  const size = grid.size;
  const cx = toCell(size, point.x);
  const cy = toCell(size, point.y);
  for (let r = 1; r < size; r += 1) {
    let best: Vec2 | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (let dy = -r; dy <= r; dy += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        if (!grid.cells[cellIndex(size, nx, ny)]) continue;
        const c = { x: (nx + 0.5) / size, y: (ny + 0.5) / size };
        const d = (c.x - point.x) ** 2 + (c.y - point.y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
    }
    if (best) return best;
  }
  return point;
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

/** Greedy rectangle cover of the walkable mask (row runs merged downward). */
export function floorRectangles(grid: OccupancyGrid): Vec2[][] {
  const { size, cells } = grid;
  const used = new Uint8Array(cells.length);
  const rects: Vec2[][] = [];
  for (let y = 0; y < size; y += 1) {
    let x = 0;
    while (x < size) {
      if (!cells[cellIndex(size, x, y)] || used[cellIndex(size, x, y)]) {
        x += 1;
        continue;
      }
      let x2 = x;
      while (x2 + 1 < size && cells[cellIndex(size, x2 + 1, y)] && !used[cellIndex(size, x2 + 1, y)]) x2 += 1;
      let y2 = y;
      const rowFits = (row: number) => {
        for (let i = x; i <= x2; i += 1) {
          if (!cells[cellIndex(size, i, row)] || used[cellIndex(size, i, row)]) return false;
        }
        return true;
      };
      while (y2 + 1 < size && rowFits(y2 + 1)) y2 += 1;
      for (let yy = y; yy <= y2; yy += 1) for (let xx = x; xx <= x2; xx += 1) used[cellIndex(size, xx, yy)] = 1;
      const x0n = round4(x / size);
      const x1n = round4((x2 + 1) / size);
      const y0n = round4(y / size);
      const y1n = round4((y2 + 1) / size);
      rects.push([
        { x: x0n, y: y0n },
        { x: x1n, y: y0n },
        { x: x1n, y: y1n },
        { x: x0n, y: y1n },
      ]);
      x = x2 + 1;
    }
  }
  return rects;
}

/**
 * Boundary between walkable and blocked cells as merged axis-aligned wall segments.
 * These are the same segments the canvas draws and the Operator raycaster tests against.
 */
export function boundaryWalls(grid: OccupancyGrid): WallSegment[] {
  const { size, cells } = grid;
  const walk = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < size && y < size && cells[cellIndex(size, x, y)] === 1;
  const walls: WallSegment[] = [];

  // Horizontal edges on grid line y (between row y-1 and row y)
  for (let y = 0; y <= size; y += 1) {
    let runStart = -1;
    for (let x = 0; x <= size; x += 1) {
      const isEdge = x < size && walk(x, y - 1) !== walk(x, y);
      if (isEdge && runStart < 0) runStart = x;
      if (!isEdge && runStart >= 0) {
        walls.push({ x1: round4(runStart / size), y1: round4(y / size), x2: round4(x / size), y2: round4(y / size) });
        runStart = -1;
      }
    }
  }
  // Vertical edges on grid line x (between column x-1 and column x)
  for (let x = 0; x <= size; x += 1) {
    let runStart = -1;
    for (let y = 0; y <= size; y += 1) {
      const isEdge = y < size && walk(x - 1, y) !== walk(x, y);
      if (isEdge && runStart < 0) runStart = y;
      if (!isEdge && runStart >= 0) {
        walls.push({ x1: round4(x / size), y1: round4(runStart / size), x2: round4(x / size), y2: round4(y / size) });
        runStart = -1;
      }
    }
  }
  return walls;
}

export interface SiteCluster {
  centroid: Vec2;
  plantCount: number;
  box: { minX: number; minY: number; maxX: number; maxY: number };
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[idx]!;
}

/**
 * Groups spike plant positions into bomb sites with single-linkage clustering (eps in
 * normalized units). Clusters with fewer than `minShare` of all plants are discarded.
 */
export function clusterPlantSites(plants: Vec2[], eps = 0.07, minShare = 0.05): SiteCluster[] {
  const n = plants.length;
  if (n === 0) return [];
  const label = new Int32Array(n).fill(-1);
  let next = 0;
  for (let i = 0; i < n; i += 1) {
    if (label[i] !== -1) continue;
    label[i] = next;
    const queue = [i];
    while (queue.length > 0) {
      const a = queue.pop()!;
      for (let b = 0; b < n; b += 1) {
        if (label[b] !== -1) continue;
        const dx = plants[a]!.x - plants[b]!.x;
        const dy = plants[a]!.y - plants[b]!.y;
        if (dx * dx + dy * dy <= eps * eps) {
          label[b] = next;
          queue.push(b);
        }
      }
    }
    next += 1;
  }
  const groups = new Map<number, Vec2[]>();
  plants.forEach((p, i) => {
    const g = groups.get(label[i]!) ?? [];
    g.push(p);
    groups.set(label[i]!, g);
  });
  const sites: SiteCluster[] = [];
  for (const pts of groups.values()) {
    if (pts.length < Math.max(2, minShare * n)) continue;
    const xs = pts.map((p) => p.x).sort((a, b) => a - b);
    const ys = pts.map((p) => p.y).sort((a, b) => a - b);
    sites.push({
      centroid: {
        x: xs.reduce((s, v) => s + v, 0) / xs.length,
        y: ys.reduce((s, v) => s + v, 0) / ys.length,
      },
      plantCount: pts.length,
      box: {
        minX: percentile(xs, 0.1),
        maxX: percentile(xs, 0.9),
        minY: percentile(ys, 0.1),
        maxY: percentile(ys, 0.9),
      },
    });
  }
  return sites.sort((a, b) => b.plantCount - a.plantCount);
}

/**
 * Names sites by compass direction from the map's walkable centroid when ingesting raw data.
 * Verified A/B/C site letters are applied at load time by `src/domain/maps/siteLetters.ts`.
 */
export function compassLabel(point: Vec2, center: Vec2): string {
  const dx = point.x - center.x;
  const dy = center.y - point.y;
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const dirs = ["E", "NE", "N", "NW", "W", "SW", "S", "SE"];
  const idx = Math.round(((angle + 360) % 360) / 45) % 8;
  return dirs[idx]!;
}

function gridCentroid(grid: OccupancyGrid): Vec2 {
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let y = 0; y < grid.size; y += 1) {
    for (let x = 0; x < grid.size; x += 1) {
      if (!grid.cells[cellIndex(grid.size, x, y)]) continue;
      sx += (x + 0.5) / grid.size;
      sy += (y + 0.5) / grid.size;
      n += 1;
    }
  }
  return n === 0 ? { x: 0.5, y: 0.5 } : { x: sx / n, y: sy / n };
}

function meanPoint(points: Vec2[], fallback: Vec2): Vec2 {
  if (points.length === 0) return fallback;
  return {
    x: points.reduce((s, p) => s + p.x, 0) / points.length,
    y: points.reduce((s, p) => s + p.y, 0) / points.length,
  };
}

export interface DerivedBlueprintInput {
  mapId: string;
  displayName: string;
  grid: OccupancyGrid;
  plants: Vec2[];
  attackerSpawnSamples: Vec2[];
  defenderSpawnSamples: Vec2[];
  gameCount: number;
}

/**
 * A tactical blueprint learned entirely from GRID telemetry: floor = where players stood,
 * walls = edge of that floor, sites = spike plant clusters, spawns = freeze-time positions.
 * No Riot map art or callout data is used.
 */
export function deriveBlueprint(input: DerivedBlueprintInput): TacticalMapBlueprint {
  const { grid } = input;
  const center = gridCentroid(grid);
  const attackerSpawn = snapToWalkable(grid, meanPoint(input.attackerSpawnSamples, { x: 0.5, y: 0.9 }));
  const defenderSpawn = snapToWalkable(grid, meanPoint(input.defenderSpawnSamples, { x: 0.5, y: 0.1 }));
  const sites = clusterPlantSites(input.plants);

  const usedLabels = new Map<string, number>();
  const siteZones: MapZonePolygon[] = [];
  const callouts: MapCallout[] = [];
  const pad = 0.025;
  for (const site of sites) {
    let label = compassLabel(site.centroid, center);
    const dup = usedLabels.get(label) ?? 0;
    usedLabels.set(label, dup + 1);
    if (dup > 0) label = `${label}${dup + 1}`;
    const { minX, minY, maxX, maxY } = site.box;
    siteZones.push({
      id: `${input.mapId}-site-${label.toLowerCase()}`,
      label: `${label} SITE`,
      kind: "site",
      points: [
        { x: round4(minX - pad), y: round4(minY - pad) },
        { x: round4(maxX + pad), y: round4(minY - pad) },
        { x: round4(maxX + pad), y: round4(maxY + pad) },
        { x: round4(minX - pad), y: round4(maxY + pad) },
      ],
    });
    callouts.push({ name: `${label} SITE`, x: round4(site.centroid.x), y: round4(site.centroid.y), emphasis: "site" });
    const approach = snapToWalkable(grid, {
      x: site.centroid.x + (attackerSpawn.x - site.centroid.x) * 0.38,
      y: site.centroid.y + (attackerSpawn.y - site.centroid.y) * 0.38,
    });
    callouts.push({ name: `${label} APPROACH`, x: round4(approach.x), y: round4(approach.y), emphasis: "lane" });
    const retake = snapToWalkable(grid, {
      x: site.centroid.x + (defenderSpawn.x - site.centroid.x) * 0.38,
      y: site.centroid.y + (defenderSpawn.y - site.centroid.y) * 0.38,
    });
    callouts.push({ name: `${label} RETAKE`, x: round4(retake.x), y: round4(retake.y), emphasis: "lane" });
  }
  const mid = snapToWalkable(grid, {
    x: (attackerSpawn.x + defenderSpawn.x) / 2,
    y: (attackerSpawn.y + defenderSpawn.y) / 2,
  });
  callouts.push({ name: "MID", x: round4(mid.x), y: round4(mid.y), emphasis: "lane" });
  callouts.push({ name: "ATK SPAWN", x: round4(attackerSpawn.x), y: round4(attackerSpawn.y), emphasis: "lane" });
  callouts.push({ name: "DEF SPAWN", x: round4(defenderSpawn.x), y: round4(defenderSpawn.y), emphasis: "lane" });

  return {
    id: input.mapId,
    name: input.displayName,
    subtitle: `Floor learned from GRID positions · ${input.gameCount} maps · ${sites.length} sites`,
    floorPolygons: floorRectangles(grid),
    siteZones,
    wallSegments: boundaryWalls(grid),
    callouts,
    attackerSpawn: { x: round4(attackerSpawn.x), y: round4(attackerSpawn.y) },
    defenderSpawn: { x: round4(defenderSpawn.x), y: round4(defenderSpawn.y) },
  };
}
