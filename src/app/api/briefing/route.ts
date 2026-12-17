import { NextResponse } from "next/server";
import { z } from "zod";
import { loadSeriesBundle } from "@/data/seriesRepository";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { computeStageShift } from "@/domain/engines/periodDrift";
import {
  describeScope,
  generateCoachBriefing,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";

const BriefingRequestSchema = z.object({
  seriesId: z.string().min(1),
  side: z.enum(["attack", "defense", "all"]).default("defense"),
  economy: z.enum(["pistol", "eco", "force", "full_buy", "all"]).default("all"),
  phase: z.enum(["early", "mid", "late", "all"]).default("all"),
  agent: z.string().min(1).default("all"),
  utilityCategory: z
    .enum(["smoke", "flash", "recon", "sentinel", "molly", "all"])
    .default("all"),
  maxClockSec: z.number().min(0).max(100).default(100),
  event: z.string().min(1).max(120).default("all"),
  pins: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: z.enum(["smoke", "flash", "recon"]),
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        radius: z.number().min(0.02).max(0.2).default(0.068),
        deployTimeSec: z.number().min(0).max(100).default(10),
      })
    )
    .default([]),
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

  const parsed = BriefingRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid briefing request.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const bundle = loadSeriesBundle(parsed.data.seriesId);
  if (!bundle) {
    return NextResponse.json(
      { error: `Unknown seriesId: ${parsed.data.seriesId}` },
      { status: 404 }
    );
  }

  const { blueprint } = bundle;
  const filter = {
    side: parsed.data.side,
    economy: parsed.data.economy,
    phase: parsed.data.phase,
    agent: parsed.data.agent,
    utilityCategory: parsed.data.utilityCategory,
    maxClockSec: parsed.data.maxClockSec,
    event: parsed.data.event,
  };
  const analysis = analyzeLoadedSeries(bundle, filter, parsed.data.pins);
  const counterSim = simulateCounterStrats(
    analysis.operatorProfile.anchors,
    blueprint.wallSegments,
    parsed.data.pins
  );

  const stageShift = computeStageShift(bundle, filter.side, filter.event);
  const report = generateCoachBriefing(analysis, counterSim, {
    source: bundle.entry.source,
    mapName: blueprint.name,
    scope: describeScope(filter, analysis),
    event: filter.event,
    focus: bundle.entry.focus,
    stageShift,
  });
  return NextResponse.json(report);
}
