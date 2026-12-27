"use client";

import {
  Crosshair,
  Flame,
  GitDiff,
  ShieldCheck,
  Target,
  Trash,
} from "@phosphor-icons/react";
import type {
  CounterPin,
  CounterSimResult,
  ScoutAnalysisResult,
  SignatureSetupCluster,
  StageHoldoutBacktestResult,
  StageRateDelta,
  StageShiftResult,
  Vec2,
} from "@/domain/types";
import {
  REPORT_THRESHOLDS,
  SMOKE_DURATION_SEC,
  clockPhrase,
  describeClock,
  estimateSmokeWindowFraction,
  formatRoundClock,
  isAfterTimer,
  selectTakeawayAnchor,
  smokeForTiming,
} from "@/domain/engines/counterStrat";
import { countNoun } from "@/domain/countNoun";
import { handleTabKeys, tabPanelProps, tabProps } from "@/components/tabs";
import { isSmokeOnPosition } from "@/domain/engines/autoCounter";
import { describeHoldoutComparison, describeHoldoutTiming } from "@/domain/engines/counterBacktest";
import { MAX_LABEL_ABILITIES } from "@/domain/engines/setupCluster";
import { casterPinnedAbilitiesIn } from "@/domain/abilityLanding";

export type SidebarTab = "utility" | "operator" | "counter" | "shift";

interface AnalyticsSidebarProps {
  activeTab: SidebarTab;
  analysis: ScoutAnalysisResult;
  counterSim: CounterSimResult;
  counterPins: CounterPin[];
  selectedSetupId: string | null;
  selectedAnchorId: string | null;
  isSelfScout: boolean;
  isRealData?: boolean;
  stageShift: StageShiftResult | null;
  counterMode?: "crossing" | "on-anchor";
  holdoutBacktest?: StageHoldoutBacktestResult | null;
  backtestPinCount?: 1 | 2;
  onChangeCounterMode?: (mode: "crossing" | "on-anchor") => void;
  onChangeBacktestPinCount?: (count: 1 | 2) => void;
  onUpdatePinDeployTime?: (pinId: string, deployTimeSec: number) => void;
  onApplyBacktestPins?: (pins: CounterPin[]) => void;
  onChangeTab: (tab: SidebarTab) => void;
  onSelectSetup: (setup: SignatureSetupCluster | null) => void;
  onViewSetupOnMap: () => void;
  onSelectAnchor: (anchorId: string | null) => void;
  onRemovePin: (pinId: string) => void;
  onAutoCounter: () => void;
  onTwoSmokePlan?: () => void;
  onClearPins: () => void;
  onSelectStage?: (eventName: string) => void;
  /** Names the map zone nearest to a point, so pins read as places instead of coordinates. */
  describePoint?: (point: Vec2) => string;
}

function renderDeltaBadge(delta: StageRateDelta) {
  if (delta.status === "low-sample") {
    return (
      <span className="rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-1.5 py-0.5 font-mono text-[11px] text-[#fbbf24]">
        Low n
      </span>
    );
  }
  if (delta.status === "notable") {
    const sign = delta.deltaPct > 0 ? "+" : "";
    return (
      <span className="whitespace-nowrap rounded border border-[#00aeef]/40 bg-[#00aeef]/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#38bdf8]">
        {sign}
        {delta.deltaPct} pts
      </span>
    );
  }
  return (
    <span
      title="Within 2 standard errors across tournament stages; treat small samples as directional"
      className="rounded border border-[#20242e] bg-[#181b22] px-1.5 py-0.5 font-mono text-[11px] text-[#9aa3b2]"
    >
      No clear shift
    </span>
  );
}

export function AnalyticsSidebar({
  activeTab,
  analysis,
  counterSim,
  counterPins,
  selectedSetupId,
  selectedAnchorId,
  isSelfScout,
  isRealData = false,
  stageShift,
  counterMode = "crossing",
  holdoutBacktest = null,
  backtestPinCount = 1,
  onChangeCounterMode,
  onChangeBacktestPinCount,
  onUpdatePinDeployTime,
  onApplyBacktestPins,
  onChangeTab,
  onSelectSetup,
  onViewSetupOnMap,
  onSelectAnchor,
  onRemovePin,
  onAutoCounter,
  onTwoSmokePlan,
  onClearPins,
  onSelectStage,
  describePoint,
}: AnalyticsSidebarProps) {
  const { signatureSetups, operatorProfile, heatmap } = analysis;
  const lowDuels = operatorProfile.totalDuels < REPORT_THRESHOLDS.lowDuels;
  const shiftCount =
    stageShift?.status === "compared" ? stageShift.orderedStages.length : 1;
  const uniqueSnipers = Array.from(
    new Set(operatorProfile.anchors.map((a) => a.primaryPlayer))
  );
  const sniperHeadingSuffix =
    uniqueSnipers.length === 1 ? ` · ${uniqueSnipers[0]}` : "";
  const anchoredDuels =
    counterSim.anchorImpacts.reduce((sum, imp) => sum + imp.duelCount, 0) ||
    operatorProfile.anchors.reduce((sum, a) => sum + a.duelCount, 0);
  const hitImpacts = counterSim.anchorImpacts.filter(
    (imp) => imp.combinedMitigationPct > 0
  );
  const unhitImpactCount = counterSim.anchorImpacts.length - hitImpacts.length;
  const selectedAnchor =
    operatorProfile.anchors.find((a) => a.id === selectedAnchorId) ?? null;
  const firstHitAnchor =
    hitImpacts.length > 0
      ? operatorProfile.anchors.find((a) => a.id === hitImpacts[0]!.anchorId) ?? null
      : null;
  const windowAnchor =
    selectedAnchor ??
    firstHitAnchor ??
    selectTakeawayAnchor(operatorProfile.anchors);
  const activeSmokePin = smokeForTiming(
    counterSim.anchorImpacts.find((imp) => imp.anchorId === windowAnchor?.id),
    counterPins
  );
  const suggestedDeploySec =
    windowAnchor && windowAnchor.medianPeekSec !== null
      ? Math.max(2, Math.round(windowAnchor.p25PeekSec ?? windowAnchor.medianPeekSec) - 3)
      : null;
  const effectiveDeploySec =
    suggestedDeploySec !== null ? (activeSmokePin?.deployTimeSec ?? suggestedDeploySec) : null;
  const isPostPlantHold = suggestedDeploySec !== null && isAfterTimer(suggestedDeploySec);
  const windowOverlap =
    windowAnchor && effectiveDeploySec !== null
      ? estimateSmokeWindowFraction(
          effectiveDeploySec,
          SMOKE_DURATION_SEC,
          windowAnchor.p25PeekSec,
          windowAnchor.medianPeekSec,
          windowAnchor.p75PeekSec
        )
      : null;
  const smokeEndSec =
    effectiveDeploySec !== null
      ? Math.min(100, effectiveDeploySec + SMOKE_DURATION_SEC)
      : 100;
  const hasPeekRange =
    typeof windowAnchor?.p25PeekSec === "number" &&
    typeof windowAnchor?.p75PeekSec === "number";
  const clampPct = (sec: number) => Math.max(0, Math.min(100, sec));
  const holdoutComparison =
    holdoutBacktest?.status === "evaluated"
      ? describeHoldoutComparison(holdoutBacktest)
      : null;
  const holdoutTiming =
    holdoutBacktest?.status === "evaluated" ? describeHoldoutTiming(holdoutBacktest) : null;
  const hasCasterPinnedSetups =
    isRealData &&
    signatureSetups.some((setup) => casterPinnedAbilitiesIn(setup.abilities).length > 0);
  const shortEventName = (name: string) =>
    name
      .replace(/^Game Changers NA - /, "GC NA ")
      .replace(/^VCT Americas - /, "VCT AM ")
      .replace(/^VALORANT Masters - /, "");

  return (
    <aside className="order-3 flex h-full flex-col lg:col-start-2 lg:row-span-2 lg:row-start-1 xl:col-start-3 xl:row-span-1 rounded-md border border-[#20242e] bg-[#111318]">
      {/* Tab Bar */}
      <div
        role="tablist"
        aria-label="Analysis"
        onKeyDown={handleTabKeys}
        className="grid grid-cols-4 border-b border-[#20242e] bg-[#0c0e13] p-1"
      >
        <button
          {...tabProps("analysis", "utility", activeTab === "utility")}
          type="button"
          onClick={() => onChangeTab("utility")}
          className={`flex items-center justify-center gap-1 rounded px-1 py-2 text-[11px] font-semibold transition ${
            activeTab === "utility"
              ? "bg-[#181b22] text-[#00aeef]"
              : "text-[#9aa3b2] hover:text-[#edf1f7]"
          }`}
        >
          <Flame size={13} weight="bold" />
          <span>Setups</span>
          <span className="text-[11px] text-[#828b9c]">
            {analysis.suppressed ? "-" : signatureSetups.length}
          </span>
        </button>

        <button
          {...tabProps("analysis", "operator", activeTab === "operator")}
          type="button"
          onClick={() => onChangeTab("operator")}
          className={`flex items-center justify-center gap-1 rounded px-1 py-2 text-[11px] font-semibold transition ${
            activeTab === "operator"
              ? "bg-[#181b22] text-[#00aeef]"
              : "text-[#9aa3b2] hover:text-[#edf1f7]"
          }`}
        >
          <Crosshair size={13} weight="bold" />
          <span>Operator</span>
          <span className="text-[11px] text-[#828b9c]">
            {analysis.suppressed ? "-" : operatorProfile.anchors.length}
          </span>
        </button>

        <button
          {...tabProps("analysis", "counter", activeTab === "counter")}
          type="button"
          onClick={() => onChangeTab("counter")}
          className={`flex items-center justify-center gap-1 rounded px-1 py-2 text-[11px] font-semibold transition ${
            activeTab === "counter"
              ? "bg-[#181b22] text-[#00aeef]"
              : "text-[#9aa3b2] hover:text-[#edf1f7]"
          }`}
        >
          <ShieldCheck size={13} weight="bold" />
          <span>Counter</span>
          <span className="text-[11px] text-[#828b9c]">
            {counterPins.length}
          </span>
        </button>

        <button
          {...tabProps("analysis", "shift", activeTab === "shift")}
          type="button"
          onClick={() => onChangeTab("shift")}
          title="Stage-to-stage habit stability across tournament events"
          className={`flex items-center justify-center gap-1 rounded px-1 py-2 text-[11px] font-semibold transition ${
            activeTab === "shift"
              ? "bg-[#181b22] text-[#00aeef]"
              : "text-[#9aa3b2] hover:text-[#edf1f7]"
          }`}
        >
          <GitDiff size={13} weight="bold" />
          <span>Shift</span>
          <span className="text-[11px] text-[#828b9c]">
            {shiftCount}
          </span>
        </button>
      </div>

      {/* Tab Body */}
      <div {...tabPanelProps("analysis", activeTab)} className="flex-1 space-y-4 overflow-y-auto p-4">
        {activeTab === "utility" && (
          <>
            <div className="flex items-center justify-between">
              <h2
                className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]"
                title="Abilities that land close together at about the same time, grouped with spatio-temporal DBSCAN clustering. A round counts when at least one of them was used."
              >
                Repeated Setups
              </h2>
              <span className="font-mono text-[11px] text-[#828b9c]">
                {analysis.suppressed ? "not published" : countNoun(heatmap.sampleCount, "cast")}
              </span>
            </div>

            {signatureSetups.length === 0 ? (
              <div className="rounded border border-dashed border-[#2d3342] bg-[#0c0e13] p-4 text-xs text-[#9aa3b2]">
                {analysis.suppressed
                  ? "Setups are not published for this slice."
                  : "No multi-round utility setups match this filter slice. Broaden the economy tier, agent filter, or round clock to detect repeating setups."}
              </div>
            ) : (
              <div className="space-y-2.5">
                {signatureSetups.map((setup) => {
                  const isSelected = selectedSetupId === setup.id;
                  const labelIsShortened = setup.abilities.length > MAX_LABEL_ABILITIES;
                  return (
                    <div key={setup.id}>
                      <button
                        type="button"
                        data-testid="setup-card"
                        aria-pressed={isSelected}
                        onClick={() => onSelectSetup(isSelected ? null : setup)}
                        className={`w-full rounded-md border p-3 text-left transition ${
                          isSelected
                            ? "border-[#00aeef] bg-[#00aeef]/10"
                            : "border-[#20242e] bg-[#0c0e13] hover:border-[#2d3342]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-sm font-semibold text-[#edf1f7]">
                            {setup.label}
                          </div>
                          <span className="shrink-0 font-mono text-sm font-semibold text-[#edf1f7]">
                            {setup.frequencyPct}%
                          </span>
                        </div>

                        <div
                          className="mt-1 text-[11px] text-[#9aa3b2]"
                          title={`Median cast ${setup.medianTimestampSec}s into the round`}
                        >
                          {setup.abilities.length > 1 ? "at least one of these in " : ""}
                          {setup.roundCount} of {countNoun(analysis.matchedRounds, "round")} ·{" "}
                          {clockPhrase("around", setup.medianTimestampSec)} · {setup.winRatePct}%{" "}
                          {isSelfScout ? "team" : "opponent"} wins
                        </div>

                        {labelIsShortened && (
                          <div className="mt-1 text-[11px] text-[#828b9c]">
                            {setup.abilities.join(", ")}
                          </div>
                        )}
                      </button>
                      {isSelected && (
                        <button
                          type="button"
                          data-testid="view-setup-on-map"
                          onClick={onViewSetupOnMap}
                          className="mt-1 flex min-h-10 w-full items-center justify-center rounded border border-[#2d3342] bg-[#111318] px-3 text-xs font-medium text-[#d0d6e0] transition hover:border-[#00aeef] hover:text-[#edf1f7] lg:hidden"
                        >
                          View on map
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {hasCasterPinnedSetups && (
              <p className="text-[11px] leading-relaxed text-[#828b9c]">
                Placed abilities such as Dark Cover or Spycam are located where the caster
                stood. GRID does not publish landing points.
              </p>
            )}

            {/* Density Hotspot Peaks */}
            <div className="border-t border-[#20242e] pt-3">
              <div className="mb-1 flex items-baseline justify-between gap-2">
                <h3
                  className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]"
                  title="Computed with 2D Gaussian Kernel Density Estimation (KDE)"
                >
                  Top Utility Zones
                </h3>
                <span className="text-[11px] text-[#828b9c]">ranked by density</span>
              </div>
              {heatmap.hotspots.length === 0 ? (
                <p className="text-xs text-[#828b9c]">
                  {analysis.suppressed || (analysis.snapshot && !heatmap.values.some((v) => v > 0))
                    ? "Heatmap not published: too few casts in this slice."
                    : "No density peaks in current slice."}
                </p>
              ) : (
                <div className="divide-y divide-[#1c202a]">
                  {heatmap.hotspots.map((spot, idx) => (
                    <div
                      key={`${spot.nearestCallout}-${idx}`}
                      className="flex items-center justify-between py-1.5 text-xs"
                    >
                      <span className="font-medium text-[#edf1f7]">
                        #{idx + 1} {spot.nearestCallout}
                      </span>
                      <span className="text-[11px] text-[#9aa3b2]">
                        {spot.eventCount} casts · {(spot.intensity * 100).toFixed(0)}% of peak
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === "operator" && (
          <>
            {analysis.suppressed ? null : (
              <>
                {/* Sniper Summary Metrics */}
                <dl className="grid grid-cols-2 gap-x-3 gap-y-3">
                  {[
                    {
                      label: "Op in hand",
                      value: operatorProfile.totalRounds > 0 ? `${operatorProfile.opBuyRatePct}%` : "-",
                      sample: `${operatorProfile.opBuyRounds} of ${countNoun(operatorProfile.totalRounds, "round")}`,
                      hint: "Rounds that start with an Operator in hand, including ones saved from the previous round.",
                    },
                    {
                      label: "Op Duel Win %",
                      value: lowDuels ? "-" : `${operatorProfile.overallFirstKillPct}%`,
                      sample: `${countNoun(operatorProfile.totalDuels, "duel")}${lowDuels ? " (low n)" : ""}`,
                      hint: "Kills divided by all duels involving a player who started the round with an Operator.",
                    },
                    {
                      label: "Repositions after contact",
                      value: lowDuels ? "-" : `${operatorProfile.repositionRatePct}%`,
                      sample: `${countNoun(operatorProfile.totalDuels, "duel")}${lowDuels ? " (low n)" : ""}`,
                      hint: "Share of duels after which the Operator moved to another position.",
                    },
                    {
                      label: "Position concentration",
                      value: lowDuels ? "-" : `${operatorProfile.predictabilityIndex}/100`,
                      sample: "100 = always the same zone",
                      hint: "How unevenly duels are spread over zones (1 minus normalized entropy). 0 = spread evenly.",
                    },
                  ].map((metric) => (
                    <div key={metric.label} title={metric.hint}>
                      <dt className="text-[11px] text-[#9aa3b2]">{metric.label}</dt>
                      <dd>
                        <div className="mt-0.5 font-mono text-lg font-bold text-[#edf1f7]">
                          {metric.value}
                        </div>
                        <div className="text-[11px] text-[#828b9c]">{metric.sample}</div>
                      </dd>
                    </div>
                  ))}
                </dl>

                {/* Economy Buy-Trigger Curve */}
                <div className="border-t border-[#20242e] pt-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                      Op rate by team credits
                    </h3>
                    <span className="text-[11px] text-[#d0d6e0]">
                      {operatorProfile.buyTriggerLabel}
                    </span>
                  </div>

                  <div className="mt-3 space-y-2">
                    {operatorProfile.economyCurve.map((bucket) => (
                      <div key={bucket.label} className="space-y-1">
                        <div className="flex justify-between font-mono text-[11px]">
                          <span className="text-[#d0d6e0]">{bucket.label} cr</span>
                          <span className="text-[#9aa3b2]">
                            {bucket.buyRatePct}% ({bucket.opRounds}/{bucket.totalRounds})
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded bg-[#1c202a]">
                          <div
                            style={{ width: `${Math.min(100, bucket.buyRatePct)}%` }}
                            className="h-full bg-[#3e8dc7]"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* Operator Positions */}
            <div className={`space-y-2 ${analysis.suppressed ? "" : "border-t border-[#20242e] pt-4"}`}>
              <h3
                className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]"
                title="Computed using wall-occluded raycast visibility cones"
              >
                Operator Positions{sniperHeadingSuffix}
              </h3>
              {operatorProfile.anchors.length === 0 ? (
                <div className="rounded border border-dashed border-[#2d3342] bg-[#0c0e13] p-3 text-xs text-[#9aa3b2]">
                  {analysis.suppressed
                    ? "Operator positions are not published for this slice."
                    : "No Operator duels found under the active filters."}
                </div>
              ) : (
                operatorProfile.anchors.map((anchor) => {
                  const isSelected = selectedAnchorId === anchor.id;
                  return (
                    <button
                      key={anchor.id}
                      type="button"
                      data-testid="anchor-card"
                      aria-pressed={isSelected}
                      onClick={() =>
                        onSelectAnchor(isSelected ? null : anchor.id)
                      }
                      className={`w-full rounded-md border p-3 text-left transition ${
                        isSelected
                          ? "border-[#00aeef] bg-[#00aeef]/10"
                          : "border-[#20242e] bg-[#0c0e13] hover:border-[#2d3342]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#edf1f7]">
                          {anchor.zone}
                        </span>
                        <span
                          className="font-mono text-sm font-semibold text-[#edf1f7]"
                          title="Operator duels won out of all duels at this position. Positions are ranked by duel volume first, then win and first-contact rate."
                        >
                          {Math.round((anchor.firstKillWinPct / 100) * anchor.duelCount)}/
                          {anchor.duelCount}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-[#9aa3b2]">
                        {anchor.primaryPlayer} ({anchor.agents.join("/")}) · won{" "}
                        {anchor.firstKillWinPct}% of duels
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#828b9c]">
                        {anchor.medianPeekSec !== null
                          ? `Median peek ${describeClock(anchor.medianPeekSec)} · `
                          : ""}
                        repositions {anchor.repositionRatePct}%
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </>
        )}

        {activeTab === "counter" && (
          <>
            <div className="space-y-2">
              {isSelfScout ? (
                <p className="text-xs leading-relaxed text-[#9aa3b2]">
                  How an opponent could smoke {analysis.seriesMeta.teamName}&apos;s own
                  Operator positions.
                </p>
              ) : null}
              {onChangeCounterMode && (
                <div className="grid grid-cols-2 gap-1 rounded border border-[#20242e] bg-[#0c0e13] p-0.5 text-xs">
                  {(
                    [
                      {
                        id: "crossing",
                        label: "Block the line",
                        hint: "Smoke lands across the duel lines, in front of the Operator",
                      },
                      {
                        id: "on-anchor",
                        label: "Smoke the position",
                        hint: "Smoke lands on the Operator position itself",
                      },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      data-testid={`counter-mode-${option.id}`}
                      title={option.hint}
                      aria-pressed={counterMode === option.id}
                      onClick={() => onChangeCounterMode(option.id)}
                      className={`rounded py-1 font-medium transition ${
                        counterMode === option.id
                          ? "bg-[#181b22] text-[#00aeef]"
                          : "text-[#9aa3b2] hover:text-[#edf1f7]"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={onAutoCounter}
                  aria-label="Auto-Counter Top Op"
                  disabled={operatorProfile.anchors.length === 0}
                  className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded border border-[#10b981]/45 bg-[#10b981]/10 px-2.5 py-2 text-xs font-semibold text-[#34d399] transition hover:bg-[#10b981]/20 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Target size={14} weight="bold" />
                  <span>Auto-Counter</span>
                </button>
                {onTwoSmokePlan && (
                  <button
                    type="button"
                    data-testid="two-smoke-plan-btn"
                    onClick={onTwoSmokePlan}
                    disabled={operatorProfile.anchors.length < 2}
                    className="whitespace-nowrap rounded border border-[#2d3342] bg-[#0c0e13] px-2.5 py-2 text-xs font-medium text-[#d0d6e0] transition hover:border-[#00aeef] hover:text-[#edf1f7] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    2-Smoke Plan
                  </button>
                )}
                {counterPins.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearPins}
                    className="whitespace-nowrap rounded border border-[#2d3342] bg-[#0c0e13] px-2.5 py-2 text-xs text-[#9aa3b2] transition hover:border-[#f43f5e] hover:text-[#fb7185]"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* What the current pins achieve */}
            <section className="space-y-3 border-t border-[#20242e] pt-4">
              {counterPins.length === 0 || analysis.suppressed ? (
                <p className="text-xs leading-relaxed text-[#9aa3b2]">
                  {analysis.suppressed
                    ? "Operator positions are not published for this slice."
                    : operatorProfile.anchors.length === 0
                    ? "No Operator positions in this slice. Pick a broader economy tier or the other side."
                    : "No smoke placed yet. Use Auto-Counter, or pick a counter tool and click the map."}
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="text-[11px] text-[#9aa3b2]">Op Corridors Smoked</div>
                      <div className="font-mono text-xl font-bold text-[#10b981]">
                        {counterSim.totalCorridorOccludedPct}%
                      </div>
                      <div className="text-[11px] text-[#828b9c]">
                        weighted by {countNoun(anchoredDuels, "duel")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#9aa3b2]">Duel lines cut</div>
                      <div className="font-mono text-xl font-bold text-[#edf1f7]">
                        {counterSim.duelRaysEvaluatedTotal > 0
                          ? `${counterSim.duelRaysHitTotal}/${counterSim.duelRaysEvaluatedTotal}`
                          : "-"}
                      </div>
                      <div className="text-[11px] text-[#828b9c]">
                        {counterSim.duelRaysEvaluatedTotal > 0
                          ? "angles with 3+ duels"
                          : "no angle has 3+ duels"}
                      </div>
                    </div>
                  </div>

                  {counterPins.some((pin) => isSmokeOnPosition(pin, operatorProfile.anchors)) && (
                    <p className="text-xs leading-relaxed text-[#d0d6e0]" data-testid="position-smoke-note">
                      {counterMode === "on-anchor"
                        ? "A smoke sits on an Operator position, not across its line."
                        : "A smoke sits on an Operator position. Auto-Counter does this when no smoke in front of it covers the aim corridor."}
                    </p>
                  )}

                  {hitImpacts.length === 0 ? (
                    <p className="text-xs leading-relaxed text-[#d0d6e0]">
                      {counterSim.tacticalVerdict}
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {hitImpacts.map((imp) => {
                        const parts = [
                          { label: "smoke", pct: imp.smokeOccludedPct },
                          { label: "flash", pct: imp.flashDisruptionPct },
                          { label: "recon", pct: imp.reconCoveragePct },
                        ].filter((part) => part.pct > 0);
                        return (
                          <div key={imp.anchorId}>
                            <div className="flex items-baseline justify-between gap-2 text-xs">
                              <span className="font-semibold text-[#edf1f7]">
                                {imp.zone} ({imp.player})
                              </span>
                              <span className="font-mono text-[#edf1f7]">
                                {imp.combinedMitigationPct}%
                              </span>
                            </div>
                            <div className="mt-1 h-1 w-full overflow-hidden rounded-sm bg-[#1c202a]">
                              <div
                                style={{ width: `${Math.min(100, imp.combinedMitigationPct)}%` }}
                                className="h-full bg-[#10b981]"
                              />
                            </div>
                            <div className="mt-1 text-[11px] text-[#828b9c]">
                              {countNoun(imp.duelCount, "duel")}
                              {parts.length > 1
                                ? ` · ${parts.map((part) => `${part.label} ${part.pct}%`).join(", ")}`
                                : ""}
                              {imp.recommendedDeploySec !== null
                                ? ` · deploy ${isAfterTimer(imp.recommendedDeploySec) ? "post-plant" : `by ${formatRoundClock(imp.recommendedDeploySec)}`}`
                                : ""}
                            </div>
                          </div>
                        );
                      })}
                      <p className="text-[11px] text-[#828b9c]">
                        Combined denial per position, capped at 94%.
                        {unhitImpactCount > 0
                          ? ` ${unhitImpactCount} other position${unhitImpactCount === 1 ? "" : "s"} not covered.`
                          : ""}
                      </p>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* Smoke timing against when the Operator actually peeks */}
            {windowAnchor &&
              windowAnchor.medianPeekSec !== null &&
              effectiveDeploySec !== null && (
                <section
                  data-testid="smoke-window-bar"
                  className="space-y-2 border-t border-[#20242e] pt-4"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                      Smoke timing
                    </h3>
                    <span className="text-[11px] text-[#d0d6e0]">{windowAnchor.zone}</span>
                  </div>

                  {isPostPlantHold ? (
                    <p className="text-xs leading-relaxed text-[#d0d6e0]" data-testid="post-plant-note">
                      The median Operator peek here is post-plant, after the round timer, so there
                      is no time on the clock to suggest ({countNoun(windowAnchor.duelCount, "duel")}).
                    </p>
                  ) : (
                    <>
                      <div className="relative h-6 w-full overflow-hidden rounded-sm bg-[#181b22]">
                        {hasPeekRange && (
                          <div
                            style={{
                              left: `${clampPct(windowAnchor.p25PeekSec!)}%`,
                              width: `${Math.max(
                                2,
                                clampPct(windowAnchor.p75PeekSec!) - clampPct(windowAnchor.p25PeekSec!)
                              )}%`,
                            }}
                            className="absolute inset-y-1.5 rounded-sm bg-[#f43f5e]/35"
                          />
                        )}
                        <div
                          style={{
                            left: `${clampPct(effectiveDeploySec)}%`,
                            width: `${Math.max(2, clampPct(smokeEndSec) - clampPct(effectiveDeploySec))}%`,
                          }}
                          className="absolute inset-y-0 border-x border-[#10b981] bg-[#10b981]/25"
                        />
                        <div
                          style={{ left: `${clampPct(windowAnchor.medianPeekSec)}%` }}
                          className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[#f43f5e]"
                        />
                      </div>

                      <div className="flex justify-between font-mono text-[11px] text-[#828b9c]">
                        {[0, 25, 50, 75, 100].map((sec) => (
                          <span key={sec}>{formatRoundClock(sec)}</span>
                        ))}
                      </div>

                      <dl className="space-y-1 text-[11px] text-[#9aa3b2]">
                        <div className="flex items-center justify-between gap-2">
                          <dt className="flex items-center gap-1.5">
                            <span className="h-2 w-3 border-x border-[#10b981] bg-[#10b981]/25" />
                            {activeSmokePin ? "Smoke up" : "Smoke up (suggested)"}
                          </dt>
                          <dd className="font-mono text-[#d0d6e0]">
                            {isAfterTimer(effectiveDeploySec)
                              ? "post-plant"
                              : `${formatRoundClock(effectiveDeploySec)} to ${formatRoundClock(smokeEndSec)}`}
                          </dd>
                        </div>
                        {hasPeekRange && (
                          <div className="flex items-center justify-between gap-2">
                            <dt className="flex items-center gap-1.5">
                              <span className="h-2 w-3 rounded-sm bg-[#f43f5e]/35" />
                              Middle half of Op peeks
                            </dt>
                            <dd className="font-mono text-[#d0d6e0]">
                              {describeClock(windowAnchor.p25PeekSec!)} to{" "}
                              {describeClock(windowAnchor.p75PeekSec!)}
                            </dd>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2">
                          <dt className="flex items-center gap-1.5">
                            <span className="mx-[5px] h-2.5 w-0.5 bg-[#f43f5e]" />
                            Median Op peek
                          </dt>
                          <dd className="font-mono text-[#d0d6e0]">
                            {describeClock(windowAnchor.medianPeekSec)}
                          </dd>
                        </div>
                      </dl>

                      <p className="text-xs text-[#d0d6e0]">
                        {windowOverlap !== null
                          ? `Timing only: an estimated ${Math.round(windowOverlap * 100)}% of peeks (${countNoun(windowAnchor.duelCount, "duel")}) come while the ${SMOKE_DURATION_SEC}s smoke is up.`
                          : `Too few duels (${windowAnchor.duelCount}) to estimate how many peeks the smoke covers.`}
                      </p>
                    </>
                  )}

                  {activeSmokePin && onUpdatePinDeployTime && (
                    <div className="space-y-1">
                      <label
                        htmlFor="smoke-deploy-slider"
                        className="flex items-center justify-between text-[11px] text-[#9aa3b2]"
                      >
                        <span>Deploy at</span>
                        <span className="font-mono text-[#edf1f7]">
                          {describeClock(activeSmokePin.deployTimeSec)}
                        </span>
                      </label>
                      <input
                        id="smoke-deploy-slider"
                        type="range"
                        min={2}
                        max={100}
                        step={1}
                        value={Math.max(2, Math.min(100, activeSmokePin.deployTimeSec))}
                        aria-valuetext={
                          isAfterTimer(activeSmokePin.deployTimeSec)
                            ? "post-plant"
                            : `${formatRoundClock(activeSmokePin.deployTimeSec)} on the round clock`
                        }
                        onChange={(e) =>
                          onUpdatePinDeployTime(activeSmokePin.id, Number(e.target.value))
                        }
                        className="w-full cursor-pointer accent-[#10b981]"
                      />
                    </div>
                  )}
                </section>
              )}

            {/* Stage holdout: does a smoke planned on earlier stages still work later? */}
            <section
              data-testid="holdout-backtest-card"
              className="space-y-3 border-t border-[#20242e] pt-4"
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                    Stage Holdout Backtest
                  </h3>
                  {onChangeBacktestPinCount && (
                    <div className="flex rounded border border-[#20242e] bg-[#0c0e13] p-0.5 text-[11px]">
                      {([1, 2] as const).map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          data-testid={`backtest-pin-${cnt}`}
                          aria-pressed={backtestPinCount === cnt}
                          onClick={() => onChangeBacktestPinCount(cnt)}
                          className={`rounded px-1.5 py-0.5 transition ${
                            backtestPinCount === cnt
                              ? "bg-[#181b22] text-[#00aeef]"
                              : "text-[#9aa3b2] hover:text-[#edf1f7]"
                          }`}
                        >
                          {cnt === 1 ? "1 smoke" : "2 smokes"}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <p className="text-[11px] leading-relaxed text-[#828b9c]">
                  Smokes planned on earlier stages, tested on a later one.
                </p>
              </div>

              {!holdoutBacktest || holdoutBacktest.status === "insufficient-data" ? (
                <p className="text-xs leading-relaxed text-[#9aa3b2]">
                  {holdoutBacktest?.reason ?? "Requires at least two chronological stages."}
                </p>
              ) : (
                <>
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#20242e] text-[11px] text-[#828b9c]">
                        <th className="py-1 font-medium">Smoke chosen by</th>
                        <th className="py-1 text-right font-medium">Corridors</th>
                        <th className="py-1 text-right font-medium">Lines cut</th>
                      </tr>
                    </thead>
                    <tbody className="text-[#d0d6e0]">
                      <tr className="border-b border-[#1c202a]">
                        <td className="py-1.5">Optimizer (earlier stages)</td>
                        <td className="py-1.5 text-right font-mono">
                          {holdoutBacktest.optimizedCorridorOccludedPct}%
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          {holdoutBacktest.holdoutRaysHit}/{holdoutBacktest.holdoutRaysTotal}
                        </td>
                      </tr>
                      <tr>
                        <td className="py-1.5">Midpoint baseline</td>
                        <td className="py-1.5 text-right font-mono">
                          {holdoutBacktest.baselineCorridorOccludedPct}%
                        </td>
                        <td className="py-1.5 text-right font-mono">
                          {holdoutBacktest.baselineRaysHit}/{holdoutBacktest.holdoutRaysTotal}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  <p
                    data-testid="holdout-verdict"
                    className={`text-xs font-semibold ${
                      holdoutComparison?.tone === "better"
                        ? "text-[#34d399]"
                        : holdoutComparison?.tone === "worse"
                          ? "text-[#fb7185]"
                          : "text-[#edf1f7]"
                    }`}
                  >
                    {holdoutComparison?.text}
                  </p>

                  <p className="text-[11px] leading-relaxed text-[#828b9c]">
                    Planned on {holdoutBacktest.trainEvents.length} stage
                    {holdoutBacktest.trainEvents.length === 1 ? "" : "s"} (
                    {countNoun(holdoutBacktest.trainDuels, "duel")}), tested on{" "}
                    {shortEventName(holdoutBacktest.holdoutEvent)} (
                    {countNoun(holdoutBacktest.holdoutDuels, "duel")}).
                    {holdoutTiming ? ` ${holdoutTiming}` : ""}
                    {holdoutBacktest.skippedLaterEvents &&
                    holdoutBacktest.skippedLaterEvents.length > 0
                      ? ` Skipped, under 5 published duels: ${holdoutBacktest.skippedLaterEvents
                          .map(shortEventName)
                          .join(", ")}.`
                      : ""}
                  </p>

                  {holdoutBacktest.optimizedCorridorOccludedPct === 0 &&
                    holdoutBacktest.baselineCorridorOccludedPct === 0 && (
                      <p className="text-[11px] leading-relaxed text-[#fbbf24]">
                        Neither plan covers an average aim corridor in the later stage. Compare
                        the stages in the Shift tab.
                      </p>
                    )}

                  {onApplyBacktestPins && (
                    <button
                      type="button"
                      data-testid="load-train-pins-btn"
                      onClick={() => onApplyBacktestPins(holdoutBacktest.optimizedPins)}
                      className="w-full rounded border border-[#2d3342] bg-[#0c0e13] px-2.5 py-1.5 text-xs font-medium text-[#d0d6e0] transition hover:border-[#00aeef] hover:text-[#edf1f7]"
                    >
                      {holdoutBacktest.optimizedPins.length === 1
                        ? "Show this smoke on the map"
                        : "Show these smokes on the map"}
                    </button>
                  )}
                </>
              )}
            </section>

            {/* Placed pins */}
            {counterPins.length > 0 && (
              <section className="border-t border-[#20242e] pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                  Placed pins ({counterPins.length})
                </h3>
                <ul className="mt-1 divide-y divide-[#1c202a]">
                  {counterPins.map((pin) => (
                    <li key={pin.id} className="flex items-center justify-between py-1 text-xs">
                      <span className="text-[#d0d6e0]">
                        <span className="font-semibold capitalize text-[#edf1f7]">{pin.kind}</span>
                        {describePoint ? ` near ${describePoint(pin)}` : ""}
                        {isAfterTimer(pin.deployTimeSec) ? ", " : " at "}
                        <span className="font-mono">{describeClock(pin.deployTimeSec)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemovePin(pin.id)}
                        aria-label={`Remove ${pin.kind} pin`}
                        className="rounded p-1.5 text-[#9aa3b2] transition hover:bg-[#f43f5e]/15 hover:text-[#fb7185]"
                      >
                        <Trash size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {activeTab === "shift" && (
          <div className="space-y-3" data-testid="stage-shift-panel">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                Stage Stability
              </h2>
              <span className="text-[11px] text-[#828b9c]">
                {analysis.seriesMeta.mapId.toUpperCase()}
              </span>
            </div>

            {!stageShift || stageShift.status === "single-stage" ? (
              <div className="rounded border border-dashed border-[#2d3342] bg-[#0c0e13] p-3 text-xs leading-relaxed text-[#9aa3b2]">
                <p className="font-semibold text-[#edf1f7]">Single-stage profile</p>
                <p className="mt-1">
                  {stageShift?.reason ??
                    "At least two qualifying tournament stages are required to compare evolution across events."}
                </p>
              </div>
            ) : (
              <>
                <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5 text-[11px]">
                  <div className="font-mono text-[11px] uppercase tracking-wider text-[#828b9c]">
                    Stages, oldest first
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {stageShift.orderedStages.map((st, idx) => {
                      const isFrom = st.name === stageShift.fromEvent;
                      const isTo = st.name === stageShift.toEvent;
                      return (
                        <button
                          key={st.name}
                          type="button"
                          aria-pressed={isTo}
                          onClick={() => onSelectStage?.(st.name)}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] transition ${
                            isTo
                              ? "border-[#00aeef] bg-[#00aeef]/14 text-[#edf1f7]"
                              : isFrom
                                ? "border-[#828b9c] bg-[#181b22] text-[#edf1f7]"
                                : "border-[#20242e] bg-[#111318] text-[#9aa3b2] hover:text-[#edf1f7]"
                          }`}
                        >
                          {idx + 1}. {st.name} ({st.rounds} rds)
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-2 font-mono text-[11px] text-[#9aa3b2]">
                    <span className="uppercase text-[#828b9c]">
                      {stageShift.side === "all" ? "Both sides" : `${stageShift.side} side`}:
                    </span>{" "}
                    <span className="text-[#d0d6e0]">
                      {stageShift.fromRounds} of{" "}
                      {stageShift.orderedStages.find((s) => s.name === stageShift.fromEvent)
                        ?.rounds ?? stageShift.fromRounds}{" "}
                      rds
                    </span>{" "}
                    <span className="whitespace-nowrap">→</span>{" "}
                    <span className="text-[#d0d6e0]">
                      {stageShift.toRounds} of{" "}
                      {stageShift.orderedStages.find((s) => s.name === stageShift.toEvent)
                        ?.rounds ?? stageShift.toRounds}{" "}
                      rds
                    </span>
                  </div>
                </div>

                {stageShift.unavailableEvent && (
                  <p
                    role="status"
                    data-testid="shift-stage-unavailable"
                    className="rounded border border-[#f59e0b]/40 bg-[#f59e0b]/5 px-2.5 py-2 text-xs leading-relaxed text-[#fbbf24]"
                  >
                    {stageShift.unavailableEvent} has no published numbers for this side. Comparing{" "}
                    {stageShift.fromEvent} with {stageShift.toEvent} instead.
                  </p>
                )}

                {/* Recurring Setups First (High-Confidence Anti-Strat Targets) */}
                <div className="space-y-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                    Persistent Anti-Strat Targets ({stageShift.persistentSetups.length})
                  </h3>
                  {stageShift.persistentSetups.length === 0 ? (
                    <p className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5 text-xs text-[#9aa3b2]">
                      No utility setup matched across both stages.
                    </p>
                  ) : (
                    stageShift.persistentSetups.slice(0, 4).map((item, idx) => {
                      const deltaPp = Number((item.toFrequencyPct - item.fromFrequencyPct).toFixed(1));
                      const arrow = deltaPp > 0 ? "+" : "";
                      return (
                        <div
                          key={`${item.label}-${idx}`}
                          className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#edf1f7]">{item.label}</span>
                          </div>
                          {[
                            { event: stageShift.fromEvent, extra: item.fromOnlyAbilities },
                            { event: stageShift.toEvent, extra: item.toOnlyAbilities },
                          ].map(({ event, extra }) =>
                            extra.length > 0 ? (
                              <p key={event} className="mt-0.5 text-[11px] text-[#9aa3b2]">
                                The {event} count also includes {extra.join(", ")}.
                              </p>
                            ) : null
                          )}
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#9aa3b2]">
                            <span>
                              {item.fromRoundCount}/{stageShift.fromRounds} rds →{" "}
                              {item.toRoundCount}/{stageShift.toRounds} rds
                            </span>
                            <span className="text-[#edf1f7]">
                              {item.fromFrequencyPct}% → {item.toFrequencyPct}% ({arrow}{deltaPp} pp)
                            </span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Compact 3-Row Gated Metric Comparison Table */}
                <div className="overflow-hidden rounded border border-[#20242e] bg-[#0c0e13]">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-[#20242e] bg-[#111318] text-[11px] text-[#828b9c]">
                        <th className="px-2.5 py-1.5 font-medium">Metric</th>
                        <th className="px-2 py-1.5 font-medium">Shift</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1c202a]">
                      {[
                        { label: "Win Rate", data: stageShift.winRate, unit: " rds" },
                        { label: "Op in hand", data: stageShift.opBuyRate, unit: " rds" },
                        { label: "Op Win %", data: stageShift.opFirstKillRate, unit: " duels" },
                      ].map((row) => (
                        <tr key={row.label}>
                          <td className="px-2.5 py-1.5 font-medium text-[#d0d6e0]">
                            {row.label}
                          </td>
                          <td className="px-2 py-1.5 font-mono text-[11px] text-[#edf1f7]">
                            <div>
                              {row.data.fromTotal === 0 || row.data.toTotal === 0
                                ? "-"
                                : `${row.data.fromPct}% → ${row.data.toPct}%`}
                            </div>
                            <div className="text-[11px] text-[#828b9c]">
                              {row.data.fromCount}/{row.data.fromTotal} → {row.data.toCount}/{row.data.toTotal}
                              {row.unit}
                            </div>
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            {renderDeltaBadge(row.data)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-[#828b9c]">
                  Stage numbers cover all economies. Rounds cluster by map, so treat borderline stage
                  deltas as directional.
                </p>

                {/* New vs Below-Threshold Setups */}
                {(stageShift.newSetups.length > 0 || stageShift.absentSetups.length > 0) && (
                  <div className="grid grid-cols-1 gap-2 border-t border-[#20242e] pt-3">
                    {stageShift.newSetups.length > 0 && (
                      <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
                        <div className="text-[11px] font-semibold text-[#d0d6e0]">
                          Newly among the top setups in {stageShift.toEvent} ({stageShift.newSetups.length})
                        </div>
                        <ul className="mt-1.5 space-y-1 text-[11px]">
                          {stageShift.newSetups.slice(0, 3).map((s) => (
                            <li key={s.label} className="flex items-baseline justify-between gap-2">
                              <span className="font-medium text-[#edf1f7]">{s.label}</span>
                              <span className="shrink-0 font-mono text-[11px] text-[#9aa3b2]">
                                {s.roundCount} rds ({s.frequencyPct}%)
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {stageShift.absentSetups.length > 0 && (
                      <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
                        <div className="text-[11px] font-semibold text-[#d0d6e0]">
                          Not among the top setups in {stageShift.toEvent} ({stageShift.absentSetups.length})
                        </div>
                        <ul className="mt-1 space-y-1 text-[11px] text-[#9aa3b2]">
                          {stageShift.absentSetups.slice(0, 3).map((s) => (
                            <li key={s.label}>
                              {s.label} ({s.roundCount} rds in prior stage)
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                {/* Operator Anchor Changes */}
                {stageShift.anchorChanges.length > 0 && (
                  <div className="space-y-1.5 border-t border-[#20242e] pt-3">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                      Sniper Role Continuity
                    </h3>
                    {stageShift.anchorChanges.slice(0, 4).map((anc, idx) => (
                      <div
                        key={`${anc.zone}-${idx}`}
                        className="flex items-center justify-between rounded border border-[#20242e] bg-[#0c0e13] px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="font-medium text-[#edf1f7]">{anc.zone}</span>
                        <span className="font-mono text-[11px] text-[#9aa3b2]">
                          {anc.status === "player-changed"
                            ? `${anc.fromPlayer} → ${anc.toPlayer}`
                            : anc.status === "retained"
                              ? `${anc.toPlayer} (${anc.fromDuelCount} → ${countNoun(anc.toDuelCount ?? 0, "duel")})`
                              : anc.status === "new"
                                ? `New: ${anc.toPlayer} (${countNoun(anc.toDuelCount ?? 0, "duel")})`
                                : `No matching position now (was ${anc.fromPlayer})`}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
