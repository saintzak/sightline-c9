import path from "node:path";
import { tmpdir } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { countNoun } from "@/domain/countNoun";
import type { LoadedSeries } from "@/domain/seriesSources";
import type { CounterPin, EconomyBuyBucket, ScoutFilter } from "@/domain/types";
import { findAutoCounterPin } from "@/domain/engines/autoCounter";
import { describeHoldoutTiming } from "@/domain/engines/counterBacktest";
import {
  clockPhrase,
  describeClock,
  describeScope,
  estimateSmokeWindowFraction,
  formatRoundClock,
  generateCoachBriefing,
  holdStance,
  selectTakeawayAnchor,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import { buildMatchPrepPlan, type MatchPrepGamePlan } from "@/domain/engines/matchPrep";
import { describeOperatorEconomy, findBuyTrigger } from "@/domain/engines/operatorProfiler";
import { computeStageShift, SETUP_CLUSTER_MAX_DIST } from "@/domain/engines/periodDrift";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { formatSetupLabels } from "@/domain/engines/setupCluster";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { isStartArea } from "@/domain/maps/siteLetters";

const ORIG_DATA = process.env.SIGHTLINE_DATA_DIR;
const ORIG_AGG = process.env.SIGHTLINE_AGGREGATE_DIR;
let profiles: LoadedSeries[] = [];

beforeAll(() => {
  process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-no-cache");
  process.env.SIGHTLINE_AGGREGATE_DIR = path.resolve("src", "data", "aggregates");
  profiles = listSeriesCatalog()
    .filter((e) => e.source === "aggregate")
    .map((e) => loadSeriesBundle(e.seriesId)!);
});

afterAll(() => {
  if (ORIG_DATA === undefined) delete process.env.SIGHTLINE_DATA_DIR;
  else process.env.SIGHTLINE_DATA_DIR = ORIG_DATA;
  if (ORIG_AGG === undefined) delete process.env.SIGHTLINE_AGGREGATE_DIR;
  else process.env.SIGHTLINE_AGGREGATE_DIR = ORIG_AGG;
});

const profile = (id: string) => profiles.find((p) => p.entry.seriesId === id)!;

function briefing(bundle: LoadedSeries, slice: Partial<ScoutFilter>, pins: CounterPin[] = []) {
  const filter: ScoutFilter = { ...DEFAULT_SCOUT_FILTER, ...slice };
  const analysis = analyzeLoadedSeries(bundle, filter, pins);
  const sim = simulateCounterStrats(analysis.operatorProfile.anchors, bundle.blueprint.wallSegments, pins);
  const report = generateCoachBriefing(analysis, sim, {
    source: bundle.entry.source,
    mapName: bundle.blueprint.name,
    scope: describeScope(filter, analysis),
    event: filter.event,
    economy: filter.economy,
    focus: bundle.entry.focus,
    stageShift: computeStageShift(bundle, filter.side, filter.event),
  });
  return { analysis, sim, report };
}

let cachedPlans: MatchPrepGamePlan[] | null = null;
/** One plan against every published team: the calls about an opponent do not depend on who plays them. */
function plansAgainstEveryTeam(): MatchPrepGamePlan[] {
  cachedPlans ??= profiles.flatMap((theirs) => {
    const ours = profiles.find((p) => p.entry.mapId === theirs.entry.mapId && p !== theirs);
    return ours ? [buildMatchPrepPlan(ours, theirs)] : [];
  });
  return cachedPlans;
}

describe("setup wording", () => {
  it("never presents abilities that were counted separately as one combination", () => {
    const { report, analysis } = briefing(profile("grid:cloud9:haven"), { side: "defense" });
    const setup = analysis.signatureSetups.find((s) => s.zone === "A APPROACH")!;
    expect(setup.label).toBe("A APPROACH · Guiding Light / Recon Bolt");
    expect(report.markdown).toContain(
      "A APPROACH · Guiding Light / Recon Bolt: at least one of these in 33.8% of rounds (27/80 rounds)"
    );
    for (const p of profiles) {
      for (const side of ["attack", "defense"] as const) {
        for (const s of analyzeLoadedSeries(p, { ...DEFAULT_SCOUT_FILTER, side }).signatureSetups) {
          expect(s.label, `${p.entry.seriesId} ${side}`).not.toContain(" + ");
        }
      }
    }
  });

  it("counts the abilities it leaves out of a long label and keeps plain wording for one ability", () => {
    const base = profile("grid:cloud9:haven");
    const setups = analyzeLoadedSeries(base, { ...DEFAULT_SCOUT_FILTER, side: "defense" }).signatureSetups;
    const [long, single] = formatSetupLabels([
      { ...setups[0]!, zone: "MID", abilities: ["Dart", "Flash", "Orb", "Wall"] },
      { ...setups[0]!, zone: "MID", abilities: ["Dart"] },
    ]);
    expect(long!.label).toBe("MID · Dart / Flash / 2 more");
    expect(single!.label).toBe("MID · Dart");
    expect(briefing(base, { side: "defense" }).report.markdown).toContain("C SITE · Dark Cover (1:28): used in");
  });
});

describe("setups repeated across stages", () => {
  it("names only abilities both stages have, and says which extra ones a count includes", () => {
    const plan = buildMatchPrepPlan(profile("grid:cloud9:haven"), profile("grid:g2-esports:haven"));
    const call = plan.attackCalls.find((c) => c.tag === "ANTI-STRAT")!;
    expect(call.detail).toContain("A APPROACH · Haunt repeated across VALORANT Masters - Masters Toronto (11/24 rounds)");
    expect(call.detail).toContain("(21/30 rounds, counting Snake Bite too)");
  });

  it("never labels a match with an ability that one of the stages lacks", () => {
    let withExtras = 0;
    for (const p of profiles) {
      const shift = computeStageShift(p, "defense");
      if (shift.status !== "compared") continue;
      expect(new Set(shift.persistentSetups.map((m) => m.label)).size).toBe(shift.persistentSetups.length);
      for (const match of shift.persistentSetups) {
        const extras = [...match.fromOnlyAbilities, ...match.toOnlyAbilities];
        if (extras.length > 0) withExtras += 1;
        for (const ability of extras) expect(match.label).not.toContain(ability);
      }
    }
    expect(withExtras).toBeGreaterThan(0);
  });
});

describe("setup names across the stage lists", () => {
  it("never lists one name as both repeated and gone", () => {
    for (const bundle of profiles) {
      for (const side of ["attack", "defense", "all"] as const) {
        const shift = computeStageShift(bundle, side, "all");
        if (shift.status !== "compared") continue;
        const labels = [...shift.persistentSetups, ...shift.newSetups, ...shift.absentSetups].map((s) => s.label);
        expect(new Set(labels).size, `${bundle.entry.seriesId} ${side}: ${labels.join(", ")}`).toBe(labels.length);
      }
    }
  });
});

describe("start areas on learned maps", () => {
  it("does not call the average freeze-time position a spawn", () => {
    for (const p of profiles) {
      expect(p.blueprint.callouts.map((c) => c.name)).toEqual(
        expect.arrayContaining(["ATK BARRIERS (AVG)", "DEF BARRIERS (AVG)"])
      );
      expect(JSON.stringify(p), p.entry.seriesId).not.toMatch(/(ATK|DEF) SPAWN/);
    }
    const attack = briefing(profile("grid:cloud9:haven"), { side: "attack" });
    expect(attack.report.keyTakeaways[0]).toContain("Your ATK BARRIERS (AVG) · ");
  });

  it("keeps the drawn spawns of the hand-drawn schematics", () => {
    const demo = loadSeriesBundle(listSeriesCatalog().find((e) => e.source === "simulated")!.seriesId)!;
    expect(demo.blueprint.callouts.map((c) => c.name)).toEqual(expect.arrayContaining(["ATK SPAWN", "DEF SPAWN"]));
  });

  it("keeps start areas out of the entry and map control calls", () => {
    for (const plan of plansAgainstEveryTeam()) {
      const calls = [...plan.attackCalls.filter((c) => c.tag === "MAP CONTROL"), ...plan.defenseCalls.filter((c) => /^STOP/.test(c.tag))];
      for (const call of calls) expect(call.title, plan.matchupTitle).not.toMatch(/spawn|barriers/i);
    }
  });
});

describe("stage numbers in an economy report", () => {
  it("says they cover all economies when a tier is selected, and only then", () => {
    const lotus = profile("grid:cloud9:lotus");
    const force = briefing(lotus, { side: "defense", economy: "force" }).report;
    expect(force.scope).toContain("33 of 289 rounds");
    const stageLine = force.keyTakeaways.find((t) => t.startsWith("Stage shift"))!;
    expect(stageLine).toContain("2/36 rounds");
    expect(stageLine).toContain("all economies");
    for (const line of force.markdown.split("\n").filter((l) => /Stage shift|Cross-stage habit|Recurring setup/.test(l))) {
      expect(line).toContain("all economies");
    }
    expect(briefing(lotus, { side: "defense" }).report.markdown).not.toContain(", all economies)");
  });
});

describe("Operator economy wording", () => {
  const bucket = (label: string, minCredits: number, opRounds: number, totalRounds: number): EconomyBuyBucket => ({
    label,
    minCredits,
    maxCredits: minCredits + 4999,
    opRounds,
    totalRounds,
    buyRatePct: Number(((opRounds / totalRounds) * 100).toFixed(1)),
  });

  it("gives both the level that reaches half and the highest one", () => {
    const { report } = briefing(profile("grid:cloud9:haven"), { side: "defense" });
    expect(report.keyTakeaways[2]).toBe(
      "Your Op-in-hand rate reaches 50% at 19.5k-24k team credits (50%, 9/18 rounds); highest at 24k+ (80%, 16/20 rounds)."
    );
    expect(report.markdown).not.toMatch(/enters play|buy trigger|Operator bought|buy rate/i);
  });

  it("covers a curve that peaks where it first reaches half, never reaches it, or has no Operator", () => {
    expect(describeOperatorEconomy([bucket("low", 0, 1, 10), bucket("high", 10000, 6, 10)])).toBe(
      "reaches 50% at high team credits, also the highest rate (60%, 6/10 rounds)"
    );
    expect(describeOperatorEconomy([bucket("low", 0, 1, 10), bucket("high", 10000, 4, 10)])).toBe(
      "stays under 50% at every credit level; highest at high team credits (40%, 4/10 rounds)"
    );
    expect(describeOperatorEconomy([bucket("low", 0, 0, 10)])).toBeNull();
    expect(describeOperatorEconomy([bucket("one", 0, 1, 1), bucket("high", 10000, 4, 10)])).toContain("highest at high");
  });
});

describe("Operator economy wording on thin samples", () => {
  const curve: EconomyBuyBucket[] = [
    { label: "low", minCredits: 0, maxCredits: 9999, opRounds: 0, totalRounds: 4, buyRatePct: 0 },
    { label: "high", minCredits: 10000, maxCredits: 14999, opRounds: 1, totalRounds: 1, buyRatePct: 100 },
  ];

  it("does not say 'under 50%' next to a single round at 100%", () => {
    expect(describeOperatorEconomy(curve)).toBe(
      "shows up only at credit levels with a single round (1/1 at high), too few to show a pattern"
    );
    expect(findBuyTrigger(curve).buyTriggerLabel).toBe("Too few rounds per credit level");
  });

  it("calls the highest rate a rate, not the most rounds", () => {
    for (const plan of profiles.slice(0, 40).map((p) => buildMatchPrepPlan(profile("grid:cloud9:haven"), p))) {
      expect(plan.markdown).not.toContain("most often");
    }
    expect(briefing(profile("grid:cloud9:abyss"), { side: "defense" }).report.markdown).not.toContain("most often");
  });
});

describe("smoke timing wording", () => {
  it("gives the share of duels for the deploy time it names", () => {
    const fly = profile("grid:flyquest-red:haven");
    const anchors = analyzeLoadedSeries(fly, { ...DEFAULT_SCOUT_FILTER, side: "defense" }).operatorProfile.anchors;
    const target = selectTakeawayAnchor(anchors)!;
    for (const deployTimeSec of [15, 40, 60]) {
      const pin = { ...findAutoCounterPin(target, fly.blueprint, 0.068), deployTimeSec };
      const { sim } = briefing(fly, { side: "defense" }, [pin]);
      const impact = sim.anchorImpacts[0]!;
      const share = estimateSmokeWindowFraction(deployTimeSec, 18, target.p25PeekSec, target.medianPeekSec, target.p75PeekSec)!;
      expect(impact.windowDeploySec).toBe(deployTimeSec);
      expect(sim.tacticalVerdict).toContain(`A smoke at T+${deployTimeSec}s`);
      expect(sim.tacticalVerdict).toContain(`~${Math.round(share * 100)}% of these duels`);
    }
  });

  it("follows the placed smoke when the hold has no mapped duel lines", () => {
    const c9 = profile("grid:cloud9:haven");
    const anchors = analyzeLoadedSeries(c9, { ...DEFAULT_SCOUT_FILTER, side: "defense" }).operatorProfile.anchors;
    const pin = { ...findAutoCounterPin(selectTakeawayAnchor(anchors)!, c9.blueprint, 0.068), deployTimeSec: 60 };
    const impact = briefing(c9, { side: "defense" }, [pin]).sim.anchorImpacts[0]!;
    expect(impact.duelRaysTotal).toBe(0);
    expect(impact.windowDeploySec).toBe(60);
  });

  it("reports holdout timing as timing, and not at all for a smoke that covers nothing", () => {
    expect(describeHoldoutTiming({ holdoutWindowMatchPct: 22.1, optimizedCorridorOccludedPct: 12 })).toBe(
      "Timing only: 22.1% of peeks came while the smoke was up."
    );
    expect(describeHoldoutTiming({ holdoutWindowMatchPct: 22.1, optimizedCorridorOccludedPct: 0 })).toBeNull();
    expect(describeHoldoutTiming({ holdoutWindowMatchPct: null, optimizedCorridorOccludedPct: 12 })).toBeNull();
  });
});

describe("advice for a hold the Operator loses", () => {
  it("is the same in the takeaways, the counter calls and Match Prep", () => {
    let losing = 0;
    for (const p of profiles) {
      const { analysis, report } = briefing(p, { side: "defense" });
      const top = selectTakeawayAnchor(analysis.operatorProfile.anchors);
      if (!top || holdStance(top.firstKillWinPct) !== "challenge") continue;
      losing += 1;
      const text = [...report.keyTakeaways, ...report.sections[2]!.bullets].join("\n");
      expect(text, p.entry.seriesId).not.toContain(`Deny ${top.zone}`);
      expect(text, p.entry.seriesId).not.toContain(`smoke ${top.zone}`);
      const rival = profiles.find((o) => o.entry.mapId === p.entry.mapId && o !== p);
      if (!rival || analysis.operatorProfile.totalDuels < 2) continue;
      const call = buildMatchPrepPlan(rival, p).attackCalls[0]!;
      expect(call.title).toBe(`Challenge the Operator at ${top.zone}`);
      expect(call.placeSmoke).toBeUndefined();
      expect(buildMatchPrepPlan(p, rival).defenseCalls[0]!.title).toBe(`Rework ${top.primaryPlayer}'s hold at ${top.zone}`);
    }
    expect(losing).toBeGreaterThan(0);
  });
});

describe("match prep call wording", () => {
  /** Same team and map, with the attack Operator count and round count replaced. */
  function withAttackOperator(bundle: LoadedSeries, opBuyRounds: number, totalRounds: number): LoadedSeries {
    if (bundle.kind !== "snapshot") throw new Error("expected an aggregate profile");
    const snap = bundle.profile.snapshots["attack|all"]!;
    const operatorProfile = { ...snap.operatorProfile, opBuyRounds, totalRounds };
    return {
      ...bundle,
      profile: { ...bundle.profile, snapshots: { ...bundle.profile.snapshots, "attack|all": { ...snap, operatorProfile } } },
    };
  }
  const econ = (opponent: LoadedSeries) =>
    buildMatchPrepPlan(profile("grid:flyquest-red:haven"), opponent).defenseCalls.find((c) => c.tag.startsWith("ECON CALL"))!;

  it("keeps 'low n' for small samples, not for small counts", () => {
    const none = econ(profile("grid:cloud9:haven"));
    expect(none).toMatchObject({ tag: "ECON CALL", evidence: "0/92 atk rds" });
    expect(none.detail).toMatch(/^No attack Operator from Cloud9 in 92 rounds: prioritize/);

    const few = econ(profile("grid:g2-esports:haven"));
    expect(few).toMatchObject({ tag: "ECON CALL", evidence: "4/114 atk rds" });
    expect(few.detail).toMatch(/^G2 Esports held an attack Operator in 4 of 114 rounds: prioritize/);

    const small = econ(withAttackOperator(profile("grid:g2-esports:haven"), 2, 12));
    expect(small).toMatchObject({ tag: "ECON CALL (LOW N)", evidence: "2/12 atk rds · low n" });
  });

  it("does not repeat a zone in the map control call or call opening utility an execute", () => {
    for (const plan of plansAgainstEveryTeam()) {
      const control = plan.attackCalls.find((c) => c.tag === "MAP CONTROL");
      const others: (string | undefined)[] = plan.attackCalls.filter((c) => c !== control).map((c) => c.targetZone);
      if (control) expect(others, plan.matchupTitle).not.toContain(control.targetZone);
      expect(plan.markdown).not.toContain("opposite lane");
      for (const call of plan.defenseCalls.filter((c) => c.tag === "STOP EXEC")) {
        expect(Number(/^T\+(\d+)s/.exec(call.timing ?? "")?.[1]), plan.matchupTitle).toBeGreaterThan(50);
      }
    }
  });

  it("does not send the attack into the area where the defenders start", () => {
    for (const plan of plansAgainstEveryTeam()) {
      const call = plan.attackCalls.find((c) => c.tag === "ANTI-STRAT");
      if (call?.targetZone) expect(isStartArea(call.targetZone), `${plan.matchupTitle}: ${call.title}`).toBe(false);
    }
  });

  it("marks the setup card on the map only when it is the setup the call describes", () => {
    for (const bundle of profiles) {
      const shift = computeStageShift(bundle, "defense", "all");
      const plan = buildMatchPrepPlan(profile("grid:cloud9:haven"), bundle);
      const call = plan.attackCalls.find((c) => c.tag === "ANTI-STRAT" && c.title.startsWith("Punish"));
      if (shift.status !== "compared" || !call?.targetPoint) continue;
      const near = shift.persistentSetups.some(
        (s) =>
          s.zone === call.targetZone &&
          Math.hypot(s.centroid.x - call.targetPoint!.x, s.centroid.y - call.targetPoint!.y) <= SETUP_CLUSTER_MAX_DIST
      );
      expect(near, bundle.entry.seriesId).toBe(true);
    }
  });
});

describe("peeks after the round timer", () => {
  it("calls them post-plant, and keeps the clock for everything before", () => {
    expect(describeClock(29)).toBe("1:11");
    expect(describeClock(99)).toBe("0:01");
    expect(describeClock(100)).toBe("post-plant");
    expect(describeClock(114)).toBe("post-plant");
    expect(clockPhrase("before", 29)).toBe("before 1:11");
    expect(clockPhrase("around", 114)).toBe("in post-plant");
    // The end of the time axis is still a clock.
    expect(formatRoundClock(100)).toBe("0:00");
  });

  it("never tells a coach to act at 0:00", () => {
    // Cloud9 on Lotus attack: the main position is peeked at T+114s.
    const lotus = profile("grid:cloud9:lotus");
    const { analysis } = briefing(lotus, { side: "attack" });
    const main = selectTakeawayAnchor(analysis.operatorProfile.anchors)!;
    expect(main.medianPeekSec).toBeGreaterThan(100);
    const pins = [findAutoCounterPin(main, lotus.blueprint, 0.068)];
    const { report, sim } = briefing(lotus, { side: "attack" }, pins);
    expect(sim.tacticalVerdict).toContain("post-plant");
    expect(report.markdown).toContain("post-plant (T+111s");
    for (const bundle of profiles) {
      for (const side of ["attack", "defense", "all"] as const) {
        expect(briefing(bundle, { side }).report.markdown).not.toContain("0:00");
      }
    }
  });
});

describe("counts of one", () => {
  it("uses the singular noun", () => {
    expect(countNoun(1, "duel")).toBe("1 duel");
    expect(countNoun(0, "duel")).toBe("0 duels");
    expect(countNoun(7, "Op duel")).toBe("7 Op duels");
  });

  it("writes no plural after 1 in any report", () => {
    for (const bundle of profiles) {
      for (const side of ["attack", "defense"] as const) {
        for (const economy of ["all", "force", "full_buy"] as const) {
          expect(briefing(bundle, { side, economy }).report.markdown).not.toMatch(
            /(?<![\d.,/T+-])1 (duels|rounds|casts|stages|Op duels|Operator duels)\b/
          );
        }
      }
    }
  });
});
