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

  it("returns empty array when no utility events match", () => {
    expect(detectSignatureSetups([], [])).toEqual([]);
  });
});
