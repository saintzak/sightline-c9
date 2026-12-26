import type { MetadataRoute } from "next";
import { SITE_URL } from "@/domain/site";

/** One entry: every board is a state of the home page, and its canonical address is the home page. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: SITE_URL }];
}
