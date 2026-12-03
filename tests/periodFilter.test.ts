import { describe, expect, it } from "vitest";
import { buildAggregateProfile, snapshotKey } from "@/data/grid/aggregateExport";
import { analyzeLoadedSeries, analyzeSnapshot } from "@/domain/engines/snapshotAnalysis";
import { DEFAULT_SCOUT_FILTER, runScoutAnalysis } from "@/domain/engines/scoutPipeline";
import { describeScope, generateCoachBriefing, simulateCounterStrats } from "@/domain/engines/counterStrat";
import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import type { SeriesCatalogEntry } from "@/data/seriesRepository";
import type { SeriesTelemetry } from "@/domain/types";

// Synthetic fixture: the simulated series tiled, with each copy assigned to one of two events.
const EVENT_A = "Event A 2025";
const EVENT_B = "Event B 2026";

function tiledByEvent(series: SeriesTelemetry, copies: number): SeriesTelemetry {
  const n = series.rounds.length;
  const rounds = Array.from({ length: copies }, (_, c) =>
    series.rounds.map((r) => ({
      ...r,
      roundNumber: r.roundNumber + c * n,
      event: c < 2 ? EVENT_A : EVENT_B,
      utilityEvents: r.utilityEvents.map((e) => ({ ...e, id: `${e.id}-c${c}`, roundNumber: e.roundNumber + c * n })),
      operatorDuels: r.operatorDuels.map((d) => ({ ...d, id: `${d.id}-c${c}`, roundNumber: d.roundNumber + c * n })),
    }))
  ).flat();
  return { ...series, rounds };
}

const base = CURATED_SERIES_LIST[0]!;
const series = tiledByEvent(base, 3);
const blueprint = getMapBlueprint(base.mapId);
const perCopy = base.rounds.length;
const entry: SeriesCatalogEntry = {
  seriesId: series.seriesId,
  source: "aggregate",
  focus: "opponent",
  teamName: series.teamName,
  opponentName: series.opponentName,
  mapId: series.mapId,
  mapName: blueprint.name,
  circuit: series.circuit,
  tournament: `${EVENT_A} · ${EVENT_B}`,
  gridSeriesRef: series.gridSeriesRef,
  patch: series.patch,
  date: series.date,
  rounds: series.rounds.length,
};

describe("period filter (event) on per-round data", () => {
  it("lists the events with their round counts", () => {
    const result = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "all" }, [], blueprint);
    expect(result.availableEvents).toEqual([
      { name: EVENT_A, rounds: perCopy * 2 },
      { name: EVENT_B, rounds: perCopy },
    ]);
  });

  it("keeps only the rounds from the chosen event", () => {
    const all = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "all" }, [], blueprint);
    const a = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "all", event: EVENT_A }, [], blueprint);
    const b = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "all", event: EVENT_B }, [], blueprint);
    expect(a.matchedRounds).toBe(perCopy * 2);
    expect(b.matchedRounds).toBe(perCopy);
    expect(a.matchedRounds + b.matchedRounds).toBe(all.matchedRounds);
    expect(a.totalRounds).toBe(series.rounds.length);
  });

  it("treats a missing or 'all' event as no filter and an unknown event as empty", () => {
    const none = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "all" }, [], blueprint);
    const all = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "all", event: "all" }, [], blueprint);
    const unknown = runScoutAnalysis(series, { ...DEFAULT_SCOUT_FILTER, side: "all", event: "No such event" }, [], blueprint);
    expect(all.matchedRounds).toBe(none.matchedRounds);
    expect(unknown.matchedRounds).toBe(0);
  });

  it("states the period in the report scope", () => {
    const filter = { ...DEFAULT_SCOUT_FILTER, side: "all" as const, event: EVENT_B };
    const analysis = runScoutAnalysis(series, filter, [], blueprint);
    expect(describeScope(filter, analysis)).toBe(`Both sides · all economies · ${EVENT_B} · ${perCopy} of ${series.rounds.length} rounds`);
    const sim = simulateCounterStrats(analysis.operatorProfile.anchors, blueprint.wallSegments, []);
    const report = generateCoachBriefing(analysis, sim, { source: "simulated", mapName: blueprint.name, scope: describeScope(filter, analysis) });
    expect(report.markdown).toContain(EVENT_B);
  });

  it("names only the chosen period as the report's events, not every stage in the profile", () => {
    const filter = { ...DEFAULT_SCOUT_FILTER, side: "all" as const, event: EVENT_B };
    const analysis = runScoutAnalysis({ ...series, tournament: `${EVENT_A} · ${EVENT_B}` }, filter, [], blueprint);
    const sim = simulateCounterStrats(analysis.operatorProfile.anchors, blueprint.wallSegments, []);
    const report = generateCoachBriefing(analysis, sim, {
      source: "simulated",
      mapName: blueprint.name,
      scope: describeScope(filter, analysis),
      event: EVENT_B,
    });
    expect(report.summary).toContain(`Events: ${EVENT_B}.`);
    expect(report.summary).not.toContain(EVENT_A);
    expect(report.markdown).toContain(`**Events:** ${EVENT_B}`);
    expect(report.markdown).not.toContain(`**Events:** ${EVENT_A}`);
  });
});

describe("period filter in aggregate snapshots", () => {
  const profile = buildAggregateProfile(series, blueprint, entry)!;

  it("exports one snapshot per side for each event, for all economies only", () => {
    expect(profile.events).toEqual([
      { name: EVENT_A, rounds: perCopy * 2 },
      { name: EVENT_B, rounds: perCopy },
    ]);
    expect(profile.snapshots[snapshotKey("all", "all", EVENT_A)]?.matchedRounds).toBe(perCopy * 2);
    expect(profile.snapshots[snapshotKey("all", "all", EVENT_B)]?.matchedRounds).toBe(perCopy);
    expect(snapshotKey("defense", "force", EVENT_A) in profile.snapshots).toBe(false);
  });

  it("answers an event filter from the event snapshot", () => {
    const r = analyzeSnapshot(profile, blueprint, { ...DEFAULT_SCOUT_FILTER, side: "all", event: EVENT_B }, []);
    expect(r.suppressed).toBe(false);
    expect(r.matchedRounds).toBe(perCopy);
    expect(r.availableEvents.map((e) => e.name)).toEqual([EVENT_A, EVENT_B]);
  });

  it("suppresses an event plus economy combination instead of guessing", () => {
    const r = analyzeSnapshot(profile, blueprint, { ...DEFAULT_SCOUT_FILTER, side: "all", economy: "force", event: EVENT_A }, []);
    expect(r.suppressed).toBe(true);
    expect(r.matchedRounds).toBe(0);
  });

  it("does not leak event names that fall under the snapshot threshold", () => {
    const small = {
      ...series,
      rounds: series.rounds.map((r, i) => (i === 0 ? { ...r, event: "Tiny Event" } : r)),
    };
    const p = buildAggregateProfile(small, blueprint, entry)!;
    expect(p.events?.some((e) => e.name === "Tiny Event")).toBe(false);
  });

  it("matches the full-data result for the same event slice", () => {
    const filter = { ...DEFAULT_SCOUT_FILTER, side: "all" as const, event: EVENT_A };
    const full = runScoutAnalysis(series, filter, [], blueprint);
    const snap = analyzeLoadedSeries({ kind: "snapshot", profile, blueprint, entry: profile.entry }, filter, []);
    expect(snap.matchedRounds).toBe(full.matchedRounds);
    expect(snap.matchedWinRatePct).toBe(full.matchedWinRatePct);
  });
});
