import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postImport } from "@/app/api/grid/import/route";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { buildMatchPrepPlan, findMatchupCandidates } from "@/domain/engines/matchPrep";
import { computeStageShift } from "@/domain/engines/periodDrift";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import {
  groupCatalogBySource,
  type LoadedSeries,
  type SeriesCatalogEntry,
  type SeriesSource,
} from "@/domain/seriesSources";
import type { TacticalMapBlueprint } from "@/domain/types";

beforeEach(() => {
  vi.stubEnv("SIGHTLINE_DATA_DIR", path.join(tmpdir(), "sightline-no-cache"));
  vi.stubEnv("SIGHTLINE_AGGREGATE_DIR", path.resolve("src", "data", "aggregates"));
});
afterEach(() => vi.unstubAllEnvs());

function importMap(mapId: string): Promise<Response> {
  const line = { eventType: "round_meta", teamName: "My Scrim", mapId, roundNumber: 1, side: "defense", economy: "full_buy", teamCredits: 22000, won: true, operatorBought: false };
  return postImport(
    new Request("http://localhost/api/grid/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ format: "jsonl", payload: JSON.stringify(line) }),
    })
  );
}

function entryFrom(source: SeriesSource, focus: SeriesCatalogEntry["focus"], seriesId = `${source}-${focus}`): SeriesCatalogEntry {
  return {
    seriesId, source, focus, teamName: "T", opponentName: "O", mapId: "haven", mapName: "Haven", circuit: "VCT",
    tournament: "X", gridSeriesRef: "ref", patch: "1", date: "2025-01-01", rounds: 20,
  };
}

describe("imported map", () => {
  it.each(["ascent", "haven", "split", "bind", "lotus", "abyss", "breeze", "corrode", "fracture", "icebox", "pearl", "summit", "sunset"])(
    "%s comes back with its own floor plan",
    async (mapId) => {
      const res = await importMap(mapId);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { blueprint: TacticalMapBlueprint };
      expect(body.blueprint.id).toBe(mapId);
      expect(body.blueprint.wallSegments.length).toBeGreaterThan(0);
    }
  );

  it("refuses a learned map once the GRID license has ended, and keeps the hand-drawn ones", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("SIGHTLINE_GRID_LICENSE_END", "2020-01-01T00:00:00Z");
    const refused = await importMap("abyss");
    expect(refused.status).toBe(400);
    expect(JSON.stringify(await refused.json())).toContain("abyss");
    expect((await importMap("ascent")).status).toBe(200);
  });

  it("never swaps in another map's schematic", () => {
    expect(() => getMapBlueprint("abyss")).toThrow(/abyss/);
  });
});

describe("profile selector groups", () => {
  it("puts every source in exactly one group", () => {
    const entries = [
      entryFrom("grid", "cloud9"), entryFrom("grid", "opponent"),
      entryFrom("aggregate", "cloud9"), entryFrom("aggregate", "opponent"),
      entryFrom("imported", "demo"), entryFrom("simulated", "demo"),
    ];
    const listed = groupCatalogBySource(entries).flatMap((g) => g.entries.map((e) => e.seriesId));
    expect([...listed].sort()).toEqual(entries.map((e) => e.seriesId).sort());
  });
});

describe("match prep sources", () => {
  it("never pairs a simulated team with a real one", () => {
    const catalog = listSeriesCatalog();
    for (const entry of catalog.filter((e) => e.source === "simulated")) {
      expect(findMatchupCandidates(catalog, entry).every((c) => c.source === "simulated")).toBe(true);
    }
  });

  it("names the source of both teams in the Discord text and the Markdown", () => {
    const real = loadSeriesBundle("grid:g2-esports:haven")!;
    const own = loadSeriesBundle("grid:cloud9:haven")!;
    const imported = { ...own, entry: { ...own.entry, source: "imported", teamName: "My Scrim" } } as LoadedSeries;
    const plan = buildMatchPrepPlan(imported, real);
    for (const text of [plan.discordSummary, plan.markdown]) {
      expect(text).toContain("My Scrim: IMPORTED");
      expect(text).toContain("G2 Esports: GRID team aggregates");
    }
  });

  it("prints the number of calls it really made", () => {
    const plan = buildMatchPrepPlan(loadSeriesBundle("grid:cloud9:lotus")!, loadSeriesBundle("grid:sentinels:lotus")!);
    expect(plan.attackCalls.length + plan.defenseCalls.length).toBeLessThan(6);
    expect(plan.discordSummary).toContain(`Attack Plan (${plan.attackCalls.length} calls)`);
    expect(plan.discordSummary).toContain(`Defense Plan (${plan.defenseCalls.length} calls)`);
  });
});

describe("stage shift wording", () => {
  it("does not call a habit unseen when it only left the top setups", () => {
    const shift = computeStageShift(loadSeriesBundle("grid:cloud9:haven")!, "defense");
    expect(shift.status).toBe("compared");
    if (shift.status !== "compared") return;
    // The later stage only publishes its top setups, so a missing one has an unknown count, not a low one.
    expect(shift.absentSetups.length).toBeGreaterThan(0);
    const text = shift.summaryBullets.join(" ");
    expect(text).toContain("is not among the top setups in");
    expect(text).not.toMatch(/not seen|under \d+ times/i);
  });
});
