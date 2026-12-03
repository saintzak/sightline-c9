// Builds Sightline scouting profiles from a LOCAL clone of the official hackathon GRID data.
// Usage: npm run ingest            (reads STL_DATA_DIR, default ../stl-hackathon-2026-grid-starter)
// Output goes to SIGHTLINE_DATA_DIR (default .grid-cache/, gitignored): the GRID data license
// forbids committing or redistributing the data or datasets derived from it.
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { createZstdDecompress } from "node:zlib";
import type { CircuitType } from "../src/domain/types.ts";
import {
  addSampleToCounts,
  createMapFrame,
  deriveBlueprint,
  occupancyFromCounts,
  toNormalized,
  walkableCellCount,
  type MapFrame,
} from "../src/data/grid/mapGeometry.ts";
import {
  createSeriesReplay,
  parseSupplementRow,
  type GameReplay,
  type SupplementCast,
} from "../src/data/grid/seriesReplay.ts";
import { buildTeamMapProfile, type GameContext } from "../src/data/grid/profileBuilder.ts";
import { displayName } from "../src/data/grid/abilityCatalog.ts";

const DATA_DIR = path.resolve(process.env.STL_DATA_DIR ?? path.join("..", "stl-hackathon-2026-grid-starter"));
const OUT_DIR = path.resolve(process.env.SIGHTLINE_DATA_DIR ?? ".grid-cache");
const GRID_SIZE = 128;
const FOCUS_TEAMS = new Set(["Cloud9", "Cloud9 GC"]);
const MIN_GAMES_PER_PROFILE = 2;

interface SeriesRow {
  seriesId: string;
  event: string;
  date: string;
  teams: string;
  file: string;
  supplement: string;
}

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const header = lines[0]!.split(",");
  return lines.slice(1).map((line) => {
    const cells: string[] = [];
    let cur = "";
    let quoted = false;
    for (const ch of line) {
      if (ch === '"') quoted = !quoted;
      else if (ch === "," && !quoted) {
        cells.push(cur);
        cur = "";
      } else cur += ch;
    }
    cells.push(cur);
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
  });
}

async function* jsonLines(file: string): AsyncGenerator<unknown> {
  const rl = createInterface({ input: createReadStream(file).pipe(createZstdDecompress()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.trim().length > 0) yield JSON.parse(line);
  }
}

function circuitOf(event: string): CircuitType {
  return event.startsWith("Game Changers") ? "Game Changers" : "VCT";
}

interface MapAccumulator {
  frame: MapFrame;
  counts: Uint32Array;
  plants: { x: number; y: number }[];
  attackerSpawn: { x: number; y: number }[];
  defenderSpawn: { x: number; y: number }[];
  games: GameContext[];
}

async function main() {
  const seriesCsv = path.join(DATA_DIR, "val", "series.csv");
  if (!existsSync(seriesCsv)) {
    throw new Error(`GRID data not found at ${DATA_DIR}. Clone stl-hackathon-2026-grid-starter next to this project or set STL_DATA_DIR.`);
  }
  const validity = new Map<string, boolean>();
  for (const g of parseCsv(readFileSync(path.join(DATA_DIR, "meta", "games.csv"), "utf8"))) {
    if (g.title !== "val") continue;
    const prev = validity.get(g.game_id!);
    validity.set(g.game_id!, (prev ?? true) && g.session_valid === "True");
  }

  const rows: SeriesRow[] = parseCsv(readFileSync(seriesCsv, "utf8"))
    .map((r) => ({
      seriesId: r.series_id!,
      event: r.event!,
      date: (r.scheduled_start ?? "").slice(0, 10),
      teams: r.teams!,
      file: r.file!,
      supplement: r.ability_supplement ?? "",
    }))
    .filter((r) => existsSync(path.join(DATA_DIR, r.file)));
  console.log(`series available locally: ${rows.length}`);

  const maps = new Map<string, MapAccumulator>();
  const report = { series: 0, games: 0, skippedGames: 0, casts: 0, castsWithSupplement: 0, kills: 0 };
  const started = Date.now();

  for (const [i, row] of rows.entries()) {
    const supplement = new Map<string, SupplementCast>();
    if (row.supplement && existsSync(path.join(DATA_DIR, row.supplement))) {
      for await (const line of jsonLines(path.join(DATA_DIR, row.supplement))) {
        const parsed = parseSupplementRow(line);
        if (parsed) supplement.set(parsed[0], parsed[1]);
      }
    }
    const replay = createSeriesReplay(row.seriesId, supplement);
    for await (const env of jsonLines(path.join(DATA_DIR, row.file))) {
      replay.push(env as Parameters<typeof replay.push>[0]);
    }
    const { games, stats } = replay.finish();
    report.series += 1;
    report.casts += stats.casts;
    report.castsWithSupplement += stats.castsWithSupplement;
    report.kills += stats.kills;

    for (const game of games) {
      if (game.rolledBack || !game.mapName || !game.bounds || validity.get(game.gameId) === false || game.rounds.length < 13) {
        report.skippedGames += 1;
        continue;
      }
      report.games += 1;
      let acc = maps.get(game.mapName);
      if (!acc) {
        acc = {
          frame: createMapFrame(game.bounds),
          counts: new Uint32Array(GRID_SIZE * GRID_SIZE),
          plants: [],
          attackerSpawn: [],
          defenderSpawn: [],
          games: [],
        };
        maps.set(game.mapName, acc);
      }
      for (const p of game.positions) addSampleToCounts(acc.counts, GRID_SIZE, toNormalized(acc.frame, p));
      for (const round of game.rounds) {
        for (const p of round.plants) acc.plants.push(toNormalized(acc.frame, p));
        for (const s of round.spawnSamples) {
          (s.side === "attacker" ? acc.attackerSpawn : acc.defenderSpawn).push(toNormalized(acc.frame, s.position));
        }
      }
      const slim: GameReplay = { ...game, positions: [] };
      acc.games.push({ replay: slim, tournament: row.event, circuit: circuitOf(row.event), date: row.date });
    }
    if ((i + 1) % 20 === 0) console.log(`  ${i + 1}/${rows.length} series · ${Math.round((Date.now() - started) / 1000)}s`);
  }

  mkdirSync(path.join(OUT_DIR, "maps"), { recursive: true });
  mkdirSync(path.join(OUT_DIR, "profiles"), { recursive: true });

  const teamGames = new Map<string, { name: string; maps: Map<string, number> }>();
  const focusOpponents = new Set<string>();
  for (const [mapId, acc] of maps) {
    for (const ctx of acc.games) {
      const names = Object.values(ctx.replay.teams);
      const hasFocus = names.some((n) => FOCUS_TEAMS.has(n));
      for (const [teamId, name] of Object.entries(ctx.replay.teams)) {
        const entry = teamGames.get(teamId) ?? { name, maps: new Map() };
        entry.maps.set(mapId, (entry.maps.get(mapId) ?? 0) + 1);
        teamGames.set(teamId, entry);
        if (hasFocus && !FOCUS_TEAMS.has(name)) focusOpponents.add(teamId);
      }
    }
  }

  const catalog: unknown[] = [];
  const mapReport: Record<string, unknown> = {};
  for (const [mapId, acc] of maps) {
    const grid = occupancyFromCounts(acc.counts, GRID_SIZE, { minSamplesPerCell: 3, closingRadius: 1, minComponentCells: 16 });
    const blueprint = deriveBlueprint({
      mapId,
      displayName: displayName(mapId),
      grid,
      plants: acc.plants,
      attackerSpawnSamples: acc.attackerSpawn,
      defenderSpawnSamples: acc.defenderSpawn,
      gameCount: acc.games.length,
    });
    writeFileSync(path.join(OUT_DIR, "maps", `${mapId}.json`), JSON.stringify(blueprint));
    mapReport[mapId] = {
      games: acc.games.length,
      walkableCells: walkableCellCount(grid),
      walls: blueprint.wallSegments.length,
      floorRects: blueprint.floorPolygons.length,
      sites: blueprint.siteZones.map((z) => z.label),
      plants: acc.plants.length,
    };

    for (const [teamId, info] of teamGames) {
      const isFocus = FOCUS_TEAMS.has(info.name);
      if (!isFocus && !focusOpponents.has(teamId)) continue;
      if ((info.maps.get(mapId) ?? 0) < MIN_GAMES_PER_PROFILE) continue;
      const { series, stats } = buildTeamMapProfile({
        teamId,
        teamName: info.name,
        mapId,
        frame: acc.frame,
        grid,
        blueprint,
        games: acc.games,
      });
      const fileName = `${series.seriesId.replace(/[^a-z0-9-]+/gi, "_")}.json`;
      writeFileSync(path.join(OUT_DIR, "profiles", fileName), JSON.stringify(series));
      catalog.push({
        seriesId: series.seriesId,
        file: fileName,
        teamName: series.teamName,
        focus: isFocus ? "cloud9" : "opponent",
        mapId,
        mapName: blueprint.name,
        circuit: series.circuit,
        tournament: series.tournament,
        gridSeriesRef: series.gridSeriesRef,
        opponentName: series.opponentName,
        patch: series.patch,
        date: series.date,
        rounds: stats.rounds,
        stats,
      });
    }
  }

  writeFileSync(path.join(OUT_DIR, "catalog.json"), JSON.stringify({ generatedAt: new Date().toISOString(), source: "GRID (Sky's The Limit 2026 hackathon data, local clone)", profiles: catalog }, null, 1));
  writeFileSync(path.join(OUT_DIR, "ingest-report.json"), JSON.stringify({ ...report, maps: mapReport, profiles: catalog.length }, null, 2));
  console.log(JSON.stringify({ ...report, profiles: catalog.length, seconds: Math.round((Date.now() - started) / 1000) }));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
