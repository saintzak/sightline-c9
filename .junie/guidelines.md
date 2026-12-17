# JetBrains Junie Guidelines: Sightline (`cloud9-jetbrains-2026`)

## Project Overview
Sightline is a VALORANT and Game Changers tactical coaching workbench built for the Cloud9 x JetBrains: Sky's The Limit Hackathon 2026. It combines a 2D Utility Placement & Signature Setup Engine, an Operator Tendency & Sightline Profiler, an Interactive Counter-Strat Sandbox, and a GRID Esports data adapter.

## Architectural Rules
1. **Pure Domain Math (`src/domain/`):**
   - Keep `src/domain/types.ts`, `src/domain/maps/`, and `src/domain/engines/` free of React, Next.js, DOM, or network dependencies.
   - All spatial coordinates use normalized map space `[0, 1] x [0, 1]`.
   - Every engine function must handle empty input arrays (`rounds.length === 0`, `events.length === 0`) without throwing or producing `NaN` / `Infinity`.
2. **Single Source of Map Geometry (`src/domain/maps/`):**
   - Both HTML5 Canvas architectural blueprint rendering and `sightlineRaycast.ts` wall-intersection math read from each map's `wallSegments` array.
   - Visual rendering may trace and simplify closed learned boundary loops via `wallLoops.ts` ONLY when verified non-crossing and within `<= 1` grid cell Hausdorff distance of raw `wallSegments`, while `sightlineRaycast.ts` always intersects the unmodified `wallSegments`. Never duplicate hand-placed wall coordinates in UI components.
3. **Strict Validation (`src/data/gridAdapter.ts` & `src/app/api/`):**
   - Validate all external JSONL payloads and API request bodies with `zod`.
   - Return clear `400` JSON errors with actionable field paths on invalid payloads.
4. **Riot Games IP Safety:**
   - Do not add copyrighted Riot Games splash art, logos, or game textures. Keep all map visuals procedural vector schematics.
5. **Security & Secrets:**
   - Never hardcode or log `GRID_API_KEY` or read `.env.local` into client bundles.

## Verification Before Finishing Any Task
Run all three checks and confirm exit code 0:
1. `npm run typecheck`
2. `npm test`
3. `npm run lint`
