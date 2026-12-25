import { NextResponse } from "next/server";
import { z } from "zod";
import { listSeriesCatalog } from "@/data/seriesRepository";
import {
  parseGridJsonlTelemetry,
  parseGridSeriesStateSnapshot,
} from "@/data/gridAdapter";

const MAX_IMPORT_BYTES = 512_000;

const ImportRequestSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("jsonl"),
    payload: z.string().min(1).max(MAX_IMPORT_BYTES),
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

  if (parsed.data.format === "series_state") {
    let serialized = "";
    try {
      serialized = JSON.stringify(parsed.data.payload) ?? "";
    } catch {
      return NextResponse.json(
        { error: "Invalid series_state payload." },
        { status: 400 }
      );
    }
    if (serialized.length > MAX_IMPORT_BYTES) {
      return NextResponse.json(
        { error: `payload exceeds maximum size of ${MAX_IMPORT_BYTES} bytes.` },
        { status: 400 }
      );
    }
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
