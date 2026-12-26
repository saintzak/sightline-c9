import type {
  CounterPin,
  OperatorAnchorProfile,
  TacticalMapBlueprint,
  Vec2,
} from "@/domain/types";
import { raySegmentIntersection } from "@/domain/engines/sightlineRaycast";

const RAY_COUNT = 64;
/** Post-plant duels can peak after the round clock stops, but a smoke can only be called on the clock. */
const ROUND_CLOCK_SEC = 100;
const GRID_STEP = 0.0125;
const MIN_ANCHOR_DISTANCE = 0.025;
const DEFAULT_MAX_RANGE = 0.52;
const AREA_EPSILON = 1e-9;
const POINT_EPSILON = 1e-9;

interface BoundedPolygon {
  points: Vec2[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function isPointInPolygon(x: number, y: number, points: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const current = points[i];
    const previous = points[j];
    if (!current || !previous) continue;

    const edgeX = current.x - previous.x;
    const edgeY = current.y - previous.y;
    const pointX = x - previous.x;
    const pointY = y - previous.y;
    const cross = edgeX * pointY - edgeY * pointX;
    const dot = pointX * edgeX + pointY * edgeY;
    const edgeLengthSq = edgeX * edgeX + edgeY * edgeY;
    if (
      Math.abs(cross) <= POINT_EPSILON &&
      dot >= -POINT_EPSILON &&
      dot <= edgeLengthSq + POINT_EPSILON
    ) {
      return true;
    }

    if ((current.y > y) !== (previous.y > y)) {
      const intersectionX =
        previous.x + ((y - previous.y) * edgeX) / edgeY;
      if (x < intersectionX) inside = !inside;
    }
  }
  return inside;
}

function rayCircleHitDistance(
  originX: number,
  originY: number,
  dirX: number,
  dirY: number,
  centerX: number,
  centerY: number,
  radius: number
): number {
  if (radius <= 1e-9) return Number.POSITIVE_INFINITY;

  const offsetX = originX - centerX;
  const offsetY = originY - centerY;
  const distanceSq = offsetX * offsetX + offsetY * offsetY;
  const radiusSq = radius * radius;
  if (distanceSq <= radiusSq) return 0.004;

  const b = offsetX * dirX + offsetY * dirY;
  const c = distanceSq - radiusSq;
  const discriminant = b * b - c;
  if (discriminant < 0) return Number.POSITIVE_INFINITY;

  const root = Math.sqrt(discriminant);
  const near = -b - root;
  if (near >= 0) return near;
  const far = -b + root;
  return far >= 0 ? far : Number.POSITIVE_INFINITY;
}

/** Finds a deterministic, walkable smoke optimized for duel rays and fan occlusion. */
export function findOptimalSmokePin(
  anchor: OperatorAnchorProfile,
  blueprint: TacticalMapBlueprint,
  smokeRadius: number,
  maxRange?: number,
  mode: "crossing" | "on-anchor" = "crossing"
): CounterPin {
  const anchorX = Number.isFinite(anchor.anchor.x) ? anchor.anchor.x : 0.5;
  const anchorY = Number.isFinite(anchor.anchor.y) ? anchor.anchor.y : 0.5;
  const aimAngleDeg = Number.isFinite(anchor.aimAngleDeg) ? anchor.aimAngleDeg : 0;
  const fovDeg = Number.isFinite(anchor.fovDeg) ? anchor.fovDeg : 0;
  const radius = Number.isFinite(smokeRadius) ? smokeRadius : 0;
  const rangeValue =
    maxRange !== undefined && Number.isFinite(maxRange)
      ? maxRange
      : DEFAULT_MAX_RANGE;
  const range = Math.max(0.05, Math.min(1.5, rangeValue));
  const peekTargetSec = anchor.p25PeekSec ?? anchor.medianPeekSec;
  const deployTimeSec =
    typeof peekTargetSec === "number" && Number.isFinite(peekTargetSec)
      ? Math.min(ROUND_CLOCK_SEC, Math.max(2, Math.round(peekTargetSec) - 3))
      : 2;
  const minimumAnchorDistance =
    mode === "crossing" ? radius + 0.01 : MIN_ANCHOR_DISTANCE;

  const rayDirX = new Float64Array(RAY_COUNT + 1);
  const rayDirY = new Float64Array(RAY_COUNT + 1);
  const wallDistances = new Float64Array(RAY_COUNT + 1);
  const startAngleDeg = aimAngleDeg - fovDeg * 0.5;
  const stepDeg = fovDeg / RAY_COUNT;

  for (let i = 0; i <= RAY_COUNT; i += 1) {
    const angleRad = ((startAngleDeg + i * stepDeg) * Math.PI) / 180;
    const dirX = Math.cos(angleRad);
    const dirY = Math.sin(angleRad);
    rayDirX[i] = dirX;
    rayDirY[i] = dirY;

    let wallDistance = range;
    for (const wall of blueprint.wallSegments) {
      const hit = raySegmentIntersection(
        { x: anchorX, y: anchorY },
        { x: dirX, y: dirY },
        wall
      );
      if (hit !== null && hit > 1e-4 && hit < wallDistance) {
        wallDistance = hit;
      }
    }
    wallDistances[i] = wallDistance;
  }

  let baselineTwiceArea = 0;
  let previousX = anchorX;
  let previousY = anchorY;
  for (let i = 0; i <= RAY_COUNT; i += 1) {
    const endX = round4(anchorX + rayDirX[i]! * wallDistances[i]!);
    const endY = round4(anchorY + rayDirY[i]! * wallDistances[i]!);
    baselineTwiceArea += previousX * endY - endX * previousY;
    previousX = endX;
    previousY = endY;
  }
  baselineTwiceArea += previousX * anchorY - anchorX * previousY;
  const baselineArea = Math.abs(baselineTwiceArea) * 0.5;

  const floorPolygons: BoundedPolygon[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const points of blueprint.floorPolygons) {
    if (points.length < 3) continue;
    let polygonMinX = Number.POSITIVE_INFINITY;
    let polygonMaxX = Number.NEGATIVE_INFINITY;
    let polygonMinY = Number.POSITIVE_INFINITY;
    let polygonMaxY = Number.NEGATIVE_INFINITY;
    let valid = true;
    for (const point of points) {
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
        valid = false;
        break;
      }
      polygonMinX = Math.min(polygonMinX, point.x);
      polygonMaxX = Math.max(polygonMaxX, point.x);
      polygonMinY = Math.min(polygonMinY, point.y);
      polygonMaxY = Math.max(polygonMaxY, point.y);
    }
    if (!valid) continue;
    floorPolygons.push({
      points,
      minX: polygonMinX,
      maxX: polygonMaxX,
      minY: polygonMinY,
      maxY: polygonMaxY,
    });
    minX = Math.min(minX, polygonMinX);
    maxX = Math.max(maxX, polygonMaxX);
    minY = Math.min(minY, polygonMinY);
    maxY = Math.max(maxY, polygonMaxY);
  }

  let bestX = round3(anchorX + rayDirX[RAY_COUNT / 2]! * 0.05);
  let bestY = round3(anchorY + rayDirY[RAY_COUNT / 2]! * 0.05);
  let bestOccludedPct = Number.NEGATIVE_INFINITY;
  let bestMidpointDistanceSq = Number.POSITIVE_INFINITY;

  const middleRay = RAY_COUNT / 2;
  const midDistance = wallDistances[middleRay]! * 0.5;
  const midpointX = anchorX + rayDirX[middleRay]! * midDistance;
  const midpointY = anchorY + rayDirY[middleRay]! * midDistance;
  const duelRays = (anchor.duelAngleBins ?? [])
    .filter(
      (bin) =>
        Number.isFinite(bin.angleDeg) &&
        Number.isFinite(bin.count) &&
        bin.count > 0 &&
        Number.isFinite(bin.medianDist) &&
        bin.medianDist > 0
    )
    .map((bin) => {
      const angleRad = (bin.angleDeg * Math.PI) / 180;
      const dirX = Math.cos(angleRad);
      const dirY = Math.sin(angleRad);
      let wallDistance = Number.POSITIVE_INFINITY;
      for (const wall of blueprint.wallSegments) {
        const hit = raySegmentIntersection(
          { x: anchorX, y: anchorY },
          { x: dirX, y: dirY },
          wall
        );
        if (hit !== null && hit > 1e-4 && hit < wallDistance) {
          wallDistance = hit;
        }
      }
      return {
        dirX,
        dirY,
        count: bin.count,
        medianDist: bin.medianDist,
        wallDistance,
      };
    });
  const hasDuelRays = duelRays.length > 0;
  let bestDuelCount = -1;

  const considerCandidate = (candidateX: number, candidateY: number) => {
    const x = round3(candidateX);
    const y = round3(candidateY);
    const anchorDistanceSq = (x - anchorX) ** 2 + (y - anchorY) ** 2;
    if (Math.sqrt(anchorDistanceSq) <= minimumAnchorDistance) return;

    let insideFloor = floorPolygons.length === 0;
    for (
      let polygonIndex = 0;
      polygonIndex < floorPolygons.length;
      polygonIndex += 1
    ) {
      const polygon = floorPolygons[polygonIndex]!;
      if (
        x < polygon.minX - POINT_EPSILON ||
        x > polygon.maxX + POINT_EPSILON ||
        y < polygon.minY - POINT_EPSILON ||
        y > polygon.maxY + POINT_EPSILON
      ) {
        continue;
      }
      if (isPointInPolygon(x, y, polygon.points)) {
        insideFloor = true;
        break;
      }
    }
    if (!insideFloor) return;

    let counteredTwiceArea = 0;
    let previousPointX = anchorX;
    let previousPointY = anchorY;
    for (let i = 0; i <= RAY_COUNT; i += 1) {
      let blockedDistance = wallDistances[i]!;
      const smokeDistance = rayCircleHitDistance(
        anchorX,
        anchorY,
        rayDirX[i]!,
        rayDirY[i]!,
        x,
        y,
        radius
      );
      if (smokeDistance < blockedDistance) blockedDistance = smokeDistance;

      const endX = round4(anchorX + rayDirX[i]! * blockedDistance);
      const endY = round4(anchorY + rayDirY[i]! * blockedDistance);
      counteredTwiceArea += previousPointX * endY - endX * previousPointY;
      previousPointX = endX;
      previousPointY = endY;
    }
    counteredTwiceArea += previousPointX * anchorY - anchorX * previousPointY;

    const counteredArea = Math.abs(counteredTwiceArea) * 0.5;
    const occludedPct =
      baselineArea <= AREA_EPSILON
        ? 0
        : Math.round(
            Math.max(
              0,
              Math.min(100, ((baselineArea - counteredArea) / baselineArea) * 100)
            ) * 10
          ) / 10;
    const midpointDistanceSq =
      (x - midpointX) * (x - midpointX) +
      (y - midpointY) * (y - midpointY);
    let duelCount = 0;
    for (const ray of duelRays) {
      const smokeDistance = rayCircleHitDistance(
        anchorX,
        anchorY,
        ray.dirX,
        ray.dirY,
        x,
        y,
        radius
      );
      if (
        smokeDistance <= ray.medianDist &&
        smokeDistance < ray.wallDistance
      ) {
        duelCount += ray.count;
      }
    }
    const primaryScore = hasDuelRays ? duelCount : occludedPct;
    const bestPrimaryScore = hasDuelRays ? bestDuelCount : bestOccludedPct;

    if (
      primaryScore > bestPrimaryScore ||
      (primaryScore === bestPrimaryScore &&
        (occludedPct > bestOccludedPct ||
          (occludedPct === bestOccludedPct &&
            midpointDistanceSq < bestMidpointDistanceSq)))
    ) {
      bestX = x;
      bestY = y;
      bestOccludedPct = occludedPct;
      bestMidpointDistanceSq = midpointDistanceSq;
      bestDuelCount = duelCount;
    }
  };

  if (floorPolygons.length > 0) {
    const gridMinX = Math.max(0, minX);
    const gridMaxX = Math.min(1, maxX);
    const gridMinY = Math.max(0, minY);
    const gridMaxY = Math.min(1, maxY);
    const xSteps = Math.floor((gridMaxX - gridMinX) / GRID_STEP);
    const ySteps = Math.floor((gridMaxY - gridMinY) / GRID_STEP);
    for (let yIndex = 0; yIndex <= ySteps; yIndex += 1) {
      const candidateY = gridMinY + yIndex * GRID_STEP;
      for (let xIndex = 0; xIndex <= xSteps; xIndex += 1) {
        considerCandidate(gridMinX + xIndex * GRID_STEP, candidateY);
      }
    }
  } else {
    for (let i = 0; i <= RAY_COUNT; i += 1) {
      for (let distance = GRID_STEP; distance <= range; distance += GRID_STEP) {
        const candidateX = anchorX + rayDirX[i]! * distance;
        const candidateY = anchorY + rayDirY[i]! * distance;
        if (
          candidateX < 0 ||
          candidateX > 1 ||
          candidateY < 0 ||
          candidateY > 1
        ) {
          continue;
        }
        considerCandidate(candidateX, candidateY);
      }
    }
  }

  if (!Number.isFinite(bestOccludedPct)) {
    const fallbackDistance = Math.max(0.05, minimumAnchorDistance + GRID_STEP);
    const inwardAngle = Math.atan2(0.5 - anchorY, 0.5 - anchorX);
    for (let i = 0; i <= 32; i += 1) {
      const angle = inwardAngle + (i * Math.PI) / 16;
      const candidateX = round3(anchorX + Math.cos(angle) * fallbackDistance);
      const candidateY = round3(anchorY + Math.sin(angle) * fallbackDistance);
      if (
        candidateX >= 0 &&
        candidateX <= 1 &&
        candidateY >= 0 &&
        candidateY <= 1 &&
        Math.hypot(candidateX - anchorX, candidateY - anchorY) >
          minimumAnchorDistance
      ) {
        bestX = candidateX;
        bestY = candidateY;
        break;
      }
    }
  }

  return {
    id: "optimal-smoke",
    kind: "smoke",
    x: bestX,
    y: bestY,
    radius,
    deployTimeSec,
  };
}

/** Greedily places non-overlapping crossing smokes on the highest-impact anchors. */
export function findOptimalSmokePlan(
  anchors: OperatorAnchorProfile[],
  blueprint: TacticalMapBlueprint,
  smokeRadius: number,
  maxPins = 2
): CounterPin[] {
  const limit = Number.isFinite(maxPins) ? Math.max(0, Math.floor(maxPins)) : 0;
  if (limit === 0 || anchors.length === 0) return [];

  const orderedAnchors = [...anchors].sort(
    (a, b) =>
      Number(b.duelCount >= 5) - Number(a.duelCount >= 5) ||
      b.threatScore - a.threatScore ||
      b.duelCount - a.duelCount ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
  const pins: CounterPin[] = [];
  const minimumPinSpacing = Math.max(0, smokeRadius) * 1.4;

  for (const anchor of orderedAnchors) {
    if (pins.length >= limit) break;
    const pin = findOptimalSmokePin(anchor, blueprint, smokeRadius, undefined, "crossing");
    if (
      pins.some(
        (placed) => Math.hypot(placed.x - pin.x, placed.y - pin.y) < minimumPinSpacing
      )
    ) {
      continue;
    }
    pins.push({ ...pin, id: `optimal-smoke-${anchor.id}-${pins.length + 1}` });
  }

  return pins;
}