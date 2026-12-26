import type {
  PersistentSetupMatch,
  RoundTelemetry,
  SignatureSetupCluster,
  UtilityCategory,
  UtilityEvent,
} from "@/domain/types";

export interface ClusterOptions {
  /** Max landing distance (normalized map units) between two casts of the same habit. */
  epsSpatial?: number;
  /** Max round-clock gap (seconds) between two casts of the same habit. */
  epsTimeSec?: number;
  /** Core-point size; defaults to 3 or 4% of the sampled rounds, whichever is larger. */
  minPoints?: number;
  maxClusters?: number;
  /** Habits whose centroids are this close (space and time) are merged into one combo setup. */
  comboEpsSpatial?: number;
  comboEpsTimeSec?: number;
}

/**
 * Discovers an opponent's repeating utility setups in two stages:
 * 1. Habits: spatio-temporal DBSCAN over landing point and round clock, run separately for
 *    every agent + ability pair, so one Sova's recon bolt is never chained to a Breach stun
 *    just because a pro team throws utility everywhere.
 * 2. Combos: habits whose centroids land together at about the same time are merged around
 *    the most frequent habit (no chaining between merged habits).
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

  const epsSpatial = options.epsSpatial ?? 0.06;
  const epsTimeSec = options.epsTimeSec ?? 8;
  const minPoints = Math.max(2, options.minPoints ?? Math.max(3, Math.ceil(totalRounds * 0.04)));
  const maxClusters = options.maxClusters ?? 6;
  const comboEpsSpatial = options.comboEpsSpatial ?? 0.1;
  const comboEpsTimeSec = options.comboEpsTimeSec ?? 6;

  const roundWonMap = new Map<number, boolean>();
  for (const r of rounds) {
    roundWonMap.set(r.roundNumber, r.won);
  }

  const byAbility = new Map<string, UtilityEvent[]>();
  for (const ev of events) {
    const key = `${ev.agent}\u0000${ev.ability}`;
    const list = byAbility.get(key);
    if (list) list.push(ev);
    else byAbility.set(key, [ev]);
  }

  const habits: Habit[] = [];
  for (const group of byAbility.values()) {
    for (const members of dbscan(group, epsSpatial, epsTimeSec, minPoints)) {
      const roundSet = new Set(members.map((m) => m.roundNumber));
      // A signature has to recur: at least 2 rounds, and at least minPoints-worth of rounds.
      if (roundSet.size < Math.max(2, Math.ceil(minPoints * 0.75))) continue;
      habits.push({
        members,
        rounds: roundSet,
        centroid: centroidOf(members),
        medianTimestampSec: medianOf(members.map((m) => m.timestampSec)),
      });
    }
  }
  habits.sort((a, b) => b.rounds.size - a.rounds.size || b.members.length - a.members.length);

  const combos: UtilityEvent[][] = [];
  const used = new Uint8Array(habits.length);
  for (let i = 0; i < habits.length; i += 1) {
    const seed = habits[i];
    if (!seed || used[i] === 1) continue;
    used[i] = 1;
    const members = [...seed.members];
    for (let j = i + 1; j < habits.length; j += 1) {
      const other = habits[j];
      if (!other || used[j] === 1) continue;
      const near =
        Math.hypot(seed.centroid.x - other.centroid.x, seed.centroid.y - other.centroid.y) <= comboEpsSpatial &&
        Math.abs(seed.medianTimestampSec - other.medianTimestampSec) <= comboEpsTimeSec;
      if (!near) continue;
      used[j] = 1;
      members.push(...other.members);
    }
    combos.push(members);
  }

  return summarize(combos, totalRounds, roundWonMap, maxClusters);
}

interface Habit {
  members: UtilityEvent[];
  rounds: Set<number>;
  centroid: { x: number; y: number };
  medianTimestampSec: number;
}

function centroidOf(events: UtilityEvent[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const ev of events) {
    x += ev.target.x;
    y += ev.target.y;
  }
  return { x: x / events.length, y: y / events.length };
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) * 0.5);
}

/** Plain DBSCAN over (landing point, round clock); returns the member lists of each cluster. */
function dbscan(
  events: UtilityEvent[],
  epsSpatial: number,
  epsTimeSec: number,
  minPoints: number
): UtilityEvent[][] {
  const n = events.length;
  const visited = new Uint8Array(n);
  const clusterId = new Int32Array(n).fill(-1);
  let nextCluster = 0;

  // Uniform spatial hash with cell size = epsSpatial: a neighbour can only live in the
  // 3x3 block of cells around a point, so each query is O(local density), not O(n).
  const cellKey = (cx: number, cy: number) => cx * 100003 + cy;
  const buckets = new Map<number, number[]>();
  const cellOf = (v: number) => Math.floor(v / epsSpatial);
  for (let i = 0; i < n; i += 1) {
    const ev = events[i];
    if (!ev) continue;
    const key = cellKey(cellOf(ev.target.x), cellOf(ev.target.y));
    const bucket = buckets.get(key);
    if (bucket) bucket.push(i);
    else buckets.set(key, [i]);
  }

  const regionQuery = (idx: number): number[] => {
    const origin = events[idx];
    if (!origin) return [];
    const neighbors: number[] = [];
    const cx = cellOf(origin.target.x);
    const cy = cellOf(origin.target.y);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const bucket = buckets.get(cellKey(cx + dx, cy + dy));
        if (!bucket) continue;
        for (const j of bucket) {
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

    const queued = new Uint8Array(n);
    const queue: number[] = [];
    for (const nb of neighbors) {
      queued[nb] = 1;
      queue.push(nb);
    }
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
            if (queued[candidate] === 1) continue;
            queued[candidate] = 1;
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
  return Array.from(grouped.values());
}

function summarize(
  groups: UtilityEvent[][],
  totalRounds: number,
  roundWonMap: Map<number, boolean>,
  maxClusters: number
): SignatureSetupCluster[] {
  const clusters: SignatureSetupCluster[] = [];

  for (const [cid, members] of groups.entries()) {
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

    const medianTimestampSec = medianOf(timestamps);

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

  return formatSetupLabels(clusters.slice(0, maxClusters));
}

/**
 * One stage's round count for a persistent setup. The count covers every ability that stage grouped
 * into the setup, so abilities the other stage lacks are named next to it.
 */
export function describeStageCount(match: PersistentSetupMatch, stage: "from" | "to", rounds: number): string {
  const count = stage === "from" ? match.fromRoundCount : match.toRoundCount;
  const extra = stage === "from" ? match.fromOnlyAbilities : match.toOnlyAbilities;
  return `${count}/${rounds} rounds${extra.length > 0 ? `, counting ${extra.join(", ")} too` : ""}`;
}

/** Abilities a setup label names before it falls back to "N more". */
export const MAX_LABEL_ABILITIES = 2;

function formatClockShort(elapsedSec: number): string {
  const remaining = Math.max(0, 100 - Math.round(elapsedSec));
  const mins = Math.floor(remaining / 60);
  const secs = remaining % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function baseSetupLabel(setup: SignatureSetupCluster): string {
  const phase =
    setup.medianTimestampSec <= 20
      ? "Early"
      : setup.medianTimestampSec <= 50
        ? "Mid"
        : "Late";
  if (setup.abilities.length === 0) {
    return `${setup.zone} · ${phase}`;
  }
  // "/" and not "+": rounds are counted when any of these abilities was used, not all of them together.
  const named = setup.abilities.slice(0, MAX_LABEL_ABILITIES);
  const rest = setup.abilities.length - named.length;
  return `${setup.zone} · ${[...named, ...(rest > 0 ? [`${rest} more`] : [])].join(" / ")}`;
}

/** How a setup's round count must be read: a round counts when any one of its abilities was used. */
export function setupUsePhrase(abilities: string[]): string {
  return abilities.length > 1 ? "at least one of these in" : "used in";
}

/**
 * Ensures every setup in a slice carries a descriptive, unique zone + abilities label
 * so distinct clusters in the same zone and phase never collide in lists or Stage Shift.
 */
export function formatSetupLabels(
  setups: SignatureSetupCluster[]
): SignatureSetupCluster[] {
  const bases = setups.map(baseSetupLabel);
  const baseCounts = new Map<string, number>();
  for (const b of bases) baseCounts.set(b, (baseCounts.get(b) ?? 0) + 1);

  const seenFinal = new Map<string, number>();
  return setups.map((setup, idx) => {
    const base = bases[idx]!;
    let label =
      (baseCounts.get(base) ?? 0) > 1
        ? `${base} (${formatClockShort(setup.medianTimestampSec)})`
        : base;

    const dupCount = seenFinal.get(label) ?? 0;
    seenFinal.set(label, dupCount + 1);
    if (dupCount > 0) {
      label = `${label} (#${dupCount + 1})`;
    }
    return label === setup.label ? setup : { ...setup, label };
  });
}
