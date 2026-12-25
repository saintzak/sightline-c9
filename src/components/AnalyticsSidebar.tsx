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
} from "@/domain/types";
import {
  REPORT_THRESHOLDS,
  SMOKE_DURATION_SEC,
  estimateSmokeWindowFraction,
  formatRoundClock,
  selectTakeawayAnchor,
} from "@/domain/engines/counterStrat";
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
  onSelectAnchor: (anchorId: string | null) => void;
  onRemovePin: (pinId: string) => void;
  onAutoCounter: () => void;
  onTwoSmokePlan?: () => void;
  onClearPins: () => void;
  onSelectStage?: (eventName: string) => void;
}

function renderDeltaBadge(delta: StageRateDelta) {
  if (delta.status === "low-sample") {
    return (
      <span className="rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#fbbf24]">
        Low n
      </span>
    );
  }
  if (delta.status === "notable") {
    const sign = delta.deltaPct > 0 ? "+" : "";
    return (
      <span className="rounded border border-[#00aeef]/40 bg-[#00aeef]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#38bdf8]">
        Notable {sign}
        {delta.deltaPct} pts
      </span>
    );
  }
  return (
    <span
      title="Within 2 standard errors across tournament stages; treat small samples as directional"
      className="rounded border border-[#20242e] bg-[#181b22] px-1.5 py-0.5 font-mono text-[10px] text-[#9aa3b2]"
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
  onSelectAnchor,
  onRemovePin,
  onAutoCounter,
  onTwoSmokePlan,
  onClearPins,
  onSelectStage,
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
  const activeSmokePin = counterPins.find((pin) => pin.kind === "smoke") ?? null;
  const effectiveDeploySec =
    windowAnchor && windowAnchor.medianPeekSec !== null
      ? (activeSmokePin?.deployTimeSec ??
          counterSim.recommendedDeployWindowSec ??
          Math.max(
            2,
            Math.round(windowAnchor.p25PeekSec ?? windowAnchor.medianPeekSec) - 3
          ))
      : null;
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
  const shortEventName = (name: string) =>
    name
      .replace(/^Game Changers NA - /, "GC NA ")
      .replace(/^VCT Americas - /, "VCT AM ")
      .replace(/^VALORANT Masters - /, "");

  return (
    <aside className="order-3 flex h-full flex-col rounded-md border border-[#20242e] bg-[#111318]">
      {/* Tab Bar */}
      <div className="grid grid-cols-4 border-b border-[#20242e] bg-[#0c0e13] p-1">
        <button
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
          <span className="font-mono text-[10px] text-[#6b7485]">
            {signatureSetups.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangeTab("operator")}
          className={`flex items-center justify-center gap-1 rounded px-1 py-2 text-[11px] font-semibold transition ${
            activeTab === "operator"
              ? "bg-[#181b22] text-[#f59e0b]"
              : "text-[#9aa3b2] hover:text-[#edf1f7]"
          }`}
        >
          <Crosshair size={13} weight="bold" />
          <span>Operator</span>
          <span className="font-mono text-[10px] text-[#6b7485]">
            {operatorProfile.anchors.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangeTab("counter")}
          className={`flex items-center justify-center gap-1 rounded px-1 py-2 text-[11px] font-semibold transition ${
            activeTab === "counter"
              ? "bg-[#181b22] text-[#10b981]"
              : "text-[#9aa3b2] hover:text-[#edf1f7]"
          }`}
        >
          <ShieldCheck size={13} weight="bold" />
          <span>Counter</span>
          <span className="font-mono text-[10px] text-[#6b7485]">
            {counterPins.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangeTab("shift")}
          title="Stage-to-stage habit stability across tournament events"
          className={`flex items-center justify-center gap-1 rounded px-1 py-2 text-[11px] font-semibold transition ${
            activeTab === "shift"
              ? "bg-[#181b22] text-[#38bdf8]"
              : "text-[#9aa3b2] hover:text-[#edf1f7]"
          }`}
        >
          <GitDiff size={13} weight="bold" />
          <span>Shift</span>
          <span className="font-mono text-[10px] text-[#6b7485]">
            {shiftCount}
          </span>
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {activeTab === "utility" && (
          <>
            <div className="flex items-center justify-between">
              <h2
                className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]"
                title="Repeated multi-ability combinations grouped via spatio-temporal DBSCAN clustering"
              >
                Repeated Setups
              </h2>
              <span className="font-mono text-[11px] text-[#6b7485]">
                n={heatmap.sampleCount} casts
              </span>
            </div>

            {signatureSetups.length === 0 ? (
              <div className="rounded border border-dashed border-[#2d3342] bg-[#0c0e13] p-4 text-xs text-[#9aa3b2]">
                No multi-round utility setups match this filter slice. Broaden
                the economy tier, agent filter, or round clock to detect
                repeating setups.
              </div>
            ) : (
              <div className="space-y-2.5">
                {signatureSetups.map((setup) => {
                  const isSelected = selectedSetupId === setup.id;
                  const wrColor = isSelfScout
                    ? setup.winRatePct >= 55
                      ? "text-[#10b981]"
                      : setup.winRatePct < 45
                        ? "text-[#f43f5e]"
                        : "text-[#d0d6e0]"
                    : setup.winRatePct >= 55
                      ? "text-[#f43f5e]"
                      : "text-[#10b981]";
                  return (
                    <button
                      key={setup.id}
                      type="button"
                      data-testid="setup-card"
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
                        <span className="shrink-0 font-mono text-[11px] font-semibold text-[#00aeef]">
                          {setup.frequencyPct}%
                          <span className="ml-0.5 text-[9px] font-normal text-[#6b7485]">
                            rds
                          </span>
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#9aa3b2]">
                        <span>
                          Clock {formatRoundClock(setup.medianTimestampSec)} (T+
                          {setup.medianTimestampSec}s)
                        </span>
                        <span>·</span>
                        <span className={wrColor}>
                          {setup.winRatePct}% {isSelfScout ? "team WR" : "opp WR"}
                        </span>
                        <span>·</span>
                        <span>{setup.roundCount} rds</span>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-1">
                        {setup.abilities.map((ab) => (
                          <span
                            key={ab}
                            className="rounded bg-[#181b22] px-1.5 py-0.5 text-[10px] text-[#b4bccb]"
                          >
                            {ab}
                          </span>
                        ))}
                      </div>
                      {isRealData && casterPinnedAbilitiesIn(setup.abilities).length > 0 && (
                        <div className="mt-1.5 font-mono text-[10px] text-[#828b9c]">
                          Cast position: {casterPinnedAbilitiesIn(setup.abilities).join(", ")} (GRID omits landing)
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Density Hotspot Peaks */}
            <div className="border-t border-[#20242e] pt-3">
              <h3
                className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]"
                title="Computed with 2D Gaussian Kernel Density Estimation (KDE)"
              >
                Top Utility Zones
              </h3>
              {heatmap.hotspots.length === 0 ? (
                <p className="text-xs text-[#6b7485]">
                  No density peaks in current slice.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {heatmap.hotspots.map((spot, idx) => (
                    <div
                      key={`${spot.nearestCallout}-${idx}`}
                      className="flex items-center justify-between rounded border border-[#20242e] bg-[#0c0e13] px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-medium text-[#edf1f7]">
                        #{idx + 1} {spot.nearestCallout}
                      </span>
                      <span className="font-mono text-[11px] text-[#00aeef]">
                        {spot.eventCount} casts · {(spot.intensity * 100).toFixed(0)}%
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
            {/* Sniper Summary Metrics */}
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
                <div
                  className="text-[11px] text-[#9aa3b2]"
                  title="Rounds starting with an Operator in hand (includes saved Operators from the previous round)."
                >
                  Op in Hand %
                </div>
                <div className="mt-0.5 font-mono text-lg font-bold text-[#edf1f7]">
                  {operatorProfile.opBuyRatePct}%
                </div>
                <div className="font-mono text-[10px] text-[#6b7485]">
                  {operatorProfile.opBuyRounds}/{operatorProfile.totalRounds} rds
                </div>
              </div>

              <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
                <div
                  className="text-[11px] text-[#9aa3b2]"
                  title="Symmetric win rate across engagements involving a round-start Operator holder (kills and deaths)."
                >
                  Op Duel Win %
                </div>
                <div
                  className={`mt-0.5 font-mono text-lg font-bold ${
                    lowDuels
                      ? "text-[#9aa3b2]"
                      : isSelfScout
                        ? "text-[#edf1f7]"
                        : "text-[#f43f5e]"
                  }`}
                >
                  {lowDuels ? "-" : `${operatorProfile.overallFirstKillPct}%`}
                </div>
                <div className="font-mono text-[10px] text-[#6b7485]">
                  {lowDuels
                    ? `${operatorProfile.totalDuels} duels (low n <10)`
                    : `${operatorProfile.totalDuels} Op duels`}
                </div>
              </div>

              <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
                <div className="text-[11px] text-[#9aa3b2]">Reposition Rate</div>
                <div
                  className={`mt-0.5 font-mono text-base font-bold ${
                    lowDuels ? "text-[#9aa3b2]" : "text-[#f59e0b]"
                  }`}
                >
                  {lowDuels ? "-" : `${operatorProfile.repositionRatePct}%`}
                </div>
                {lowDuels ? (
                  <div className="font-mono text-[10px] text-[#6b7485]">low n</div>
                ) : null}
              </div>

              <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
                <div className="text-[11px] text-[#9aa3b2]">Angle Predictability</div>
                <div
                  className={`mt-0.5 font-mono text-base font-bold ${
                    lowDuels ? "text-[#9aa3b2]" : "text-[#00aeef]"
                  }`}
                >
                  {lowDuels ? "-" : `${operatorProfile.predictabilityIndex}/100`}
                </div>
                {lowDuels ? (
                  <div className="font-mono text-[10px] text-[#6b7485]">low n</div>
                ) : null}
              </div>
            </div>

            {/* Economy Buy-Trigger Curve */}
            <div className="rounded border border-[#20242e] bg-[#0c0e13] p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                  Economy Buy-Trigger Curve
                </h3>
                <span className="font-mono text-[10px] text-[#f59e0b]">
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
                        className={`h-full rounded ${
                          bucket.buyRatePct >= 50
                            ? "bg-[#f43f5e]"
                            : "bg-[#00aeef]"
                        }`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

              {/* Operator Positions */}
              <div className="space-y-2">
                <h3
                  className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]"
                  title="Computed using wall-occluded raycast visibility cones"
                >
                  Operator Positions{sniperHeadingSuffix}
                </h3>
              {operatorProfile.anchors.length === 0 ? (
                <div className="rounded border border-dashed border-[#2d3342] bg-[#0c0e13] p-3 text-xs text-[#9aa3b2]">
                  No Operator duels found under the active filters.
                </div>
              ) : (
                operatorProfile.anchors.map((anchor) => {
                  const isSelected = selectedAnchorId === anchor.id;
                  return (
                    <button
                      key={anchor.id}
                      type="button"
                      data-testid="anchor-card"
                      onClick={() =>
                        onSelectAnchor(isSelected ? null : anchor.id)
                      }
                      className={`w-full rounded-md border p-3 text-left transition ${
                        isSelected
                          ? "border-[#f59e0b] bg-[#f59e0b]/10"
                          : "border-[#20242e] bg-[#0c0e13] hover:border-[#2d3342]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#edf1f7]">
                          {anchor.zone}
                        </span>
                        <span className="rounded bg-[#f43f5e]/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#fb7185]">
                          Threat {anchor.threatScore}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#9aa3b2]">
                        {anchor.primaryPlayer} ({anchor.agents.join("/")}) ·{" "}
                        {anchor.duelCount} duels · {anchor.firstKillWinPct}% Op win
                      </div>
                      <div className="mt-1 font-mono text-[10px] text-[#6b7485]">
                        Median peek{" "}
                        {anchor.medianPeekSec !== null
                          ? `${formatRoundClock(anchor.medianPeekSec)} (T+${anchor.medianPeekSec}s)`
                          : "-"}{" "}
                        · Reposition {anchor.repositionRatePct}%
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
            {isSelfScout ? (
              <p className="rounded border border-[#00aeef]/30 bg-[#00aeef]/8 px-2.5 py-2 text-[11px] leading-relaxed text-[#bae6fd]">
                Self-scout stress test: simulate how opponents can smoke{" "}
                {analysis.seriesMeta.teamName}&apos;s top sniper corridors.
              </p>
            ) : null}

            <div className="space-y-2">
              {onChangeCounterMode && (
                <div className="grid grid-cols-2 gap-1 rounded border border-[#20242e] bg-[#0c0e13] p-0.5 text-[11px]">
                  <button
                    type="button"
                    data-testid="counter-mode-crossing"
                    onClick={() => onChangeCounterMode("crossing")}
                    className={`rounded py-1 font-medium transition ${
                      counterMode === "crossing"
                        ? "bg-[#181b22] text-[#34d399]"
                        : "text-[#9aa3b2] hover:text-[#edf1f7]"
                    }`}
                  >
                    Crossing smoke
                  </button>
                  <button
                    type="button"
                    data-testid="counter-mode-on-anchor"
                    onClick={() => onChangeCounterMode("on-anchor")}
                    className={`rounded py-1 font-medium transition ${
                      counterMode === "on-anchor"
                        ? "bg-[#181b22] text-[#38bdf8]"
                        : "text-[#9aa3b2] hover:text-[#edf1f7]"
                    }`}
                  >
                    On-anchor
                  </button>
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
                    className="whitespace-nowrap rounded border border-[#00aeef]/40 bg-[#00aeef]/10 px-2.5 py-2 text-xs font-semibold text-[#38bdf8] transition hover:bg-[#00aeef]/20 disabled:cursor-not-allowed disabled:opacity-40"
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

            {/* Live Occlusion & Mapped Duel Lines Panel */}
            <div className="rounded-md border border-[#20242e] bg-[#0c0e13] p-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="text-[11px] text-[#9aa3b2]">
                    Op Corridors Smoked
                  </div>
                  <div
                    className={`font-mono text-xl font-bold ${
                      counterPins.length === 0 ? "text-[#9aa3b2]" : "text-[#10b981]"
                    }`}
                  >
                    {counterPins.length === 0
                      ? "-"
                      : `${counterSim.totalCorridorOccludedPct}%`}
                  </div>
                  <div className="font-mono text-[10px] text-[#828b9c]">
                    {counterPins.length === 0
                      ? "no pins placed"
                      : `smoke only · ${anchoredDuels} duels`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#9aa3b2]">
                    Mapped Duel Lines
                  </div>
                  <div
                    className={`font-mono text-xl font-bold ${
                      counterSim.duelRaysEvaluatedTotal > 0 &&
                      counterSim.duelRaysHitTotal > 0
                        ? "text-[#10b981]"
                        : "text-[#edf1f7]"
                    }`}
                  >
                    {counterSim.duelRaysEvaluatedTotal > 0
                      ? `${counterSim.duelRaysHitTotal}/${counterSim.duelRaysEvaluatedTotal}`
                      : "Corridor"}
                  </div>
                  <div className="font-mono text-[10px] text-[#828b9c]">
                    {counterSim.duelRaysEvaluatedTotal > 0 ? (
                      <span className="text-[#34d399]">
                        30-deg bins (n&gt;=3) cut
                      </span>
                    ) : (
                      "Corridor only (dispersed angles)"
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-3 rounded border border-[#20242e] bg-[#111318] p-2.5 text-xs leading-relaxed text-[#d0d6e0]">
                {counterSim.tacticalVerdict}
              </div>
            </div>

            {/* Interactive 18s Smoke-Window Bar */}
            {windowAnchor &&
              windowAnchor.medianPeekSec !== null &&
              effectiveDeploySec !== null && (
                <div
                  data-testid="smoke-window-bar"
                  className="space-y-2 rounded-md border border-[#20242e] bg-[#0c0e13] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]">
                      18s Smoke Window
                    </span>
                    <span className="font-mono text-[10px] text-[#d0d6e0]">
                      {windowAnchor.zone}
                    </span>
                  </div>

                  <div className="relative h-6 w-full overflow-hidden rounded border border-[#20242e] bg-[#181b22]">
                    {typeof windowAnchor.p25PeekSec === "number" &&
                      typeof windowAnchor.p75PeekSec === "number" && (
                        <div
                          title={`Peek IQR: T+${windowAnchor.p25PeekSec}s to T+${windowAnchor.p75PeekSec}s`}
                          style={{
                            left: `${Math.max(0, Math.min(100, windowAnchor.p25PeekSec))}%`,
                            width: `${Math.max(
                              2,
                              Math.min(100, windowAnchor.p75PeekSec) -
                                Math.max(0, Math.min(100, windowAnchor.p25PeekSec))
                            )}%`,
                          }}
                          className="absolute inset-y-1 rounded-sm bg-[#f59e0b]/25 ring-1 ring-[#f59e0b]/50"
                        />
                      )}
                    <div
                      title={`Smoke active: T+${effectiveDeploySec}s to T+${Math.min(100, effectiveDeploySec + SMOKE_DURATION_SEC)}s`}
                      style={{
                        left: `${Math.max(0, Math.min(100, effectiveDeploySec))}%`,
                        width: `${Math.max(
                          2,
                          Math.min(100, effectiveDeploySec + SMOKE_DURATION_SEC) -
                            Math.max(0, Math.min(100, effectiveDeploySec))
                        )}%`,
                      }}
                      className="absolute inset-y-0 border-x border-[#10b981] bg-[#10b981]/30"
                    />
                    <div
                      title={`Median peek: T+${windowAnchor.medianPeekSec}s`}
                      style={{
                        left: `${Math.max(0, Math.min(100, windowAnchor.medianPeekSec))}%`,
                      }}
                      className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-[#f43f5e]"
                    />
                  </div>

                  <div className="flex justify-between font-mono text-[9px] text-[#6b7485]">
                    <span>0s</span>
                    <span>25s</span>
                    <span>50s</span>
                    <span>75s</span>
                    <span>100s</span>
                  </div>

                  <div className="font-mono text-[10px] text-[#9aa3b2]">
                    {windowOverlap !== null ? (
                      <>
                        Window overlap:{" "}
                        <span className="font-semibold text-[#34d399]">
                          ~{Math.round(windowOverlap * 100)}% of peeks
                        </span>{" "}
                      </>
                    ) : (
                      <span>Low duel count (no quartile window) </span>
                    )}
                    · T+{effectiveDeploySec}s..T+
                    {Math.min(100, effectiveDeploySec + SMOKE_DURATION_SEC)}s (
                    {SMOKE_DURATION_SEC}s)
                  </div>

                  {activeSmokePin && onUpdatePinDeployTime && (
                    <div className="space-y-1 pt-0.5">
                      <label
                        htmlFor="smoke-deploy-slider"
                        className="flex items-center justify-between font-mono text-[10px] text-[#9aa3b2]"
                      >
                        <span>Deploy timing</span>
                        <span className="text-[#edf1f7]">
                          {formatRoundClock(activeSmokePin.deployTimeSec)} (T+
                          {activeSmokePin.deployTimeSec}s)
                        </span>
                      </label>
                      <input
                        id="smoke-deploy-slider"
                        type="range"
                        min={2}
                        max={82}
                        step={1}
                        value={Math.max(2, Math.min(82, activeSmokePin.deployTimeSec))}
                        onChange={(e) =>
                          onUpdatePinDeployTime(activeSmokePin.id, Number(e.target.value))
                        }
                        className="w-full cursor-pointer accent-[#10b981]"
                      />
                    </div>
                  )}
                </div>
              )}

            {/* Stage Holdout Backtest Card */}
            <div
              data-testid="holdout-backtest-card"
              className="space-y-2.5 rounded-md border border-[#20242e] bg-[#0c0e13] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9aa3b2]">
                  Stage Holdout Backtest
                </h3>
                {onChangeBacktestPinCount && (
                  <div className="flex rounded border border-[#20242e] bg-[#111318] p-0.5 font-mono text-[10px]">
                    {([1, 2] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        data-testid={`backtest-pin-${cnt}`}
                        onClick={() => onChangeBacktestPinCount(cnt)}
                        className={`rounded px-1.5 py-0.5 transition ${
                          backtestPinCount === cnt
                            ? "bg-[#181b22] text-[#34d399]"
                            : "text-[#828b9c] hover:text-[#edf1f7]"
                        }`}
                      >
                        {cnt}-Pin
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {!holdoutBacktest || holdoutBacktest.status === "insufficient-data" ? (
                <p className="rounded border border-dashed border-[#2d3342] bg-[#111318] p-2.5 text-[11px] leading-relaxed text-[#9aa3b2]">
                  {holdoutBacktest?.reason ??
                    "Requires at least two chronological stages."}
                </p>
              ) : (
                <>
                  <div className="space-y-0.5 font-mono text-[10px] text-[#9aa3b2]">
                    <div>
                      Train: {holdoutBacktest.trainEvents.length} stage(s),{" "}
                      {holdoutBacktest.trainDuels} duels -&gt; Holdout:{" "}
                      <span className="text-[#edf1f7]">
                        {shortEventName(holdoutBacktest.holdoutEvent)}
                      </span>
                      , {holdoutBacktest.holdoutDuels} duels
                    </div>
                    {holdoutBacktest.skippedLaterEvents &&
                      holdoutBacktest.skippedLaterEvents.length > 0 && (
                        <div className="text-[#828b9c]">
                          Skipped later stage(s) with &lt;5 duels:{" "}
                          {holdoutBacktest.skippedLaterEvents
                            .map(shortEventName)
                            .join(", ")}
                        </div>
                      )}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded border border-[#20242e] bg-[#111318] p-2">
                      <div className="text-[10px] text-[#9aa3b2]">
                        Train-Only Optimizer
                      </div>
                      <div className="mt-0.5 font-mono text-base font-bold text-[#10b981]">
                        {holdoutBacktest.optimizedCorridorOccludedPct}%
                      </div>
                      <div className="font-mono text-[10px] text-[#828b9c]">
                        Rays {holdoutBacktest.holdoutRaysHit}/
                        {holdoutBacktest.holdoutRaysTotal}
                      </div>
                    </div>
                    <div className="rounded border border-[#20242e] bg-[#111318] p-2">
                      <div className="text-[10px] text-[#9aa3b2]">
                        Midpoint Baseline
                      </div>
                      <div className="mt-0.5 font-mono text-base font-bold text-[#d0d6e0]">
                        {holdoutBacktest.baselineCorridorOccludedPct}%
                      </div>
                      <div className="font-mono text-[10px] text-[#828b9c]">
                        Rays {holdoutBacktest.baselineRaysHit}/
                        {holdoutBacktest.holdoutRaysTotal}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-semibold ${
                        holdoutBacktest.corridorDeltaPct > 0
                          ? "border-[#10b981]/40 bg-[#10b981]/10 text-[#34d399]"
                          : holdoutBacktest.corridorDeltaPct < 0
                            ? "border-[#f43f5e]/40 bg-[#f43f5e]/10 text-[#fb7185]"
                            : "border-[#20242e] bg-[#181b22] text-[#9aa3b2]"
                      }`}
                    >
                      Delta {holdoutBacktest.corridorDeltaPct > 0 ? "+" : ""}
                      {holdoutBacktest.corridorDeltaPct} pts
                    </span>
                    {holdoutBacktest.holdoutWindowMatchPct !== null && (
                      <span className="text-[#9aa3b2]">
                        18s window match: {holdoutBacktest.holdoutWindowMatchPct}%
                      </span>
                    )}
                  </div>

                  {holdoutBacktest.optimizedCorridorOccludedPct === 0 &&
                    holdoutBacktest.baselineCorridorOccludedPct === 0 && (
                      <p className="rounded border border-[#f59e0b]/35 bg-[#f59e0b]/10 px-2 py-1.5 text-[10px] leading-relaxed text-[#fbbf24]">
                        Primary Op shifted site in holdout stage; compare 2-Pin
                        plan or inspect Shift tab.
                      </p>
                    )}

                  {onApplyBacktestPins && (
                    <button
                      type="button"
                      data-testid="load-train-pins-btn"
                      onClick={() =>
                        onApplyBacktestPins(holdoutBacktest.optimizedPins)
                      }
                      className="w-full rounded border border-[#10b981]/40 bg-[#10b981]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#34d399] transition hover:bg-[#10b981]/20"
                    >
                      Load Train Pin(s) on Map
                    </button>
                  )}
                </>
              )}
            </div>

            {/* Per-Anchor Impact */}
            {counterSim.anchorImpacts.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                  Per-Anchor Occlusion
                </h3>
                <p className="font-mono text-[10px] text-[#828b9c]">
                  Active pin coverage per anchor (capped at 94% combined).
                </p>
                {hitImpacts.length === 0 ? (
                  <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5 text-xs text-[#9aa3b2]">
                    0 of {counterSim.anchorImpacts.length} anchors reached by current pins.
                  </div>
                ) : (
                  <>
                    {hitImpacts.map((imp) => (
                      <div
                        key={imp.anchorId}
                        className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-[#edf1f7]">
                            {imp.zone} ({imp.player})
                          </span>
                          <span className="font-mono font-semibold text-[#10b981]">
                            {imp.combinedMitigationPct}% · {imp.duelCount} duels
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded bg-[#1c202a]">
                          <div
                            style={{
                              width: `${Math.min(100, imp.combinedMitigationPct)}%`,
                            }}
                            className="h-full rounded bg-[#10b981]"
                          />
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-2 font-mono text-[10px] text-[#9aa3b2]">
                          {imp.smokeOccludedPct > 0 && (
                            <span>Smoke {imp.smokeOccludedPct}%</span>
                          )}
                          {imp.flashDisruptionPct > 0 && (
                            <span>Flash {imp.flashDisruptionPct}%</span>
                          )}
                          {imp.reconCoveragePct > 0 && (
                            <span>Recon {imp.reconCoveragePct}%</span>
                          )}
                          {imp.recommendedDeploySec !== null && (
                            <span className="text-[#00aeef]">
                              Deploy by {formatRoundClock(imp.recommendedDeploySec)}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                    {unhitImpactCount > 0 && (
                      <p className="rounded border border-[#20242e] bg-[#0c0e13] px-2.5 py-1.5 font-mono text-[10px] text-[#828b9c]">
                        {unhitImpactCount} other anchor(s) not covered by current pins.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Active Deployed Pins */}
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                Deployed Counter Pins ({counterPins.length})
              </h3>
              {counterPins.length === 0 ? (
                <div className="flex items-center gap-2 rounded border border-dashed border-[#2d3342] bg-[#0c0e13] p-3 text-xs text-[#9aa3b2]">
                  <Target size={16} className="shrink-0 text-[#00aeef]" />
                  <span>
                    Select Smoke, Flash, or Recon in the left rail and click on
                    the map to place a counter-pin.
                  </span>
                </div>
              ) : (
                counterPins.map((pin) => (
                  <div
                    key={pin.id}
                    className="flex items-center justify-between rounded border border-[#20242e] bg-[#0c0e13] px-2.5 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold uppercase text-[#edf1f7]">
                        {pin.kind}
                      </span>{" "}
                      <span className="font-mono text-[11px] text-[#9aa3b2]">
                        ({pin.x.toFixed(2)}, {pin.y.toFixed(2)}) · T+
                        {pin.deployTimeSec}s
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemovePin(pin.id)}
                      aria-label={`Remove ${pin.kind} pin`}
                      className="rounded p-1 text-[#9aa3b2] transition hover:bg-[#f43f5e]/15 hover:text-[#fb7185]"
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {activeTab === "shift" && (
          <div className="space-y-3" data-testid="stage-shift-panel">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                Stage Stability
              </h2>
              <span className="font-mono text-[10px] text-[#6b7485]">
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
                  <div className="font-mono text-[10px] uppercase tracking-wider text-[#6b7485]">
                    Chronological Stage Window
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {stageShift.orderedStages.map((st, idx) => {
                      const isFrom = st.name === stageShift.fromEvent;
                      const isTo = st.name === stageShift.toEvent;
                      return (
                        <button
                          key={st.name}
                          type="button"
                          onClick={() => onSelectStage?.(st.name)}
                          className={`rounded border px-2 py-0.5 font-mono text-[10px] transition ${
                            isTo
                              ? "border-[#00aeef] bg-[#00aeef]/14 text-[#38bdf8]"
                              : isFrom
                                ? "border-[#f59e0b]/55 bg-[#f59e0b]/10 text-[#fbbf24]"
                                : "border-[#20242e] bg-[#111318] text-[#9aa3b2] hover:text-[#edf1f7]"
                          }`}
                        >
                          {idx + 1}. {st.name} ({st.rounds} rds)
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-2 font-mono text-[10px] text-[#9aa3b2]">
                    <span className="uppercase text-[#828b9c]">
                      {stageShift.side === "all" ? "Both sides" : `${stageShift.side} side`}:
                    </span>{" "}
                    <span className="text-[#fbbf24]">
                      {stageShift.fromRounds} of{" "}
                      {stageShift.orderedStages.find((s) => s.name === stageShift.fromEvent)
                        ?.rounds ?? stageShift.fromRounds}{" "}
                      rds
                    </span>{" "}
                    <span className="whitespace-nowrap">-&gt;</span>{" "}
                    <span className="text-[#38bdf8]">
                      {stageShift.toRounds} of{" "}
                      {stageShift.orderedStages.find((s) => s.name === stageShift.toEvent)
                        ?.rounds ?? stageShift.toRounds}{" "}
                      rds
                    </span>
                  </div>
                </div>

                {/* Recurring Setups First (High-Confidence Anti-Strat Targets) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#34d399]">
                      Persistent Anti-Strat Targets ({stageShift.persistentSetups.length})
                    </h3>
                    <span className="font-mono text-[9px] text-[#6b7485]">
                      Repeated across stages
                    </span>
                  </div>
                  {stageShift.persistentSetups.length === 0 ? (
                    <p className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5 text-xs text-[#9aa3b2]">
                      No identical utility setup met the cluster matching criteria across both stages.
                    </p>
                  ) : (
                    stageShift.persistentSetups.slice(0, 4).map((item, idx) => {
                      const deltaPp = Number((item.toFrequencyPct - item.fromFrequencyPct).toFixed(1));
                      const arrow = deltaPp > 0 ? "+" : "";
                      return (
                        <div
                          key={`${item.toLabel}-${idx}`}
                          className="rounded border border-[#10b981]/30 bg-[#0c0e13] p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#edf1f7]">{item.toLabel}</span>
                            <span className="shrink-0 rounded border border-[#10b981]/35 bg-[#10b981]/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#34d399]">
                              Persistent
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#9aa3b2]">
                            <span>
                              {item.fromRoundCount}/{stageShift.fromRounds} rds -&gt;{" "}
                              {item.toRoundCount}/{stageShift.toRounds} rds
                            </span>
                            <span className="text-[#34d399]">
                              {item.fromFrequencyPct}% -&gt; {item.toFrequencyPct}% ({arrow}{deltaPp} pp)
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
                      <tr className="border-b border-[#20242e] bg-[#111318] font-mono text-[10px] text-[#828b9c]">
                        <th className="px-2.5 py-1.5 font-medium">Metric</th>
                        <th className="px-2 py-1.5 font-medium">Shift</th>
                        <th className="px-2.5 py-1.5 text-right font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1c202a]">
                      {[
                        { label: "Win Rate", data: stageShift.winRate, unit: " rds" },
                        { label: "Op in Hand", data: stageShift.opBuyRate, unit: " rds" },
                        { label: "Op Win %", data: stageShift.opFirstKillRate, unit: " duels" },
                      ].map((row) => (
                        <tr key={row.label}>
                          <td className="px-2.5 py-1.5 font-medium text-[#d0d6e0]">
                            {row.label}
                          </td>
                          <td className="px-2 py-1.5 font-mono text-[10px] text-[#edf1f7]">
                            <div>
                              {row.data.fromTotal === 0 || row.data.toTotal === 0
                                ? "-"
                                : `${row.data.fromPct}% -> ${row.data.toPct}%`}
                            </div>
                            <div className="text-[9px] text-[#828b9c]">
                              {row.data.fromCount}/{row.data.fromTotal}
                              {row.unit} -&gt; {row.data.toCount}/{row.data.toTotal}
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
                <p className="font-mono text-[9px] text-[#6b7485]">
                  Rounds cluster by map, so treat borderline stage deltas as directional.
                </p>

                {/* New vs Below-Threshold Setups */}
                {(stageShift.newSetups.length > 0 || stageShift.absentSetups.length > 0) && (
                  <div className="grid grid-cols-1 gap-2 border-t border-[#20242e] pt-3">
                    {stageShift.newSetups.length > 0 && (
                      <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
                        <div className="text-[11px] font-semibold text-[#38bdf8]">
                          New in {stageShift.toEvent} ({stageShift.newSetups.length})
                        </div>
                        <ul className="mt-1.5 space-y-1 text-[11px]">
                          {stageShift.newSetups.slice(0, 3).map((s) => (
                            <li key={s.label} className="flex items-baseline justify-between gap-2">
                              <span className="font-medium text-[#edf1f7]">{s.label}</span>
                              <span className="shrink-0 font-mono text-[10px] text-[#9aa3b2]">
                                {s.roundCount} rds ({s.frequencyPct}%)
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {stageShift.absentSetups.length > 0 && (
                      <div className="rounded border border-[#20242e] bg-[#0c0e13] p-2.5">
                        <div className="text-[11px] font-semibold text-[#fbbf24]">
                          Not seen &gt;= 3x in {stageShift.toEvent} ({stageShift.absentSetups.length})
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
                        <span className="font-mono text-[10px] text-[#9aa3b2]">
                          {anc.status === "player-changed"
                            ? `${anc.fromPlayer} -> ${anc.toPlayer}`
                            : anc.status === "retained"
                              ? `${anc.toPlayer} (${anc.fromDuelCount}->${anc.toDuelCount} duels)`
                              : anc.status === "new"
                                ? `New: ${anc.toPlayer} (${anc.toDuelCount} duels)`
                                : `Unseen >= 2x (was ${anc.fromPlayer})`}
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
