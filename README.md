# Sightline

**Stop scrubbing VODs to guess where a VALORANT or Game Changers opponent plays their Operator.** Sightline turns real GRID match telemetry into concrete defensive and counter-prep decisions in under 60 seconds: run a floor-grid smoke optimizer on the tactical blueprint and immediately measure how much sniper line-of-sight it blocks (model estimate).

- **Live Web App:** https://sightline-c9.vercel.app
- **Demo Video (under 3 min):** https://youtu.be/XWxWvMfWpKE

Built for **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026** (Category 1: VALORANT & Game Changers + Bonus: Best AI-Powered Workflow Story).

## What decisions Sightline answers for coaches

1. **Optimized counter-smoke placement (`src/domain/engines/counterOptimizer.ts`, `sightlineRaycast.ts`, `counterStrat.ts`):**
   Click anywhere on the 2D floor (or run **Auto-Counter Top Op**) to search walkable floor cells and maximize smoke occlusion against precomputed ray-wall distances. Sidebars and reports label projected Op duel win rates and covered-corridor duel counts clearly as **model estimates**.
2. **Self-scout vs opponent-scout perspective:**
   Sightline defaults to **Cloud9 on Haven** (`80` defense / `172` total rounds, `34` symmetric Op duels, `52.9%` Op duel win rate) in **Self-Scout mode**, adapting takeaway guidance to win rate (`<= 35%`, `36-54%`, `>= 55%`). Switching to an opponent preset (**G2 · Haven**, **FlyQuest Red · Haven**, or **Cloud9 GC · Lotus**) flips both takeaways and anchor advice to counter-calling against that team.
3. **Symmetric Operator duel metric & verified A/B/C site zones (`src/data/grid/profileBuilder.ts`, `src/domain/maps/siteLetters.ts`):**
   Counts every kill or death involving a round-start Operator holder symmetrically (rather than weapon-filtering only kills), computes true even-n medians plus early `p25` contact timing and quantized 15-degree duel angle bins, and maps learned compass centroids to verified **A / B / C** site names across all **13 real-data maps** including Summit (`valorant-api.com/v1/maps`).
4. **Habit stability across tournament stages (`src/domain/engines/periodDrift.ts`):**
   Compares chronologically ordered stages (`entry.tournament` order, never raw round count) with two-proportion significance gating (`>= 2 * SE` plus minimum sample guards) and notes round-level clustering so borderline stage deltas are treated as directional.
5. **Action-first scouting report (`CoachBriefingModal.tsx`):**
   Opens directly with up to three **Key takeaways** backed by exact `k/N` sample sizes, discloses caster-pinned abilities where GRID omits landing coordinates, flags slices under `20` rounds or `10` Op duels, and exports as Markdown or print-to-PDF.
6. **Learned map contours without Riot artwork (`src/data/grid/mapGeometry.ts`, `src/domain/maps/wallLoops.ts`):**
   Each of the 13 real-data maps derives its walkable floor and perimeter from GRID player coordinates. Render-time boundary smoothing stays within `<= 1` grid cell Hausdorff distance while raycasting stays anchored to the raw segments.
7. **Honest data sourcing & strict adapter validation (`src/data/gridAdapter.ts`, `src/data/seriesRepository.ts`):**
   Serves non-reconstructable aggregates (`120` team-and-map profiles across `13` maps) on Vercel (guarded by `.vercelignore` and `process.env.VERCEL`), local replay telemetry via `npm run ingest`, labeled simulated demos offline, and amber **`IMPORTED`** tags for unverified JSONL/Series State uploads (strict 12-map validation, missing `round_meta` rejection, `512 KB` body limit).

## JetBrains tooling workflow

- **JetBrains WebStorm 2026.3:** Shared Run Configurations (`.idea/runConfigurations/Test_Vitest.xml`, `Dev_Server.xml`), a 4-rule inspection profile (`.idea/inspectionProfiles/Project_Default.xml`), HTTP Client environments (`requests/http-client.env.json` with `local` / `prod`), `requests/local-analytics-api.http` with `client.test(...)` assertions against real profile IDs, `requests/grid-central-data.http`, and the built-in JetBrains Air plugin (`Agents` tab).
- **Junie Lite via WebStorm Air plugin (5 verified sessions):** Guided by `.junie/guidelines.md` across raycast boundary tests, JSONL validation tests, `selfScoutAnchorAdvice` (commit `74d0151`), strict 12-map + missing `round_meta` adapter validation + `opponentAnchorAdvice` + shared `selectTakeawayAnchor`, and the deterministic floor-grid smoke optimizer `findOptimalSmokePin` (commit `57cf394`). Other replay-ingest, aggregate-export, site-letter, UI, and demo-pipeline sessions used Claude Code and Antigravity. [`AI_SHOWCASE.md`](./AI_SHOWCASE.md) maps every artifact and screenshot honestly.

## Data: what is real and what is estimated

| Signal | Source | Notes |
|---|---|---|
| Rounds, sides, winners, plants | GRID series feed | Rounds before the freeze-time snapshot are skipped. Buy-phase utility casts before barrier drop (~20.3% in a 5-series sample: `1,507 / 7,415` casts) are excluded by the freeze-time gate. |
| Economy tier | Team loadout value when the round goes live | Pistol = rounds 1 and 13; eco < 7,500; force < 19,000; else full buy. Thresholds are Sightline's, not GRID's. |
| Operator rounds and duels | Round-start inventory + kill events | Symmetric Op-holder engagement: any kill or death involving a round-start Operator holder (includes saved Operators from the prior round). |
| Utility origin and aim | GRID ability supplement | Joined on `grid_event_id`; only `quality: ok` rows. |
| Utility landing point | **Estimated** | Thrown or fired abilities march along the caster's aim. Remote and placed abilities (Dark Cover, Sky Smoke, Guided Salvo, Trapwire, Spycam, etc.) are pinned to the cast position because GRID omits landing or placement coordinates; UI cards, reports, and legend disclose this explicitly (`src/domain/abilityLanding.ts`). |
| Map floor, walls, sites | Learned from GRID positions | Mapped to verified A/B/C site letters across all 13 real-data maps (`src/domain/maps/siteLetters.ts`). |
| Counter-smoke denial & projection | **Model estimate** | Ray-wall + circle occlusion computes geometric coverage; duel counts in covered corridors and projected Op duel win rates are proportional heuristics, labeled `(model estimate)`. |

Profiles come from four sources:

1. **Local GRID cache** (`npm run ingest`, never committed, blocked on Vercel): full per-cast/round replay telemetry.
2. **Committed aggregates** (`src/data/aggregates/`, hosted demo): counts, rates, smoothed 8-bit density grids, setup summaries (3+ rounds), and Op anchor summaries (2+ duels); slices under 10 rounds withheld ([CONTRACT.md](CONTRACT.md)).
3. **Imported uploads** (`IMPORTED` badge): user-uploaded Sightline JSONL or minimal Series State snapshots validated with Zod; labeled unverified.
4. **Simulated demo series** (`SIMULATED` badge): seeded demo telemetry on hand-drawn schematics with fictional teams and players.

## Quickstart

Requires **Node.js >= 22.18** (native TypeScript execution for `npm run ingest` and `npm run export:aggregates`).

```bash
npm install
npm run dev:raw    # Standard Next.js dev server on http://localhost:3000
# or: npm run dev  (runs via portless at https://sightline-c9.localhost)
```

### Loading the real GRID data (local only)

```bash
cd ..
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
cd stl-hackathon-2026-grid-starter
git sparse-checkout set val val-ability-supplements meta
cd ../sightline-c9
npm run ingest     # writes .grid-cache/ (gitignored)
npm run export:aggregates
```

### Demo video and end-to-end check

With a production build running (`npm run build`, then `SIGHTLINE_DATA_DIR=.no-grid-cache npx next start -p 3914`):

```bash
# Optional (requires playwright-cli installed globally):
playwright-cli run-code --filename=scripts/e2e/coach-flow.js   # coach flow at 1440, 768 and 390 px
node scripts/demo/record-demo.mjs                               # scripted demo recording
```

### Verification commands

```bash
npm run typecheck
npm test           # 92 unit, geometry, optimizer, layout, stage-shift and API tests across 19 files (Vitest 5)
npm run lint
npm run build
npm audit --omit=optional   # 0 vulnerabilities
```

## License and legal notice

Licensed under the [MIT License](./LICENSE).

Sightline is an independent open-source coaching tool and is not endorsed by Riot Games. It does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Map layouts are learned from GRID player positions or drawn as original schematics; no Riot artwork is used.

Match data copyright GRID, provided for the Sky's The Limit 2026 hackathon under its data license. The data is not included in this repository.
