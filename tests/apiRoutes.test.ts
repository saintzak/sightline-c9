import { describe, expect, it } from "vitest";
import { POST as postScout } from "@/app/api/scout/route";
import { POST as postCounterSim } from "@/app/api/counter-sim/route";
import { POST as postBriefing } from "@/app/api/briefing/route";
import {
  GET as getGridImport,
  POST as postGridImport,
} from "@/app/api/grid/import/route";
import { SAMPLE_GRID_JSONL } from "@/data/gridAdapter";

function jsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Next.js API route handlers (end-to-end deterministic contracts)", () => {
  it("POST /api/scout returns full analysis for curated VCT Ascent series and 404 on unknown series", async () => {
    const okRes = await postScout(
      jsonRequest("http://localhost/api/scout", {
        seriesId: "sim-ascent-demo",
        side: "defense",
        economy: "all",
        phase: "all",
        maxClockSec: 100,
      })
    );
    expect(okRes.status).toBe(200);
    const data = (await okRes.json()) as {
      matchedRounds: number;
      operatorProfile: { anchors: unknown[] };
      signatureSetups: unknown[];
    };
    expect(data.matchedRounds).toBe(12);
    expect(data.operatorProfile.anchors.length).toBeGreaterThanOrEqual(1);
    expect(data.signatureSetups.length).toBeGreaterThanOrEqual(1);

    const missingRes = await postScout(
      jsonRequest("http://localhost/api/scout", {
        seriesId: "non-existent-series",
      })
    );
    expect(missingRes.status).toBe(404);
  });

  it("POST /api/counter-sim computes raycast occlusion for deployed counter-smoke pin", async () => {
    const res = await postCounterSim(
      jsonRequest("http://localhost/api/counter-sim", {
        seriesId: "sim-ascent-demo",
        side: "defense",
        pins: [
          {
            id: "smoke-mid",
            kind: "smoke",
            x: 0.517,
            y: 0.455,
            radius: 0.068,
            deployTimeSec: 8,
          },
        ],
      })
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      totalCorridorOccludedPct: number;
      anchorImpacts: Array<{ smokeOccludedPct: number }>;
    };
    expect(data.totalCorridorOccludedPct).toBeGreaterThan(20);
    expect(data.anchorImpacts[0]?.smokeOccludedPct ?? 0).toBeGreaterThan(50);
  });

  it("POST /api/briefing returns structured 3-section coach dossier markdown", async () => {
    const res = await postBriefing(
      jsonRequest("http://localhost/api/briefing", {
        seriesId: "sim-haven-demo",
        side: "defense",
        pins: [],
      })
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      keyTakeaways: string[];
      sections: unknown[];
      markdown: string;
    };
    expect(Array.isArray(data.keyTakeaways)).toBe(true);
    expect(data.keyTakeaways.length).toBeGreaterThanOrEqual(1);
    expect(data.keyTakeaways.length).toBeLessThanOrEqual(3);
    expect(data.sections).toHaveLength(3);
    expect(data.markdown).toContain("Demo Opponent B");
  });

  it("GET & POST /api/grid/import returns catalog, ingests valid JSONL, and returns 400 on bad JSONL", async () => {
    const getRes = await getGridImport();
    expect(getRes.status).toBe(200);
    const catalogData = (await getRes.json()) as { catalog: unknown[] };
    expect(catalogData.catalog).toHaveLength(5);

    const okImport = await postGridImport(
      jsonRequest("http://localhost/api/grid/import", {
        format: "jsonl",
        payload: SAMPLE_GRID_JSONL,
      })
    );
    expect(okImport.status).toBe(200);
    const imported = (await okImport.json()) as {
      parsedLines: number;
      series: { rounds: unknown[] };
    };
    expect(imported.parsedLines).toBe(8);
    expect(imported.series.rounds).toHaveLength(2);

    const badImport = await postGridImport(
      jsonRequest("http://localhost/api/grid/import", {
        format: "jsonl",
        payload: "{bad-json",
      })
    );
    expect(badImport.status).toBe(400);

    const oversizedImport = await postGridImport(
      jsonRequest("http://localhost/api/grid/import", {
        format: "jsonl",
        payload: "a".repeat(520_000),
      })
    );
    expect(oversizedImport.status).toBe(400);
  });
});
