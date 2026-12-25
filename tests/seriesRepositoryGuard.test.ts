import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";
import { hasGridData, listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";

const ORIG_VERCEL = process.env.VERCEL;
const ORIG_DATA = process.env.SIGHTLINE_DATA_DIR;
const ORIG_AGG = process.env.SIGHTLINE_AGGREGATE_DIR;

afterEach(() => {
  if (ORIG_VERCEL === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = ORIG_VERCEL;
  if (ORIG_DATA === undefined) delete process.env.SIGHTLINE_DATA_DIR;
  else process.env.SIGHTLINE_DATA_DIR = ORIG_DATA;
  if (ORIG_AGG === undefined) delete process.env.SIGHTLINE_AGGREGATE_DIR;
  else process.env.SIGHTLINE_AGGREGATE_DIR = ORIG_AGG;
});

describe("seriesRepository Vercel license guard", () => {
  it("disables local .grid-cache source when VERCEL environment variable is set", () => {
    process.env.VERCEL = "1";
    process.env.SIGHTLINE_DATA_DIR = path.resolve(".grid-cache");
    process.env.SIGHTLINE_AGGREGATE_DIR = path.join(tmpdir(), "sightline-no-agg-test");

    expect(hasGridData()).toBe(false);
    const catalog = listSeriesCatalog();
    expect(catalog.every((c) => c.source !== "grid")).toBe(true);
    expect(loadSeriesBundle("grid:cloud9:haven")).toBeNull();
  });
});
