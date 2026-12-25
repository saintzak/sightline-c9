import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  layoutLabels,
  type LabelInput,
  type LabelRect,
} from "@/domain/render/labelLayout";
import type { TacticalMapBlueprint } from "@/domain/types";

const MAPS_DIR = path.resolve("src", "data", "aggregates", "maps");

function intersects(a: LabelRect, b: LabelRect): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

function makeMeasureFn() {
  return (text: string, kind: string) => ({
    width: text.length * (kind === "site" ? 7.2 : 6.1),
    height: kind === "site" ? 13 : 11,
  });
}

describe("unified canvas label layout", () => {
  it("avoids overlaps with other labels and HUD corners across all 13 maps at 360px and 520px", () => {
    const mapFiles = readdirSync(MAPS_DIR).filter((f) => f.endsWith(".json"));
    expect(mapFiles.length).toBe(13);
    const measure = makeMeasureFn();

    for (const file of mapFiles) {
      const bp = JSON.parse(
        readFileSync(path.join(MAPS_DIR, file), "utf8")
      ) as TacticalMapBlueprint;

      for (const size of [360, 520]) {
        const items: LabelInput[] = [
          ...bp.callouts.map((c, idx) => ({
            id: `c-${idx}`,
            text: c.name,
            kind:
              c.emphasis === "site"
                ? ("site" as const)
                : /spawn/i.test(c.name)
                  ? ("spawn" as const)
                  : /^mid\b/i.test(c.name)
                    ? ("mid" as const)
                    : ("lane" as const),
            x: c.x * size,
            y: c.y * size,
            color: "#38bdf8",
          })),
          // Add realistic competing anchors & pin
          {
            id: "anc-1",
            text: "oxy · 52%",
            kind: "selected_anchor",
            x: bp.callouts[0]!.x * size,
            y: bp.callouts[0]!.y * size,
            color: "#f59e0b",
          },
          {
            id: "pin-1",
            text: "SMOKE",
            kind: "pin",
            x: bp.defenderSpawn.x * size,
            y: bp.defenderSpawn.y * size,
            color: "#10b981",
          },
          {
            id: "hs-1",
            text: "#1",
            kind: "hotspot",
            x: bp.callouts[0]!.x * size,
            y: bp.callouts[0]!.y * size,
            color: "#f8fafc",
          },
        ];

        const reserved: LabelRect[] = [
          { x: 6, y: 6, width: Math.min(size * 0.68, 260), height: 34 },
          { x: 6, y: size - 40, width: Math.min(size * 0.56, 265), height: 34 },
          { x: size - 205, y: size - 40, width: 200, height: 34 },
        ];

        const obstacles: LabelRect[] = [
          // Simulate anchor diamond & hotspot ring directly overlapping callout[0], pin, and spawn
          { x: bp.callouts[0]!.x * size - 7, y: bp.callouts[0]!.y * size - 7, width: 14, height: 14 },
          { x: bp.defenderSpawn.x * size - 5, y: bp.defenderSpawn.y * size - 5, width: 10, height: 10 },
          { x: bp.attackerSpawn.x * size - 9, y: bp.attackerSpawn.y * size - 9, width: 18, height: 18 },
        ];

        const run1 = layoutLabels(items, reserved, size, measure, obstacles);
        const run2 = layoutLabels(items, reserved, size, measure, obstacles);
        expect(run1).toEqual(run2);

        const siteInputs = items.filter((i) => i.kind === "site");
        const placedSites = run1.filter((r) => r.kind === "site");
        expect(placedSites.length, `${file} @${size}px dropped site`).toBe(siteInputs.length);

        const hsBadge = run1.find((r) => r.kind === "hotspot");
        expect(hsBadge, `${file} @${size}px dropped #1 hotspot badge`).toBeDefined();
        if (hsBadge) {
          expect(
            intersects(hsBadge.rect, obstacles[0]!),
            `${file} @${size}px #1 badge overlapped diamond`
          ).toBe(false);
        }

        if (size <= 400) {
          expect(run1.some((r) => r.kind === "lane" || r.kind === "mid" || r.kind === "anchor")).toBe(false);
        }

        for (let i = 0; i < run1.length; i += 1) {
          const r = run1[i]!.rect;
          for (const hud of reserved) {
            expect(intersects(r, hud), `${file} @${size}px ${run1[i]!.id} hit HUD`).toBe(false);
          }
          for (const obs of obstacles) {
            expect(intersects(r, obs), `${file} @${size}px ${run1[i]!.id} hit marker obstacle`).toBe(false);
          }
          for (let j = i + 1; j < run1.length; j += 1) {
            expect(intersects(r, run1[j]!.rect), `${file} @${size}px overlap`).toBe(false);
          }
        }
      }
    }
  });

  it("never drops a wide selected anchor badge crowded by A SITE and a SMOKE pin", () => {
    const measure = makeMeasureFn();
    const items: LabelInput[] = [
      { id: "site-a", text: "A SITE", kind: "site", x: 430, y: 245, color: "#38bdf8" },
      { id: "anc-edith", text: "edith · 8/15 Op", kind: "selected_anchor", x: 436, y: 250, color: "#f59e0b" },
      { id: "pin-smoke", text: "SMOKE", kind: "pin", x: 422, y: 254, color: "#10b981" },
      { id: "hs-1", text: "#1", kind: "hotspot", x: 432, y: 248, color: "#f8fafc" },
    ];
    const obstacles: LabelRect[] = [
      { x: 430, y: 244, width: 12, height: 12 },
      { x: 417, y: 249, width: 10, height: 10 },
    ];
    const placed = layoutLabels(items, [], 510, measure, obstacles);
    expect(placed.some((p) => p.id === "site-a")).toBe(true);
    expect(placed.some((p) => p.id === "anc-edith")).toBe(true);
    expect(placed.some((p) => p.id === "pin-smoke")).toBe(true);
    for (let i = 0; i < placed.length; i += 1) {
      for (let j = i + 1; j < placed.length; j += 1) {
        expect(intersects(placed[i]!.rect, placed[j]!.rect)).toBe(false);
      }
    }
  });
});
