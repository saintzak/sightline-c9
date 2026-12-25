// Dev-only schema probe for the local GRID data clone. Prints shapes, never whole envelopes.
import { readFileSync } from "node:fs";
import { zstdDecompressSync } from "node:zlib";
import path from "node:path";

const dataDir = process.env.STL_DATA_DIR ?? path.resolve("..", "stl-hackathon-2026-grid-starter");
const seriesId = process.argv[2] ?? "2843062";
const mode = process.argv[3] ?? "types";

function readLines(file) {
  return zstdDecompressSync(readFileSync(file)).toString("utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function shape(value, depth = 0, maxDepth = 3) {
  if (value === null || typeof value !== "object") return typeof value === "string" ? `str(${String(value).slice(0, 24)})` : String(value);
  if (Array.isArray(value)) return value.length === 0 ? "[]" : `[${value.length}x ${depth >= maxDepth ? "..." : shape(value[0], depth + 1, maxDepth)}]`;
  if (depth >= maxDepth) return `{${Object.keys(value).join(",")}}`;
  return `{ ${Object.entries(value).map(([k, v]) => `${k}: ${shape(v, depth + 1, maxDepth)}`).join(", ")} }`;
}

const envelopes = readLines(path.join(dataDir, "val", `events_${seriesId}_grid.jsonl.zst`));
const events = envelopes.flatMap((env) => env.events.map((e) => ({ env, e })));

if (mode === "types") {
  const counts = new Map();
  for (const { e } of events) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  console.log(envelopes.length, "envelopes", events.length, "events");
  console.log([...counts.entries()].sort((a, b) => b[1] - a[1]));
} else if (mode === "sample") {
  const type = process.argv[4];
  const depth = Number(process.argv[5] ?? 3);
  const hit = events.find(({ e }) => e.type === type);
  if (!hit) throw new Error(`no event of type ${type}`);
  const { seriesStateDelta, ...withState } = hit.e;
  const rest = { ...withState, seriesState: "(omitted)" };
  console.log(shape(rest, 0, depth));
  console.log("DELTA", shape(seriesStateDelta, 0, depth));
} else if (mode === "full") {
  const hit = events.filter(({ e }) => e.includesFullState).at(Number(process.argv[4] ?? -1));
  const state = hit.e.seriesState;
  const game = state.games.at(-1);
  console.log("SERIES", Object.keys(state));
  console.log("GAME", shape({ ...game, teams: undefined, segments: undefined }, 0, 2));
  console.log("TEAM", shape({ ...game.teams[0], players: undefined }, 0, 2));
  console.log("PLAYER", shape(game.teams[0].players[0], 0, 3));
  console.log("SEGMENT", game.segments?.length, shape(game.segments?.[0], 0, 3));
} else if (mode === "supp") {
  const rows = readLines(path.join(dataDir, "val-ability-supplements", `${seriesId}.jsonl.zst`));
  console.log(rows.length, "casts");
  console.log(shape(rows[0], 0, 3));
  const q = new Map();
  for (const r of rows) q.set(r.quality, (q.get(r.quality) ?? 0) + 1);
  console.log("quality", [...q.entries()]);
}
