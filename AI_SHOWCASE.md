# AI workflow story: building Sightline with WebStorm, Air, and Junie

Write-up for the Best AI-Powered Workflow Story bonus at Cloud9 x JetBrains: Sky's The Limit Hackathon 2026. Every claim below points to a file, commit, or screenshot in this repository.

## At a glance

| Task | Tool | Evidence | Result |
|---|---|---|---|
| Project rules before any delegation | Junie (guidelines file) | [`.junie/guidelines.md`](./.junie/guidelines.md) | Five architecture rules and a three-command check the agent reads first |
| Raycast edge-case tests | Junie Lite in WebStorm Air plugin | [screenshot](./docs/screenshots/junie-air-task1.jpg), `tests/sightlineRaycast.test.ts` | Agent reports `+48` lines in 1m 10s; `npm test` and `npm run typecheck` pass in the session |
| GRID JSONL validation tests | Junie Lite in WebStorm Air plugin | [screenshot](./docs/screenshots/junie-air-task2.jpg), `tests/gridAdapter.test.ts` | Agent reports `+40` lines in 44s; 22 tests across 6 files, lint and typecheck pass in the session |
| Win-rate-aware self-scout advice | Junie Lite in WebStorm Air plugin | [screenshot](./docs/screenshots/junie-air-task3.jpg), `src/domain/engines/counterStrat.ts`, `tests/coachReport.test.ts`, commit `74d0151` | Pure helper `selfScoutAnchorAdvice` (`+11/-1`) and boundary tests (`+24`) in 1m 56s; 79 tests across 15 files, typecheck and lint pass |
| Shared editor setup | WebStorm 2026.3 | `.idea/runConfigurations/`, `.idea/inspectionProfiles/`, `requests/*.http` | Vitest and dev-server run configurations, a project inspection profile, and HTTP Client collections for GRID Central Data and local API routes |

Tasks 1 and 2 ran inside WebStorm's built-in JetBrains Air plugin (`air-plugin`, Agents tab) using Junie Lite on 27 November 2026. Task 3 ran in WebStorm 2026.3's Air plugin using Junie Lite on 17 December 2026 after the real-data and coaching-workflow upgrades. Screenshots preserve exact agent outputs and test counts from each session.

## 1. Rules first: `.junie/guidelines.md`

Before delegating any task, the repository got a guidelines file with five rules (rule 2 amended December 2026 for render-only wall smoothing):

1. Domain math in `src/domain/` stays pure TypeScript: no React, Next.js, DOM or network imports, normalized `[0, 1]` coordinates, and every engine function must survive empty input without `NaN`.
2. Each map's `wallSegments` array drives both rendering and the raycast engine; visual loop smoothing (`src/domain/maps/wallLoops.ts`) stays strictly bounded within 1 grid cell Hausdorff distance of raw `wallSegments` while `sightlineRaycast.ts` always intersects the exact raw segments.
3. External JSONL and API bodies are validated with Zod and rejected with a `400` that names the failing field.
4. No Riot Games artwork or textures; map visuals are original vector schematics.
5. Secrets such as `GRID_API_KEY` are never hard-coded, logged or sent to the client.

It ends with a verification step: `npm run typecheck`, `npm test`, `npm run lint`, all exiting 0. The screenshots show the agent running them before handing the change back: test and typecheck in the first, test, lint and typecheck in the second.

## 2. Delegated task: raycast boundary tests

The sightline engine fails at geometric edges: a ray parallel to a wall (denominator near zero), a counter-smoke placed behind solid cover that must not inflate occlusion, and a zero-radius smoke pin. The task given to Junie Lite:

> Following `.junie/guidelines.md`, add 3 edge-case unit tests to `tests/sightlineRaycast.test.ts` covering: (1) a ray parallel to a wall segment returning null, (2) a counter-smoke placed behind a wall producing 0% occlusion, and (3) a zero-radius smoke pin returning null. Run `npm test` and `npm run typecheck` to verify.

The three tests are in the file today under these names: "returns null when the ray is parallel to a wall segment", "produces 0% occlusion when counter-smoke is behind a wall", and "returns null for a zero-radius smoke pin".

![Junie Lite reporting the raycast edge-case tests in WebStorm](./docs/screenshots/junie-air-task1.jpg)

## 3. Delegated task: JSONL validation tests

A second task covered `tests/gridAdapter.test.ts`: whitespace-only JSONL must fail with an empty-payload message, and a round timestamp above 120 seconds must fail with the exact line and field. Both tests exist in the file ("rejects whitespace-only JSONL with an empty-payload error" and "reports the exact line number when timestampSec exceeds 120").

![Junie Lite reporting the JSONL validation tests in WebStorm](./docs/screenshots/junie-air-task2.jpg)

## 4. Delegated task (Dec 2026): win-rate-aware self-scout takeaway

Reviewing the Cloud9 on Haven self-scout default (`80` defense rounds, `OXY` winning `1` of `7` opening duels on `E SITE`) exposed a coaching flaw in `src/domain/engines/counterStrat.ts`: `generateCoachBriefing` appended `"Keep anti-smoke support or an off-angle ready."` to `keyTakeaways[0]` even when the sniper lost that angle. Advising staff to hold a `14.3%` opening-duel spot contradicts the numbers.

Inside WebStorm `2026.3.0.1` (Agents tab / built-in JetBrains Air plugin, `Junie Lite`, governed by `.junie/guidelines.md`), we delegated the fix strictly scoped to `src/domain/engines/counterStrat.ts` and `tests/coachReport.test.ts`:

> Extract a pure helper `selfScoutAnchorAdvice(player, kills, duelCount, winPct)` with three outcome ranges (`<= 35` rotate off or pair support to trade; `36-54` coin-flip timing or utility variation; `>= 55` keep anti-smoke support or an off-angle ready), keep the takeaway prefix and non-self-scout `Deny` branch unchanged, add `34/35/36/54/55/56` boundary tests, and verify typecheck, Vitest, and ESLint.

Junie Lite delivered `selfScoutAnchorAdvice` (`+11 -1` lines in `src/domain/engines/counterStrat.ts`) and six exact boundary assertions (`+24` lines in `tests/coachReport.test.ts`) in `1m 56s`, reported all `79` tests across `15` files plus `typecheck` and `lint` passing, and was committed verbatim in `74d0151`.

![Junie Lite inside WebStorm Air plugin implementing selfScoutAnchorAdvice](./docs/screenshots/junie-air-task3.jpg)

## 5. Work built with Claude Code and Antigravity

Between the 27 November and 17 December JetBrains WebStorm/Air sessions, the move from simulated data to real GRID telemetry, coaching-workflow upgrades, and Obsidian Graphite UI cleanup used Claude Code and Antigravity rather than JetBrains tools:

- A replay-to-profile ingest for the public GRID starter data, with Operator and ability-cast reconstruction (`src/data/grid/`, `tests/gridIngest.test.ts`).
- Aggregate snapshots that can be committed without redistributing the licensed data, with their format and thresholds written down in [`CONTRACT.md`](./CONTRACT.md) (`tests/aggregateExport.test.ts`).
- The one-page scouting report with sample sizes, small-sample warnings, priority-ordered Key Takeaways, self-scout vs opponent-scout framing, and a period filter (`tests/coachReport.test.ts`, `tests/periodFilter.test.ts`).
- Chronological stage-to-stage habit stability (`src/domain/engines/periodDrift.ts`), Quick Scout presets (`src/domain/featuredProfiles.ts`), bounded wall-loop simplification (`src/domain/maps/wallLoops.ts`), unified collision-free canvas label layout (`src/domain/render/labelLayout.ts`), and tactical workbench layout refinement.

These changes followed the same pure-domain architecture guidelines and test-first verification, and remain cleanly separated from the JetBrains WebStorm Air plugin + Junie Lite sessions documented in sections 2, 3, and 4.

## 6. Where decisions stayed with a person

- Hand-drawn normalized wall polygons and callouts for five maps (Ascent, Haven, Split, Bind, Lotus) in `src/domain/maps/blueprints.ts`. They drive the simulated series; real-data profiles use floors learned from GRID positions (`src/data/grid/mapGeometry.ts`).
- Bayesian-smoothed threat scoring in `src/domain/engines/operatorProfiler.ts`, using `(kills + 1) / (count + 2)` so that a one-duel, 100% first-kill outlier cannot outrank an anchor with several duels.
- What may be published: the choice to ship only aggregates, and the thresholds that hide small groups, follow a reading of the GRID license in `CONTRACT.md` that a person has to own.
