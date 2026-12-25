"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  UtilityCategory,
} from "@/domain/types";
import type { LoadedSeries, SeriesCatalogEntry } from "@/domain/seriesSources";
import {
  resolveFeaturedProfiles,
  type FeaturedProfilePreset,
} from "@/domain/featuredProfiles";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import { DEFAULT_SCOUT_FILTER } from "@/domain/engines/scoutPipeline";
import {
  findOptimalSmokePin,
  findOptimalSmokePlan,
} from "@/domain/engines/counterOptimizer";
import { analyzeLoadedSeries } from "@/domain/engines/snapshotAnalysis";
import { computeStageShift } from "@/domain/engines/periodDrift";
import { runStageHoldoutBacktest } from "@/domain/engines/counterBacktest";
import {
  buildMatchPrepPlan,
  findMatchupCandidates,
  type MatchPrepCall,
} from "@/domain/engines/matchPrep";
import { buildShareUrlSearch, PIN_RADIUS_BY_KIND } from "@/domain/urlState";
import {
  REPORT_THRESHOLDS,
  describeScope,
  generateCoachBriefing,
  selectTakeawayAnchor,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import {
  TacticalCanvas,
  type CanvasLayerVisibility,
  type CanvasToolMode,
  type MapExportMeta,
} from "@/components/TacticalCanvas";
import { RoundTimelineBar } from "@/components/RoundTimelineBar";
import {
  AnalyticsSidebar,
  type SidebarTab,
} from "@/components/AnalyticsSidebar";
import { CoachBriefingModal } from "@/components/CoachBriefingModal";
import { GridImportModal } from "@/components/GridImportModal";

interface SightlineWorkbenchProps {
  catalog: SeriesCatalogEntry[];
  initialBundle: LoadedSeries | null;
  initialFilterOverrides?: Partial<ScoutFilter>;
  initialTab?: SidebarTab;
  initialPins?: CounterPin[];
  initialVsSeriesId?: string | null;
}

type CatalogGroup = { label: string; entries: SeriesCatalogEntry[] };

function groupCatalog(entries: SeriesCatalogEntry[]): CatalogGroup[] {
  const groups: CatalogGroup[] = [
    {
      label: "Cloud9 · real GRID data",
      entries: entries.filter((e) => e.source !== "simulated" && e.focus === "cloud9"),
    },
    {
      label: "Cloud9 opponents · real GRID data",
      entries: entries.filter((e) => e.source !== "simulated" && e.focus === "opponent"),
    },
    {
      label: "Imported GRID JSONL",
      entries: entries.filter((e) => e.source === "grid" && e.focus === "demo"),
    },
    {
      label: "Simulated demo (not real match data)",
      entries: entries.filter((e) => e.source === "simulated"),
    },
  ];
  return groups.filter((g) => g.entries.length > 0);
}

function catalogLabel(e: SeriesCatalogEntry): string {
  if (e.source === "simulated") return `${e.teamName} · ${e.mapName} (simulated)`;
  return `${e.teamName} · ${e.mapName} · ${e.rounds} rds · vs ${e.opponentName}`;
}

function formatPeriodOption(name: string): string {
  return name
    .replace(/^Game Changers NA - /, "GC NA ")
    .replace(/^VCT Americas - /, "VCT AM ")
    .replace(/^VALORANT Masters - /, "");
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
  initialVsSeriesId = null,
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
  const [loadError, setLoadError] = useState<string | null>(null);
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
  const [selectedSetupId, setSelectedSetupId] = useState<string | null>(null);
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showBriefing, setShowBriefing] = useState(false);
  const [briefingInitialMode, setBriefingInitialMode] = useState<"single" | "matchprep">("single");
  const [showImport, setShowImport] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [opponentId, setOpponentId] = useState<string | null>(initialVsSeriesId);
  const [loadingOpponent, setLoadingOpponent] = useState(false);
  const canvasExportRef = useRef<((meta: MapExportMeta) => string | null) | null>(null);

  // Keep showing the previous profile until the newly selected one has loaded.
  const shownBundle = bundles[shownSeriesId] ?? null;
  const isSnapshot = shownBundle?.kind === "snapshot";
  const isSelfScout = shownBundle?.entry.focus === "cloud9";
  const periodActive = Boolean(filter.event && filter.event !== "all");
  const isLoadingSeries = activeSeriesId !== shownSeriesId;
  const featuredPresets = useMemo(() => resolveFeaturedProfiles(catalog), [catalog]);

  const matchupCandidates = useMemo(
    () => (shownBundle ? findMatchupCandidates(catalog, shownBundle.entry) : []),
    [catalog, shownBundle]
  );

  const effectiveOpponentId = useMemo(() => {
    if (opponentId && matchupCandidates.some((c) => c.seriesId === opponentId)) {
      return opponentId;
    }
    return matchupCandidates[0]?.seriesId ?? null;
  }, [opponentId, matchupCandidates]);

  useEffect(() => {
    if (!showBriefing || !effectiveOpponentId || bundles[effectiveOpponentId]) return;
    const controller = new AbortController();
    setLoadingOpponent(true);
    fetch(`/api/series/${encodeURIComponent(effectiveOpponentId)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as LoadedSeries;
      })
      .then((bundle) => {
        if (bundle) {
          setBundles((prev) => ({ ...prev, [bundle.entry.seriesId]: bundle }));
        }
      })
      .catch(() => {
        // Ignore abort/network errors; UI stays responsive.
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingOpponent(false);
      });
    return () => controller.abort();
  }, [showBriefing, effectiveOpponentId, bundles]);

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
    const controller = new AbortController();
    setLoadError(null);
    fetch(`/api/series/${encodeURIComponent(activeSeriesId)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Could not load profile (${res.status}).`);
        return (await res.json()) as LoadedSeries;
      })
      .then((bundle) => {
        setBundles((prev) => ({ ...prev, [bundle.entry.seriesId]: bundle }));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : "Could not load profile.");
        setActiveSeriesId(shownSeriesId);
      });
    return () => controller.abort();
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
      focus: shownBundle.entry.focus,
      stageShift,
    });
  }, [analysis, counterSim, shownBundle, blueprint.name, filter, stageShift]);

  const shareQuery = useMemo(
    () =>
      buildShareUrlSearch({
        seriesId: shownSeriesId,
        side: filter.side,
        economy: isSnapshot && periodActive ? "all" : filter.economy,
        event: filter.event,
        tab: activeTab,
        pins: counterPins,
        vsSeriesId: showBriefing ? effectiveOpponentId : null,
      }),
    [shownSeriesId, filter.side, filter.economy, filter.event, isSnapshot, periodActive, activeTab, counterPins, showBriefing, effectiveOpponentId]
  );

  // Sync full workbench state to the URL cleanly outside state updaters.
  useEffect(() => {
    if (typeof window === "undefined" || !shownSeriesId) return;
    window.history.replaceState(null, "", `?${shareQuery}`);
  }, [shareQuery, shownSeriesId]);

  const matchPrepPlan = useMemo(() => {
    if (!shownBundle || !effectiveOpponentId) return null;
    const oppBundle = bundles[effectiveOpponentId];
    if (!oppBundle) return null;
    const shareUrl =
      typeof window !== "undefined"
        ? `${window.location.origin}${window.location.pathname}?${shareQuery}`
        : undefined;
    return buildMatchPrepPlan(shownBundle, oppBundle, counterPins, shareUrl);
  }, [shownBundle, effectiveOpponentId, bundles, counterPins, shareQuery]);

  // Round timeline animation loop
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setFilter((prev) => {
        const nextClock = prev.maxClockSec >= 100 ? 4 : prev.maxClockSec + 2;
        return { ...prev, maxClockSec: nextClock };
      });
    }, 180);
    return () => window.clearInterval(timer);
  }, [isPlaying]);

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

      if (e.code === "Space") {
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
  }, [isSnapshot]);

  const handleSelectSeries = (seriesId: string) => {
    setActiveSeriesId(seriesId);
    setCounterPins([]);
    setSelectedSetupId(null);
    setSelectedAnchorId(null);
    setOpponentId(null);
    setFilter((prev) => ({
      ...prev,
      agent: "all",
      maxClockSec: 100,
      event: "all",
    }));
  };

  const handleQuickScout = (preset: FeaturedProfilePreset) => {
    setActiveSeriesId(preset.seriesId);
    setCounterPins([]);
    setSelectedSetupId(null);
    setSelectedAnchorId(null);
    setOpponentId(null);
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
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
    }
  };

  const handleSaveMapPng = () => {
    if (!shownBundle || !analysis || !canvasExportRef.current) return;
    const dataUrl = canvasExportRef.current({
      title: `${shownBundle.entry.teamName} · ${blueprint.name}`,
      subtitle: `${analysis.matchedRounds} rds · ${filter.side.toUpperCase()}`,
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
      const clamped = Math.max(2, Math.min(82, Math.round(deployTimeSec)));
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

  const handleShowCallOnMap = useCallback(
    (call: MatchPrepCall) => {
      if (!call.targetSeriesId) return;
      setActiveSeriesId(call.targetSeriesId);
      if (bundles[call.targetSeriesId]) {
        setShownSeriesId(call.targetSeriesId);
      }
      setFilter((prev) => ({
        ...prev,
        side: call.targetSide ?? "defense",
        event: "all",
      }));
      setCounterPins([]);
      setSelectedSetupId(null);
      setSelectedAnchorId(call.targetAnchorId ?? null);
      setActiveTab(call.targetAnchorId ? "counter" : "utility");
      setShowBriefing(false);
    },
    [bundles]
  );

  const handleAutoCounter = useCallback(() => {
    if (!analysis) return;
    const topAnchor = selectTakeawayAnchor(analysis.operatorProfile.anchors);
    if (!topAnchor) return;

    const optimalPin = findOptimalSmokePin(
      topAnchor,
      blueprint,
      PIN_RADIUS_BY_KIND.smoke,
      undefined,
      counterMode
    );

    setCounterPins([optimalPin]);
    setSelectedAnchorId(topAnchor.id);
    setActiveTab("counter");
  }, [analysis, blueprint, counterMode]);

  const handleTwoSmokePlan = useCallback(() => {
    if (!analysis) return;
    const topAnchor = selectTakeawayAnchor(analysis.operatorProfile.anchors);
    const plan = findOptimalSmokePlan(
      analysis.operatorProfile.anchors,
      blueprint,
      PIN_RADIUS_BY_KIND.smoke,
      2
    );
    if (plan.length === 0) return;

    setCounterPins(plan);
    setSelectedAnchorId(topAnchor?.id ?? null);
    setActiveTab("counter");
  }, [analysis, blueprint]);

  const handleSelectSetup = (setup: SignatureSetupCluster | null) => {
    setSelectedSetupId(setup?.id ?? null);
  };

  const handleImportSeries = (imported: SeriesTelemetry) => {
    const importedBlueprint = getMapBlueprint(imported.mapId);
    const entry: SeriesCatalogEntry = {
      seriesId: imported.seriesId,
      source: "imported",
      focus: "demo",
      teamName: imported.teamName,
      opponentName: imported.opponentName,
      mapId: imported.mapId,
      mapName: importedBlueprint.name,
      circuit: imported.circuit,
      tournament: imported.tournament,
      gridSeriesRef: imported.gridSeriesRef,
      patch: imported.patch,
      date: imported.date,
      rounds: imported.rounds.length,
    };
    setBundles((prev) => ({
      ...prev,
      [imported.seriesId]: { kind: "series", entry, series: imported, blueprint: importedBlueprint },
    }));
    setCatalog((prev) => [entry, ...prev.filter((e) => e.seriesId !== imported.seriesId)]);
    setActiveSeriesId(imported.seriesId);
    setCounterPins([]);
    setSelectedSetupId(null);
    setSelectedAnchorId(null);
    setFilter(DEFAULT_SCOUT_FILTER);
  };

  if (!shownBundle || !analysis) {
    return null;
  }
  const meta = analysis.seriesMeta;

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
                <span className="whitespace-nowrap rounded border border-[#00aeef]/35 bg-[#00aeef]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#00aeef]">
                  VAL / GC
                </span>
              </div>
              <p className="hidden text-[10px] text-[#9aa3b2] sm:block">
                VALORANT Scouting
              </p>
            </div>
          </div>

          {/* Series Selector */}
          <div className="order-last flex w-full min-w-0 items-center justify-center gap-2 lg:order-none lg:w-auto lg:flex-1 lg:px-2">
            <label htmlFor="series-select" className="sr-only">
              Select tournament series
            </label>
            <div className="relative w-full min-w-0 max-w-xl">
              <select
                id="series-select"
                value={activeSeriesId}
                onChange={(e) => handleSelectSeries(e.target.value)}
                className="w-full appearance-none truncate rounded border border-[#2d3342] bg-[#111318] py-1.5 pl-3 pr-8 text-xs font-medium text-[#edf1f7] focus:border-[#00aeef] focus:outline-none"
              >
                {groupCatalog(catalog).map((group) => (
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
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6b7485]"
              />
            </div>
            {isLoadingSeries && (
              <span
                className="whitespace-nowrap font-mono text-[10px] text-[#9aa3b2]"
                role="status"
              >
                loading...
              </span>
            )}
            {loadError && (
              <span
                className="whitespace-nowrap font-mono text-[10px] text-[#f87171]"
                role="alert"
              >
                {loadError}
              </span>
            )}
          </div>

          {/* Primary Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="share-link-btn"
              onClick={handleCopyShareLink}
              aria-label="Copy shareable board link"
              title="Copy shareable link with pins, filters, and tab"
              className="flex items-center gap-1.5 whitespace-nowrap rounded border border-[#2d3342] bg-[#111318] px-2.5 py-1.5 text-xs font-medium text-[#d0d6e0] transition hover:border-[#00aeef] hover:text-[#edf1f7]"
            >
              {copiedLink ? <Check size={14} className="text-[#10b981]" /> : <LinkSimple size={14} />}
              <span className="hidden md:inline">{copiedLink ? "Copied link" : "Share"}</span>
            </button>
            <button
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
              type="button"
              onClick={() => {
                setBriefingInitialMode("single");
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
              <span className="shrink-0 whitespace-nowrap font-mono text-[10px] font-semibold uppercase tracking-wider text-[#6b7485]">
                Quick Scout
              </span>
              {featuredPresets.map((preset) => {
                const isActive = activeSeriesId === preset.seriesId;
                return (
                  <button
                    key={preset.seriesId}
                    type="button"
                    data-testid="quick-scout-chip"
                    onClick={() => handleQuickScout(preset)}
                    className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 text-[11px] transition ${
                      isActive
                        ? "border-[#00aeef] bg-[#00aeef]/14 font-semibold text-[#edf1f7]"
                        : "border-[#20242e] bg-[#111318] text-[#d0d6e0] hover:border-[#2d3342] hover:text-[#edf1f7]"
                    }`}
                  >
                    <span>{preset.shortLabel}</span>
                    <span className="font-mono text-[9px] text-[#9aa3b2]">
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

      {/* Main Coach Workbench Grid (2-col on 1024-1279px so canvas >= 520px, 3-col on xl+) */}
      <main
        data-loaded-series={shownSeriesId}
        className="no-print mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-3.5 p-3.5 lg:grid-cols-[minmax(0,1fr)_350px] xl:grid-cols-[250px_minmax(0,1fr)_360px]"
      >
        {/* Left Control Rail: Tactical Filters + Counter Tool + Flat Layers */}
        <section className="order-2 space-y-3 rounded-md border border-[#20242e] bg-[#111318] p-3 lg:order-1 lg:col-span-2 lg:grid lg:grid-cols-[230px_minmax(0,1fr)_220px] lg:items-start lg:gap-3 lg:space-y-0 xl:order-1 xl:col-span-1 xl:block xl:space-y-3">
          {/* Match Context Strip */}
          <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
            <div className="flex items-center justify-between gap-1 font-mono text-[10px] text-[#00aeef]">
              <span className="truncate">{meta.circuit.toUpperCase()}</span>
              <div className="flex shrink-0 items-center gap-1">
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
              <span className="font-normal text-[#6b7485]">vs</span>{" "}
              {meta.opponentName}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-[#9aa3b2]">
              {renderSeriesRefTokens(meta.gridSeriesRef)}
            </div>
            <div
              className="mt-0.5 truncate font-mono text-[10px] text-[#828b9c]"
              title={meta.tournament}
            >
              {blueprint.name} · patch {meta.patch}
              {meta.date && !meta.gridSeriesRef.includes(meta.date)
                ? ` · ${meta.date}`
                : ""}
            </div>
          </div>

          <div className="space-y-3 lg:grid lg:grid-cols-2 lg:gap-3 lg:space-y-0 xl:block xl:space-y-3">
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
                <option value="all">All Economies</option>
                <option value="full_buy">Full Buy (19.5k+)</option>
                <option value="force">Force / Half Buy</option>
                <option value="eco">Eco / Save</option>
                <option value="pistol">Pistol Rounds</option>
              </select>
              <CaretDown
                size={12}
                weight="bold"
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6b7485]"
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
                  {analysis.availableEvents.map((e) => (
                    <option key={e.name} value={e.name} title={e.name}>
                      {formatPeriodOption(e.name)} ({e.rounds} rds)
                    </option>
                  ))}
                </select>
                <CaretDown
                  size={12}
                  weight="bold"
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6b7485]"
                />
              </div>
              {isSnapshot && periodActive ? (
                <p className="font-mono text-[10px] text-[#828b9c]">
                  Period slices cover all economies in aggregate mode.
                </p>
              ) : null}
            </div>
          ) : null}

          {/* Agent & Utility Category (hidden in snapshot mode to keep Map Layers above fold) */}
          {isSnapshot ? (
            <p
              className="font-mono text-[10px] text-[#6b7485]"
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
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#6b7485]"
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
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[#6b7485]"
                  />
                </div>
              </div>
            </div>
          )}

          </div>

          {/* Counter-Strat Sandbox Tools */}
          <div className="space-y-1.5 border-t border-[#20242e] pt-2.5 lg:border-t-0 lg:pt-0 xl:border-t xl:pt-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]">
                Counter tool
              </span>
              <button
                type="button"
                data-testid="auto-pin-button"
                onClick={handleAutoCounter}
                disabled={analysis.operatorProfile.anchors.length === 0}
                className="flex items-center gap-1 font-mono text-[10px] text-[#34d399] hover:underline disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Target size={12} weight="bold" />
                Auto-smoke
              </button>
            </div>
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
            <div className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]">
              <span>Layers</span>
              <span className="font-mono text-[10px] font-normal text-[#6b7485]">
                keys 1-5
              </span>
            </div>
            {(
              [
                {
                  key: "blueprint",
                  label: "Map Floor & Walls",
                  hint: "Learned floor contour and wall segments",
                  hot: "1",
                },
                {
                  key: "heatmap",
                  label: "Utility Density",
                  hint: "2D Gaussian Kernel Density Estimation heatmap",
                  hot: "2",
                },
                {
                  key: "utilityVectors",
                  label: "Utility Trajectories",
                  hint: "Per-cast ability vectors (local GRID & demo modes)",
                  hot: "3",
                },
                {
                  key: "operatorCones",
                  label: "Sniper Sightlines",
                  hint: "Wall-occluded raycast Operator visibility cones",
                  hot: "4",
                },
                {
                  key: "counterPins",
                  label: "Counter Pins",
                  hint: "Hypothetical counter-smoke, flash, and recon pins",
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
                      ? "cursor-not-allowed text-[#6b7485] opacity-50"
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
                    <span className="rounded bg-[#181b22] px-1.5 py-0.5 font-mono text-[9px] text-[#6b7485]">
                      local
                    </span>
                  ) : (
                    <kbd className="font-mono text-[10px] text-[#6b7485]">
                      {layer.hot}
                    </kbd>
                  )}
                </label>
              );
            })}
          </div>
        </section>

        {/* Center Stage: Unified Telemetry Strip + 2D Blueprint Canvas + Takeaways */}
        <section className="order-1 flex flex-col gap-2.5 lg:order-2 xl:order-2">
          {/* Unified 4-Column Hairline-Divided Telemetry Strip */}
          <div className="grid grid-cols-2 divide-x divide-y divide-[#20242e] overflow-hidden rounded-md border border-[#20242e] bg-[#111318] sm:grid-cols-4 sm:divide-y-0">
            <div className="px-3 py-2">
              <div className="text-[11px] text-[#9aa3b2]">Sample</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-[#edf1f7]">
                {analysis.matchedRounds}/{analysis.totalRounds}{" "}
                <span className="text-xs font-normal text-[#828b9c]">rds</span>
              </div>
              <div className="font-mono text-[10px] text-[#828b9c]">
                {analysis.matchedWinRatePct}% {meta.teamName} win rate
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
              <div className="font-mono text-[10px] text-[#828b9c]">
                {analysis.signatureSetups.length} repeated setups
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
                  <div className="font-mono text-[10px] text-[#fbbf24]">
                    {analysis.operatorProfile.totalDuels} duels (low n){" "}
                    <span className="text-[#828b9c]">
                      · {analysis.operatorProfile.opBuyRatePct}% Op in hand
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <div
                    className={`mt-0.5 font-mono text-lg font-bold ${
                      isSelfScout ? "text-[#edf1f7]" : "text-[#f43f5e]"
                    }`}
                  >
                    {analysis.operatorProfile.overallFirstKillPct}%
                  </div>
                  <div className="font-mono text-[10px] text-[#828b9c]">
                    {analysis.operatorProfile.totalDuels} duels · {analysis.operatorProfile.opBuyRatePct}% Op in hand
                  </div>
                </>
              )}
            </div>

            <div className="px-3 py-2">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#9aa3b2]">
                <span>Op Counter-Smoke</span>
                {counterPins.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCounterPins([])}
                    className="font-mono text-[10px] text-[#828b9c] hover:text-[#edf1f7]"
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
                    <span>Auto-Counter Op</span>
                  </button>
                  <div className="font-mono text-[10px] text-[#828b9c]">
                    Find best crossing smoke
                  </div>
                </div>
              ) : (
                <>
                  <div className="mt-0.5 font-mono text-lg font-bold text-[#10b981]">
                    {counterSim.totalCorridorOccludedPct}%
                  </div>
                  <div className="font-mono text-[10px] text-[#34d399]">
                    {counterSim.duelRaysEvaluatedTotal > 0
                      ? `smoke corridors · ${counterSim.duelRaysHitTotal}/${counterSim.duelRaysEvaluatedTotal} duel lines`
                      : "smoke corridors · 94% cap"}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* 2D Spatial Canvas */}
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
            selectedAnchorId={selectedAnchorId}
            isSnapshot={isSnapshot}
            exportRef={canvasExportRef}
            onPlacePin={handlePlacePin}
            onRemovePin={handleRemovePin}
            onSelectAnchor={(id) => {
              setSelectedAnchorId(id);
              if (id) setActiveTab("operator");
            }}
          />

          {/* Compact Mobile Heatmap Legend directly under canvas */}
          {isSnapshot && (
            <div className="flex items-center justify-between rounded border border-[#20242e] bg-[#111318] px-3 py-1.5 font-mono text-[10px] text-[#9aa3b2] sm:hidden">
              <span className="flex items-center gap-2">
                <span className="h-2 w-12 rounded-full bg-gradient-to-r from-[#00c6ff] via-[#facc15] to-[#f43f5e]" />
                REL. DENSITY
              </span>
              <span className="flex items-center gap-2">
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rotate-45 bg-[#f43f5e]" />
                  DUEL RAY
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#10b981]" />
                  CUT
                </span>
              </span>
            </div>
          )}

          {analysis.suppressed ? (
            <div className="rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/5 px-3 py-2 text-xs text-[#fbbf24]">
              This side and economy slice has fewer than 10 rounds, so the aggregate build does
              not publish it. Pick a broader economy tier.
            </div>
          ) : null}

          {/* Decision-First Key Takeaways Strip (renders computed briefingReport.keyTakeaways) */}
          {briefingReport && (
            <div
              data-testid="workbench-takeaways"
              className="rounded-md border border-[#20242e] bg-[#111318] px-3.5 py-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#34d399]">
                  {isSelfScout ? "Self-Scout Takeaways" : "Coach Takeaways"}
                </span>
                {isSnapshot && (
                  <span
                    className="font-mono text-[10px] text-[#828b9c]"
                    title="Aggregate snapshot holds densities, setup summaries, and Operator anchors. Run npm run ingest locally for round clock timestamps."
                  >
                    Aggregate snapshot
                  </span>
                )}
              </div>
              <ul className="mt-1.5 space-y-1 text-xs leading-snug text-[#d0d6e0]">
                {briefingReport.keyTakeaways.slice(0, 3).map((item, idx) => (
                  <li key={idx} className="flex gap-1.5">
                    <span className="font-mono text-[#38bdf8]">{idx + 1}.</span>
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
          onChangeTab={setActiveTab}
          onSelectSetup={handleSelectSetup}
          onSelectAnchor={setSelectedAnchorId}
          onRemovePin={handleRemovePin}
          onAutoCounter={handleAutoCounter}
          onTwoSmokePlan={handleTwoSmokePlan}
          onClearPins={() => setCounterPins([])}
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
      <footer className="no-print border-t border-[#20242e] bg-[#0a0b0e] px-4 py-3 text-[11px] text-[#6b7485]">
        <div className="mx-auto flex max-w-[1600px] flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div>
            Sightline · MIT License
          </div>
          <div>
            Not endorsed by Riot Games. Learned map contours from GRID
            positions, never Riot artwork.
          </div>
        </div>
      </footer>

      {showBriefing && briefingReport && (
        <CoachBriefingModal
          report={briefingReport}
          matchupCandidates={matchupCandidates}
          selectedOpponentId={effectiveOpponentId}
          matchPrepPlan={matchPrepPlan}
          isLoadingOpponent={loadingOpponent}
          initialMode={briefingInitialMode}
          onSelectOpponent={(id) => setOpponentId(id)}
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
