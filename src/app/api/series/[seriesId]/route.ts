import { NextResponse } from "next/server";
import { loadSeriesBundle } from "@/data/seriesRepository";
import { jsonError, withApiErrors } from "../../_lib/http";

export const GET = withApiErrors(
  "GET /api/series/:seriesId",
  async (_request: Request, context: { params: Promise<{ seriesId: string }> }) => {
    // Next.js has already URL-decoded the segment; decoding again throws on a literal "%".
    const { seriesId } = await context.params;
    const bundle = loadSeriesBundle(seriesId);
    if (!bundle) return jsonError(404, `Unknown seriesId: ${seriesId.slice(0, 120)}`);
    return NextResponse.json(bundle);
  }
);
