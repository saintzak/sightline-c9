import { z } from "zod";
import type {
  MapId,
  OperatorDuel,
  RoundTelemetry,
  SeriesTelemetry,
  UtilityEvent,
} from "@/domain/types";

const Vec2Schema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});

const MapIdSchema = z.enum([
  "ascent",
  "haven",
  "split",
  "bind",
  "lotus",
  "abyss",
  "breeze",
  "corrode",
  "fracture",
  "icebox",
  "pearl",
  "summit",
  "sunset",
]);
const SideSchema = z.enum(["attack", "defense"]);
const EconomySchema = z.enum(["pistol", "eco", "force", "full_buy"]);
const RoleSchema = z.enum(["Controller", "Duelist", "Initiator", "Sentinel"]);
const CategorySchema = z.enum(["smoke", "flash", "recon", "sentinel", "molly"]);

const RoundMetaLineSchema = z.object({
  eventType: z.literal("round_meta"),
  seriesId: z.string().min(1).optional(),
  tournament: z.string().min(1).optional(),
  circuit: z.enum(["VCT", "Game Changers", "Custom GRID"]).optional(),
  teamName: z.string().min(1).optional(),
  opponentName: z.string().min(1).optional(),
  mapId: MapIdSchema.optional(),
  roundNumber: z.number().int().min(1).max(40),
  side: SideSchema,
  economy: EconomySchema,
  teamCredits: z.number().min(0).max(45000),
  won: z.boolean(),
  operatorBought: z.boolean().optional(),
});

const UtilityCastLineSchema = z.object({
  eventType: z.literal("utility_cast"),
  roundNumber: z.number().int().min(1).max(40),
  timestampSec: z.number().min(0).max(120),
  agent: z.string().min(1),
  role: RoleSchema,
  ability: z.string().min(1),
  category: CategorySchema,
  origin: Vec2Schema,
  target: Vec2Schema,
  radius: z.number().min(0.01).max(0.25).default(0.06),
  zone: z.string().min(1),
});

const OperatorDuelLineSchema = z.object({
  eventType: z.literal("operator_duel"),
  roundNumber: z.number().int().min(1).max(40),
  timestampSec: z.number().min(0).max(120),
  player: z.string().min(1),
  agent: z.string().min(1),
  anchor: Vec2Schema,
  aimAngleDeg: z.number().min(0).max(360),
  fovDeg: z.number().min(10).max(120).default(32),
  zone: z.string().min(1),
  firstContact: z.boolean().default(false),
  killSecured: z.boolean().default(false),
  repositioned: z.boolean().default(false),
});

const JsonlEventSchema = z.discriminatedUnion("eventType", [
  RoundMetaLineSchema,
  UtilityCastLineSchema,
  OperatorDuelLineSchema,
]);

export type GridParseResult =
  | { ok: true; series: SeriesTelemetry; parsedLines: number }
  | { ok: false; errors: string[] };

/**
 * Parses chronological GRID-schema JSONL telemetry lines into Sightline's
 * normalized SeriesTelemetry domain structure with strict Zod validation.
 */
export function parseGridJsonlTelemetry(jsonlPayload: string): GridParseResult {
  const lines = jsonlPayload
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return {
      ok: false,
      errors: ["JSONL payload is empty. Provide at least one round_meta event."],
    };
  }

  const errors: string[] = [];
  const roundsMap = new Map<number, RoundTelemetry>();

  let seriesId = "custom-grid-import";
  let tournament = "Custom GRID Telemetry Import";
  let circuit: SeriesTelemetry["circuit"] = "Custom GRID";
  let teamName = "Scouted Team";
  let opponentName = "Opponent B";
  let mapId: MapId = "ascent";

  let utilCounter = 0;
  let opCounter = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (!rawLine) continue;

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawLine);
    } catch {
      errors.push(`Line ${i + 1}: malformed JSON syntax.`);
      continue;
    }

    const result = JsonlEventSchema.safeParse(parsedJson);
    if (!result.success) {
      const issue = result.error.issues[0];
      const fieldPath = issue?.path.join(".") || "root";
      errors.push(
        `Line ${i + 1} (${fieldPath}): ${issue?.message ?? "invalid schema"}`
      );
      continue;
    }

    const event = result.data;
    if (event.eventType === "round_meta") {
      if (event.seriesId) seriesId = event.seriesId;
      if (event.tournament) tournament = event.tournament;
      if (event.circuit) circuit = event.circuit;
      if (event.teamName) teamName = event.teamName;
      if (event.opponentName) opponentName = event.opponentName;
      if (event.mapId) mapId = event.mapId;

      const existing = roundsMap.get(event.roundNumber);
      roundsMap.set(event.roundNumber, {
        roundNumber: event.roundNumber,
        side: event.side,
        economy: event.economy,
        teamCredits: event.teamCredits,
        won: event.won,
        operatorBought: event.operatorBought ?? existing?.operatorBought ?? false,
        utilityEvents: existing?.utilityEvents ?? [],
        operatorDuels: existing?.operatorDuels ?? [],
      });
    } else if (event.eventType === "utility_cast") {
      const round = roundsMap.get(event.roundNumber);
      if (!round) {
        errors.push(
          `Line ${i + 1} (round_meta): missing round_meta for round ${event.roundNumber}.`
        );
        continue;
      }
      utilCounter += 1;
      const cast: UtilityEvent = {
        id: `${seriesId}-u${utilCounter}`,
        roundNumber: event.roundNumber,
        timestampSec: event.timestampSec,
        agent: event.agent,
        role: event.role,
        ability: event.ability,
        category: event.category,
        origin: event.origin,
        target: event.target,
        radius: event.radius,
        zone: event.zone,
      };
      round.utilityEvents.push(cast);
    } else if (event.eventType === "operator_duel") {
      const round = roundsMap.get(event.roundNumber);
      if (!round) {
        errors.push(
          `Line ${i + 1} (round_meta): missing round_meta for round ${event.roundNumber}.`
        );
        continue;
      }
      opCounter += 1;
      round.operatorBought = true;
      const duel: OperatorDuel = {
        id: `${seriesId}-op${opCounter}`,
        roundNumber: event.roundNumber,
        timestampSec: event.timestampSec,
        player: event.player,
        agent: event.agent,
        anchor: event.anchor,
        aimAngleDeg: event.aimAngleDeg,
        fovDeg: event.fovDeg,
        zone: event.zone,
        firstContact: event.firstContact,
        killSecured: event.killSecured,
        repositioned: event.repositioned,
      };
      round.operatorDuels.push(duel);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const rounds = Array.from(roundsMap.values()).sort(
    (a, b) => a.roundNumber - b.roundNumber
  );

  return {
    ok: true,
    parsedLines: lines.length,
    series: {
      seriesId,
      gridSeriesRef: `grid:jsonl:${seriesId}`,
      tournament,
      circuit,
      patch: "unknown",
      date: new Date().toISOString().slice(0, 10),
      teamName,
      opponentName,
      mapId,
      rounds,
    },
  };
}

const GridSeriesStateSchema = z.object({
  id: z.string().min(1),
  tournamentName: z.string().optional(),
  teams: z
    .array(
      z.object({
        name: z.string().min(1),
      })
    )
    .min(1),
  games: z
    .array(
      z.object({
        map: z.object({ name: z.string().min(1) }),
        segments: z
          .array(
            z.object({
              sequenceNumber: z.number().int().min(1),
              side: SideSchema.optional(),
              economy: EconomySchema.optional(),
              teamCredits: z.number().min(0).optional(),
              won: z.boolean().optional(),
            })
          )
          .min(1),
      })
    )
    .min(1),
});

/**
 * Normalizes a GRID Series State GraphQL snapshot into Sightline's domain model.
 */
export function parseGridSeriesStateSnapshot(payload: unknown): GridParseResult {
  const parsed = GridSeriesStateSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map(
        (i) => `${i.path.join(".") || "root"}: ${i.message}`
      ),
    };
  }

  const data = parsed.data;
  const game = data.games[0];
  if (!game) {
    return { ok: false, errors: ["No game segments found in Series State payload."] };
  }

  const rawMap = game.map.name.toLowerCase();
  const mapParse = MapIdSchema.safeParse(rawMap);
  if (!mapParse.success) {
    return {
      ok: false,
      errors: [`map.name: Unknown VALORANT map name "${game.map.name}".`],
    };
  }
  const mapId: MapId = mapParse.data;

  const rounds: RoundTelemetry[] = game.segments.map((seg) => ({
    roundNumber: seg.sequenceNumber,
    side: seg.side ?? (seg.sequenceNumber <= 12 ? "defense" : "attack"),
    economy: seg.economy ?? "full_buy",
    teamCredits: seg.teamCredits ?? 20500,
    won: seg.won ?? false,
    operatorBought: false,
    utilityEvents: [],
    operatorDuels: [],
  }));

  return {
    ok: true,
    parsedLines: rounds.length,
    series: {
      seriesId: `grid-state-${data.id}`,
      gridSeriesRef: `grid:series:${data.id}`,
      tournament: data.tournamentName ?? "GRID Series State Import",
      circuit: "Custom GRID",
      patch: "unknown",
      date: new Date().toISOString().slice(0, 10),
      teamName: data.teams[0]?.name ?? "Scouted Team",
      opponentName: data.teams[1]?.name ?? "Opponent B",
      mapId,
      rounds,
    },
  };
}

export const SAMPLE_GRID_JSONL = [
  JSON.stringify({
    eventType: "round_meta",
    seriesId: "sample-scrim-ascent",
    tournament: "Illustrative Sample Scrim",
    circuit: "Custom GRID",
    teamName: "Sample Scrim Team A",
    opponentName: "Sample Defense B",
    mapId: "ascent",
    roundNumber: 1,
    side: "defense",
    economy: "full_buy",
    teamCredits: 22400,
    won: true,
  }),
  JSON.stringify({
    eventType: "utility_cast",
    roundNumber: 1,
    timestampSec: 8,
    agent: "Sova",
    role: "Initiator",
    ability: "Recon Bolt",
    category: "recon",
    origin: { x: 0.25, y: 0.21 },
    target: { x: 0.23, y: 0.51 },
    radius: 0.075,
    zone: "A Main",
  }),
  JSON.stringify({
    eventType: "utility_cast",
    roundNumber: 1,
    timestampSec: 11,
    agent: "Omen",
    role: "Controller",
    ability: "Dark Cover",
    category: "smoke",
    origin: { x: 0.34, y: 0.24 },
    target: { x: 0.235, y: 0.42 },
    radius: 0.065,
    zone: "A Main",
  }),
  JSON.stringify({
    eventType: "operator_duel",
    roundNumber: 1,
    timestampSec: 13,
    player: "SniperOne",
    agent: "Jett",
    anchor: { x: 0.235, y: 0.335 },
    aimAngleDeg: 90,
    fovDeg: 32,
    zone: "A Main Arch",
    firstContact: true,
    killSecured: true,
    repositioned: true,
  }),
  JSON.stringify({
    eventType: "round_meta",
    roundNumber: 2,
    side: "defense",
    economy: "full_buy",
    teamCredits: 24100,
    won: true,
  }),
  JSON.stringify({
    eventType: "utility_cast",
    roundNumber: 2,
    timestampSec: 9,
    agent: "Sova",
    role: "Initiator",
    ability: "Recon Bolt",
    category: "recon",
    origin: { x: 0.25, y: 0.22 },
    target: { x: 0.235, y: 0.5 },
    radius: 0.075,
    zone: "A Main",
  }),
  JSON.stringify({
    eventType: "utility_cast",
    roundNumber: 2,
    timestampSec: 12,
    agent: "Omen",
    role: "Controller",
    ability: "Dark Cover",
    category: "smoke",
    origin: { x: 0.34, y: 0.25 },
    target: { x: 0.24, y: 0.43 },
    radius: 0.065,
    zone: "A Main",
  }),
  JSON.stringify({
    eventType: "operator_duel",
    roundNumber: 2,
    timestampSec: 12,
    player: "SniperOne",
    agent: "Jett",
    anchor: { x: 0.52, y: 0.36 },
    aimAngleDeg: 92,
    fovDeg: 34,
    zone: "Mid Market Arch",
    firstContact: true,
    killSecured: true,
    repositioned: true,
  }),
].join("\n");
