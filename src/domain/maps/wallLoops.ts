import type { Vec2, WallSegment } from "@/domain/types";

export const LEARNED_GRID_CELL = 1 / 128;
export const DEFAULT_SIMPLIFY_EPS = 0.75 * LEARNED_GRID_CELL;

function ptKey(x: number, y: number): string {
  return `${Math.round(x * 10000)},${Math.round(y * 10000)}`;
}

function pointToSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / lenSq));
  const px = a.x + t * vx;
  const py = a.y + t * vy;
  return Math.hypot(p.x - px, p.y - py);
}

function removeCollinearVertices(ring: Vec2[]): Vec2[] {
  if (ring.length <= 3) return ring;
  const out: Vec2[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i += 1) {
    const prev = ring[(i - 1 + n) % n]!;
    const curr = ring[i]!;
    const next = ring[(i + 1) % n]!;
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 1e-9 || len2 < 1e-9) continue;
    const cross = Math.abs(dx1 * dy2 - dy1 * dx2);
    const dot = dx1 * dx2 + dy1 * dy2;
    if (cross <= 1e-6 * len1 * len2 && dot > 0) continue;
    out.push(curr);
  }
  return out.length >= 3 ? out : ring;
}

/**
 * Traces wall segments into simple closed boundary loops when every endpoint has
 * degree 2 (true of GRID-learned floor contours). Returns null for open blueprints
 * or hand-drawn schematics that include interior wall stubs or T-junctions.
 */
export function traceWallLoops(walls: WallSegment[]): Vec2[][] | null {
  if (walls.length < 4) return null;

  interface AdjEdge {
    segIdx: number;
    toKey: string;
    toPt: Vec2;
  }

  const pointByKey = new Map<string, Vec2>();
  const adj = new Map<string, AdjEdge[]>();

  for (let i = 0; i < walls.length; i += 1) {
    const w = walls[i]!;
    if (Math.hypot(w.x2 - w.x1, w.y2 - w.y1) < 1e-6) return null;
    const k1 = ptKey(w.x1, w.y1);
    const k2 = ptKey(w.x2, w.y2);
    if (k1 === k2) return null;

    if (!pointByKey.has(k1)) pointByKey.set(k1, { x: w.x1, y: w.y1 });
    if (!pointByKey.has(k2)) pointByKey.set(k2, { x: w.x2, y: w.y2 });

    const list1 = adj.get(k1) ?? [];
    list1.push({ segIdx: i, toKey: k2, toPt: { x: w.x2, y: w.y2 } });
    adj.set(k1, list1);

    const list2 = adj.get(k2) ?? [];
    list2.push({ segIdx: i, toKey: k1, toPt: { x: w.x1, y: w.y1 } });
    adj.set(k2, list2);
  }

  for (const edges of adj.values()) {
    if (edges.length !== 2) return null;
  }

  const usedSeg = new Uint8Array(walls.length);
  const loops: Vec2[][] = [];

  for (let startSeg = 0; startSeg < walls.length; startSeg += 1) {
    if (usedSeg[startSeg]) continue;

    const firstWall = walls[startSeg]!;
    const startKey = ptKey(firstWall.x1, firstWall.y1);
    let currKey = ptKey(firstWall.x2, firstWall.y2);
    usedSeg[startSeg] = 1;

    const ring: Vec2[] = [{ x: firstWall.x1, y: firstWall.y1 }];
    let guard = 0;

    while (currKey !== startKey) {
      guard += 1;
      if (guard > walls.length + 2) return null;

      ring.push(pointByKey.get(currKey)!);
      const edges = adj.get(currKey);
      if (!edges) return null;
      const nextEdge = edges.find((e) => !usedSeg[e.segIdx]);
      if (!nextEdge) return null;

      usedSeg[nextEdge.segIdx] = 1;
      currKey = nextEdge.toKey;
    }

    if (ring.length < 3) return null;
    loops.push(removeCollinearVertices(ring));
  }

  return loops.length > 0 ? loops : null;
}

function rdpOpen(pts: Vec2[], epsilon: number): Vec2[] {
  if (pts.length <= 2) return pts;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  let maxDist = -1;
  let maxIdx = -1;

  for (let i = 1; i < pts.length - 1; i += 1) {
    const d = pointToSegmentDistance(pts[i]!, first, last);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist <= epsilon || maxIdx <= 0) {
    return [first, last];
  }

  const left = rdpOpen(pts.slice(0, maxIdx + 1), epsilon);
  const right = rdpOpen(pts.slice(maxIdx), epsilon);
  return [...left.slice(0, -1), ...right];
}

/**
 * Simplifies a closed ring via symmetric Ramer-Douglas-Peucker split between
 * vertex 0 and its farthest vertex, keeping sharp architectural corners intact.
 */
export function simplifyClosedLoop(loop: Vec2[], epsilon: number): Vec2[] {
  if (loop.length <= 4 || epsilon <= 0) return loop;

  const start = loop[0]!;
  let farIdx = 1;
  let farDistSq = -1;
  for (let i = 1; i < loop.length; i += 1) {
    const dx = loop[i]!.x - start.x;
    const dy = loop[i]!.y - start.y;
    const dSq = dx * dx + dy * dy;
    if (dSq > farDistSq) {
      farDistSq = dSq;
      farIdx = i;
    }
  }

  const chainA = loop.slice(0, farIdx + 1);
  const chainB = [...loop.slice(farIdx), start];

  const simpA = rdpOpen(chainA, epsilon);
  const simpB = rdpOpen(chainB, epsilon);
  const merged = [...simpA.slice(0, -1), ...simpB.slice(0, -1)];
  return merged.length >= 3 ? merged : loop;
}

function maxDirectedRingDist(fromRing: Vec2[], toRing: Vec2[]): number {
  let worst = 0;
  const n = toRing.length;
  for (const pt of fromRing) {
    let best = Number.POSITIVE_INFINITY;
    for (let j = 0; j < n; j += 1) {
      const a = toRing[j]!;
      const b = toRing[(j + 1) % n]!;
      const d = pointToSegmentDistance(pt, a, b);
      if (d < best) best = d;
    }
    if (best > worst) worst = best;
  }
  return worst;
}

/** Exact bidirectional Hausdorff distance between two closed polygonal boundaries. */
export function loopHausdorffDistance(raw: Vec2[], simplified: Vec2[]): number {
  return Math.max(maxDirectedRingDist(raw, simplified), maxDirectedRingDist(simplified, raw));
}

function orient(a: Vec2, b: Vec2, c: Vec2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(p: Vec2, a: Vec2, b: Vec2): boolean {
  const eps = 1e-9;
  return (
    Math.abs(orient(a, b, p)) <= eps &&
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps
  );
}

function segmentsIntersect(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): boolean {
  if (
    Math.max(a1.x, a2.x) < Math.min(b1.x, b2.x) - 1e-9 ||
    Math.max(b1.x, b2.x) < Math.min(a1.x, a2.x) - 1e-9 ||
    Math.max(a1.y, a2.y) < Math.min(b1.y, b2.y) - 1e-9 ||
    Math.max(b1.y, b2.y) < Math.min(a1.y, a2.y) - 1e-9
  ) {
    return false;
  }

  const d1 = orient(a1, a2, b1);
  const d2 = orient(a1, a2, b2);
  const d3 = orient(b1, b2, a1);
  const d4 = orient(b1, b2, a2);
  const eps = 1e-9;

  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
      ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) {
    return true;
  }

  if (Math.abs(d1) <= eps && onSegment(b1, a1, a2)) return true;
  if (Math.abs(d2) <= eps && onSegment(b2, a1, a2)) return true;
  if (Math.abs(d3) <= eps && onSegment(a1, b1, b2)) return true;
  if (Math.abs(d4) <= eps && onSegment(a2, b1, b2)) return true;
  return false;
}

export interface VisualWallGeometry {
  loops: Vec2[][];
  safeEvenOdd: boolean;
}

/** Counts pairwise intersecting non-adjacent edges within each loop and across loops. */
export function countLoopCrossings(loops: Vec2[][]): number {
  let crossings = 0;
  for (let li = 0; li < loops.length; li += 1) {
    const loopA = loops[li]!;
    const nA = loopA.length;
    for (let i = 0; i < nA; i += 1) {
      const a1 = loopA[i]!;
      const a2 = loopA[(i + 1) % nA]!;

      for (let j = i + 2; j < nA; j += 1) {
        if (i === 0 && j === nA - 1) continue;
        const b1 = loopA[j]!;
        const b2 = loopA[(j + 1) % nA]!;
        if (segmentsIntersect(a1, a2, b1, b2)) crossings += 1;
      }

      for (let lj = li + 1; lj < loops.length; lj += 1) {
        const loopB = loops[lj]!;
        const nB = loopB.length;
        for (let j = 0; j < nB; j += 1) {
          const b1 = loopB[j]!;
          const b2 = loopB[(j + 1) % nB]!;
          if (segmentsIntersect(a1, a2, b1, b2)) crossings += 1;
        }
      }
    }
  }
  return crossings;
}

/** Checks whether any non-adjacent edges intersect inside a loop or across separate loops. */
export function loopsHaveCrossings(loops: Vec2[][]): boolean {
  return countLoopCrossings(loops) > 0;
}

function polygonArea(ring: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) * 0.5;
}

/**
 * Produces simplified closed boundary loops for canvas rendering within the strict
 * Hausdorff tolerance (default <= 0.75 grid cell < 1 grid cell) without introducing
 * any new self-intersections beyond `raw`. Sets `safeEvenOdd` when the map geometry
 * is cleanly non-crossing so floor fills can use `evenodd` safely.
 * Returns null for open/hand-drawn wall blueprints so canvas falls back cleanly.
 */
export function buildVisualWallLoops(
  walls: WallSegment[],
  epsilon: number = DEFAULT_SIMPLIFY_EPS
): VisualWallGeometry | null {
  const raw = traceWallLoops(walls);
  if (!raw) return null;

  const rawCrossings = countLoopCrossings(raw);
  const scales = [1, 0.5, 0.25, 0.125];
  for (const scale of scales) {
    const eps = epsilon * scale;
    const candidate = raw.map((ring) => simplifyClosedLoop(ring, eps));
    const validGeometry = candidate.every(
      (ring, idx) =>
        ring.length >= 3 &&
        polygonArea(ring) > 1e-6 &&
        loopHausdorffDistance(raw[idx]!, ring) <= epsilon + 1e-9
    );
    if (!validGeometry) continue;
    const simCrossings = countLoopCrossings(candidate);
    if (simCrossings <= rawCrossings) {
      return {
        loops: candidate,
        safeEvenOdd: rawCrossings === 0 && simCrossings === 0,
      };
    }
  }

  return {
    loops: raw,
    safeEvenOdd: rawCrossings === 0,
  };
}
