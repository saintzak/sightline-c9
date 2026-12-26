import { describe, expect, it } from "vitest";
import {
  buildShareUrlSearch,
  decodePinsParam,
  encodePinsParam,
  parseInitialWorkbenchParams,
} from "@/domain/urlState";
import type { CounterPin } from "@/domain/types";

describe("shareable workbench URL state", () => {
  const samplePins: CounterPin[] = [
    { id: "a", kind: "smoke", x: 0.824, y: 0.442, radius: 0.068, deployTimeSec: 15 },
    { id: "b", kind: "flash", x: 0.71, y: 0.38, radius: 0.045, deployTimeSec: 12 },
    { id: "c", kind: "recon", x: 0.5, y: 0.5, radius: 0.082, deployTimeSec: 8 },
  ];

  it("round-trips pins cleanly with standard radii and clamped values", () => {
    const encoded = encodePinsParam(samplePins);
    expect(encoded).toBe("s:0.824,0.442,15;f:0.710,0.380,12;r:0.500,0.500,8");

    const decoded = decodePinsParam(encoded);
    expect(decoded).toHaveLength(3);
    expect(decoded[0]).toEqual({
      id: "url-pin-1",
      kind: "smoke",
      x: 0.824,
      y: 0.442,
      radius: 0.068,
      deployTimeSec: 15,
    });
    expect(decoded[1]?.kind).toBe("flash");
    expect(decoded[1]?.radius).toBe(0.045);
    expect(decoded[2]?.kind).toBe("recon");
    expect(decoded[2]?.radius).toBe(0.082);
  });

  it("drops malformed pin tokens and clamps out-of-range numbers", () => {
    const parsed = decodePinsParam("bad;x:0.1,0.2,5;s:1.4,-0.2,150;f:0.2,abc,3");
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ kind: "smoke", x: 1, y: 0, deployTimeSec: 100 });
    expect(decodePinsParam(undefined)).toEqual([]);
    expect(decodePinsParam("   ")).toEqual([]);
  });

  it("builds compact share query strings and omits defaults", () => {
    const minimal = buildShareUrlSearch({
      seriesId: "grid:cloud9:haven",
      side: "defense",
      economy: "all",
      event: "all",
      tab: "utility",
      pins: [],
    });
    expect(minimal).toBe("p=grid%3Acloud9%3Ahaven&side=defense");

    const full = buildShareUrlSearch({
      seriesId: "grid:cloud9:haven",
      side: "defense",
      economy: "full_buy",
      event: "VCT Americas - Stage 1",
      tab: "counter",
      pins: samplePins.slice(0, 1),
      vsSeriesId: "grid:g2-esports:haven",
    });
    expect(full).toContain("eco=full_buy");
    expect(full).toContain("tab=counter");
    expect(full).toContain("pins=s%3A0.824%2C0.442%2C15");
    expect(full).toContain("vs=grid%3Ag2-esports%3Ahaven");
  });

  it("validates query params and falls back cleanly on invalid values", () => {
    const parsed = parseInitialWorkbenchParams({
      p: "grid:cloud9:haven",
      side: "invalid",
      eco: "full_buy",
      event: "all",
      tab: "shift",
      pins: "s:0.4,0.5,11",
      vs: "grid:g2-esports:haven",
    });
    expect(parsed.seriesId).toBe("grid:cloud9:haven");
    expect(parsed.side).toBeUndefined();
    expect(parsed.economy).toBe("full_buy");
    expect(parsed.event).toBeUndefined();
    expect(parsed.tab).toBe("shift");
    expect(parsed.pins).toHaveLength(1);
    expect(parsed.vsSeriesId).toBe("grid:g2-esports:haven");
  });

  it("round-trips the game plan view, and names our team only when the board shows the opponent", () => {
    const base = { side: "defense", economy: "all", tab: "utility", pins: [], vsSeriesId: "grid:g2-esports:haven" } as const;
    const plan = buildShareUrlSearch({
      ...base,
      pins: [],
      seriesId: "grid:cloud9:haven",
      ourSeriesId: "grid:cloud9:haven",
      view: "prep",
    });
    expect(plan).toBe("p=grid%3Acloud9%3Ahaven&side=defense&vs=grid%3Ag2-esports%3Ahaven&view=prep");
    expect(parseInitialWorkbenchParams(Object.fromEntries(new URLSearchParams(plan)))).toMatchObject({
      vsSeriesId: "grid:g2-esports:haven",
      ourSeriesId: undefined,
      view: "prep",
    });

    const board = buildShareUrlSearch({
      ...base,
      pins: [],
      seriesId: "grid:g2-esports:haven",
      ourSeriesId: "grid:cloud9:haven",
    });
    expect(board).toContain("us=grid%3Acloud9%3Ahaven");
    expect(board).not.toContain("view=");
  });

  it("writes no view without an opponent and ignores unknown views", () => {
    const search = buildShareUrlSearch({
      seriesId: "grid:cloud9:haven",
      side: "defense",
      economy: "all",
      tab: "utility",
      pins: [],
      view: "prep",
    });
    expect(search).toBe("p=grid%3Acloud9%3Ahaven&side=defense");
    expect(parseInitialWorkbenchParams({ view: "admin" }).view).toBeUndefined();
    expect(parseInitialWorkbenchParams({}).view).toBeUndefined();
  });
});
