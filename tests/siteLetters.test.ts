import { describe, expect, it } from "vitest";
import { hasSiteLetterMap, relabelSetupLabel, relabelZone } from "@/domain/maps/siteLetters";

describe("verified VALORANT site-letter mapping", () => {
  it("maps Haven and Lotus compass zones to A/B/C site names", () => {
    expect(hasSiteLetterMap("haven")).toBe(true);
    expect(relabelZone("haven", "E SITE")).toBe("A SITE");
    expect(relabelZone("haven", "S APPROACH")).toBe("B APPROACH");
    expect(relabelZone("haven", "W RETAKE")).toBe("C RETAKE");
    expect(relabelZone("haven", "MID")).toBe("MID");
    expect(relabelZone("haven", "ATK SPAWN")).toBe("ATK SPAWN");

    expect(relabelZone("lotus", "N SITE")).toBe("A SITE");
    expect(relabelZone("lotus", "SE SITE")).toBe("B SITE");
    expect(relabelZone("lotus", "S APPROACH")).toBe("C APPROACH");
  });

  it("maps two-site maps and leaves unmapped maps unchanged", () => {
    expect(relabelZone("ascent", "E SITE")).toBe("A SITE");
    expect(relabelZone("ascent", "W SITE")).toBe("B SITE");
    expect(relabelZone("bind", "NE SITE")).toBe("A SITE");
    expect(relabelZone("bind", "SE SITE")).toBe("B SITE");
    expect(relabelZone("icebox", "NW SITE")).toBe("A SITE");
    expect(relabelZone("icebox", "E SITE")).toBe("B SITE");
    expect(relabelZone("split", "SE SITE")).toBe("A SITE");
    expect(relabelZone("split", "W SITE")).toBe("B SITE");

    expect(hasSiteLetterMap("summit")).toBe(true);
    expect(relabelZone("summit", "N SITE")).toBe("A SITE");
    expect(relabelZone("summit", "S SITE")).toBe("B SITE");
    expect(relabelZone("summit", "N APPROACH")).toBe("A APPROACH");

    expect(hasSiteLetterMap("custom_arena")).toBe(false);
    expect(relabelZone("custom_arena", "N SITE")).toBe("N SITE");
  });

  it("relabels leading zone names inside setup labels without altering ability text", () => {
    expect(relabelSetupLabel("haven", "E APPROACH · Dark Cover + Recon Bolt")).toBe(
      "A APPROACH · Dark Cover + Recon Bolt"
    );
    expect(relabelSetupLabel("lotus", "S RETAKE · Dark Cover")).toBe(
      "C RETAKE · Dark Cover"
    );
    expect(relabelSetupLabel("summit", "N SITE · Smoke")).toBe("A SITE · Smoke");
    expect(relabelSetupLabel("custom_arena", "N SITE · Smoke")).toBe("N SITE · Smoke");
  });
});
