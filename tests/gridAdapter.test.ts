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

  it("reports the exact line number when timestampSec exceeds 120", () => {
    const validRoundMeta = JSON.stringify({
      eventType: "round_meta",
      roundNumber: 1,
      side: "attack",
      economy: "pistol",
      teamCredits: 800,
      won: true,
    });
    const invalidUtilityCast = JSON.stringify({
      eventType: "utility_cast",
      roundNumber: 1,
      timestampSec: 121,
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

  it("defaults omitted firstContact and repositioned flags to false", () => {
    const roundMeta = JSON.stringify({
      eventType: "round_meta",
      roundNumber: 1,
      side: "attack",
      economy: "pistol",
      teamCredits: 800,
      won: true,
    });
    const operatorDuel = JSON.stringify({
      eventType: "operator_duel",
      roundNumber: 1,
      timestampSec: 14,
      player: "SniperOne",
      agent: "Jett",
      anchor: { x: 0.3, y: 0.4 },
      aimAngleDeg: 90,
      zone: "A Main",
    });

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
            { sequenceNumber: 1, side: "defense", economy: "pistol", teamCredits: 4000, won: true },
            { sequenceNumber: 2, side: "defense", economy: "force", teamCredits: 14500, won: false },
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
          segments: [{ sequenceNumber: 1, side: "defense", economy: "full_buy", teamCredits: 22000, won: true }],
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
          segments: [{ sequenceNumber: 1 }],
        },
      ],
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toContain("map.name");
  });
});
