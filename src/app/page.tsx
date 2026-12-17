import { SightlineWorkbench } from "@/components/SightlineWorkbench";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { pickDefaultSeriesId } from "@/domain/featuredProfiles";
import type { ScoutFilter, Side } from "@/domain/types";

// Profiles are read at request time from the local GRID cache or the committed aggregates.
export const dynamic = "force-dynamic";

interface HomePageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const catalog = listSeriesCatalog();
  const params = searchParams ? await searchParams : {};

  const requestedSeries = firstParam(params.p);
  const hasRequested =
    Boolean(requestedSeries) && catalog.some((entry) => entry.seriesId === requestedSeries);
  const targetId = hasRequested ? requestedSeries! : pickDefaultSeriesId(catalog);
  const bundle = targetId ? loadSeriesBundle(targetId) : null;

  const requestedSide = firstParam(params.side);
  const validSide: Side | "all" | undefined =
    requestedSide === "defense" || requestedSide === "attack" || requestedSide === "all"
      ? requestedSide
      : undefined;

  const requestedEvent = firstParam(params.event);
  let validEvent: string | undefined;
  if (requestedEvent && requestedEvent !== "all" && bundle) {
    const knownEvents =
      bundle.kind === "snapshot"
        ? (bundle.profile.events ?? []).map((e) => e.name)
        : Array.from(
            new Set(bundle.series.rounds.map((r) => r.event).filter((e): e is string => Boolean(e)))
          );
    if (knownEvents.includes(requestedEvent)) {
      validEvent = requestedEvent;
    }
  }

  const initialFilterOverrides: Partial<ScoutFilter> | undefined =
    validSide || validEvent
      ? {
          ...(validSide ? { side: validSide } : {}),
          ...(validEvent ? { event: validEvent } : {}),
          ...(validEvent && bundle?.kind === "snapshot" ? { economy: "all" as const } : {}),
        }
      : undefined;

  return (
    <SightlineWorkbench
      catalog={catalog}
      initialBundle={bundle}
      initialFilterOverrides={initialFilterOverrides}
    />
  );
}
