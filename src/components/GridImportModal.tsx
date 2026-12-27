"use client";

import { useEffect, useRef, useState } from "react";
import { Database, UploadSimple, WarningCircle, X } from "@phosphor-icons/react";
import { useModalDialog } from "@/components/useModalDialog";
import { SAMPLE_GRID_JSONL } from "@/data/gridAdapter";
import { COORDINATE_FRAME_NOTE } from "@/domain/importedSeries";
import type { SeriesTelemetry, TacticalMapBlueprint } from "@/domain/types";

export const IMPORT_BUTTON_ID = "import-btn";

interface GridImportModalProps {
  onImportSuccess: (series: SeriesTelemetry, blueprint: TacticalMapBlueprint) => void;
  onClose: () => void;
}

export function GridImportModal({
  onImportSuccess,
  onClose,
}: GridImportModalProps) {
  const dialogRef = useModalDialog(onClose, IMPORT_BUTTON_ID);
  const [rawJsonl, setRawJsonl] = useState(SAMPLE_GRID_JSONL);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [errorsTruncated, setErrorsTruncated] = useState(false);

  // Closing the dialog cancels the upload: a late answer must not replace the board.
  const pendingImport = useRef<AbortController | null>(null);
  useEffect(() => () => pendingImport.current?.abort(), []);

  const handleImport = async () => {
    const controller = new AbortController();
    pendingImport.current = controller;
    setIsSubmitting(true);
    setErrors([]);
    setErrorsTruncated(false);
    try {
      const response = await fetch("/api/grid/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "jsonl", payload: rawJsonl }),
        signal: controller.signal,
      });

      const data = (await response.json()) as {
        series?: SeriesTelemetry;
        blueprint?: TacticalMapBlueprint;
        details?: string[];
        truncated?: boolean;
        error?: string;
      };
      if (controller.signal.aborted) return;

      if (!response.ok || !data.series || !data.blueprint) {
        setErrors(
          data.details && data.details.length > 0
            ? data.details
            : [data.error ?? "Failed to validate GRID JSONL payload."]
        );
        setErrorsTruncated(Boolean(data.truncated));
        return;
      }

      onImportSuccess(data.series, data.blueprint);
      onClose();
    } catch {
      if (controller.signal.aborted) return;
      setErrors(["Network error while contacting /api/grid/import."]);
    } finally {
      setIsSubmitting(false);
    }
  };

  // A click on the backdrop does not close this dialog: it would throw away pasted text.
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Import GRID Esports JSONL Telemetry"
      tabIndex={-1}
      className="outline-none fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-[#2d3342] bg-[#111318] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#20242e] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Database size={18} className="text-[#00aeef]" />
            <div>
              <h2 className="text-base font-bold text-[#edf1f7]">
                GRID Esports JSONL Telemetry Adapter
              </h2>
              <p className="font-mono text-[11px] text-[#9aa3b2]">
                Validated via Zod · Uploads are labeled IMPORTED (unverified), not real GRID data
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import dialog"
            className="rounded p-1.5 text-[#9aa3b2] transition hover:bg-[#181b22] hover:text-[#edf1f7]"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          <p className="rounded border border-[#f59e0b]/35 bg-[#f59e0b]/8 px-3 py-2 text-[11px] leading-relaxed text-[#fde68a]">
            The pre-filled payload below uses illustrative fictional sample records (Sample Scrim Team A / SniperOne) to demonstrate the JSONL schema.
          </p>
          <p data-testid="coordinate-frame" className="text-[11px] leading-relaxed text-[#9aa3b2]">
            {COORDINATE_FRAME_NOTE}
          </p>
          <div className="flex items-center justify-between">
            <label
              htmlFor="grid-jsonl-input"
              className="text-xs font-semibold text-[#d0d6e0]"
            >
              Chronological JSONL Event Payload
            </label>
            <button
              type="button"
              onClick={() => {
                setRawJsonl(SAMPLE_GRID_JSONL);
                setErrors([]);
              }}
              className="font-mono text-[11px] text-[#00aeef] hover:underline"
            >
              Load Sample Scrim JSONL
            </button>
          </div>

          <textarea
            id="grid-jsonl-input"
            value={rawJsonl}
            onChange={(e) => setRawJsonl(e.target.value)}
            rows={12}
            spellCheck={false}
            className="w-full rounded border border-[#2d3342] bg-[#0a0b0e] p-3 font-mono text-[11px] leading-relaxed text-[#dbeafe] focus:border-[#00aeef] focus:outline-none"
          />

          {errors.length > 0 && (
            <div
              role="alert"
              className="space-y-1 rounded border border-[#f43f5e]/50 bg-[#f43f5e]/10 p-3 text-xs text-[#fecdd3]"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <WarningCircle size={15} />
                <span>Schema Validation Errors</span>
              </div>
              {errors.map((err, idx) => (
                <div key={idx} className="font-mono text-[11px]">
                  {err}
                </div>
              ))}
              {errorsTruncated && (
                <p className="pt-1 font-semibold">
                  Only the first {errors.length} problems are listed. Fix these and validate again.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#20242e] bg-[#0c0e13] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[#2d3342] bg-[#181b22] px-3.5 py-1.5 text-xs font-medium text-[#d0d6e0] transition hover:text-[#edf1f7]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={isSubmitting}
            className="flex items-center gap-1.5 rounded bg-[#00aeef] px-4 py-1.5 text-xs font-semibold text-[#041019] transition hover:bg-[#38bdf8] disabled:opacity-50"
          >
            <UploadSimple size={14} weight="bold" />
            <span>{isSubmitting ? "Validating..." : "Validate & Load Series"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
