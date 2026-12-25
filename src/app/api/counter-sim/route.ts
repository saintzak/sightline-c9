import { NextResponse } from "next/server";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { simulateCounterStrats } from "@/domain/engines/counterStrat";
import { MAX_ANALYSIS_BODY_BYTES, readJsonBody, withApiErrors } from "../_lib/http";
import { loadRequestedProfile } from "../_lib/profiles";
import { CounterSimRequestSchema } from "../_lib/requestSchemas";

export const POST = withApiErrors("POST /api/counter-sim", async (request: Request) => {
  const body = await readJsonBody(request, CounterSimRequestSchema, {
    maxBytes: MAX_ANALYSIS_BODY_BYTES,
    invalidMessage: "Invalid counter-simulation payload.",
  });
  if (!body.ok) return body.response;

  const { seriesId, pins, ...filter } = body.data;
  const profile = loadRequestedProfile(seriesId, filter.event);
  if (!profile.ok) return profile.response;
  const { bundle } = profile;

  const analysis = analyzeLoadedSeries(bundle, filter, pins);
  return NextResponse.json(
    simulateCounterStrats(analysis.operatorProfile.anchors, bundle.blueprint.wallSegments, pins)
  );
});
