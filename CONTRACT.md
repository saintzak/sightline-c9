# Contract: Sightline data layer

Updated: 2026-12-03. Owner of code changes: Claude Code (Mode A, see COMPETITION-RULES.md).

## Purpose
Serve scouting profiles to the workbench and the JSON API from three sources, best first:
1. `grid`: full per-cast profiles built locally by `npm run ingest` (gitignored `.grid-cache/`).
2. `aggregate`: precomputed, non-reconstructable result snapshots built by `npm run export:aggregates` and committed under `src/data/aggregates/`. Used by the public demo.
3. `simulated`: seeded demo telemetry on hand-drawn maps, always available.

The GRID data license (stl-hackathon-2026-grid-starter, LICENSE.md section 1) counts a derived dataset as licensed Data when it "still contains or allows reconstruction of" the source content. Aggregate snapshots must therefore never contain per-cast, per-kill or per-round records.

## Data model

### Aggregate file `src/data/aggregates/profiles/<slug>.json`
| Field | Type | Rules |
|---|---|---|
| kind | `"sightline-aggregate"` | constant |
| version | `1` | bump on breaking change |
| entry | SeriesCatalogEntry with `source: "aggregate"` | same fields as the catalog |
| availableAgents | string[] | sorted |
| snapshots | Record<`${side}|${economy}` or `${side}|all|${event}`, AggregateSnapshot \| null> | side in attack, defense, all; economy in all, pistol, eco, force, full_buy. A period (event) slice exists for all economies only. `null` when the slice has fewer than `MIN_SNAPSHOT_ROUNDS` rounds |
| events | `{ name, rounds }[]` (optional) | tournament stages with at least `MIN_SNAPSHOT_ROUNDS` rounds in the profile, with their round counts; stages below the threshold are not listed |

### AggregateSnapshot
| Field | Type | Rules |
|---|---|---|
| matchedRounds, totalRounds, matchedWinRatePct | number | counts and a rate |
| heatmap | KDE grid without `values`, plus `encodedValues` | `encodedValues` is base64 of one byte per cell, `round(255 * value / maxDensity)`; omitted (empty string) when `sampleCount < MIN_HEATMAP_SAMPLES` |
| signatureSetups | SignatureSetupCluster[] | `sampleEvents` always `[]`; clusters with `roundCount < MIN_SETUP_ROUNDS` dropped |
| operatorProfile | OperatorProfileSummary | anchors with `duelCount < MIN_ANCHOR_DUELS` dropped; `sightline` omitted (recomputed on load from anchor, aim, fov and walls). Anchors may include `p25PeekSec` and `p75PeekSec` (25th/75th-percentile duel clocks, only emitted when `duelCount >= MIN_QUARTILE_DUELS`) and `duelAngleBins` (`{ angleDeg, count, medianDist }` quantized to 30-degree sectors `[0..330]`, only emitted when `count >= MIN_BIN_DUELS`, `medianDist` rounded to `0.01`; never individual positions, rounds, or timestamps; `duelDist` is banned in aggregates). |

No field may hold a round number, an event id, an individual event timestamp or an individual position. Medians, centroids, counts and rates over a group that meets the thresholds are allowed.

### Thresholds (`src/data/grid/aggregateExport.ts`)
| Name | Value |
|---|---|
| MIN_PROFILE_ROUNDS | 40 (profiles below this are not exported) |
| MIN_SNAPSHOT_ROUNDS | 10 |
| MIN_HEATMAP_SAMPLES | 20 |
| MIN_SETUP_ROUNDS | 3 |
| MIN_ANCHOR_DUELS | 2 |
| MIN_BIN_DUELS | 3 |
| MIN_QUARTILE_DUELS | 4 |

### Learned maps `src/data/aggregates/maps/<mapId>.json`
TacticalMapBlueprint built from occupancy cells with at least 3 position samples across all ingested games (morphological closing applied). It is a coarse floor plan, not a position record.

## Interface
| Method / command | Path / name | Input | Output | Errors |
|---|---|---|---|---|
| CLI | `npm run export:aggregates` | `.grid-cache/` (env `SIGHTLINE_DATA_DIR`), output dir env `SIGHTLINE_AGGREGATE_DIR` (default `src/data/aggregates`) | files above + `catalog.json` | exits 1 if no grid cache |
| GET | /api/series/:seriesId | path id | `LoadedSeries` (`kind: "series"` or `"snapshot"`) | 404 `{ error }` |
| POST | /api/scout | ScoutRequestSchema | ScoutAnalysisResult | 400, 404 `{ error }`. Snapshot profiles honour `side`, `economy` and `event` (an `event` other than `all` combined with an economy other than `all` returns a suppressed result); `phase`, `agent`, `utilityCategory`, `maxClockSec` are ignored and the response sets `snapshot: true` |
| POST | /api/counter-sim | as before | CounterSimResult | unchanged |
| POST | /api/briefing | BriefingRequestSchema (same body) | CoachBriefingReport (includes `keyTakeaways` & cross-stage `stageShift` context) | 400, 404 `{ error }` |

Precedence when the same `seriesId` exists in several sources: grid, then aggregate, then simulated.

## Errors
Existing convention kept: `{ "error": string, "issues"?: ZodIssue[] }` with 400 or 404. No stack traces.

## Limits and budgets
- Committed aggregates: under 12 MB in total (2026-12-03 export with period slices: 120 profiles + 13 maps = 11.1 MB; 6.8 MB without them). The browser loads one profile at a time (up to 182 KB, 23 KB gzipped).
- Snapshot analysis on load: no clustering, only sightline recomputation per anchor (under 50 ms per profile).

## Configuration
`STL_DATA_DIR`, `SIGHTLINE_DATA_DIR`, `SIGHTLINE_AGGREGATE_DIR` (paths only).

## Known limits
- Snapshot profiles cannot filter by round phase, clock, agent or utility type, and draw no per-cast utility vectors or timeline ticks.
- License: the Data may be used only during the Hackathon Period (LICENSE.md 3(c), 6). The public demo must stop showing GRID-derived snapshots after judging ends.
