import { describe, expect, it } from "vitest";
import { detectSignatureSetups } from "@/domain/engines/setupCluster";
import type { RoundTelemetry, UtilityEvent } from "@/domain/types";

describe("detectSignatureSetups (spatio-temporal DBSCAN)", () => {
  it("clusters recurring multi-round utility combinations and computes win rate", () => {
    const rounds: RoundTelemetry[] = [1, 2, 3, 4].map((roundNumber) => ({
      roundNumber,
      side: "defense",
      economy: "full_buy",
      teamCredits: 22000,
      won: roundNumber <= 3,
      operatorBought: false,
      utilityEvents: [],
      operatorDuels: [],
    }));

    const events: UtilityEvent[] = [1, 2, 3].flatMap((r) => [
      {
        id: `recon-${r}`,
        roundNumber: r,
        timestampSec: 8 + r,
        agent: "Sova",
        role: "Initiator" as const,
        ability: "Recon Bolt",
        category: "recon" as const,
        origin: { x: 0.25, y: 0.2 },
        target: { x: 0.23, y: 0.5 },
        radius: 0.075,
        zone: "A Main",
      },
      {
        id: `smoke-${r}`,
        roundNumber: r,
        timestampSec: 10 + r,
        agent: "Omen",
        role: "Controller" as const,
        ability: "Dark Cover",
        category: "smoke" as const,
        origin: { x: 0.33, y: 0.25 },
        target: { x: 0.24, y: 0.44 },
        radius: 0.065,
        zone: "A Main",
      },
    ]);

    const setups = detectSignatureSetups(events, rounds);
    expect(setups.length).toBeGreaterThanOrEqual(1);
    const primary = setups[0];
    expect(primary?.zone).toBe("A Main");
    expect(primary?.roundCount).toBe(3);
    expect(primary?.frequencyPct).toBe(75);
    expect(primary?.winRatePct).toBe(100);
    expect(primary?.agents).toEqual(["Omen", "Sova"]);
  });

  it("does not chain a dense carpet of unrelated utility into one giant setup", () => {
    const rounds: RoundTelemetry[] = Array.from({ length: 20 }, (_, i) => ({
      roundNumber: i + 1,
      side: "defense" as const,
      economy: "full_buy" as const,
      teamCredits: 22000,
      won: i % 2 === 0,
      operatorBought: false,
      utilityEvents: [],
      operatorDuels: [],
    }));
    const base = {
      role: "Initiator" as const,
      category: "flash" as const,
      origin: { x: 0.5, y: 0.5 },
      radius: 0.05,
      zone: "Mid",
    };
    // One real habit: the same flash, same spot, ~10 s, in 12 of 20 rounds.
    const habit: UtilityEvent[] = Array.from({ length: 12 }, (_, i) => ({
      ...base,
      id: `habit-${i}`,
      roundNumber: i + 1,
      timestampSec: 10 + (i % 3),
      agent: "Breach",
      ability: "Flashpoint",
      target: { x: 0.3 + (i % 2) * 0.01, y: 0.3 },
    }));
    // Noise: 400 one-off casts of many different abilities tiled densely over the whole map and clock.
    const noise: UtilityEvent[] = Array.from({ length: 400 }, (_, i) => ({
      ...base,
      id: `noise-${i}`,
      roundNumber: (i % 20) + 1,
      timestampSec: i % 60,
      agent: `Agent${i % 40}`,
      ability: `Ability${i}`,
      target: { x: 0.05 + ((i * 37) % 90) / 100, y: 0.05 + ((i * 53) % 90) / 100 },
    }));

    const setups = detectSignatureSetups([...habit, ...noise], rounds);
    expect(setups[0]).toMatchObject({ abilities: ["Flashpoint"], roundCount: 12, frequencyPct: 60 });
    expect(setups.every((s) => s.abilities.length <= 3)).toBe(true);
  });

  it("returns empty array when no utility events match", () => {
    expect(detectSignatureSetups([], [])).toEqual([]);
  });

  it("assigns descriptive unique labels across distinct zone and ability combinations", () => {
    const rounds: RoundTelemetry[] = [1, 2, 3, 4].map((roundNumber) => ({
      roundNumber,
      side: "defense",
      economy: "full_buy",
      teamCredits: 22000,
      won: true,
      operatorBought: false,
      utilityEvents: [],
      operatorDuels: [],
    }));
    const events: UtilityEvent[] = [1, 2, 3].flatMap((r) => [
      {
        id: `recon-${r}`,
        roundNumber: r,
        timestampSec: 5,
        agent: "Sova",
        role: "Initiator" as const,
        ability: "Recon Bolt",
        category: "recon" as const,
        origin: { x: 0.25, y: 0.2 },
        target: { x: 0.22, y: 0.45 },
        radius: 0.075,
        zone: "A Main",
      },
      {
        id: `smoke-${r}`,
        roundNumber: r,
        timestampSec: 6,
        agent: "Omen",
        role: "Controller" as const,
        ability: "Dark Cover",
        category: "smoke" as const,
        origin: { x: 0.35, y: 0.25 },
        target: { x: 0.65, y: 0.45 },
        radius: 0.065,
        zone: "A Main",
      },
    ]);

    const setups = detectSignatureSetups(events, rounds);
    const labels = setups.map((s) => s.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.some((l) => l.includes("Recon Bolt"))).toBe(true);
    expect(labels.some((l) => l.includes("Dark Cover"))).toBe(true);
  });
});
