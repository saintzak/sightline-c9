import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { buildMatchPrepPlan, findMatchupCandidates } from "@/domain/engines/matchPrep";

const ORIG_DATA = process.env.SIGHTLINE_DATA_DIR;
const ORIG_AGG = process.env.SIGHTLINE_AGGREGATE_DIR;
const REAL_AGG_DIR = path.resolve("src", "data", "aggregates");

afterEach(() => {
  if (ORIG_DATA === undefined) delete process.env.SIGHTLINE_DATA_DIR;
  else process.env.SIGHTLINE_DATA_DIR = ORIG_DATA;
  if (ORIG_AGG === undefined) delete process.env.SIGHTLINE_AGGREGATE_DIR;
  else process.env.SIGHTLINE_AGGREGATE_DIR = ORIG_AGG;
});

describe("match prep game plan", () => {
  it("finds same-map opponent candidates and builds a 3+3 Discord-ready game plan", () => {
    process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-no-cache");
    process.env.SIGHTLINE_AGGREGATE_DIR = REAL_AGG_DIR;

    const catalog = listSeriesCatalog();
    const c9 = loadSeriesBundle("grid:cloud9:haven");
    const g2 = loadSeriesBundle("grid:g2-esports:haven");
    expect(c9).not.toBeNull();
    expect(g2).not.toBeNull();
    if (!c9 || !g2) return;

    const candidates = findMatchupCandidates(catalog, c9.entry);
    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates.every((c) => c.mapId === "haven" && c.seriesId !== c9.entry.seriesId)).toBe(true);

    const g2Candidates = findMatchupCandidates(catalog, g2.entry);
    expect(g2Candidates[0]?.focus).toBe("cloud9");

    const plan = buildMatchPrepPlan(c9, g2, [], "https://sightline-c9.vercel.app/?p=grid:cloud9:haven&side=defense");
    expect(plan.matchupTitle).toBe("Match Prep: Cloud9 vs G2 Esports on Haven");
    expect(plan.attackCalls.length).toBeGreaterThanOrEqual(2);
    expect(plan.attackCalls.length).toBeLessThanOrEqual(3);
    expect(plan.defenseCalls.length).toBeGreaterThanOrEqual(2);
    expect(plan.defenseCalls.length).toBeLessThanOrEqual(3);
    expect(plan.discordSummary.length).toBeLessThanOrEqual(1800);
    expect(plan.discordSummary).toContain("Attack Plan");
    expect(plan.discordSummary).toContain("Defense Plan");
    expect(plan.discordSummary).toContain("Board link:");
    expect(/\p{Extended_Pictographic}/u.test(plan.discordSummary)).toBe(false);
    expect(plan.markdown).toContain("## Attack Plan");
    expect(plan.markdown).toContain("## Defense Plan");
    expect(plan.defenseCalls.some((c) => /spawn/i.test(c.title))).toBe(false);
    const econCall = plan.defenseCalls.find((c) => c.tag.startsWith("ECON CALL"));
    expect(econCall?.tag).toBe("ECON CALL (LOW N)");
    expect(econCall?.detail).toContain("4/114 rds");
    expect(plan.attackCalls.some((c) => c.detail.includes("Conditioning early fakes"))).toBe(false);
    expect(plan.attackCalls.every((c) => c.targetSeriesId === g2.entry.seriesId)).toBe(true);
    expect(plan.attackCalls[0]?.targetAnchorId).toBeTruthy();
    expect(plan.attackCalls[0]?.placeSmoke).toBe(true);
    expect(plan.defenseCalls.some((c) => c.placeSmoke)).toBe(false);
    expect(plan.defenseCalls[0]?.targetSeriesId).toBe(c9.entry.seriesId);
  });
});
