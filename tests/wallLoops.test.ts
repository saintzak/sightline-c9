import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getMapBlueprint, isHandDrawnMap } from "@/domain/maps/blueprints";
import {
  LEARNED_GRID_CELL,
  buildVisualWallLoops,
  countLoopCrossings,
  loopHausdorffDistance,
  traceWallLoops,
} from "@/domain/maps/wallLoops";
import type { TacticalMapBlueprint } from "@/domain/types";

const MAPS_DIR = path.resolve("src", "data", "aggregates", "maps");

describe("visual wall loop simplification and Hausdorff bounds", () => {
  it("keeps all 13 learned maps bounded within 1 grid cell and introduces zero new crossings", () => {
    const mapFiles = readdirSync(MAPS_DIR).filter((f) => f.endsWith(".json"));
    expect(mapFiles.length).toBe(13);

    for (const file of mapFiles) {
      const bp = JSON.parse(
        readFileSync(path.join(MAPS_DIR, file), "utf8")
      ) as TacticalMapBlueprint;

      const rawLoops = traceWallLoops(bp.wallSegments);
      expect(rawLoops, `${file}: expected closed deg-2 loops`).not.toBeNull();
      const visual = buildVisualWallLoops(bp.wallSegments);
      expect(visual, `${file}: expected simplified geometry`).not.toBeNull();
      if (!rawLoops || !visual) continue;

      expect(visual.loops.length).toBe(rawLoops.length);
      const rawCrossings = countLoopCrossings(rawLoops);
      const simCrossings = countLoopCrossings(visual.loops);
      expect(
        simCrossings,
        `${file}: simplification added crossings (${rawCrossings} -> ${simCrossings})`
      ).toBeLessThanOrEqual(rawCrossings);

      if (file === "haven.json" || file === "lotus.json" || rawCrossings === 0) {
        expect(visual.safeEvenOdd, `${file}: expected safeEvenOdd`).toBe(true);
        expect(simCrossings).toBe(0);
      } else {
        expect(visual.safeEvenOdd).toBe(false);
      }

      for (let i = 0; i < rawLoops.length; i += 1) {
        expect(visual.loops[i]!.length).toBeGreaterThanOrEqual(3);
        const h = loopHausdorffDistance(rawLoops[i]!, visual.loops[i]!);
        expect(h, `${file} loop ${i} Hausdorff=${h}`).toBeLessThanOrEqual(LEARNED_GRID_CELL);
      }
    }
  });

  it("returns null on all 5 hand-drawn blueprint schematics so renderer falls back cleanly", () => {
    const handIds = ["ascent", "haven", "split", "bind", "lotus"].filter(isHandDrawnMap);
    expect(handIds).toHaveLength(5);

    for (const id of handIds) {
      const bp = getMapBlueprint(id);
      expect(traceWallLoops(bp.wallSegments), `${id} raw`).toBeNull();
      expect(buildVisualWallLoops(bp.wallSegments), `${id} visual`).toBeNull();
    }
  });
});
