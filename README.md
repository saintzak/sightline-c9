# Sightline

2D tactical utility heatmaps, raycast Operator sightline profiling, and counter-strat simulation for VALORANT and Game Changers coaches.

Built for **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026** (Category 1: VALORANT & Game Changers + Bonus: Best AI-Powered Workflow Story).

## Core capabilities

1. **2D Gaussian KDE utility heatmap and vector canvas (`src/domain/engines/kdeHeatmap.ts`):**
   Computes continuous kernel density estimates over each map's learned floor, filterable by side, economy tier, tournament stage (period), round phase, agent, utility category, and round clock (`0s-100s`).
2. **DBSCAN signature setup detection (`src/domain/engines/setupCluster.ts`):**
   Groups recurring spatio-temporal utility combinations across rounds, reporting frequency, median trigger timestamp, and opponent round win rate.
3. **Operator tendency and raycast sightline profiler (`src/domain/engines/operatorProfiler.ts`, `sightlineRaycast.ts`):**
   Tracks sniper buy-economy trigger curves, opening duel first-kill conversion, angle predictability (Shannon entropy), Bayesian-smoothed threat scores, and geometrically wall-occluded sightline polygons.
4. **Interactive counter-strat sandbox and coach dossier (`src/domain/engines/counterStrat.ts`):**
   Click directly on the 2D blueprint to place a Counter-Smoke, Flash, or Recon pin. The raycaster recalculates polygon occlusion in milliseconds and reports the share of past Operator duels the smoke would have denied.
   The **scouting report** (Coach Briefing) turns the current filters into a one-page Markdown or print-to-PDF document: scope, data source, a sample size next to every rate, and a caution whenever a slice has fewer than 20 rounds or 10 Operator duels.
5. **Real GRID match data (`scripts/ingest-grid.ts`, `src/data/grid/`):**
   Streams the official hackathon GRID VALORANT feeds plus the ability-position supplement and builds one scouting profile per team and map: Cloud9, Cloud9 GC and every team they faced in the downloaded events. Economy tiers come from round-start team loadout, Operator holders from round-start inventories, opening duels from `player-killed-player` events, and utility from `player-used-ability` joined to the supplement's caster position and aim.
6. **Maps learned from telemetry (`src/data/grid/mapGeometry.ts`):**
   No Riot map art and no hand-placed callouts. Each map's floor is the set of cells where players actually stood across every ingested game; walls are the edge of that floor (and are the same segments the Operator raycaster uses); bomb sites are clusters of spike-plant positions, named by compass direction because GRID does not say which site is A or B.
7. **Zod-validated GRID JSONL and Series State importer (`src/data/gridAdapter.ts`, `/api/grid/import`)** for a coach's own scrim exports.

## JetBrains tooling workflow

- **JetBrains WebStorm:** Shared Run Configurations (`.idea/runConfigurations/Test_Vitest.xml`, `Dev_Server.xml`), a project inspection profile (`.idea/inspectionProfiles/Project_Default.xml`), and HTTP Client collections (`requests/grid-central-data.http`, `requests/local-analytics-api.http`).
- **Junie Lite:** Guided by `.junie/guidelines.md` to add raycast and JSONL edge-case tests. The later real-data work used Claude Code. [`AI_SHOWCASE.md`](./AI_SHOWCASE.md) lists which tool did what, with evidence.

## Data: what is real and what is estimated

| Signal | Source | Notes |
|---|---|---|
| Rounds, sides, winners, plants | GRID series feed | Rounds before the freeze-time snapshot are skipped. |
| Economy tier | Team loadout value when the round goes live | Pistol = rounds 1 and 13; eco < 7,500; force < 19,000; else full buy. These thresholds are Sightline's, not GRID's. |
| Operator rounds and duels | Round-start inventory + kill events | A duel is any kill where an Operator holder is the killer (with the Operator) or the victim. |
| Utility origin and aim | GRID ability supplement | Joined on `grid_event_id`; only `quality: ok` rows. |
| Utility landing point | **Estimated** | Thrown or fired abilities march along the caster's aim until the learned floor ends or a typical range is reached. Map-targeted abilities (sky smokes, Astra stars, drones, Dark Cover) are pinned to the caster, because GRID does not record where they land. |
| Map floor, walls, sites | Learned from GRID positions | Coverage depends on how many games of that map were ingested. |

Profiles come from three sources, best first:

1. **Local GRID cache** (`npm run ingest`, never committed): every cast, kill and round, so every filter works.
2. **Committed aggregates** (`src/data/aggregates/`, what the hosted demo shows): per side and economy tier, plus one slice per tournament stage (all economies), only counts, rates, a smoothed utility density grid, setup summaries (3+ rounds) and Operator anchor summaries (2+ duels). No round, cast or position is stored, and slices under 10 rounds are withheld, so agent, utility and round-clock filters are off in this mode, and a period slice cannot be combined with an economy tier. Format and thresholds: [CONTRACT.md](CONTRACT.md).
3. **Simulated demo series**: seeded random telemetry on hand-drawn schematics, with fictional teams and players, labelled "simulated" everywhere in the UI.

## Quickstart

```bash
npm install
npm run dev:raw    # Standard Next.js dev server on http://localhost:3000
# or: npm run dev  (runs via portless at https://sightline-c9.localhost)
```

### Loading the real GRID data (local only)

The hackathon data is licensed for building your project during the hackathon only and must never be committed. Sightline reads it from a clone next to this repository:

```bash
cd ..
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
cd stl-hackathon-2026-grid-starter
git sparse-checkout set val val-ability-supplements meta   # or pick series files from val/series.csv
cd ../sightline-c9
npm run ingest     # STL_DATA_DIR defaults to ../stl-hackathon-2026-grid-starter
```

`npm run ingest` writes profiles to `.grid-cache/` (gitignored). The workbench lists them first, grouped as Cloud9 and Cloud9 opponents.

`npm run export:aggregates` rebuilds `src/data/aggregates/` from that cache. It refuses to write a profile that still contains per-round or per-event fields.

### Demo video and end-to-end check

With a production build running (`npm run build`, then `SIGHTLINE_DATA_DIR=.no-grid-cache npx next start -p 3914`):

```bash
playwright-cli run-code --filename=scripts/e2e/coach-flow.js   # coach flow at 1440, 768 and 390 px
node scripts/demo/record-demo.mjs                               # scripted demo recording (see the header comment)
```

### Verification commands

```bash
npm run typecheck
npm test           # unit, ingest and API route tests (synthetic fixtures, no GRID data needed)
npm run lint
npm run build
```

## License and legal notice

Licensed under the [MIT License](./LICENSE).

Sightline is an independent open-source coaching tool and is not endorsed by Riot Games. It does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Map layouts are learned from GRID player positions or drawn as original schematics; no Riot artwork is used.

Match data © GRID, provided for the Sky's The Limit 2026 hackathon under its data license. The data is not included in this repository.
