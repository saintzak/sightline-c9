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
import type { CoachBriefingReport } from "@/domain/types";
import type { SeriesCatalogEntry } from "@/domain/seriesSources";
import type { MatchPrepCall, MatchPrepGamePlan } from "@/domain/engines/matchPrep";

type ModalTab = "single" | "matchprep";

interface CoachBriefingModalProps {
  report: CoachBriefingReport;
  matchupCandidates: SeriesCatalogEntry[];
  selectedOpponentId: string | null;
  matchPrepPlan: MatchPrepGamePlan | null;
  isLoadingOpponent: boolean;
  initialMode?: ModalTab;
  onSelectOpponent: (seriesId: string) => void;
  onShowCallOnMap?: (call: MatchPrepCall) => void;
  onSaveMapPng: () => void;
  onClose: () => void;
}

export function CoachBriefingModal({
  report,
  matchupCandidates,
  selectedOpponentId,
  matchPrepPlan,
  isLoadingOpponent,
  initialMode = "single",
  onSelectOpponent,
  onShowCallOnMap,
  onSaveMapPng,
  onClose,
}: CoachBriefingModalProps) {
  const [mode, setMode] = useState<ModalTab>(
    initialMode === "matchprep" && matchupCandidates.length > 0 ? "matchprep" : "single"
  );
  const [copied, setCopied] = useState<"none" | "md" | "discord">("none");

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
      setCopied("none");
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
      role="dialog"
      aria-modal="true"
      aria-label="Scouting report"
      className="print-report fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-[#2d3342] bg-[#111318] shadow-2xl">
        <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-[#20242e] px-5 py-3">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h2 className="text-base font-bold text-[#edf1f7]">
                Coach Briefing &amp; Match Prep
              </h2>
              <p className="font-mono text-[11px] text-[#9aa3b2]">
                Deterministic plans backed by exact sample counts
              </p>
            </div>
            <div className="flex rounded border border-[#20242e] bg-[#0c0e13] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode("single")}
                className={`rounded px-2.5 py-1 font-medium transition ${
                  mode === "single"
                    ? "bg-[#181b22] text-[#00aeef]"
                    : "text-[#9aa3b2] hover:text-[#edf1f7]"
                }`}
              >
                Single-Team Report
              </button>
              <button
                type="button"
                data-testid="tab-match-prep"
                disabled={matchupCandidates.length === 0}
                onClick={() => setMode("matchprep")}
                className={`rounded px-2.5 py-1 font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                  mode === "matchprep"
                    ? "bg-[#181b22] text-[#10b981]"
                    : "text-[#9aa3b2] hover:text-[#edf1f7]"
                }`}
              >
                Match Prep Game Plan
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close briefing dialog"
            className="rounded p-1.5 text-[#9aa3b2] transition hover:bg-[#181b22] hover:text-[#edf1f7]"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {mode === "single" ? (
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
                  className="rounded-md border border-[#20242e] border-l-[#10b981] bg-[#0c0e13] p-3.5"
                  data-testid="report-takeaways"
                >
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-[#34d399]">
                    Key takeaways
                  </h4>
                  <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#edf1f7]">
                    {report.keyTakeaways.map((item, idx) => (
                      <li key={idx} className="flex gap-2">
                        <span className="font-mono text-[#34d399]">{idx + 1}.</span>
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
                  <h4 className="border-b border-[#20242e] pb-1.5 text-xs font-semibold uppercase tracking-wider text-[#00aeef]">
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
                      : matchPrepPlan?.sampleSummary ?? "Pick another team on the same map."}
                  </p>
                </div>
                <div className="no-print flex items-center gap-2">
                  <label htmlFor="matchprep-opponent" className="text-[11px] font-medium text-[#9aa3b2]">
                    Opponent:
                  </label>
                  <select
                    id="matchprep-opponent"
                    value={selectedOpponentId ?? ""}
                    onChange={(e) => onSelectOpponent(e.target.value)}
                    className="rounded border border-[#2d3342] bg-[#111318] px-2.5 py-1.5 text-xs text-[#edf1f7] focus:border-[#10b981] focus:outline-none"
                  >
                    {matchupCandidates.map((cand) => (
                      <option key={cand.seriesId} value={cand.seriesId}>
                        {cand.teamName} ({cand.rounds} rds)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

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
                  <section className="space-y-2.5 rounded-md border border-[#20242e] bg-[#0c0e13] p-4">
                    <h4 className="border-b border-[#20242e] pb-1.5 text-xs font-semibold uppercase tracking-wider text-[#10b981]">
                      Attack Game Plan ({matchPrepPlan.attackCalls.length} Calls)
                    </h4>
                    <div className="space-y-3">
                      {matchPrepPlan.attackCalls.map((call, idx) => (
                        <div key={idx} className="rounded border border-[#20242e] bg-[#111318] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="rounded bg-[#10b981]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#34d399]">
                              {call.tag}
                            </span>
                            <span className="font-mono text-[10px] text-[#9aa3b2]">
                              {call.evidence}
                            </span>
                          </div>
                          <div className="mt-1.5 text-xs font-semibold text-[#edf1f7]">
                            {idx + 1}. {call.title}
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-[#d0d6e0]">
                            {call.detail}
                          </p>
                          {onShowCallOnMap && call.targetSeriesId && (
                            <button
                              type="button"
                              data-testid="show-on-map-btn"
                              onClick={() => onShowCallOnMap(call)}
                              className="no-print mt-2 inline-flex items-center gap-1 rounded border border-[#10b981]/40 bg-[#10b981]/10 px-2 py-1 font-mono text-[10px] font-semibold text-[#34d399] transition hover:bg-[#10b981]/20"
                            >
                              <MapPin size={12} weight="bold" />
                              <span>Show on map</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="space-y-2.5 rounded-md border border-[#20242e] bg-[#0c0e13] p-4">
                    <h4 className="border-b border-[#20242e] pb-1.5 text-xs font-semibold uppercase tracking-wider text-[#00aeef]">
                      Defense Game Plan ({matchPrepPlan.defenseCalls.length} Calls)
                    </h4>
                    <div className="space-y-3">
                      {matchPrepPlan.defenseCalls.map((call, idx) => (
                        <div key={idx} className="rounded border border-[#20242e] bg-[#111318] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="rounded bg-[#00aeef]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#38bdf8]">
                              {call.tag}
                            </span>
                            <span className="font-mono text-[10px] text-[#9aa3b2]">
                              {call.evidence}
                            </span>
                          </div>
                          <div className="mt-1.5 text-xs font-semibold text-[#edf1f7]">
                            {idx + 1}. {call.title}
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-[#d0d6e0]">
                            {call.detail}
                          </p>
                          {onShowCallOnMap && call.targetSeriesId && (
                            <button
                              type="button"
                              data-testid="show-on-map-btn"
                              onClick={() => onShowCallOnMap(call)}
                              className="no-print mt-2 inline-flex items-center gap-1 rounded border border-[#00aeef]/40 bg-[#00aeef]/10 px-2 py-1 font-mono text-[10px] font-semibold text-[#38bdf8] transition hover:bg-[#00aeef]/20"
                            >
                              <MapPin size={12} weight="bold" />
                              <span>Show on map</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="no-print flex flex-wrap items-center justify-end gap-2 border-t border-[#20242e] bg-[#0c0e13] px-5 py-3">
          <button
            type="button"
            onClick={onSaveMapPng}
            className="flex items-center gap-1.5 rounded border border-[#2d3342] bg-[#181b22] px-3 py-1.5 text-xs font-medium text-[#edf1f7] transition hover:border-[#00aeef]"
          >
            <ImageIcon size={14} />
            <span>Save Map PNG</span>
          </button>

          {mode === "matchprep" && matchPrepPlan ? (
            <button
              type="button"
              data-testid="copy-discord-btn"
              onClick={() => handleCopy("discord")}
              className="flex items-center gap-1.5 rounded border border-[#10b981]/50 bg-[#10b981]/12 px-3 py-1.5 text-xs font-semibold text-[#34d399] transition hover:bg-[#10b981]/20"
            >
              {copied === "discord" ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied === "discord" ? "Copied for Discord" : "Copy for Discord"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleCopy("md")}
              className="flex items-center gap-1.5 rounded border border-[#2d3342] bg-[#181b22] px-3 py-1.5 text-xs font-medium text-[#edf1f7] transition hover:border-[#00aeef]"
            >
              {copied === "md" ? <Check size={14} className="text-[#10b981]" /> : <Copy size={14} />}
              <span>{copied === "md" ? "Copied Markdown" : "Copy Markdown"}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1.5 rounded border border-[#2d3342] bg-[#181b22] px-3 py-1.5 text-xs font-medium text-[#edf1f7] transition hover:border-[#00aeef]"
          >
            <DownloadSimple size={14} />
            <span>Download .md</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 rounded bg-[#00aeef] px-3.5 py-1.5 text-xs font-semibold text-[#041019] transition hover:bg-[#38bdf8]"
          >
            <Printer size={14} weight="bold" />
            <span>Print / Save PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
}
