import type { Vec2 } from "../../domain/types.ts";
import type { MapBounds } from "./mapGeometry.ts";

/**
 * Streaming reducer over one GRID VALORANT series feed (one JSON envelope per line).
 * It keeps only what Sightline needs per round, in game centimetres, and never stores
 * whole envelopes, so a 1 GB uncompressed feed stays cheap.
 */

export interface SupplementCast {
  position: Vec2;
  view: Vec2 | null;
}

export interface CastRecord {
  tSec: number;
  playerId: string;
  abilityId: string;
  position: Vec2;
  view: Vec2 | null;
  fromSupplement: boolean;
}

export interface KillRecord {
  tSec: number;
  atMs: number;
  actorId: string;
  targetId: string;
  weapon: string | null;
  actorPos: Vec2 | null;
  targetPos: Vec2 | null;
  firstKill: boolean;
}

export interface TrackPoint {
  atMs: number;
  playerId: string;
  position: Vec2;
}

export interface RoundTeamState {
  side: "attacker" | "defender";
  bankAtBuyStart: number | null;
  loadoutAtRoundStart: number | null;
  operatorHolders: string[];
}

export interface RoundRecord {
  number: number;
  freezeEndAtMs: number | null;
  teams: Record<string, RoundTeamState>;
  winnerTeamId: string | null;
  plants: Vec2[];
  spawnSamples: { side: "attacker" | "defender"; position: Vec2 }[];
  casts: CastRecord[];
  kills: KillRecord[];
  track: TrackPoint[];
}

export interface PlayerInfo {
  name: string;
  teamId: string;
  agent: string | null;
}

export interface GameReplay {
  seriesId: string;
  gameId: string;
  mapName: string | null;
  bounds: MapBounds | null;
  patch: string | null;
  startedAt: string | null;
  teams: Record<string, string>;
  players: Record<string, PlayerInfo>;
  rounds: RoundRecord[];
  positions: Vec2[];
  rolledBack: boolean;
}

export interface ReplayStats {
  envelopes: number;
  casts: number;
  castsWithSupplement: number;
  castsBeforeRoundStart: number;
  kills: number;
}

interface GridEvent {
  id?: string;
  type?: string;
  includesFullState?: boolean;
  actor?: { type?: string; id?: string; state?: Record<string, unknown>; stateDelta?: Record<string, unknown> };
  target?: { type?: string; id?: string; state?: Record<string, unknown>; stateDelta?: Record<string, unknown> };
  seriesState?: Record<string, unknown>;
  seriesStateDelta?: Record<string, unknown>;
}

export interface GridEnvelope {
  occurredAt: string;
  seriesId: string;
  events: GridEvent[];
}

type Obj = Record<string, unknown>;

function asObj(v: unknown): Obj | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
}
function asArr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function asNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function asStr(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
function asVec(v: unknown): Vec2 | null {
  const o = asObj(v);
  if (!o) return null;
  const x = asNum(o.x);
  const y = asNum(o.y);
  return x === null || y === null ? null : { x, y };
}

const POSITION_SAMPLE_STRIDE = 1;

export function createSeriesReplay(seriesId: string, supplement: Map<string, SupplementCast>) {
  const games = new Map<string, GameReplay>();
  const rolledBackGames = new Set<string>();
  let currentGameId: string | null = null;
  let currentRound: RoundRecord | null = null;
  const stats: ReplayStats = { envelopes: 0, casts: 0, castsWithSupplement: 0, castsBeforeRoundStart: 0, kills: 0 };
  let positionCounter = 0;

  function game(id: string): GameReplay {
    let g = games.get(id);
    if (!g) {
      g = {
        seriesId,
        gameId: id,
        mapName: null,
        bounds: null,
        patch: null,
        startedAt: null,
        teams: {},
        players: {},
        rounds: [],
        positions: [],
        rolledBack: false,
      };
      games.set(id, g);
    }
    return g;
  }

  function absorbFullGame(gameState: Obj) {
    const id = asStr(gameState.id);
    if (!id) return;
    const g = game(id);
    const map = asObj(gameState.map);
    if (map) {
      g.mapName = asStr(map.name) ?? g.mapName;
      const bounds = asObj(map.bounds);
      const min = asVec(bounds?.min);
      const max = asVec(bounds?.max);
      if (min && max) g.bounds = { min, max };
    }
    g.patch = asStr(asObj(gameState.titleVersion)?.name) ?? g.patch;
    g.startedAt = asStr(gameState.startedAt) ?? g.startedAt;
    for (const t of asArr(gameState.teams)) {
      const team = asObj(t);
      const teamId = asStr(team?.id);
      if (!team || !teamId) continue;
      g.teams[teamId] = asStr(team.name) ?? teamId;
      for (const p of asArr(team.players)) {
        const player = asObj(p);
        const pid = asStr(player?.id);
        if (!player || !pid) continue;
        g.players[pid] = {
          name: asStr(player.name) ?? pid,
          teamId,
          agent: asStr(asObj(player.character)?.name) ?? g.players[pid]?.agent ?? null,
        };
      }
    }
  }

  function activeGameFromState(state: Obj | null): Obj | null {
    const gamesArr = asArr(state?.games).map(asObj).filter((g): g is Obj => g !== null);
    if (currentGameId) {
      const cur = gamesArr.find((g) => g.id === currentGameId);
      if (cur) return cur;
    }
    return gamesArr.find((g) => g.started === true && g.finished !== true) ?? gamesArr.at(-1) ?? null;
  }

  function isOperatorHolder(playerId: string): boolean {
    if (!currentRound) return false;
    for (const team of Object.values(currentRound.teams)) {
      if (team.operatorHolders.includes(playerId)) return true;
    }
    return false;
  }

  function recordPosition(g: GameReplay, pos: Vec2 | null, atMs: number, playerId: string | null) {
    if (!pos) return;
    positionCounter += 1;
    if (positionCounter % POSITION_SAMPLE_STRIDE === 0) g.positions.push(pos);
    // Movement is only kept for Operator holders (reposition-after-shot analysis).
    if (currentRound && playerId && currentRound.freezeEndAtMs !== null && isOperatorHolder(playerId)) {
      currentRound.track.push({ atMs, playerId, position: pos });
    }
  }

  function startRound(g: GameReplay, roundNumber: number) {
    currentRound = {
      number: roundNumber,
      freezeEndAtMs: null,
      teams: {},
      winnerTeamId: null,
      plants: [],
      spawnSamples: [],
      casts: [],
      kills: [],
      track: [],
    };
    g.rounds.push(currentRound);
  }

  function snapshotTeams(gameState: Obj, phase: "buyStart" | "roundStart") {
    if (!currentRound) return;
    for (const t of asArr(gameState.teams)) {
      const team = asObj(t);
      const teamId = asStr(team?.id);
      if (!team || !teamId) continue;
      const side = team.side === "attacker" ? "attacker" : "defender";
      const entry: RoundTeamState = currentRound.teams[teamId] ?? {
        side,
        bankAtBuyStart: null,
        loadoutAtRoundStart: null,
        operatorHolders: [],
      };
      entry.side = side;
      if (phase === "buyStart") {
        entry.bankAtBuyStart = asNum(team.money);
      } else {
        entry.loadoutAtRoundStart = asNum(team.loadoutValue);
        entry.operatorHolders = [];
        for (const p of asArr(team.players)) {
          const player = asObj(p);
          const pid = asStr(player?.id);
          if (!player || !pid) continue;
          const items = asArr(asObj(player.inventory)?.items).map(asObj);
          if (items.some((it) => it?.id === "operator")) entry.operatorHolders.push(pid);
          const pos = asVec(player.position);
          if (pos) currentRound.spawnSamples.push({ side, position: pos });
        }
      }
      currentRound.teams[teamId] = entry;
    }
  }

  function playerPos(part: GridEvent["actor"]): Vec2 | null {
    return asVec(asObj(asObj(part?.state)?.game)?.position);
  }

  function push(envelope: GridEnvelope) {
    stats.envelopes += 1;
    const atMs = Date.parse(envelope.occurredAt);
    for (const ev of envelope.events) {
      const type = ev.type ?? "";

      if (type === "series-started-game") {
        currentGameId = asStr(ev.target?.id) ?? currentGameId;
        currentRound = null;
      } else if (type === "series-!started-game") {
        const id = asStr(ev.target?.id);
        if (id) rolledBackGames.add(id);
      }

      if (ev.includesFullState && ev.seriesState) {
        const g = activeGameFromState(ev.seriesState);
        if (g) {
          if (!currentGameId) currentGameId = asStr(g.id);
          absorbFullGame(g);
        }
      }
      if (!currentGameId) continue;
      const g = game(currentGameId);

      switch (type) {
        case "game-started-round": {
          const seq = asNum(asObj(ev.target?.state)?.sequenceNumber);
          if (seq !== null) startRound(g, seq);
          break;
        }
        case "round-started-freezetime": {
          const gs = activeGameFromState(ev.seriesState ?? null);
          if (gs && ev.includesFullState) snapshotTeams(gs, "buyStart");
          break;
        }
        case "round-ended-freezetime": {
          if (currentRound) currentRound.freezeEndAtMs = atMs;
          const gs = activeGameFromState(ev.seriesState ?? null);
          if (gs && ev.includesFullState) snapshotTeams(gs, "roundStart");
          break;
        }
        case "player-used-ability": {
          const playerId = asStr(ev.actor?.id);
          const abilityId = asStr(ev.target?.id);
          if (!playerId || !abilityId || !currentRound) break;
          if (currentRound.freezeEndAtMs === null) {
            stats.castsBeforeRoundStart += 1;
            break;
          }
          const supp = ev.id ? supplement.get(ev.id) : undefined;
          const position = supp?.position ?? playerPos(ev.actor);
          if (!position) break;
          stats.casts += 1;
          if (supp) stats.castsWithSupplement += 1;
          currentRound.casts.push({
            tSec: (atMs - currentRound.freezeEndAtMs) / 1000,
            playerId,
            abilityId,
            position,
            view: supp?.view ?? null,
            fromSupplement: Boolean(supp),
          });
          break;
        }
        case "player-killed-player": {
          if (!currentRound || currentRound.freezeEndAtMs === null) break;
          const actorId = asStr(ev.actor?.id);
          const targetId = asStr(ev.target?.id);
          if (!actorId || !targetId) break;
          const actorDelta = asObj(ev.actor?.stateDelta);
          const weaponKills = asObj(asObj(actorDelta?.game)?.weaponKills) ?? asObj(asObj(actorDelta?.round)?.weaponKills);
          const weapon = weaponKills ? Object.keys(weaponKills)[0] ?? null : null;
          const firstKill = asObj(actorDelta?.round)?.firstKill === true;
          stats.kills += 1;
          currentRound.kills.push({
            tSec: (atMs - currentRound.freezeEndAtMs) / 1000,
            atMs,
            actorId,
            targetId,
            weapon,
            actorPos: playerPos(ev.actor),
            targetPos: playerPos(ev.target),
            firstKill,
          });
          break;
        }
        case "player-completed-plantBomb": {
          const pos = playerPos(ev.actor);
          if (pos && currentRound) currentRound.plants.push(pos);
          break;
        }
        case "team-won-round": {
          const teamId = asStr(ev.actor?.id);
          const seq = asNum(asObj(ev.target?.state)?.sequenceNumber);
          const round = seq !== null ? g.rounds.find((r) => r.number === seq) : currentRound;
          if (round && teamId) round.winnerTeamId = teamId;
          break;
        }
        default:
          break;
      }

      if (ev.actor?.type === "player") recordPosition(g, playerPos(ev.actor), atMs, asStr(ev.actor.id) ?? null);
      if (ev.target?.type === "player") recordPosition(g, playerPos(ev.target), atMs, asStr(ev.target.id) ?? null);
    }
  }

  function finish(): { games: GameReplay[]; stats: ReplayStats } {
    const out: GameReplay[] = [];
    for (const g of games.values()) {
      g.rolledBack = rolledBackGames.has(g.gameId);
      // A replayed round sequence (restarts) keeps only the last attempt per round number.
      const byNumber = new Map<number, RoundRecord>();
      for (const r of g.rounds) byNumber.set(r.number, r);
      g.rounds = [...byNumber.values()].sort((a, b) => a.number - b.number);
      out.push(g);
    }
    return { games: out, stats };
  }

  return { push, finish };
}

/** Parses one ability-supplement JSONL row into a join entry keyed by GRID event id. */
export function parseSupplementRow(row: unknown): [string, SupplementCast] | null {
  const o = asObj(row);
  if (!o) return null;
  const id = asStr(o.grid_event_id);
  if (!id || o.in_grid !== true) return null;
  if (o.quality !== "ok") return null;
  const interp = asObj(o.interpolated);
  const position = asVec(interp?.position);
  if (!position) return null;
  return [id, { position, view: asVec(interp?.view) }];
}
