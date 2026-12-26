import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { MAP_BLUEPRINTS } from "@/domain/maps/blueprints";
import type { LoadedSeries, SeriesCatalogEntry } from "@/domain/seriesSources";
import type { ScoutFilter, SeriesTelemetry, TacticalMapBlueprint } from "@/domain/types";

const HAND_DRAWN_NAMES = Object.values(MAP_BLUEPRINTS).map((map) => map.name);

/**
 * Turns an upload into a loadable profile under an id of its own. The id inside the file is only
 * shown: used as a key, it could replace another upload or a real profile.
 */
export function buildImportedBundle(
  series: SeriesTelemetry,
  blueprint: TacticalMapBlueprint,
  uploadNumber: number
): LoadedSeries {
  const seriesId = `upload:${uploadNumber}`;
  const entry: SeriesCatalogEntry = {
    seriesId,
    source: "imported",
    focus: "demo",
    teamName: series.teamName,
    opponentName: series.opponentName,
    mapId: series.mapId,
    mapName: blueprint.name,
    circuit: series.circuit,
    tournament: series.tournament,
    gridSeriesRef: series.gridSeriesRef,
    patch: series.patch,
    date: series.date,
    rounds: series.rounds.length,
  };
  return { kind: "series", entry, series: { ...series, seriesId }, blueprint };
}

/** The default filter, on the other side when the upload has no round on the default one. */
export function firstFilterFor(series: SeriesTelemetry): ScoutFilter {
  const hasDefaultSide = series.rounds.some((round) => round.side === DEFAULT_SCOUT_FILTER.side);
  const side = hasDefaultSide ? DEFAULT_SCOUT_FILTER.side : (series.rounds[0]?.side ?? DEFAULT_SCOUT_FILTER.side);
  return { ...DEFAULT_SCOUT_FILTER, side };
}

/** Which drawing the 0 to 1 coordinates of an upload refer to. It differs by map. */
export const COORDINATE_FRAME_NOTE = `Coordinates run from 0 to 1, with y growing downward. On ${HAND_DRAWN_NAMES.slice(0, -1).join(", ")} and ${HAND_DRAWN_NAMES[HAND_DRAWN_NAMES.length - 1]} they refer to Sightline's own schematic; on every other map, to the square around GRID's map bounds.`;
