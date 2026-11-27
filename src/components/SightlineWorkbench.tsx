"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Broadcast,
  Crosshair,
  Cursor,
  Database,
  Eye,
  FileText,
  Cloud,
  Lightning,
  Sparkle,
} from "@phosphor-icons/react";
import type {
  CounterPin,
  CounterPinKind,
  EconomyTier,
  RoundPhase,
  ScoutFilter,
  SeriesTelemetry,
  Side,
  SignatureSetupCluster,
  UtilityCategory,
} from "@/domain/types";
import { getMapBlueprint } from "@/domain/maps/blueprints";
import {
  DEFAULT_SCOUT_FILTER,
  runScoutAnalysis,
} from "@/domain/engines/scoutPipeline";
import {
  generateCoachBriefing,
  simulateCounterStrats,
} from "@/domain/engines/counterStrat";
import {
  TacticalCanvas,
  type CanvasLayerVisibility,
  type CanvasToolMode,
} from "@/components/TacticalCanvas";
import { RoundTimelineBar } from "@/components/RoundTimelineBar";
import {
  AnalyticsSidebar,
  type SidebarTab,
} from "@/components/AnalyticsSidebar";
import { CoachBriefingModal } from "@/components/CoachBriefingModal";
import { GridImportModal } from "@/components/GridImportModal";

interface SightlineWorkbenchProps {
  initialSeriesList: SeriesTelemetry[];
}

const PIN_RADIUS_BY_KIND: Record<CounterPinKind, number> = {
  smoke: 0.068,
  flash: 0.045,
  recon: 0.082,
};

export function SightlineWorkbench({
  initialSeriesList,
}: SightlineWorkbenchProps) {
  const [seriesList, setSeriesList] = useState<SeriesTelemetry[]>(initialSeriesList);
  const [activeSeriesId, setActiveSeriesId] = useState<string>(
    initialSeriesList[0]?.seriesId ?? ""
  );
  const [filter, setFilter] = useState<ScoutFilter>(DEFAULT_SCOUT_FILTER);
  const [layers, setLayers] = useState<CanvasLayerVisibility>({
    blueprint: true,
    heatmap: true,
    utilityVectors: true,
    operatorCones: true,
    counterPins: true,
  });
  const [toolMode, setToolMode] = useState<CanvasToolMode>("smoke");
  const [counterPins, setCounterPins] = useState<CounterPin[]>([]);
  const [activeTab, setActiveTab] = useState<SidebarTab>("utility");
  const [selectedSetupId, setSelectedSetupId] = useState<string | null>(null);
  const [selectedAnchorId, setSelectedAnchorId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showBriefing, setShowBriefing] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const activeSeries = useMemo(
    () =>
      seriesList.find((s) => s.seriesId === activeSeriesId) ?? seriesList[0],
    [seriesList, activeSeriesId]
  );

  const blueprint = useMemo(
    () => getMapBlueprint(activeSeries?.mapId ?? "ascent"),
    [activeSeries?.mapId]
  );

  const analysis = useMemo(() => {
    if (!activeSeries) {
      return null;
    }
    return runScoutAnalysis(activeSeries, filter, counterPins);
  }, [activeSeries, filter, counterPins]);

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
    return generateCoachBriefing(analysis, counterSim);
  }, [analysis, counterSim]);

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
      } else if (e.key === "3") {
        setLayers((l) => ({ ...l, utilityVectors: !l.utilityVectors }));
      } else if (e.key === "4") {
        setLayers((l) => ({ ...l, operatorCones: !l.operatorCones }));
      } else if (e.key === "5") {
        setLayers((l) => ({ ...l, counterPins: !l.counterPins }));
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleSelectSeries = (seriesId: string) => {
    setActiveSeriesId(seriesId);
    setCounterPins([]);
    setSelectedSetupId(null);
    setSelectedAnchorId(null);
    setFilter((prev) => ({ ...prev, agent: "all", maxClockSec: 100 }));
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

  const handleAutoCounter = useCallback(() => {
    if (!analysis) return;
    const topAnchor = analysis.operatorProfile.anchors[0];
    if (!topAnchor) return;

    const rad = (topAnchor.aimAngleDeg * Math.PI) / 180;
    const smokeX = Math.max(
      0.1,
      Math.min(0.9, topAnchor.anchor.x + Math.cos(rad) * 0.095)
    );
    const smokeY = Math.max(
      0.1,
      Math.min(0.9, topAnchor.anchor.y + Math.sin(rad) * 0.095)
    );

    const optimalPin: CounterPin = {
      id: `auto-smoke-${Date.now()}`,
      kind: "smoke",
      x: Number(smokeX.toFixed(3)),
      y: Number(smokeY.toFixed(3)),
      radius: PIN_RADIUS_BY_KIND.smoke,
      deployTimeSec: Math.max(2, topAnchor.medianPeekSec - 3),
    };

    setCounterPins([optimalPin]);
    setSelectedAnchorId(topAnchor.id);
    setActiveTab("counter");
  }, [analysis]);

  const handleSelectSetup = (setup: SignatureSetupCluster | null) => {
    setSelectedSetupId(setup?.id ?? null);
  };

  const handleImportSeries = (imported: SeriesTelemetry) => {
    setSeriesList((prev) => [
      imported,
      ...prev.filter((s) => s.seriesId !== imported.seriesId),
    ]);
    setActiveSeriesId(imported.seriesId);
    setCounterPins([]);
    setSelectedSetupId(null);
    setSelectedAnchorId(null);
    setFilter(DEFAULT_SCOUT_FILTER);
  };

  if (!activeSeries || !analysis) {
    return null;
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[#070b12]">
      {/* Top Tactical Command Bar (Single-Line <= 64px) */}
      <header className="no-print sticky top-0 z-30 border-b border-[#1e2c42] bg-[#080d16]/95 backdrop-blur">
        <div className="mx-auto flex h-15 max-w-[1600px] items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded border border-[#00aeef]/50 bg-[#00aeef]/15 text-[#00aeef]">
              <Crosshair size={18} weight="bold" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight text-white">
                  SIGHTLINE
                </h1>
                <span className="rounded border border-[#00aeef]/40 bg-[#00aeef]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#00aeef]">
                  VAL / GC
                </span>
              </div>
              <p className="hidden text-[11px] text-[#9bb0c9] sm:block">
                Utility Intelligence &amp; Operator Sightline Workbench
              </p>
            </div>
          </div>

          {/* Series Selector */}
          <div className="flex flex-1 items-center justify-center gap-2 overflow-x-auto px-2">
            <label htmlFor="series-select" className="sr-only">
              Select tournament series
            </label>
            <select
              id="series-select"
              value={activeSeries.seriesId}
              onChange={(e) => handleSelectSeries(e.target.value)}
              className="w-full max-w-xl truncate rounded border border-[#2d4263] bg-[#0d1420] px-3 py-1.5 text-xs font-medium text-white focus:border-[#00aeef] focus:outline-none"
            >
              {seriesList.map((s) => (
                <option key={s.seriesId} value={s.seriesId}>
                  [{s.circuit}] {s.teamName} vs {s.opponentName} ·{" "}
                  {s.mapId.toUpperCase()} ({s.tournament})
                </option>
              ))}
            </select>
          </div>

          {/* Primary Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowImport(true)}
              className="flex items-center gap-1.5 whitespace-nowrap rounded border border-[#2d4263] bg-[#0d1420] px-3 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#00aeef] hover:text-white"
            >
              <Database size={14} />
              <span className="hidden md:inline">GRID JSONL</span>
            </button>
            <button
              type="button"
              onClick={() => setShowBriefing(true)}
              className="flex items-center gap-1.5 whitespace-nowrap rounded bg-[#00aeef] px-3.5 py-1.5 text-xs font-semibold text-[#041019] transition hover:bg-[#38bdf8] active:scale-[0.98]"
            >
              <FileText size={14} weight="bold" />
              <span>Coach Briefing</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 3-Pane War-Room Grid */}
      <main className="mx-auto grid w-full max-w-[1600px] flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-[260px_minmax(0,1fr)_360px]">
        {/* Left Control Rail: Tactical Filters + Layers + Sandbox Tools */}
        <section className="space-y-4 rounded-lg border border-[#1e2c42] bg-[#0d1420] p-4">
          {/* Match Context Strip */}
          <div className="rounded border border-[#1e2c42] bg-[#090f19] p-3">
            <div className="flex items-center justify-between font-mono text-[10px] text-[#00aeef]">
              <span>{activeSeries.circuit.toUpperCase()}</span>
              <span>PATCH {activeSeries.patch}</span>
            </div>
            <div className="mt-1 text-sm font-bold text-white">
              {activeSeries.teamName}{" "}
              <span className="font-normal text-[#687f9c]">vs</span>{" "}
              {activeSeries.opponentName}
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-[#9bb0c9]">
              {activeSeries.gridSeriesRef}
            </div>
          </div>

          {/* Side Filter */}
          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9bb0c9]">
              Scouted Side
            </span>
            <div className="grid grid-cols-3 gap-1">
              {(["defense", "attack", "all"] as Array<Side | "all">).map(
                (side) => (
                  <button
                    key={side}
                    type="button"
                    onClick={() => setFilter((f) => ({ ...f, side }))}
                    className={`rounded py-1.5 text-xs font-medium capitalize transition ${
                      filter.side === side
                        ? "border border-[#00aeef] bg-[#00aeef]/15 text-white"
                        : "border border-[#1e2c42] bg-[#090f19] text-[#9bb0c9] hover:text-white"
                    }`}
                  >
                    {side}
                  </button>
                )
              )}
            </div>
          </div>

          {/* Economy Filter */}
          <div className="space-y-1.5">
            <label
              htmlFor="economy-select"
              className="block text-[11px] font-semibold uppercase tracking-wider text-[#9bb0c9]"
            >
              Economy Tier
            </label>
            <select
              id="economy-select"
              value={filter.economy}
              onChange={(e) =>
                setFilter((f) => ({
                  ...f,
                  economy: e.target.value as EconomyTier | "all",
                }))
              }
              className="w-full rounded border border-[#1e2c42] bg-[#090f19] px-2.5 py-1.5 text-xs text-white focus:border-[#00aeef] focus:outline-none"
            >
              <option value="all">All Economies</option>
              <option value="full_buy">Full Buy (19.5k+)</option>
              <option value="force">Force / Half Buy</option>
              <option value="eco">Eco / Save</option>
              <option value="pistol">Pistol Rounds</option>
            </select>
          </div>

          {/* Agent & Utility Category */}
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label
                htmlFor="agent-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#9bb0c9]"
              >
                Agent
              </label>
              <select
                id="agent-select"
                value={filter.agent}
                onChange={(e) =>
                  setFilter((f) => ({ ...f, agent: e.target.value }))
                }
                className="w-full rounded border border-[#1e2c42] bg-[#090f19] px-2 py-1.5 text-xs text-white focus:border-[#00aeef] focus:outline-none"
              >
                <option value="all">All</option>
                {analysis.availableAgents.map((agent) => (
                  <option key={agent} value={agent}>
                    {agent}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="util-category-select"
                className="block text-[11px] font-semibold uppercase tracking-wider text-[#9bb0c9]"
              >
                Utility
              </label>
              <select
                id="util-category-select"
                value={filter.utilityCategory}
                onChange={(e) =>
                  setFilter((f) => ({
                    ...f,
                    utilityCategory: e.target.value as UtilityCategory | "all",
                  }))
                }
                className="w-full rounded border border-[#1e2c42] bg-[#090f19] px-2 py-1.5 text-xs text-white focus:border-[#00aeef] focus:outline-none"
              >
                <option value="all">All</option>
                <option value="smoke">Smokes</option>
                <option value="recon">Recon</option>
                <option value="flash">Flashes</option>
                <option value="sentinel">Sentinel</option>
                <option value="molly">Mollies</option>
              </select>
            </div>
          </div>

          {/* Counter-Strat Sandbox Tools */}
          <div className="space-y-2 border-t border-[#1e2c42] pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9bb0c9]">
                Canvas Tool
              </span>
              <button
                type="button"
                onClick={handleAutoCounter}
                className="flex items-center gap-1 font-mono text-[10px] text-[#34d399] hover:underline"
              >
                <Sparkle size={12} />
                Auto-Pin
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
                    className={`flex items-center gap-1.5 rounded border px-2.5 py-2 text-xs font-medium transition ${
                      active
                        ? "border-[#00aeef] bg-[#00aeef]/15 text-white"
                        : "border-[#1e2c42] bg-[#090f19] text-[#9bb0c9] hover:border-[#2d4263] hover:text-white"
                    }`}
                  >
                    <Icon size={14} weight="bold" />
                    <span>{tool.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Visual Layer Toggles */}
          <div className="space-y-1.5 border-t border-[#1e2c42] pt-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#9bb0c9]">
              <Eye size={13} />
              <span>Map Layers (Keys 1-5)</span>
            </div>
            {(
              [
                { key: "blueprint", label: "Vector Blueprint", hot: "1" },
                { key: "heatmap", label: "2D KDE Heatmap", hot: "2" },
                { key: "utilityVectors", label: "Utility Vectors", hot: "3" },
                { key: "operatorCones", label: "Op Raycast Cones", hot: "4" },
                { key: "counterPins", label: "Counter Pins", hot: "5" },
              ] as const
            ).map((layer) => (
              <label
                key={layer.key}
                className="flex cursor-pointer items-center justify-between rounded border border-[#1e2c42] bg-[#090f19] px-2.5 py-1.5 text-xs text-[#cbd5e1] hover:border-[#2d4263]"
              >
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={layers[layer.key]}
                    onChange={() =>
                      setLayers((prev) => ({
                        ...prev,
                        [layer.key]: !prev[layer.key],
                      }))
                    }
                    className="accent-[#00aeef]"
                  />
                  <span>{layer.label}</span>
                </span>
                <kbd className="rounded bg-[#121c2d] px-1.5 py-0.5 font-mono text-[10px] text-[#687f9c]">
                  {layer.hot}
                </kbd>
              </label>
            ))}
          </div>
        </section>

        {/* Center Stage: Live Telemetry KPIs + 2D Tactical Blueprint Canvas + Timeline */}
        <section className="flex flex-col gap-3">
          {/* 4 Live Computed Telemetry KPIs */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-[#1e2c42] bg-[#0d1420] px-3 py-2.5">
              <div className="text-[11px] text-[#9bb0c9]">Filtered Sample</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-white">
                {analysis.matchedRounds}/{analysis.totalRounds}{" "}
                <span className="text-xs font-normal text-[#687f9c]">rds</span>
              </div>
              <div className="font-mono text-[10px] text-[#00aeef]">
                {analysis.matchedWinRatePct}% opp win rate
              </div>
            </div>

            <div className="rounded-lg border border-[#1e2c42] bg-[#0d1420] px-3 py-2.5">
              <div className="text-[11px] text-[#9bb0c9]">Tracked Utility</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-white">
                {analysis.filteredUtilityEvents.length}
              </div>
              <div className="font-mono text-[10px] text-[#9bb0c9]">
                {analysis.signatureSetups.length} recurring clusters
              </div>
            </div>

            <div className="rounded-lg border border-[#1e2c42] bg-[#0d1420] px-3 py-2.5">
              <div className="text-[11px] text-[#9bb0c9]">Op First-Kill %</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-[#f43f5e]">
                {analysis.operatorProfile.overallFirstKillPct}%
              </div>
              <div className="font-mono text-[10px] text-[#f59e0b]">
                {analysis.operatorProfile.opBuyRatePct}% Op buy rate
              </div>
            </div>

            <div className="rounded-lg border border-[#1e2c42] bg-[#0d1420] px-3 py-2.5">
              <div className="text-[11px] text-[#9bb0c9]">Sightline Denied</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-[#10b981]">
                {counterSim.totalCorridorOccludedPct}%
              </div>
              <div className="font-mono text-[10px] text-[#34d399]">
                {counterSim.historicalEngagementsDenied} Op duels blocked
              </div>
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
            onPlacePin={handlePlacePin}
            onRemovePin={handleRemovePin}
            onSelectAnchor={(id) => {
              setSelectedAnchorId(id);
              if (id) setActiveTab("operator");
            }}
          />

          {/* Round Clock Scrubber */}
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
        </section>

        {/* Right Pro-Analyst Inspector */}
        <AnalyticsSidebar
          activeTab={activeTab}
          analysis={analysis}
          counterSim={counterSim}
          counterPins={counterPins}
          selectedSetupId={selectedSetupId}
          selectedAnchorId={selectedAnchorId}
          onChangeTab={setActiveTab}
          onSelectSetup={handleSelectSetup}
          onSelectAnchor={setSelectedAnchorId}
          onRemovePin={handleRemovePin}
          onAutoCounter={handleAutoCounter}
          onClearPins={() => setCounterPins([])}
        />
      </main>

      {/* Compliance & Engineering Footer */}
      <footer className="no-print border-t border-[#1e2c42] bg-[#080d16] px-4 py-3 text-[11px] text-[#687f9c]">
        <div className="mx-auto flex max-w-[1600px] flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div>
            Sightline (MIT License) · Built for Cloud9 x JetBrains: Sky&apos;s The
            Limit Hackathon 2026 using JetBrains WebStorm &amp; Junie.
          </div>
          <div>
            Not endorsed by Riot Games. All 2D map blueprints are original
            vector schematics.
          </div>
        </div>
      </footer>

      {showBriefing && briefingReport && (
        <CoachBriefingModal
          report={briefingReport}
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
