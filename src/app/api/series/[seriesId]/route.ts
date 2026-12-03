import { NextResponse } from "next/server";
import { loadSeriesBundle } from "@/data/seriesRepository";

export async function GET(
  _request: Request,
  context: { params: Promise<{ seriesId: string }> }
): Promise<NextResponse> {
  const { seriesId } = await context.params;
  const bundle = loadSeriesBundle(decodeURIComponent(seriesId));
  if (!bundle) {
    return NextResponse.json({ error: `Unknown seriesId: ${seriesId}` }, { status: 404 });
  }
  return NextResponse.json(bundle);
}
