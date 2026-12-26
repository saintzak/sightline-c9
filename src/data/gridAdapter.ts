import { z } from "zod";
import type {
  MapId,
  OperatorDuel,
  RoundTelemetry,
  SeriesTelemetry,
  UtilityEvent,
} from "@/domain/types";

/** Parsing stops here: a broken file is reported with a readable list, not one line per bad row. */
export const MAX_REPORTED_ERRORS = 50;

/** 100 s round timer plus the 45 s spike, with a small margin. */
export const MAX_EVENT_TIME_SEC = 150;

const MAX_ROUND_NUMBER = 40;
const DEFAULT_IMPORT_ID = "custom-grid-import";
const NameSchema = z.string().min(1).max(80);
const ZoneSchema = z.string().min(1).max(60);
const TimestampSchema = z.number().min(0).max(MAX_EVENT_TIME_SEC);
const RoundNumberSchema = z.number().int().min(1).max(MAX_ROUND_NUMBER);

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

// Strict: a misspelled field name must not silently turn into a default value.
const RoundMetaLineSchema = z.strictObject({
  eventType: z.literal("round_meta"),
  seriesId: NameSchema.optional(),
  tournament: z.string().min(1).max(200).optional(),
  circuit: z.enum(["VCT", "Game Changers", "Custom GRID"]).optional(),
  teamName: NameSchema.optional(),
  opponentName: NameSchema.optional(),
  mapId: MapIdSchema.optional(),
  date: z.iso.date().optional(),
  roundNumber: RoundNumberSchema,
  side: SideSchema,
  economy: EconomySchema,
  teamCredits: z.number().min(0).max(45000),
  won: z.boolean(),
  /** Required: a missing flag would read as "nobody had an Operator" and turn into advice. */
  operatorBought: z.boolean(),
});

const UtilityCastLineSchema = z.strictObject({
  eventType: z.literal("utility_cast"),
  roundNumber: RoundNumberSchema,
  timestampSec: TimestampSchema,
  agent: NameSchema,
  role: RoleSchema,
  ability: NameSchema,
  category: CategorySchema,
  origin: Vec2Schema,
  target: Vec2Schema,
  radius: z.number().min(0.01).max(0.25).default(0.06),
  zone: ZoneSchema,
});

const OperatorDuelLineSchema = z.strictObject({
  eventType: z.literal("operator_duel"),
  roundNumber: RoundNumberSchema,
  timestampSec: TimestampSchema,
  player: NameSchema,
  agent: NameSchema,
  anchor: Vec2Schema,
  aimAngleDeg: z.number().min(0).max(360),
  fovDeg: z.number().min(10).max(120).default(32),
  zone: ZoneSchema,
  firstContact: z.boolean().default(false),
  /** Required: a missing result would count as a lost duel. */
  killSecured: z.boolean(),
  repositioned: z.boolean().default(false),
});

const JsonlEventSchema = z.discriminatedUnion("eventType", [
  RoundMetaLineSchema,
  UtilityCastLineSchema,
  OperatorDuelLineSchema,
]);

export type GridParseResult =
  | { ok: true; series: SeriesTelemetry; parsedLines: number }
  | { ok: false; errors: string[]; truncated?: boolean };

const IDENTITY_FIELDS = ["seriesId", "tournament", "circuit", "teamName", "opponentName", "mapId", "date"] as const;
type SeriesIdentity = Partial<Pick<z.infer<typeof RoundMetaLineSchema>, (typeof IDENTITY_FIELDS)[number]>>;

/** Name of the first identity field on which a later round_meta contradicts the earlier ones. */
function mergeIdentity(known: SeriesIdentity, next: SeriesIdentity): string | null {
  for (const field of IDENTITY_FIELDS) {
    if (next[field] !== undefined && known[field] !== undefined && next[field] !== known[field]) {
      return `${field}: "${next[field]}" does not match "${known[field]}" above. Import one map at a time.`;
    }
  }
  for (const field of IDENTITY_FIELDS) {
    if (known[field] === undefined && next[field] !== undefined) Object.assign(known, { [field]: next[field] });
  }
  return null;
}

/**
 * Parses chronological GRID-schema JSONL telemetry lines into Sightline's
 * normalized SeriesTelemetry domain structure with strict Zod validation.
 * One payload is one map of one series: contradicting identity fields and repeated rounds are
 * errors, because merging them would report habits the team never had on that map.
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
  const roundsWithoutOperator = new Set<number>();
  const lineOfEvent = new Map<string, number>();

  const identity: SeriesIdentity = {};

  let utilCounter = 0;
  let opCounter = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (!rawLine) continue;
    if (errors.length >= MAX_REPORTED_ERRORS) return { ok: false, errors, truncated: true };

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
    if (event.eventType !== "round_meta") {
      const firstLine = lineOfEvent.get(rawLine);
      if (firstLine !== undefined) {
        errors.push(`Line ${i + 1}: exact copy of line ${firstLine}. Remove it, or it counts twice.`);
        continue;
      }
      lineOfEvent.set(rawLine, i + 1);
    }
    if (event.eventType === "round_meta") {
      if (roundsMap.size === 0 && !event.mapId) {
        errors.push(`Line ${i + 1} (mapId): the first round_meta must name the map.`);
      }
      const conflict = mergeIdentity(identity, event);
      if (conflict) {
        errors.push(`Line ${i + 1} (round_meta) ${conflict}`);
        continue;
      }
      if (roundsMap.has(event.roundNumber)) {
        errors.push(`Line ${i + 1} (roundNumber): round ${event.roundNumber} already has a round_meta.`);
        continue;
      }
      if (!event.operatorBought) roundsWithoutOperator.add(event.roundNumber);
      roundsMap.set(event.roundNumber, {
        roundNumber: event.roundNumber,
        side: event.side,
        economy: event.economy,
        teamCredits: event.teamCredits,
        won: event.won,
        operatorBought: event.operatorBought,
        utilityEvents: [],
        operatorDuels: [],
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
        id: `${identity.seriesId ?? DEFAULT_IMPORT_ID}-u${utilCounter}`,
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
      if (roundsWithoutOperator.has(event.roundNumber)) {
        errors.push(`Line ${i + 1} (operator_duel): round ${event.roundNumber} says operatorBought is false.`);
        continue;
      }
      opCounter += 1;
      const duel: OperatorDuel = {
        id: `${identity.seriesId ?? DEFAULT_IMPORT_ID}-op${opCounter}`,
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
  if (!identity.mapId) {
    return { ok: false, errors: ["mapId: the first round_meta must name the map."] };
  }

  const seriesId = identity.seriesId ?? DEFAULT_IMPORT_ID;
  const rounds = Array.from(roundsMap.values()).sort(
    (a, b) => a.roundNumber - b.roundNumber
  );

  return {
    ok: true,
    parsedLines: lines.length,
    series: {
      seriesId,
      gridSeriesRef: `grid:jsonl:${seriesId}`,
      tournament: identity.tournament ?? "Custom GRID Telemetry Import",
      circuit: identity.circuit ?? "Custom GRID",
      patch: "unknown",
      date: identity.date ?? "date unknown",
      teamName: identity.teamName ?? "Scouted Team",
      opponentName: identity.opponentName ?? "Unnamed opponent",
      mapId: identity.mapId,
      rounds,
    },
  };
}

// Strict at every level, like the JSONL lines.
const GridSeriesStateSchema = z.strictObject({
  id: NameSchema,
  tournamentName: z.string().min(1).max(200).optional(),
  teams: z.array(z.strictObject({ name: NameSchema })).min(1).max(2),
  games: z
    .array(
      z.strictObject({
        map: z.strictObject({ name: z.string().min(1).max(40) }),
        segments: z
          .array(
            z.strictObject({
              sequenceNumber: RoundNumberSchema,
              side: SideSchema,
              economy: EconomySchema,
              teamCredits: z.number().min(0).max(45000),
              won: z.boolean(),
              operatorBought: z.boolean(),
            })
          )
          .min(1)
          .max(MAX_ROUND_NUMBER),
      })
    )
    .length(1, "Import one game (map) at a time."),
});

/**
 * Normalizes a GRID Series State GraphQL snapshot into Sightline's domain model.
 * Side, economy, credits, result and the Operator flag are required for every round: a guessed value would show up
 * as a real win rate or buy pattern.
 */
export function parseGridSeriesStateSnapshot(payload: unknown): GridParseResult {
  const parsed = GridSeriesStateSchema.safeParse(payload);
  if (!parsed.success) {
    const { issues } = parsed.error;
    return {
      ok: false,
      errors: issues.slice(0, MAX_REPORTED_ERRORS).map((i) => `${i.path.join(".") || "root"}: ${i.message}`),
      ...(issues.length > MAX_REPORTED_ERRORS ? { truncated: true } : {}),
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

  const seen = new Set<number>();
  for (const { sequenceNumber } of game.segments) {
    if (seen.has(sequenceNumber)) {
      return { ok: false, errors: [`games.0.segments: round ${sequenceNumber} appears more than once.`] };
    }
    seen.add(sequenceNumber);
  }

  const rounds: RoundTelemetry[] = game.segments
    .map((seg) => ({
      roundNumber: seg.sequenceNumber,
      side: seg.side,
      economy: seg.economy,
      teamCredits: seg.teamCredits,
      won: seg.won,
      operatorBought: seg.operatorBought,
      utilityEvents: [],
      operatorDuels: [],
    }))
    .sort((a, b) => a.roundNumber - b.roundNumber);

  return {
    ok: true,
    parsedLines: rounds.length,
    series: {
      seriesId: `grid-state-${data.id}`,
      gridSeriesRef: `grid:series:${data.id}`,
      tournament: data.tournamentName ?? "GRID Series State Import",
      circuit: "Custom GRID",
      patch: "unknown",
      date: "date unknown",
      teamName: data.teams[0]?.name ?? "Scouted Team",
      opponentName: data.teams[1]?.name ?? "Unnamed opponent",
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
    operatorBought: true,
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
    operatorBought: true,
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
