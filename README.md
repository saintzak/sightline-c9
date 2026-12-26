# Sightline

**Stop scrubbing VODs to prep for a VALORANT or Game Changers opponent.** Sightline turns real GRID match telemetry into a match plan: spot where the enemy Operator holds, drop a crossing counter-smoke timed before early contact, share the exact board state by URL, and export a game plan of up to three Attack and three Defense calls for Discord or print.

- **Live Web App:** https://sightline-c9.vercel.app
- **Demo Video (under 3 min):** https://youtu.be/nbSL7g5Out8

![Sightline crossing counter-smoke optimization on Haven](./docs/screenshots/sightline-hero.jpg)

Built for **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026** (Category 1: VALORANT & Game Changers + Bonus: Best AI-Powered Workflow Story).

## What coaches can do

1. **Block real Operator crossing angles before early contact:** Hit **Auto-Counter** on the landing screen (or run the **2-Smoke Plan**) to place walkable smokes outside the sniper diamond using quantized historical duel directions (`duelAngleBins`) and early `p25` contact timing where a position has enough duels; otherwise it uses the average aim line and the median contact time, and says so. On FlyQuest Red Haven (`A SITE`, `edith`), a single crossing smoke covers `24.5%` of weighted corridors and cuts `7 of 32` mapped duel lines (deploy by `1:25`, before `p25` contact at about `T+18s`), while the **2-Smoke Plan** raises that to `45.7%` and `17 of 32`. A smoke lasts `18s`, so the workbench also says how little of the peek window it covers: about `19%` of that anchor's peeks. Where a wall ends the Operator's view too close for any smoke in front to matter, Auto-Counter smokes the position instead and says so.
2. **Switch from Self-Scout to Match Prep Game Plan:** Sightline lands on **Cloud9 on Haven** in Self-Scout mode (`80` defense / `172` total rounds, `34` symmetric Op duels, `52.9%` Op duel win rate). Open **Coach Briefing -> Match prep** to pair Cloud9 against G2 Esports (or any two teams on the same map) for up to three Attack and three Defense calls, **Copy for Discord**, and **Save Map PNG**. **Show on map** marks the spot a call is about on that team's board, **Back to game plan** returns to the same matchup, and the copied link opens the plan itself.
3. **Spot habits that survive across tournament stages:** The **Shift** tab ranks tournament events chronologically (`G2 Esports · Haven`: 4 stages) and compares two of them, by default the latest two with enough rounds. **Persistent Anti-Strat Targets** come first: setups in the same place with at least half of their abilities in common. Each is named by the abilities both stages share, and extra abilities behind a count are listed. The tab also marks non-significant rate changes as **No clear shift**.
4. **Trust the site names and the sample sizes:** All **13 real-data maps** (including Summit) map learned compass zones to verified **A / B / C** site names (`valorant-api.com/v1/maps`). Win, duel and setup rates show the rounds or duels behind them, thin slices (`< 20` rounds / `< 10` duels) raise caution banners, and a note under the setups says that remote or placed abilities sit where the caster stood, because GRID omits their landing points.
5. **Drop one link straight into team chat:** The **Share** button encodes the active team, side, economy, stage, sidebar tab, and all deployed counter pins directly into the URL so analysts and players open the exact same board with zero login.

## Does the smoke hold up on the next tournament stage?

Not better than a simple rule, so far. The **Counter** tab plans the smoke on earlier stages, tests it on a later one, and compares it with a baseline that drops the smoke halfway along the anchor's average aim line. Across the 120 committed profiles:

| Slice | Profiles tested | Corridors covered: optimizer / baseline | Duel lines cut: optimizer / baseline |
|---|---|---|---|
| Defense, 1 smoke | 31 | 19.1% / 19.3% | 18 / 21 of 66 |
| Defense, 2 smokes | 31 | 28.4% / 27.0% | 29 / 32 of 66 |
| Both sides, 1 smoke | 48 | 15.0% / 15.5% | 35 / 35 of 105 |
| Both sides, 2 smokes | 48 | 24.8% / 26.3% | 53 / 57 of 105 |

On defense with one smoke, the optimizer covers at least half a point more corridor on 7 profiles, less on 3, and is level on 21. The two smokes usually land almost on top of each other (median gap `0.022` map units against a `0.068` smoke radius), which is why they cut nearly the same duel lines. The samples are small, and the published positions are blurred to protect the licensed data, so differences of a few points mean little: a stage qualifies with 5 Operator duels, and only directions with 3 or more duels count as a line. Read the optimizer as a fast way to find a legal, walkable smoke, not as a proven edge over a good default. The card states the result for the profile on screen, losses included.

## Architecture at a glance

```mermaid
flowchart TB
  subgraph local["Local only, never committed"]
    pack["GRID starter pack"] --> ingest["scripts/ingest-grid.ts<br/>seriesReplay, profileBuilder"]
    ingest --> cache[".grid-cache/"]
  end
  cache --> exporter["scripts/export-aggregates.ts<br/>small-group and recovery checks"]
  exporter --> agg["src/data/aggregates/"]
  sim["tournamentTelemetry.ts<br/>simulated teams"] --> repo
  cache -. "local server only" .-> repo["seriesRepository.ts"]
  agg --> repo
  repo --> page["page.tsx, /api/series"]
  page --> bench["SightlineWorkbench.tsx"]
  upload["JSONL upload"] --> adapter["/api/grid/import<br/>gridAdapter.ts, Zod checks"]
  adapter --> bench
  bench <--> engines["src/domain/engines/<br/>heatmap, setups, counters,<br/>holdout, Match Prep"]
  bench --> views["TacticalCanvas, AnalyticsSidebar,<br/>CoachBriefingModal"]
  views --> out["Share link, Map PNG,<br/>Discord, Markdown, print"]
  repo --> api["/api/scout, /api/counter-sim,<br/>/api/briefing"]
  api <--> engines
```

| Layer | Responsibility | Key modules |
|---|---|---|
| Spatial engines | 2D Gaussian KDE, DBSCAN setup clusters, raycast visibility, crossing/on-anchor & 2-smoke optimizer, stage holdout backtest, stage stability, Match Prep planner | `src/domain/engines/` |
| Map & label pipeline | GRID floor/wall derivation, bounded render smoothing (`<= 1` cell Hausdorff), verified 13-map A/B/C site lookup, collision-free badge layout | `src/data/grid/mapGeometry.ts`, `src/domain/maps/`, `src/domain/render/labelLayout.ts` |
| Data & license boundary | Four-tier loader (`grid`, `aggregate`, `imported`, `simulated`), Zod-validated JSONL/Series State import (`512 KB` cap), Vercel cache guard | `src/data/gridAdapter.ts`, `src/data/seriesRepository.ts`, `CONTRACT.md` |
| Workbench UI & export | Next.js 15 App Router, full-state URL sync, interactive HTML5 Canvas, annotated Map PNG export, Discord/Markdown/PDF briefing modal | `src/components/`, `src/domain/urlState.ts` |

## JetBrains tooling workflow

- **JetBrains WebStorm 2026.3:** Shared Run Configurations (`.idea/runConfigurations/Test_Vitest.xml`, `Dev_Server.xml`), a 4-rule inspection profile (`.idea/inspectionProfiles/Project_Default.xml`), HTTP Client environments (`requests/http-client.env.json` with `local` / `prod`), `requests/local-analytics-api.http` with `client.test(...)` assertions, `requests/grid-central-data.http`, and the built-in JetBrains Air plugin (`Agents` tab).
- **Junie Lite via WebStorm Air plugin (8 tasks):** Guided by `.junie/guidelines.md` across raycast tests, JSONL validation tests, `selfScoutAnchorAdvice` (`74d0151`), strict adapter validation + `opponentAnchorAdvice` (`57cf394`), the initial smoke optimizer (`57cf394`), **Task 6 (`630162f`)**, which fixed Task 5's `< radius` smoke overlap bug, added `duelAngleBins` crossing scoring, `p25` early deploy timing, `findOptimalSmokePlan`, and consistent verdict wording, **Task 7 (`2b07ca4`)**, which added the stage holdout backtest, and **Task 8 (`21b9fde`)**, which lets a coach on a phone jump from a setup to the map and back. [`AI_SHOWCASE.md`](./AI_SHOWCASE.md) tells the full story with prompt and result screenshots.

## Data: what is real and what is estimated

| Signal | Source | Notes |
|---|---|---|
| Rounds, sides, winners, plants | GRID series feed | Rounds before the freeze-time snapshot are skipped. Buy-phase utility casts before barrier drop (~20.3% in a 5-series sample: `1,507 / 7,415` casts) are excluded by the freeze-time gate. |
| Economy tier | Team loadout value when the round goes live | Pistol = rounds 1 and 13; eco < 7,500; force < 19,000; else full buy. Thresholds are Sightline's, not GRID's. |
| Operator rounds and duels | Round-start inventory + kill events | Symmetric Op-holder engagement: any kill or death involving a round-start Operator holder (includes saved Operators from the prior round). |
| Utility origin and aim | GRID ability supplement | Joined on `grid_event_id`. 3,604 of 423,327 casts (0.85%) have no `quality: ok` row; they use the player's position and carry no aim. |
| Utility landing point | **Estimated** | Thrown or fired abilities march along the caster's aim. Remote and placed abilities (Dark Cover, Sky Smoke, Guided Salvo, Trapwire, Spycam, etc.) are pinned to the cast position because GRID omits landing or placement coordinates; UI cards, reports, and legend disclose this explicitly (`src/domain/abilityLanding.ts`). |
| Map floor, walls, sites | Learned from GRID positions | Mapped to verified A/B/C site letters across all 13 real-data maps (`src/domain/maps/siteLetters.ts`). |
| Counter-smoke denial & timing | **Geometric coverage** | Crossing smokes score intersections with quantized 30-degree `duelAngleBins` (3+ duels each) before walls and compute combined ray-wall occlusion (capped at 94%). Deploy windows target `p25PeekSec - 3s`. |

Profiles come from four sources:

1. **Local GRID cache** (`npm run ingest`, never committed): full per-cast/round replay telemetry. Shown in development only; a production server needs `SIGHTLINE_SERVE_LOCAL_GRID=1`, and Vercel never serves it.
2. **Committed aggregates** (`src/data/aggregates/`, hosted demo): counts, rates, smoothed density grids in 16 levels, setup summaries (3+ rounds), Op anchor summaries (2+ duels), `p25PeekSec` (4+ duels), and quantized 30-degree `duelAngleBins` (3+ duels); slices under 10 rounds withheld, together with any slice that would let one be computed by subtraction, and mean positions blurred so that subtracting two of them does not locate a single duel. The export also tries to recover cast positions from its own density grids and stops if it finds one ([CONTRACT.md](CONTRACT.md) says what was tested). The hosted demo switches to simulated profiles by itself when judging ends, because the data license ends then.
3. **Imported uploads** (`IMPORTED` badge): Sightline JSONL uploaded in the import dialog, validated with Zod and labeled unverified. Series State snapshots are accepted by the API only (`POST /api/grid/import`). Coordinates run from 0 to 1: on Ascent, Haven, Split, Bind and Lotus they refer to Sightline's own schematic, on the other eight maps to the square around GRID's map bounds. One map per file: mixed maps, repeated rounds and missing results are refused, not guessed.
4. **Simulated demo series** (`SIMULATED` badge): seeded demo telemetry on hand-drawn schematics with fictional teams and players.

## Quickstart

Requires **Node.js >= 22.18** (native TypeScript execution for `npm run ingest` and `npm run export:aggregates`).

```bash
npm install
npm run dev:raw    # Standard Next.js dev server on http://localhost:3000
# or: npm run dev  (via portless at https://sightline-c9.localhost. portless is not a dependency:
#                   install it globally first. With a local GRID cache it serves on 127.0.0.1 only)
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

### Verification commands

```bash
npm run typecheck
npm test           # 274 unit, geometry, optimizer, backtest, Match Prep, disclosure, import, and API tests across 31 files (Vitest 5)
npm run lint
npm run build
npm audit --omit=optional   # 0 vulnerabilities
```

### Demo video and optional E2E script

Start a production build first:

```bash
npm run build
SIGHTLINE_DATA_DIR=.no-grid-cache npx next start -p 3914
# PowerShell: $env:SIGHTLINE_DATA_DIR = ".no-grid-cache"; npx next start -p 3914
```

Then, in a second terminal:

```bash
node scripts/e2e/smoke-deploy.mjs http://localhost:3914          # read-only API, header and data-source check
# Optional (requires playwright-cli installed globally). Open its browser once, then run the flows:
playwright-cli open http://localhost:3914
playwright-cli run-code --filename=scripts/e2e/coach-flow.js   # coach flow at 1440, 768 and 390 px
playwright-cli run-code --filename=scripts/e2e/match-prep-flow.js   # matchup, map buttons, shared plan link
playwright-cli run-code --filename=scripts/e2e/error-flow.js   # failed loads, bad links, blocked clipboard, Space key
playwright-cli run-code --filename=scripts/e2e/keyboard-flow.js   # dialogs, tabs, selected states, copy message
playwright-cli run-code --filename=scripts/e2e/import-flow.js   # own id per upload, side with rounds, Operator flag
playwright-cli run-code --filename=scripts/e2e/small-screen-flow.js   # setup to map and back at 375 and 768 px
node scripts/demo/record-demo.mjs                               # scripted demo recording
```

## License and legal notice

The source code is licensed under the [MIT License](./LICENSE). The MIT License does not cover the files in [`src/data/aggregates/`](./src/data/aggregates/README.md): they are derived from licensed GRID match data and may be used for this hackathon only.

Sightline isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.

Sightline is an independent open-source coaching tool. Interface icons are [Phosphor Icons](https://phosphoricons.com) (MIT). Map layouts are learned from GRID player positions or drawn as original schematics; no Riot artwork is used.

Match data copyright GRID, provided for the Sky's The Limit 2026 hackathon under its data license. Raw match data is not included in this repository; it holds only the team aggregates described above.
