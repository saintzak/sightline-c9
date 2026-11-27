import { describe, expect, it } from "vitest";
import {
  computePolygonArea,
  computeSightlineOcclusion,
  hasUnobstructedLineOfSight,
  rayCircleIntersection,
  raySegmentIntersection,
} from "@/domain/engines/sightlineRaycast";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import type { CounterPin, WallSegment } from "@/domain/types";

describe("sightlineRaycast geometry engine", () => {
  it("computes exact perpendicular ray-segment intersection and rejects zero-length walls", () => {
    const wall: WallSegment = { x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 };
    const hit = raySegmentIntersection({ x: 0.5, y: 0.2 }, { x: 0, y: 1 }, wall);
    expect(hit).toBeCloseTo(0.3, 5);

    const zeroWall: WallSegment = { x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.5 };
    expect(
      raySegmentIntersection({ x: 0.5, y: 0.2 }, { x: 0, y: 1 }, zeroWall)
    ).toBeNull();
  });

  it("returns null when the ray is parallel to a wall segment", () => {
    const wall: WallSegment = { x1: 0.2, y1: 0.5, x2: 0.8, y2: 0.5 };

    expect(raySegmentIntersection({ x: 0.1, y: 0.2 }, { x: 1, y: 0 }, wall)).toBeNull();
  });

  it("handles ray-circle intersection for smoke outside and around sniper origin", () => {
    const hitOutside = rayCircleIntersection(
      { x: 0.2, y: 0.2 },
      { x: 0, y: 1 },
      { x: 0.2, y: 0.4 },
      0.05
    );
    expect(hitOutside).toBeCloseTo(0.15, 5);

    const hitInside = rayCircleIntersection(
      { x: 0.2, y: 0.4 },
      { x: 0, y: 1 },
      { x: 0.2, y: 0.4 },
      0.05
    );
    expect(hitInside).toBeCloseTo(0.004, 5);
  });

  it("returns null for a zero-radius smoke pin", () => {
    const smokePin: CounterPin = {
      id: "zero-radius-smoke",
      kind: "smoke",
      x: 0.2,
      y: 0.4,
      radius: 0,
      deployTimeSec: 10,
    };

    expect(
      rayCircleIntersection(
        { x: 0.2, y: 0.2 },
        { x: 0, y: 1 },
        { x: smokePin.x, y: smokePin.y },
        smokePin.radius
      )
    ).toBeNull();
  });

  it("significantly occludes Ascent A-Main Operator sightline when counter-smoke blocks choke", () => {
    const ascent = getMapBlueprint("ascent");
    const smokePin: CounterPin = {
      id: "smoke-1",
      kind: "smoke",
      x: 0.235,
      y: 0.43,
      radius: 0.068,
      deployTimeSec: 10,
    };

    const result = computeSightlineOcclusion(
      { x: 0.235, y: 0.335 },
      90,
      32,
      ascent.wallSegments,
      [smokePin]
    );

    expect(result.baselineArea).toBeGreaterThan(0.01);
    expect(result.counteredArea).toBeLessThan(result.baselineArea);
    expect(result.occludedPct).toBeGreaterThan(60);
    expect(computePolygonArea(result.baselinePolygon)).toBeCloseTo(
      result.baselineArea,
      4
    );
  });

  it("produces 0% occlusion when counter-smoke is behind a wall", () => {
    const wall: WallSegment = { x1: 0.4, y1: 0.1, x2: 0.4, y2: 0.9 };
    const smokePin: CounterPin = {
      id: "smoke-behind-wall",
      kind: "smoke",
      x: 0.6,
      y: 0.5,
      radius: 0.05,
      deployTimeSec: 10,
    };

    const result = computeSightlineOcclusion(
      { x: 0.2, y: 0.5 },
      0,
      20,
      [wall],
      [smokePin]
    );

    expect(result.occludedPct).toBe(0);
  });

  it("detects unobstructed vs wall-blocked line of sight", () => {
    const walls: WallSegment[] = [{ x1: 0.1, y1: 0.5, x2: 0.9, y2: 0.5 }];
    expect(
      hasUnobstructedLineOfSight({ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.8 }, walls)
    ).toBe(false);
    expect(
      hasUnobstructedLineOfSight({ x: 0.5, y: 0.2 }, { x: 0.7, y: 0.3 }, walls)
    ).toBe(true);
  });
});
