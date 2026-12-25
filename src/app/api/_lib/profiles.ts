import type { NextResponse } from "next/server";
import { loadSeriesBundle } from "@/data/seriesRepository";
import { listEventNames, type LoadedSeries } from "@/domain/seriesSources";
import { jsonError } from "./http";

type ProfileResult = { ok: true; bundle: LoadedSeries } | { ok: false; response: NextResponse };

/** Loads the requested profile; an unknown profile or stage is an error, not an empty result. */
export function loadRequestedProfile(seriesId: string, event = "all"): ProfileResult {
  const bundle = loadSeriesBundle(seriesId);
  if (!bundle) return { ok: false, response: jsonError(404, `Unknown seriesId: ${seriesId}`) };
  const events = listEventNames(bundle);
  if (event !== "all" && !events.includes(event)) {
    return { ok: false, response: jsonError(400, `Unknown event for this profile: ${event}`, { events }) };
  }
  return { ok: true, bundle };
}
