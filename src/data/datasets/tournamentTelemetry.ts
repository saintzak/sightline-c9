import type {
  AgentRole,
  CircuitType,
  EconomyTier,
  MapId,
  OperatorDuel,
  RoundTelemetry,
  SeriesTelemetry,
  Side,
  UtilityCategory,
  UtilityEvent,
  Vec2,
} from "@/domain/types";

interface UtilityTemplate {
  agent: string;
  role: AgentRole;
  ability: string;
  category: UtilityCategory;
  origin: Vec2;
  target: Vec2;
  radius: number;
  zone: string;
  baseTimeSec: number;
  chance: number;
}

interface OperatorTemplate {
  player: string;
  agent: string;
  anchor: Vec2;
  aimAngleDeg: number;
  fovDeg: number;
  zone: string;
  baseTimeSec: number;
  weight: number;
  firstContactProb: number;
  killProb: number;
  repositionProb: number;
}

interface SeriesBlueprintConfig {
  seriesId: string;
  gridSeriesRef: string;
  tournament: string;
  circuit: CircuitType;
  patch: string;
  date: string;
  teamName: string;
  opponentName: string;
  mapId: MapId;
  seed: number;
  defenseUtility: UtilityTemplate[];
  attackUtility: UtilityTemplate[];
  defenseOps: OperatorTemplate[];
  attackOps: OperatorTemplate[];
}

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampCoord(v: number): number {
  return Number(Math.max(0.09, Math.min(0.91, v)).toFixed(3));
}

function jitter(rand: () => number, spread: number): number {
  return (rand() - 0.5) * 2 * spread;
}

function generateEconomySequence(rand: () => number): Array<{
  economy: EconomyTier;
  teamCredits: number;
}> {
  const sequence: Array<{ economy: EconomyTier; teamCredits: number }> = [];
  for (let i = 0; i < 24; i += 1) {
    const halfRound = i % 12;
    if (halfRound === 0) {
      sequence.push({ economy: "pistol", teamCredits: 4000 });
    } else if (halfRound === 1) {
      sequence.push({
        economy: rand() > 0.45 ? "force" : "eco",
        teamCredits: Math.round(10800 + rand() * 3400),
      });
    } else if (halfRound === 2 || halfRound === 6 || halfRound === 9) {
      const isEco = rand() > 0.52;
      sequence.push({
        economy: isEco ? "eco" : "force",
        teamCredits: isEco
          ? Math.round(8200 + rand() * 3600)
          : Math.round(15200 + rand() * 3200),
      });
    } else {
      sequence.push({
        economy: "full_buy",
        teamCredits: Math.round(19600 + rand() * 7800),
      });
    }
  }
  return sequence;
}

function pickWeightedOp(
  templates: OperatorTemplate[],
  rand: () => number
): OperatorTemplate | null {
  const totalWeight = templates.reduce((acc, t) => acc + t.weight, 0);
  if (totalWeight <= 0) return null;
  let roll = rand() * totalWeight;
  for (const tpl of templates) {
    roll -= tpl.weight;
    if (roll <= 0) return tpl;
  }
  return templates[0] ?? null;
}

function synthesizeSeries(cfg: SeriesBlueprintConfig): SeriesTelemetry {
  const rand = createPrng(cfg.seed);
  const economies = generateEconomySequence(rand);
  const rounds: RoundTelemetry[] = [];

  for (let rIdx = 0; rIdx < 24; rIdx += 1) {
    const roundNumber = rIdx + 1;
    const side: Side = rIdx < 12 ? "defense" : "attack";
    const econ = economies[rIdx] ?? { economy: "full_buy", teamCredits: 21000 };

    const opBuyChance =
      econ.economy === "pistol"
        ? 0
        : econ.economy === "eco"
          ? 0.05
          : econ.economy === "force"
            ? 0.22
            : econ.teamCredits >= 23500
              ? 0.84
              : 0.68;

    const operatorBought = rand() < opBuyChance;
    const utilityTemplates =
      side === "defense" ? cfg.defenseUtility : cfg.attackUtility;
    const opTemplates = side === "defense" ? cfg.defenseOps : cfg.attackOps;

    const utilityEvents: UtilityEvent[] = [];
    let uSeq = 0;
    for (const tpl of utilityTemplates) {
      const econModifier =
        econ.economy === "pistol"
          ? 0.62
          : econ.economy === "eco"
            ? 0.55
            : 1.0;
      if (rand() > tpl.chance * econModifier) continue;

      uSeq += 1;
      const timestampSec = Math.max(
        2,
        Math.min(96, Math.round(tpl.baseTimeSec + jitter(rand, 4.5)))
      );

      utilityEvents.push({
        id: `${cfg.seriesId}-r${roundNumber}-u${uSeq}`,
        roundNumber,
        timestampSec,
        agent: tpl.agent,
        role: tpl.role,
        ability: tpl.ability,
        category: tpl.category,
        origin: {
          x: clampCoord(tpl.origin.x + jitter(rand, 0.012)),
          y: clampCoord(tpl.origin.y + jitter(rand, 0.012)),
        },
        target: {
          x: clampCoord(tpl.target.x + jitter(rand, 0.018)),
          y: clampCoord(tpl.target.y + jitter(rand, 0.018)),
        },
        radius: tpl.radius,
        zone: tpl.zone,
      });
    }

    const operatorDuels: OperatorDuel[] = [];
    let opSecuredKill = false;
    if (operatorBought) {
      const chosen = pickWeightedOp(opTemplates, rand);
      if (chosen) {
        const killSecured = rand() < chosen.killProb;
        opSecuredKill = killSecured;
        const duelTime = Math.max(
          5,
          Math.min(82, Math.round(chosen.baseTimeSec + jitter(rand, 3.5)))
        );
        operatorDuels.push({
          id: `${cfg.seriesId}-r${roundNumber}-op1`,
          roundNumber,
          timestampSec: duelTime,
          player: chosen.player,
          agent: chosen.agent,
          anchor: {
            x: clampCoord(chosen.anchor.x + jitter(rand, 0.008)),
            y: clampCoord(chosen.anchor.y + jitter(rand, 0.008)),
          },
          aimAngleDeg: Number(
            ((chosen.aimAngleDeg + jitter(rand, 4.5) + 360) % 360).toFixed(1)
          ),
          fovDeg: chosen.fovDeg,
          zone: chosen.zone,
          firstContact: rand() < chosen.firstContactProb,
          killSecured,
          repositioned: rand() < chosen.repositionProb,
        });
      }
    }

    const baseWinProb =
      econ.economy === "eco"
        ? 0.24
        : econ.economy === "force"
          ? 0.42
          : opSecuredKill
            ? 0.78
            : utilityEvents.length >= 4
              ? 0.62
              : 0.48;

    rounds.push({
      roundNumber,
      side,
      economy: econ.economy,
      teamCredits: econ.teamCredits,
      won: rand() < baseWinProb,
      operatorBought,
      utilityEvents,
      operatorDuels,
    });
  }

  return {
    seriesId: cfg.seriesId,
    gridSeriesRef: cfg.gridSeriesRef,
    tournament: cfg.tournament,
    circuit: cfg.circuit,
    patch: cfg.patch,
    date: cfg.date,
    teamName: cfg.teamName,
    opponentName: cfg.opponentName,
    mapId: cfg.mapId,
    rounds,
  };
}

const SERIES_CONFIGS: SeriesBlueprintConfig[] = [
  {
    seriesId: "sim-ascent-demo",
    gridSeriesRef: "simulated · seed 202601 (not real match data)",
    tournament: "Simulated demo series",
    circuit: "VCT",
    patch: "10.04",
    date: "2026-10-18",
    teamName: "Demo Opponent A",
    opponentName: "Demo Home Team",
    mapId: "ascent",
    seed: 202601,
    defenseUtility: [
      {
        agent: "Sova",
        role: "Initiator",
        ability: "Recon Bolt",
        category: "recon",
        origin: { x: 0.25, y: 0.22 },
        target: { x: 0.23, y: 0.51 },
        radius: 0.075,
        zone: "A Main",
        baseTimeSec: 8,
        chance: 0.86,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "Dark Cover (One-Way)",
        category: "smoke",
        origin: { x: 0.34, y: 0.25 },
        target: { x: 0.235, y: 0.42 },
        radius: 0.064,
        zone: "A Main",
        baseTimeSec: 12,
        chance: 0.82,
      },
      {
        agent: "Killjoy",
        role: "Sentinel",
        ability: "Nanoswarm Trap",
        category: "sentinel",
        origin: { x: 0.72, y: 0.28 },
        target: { x: 0.785, y: 0.44 },
        radius: 0.055,
        zone: "B Main",
        baseTimeSec: 9,
        chance: 0.8,
      },
      {
        agent: "KAY/O",
        role: "Initiator",
        ability: "ZERO/point Knife",
        category: "recon",
        origin: { x: 0.45, y: 0.31 },
        target: { x: 0.49, y: 0.56 },
        radius: 0.078,
        zone: "Mid Top",
        baseTimeSec: 14,
        chance: 0.72,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "Paranoia Flash",
        category: "flash",
        origin: { x: 0.33, y: 0.31 },
        target: { x: 0.24, y: 0.49 },
        radius: 0.052,
        zone: "A Main",
        baseTimeSec: 34,
        chance: 0.65,
      },
      {
        agent: "Killjoy",
        role: "Sentinel",
        ability: "Alarmbot + Swarm",
        category: "molly",
        origin: { x: 0.7, y: 0.24 },
        target: { x: 0.75, y: 0.34 },
        radius: 0.06,
        zone: "B Lane",
        baseTimeSec: 56,
        chance: 0.58,
      },
    ],
    attackUtility: [
      {
        agent: "Omen",
        role: "Controller",
        ability: "Dark Cover",
        category: "smoke",
        origin: { x: 0.48, y: 0.68 },
        target: { x: 0.43, y: 0.36 },
        radius: 0.066,
        zone: "Catwalk",
        baseTimeSec: 15,
        chance: 0.82,
      },
      {
        agent: "Sova",
        role: "Initiator",
        ability: "Owl Drone",
        category: "recon",
        origin: { x: 0.23, y: 0.6 },
        target: { x: 0.24, y: 0.34 },
        radius: 0.07,
        zone: "A Site",
        baseTimeSec: 18,
        chance: 0.78,
      },
      {
        agent: "KAY/O",
        role: "Initiator",
        ability: "FLASH/drive",
        category: "flash",
        origin: { x: 0.23, y: 0.5 },
        target: { x: 0.25, y: 0.33 },
        radius: 0.05,
        zone: "A Site",
        baseTimeSec: 38,
        chance: 0.75,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "Heaven Smoke",
        category: "smoke",
        origin: { x: 0.28, y: 0.56 },
        target: { x: 0.32, y: 0.16 },
        radius: 0.065,
        zone: "A Heaven",
        baseTimeSec: 42,
        chance: 0.74,
      },
      {
        agent: "Killjoy",
        role: "Sentinel",
        ability: "Post-Plant Swarm",
        category: "molly",
        origin: { x: 0.22, y: 0.48 },
        target: { x: 0.24, y: 0.28 },
        radius: 0.058,
        zone: "A Site",
        baseTimeSec: 68,
        chance: 0.64,
      },
    ],
    defenseOps: [
      {
        player: "SimSniperA",
        agent: "Jett",
        anchor: { x: 0.235, y: 0.335 },
        aimAngleDeg: 90,
        fovDeg: 32,
        zone: "A Main Arch",
        baseTimeSec: 13,
        weight: 0.52,
        firstContactProb: 0.85,
        killProb: 0.68,
        repositionProb: 0.82,
      },
      {
        player: "SimSniperA",
        agent: "Jett",
        anchor: { x: 0.52, y: 0.36 },
        aimAngleDeg: 92,
        fovDeg: 36,
        zone: "Mid Market Arch",
        baseTimeSec: 11,
        weight: 0.28,
        firstContactProb: 0.76,
        killProb: 0.59,
        repositionProb: 0.88,
      },
      {
        player: "SimSniperA",
        agent: "Jett",
        anchor: { x: 0.785, y: 0.33 },
        aimAngleDeg: 90,
        fovDeg: 30,
        zone: "B Main Chokepoint",
        baseTimeSec: 16,
        weight: 0.2,
        firstContactProb: 0.7,
        killProb: 0.61,
        repositionProb: 0.74,
      },
    ],
    attackOps: [
      {
        player: "SimSniperA",
        agent: "Jett",
        anchor: { x: 0.51, y: 0.67 },
        aimAngleDeg: 270,
        fovDeg: 34,
        zone: "Mid Top Courtyard",
        baseTimeSec: 12,
        weight: 0.6,
        firstContactProb: 0.8,
        killProb: 0.62,
        repositionProb: 0.85,
      },
      {
        player: "SimSniperA",
        agent: "Jett",
        anchor: { x: 0.235, y: 0.58 },
        aimAngleDeg: 270,
        fovDeg: 30,
        zone: "A Main Approach",
        baseTimeSec: 17,
        weight: 0.4,
        firstContactProb: 0.72,
        killProb: 0.55,
        repositionProb: 0.78,
      },
    ],
  },
  {
    seriesId: "sim-haven-demo",
    gridSeriesRef: "simulated · seed 202602 (not real match data)",
    tournament: "Simulated demo series",
    circuit: "Game Changers",
    patch: "10.04",
    date: "2026-10-29",
    teamName: "Demo Opponent B",
    opponentName: "Demo Home Team",
    mapId: "haven",
    seed: 202602,
    defenseUtility: [
      {
        agent: "Breach",
        role: "Initiator",
        ability: "Fault Line",
        category: "flash",
        origin: { x: 0.84, y: 0.36 },
        target: { x: 0.86, y: 0.56 },
        radius: 0.062,
        zone: "A Long",
        baseTimeSec: 7,
        chance: 0.84,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "Dark Cover",
        category: "smoke",
        origin: { x: 0.74, y: 0.3 },
        target: { x: 0.85, y: 0.46 },
        radius: 0.066,
        zone: "A Long",
        baseTimeSec: 11,
        chance: 0.8,
      },
      {
        agent: "Sova",
        role: "Initiator",
        ability: "Recon Bolt",
        category: "recon",
        origin: { x: 0.24, y: 0.32 },
        target: { x: 0.13, y: 0.58 },
        radius: 0.074,
        zone: "C Long",
        baseTimeSec: 9,
        chance: 0.82,
      },
      {
        agent: "Cypher",
        role: "Sentinel",
        ability: "Cyber Cage + Trip",
        category: "sentinel",
        origin: { x: 0.28, y: 0.41 },
        target: { x: 0.28, y: 0.49 },
        radius: 0.056,
        zone: "Garage",
        baseTimeSec: 13,
        chance: 0.78,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "Mid Window Smoke",
        category: "smoke",
        origin: { x: 0.49, y: 0.34 },
        target: { x: 0.5, y: 0.52 },
        radius: 0.062,
        zone: "Mid Window",
        baseTimeSec: 32,
        chance: 0.66,
      },
    ],
    attackUtility: [
      {
        agent: "Sova",
        role: "Initiator",
        ability: "Recon Bolt",
        category: "recon",
        origin: { x: 0.13, y: 0.68 },
        target: { x: 0.22, y: 0.29 },
        radius: 0.074,
        zone: "C Site",
        baseTimeSec: 16,
        chance: 0.8,
      },
      {
        agent: "Breach",
        role: "Initiator",
        ability: "Flashpoint",
        category: "flash",
        origin: { x: 0.84, y: 0.62 },
        target: { x: 0.84, y: 0.34 },
        radius: 0.054,
        zone: "A Site",
        baseTimeSec: 35,
        chance: 0.74,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "A Heaven Smoke",
        category: "smoke",
        origin: { x: 0.76, y: 0.56 },
        target: { x: 0.74, y: 0.17 },
        radius: 0.065,
        zone: "A Heaven",
        baseTimeSec: 40,
        chance: 0.78,
      },
    ],
    defenseOps: [
      {
        player: "SimSniperB",
        agent: "Jett",
        anchor: { x: 0.145, y: 0.37 },
        aimAngleDeg: 92,
        fovDeg: 28,
        zone: "C Long Backline",
        baseTimeSec: 12,
        weight: 0.48,
        firstContactProb: 0.86,
        killProb: 0.72,
        repositionProb: 0.9,
      },
      {
        player: "SimSniperB",
        agent: "Chamber",
        anchor: { x: 0.86, y: 0.36 },
        aimAngleDeg: 90,
        fovDeg: 30,
        zone: "A Long Angle",
        baseTimeSec: 10,
        weight: 0.34,
        firstContactProb: 0.82,
        killProb: 0.69,
        repositionProb: 0.92,
      },
      {
        player: "SimSniperB",
        agent: "Jett",
        anchor: { x: 0.5, y: 0.44 },
        aimAngleDeg: 90,
        fovDeg: 32,
        zone: "Mid Window",
        baseTimeSec: 15,
        weight: 0.18,
        firstContactProb: 0.74,
        killProb: 0.64,
        repositionProb: 0.85,
      },
    ],
    attackOps: [
      {
        player: "SimSniperB",
        agent: "Jett",
        anchor: { x: 0.13, y: 0.74 },
        aimAngleDeg: 270,
        fovDeg: 28,
        zone: "C Long Cubby",
        baseTimeSec: 14,
        weight: 0.55,
        firstContactProb: 0.78,
        killProb: 0.67,
        repositionProb: 0.86,
      },
      {
        player: "SimSniperB",
        agent: "Jett",
        anchor: { x: 0.86, y: 0.72 },
        aimAngleDeg: 270,
        fovDeg: 30,
        zone: "A Long Garden",
        baseTimeSec: 16,
        weight: 0.45,
        firstContactProb: 0.74,
        killProb: 0.63,
        repositionProb: 0.84,
      },
    ],
  },
  {
    seriesId: "sim-split-demo",
    gridSeriesRef: "simulated · seed 202603 (not real match data)",
    tournament: "Simulated demo series",
    circuit: "VCT",
    patch: "10.04",
    date: "2026-11-02",
    teamName: "Demo Opponent C",
    opponentName: "Demo Home Team",
    mapId: "split",
    seed: 202603,
    defenseUtility: [
      {
        agent: "Viper",
        role: "Controller",
        ability: "Poison Cloud",
        category: "smoke",
        origin: { x: 0.46, y: 0.36 },
        target: { x: 0.5, y: 0.56 },
        radius: 0.065,
        zone: "Mid Bottom",
        baseTimeSec: 9,
        chance: 0.86,
      },
      {
        agent: "Skye",
        role: "Initiator",
        ability: "Guiding Light",
        category: "flash",
        origin: { x: 0.72, y: 0.36 },
        target: { x: 0.77, y: 0.5 },
        radius: 0.052,
        zone: "A Main",
        baseTimeSec: 11,
        chance: 0.8,
      },
      {
        agent: "Cypher",
        role: "Sentinel",
        ability: "Trapwire + Cage",
        category: "sentinel",
        origin: { x: 0.25, y: 0.36 },
        target: { x: 0.23, y: 0.45 },
        radius: 0.056,
        zone: "B Garage",
        baseTimeSec: 8,
        chance: 0.84,
      },
      {
        agent: "Raze",
        role: "Duelist",
        ability: "Paint Shells",
        category: "molly",
        origin: { x: 0.72, y: 0.34 },
        target: { x: 0.76, y: 0.53 },
        radius: 0.06,
        zone: "A Main",
        baseTimeSec: 13,
        chance: 0.78,
      },
    ],
    attackUtility: [
      {
        agent: "Viper",
        role: "Controller",
        ability: "Toxic Screen",
        category: "smoke",
        origin: { x: 0.48, y: 0.65 },
        target: { x: 0.44, y: 0.37 },
        radius: 0.068,
        zone: "Mail",
        baseTimeSec: 16,
        chance: 0.82,
      },
      {
        agent: "Skye",
        role: "Initiator",
        ability: "Trailblazer Dog",
        category: "recon",
        origin: { x: 0.78, y: 0.62 },
        target: { x: 0.74, y: 0.36 },
        radius: 0.068,
        zone: "A Ramps",
        baseTimeSec: 21,
        chance: 0.76,
      },
    ],
    defenseOps: [
      {
        player: "SimSniperC",
        agent: "Jett",
        anchor: { x: 0.23, y: 0.35 },
        aimAngleDeg: 90,
        fovDeg: 32,
        zone: "B Garage Lane",
        baseTimeSec: 14,
        weight: 0.5,
        firstContactProb: 0.82,
        killProb: 0.66,
        repositionProb: 0.84,
      },
      {
        player: "SimSniperC",
        agent: "Jett",
        anchor: { x: 0.765, y: 0.35 },
        aimAngleDeg: 90,
        fovDeg: 30,
        zone: "A Main Screens",
        baseTimeSec: 12,
        weight: 0.5,
        firstContactProb: 0.8,
        killProb: 0.63,
        repositionProb: 0.82,
      },
    ],
    attackOps: [
      {
        player: "SimSniperC",
        agent: "Jett",
        anchor: { x: 0.5, y: 0.66 },
        aimAngleDeg: 270,
        fovDeg: 34,
        zone: "Mid Bottom",
        baseTimeSec: 15,
        weight: 1.0,
        firstContactProb: 0.74,
        killProb: 0.6,
        repositionProb: 0.8,
      },
    ],
  },
  {
    seriesId: "sim-bind-demo",
    gridSeriesRef: "simulated · seed 202604 (not real match data)",
    tournament: "Simulated demo series",
    circuit: "Game Changers",
    patch: "10.04",
    date: "2026-11-09",
    teamName: "Demo Opponent D",
    opponentName: "Demo Home Team",
    mapId: "bind",
    seed: 202604,
    defenseUtility: [
      {
        agent: "Viper",
        role: "Controller",
        ability: "Poison Orb",
        category: "smoke",
        origin: { x: 0.83, y: 0.35 },
        target: { x: 0.85, y: 0.49 },
        radius: 0.064,
        zone: "Showers",
        baseTimeSec: 9,
        chance: 0.84,
      },
      {
        agent: "Skye",
        role: "Initiator",
        ability: "Guiding Light",
        category: "flash",
        origin: { x: 0.31, y: 0.36 },
        target: { x: 0.33, y: 0.53 },
        radius: 0.054,
        zone: "Hookah",
        baseTimeSec: 12,
        chance: 0.82,
      },
      {
        agent: "Brimstone",
        role: "Controller",
        ability: "Sky Smoke",
        category: "smoke",
        origin: { x: 0.67, y: 0.3 },
        target: { x: 0.72, y: 0.48 },
        radius: 0.068,
        zone: "A Short",
        baseTimeSec: 15,
        chance: 0.78,
      },
      {
        agent: "Gekko",
        role: "Initiator",
        ability: "Dizzy Recon",
        category: "recon",
        origin: { x: 0.16, y: 0.36 },
        target: { x: 0.15, y: 0.56 },
        radius: 0.072,
        zone: "B Long",
        baseTimeSec: 10,
        chance: 0.76,
      },
    ],
    attackUtility: [
      {
        agent: "Brimstone",
        role: "Controller",
        ability: "Incendiary",
        category: "molly",
        origin: { x: 0.68, y: 0.58 },
        target: { x: 0.64, y: 0.33 },
        radius: 0.058,
        zone: "Lamps",
        baseTimeSec: 36,
        chance: 0.78,
      },
      {
        agent: "Skye",
        role: "Initiator",
        ability: "Trailblazer",
        category: "recon",
        origin: { x: 0.33, y: 0.6 },
        target: { x: 0.27, y: 0.34 },
        radius: 0.068,
        zone: "B Site",
        baseTimeSec: 22,
        chance: 0.75,
      },
    ],
    defenseOps: [
      {
        player: "SimSniperD",
        agent: "Chamber",
        anchor: { x: 0.17, y: 0.36 },
        aimAngleDeg: 92,
        fovDeg: 28,
        zone: "B Long Garden",
        baseTimeSec: 11,
        weight: 0.56,
        firstContactProb: 0.85,
        killProb: 0.67,
        repositionProb: 0.91,
      },
      {
        player: "SimSniperD",
        agent: "Chamber",
        anchor: { x: 0.73, y: 0.37 },
        aimAngleDeg: 96,
        fovDeg: 32,
        zone: "A Short Truck",
        baseTimeSec: 14,
        weight: 0.44,
        firstContactProb: 0.78,
        killProb: 0.62,
        repositionProb: 0.88,
      },
    ],
    attackOps: [
      {
        player: "SimSniperD",
        agent: "Chamber",
        anchor: { x: 0.15, y: 0.72 },
        aimAngleDeg: 270,
        fovDeg: 28,
        zone: "B Long Teleporter",
        baseTimeSec: 13,
        weight: 1.0,
        firstContactProb: 0.79,
        killProb: 0.64,
        repositionProb: 0.86,
      },
    ],
  },
  {
    seriesId: "sim-lotus-demo",
    gridSeriesRef: "simulated · seed 202605 (not real match data)",
    tournament: "Simulated demo series",
    circuit: "VCT",
    patch: "10.04",
    date: "2026-11-14",
    teamName: "Demo Opponent E",
    opponentName: "Demo Home Team",
    mapId: "lotus",
    seed: 202605,
    defenseUtility: [
      {
        agent: "Fade",
        role: "Initiator",
        ability: "Haunt Eye",
        category: "recon",
        origin: { x: 0.74, y: 0.35 },
        target: { x: 0.78, y: 0.56 },
        radius: 0.075,
        zone: "A Rubble",
        baseTimeSec: 7,
        chance: 0.88,
      },
      {
        agent: "Raze",
        role: "Duelist",
        ability: "Paint Shells",
        category: "molly",
        origin: { x: 0.75, y: 0.36 },
        target: { x: 0.77, y: 0.53 },
        radius: 0.06,
        zone: "A Rubble",
        baseTimeSec: 8,
        chance: 0.84,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "Paranoia",
        category: "flash",
        origin: { x: 0.72, y: 0.38 },
        target: { x: 0.79, y: 0.58 },
        radius: 0.056,
        zone: "A Rubble",
        baseTimeSec: 9,
        chance: 0.8,
      },
      {
        agent: "Killjoy",
        role: "Sentinel",
        ability: "Turret + Swarm",
        category: "sentinel",
        origin: { x: 0.24, y: 0.33 },
        target: { x: 0.22, y: 0.47 },
        radius: 0.058,
        zone: "C Mound",
        baseTimeSec: 12,
        chance: 0.82,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "B Main Smoke",
        category: "smoke",
        origin: { x: 0.5, y: 0.37 },
        target: { x: 0.5, y: 0.54 },
        radius: 0.064,
        zone: "B Pillars",
        baseTimeSec: 28,
        chance: 0.7,
      },
    ],
    attackUtility: [
      {
        agent: "Fade",
        role: "Initiator",
        ability: "Prowler",
        category: "recon",
        origin: { x: 0.79, y: 0.64 },
        target: { x: 0.74, y: 0.36 },
        radius: 0.066,
        zone: "A Tree",
        baseTimeSec: 15,
        chance: 0.82,
      },
      {
        agent: "Omen",
        role: "Controller",
        ability: "C Waterfall Smoke",
        category: "smoke",
        origin: { x: 0.21, y: 0.6 },
        target: { x: 0.31, y: 0.24 },
        radius: 0.065,
        zone: "Waterfall",
        baseTimeSec: 39,
        chance: 0.75,
      },
    ],
    defenseOps: [
      {
        player: "SimSniperE",
        agent: "Jett",
        anchor: { x: 0.23, y: 0.36 },
        aimAngleDeg: 95,
        fovDeg: 32,
        zone: "C Mound Long",
        baseTimeSec: 11,
        weight: 0.54,
        firstContactProb: 0.88,
        killProb: 0.74,
        repositionProb: 0.9,
      },
      {
        player: "SimSniperE",
        agent: "Jett",
        anchor: { x: 0.74, y: 0.37 },
        aimAngleDeg: 85,
        fovDeg: 34,
        zone: "A Rubble Arch",
        baseTimeSec: 10,
        weight: 0.46,
        firstContactProb: 0.84,
        killProb: 0.71,
        repositionProb: 0.88,
      },
    ],
    attackOps: [
      {
        player: "SimSniperE",
        agent: "Jett",
        anchor: { x: 0.22, y: 0.68 },
        aimAngleDeg: 270,
        fovDeg: 30,
        zone: "C Lobby Approach",
        baseTimeSec: 14,
        weight: 1.0,
        firstContactProb: 0.82,
        killProb: 0.69,
        repositionProb: 0.87,
      },
    ],
  },
];

/**
 * SIMULATED demo series: seeded pseudo-random telemetry on hand-drawn schematic maps.
 * Teams and players are fictional. Used only as an offline fallback and for unit tests;
 * real scouting profiles come from the GRID ingest (scripts/ingest-grid.ts).
 */
export const CURATED_SERIES_LIST: SeriesTelemetry[] =
  SERIES_CONFIGS.map(synthesizeSeries);

export function getSeriesById(seriesId: string): SeriesTelemetry | undefined {
  return CURATED_SERIES_LIST.find((s) => s.seriesId === seriesId);
}
