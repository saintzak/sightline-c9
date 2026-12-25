import { SightlineWorkbench } from "@/components/SightlineWorkbench";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { pickDefaultSeriesId } from "@/domain/featuredProfiles";
import { listEventNames } from "@/domain/seriesSources";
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

  const validEvent =
    parsed.event && bundle && listEventNames(bundle).includes(parsed.event) ? parsed.event : undefined;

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
