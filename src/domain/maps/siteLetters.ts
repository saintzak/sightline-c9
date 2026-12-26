import type { AggregateProfile, AggregateSnapshot, LoadedSeries } from "@/domain/seriesSources";
import type { TacticalMapBlueprint } from "@/domain/types";

/**
 * Compass-to-site-letter lookup verified against VALORANT world coordinates
 * (valorant-api.com/v1/maps) across all 13 real-data maps. Maps without a
 * verified entry (such as custom or unlisted maps) keep their raw compass labels.
 */
const SITE_LETTER_BY_MAP: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  haven: { E: "A", S: "B", W: "C" },
  lotus: { N: "A", SE: "B", S: "C" },
  ascent: { E: "A", W: "B" },
  abyss: { E: "A", W: "B" },
  bind: { NE: "A", SE: "B" },
  breeze: { N: "A", S: "B" },
  corrode: { E: "A", W: "B" },
  fracture: { N: "A", S: "B" },
  icebox: { NW: "A", E: "B" },
  pearl: { NE: "A", S: "B" },
  split: { SE: "A", W: "B" },
  summit: { N: "A", S: "B" },
  sunset: { N: "A", S: "B" },
};

const COMPASS_ZONE_RE = /^(N|NE|E|SE|S|SW|W|NW)\s+(SITE|APPROACH|RETAKE)$/;

export function hasSiteLetterMap(mapId: string): boolean {
  return Object.prototype.hasOwnProperty.call(SITE_LETTER_BY_MAP, mapId.toLowerCase());
}

export function relabelZone(mapId: string, zone: string): string {
  const table = SITE_LETTER_BY_MAP[mapId.toLowerCase()];
  if (!table) return zone;
  const match = COMPASS_ZONE_RE.exec(zone);
  if (!match) return zone;
  const letter = table[match[1]!];
  return letter ? `${letter} ${match[2]!}` : zone;
}

/**
 * Learned maps place these two labels at the average player position when the round goes live, which is
 * near the barriers and not at the spawn. Hand-drawn schematics have true drawn spawns and keep them.
 */
const LEARNED_START_LABELS: Readonly<Record<string, string>> = {
  "ATK SPAWN": "ATK BARRIERS (AVG)",
  "DEF SPAWN": "DEF BARRIERS (AVG)",
};

/** Name shown for a zone that comes from a learned map. */
export function relabelLearnedZone(mapId: string, zone: string): string {
  return LEARNED_START_LABELS[zone] ?? relabelZone(mapId, zone);
}

/** True for the area a team starts the round in, under either name. */
export function isStartArea(zone: string): boolean {
  return /\b(spawn|barriers)\b/i.test(zone);
}

export function relabelSetupLabel(mapId: string, label: string): string {
  const sep = " · ";
  const idx = label.indexOf(sep);
  if (idx <= 0) return relabelLearnedZone(mapId, label);
  const head = label.slice(0, idx);
  const mapped = relabelLearnedZone(mapId, head);
  return mapped === head ? label : `${mapped}${label.slice(idx)}`;
}

export function relabelBlueprint(mapId: string, bp: TacticalMapBlueprint): TacticalMapBlueprint {
  return {
    ...bp,
    callouts: bp.callouts.map((c) => ({ ...c, name: relabelLearnedZone(mapId, c.name) })),
    siteZones: bp.siteZones.map((z) => ({ ...z, label: relabelLearnedZone(mapId, z.label) })),
  };
}

function relabelSnapshot(mapId: string, snap: AggregateSnapshot | null): AggregateSnapshot | null {
  if (!snap) return null;
  return {
    ...snap,
    heatmap: {
      ...snap.heatmap,
      hotspots: snap.heatmap.hotspots.map((h) => ({
        ...h,
        nearestCallout: relabelLearnedZone(mapId, h.nearestCallout),
      })),
    },
    signatureSetups: snap.signatureSetups.map((s) => ({
      ...s,
      zone: relabelLearnedZone(mapId, s.zone),
      label: relabelSetupLabel(mapId, s.label),
    })),
    operatorProfile: {
      ...snap.operatorProfile,
      anchors: snap.operatorProfile.anchors.map((a) => ({
        ...a,
        zone: relabelLearnedZone(mapId, a.zone),
      })),
    },
  };
}

function relabelAggregateProfile(mapId: string, profile: AggregateProfile): AggregateProfile {
  const snapshots: Record<string, AggregateSnapshot | null> = {};
  for (const [k, v] of Object.entries(profile.snapshots)) {
    snapshots[k] = relabelSnapshot(mapId, v);
  }
  return { ...profile, snapshots };
}

export function relabelLoadedSeries(bundle: LoadedSeries): LoadedSeries {
  const mapId = bundle.entry.mapId;
  if (bundle.entry.source === "simulated") return bundle;
  const blueprint = relabelBlueprint(mapId, bundle.blueprint);
  if (bundle.kind === "snapshot") {
    return {
      ...bundle,
      blueprint,
      profile: relabelAggregateProfile(mapId, bundle.profile),
    };
  }
  return {
    ...bundle,
    blueprint,
    series: {
      ...bundle.series,
      rounds: bundle.series.rounds.map((r) => ({
        ...r,
        utilityEvents: r.utilityEvents.map((ev) => ({
          ...ev,
          zone: relabelLearnedZone(mapId, ev.zone),
        })),
        operatorDuels: r.operatorDuels.map((d) => ({
          ...d,
          zone: relabelLearnedZone(mapId, d.zone),
        })),
      })),
    },
  };
}
