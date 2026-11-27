import type {
  CounterPin,
  SightlineOcclusionResult,
  Vec2,
  WallSegment,
} from "@/domain/types";

const EPSILON = 1e-9;

export function raySegmentIntersection(
  origin: Vec2,
  dir: Vec2,
  wall: WallSegment
): number | null {
  const vx = wall.x2 - wall.x1;
  const vy = wall.y2 - wall.y1;

  // Reject degenerate zero-length walls
  if (Math.hypot(vx, vy) < EPSILON) {
    return null;
  }

  const denom = dir.x * vy - dir.y * vx;
  if (Math.abs(denom) < EPSILON) {
    return null;
  }

  const qpx = wall.x1 - origin.x;
  const qpy = wall.y1 - origin.y;

  const t = (qpx * vy - qpy * vx) / denom;
  const u = (qpx * dir.y - qpy * dir.x) / denom;

  if (t >= 0 && u >= -EPSILON && u <= 1 + EPSILON) {
    return t;
  }

  return null;
}

export function rayCircleIntersection(
  origin: Vec2,
  dir: Vec2,
  center: Vec2,
  radius: number
): number | null {
  if (radius <= EPSILON) {
    return null;
  }

  const ocx = origin.x - center.x;
  const ocy = origin.y - center.y;

  // If the sniper is standing directly inside smoke, visibility drops immediately
  const distSq = ocx * ocx + ocy * ocy;
  if (distSq <= radius * radius) {
    return 0.004;
  }

  const b = ocx * dir.x + ocy * dir.y;
  const c = distSq - radius * radius;
  const discriminant = b * b - c;

  if (discriminant < 0) {
    return null;
  }

  const sqrtD = Math.sqrt(discriminant);
  const tNear = -b - sqrtD;
  if (tNear >= 0) {
    return tNear;
  }

  const tFar = -b + sqrtD;
  return tFar >= 0 ? tFar : null;
}

export function computePolygonArea(points: Vec2[]): number {
  if (points.length < 3) {
    return 0;
  }

  let twiceArea = 0;
  for (let i = 0; i < points.length; i += 1) {
    const curr = points[i];
    const next = points[(i + 1) % points.length];
    if (!curr || !next) continue;
    twiceArea += curr.x * next.y - next.x * curr.y;
  }

  return Math.abs(twiceArea) * 0.5;
}

export function hasUnobstructedLineOfSight(
  from: Vec2,
  to: Vec2,
  walls: WallSegment[]
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < EPSILON) {
    return true;
  }

  const dir: Vec2 = { x: dx / dist, y: dy / dist };
  for (const wall of walls) {
    const hitT = raySegmentIntersection(from, dir, wall);
    if (hitT !== null && hitT > 1e-4 && hitT < dist - 1e-4) {
      return false;
    }
  }
  return true;
}

export interface SightlineOptions {
  rayCount?: number;
  maxRange?: number;
}

/**
 * Casts an angular fan of rays from an Operator anchor against map wall segments,
 * then recomputes occlusion when smoke CounterPins are active.
 */
export function computeSightlineOcclusion(
  anchor: Vec2,
  aimAngleDeg: number,
  fovDeg: number,
  walls: WallSegment[],
  counterPins: CounterPin[] = [],
  options: SightlineOptions = {}
): SightlineOcclusionResult {
  const rayCount = Math.max(12, Math.min(180, Math.round(options.rayCount ?? 64)));
  const maxRange = Math.max(0.05, Math.min(1.5, options.maxRange ?? 0.52));
  const smokePins = counterPins.filter((pin) => pin.kind === "smoke");

  const startAngleDeg = aimAngleDeg - fovDeg * 0.5;
  const stepDeg = fovDeg / rayCount;

  const baselinePolygon: Vec2[] = [anchor];
  const counteredPolygon: Vec2[] = [anchor];

  for (let i = 0; i <= rayCount; i += 1) {
    const angleRad = ((startAngleDeg + i * stepDeg) * Math.PI) / 180;
    const dir: Vec2 = {
      x: Math.cos(angleRad),
      y: Math.sin(angleRad),
    };

    let wallDist = maxRange;
    for (const wall of walls) {
      const hit = raySegmentIntersection(anchor, dir, wall);
      if (hit !== null && hit > 1e-4 && hit < wallDist) {
        wallDist = hit;
      }
    }

    baselinePolygon.push({
      x: Number((anchor.x + dir.x * wallDist).toFixed(4)),
      y: Number((anchor.y + dir.y * wallDist).toFixed(4)),
    });

    let blockedDist = wallDist;
    for (const smoke of smokePins) {
      const hit = rayCircleIntersection(
        anchor,
        dir,
        { x: smoke.x, y: smoke.y },
        smoke.radius
      );
      if (hit !== null && hit < blockedDist) {
        blockedDist = hit;
      }
    }

    counteredPolygon.push({
      x: Number((anchor.x + dir.x * blockedDist).toFixed(4)),
      y: Number((anchor.y + dir.y * blockedDist).toFixed(4)),
    });
  }

  const baselineArea = computePolygonArea(baselinePolygon);
  const counteredArea = computePolygonArea(counteredPolygon);
  const occludedPct =
    baselineArea <= EPSILON
      ? 0
      : Math.max(0, Math.min(100, ((baselineArea - counteredArea) / baselineArea) * 100));

  return {
    anchor,
    aimAngleDeg,
    fovDeg,
    baselinePolygon,
    counteredPolygon,
    baselineArea: Number(baselineArea.toFixed(5)),
    counteredArea: Number(counteredArea.toFixed(5)),
    occludedPct: Number(occludedPct.toFixed(1)),
  };
}
