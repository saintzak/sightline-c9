import { describe, expect, it } from "vitest";
import {
  SAMPLE_GRID_JSONL,
  parseGridJsonlTelemetry,
  parseGridSeriesStateSnapshot,
} from "@/data/gridAdapter";

describe("GRID Esports telemetry adapter", () => {
  it("parses valid GRID-schema JSONL telemetry into rounds, utility casts, and Op duels", () => {
    const result = parseGridJsonlTelemetry(SAMPLE_GRID_JSONL);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.series.mapId).toBe("ascent");
    expect(result.series.rounds).toHaveLength(2);
    expect(result.series.rounds[0]?.utilityEvents).toHaveLength(2);
    expect(result.series.rounds[0]?.operatorBought).toBe(true);
    expect(result.series.rounds[0]?.operatorDuels).toHaveLength(1);
  });

  it("reports exact line numbers on malformed JSONL or out-of-range coordinates", () => {
    const invalidPayload = [
      "{not valid json",
      JSON.stringify({
        eventType: "utility_cast",
        roundNumber: 1,
        timestampSec: 12,
        agent: "Omen",
        role: "Controller",
        ability: "Dark Cover",
        category: "smoke",
        origin: { x: 1.5, y: 0.2 },
        target: { x: 0.3, y: 0.4 },
        zone: "A Main",
      }),
    ].join("\n");

    const result = parseGridJsonlTelemetry(invalidPayload);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toContain("Line 1");
    expect(result.errors[1]).toContain("Line 2");
  });

  it("rejects whitespace-only JSONL with an empty-payload error", () => {
    const result = parseGridJsonlTelemetry(" \n\t  \n");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toBe(
      "JSONL payload is empty. Provide at least one round_meta event."
    );
  });

  it("reports the exact line number when timestampSec is past the end of a round", () => {
    const validRoundMeta = JSON.stringify({
      eventType: "round_meta",
      mapId: "ascent",
      roundNumber: 1,
      side: "attack",
      economy: "pistol",
      teamCredits: 800,
      won: true,
      operatorBought: false,
    });
    const invalidUtilityCast = JSON.stringify({
      eventType: "utility_cast",
      roundNumber: 1,
      timestampSec: 151,
      agent: "Omen",
      role: "Controller",
      ability: "Dark Cover",
      category: "smoke",
      origin: { x: 0.2, y: 0.3 },
      target: { x: 0.4, y: 0.5 },
      zone: "A Main",
    });

    const result = parseGridJsonlTelemetry(`${validRoundMeta}\n${invalidUtilityCast}`);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/^Line 2 \(timestampSec\):/);
  });

  it("rejects utility and Operator events without round metadata", () => {
    const utilityCast = JSON.stringify({
      eventType: "utility_cast",
      roundNumber: 3,
      timestampSec: 12,
      agent: "Omen",
      role: "Controller",
      ability: "Dark Cover",
      category: "smoke",
      origin: { x: 0.2, y: 0.3 },
      target: { x: 0.4, y: 0.5 },
      zone: "A Main",
    });
    const operatorDuel = JSON.stringify({
      eventType: "operator_duel",
      roundNumber: 4,
      timestampSec: 14,
      player: "SniperOne",
      agent: "Jett",
      anchor: { x: 0.3, y: 0.4 },
      aimAngleDeg: 90,
      zone: "A Main",
      killSecured: false,
    });

    const cases: Array<[string, string]> = [
      ["Line 1", utilityCast],
      ["Line 1", operatorDuel],
    ];
    for (const [line, payload] of cases) {
      const result = parseGridJsonlTelemetry(payload);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.errors[0]).toContain(line);
      expect(result.errors[0]).toContain("round_meta");
    }
  });

  it("defaults omitted firstContact and repositioned flags to false, but requires the result", () => {
    const roundMeta = JSON.stringify({
      eventType: "round_meta",
      mapId: "ascent",
      roundNumber: 1,
      side: "attack",
      economy: "pistol",
      teamCredits: 800,
      won: true,
      operatorBought: true,
    });
    const duelFields = {
      eventType: "operator_duel",
      roundNumber: 1,
      timestampSec: 14,
      player: "SniperOne",
      agent: "Jett",
      anchor: { x: 0.3, y: 0.4 },
      aimAngleDeg: 90,
      zone: "A Main",
    };
    expect(jsonlErrors(roundMeta, JSON.stringify(duelFields))[0]).toMatch(/^Line 2 \(killSecured\):/);

    const operatorDuel = JSON.stringify({ ...duelFields, killSecured: true });
    const result = parseGridJsonlTelemetry(`${roundMeta}\n${operatorDuel}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.series.rounds[0]?.operatorDuels[0]?.firstContact).toBe(false);
    expect(result.series.rounds[0]?.operatorDuels[0]?.repositioned).toBe(false);
  });

  it("normalizes GRID Series State GraphQL snapshots cleanly", () => {
    const result = parseGridSeriesStateSnapshot({
      id: "2899100",
      tournamentName: "VCT Americas",
      teams: [{ name: "Cloud9" }, { name: "Sentinels" }],
      games: [
        {
          map: { name: "Haven" },
          segments: [
            { sequenceNumber: 1, side: "defense", economy: "pistol", teamCredits: 4000, won: true, operatorBought: false },
            { sequenceNumber: 2, side: "defense", economy: "force", teamCredits: 14500, won: false, operatorBought: false },
          ],
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.series.mapId).toBe("haven");
    expect(result.series.rounds).toHaveLength(2);
  });

  it("accepts Summit as a valid official map", () => {
    const result = parseGridSeriesStateSnapshot({
      id: "summit-series",
      teams: [{ name: "Cloud9 GC" }, { name: "Opponent" }],
      games: [
        {
          map: { name: "Summit" },
          segments: [{ sequenceNumber: 1, side: "defense", economy: "full_buy", teamCredits: 22000, won: true, operatorBought: false }],
        },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.series.mapId).toBe("summit");
  });

  it("rejects an unknown map name instead of defaulting to Ascent", () => {
    const result = parseGridSeriesStateSnapshot({
      id: "unknown-map-series",
      teams: [{ name: "Team A" }, { name: "Team B" }],
      games: [
        {
          map: { name: "Unknown Map" },
          segments: [{ sequenceNumber: 1, side: "defense", economy: "eco", teamCredits: 2000, won: true, operatorBought: false }],
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toContain("map.name");
  });
});

const meta = (roundNumber: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ eventType: "round_meta", roundNumber, side: "attack", economy: "eco", teamCredits: 2000, won: true, operatorBought: false, ...extra });
const cast = (roundNumber: number, timestampSec: number) =>
  JSON.stringify({
    eventType: "utility_cast",
    roundNumber,
    timestampSec,
    agent: "Omen",
    role: "Controller",
    ability: "Dark Cover",
    category: "smoke",
    origin: { x: 0.2, y: 0.3 },
    target: { x: 0.4, y: 0.5 },
    zone: "A Main",
  });

function jsonlErrors(...lines: string[]): string[] {
  const result = parseGridJsonlTelemetry(lines.join("\n"));
  return result.ok ? [] : result.errors;
}

describe("JSONL import never merges or invents data", () => {
  it("rejects a file that holds two maps and names the line", () => {
    const errors = jsonlErrors(meta(1, { mapId: "haven" }), cast(1, 5), meta(1, { mapId: "bind" }), cast(1, 7));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^Line 3 \(round_meta\) mapId: "bind" does not match "haven"/);
  });

  it.each([
    ["seriesId", "a", "b"],
    ["teamName", "Team A", "Team B"],
    ["opponentName", "Team C", "Team D"],
    ["tournament", "Stage 1", "Stage 2"],
    ["circuit", "VCT", "Game Changers"],
    ["date", "2026-01-01", "2026-01-02"],
  ])("rejects a second %s", (field, first, second) => {
    const errors = jsonlErrors(meta(1, { mapId: "haven", [field]: first }), meta(2, { [field]: second }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(`${field}: "${second}"`);
  });

  it("rejects a repeated round and a file that never names its map", () => {
    expect(jsonlErrors(meta(1, { mapId: "haven" }), meta(1))[0]).toContain("round 1 already has a round_meta");
    expect(jsonlErrors(meta(1))).toEqual(["Line 1 (mapId): the first round_meta must name the map."]);
  });

  it("rejects misspelled fields instead of ignoring them", () => {
    expect(jsonlErrors(meta(1, { mapId: "haven", operatorBougth: true }))[0]).toContain("operatorBougth");
  });

  it("requires the Operator flag, because a missing one would read as no Operator", () => {
    expect(jsonlErrors(meta(1, { mapId: "haven", operatorBought: undefined }))[0]).toMatch(
      /^Line 1 \(operatorBought\):/
    );
  });

  it("rejects an exact copy of an event but keeps two similar ones", () => {
    const errors = jsonlErrors(meta(1, { mapId: "haven" }), cast(1, 5), cast(1, 6), cast(1, 5));
    expect(errors).toEqual(["Line 4: exact copy of line 2. Remove it, or it counts twice."]);
  });

  it("rejects an Operator duel in a round that says nobody had one", () => {
    const duel = JSON.stringify({
      eventType: "operator_duel",
      roundNumber: 1,
      timestampSec: 14,
      player: "SniperOne",
      agent: "Jett",
      anchor: { x: 0.3, y: 0.4 },
      aimAngleDeg: 90,
      zone: "A Main",
      killSecured: true,
    });
    expect(jsonlErrors(meta(1, { mapId: "haven", operatorBought: false }), duel)[0]).toContain("operatorBought is false");
    expect(jsonlErrors(meta(1, { mapId: "haven", operatorBought: true }), duel)).toEqual([]);
  });

  it("lets later rounds inherit or repeat the identity fields", () => {
    const result = parseGridJsonlTelemetry(
      [meta(1, { mapId: "haven", teamName: "Team A", date: "2026-01-02" }), meta(2), meta(3, { mapId: "haven" })].join("\n")
    );
    expect(result).toMatchObject({ ok: true, series: { mapId: "haven", teamName: "Team A", date: "2026-01-02" } });
    if (result.ok) expect(result.series.rounds).toHaveLength(3);
  });

  it("marks a missing match date as unknown instead of using today", () => {
    const result = parseGridJsonlTelemetry(meta(1, { mapId: "haven" }));
    expect(result.ok && result.series.date).toBe("date unknown");
  });

  it("accepts post-plant events up to 150 s", () => {
    expect(jsonlErrors(meta(1, { mapId: "haven" }), cast(1, 143.1), cast(1, 150))).toEqual([]);
  });

  it("stops after 50 problems", () => {
    const result = parseGridJsonlTelemetry("x\n".repeat(10_000));
    expect(result).toMatchObject({ ok: false, truncated: true });
    if (!result.ok) expect(result.errors).toHaveLength(50);
  });
});

describe("Series State import never guesses missing fields", () => {
  const round = { sequenceNumber: 1, side: "defense", economy: "eco", teamCredits: 2000, won: true, operatorBought: false };
  const state = (...games: Array<Array<Record<string, unknown>>>) =>
    parseGridSeriesStateSnapshot({
      id: "1",
      teams: [{ name: "Team A" }],
      games: games.map((segments) => ({ map: { name: "Haven" }, segments })),
    });

  it.each(["side", "economy", "teamCredits", "won", "operatorBought"])("requires %s for every round", (field) => {
    const result = state([{ ...round, [field]: undefined }]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatch(new RegExp(`^games\\.0\\.segments\\.0\\.${field}:`));
  });

  it("rejects unknown fields at every level instead of ignoring them", () => {
    const valid = { id: "1", teams: [{ name: "Team A" }], games: [{ map: { name: "Haven" }, segments: [round] }] };
    const game = valid.games[0]!;
    const payloads = [
      { ...valid, tournament: "Stage 1" },
      { ...valid, teams: [{ name: "Team A", won: true }] },
      { ...valid, games: [{ ...game, winner: "Team A" }] },
      { ...valid, games: [{ ...game, map: { name: "Haven", id: "x" } }] },
      { ...valid, games: [{ ...game, segments: [{ ...round, operatorBougth: true }] }] },
    ];
    expect(parseGridSeriesStateSnapshot(valid).ok).toBe(true);
    for (const payload of payloads) expect(parseGridSeriesStateSnapshot(payload).ok).toBe(false);
  });

  it("rejects repeated rounds, impossible round numbers and several games", () => {
    for (const result of [state([round, round]), state([{ ...round, sequenceNumber: 999 }]), state([round], [round])]) {
      expect(result.ok).toBe(false);
    }
    expect(state([round]).ok).toBe(true);
  });
});
