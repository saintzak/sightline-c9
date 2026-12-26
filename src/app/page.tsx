import type { Metadata } from "next";
import { buildBoardMetadata } from "@/app/boardMetadata";
import { SightlineWorkbench } from "@/components/SightlineWorkbench";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";
import { resolveLinkedBoard } from "@/domain/boardMeta";
import { listEventNames } from "@/domain/seriesSources";
import { parseInitialWorkbenchParams } from "@/domain/urlState";
import type { ScoutFilter } from "@/domain/types";

// Profiles are read at request time from the local GRID cache or the committed aggregates.
export const dynamic = "force-dynamic";

interface HomePageProps {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ searchParams }: HomePageProps): Promise<Metadata> {
  return buildBoardMetadata(searchParams ? await searchParams : {});
}

export default async function HomePage({ searchParams }: HomePageProps) {
  const catalog = listSeriesCatalog();
  const params = searchParams ? await searchParams : {};
  const parsed = parseInitialWorkbenchParams(params);

  // A link to a profile this server does not have must not put its pins or filters on another team.
  const { shownId, matchup, isUnknownProfile } = resolveLinkedBoard(catalog, parsed);
  const bundle = shownId ? loadSeriesBundle(shownId) : null;

  const validEvent =
    parsed.event && bundle && listEventNames(bundle).includes(parsed.event) ? parsed.event : undefined;

  const isUnknownStage = Boolean(parsed.event) && !isUnknownProfile && !validEvent;

  const isUnknownPlan = parsed.view === "prep" && !isUnknownProfile && !matchup;

  const initialFilterOverrides: Partial<ScoutFilter> | undefined =
    !isUnknownProfile && (parsed.side || parsed.economy || validEvent)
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
      initialTab={isUnknownProfile ? undefined : parsed.tab}
      initialPins={isUnknownProfile ? undefined : parsed.pins}
      initialMatchup={matchup}
      initialView={matchup ? parsed.view : undefined}
      initialNotice={
        isUnknownProfile
          ? "Linked profile not found"
          : isUnknownStage
            ? "Linked stage not found, showing all"
            : isUnknownPlan
              ? "Linked game plan not found, showing the board"
              : null
      }
    />
  );
}
