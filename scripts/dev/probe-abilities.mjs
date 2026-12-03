// Dev-only: map GRID ability ids to the agents that cast them (reads local data clone).
import { createReadStream, readdirSync } from "node:fs";
import { createZstdDecompress } from "node:zlib";
import { createInterface } from "node:readline";
const D = "../stl-hackathon-2026-grid-starter/val/";
const files = readdirSync(D).filter((f) => f.endsWith(".zst")).slice(0, Number(process.argv[2] ?? 60));
const map = new Map();
for (const f of files) {
  const chars = new Map();
  const rl = createInterface({ input: createReadStream(D + f).pipe(createZstdDecompress()) });
  for await (const line of rl) {
    if (!line) continue;
    for (const e of JSON.parse(line).events) {
      if (e.includesFullState && e.seriesState?.games) {
        for (const g of e.seriesState.games) for (const t of g.teams ?? []) for (const p of t.players ?? []) if (p.character?.name) chars.set(p.id, p.character.name);
      }
      if (e.type === "player-used-ability") {
        const k = e.target.id; const c = chars.get(e.actor.id) ?? "?";
        if (!map.has(k)) map.set(k, new Map());
        map.get(k).set(c, (map.get(k).get(c) ?? 0) + 1);
      }
    }
  }
}
for (const [k, v] of [...map.entries()].sort()) console.log(k, [...v.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c, n]) => `${c}:${n}`).join(" "));
