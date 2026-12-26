import type {
  CounterPin,
  DuelAngleBin,
  EconomyBuyBucket,
  OperatorAnchorProfile,
  OperatorDuel,
  OperatorProfileSummary,
  RoundTelemetry,
  WallSegment,
} from "@/domain/types";
import { computeSightlineOcclusion } from "@/domain/engines/sightlineRaycast";

export const ANGLE_BIN_DEG = 30;
export const MIN_BIN_DUELS = 3;
export const MIN_QUARTILE_DUELS = 4;
const OPEN_BUCKET_MAX_CREDITS = 35000;

const CREDIT_BUCKETS: Array<{ label: string; min: number; max: number }> = [
  { label: "<10k", min: 0, max: 9999 },
  { label: "10k-15k", min: 10000, max: 14999 },
  { label: "15k-19.5k", min: 15000, max: 19499 },
  { label: "19.5k-24k", min: 19500, max: 23999 },
  { label: "24k+", min: 24000, max: Number.POSITIVE_INFINITY },
];

function bucketWithHighestRate(economyCurve: EconomyBuyBucket[]): EconomyBuyBucket | null {
  const seen = economyCurve.filter((b) => b.opRounds > 0);
  // A single round is only used when nothing better is known.
  const pool = seen.some((b) => b.totalRounds >= 2) ? seen.filter((b) => b.totalRounds >= 2) : seen;
  return [...pool].sort((a, b) => b.buyRatePct - a.buyRatePct || b.totalRounds - a.totalRounds)[0] ?? null;
}

/** Where the Operator is in hand at least half the time, and where that rate is highest. */
export function summarizeOperatorEconomy(economyCurve: EconomyBuyBucket[]): {
  reachesHalf: EconomyBuyBucket | null;
  highest: EconomyBuyBucket | null;
} {
  return {
    reachesHalf: economyCurve.find((b) => b.totalRounds >= 2 && b.buyRatePct >= 50) ?? null,
    highest: bucketWithHighestRate(economyCurve),
  };
}

/** The rate is at least half, but only on a single round, so neither "50%" nor "under 50%" can be claimed. */
function isThinPeak(reachesHalf: EconomyBuyBucket | null, highest: EconomyBuyBucket): boolean {
  return !reachesHalf && highest.buyRatePct >= 50;
}

/**
 * States both ends of the credit curve. The bucket that first reaches 50% is neither the start nor the
 * peak of Operator use, so it is never shown alone when another bucket is higher.
 */
export function describeOperatorEconomy(economyCurve: EconomyBuyBucket[]): string | null {
  const { reachesHalf, highest } = summarizeOperatorEconomy(economyCurve);
  if (!highest) return null;
  const rate = (b: EconomyBuyBucket) => `${b.buyRatePct}%, ${b.opRounds}/${b.totalRounds} rounds`;
  if (isThinPeak(reachesHalf, highest)) {
    return `shows up only at credit levels with a single round (${highest.opRounds}/${highest.totalRounds} at ${highest.label}), too few to show a pattern`;
  }
  if (!reachesHalf) {
    return `stays under 50% at every credit level; highest at ${highest.label} team credits (${rate(highest)})`;
  }
  return reachesHalf.minCredits === highest.minCredits
    ? `reaches 50% at ${reachesHalf.label} team credits, also the highest rate (${rate(highest)})`
    : `reaches 50% at ${reachesHalf.label} team credits (${rate(reachesHalf)}); highest at ${highest.label} (${rate(highest)})`;
}

/** Lowest credit bucket where the Operator-in-hand rate reaches 50% (n >= 2), else the highest rate seen. */
export function findBuyTrigger(
  economyCurve: EconomyBuyBucket[]
): Pick<OperatorProfileSummary, "buyTriggerLabel" | "buyTriggerCredits"> {
  const { reachesHalf, highest } = summarizeOperatorEconomy(economyCurve);
  const bucket = reachesHalf ?? highest;
  if (!bucket || !highest) return { buyTriggerLabel: "Insufficient sample", buyTriggerCredits: 19500 };
  if (isThinPeak(reachesHalf, highest)) {
    return { buyTriggerLabel: "Too few rounds per credit level", buyTriggerCredits: bucket.minCredits };
  }
  const parts = [
    reachesHalf ? `50% at ${reachesHalf.label}` : "Under 50%",
    `highest ${highest.label} (${highest.buyRatePct}%)`,
  ];
  return { buyTriggerLabel: parts.join(" · "), buyTriggerCredits: bucket.minCredits };
}

/** Joins every bucket that has rounds, but fewer than `minRounds`, with its smaller neighbour. */
export function mergeSmallCreditBuckets(economyCurve: EconomyBuyBucket[], minRounds: number): EconomyBuyBucket[] {
  const buckets = [...economyCurve];
  for (;;) {
    const small = buckets.findIndex((b) => b.totalRounds > 0 && b.totalRounds < minRounds);
    if (small < 0 || buckets.length === 1) return buckets;
    const below = buckets[small - 1];
    const above = buckets[small + 1];
    const first = below && (!above || below.totalRounds <= above.totalRounds) ? small - 1 : small;
    const low = buckets[first]!;
    const high = buckets[first + 1]!;
    const totalRounds = low.totalRounds + high.totalRounds;
    const opRounds = low.opRounds + high.opRounds;
    buckets.splice(first, 2, {
      label: creditLabel(low.minCredits, high.maxCredits),
      minCredits: low.minCredits,
      maxCredits: high.maxCredits,
      totalRounds,
      opRounds,
      buyRatePct: Number(((opRounds / totalRounds) * 100).toFixed(1)),
    });
  }
}

function creditLabel(min: number, max: number): string {
  const thousands = (credits: number) => `${credits / 1000}k`;
  if (max >= OPEN_BUCKET_MAX_CREDITS) return min === 0 ? "any" : `${thousands(min)}+`;
  return min === 0 ? `<${thousands(max + 1)}` : `${thousands(min)}-${thousands(max + 1)}`;
}

export function buildOperatorProfile(
  rounds: RoundTelemetry[],
  duels: OperatorDuel[],
  walls: WallSegment[],
  counterPins: CounterPin[] = []
): OperatorProfileSummary {
  const totalRounds = rounds.length;
  const opBuyRounds = rounds.filter((r) => r.operatorBought).length;
  const opBuyRatePct =
    totalRounds === 0 ? 0 : Number(((opBuyRounds / totalRounds) * 100).toFixed(1));

  const economyCurve: EconomyBuyBucket[] = CREDIT_BUCKETS.map((bucket) => {
    const bucketRounds = rounds.filter(
      (r) => r.teamCredits >= bucket.min && r.teamCredits <= bucket.max
    );
    const bucketOps = bucketRounds.filter((r) => r.operatorBought).length;
    const buyRatePct =
      bucketRounds.length === 0
        ? 0
        : Number(((bucketOps / bucketRounds.length) * 100).toFixed(1));
    return {
      label: bucket.label,
      minCredits: bucket.min,
      maxCredits: bucket.max === Number.POSITIVE_INFINITY ? OPEN_BUCKET_MAX_CREDITS : bucket.max,
      totalRounds: bucketRounds.length,
      opRounds: bucketOps,
      buyRatePct,
    };
  });

  const { buyTriggerLabel, buyTriggerCredits } = findBuyTrigger(economyCurve);

  if (duels.length === 0) {
    return {
      totalRounds,
      opBuyRounds,
      opBuyRatePct,
      totalDuels: 0,
      overallFirstKillPct: 0,
      repositionRatePct: 0,
      predictabilityIndex: 0,
      buyTriggerLabel,
      buyTriggerCredits,
      economyCurve,
      anchors: [],
    };
  }

  const killsSecured = duels.filter((d) => d.killSecured).length;
  const repositionedCount = duels.filter((d) => d.repositioned).length;

  // Group duels by zone to form clean coach-actionable Operator Anchor Profiles
  const byZone = new Map<string, OperatorDuel[]>();
  for (const duel of duels) {
    const list = byZone.get(duel.zone);
    if (list) {
      list.push(duel);
    } else {
      byZone.set(duel.zone, [duel]);
    }
  }

  // Shannon entropy across zone frequencies -> Predictability Index [0..100]
  // Higher predictability = sniper heavily favors 1-2 comfort angles
  let entropy = 0;
  for (const zoneDuels of byZone.values()) {
    const p = zoneDuels.length / duels.length;
    if (p > 0) {
      entropy -= p * Math.log2(p);
    }
  }
  const maxEntropy = byZone.size > 1 ? Math.log2(byZone.size) : 1;
  const predictabilityIndex =
    byZone.size <= 1
      ? 100
      : Math.max(0, Math.min(100, Math.round((1 - entropy / maxEntropy) * 100)));

  const anchors: OperatorAnchorProfile[] = [];
  let idx = 0;

  for (const [zone, zoneDuels] of byZone.entries()) {
    idx += 1;
    let sumX = 0;
    let sumY = 0;
    let sinSum = 0;
    let cosSum = 0;
    let fovSum = 0;
    let firstContacts = 0;
    let kills = 0;
    let repositions = 0;

    const playerCounts = new Map<string, number>();
    const agents = new Set<string>();
    const peekTimes: number[] = [];
    const angleBuckets = new Map<number, number[]>();

    for (const d of zoneDuels) {
      sumX += d.anchor.x;
      sumY += d.anchor.y;
      const rad = (d.aimAngleDeg * Math.PI) / 180;
      sinSum += Math.sin(rad);
      cosSum += Math.cos(rad);
      fovSum += d.fovDeg;
      if (d.firstContact) firstContacts += 1;
      if (d.killSecured) kills += 1;
      if (d.repositioned) repositions += 1;
      playerCounts.set(d.player, (playerCounts.get(d.player) ?? 0) + 1);
      agents.add(d.agent);
      if (typeof d.timestampSec === "number" && Number.isFinite(d.timestampSec)) {
        peekTimes.push(d.timestampSec);
      }
      const binDeg =
        (((Math.round(d.aimAngleDeg / ANGLE_BIN_DEG) * ANGLE_BIN_DEG) % 360) + 360) % 360;
      const distVal =
        typeof d.duelDist === "number" && Number.isFinite(d.duelDist) && d.duelDist >= 0
          ? d.duelDist
          : 0.22;
      const list = angleBuckets.get(binDeg);
      if (list) list.push(distVal);
      else angleBuckets.set(binDeg, [distVal]);
    }

    const count = zoneDuels.length;
    const meanAnchor = {
      x: Number((sumX / count).toFixed(3)),
      y: Number((sumY / count).toFixed(3)),
    };
    const meanAngleDeg = Number(
      (((Math.atan2(sinSum / count, cosSum / count) * 180) / Math.PI + 360) % 360).toFixed(1)
    );
    const meanFovDeg = Number((fovSum / count).toFixed(1));

    peekTimes.sort((a, b) => a - b);
    const mid = Math.floor(peekTimes.length / 2);
    const medianPeekSec: number | null =
      peekTimes.length === 0
        ? null
        : peekTimes.length % 2 === 1
          ? peekTimes[mid]!
          : Number(((peekTimes[mid - 1]! + peekTimes[mid]!) / 2).toFixed(1));
    const hasQuartiles = peekTimes.length >= MIN_QUARTILE_DUELS;
    const p25Idx = Math.floor((peekTimes.length - 1) * 0.25);
    const p75Idx = Math.floor((peekTimes.length - 1) * 0.75);
    const p25PeekSec = hasQuartiles ? Number(peekTimes[p25Idx]!.toFixed(1)) : undefined;
    const p75PeekSec = hasQuartiles ? Number(peekTimes[p75Idx]!.toFixed(1)) : undefined;

    const duelAngleBins: DuelAngleBin[] = [];
    for (const [angleDeg, dists] of angleBuckets.entries()) {
      if (dists.length < MIN_BIN_DUELS) continue;
      dists.sort((a, b) => a - b);
      const dm = Math.floor(dists.length / 2);
      const medDist =
        dists.length % 2 === 1
          ? dists[dm]!
          : (dists[dm - 1]! + dists[dm]!) / 2;
      duelAngleBins.push({
        angleDeg,
        count: dists.length,
        medianDist: Math.round(medDist * 100) / 100,
      });
    }
    duelAngleBins.sort((a, b) => b.count - a.count || a.angleDeg - b.angleDeg);

    let primaryPlayer = zoneDuels[0]?.player ?? "Unknown";
    let topPlayerCount = 0;
    for (const [player, pCount] of playerCounts.entries()) {
      if (pCount > topPlayerCount) {
        topPlayerCount = pCount;
        primaryPlayer = player;
      }
    }

    const firstContactPct = Number(((firstContacts / count) * 100).toFixed(1));
    // Symmetric Operator-holder duel win rate (kills / total engagements involving a round-start Op holder).
    const firstKillWinPct = Number(((kills / count) * 100).toFixed(1));
    const repositionRatePct = Number(((repositions / count) * 100).toFixed(1));

    // Composite threat score [0..100] using Bayesian-smoothed kill & contact rates
    // so 1-duel outliers never outrank high-volume primary sniper anchors
    const volumeShare = count / duels.length;
    const smoothedKillRate = (kills + 1) / (count + 2);
    const smoothedContactRate = (firstContacts + 1) / (count + 2);
    const threatScore = Math.min(
      99,
      Math.round(
        volumeShare * 52 + smoothedKillRate * 32 + smoothedContactRate * 16
      )
    );

    const sightline = computeSightlineOcclusion(
      meanAnchor,
      meanAngleDeg,
      meanFovDeg,
      walls,
      counterPins
    );

    anchors.push({
      id: `op-anchor-${idx}`,
      zone,
      anchor: meanAnchor,
      aimAngleDeg: meanAngleDeg,
      fovDeg: meanFovDeg,
      primaryPlayer,
      agents: Array.from(agents).sort(),
      duelCount: count,
      firstContactPct,
      firstKillWinPct,
      medianPeekSec,
      ...(p25PeekSec !== undefined ? { p25PeekSec } : {}),
      ...(p75PeekSec !== undefined ? { p75PeekSec } : {}),
      duelAngleBins,
      repositionRatePct,
      threatScore,
      sightline,
    });
  }

  anchors.sort((a, b) => b.threatScore - a.threatScore || b.duelCount - a.duelCount);

  return {
    totalRounds,
    opBuyRounds,
    opBuyRatePct,
    totalDuels: duels.length,
    overallFirstKillPct: Number(((killsSecured / duels.length) * 100).toFixed(1)),
    repositionRatePct: Number(((repositionedCount / duels.length) * 100).toFixed(1)),
    predictabilityIndex,
    buyTriggerLabel,
    buyTriggerCredits,
    economyCurve,
    anchors,
  };
}
