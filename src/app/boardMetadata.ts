import type { Metadata } from "next";
import { listSeriesCatalog } from "@/data/seriesRepository";
import { describeBoardMeta, HOME_META, resolveLinkedBoard } from "@/domain/boardMeta";
import { SITE_NAME } from "@/domain/site";
import { parseInitialWorkbenchParams } from "@/domain/urlState";

/** Title and link preview of the board an address opens. Every board has the home page as canonical address. */
export function buildBoardMetadata(params: Record<string, string | string[] | undefined>): Metadata {
  const parsed = parseInitialWorkbenchParams(params);
  const catalog = listSeriesCatalog();
  const board = resolveLinkedBoard(catalog, parsed);
  const { title, description } =
    parsed.seriesId && !board.isUnknownProfile
      ? describeBoardMeta(catalog, { ...board, side: parsed.side })
      : HOME_META;
  return {
    title,
    description,
    alternates: { canonical: "/" },
    openGraph: { title, description, url: "/", siteName: SITE_NAME, type: "website", locale: "en_US" },
    twitter: { card: "summary_large_image", title, description },
  };
}
