/** Hand-drawn schematic maps used by the simulated demo series. */
export type HandDrawnMapId = "ascent" | "haven" | "split" | "bind" | "lotus";

/** GRID map name (e.g. "lotus", "corrode") or a hand-drawn schematic id. */
export type MapId = string;

export type Side = "attack" | "defense";

export type EconomyTier = "pistol" | "eco" | "force" | "full_buy";

export type RoundPhase = "early" | "mid" | "late";

export type UtilityCategory = "smoke" | "flash" | "recon" | "sentinel" | "molly";

export type AgentRole = "Controller" | "Duelist" | "Initiator" | "Sentinel";

export type CircuitType = "VCT" | "Game Changers" | "Custom GRID";

export type CounterPinKind = "smoke" | "flash" | "recon";

export interface Vec2 {
  x: number;
  y: number;
}

export interface WallSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface MapZonePolygon {
  id: string;
  label: string;
  kind: "site" | "mid" | "spawn_attack" | "spawn_defense";
  points: Vec2[];
}

export interface MapCallout {
  name: string;
  x: number;
  y: number;
  emphasis?: "site" | "lane";
}

export interface TacticalMapBlueprint {
  id: MapId;
  name: string;
  subtitle: string;
  floorPolygons: Vec2[][];
  siteZones: MapZonePolygon[];
  wallSegments: WallSegment[];
  callouts: MapCallout[];
  attackerSpawn: Vec2;
  defenderSpawn: Vec2;
}

export interface UtilityEvent {
  id: string;
  roundNumber: number;
  timestampSec: number;
  agent: string;
  role: AgentRole;
  ability: string;
  category: UtilityCategory;
  origin: Vec2;
  target: Vec2;
  radius: number;
  zone: string;
}

export interface DuelAngleBin {
  /** Center angle in degrees (quantized to 30-degree sectors [0..330]). */
  angleDeg: number;
  /** Number of duels in this angular sector (minimum 3). */
  count: number;
  /** Median normalized holder-to-opponent distance in this sector [0..1], rounded to 0.01. */
  medianDist: number;
}

export interface OperatorDuel {
  id: string;
  roundNumber: number;
  timestampSec: number;
  player: string;
  agent: string;
  anchor: Vec2;
  aimAngleDeg: number;
  fovDeg: number;
  /** Normalized holder-to-opponent distance (local/series mode only; never exported in aggregates). */
  duelDist?: number;
  zone: string;
  firstContact: boolean;
  killSecured: boolean;
  repositioned: boolean;
}

export interface RoundTelemetry {
  roundNumber: number;
  side: Side;
  economy: EconomyTier;
  teamCredits: number;
  won: boolean;
  operatorBought: boolean;
  /** Tournament stage the round was played in; absent for data that does not carry it. */
  event?: string;
  utilityEvents: UtilityEvent[];
  operatorDuels: OperatorDuel[];
}

export interface SeriesTelemetry {
  seriesId: string;
  gridSeriesRef: string;
  tournament: string;
  circuit: CircuitType;
  patch: string;
  date: string;
  teamName: string;
  opponentName: string;
  mapId: MapId;
  rounds: RoundTelemetry[];
}

export interface ScoutFilter {
  side: Side | "all";
  economy: EconomyTier | "all";
  phase: RoundPhase | "all";
  agent: string | "all";
  utilityCategory: UtilityCategory | "all";
  maxClockSec: number;
  /** Period filter: a tournament stage name; absent or "all" keeps every round. */
  event?: string | "all";
}

export interface EventSample {
  name: string;
  rounds: number;
}

export interface KdeHotspot {
  x: number;
  y: number;
  intensity: number;
  nearestCallout: string;
  eventCount: number;
}

export interface KdeHeatmapGrid {
  gridSize: number;
  bandwidth: number;
  values: number[];
  /** Peak height in overlapping casts; absent for snapshots, which do not publish it. */
  maxDensity?: number;
  sampleCount: number;
  roundCount: number;
  hotspots: KdeHotspot[];
}

export interface SignatureSetupCluster {
  id: string;
  label: string;
  zone: string;
  centroid: Vec2;
  agents: string[];
  abilities: string[];
  categories: UtilityCategory[];
  medianTimestampSec: number;
  roundCount: number;
  frequencyPct: number;
  winRatePct: number;
  eventCount: number;
  sampleEvents: UtilityEvent[];
}

export interface SightlineOcclusionResult {
  anchor: Vec2;
  aimAngleDeg: number;
  fovDeg: number;
  baselinePolygon: Vec2[];
  counteredPolygon: Vec2[];
  baselineArea: number;
  counteredArea: number;
  occludedPct: number;
}

export interface OperatorAnchorProfile {
  id: string;
  zone: string;
  anchor: Vec2;
  aimAngleDeg: number;
  fovDeg: number;
  primaryPlayer: string;
  agents: string[];
  duelCount: number;
  firstContactPct: number;
  firstKillWinPct: number;
  medianPeekSec: number | null;
  /** 25th-percentile duel clock in seconds (early contact benchmark; requires >= 4 duels). */
  p25PeekSec?: number;
  /** 75th-percentile duel clock in seconds (late contact benchmark; requires >= 4 duels). */
  p75PeekSec?: number;
  /** Quantized 30-degree angular sectors (count >= 3) of historical duel sightlines from this anchor. */
  duelAngleBins?: DuelAngleBin[];
  repositionRatePct: number;
  threatScore: number;
  sightline: SightlineOcclusionResult;
}

export interface EconomyBuyBucket {
  label: string;
  minCredits: number;
  maxCredits: number;
  totalRounds: number;
  opRounds: number;
  buyRatePct: number;
}

export interface OperatorProfileSummary {
  totalRounds: number;
  opBuyRounds: number;
  opBuyRatePct: number;
  totalDuels: number;
  overallFirstKillPct: number;
  repositionRatePct: number;
  predictabilityIndex: number;
  buyTriggerLabel: string;
  buyTriggerCredits: number;
  economyCurve: EconomyBuyBucket[];
  anchors: OperatorAnchorProfile[];
}

export interface CounterPin {
  id: string;
  kind: CounterPinKind;
  x: number;
  y: number;
  radius: number;
  deployTimeSec: number;
}

export type StageHoldoutBacktestResult =
  | {
      status: "insufficient-data";
      side: Side | "all";
      stageCount: number;
      trainEvents: string[];
      holdoutEvent: string | null;
      trainDuels: number;
      holdoutDuels: number;
      reason: string;
    }
  | {
      status: "evaluated";
      side: Side | "all";
      trainEvents: string[];
      holdoutEvent: string;
      trainDuels: number;
      holdoutDuels: number;
      smokeRadius: number;
      smokeDurationSec: number;
      pinCount: 1 | 2;
      optimizedPins: CounterPin[];
      baselinePin: CounterPin;
      baselinePins?: CounterPin[];
      skippedLaterEvents?: string[];
      optimizedCorridorOccludedPct: number;
      baselineCorridorOccludedPct: number;
      corridorDeltaPct: number;
      holdoutRaysHit: number;
      holdoutRaysTotal: number;
      holdoutRayCoveragePct: number | null;
      baselineRaysHit: number;
      baselineRayCoveragePct: number | null;
      holdoutWindowMatchPct: number | null;
      baselineWindowMatchPct: number | null;
    };

export interface AnchorCounterImpact {
  anchorId: string;
  zone: string;
  player: string;
  duelCount: number;
  smokeOccludedPct: number;
  flashDisruptionPct: number;
  reconCoveragePct: number;
  combinedMitigationPct: number;
  medianPeekSec: number | null;
  recommendedDeploySec: number | null;
  duelsDenied: number;
  duelRaysHit: number;
  duelRaysTotal: number;
  /** Deploy time that `smokeWindowFraction` was estimated for. */
  windowDeploySec: number | null;
  /** Smoke that `windowDeploySec` belongs to; null when it is only the advised time. */
  windowSmokePinId: string | null;
  smokeWindowFraction: number | null;
  smokeDurationSec: number;
  estimatedWindowDuels: number | null;
  counteredPolygon: Vec2[];
}

export interface CounterSimResult {
  pins: CounterPin[];
  totalCorridorOccludedPct: number;
  historicalEngagementsDenied: number;
  duelRaysHitTotal: number;
  duelRaysEvaluatedTotal: number;
  smokeDurationSec: number;
  baselineFirstKillPct: number;
  projectedFirstKillPct: number;
  estimatedFirstKillDropPct: number;
  recommendedDeployWindowSec: number | null;
  anchorImpacts: AnchorCounterImpact[];
  tacticalVerdict: string;
}

export interface ScoutAnalysisResult {
  seriesMeta: {
    seriesId: string;
    gridSeriesRef: string;
    tournament: string;
    circuit: CircuitType;
    patch: string;
    date: string;
    teamName: string;
    opponentName: string;
    mapId: MapId;
  };
  matchedRounds: number;
  totalRounds: number;
  matchedWinRatePct: number;
  filteredUtilityEvents: UtilityEvent[];
  filteredOperatorDuels: OperatorDuel[];
  availableAgents: string[];
  /** Tournament stages present in the profile, with the rounds each contributes. */
  availableEvents: EventSample[];
  heatmap: KdeHeatmapGrid;
  signatureSetups: SignatureSetupCluster[];
  operatorProfile: OperatorProfileSummary;
  /** Set when the result comes from a committed aggregate snapshot instead of per-cast data. */
  snapshot?: boolean;
  /** Snapshot slice withheld because it, or a slice it would reveal, has too few rounds to publish. */
  suppressed?: boolean;
}

export interface CoachBriefingSection {
  title: string;
  bullets: string[];
}

export interface StageRateDelta {
  fromPct: number;
  toPct: number;
  deltaPct: number;
  fromCount: number;
  fromTotal: number;
  toCount: number;
  toTotal: number;
  notable: boolean;
  lowSample: boolean;
  status: "notable" | "stable" | "low-sample";
}

export interface PersistentSetupMatch {
  /** Zone and shared abilities only, so it never names an ability one of the stages did not have. */
  label: string;
  zone: string;
  /** Where the later stage's setup sits on the map. */
  centroid: Vec2;
  /** Abilities that both stages have. */
  abilities: string[];
  /** Abilities that only one stage has. That stage's round count includes them. */
  fromOnlyAbilities: string[];
  toOnlyAbilities: string[];
  fromFrequencyPct: number;
  toFrequencyPct: number;
  fromRoundCount: number;
  toRoundCount: number;
  fromWinRatePct: number;
  toWinRatePct: number;
  frequencyDeltaPct: number;
}

export interface StageSetupSummary {
  label: string;
  zone: string;
  abilities: string[];
  frequencyPct: number;
  roundCount: number;
}

export interface AnchorShiftItem {
  zone: string;
  status: "retained" | "player-changed" | "new" | "unseen";
  fromPlayer?: string;
  toPlayer?: string;
  fromDuelCount?: number;
  toDuelCount?: number;
  fromFirstKillPct?: number;
  toFirstKillPct?: number;
}

export type StageShiftResult =
  | {
      status: "single-stage";
      side: Side | "all";
      stageCount: number;
      currentStage: string | null;
      reason: string;
    }
  | {
      status: "compared";
      side: Side | "all";
      fromEvent: string;
      toEvent: string;
      fromRounds: number;
      toRounds: number;
      orderedStages: EventSample[];
      winRate: StageRateDelta;
      opBuyRate: StageRateDelta;
      opFirstKillRate: StageRateDelta;
      persistentSetups: PersistentSetupMatch[];
      newSetups: StageSetupSummary[];
      absentSetups: StageSetupSummary[];
      anchorChanges: AnchorShiftItem[];
      summaryBullets: string[];
      /** Stage the user picked that has no published numbers for this side, so two others are compared. */
      unavailableEvent?: string;
    };

export interface CoachBriefingReport {
  generatedAt: string;
  headline: string;
  /** e.g. "Defense side · all economies · 134 of 289 rounds" */
  scope: string;
  /** Where the numbers come from (real GRID data, GRID aggregates or simulated demo data). */
  sourceNote: string;
  summary: string;
  /** Top decision-first coach bullets (max 3), each carrying explicit sample sizes. */
  keyTakeaways: string[];
  /** Sample-size cautions a coach should read before trusting the rates. */
  warnings: string[];
  sections: CoachBriefingSection[];
  markdown: string;
}
