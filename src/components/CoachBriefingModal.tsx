"use client";

import { useState } from "react";
import {
  Check,
  Copy,
  DownloadSimple,
  Image as ImageIcon,
  MapPin,
  Printer,
  X,
} from "@phosphor-icons/react";
import { handleTabKeys, tabPanelProps, tabProps } from "@/components/tabs";
import { useModalDialog } from "@/components/useModalDialog";
import { SITE_HOST, SITE_NAME } from "@/domain/site";
import type { CoachBriefingReport } from "@/domain/types";
import type { SeriesCatalogEntry } from "@/domain/seriesSources";
import type { MatchPrepCall, MatchPrepGamePlan } from "@/domain/engines/matchPrep";

/** Takes the focus after closing when no control opened the dialog, for example after a plan link. */
export const BRIEFING_BUTTON_ID = "coach-briefing-btn";

export type BriefingMode = "single" | "matchprep";

interface CoachBriefingModalProps {
  report: CoachBriefingReport;
  /** True while the picked team loads: until then `report` is about the team before it. */
  isLoadingReport: boolean;
  matchupCandidates: SeriesCatalogEntry[];
  selectedOpponentId: string | null;
  matchPrepPlan: MatchPrepGamePlan | null;
  isLoadingOpponent: boolean;
  opponentError: string | null;
  mode: BriefingMode;
  onChangeMode: (mode: BriefingMode) => void;
  onSelectOpponent: (seriesId: string) => void;
  onRetryOpponent: () => void;
  onShowCallOnMap?: (call: MatchPrepCall) => void;
  onSaveMapPng: () => void;
  onClose: () => void;
}

function CallList({
  title,
  calls,
  onShowCallOnMap,
}: {
  title: string;
  calls: MatchPrepCall[];
  onShowCallOnMap?: (call: MatchPrepCall) => void;
}) {
  return (
    <section className="rounded-md border border-[#20242e] bg-[#0c0e13] px-4 pt-3.5">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">{title}</h4>
      <ol className="mt-1 divide-y divide-[#20242e]">
        {calls.map((call, idx) => (
          <li key={`${call.tag}-${idx}`} className="py-3">
            <div className="flex items-baseline justify-between gap-3">
              <div className="text-sm font-semibold text-[#edf1f7]">
                {idx + 1}. {call.title}
              </div>
              <span className="shrink-0 font-mono text-[11px] text-[#9aa3b2]">{call.evidence}</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#d0d6e0]">{call.detail}</p>
            {onShowCallOnMap && call.targetSeriesId && (
              <button
                type="button"
                data-testid="show-on-map-btn"
                onClick={() => onShowCallOnMap(call)}
                className="no-print mt-2 inline-flex items-center gap-1 rounded border border-[#2d3342] bg-[#111318] px-2 py-1 text-[11px] font-medium text-[#d0d6e0] transition hover:border-[#00aeef] hover:text-[#edf1f7]"
              >
                <MapPin size={12} weight="bold" />
                <span>{call.placeSmoke ? "Show smoke on map" : "Show on map"}</span>
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function CoachBriefingModal({
  report,
  isLoadingReport,
  matchupCandidates,
  selectedOpponentId,
  matchPrepPlan,
  isLoadingOpponent,
  opponentError,
  mode: requestedMode,
  onChangeMode,
  onSelectOpponent,
  onRetryOpponent,
  onShowCallOnMap,
  onSaveMapPng,
  onClose,
}: CoachBriefingModalProps) {
  const mode: BriefingMode =
    requestedMode === "matchprep" && matchupCandidates.length > 0 ? "matchprep" : "single";
  const dialogRef = useModalDialog(onClose, BRIEFING_BUTTON_ID);
  const [copied, setCopied] = useState<"none" | "md" | "discord" | "blocked">("none");
  // Without a plan, copy and download would hand over the single-team report under a Match prep heading.
  const isReportMissing = mode === "matchprep" ? !matchPrepPlan : isLoadingReport;

  const activeMarkdown =
    mode === "matchprep" && matchPrepPlan ? matchPrepPlan.markdown : report.markdown;

  const handleCopy = async (kind: "md" | "discord") => {
    const text =
      kind === "discord" && matchPrepPlan ? matchPrepPlan.discordSummary : activeMarkdown;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied("none"), 2000);
    } catch {
      setCopied("blocked");
    }
  };

  const handleDownload = () => {
    const blob = new Blob([activeMarkdown], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const baseTitle =
      mode === "matchprep" && matchPrepPlan
        ? matchPrepPlan.matchupTitle.replace(/^Match Prep: /, "match-prep-")
        : report.headline.replace(/^Scouting report: /, "");
    a.download = `sightline-${baseTitle.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Scouting report"
      tabIndex={-1}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="print-report outline-none fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-[#2d3342] bg-[#111318] shadow-2xl">
        <div className="no-print relative border-b border-[#20242e] px-5 py-3 pr-14">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div>
              <h2 className="text-base font-bold text-[#edf1f7]">
                Coach Briefing &amp; Match Prep
              </h2>
              <p className="text-[11px] text-[#9aa3b2]">Every call shows its sample size</p>
            </div>
            <div
              role="tablist"
              aria-label="Report type"
              onKeyDown={handleTabKeys}
              className="flex rounded border border-[#20242e] bg-[#0c0e13] p-0.5 text-xs"
            >
              <button
                {...tabProps("briefing", "single", mode === "single")}
                type="button"
                onClick={() => onChangeMode("single")}
                className={`rounded px-2.5 py-1 font-medium transition ${
                  mode === "single"
                    ? "bg-[#181b22] text-[#00aeef]"
                    : "text-[#9aa3b2] hover:text-[#edf1f7]"
                }`}
              >
                Team report
              </button>
              <button
                {...tabProps("briefing", "matchprep", mode === "matchprep")}
                type="button"
                data-testid="tab-match-prep"
                disabled={matchupCandidates.length === 0}
                title={matchupCandidates.length === 0 ? "No other team on this map to prepare against" : undefined}
                onClick={() => onChangeMode("matchprep")}
                className={`rounded px-2.5 py-1 font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  mode === "matchprep"
                    ? "bg-[#181b22] text-[#00aeef]"
                    : "text-[#9aa3b2] hover:text-[#edf1f7]"
                }`}
              >
                Match prep
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close briefing dialog"
            className="absolute right-3 top-3 rounded p-2 text-[#9aa3b2] transition hover:bg-[#181b22] hover:text-[#edf1f7]"
          >
            <X size={18} />
          </button>
        </div>

        {/* A Tab stop of its own, so the arrow keys can scroll a report without any control in it. */}
        <div
          {...tabPanelProps("briefing", mode)}
          tabIndex={0}
          className="flex-1 space-y-5 overflow-y-auto p-5 focus-visible:-outline-offset-2"
        >
          {mode === "single" && isLoadingReport ? (
            <p role="status" className="text-xs text-[#9aa3b2]">
              Loading team report...
            </p>
          ) : mode === "single" ? (
            <>
              <div className="rounded-md border border-[#20242e] bg-[#0c0e13] p-4">
                <h3 className="text-sm font-bold text-[#edf1f7]">{report.headline}</h3>
                <p className="mt-1 font-mono text-[11px] text-[#9aa3b2]" data-testid="report-scope">
                  {report.scope}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-[#d0d6e0]">
                  {report.summary}
                </p>
                <p className="mt-2 text-[11px] leading-relaxed text-[#9aa3b2]">
                  {report.sourceNote}
                </p>
              </div>

              {report.keyTakeaways.length > 0 && (
                <section
                  className="rounded-md border border-[#20242e] bg-[#0c0e13] p-3.5"
                  data-testid="report-takeaways"
                >
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                    Key takeaways
                  </h4>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#edf1f7]">
                    {report.keyTakeaways.map((item, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="font-mono text-[#828b9c]">{idx + 1}.</span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {report.warnings.length > 0 && (
                <ul className="space-y-1.5" aria-label="Sample-size cautions" data-testid="report-warnings">
                  {report.warnings.map((w) => (
                    <li
                      key={w}
                      className="rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-2 text-xs leading-relaxed text-[#fbbf24]"
                    >
                      <span className="font-semibold">Caution: </span>
                      {w}
                    </li>
                  ))}
                </ul>
              )}

              {report.sections.map((section) => (
                <section key={section.title} className="space-y-2">
                  <h4 className="border-b border-[#20242e] pb-1.5 text-xs font-semibold uppercase tracking-wider text-[#9aa3b2]">
                    {section.title}
                  </h4>
                  <ul className="divide-y divide-[#20242e] rounded-md border border-[#20242e] bg-[#0c0e13] text-xs leading-relaxed text-[#d0d6e0]">
                    {section.bullets.map((bullet, idx) => (
                      <li key={idx} className="px-3.5 py-2.5">
                        {bullet}
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </>
          ) : (
            <div className="space-y-4" data-testid="match-prep-panel">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#20242e] bg-[#0c0e13] p-3.5">
                <div>
                  <h3 className="text-sm font-bold text-[#edf1f7]">
                    {matchPrepPlan?.matchupTitle ?? "Select opponent for Match Prep"}
                  </h3>
                  <p className="mt-0.5 font-mono text-[11px] text-[#9aa3b2]">
                    {isLoadingOpponent
                      ? "Loading opponent telemetry..."
                      : matchPrepPlan?.sampleSummary ?? "No plan yet."}
                  </p>
                  {matchPrepPlan && (
                    <p data-testid="plan-source" className="mt-1 text-[11px] leading-relaxed text-[#9aa3b2]">
                      Source: {matchPrepPlan.sourceSummary}. Generated {matchPrepPlan.generatedAt.slice(0, 10)}.
                    </p>
                  )}
                </div>
                <div className="no-print flex items-center gap-2">
                  <label htmlFor="matchprep-opponent" className="text-[11px] font-medium text-[#9aa3b2]">
                    Opponent:
                  </label>
                  <select
                    id="matchprep-opponent"
                    value={selectedOpponentId ?? ""}
                    onChange={(e) => onSelectOpponent(e.target.value)}
                    className="rounded border border-[#2d3342] bg-[#111318] px-2.5 py-1.5 text-xs text-[#edf1f7] focus:border-[#00aeef] focus:outline-none"
                  >
                    {matchupCandidates.map((cand) => (
                      <option key={cand.seriesId} value={cand.seriesId}>
                        {cand.teamName} ({cand.rounds} rds)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {opponentError && !matchPrepPlan && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#f43f5e]/50 bg-[#f43f5e]/10 px-3 py-2 text-xs text-[#fecdd3]"
                >
                  <span>{opponentError}</span>
                  <button
                    type="button"
                    onClick={onRetryOpponent}
                    className="rounded border border-[#2d3342] bg-[#181b22] px-3 py-1.5 font-medium text-[#edf1f7] transition hover:border-[#00aeef]"
                  >
                    Try again
                  </button>
                </div>
              )}

              {matchPrepPlan && matchPrepPlan.warnings.length > 0 && (
                <ul className="space-y-1.5">
                  {matchPrepPlan.warnings.map((w) => (
                    <li
                      key={w}
                      className="rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-3 py-2 text-xs text-[#fbbf24]"
                    >
                      <span className="font-semibold">Caution: </span>
                      {w}
                    </li>
                  ))}
                </ul>
              )}

              {matchPrepPlan && (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <CallList
                    title="Attack game plan"
                    calls={matchPrepPlan.attackCalls}
                    onShowCallOnMap={onShowCallOnMap}
                  />
                  <CallList
                    title="Defense game plan"
                    calls={matchPrepPlan.defenseCalls}
                    onShowCallOnMap={onShowCallOnMap}
                  />
                </div>
              )}
            </div>
          )}
          <p className="hidden border-t border-[#20242e] pt-3 text-[11px] print:block">
            Made with {SITE_NAME}, {SITE_HOST}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center justify-end gap-2 border-t border-[#20242e] bg-[#0c0e13] px-5 py-3">
          {copied === "blocked" && (
            <span role="alert" className="mr-auto text-xs text-[#fecdd3]">
              Copy was blocked by the browser. Use Download .md instead.
            </span>
          )}
          <button
            type="button"
            onClick={onSaveMapPng}
            disabled={isLoadingReport}
            className="flex items-center gap-1.5 rounded border border-[#2d3342] bg-[#181b22] px-3 py-1.5 text-xs font-medium text-[#edf1f7] transition enabled:hover:border-[#00aeef] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ImageIcon size={14} />
            <span>Save Map PNG</span>
          </button>

          {mode === "matchprep" && matchPrepPlan ? (
            <button
              type="button"
              data-testid="copy-discord-btn"
              onClick={() => handleCopy("discord")}
              className="flex items-center gap-1.5 rounded border border-[#2d3342] bg-[#181b22] px-3 py-1.5 text-xs font-medium text-[#edf1f7] transition hover:border-[#00aeef]"
            >
              {copied === "discord" ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied === "discord" ? "Copied for Discord" : "Copy for Discord"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleCopy("md")}
              disabled={isReportMissing}
              className="flex items-center gap-1.5 rounded border border-[#2d3342] bg-[#181b22] px-3 py-1.5 text-xs font-medium text-[#edf1f7] transition enabled:hover:border-[#00aeef] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {copied === "md" ? <Check size={14} className="text-[#10b981]" /> : <Copy size={14} />}
              <span>{copied === "md" ? "Copied Markdown" : "Copy Markdown"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            disabled={isReportMissing}
            className="flex items-center gap-1.5 rounded border border-[#2d3342] bg-[#181b22] px-3 py-1.5 text-xs font-medium text-[#edf1f7] transition enabled:hover:border-[#00aeef] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <DownloadSimple size={14} />
            <span>Download .md</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            disabled={isReportMissing}
            className="flex items-center gap-1.5 rounded bg-[#00aeef] px-3.5 py-1.5 text-xs font-semibold text-[#041019] transition enabled:hover:bg-[#38bdf8] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Printer size={14} weight="bold" />
            <span>Print / Save PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
}
