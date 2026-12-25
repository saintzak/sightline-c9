import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasGridData, listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";

const COMMITTED = path.resolve("src", "data", "aggregates");
const JUDGING_ENDS = Date.parse("2027-02-03T15:00:00-08:00");
let dir: string;
let log: ReturnType<typeof vi.spyOn>;

/** A stand-in for `.grid-cache`: only the catalog matters for deciding what may be served. */
function writeCatalog(target: string, seriesId: string, file = "p.json"): void {
  mkdirSync(path.join(target, "profiles"), { recursive: true });
  writeFileSync(
    path.join(target, "catalog.json"),
    JSON.stringify({ profiles: [{ seriesId, file, teamName: "Team A", focus: "opponent", mapId: "haven", rounds: 50 }] })
  );
}

const sources = () => new Set(listSeriesCatalog().map((e) => e.source));

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "sightline-guard-"));
  log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("SIGHTLINE_SERVE_LOCAL_GRID", undefined);
  vi.stubEnv("SIGHTLINE_GRID_LICENSE_END", undefined);
  vi.stubEnv("SIGHTLINE_DATA_DIR", dir);
  vi.stubEnv("SIGHTLINE_AGGREGATE_DIR", path.join(dir, "no-aggregates"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe("raw GRID replay profiles", () => {
  it("are available in development", () => {
    writeCatalog(dir, "grid:a:haven");
    expect(hasGridData()).toBe(true);
  });

  it("stay hidden on a production server unless asked for", () => {
    writeCatalog(dir, "grid:a:haven");
    vi.stubEnv("NODE_ENV", "production");
    expect(sources()).toEqual(new Set(["simulated"]));
    expect(loadSeriesBundle("grid:a:haven")).toBeNull();
    vi.stubEnv("SIGHTLINE_SERVE_LOCAL_GRID", "1");
    expect(hasGridData()).toBe(true);
  });

  it("are never served on Vercel, even when asked for", () => {
    writeCatalog(dir, "grid:a:haven");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("SIGHTLINE_SERVE_LOCAL_GRID", "1");
    expect(hasGridData()).toBe(false);
    expect(sources()).toEqual(new Set(["simulated"]));
  });
});

describe("GRID license end on the hosted demo", () => {
  const at = (ms: number) => vi.useFakeTimers({ now: ms, toFake: ["Date"] });

  beforeEach(() => {
    vi.stubEnv("SIGHTLINE_DATA_DIR", path.join(dir, "none"));
    vi.stubEnv("SIGHTLINE_AGGREGATE_DIR", COMMITTED);
    vi.stubEnv("VERCEL", "1");
  });

  it("shows aggregates until judging ends, then simulated profiles only", () => {
    at(JUDGING_ENDS - 1);
    expect(sources()).toEqual(new Set(["aggregate", "simulated"]));
    expect(loadSeriesBundle("grid:cloud9:haven")?.kind).toBe("snapshot");
    at(JUDGING_ENDS);
    expect(sources()).toEqual(new Set(["simulated"]));
    expect(loadSeriesBundle("grid:cloud9:haven")).toBeNull();
  });

  it("can be moved by configuration", () => {
    at(JUDGING_ENDS + 1000);
    vi.stubEnv("SIGHTLINE_GRID_LICENSE_END", "2027-03-01T00:00:00Z");
    expect(sources().has("aggregate")).toBe(true);
    at(JUDGING_ENDS - 1000);
    vi.stubEnv("SIGHTLINE_GRID_LICENSE_END", "2027-01-01T00:00:00+07:00");
    expect(sources().has("aggregate")).toBe(false);
  });

  it.each(["now", "3 Feb 2027 3pm", "2027-02-30T00:00:00Z", "2027-03-01", "2027-03-01T00:00:00"])(
    "hides the data and says so when the configured end is %j",
    (value) => {
      at(JUDGING_ENDS - 1000);
      vi.stubEnv("SIGHTLINE_GRID_LICENSE_END", value);
      expect(sources()).toEqual(new Set(["simulated"]));
    }
  );

  it("treats an empty setting as not configured", () => {
    at(JUDGING_ENDS - 1000);
    vi.stubEnv("SIGHTLINE_GRID_LICENSE_END", "");
    expect(sources().has("aggregate")).toBe(true);
  });
});

describe("data problems", () => {
  it("are logged once, without paths, and do not break the catalog", () => {
    writeCatalog(dir, "grid:broken:haven");
    writeFileSync(path.join(dir, "profiles", "p.json"), "{");
    expect(loadSeriesBundle("grid:broken:haven")).toBeNull();
    expect(loadSeriesBundle("grid:broken:haven")).toBeNull();
    const lines = log.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(lines.filter((l: string) => l.includes("grid profile grid:broken:haven"))).toHaveLength(1);
    expect(lines.join("\n")).not.toContain(dir);
  });
});
