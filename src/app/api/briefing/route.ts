import { NextResponse } from "next/server";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { computeStageShift } from "@/domain/engines/periodDrift";
import {
  describeScope,
  generateCoachBriefing,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import { MAX_ANALYSIS_BODY_BYTES, readJsonBody, withApiErrors } from "../_lib/http";
import { loadRequestedProfile } from "../_lib/profiles";
import { BriefingRequestSchema } from "../_lib/requestSchemas";

export const POST = withApiErrors("POST /api/briefing", async (request: Request) => {
  const body = await readJsonBody(request, BriefingRequestSchema, {
    maxBytes: MAX_ANALYSIS_BODY_BYTES,
    invalidMessage: "Invalid briefing request.",
  });
  if (!body.ok) return body.response;

  const { seriesId, pins, ...filter } = body.data;
  const profile = loadRequestedProfile(seriesId, filter.event);
  if (!profile.ok) return profile.response;
  const { bundle } = profile;

  const { blueprint, entry } = bundle;
  const analysis = analyzeLoadedSeries(bundle, filter, pins);
  const counterSim = simulateCounterStrats(analysis.operatorProfile.anchors, blueprint.wallSegments, pins);

  const report = generateCoachBriefing(analysis, counterSim, {
    source: entry.source,
    mapName: blueprint.name,
    scope: describeScope(filter, analysis),
    event: filter.event,
    economy: filter.economy,
    focus: entry.focus,
    stageShift: computeStageShift(bundle, filter.side, filter.event),
  });
  return NextResponse.json(report);
});
