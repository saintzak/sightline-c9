import { describe, expect, it } from "vitest";
import learnedHavenMap from "@/data/aggregates/maps/haven.json";
import cloud9HavenProfile from "@/data/aggregates/profiles/grid_cloud9_haven.json";
import { findOptimalSmokePin } from "@/domain/engines/counterOptimizer";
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
  });

  it("matches or exceeds the old 0.095-offset smoke occlusion", () => {
    const { anchor, blueprint } = getLearnedHavenFixture();
    const pin = findOptimalSmokePin(anchor, blueprint, 0.068);
    const aimAngleRad = (anchor.aimAngleDeg * Math.PI) / 180;
    const oldPin = {
      id: "legacy-smoke",
      kind: "smoke" as const,
      x: Number(
        Math.max(
          0.1,
          Math.min(0.9, anchor.anchor.x + Math.cos(aimAngleRad) * 0.095)
        ).toFixed(3)
      ),
      y: Number(
        Math.max(
          0.1,
          Math.min(0.9, anchor.anchor.y + Math.sin(aimAngleRad) * 0.095)
        ).toFixed(3)
      ),
      radius: 0.068,
      deployTimeSec: Math.max(2, anchor.medianPeekSec - 3),
    };

    const oldOcclusion = computeSightlineOcclusion(
      anchor.anchor,
      anchor.aimAngleDeg,
      anchor.fovDeg,
      blueprint.wallSegments,
      [oldPin]
    ).occludedPct;
    const optimalOcclusion = computeSightlineOcclusion(
      anchor.anchor,
      anchor.aimAngleDeg,
      anchor.fovDeg,
      blueprint.wallSegments,
      [pin]
    ).occludedPct;

    expect(optimalOcclusion).toBeGreaterThanOrEqual(oldOcclusion);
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
});