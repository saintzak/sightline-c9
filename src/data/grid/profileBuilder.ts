import type {
  CircuitType,
  EconomyTier,
  OperatorDuel,
  RoundTelemetry,
  SeriesTelemetry,
  TacticalMapBlueprint,
  UtilityEvent,
  Vec2,
} from "../../domain/types.ts";
import { agentRole, classifyAbility, displayName } from "./abilityCatalog.ts";
import {
  cmToNormalized,
  marchToWall,
  toNormalized,
  toNormalizedDirection,
  type MapFrame,
  type OccupancyGrid,
} from "./mapGeometry.ts";
import type { GameReplay, RoundRecord } from "./seriesReplay.ts";

/** Team loadout value (credits on the bodies of all five players) when the round goes live. */
export const ECO_LOADOUT_MAX = 7500;
export const FORCE_LOADOUT_MAX = 19000;
const PISTOL_ROUNDS = new Set([1, 13]);
const OPERATOR_FOV_DEG = 32;
const REPOSITION_CM = 500;
const REPOSITION_MIN_GAP_MS = 2000;

export function classifyEconomy(roundNumber: number, loadout: number | null): EconomyTier {
  if (PISTOL_ROUNDS.has(roundNumber)) return "pistol";
  if (loadout === null) return "force";
  if (loadout < ECO_LOADOUT_MAX) return "eco";
  if (loadout < FORCE_LOADOUT_MAX) return "force";
  return "full_buy";
}

export interface GameContext {
  replay: GameReplay;
  tournament: string;
  circuit: CircuitType;
  date: string;
}

export interface ProfileInput {
  teamId: string;
  teamName: string;
  mapId: string;
  frame: MapFrame;
  grid: OccupancyGrid;
  blueprint: TacticalMapBlueprint;
  games: GameContext[];
}

export interface ProfileStats {
  rounds: number;
  casts: number;
  castsAimInferred: number;
  castsCasterPinned: number;
  castsIgnored: number;
  operatorDuels: number;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function nearestCallout(blueprint: TacticalMapBlueprint, p: Vec2): string {
  let best = blueprint.name;
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of blueprint.callouts) {
    const d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = c.name;
    }
  }
  return best;
}

function norm(frame: MapFrame, p: Vec2): Vec2 {
  const n = toNormalized(frame, p);
  return { x: round3(clamp01(n.x)), y: round3(clamp01(n.y)) };
}

function buildUtilityEvents(
  input: ProfileInput,
  game: GameReplay,
  round: RoundRecord,
  profileRound: number,
  stats: ProfileStats
): UtilityEvent[] {
  const events: UtilityEvent[] = [];
  round.casts.forEach((cast, i) => {
    const player = game.players[cast.playerId];
    if (!player || player.teamId !== input.teamId) return;
    const spec = classifyAbility(cast.abilityId);
    if (!spec) {
      stats.castsIgnored += 1;
      return;
    }
    const origin = norm(input.frame, cast.position);
    let target = origin;
    const dir = cast.view ? toNormalizedDirection(cast.view) : null;
    if (spec.landing === "aim-ray" && dir) {
      const landing = marchToWall(input.grid, origin, dir, cmToNormalized(input.frame, spec.rangeCm));
      target = { x: round3(clamp01(landing.x)), y: round3(clamp01(landing.y)) };
      stats.castsAimInferred += 1;
    } else {
      stats.castsCasterPinned += 1;
    }
    stats.casts += 1;
    const agentId = player.agent ?? "unknown";
    events.push({
      id: `${game.gameId.slice(0, 8)}-r${round.number}-u${i}`,
      roundNumber: profileRound,
      timestampSec: Math.round(cast.tSec * 10) / 10,
      agent: displayName(agentId),
      role: agentRole(agentId),
      ability: displayName(cast.abilityId),
      category: spec.category,
      origin,
      target,
      radius: round3(cmToNormalized(input.frame, spec.radiusCm)),
      zone: nearestCallout(input.blueprint, target),
    });
  });
  return events;
}

function aimAngleDeg(from: Vec2, to: Vec2): number {
  const deg = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  return Math.round(((deg + 360) % 360) * 10) / 10;
}

function buildOperatorDuels(
  input: ProfileInput,
  game: GameReplay,
  round: RoundRecord,
  profileRound: number,
  holders: Set<string>
): OperatorDuel[] {
  const duels: OperatorDuel[] = [];
  const firstKillAt = round.kills.reduce((min, k) => Math.min(min, k.atMs), Number.POSITIVE_INFINITY);
  round.kills.forEach((kill, i) => {
    // Symmetric Operator-holder engagement: count every kill or death involving a round-start Op holder.
    const holderIsActor = holders.has(kill.actorId);
    const holderIsTarget = holders.has(kill.targetId);
    if (!holderIsActor && !holderIsTarget) return;
    const holderId = holderIsActor ? kill.actorId : kill.targetId;
    const holderPos = holderIsActor ? kill.actorPos : kill.targetPos;
    const otherPos = holderIsActor ? kill.targetPos : kill.actorPos;
    if (!holderPos || !otherPos) return;
    const anchor = norm(input.frame, holderPos);
    const other = norm(input.frame, otherPos);

    let repositioned = false;
    if (holderIsActor) {
      const next = round.track.find(
        (p) => p.playerId === holderId && p.atMs >= kill.atMs + REPOSITION_MIN_GAP_MS
      );
      if (next) {
        repositioned = Math.hypot(next.position.x - holderPos.x, next.position.y - holderPos.y) > REPOSITION_CM;
      }
    }

    const player = game.players[holderId];
    duels.push({
      id: `${game.gameId.slice(0, 8)}-r${round.number}-op${i}`,
      roundNumber: profileRound,
      timestampSec: Math.round(kill.tSec * 10) / 10,
      player: player?.name ?? holderId,
      agent: displayName(player?.agent ?? "unknown"),
      anchor,
      aimAngleDeg: aimAngleDeg(anchor, other),
      fovDeg: OPERATOR_FOV_DEG,
      duelDist: round3(Math.hypot(other.x - anchor.x, other.y - anchor.y)),
      zone: nearestCallout(input.blueprint, anchor),
      firstContact: kill.atMs === firstKillAt,
      killSecured: holderIsActor,
      repositioned,
    });
  });
  return duels;
}

export function buildTeamMapProfile(input: ProfileInput): { series: SeriesTelemetry; stats: ProfileStats } {
  const stats: ProfileStats = {
    rounds: 0,
    casts: 0,
    castsAimInferred: 0,
    castsCasterPinned: 0,
    castsIgnored: 0,
    operatorDuels: 0,
  };
  const rounds: RoundTelemetry[] = [];
  const tournaments = new Set<string>();
  const circuits = new Set<CircuitType>();
  const opponents = new Map<string, number>();
  const patches = new Set<string>();
  const dates: string[] = [];

  const ordered = [...input.games].sort((a, b) => a.date.localeCompare(b.date));
  for (const ctx of ordered) {
    const game = ctx.replay;
    if (!game.teams[input.teamId]) continue;
    tournaments.add(ctx.tournament);
    circuits.add(ctx.circuit);
    dates.push(ctx.date);
    if (game.patch) patches.add(game.patch);
    for (const [teamId, name] of Object.entries(game.teams)) {
      if (teamId !== input.teamId) opponents.set(name, (opponents.get(name) ?? 0) + 1);
    }

    for (const round of game.rounds) {
      const teamState = round.teams[input.teamId];
      if (!teamState || round.winnerTeamId === null || round.freezeEndAtMs === null) continue;
      const profileRound = rounds.length + 1;
      const holders = new Set(teamState.operatorHolders);
      const utilityEvents = buildUtilityEvents(input, game, round, profileRound, stats);
      const operatorDuels = buildOperatorDuels(input, game, round, profileRound, holders);
      stats.operatorDuels += operatorDuels.length;
      rounds.push({
        roundNumber: profileRound,
        side: teamState.side === "attacker" ? "attack" : "defense",
        economy: classifyEconomy(round.number, teamState.loadoutAtRoundStart),
        teamCredits: teamState.bankAtBuyStart ?? 0,
        won: round.winnerTeamId === input.teamId,
        operatorBought: holders.size > 0,
        event: ctx.tournament,
        utilityEvents,
        operatorDuels,
      });
    }
  }
  stats.rounds = rounds.length;

  const opponentList = [...opponents.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const sortedDates = [...dates].sort();
  const gameCount = ordered.filter((g) => g.replay.teams[input.teamId]).length;
  const circuit: CircuitType = circuits.size === 1 ? [...circuits][0]! : "Custom GRID";
  const slug = input.teamName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

  return {
    series: {
      seriesId: `grid:${slug}:${input.mapId}`,
      gridSeriesRef: `GRID · ${gameCount} maps · ${sortedDates[0] ?? "?"} → ${sortedDates.at(-1) ?? "?"}`,
      tournament: [...tournaments].join(" · "),
      circuit,
      patch: [...patches].sort().join(", ") || "n/a",
      date: sortedDates.at(-1) ?? "",
      teamName: input.teamName,
      opponentName:
        opponentList.length <= 2 ? opponentList.join(" & ") : `${opponentList.length} opponents`,
      mapId: input.mapId,
      rounds,
    },
    stats,
  };
}
