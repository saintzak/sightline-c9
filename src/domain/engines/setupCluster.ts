import type {
  RoundTelemetry,
  SignatureSetupCluster,
  UtilityCategory,
  UtilityEvent,
} from "@/domain/types";

export interface ClusterOptions {
  epsSpatial?: number;
  epsTimeSec?: number;
  minPoints?: number;
  maxClusters?: number;
}

/**
 * Spatio-temporal DBSCAN clustering over utility landing coordinates and round-clock
 * timestamps to automatically discover repeating opponent signature setups.
 */
export function detectSignatureSetups(
  events: UtilityEvent[],
  rounds: RoundTelemetry[],
  options: ClusterOptions = {}
): SignatureSetupCluster[] {
  const totalRounds = rounds.length;
  if (events.length === 0 || totalRounds === 0) {
    return [];
  }

  const epsSpatial = options.epsSpatial ?? 0.12;
  const epsTimeSec = options.epsTimeSec ?? 14;
  const minPoints = Math.max(2, options.minPoints ?? 3);
  const maxClusters = options.maxClusters ?? 6;

  const roundWonMap = new Map<number, boolean>();
  for (const r of rounds) {
    roundWonMap.set(r.roundNumber, r.won);
  }

  const n = events.length;
  const visited = new Uint8Array(n);
  const clusterId = new Int32Array(n).fill(-1);
  let nextCluster = 0;

  const regionQuery = (idx: number): number[] => {
    const origin = events[idx];
    if (!origin) return [];
    const neighbors: number[] = [];
    for (let j = 0; j < n; j += 1) {
      const target = events[j];
      if (!target) continue;
      const spatialDist = Math.hypot(
        origin.target.x - target.target.x,
        origin.target.y - target.target.y
      );
      const timeDist = Math.abs(origin.timestampSec - target.timestampSec);
      if (spatialDist <= epsSpatial && timeDist <= epsTimeSec) {
        neighbors.push(j);
      }
    }
    return neighbors;
  };

  for (let i = 0; i < n; i += 1) {
    if (visited[i] === 1) continue;
    visited[i] = 1;
    const neighbors = regionQuery(i);
    if (neighbors.length < minPoints) {
      continue;
    }

    const currentCluster = nextCluster;
    nextCluster += 1;
    clusterId[i] = currentCluster;

    const queue = [...neighbors];
    let head = 0;
    while (head < queue.length) {
      const neighborIdx = queue[head];
      head += 1;
      if (neighborIdx === undefined) continue;

      if (visited[neighborIdx] === 0) {
        visited[neighborIdx] = 1;
        const expanded = regionQuery(neighborIdx);
        if (expanded.length >= minPoints) {
          for (const candidate of expanded) {
            queue.push(candidate);
          }
        }
      }

      if (clusterId[neighborIdx] === -1) {
        clusterId[neighborIdx] = currentCluster;
      }
    }
  }

  const grouped = new Map<number, UtilityEvent[]>();
  for (let i = 0; i < n; i += 1) {
    const cid = clusterId[i] ?? -1;
    const ev = events[i];
    if (cid === -1 || !ev) continue;
    const list = grouped.get(cid);
    if (list) {
      list.push(ev);
    } else {
      grouped.set(cid, [ev]);
    }
  }

  const clusters: SignatureSetupCluster[] = [];

  for (const [cid, members] of grouped.entries()) {
    const distinctRounds = new Set<number>();
    const agents = new Set<string>();
    const abilities = new Set<string>();
    const categories = new Set<UtilityCategory>();
    const zoneCounts = new Map<string, number>();

    let sumX = 0;
    let sumY = 0;
    const timestamps: number[] = [];

    for (const ev of members) {
      distinctRounds.add(ev.roundNumber);
      agents.add(ev.agent);
      abilities.add(ev.ability);
      categories.add(ev.category);
      zoneCounts.set(ev.zone, (zoneCounts.get(ev.zone) ?? 0) + 1);
      sumX += ev.target.x;
      sumY += ev.target.y;
      timestamps.push(ev.timestampSec);
    }

    // Require recurrence across at least 2 distinct rounds to be a signature setup
    if (distinctRounds.size < 2) {
      continue;
    }

    let dominantZone = members[0]?.zone ?? "Unknown";
    let topZoneCount = 0;
    for (const [zone, count] of zoneCounts.entries()) {
      if (count > topZoneCount) {
        topZoneCount = count;
        dominantZone = zone;
      }
    }

    timestamps.sort((a, b) => a - b);
    const mid = Math.floor(timestamps.length / 2);
    const medianTimestampSec =
      timestamps.length % 2 === 1
        ? (timestamps[mid] ?? 0)
        : Math.round(((timestamps[mid - 1] ?? 0) + (timestamps[mid] ?? 0)) * 0.5);

    let wins = 0;
    for (const rNum of distinctRounds) {
      if (roundWonMap.get(rNum)) {
        wins += 1;
      }
    }

    const phaseLabel =
      medianTimestampSec <= 20
        ? "Early Protocol"
        : medianTimestampSec <= 50
          ? "Mid-Round Layer"
          : "Execute / Post-Plant";

    const frequencyPct = Number(((distinctRounds.size / totalRounds) * 100).toFixed(1));
    const winRatePct = Number(((wins / distinctRounds.size) * 100).toFixed(1));

    clusters.push({
      id: `setup-${cid + 1}`,
      label: `${dominantZone} ${phaseLabel}`,
      zone: dominantZone,
      centroid: {
        x: Number((sumX / members.length).toFixed(3)),
        y: Number((sumY / members.length).toFixed(3)),
      },
      agents: Array.from(agents).sort(),
      abilities: Array.from(abilities).sort(),
      categories: Array.from(categories).sort(),
      medianTimestampSec,
      roundCount: distinctRounds.size,
      frequencyPct,
      winRatePct,
      eventCount: members.length,
      sampleEvents: members.slice(0, 8),
    });
  }

  clusters.sort((a, b) => {
    if (b.frequencyPct !== a.frequencyPct) {
      return b.frequencyPct - a.frequencyPct;
    }
    return b.eventCount - a.eventCount;
  });

  return clusters.slice(0, maxClusters);
}
