# AI-powered workflow story: building Sightline with JetBrains WebStorm, Air, and Junie

Submission write-up for the **Best AI-Powered Workflow Story** bonus category at Cloud9 x JetBrains: Sky's The Limit Hackathon 2026.

## 1. Starting with project rules in `.junie/guidelines.md`

Before handing any coding task to JetBrains Junie inside JetBrains Air, I wrote [`.junie/guidelines.md`](./.junie/guidelines.md) to define five hard boundaries for the repository:

- Keep all spatial math in `src/domain/engines/` as pure TypeScript with no React, Next.js, or DOM imports.
- Share one single `wallSegments` array between the 2D Canvas renderer and the raycast visibility engine so visual walls and math walls stay identical.
- Validate all incoming GRID JSONL and API payloads with Zod and return clear field errors.
- Avoid Riot Games copyrighted textures or splash art; draw original architectural vector map blueprints instead.
- Verify every change with `npm run typecheck`, `npm test`, and `npm run lint`.

Having those constraints in place meant Junie did not waste iterations mocking React components or introducing loose `any` types when writing geometry tests.

## 2. Running JetBrains Air and Junie Lite in WebStorm 2026.3

Sightline was opened and configured in **JetBrains WebStorm 2026.3.0.1** (Non-Commercial license) with shared Run Configurations in `.idea/runConfigurations/` (`Test_Vitest.xml` and `Dev_Server.xml`), project inspections in `.idea/inspectionProfiles/Project_Default.xml`, and API request collections in `requests/local-analytics-api.http` and `requests/grid-central-data.http`.

### Delegated task 1: raycast geometry boundary hardening

The trickiest failure modes in a 2D tactical sightline engine happen at geometric edge cases: a ray running parallel to a wall segment (denominator near zero), a counter-smoke placed behind solid cover that must not inflate occlusion percentages, and a degenerate zero-radius smoke pin.

Inside **JetBrains Air** using **Junie Lite**, I assigned a focused task referencing `.junie/guidelines.md`:

> "Following `.junie/guidelines.md`, add 3 edge-case unit tests to `tests/sightlineRaycast.test.ts` covering: (1) a ray parallel to a wall segment returning null, (2) a counter-smoke placed behind a wall producing 0% occlusion, and (3) a zero-radius smoke pin returning null. Run `npm test` and `npm run typecheck` to verify."

Junie completed the edit in `1m 10s`, added 48 lines of Vitest assertions to `tests/sightlineRaycast.test.ts`, and ran both `npm test` and `npm run typecheck` directly inside the IDE session before handing control back for review.

![JetBrains Air and Junie Lite verifying raycast edge-case tests in WebStorm 2026.3](./docs/screenshots/junie-air-task1.jpg)

### Delegated task 2: GRID JSONL validation edge cases

Next, I delegated a second validation pass to Junie on `tests/gridAdapter.test.ts` to verify that whitespace-only JSONL uploads fail cleanly with an empty-payload message and that out-of-range round timestamps (`timestampSec > 120`) return the exact failing line number (`Line 2 (timestampSec): ...`). Junie completed the update in `44s` (`+40` lines) and confirmed all **22 tests across 6 suites** plus `npm run lint` and `npm run typecheck` passed cleanly.

![JetBrains Air and Junie Lite verifying GRID JSONL edge-case tests in WebStorm 2026.3](./docs/screenshots/junie-air-task2.jpg)

## 3. Verifying API contracts with WebStorm HTTP Client

Instead of keeping a separate REST client open, I used WebStorm's built-in HTTP Client (`requests/local-analytics-api.http`) to run live requests against `/api/scout`, `/api/counter-sim`, `/api/briefing`, and `/api/grid/import`, and kept `requests/grid-central-data.http` ready for live GRID GraphQL queries whenever a `GRID_API_KEY` is present in a private environment file (gitignored).

## 4. What stayed human-driven

AI agents sped up boundary test generation and verification loops, while human decisions still owned the core geometry and coaching model:

- Authoring accurate normalized wall polygons and callouts across Ascent, Haven, Split, Bind, and Lotus so Operator sightline cones follow real competitive corridors.
- Choosing Bayesian-smoothed threat scoring in `src/domain/engines/operatorProfiler.ts` after noticing that a 1-duel 100% first-kill outlier initially outranked a 4-duel primary sniper anchor.
- Designing the 3-pane coaching workspace so the KPI strip, 2D canvas, and 100-second round timeline stay visible together at 1440x900 without vertical scrolling.
