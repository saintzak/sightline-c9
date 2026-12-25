# Sightline

**Stop scrubbing VODs to prep for a VALORANT or Game Changers opponent.** Sightline turns real GRID match telemetry into a Tuesday match plan in under 60 seconds: spot where the enemy Operator holds, drop a crossing counter-smoke timed before early contact, share the exact board state by URL, and export a 3+3 game plan for Discord or print.

- **Live Web App:** https://sightline-c9.vercel.app
- **Demo Video (under 3 min):** https://youtu.be/XWxWvMfWpKE

![Sightline crossing counter-smoke optimization on Haven](./docs/screenshots/sightline-hero.jpg)

Built for **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026** (Category 1: VALORANT & Game Changers + Bonus: Best AI-Powered Workflow Story).

## What coaches can do in 60 seconds

1. **Block real Operator crossing angles before early contact:** Hit **Auto-Counter** on the landing screen (or run the **2-Smoke Plan**) to place walkable smokes outside the sniper diamond using quantized historical duel directions (`duelAngleBins`) and early `p25` contact timing. On FlyQuest Red Haven (`A SITE`, `edith`), a single crossing smoke covers `24.5%` of weighted corridors and cuts `7 of 32` mapped duel lines (deploy by `1:25`, before `p25` contact at `T+17.8s`), while the **2-Smoke Plan** raises that to `45.7%` and `17 of 32`. A smoke lasts `18s`, so the workbench also says how little of the peek window it covers: about `18%` of that anchor's peeks.
2. **Switch from Self-Scout to Match Prep Game Plan:** Sightline lands on **Cloud9 on Haven** in Self-Scout mode (`80` defense / `172` total rounds, `34` symmetric Op duels, `52.9%` Op duel win rate). Open **Coach Briefing -> Match prep** to pair Cloud9 against G2 Esports (or any two teams on the same map) for three Attack calls, three Defense calls, **Copy for Discord**, and **Save Map PNG**.
3. **Spot habits that survive across tournament stages:** The **Shift** tab ranks tournament events chronologically (`G2 Esports · Haven`: 4 stages) and surfaces **Persistent Anti-Strat Targets** first, flagging setups that repeat across events while marking non-significant rate changes honestly as **No clear shift**.
4. **Trust the site names and the sample sizes:** All **13 real-data maps** (including Summit) map learned compass zones to verified **A / B / C** site names (`valorant-api.com/v1/maps`). Every rate prints its `k/N` sample count, thin slices (`< 20` rounds / `< 10` duels) raise caution banners, and a note under the setups says that remote or placed abilities sit where the caster stood, because GRID omits their landing points.
5. **Drop one link straight into team chat:** The **Share** button encodes the active team, side, economy, stage, sidebar tab, and all deployed counter pins directly into the URL so analysts and players open the exact same board with zero login.

## Does the smoke hold up on the next tournament stage?

Not better than a simple rule, so far. The **Counter** tab plans the smoke on earlier stages, tests it on a later one, and compares it with a baseline that drops the smoke halfway along the anchor's average aim line. Across the 120 committed profiles:

| Slice | Profiles tested | Corridors covered: optimizer | Corridors covered: baseline | Duel lines cut (both) |
|---|---|---|---|---|
| Defense, 1 smoke | 39 | 15.1% | 16.8% | 21 of 75 |
| Defense, 2 smokes | 39 | 27.1% | 27.9% | 34 of 75 |
| Both sides, 1 smoke | 48 | 14.4% | 14.7% | 28 of 105 |
| Both sides, 2 smokes | 48 | 26.6% | 25.5% | 53 of 105 |

On defense with one smoke, the optimizer is ahead by more than half a point on 5 profiles, behind on 8, and level on 26. The two smokes usually land almost on top of each other (median gap `0.025` map units against a `0.068` smoke radius), which is why they cut the same duel lines. The samples are small: a stage qualifies with 5 Operator duels, and only directions with 3 or more duels count as a line. Read the optimizer as a fast way to find a legal, walkable smoke, not as a proven edge over a good default. The card states the result for the profile on screen, losses included.

## Architecture at a glance

| Layer | Responsibility | Key modules |
|---|---|---|
| Spatial engines | 2D Gaussian KDE, DBSCAN setup clusters, raycast visibility, crossing/on-anchor & 2-smoke optimizer, stage holdout backtest, stage stability, 3+3 Match Prep planner | `src/domain/engines/` |
| Map & label pipeline | GRID floor/wall derivation, bounded render smoothing (`<= 1` cell Hausdorff), verified 13-map A/B/C site lookup, collision-free badge layout | `src/data/grid/mapGeometry.ts`, `src/domain/maps/`, `src/domain/render/labelLayout.ts` |
| Data & license boundary | Four-tier loader (`grid`, `aggregate`, `imported`, `simulated`), Zod-validated JSONL/Series State import (`512 KB` cap), Vercel cache guard | `src/data/gridAdapter.ts`, `src/data/seriesRepository.ts`, `CONTRACT.md` |
| Workbench UI & export | Next.js 15 App Router, full-state URL sync, interactive HTML5 Canvas, annotated Map PNG export, Discord/Markdown/PDF briefing modal | `src/components/`, `src/domain/urlState.ts` |

## JetBrains tooling workflow

- **JetBrains WebStorm 2026.3:** Shared Run Configurations (`.idea/runConfigurations/Test_Vitest.xml`, `Dev_Server.xml`), a 4-rule inspection profile (`.idea/inspectionProfiles/Project_Default.xml`), HTTP Client environments (`requests/http-client.env.json` with `local` / `prod`), `requests/local-analytics-api.http` with `client.test(...)` assertions, `requests/grid-central-data.http`, and the built-in JetBrains Air plugin (`Agents` tab).
- **Junie Lite via WebStorm Air plugin (7 sessions):** Guided by `.junie/guidelines.md` across raycast tests, JSONL validation tests, `selfScoutAnchorAdvice` (`74d0151`), strict adapter validation + `opponentAnchorAdvice` (`57cf394`), the initial smoke optimizer (`57cf394`), **Task 6 (`630162f`)**, which fixed Task 5's `< radius` smoke overlap bug, added `duelAngleBins` crossing scoring, `p25` early deploy timing, `findOptimalSmokePlan`, and consistent verdict wording, and **Task 7 (`2b07ca4`)**, which added the stage holdout backtest. [`AI_SHOWCASE.md`](./AI_SHOWCASE.md) tells the full story with prompt and result screenshots.

## Data: what is real and what is estimated

| Signal | Source | Notes |
|---|---|---|
| Rounds, sides, winners, plants | GRID series feed | Rounds before the freeze-time snapshot are skipped. Buy-phase utility casts before barrier drop (~20.3% in a 5-series sample: `1,507 / 7,415` casts) are excluded by the freeze-time gate. |
| Economy tier | Team loadout value when the round goes live | Pistol = rounds 1 and 13; eco < 7,500; force < 19,000; else full buy. Thresholds are Sightline's, not GRID's. |
| Operator rounds and duels | Round-start inventory + kill events | Symmetric Op-holder engagement: any kill or death involving a round-start Operator holder (includes saved Operators from the prior round). |
| Utility origin and aim | GRID ability supplement | Joined on `grid_event_id`; only `quality: ok` rows. |
| Utility landing point | **Estimated** | Thrown or fired abilities march along the caster's aim. Remote and placed abilities (Dark Cover, Sky Smoke, Guided Salvo, Trapwire, Spycam, etc.) are pinned to the cast position because GRID omits landing or placement coordinates; UI cards, reports, and legend disclose this explicitly (`src/domain/abilityLanding.ts`). |
| Map floor, walls, sites | Learned from GRID positions | Mapped to verified A/B/C site letters across all 13 real-data maps (`src/domain/maps/siteLetters.ts`). |
| Counter-smoke denial & timing | **Geometric coverage** | Crossing smokes score intersections with quantized 30-degree `duelAngleBins` (3+ duels each) before walls and compute combined ray-wall occlusion (capped at 94%). Deploy windows target `p25PeekSec - 3s`. |

Profiles come from four sources:

1. **Local GRID cache** (`npm run ingest`, never committed, blocked on Vercel): full per-cast/round replay telemetry.
2. **Committed aggregates** (`src/data/aggregates/`, hosted demo): counts, rates, smoothed 8-bit density grids, setup summaries (3+ rounds), Op anchor summaries (2+ duels), `p25PeekSec` (4+ duels), and quantized 30-degree `duelAngleBins` (3+ duels); slices under 10 rounds withheld ([CONTRACT.md](CONTRACT.md)).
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

### Verification commands

```bash
npm run typecheck
npm test           # 117 unit, geometry, optimizer, backtest, Match Prep, URL state, and API tests across 22 files (Vitest 5)
npm run lint
npm run build
npm audit --omit=optional   # 0 vulnerabilities
```

### Demo video and optional E2E script

With a production build running (`npm run build`, then `SIGHTLINE_DATA_DIR=.no-grid-cache npx next start -p 3914`):

```bash
# Optional (requires playwright-cli installed globally):
playwright-cli run-code --filename=scripts/e2e/coach-flow.js   # coach flow at 1440, 768 and 390 px
node scripts/demo/record-demo.mjs                               # scripted demo recording
```

## License and legal notice

Licensed under the [MIT License](./LICENSE).

Sightline is an independent open-source coaching tool and is not endorsed by Riot Games. It does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Map layouts are learned from GRID player positions or drawn as original schematics; no Riot artwork is used.

Match data copyright GRID, provided for the Sky's The Limit 2026 hackathon under its data license. The data is not included in this repository.
