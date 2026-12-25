import { NextResponse } from "next/server";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { MAX_ANALYSIS_BODY_BYTES, readJsonBody, withApiErrors } from "../_lib/http";
import { loadRequestedProfile } from "../_lib/profiles";
import { ScoutRequestSchema } from "../_lib/requestSchemas";

export const POST = withApiErrors("POST /api/scout", async (request: Request) => {
  const body = await readJsonBody(request, ScoutRequestSchema, {
    maxBytes: MAX_ANALYSIS_BODY_BYTES,
    invalidMessage: "Invalid scout filter parameters.",
  });
  if (!body.ok) return body.response;

  const { seriesId, ...filter } = body.data;
  const profile = loadRequestedProfile(seriesId, filter.event);
  if (!profile.ok) return profile.response;
  const { bundle } = profile;

  return NextResponse.json(analyzeLoadedSeries(bundle, filter, []));
});
