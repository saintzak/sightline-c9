import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  CASTER_PINNED_ABILITIES,
  casterPinnedAbilitiesIn,
  isCasterPinnedAbility,
} from "@/domain/abilityLanding";
import { displayName } from "@/data/grid/abilityCatalog";

describe("caster-pinned ability disclosure", () => {
  it("flags known remote/map-targeted abilities and excludes aimed throws", () => {
    expect(isCasterPinnedAbility("Dark Cover")).toBe(true);
    expect(isCasterPinnedAbility("Sky Smoke")).toBe(true);
    expect(isCasterPinnedAbility("Guided Salvo")).toBe(true);
    expect(isCasterPinnedAbility("Spycam")).toBe(true);
    expect(isCasterPinnedAbility("Recon Bolt")).toBe(false);
    expect(isCasterPinnedAbility("Paranoia")).toBe(false);
    expect(isCasterPinnedAbility("Toxic Screen")).toBe(false);
    expect(
      casterPinnedAbilitiesIn(["Dark Cover", "Alarmbot", "Dark Cover", "Spycam"])
    ).toEqual(["Dark Cover", "Spycam"]);
  });

  it("stays synchronized with every landing: \"caster\" entry in abilityCatalog.ts", () => {
    const src = readFileSync(path.resolve("src/data/grid/abilityCatalog.ts"), "utf8");
    const matches = [...src.matchAll(/^\s*(?:"([^"]+)"|([a-z-]+)):\s*[a-z]+\("caster"/gm)];
    expect(matches.length).toBeGreaterThanOrEqual(15);
    const missing: string[] = [];
    for (const m of matches) {
      const id = m[1] ?? m[2]!;
      const label = displayName(id);
      if (!CASTER_PINNED_ABILITIES.has(label)) {
        missing.push(`${id} (${label})`);
      }
    }
    expect(missing).toEqual([]);
  });
});
