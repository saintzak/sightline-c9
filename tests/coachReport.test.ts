import { describe, expect, it } from "vitest";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { DEFAULT_SCOUT_FILTER, runScoutAnalysis } from "@/domain/engines/scoutPipeline";
import {
  REPORT_THRESHOLDS,
  describeScope,
  generateCoachBriefing,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import type { CounterPin, ScoutFilter } from "@/domain/types";

const series = CURATED_SERIES_LIST[0]!;
const blueprint = getMapBlueprint(series.mapId);

function reportFor(filter: ScoutFilter, pins: CounterPin[] = [], source: "grid" | "aggregate" | "simulated" = "simulated") {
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

  it("labels real GRID results as real and aggregate builds as aggregates", () => {
    expect(reportFor(DEFAULT_SCOUT_FILTER, [], "grid").report.sourceNote).toMatch(/GRID/);
    expect(reportFor(DEFAULT_SCOUT_FILTER, [], "aggregate").report.sourceNote).toMatch(/aggregate/i);
  });

  it("puts a sample size next to every rate it reports", () => {
    const { report } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "all" });
    const bullets = report.sections.flatMap((s) => s.bullets);
    const rates = bullets.filter((b) => /\d+(\.\d+)?%/.test(b));
    expect(rates.length).toBeGreaterThan(0);
    for (const b of rates) expect(b, b).toMatch(/\d+\s*(\/\s*\d+\s*)?(rounds|duels|casts)\b/);
  });

  it("warns when the sample is small and flags low-n items", () => {
    const { report, analysis } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "defense", economy: "force" });
    expect(analysis.matchedRounds).toBeLessThan(REPORT_THRESHOLDS.smallSampleRounds);
    expect(report.warnings.some((w) => /small sample/i.test(w))).toBe(true);
    expect(report.markdown).toMatch(/Caution:/);
    const duelWarning = analysis.operatorProfile.totalDuels < REPORT_THRESHOLDS.lowDuels;
    expect(report.warnings.some((w) => /duel/i.test(w))).toBe(duelWarning);
  });

  it("does not quote a predictability index when there are no Operator duels", () => {
    const { report, analysis } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "attack", economy: "eco" });
    expect(analysis.operatorProfile.totalDuels).toBe(0);
    expect(report.markdown).not.toMatch(/predictability/i);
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
  });

  it("writes plain text without emoji", () => {
    const { report } = reportFor({ ...DEFAULT_SCOUT_FILTER, side: "defense", economy: "force" });
    expect(/\p{Extended_Pictographic}/u.test(report.markdown)).toBe(false);
  });
});
