import type {
  AnchorShiftItem,
  EventSample,
  OperatorAnchorProfile,
  PersistentSetupMatch,
  ScoutAnalysisResult,
  Side,
  SignatureSetupCluster,
  StageRateDelta,
  StageSetupSummary,
  StageShiftResult,
} from "@/domain/types";
import type { LoadedSeries } from "@/domain/seriesSources";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { describeStageCount, formatSetupLabels } from "@/domain/engines/setupCluster";
import { REPORT_THRESHOLDS } from "@/domain/engines/counterStrat";

export const SETUP_CLUSTER_MAX_DIST = 0.06;
const SETUP_MIN_ABILITY_JACCARD = 0.5;
const ANCHOR_MATCH_MAX_DIST = 0.09;

/**
 * Orders stage samples chronologically using `entry.tournament` (which profileBuilder
 * builds from date-sorted games joined by " · "), rather than round-count order.
 */
export function orderEventsChronologically(
  events: EventSample[],
  tournament: string
): EventSample[] {
  if (events.length <= 1) return [...events];
  const byName = new Map(events.map((ev) => [ev.name, ev]));
  const ordered: EventSample[] = [];
  const seen = new Set<string>();

  for (const part of tournament.split(" · ")) {
    const name = part.trim();
    if (!name || seen.has(name)) continue;
    const match = byName.get(name);
    if (match) {
      ordered.push(match);
      seen.add(name);
    }
  }

  for (const ev of events) {
    if (!seen.has(ev.name)) {
      ordered.push(ev);
      seen.add(ev.name);
    }
  }

  return ordered;
}

/**
 * Two-proportion z-test gated by minimum sample size in both stages.
 * Returns notable=true only when both samples meet `minN` and |p2 - p1| >= 2 * SE_pooled.
 */
export function isNotableProportionDelta(
  c1: number,
  n1: number,
  c2: number,
  n2: number,
  minN: number
): StageRateDelta {
  const safeC1 = Math.max(0, Math.min(n1, c1));
  const safeC2 = Math.max(0, Math.min(n2, c2));
  const fromPct = n1 <= 0 ? 0 : Number(((safeC1 / n1) * 100).toFixed(1));
  const toPct = n2 <= 0 ? 0 : Number(((safeC2 / n2) * 100).toFixed(1));
  const deltaPct = Number((toPct - fromPct).toFixed(1));

  if (n1 < minN || n2 < minN) {
    return {
      fromPct,
      toPct,
      deltaPct,
      fromCount: safeC1,
      fromTotal: n1,
      toCount: safeC2,
      toTotal: n2,
      notable: false,
      lowSample: true,
      status: "low-sample",
    };
  }

  const p1 = safeC1 / n1;
  const p2 = safeC2 / n2;
  const pooled = (safeC1 + safeC2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  const diff = Math.abs(p2 - p1);
  const notable = se > 0 && diff >= 2 * se;

  return {
    fromPct,
    toPct,
    deltaPct,
    fromCount: safeC1,
    fromTotal: n1,
    toCount: safeC2,
    toTotal: n2,
    notable,
    lowSample: false,
    status: notable ? "notable" : "stable",
  };
}

function abilityJaccard(a: string[], b: string[]): number {
  const setA = new Set(a.map((s) => s.toLowerCase()));
  const setB = new Set(b.map((s) => s.toLowerCase()));
  if (setA.size === 0 && setB.size === 0) return 1;
  let inter = 0;
  for (const item of setA) {
    if (setB.has(item)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union === 0 ? 0 : inter / union;
}

function abilitiesMissingFrom(own: string[], other: string[]): string[] {
  const known = new Set(other.map((s) => s.toLowerCase()));
  return own.filter((ability) => !known.has(ability.toLowerCase()));
}

function toStageSetupSummary(s: SignatureSetupCluster): StageSetupSummary {
  return {
    label: s.label,
    zone: s.zone,
    abilities: s.abilities,
    frequencyPct: s.frequencyPct,
    roundCount: s.roundCount,
  };
}

function matchSetupsAcrossStages(
  fromSetups: SignatureSetupCluster[],
  toSetups: SignatureSetupCluster[]
): {
  persistent: PersistentSetupMatch[];
  added: StageSetupSummary[];
  absent: StageSetupSummary[];
} {
  const usedTo = new Set<number>();
  const matches: { setup: SignatureSetupCluster; match: PersistentSetupMatch }[] = [];
  const absent: SignatureSetupCluster[] = [];

  for (const fromSetup of fromSetups) {
    let bestIdx = -1;
    let bestScore = -1;

    toSetups.forEach((toSetup, idx) => {
      if (usedTo.has(idx)) return;
      const dist = Math.hypot(
        fromSetup.centroid.x - toSetup.centroid.x,
        fromSetup.centroid.y - toSetup.centroid.y
      );
      if (dist > SETUP_CLUSTER_MAX_DIST) return;
      const jaccard = abilityJaccard(fromSetup.abilities, toSetup.abilities);
      if (jaccard < SETUP_MIN_ABILITY_JACCARD) return;

      const score = jaccard * 2 - dist * 10;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });

    if (bestIdx >= 0) {
      usedTo.add(bestIdx);
      const toSetup = toSetups[bestIdx]!;
      const fromOnlyAbilities = abilitiesMissingFrom(fromSetup.abilities, toSetup.abilities);
      const toOnlyAbilities = abilitiesMissingFrom(toSetup.abilities, fromSetup.abilities);
      const shared = abilitiesMissingFrom(toSetup.abilities, toOnlyAbilities);
      const match: PersistentSetupMatch = {
        label: toSetup.label,
        zone: toSetup.zone,
        centroid: toSetup.centroid,
        abilities: shared,
        fromOnlyAbilities,
        toOnlyAbilities,
        fromFrequencyPct: fromSetup.frequencyPct,
        toFrequencyPct: toSetup.frequencyPct,
        fromRoundCount: fromSetup.roundCount,
        toRoundCount: toSetup.roundCount,
        fromWinRatePct: fromSetup.winRatePct,
        toWinRatePct: toSetup.winRatePct,
        frequencyDeltaPct: Number((toSetup.frequencyPct - fromSetup.frequencyPct).toFixed(1)),
      };
      matches.push({ setup: { ...toSetup, abilities: shared }, match });
    } else {
      absent.push(fromSetup);
    }
  }

  const added = toSetups.filter((_, idx) => !usedTo.has(idx));

  matches.sort((a, b) => b.match.toFrequencyPct - a.match.toFrequencyPct);
  const repeated = matches.map((m) => m.setup);
  const labels = formatSetupLabels(repeated).map((s) => s.label);
  const persistent = matches.map((m, idx) => ({ ...m.match, label: labels[idx]! }));
  // Named after the repeated ones, so that a setup that is gone or new gets a clock when it shares their name.
  const others = formatSetupLabels([...repeated, ...added, ...absent]).slice(matches.length).map(toStageSetupSummary);
  return { persistent, added: others.slice(0, added.length), absent: others.slice(added.length) };
}

function matchAnchorsAcrossStages(
  fromAnchors: OperatorAnchorProfile[],
  toAnchors: OperatorAnchorProfile[]
): AnchorShiftItem[] {
  const usedTo = new Set<number>();
  const items: AnchorShiftItem[] = [];

  for (const fromAnchor of fromAnchors) {
    let bestIdx = -1;
    let bestDist = Number.POSITIVE_INFINITY;

    toAnchors.forEach((toAnchor, idx) => {
      if (usedTo.has(idx)) return;
      const dist = Math.hypot(
        fromAnchor.anchor.x - toAnchor.anchor.x,
        fromAnchor.anchor.y - toAnchor.anchor.y
      );
      if (dist <= ANCHOR_MATCH_MAX_DIST && dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });

    if (bestIdx >= 0) {
      usedTo.add(bestIdx);
      const toAnchor = toAnchors[bestIdx]!;
      const playerChanged = fromAnchor.primaryPlayer !== toAnchor.primaryPlayer;
      items.push({
        zone: toAnchor.zone,
        status: playerChanged ? "player-changed" : "retained",
        fromPlayer: fromAnchor.primaryPlayer,
        toPlayer: toAnchor.primaryPlayer,
        fromDuelCount: fromAnchor.duelCount,
        toDuelCount: toAnchor.duelCount,
        fromFirstKillPct: fromAnchor.firstKillWinPct,
        toFirstKillPct: toAnchor.firstKillWinPct,
      });
    } else {
      items.push({
        zone: fromAnchor.zone,
        status: "unseen",
        fromPlayer: fromAnchor.primaryPlayer,
        fromDuelCount: fromAnchor.duelCount,
        fromFirstKillPct: fromAnchor.firstKillWinPct,
      });
    }
  }

  toAnchors.forEach((toAnchor, idx) => {
    if (usedTo.has(idx)) return;
    items.push({
      zone: toAnchor.zone,
      status: "new",
      toPlayer: toAnchor.primaryPlayer,
      toDuelCount: toAnchor.duelCount,
      toFirstKillPct: toAnchor.firstKillWinPct,
    });
  });

  return items;
}

function getAvailableEventsForLoaded(loaded: LoadedSeries): EventSample[] {
  if (loaded.kind === "snapshot") {
    return loaded.profile.events ?? [];
  }
  const counts = new Map<string, number>();
  for (const r of loaded.series.rounds) {
    if (r.event) counts.set(r.event, (counts.get(r.event) ?? 0) + 1);
  }
  return Array.from(counts.entries()).map(([name, rounds]) => ({ name, rounds }));
}

interface StageEval {
  event: EventSample;
  analysis: ScoutAnalysisResult;
}

function pickStagePair(
  valid: StageEval[],
  selectedEvent?: string
): [StageEval, StageEval] {
  if (selectedEvent && selectedEvent !== "all") {
    const idx = valid.findIndex((s) => s.event.name === selectedEvent);
    if (idx > 0) return [valid[idx - 1]!, valid[idx]!];
    if (idx === 0) return [valid[0]!, valid[1]!];
  }

  const wellSampled = valid.filter(
    (s) => s.analysis.matchedRounds >= REPORT_THRESHOLDS.smallSampleRounds
  );
  if (wellSampled.length >= 2) {
    return [wellSampled[wellSampled.length - 2]!, wellSampled[wellSampled.length - 1]!];
  }

  return [valid[valid.length - 2]!, valid[valid.length - 1]!];
}

/**
 * Computes deterministic habit stability and stage-to-stage evolution between
 * published tournament stages using the shared `analyzeLoadedSeries` code path.
 * Never subtracts slices to infer unpublished or below-threshold stages.
 */
export function computeStageShift(
  loaded: LoadedSeries,
  side: Side | "all",
  selectedEvent?: string
): StageShiftResult {
  const rawEvents = getAvailableEventsForLoaded(loaded);
  const ordered = orderEventsChronologically(rawEvents, loaded.entry.tournament);

  if (ordered.length < 2) {
    return {
      status: "single-stage",
      side,
      stageCount: ordered.length,
      currentStage: ordered[0]?.name ?? (loaded.entry.tournament || null),
      reason:
        ordered.length === 1
          ? `This profile only spans one qualifying tournament stage (${ordered[0]!.name}, ${ordered[0]!.rounds} rounds). ${loaded.entry.source === "aggregate" || loaded.entry.source === "grid" ? "Pick a multi-stage team (e.g., G2 Haven or FlyQuest Red Haven) to compare evolution across events." : "Comparing needs at least two stages."}`
          : "No published tournament stages available for cross-stage comparison.",
    };
  }

  const valid: StageEval[] = [];
  for (const ev of ordered) {
    const analysis = analyzeLoadedSeries(
      loaded,
      {
        ...DEFAULT_SCOUT_FILTER,
        side,
        economy: "all",
        event: ev.name,
      },
      []
    );
    if (!analysis.suppressed && analysis.matchedRounds > 0) {
      valid.push({ event: ev, analysis });
    }
  }

  if (valid.length < 2) {
    return {
      status: "single-stage",
      side,
      stageCount: valid.length,
      currentStage: valid[0]?.event.name ?? ordered[0]?.name ?? null,
      reason: `Only ${valid.length} stage meets the published sample threshold on ${side} side. At least two qualifying stages are needed for comparison.`,
    };
  }

  const [fromEval, toEval] = pickStagePair(valid, selectedEvent);
  const fromA = fromEval.analysis;
  const toA = toEval.analysis;

  const winFrom = Math.round((fromA.matchedWinRatePct / 100) * fromA.matchedRounds);
  const winTo = Math.round((toA.matchedWinRatePct / 100) * toA.matchedRounds);
  const winRate = isNotableProportionDelta(
    winFrom,
    fromA.matchedRounds,
    winTo,
    toA.matchedRounds,
    REPORT_THRESHOLDS.smallSampleRounds
  );

  const opBuyRate = isNotableProportionDelta(
    fromA.operatorProfile.opBuyRounds,
    fromA.operatorProfile.totalRounds,
    toA.operatorProfile.opBuyRounds,
    toA.operatorProfile.totalRounds,
    REPORT_THRESHOLDS.smallSampleRounds
  );

  const fkFrom = Math.round(
    (fromA.operatorProfile.overallFirstKillPct / 100) * fromA.operatorProfile.totalDuels
  );
  const fkTo = Math.round(
    (toA.operatorProfile.overallFirstKillPct / 100) * toA.operatorProfile.totalDuels
  );
  const opFirstKillRate = isNotableProportionDelta(
    fkFrom,
    fromA.operatorProfile.totalDuels,
    fkTo,
    toA.operatorProfile.totalDuels,
    REPORT_THRESHOLDS.lowDuels
  );

  const { persistent, added, absent } = matchSetupsAcrossStages(
    fromA.signatureSetups,
    toA.signatureSetups
  );
  const anchorChanges = matchAnchorsAcrossStages(
    fromA.operatorProfile.anchors,
    toA.operatorProfile.anchors
  );

  const summaryBullets: string[] = [];
  if (persistent.length > 0) {
    const top = persistent[0]!;
    summaryBullets.push(
      `${persistent.length} repeated setup(s) persisted from ${fromEval.event.name} into ${toEval.event.name}; ${top.label} went from ${top.fromFrequencyPct}% (${describeStageCount(top, "from", fromA.matchedRounds)}) to ${top.toFrequencyPct}% (${describeStageCount(top, "to", toA.matchedRounds)}).`
    );
  }
  if (opBuyRate.notable) {
    summaryBullets.push(
      `Rounds with an Operator in hand shifted from ${opBuyRate.fromPct}% (${opBuyRate.fromCount}/${opBuyRate.fromTotal} rounds) to ${opBuyRate.toPct}% (${opBuyRate.toCount}/${opBuyRate.toTotal} rounds).`
    );
  }
  if (winRate.notable) {
    summaryBullets.push(
      `Stage win rate shifted from ${winRate.fromPct}% (${winRate.fromCount}/${winRate.fromTotal} rounds) to ${winRate.toPct}% (${winRate.toCount}/${winRate.toTotal} rounds).`
    );
  }
  if (absent.length > 0) {
    summaryBullets.push(
      `${absent[0]!.label} (${absent[0]!.roundCount}/${fromA.matchedRounds} rounds in ${fromEval.event.name}) is not among the top setups in ${toEval.event.name} (${toA.matchedRounds} rounds).`
    );
  }
  const swapped = anchorChanges.find((a) => a.status === "player-changed");
  if (swapped) {
    summaryBullets.push(
      `${swapped.zone} Operator holder changed from ${swapped.fromPlayer} (${swapped.fromDuelCount} duels) to ${swapped.toPlayer} (${swapped.toDuelCount} duels).`
    );
  }
  if (summaryBullets.length === 0) {
    summaryBullets.push(
      `No statistically notable rate shift between ${fromEval.event.name} (${fromA.matchedRounds} rounds) and ${toEval.event.name} (${toA.matchedRounds} rounds).`
    );
  }

  return {
    status: "compared",
    side,
    fromEvent: fromEval.event.name,
    toEvent: toEval.event.name,
    fromRounds: fromA.matchedRounds,
    toRounds: toA.matchedRounds,
    orderedStages: valid.map((v) => v.event),
    winRate,
    opBuyRate,
    opFirstKillRate,
    persistentSetups: persistent,
    newSetups: added,
    absentSetups: absent,
    anchorChanges,
    summaryBullets,
    ...(selectedEvent && selectedEvent !== "all" && !valid.some((s) => s.event.name === selectedEvent)
      ? { unavailableEvent: selectedEvent }
      : {}),
  };
}
