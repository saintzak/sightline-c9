# Sightline

**Stop scrubbing VODs to guess where a VALORANT or Game Changers opponent plays their Operator.** Sightline turns real GRID match telemetry into concrete defensive and counter-prep decisions in under 60 seconds: drop a smoke pin on the tactical blueprint and immediately measure how much sniper line-of-sight and historical first-kill threat it blocks.

- **Live Web App:** https://sightline-c9.vercel.app
- **Demo Video (under 3 min):** https://youtu.be/xppH8ajjlq0

Built for **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026** (Category 1: VALORANT & Game Changers + Bonus: Best AI-Powered Workflow Story).

## What decisions Sightline answers for coaches

1. **Counter-smoke placement under real geometry (`src/domain/engines/sightlineRaycast.ts`, `counterStrat.ts`):**
   Click on the 2D tactical floor to drop a hypothetical smoke, flash, or recon pin. Sightline casts visibility rays against map walls and circular utility occluders to calculate the exact share of an opponent Operator corridor smoked off and historical duels denied, down to the round-clock deploy target.
2. **Self-scout vs opponent-scout perspective:**
   Sightline defaults to **Cloud9 on Haven** (`80` defense / `172` total rounds, `7` active Operator positions) in **Self-Scout mode** so staff immediately see what opponents can exploit against Cloud9. Switching to an opponent preset (**G2 · Haven**, **FlyQuest Red · Haven**, or **Cloud9 GC · Lotus**) flips the briefing language to counter-calling against that team.
3. **Habit stability across tournament stages (`src/domain/engines/periodDrift.ts`):**
   Compares chronologically ordered stages (`entry.tournament` order, never raw round-count order) with two-proportion significance gating (`>= 2 * SE` plus minimum sample guards) to separate persistent repeated setups and genuine economy shifts from small-sample noise.
4. **Action-first scouting report (`CoachBriefingModal.tsx`):**
   Opens directly with up to three **Key takeaways** backed by exact `k/N` sample sizes, flags any slice under `20` rounds or `10` Operator duels, and exports as clean Markdown or print-to-PDF.
5. **Plain-English tactical workbench backed by real spatial math:**
   Primary controls and readouts speak coaching language (**Utility Density**, **Repeated Setups**, **Sniper Positions**, **Projected Op First-Kill**), while tooltips and domain engines expose the underlying **2D Gaussian KDE**, **2-step spatio-temporal DBSCAN**, and **raycast polygon clipping** (`src/domain/engines/`).
6. **Learned map contours without Riot artwork (`src/data/grid/mapGeometry.ts`, `src/domain/maps/wallLoops.ts`):**
   Each of the 13 real-data maps derives its walkable floor and wall perimeter from GRID player coordinates and clusters spike plants into compass-named zones. Render-time boundary smoothing uses Ramer-Douglas-Peucker within `<= 1` grid cell Hausdorff distance while raycasting stays anchored to the raw segments.
7. **Three-source data layer & Zod-validated custom GRID JSONL (`src/data/gridAdapter.ts`, `src/data/seriesRepository.ts`):**
   Reads full replay telemetry when ingested locally, non-reconstructable aggregates (`120` team-and-map profiles across `13` maps) in the hosted demo, and labeled simulated series as an offline fallback.

## JetBrains tooling workflow

- **JetBrains WebStorm 2026.3 (`plugins/air-plugin`):** Shared Run Configurations (`.idea/runConfigurations/Test_Vitest.xml`, `Dev_Server.xml`), a project inspection profile (`.idea/inspectionProfiles/Project_Default.xml`), HTTP Client collections (`requests/grid-central-data.http`, `requests/local-analytics-api.http`), and the built-in JetBrains Air plugin (`Agents` tab).
- **Junie Lite via WebStorm Air plugin:** Guided by `.junie/guidelines.md` across three verified tasks: raycast edge-case tests (`tests/sightlineRaycast.test.ts`), GRID JSONL validation tests (`tests/gridAdapter.test.ts`), and win-rate-aware self-scout Operator takeaway logic (`selfScoutAnchorAdvice` in `src/domain/engines/counterStrat.ts` plus boundary tests in `tests/coachReport.test.ts`, commit `74d0151`). Real-data ingest, aggregate export, stage-shift analytics, bounded wall smoothing, and UI layout updates used Claude Code and Antigravity. [`AI_SHOWCASE.md`](./AI_SHOWCASE.md) separates each session and screenshot transparently.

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
npm test           # 79 unit, geometry, layout, stage-shift and API tests across 15 files
npm run lint
npm run build
```

## License and legal notice

Licensed under the [MIT License](./LICENSE).

Sightline is an independent open-source coaching tool and is not endorsed by Riot Games. It does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Map layouts are learned from GRID player positions or drawn as original schematics; no Riot artwork is used.

Match data copyright GRID, provided for the Sky's The Limit 2026 hackathon under its data license. The data is not included in this repository.
