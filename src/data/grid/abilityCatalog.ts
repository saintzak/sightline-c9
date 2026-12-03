import type { AgentRole, UtilityCategory } from "../../domain/types.ts";

/**
 * How a cast's on-map effect location is estimated from the GRID ability supplement.
 * - "aim-ray": thrown or fired along the caster's view; landing = first wall hit, capped at `rangeCm`.
 * - "caster": map-targeted or remote placement (Brimstone sky smokes, Astra stars, drones...).
 *   GRID does not record where these land, so the event is pinned to the caster position.
 */
export type LandingModel = "aim-ray" | "caster";

export interface AbilitySpec {
  category: UtilityCategory;
  landing: LandingModel;
  rangeCm: number;
  radiusCm: number;
}

const SMOKE_RADIUS = 410;
const MOLLY_RADIUS = 450;
const FLASH_RADIUS = 320;
const RECON_RADIUS = 900;
const SENTINEL_RADIUS = 350;

function smoke(landing: LandingModel, rangeCm = 0): AbilitySpec {
  return { category: "smoke", landing, rangeCm, radiusCm: SMOKE_RADIUS };
}
function flash(landing: LandingModel, rangeCm = 0): AbilitySpec {
  return { category: "flash", landing, rangeCm, radiusCm: FLASH_RADIUS };
}
function recon(landing: LandingModel, rangeCm = 0): AbilitySpec {
  return { category: "recon", landing, rangeCm, radiusCm: RECON_RADIUS };
}
function molly(landing: LandingModel, rangeCm = 0): AbilitySpec {
  return { category: "molly", landing, rangeCm, radiusCm: MOLLY_RADIUS };
}
function sentinel(landing: LandingModel, rangeCm = 0): AbilitySpec {
  return { category: "sentinel", landing, rangeCm, radiusCm: SENTINEL_RADIUS };
}

/**
 * Tactical utility tracked by Sightline, keyed by GRID ability id.
 * Movement, healing and most ultimates are intentionally absent: they are not placement decisions
 * a coach scouts, and `classifyAbility` returns null for them.
 * Walls (Toxic Screen, High Tide, Fast Lane...) count as "smoke" because they block vision.
 * Stuns, concussions and nearsights count as "flash" (they deny a fight the same way).
 */
const ABILITY_SPECS: Record<string, AbilitySpec> = {
  // Controllers
  "dark-cover": smoke("caster"),
  paranoia: flash("aim-ray", 3500),
  "sky-smoke": smoke("caster"),
  incendiary: molly("aim-ray", 1500),
  "orbital-strike": molly("caster"),
  "toxic-screen": smoke("aim-ray", 5000),
  "poison-cloud": smoke("aim-ray", 1500),
  "snake-bite": molly("aim-ray", 1500),
  "viper's-pit": smoke("caster"),
  stars: smoke("caster"),
  "nebula-dissipate": smoke("caster"),
  "gravity-well": flash("caster"),
  "nova-pulse": flash("caster"),
  cove: smoke("aim-ray", 1500),
  "high-tide": smoke("aim-ray", 4000),
  cascade: smoke("aim-ray", 2000),
  ruse: smoke("caster"),
  meddle: molly("aim-ray", 1200),
  // Duelists
  cloudburst: smoke("aim-ray", 900),
  blaze: smoke("aim-ray", 1200),
  curveball: flash("aim-ray", 900),
  "hot-hands": molly("aim-ray", 1200),
  leer: flash("aim-ray", 1500),
  "boom-bot": recon("aim-ray", 2500),
  "paint-shells": molly("aim-ray", 1500),
  blindside: flash("aim-ray", 1500),
  "fast-lane": smoke("aim-ray", 3000),
  "relay-bolt": flash("aim-ray", 1500),
  undercut: flash("aim-ray", 2500),
  contingency: smoke("aim-ray", 1500),
  saturate: flash("aim-ray", 1500),
  // Initiators
  "owl-drone": recon("caster"),
  "shock-bolt": molly("aim-ray", 2500),
  "recon-bolt": recon("aim-ray", 3000),
  aftershock: molly("aim-ray", 800),
  flashpoint: flash("aim-ray", 1000),
  "fault-line": flash("aim-ray", 3000),
  trailblazer: recon("aim-ray", 1500),
  "guiding-light": flash("aim-ray", 1500),
  "frag-ment": molly("aim-ray", 1500),
  "flash-drive": flash("aim-ray", 1500),
  "zero-point": recon("aim-ray", 2500),
  prowler: recon("aim-ray", 2000),
  seize: flash("aim-ray", 1500),
  haunt: recon("aim-ray", 2000),
  dizzy: flash("aim-ray", 1500),
  "mosh-pit": molly("aim-ray", 1500),
  "stealth-drone": recon("caster"),
  "special-delivery": flash("caster"),
  "guided-salvo": molly("caster"),
  // Sentinels
  alarmbot: sentinel("aim-ray", 600),
  turret: sentinel("aim-ray", 600),
  nanoswarm: molly("aim-ray", 1200),
  trapwire: sentinel("caster"),
  "cyber-cage": smoke("aim-ray", 1000),
  spycam: recon("caster"),
  "barrier-orb": smoke("aim-ray", 600),
  "slow-orb": molly("aim-ray", 1500),
  trademark: sentinel("aim-ray", 600),
  gravnet: flash("aim-ray", 1500),
  "sonic-sensor": sentinel("aim-ray", 600),
  "barrier-mesh": smoke("aim-ray", 600),
  razorvine: molly("aim-ray", 1200),
  shear: smoke("aim-ray", 600),
  "arc-rose": flash("caster"),
};

const AGENT_ROLES: Record<string, AgentRole> = {
  astra: "Controller",
  brimstone: "Controller",
  clove: "Controller",
  harbor: "Controller",
  omen: "Controller",
  viper: "Controller",
  miks: "Controller",
  iso: "Duelist",
  jett: "Duelist",
  neon: "Duelist",
  phoenix: "Duelist",
  raze: "Duelist",
  reyna: "Duelist",
  waylay: "Duelist",
  yoru: "Duelist",
  breach: "Initiator",
  fade: "Initiator",
  gekko: "Initiator",
  "kay/o": "Initiator",
  skye: "Initiator",
  sova: "Initiator",
  tejo: "Initiator",
  chamber: "Sentinel",
  cypher: "Sentinel",
  deadlock: "Sentinel",
  killjoy: "Sentinel",
  sage: "Sentinel",
  veto: "Sentinel",
  vyse: "Sentinel",
};

export function classifyAbility(abilityId: string): AbilitySpec | null {
  return ABILITY_SPECS[abilityId] ?? null;
}

export function agentRole(agentId: string): AgentRole {
  return AGENT_ROLES[agentId.toLowerCase()] ?? "Initiator";
}

/** "kay/o" -> "KAY/O", "brimstone" -> "Brimstone", "hunter's-fury" -> "Hunter's Fury". */
export function displayName(id: string): string {
  if (id === "kay/o") return "KAY/O";
  return id
    .split("-")
    .map((part) => (part.length === 0 ? part : part[0]!.toUpperCase() + part.slice(1)))
    .join(" ");
}

export function trackedAbilityIds(): string[] {
  return Object.keys(ABILITY_SPECS);
}
