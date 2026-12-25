/**
 * Pure list of abilities whose on-map coordinate is pinned to the caster's position
 * when ingested from GRID data (remote or placed abilities omit landing/placement coordinates).
 * Kept in sync with `landing: "caster"` entries in `src/data/grid/abilityCatalog.ts`.
 */
export const CASTER_PINNED_ABILITIES: ReadonlySet<string> = new Set([
  "Dark Cover",
  "Sky Smoke",
  "Orbital Strike",
  "Viper's Pit",
  "Stars",
  "Nebula Dissipate",
  "Gravity Well",
  "Nova Pulse",
  "Ruse",
  "Owl Drone",
  "Stealth Drone",
  "Special Delivery",
  "Guided Salvo",
  "Trapwire",
  "Spycam",
  "Arc Rose",
]);

export function isCasterPinnedAbility(ability: string): boolean {
  return CASTER_PINNED_ABILITIES.has(ability);
}

export function casterPinnedAbilitiesIn(abilities: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const ab of abilities) {
    if (isCasterPinnedAbility(ab) && !seen.has(ab)) {
      seen.add(ab);
      out.push(ab);
    }
  }
  return out;
}
