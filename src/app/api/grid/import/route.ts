import { NextResponse } from "next/server";
import { z } from "zod";
import { listSeriesCatalog } from "@/data/seriesRepository";
import {
  parseGridJsonlTelemetry,
  parseGridSeriesStateSnapshot,
} from "@/data/gridAdapter";

const ImportRequestSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("jsonl"),
    payload: z.string().min(1),
  }),
  z.object({
    format: z.literal("series_state"),
    payload: z.unknown(),
  }),
]);

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({
    gridApiConfigured: Boolean(process.env.GRID_API_KEY),
    catalog: listSeriesCatalog().map((s) => ({
      seriesId: s.seriesId,
      source: s.source,
      gridSeriesRef: s.gridSeriesRef,
      tournament: s.tournament,
      circuit: s.circuit,
      teamName: s.teamName,
      opponentName: s.opponentName,
      mapId: s.mapId,
      roundCount: s.rounds,
    })),
  });
}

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

  const parsed = ImportRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid import request format.", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const result =
    parsed.data.format === "jsonl"
      ? parseGridJsonlTelemetry(parsed.data.payload)
      : parseGridSeriesStateSnapshot(parsed.data.payload);

  if (!result.ok) {
    return NextResponse.json(
      { error: "GRID telemetry validation failed.", details: result.errors },
      { status: 400 }
    );
  }

  return NextResponse.json({
    parsedLines: result.parsedLines,
    series: result.series,
  });
}
