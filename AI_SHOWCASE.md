# "Smoke 100%" was wrong: a bug that passed every test, and how Junie fixed it

A case study for the **Best AI-Powered Workflow Story** bonus at Cloud9 x JetBrains: Sky's The Limit Hackathon 2026.

[Sightline](https://sightline-c9.vercel.app) is a scouting board for VALORANT coaches. It shows where a team likes to hold the **Operator**, the game's one-shot sniper rifle, and suggests where to throw a **smoke**, a round cloud that blocks the sniper's view. I built part of it with **Junie Lite**, JetBrains' coding agent, inside the **Air** plugin in WebStorm. Claude Code and Antigravity worked on other parts and reviewed the code.

## 1. The bug behind a perfect score

On December 25, Junie wrote a search for the best smoke position (Task 5). All 92 tests passed. For one team, FlyQuest Red, the app reported "Smoke 100%".

Then Claude, reviewing with read-only access, found the catch. The easiest way to block a sniper's whole view is to drop the smoke on the sniper. That scores 100% on paper, but in a match the sniper steps out of the cloud and sees again. No test checked for it. Measured later, it happened in 19 of 108 defense profiles (one team on one map). FlyQuest Red's sniper stood right at the cloud's edge.

## 2. The prompt that fixed it

Antigravity turned the review into a narrow prompt, and I ran it in WebStorm (Task 6). From that prompt ("Op anchor" is where the sniper stands):

> In counterOptimizer.ts, MIN_ANCHOR_DISTANCE (0.025) is smaller than smoke radius (0.068), so the optimizer drops the smoke directly onto the Op anchor itself and reports a trivial 100% occlusion.
>
> Please implement Task 6 across these files only:
>
> Default mode is "crossing": enforce candidate distance from anchor > radius + 0.01 (never swallow the anchor!).

Junie wrote the fix in the four files it was given, and all 102 tests passed. For FlyQuest Red's sniper:

| | Before (Task 5) | After (Task 6) |
|---|---|---|
| Placement rule | May overlap the sniper | Must stay clear of the sniper |
| When to throw | 41 seconds in, after over a quarter of the duels | 15 seconds in, before three quarters of them |
| What the app credits | Smoke, flash and recon, with only a smoke placed | Smoke only |

![The Task 6 prompt in WebStorm](./docs/screenshots/junie-air-task6-prompt.png)

![Junie's Task 6 result: four files changed, 102 tests passed](./docs/screenshots/junie-air-task6-result.jpg)

## 3. The result we did not accept

Would the smoke still work at the next tournament stage? Junie built that test (Task 7), and again its tests passed. But the comparison was uneven: a plan with two smokes was scored against a simple rule (halfway along the sniper's aim) with only one. A follow-up commit by the other agents gave both sides the same number of smokes and the same minimum distance.

With one smoke on defense, across the 31 profiles with enough data, our tool covers 19.1% of the snipers' view and the simple rule covers 19.3%. **Our tool does not beat the simple rule.** The app and the [README](./README.md#does-the-smoke-hold-up-on-the-next-tournament-stage) both say so.

## 4. What I turned down myself

On December 25, I rejected the interface the agents had built. It looked AI-made, cluttered and unscientific. The rework (`211425a`) replaced an unexplained "Threat" score with the sniper's real duel record, such as 8 wins in 15, and gave each color one meaning.

On December 27, after the agents fixed eight bugs, I still did not publish. I asked for one more review and a full test. They found three more bugs, and we fixed those before the release (`ff35e9a`).

## What I would do again

1. **Have a different AI review passing code.** Tests check what someone thought of. Nobody had thought of this one.
2. **Give the agent the cause, the limits and the files.** The Task 6 prompt named the wrong number and the files to change, and Junie changed only those.
3. **Test against a simple rule, and publish the answer.** Ours says the tool finds a smoke that lands on open floor, not a better one than the simple rule.

## Evidence: all eight Junie sessions

The standing rules for Junie are in [`.junie/guidelines.md`](./.junie/guidelines.md): five architecture rules and three checks to run before finishing.

| Session | What Junie did | Size and tests | Evidence |
|---|---|---|---|
| Task 1 (Nov 27) | Edge-case tests for the line-of-sight math | `+48`, in 1m 10s | [screenshot](./docs/screenshots/junie-air-task1.jpg), `tests/sightlineRaycast.test.ts` |
| Task 2 (Nov 27) | Tests for the match file import | `+40`, in 44s | [screenshot](./docs/screenshots/junie-air-task2.jpg), `tests/gridAdapter.test.ts` |
| Task 3 (Dec 17) | Advice for a team reviewing its own Operator | `+35/-1`, in 1m 56s | [screenshot](./docs/screenshots/junie-air-task3.jpg), `463c39e` |
| Task 4 (Dec 25) | Import refuses unknown maps and missing results; advice against an opponent's Operator | `+172/-37` | [screenshot](./docs/screenshots/junie-air-task4.jpg), `29b7e4e` |
| Task 5 (Dec 25) | First smoke search | `92` tests | [screenshot](./docs/screenshots/junie-air-task5.jpg), `29b7e4e` |
| **Task 6 (Dec 25)** | **Fixed the smoke search, throw time and wording; added a two-smoke plan** | `+258/-42`, `102` tests | [prompt](./docs/screenshots/junie-air-task6-prompt.png), [result](./docs/screenshots/junie-air-task6-result.jpg), `a6edb6b` |
| Task 7 (Dec 25) | Test of a smoke on a later tournament stage | `+628`, `110` tests | [prompt](./docs/screenshots/junie-air-task7-prompt.jpg), [progress](./docs/screenshots/junie-air-task7-progress.jpg), [result](./docs/screenshots/junie-air-task7-result.jpg), `25ddc72` |
| Task 8 (Dec 26) | **View on map** and **Back to setups** buttons for phones, with a browser test | `+180/-34`, `268` tests | [prompt](./docs/screenshots/junie-air-task8-prompt.jpg), [result](./docs/screenshots/junie-air-task8-result.jpg), `06a332f` |

The commits for Tasks 6, 7 and 8 contain Junie's code as written. Later fixes are separate commits: `52b3046` (safer grouping of duel directions, after Task 6) and `7d48917` (the fair comparison after Task 7).

<details>
<summary>Screenshots of the other sessions</summary>

![Task 1: raycast tests](./docs/screenshots/junie-air-task1.jpg)

![Task 2: JSONL tests](./docs/screenshots/junie-air-task2.jpg)

![Task 3: self-scout advice](./docs/screenshots/junie-air-task3.jpg)

![Task 4: strict adapter and opponent advice](./docs/screenshots/junie-air-task4.jpg)

![Task 5: first smoke optimizer, 92 tests passed](./docs/screenshots/junie-air-task5.jpg)

![Task 7 prompt](./docs/screenshots/junie-air-task7-prompt.jpg)

![Task 7 result: 110 tests passed](./docs/screenshots/junie-air-task7-result.jpg)

![Task 8 prompt](./docs/screenshots/junie-air-task8-prompt.jpg)

![Task 8 result: 268 tests passed](./docs/screenshots/junie-air-task8-result.jpg)

![WebStorm HTTP Client: five requests passing against the live app](./docs/screenshots/webstorm-http-client-prod.jpg)

</details>

## Who did what

| Who | Work | Evidence |
|---|---|---|
| **Junie Lite in WebStorm Air** | Tests for the line-of-sight math and file import, coaching advice, strict import checks, the smoke search and its fix, the stage test, small-screen navigation | Commits `463c39e`, `29b7e4e`, `a6edb6b`, `25ddc72`, `06a332f` |
| **WebStorm 2026.3** | Shared run configurations, inspection profile, HTTP Client tests | `.idea/`, [`requests/`](./requests/local-analytics-api.http) |
| **Claude Code and Antigravity** | Match data from GRID, map outlines, the game plan, share links, most of the interface, code review, the fixes after Tasks 6 and 7, demo pipeline | `src/data/grid/`, `src/domain/maps/`, `src/components/`, `scripts/`, commits `19e0b7c`, `52b3046`, `7d48917` |
| **The contestant** | Ran all eight Junie sessions in WebStorm, captured the screenshots, sent the interface back for a rework, held the last release for a second review, and approved the plans, releases, demo video and Devpost updates | Sessions: screenshots above. Rework: `211425a`. Second review: `ff35e9a` |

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
