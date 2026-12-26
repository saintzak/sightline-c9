# AI workflow story: catching a real optimizer bug and fixing it with WebStorm Air and Junie

Write-up for the **Best AI-Powered Workflow Story** bonus at Cloud9 x JetBrains: Sky's The Limit Hackathon 2026.

## The turning point: when an independent AI review caught our optimizer bug

On December 25, we delegated Task 5 inside WebStorm 2026.3's Air plugin (`Junie Lite`) to replace a hard-coded smoke offset with a walkable floor-grid optimizer (`findOptimalSmokePin`). All 92 unit tests passed, typecheck passed, and the UI cheerfully printed **"Smoke 100%"** on FlyQuest Red's Haven A Site anchor.

Before updating Devpost, we ran an independent read-only AI review pass (`Claude Opus` via MCP `claude-brain`). Reading `counterOptimizer.ts` line by line exposed three real defects that passing unit tests had missed:

1. **Degenerate placement:** `MIN_ANCHOR_DISTANCE` was `0.025` while the smoke radius was `0.068`. The optimizer solved the math problem literally by hugging the Operator. Re-measured on commit `29b7e4e`, the smoke covered the chosen anchor itself on 19 of 108 defense profiles, which collapses every visibility ray to `0.004`. On FlyQuest Red it sat just past the edge (`0.071` away with a `0.068` radius) and still reported a trivial `100%` occlusion.
2. **Late deploy timing:** `deployTimeSec = medianPeekSec - 3` arrives after roughly half of all duels already occurred. On FlyQuest Red Haven (`A SITE`, `edith`), `medianPeekSec` was `44s`, yet 25% of engagements happened by **`17.8s`**.
3. **Contradictory verdict copy:** `simulateCounterStrats()` printed `"(smoke + flash + recon)"` even when flash and recon were `0%`, never noted when the `94%` cap bound, and compared uncapped smoke percentages against capped combined denial.

Instead of patching the engine silently, the contestant chose to fix the data foundation first: Antigravity added aggregate-safe `p25PeekSec` and quantized 15-degree `duelAngleBins` across all 120 GRID profiles (commit `19e0b7c`, zero banned keys) and drafted the strict Task 6 prompt. The contestant then went straight back into **WebStorm 2026.3 Air (`Junie Lite`)** to execute **Task 6**, verified the prompt and result screenshots, and Antigravity committed Junie's output verbatim in its own dedicated commit (`a6edb6b`).

### Task 6 verbatim prompt inside WebStorm 2026.3

![Verbatim Task 6 prompt pasted into WebStorm 2026.3 Air plugin](./docs/screenshots/junie-air-task6-prompt.png)

### Task 6 result inside WebStorm 2026.3 Air (`a6edb6b`)

Junie Lite updated exactly four files (`counterOptimizer.ts` `+124/-10`, `counterStrat.ts` `+26/-2`, `counterOptimizer.test.ts` `+80/-30`, `operatorAndCounter.test.ts` `+28`), enforced `distance > radius + 0.01` for default `"crossing"` mode, scored candidates against real `duelAngleBins` rays before walls, added greedy non-overlapping `findOptimalSmokePlan` (`2-Smoke Plan`), switched timing to `p25PeekSec`, and fixed the verdict copy. All `102` tests across `21` files passed on the first run.

![Junie Lite inside WebStorm Air finishing Task 6 with 21 files and 102 tests passing](./docs/screenshots/junie-air-task6-result.jpg)

On real FlyQuest Red Haven data (`A SITE`, `edith`, 15 duels):
- **Before (Task 5):** Smoke `0.071` units from the anchor, against its edge (`100%` trivial cone), deploy `T+41s` (late), verdict claimed `(smoke + flash + recon)`.
- **After (Task 6, `a6edb6b`):** Crossing smoke `0.078` units from the anchor, now a rule instead of luck (`99.6%` anchor cone, `24.5%` single-smoke weighted corridors, `45.7%` with `2-Smoke Plan`), deploy **`T+15s` (`1:25`)** ahead of `p25` contact at `T+17.8s`, verdict says **`(smoke only, capped at 94%)`**.

The published files now round clock times to 2 seconds to protect the licensed data, so today's app shows this `p25` as `T+18s`; the deploy time is unchanged.

After Task 6, commit `52b3046` widened the duel bins from 15 to 30 degrees and dropped any bin with fewer than 3 duels, because most 15-degree bins held a single duel. The coverage figures above still hold on the new bins.

---

## The second check: does the smoke survive the next stage?

Task 6 made the optimizer correct. It did not show that the smoke would still work at the next tournament stage. **Task 7** asked Junie Lite for a backtest that plans a smoke on earlier stages and scores it on a later one, next to a simple midpoint baseline.

![Task 7 prompt opened in WebStorm 2026.3](./docs/screenshots/junie-air-task7-prompt.jpg)

![Junie Lite finishing Task 7 with 22 files and 110 tests passing](./docs/screenshots/junie-air-task7-result.jpg)

Junie Lite changed exactly the three requested files (`counterBacktest.ts` `+381`, `types.ts` `+35`, `counterBacktest.test.ts` `+212`), and all `110` tests passed. Its output is committed on its own in `25ddc72`.

As with Task 5, passing tests were not the end of it. The follow-up commit `7d48917` fixed three problems in the comparison itself:

1. **Uneven baseline:** the 2-smoke plan was scored against a single baseline smoke. The baseline now gets the same number of smokes.
2. **Different placement rules:** the baseline could sit closer to the Operator than the optimizer was allowed to. Both now keep the same clearance.
3. **Wasted or missing data:** training used only the largest earlier stage, and a last stage with too few duels ended the test. Training now uses every earlier stage, and the test falls back to the latest stage with at least 5 duels.

**The result is not flattering, and we kept it.** On defense with one smoke, over 31 profiles, the optimizer covers `19.1%` of later corridors and the baseline `19.3%`; it cuts `18 of 66` duel lines and the baseline `21`. The workbench shows this comparison on the **Counter** tab and says so when the optimizer loses. [`README.md`](./README.md#does-the-smoke-hold-up-on-the-next-tournament-stage) has the full table.

---

## The third check: can a coach use it on a phone?

A usability review found that below 1024 px the setup list sits under the map. Selecting a setup marked a place the coach could not see. **Task 8** gave Junie Lite that problem, the two components it could change, and the browser checks the result had to pass.

![Task 8 prompt sent to Junie Lite in WebStorm 2026.3](./docs/screenshots/junie-air-task8-prompt.jpg)

![Junie Lite finishing Task 8 with 3 files changed and 268 tests passing](./docs/screenshots/junie-air-task8-result.jpg)

Junie Lite changed exactly the three requested files (`AnalyticsSidebar.tsx` `+46/-33`, `SightlineWorkbench.tsx` `+58/-1`, new `small-screen-flow.js` `+76`). A selected setup now has a **View on map** button, and the map has a **Back to setups** button that returns to the same card. Scrolling respects the reduced motion setting, and the layout from 1024 px up is unchanged.

Before committing, we rebuilt the app and ran the new browser flow at 375, 768 and 1440 px, the five existing flows, and all `268` tests. Everything passed, so Junie's output is committed as written in `06a332f`.

---

## Full JetBrains session log

| Session | Tool | Evidence | Outcome |
|---|---|---|---|
| Rules first | `.junie/guidelines.md` | [`.junie/guidelines.md`](./.junie/guidelines.md) | 5 pure-TS architecture rules and 3-command check read before every delegation |
| Task 1 (Nov 27) | Junie Lite in WebStorm Air | [screenshot](./docs/screenshots/junie-air-task1.jpg), `tests/sightlineRaycast.test.ts` | `+48` lines of raycast edge tests in 1m 10s |
| Task 2 (Nov 27) | Junie Lite in WebStorm Air | [screenshot](./docs/screenshots/junie-air-task2.jpg), `tests/gridAdapter.test.ts` | `+40` lines of JSONL validation tests in 44s |
| Task 3 (Dec 17) | Junie Lite in WebStorm Air | [screenshot](./docs/screenshots/junie-air-task3.jpg), commit `463c39e` | `selfScoutAnchorAdvice` (`+11/-1`) + one boundary test with six assertions (`+24`) in 1m 56s |
| Task 4 (Dec 25) | Junie Lite in WebStorm Air | [screenshot](./docs/screenshots/junie-air-task4.jpg), commit `29b7e4e` | Strict 12-map + missing `round_meta` adapter, `opponentAnchorAdvice`, shared `selectTakeawayAnchor` (`+172/-37`) |
| Task 5 (Dec 25) | Junie Lite in WebStorm Air | [screenshot](./docs/screenshots/junie-air-task5.jpg), commit `29b7e4e` | Initial `findOptimalSmokePin` (`+321`) and tests (`+139`) |
| **Task 6 (Dec 25)** | **Junie Lite in WebStorm Air** | [prompt](./docs/screenshots/junie-air-task6-prompt.png), [result](./docs/screenshots/junie-air-task6-result.jpg), commit `a6edb6b` | Fixed `< radius` bug, added `duelAngleBins` crossing mode, `findOptimalSmokePlan`, `p25` timing, and consistent verdict copy (`+258/-42`, `102` tests / `21` files) |
| **Task 7 (Dec 25)** | **Junie Lite in WebStorm Air** | [prompt](./docs/screenshots/junie-air-task7-prompt.jpg), [progress](./docs/screenshots/junie-air-task7-progress.jpg), [result](./docs/screenshots/junie-air-task7-result.jpg), commit `25ddc72` | `runStageHoldoutBacktest` and its tests (`+628/-0`, `110` tests / `22` files) |
| **Task 8 (Dec 26)** | **Junie Lite in WebStorm Air** | [prompt](./docs/screenshots/junie-air-task8-prompt.jpg), [result](./docs/screenshots/junie-air-task8-result.jpg), commit `06a332f` | **View on map** and **Back to setups** on small screens, with a browser flow at three sizes (`+180/-34`, `268` tests / `31` files) |
| IDE setup | WebStorm 2026.3 | `.idea/runConfigurations/`, `.idea/inspectionProfiles/Project_Default.xml`, `requests/` | Shared Vitest + dev server configs, 4-rule inspection profile, `local`/`prod` HTTP Client tests with `client.test(...)` ([run against the live app](./docs/screenshots/webstorm-http-client-prod.jpg)) |

The HTTP Client collection also checks the deployed app. On December 26 all five requests in [`requests/local-analytics-api.http`](./requests/local-analytics-api.http) passed with the `prod` environment:

![WebStorm HTTP Client with the prod environment selected and all five requests passing](./docs/screenshots/webstorm-http-client-prod.jpg)

Earlier sessions are preserved below for audit traceability:

![Junie Lite Task 1 raycast tests](./docs/screenshots/junie-air-task1.jpg)

![Junie Lite Task 2 JSONL tests](./docs/screenshots/junie-air-task2.jpg)

![Junie Lite Task 3 self-scout advice](./docs/screenshots/junie-air-task3.jpg)

![Junie Lite Task 4 strict adapter and opponent advice](./docs/screenshots/junie-air-task4.jpg)

![Junie Lite Task 5 initial floor-grid optimizer](./docs/screenshots/junie-air-task5.jpg)

## Honest tool attribution

| Area | Primary Tool | Evidence |
|---|---|---|
| Raycast & JSONL tests, win-rate advice, strict adapter, initial smoke optimizer, Task 6 crossing-smoke duel-bin optimizer + 2-smoke plan + verdict fix, Task 7 stage holdout backtest, Task 8 small-screen setup and map navigation | **JetBrains WebStorm 2026.3 Air plugin + Junie Lite** (8 tasks) | `docs/screenshots/junie-air-task1..8*`, commits `463c39e`, `29b7e4e`, `a6edb6b`, `25ddc72`, `06a332f` |
| Run configs, 4-rule inspection profile, HTTP Client tests (`local`/`prod`) | **JetBrains WebStorm 2026.3** | `.idea/`, `requests/` |
| GRID replay ingest, aggregate exports (`p25PeekSec`, `duelAngleBins`), 13-map A/B/C verification, Match Prep planner, full-state shareable URLs, UI wiring, 30-degree duel bins, holdout baseline fixes, API limits, import checks, small-group disclosure checks, demo pipeline, adversarial code review | **Claude Code & Antigravity** | `src/data/grid/`, `src/domain/maps/`, `src/domain/engines/matchPrep.ts`, `src/domain/urlState.ts`, `src/components/`, `scripts/`, commits `8595cf5`, `6d92086`, `19e0b7c`, `52b3046`, `7d48917`, `211425a`, `523ac8f`, `7a7b53d`, `1158447`, `47e0604`, `9dd1354`, `10da603`, `2256a8e` |

<a id="history-rewrite-2026-12-26"></a>

## Commit ids in the video and screenshots

On 2026-12-26 we removed older, more detailed versions of our heatmap files from the Git history, to follow the GRID data license. Commit messages, dates and the current files did not change, but the ids did. The demo video and earlier texts show the old ids:

| Junie Lite work | Old id | Current id |
|---|---|---|
| Task 3 | `74d0151` | `463c39e` |
| Tasks 4 and 5 | `57cf394` | `29b7e4e` |
| Task 6 | `630162f` | `a6edb6b` |
| Task 7 | `2b07ca4` | `25ddc72` |
| Task 8 | `21b9fde` | `06a332f` |

## What stayed with the human contestant

- Setting the product direction, rejecting premature submission after the adversarial review, and choosing to upgrade the underlying data foundation (`p25PeekSec`, `duelAngleBins`) before re-delegating.
- Running the WebStorm 2026.3 Air + Junie Lite sessions directly (Tasks 1 through 8) and capturing the prompt and result screenshots.
- Approving every Task specification, license boundary (`CONTRACT.md`), final demo video, and Devpost update.
