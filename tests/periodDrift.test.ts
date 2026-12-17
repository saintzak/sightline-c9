import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSeriesBundle } from "@/data/seriesRepository";
import {
  computeStageShift,
  isNotableProportionDelta,
  orderEventsChronologically,
} from "@/domain/engines/periodDrift";

const ORIG_DATA = process.env.SIGHTLINE_DATA_DIR;
const ORIG_AGG = process.env.SIGHTLINE_AGGREGATE_DIR;
const REAL_AGG_DIR = path.resolve("src", "data", "aggregates");

beforeEach(() => {
  process.env.SIGHTLINE_DATA_DIR = path.join(tmpdir(), "sightline-no-cache");
  process.env.SIGHTLINE_AGGREGATE_DIR = REAL_AGG_DIR;
});

afterEach(() => {
  if (ORIG_DATA === undefined) delete process.env.SIGHTLINE_DATA_DIR;
  else process.env.SIGHTLINE_DATA_DIR = ORIG_DATA;
  if (ORIG_AGG === undefined) delete process.env.SIGHTLINE_AGGREGATE_DIR;
  else process.env.SIGHTLINE_AGGREGATE_DIR = ORIG_AGG;
});

describe("stage-to-stage habit stability engine", () => {
  it("orders tournament stages chronologically via tournament metadata rather than round count", () => {
    const g2 = loadSeriesBundle("grid:g2-esports:haven");
    expect(g2?.kind).toBe("snapshot");
    if (g2?.kind !== "snapshot") return;

    const ordered = orderEventsChronologically(
      g2.profile.events ?? [],
      g2.entry.tournament
    );
    expect(ordered.map((e) => e.name)).toEqual([
      "VCT Americas - Kickoff 2025",
      "VCT Americas - Stage 1 2025",
      "VALORANT Masters - Masters Toronto",
      "VCT Americas - Stage 2 2025",
    ]);
  });

  it("returns single-stage status cleanly for single-event profiles", () => {
    const c9gc = loadSeriesBundle("grid:cloud9-gc:lotus")!;
    const shift = computeStageShift(c9gc, "defense");
    expect(shift.status).toBe("single-stage");
  });

  it("gates small-sample deltas instead of calling Cloud9 Haven Op buy change notable", () => {
    const c9Haven = loadSeriesBundle("grid:cloud9:haven")!;
    const shift = computeStageShift(c9Haven, "defense");
    expect(shift.status).toBe("compared");
    if (shift.status !== "compared") return;

    expect(shift.opBuyRate.notable).toBe(false);
    expect(shift.opBuyRate.status).toBe("low-sample");

    const direct = isNotableProportionDelta(4, 17, 26, 63, 20);
    expect(direct.notable).toBe(false);
    expect(direct.lowSample).toBe(true);

    expect(shift.summaryBullets.join(" ")).not.toMatch(/\bdropped\b/i);
  });

  it("detects notable Op buy shift on multi-stage FlyQuest Red Haven", () => {
    const fly = loadSeriesBundle("grid:flyquest-red:haven")!;
    const shift = computeStageShift(fly, "defense");
    expect(shift.status).toBe("compared");
    if (shift.status !== "compared") return;

    expect(shift.fromEvent).toBe("Game Changers NA - Split 2 2025");
    expect(shift.toEvent).toBe("Game Changers NA - Split 1 2026");
    expect(shift.opBuyRate.notable).toBe(true);
    expect(shift.opBuyRate.status).toBe("notable");
    expect(shift.persistentSetups.length).toBeGreaterThanOrEqual(1);
  });
});
