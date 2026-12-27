# Contract: Sightline data layer

Updated: 2026-12-26. Who built what, and with which tools, is in `AI_SHOWCASE.md`.

## Purpose
Serve scouting profiles to the workbench and the JSON API from three stored sources, best first. A fourth, `imported`, is a user upload that is validated, returned to that browser tab and never stored:
1. `grid`: full per-cast profiles built locally by `npm run ingest` (gitignored `.grid-cache/`).
2. `aggregate`: precomputed result snapshots (counts, rates, coarse densities; see Disclosure control for what was tested) built by `npm run export:aggregates` and committed under `src/data/aggregates/`. Used by the public demo.
3. `simulated`: seeded demo telemetry on hand-drawn maps, always available.

The GRID data license (stl-hackathon-2026-grid-starter, LICENSE.md section 1) counts a derived dataset as licensed Data when it "still contains or allows reconstruction of" the source content. Aggregate snapshots must therefore never contain per-cast, per-kill or per-round records.

## Data model

### Aggregate file `src/data/aggregates/profiles/<slug>.json`
| Field | Type | Rules |
|---|---|---|
| kind | `"sightline-aggregate"` | constant |
| version | `3` | bump on breaking change; the loader accepts only the current version |
| entry | SeriesCatalogEntry with `source: "aggregate"` | same fields as the catalog |
| availableAgents | string[] | sorted |
| snapshots | Record<`${side}|${economy}` or `${side}|all|${event}`, AggregateSnapshot \| null> | side in attack, defense, all; economy in all, pistol, eco, force, full_buy. A period (event) slice exists for all economies only. `null` when the slice has fewer than `MIN_SNAPSHOT_ROUNDS` rounds, or when publishing it would reveal such a slice (see Disclosure control) |
| events | `{ name, rounds }[]` (optional) | tournament stages with at least `MIN_SNAPSHOT_ROUNDS` rounds in the profile, with their round counts; stages below the threshold are not listed. If the rounds left out add up to fewer than `MIN_SNAPSHOT_ROUNDS`, the smallest listed stage is left out too |

### AggregateSnapshot
| Field | Type | Rules |
|---|---|---|
| matchedRounds, totalRounds, matchedWinRatePct | number | counts and a rate |
| heatmap | KDE grid without `values` and `maxDensity`, plus `encodedValues` | `encodedValues` is base64 of one byte per cell, `round(15 * value)` with `value` relative to the peak (0..1), so 16 levels. Cells where fewer than `MIN_HEATMAP_OVERLAP` casts overlap are 0. Omitted (empty string) when `sampleCount < MIN_HEATMAP_SAMPLES`. Hotspot `intensity` uses the same 16 levels |
| signatureSetups | SignatureSetupCluster[] | `sampleEvents` always `[]`; `medianTimestampSec` rounded to 2 s; clusters with `roundCount < MIN_SETUP_ROUNDS` dropped; `centroid` blurred over `eventCount` positions (see Disclosure control) |
| operatorProfile | OperatorProfileSummary | anchors with `duelCount < MIN_ANCHOR_DUELS` dropped; `anchor` blurred over `duelCount` positions (see Disclosure control); `economyCurve` buckets with 1 or 2 rounds joined with a neighbour; `sightline` omitted (recomputed on load from anchor, aim, fov and walls). Anchors may include `p25PeekSec` and `p75PeekSec` (25th/75th-percentile duel clocks, only emitted when `duelCount >= MIN_QUARTILE_DUELS`); these and `medianPeekSec` are rounded to 2 s. Anchors may also include `duelAngleBins` (`{ angleDeg, count, medianDist }` quantized to 30-degree sectors `[0..330]`, only emitted when `count >= MIN_BIN_DUELS`, `medianDist` rounded to `0.01`; never individual positions, rounds, or timestamps; `duelDist` is banned in aggregates). |

No field may hold a round number, an event id, an exact event timestamp or an individual position. Medians, centroids, counts and rates over a group that meets the thresholds are allowed.

### Thresholds (`src/domain/seriesSources.ts`)
| Name | Value |
|---|---|
| MIN_PROFILE_ROUNDS | 40 (profiles below this are not exported) |
| MIN_SNAPSHOT_ROUNDS | 10 |
| MIN_MIXED_GROUP_ROUNDS | 5 |
| MIN_HEATMAP_SAMPLES | 80 |
| MIN_HEATMAP_OVERLAP | 3 |
| MIN_SETUP_ROUNDS | 3 |
| MIN_ANCHOR_DUELS | 2 |
| MIN_BIN_DUELS | 3 |
| MIN_QUARTILE_DUELS | 4 |
| MIN_CREDIT_BUCKET_ROUNDS | 3 |

### Disclosure control
**Slices and density grids** (`src/data/grid/complementarySuppression.ts`). A withheld slice must not follow from published ones: all minus defense is attack. Every slice is a sum of side x economy or side x stage cells, and a group is exposed when its cells lie in the linear span of the published slices. Cells that the published numbers prove to be empty are ignored, so a slice plus such a cell counts as that slice.
- A withheld slice, including the stages too small to list, must not be exposed by the published slices at all. What the map count still tells is under Known limits.
- Any other mix of cells must not be exposed below `MIN_MIXED_GROUP_ROUNDS` rounds. Mixes of 5 to 9 rounds that no file or screen names can still be derived.
- Density grids follow the same rule at `MIN_HEATMAP_SAMPLES` casts.

The exporter withholds the set of extra slices that costs the fewest rounds, never a `side|all` slice, then re-checks the result from the published data alone. A profile that cannot be protected this way (one side under 10 rounds or 20 casts) is not exported.

**Mean positions** (`blurMeanPosition`). `n * mean - (n - 1) * mean` is one exact position, and slices that differ by one duel are common. A mean over n positions is therefore rounded to a grid of `0.1 / n` map widths: at most 0.025 off per axis for 2 duels, 0.004 for 12. Checked on the 2026-12-26 export with linear programming over all slices of a profile, with every group size given to the attacker: none of 366 lone duels can be narrowed to less than 0.1 x 0.1 map widths.

**Density grids** (`src/data/grid/densityRecovery.ts`). A grid is a sum of equal bumps, one per cast, so a fine grid can be solved for single casts: from the 8-bit grids published before 2026-12-26, 604 real cast positions were recovered. The published grids therefore have 16 levels, leave out the peak height and show cells with fewer than 3 overlapping casts as empty. Reducing the levels alone was not enough: lone casts could still be located. The exporter runs the recovery attempt (greedy placement, then least squares) on every grid of up to 200 casts, hands it the true peak height, and fails if any position is pinned down to better than 0.01 map widths. On the 2026-12-26 export it pins down none in 207 grids, and neither does the attempt that found the 604. That is a statement about these attacks, not a proof against every attack.

**Clock times** (`coarsenClock`). A median or a quartile is the time of one duel or cast, and two slices that differ by one duel can tell which. Published times are rounded to 2 seconds, so a single time can still be narrowed to a 2-second window, not to its exact value.

`tests/aggregateDisclosure.test.ts` repeats the slice check, and checks the blur, the rounding and the bucket sizes, on the committed files. It also repeats the recovery attempt on the 40 sparsest grids and shows that the same attempt succeeds on a fine grid.

Still possible: small counts and results by subtraction, for example that one more duel was won in a zone on attack, together with its time to within 2 seconds. Not covered: combining two teams' profiles from the same match, or combining the files with match data from elsewhere.

### Learned maps `src/data/aggregates/maps/<mapId>.json`
TacticalMapBlueprint built from occupancy cells with at least 3 position samples across all ingested games (morphological closing applied). It is a coarse floor plan, not a position record. The files keep the callout names `ATK SPAWN` and `DEF SPAWN`; on load `siteLetters.ts` renames them to `ATK BARRIERS (AVG)` and `DEF BARRIERS (AVG)`, because the position is the average when the round goes live.

## Interface
| Method / command | Path / name | Input | Output | Errors |
|---|---|---|---|---|
| CLI | `npm run export:aggregates` | `.grid-cache/` (env `SIGHTLINE_DATA_DIR`), output dir env `SIGHTLINE_AGGREGATE_DIR` (default `src/data/aggregates`) | files above + `catalog.json` | exits 1 if there is no grid cache, if any check fails, if nothing or under 90% of the current number of profiles comes out (`--allow-fewer` accepts that), if the files cannot be replaced, or if the output directory holds something else. The existing files stay complete in every case; if even putting them back fails, the message names the folder that holds them |
| GET | /api/series/:seriesId | path id | `LoadedSeries` (`kind: "series"` or `"snapshot"`) | 404 `{ error }` |
| POST | /api/scout | ScoutRequestSchema | ScoutAnalysisResult | 400, 404 `{ error }`; 400 with `events` when the profile has no stage named `event` (all three analysis routes). Snapshot profiles honour `side`, `economy` and `event` (an `event` other than `all` combined with an economy other than `all` returns a suppressed result); `phase`, `agent`, `utilityCategory`, `maxClockSec` are ignored and the response sets `snapshot: true` |
| POST | /api/counter-sim | CounterSimRequestSchema | CounterSimResult | 400, 404 `{ error }` |
| GET | /api/grid/import | none | `{ catalog }` | 500 `{ error }` |
| POST | /api/grid/import | `{ format: "jsonl" or "series_state", payload }` | `{ parsedLines, series, blueprint }` | 400 `{ error, details, truncated? }` with at most 50 details; 413 `{ error }` when the body or payload is too large |
| POST | /api/briefing | BriefingRequestSchema (same body) | CoachBriefingReport (includes `keyTakeaways` & cross-stage `stageShift` context) | 400, 404 `{ error }` |

Precedence when the same `seriesId` exists in several sources: grid, then aggregate, then simulated.

## Errors
Existing convention kept: `{ "error": string, "issues"?: ZodIssue[] }` with 400 or 404, 413 when the body is too large, and 500 `{ "error": "Internal error." }` for anything unexpected. Causes go to the server log only. No stack traces.

### Import rules
One payload is one map of one series. The first `round_meta` names the map; later lines may repeat or omit the series fields but not contradict them. A repeated round, a second map, an unknown or misspelled field, an exact copy of an earlier event, an `operator_duel` without `killSecured` or in a round with `operatorBought: false` a missing `operatorBought` and, for Series State, a missing side, economy, credits or result are errors. An omitted `firstContact` or `repositioned` means false. Missing names and dates are labelled as unknown, never filled with a guess. Events may run to 150 s.

Positions are `x` and `y` from 0 to 1, with `y` growing downward. On Ascent, Haven, Split, Bind and Lotus they refer to Sightline's own schematic drawing. On the other eight maps they refer to the square around GRID's `map.bounds` (`src/data/grid/mapGeometry.ts`, `createMapFrame`). Raw GRID centimetres are refused.

Every upload gets an id of its own (`upload:1`, `upload:2`) in the browser. The `seriesId` in the file is shown as the reference and never replaces another profile.

## Limits and budgets
- Request bodies: 64 KB for the analysis routes, 1.2 MB for imports (512,000 characters of payload in either format). At most 12 pins per request.
- Committed aggregates: under 12 MB in total (2026-12-26 export: 120 profiles + 13 maps = 10.0 MB). The browser loads one profile at a time (files up to 162 KB, 21 KB gzipped; the API response also carries the map).
- Snapshot analysis on load: no clustering, only sightline recomputation per anchor (under 50 ms per profile).

## Configuration
- `STL_DATA_DIR`, `SIGHTLINE_DATA_DIR`, `SIGHTLINE_AGGREGATE_DIR`: paths.
- `SIGHTLINE_SERVE_LOCAL_GRID=1`: lets a production server outside Vercel serve the raw `grid` source. Off by default; ignored on Vercel.
- `SIGHTLINE_GRID_LICENSE_END`: full ISO date-time with a zone (`2027-01-31T00:00:00Z`) that replaces the built-in end of the aggregate source on Vercel. A value that cannot be read hides the aggregates and is logged. Extend it only with the licensor's written permission.

## End of the data license
The license ends with the hackathon, judging included (LICENSE.md sections 2 and 6). The Official Rules put the end of judging at 3 February 2027, 3:00 pm Pacific. From that moment the Vercel deployment lists simulated profiles only, without a redeploy. Check it with `node scripts/e2e/smoke-deploy.mjs <url> --expect simulated`. To switch earlier, set `SIGHTLINE_GRID_LICENSE_END` to a past date and redeploy.

## Known limits
- Snapshot profiles cannot filter by round phase, clock, agent or utility type, and draw no per-cast utility vectors or timeline ticks.
- Aggregates exported before 2026-12-26 contained slices that are withheld now and density grids in a finer format. They were removed from the branch and tag history on that date. The protection above was tested on the current files only.
- The number of rounds in a withheld pistol or eco slice can still be worked out. A profile states how many maps it covers, and every map has one pistol round per side; when force and full buy are published, the rest of the side is eco. This gives the round count of each. Wins, casts and Operator rounds follow for the two together only, as the rule on mixes allows; a total of zero is zero for both.
- The switch at the end of the license covers the hosted demo, not the aggregate files in the public repository.
