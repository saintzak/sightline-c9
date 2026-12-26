import { readFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildBoardMetadata } from "@/app/boardMetadata";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { listSeriesCatalog } from "@/data/seriesRepository";
import { HOME_META } from "@/domain/boardMeta";
import { RIOT_NOTICE, SITE_URL } from "@/domain/site";

beforeEach(() => {
  vi.stubEnv("SIGHTLINE_DATA_DIR", path.join(tmpdir(), "sightline-no-cache"));
  vi.stubEnv("SIGHTLINE_AGGREGATE_DIR", path.resolve("src", "data", "aggregates"));
});
afterEach(() => vi.unstubAllEnvs());


describe("link previews", () => {
  it("names the team, side and map of a board link", () => {
    const meta = buildBoardMetadata({ p: "grid:cloud9:haven", side: "defense" });
    expect(meta.title).toBe("Cloud9 defense on Haven | Sightline");
    expect(meta.openGraph).toMatchObject({ title: meta.title, description: meta.description });
    expect(meta.twitter).toMatchObject({ card: "summary_large_image", title: meta.title });
    expect(meta.alternates?.canonical).toBe("/");
  });

  it("names both teams of a game plan link, ours first, whichever board it shows", () => {
    const title = "Cloud9 vs G2 Esports on Haven | Sightline";
    expect(buildBoardMetadata({ p: "grid:cloud9:haven", vs: "grid:g2-esports:haven" }).title).toBe(title);
    expect(
      buildBoardMetadata({ p: "grid:g2-esports:haven", us: "grid:cloud9:haven", vs: "grid:g2-esports:haven" }).title
    ).toBe(title);
  });

  it("never repeats text from the address", () => {
    const injected = "Free skins at example.test";
    const unknown = buildBoardMetadata({ p: injected, vs: injected });
    expect(unknown.title).toBe(HOME_META.title);
    const badOpponent = buildBoardMetadata({ p: "grid:cloud9:haven", vs: injected, side: injected });
    expect(badOpponent.title).toBe("Cloud9 on Haven | Sightline");
    expect(JSON.stringify([unknown, badOpponent])).not.toContain("example.test");
  });

  it("marks invented teams as simulated", () => {
    const demo = listSeriesCatalog().find((entry) => entry.source === "simulated")!;
    const meta = buildBoardMetadata({ p: demo.seriesId });
    expect(meta.title).toBe(`${demo.teamName} on ${demo.mapName} (simulated) | Sightline`);
  });

  it("ships a preview image of the size link previews expect", () => {
    const png = readFileSync("src/app/opengraph-image.png");
    expect(png.toString("latin1", 1, 4)).toBe("PNG");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });
});

describe("crawler files", () => {
  it("lets crawlers read the page but not the API", () => {
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/", disallow: "/api/" },
      sitemap: `${SITE_URL}/sitemap.xml`,
    });
  });

  it("lists the home page only", () => {
    expect(sitemap()).toEqual([{ url: SITE_URL }]);
  });
});

describe("Riot notice", () => {
  // Copied from https://developer.riotgames.com/policies/general with the product name filled in.
  const OFFICIAL =
    "Sightline isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.";

  it("is the official text, in the app and in the README", () => {
    expect(RIOT_NOTICE).toBe(OFFICIAL);
    expect(readFileSync("README.md", "utf8")).toContain(OFFICIAL);
  });
});
