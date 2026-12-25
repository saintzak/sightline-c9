# AI workflow story: building Sightline with WebStorm, Air, and Junie

Write-up for the Best AI-Powered Workflow Story bonus at Cloud9 x JetBrains: Sky's The Limit Hackathon 2026. Every claim below points to a file, commit, or screenshot in this repository.

## At a glance

| Task | Tool | Evidence | Result |
|---|---|---|---|
| Project rules before any delegation | Junie (guidelines file) | [`.junie/guidelines.md`](./.junie/guidelines.md) | Five architecture rules and a three-command check the agent reads first |
| Raycast edge-case tests | Junie Lite in WebStorm Air plugin | [screenshot](./docs/screenshots/junie-air-task1.jpg), `tests/sightlineRaycast.test.ts` | `+48` lines in 1m 10s; `npm test` and `npm run typecheck` pass in the session (historical counts at that time) |
| GRID JSONL validation tests | Junie Lite in WebStorm Air plugin | [screenshot](./docs/screenshots/junie-air-task2.jpg), `tests/gridAdapter.test.ts` | `+40` lines in 44s; 22 tests across 6 files (count at that time), lint and typecheck pass in the session |
| Win-rate-aware self-scout advice | Junie Lite in WebStorm Air plugin | [screenshot](./docs/screenshots/junie-air-task3.jpg), `src/domain/engines/counterStrat.ts`, `tests/coachReport.test.ts`, commit `74d0151` | Pure helper `selfScoutAnchorAdvice` (`+11/-1`) and boundary tests (`+24`) in 1m 56s; 79 tests across 15 files (count at that time) |
| Strict adapter validation and opponent advice | Junie Lite in WebStorm Air plugin | [screenshot](./docs/screenshots/junie-air-task4.jpg), `src/data/gridAdapter.ts`, `src/domain/engines/counterStrat.ts`, `src/components/SightlineWorkbench.tsx`, commit `57cf394` | 12-map validation, missing `round_meta` rejection, `default(false)` duel flags, `opponentAnchorAdvice`, and unified `selectTakeawayAnchor` (`+172/-37` across 5 files; 89 tests across 18 files in session) |
| Deterministic floor-grid smoke optimizer | Junie Lite in WebStorm Air plugin | [screenshot](./docs/screenshots/junie-air-task5.jpg), `src/domain/engines/counterOptimizer.ts`, `tests/counterOptimizer.test.ts`, commit `57cf394` | `findOptimalSmokePin` (`+321` lines), tests (`+139` lines), and workbench wiring (`+6/-18`); 92 tests across 19 files pass |
| Shared IDE configs and HTTP tests | WebStorm 2026.3 | `.idea/runConfigurations/`, `.idea/inspectionProfiles/Project_Default.xml`, `requests/http-client.env.json`, `requests/local-analytics-api.http` | Vitest and dev-server run configs, 4-rule inspection profile (`Eslint`, `TypeScriptValidateTypes`, `JSUnusedLocalSymbols`, `JSUnreachableSwitchBranches`), and `local`/`prod` HTTP Client tests with `client.test(...)` assertions |

Tasks 1 and 2 ran inside WebStorm's built-in JetBrains Air plugin (Agents tab) using Junie Lite on 27 November 2026. Task 3 ran on 17 December 2026. Tasks 4 and 5 ran on 25 December 2026. Screenshots preserve exact agent outputs and test counts from each session.

## 1. Rules first: `.junie/guidelines.md`

Before delegating any task, the repository got a guidelines file with five rules (rule 2 amended December 2026 for render-only wall smoothing):

1. Domain math in `src/domain/` stays pure TypeScript: no React, Next.js, DOM or network imports, normalized `[0, 1]` coordinates, and every engine function must survive empty input without `NaN`.
2. Each map's `wallSegments` array drives both rendering and the raycast engine; visual loop smoothing (`src/domain/maps/wallLoops.ts`) stays strictly bounded within 1 grid cell Hausdorff distance of raw `wallSegments` while `sightlineRaycast.ts` always intersects the exact raw segments.
3. External JSONL and API bodies are validated with Zod and rejected with a `400` that names the failing field.
4. No Riot Games artwork or textures; map visuals are original vector schematics.
5. Secrets such as `GRID_API_KEY` are never hard-coded, logged or sent to the client.

It ends with a verification step: `npm run typecheck`, `npm test`, `npm run lint`, all exiting 0.

## 2. Delegated task (Nov 2026): raycast boundary tests

The sightline engine fails at geometric edges: a ray parallel to a wall (denominator near zero), a counter-smoke placed behind solid cover that must not inflate occlusion, and a zero-radius smoke pin. Junie Lite added all three boundary tests in `tests/sightlineRaycast.test.ts`.

![Junie Lite reporting the raycast edge-case tests in WebStorm](./docs/screenshots/junie-air-task1.jpg)

## 3. Delegated task (Nov 2026): JSONL validation tests

A second session covered `tests/gridAdapter.test.ts`: whitespace-only JSONL must fail with an empty-payload message, and a round timestamp above 120 seconds must fail with the exact line and field.

![Junie Lite reporting the JSONL validation tests in WebStorm](./docs/screenshots/junie-air-task2.jpg)

## 4. Delegated task (Dec 17, 2026): win-rate-aware self-scout takeaway

Reviewing the Cloud9 on Haven self-scout default exposed a coaching flaw in `src/domain/engines/counterStrat.ts`: `generateCoachBriefing` appended `"Keep anti-smoke support or an off-angle ready."` to `keyTakeaways[0]` regardless of win rate. Inside WebStorm 2026.3's Air plugin (`Junie Lite`), we delegated `selfScoutAnchorAdvice(player, kills, duelCount, winPct)` with three ranges (`<= 35`, `36-54`, `>= 55`) and six boundary assertions (`34/35/36/54/55/56`), committed verbatim in `74d0151`.

![Junie Lite inside WebStorm Air plugin implementing selfScoutAnchorAdvice](./docs/screenshots/junie-air-task3.jpg)

## 5. Delegated task (Dec 25, 2026): strict adapter validation and opponent advice

A pre-deadline audit flagged two credibility bugs: `gridAdapter.ts` accepted only 5 maps, defaulted missing `firstContact`/`repositioned` to `true`, silently fell back to `"ascent"` on unknown maps, and fabricated `full_buy / 20000` when `round_meta` was missing; meanwhile `counterStrat.ts` gave fixed `"Deny"` opponent advice regardless of win rate and used two different anchor selectors across the report and Auto-Counter.

Inside WebStorm 2026.3's Air plugin (`Junie Lite`), Task 4 tightened `src/data/gridAdapter.ts` (`+41/-30`), exported `opponentAnchorAdvice` and shared `selectTakeawayAnchor` across `src/domain/engines/counterStrat.ts` (`+20/-3`) and `src/components/SightlineWorkbench.tsx` (`+2/-1`), and expanded `tests/gridAdapter.test.ts` (`+82`) and `tests/coachReport.test.ts` (`+27/-3`). Session reported `89` tests across `18` files, typecheck, lint, and `git diff --check` passing (committed verbatim in `57cf394`).

![Junie Lite inside WebStorm Air plugin implementing strict adapter validation and opponentAnchorAdvice](./docs/screenshots/junie-air-task4.jpg)

## 6. Delegated task (Dec 25, 2026): floor-grid smoke optimizer

Previously `handleAutoCounter` placed a smoke pin at a fixed `0.095` offset along the aim vector without checking walkable floor geometry. In a separate WebStorm 2026.3 Air plugin session (`Junie Lite`), Task 5 built `findOptimalSmokePin` in `src/domain/engines/counterOptimizer.ts` (`+321` lines): precomputes baseline wall-hit distances along the anchor ray fan once, searches a coarse grid restricted to `blueprint.floorPolygons` (with finite aim-corridor fallback), and picks the walkable candidate maximizing duel-corridor smoke occlusion. Wired into `SightlineWorkbench.tsx` (`+6/-18`) with `tests/counterOptimizer.test.ts` (`+139`), raising the suite to `92` tests across `19` files (committed verbatim in `57cf394`).

On the FlyQuest Red Haven profile (`A SITE`, `edith`), the optimizer raised `A SITE` smoke coverage to **`100%`** (`94%` combined capped denial, `est. 14/15` duels in covered corridors, model estimate) and **`24.6%`** across all `64` duels.

![Junie Lite inside WebStorm Air plugin implementing findOptimalSmokePin](./docs/screenshots/junie-air-task5.jpg)

## 7. Honest tool attribution

| Area | Primary Tool | Repository Evidence |
|---|---|---|
| Raycast & JSONL edge tests, self-scout/opponent win-rate advice, strict 12-map + `round_meta` adapter, floor-grid smoke optimizer | **JetBrains WebStorm 2026.3 Air plugin + Junie Lite** (5 sessions) | `docs/screenshots/junie-air-task1..5.jpg`, `src/domain/engines/counterOptimizer.ts`, commits `74d0151`, `57cf394` (`~725+` added/edited lines across tests, domain engines, and workbench wiring) |
| Run configs, 4-rule inspection profile, HTTP Client tests (`local`/`prod`) | **JetBrains WebStorm 2026.3** | `.idea/runConfigurations/`, `.idea/inspectionProfiles/Project_Default.xml`, `requests/http-client.env.json`, `requests/local-analytics-api.http` |
| GRID replay ingest, aggregate snapshots, stage-shift analytics, bounded wall smoothing, label layout, A/B/C site mapping, symmetric Op duels, caster-pinned & `IMPORTED` disclosures, UI polish, demo pipeline | **Claude Code & Antigravity** | `src/data/grid/`, `src/domain/maps/`, `src/domain/render/`, `src/domain/abilityLanding.ts`, `src/components/`, `scripts/`, commits `923e5cd`, `ed9c1fb` |

## 8. Where decisions stayed with a person

- Reviewing and re-running the audit fixes through WebStorm Air + Junie Lite (Tasks 3, 4, and 5) and verifying real-map site-letter orientation against `valorant-api.com/v1/maps` world coordinates (`src/domain/maps/siteLetters.ts`).
- Hand-drawn normalized wall polygons for five schematic maps (`src/domain/maps/blueprints.ts`).
- Bayesian-smoothed threat scoring in `src/domain/engines/operatorProfiler.ts` using `(kills + 1) / (count + 2)`.
- Publishing only non-reconstructable aggregates and enforcing small-cell thresholds (`CONTRACT.md`) plus the `process.env.VERCEL` / `.vercelignore` cache guard.
