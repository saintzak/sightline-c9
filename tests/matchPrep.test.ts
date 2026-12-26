import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { buildMatchPrepPlan, findMatchupCandidates, matchDates, resolveLinkedMatchup } from "@/domain/engines/matchPrep";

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

    const plan = buildMatchPrepPlan(c9, g2, "https://sightline-c9.vercel.app/?p=grid:cloud9:haven&side=defense");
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
    expect(econCall?.tag).toBe("ECON CALL");
    expect(econCall?.detail).toContain("4 of 114 rounds");
    expect(plan.attackCalls.some((c) => c.detail.includes("Conditioning early fakes"))).toBe(false);
    expect(plan.attackCalls.every((c) => c.targetSeriesId === g2.entry.seriesId)).toBe(true);
    expect(plan.attackCalls[0]?.targetAnchorId).toBeTruthy();
    expect(plan.attackCalls[0]?.placeSmoke).toBe(true);
    expect(plan.defenseCalls.some((c) => c.placeSmoke)).toBe(false);
    expect(plan.defenseCalls[0]?.targetSeriesId).toBe(c9.entry.seriesId);
  });

  function loadPair() {
    process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-no-cache");
    process.env.SIGHTLINE_AGGREGATE_DIR = REAL_AGG_DIR;
    return {
      catalog: listSeriesCatalog(),
      c9: loadSeriesBundle("grid:cloud9:haven")!,
      g2: loadSeriesBundle("grid:g2-esports:haven")!,
    };
  }

  it("gives every call that can be shown a place on the map, and no target to one that cannot", () => {
    const { c9, g2 } = loadPair();
    for (const plan of [buildMatchPrepPlan(c9, g2), buildMatchPrepPlan(g2, c9)]) {
      for (const call of [...plan.attackCalls, ...plan.defenseCalls]) {
        if (call.tag.startsWith("ECON CALL")) {
          expect(call.targetSeriesId).toBeUndefined();
          continue;
        }
        expect(call.targetZone, call.title).toBeTruthy();
        expect(Boolean(call.targetAnchorId) || Boolean(call.targetPoint), call.title).toBe(true);
        if (!call.targetSetupId) continue;
        const bundle = call.targetSeriesId === c9.entry.seriesId ? c9 : g2;
        const cards = analyzeLoadedSeries(bundle, { ...DEFAULT_SCOUT_FILTER, side: call.targetSide! }).signatureSetups;
        expect(cards.find((s) => s.id === call.targetSetupId)?.zone).toBe(call.targetZone);
      }
    }
  });

  it("states both sources, their match dates and the day the plan was made", () => {
    const { c9, g2 } = loadPair();
    expect(matchDates(g2.entry)).toMatch(/^\d{4}-\d{2}-\d{2} to \d{4}-\d{2}-\d{2}$/);
    expect(matchDates({ ...g2.entry, gridSeriesRef: "upload", date: "2026-10-18" })).toBe("2026-10-18");
    const plan = buildMatchPrepPlan(c9, g2);
    expect(plan.sourceSummary).toBe(
      `Cloud9: GRID team aggregates, matches ${matchDates(c9.entry)} | G2 Esports: GRID team aggregates, matches ${matchDates(g2.entry)}`
    );
    for (const text of [plan.discordSummary, plan.markdown]) {
      expect(text).toContain(plan.sourceSummary);
      expect(text).toContain(plan.generatedAt.slice(0, 10));
    }
  });

  it("restores a linked matchup only when the board shows one of its two teams", () => {
    const { catalog } = loadPair();
    const [ours, theirs] = ["grid:flyquest-red:haven", "grid:g2-esports:haven"];
    expect(resolveLinkedMatchup(catalog, { shownId: ours, vsSeriesId: theirs })).toEqual({ ours, theirs });
    expect(resolveLinkedMatchup(catalog, { shownId: theirs, ourSeriesId: ours, vsSeriesId: theirs })).toEqual({ ours, theirs });
    for (const broken of [
      { shownId: ours },
      { shownId: ours, vsSeriesId: "grid:nobody:haven" },
      { shownId: ours, vsSeriesId: ours },
      { shownId: ours, vsSeriesId: "grid:cloud9:lotus" },
      { shownId: "grid:cloud9:haven", ourSeriesId: ours, vsSeriesId: theirs },
      { shownId: theirs, ourSeriesId: "grid:nobody:haven", vsSeriesId: theirs },
    ]) {
      expect(resolveLinkedMatchup(catalog, broken), JSON.stringify(broken)).toBeNull();
    }
  });
});
