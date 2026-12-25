import { z } from "zod";

/** The workbench holds at most 8 pins; the API leaves some headroom. */
export const MAX_PINS = 12;

export const SeriesIdSchema = z.string().min(1).max(120);

export const CounterPinSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(["smoke", "flash", "recon"]),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  radius: z.number().min(0.02).max(0.2).default(0.068),
  deployTimeSec: z.number().min(0).max(100).default(10),
});

export const PinsSchema = z.array(CounterPinSchema).max(MAX_PINS);

/** Profile and filter fields shared by every analysis route. */
export const ScoutRequestSchema = z.object({
  seriesId: SeriesIdSchema,
  side: z.enum(["attack", "defense", "all"]).default("defense"),
  economy: z.enum(["pistol", "eco", "force", "full_buy", "all"]).default("all"),
  phase: z.enum(["early", "mid", "late", "all"]).default("all"),
  agent: z.string().min(1).max(40).default("all"),
  utilityCategory: z.enum(["smoke", "flash", "recon", "sentinel", "molly", "all"]).default("all"),
  maxClockSec: z.number().min(0).max(100).default(100),
  event: z.string().min(1).max(120).default("all"),
});

export const CounterSimRequestSchema = ScoutRequestSchema.extend({ pins: PinsSchema });

export const BriefingRequestSchema = ScoutRequestSchema.extend({ pins: PinsSchema.default([]) });
