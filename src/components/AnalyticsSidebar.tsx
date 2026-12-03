"use client";

import {
  Crosshair,
  Flame,
  ShieldCheck,
  Sparkle,
  Trash,
  Target,
} from "@phosphor-icons/react";
import type {
  CounterPin,
  CounterSimResult,
  ScoutAnalysisResult,
  SignatureSetupCluster,
} from "@/domain/types";
import { formatRoundClock } from "@/domain/engines/counterStrat";

export type SidebarTab = "utility" | "operator" | "counter";

interface AnalyticsSidebarProps {
  activeTab: SidebarTab;
  analysis: ScoutAnalysisResult;
  counterSim: CounterSimResult;
  counterPins: CounterPin[];
  selectedSetupId: string | null;
  selectedAnchorId: string | null;
  onChangeTab: (tab: SidebarTab) => void;
  onSelectSetup: (setup: SignatureSetupCluster | null) => void;
  onSelectAnchor: (anchorId: string | null) => void;
  onRemovePin: (pinId: string) => void;
  onAutoCounter: () => void;
  onClearPins: () => void;
}

export function AnalyticsSidebar({
  activeTab,
  analysis,
  counterSim,
  counterPins,
  selectedSetupId,
  selectedAnchorId,
  onChangeTab,
  onSelectSetup,
  onSelectAnchor,
  onRemovePin,
  onAutoCounter,
  onClearPins,
}: AnalyticsSidebarProps) {
  const { signatureSetups, operatorProfile, heatmap } = analysis;

  return (
    <aside className="flex h-full flex-col rounded-lg border border-[#1e2c42] bg-[#0d1420]">
      {/* Tab Bar */}
      <div className="grid grid-cols-3 border-b border-[#1e2c42] bg-[#0a101a] p-1">
        <button
          type="button"
          onClick={() => onChangeTab("utility")}
          className={`flex items-center justify-center gap-1.5 rounded px-2 py-2 text-xs font-semibold transition ${
            activeTab === "utility"
              ? "bg-[#121c2d] text-[#00aeef]"
              : "text-[#9bb0c9] hover:text-white"
          }`}
        >
          <Flame size={14} weight="bold" />
          <span>Setups</span>
          <span className="font-mono text-[10px] text-[#687f9c]">
            {signatureSetups.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangeTab("operator")}
          className={`flex items-center justify-center gap-1.5 rounded px-2 py-2 text-xs font-semibold transition ${
            activeTab === "operator"
              ? "bg-[#121c2d] text-[#f59e0b]"
              : "text-[#9bb0c9] hover:text-white"
          }`}
        >
          <Crosshair size={14} weight="bold" />
          <span>Operator</span>
          <span className="font-mono text-[10px] text-[#687f9c]">
            {operatorProfile.anchors.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onChangeTab("counter")}
          className={`flex items-center justify-center gap-1.5 rounded px-2 py-2 text-xs font-semibold transition ${
            activeTab === "counter"
              ? "bg-[#121c2d] text-[#10b981]"
              : "text-[#9bb0c9] hover:text-white"
          }`}
        >
          <ShieldCheck size={14} weight="bold" />
          <span>Counter</span>
          <span className="font-mono text-[10px] text-[#687f9c]">
            {counterPins.length}
          </span>
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {activeTab === "utility" && (
          <>
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9bb0c9]">
                DBSCAN Signature Setups
              </h2>
              <span className="font-mono text-[11px] text-[#687f9c]">
                n={heatmap.sampleCount} casts
              </span>
            </div>

            {signatureSetups.length === 0 ? (
              <div className="rounded border border-dashed border-[#2d4263] bg-[#090f19] p-4 text-xs text-[#9bb0c9]">
                No multi-round utility clusters match this filter slice. Broaden
                the economy tier, agent filter, or round clock to detect
                repeating setups.
              </div>
            ) : (
              <div className="space-y-2.5">
                {signatureSetups.map((setup) => {
                  const isSelected = selectedSetupId === setup.id;
                  return (
                    <button
                      key={setup.id}
                      type="button"
                      onClick={() => onSelectSetup(isSelected ? null : setup)}
                      className={`w-full rounded-md border p-3 text-left transition ${
                        isSelected
                          ? "border-[#00aeef] bg-[#00aeef]/10"
                          : "border-[#1e2c42] bg-[#090f19] hover:border-[#2d4263]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-sm font-semibold text-white">
                          {setup.label}
                        </div>
                        <span className="shrink-0 rounded bg-[#121c2d] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#00aeef]">
                          {setup.frequencyPct}% freq
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#9bb0c9]">
                        <span>
                          Clock {formatRoundClock(setup.medianTimestampSec)} (T+
                          {setup.medianTimestampSec}s)
                        </span>
                        <span>·</span>
                        <span
                          className={
                            setup.winRatePct >= 55
                              ? "text-[#f43f5e]"
                              : "text-[#10b981]"
                          }
                        >
                          {setup.winRatePct}% opp WR
                        </span>
                        <span>·</span>
                        <span>{setup.roundCount} rds</span>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-1">
                        {setup.abilities.map((ab) => (
                          <span
                            key={ab}
                            className="rounded border border-[#1e2c42] bg-[#0d1420] px-1.5 py-0.5 text-[10px] text-[#cbd5e1]"
                          >
                            {ab}
                          </span>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* KDE Hotspot Peaks */}
            <div className="border-t border-[#1e2c42] pt-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#9bb0c9]">
                2D KDE Density Hotspots
              </h3>
              {heatmap.hotspots.length === 0 ? (
                <p className="text-xs text-[#687f9c]">
                  No density peaks in current slice.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {heatmap.hotspots.map((spot, idx) => (
                    <div
                      key={`${spot.nearestCallout}-${idx}`}
                      className="flex items-center justify-between rounded border border-[#1e2c42] bg-[#090f19] px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-medium text-white">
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
              <div className="rounded border border-[#1e2c42] bg-[#090f19] p-2.5">
                <div className="text-[11px] text-[#9bb0c9]">Op Buy Rate</div>
                <div className="mt-0.5 font-mono text-lg font-bold text-white">
                  {operatorProfile.opBuyRatePct}%
                </div>
                <div className="font-mono text-[10px] text-[#687f9c]">
                  {operatorProfile.opBuyRounds}/{operatorProfile.totalRounds} rds
                </div>
              </div>

              <div className="rounded border border-[#1e2c42] bg-[#090f19] p-2.5">
                <div className="text-[11px] text-[#9bb0c9]">First-Kill Rate</div>
                <div className="mt-0.5 font-mono text-lg font-bold text-[#f43f5e]">
                  {operatorProfile.overallFirstKillPct}%
                </div>
                <div className="font-mono text-[10px] text-[#687f9c]">
                  {operatorProfile.totalDuels} Op duels
                </div>
              </div>

              <div className="rounded border border-[#1e2c42] bg-[#090f19] p-2.5">
                <div className="text-[11px] text-[#9bb0c9]">Reposition Rate</div>
                <div className="mt-0.5 font-mono text-base font-bold text-[#f59e0b]">
                  {operatorProfile.repositionRatePct}%
                </div>
              </div>

              <div className="rounded border border-[#1e2c42] bg-[#090f19] p-2.5">
                <div className="text-[11px] text-[#9bb0c9]">Predictability</div>
                <div className="mt-0.5 font-mono text-base font-bold text-[#00aeef]">
                  {operatorProfile.predictabilityIndex}/100
                </div>
              </div>
            </div>

            {/* Economy Buy-Trigger Curve */}
            <div className="rounded border border-[#1e2c42] bg-[#090f19] p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9bb0c9]">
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
                      <span className="text-[#cbd5e1]">{bucket.label} cr</span>
                      <span className="text-[#9bb0c9]">
                        {bucket.buyRatePct}% ({bucket.opRounds}/{bucket.totalRounds})
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded bg-[#162235]">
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

            {/* Sniper Anchor Profiles */}
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9bb0c9]">
                Raycast Sniper Anchors (Click to Focus)
              </h3>
              {operatorProfile.anchors.length === 0 ? (
                <div className="rounded border border-dashed border-[#2d4263] bg-[#090f19] p-3 text-xs text-[#9bb0c9]">
                  No Operator duels found under the active filters.
                </div>
              ) : (
                operatorProfile.anchors.map((anchor) => {
                  const isSelected = selectedAnchorId === anchor.id;
                  return (
                    <button
                      key={anchor.id}
                      type="button"
                      onClick={() =>
                        onSelectAnchor(isSelected ? null : anchor.id)
                      }
                      className={`w-full rounded-md border p-3 text-left transition ${
                        isSelected
                          ? "border-[#f59e0b] bg-[#f59e0b]/10"
                          : "border-[#1e2c42] bg-[#090f19] hover:border-[#2d4263]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-white">
                          {anchor.zone}
                        </span>
                        <span className="rounded bg-[#f43f5e]/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#fb7185]">
                          Threat {anchor.threatScore}
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-[#9bb0c9]">
                        {anchor.primaryPlayer} ({anchor.agents.join("/")}) ·{" "}
                        {anchor.duelCount} duels · {anchor.firstKillWinPct}% FK
                      </div>
                      <div className="mt-1 font-mono text-[10px] text-[#687f9c]">
                        Median peek {formatRoundClock(anchor.medianPeekSec)} (T+
                        {anchor.medianPeekSec}s) · Reposition{" "}
                        {anchor.repositionRatePct}%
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
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onAutoCounter}
                disabled={operatorProfile.anchors.length === 0}
                className="flex flex-1 items-center justify-center gap-1.5 rounded border border-[#10b981] bg-[#10b981]/15 px-3 py-2 text-xs font-semibold text-[#34d399] transition hover:bg-[#10b981]/25 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Sparkle size={14} weight="bold" />
                <span>Auto-Counter Top Op</span>
              </button>
              {counterPins.length > 0 && (
                <button
                  type="button"
                  onClick={onClearPins}
                  className="rounded border border-[#2d4263] bg-[#090f19] px-2.5 py-2 text-xs text-[#9bb0c9] transition hover:border-[#f43f5e] hover:text-[#fb7185]"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Live Occlusion Delta Panel */}
            <div className="rounded-md border border-[#1e2c42] bg-[#090f19] p-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <div className="text-[11px] text-[#9bb0c9]">
                    Op Corridors Smoked
                  </div>
                  <div className="font-mono text-xl font-bold text-[#10b981]">
                    {counterSim.totalCorridorOccludedPct}%
                  </div>
                  <div className="font-mono text-[10px] text-[#687f9c]">
                    smoke only, duel-weighted
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#9bb0c9]">
                    Op FK Rate Shift
                  </div>
                  <div className="font-mono text-base font-bold text-white">
                    {counterSim.baselineFirstKillPct}%{" "}
                    <span className="text-[#10b981]">
                      -&gt; {counterSim.projectedFirstKillPct}%
                    </span>
                  </div>
                  {counterSim.estimatedFirstKillDropPct > 0 && (
                    <div className="font-mono text-[10px] text-[#34d399]">
                      -{counterSim.estimatedFirstKillDropPct} pts projected
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3 rounded border border-[#1e2c42] bg-[#0d1420] p-2.5 text-xs leading-relaxed text-[#cbd5e1]">
                {counterSim.tacticalVerdict}
              </div>
            </div>

            {/* Per-Anchor Raycast Impact */}
            {counterSim.anchorImpacts.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9bb0c9]">
                  Per-Anchor Combined Denial
                </h3>
                <p className="font-mono text-[10px] text-[#687f9c]">
                  Smoke + flash + recon on that anchor, capped at 94%.
                </p>
                {counterSim.anchorImpacts.map((imp) => (
                  <div
                    key={imp.anchorId}
                    className="rounded border border-[#1e2c42] bg-[#090f19] p-2.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">
                        {imp.zone} ({imp.player})
                      </span>
                      <span className="font-mono font-semibold text-[#10b981]">
                        {imp.combinedMitigationPct}% combined · {imp.duelCount} duels
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded bg-[#162235]">
                      <div
                        style={{
                          width: `${Math.min(100, imp.combinedMitigationPct)}%`,
                        }}
                        className="h-full rounded bg-[#10b981]"
                      />
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-2 font-mono text-[10px] text-[#9bb0c9]">
                      <span>Smoke {imp.smokeOccludedPct}%</span>
                      <span>Flash {imp.flashDisruptionPct}%</span>
                      <span>Recon {imp.reconCoveragePct}%</span>
                      <span className="text-[#00aeef]">
                        Deploy by {formatRoundClock(imp.recommendedDeploySec)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Active Deployed Pins */}
            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9bb0c9]">
                Deployed Counter Pins ({counterPins.length})
              </h3>
              {counterPins.length === 0 ? (
                <div className="flex items-center gap-2 rounded border border-dashed border-[#2d4263] bg-[#090f19] p-3 text-xs text-[#9bb0c9]">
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
                    className="flex items-center justify-between rounded border border-[#1e2c42] bg-[#090f19] px-2.5 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold uppercase text-white">
                        {pin.kind}
                      </span>{" "}
                      <span className="font-mono text-[11px] text-[#9bb0c9]">
                        ({pin.x.toFixed(2)}, {pin.y.toFixed(2)}) · T+
                        {pin.deployTimeSec}s
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemovePin(pin.id)}
                      aria-label={`Remove ${pin.kind} pin`}
                      className="rounded p-1 text-[#9bb0c9] transition hover:bg-[#f43f5e]/15 hover:text-[#fb7185]"
                    >
                      <Trash size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
