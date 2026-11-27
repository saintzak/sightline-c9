import { NextResponse } from "next/server";
import { z } from "zod";
import { getSeriesById } from "@/data/datasets/tournamentTelemetry";
import { runScoutAnalysis } from "@/domain/engines/scoutPipeline";

const ScoutRequestSchema = z.object({
  seriesId: z.string().min(1),
  side: z.enum(["attack", "defense", "all"]).default("defense"),
  economy: z.enum(["pistol", "eco", "force", "full_buy", "all"]).default("all"),
  phase: z.enum(["early", "mid", "late", "all"]).default("all"),
  agent: z.string().min(1).default("all"),
  utilityCategory: z
    .enum(["smoke", "flash", "recon", "sentinel", "molly", "all"])
    .default("all"),
  maxClockSec: z.number().min(0).max(100).default(100),
});

export async function POST(request: Request): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = ScoutRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid scout filter parameters.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const series = getSeriesById(parsed.data.seriesId);
  if (!series) {
    return NextResponse.json(
      { error: `Unknown seriesId: ${parsed.data.seriesId}` },
      { status: 404 }
    );
  }

  const analysis = runScoutAnalysis(series, {
    side: parsed.data.side,
    economy: parsed.data.economy,
    phase: parsed.data.phase,
    agent: parsed.data.agent,
    utilityCategory: parsed.data.utilityCategory,
    maxClockSec: parsed.data.maxClockSec,
  });

  return NextResponse.json(analysis);
}
