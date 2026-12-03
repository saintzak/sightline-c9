# DESIGN.md - Sightline

Source of truth for the Sightline interface. It records the design language that already exists in
the app; new screens follow it instead of introducing a second style.

## Product and audience

A scouting workbench for VALORANT coaches and analysts preparing for a specific opponent on a
specific map. Sessions are long, desk-based and data-dense; the coach reads numbers, compares
slices and exports a one-page report for players. Mobile is for checking a report, not for
building one.

## Direction

Tactical analysis console: dark, quiet surfaces, one cyan accent for the selected state and
primary actions, and colour reserved for meaning (green = denied / good for us, amber = caution
or Operator threat, rose = danger). The map is the hero; panels around it stay low contrast.

## Tokens

| Role | Value |
|---|---|
| Page background | `#070b12` |
| Panel | `#0d1420` |
| Inset panel / map well | `#090f19` |
| Border | `#1e2c42` |
| Border, strong / inputs | `#2d4263` |
| Accent (selection, primary action) | `#00aeef` |
| Text, primary | `#ffffff` / `#cbd5e1` |
| Text, secondary | `#9bb0c9` |
| Text, muted / captions | `#687f9c` |
| Success / denied | `#10b981`, light `#34d399` |
| Caution / Operator / small sample | `#f59e0b`, light `#fbbf24` |
| Danger | `#f43f5e` |

Tinted fills use the role colour at 10 % with a 40 % border (`bg-[#00aeef]/10 border-[#00aeef]/40`).

## Type

- UI text: Space Grotesk (`--font-space-grotesk`).
- Numbers, labels, badges, captions: JetBrains Mono (`--font-jetbrains-mono`).
- Scale: 10-11 px mono captions, 12-13 px body, 14-16 px panel titles, 18 px KPI values.
- Section labels: 12 px, semibold, uppercase, wide tracking, secondary text colour.

## Numbers

- Every rate shown to a coach carries its sample next to it (`k/N rounds`, `N duels`).
- Under the report thresholds (20 rounds, 5 setup rounds, 10 duels) the value gets an amber
  "small sample" / "low n" flag; it is never hidden silently.
- One name per metric everywhere: "Op Corridors Smoked" (smoke only, duel-weighted) and
  "Combined denial" (smoke + flash + recon on one anchor, capped at 94 %).
- Source is always visible: SIMULATED, GRID AGGREGATE or GRID DATA badge, and a source line in
  the report.

## Layout

- Desktop: header (60 px) over a three-column workbench: filters, map, analytics sidebar.
- Under `lg` (1024 px): header wraps to two rows; the series picker takes its own full-width row. Columns
  stack; no horizontal page scroll at 390 px.
- Radius 4-6 px (`rounded`, `rounded-md`); no shadows except the modal.

## Filters

- Side (segmented buttons), Economy, Period (tournament stage, shown only when a profile spans
  more than one), Agent and Utility.
- A control that the current data source cannot honour stays visible but disabled (40 % opacity)
  with a one-line mono note saying why. In the aggregate build Agent, Utility and clock are
  disabled; a Period slice covers all economies, so Economy is disabled while a period is set.

## Report and print

- The scouting report is a modal over the workbench and prints alone (`print-report`; page
  chrome has `no-print`). On paper it switches to dark text on white with light grey rules.
- Plain text, no emoji; Markdown export mirrors the modal content.

## Motion

Minimal: colour and opacity transitions on hover and focus only. No entrance animations on data.
