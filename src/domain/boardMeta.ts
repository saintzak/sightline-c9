import { resolveLinkedMatchup, type Matchup } from "@/domain/engines/matchPrep";
import { pickDefaultSeriesId } from "@/domain/featuredProfiles";
import { SITE_NAME } from "@/domain/site";
import { SOURCE_LABELS, type SeriesCatalogEntry } from "@/domain/seriesSources";
import type { Side } from "@/domain/types";

/** The profile and matchup a link opens, checked against the catalog. */
export interface LinkedBoard {
  shownId: string | null;
  matchup: Matchup | null;
  /** The link names a profile this server does not have, so nothing else in it may be used. */
  isUnknownProfile: boolean;
}

export function resolveLinkedBoard(
  catalog: SeriesCatalogEntry[],
  link: { seriesId?: string; ourSeriesId?: string; vsSeriesId?: string }
): LinkedBoard {
  const isKnown = catalog.some((entry) => entry.seriesId === link.seriesId);
  const shownId = isKnown ? link.seriesId! : pickDefaultSeriesId(catalog);
  const isUnknownProfile = Boolean(link.seriesId) && !isKnown;
  return {
    shownId,
    isUnknownProfile,
    matchup: isUnknownProfile
      ? null
      : resolveLinkedMatchup(catalog, {
          shownId,
          ourSeriesId: link.ourSeriesId,
          vsSeriesId: link.vsSeriesId,
        }),
  };
}

export interface BoardMeta {
  title: string;
  description: string;
}

export const HOME_META: BoardMeta = {
  title: `${SITE_NAME} | VALORANT & Game Changers Tactical Scouting Workbench`,
  description:
    "See where a VALORANT or Game Changers team holds the Operator and which smoke cuts the angle. Built on GRID match data, with stage habits and game plans that show the rounds behind them.",
};

/** Page title and link preview of a board. Every name comes from the catalog, never from the address. */
export function describeBoardMeta(
  catalog: SeriesCatalogEntry[],
  board: { shownId: string | null; matchup: Matchup | null; side?: Side | "all" }
): BoardMeta {
  const find = (id: string | null | undefined) => catalog.find((entry) => entry.seriesId === id);
  const shown = find(board.shownId);
  if (!shown) return HOME_META;
  const suffix = `${shown.source === "simulated" ? " (simulated)" : ""} | ${SITE_NAME}`;
  const source = SOURCE_LABELS[shown.source];

  const ours = find(board.matchup?.ours);
  const theirs = find(board.matchup?.theirs);
  if (ours && theirs) {
    const pairing = `${ours.teamName} vs ${theirs.teamName} on ${shown.mapName}`;
    return {
      title: `${pairing}${suffix}`,
      description: `${pairing}: attack and defense calls with the rounds and duels behind each one. Source: ${source}.`,
    };
  }

  const side = board.side && board.side !== "all" ? ` ${board.side}` : "";
  const subject = `${shown.teamName}${side} on ${shown.mapName}`;
  return {
    title: `${subject}${suffix}`,
    description: `${subject}: Operator positions, repeated utility and the smokes that cut the angle. ${shown.rounds} rounds in the profile. Source: ${source}.`,
  };
}
