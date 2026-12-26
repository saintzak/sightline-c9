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

export function relabelSetupLabel(mapId: string, label: string): string {
  const sep = " · ";
  const idx = label.indexOf(sep);
  if (idx <= 0) return relabelZone(mapId, label);
  const head = label.slice(0, idx);
  const mapped = relabelZone(mapId, head);
  return mapped === head ? label : `${mapped}${label.slice(idx)}`;
}

export function relabelBlueprint(mapId: string, bp: TacticalMapBlueprint): TacticalMapBlueprint {
  if (!hasSiteLetterMap(mapId)) return bp;
  return {
    ...bp,
    callouts: bp.callouts.map((c) => ({ ...c, name: relabelZone(mapId, c.name) })),
    siteZones: bp.siteZones.map((z) => ({ ...z, label: relabelZone(mapId, z.label) })),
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
        nearestCallout: relabelZone(mapId, h.nearestCallout),
      })),
    },
    signatureSetups: snap.signatureSetups.map((s) => ({
      ...s,
      zone: relabelZone(mapId, s.zone),
      label: relabelSetupLabel(mapId, s.label),
    })),
    operatorProfile: {
      ...snap.operatorProfile,
      anchors: snap.operatorProfile.anchors.map((a) => ({
        ...a,
        zone: relabelZone(mapId, a.zone),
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
  if (!hasSiteLetterMap(mapId) || bundle.entry.source === "simulated") return bundle;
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
          zone: relabelZone(mapId, ev.zone),
        })),
        operatorDuels: r.operatorDuels.map((d) => ({
          ...d,
          zone: relabelZone(mapId, d.zone),
        })),
      })),
    },
  };
}
