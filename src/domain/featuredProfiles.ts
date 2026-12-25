import type { EconomyTier, Side } from "@/domain/types";
import type { SeriesCatalogEntry } from "@/domain/seriesSources";

export interface FeaturedProfilePreset {
  seriesId: string;
  shortLabel: string;
  tag: string;
  side: Side | "all";
  economy: EconomyTier | "all";
}

export const FEATURED_PROFILES: FeaturedProfilePreset[] = [
  {
    seriesId: "grid:cloud9:haven",
    shortLabel: "Cloud9 · Haven",
    tag: "Self-Scout",
    side: "defense",
    economy: "all",
  },
  {
    seriesId: "grid:g2-esports:haven",
    shortLabel: "G2 · Haven",
    tag: "4 stages",
    side: "defense",
    economy: "all",
  },
  {
    seriesId: "grid:flyquest-red:haven",
    shortLabel: "FlyQuest Red · Haven",
    tag: "3 stages",
    side: "defense",
    economy: "all",
  },
  {
    seriesId: "grid:cloud9-gc:lotus",
    shortLabel: "Cloud9 GC · Lotus",
    tag: "GC Self-Scout",
    side: "defense",
    economy: "all",
  },
];

/**
 * Picks the landing profile deterministically: prefer the curated Cloud9 self-scout
 * profile (active Operator anchors and multi-stage history) when present in catalog,
 * otherwise fall back to catalog[0] (e.g. simulated demos when aggregates are absent).
 */
export function pickDefaultSeriesId(catalog: SeriesCatalogEntry[]): string | null {
  const ids = new Set(catalog.map((e) => e.seriesId));
  for (const preset of FEATURED_PROFILES) {
    if (ids.has(preset.seriesId)) return preset.seriesId;
  }
  return catalog[0]?.seriesId ?? null;
}

/** Returns only featured presets that exist in the active catalog. */
export function resolveFeaturedProfiles(catalog: SeriesCatalogEntry[]): FeaturedProfilePreset[] {
  const ids = new Set(catalog.map((e) => e.seriesId));
  return FEATURED_PROFILES.filter((preset) => ids.has(preset.seriesId));
}
