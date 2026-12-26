/** Public address and name, used on printouts and in page metadata. */
export const SITE_NAME = "Sightline";
export const SITE_URL = "https://sightline-c9.vercel.app";
export const SITE_HOST = new URL(SITE_URL).host;

/** One line that says what the tool is for. */
export const SITE_TAGLINE = "See where they hold the Operator, and which smoke cuts it";

/** Riot's required notice, word for word from https://developer.riotgames.com/policies/general. */
export const RIOT_NOTICE = `${SITE_NAME} isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.`;

const REPOSITORY_URL = "https://github.com/saintzak/sightline-c9";

/** Where a visitor can check the method, the code and the workflow behind the tool. */
export const FOOTER_LINKS = [
  {
    label: "How it is measured",
    href: `${REPOSITORY_URL}#does-the-smoke-hold-up-on-the-next-tournament-stage`,
  },
  { label: "Source code", href: REPOSITORY_URL },
  { label: "Built with JetBrains", href: `${REPOSITORY_URL}/blob/main/AI_SHOWCASE.md` },
];
