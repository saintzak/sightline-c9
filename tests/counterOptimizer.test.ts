import { describe, expect, it } from "vitest";
import learnedHavenMap from "@/data/aggregates/maps/haven.json";
import cloud9HavenProfile from "@/data/aggregates/profiles/grid_cloud9_haven.json";
import flyQuestRedHavenProfile from "@/data/aggregates/profiles/grid_flyquest-red_haven.json";
import {
  findOptimalSmokePin,
  findOptimalSmokePlan,
} from "@/domain/engines/counterOptimizer";
import { computeSightlineOcclusion } from "@/domain/engines/sightlineRaycast";
import type { AggregateProfile } from "@/domain/seriesSources";
import type {
  OperatorAnchorProfile,
  TacticalMapBlueprint,
  Vec2,
} from "@/domain/types";

function getLearnedHavenFixture(): {
  blueprint: TacticalMapBlueprint;
  anchor: OperatorAnchorProfile;
} {
  const blueprint = learnedHavenMap as unknown as TacticalMapBlueprint;
  const profile = cloud9HavenProfile as unknown as AggregateProfile;

  const aggregateAnchor = Object.values(profile.snapshots)
    .flatMap((snapshot) => snapshot?.operatorProfile.anchors ?? [])
    .sort((a, b) => b.duelCount - a.duelCount)[0];
  if (!aggregateAnchor) {
    throw new Error("The committed Cloud9 Haven aggregate has no Operator anchors.");
  }

  return {
    blueprint,
    anchor: {
      ...aggregateAnchor,
      sightline: computeSightlineOcclusion(
        aggregateAnchor.anchor,
        aggregateAnchor.aimAngleDeg,
        aggregateAnchor.fovDeg,
        blueprint.wallSegments
      ),
    },
  };
}

function getFlyQuestHavenFixture(): {
  blueprint: TacticalMapBlueprint;
  anchors: OperatorAnchorProfile[];
} {
  const blueprint = learnedHavenMap as unknown as TacticalMapBlueprint;
  const profile = flyQuestRedHavenProfile as unknown as AggregateProfile;
  const anchors = [
    ...new Map(
      Object.values(profile.snapshots)
        .flatMap((snapshot) => snapshot?.operatorProfile.anchors ?? [])
        .map((anchor) => [`${anchor.id}:${anchor.anchor.x}:${anchor.anchor.y}`, anchor])
    ).values(),
  ].map((anchor) => ({
    ...anchor,
    sightline: computeSightlineOcclusion(
      anchor.anchor,
      anchor.aimAngleDeg,
      anchor.fovDeg,
      blueprint.wallSegments
    ),
  }));

  return { blueprint, anchors };
}

function isPointInPolygon(point: Vec2, polygon: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const current = polygon[i];
    const previous = polygon[j];
    if (!current || !previous) continue;

    const edgeX = current.x - previous.x;
    const edgeY = current.y - previous.y;
    const pointX = point.x - previous.x;
    const pointY = point.y - previous.y;
    const cross = edgeX * pointY - edgeY * pointX;
    const dot = pointX * edgeX + pointY * edgeY;
    if (
      Math.abs(cross) <= 1e-9 &&
      dot >= -1e-9 &&
      dot <= edgeX * edgeX + edgeY * edgeY + 1e-9
    ) {
      return true;
    }

    if ((current.y > point.y) !== (previous.y > point.y)) {
      const intersectionX =
        previous.x + ((point.y - previous.y) * edgeX) / edgeY;
      if (point.x < intersectionX) inside = !inside;
    }
  }
  return inside;
}

function isWalkable(point: Vec2, polygons: Vec2[][]): boolean {
  return polygons.some((polygon) => isPointInPolygon(point, polygon));
}

describe("counterOptimizer", () => {
  it("keeps the optimal smoke pin inside the learned Haven walkable floor", () => {
    const { anchor, blueprint } = getLearnedHavenFixture();
    const pin = findOptimalSmokePin(anchor, blueprint, 0.068);

    expect(blueprint.subtitle).toContain("Floor learned from GRID positions");
    expect(blueprint.floorPolygons.length).toBeGreaterThan(0);
    expect(isWalkable({ x: pin.x, y: pin.y }, blueprint.floorPolygons)).toBe(true);
    expect(Math.hypot(pin.x - anchor.anchor.x, pin.y - anchor.anchor.y)).toBeGreaterThan(
      0.068 + 0.01
    );
  });

  it("strongly occludes the sightline without swallowing the anchor", () => {
    const { anchor, blueprint } = getLearnedHavenFixture();
    const pin = findOptimalSmokePin(anchor, blueprint, 0.068);
    const optimalOcclusion = computeSightlineOcclusion(
      anchor.anchor,
      anchor.aimAngleDeg,
      anchor.fovDeg,
      blueprint.wallSegments,
      [pin]
    ).occludedPct;

    expect(optimalOcclusion).toBeGreaterThan(95);
    expect(optimalOcclusion).toBeLessThan(100);
  });

  it("uses the aim corridor when floor polygons are empty without producing NaN", () => {
    const { anchor, blueprint } = getLearnedHavenFixture();
    const pin = findOptimalSmokePin(
      anchor,
      { ...blueprint, floorPolygons: [] },
      0.068
    );

    expect(pin.kind).toBe("smoke");
    expect([pin.x, pin.y, pin.radius, pin.deployTimeSec].every(Number.isFinite)).toBe(
      true
    );
  });

  it("uses FlyQuest Red Haven duel bins and p25 timing without swallowing the anchor", () => {
    const { anchors, blueprint } = getFlyQuestHavenFixture();
    const anchor = anchors
      .filter((candidate) => candidate.duelAngleBins?.length && candidate.p25PeekSec !== undefined)
      .sort((a, b) => b.duelCount - a.duelCount)[0];
    expect(anchor).toBeDefined();
    if (!anchor) return;

    const pin = findOptimalSmokePin(anchor, blueprint, 0.068);
    const occlusion = computeSightlineOcclusion(
      anchor.anchor,
      anchor.aimAngleDeg,
      anchor.fovDeg,
      blueprint.wallSegments,
      [pin]
    ).occludedPct;

    expect(anchor.duelAngleBins?.length).toBeGreaterThan(0);
    expect(occlusion).toBeLessThan(100);
    expect(Math.hypot(pin.x - anchor.anchor.x, pin.y - anchor.anchor.y)).toBeGreaterThan(
      0.068 + 0.01
    );
    expect(pin.deployTimeSec).toBe(Math.max(2, Math.round(anchor.p25PeekSec!) - 3));
    expect(pin.deployTimeSec).toBe(15);
    expect(pin.deployTimeSec).toBeLessThan(20);
  });

  it("preserves explicit on-anchor placement and plans two distinct walkable crossing smokes", () => {
    const { anchor, blueprint } = getLearnedHavenFixture();
    const onAnchorPin = findOptimalSmokePin(anchor, blueprint, 0.068, undefined, "on-anchor");
    expect(Math.hypot(onAnchorPin.x - anchor.anchor.x, onAnchorPin.y - anchor.anchor.y)).toBeLessThan(
      0.068 + 0.01
    );

    const flyQuest = getFlyQuestHavenFixture();
    const pins = findOptimalSmokePlan(flyQuest.anchors, flyQuest.blueprint, 0.068);
    expect(pins).toHaveLength(2);
    expect(pins.every((pin) => isWalkable(pin, flyQuest.blueprint.floorPolygons))).toBe(true);
    expect(Math.hypot(pins[0]!.x - pins[1]!.x, pins[0]!.y - pins[1]!.y)).toBeGreaterThanOrEqual(
      0.068 * 1.4
    );
    expect(findOptimalSmokePlan([], flyQuest.blueprint, 0.068)).toEqual([]);
  });
});