import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { FEATURED_PROFILES, pickDefaultSeriesId } from "@/domain/featuredProfiles";

const ORIG_DATA = process.env.SIGHTLINE_DATA_DIR;
const ORIG_AGG = process.env.SIGHTLINE_AGGREGATE_DIR;
const REAL_AGG_DIR = path.resolve("src", "data", "aggregates");

afterEach(() => {
  if (ORIG_DATA === undefined) delete process.env.SIGHTLINE_DATA_DIR;
  else process.env.SIGHTLINE_DATA_DIR = ORIG_DATA;
  if (ORIG_AGG === undefined) delete process.env.SIGHTLINE_AGGREGATE_DIR;
  else process.env.SIGHTLINE_AGGREGATE_DIR = ORIG_AGG;
});

describe("featured profiles and default landing selection", () => {
  it("resolves every featured preset in the committed aggregate catalog with active Op anchors", () => {
    process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-no-cache");
    process.env.SIGHTLINE_AGGREGATE_DIR = REAL_AGG_DIR;
    const catalog = listSeriesCatalog();
    const byId = new Map(catalog.map((e) => [e.seriesId, e]));

    for (const preset of FEATURED_PROFILES) {
      expect(byId.has(preset.seriesId), `Missing ${preset.seriesId}`).toBe(true);
    }

    expect(pickDefaultSeriesId(catalog)).toBe("grid:cloud9:haven");

    const c9Haven = loadSeriesBundle("grid:cloud9:haven");
    expect(c9Haven?.kind).toBe("snapshot");
    if (c9Haven?.kind === "snapshot") {
      const defAll = c9Haven.profile.snapshots["defense|all"];
      expect(defAll?.operatorProfile.anchors.length ?? 0).toBeGreaterThanOrEqual(1);
    }

    for (const multiId of ["grid:g2-esports:haven", "grid:flyquest-red:haven"]) {
      const b = loadSeriesBundle(multiId);
      expect(b?.kind).toBe("snapshot");
      if (b?.kind === "snapshot") {
        expect(b.profile.events?.length ?? 0).toBeGreaterThanOrEqual(2);
      }
    }

    for (const id of ["grid:cloud9:haven", "grid:g2-esports:haven", "grid:flyquest-red:haven"]) {
      const b = loadSeriesBundle(id)!;
      const res = analyzeLoadedSeries(b, { ...DEFAULT_SCOUT_FILTER, side: "defense" });
      const labels = res.signatureSetups.map((s) => s.label);
      expect(new Set(labels).size, `${id}: duplicate setup labels`).toBe(labels.length);
    }
  });

  it("falls back to simulated catalog entry when aggregate and GRID dirs are absent", () => {
    process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-no-cache");
    process.env.SIGHTLINE_AGGREGATE_DIR = path.join(tmpdir(), "sightline-no-agg");
    const catalog = listSeriesCatalog();
    const defaultId = pickDefaultSeriesId(catalog);
    expect(defaultId).toMatch(/^sim-/);
  });
});
