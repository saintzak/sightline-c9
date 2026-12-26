import { describe, expect, it } from "vitest";
import { parseGridJsonlTelemetry } from "@/data/gridAdapter";
import { runScoutAnalysis } from "@/domain/engines/scoutPipeline";
import { buildImportedBundle, COORDINATE_FRAME_NOTE, firstFilterFor } from "@/domain/importedSeries";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import type { SeriesTelemetry, Side } from "@/domain/types";

function upload(sides: Side[], seriesId?: string): SeriesTelemetry {
  const lines = sides.map((side, i) =>
    JSON.stringify({
      eventType: "round_meta", mapId: "haven", roundNumber: i + 1, side,
      economy: "eco", teamCredits: 2000, won: true, operatorBought: false, ...(seriesId ? { seriesId } : {}),
    })
  );
  const result = parseGridJsonlTelemetry(lines.join("\n"));
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.series;
}

describe("uploads", () => {
  const blueprint = getMapBlueprint("haven");

  it("never take the id of a real profile or of another upload", () => {
    const first = buildImportedBundle(upload(["defense"], "grid:cloud9:haven"), blueprint, 1);
    const second = buildImportedBundle(upload(["defense"], "grid:cloud9:haven"), blueprint, 2);
    const unnamed = buildImportedBundle(upload(["defense"]), blueprint, 3);
    expect([first, second, unnamed].map((b) => b.entry.seriesId)).toEqual(["upload:1", "upload:2", "upload:3"]);
    expect(first.kind === "series" && first.series.seriesId).toBe("upload:1");
    expect(first.entry).toMatchObject({ source: "imported", gridSeriesRef: "grid:jsonl:grid:cloud9:haven" });
  });

  it("open on a side that has rounds", () => {
    const attackOnly = upload(["attack", "attack"]);
    expect(firstFilterFor(attackOnly).side).toBe("attack");
    expect(runScoutAnalysis(attackOnly, firstFilterFor(attackOnly)).matchedRounds).toBe(2);
    expect(firstFilterFor(upload(["attack", "defense"])).side).toBe("defense");
  });

  it("explain which maps use the schematic", () => {
    expect(COORDINATE_FRAME_NOTE).toContain("On Ascent, Haven, Split, Bind and Lotus they refer to Sightline's own schematic");
  });
});
