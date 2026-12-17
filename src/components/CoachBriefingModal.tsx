"use client";

import { useState } from "react";
import { Check, Copy, DownloadSimple, Printer, X } from "@phosphor-icons/react";
import type { CoachBriefingReport } from "@/domain/types";

interface CoachBriefingModalProps {
  report: CoachBriefingReport;
  onClose: () => void;
}

export function CoachBriefingModal({
  report,
  onClose,
}: CoachBriefingModalProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(report.markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([report.markdown], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sightline-report-${report.headline.replace(/^Scouting report: /, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase()}.md`;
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
      <div className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-[#2d4263] bg-[#0d1420] shadow-2xl">
        <div className="no-print flex items-center justify-between border-b border-[#1e2c42] px-5 py-3.5">
          <div>
            <h2 className="text-base font-bold text-white">
              Export scouting report
            </h2>
            <p className="font-mono text-[11px] text-[#9bb0c9]">
              Computed from the current filters · no AI service involved
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close briefing dialog"
            className="rounded p-1.5 text-[#9bb0c9] transition hover:bg-[#121c2d] hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <div className="rounded-md border border-[#00aeef]/40 bg-[#00aeef]/10 p-4">
            <h3 className="text-sm font-bold text-white">{report.headline}</h3>
            <p className="mt-1 font-mono text-[11px] text-[#9bb0c9]" data-testid="report-scope">
              {report.scope}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-[#dbeafe]">
              {report.summary}
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-[#9bb0c9]">
              {report.sourceNote}
            </p>
          </div>

          {report.keyTakeaways.length > 0 && (
            <section
              className="rounded-md border border-[#10b981]/35 bg-[#10b981]/10 p-3.5"
              data-testid="report-takeaways"
            >
              <h4 className="text-xs font-semibold uppercase tracking-wider text-[#34d399]">
                Key takeaways
              </h4>
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#e2f8f0]">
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
              <h4 className="border-b border-[#1e2c42] pb-1.5 text-xs font-semibold uppercase tracking-wider text-[#00aeef]">
                {section.title}
              </h4>
              <ul className="space-y-2 text-xs leading-relaxed text-[#cbd5e1]">
                {section.bullets.map((bullet, idx) => (
                  <li
                    key={idx}
                    className="rounded border border-[#1e2c42] bg-[#090f19] px-3 py-2"
                  >
                    {bullet}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="no-print flex flex-wrap items-center justify-end gap-2 border-t border-[#1e2c42] bg-[#0a101a] px-5 py-3">
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 rounded border border-[#2d4263] bg-[#121c2d] px-3 py-1.5 text-xs font-medium text-white transition hover:border-[#00aeef]"
          >
            {copied ? <Check size={14} className="text-[#10b981]" /> : <Copy size={14} />}
            <span>{copied ? "Copied Markdown" : "Copy Markdown"}</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1.5 rounded border border-[#2d4263] bg-[#121c2d] px-3 py-1.5 text-xs font-medium text-white transition hover:border-[#00aeef]"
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
