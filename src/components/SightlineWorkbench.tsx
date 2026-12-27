"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  Broadcast,
  CaretDown,
  Check,
  Crosshair,
  Cursor,
  Database,
  FileText,
  Cloud,
  Lightning,
  LinkSimple,
  Target,
} from "@phosphor-icons/react";
import type {
  CounterPin,
  EconomyTier,
  RoundPhase,
  ScoutFilter,
  SeriesTelemetry,
  Side,
  SignatureSetupCluster,
  TacticalMapBlueprint,
  UtilityCategory,
} from "@/domain/types";
import {
  SOURCE_LABELS,
  groupCatalogBySource,
  isSlicePublished,
  type LoadedSeries,
  type SeriesCatalogEntry,
} from "@/domain/seriesSources";
import {
  resolveFeaturedProfiles,
  type FeaturedProfilePreset,
} from "@/domain/featuredProfiles";
import { countNoun } from "@/domain/countNoun";
import { describeBoardMeta } from "@/domain/boardMeta";
import { FOOTER_LINKS, RIOT_NOTICE, SITE_TAGLINE } from "@/domain/site";
import { buildImportedBundle, firstFilterFor } from "@/domain/importedSeries";
import { findNearestCallout, getMapBlueprint } from "@/domain/maps/blueprints";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import { findAutoCounterPin, findAutoCounterPlan } from "@/domain/engines/autoCounter";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { computeStageShift } from "@/domain/engines/periodDrift";
import { runStageHoldoutBacktest } from "@/domain/engines/counterBacktest";
import {
  buildMatchPrepPlan,
  findMatchupCandidates,
  type Matchup,
  type MatchPrepCall,
} from "@/domain/engines/matchPrep";
import { buildShareUrlSearch, PIN_RADIUS_BY_KIND, type WorkbenchView } from "@/domain/urlState";
import {
  REPORT_THRESHOLDS,
  describeScope,
  generateCoachBriefing,
  selectTakeawayAnchor,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import {
  MapLegend,
  TacticalCanvas,
  type CanvasLayerVisibility,
  type CanvasToolMode,
  type MapHighlight,
  type MapExportMeta,
} from "@/components/TacticalCanvas";
import { RoundTimelineBar } from "@/components/RoundTimelineBar";
import {
  AnalyticsSidebar,
  type SidebarTab,
} from "@/components/AnalyticsSidebar";
import { BRIEFING_BUTTON_ID, CoachBriefingModal, type BriefingMode } from "@/components/CoachBriefingModal";
import { GridImportModal, IMPORT_BUTTON_ID } from "@/components/GridImportModal";

interface SightlineWorkbenchProps {
  catalog: SeriesCatalogEntry[];
  initialBundle: LoadedSeries | null;
  initialFilterOverrides?: Partial<ScoutFilter>;
  initialTab?: SidebarTab;
  initialPins?: CounterPin[];
  initialMatchup?: Matchup | null;
  initialView?: WorkbenchView;
  initialNotice?: string | null;
}

function catalogLabel(e: SeriesCatalogEntry): string {
  if (e.source === "simulated") return `${e.teamName} · ${e.mapName} (simulated)`;
  // Two versions of one file read the same, so the label also says which upload it is.
  if (e.source === "imported") return `${e.teamName} · ${e.mapName} · ${e.rounds} rds · ${e.seriesId.replace(":", " ")}`;
  return `${e.teamName} · ${e.mapName} · ${e.rounds} rds · vs ${e.opponentName}`;
}

function loadFailureMessage(status: number): string {
  return status === 429
    ? "Too many requests. Wait a minute, then try again."
    : `Could not load this team (${status}).`;
}

/** The board is blocked while a team loads, so a request that never ends must fail. */
const LOAD_TIMEOUT_MS = 30_000;
const NETWORK_FAILURE = "Could not load this team. Check your connection.";

/** A failure with a message for the coach. Anything else that is thrown while loading is the network. */
class LoadFailure extends Error {}

/**
 * Loads one team. The returned function drops the request, and neither callback runs after it: a
 * late answer or failure must not touch what the coach picked next.
 */
function requestSeries(
  seriesId: string,
  onLoaded: (bundle: LoadedSeries) => void,
  onFailed: (message: string) => void
): () => void {
  const controller = new AbortController();
  let isCurrent = true;
  const timeout = window.setTimeout(() => controller.abort(), LOAD_TIMEOUT_MS);
  fetch(`/api/series/${encodeURIComponent(seriesId)}`, { signal: controller.signal })
    .then(async (res) => {
      if (!res.ok) throw new LoadFailure(loadFailureMessage(res.status));
      const bundle = (await res.json()) as LoadedSeries;
      if (isCurrent) onLoaded(bundle);
    })
    .catch((err: unknown) => {
      if (isCurrent) onFailed(err instanceof LoadFailure ? err.message : NETWORK_FAILURE);
    })
    .finally(() => window.clearTimeout(timeout));
  return () => {
    isCurrent = false;
    window.clearTimeout(timeout);
    controller.abort();
  };
}

const ECONOMY_OPTIONS: { value: EconomyTier | "all"; label: string }[] = [
  { value: "all", label: "All Economies" },
  { value: "full_buy", label: "Full Buy (19k+)" },
  { value: "force", label: "Force / Half Buy" },
  { value: "eco", label: "Eco / Save" },
  { value: "pistol", label: "Pistol Rounds" },
];

function formatPeriodOption(name: string): string {
  return name
    .replace(/^Game Changers NA - /, "GC NA ")
    .replace(/^VCT Americas - /, "VCT AM ")
    .replace(/^VALORANT Masters - /, "");
}

function scrollToCenter(element: HTMLElement) {
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "auto"
    : "smooth";
  element.scrollIntoView({ behavior, block: "center" });
}

function renderSeriesRefTokens(refText: string) {
  return refText.split(/(\s+)/).map((tok, idx) =>
    /^\d{4}-\d{2}-\d{2}$/.test(tok) ? (
      <span key={idx} className="whitespace-nowrap">
        {tok}
      </span>
    ) : (
      <span key={idx}>{tok}</span>
    )
  );
}



export function SightlineWorkbench({
  catalog: initialCatalog,
  initialBundle,
  initialFilterOverrides,
  initialTab,
  initialPins,
  initialMatchup = null,
  initialView,
  initialNotice = null,
}: SightlineWorkbenchProps) {
  const [catalog, setCatalog] = useState<SeriesCatalogEntry[]>(initialCatalog);
  const [bundles, setBundles] = useState<Record<string, LoadedSeries>>(() =>
    initialBundle ? { [initialBundle.entry.seriesId]: initialBundle } : {}
  );
  const [activeSeriesId, setActiveSeriesId] = useState<string>(
    initialBundle?.entry.seriesId ?? initialCatalog[0]?.seriesId ?? ""
  );
  const [shownSeriesId, setShownSeriesId] = useState<string>(
    initialBundle?.entry.seriesId ?? ""
  );
  const [loadError, setLoadError] = useState<string | null>(initialNotice);
  const [filter, setFilter] = useState<ScoutFilter>(() => ({
    ...DEFAULT_SCOUT_FILTER,
    ...initialFilterOverrides,
  }));
  const [layers, setLayers] = useState<CanvasLayerVisibility>({
    blueprint: true,
    heatmap: true,
    utilityVectors: true,
    operatorCones: true,
    counterPins: true,
  });
  const [toolMode, setToolMode] = useState<CanvasToolMode>("inspect");
  const [counterMode, setCounterMode] = useState<"crossing" | "on-anchor">("crossing");
  const [backtestPinCount, setBacktestPinCount] = useState<1 | 2>(1);
  const [counterPins, setCounterPins] = useState<CounterPin[]>(() => initialPins ?? []);
  const [activeTab, setActiveTab] = useState<SidebarTab>(
    () => initialTab ?? (initialPins && initialPins.length > 0 ? "counter" : "utility")
  );
  // Setup ids are positions in one slice, so a selection only counts in the slice it was made in.
  const [setupSelection, setSetupSelection] = useState<{ id: string; slice: string } | null>(null);
  const [setupMapView, setSetupMapView] = useState<{
    id: string;
    slice: string;
    filter: ScoutFilter;
    tab: SidebarTab;
  } | null>(null);
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null);
  // Anchor a Match Prep call asked to smoke; the pin is placed once that profile is on screen.
  const [pendingSmokeAnchorId, setPendingSmokeAnchorId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showBriefing, setShowBriefing] = useState(initialView === "prep");
  const [briefingMode, setBriefingMode] = useState<BriefingMode>(
    initialView === "prep" ? "matchprep" : "single"
  );
  const [showImport, setShowImport] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const uploadCount = useRef(0);
  // Who is preparing against whom. It stays put while the board shows either of the two teams.
  const [matchup, setMatchup] = useState<Matchup | null>(initialMatchup);
  const [shownCall, setShownCall] = useState<MatchPrepCall | null>(null);
  const [opponentError, setOpponentError] = useState<{ seriesId: string; message: string } | null>(null);
  // What the coach had on the board before picking another team, put back if that team fails to load.
  const boardBeforeSwitch = useRef<{
    pins: CounterPin[];
    filter: ScoutFilter;
    matchup: Matchup | null;
  } | null>(null);
  const canvasExportRef = useRef<((meta: MapExportMeta) => string | null) | null>(null);

  // Keep showing the previous profile until the newly selected one has loaded.
  const shownBundle = bundles[shownSeriesId] ?? null;
  const isSnapshot = shownBundle?.kind === "snapshot";
  const isSelfScout = shownBundle?.entry.focus === "cloud9";
  // An upload lives in this browser tab only, so a link to it would open another team.
  const isImported = shownBundle?.entry.source === "imported";
  const periodActive = Boolean(filter.event && filter.event !== "all");
  const isLoadingSeries = activeSeriesId !== shownSeriesId;
  const featuredPresets = useMemo(() => resolveFeaturedProfiles(catalog), [catalog]);

  // A team that is still loading is already the coach's choice, so a plan opened now is about that team.
  const ourSeriesId = matchup?.ours ?? activeSeriesId;
  const matchupCandidates = useMemo(() => {
    const ourEntry = catalog.find((entry) => entry.seriesId === ourSeriesId);
    return ourEntry ? findMatchupCandidates(catalog, ourEntry) : [];
  }, [catalog, ourSeriesId]);

  const effectiveOpponentId = useMemo(() => {
    if (matchup && matchupCandidates.some((c) => c.seriesId === matchup.theirs)) {
      return matchup.theirs;
    }
    return matchupCandidates[0]?.seriesId ?? null;
  }, [matchup, matchupCandidates]);

  // A plan needs both teams, and the board may be showing only one of them.
  const missingPlanTeamId =
    [ourSeriesId, effectiveOpponentId].find((id) => id && !bundles[id]) ?? null;

  useEffect(() => {
    if (!showBriefing || !missingPlanTeamId) return;
    if (opponentError?.seriesId === missingPlanTeamId) return;
    return requestSeries(
      missingPlanTeamId,
      (bundle) => setBundles((prev) => ({ ...prev, [bundle.entry.seriesId]: bundle })),
      (message) => setOpponentError({ seriesId: missingPlanTeamId, message })
    );
  }, [showBriefing, missingPlanTeamId, opponentError]);

  const blueprint = useMemo(
    () => shownBundle?.blueprint ?? getMapBlueprint("ascent"),
    [shownBundle]
  );

  const analysis = useMemo(() => {
    if (!shownBundle) {
      return null;
    }
    return analyzeLoadedSeries(shownBundle, filter, counterPins);
  }, [shownBundle, filter, counterPins]);

  const stageShift = useMemo(() => {
    if (!shownBundle) return null;
    return computeStageShift(shownBundle, filter.side, filter.event);
  }, [shownBundle, filter.side, filter.event]);

  const holdoutBacktest = useMemo(() => {
    if (!shownBundle) return null;
    return runStageHoldoutBacktest(shownBundle, filter.side, {
      pinCount: backtestPinCount,
    });
  }, [shownBundle, filter.side, backtestPinCount]);

  useEffect(() => {
    if (!activeSeriesId) return;
    if (bundles[activeSeriesId]) {
      setShownSeriesId(activeSeriesId);
      return;
    }
    setLoadError(null);
    return requestSeries(
      activeSeriesId,
      (bundle) => {
        boardBeforeSwitch.current = null;
        setBundles((prev) => ({ ...prev, [bundle.entry.seriesId]: bundle }));
      },
      (message) => {
        if (boardBeforeSwitch.current) {
          setCounterPins(boardBeforeSwitch.current.pins);
          setFilter(boardBeforeSwitch.current.filter);
          setMatchup(boardBeforeSwitch.current.matchup);
          boardBeforeSwitch.current = null;
        }
        setLoadError(message);
        setActiveSeriesId(shownSeriesId);
      }
    );
  }, [activeSeriesId, bundles, shownSeriesId]);

  const counterSim = useMemo(() => {
    if (!analysis) {
      return simulateCounterStrats([], blueprint.wallSegments, []);
    }
    return simulateCounterStrats(
      analysis.operatorProfile.anchors,
      blueprint.wallSegments,
      counterPins
    );
  }, [analysis, blueprint.wallSegments, counterPins]);

  const setupSlice = [
    shownSeriesId, filter.side, filter.economy, filter.event ?? "all", filter.phase, filter.agent, filter.utilityCategory,
  ].join("|");
  const selectedSetupId = setupSelection?.slice === setupSlice ? setupSelection.id : null;
  const showBackToSetups = Boolean(
    setupMapView &&
      selectedSetupId &&
      setupMapView.id === selectedSetupId &&
      setupMapView.slice === setupSlice &&
      setupMapView.filter === filter &&
      setupMapView.tab === activeTab &&
      activeTab === "utility"
  );

  const selectedSetup = useMemo(
    () =>
      analysis?.signatureSetups.find((s) => s.id === selectedSetupId) ?? null,
    [analysis, selectedSetupId]
  );

  const briefingReport = useMemo(() => {
    if (!analysis) return null;
    if (!shownBundle) return null;
    return generateCoachBriefing(analysis, counterSim, {
      source: shownBundle.entry.source,
      mapName: blueprint.name,
      scope: describeScope(filter, analysis),
      event: filter.event,
      economy: filter.economy,
      focus: shownBundle.entry.focus,
      stageShift,
    });
  }, [analysis, counterSim, shownBundle, blueprint.name, filter, stageShift]);

  const activeCall =
    shownCall && shownCall.targetSeriesId === shownSeriesId && shownCall.targetSide === filter.side ? shownCall : null;

  const highlight = useMemo<MapHighlight | null>(() => {
    if (selectedSetup) return { zone: selectedSetup.zone, point: selectedSetup.centroid };
    return activeCall?.targetZone ? { zone: activeCall.targetZone, point: activeCall.targetPoint } : null;
  }, [selectedSetup, activeCall]);

  // Uploads live in this browser tab only, so a matchup with one is left out of links.
  const linkedMatchup =
    matchup &&
    !catalog.some((e) => e.source === "imported" && (e.seriesId === matchup.ours || e.seriesId === matchup.theirs))
      ? matchup
      : null;
  const isPlanOpen = showBriefing && briefingMode === "matchprep";
  // Pins and filters already belong to the team that was picked, so the link names it while it loads.
  const linkedSeriesId = bundles[activeSeriesId] ? shownSeriesId : activeSeriesId;

  const shareQuery = useMemo(
    () =>
      buildShareUrlSearch({
        seriesId: linkedSeriesId,
        side: filter.side,
        economy: isSnapshot && periodActive ? "all" : filter.economy,
        event: filter.event,
        tab: activeTab,
        pins: counterPins,
        vsSeriesId: linkedMatchup?.theirs,
        ourSeriesId: linkedMatchup?.ours,
        view: isPlanOpen ? "prep" : undefined,
      }),
    [linkedSeriesId, filter.side, filter.economy, filter.event, isSnapshot, periodActive, activeTab, counterPins, linkedMatchup?.theirs, linkedMatchup?.ours, isPlanOpen]
  );

  // Sync full workbench state to the URL cleanly outside state updaters.
  useEffect(() => {
    if (typeof window === "undefined" || !shownSeriesId || isImported) return;
    window.history.replaceState(null, "", `?${shareQuery}`);
  }, [shareQuery, shownSeriesId, isImported]);

  // The server names the board a link opens; keep the tab title right after the coach changes it.
  useEffect(() => {
    document.title = describeBoardMeta(catalog, {
      shownId: linkedSeriesId,
      matchup: linkedMatchup,
      side: filter.side,
    }).title;
  }, [catalog, linkedSeriesId, linkedMatchup, filter.side]);

  const matchPrepPlan = useMemo(() => {
    const ourBundle = bundles[ourSeriesId];
    const oppBundle = effectiveOpponentId ? bundles[effectiveOpponentId] : undefined;
    if (!ourBundle || !oppBundle) return null;
    const shareUrl =
      typeof window !== "undefined" && linkedMatchup
        ? `${window.location.origin}${window.location.pathname}?${shareQuery}`
        : undefined;
    return buildMatchPrepPlan(ourBundle, oppBundle, shareUrl);
  }, [ourSeriesId, effectiveOpponentId, bundles, shareQuery, linkedMatchup]);

  // Round timeline animation loop
  useEffect(() => {
    if (!isPlaying || isSnapshot) return;
    const timer = window.setInterval(() => {
      setFilter((prev) => {
        const nextClock = prev.maxClockSec >= 100 ? 4 : prev.maxClockSec + 2;
        return { ...prev, maxClockSec: nextClock };
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [isPlaying, isSnapshot]);

  // Keyboard shortcuts: Space (play/pause), 1-5 (toggle canvas layers)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      if (document.querySelector("[role=dialog]")) return;

      if (e.code === "Space") {
        // Space presses the focused control. Aggregate profiles have no round clock to play.
        if (isSnapshot || isLoadingSeries || target?.closest("button, a")) return;
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.key === "1") {
        setLayers((l) => ({ ...l, blueprint: !l.blueprint }));
      } else if (e.key === "2") {
        setLayers((l) => ({ ...l, heatmap: !l.heatmap }));
      } else if (e.key === "3" && !isSnapshot) {
        setLayers((l) => ({ ...l, utilityVectors: !l.utilityVectors }));
      } else if (e.key === "4") {
        setLayers((l) => ({ ...l, operatorCones: !l.operatorCones }));
      } else if (e.key === "5") {
        setLayers((l) => ({ ...l, counterPins: !l.counterPins }));
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSnapshot, isLoadingSeries]);

  const startSeriesSwitch = (seriesId: string) => {
    if (seriesId === shownSeriesId || bundles[seriesId]) {
      boardBeforeSwitch.current = null;
    } else if (!isLoadingSeries) {
      boardBeforeSwitch.current = { pins: counterPins, filter, matchup };
    }
    setIsPlaying(false);
    setLoadError(null);
    setActiveSeriesId(seriesId);
  };

  const clearBoard = () => {
    setCounterPins([]);
    setSetupSelection(null);
    setSelectedAnchorId(null);
    setMatchup(null);
    setShownCall(null);
  };

  const handleSelectSeries = (seriesId: string) => {
    startSeriesSwitch(seriesId);
    clearBoard();
    setFilter((prev) => ({
      ...prev,
      agent: "all",
      maxClockSec: 100,
      event: "all",
    }));
  };

  const handleQuickScout = (preset: FeaturedProfilePreset) => {
    startSeriesSwitch(preset.seriesId);
    clearBoard();
    setFilter({
      ...DEFAULT_SCOUT_FILTER,
      side: preset.side,
      economy: preset.economy,
      event: "all",
    });
  };

  const handleCopyShareLink = async () => {
    if (typeof window === "undefined") return;
    const url = `${window.location.origin}${window.location.pathname}?${shareQuery}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setLoadError(null);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
      setLoadError("Copy was blocked. The address bar has the same link.");
    }
  };

  const handleSaveMapPng = () => {
    if (!shownBundle || !analysis || !canvasExportRef.current) return;
    const dataUrl = canvasExportRef.current({
      title: `${shownBundle.entry.teamName} · ${blueprint.name}`,
      subtitle: `${analysis.suppressed ? "not published" : `${analysis.matchedRounds} rds`} · ${filter.side.toUpperCase()}`,
      source: SOURCE_LABELS[shownBundle.entry.source],
    });
    if (!dataUrl) return;
    const a = document.createElement("a");
    a.href = dataUrl;
    const slug = `${shownBundle.entry.teamName}-${blueprint.name}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    a.download = `sightline-${slug}.png`;
    a.click();
  };

  const handlePlacePin = useCallback(
    (x: number, y: number) => {
      if (toolMode === "inspect") return;
      const newPin: CounterPin = {
        id: `pin-${Date.now()}-${Math.round(Math.random() * 999)}`,
        kind: toolMode,
        x,
        y,
        radius: PIN_RADIUS_BY_KIND[toolMode],
        deployTimeSec: Math.min(filter.maxClockSec, 10),
      };
      setCounterPins((prev) => [...prev.slice(-7), newPin]);
      setActiveTab("counter");
    },
    [toolMode, filter.maxClockSec]
  );

  const handleRemovePin = useCallback((pinId: string) => {
    setCounterPins((prev) => prev.filter((p) => p.id !== pinId));
  }, []);

  const handleUpdatePinDeployTime = useCallback(
    (pinId: string, deployTimeSec: number) => {
      const clamped = Math.max(2, Math.min(100, Math.round(deployTimeSec)));
      setCounterPins((prev) =>
        prev.map((pin) =>
          pin.id === pinId ? { ...pin, deployTimeSec: clamped } : pin
        )
      );
    },
    []
  );

  const handleApplyBacktestPins = useCallback((pins: CounterPin[]) => {
    setCounterPins(pins.map((pin) => ({ ...pin })));
    setActiveTab("counter");
  }, []);

  /** Opens the plan and fixes who plays whom, so the pair survives a look at the other team's board. */
  const openGamePlan = () => {
    setOpponentError(null);
    if (effectiveOpponentId) setMatchup({ ours: ourSeriesId, theirs: effectiveOpponentId });
    setBriefingMode("matchprep");
    setShowBriefing(true);
  };

  /** The board may still show the previous opponent, who is in no slot of the new pair. */
  const handleSelectOpponent = (theirs: string) => {
    setOpponentError(null);
    if (activeSeriesId !== ourSeriesId) {
      startSeriesSwitch(ourSeriesId);
      setCounterPins([]);
      setSetupSelection(null);
      setSelectedAnchorId(null);
      setPendingSmokeAnchorId(null);
    }
    setShownCall(null);
    setMatchup({ ours: ourSeriesId, theirs });
  };

  const handleShowCallOnMap = useCallback(
    (call: MatchPrepCall) => {
      if (!call.targetSeriesId) return;
      const side = call.targetSide ?? "defense";
      setIsPlaying(false);
      setLoadError(null);
      setActiveSeriesId(call.targetSeriesId);
      if (bundles[call.targetSeriesId]) {
        setShownSeriesId(call.targetSeriesId);
      }
      // Match Prep reads the default slice, so show that slice: other filters could hide the target.
      setFilter({ ...DEFAULT_SCOUT_FILTER, side });
      setCounterPins([]);
      setPendingSmokeAnchorId(call.placeSmoke ? call.targetAnchorId ?? null : null);
      setSetupSelection(
        call.targetSetupId
          ? { id: call.targetSetupId, slice: [call.targetSeriesId, side, "all", "all", "all", "all", "all"].join("|") }
          : null
      );
      setSelectedAnchorId(call.targetAnchorId ?? null);
      setShownCall(call);
      setSetupMapView(null);
      setActiveTab(call.targetAnchorId ? "counter" : "utility");
      setShowBriefing(false);
    },
    [bundles]
  );

  useEffect(() => {
    if (!pendingSmokeAnchorId || !analysis || shownSeriesId !== activeSeriesId) return;
    const anchor = analysis.operatorProfile.anchors.find((a) => a.id === pendingSmokeAnchorId);
    if (anchor) {
      setCounterPins([
        findAutoCounterPin(anchor, blueprint, PIN_RADIUS_BY_KIND.smoke),
      ]);
    }
    setPendingSmokeAnchorId(null);
  }, [pendingSmokeAnchorId, analysis, blueprint, shownSeriesId, activeSeriesId]);

  const handleAutoCounter = useCallback(() => {
    if (!analysis) return;
    const topAnchor = selectTakeawayAnchor(analysis.operatorProfile.anchors);
    if (!topAnchor) return;

    const optimalPin = findAutoCounterPin(
      topAnchor,
      blueprint,
      PIN_RADIUS_BY_KIND.smoke,
      counterMode
    );

    setCounterPins([optimalPin]);
    setSelectedAnchorId(topAnchor.id);
    setActiveTab("counter");
  }, [analysis, blueprint, counterMode]);

  // Same mode as Auto-Counter: with "Smoke the position" selected, both smokes go on positions.
  const handleTwoSmokePlan = useCallback(() => {
    if (!analysis) return;
    const topAnchor = selectTakeawayAnchor(analysis.operatorProfile.anchors);
    const plan = findAutoCounterPlan(
      analysis.operatorProfile.anchors,
      blueprint,
      PIN_RADIUS_BY_KIND.smoke,
      counterMode
    );
    if (plan.length === 0) return;

    setCounterPins(plan);
    setSelectedAnchorId(topAnchor?.id ?? null);
    setActiveTab("counter");
  }, [analysis, blueprint, counterMode]);

  const handleSelectSetup = (setup: SignatureSetupCluster | null) => {
    setSetupMapView(null);
    setSetupSelection(setup ? { id: setup.id, slice: setupSlice } : null);
    setShownCall(null);
  };

  const handleViewSetupOnMap = () => {
    if (!selectedSetupId) return;
    // "Back to setups" appears above the map. It must be there before the scroll starts: a page that
    // shifts under a smooth scroll makes WebKit give up on it.
    flushSync(() => setSetupMapView({ id: selectedSetupId, slice: setupSlice, filter, tab: activeTab }));
    const map = document.querySelector<HTMLElement>('[data-testid="tactical-canvas-wrap"]');
    if (map) scrollToCenter(map);
  };

  const handleBackToSetups = () => {
    flushSync(() => setSetupMapView(null));
    const selectedCard = document.querySelector<HTMLButtonElement>(
      '[data-testid="setup-card"][aria-pressed="true"]'
    );
    if (!selectedCard) return;
    scrollToCenter(selectedCard);
    selectedCard.focus({ preventScroll: true });
  };

  const handleChangeSidebarTab = (tab: SidebarTab) => {
    setSetupMapView(null);
    setActiveTab(tab);
  };

  const handleImportSeries = (imported: SeriesTelemetry, importedBlueprint: TacticalMapBlueprint) => {
    setIsPlaying(false);
    uploadCount.current += 1;
    const bundle = buildImportedBundle(imported, importedBlueprint, uploadCount.current);
    const { entry } = bundle;
    setBundles((prev) => ({ ...prev, [entry.seriesId]: bundle }));
    setCatalog((prev) => [entry, ...prev]);
    setLoadError(null);
    setActiveSeriesId(entry.seriesId);
    clearBoard();
    setFilter(firstFilterFor(imported));
  };

  if (!shownBundle || !analysis) {
    return null;
  }
  const meta = analysis.seriesMeta;
  const teamNameOf = (seriesId: string | undefined) => catalog.find((e) => e.seriesId === seriesId)?.teamName;
  const ourName = teamNameOf(matchup?.ours);
  const theirName = teamNameOf(matchup?.theirs);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#0a0b0e] print:min-h-0 print:bg-white">
      {/* Top Tactical Command Bar (sticky on desktop only so mobile scrolls cleanly) */}
      <header className="no-print z-30 border-b border-[#20242e] bg-[#0a0b0e]/95 backdrop-blur lg:sticky lg:top-0">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2 lg:h-13 lg:flex-nowrap lg:py-0">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded border border-[#00aeef]/40 bg-[#00aeef]/10 text-[#00aeef]">
              <Crosshair size={16} weight="bold" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight text-[#edf1f7]">
                  SIGHTLINE
                </h1>
                <span className="whitespace-nowrap rounded border border-[#00aeef]/35 bg-[#00aeef]/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#00aeef]">
                  VAL / GC
                </span>
              </div>
              <p className="hidden text-[11px] leading-tight text-[#9aa3b2] sm:block lg:w-48 xl:w-auto">
                {SITE_TAGLINE}
              </p>
            </div>
          </div>

          <p className="-mt-1 w-full text-[11px] leading-tight text-[#9aa3b2] min-[440px]:order-1 sm:hidden">
            {SITE_TAGLINE}
          </p>

          {/* Series Selector */}
          <div className="order-last flex w-full min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 lg:order-none lg:w-auto lg:flex-1 lg:flex-nowrap lg:px-2">
            <label htmlFor="series-select" className="sr-only">
              Select tournament series
            </label>
            <div className="relative min-w-0 max-w-xl flex-1 basis-3/5">
              <select
                id="series-select"
                value={activeSeriesId}
                onChange={(e) => handleSelectSeries(e.target.value)}
                className="w-full appearance-none truncate rounded border border-[#2d3342] bg-[#111318] py-1.5 pl-3 pr-8 text-xs font-medium text-[#edf1f7] focus:border-[#00aeef] focus:outline-none"
              >
                {groupCatalogBySource(catalog).map((group) => (
                  <optgroup key={group.label} label={group.label}>
                    {group.entries.map((e) => (
                      <option key={e.seriesId} value={e.seriesId}>
                        {catalogLabel(e)}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <CaretDown
                size={12}
                weight="bold"
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#828b9c]"
              />
            </div>
            {isLoadingSeries && (
              <span
                className="whitespace-nowrap text-[11px] text-[#9aa3b2]"
                role="status"
              >
                loading...
              </span>
            )}
            {loadError && (
              <span
                className="basis-full text-center font-mono text-[11px] leading-tight text-[#f87171] lg:max-w-52 lg:shrink-0 lg:basis-auto lg:text-left"
                role="alert"
              >
                {loadError}
              </span>
            )}
          </div>

          {/* Primary Actions */}
          <div className="relative flex items-center gap-2">
            {/* Words for a screen reader, and on phones for everyone: the button shows only an icon there. */}
            <span
              role="status"
              className={
                copiedLink
                  ? "absolute left-0 top-full z-10 mt-1 whitespace-nowrap rounded border border-[#10b981]/45 bg-[#111318] px-2 py-1 text-[11px] font-medium text-[#34d399] md:sr-only"
                  : "sr-only"
              }
            >
              {copiedLink ? "Link copied" : ""}
            </span>
            <button
              type="button"
              data-testid="share-link-btn"
              onClick={handleCopyShareLink}
              disabled={isImported}
              aria-label="Copy shareable board link"
              title={isImported ? "Uploads stay in this browser tab and cannot be shared by link" : "Copy shareable link with pins, filters, and tab"}
              className="flex items-center gap-1.5 whitespace-nowrap rounded border border-[#2d3342] bg-[#111318] px-2.5 py-1.5 text-xs font-medium text-[#d0d6e0] transition enabled:hover:border-[#00aeef] enabled:hover:text-[#edf1f7] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {copiedLink ? <Check size={14} className="text-[#10b981]" /> : <LinkSimple size={14} />}
              <span className="hidden md:inline">{copiedLink ? "Link copied" : "Share"}</span>
            </button>
            <button
              id={IMPORT_BUTTON_ID}
              type="button"
              onClick={() => setShowImport(true)}
              aria-label="Import GRID JSONL telemetry"
              title="Import GRID JSONL telemetry"
              className="flex items-center gap-1.5 whitespace-nowrap rounded border border-[#2d3342] bg-[#111318] px-2.5 py-1.5 text-xs font-medium text-[#d0d6e0] transition hover:border-[#00aeef] hover:text-[#edf1f7]"
            >
              <Database size={14} />
              <span className="hidden md:inline">Import JSONL</span>
            </button>
            <button
              id={BRIEFING_BUTTON_ID}
              type="button"
              onClick={() => {
                if (matchup) {
                  openGamePlan();
                  return;
                }
                setOpponentError(null);
                setBriefingMode("single");
                setShowBriefing(true);
              }}
              className="flex items-center gap-1.5 whitespace-nowrap rounded bg-[#00aeef] px-3 py-1.5 text-xs font-semibold text-[#041019] transition hover:bg-[#38bdf8] active:scale-[0.98]"
            >
              <FileText size={14} weight="bold" />
              <span>Coach Briefing</span>
            </button>
          </div>
        </div>

        {/* Quick Scout Presets (right fade hints horizontal scroll on narrow mobile) */}
        {featuredPresets.length > 0 && (
          <div
            data-testid="quick-scout-bar"
            className="relative border-t border-[#1c202a] bg-[#0a0b0e]/90"
          >
            <div className="mx-auto flex max-w-[1600px] flex-nowrap items-center gap-1.5 overflow-x-auto px-4 py-1.5 pr-10 lg:pr-4">
              <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-semibold uppercase tracking-wider text-[#828b9c]">
                Quick Scout
              </span>
              {featuredPresets.map((preset) => {
                const isActive = activeSeriesId === preset.seriesId;
                return (
                  <button
                    key={preset.seriesId}
                    type="button"
                    data-testid="quick-scout-chip"
                    aria-pressed={isActive}
                    onClick={() => handleQuickScout(preset)}
                    className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] transition ${
                      isActive
                        ? "border-[#00aeef] bg-[#00aeef]/14 font-semibold text-[#edf1f7]"
                        : "border-[#20242e] bg-[#111318] text-[#d0d6e0] hover:border-[#2d3342] hover:text-[#edf1f7]"
                    }`}
                  >
                    <span>{preset.shortLabel}</span>
                    <span className="font-mono text-[11px] text-[#9aa3b2]">
                      {preset.tag}
                    </span>
                  </button>
                );
              })}
            </div>
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-[#0a0b0e] via-[#0a0b0e]/80 to-transparent lg:hidden"
            />
          </div>
        )}
      </header>

      {/* Workbench grid: 1 column, then map + analysis with filters below (1024-1279px), then 3 columns (xl+) */}
      <main
        data-loaded-series={shownSeriesId}
        // The old team stays on screen until the next one arrives. Nothing done to it may carry over.
        inert={isLoadingSeries}
        aria-busy={isLoadingSeries}
        className="no-print mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-3.5 p-3.5 transition-opacity aria-busy:opacity-60 lg:grid-cols-[minmax(0,1fr)_350px] lg:grid-rows-[auto_1fr] xl:grid-cols-[250px_minmax(0,1fr)_360px] xl:grid-rows-none"
      >
        {/* Left Control Rail: Tactical Filters + Counter Tool + Flat Layers */}
        <section className="order-2 space-y-3 rounded-md border border-[#20242e] bg-[#111318] p-3 lg:col-start-1 lg:row-start-2 lg:grid lg:grid-cols-2 lg:content-start lg:items-start lg:gap-x-5 lg:gap-y-4 lg:space-y-0 xl:row-start-1 xl:block xl:space-y-3">
          {/* Match Context Strip */}
          <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
              <span className="text-[#9aa3b2]">{meta.circuit}</span>
              <div className="flex shrink-0 items-center gap-1 font-mono">
                {isSelfScout && (
                  <span className="rounded border border-[#00aeef]/45 bg-[#00aeef]/12 px-1 text-[#38bdf8]">
                    SELF-SCOUT
                  </span>
                )}
                {shownBundle.entry.source === "simulated" ? (
                  <span className="rounded border border-[#f59e0b]/45 bg-[#f59e0b]/10 px-1 text-[#fbbf24]">
                    SIMULATED
                  </span>
                ) : shownBundle.entry.source === "imported" ? (
                  <span
                    className="rounded border border-[#f59e0b]/45 bg-[#f59e0b]/10 px-1 text-[#fbbf24]"
                    title="Imported JSONL/Series State telemetry (unverified user upload)"
                  >
                    IMPORTED
                  </span>
                ) : isSnapshot ? (
                  <span
                    className="rounded border border-[#10b981]/45 bg-[#10b981]/10 px-1 text-[#34d399]"
                    title="Real GRID results, published as aggregates only"
                  >
                    GRID AGG
                  </span>
                ) : (
                  <span className="rounded border border-[#10b981]/45 bg-[#10b981]/10 px-1 text-[#34d399]">
                    GRID DATA
                  </span>
                )}
              </div>
            </div>
            <div className="mt-1 text-sm font-bold text-[#edf1f7]">
              {meta.teamName}{" "}
              <span className="font-normal text-[#828b9c]">vs</span>{" "}
              {meta.opponentName}
            </div>
            <div className="mt-0.5 text-[11px] text-[#9aa3b2]">
              {renderSeriesRefTokens(meta.gridSeriesRef)}
            </div>
            <div
              className="mt-0.5 truncate text-[11px] text-[#828b9c]"
              title={meta.tournament}
            >
              {blueprint.name} · patch {meta.patch}
              {meta.date && !meta.gridSeriesRef.includes(meta.date)
                ? ` · ${meta.date}`
                : ""}
            </div>
          </div>

          <div className="space-y-3 lg:contents xl:block xl:space-y-3">
          <div className="space-y-3">
          {/* Side Filter */}
          <div className="space-y-1">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]">
              Side
            </span>
            <div className="grid grid-cols-3 gap-1">
              {(["defense", "attack", "all"] as Array<Side | "all">).map(
                (side) => (
                  <button
                    key={side}
                    type="button"
                    aria-pressed={filter.side === side}
                    onClick={() => setFilter((f) => ({ ...f, side }))}
                    className={`rounded py-1 text-xs font-medium capitalize transition ${
                      filter.side === side
                        ? "border border-[#00aeef] bg-[#00aeef]/14 text-[#edf1f7]"
                        : "border border-[#20242e] bg-[#0c0e13] text-[#9aa3b2] hover:text-[#edf1f7]"
                    }`}
                  >
                    {side}
                  </button>
                )
              )}
            </div>
          </div>

          {/* Economy Filter */}
          <div className="space-y-1">
            <label
              htmlFor="economy-select"
              className="block text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]"
            >
              Economy
            </label>
            <div className="relative">
              <select
                id="economy-select"
                value={isSnapshot && periodActive ? "all" : filter.economy}
                disabled={isSnapshot && periodActive}
                onChange={(e) =>
                  setFilter((f) => ({
                    ...f,
                    economy: e.target.value as EconomyTier | "all",
                  }))
                }
                className="w-full appearance-none rounded border border-[#20242e] bg-[#0c0e13] py-1.5 pl-2.5 pr-7 text-xs text-[#edf1f7] focus:border-[#00aeef] focus:outline-none disabled:cursor-not-allowed disabled:opacity-40"
              >
                {ECONOMY_OPTIONS.map(({ value, label }) => {
                  const isPublished = isSlicePublished(shownBundle, filter.side, value);
                  return (
                    <option key={value} value={value} disabled={!isPublished}>
                      {isPublished ? label : `${label} · not published`}
                    </option>
                  );
                })}
              </select>
              <CaretDown
                size={12}
                weight="bold"
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#828b9c]"
              />
            </div>
          </div>

          {/* Period Filter */}
          {analysis.availableEvents.length > 1 ? (
            <div className="space-y-1">
              <label
                htmlFor="period-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]"
              >
                Tournament stage
              </label>
              <div className="relative">
                <select
                  id="period-select"
                  value={filter.event ?? "all"}
                  onChange={(e) =>
                    setFilter((f) => ({
                      ...f,
                      event: e.target.value,
                      economy: isSnapshot && e.target.value !== "all" ? "all" : f.economy,
                    }))
                  }
                  className="w-full min-w-0 appearance-none rounded border border-[#20242e] bg-[#0c0e13] py-1.5 pl-2.5 pr-7 text-xs text-[#edf1f7] focus:border-[#00aeef] focus:outline-none"
                >
                  <option value="all">All periods ({analysis.availableEvents.reduce((n, e) => n + e.rounds, 0)} rds)</option>
                  {analysis.availableEvents.map((e) => {
                    const isPublished = isSlicePublished(shownBundle, filter.side, "all", e.name);
                    return (
                      <option key={e.name} value={e.name} title={e.name} disabled={!isPublished}>
                        {formatPeriodOption(e.name)} ({isPublished ? `${e.rounds} rds` : "not published"})
                      </option>
                    );
                  })}
                </select>
                <CaretDown
                  size={12}
                  weight="bold"
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#828b9c]"
                />
              </div>
              {isSnapshot && periodActive ? (
                <p className="text-[11px] text-[#828b9c]">
                  Period slices cover all economies in aggregate mode.
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Agent & Utility Category (hidden in snapshot mode to keep Map Layers above fold) */}
          {isSnapshot ? (
            <p
              className="text-[11px] text-[#828b9c]"
              title="Run npm run ingest locally against the GRID starter pack to enable agent, utility category, and round-clock filters."
            >
              Agent, utility &amp; clock filters need local replay data.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label
                  htmlFor="agent-select"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]"
                >
                  Agent
                </label>
                <div className="relative">
                  <select
                    id="agent-select"
                    value={filter.agent}
                    onChange={(e) =>
                      setFilter((f) => ({ ...f, agent: e.target.value }))
                    }
                    className="w-full appearance-none rounded border border-[#20242e] bg-[#0c0e13] py-1.5 pl-2 pr-6 text-xs text-[#edf1f7] focus:border-[#00aeef] focus:outline-none"
                  >
                    <option value="all">All</option>
                    {analysis.availableAgents.map((agent) => (
                      <option key={agent} value={agent}>
                        {agent}
                      </option>
                    ))}
                  </select>
                  <CaretDown
                    size={11}
                    weight="bold"
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#828b9c]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="util-category-select"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]"
                >
                  Utility
                </label>
                <div className="relative">
                  <select
                    id="util-category-select"
                    value={filter.utilityCategory}
                    onChange={(e) =>
                      setFilter((f) => ({
                        ...f,
                        utilityCategory: e.target.value as UtilityCategory | "all",
                      }))
                    }
                    className="w-full appearance-none rounded border border-[#20242e] bg-[#0c0e13] py-1.5 pl-2 pr-6 text-xs text-[#edf1f7] focus:border-[#00aeef] focus:outline-none"
                  >
                    <option value="all">All</option>
                    <option value="smoke">Smokes</option>
                    <option value="recon">Recon</option>
                    <option value="flash">Flashes</option>
                    <option value="sentinel">Sentinel</option>
                    <option value="molly">Mollies</option>
                  </select>
                  <CaretDown
                    size={11}
                    weight="bold"
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#828b9c]"
                  />
                </div>
              </div>
            </div>
          )}

          </div>

          {/* Counter-Strat Sandbox Tools */}
          <div className="space-y-1.5 border-t border-[#20242e] pt-2.5 lg:border-t-0 lg:pt-0 xl:border-t xl:pt-2.5">
            <span className="block text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]">
              Counter tool
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: "inspect", label: "Inspect", icon: Cursor },
                  { id: "smoke", label: "Smoke", icon: Cloud },
                  { id: "flash", label: "Flash", icon: Lightning },
                  { id: "recon", label: "Recon", icon: Broadcast },
                ] as const
              ).map((tool) => {
                const Icon = tool.icon;
                const active = toolMode === tool.id;
                return (
                  <button
                    key={tool.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setToolMode(tool.id)}
                    className={`flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? "border-[#00aeef] bg-[#00aeef]/14 text-[#edf1f7]"
                        : "border-[#20242e] bg-[#0c0e13] text-[#9aa3b2] hover:border-[#2d3342] hover:text-[#edf1f7]"
                    }`}
                  >
                    <Icon size={13} weight="bold" />
                    <span>{tool.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          </div>

          {/* Flat Map Layer Rows */}
          <div className="space-y-0.5 border-t border-[#20242e] pt-2.5 lg:border-t-0 lg:pt-0 xl:border-t xl:pt-2.5">
            <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[#9aa3b2]">
              <span className="uppercase tracking-wider">Layers</span>
              <span className="font-normal text-[#828b9c]">
                Keys 1-5
              </span>
            </div>
            {(
              [
                {
                  key: "blueprint",
                  label: "Map Floor & Walls",
                  hint: "Floor plan learned from player positions",
                  hot: "1",
                },
                {
                  key: "heatmap",
                  label: "Utility Density",
                  hint: "Where abilities were cast most often",
                  hot: "2",
                },
                {
                  key: "utilityVectors",
                  label: "Utility Paths",
                  hint: "One line per cast (needs local replay data)",
                  hot: "3",
                },
                {
                  key: "operatorCones",
                  label: "Operator Duel Lines",
                  hint: "Operator positions and the directions they fought in",
                  hot: "4",
                },
                {
                  key: "counterPins",
                  label: "Counter Pins",
                  hint: "Smokes, flashes and recon you placed",
                  hot: "5",
                },
              ] as const
            ).map((layer) => {
              const disabled = layer.key === "utilityVectors" && isSnapshot;
              return (
                <label
                  key={layer.key}
                  title={
                    disabled
                      ? "Per-cast trajectories require local GRID replay mode (disabled in aggregate snapshots)"
                      : layer.hint
                  }
                  className={`flex items-center justify-between rounded px-2 py-1 text-xs transition ${
                    disabled
                      ? "cursor-not-allowed text-[#828b9c] opacity-50"
                      : "cursor-pointer text-[#d0d6e0] hover:bg-white/[0.04]"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={disabled ? false : layers[layer.key]}
                      onChange={() => {
                        if (disabled) return;
                        setLayers((prev) => ({
                          ...prev,
                          [layer.key]: !prev[layer.key],
                        }));
                      }}
                      className="accent-[#00aeef]"
                    />
                    <span>{layer.label}</span>
                  </span>
                  {disabled ? (
                    <span className="rounded bg-[#181b22] px-1.5 py-0.5 font-mono text-[11px] text-[#828b9c]">
                      local
                    </span>
                  ) : (
                    <kbd className="text-[11px] text-[#828b9c]">
                      {layer.hot}
                    </kbd>
                  )}
                </label>
              );
            })}
          </div>
        </section>

        {/* Center Stage: Unified Telemetry Strip + 2D Blueprint Canvas + Takeaways */}
        <section className="order-1 flex min-w-0 flex-col gap-2.5 lg:col-start-1 lg:row-start-1 xl:col-start-2">
          {/* Unified 4-Column Hairline-Divided Telemetry Strip. A withheld slice has no numbers: zeros would read as results. */}
          {analysis.suppressed ? (
            <div
              role="status"
              data-testid="slice-not-published"
              className="rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/5 px-3 py-2 text-xs leading-relaxed text-[#fbbf24]"
            >
              <strong className="block font-semibold">Not published in the public demo</strong>
              This slice has fewer than 10 rounds, or it would reveal one that does. Pick a broader
              economy tier or all periods.
            </div>
          ) : (
            <div className="grid grid-cols-2 divide-x divide-y divide-[#20242e] overflow-hidden rounded-md border border-[#20242e] bg-[#111318] sm:grid-cols-4 sm:divide-y-0">
              <div className="px-3 py-2">
                <div className="text-[11px] text-[#9aa3b2]">Sample</div>
                <div className="mt-0.5 font-mono text-lg font-bold text-[#edf1f7]">
                  {analysis.matchedRounds}/{analysis.totalRounds}{" "}
                  <span className="text-xs font-normal text-[#828b9c]">rds</span>
                </div>
                <div className="text-[11px] text-[#828b9c]">
                  {analysis.matchedRounds > 0 ? `${analysis.matchedWinRatePct}% round win rate` : "no rounds match"}
                  {analysis.matchedRounds > 0 && analysis.matchedRounds < REPORT_THRESHOLDS.smallSampleRounds ? (
                    <span className="ml-1 text-[#fbbf24]">· small sample</span>
                  ) : null}
                </div>
              </div>

              <div className="px-3 py-2">
                <div className="text-[11px] text-[#9aa3b2]">Utility casts</div>
                <div className="mt-0.5 font-mono text-lg font-bold text-[#edf1f7]">
                  {analysis.heatmap.sampleCount}
                </div>
                <div className="text-[11px] text-[#828b9c]">
                  {countNoun(analysis.signatureSetups.length, "repeated setup")}
                </div>
              </div>

              <div className="px-3 py-2">
                <div
                  className="text-[11px] text-[#9aa3b2]"
                  title="Symmetric win rate across engagements involving a round-start Operator holder (kills and deaths)."
                >
                  Op Duel Win %
                </div>
                {analysis.operatorProfile.totalDuels < REPORT_THRESHOLDS.lowDuels ? (
                  <>
                    <div className="mt-0.5 font-mono text-lg font-bold text-[#9aa3b2]">
                      -
                    </div>
                    <div className="font-mono text-[11px] text-[#fbbf24]">
                      {countNoun(analysis.operatorProfile.totalDuels, "duel")} (low n){" "}
                      <span className="text-[#828b9c]">
                        · Op in {analysis.operatorProfile.opBuyRounds}/{analysis.operatorProfile.totalRounds} rds
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div
                      className="mt-0.5 font-mono text-lg font-bold text-[#edf1f7]"
                    >
                      {analysis.operatorProfile.overallFirstKillPct}%
                    </div>
                    <div className="text-[11px] text-[#828b9c]">
                      {Math.round((analysis.operatorProfile.overallFirstKillPct / 100) * analysis.operatorProfile.totalDuels)}/{analysis.operatorProfile.totalDuels} duels · Op in {analysis.operatorProfile.opBuyRounds}/{analysis.operatorProfile.totalRounds} rds
                    </div>
                  </>
                )}
              </div>

              <div className="px-3 py-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#9aa3b2]">
                  <span>{counterPins.length > 0 ? "Op Corridors Smoked" : "Op Counter-Smoke"}</span>
                  {counterPins.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCounterPins([])}
                      className="text-[11px] text-[#828b9c] hover:text-[#edf1f7]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {counterPins.length === 0 ? (
                  <div className="mt-1 flex flex-col items-start gap-0.5">
                    <button
                      type="button"
                      data-testid="kpi-auto-counter"
                      onClick={handleAutoCounter}
                      disabled={analysis.operatorProfile.anchors.length === 0}
                      className="flex items-center gap-1.5 whitespace-nowrap rounded border border-[#10b981]/55 bg-[#10b981]/14 px-2.5 py-1 text-xs font-semibold text-[#34d399] transition hover:bg-[#10b981]/24 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Target size={13} weight="bold" />
                      <span>Auto-Counter</span>
                    </button>
                    <div className="text-[11px] text-[#828b9c]">
                      Place a smoke pin
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="mt-0.5 font-mono text-lg font-bold text-[#10b981]">
                      {counterSim.totalCorridorOccludedPct}%
                    </div>
                    <div className="text-[11px] text-[#828b9c]">
                      {counterSim.duelRaysEvaluatedTotal > 0
                        ? `${counterSim.duelRaysHitTotal} of ${counterSim.duelRaysEvaluatedTotal} duel lines cut`
                        : "no angle has 3+ duels"}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {matchup && ourName && theirName && (
            <div
              data-testid="game-plan-bar"
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md border border-[#00aeef]/40 bg-[#00aeef]/10 px-3 py-2 text-xs"
            >
              <p className="min-w-0 text-[#d0d6e0]">
                <span className="text-[#9aa3b2]">
                  Game plan, {ourName} vs {theirName}
                  {activeCall ? ": " : ""}
                </span>
                {activeCall && (
                  <span data-testid="shown-call" className="font-semibold text-[#edf1f7]">
                    {activeCall.title}
                  </span>
                )}
              </p>
              <button
                type="button"
                data-testid="back-to-plan-btn"
                onClick={openGamePlan}
                className="shrink-0 rounded border border-[#2d3342] bg-[#111318] px-2.5 py-1 font-medium text-[#edf1f7] transition hover:border-[#00aeef]"
              >
                {shownCall ? "Back to game plan" : "Open game plan"}
              </button>
            </div>
          )}

          {/* 2D Spatial Canvas */}
          {showBackToSetups && (
            <button
              type="button"
              data-testid="back-to-setups"
              onClick={handleBackToSetups}
              className="flex min-h-10 w-full items-center justify-center rounded border border-[#2d3342] bg-[#111318] px-3 text-xs font-medium text-[#d0d6e0] transition hover:border-[#00aeef] hover:text-[#edf1f7] lg:hidden"
            >
              Back to setups
            </button>
          )}
          <TacticalCanvas
            blueprint={blueprint}
            heatmap={analysis.heatmap}
            utilityEvents={analysis.filteredUtilityEvents}
            operatorAnchors={analysis.operatorProfile.anchors}
            counterPins={counterPins}
            counterSim={counterSim}
            layers={layers}
            toolMode={toolMode}
            selectedSetup={selectedSetup}
            highlight={highlight}
            selectedAnchorId={selectedAnchorId}
            isSnapshot={isSnapshot}
            exportRef={canvasExportRef}
            onPlacePin={handlePlacePin}
            onRemovePin={handleRemovePin}
            onSelectAnchor={(id) => {
              setSelectedAnchorId(id);
              setShownCall(null);
              if (id) setActiveTab("operator");
            }}
          />

          <MapLegend isSnapshot={isSnapshot} />

          {/* Decision-First Key Takeaways Strip (renders computed briefingReport.keyTakeaways) */}
          {briefingReport && (
            <div
              data-testid="workbench-takeaways"
              className="rounded-md border border-[#20242e] bg-[#111318] px-3.5 py-2.5"
            >
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]">
                {isSelfScout ? "Self-Scout Takeaways" : "Coach Takeaways"}
              </h2>
              <ul className="mt-1.5 space-y-1 text-xs leading-snug text-[#d0d6e0]">
                {briefingReport.keyTakeaways.slice(0, 3).map((item, idx) => (
                  <li key={idx} className="flex gap-1.5">
                    <span className="font-mono text-[#828b9c]">{idx + 1}.</span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Round Clock Scrubber (needs per-cast timestamps, so only for full profiles) */}
          {!isSnapshot && (
          <RoundTimelineBar
            maxClockSec={filter.maxClockSec}
            isPlaying={isPlaying}
            activePhase={filter.phase}
            utilityEvents={analysis.filteredUtilityEvents}
            operatorDuels={analysis.filteredOperatorDuels}
            onClockChange={(sec) => {
              setIsPlaying(false);
              setFilter((f) => ({ ...f, maxClockSec: sec }));
            }}
            onTogglePlay={() => setIsPlaying((p) => !p)}
            onResetClock={() => {
              setIsPlaying(false);
              setFilter((f) => ({ ...f, maxClockSec: 100, phase: "all" }));
            }}
            onSelectPhase={(phase: RoundPhase | "all") => {
              setIsPlaying(false);
              const targetClock =
                phase === "early" ? 20 : phase === "mid" ? 50 : 100;
              setFilter((f) => ({ ...f, phase, maxClockSec: targetClock }));
            }}
          />
          )}
        </section>

        {/* Right Pro-Analyst Inspector */}
        <AnalyticsSidebar
          activeTab={activeTab}
          analysis={analysis}
          counterSim={counterSim}
          counterPins={counterPins}
          selectedSetupId={selectedSetupId}
          selectedAnchorId={selectedAnchorId}
          isSelfScout={Boolean(isSelfScout)}
          isRealData={shownBundle.entry.source === "grid" || shownBundle.entry.source === "aggregate"}
          stageShift={stageShift}
          counterMode={counterMode}
          holdoutBacktest={holdoutBacktest}
          backtestPinCount={backtestPinCount}
          onChangeCounterMode={setCounterMode}
          onChangeBacktestPinCount={setBacktestPinCount}
          onUpdatePinDeployTime={handleUpdatePinDeployTime}
          onApplyBacktestPins={handleApplyBacktestPins}
          onChangeTab={handleChangeSidebarTab}
          onSelectSetup={handleSelectSetup}
          onViewSetupOnMap={handleViewSetupOnMap}
          onSelectAnchor={setSelectedAnchorId}
          onRemovePin={handleRemovePin}
          onAutoCounter={handleAutoCounter}
          onTwoSmokePlan={handleTwoSmokePlan}
          onClearPins={() => setCounterPins([])}
          describePoint={(point) => findNearestCallout(blueprint, point)}
          onSelectStage={(eventName) =>
            setFilter((f) => ({
              ...f,
              event: eventName,
              economy: isSnapshot ? "all" : f.economy,
            }))
          }
        />
      </main>

      {/* Compliance & Engineering Footer */}
      <footer className="no-print border-t border-[#20242e] bg-[#0a0b0e] px-4 py-3 text-[11px] text-[#828b9c]">
        <div className="mx-auto max-w-[1600px] space-y-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>Sightline · MIT License</span>
            {FOOTER_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                target="_blank"
                rel="noreferrer"
                className="py-1 text-[#d0d6e0] underline decoration-[#2d3342] underline-offset-4 transition hover:text-[#edf1f7] hover:decoration-[#00aeef]"
              >
                {link.label}
              </a>
            ))}
          </div>
          <p data-testid="riot-notice">{RIOT_NOTICE}</p>
          <p>Map contours are learned from GRID positions, never Riot artwork.</p>
        </div>
      </footer>

      {showBriefing && briefingReport && (
        <CoachBriefingModal
          report={briefingReport}
          isLoadingReport={isLoadingSeries}
          matchupCandidates={matchupCandidates}
          selectedOpponentId={effectiveOpponentId}
          matchPrepPlan={matchPrepPlan}
          isLoadingOpponent={Boolean(
            effectiveOpponentId && missingPlanTeamId && opponentError?.seriesId !== missingPlanTeamId
          )}
          opponentError={
            opponentError?.seriesId === missingPlanTeamId ? opponentError.message : null
          }
          onRetryOpponent={() => setOpponentError(null)}
          mode={briefingMode}
          onChangeMode={(mode) => (mode === "matchprep" ? openGamePlan() : setBriefingMode(mode))}
          onSelectOpponent={handleSelectOpponent}
          onShowCallOnMap={handleShowCallOnMap}
          onSaveMapPng={handleSaveMapPng}
          onClose={() => setShowBriefing(false)}
        />
      )}

      {showImport && (
        <GridImportModal
          onImportSuccess={handleImportSeries}
          onClose={() => setShowImport(false)}
        />
      )}
    </div>
  );
}
