import { CURATED_SERIES_LIST } from "@/data/datasets/tournamentTelemetry";
import { SightlineWorkbench } from "@/components/SightlineWorkbench";

export default function HomePage() {
  return <SightlineWorkbench initialSeriesList={CURATED_SERIES_LIST} />;
}
