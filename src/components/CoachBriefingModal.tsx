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
    a.download = "sightline-prematch-dossier.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pre-Match Coach Dossier"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-[#2d4263] bg-[#0d1420] shadow-2xl">
        <div className="no-print flex items-center justify-between border-b border-[#1e2c42] px-5 py-3.5">
          <div>
            <h2 className="text-base font-bold text-white">
              Pre-Match Coach Dossier
            </h2>
            <p className="font-mono text-[11px] text-[#9bb0c9]">
              Deterministic spatial intelligence report · Zero external LLM key required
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
            <p className="mt-1.5 text-xs leading-relaxed text-[#dbeafe]">
              {report.summary}
            </p>
          </div>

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
