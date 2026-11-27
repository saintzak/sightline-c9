# Sightline

2D tactical utility heatmaps, raycast Operator sightline profiling, and counter-strat simulation for VALORANT and Game Changers coaches.

Built for **Cloud9 x JetBrains: Sky's The Limit Hackathon 2026** (Category 1: VALORANT & Game Changers + Bonus: Best AI-Powered Workflow Story).

## Core capabilities

1. **2D Gaussian KDE utility heatmap and vector canvas (`src/domain/engines/kdeHeatmap.ts`):**
   Computes continuous kernel density estimates across five original architectural vector map blueprints (Ascent, Haven, Split, Bind, and Lotus), filterable by side, economy tier, round phase, agent, utility category, and round clock (`0s-100s`).
2. **DBSCAN signature setup detection (`src/domain/engines/setupCluster.ts`):**
   Groups recurring spatio-temporal utility combinations across rounds, reporting frequency, median trigger timestamp, and opponent round win rate.
3. **Operator tendency and raycast sightline profiler (`src/domain/engines/operatorProfiler.ts`, `sightlineRaycast.ts`):**
   Tracks sniper buy-economy trigger curves, opening duel first-kill conversion, angle predictability (Shannon entropy), Bayesian-smoothed threat scores, and geometrically wall-occluded sightline polygons.
4. **Interactive counter-strat sandbox and coach dossier (`src/domain/engines/counterStrat.ts`):**
   Click directly on the 2D blueprint to place a Counter-Smoke, Flash, or Recon pin. The raycaster recalculates polygon occlusion in milliseconds, reports corridor denial percentage and projected first-kill drop, and exports a Markdown or print-ready PDF pre-match briefing.
5. **GRID Esports dual-mode adapter (`src/data/gridAdapter.ts`):**
   Ships with curated GRID-schema VCT Americas and Game Changers datasets out of the box (no API keys required to test) alongside a Zod-validated JSONL and Series State GraphQL importer (`/api/grid/import`).

## JetBrains tooling workflow

- **JetBrains WebStorm 2026.3:** Primary IDE with committed shared Run Configurations (`.idea/runConfigurations/Test_Vitest.xml`, `Dev_Server.xml`), project inspection profiles (`.idea/inspectionProfiles/Project_Default.xml`), and built-in HTTP Client suites (`requests/grid-central-data.http`, `requests/local-analytics-api.http`).
- **JetBrains Air & Junie Lite:** Guided via `.junie/guidelines.md` to enforce pure-function math separation and expand raycast geometry edge-case coverage. See [`AI_SHOWCASE.md`](./AI_SHOWCASE.md) for the full workflow write-up and screenshot.

## Quickstart

```bash
npm install
npm run dev:raw    # Standard Next.js dev server on http://localhost:3000
# or: npm run dev  (runs via portless at https://sightline-c9.localhost)
```

### Verification commands

```bash
npm run typecheck
npm test           # 20 passing unit & API integration tests across 6 suites
npm run lint
npm run build
```

## License and legal notice

Licensed under the [MIT License](./LICENSE).

Sightline is an independent open-source coaching tool and is not endorsed by Riot Games. It does not reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. All 2D tactical map blueprints and icons are original vector schematics.
