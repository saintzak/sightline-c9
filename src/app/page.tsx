import { SightlineWorkbench } from "@/components/SightlineWorkbench";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { pickDefaultSeriesId } from "@/domain/featuredProfiles";
import { parseInitialWorkbenchParams } from "@/domain/urlState";
import type { ScoutFilter } from "@/domain/types";

// Profiles are read at request time from the local GRID cache or the committed aggregates.
export const dynamic = "force-dynamic";

interface HomePageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const catalog = listSeriesCatalog();
  const params = searchParams ? await searchParams : {};
  const parsed = parseInitialWorkbenchParams(params);

  const hasRequested =
    Boolean(parsed.seriesId) && catalog.some((entry) => entry.seriesId === parsed.seriesId);
  const targetId = hasRequested ? parsed.seriesId! : pickDefaultSeriesId(catalog);
  const bundle = targetId ? loadSeriesBundle(targetId) : null;

  let validEvent: string | undefined;
  if (parsed.event && bundle) {
    const knownEvents =
      bundle.kind === "snapshot"
        ? (bundle.profile.events ?? []).map((e) => e.name)
        : Array.from(
            new Set(bundle.series.rounds.map((r) => r.event).filter((e): e is string => Boolean(e)))
          );
    if (knownEvents.includes(parsed.event)) {
      validEvent = parsed.event;
    }
  }

  const validVsSeriesId =
    parsed.vsSeriesId &&
    parsed.vsSeriesId !== targetId &&
    catalog.some((entry) => entry.seriesId === parsed.vsSeriesId)
      ? parsed.vsSeriesId
      : null;

  const initialFilterOverrides: Partial<ScoutFilter> | undefined =
    parsed.side || parsed.economy || validEvent
      ? {
          ...(parsed.side ? { side: parsed.side } : {}),
          ...(parsed.economy ? { economy: parsed.economy } : {}),
          ...(validEvent ? { event: validEvent } : {}),
          ...(validEvent && bundle?.kind === "snapshot" ? { economy: "all" as const } : {}),
        }
      : undefined;

  return (
    <SightlineWorkbench
      catalog={catalog}
      initialBundle={bundle}
      initialFilterOverrides={initialFilterOverrides}
      initialTab={parsed.tab}
      initialPins={parsed.pins}
      initialVsSeriesId={validVsSeriesId}
    />
  );
}
