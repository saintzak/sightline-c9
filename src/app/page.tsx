import { SightlineWorkbench } from "@/components/SightlineWorkbench";
import { listSeriesCatalog, loadSeriesBundle } from "@/data/seriesRepository";

// Profiles are read at request time from the local GRID cache or the committed aggregates.
export const dynamic = "force-dynamic";

export default function HomePage() {
  const catalog = listSeriesCatalog();
  const first = catalog[0];
  const bundle = first ? loadSeriesBundle(first.seriesId) : null;
  return (
    <SightlineWorkbench
      catalog={catalog}
      initialBundle={bundle}
    />
  );
}
