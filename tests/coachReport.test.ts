import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { loadSeriesBundle } from "@/data/seriesRepository";
import { DEFAULT_SCOUT_FILTER, runScoutAnalysis } from "@/domain/engines/scoutPipeline";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import {
  REPORT_THRESHOLDS,
  describeScope,
  formatRoundClock,
  generateCoachBriefing,
  opponentAnchorAdvice,
  selectTakeawayAnchor,
  selfScoutAnchorAdvice,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import { findOptimalSmokePin } from "@/domain/engines/counterOptimizer";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import type { CounterPin, ScoutFilter } from "@/domain/types";

const ORIG_DATA = process.env.SIGHTLINE_DATA_DIR;
const ORIG_AGG = process.env.SIGHTLINE_AGGREGATE_DIR;
const REAL_AGG_DIR = path.resolve("src", "data", "aggregates");

afterEach(() => {
  if (ORIG_DATA === undefined) delete process.env.SIGHTLINE_DATA_DIR;
  else process.env.SIGHTLINE_DATA_DIR = ORIG_DATA;
  if (ORIG_AGG === undefined) delete process.env.SIGHTLINE_AGGREGATE_DIR;
  else process.env.SIGHTLINE_AGGREGATE_DIR = ORIG_AGG;
});

const series = CURATED_SERIES_LIST[0]!;
const blueprint = getMapBlueprint(series.mapId);

describe("self-scout anchor advice", () => {
  it("selects advice across the win-rate ranges and their boundaries", () => {
    expect(selfScoutAnchorAdvice("Player", 2, 6, 34)).toBe(
      "Player loses this angle (2 of 6): rotate off it or pair with support to trade."
    );
    expect(selfScoutAnchorAdvice("Player", 2, 6, 35)).toBe(
      "Player loses this angle (2 of 6): rotate off it or pair with support to trade."
    );
    expect(selfScoutAnchorAdvice("Player", 2, 6, 36)).toBe(
      "Coin-flip duel (2 of 6): vary timing or ask for utility before peeking."
    );
    expect(selfScoutAnchorAdvice("Player", 2, 6, 54)).toBe(
      "Coin-flip duel (2 of 6): vary timing or ask for utility before peeking."
    );
    expect(selfScoutAnchorAdvice("Player", 2, 6, 55)).toBe(
      "Keep anti-smoke support or an off-angle ready."
    );
    expect(selfScoutAnchorAdvice("Player", 2, 6, 56)).toBe(
      "Keep anti-smoke support or an off-angle ready."
    );
  });
});

describe("opponent anchor advice", () => {
  it("uses sample-gated wording across win-rate and duel-count boundaries", () => {
    expect(opponentAnchorAdvice("Player", "A Main", 2, 4, 50, 15)).toBe(
      "Contest A Main (Player) with utility before 1:25: early read (2 of 4, small sample)."
    );
    expect(opponentAnchorAdvice("Player", "A Main", 3, 4, 75, 15)).toBe(
      "Deny A Main (Player) before 1:25: early read (3 of 4, small sample)."
    );
    expect(opponentAnchorAdvice("Player", "A Main", 1, 4, 25, 15)).toBe(
      "Challenge A Main (Player): early read (1 of 4, small sample), apply pressure or trade it."
    );
    expect(opponentAnchorAdvice("Player", "A Main", 2, 6, 35, 15)).toBe(
      "Challenge A Main (Player): loses this angle (2 of 6), apply pressure or trade it."
    );
    expect(opponentAnchorAdvice("Player", "A Main", 2, 6, 36, 15)).toBe(
      "Contest A Main (Player) with utility before 1:25: even matchup (2 of 6)."
    );
    expect(opponentAnchorAdvice("Player", "A Main", 3, 6, 54, 15)).toBe(
      "Contest A Main (Player) with utility before 1:25: even matchup (3 of 6)."
    );
    expect(opponentAnchorAdvice("Player", "A Main", 4, 6, 55, 15)).toBe(
      "Deny A Main (Player) before 1:25: favorable hold (4 of 6, moderate sample)."
    );
    expect(opponentAnchorAdvice("Player", "A Main", 7, 12, 58.3, 15)).toBe(
      "Deny A Main (Player) before 1:25: strong hold (7 of 12)."
    );
  });
});

function reportFor(filter: ScoutFilter, pins: CounterPin[] = [], source: "grid" | "aggregate" | "imported" | "simulated" = "simulated") {
  const analysis = runScoutAnalysis(series, filter, pins, blueprint);
  const sim = simulateCounterStrats(analysis.operatorProfile.anchors, blueprint.wallSegments, pins);
  return {
    analysis,
    report: generateCoachBriefing(analysis, sim, {
      source,
      mapName: blueprint.name,
      scope: describeScope(filter, analysis),
    }),
  };
}

describe("coach scouting report", () => {
  it("states the scope, the sample and the data source up front", () => {
    const { report, analysis } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "defense" });
    expect(report.scope).toBe(`Defense side · all economies · ${analysis.matchedRounds} of ${analysis.totalRounds} rounds`);
    expect(report.headline).toContain(blueprint.name);
    expect(report.sourceNote).toMatch(/simulated/i);
    expect(report.markdown).toContain(report.scope);
    expect(report.markdown).toContain(report.sourceNote);
  });

  it("labels real GRID results as real, aggregate builds as aggregates, and imported uploads as unverified", () => {
    expect(reportFor(DEFAULT_SCOUT_FILTER, [], "grid").report.sourceNote).toMatch(/GRID/);
    expect(reportFor(DEFAULT_SCOUT_FILTER, [], "aggregate").report.sourceNote).toMatch(/aggregate/i);
    const importedNote = reportFor(DEFAULT_SCOUT_FILTER, [], "imported").report.sourceNote;
    expect(importedNote).toMatch(/IMPORTED/);
    expect(importedNote).toMatch(/unverified/i);
  });

  it("puts a sample size next to every rate it reports", () => {
    const { report } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "all" });
    const bullets = [
      ...report.keyTakeaways,
      ...report.sections.flatMap((s) => s.bullets),
    ];
    const rates = bullets.filter((b) => /\d+(\.\d+)?%/.test(b));
    expect(rates.length).toBeGreaterThan(0);
    for (const b of rates) expect(b, b).toMatch(/\d+\s*(\/\s*\d+\s*)?(rounds|duels|casts)\b/);
  });

  it("produces 1 to 3 plain-English key takeaways and supports self-scout framing", () => {
    const { report } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "defense" });
    expect(report.keyTakeaways.length).toBeGreaterThanOrEqual(1);
    expect(report.keyTakeaways.length).toBeLessThanOrEqual(3);
    for (const item of report.keyTakeaways) {
      expect(item).not.toMatch(/KDE|DBSCAN|raycast/i);
    }

    const analysis = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "defense" }, [], blueprint);
    const sim = simulateCounterStrats(analysis.operatorProfile.anchors, blueprint.wallSegments, []);
    const selfReport = generateCoachBriefing(analysis, sim, {
      source: "aggregate",
      mapName: blueprint.name,
      scope: describeScope({ ...DEFAULT_SCOUT_FILTER, side: "defense" }, analysis),
      focus: "cloud9",
    });
    expect(selfReport.summary).toMatch(/self-scout/i);
    const counterSection = selfReport.sections[2]?.bullets.join(" ") ?? "";
    expect(counterSection).not.toMatch(/Bait or delay/i);
  });

  it("warns when the sample is small and flags low-n items", () => {
    const { report, analysis } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "defense", economy: "force" });
    expect(analysis.matchedRounds).toBeLessThan(REPORT_THRESHOLDS.smallSampleRounds);
    expect(report.warnings.some((w) => /small sample/i.test(w))).toBe(true);
    expect(report.markdown).toMatch(/Caution:/);
    const duelWarning = analysis.operatorProfile.totalDuels < REPORT_THRESHOLDS.lowDuels;
    expect(report.warnings.some((w) => /duel/i.test(w))).toBe(duelWarning);
  });

  it("does not quote a position concentration score when there are no Operator duels", () => {
    const { report, analysis } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "attack", economy: "eco" });
    expect(analysis.operatorProfile.totalDuels).toBe(0);
    expect(report.markdown).not.toMatch(/position concentration|predictability/i);
  });

  it("uses one definition per counter metric in the report", () => {
    const anchor = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "all" }, [], blueprint).operatorProfile.anchors[0]!;
    const rad = (anchor.aimAngleDeg * Math.PI) / 180;
    const pin: CounterPin = {
      id: "s",
      kind: "smoke",
      x: anchor.anchor.x + Math.cos(rad) * 0.05,
      y: anchor.anchor.y + Math.sin(rad) * 0.05,
      radius: 0.068,
      deployTimeSec: 5,
    };
    const { report } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "all" }, [pin]);
    expect(report.markdown).toMatch(/Op corridors smoked: \d+(\.\d+)?% \(smoke only, weighted by \d+ duels\)/);
    expect(report.markdown).not.toMatch(/sightline mitigation|corridor occluded/i);
    expect(report.markdown).not.toContain("Projected Op duel win rate");
    expect(report.markdown).not.toContain("model estimate");
  });

  it("writes plain text without emoji", () => {
    const { report } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "defense", economy: "force" });
    expect(/\p{Extended_Pictographic}/u.test(report.markdown)).toBe(false);
  });

  it("selects 5+ duel anchors by expected impact and avoids quoting 100% or 0% from under 5 duels", () => {
    const { analysis } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "defense" });
    const baseAnchor = analysis.operatorProfile.anchors[0]!;
    const makeAnchor = (zone: string, duelCount: number, firstKillWinPct: number) => ({
      ...baseAnchor,
      id: zone.toLowerCase(),
      zone,
      duelCount,
      firstKillWinPct,
    });

    const fivePlusAnalysis = {
      ...analysis,
      operatorProfile: {
        ...analysis.operatorProfile,
        totalDuels: 20,
        anchors: [
          makeAnchor("LOW SPIKE", 3, 100),
          makeAnchor("LOW ZERO", 2, 0),
          makeAnchor("MID MAIN", 7, 42.9),
        ],
      },
    };
    const fivePlusSim = simulateCounterStrats(fivePlusAnalysis.operatorProfile.anchors, blueprint.wallSegments, []);
    const fivePlusReport = generateCoachBriefing(fivePlusAnalysis, fivePlusSim, {
      source: "aggregate",
      mapName: blueprint.name,
      scope: describeScope({ ...DEFAULT_SCOUT_FILTER, side: "defense" }, fivePlusAnalysis),
    });
    expect(fivePlusReport.keyTakeaways[0]).toContain("MID MAIN");
    expect(fivePlusReport.keyTakeaways[0]).toMatch(
      new RegExp(`Contest MID MAIN \\(${baseAnchor.primaryPlayer}\\) with utility before .+: even matchup \\(3 of 7\\)\\. \\(7 of 20 Op duels\\)`)
    );
    expect(selectTakeawayAnchor(fivePlusAnalysis.operatorProfile.anchors)?.zone).toBe("MID MAIN");

    const lowOnlyAnalysis = {
      ...analysis,
      operatorProfile: {
        ...analysis.operatorProfile,
        totalDuels: 12,
        anchors: [makeAnchor("SMALL C", 3, 100), makeAnchor("SMALL B", 2, 0)],
      },
    };
    const lowOnlySim = simulateCounterStrats(lowOnlyAnalysis.operatorProfile.anchors, blueprint.wallSegments, []);
    const lowOnlyReport = generateCoachBriefing(lowOnlyAnalysis, lowOnlySim, {
      source: "aggregate",
      mapName: blueprint.name,
      scope: describeScope({ ...DEFAULT_SCOUT_FILTER, side: "defense" }, lowOnlyAnalysis),
    });
    expect(lowOnlyReport.keyTakeaways[0]).toContain("SMALL C");
    expect(lowOnlyReport.keyTakeaways[0]).toMatch(/early read \(3 of 3, small sample\)\. \(3 of 12 Op duels\)/);
    for (const item of lowOnlyReport.keyTakeaways) {
      expect(item).not.toMatch(/(?:^|\s|\()(?:100|0)%/);
    }
  });

  it("uses real committed Cloud9 and G2 Haven aggregates without low-n 100% headlines", () => {
    process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-no-cache");
    process.env.SIGHTLINE_AGGREGATE_DIR = REAL_AGG_DIR;

    const c9 = loadSeriesBundle("grid:cloud9:haven");
    expect(c9?.kind).toBe("snapshot");
    if (c9) {
      const analysis = analyzeLoadedSeries(c9, { ...DEFAULT_SCOUT_FILTER, side: "defense" });
      const sim = simulateCounterStrats(analysis.operatorProfile.anchors, c9.blueprint.wallSegments, []);
      const report = generateCoachBriefing(analysis, sim, {
        source: "aggregate",
        mapName: c9.blueprint.name,
        scope: describeScope({ ...DEFAULT_SCOUT_FILTER, side: "defense" }, analysis),
        focus: c9.entry.focus,
      });
      expect(report.keyTakeaways[0]).toContain("A SITE");
      expect(report.keyTakeaways[0]).toContain("won 4 of 10 Op duels there (10 of 34 Op duels)");
      expect(report.keyTakeaways[0]).toContain("Coin-flip duel (4 of 10): vary timing or ask for utility before peeking.");
      for (const item of report.keyTakeaways) {
        expect(item).not.toMatch(/(?:^|\s|\()(?:100|0)%/);
      }
    }

    const g2 = loadSeriesBundle("grid:g2-esports:haven");
    expect(g2?.kind).toBe("snapshot");
    if (g2) {
      const analysis = analyzeLoadedSeries(g2, { ...DEFAULT_SCOUT_FILTER, side: "defense" });
      const sim = simulateCounterStrats(analysis.operatorProfile.anchors, g2.blueprint.wallSegments, []);
      const report = generateCoachBriefing(analysis, sim, {
        source: "aggregate",
        mapName: g2.blueprint.name,
        scope: describeScope({ ...DEFAULT_SCOUT_FILTER, side: "defense" }, analysis),
        focus: g2.entry.focus,
      });
      expect(report.keyTakeaways[0]).toContain("A SITE");
      expect(report.keyTakeaways[0]).toMatch(
        /Deny A SITE \(.+\) before .+: strong hold \(7 of 12\)\. \(12 of 48 Op duels\)/
      );
      for (const item of report.keyTakeaways) {
        expect(item).not.toMatch(/(?:^|\s|\()(?:100|0)%/);
      }
    }

    const fq = loadSeriesBundle("grid:flyquest-red:haven");
    expect(fq?.kind).toBe("snapshot");
    if (fq) {
      const analysis = analyzeLoadedSeries(fq, { ...DEFAULT_SCOUT_FILTER, side: "defense" });
      const topAnchor = selectTakeawayAnchor(analysis.operatorProfile.anchors)!;
      const pin = findOptimalSmokePin(topAnchor, fq.blueprint, 0.068, undefined, "crossing");
      const sim = simulateCounterStrats(analysis.operatorProfile.anchors, fq.blueprint.wallSegments, [pin]);
      const report = generateCoachBriefing(analysis, sim, {
        source: "aggregate",
        mapName: fq.blueprint.name,
        scope: describeScope({ ...DEFAULT_SCOUT_FILTER, side: "defense" }, analysis),
        focus: fq.entry.focus,
      });
      const deploySec = sim.anchorImpacts[0]!.recommendedDeploySec;
      expect(deploySec).not.toBeNull();
      const expectedClock = formatRoundClock(deploySec!);
      expect(expectedClock).toBe("1:25");
      expect(report.keyTakeaways[0]).toContain(`before ${expectedClock}`);
      expect(report.keyTakeaways[2]).toContain("Op-in-hand rate");
    }
  });
});
