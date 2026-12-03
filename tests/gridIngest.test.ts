import { describe, expect, it } from "vitest";
import {
  agentRole,
  classifyAbility,
  displayName,
} from "@/data/grid/abilityCatalog";
import {
  boundaryWalls,
  buildOccupancyGrid,
  clusterPlantSites,
  compassLabel,
  createMapFrame,
  deriveBlueprint,
  floorRectangles,
  isWalkable,
  marchToWall,
  toNormalized,
  toNormalizedDirection,
} from "@/data/grid/mapGeometry";
import {
  createSeriesReplay,
  parseSupplementRow,
  type GridEnvelope,
  type SupplementCast,
} from "@/data/grid/seriesReplay";
import { buildTeamMapProfile, classifyEconomy } from "@/data/grid/profileBuilder";
import type { Vec2 } from "@/domain/types";

// Fixtures are synthetic: no licensed GRID data is used or stored in this repository.

function squarePoints(x0: number, y0: number, x1: number, y1: number, step = 0.004): Vec2[] {
  const pts: Vec2[] = [];
  for (let x = x0; x < x1; x += step) {
    for (let y = y0; y < y1; y += step) {
      pts.push({ x, y }, { x, y });
    }
  }
  return pts;
}

describe("ability catalog", () => {
  it("classifies tracked utility and ignores movement abilities", () => {
    expect(classifyAbility("dark-cover")).toMatchObject({ category: "smoke", landing: "caster" });
    expect(classifyAbility("flashpoint")).toMatchObject({ category: "flash", landing: "aim-ray" });
    expect(classifyAbility("recon-bolt")?.category).toBe("recon");
    expect(classifyAbility("tailwind")).toBeNull();
    expect(classifyAbility("not-a-real-ability")).toBeNull();
  });

  it("maps agents to roles and formats display names", () => {
    expect(agentRole("omen")).toBe("Controller");
    expect(agentRole("kay/o")).toBe("Initiator");
    expect(displayName("kay/o")).toBe("KAY/O");
    expect(displayName("hunter's-fury")).toBe("Hunter's Fury");
  });
});

describe("map geometry learned from positions", () => {
  it("builds a square, aspect-preserving frame with screen-down y", () => {
    const frame = createMapFrame({ min: { x: -6000, y: -7000 }, max: { x: 6000, y: 7000 } });
    expect(frame.sideCm).toBe(14000);
    expect(toNormalized(frame, { x: 0, y: 0 })).toEqual({ x: 0.5, y: 0.5 });
    const top = toNormalized(frame, { x: 0, y: 7000 });
    expect(top.y).toBeCloseTo(0, 6);
    expect(toNormalizedDirection({ x: 0, y: 1 })).toEqual({ x: 0, y: -1 });
    expect(toNormalizedDirection({ x: 0, y: 0 })).toBeNull();
    expect(() => createMapFrame({ min: { x: 0, y: 0 }, max: { x: 0, y: 10 } })).toThrow();
  });

  it("turns position samples into a walkable mask, floor rectangles and boundary walls", () => {
    const grid = buildOccupancyGrid(squarePoints(0.25, 0.25, 0.5, 0.5), { size: 32, minComponentCells: 4 });
    expect(isWalkable(grid, { x: 0.3, y: 0.3 })).toBe(true);
    expect(isWalkable(grid, { x: 0.8, y: 0.8 })).toBe(false);

    const rects = floorRectangles(grid);
    expect(rects.length).toBe(1);
    const walls = boundaryWalls(grid);
    expect(walls.length).toBe(4);
    const xs = walls.flatMap((w) => [w.x1, w.x2]);
    expect(Math.min(...xs)).toBeCloseTo(0.25, 2);
    expect(Math.max(...xs)).toBeCloseTo(0.5, 2);
  });

  it("drops isolated specks smaller than the component threshold", () => {
    const pts = [...squarePoints(0.1, 0.1, 0.4, 0.4), { x: 0.9, y: 0.9 }, { x: 0.9, y: 0.9 }];
    const grid = buildOccupancyGrid(pts, { size: 32, minComponentCells: 4 });
    expect(isWalkable(grid, { x: 0.9, y: 0.9 })).toBe(false);
  });

  it("marches an aim ray to the edge of the learned floor", () => {
    const grid = buildOccupancyGrid(squarePoints(0.2, 0.2, 0.6, 0.6), { size: 64, minComponentCells: 4 });
    const hit = marchToWall(grid, { x: 0.3, y: 0.4 }, { x: 1, y: 0 }, 2);
    expect(hit.x).toBeGreaterThan(0.55);
    // Floor edge is quantized to the 1/64 cell that contains the last sample.
    expect(hit.x).toBeLessThanOrEqual(0.6 + 1 / 64);
    const capped = marchToWall(grid, { x: 0.3, y: 0.4 }, { x: 1, y: 0 }, 0.1);
    // Capped by range: lands within one march step (half a cell) before 0.3 + 0.1.
    expect(capped.x).toBeLessThanOrEqual(0.4);
    expect(capped.x).toBeGreaterThan(0.4 - 1 / 64);
  });

  it("clusters spike plants into sites and names them by compass, never by letter", () => {
    const plants: Vec2[] = [];
    for (let i = 0; i < 20; i += 1) plants.push({ x: 0.15 + (i % 5) * 0.004, y: 0.5 + i * 0.001 });
    for (let i = 0; i < 12; i += 1) plants.push({ x: 0.85 - (i % 4) * 0.004, y: 0.5 + i * 0.001 });
    plants.push({ x: 0.5, y: 0.95 });
    const sites = clusterPlantSites(plants);
    expect(sites.map((s) => s.plantCount)).toEqual([20, 12]);
    expect(compassLabel(sites[0]!.centroid, { x: 0.5, y: 0.5 })).toBe("W");
    expect(compassLabel(sites[1]!.centroid, { x: 0.5, y: 0.5 })).toBe("E");
    expect(compassLabel({ x: 0.5, y: 0.1 }, { x: 0.5, y: 0.5 })).toBe("N");
  });

  it("derives a complete blueprint with sites, spawns and callouts", () => {
    const pts = [
      ...squarePoints(0.1, 0.4, 0.9, 0.6),
      ...squarePoints(0.45, 0.1, 0.55, 0.9),
    ];
    const grid = buildOccupancyGrid(pts, { size: 64, minComponentCells: 4 });
    const plants = [
      ...Array.from({ length: 10 }, (_, i) => ({ x: 0.15 + i * 0.002, y: 0.5 })),
      ...Array.from({ length: 10 }, (_, i) => ({ x: 0.85 - i * 0.002, y: 0.5 })),
    ];
    const bp = deriveBlueprint({
      mapId: "testmap",
      displayName: "Testmap",
      grid,
      plants,
      attackerSpawnSamples: [{ x: 0.5, y: 0.88 }],
      defenderSpawnSamples: [{ x: 0.5, y: 0.12 }],
      gameCount: 3,
    });
    expect(bp.siteZones.map((z) => z.label).sort()).toEqual(["E SITE", "W SITE"]);
    expect(bp.callouts.map((c) => c.name)).toEqual(expect.arrayContaining(["MID", "ATK SPAWN", "DEF SPAWN", "W APPROACH"]));
    expect(bp.wallSegments.length).toBeGreaterThan(8);
    expect(isWalkable(grid, bp.attackerSpawn)).toBe(true);
  });
});

const BOUNDS = { min: { x: -5000, y: -5000 }, max: { x: 5000, y: 5000 } };

function player(id: string, name: string, agent: string, x: number, y: number, items: string[] = []) {
  return {
    id,
    name,
    character: { id: agent, name: agent },
    position: { x, y },
    inventory: { items: items.map((it) => ({ id: it })) },
  };
}

function fullGame(money: number, loadout: number) {
  return {
    id: "game-1",
    started: true,
    finished: false,
    map: { name: "testmap", bounds: BOUNDS },
    titleVersion: { name: "10.04" },
    startedAt: "2026-07-01T20:00:00.000Z",
    teams: [
      {
        id: "79",
        name: "Cloud9",
        side: "defender",
        money,
        loadoutValue: loadout,
        players: [
          player("p1", "OpPlayer", "chamber", 0, 3000, ["operator", "classic"]),
          player("p2", "Smoker", "omen", 500, 3000, ["vandal"]),
        ],
      },
      {
        id: "80",
        name: "Rival",
        side: "attacker",
        money,
        loadoutValue: loadout,
        players: [player("p3", "Entry", "jett", 0, -3000, ["vandal"])],
      },
    ],
  };
}

function envelope(at: string, events: unknown[]): GridEnvelope {
  return { occurredAt: at, seriesId: "s1", events: events as GridEnvelope["events"] };
}

function buildFixtureReplay() {
  const supplement = new Map<string, SupplementCast>();
  supplement.set("ev-flash", { position: { x: 0, y: 0 }, view: { x: 1, y: 0 } });
  const replay = createSeriesReplay("s1", supplement);
  const t0 = Date.parse("2026-07-01T20:00:00.000Z");
  const at = (sec: number) => new Date(t0 + sec * 1000).toISOString();

  replay.push(
    envelope(at(0), [
      { type: "series-started-game", target: { type: "game", id: "game-1" }, includesFullState: true, seriesState: { games: [fullGame(800, 0)] } },
    ])
  );
  replay.push(envelope(at(1), [{ type: "game-started-round", target: { type: "round", id: "round-2", state: { sequenceNumber: 2 } } }]));
  replay.push(envelope(at(1), [{ type: "round-started-freezetime", includesFullState: true, seriesState: { games: [fullGame(21000, 0)] } }]));
  replay.push(envelope(at(31), [{ type: "round-ended-freezetime", includesFullState: true, seriesState: { games: [fullGame(1000, 22000)] } }]));
  // Buy-phase cast before freeze-time end would be ignored; this one is live (t = 5 s).
  replay.push(
    envelope(at(36), [
      {
        id: "ev-flash",
        type: "player-used-ability",
        actor: { type: "player", id: "p2", state: { game: { position: { x: 0, y: 0 } } } },
        target: { type: "ability", id: "paranoia" },
      },
    ])
  );
  replay.push(
    envelope(at(48), [
      {
        type: "player-killed-player",
        actor: {
          type: "player",
          id: "p1",
          state: { game: { position: { x: 0, y: 3000 } } },
          stateDelta: { game: { weaponKills: { operator: 1 } }, round: { firstKill: true } },
        },
        target: { type: "player", id: "p3", state: { game: { position: { x: 0, y: -1000 } } } },
      },
    ])
  );
  replay.push(
    envelope(at(52), [
      {
        type: "player-damaged-player",
        actor: { type: "player", id: "p1", state: { game: { position: { x: 1500, y: 3000 } } } },
        target: { type: "player", id: "p3", state: { game: { position: { x: 0, y: -1000 } } } },
      },
    ])
  );
  replay.push(
    envelope(at(60), [
      { type: "player-completed-plantBomb", actor: { type: "player", id: "p3", state: { game: { position: { x: -3000, y: 0 } } } } },
    ])
  );
  replay.push(
    envelope(at(70), [{ type: "team-won-round", actor: { type: "team", id: "79" }, target: { type: "round", id: "round-2", state: { sequenceNumber: 2 } } }])
  );
  return replay.finish();
}

describe("GRID series replay", () => {
  it("parses supplement rows and rejects low-quality or non-GRID casts", () => {
    const ok = parseSupplementRow({
      grid_event_id: "e1",
      in_grid: true,
      quality: "ok",
      interpolated: { position: { x: 1, y: 2, z: 3 }, view: { x: 0, y: 1, z: 0 } },
    });
    expect(ok).toEqual(["e1", { position: { x: 1, y: 2 }, view: { x: 0, y: 1 } }]);
    expect(parseSupplementRow({ grid_event_id: "e2", in_grid: true, quality: "gap_exceeded", interpolated: { position: { x: 1, y: 2 } } })).toBeNull();
    expect(parseSupplementRow({ grid_event_id: null, in_grid: false, quality: "ok" })).toBeNull();
  });

  it("reconstructs rounds, economy, Operator holders, casts, kills and winners from envelopes", () => {
    const { games, stats } = buildFixtureReplay();
    expect(games).toHaveLength(1);
    const game = games[0]!;
    expect(game.mapName).toBe("testmap");
    expect(game.players.p1).toMatchObject({ name: "OpPlayer", teamId: "79", agent: "chamber" });
    const round = game.rounds[0]!;
    expect(round.number).toBe(2);
    expect(round.teams["79"]).toMatchObject({ side: "defender", bankAtBuyStart: 21000, loadoutAtRoundStart: 22000, operatorHolders: ["p1"] });
    expect(round.winnerTeamId).toBe("79");
    expect(round.casts).toHaveLength(1);
    expect(round.casts[0]).toMatchObject({ abilityId: "paranoia", tSec: 5, fromSupplement: true });
    expect(round.kills[0]).toMatchObject({ weapon: "operator", firstKill: true, tSec: 17 });
    expect(round.plants).toEqual([{ x: -3000, y: 0 }]);
    expect(round.track.some((p) => p.playerId === "p1")).toBe(true);
    expect(round.track.some((p) => p.playerId === "p3")).toBe(false);
    expect(stats.castsWithSupplement).toBe(1);
  });
});

describe("team-map scouting profile", () => {
  it("classifies economy tiers from round-start team loadout", () => {
    expect(classifyEconomy(1, 22000)).toBe("pistol");
    expect(classifyEconomy(13, 22000)).toBe("pistol");
    expect(classifyEconomy(5, 4000)).toBe("eco");
    expect(classifyEconomy(5, 15000)).toBe("force");
    expect(classifyEconomy(5, 22000)).toBe("full_buy");
  });

  it("turns a replayed game into Sightline rounds with inferred landings and Operator duels", () => {
    const { games } = buildFixtureReplay();
    const frame = createMapFrame(BOUNDS);
    const grid = buildOccupancyGrid(squarePoints(0.1, 0.1, 0.9, 0.9, 0.01), { size: 64, minComponentCells: 4 });
    const blueprint = deriveBlueprint({
      mapId: "testmap",
      displayName: "Testmap",
      grid,
      plants: [{ x: 0.2, y: 0.5 }, { x: 0.2, y: 0.5 }],
      attackerSpawnSamples: [{ x: 0.5, y: 0.8 }],
      defenderSpawnSamples: [{ x: 0.5, y: 0.2 }],
      gameCount: 1,
    });
    const { series, stats } = buildTeamMapProfile({
      teamId: "79",
      teamName: "Cloud9",
      mapId: "testmap",
      frame,
      grid,
      blueprint,
      games: [{ replay: games[0]!, tournament: "Test Cup", circuit: "VCT", date: "2026-07-01" }],
    });
    expect(series.seriesId).toBe("grid:cloud9:testmap");
    expect(series.opponentName).toBe("Rival");
    expect(series.rounds).toHaveLength(1);
    const round = series.rounds[0]!;
    expect(round).toMatchObject({ side: "defense", economy: "full_buy", won: true, operatorBought: true, teamCredits: 21000, event: "Test Cup" });

    const flash = round.utilityEvents[0]!;
    expect(flash).toMatchObject({ agent: "Omen", role: "Controller", ability: "Paranoia", category: "flash" });
    expect(flash.origin).toEqual({ x: 0.5, y: 0.5 });
    expect(flash.target.x).toBeGreaterThan(0.75);
    expect(flash.target.y).toBeCloseTo(0.5, 3);
    expect(stats.castsAimInferred).toBe(1);

    const duel = round.operatorDuels[0]!;
    expect(duel).toMatchObject({ player: "OpPlayer", agent: "Chamber", firstContact: true, killSecured: true, repositioned: true });
    expect(duel.anchor).toEqual({ x: 0.5, y: 0.2 });
    expect(duel.aimAngleDeg).toBeCloseTo(90, 1);
  });
});
