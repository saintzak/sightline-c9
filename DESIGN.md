# DESIGN.md - Sightline

Source of truth for the Sightline interface. It records the design language that already exists in
the app; new screens follow it instead of introducing a second style.

## Product and audience

A scouting workbench for VALORANT coaches and analysts preparing for a specific opponent on a
specific map. Sessions are long, desk-based and data-dense; the coach reads numbers, compares
slices and exports a one-page report for players. Mobile is for checking a report, not for
building one.

## Direction

Tactical analysis console (Obsidian Graphite): neutral dark surfaces (`#0a0b0e` / `#111318`), hairline 1px borders (`#20242e`), one cyan accent (`#00aeef`) reserved for the selected state and primary actions, and semantic color reserved for meaning (emerald = cut by smoke, amber = caution or small sample, rose = Operator). Site names and zones on the map are neutral, and win rates are not colored: at these sample sizes a red or green number would claim more than the data shows. The map well stays low contrast; panels around it stay quiet.

## Tokens

| Role | Value |
|---|---|
| Page background | `#0a0b0e` |
| Panel | `#111318` |
| Inset panel / map well | `#0c0e13` / `#0b0d12` |
| Elevated chip / active control | `#181b22` |
| Border | `#20242e` |
| Border, strong / inputs | `#2d3342` |
| Accent (selection, primary action) | `#00aeef` |
| Text, primary | `#edf1f7` / `#d0d6e0` |
| Text, secondary | `#9aa3b2` |
| Text, muted / captions | `#828b9c` (5.4:1 on panels) |
| Success / denied | `#10b981`, light `#34d399` |
| Caution / small sample | `#f59e0b`, light `#fbbf24` |
| Operator positions, duel lines, peek times | `#f43f5e` |
| Cast density (sequential, one hue) | `#204676` to `#3e8dc7` to `#bfe0f5` |

Tinted fills use the role colour at 10 % with a 40 % border (`bg-[#00aeef]/10 border-[#00aeef]/40`).

## Type

- UI text: Space Grotesk (`--font-space-grotesk`).
- Values, clocks and source badges: JetBrains Mono (`--font-jetbrains-mono`). Sentences and captions stay in Space Grotesk.
- Scale: 11 px captions (10 px only for map labels and axis ticks), 12-13 px body, 14-16 px panel titles, 18-20 px KPI values.
- Section labels: 12 px, semibold, uppercase, wide tracking, secondary text colour.

## Numbers

- Every rate shown to a coach carries its sample next to it (`k/N rounds`, `N duels`).
- Under the report thresholds (20 rounds, 5 setup rounds, 10 duels) the value gets an amber
  "small sample" / "low n" flag; it is never hidden silently. "Low n" describes the total behind a
  rate, never a small count: 0 of 92 rounds is a well-supported number.
- A setup groups abilities that land together. Its round count means "at least one of these", so
  names are joined with "/" and never with "+".
- "Operator in hand" is the only name for that rate, because it includes saved Operators.
- Learned maps say "ATK BARRIERS (AVG)" and "DEF BARRIERS (AVG)": GRID positions start when the
  round goes live. Only hand-drawn schematics have a spawn label.
- One name per metric everywhere: "Op Corridors Smoked" (smoke only, duel-weighted) and
  "Combined denial" (smoke + flash + recon on one anchor, capped at 94 %).
- Times read as the round clock (`1:25`) in the workbench. Reports and game plans may add the `T+15s` offset, but only next to the clock.
- Holdout results claim a difference when duel lines and corridor share move the same way, or when
  lines tie and the corridor gap is 5 points or more, wins and losses alike; otherwise they read
  "No clear difference from the baseline".
- Source is always visible: SIMULATED, IMPORTED, GRID AGG or GRID DATA badge, and a source line in
  the report.

## Layout

- Desktop: compact single-row header over Quick Scout presets and a three-column workbench: flat filter/layer rail (`250px`), unified 4-column telemetry strip over the map canvas, and analytics sidebar (`360px`).
- 1024-1279 px: map and takeaways left, filters under them, analysis right; the whole map fits the first screen.
- Group with a heading and a hairline, not a box inside a box. The map legend sits under the canvas, never over it.
- Under `lg` (1024 px): header wraps cleanly; center canvas stacks first, left filters second, sidebar third; zero horizontal scroll at `390 px`.
- Layer toggles use flat interactive rows (disabled cleanly with a `local` chip in snapshot mode); primary metrics sit in one hairline-divided strip rather than separate boxed cards.
- Radius 4-6 px (`rounded`, `rounded-md`); no shadows except modals.

## Filters

- Side (segmented buttons), Economy, Period (tournament stage, shown only when a profile spans
  more than one), Agent and Utility.
- Agent, Utility and the clock need per-event data. Aggregate profiles have none, so these controls
  are hidden there. A Period slice covers all economies, so Economy stays visible but disabled (40 %
  opacity) while a period is set.

## Keyboard and screen readers

- Dialogs use `useModalDialog`: focus moves in, stays in, and returns to the opening button. Escape
  closes, and the page behind does not scroll. A click on the backdrop closes the report but not the
  import dialog, where it would lose pasted text. Layer shortcuts look for `[role=dialog]`, so keep it.
- Both tab sets use `tabs.ts`: one Tab stop, arrow keys, Home and End.
- Toggles, chips and cards set `aria-pressed`. "Link copied" is announced, and shown in words on phones.
- "Block the line" and "Smoke the position" steer Auto-Counter and the 2-Smoke Plan alike.

## Links

- `p`, `side`, `eco`, `event`, `tab` and `pins` describe the board. `vs` names the opponent and stays in
  the address while a matchup is set. `us` names our team, only when the board shows the opponent.
  `view=prep` opens the game plan and needs a valid `vs`; otherwise the board opens with a notice.
- A matchup is separate from the profile on screen. Picking another team from the selector or Quick
  Scout ends it; looking at a call on the map does not.
- The selection colour marks one spot at a time: the selected setup, or the place a game plan call names.

## Report and print

- The scouting report is a modal over the workbench and prints alone (`print-report`; page
  chrome has `no-print`). On paper it switches to dark text on white with light grey rules.
- A printed game plan stands alone: both sources, match dates, the day it was made, the product name
  and the site address. It fits one A4 page.
- Plain text, no emoji; Markdown export mirrors the modal content.

## Motion

Minimal: colour and opacity transitions on hover and focus only. No entrance animations on data.
