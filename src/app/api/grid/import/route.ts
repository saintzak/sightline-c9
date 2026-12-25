import { NextResponse } from "next/server";
import { z } from "zod";
import { listSeriesCatalog, loadImportBlueprint } from "@/data/seriesRepository";
import { parseGridJsonlTelemetry, parseGridSeriesStateSnapshot } from "@/data/gridAdapter";
import { jsonError, readJsonBody, withApiErrors } from "../../_lib/http";

const MAX_IMPORT_CHARS = 512_000;
/** JSONL is full of quotes, so escaping it inside a JSON body can come close to doubling it. */
const MAX_IMPORT_BODY_BYTES = 1_200_000;

const ImportRequestSchema = z.discriminatedUnion("format", [
  z.object({
    format: z.literal("jsonl"),
    payload: z.string().min(1).max(MAX_IMPORT_CHARS),
  }),
  z.object({
    format: z.literal("series_state"),
    payload: z.unknown(),
  }),
]);

export const GET = withApiErrors("GET /api/grid/import", async () =>
  NextResponse.json({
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
  })
);

export const POST = withApiErrors("POST /api/grid/import", async (request: Request) => {
  const body = await readJsonBody(request, ImportRequestSchema, {
    maxBytes: MAX_IMPORT_BODY_BYTES,
    invalidMessage: "Invalid import request format.",
  });
  if (!body.ok) return body.response;

  if (body.data.format === "series_state" && (JSON.stringify(body.data.payload) ?? "").length > MAX_IMPORT_CHARS) {
    return jsonError(413, `Import payload exceeds ${MAX_IMPORT_CHARS} characters.`);
  }

  const result =
    body.data.format === "jsonl"
      ? parseGridJsonlTelemetry(body.data.payload)
      : parseGridSeriesStateSnapshot(body.data.payload);

  if (!result.ok) {
    return jsonError(400, "GRID telemetry validation failed.", {
      details: result.errors,
      ...(result.truncated ? { truncated: true } : {}),
    });
  }

  const blueprint = loadImportBlueprint(result.series.mapId);
  if (!blueprint) {
    return jsonError(400, "This map cannot be shown.", {
      details: [`mapId: no floor plan for "${result.series.mapId}" is available on this server.`],
    });
  }

  return NextResponse.json({ parsedLines: result.parsedLines, series: result.series, blueprint });
});
