import { describe, expect, it } from "vitest";
import { computeKdeHeatmap } from "@/domain/engines/kdeHeatmap";
import type { UtilityEvent } from "@/domain/types";

function makeEvent(id: string, x: number, y: number): UtilityEvent {
  return {
    id,
    roundNumber: 1,
    timestampSec: 10,
    agent: "Omen",
    role: "Controller",
    ability: "Dark Cover",
    category: "smoke",
    origin: { x: 0.3, y: 0.2 },
    target: { x, y },
    radius: 0.06,
    zone: "A Main",
  };
}

describe("computeKdeHeatmap", () => {
  it("returns zeroed grid without NaN when events array is empty", () => {
    const grid = computeKdeHeatmap([], "ascent", 0, { gridSize: 24 });
    expect(grid.values).toHaveLength(24 * 24);
    expect(grid.maxDensity).toBe(0);
    expect(grid.hotspots).toHaveLength(0);
    expect(grid.values.every((v) => v === 0 && !Number.isNaN(v))).toBe(true);
  });

  it("normalizes peak density to 1.0 and locates hotspot near cluster centroid", () => {
    const events = [
      makeEvent("u1", 0.24, 0.44),
      makeEvent("u2", 0.25, 0.45),
      makeEvent("u3", 0.23, 0.46),
      makeEvent("u4", 0.78, 0.45),
    ];

    const grid = computeKdeHeatmap(events, "ascent", 4, {
      gridSize: 40,
      bandwidth: 0.055,
    });

    expect(Math.max(...grid.values)).toBeCloseTo(1, 2);
    expect(grid.sampleCount).toBe(4);
    expect(grid.hotspots.length).toBeGreaterThanOrEqual(1);

    const primary = grid.hotspots[0];
    expect(primary).toBeDefined();
    expect(Math.hypot((primary?.x ?? 0) - 0.24, (primary?.y ?? 0) - 0.45)).toBeLessThan(0.06);
    expect(primary?.eventCount).toBe(3);
  });
});
