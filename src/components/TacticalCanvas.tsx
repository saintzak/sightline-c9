"use client";

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type {
  CounterPin,
  CounterPinKind,
  CounterSimResult,
  KdeHeatmapGrid,
  OperatorAnchorProfile,
  SignatureSetupCluster,
  TacticalMapBlueprint,
  UtilityCategory,
  UtilityEvent,
  Vec2,
} from "@/domain/types";
import { findNearestCallout } from "@/domain/maps/blueprints";
import { isStartArea } from "@/domain/maps/siteLetters";
import { buildVisualWallLoops } from "@/domain/maps/wallLoops";
import {
  rayCircleIntersection,
  raySegmentIntersection,
} from "@/domain/engines/sightlineRaycast";
import {
  layoutLabels,
  type LabelInput,
  type LabelKind,
  type LabelRect,
} from "@/domain/render/labelLayout";

export interface CanvasLayerVisibility {
  blueprint: boolean;
  heatmap: boolean;
  utilityVectors: boolean;
  operatorCones: boolean;
  counterPins: boolean;
}

export type CanvasToolMode = "inspect" | CounterPinKind;

export interface MapExportMeta {
  title: string;
  subtitle: string;
  /** Where the numbers come from; printed on the image because it travels without the app. */
  source: string;
}

interface TacticalCanvasProps {
  blueprint: TacticalMapBlueprint;
  heatmap: KdeHeatmapGrid;
  utilityEvents: UtilityEvent[];
  operatorAnchors: OperatorAnchorProfile[];
  counterPins: CounterPin[];
  counterSim: CounterSimResult;
  layers: CanvasLayerVisibility;
  toolMode: CanvasToolMode;
  selectedSetup: SignatureSetupCluster | null;
  /** Spot to ring in the selection colour, such as the setup or area a game plan call names. */
  highlight?: MapHighlight | null;
  selectedAnchorId: string | null;
  isSnapshot?: boolean;
  exportRef?: MutableRefObject<((meta: MapExportMeta) => string | null) | null>;
  onPlacePin: (x: number, y: number) => void;
  onRemovePin: (pinId: string) => void;
  onSelectAnchor: (anchorId: string | null) => void;
}

const CATEGORY_COLORS: Record<UtilityCategory, string> = {
  smoke: "#00aeef",
  flash: "#f59e0b",
  recon: "#22d3ee",
  sentinel: "#818cf8",
  molly: "#f43f5e",
};

const PIN_RADIUS_BY_KIND: Record<CounterPinKind, number> = {
  smoke: 0.068,
  flash: 0.045,
  recon: 0.082,
};

type ColorStop = [number, number, number, number, number];

const HEATMAP_STOPS: ColorStop[] = [
  [0.0, 30, 64, 110, 0],
  [0.02, 30, 64, 110, 0],
  [0.18, 32, 70, 118, 150],
  [0.42, 38, 102, 160, 178],
  [0.64, 62, 141, 199, 196],
  [0.82, 120, 184, 226, 208],
  [1.0, 191, 224, 245, 220],
];

// Precomputed 256-entry sequential LUT: one blue hue, dark to light, so density never shares a color with
// the rose Operator lines or the emerald smoke cuts drawn on top of it.
const HEATMAP_LUT = (() => {
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i += 1) {
    const t = i / 255;
    let lo = HEATMAP_STOPS[0]!;
    let hi = HEATMAP_STOPS[HEATMAP_STOPS.length - 1]!;
    for (let s = 0; s < HEATMAP_STOPS.length - 1; s += 1) {
      const curr = HEATMAP_STOPS[s]!;
      const next = HEATMAP_STOPS[s + 1]!;
      if (t >= curr[0] && t <= next[0]) {
        lo = curr;
        hi = next;
        break;
      }
    }
    const span = Math.max(1e-6, hi[0] - lo[0]);
    const k = (t - lo[0]) / span;
    const base = i * 4;
    lut[base] = Math.round(lo[1] + (hi[1] - lo[1]) * k);
    lut[base + 1] = Math.round(lo[2] + (hi[2] - lo[2]) * k);
    lut[base + 2] = Math.round(lo[3] + (hi[3] - lo[3]) * k);
    lut[base + 3] = Math.round(lo[4] + (hi[4] - lo[4]) * k);
  }
  return lut;
})();

export interface MapHighlight {
  zone: string;
  /** Left out when the zone is already marked, for example by a selected Operator diamond. */
  point?: Vec2;
}

const HIGHLIGHT_RADIUS = 0.075;

function classifyCalloutKind(name: string, emphasis?: "site" | "lane"): LabelKind {
  if (emphasis === "site") return "site";
  if (isStartArea(name)) return "spawn";
  if (/^mid\b/i.test(name)) return "mid";
  return "lane";
}

function buildRoundedLoopPath(path: Path2D, ring: Vec2[], toPx: (v: number) => number): void {
  if (ring.length < 3) return;
  path.moveTo(toPx(ring[0]!.x), toPx(ring[0]!.y));
  for (let i = 1; i < ring.length; i += 1) {
    path.lineTo(toPx(ring[i]!.x), toPx(ring[i]!.y));
  }
  path.closePath();
}

export function TacticalCanvas({
  blueprint,
  heatmap,
  utilityEvents,
  operatorAnchors,
  counterPins,
  counterSim,
  layers,
  toolMode,
  selectedSetup,
  highlight = null,
  selectedAnchorId,
  isSnapshot = false,
  exportRef,
  onPlacePin,
  onRemovePin,
  onSelectAnchor,
}: TacticalCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const hoverCoordRef = useRef<Vec2 | null>(null);
  const hudTextRef = useRef<HTMLSpanElement>(null);
  const canvasSizeRef = useRef<number>(520);
  const rafRef = useRef<number | null>(null);

  const [fontsVersion, setFontsVersion] = useState(0);
  const [resolvedFonts, setResolvedFonts] = useState<{ display: string; mono: string }>({
    display: `"Space Grotesk", sans-serif`,
    mono: `"JetBrains Mono", monospace`,
  });

  // Resolve hashed Next.js local font families and trigger redraw once fonts finish loading.
  useEffect(() => {
    const syncFonts = () => {
      const style = getComputedStyle(document.documentElement);
      const displayVar = style.getPropertyValue("--font-space-grotesk").trim();
      const monoVar = style.getPropertyValue("--font-jetbrains-mono").trim();
      setResolvedFonts({
        display: displayVar ? `${displayVar}, sans-serif` : `"Space Grotesk", sans-serif`,
        mono: monoVar ? `${monoVar}, monospace` : `"JetBrains Mono", monospace`,
      });
      setFontsVersion((v) => v + 1);
    };

    syncFonts();
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) syncFonts();
    });
    // A font weight used only on the canvas starts loading after the first draw, so `ready` can be too early.
    document.fonts?.addEventListener("loadingdone", syncFonts);
    return () => {
      cancelled = true;
      document.fonts?.removeEventListener("loadingdone", syncFonts);
    };
  }, []);

  // Precompute simplified closed wall loops (pure geometry; null for hand-drawn schematics).
  const visualWalls = useMemo(
    () => buildVisualWallLoops(blueprint.wallSegments),
    [blueprint.wallSegments]
  );

  // Precompute 4x smoothed offscreen bitmap once per heatmap change instead of on every pointer move.
  const heatmapBitmap = useMemo(() => {
    if (typeof document === "undefined" || !heatmap.values.some((v) => v > 0)) return null;
    const rawCanvas = document.createElement("canvas");
    rawCanvas.width = heatmap.gridSize;
    rawCanvas.height = heatmap.gridSize;
    const rawCtx = rawCanvas.getContext("2d");
    if (!rawCtx) return null;

    // Separable 1-pass [0.25, 0.5, 0.25] scalar smoothing + gamma 1.48 breaks quantized broad plateaus into readable gradients while keeping dense peaks crisp.
    const n = heatmap.gridSize;
    const cellCount = n * n;
    const raw = new Float32Array(cellCount);
    const tmp = new Float32Array(cellCount);
    const smooth = new Float32Array(cellCount);
    let rawMax = 1e-6;
    for (let i = 0; i < cellCount; i += 1) {
      const clamped = Math.min(1, Math.max(0, heatmap.values[i] ?? 0));
      raw[i] = clamped;
      if (clamped > rawMax) rawMax = clamped;
    }
    for (let y = 0; y < n; y += 1) {
      const rowOffset = y * n;
      for (let x = 0; x < n; x += 1) {
        const l = raw[rowOffset + Math.max(0, x - 1)] ?? 0;
        const c = raw[rowOffset + x] ?? 0;
        const r = raw[rowOffset + Math.min(n - 1, x + 1)] ?? 0;
        tmp[rowOffset + x] = 0.25 * l + 0.5 * c + 0.25 * r;
      }
    }
    for (let y = 0; y < n; y += 1) {
      const uRow = Math.max(0, y - 1) * n;
      const cRow = y * n;
      const dRow = Math.min(n - 1, y + 1) * n;
      for (let x = 0; x < n; x += 1) {
        const u = tmp[uRow + x] ?? 0;
        const c = tmp[cRow + x] ?? 0;
        const d = tmp[dRow + x] ?? 0;
        smooth[cRow + x] = 0.25 * u + 0.5 * c + 0.25 * d;
      }
    }

    const img = rawCtx.createImageData(n, n);
    for (let i = 0; i < cellCount; i += 1) {
      const blended = Math.min(1, (0.35 * (raw[i] ?? 0) + 0.65 * (smooth[i] ?? 0)) / rawMax);
      const stretched = blended <= 0.03 ? 0 : Math.pow(blended, 1.48);
      const lutIdx = Math.round(stretched * 255) * 4;
      const p = i * 4;
      img.data[p] = HEATMAP_LUT[lutIdx] ?? 0;
      img.data[p + 1] = HEATMAP_LUT[lutIdx + 1] ?? 0;
      img.data[p + 2] = HEATMAP_LUT[lutIdx + 2] ?? 0;
      img.data[p + 3] = HEATMAP_LUT[lutIdx + 3] ?? 0;
    }
    rawCtx.putImageData(img, 0, 0);

    const smoothCanvas = document.createElement("canvas");
    smoothCanvas.width = heatmap.gridSize * 4;
    smoothCanvas.height = heatmap.gridSize * 4;
    const smoothCtx = smoothCanvas.getContext("2d");
    if (!smoothCtx) return rawCanvas;
    smoothCtx.imageSmoothingEnabled = true;
    smoothCtx.imageSmoothingQuality = "high";
    smoothCtx.drawImage(rawCanvas, 0, 0, smoothCanvas.width, smoothCanvas.height);
    return smoothCanvas;
  }, [heatmap]);

  const drawHoverOverlay = () => {
    const overlay = overlayCanvasRef.current;
    if (!overlay) return;
    const size = canvasSizeRef.current;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (overlay.width !== Math.round(size * dpr) || overlay.height !== Math.round(size * dpr)) {
      overlay.width = Math.round(size * dpr);
      overlay.height = Math.round(size * dpr);
      overlay.style.width = `${size}px`;
      overlay.style.height = `${size}px`;
    }

    const ctx = overlay.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    const hover = hoverCoordRef.current;
    if (hover && toolMode !== "inspect") {
      const hx = hover.x * size;
      const hy = hover.y * size;
      const radius = PIN_RADIUS_BY_KIND[toolMode] * size;
      ctx.beginPath();
      ctx.arc(hx, hy, radius, 0, Math.PI * 2);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle =
        toolMode === "smoke"
          ? "#10b981"
          : toolMode === "flash"
            ? "#f59e0b"
            : "#22d3ee";
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
      ctx.fill();
    }
    ctx.restore();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const drawMain = () => {
      const rect = container.getBoundingClientRect();
      const size = Math.max(300, Math.min(rect.width, rect.height));
      canvasSizeRef.current = size;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (canvas.width !== Math.round(size * dpr) || canvas.height !== Math.round(size * dpr)) {
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
        canvas.style.width = `${size}px`;
        canvas.style.height = `${size}px`;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      const toPx = (v: number) => v * size;

      // 1. Obsidian map well + subtle reference grid
      ctx.fillStyle = "#0b0d12";
      ctx.fillRect(0, 0, size, size);

      ctx.strokeStyle = "rgba(255, 255, 255, 0.035)";
      ctx.lineWidth = 1;
      const gridStep = size / 10;
      for (let i = 1; i < 10; i += 1) {
        const pos = Math.round(i * gridStep) + 0.5;
        ctx.beginPath();
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, size);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, pos);
        ctx.lineTo(size, pos);
        ctx.stroke();
      }

      // Build unified floor and wall paths: use evenodd simplified loops when cleanly non-crossing,
      // otherwise fill/clip via raw floorPolygons while still stroking smoothed wall loops.
      const wallPath = new Path2D();
      if (visualWalls) {
        for (const loop of visualWalls.loops) {
          buildRoundedLoopPath(wallPath, loop, toPx);
        }
      }

      const floorPath = new Path2D();
      const useEvenOddLoopFill = Boolean(visualWalls?.safeEvenOdd);
      if (useEvenOddLoopFill && visualWalls) {
        for (const loop of visualWalls.loops) {
          buildRoundedLoopPath(floorPath, loop, toPx);
        }
      } else {
        for (const poly of blueprint.floorPolygons) {
          buildRoundedLoopPath(floorPath, poly, toPx);
        }
      }
      const fillRule: CanvasFillRule = useEvenOddLoopFill ? "evenodd" : "nonzero";

      // 2. Map Floor & Site Zones
      if (layers.blueprint) {
        ctx.fillStyle = "rgba(22, 26, 35, 0.96)";
        ctx.fill(floorPath, fillRule);

        // Subtle inner edge tint using floor clip (no polygon offsetting needed)
        ctx.save();
        ctx.clip(floorPath, fillRule);
        ctx.strokeStyle = "rgba(148, 163, 184, 0.05)";
        ctx.lineWidth = 6;
        ctx.stroke(visualWalls ? wallPath : floorPath);
        ctx.restore();

        for (const zone of blueprint.siteZones) {
          if (zone.points.length < 3) continue;
          ctx.beginPath();
          zone.points.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(toPx(pt.x), toPx(pt.y));
            else ctx.lineTo(toPx(pt.x), toPx(pt.y));
          });
          ctx.closePath();
          ctx.fillStyle =
            zone.kind === "site"
              ? "rgba(208, 214, 224, 0.05)"
              : "rgba(148, 163, 184, 0.045)";
          ctx.fill();
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle =
            zone.kind === "site"
              ? "rgba(208, 214, 224, 0.4)"
              : "rgba(148, 163, 184, 0.22)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 3. Utility Density Heatmap (clipped to the floor footprint when blueprint is shown)
      if (layers.heatmap && heatmapBitmap) {
        ctx.save();
        if (layers.blueprint) {
          ctx.clip(floorPath, fillRule);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.globalCompositeOperation = "source-over";
        ctx.drawImage(heatmapBitmap, 0, 0, size, size);
        ctx.restore();

        heatmap.hotspots.forEach((peak) => {
          const px = toPx(peak.x);
          const py = toPx(peak.y);
          ctx.save();
          ctx.beginPath();
          ctx.arc(px, py, 7, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();
        });
      }

      // 4. Operator Raycast Sightline Cones
      if (layers.operatorCones) {
        const impactById = new Map(
          counterSim.anchorImpacts.map((imp) => [imp.anchorId, imp])
        );

        for (const anchor of operatorAnchors) {
          const isSelected = selectedAnchorId === anchor.id;
          const isDimmed = selectedAnchorId !== null && !isSelected;
          const impact = impactById.get(anchor.id);
          const hasOcclusion = (impact?.smokeOccludedPct ?? 0) > 1;
          const hasBins = Boolean(anchor.duelAngleBins && anchor.duelAngleBins.length > 0);

          const basePoly = anchor.sightline.baselinePolygon;
          if (basePoly.length >= 3) {
            ctx.beginPath();
            basePoly.forEach((pt, idx) => {
              if (idx === 0) ctx.moveTo(toPx(pt.x), toPx(pt.y));
              else ctx.lineTo(toPx(pt.x), toPx(pt.y));
            });
            ctx.closePath();

            if (hasOcclusion) {
              ctx.fillStyle = isDimmed
                ? "rgba(16, 185, 129, 0.07)"
                : "rgba(16, 185, 129, 0.18)";
              ctx.fill();
              if (!hasBins) {
                ctx.save();
                ctx.setLineDash([4, 3]);
                ctx.strokeStyle = "rgba(16, 185, 129, 0.55)";
                ctx.lineWidth = 1;
                ctx.stroke();
                ctx.restore();
              }
            } else {
              const grad = ctx.createRadialGradient(
                toPx(anchor.anchor.x),
                toPx(anchor.anchor.y),
                2,
                toPx(anchor.anchor.x),
                toPx(anchor.anchor.y),
                size * 0.44
              );
              const coneFillTop = hasBins
                ? layers.heatmap && heatmapBitmap
                  ? 0.1
                  : 0.2
                : layers.heatmap && heatmapBitmap
                  ? 0.14
                  : 0.34;
              const coneFillDim = hasBins
                ? layers.heatmap && heatmapBitmap
                  ? 0.05
                  : 0.08
                : layers.heatmap && heatmapBitmap
                  ? 0.06
                  : 0.12;
              grad.addColorStop(
                0,
                isDimmed
                  ? `rgba(244, 63, 94, ${coneFillDim})`
                  : `rgba(244, 63, 94, ${coneFillTop})`
              );
              grad.addColorStop(
                1,
                isDimmed ? "rgba(244, 63, 94, 0.01)" : "rgba(244, 63, 94, 0.03)"
              );
              ctx.fillStyle = grad;
              ctx.fill();
              if (isSelected || !hasBins) {
                ctx.strokeStyle = isSelected
                  ? "rgba(244, 63, 94, 0.7)"
                  : "rgba(244, 63, 94, 0.28)";
                ctx.lineWidth = 1;
                ctx.stroke();
              }
            }
          }

          if (hasOcclusion && impact && impact.counteredPolygon.length >= 3) {
            ctx.beginPath();
            impact.counteredPolygon.forEach((pt, idx) => {
              if (idx === 0) ctx.moveTo(toPx(pt.x), toPx(pt.y));
              else ctx.lineTo(toPx(pt.x), toPx(pt.y));
            });
            ctx.closePath();
            ctx.fillStyle = isDimmed
              ? "rgba(244, 63, 94, 0.06)"
              : hasBins
                ? "rgba(244, 63, 94, 0.14)"
                : "rgba(244, 63, 94, 0.3)";
            ctx.fill();
            if (!hasBins) {
              ctx.strokeStyle = "rgba(244, 63, 94, 0.7)";
              ctx.lineWidth = 1.2;
              ctx.stroke();
            }
          }

          // Render real 30-degree n>=3 duel rays (rose open -> emerald cut at smoke rim).
          const smokePins = counterPins.filter((pin) => pin.kind === "smoke");
          for (const bin of anchor.duelAngleBins ?? []) {
            if (
              !Number.isFinite(bin.angleDeg) ||
              !Number.isFinite(bin.count) ||
              bin.count <= 0 ||
              !Number.isFinite(bin.medianDist) ||
              bin.medianDist <= 0
            ) {
              continue;
            }
            const angleRad = (bin.angleDeg * Math.PI) / 180;
            const dir = { x: Math.cos(angleRad), y: Math.sin(angleRad) };
            let wallDist = Number.POSITIVE_INFINITY;
            for (const wall of blueprint.wallSegments) {
              const hit = raySegmentIntersection(anchor.anchor, dir, wall);
              if (hit !== null && hit > 1e-4 && hit < wallDist) {
                wallDist = hit;
              }
            }
            let smokeDist = Number.POSITIVE_INFINITY;
            for (const pin of smokePins) {
              const hit = rayCircleIntersection(
                anchor.anchor,
                dir,
                { x: pin.x, y: pin.y },
                pin.radius
              );
              if (hit !== null && hit < smokeDist) {
                smokeDist = hit;
              }
            }
            const rayEndDist = Math.min(bin.medianDist, wallDist);
            if (!Number.isFinite(rayEndDist) || rayEndDist <= 0) continue;

            const isCut = smokeDist <= bin.medianDist && smokeDist < wallDist;
            const width =
              Math.min(4, 1.8 + Math.log2(bin.count) * 0.85) +
              (isSelected ? 0.6 : 0);
            const ax = toPx(anchor.anchor.x);
            const ay = toPx(anchor.anchor.y);
            const ex = toPx(anchor.anchor.x + dir.x * rayEndDist);
            const ey = toPx(anchor.anchor.y + dir.y * rayEndDist);

            ctx.save();
            ctx.globalAlpha = isDimmed ? 0.35 : 1;
            ctx.lineCap = "round";

            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(ex, ey);
            ctx.strokeStyle = "rgba(11, 13, 18, 0.8)";
            ctx.lineWidth = width + 3;
            ctx.stroke();

            if (!isCut) {
              ctx.beginPath();
              ctx.moveTo(ax, ay);
              ctx.lineTo(ex, ey);
              ctx.strokeStyle = "#f43f5e";
              ctx.lineWidth = width;
              ctx.stroke();

              ctx.beginPath();
              ctx.arc(ex, ey, 2.5, 0, Math.PI * 2);
              ctx.fillStyle = "#f43f5e";
              ctx.fill();
            } else {
              const hx = toPx(anchor.anchor.x + dir.x * smokeDist);
              const hy = toPx(anchor.anchor.y + dir.y * smokeDist);

              ctx.beginPath();
              ctx.moveTo(ax, ay);
              ctx.lineTo(hx, hy);
              ctx.strokeStyle = "#f43f5e";
              ctx.lineWidth = width;
              ctx.stroke();

              ctx.beginPath();
              ctx.setLineDash([4, 3]);
              ctx.moveTo(hx, hy);
              ctx.lineTo(ex, ey);
              ctx.strokeStyle = "#34d399";
              ctx.lineWidth = width;
              ctx.stroke();
              ctx.setLineDash([]);

              ctx.beginPath();
              ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
              ctx.fillStyle = "#10b981";
              ctx.fill();
              ctx.strokeStyle = "#ffffff";
              ctx.lineWidth = 1.2;
              ctx.stroke();
            }
            ctx.restore();
          }
        }
      }

      // 5. Utility Vectors & Landing Radii
      if (layers.utilityVectors) {
        const highlightedIds = new Set(
          selectedSetup?.sampleEvents.map((e) => e.id) ?? []
        );

        for (const ev of utilityEvents) {
          const isHighlighted =
            selectedSetup !== null && highlightedIds.has(ev.id);
          const isDimmed = selectedSetup !== null && !isHighlighted;
          const color = CATEGORY_COLORS[ev.category];
          const ox = toPx(ev.origin.x);
          const oy = toPx(ev.origin.y);
          const tx = toPx(ev.target.x);
          const ty = toPx(ev.target.y);
          const rPx = toPx(ev.radius) * 0.55;

          ctx.save();
          ctx.globalAlpha = isDimmed ? 0.16 : isHighlighted ? 0.96 : 0.62;

          ctx.beginPath();
          ctx.setLineDash([3, 3]);
          ctx.moveTo(ox, oy);
          ctx.lineTo(tx, ty);
          ctx.strokeStyle = color;
          ctx.lineWidth = isHighlighted ? 1.8 : 1;
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.beginPath();
          ctx.arc(tx, ty, rPx, 0, Math.PI * 2);
          ctx.fillStyle = `${color}22`;
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = isHighlighted ? 1.8 : 1.1;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(tx, ty, isHighlighted ? 3.5 : 2.3, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();

          ctx.restore();
        }
      }

      // 6. Architectural Wall Segments
      if (layers.blueprint) {
        ctx.save();
        ctx.strokeStyle = "#8e98ab";
        ctx.lineWidth = visualWalls ? 2 : 2.4;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        if (visualWalls) {
          ctx.stroke(wallPath);
        } else {
          for (const wall of blueprint.wallSegments) {
            ctx.beginPath();
            ctx.moveTo(toPx(wall.x1), toPx(wall.y1));
            ctx.lineTo(toPx(wall.x2), toPx(wall.y2));
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 7. Operator Anchor Diamonds (geometry only; badges rendered in unified pass)
      if (layers.operatorCones) {
        for (const anchor of operatorAnchors) {
          const ax = toPx(anchor.anchor.x);
          const ay = toPx(anchor.anchor.y);
          const isSelected = selectedAnchorId === anchor.id;

          ctx.save();
          ctx.translate(ax, ay);
          ctx.rotate(Math.PI / 4);
          const d = isSelected ? 7 : 5.5;
          ctx.fillStyle = "#f43f5e";
          ctx.fillRect(-d, -d, d * 2, d * 2);
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.4;
          ctx.strokeRect(-d, -d, d * 2, d * 2);
          if (isSelected) {
            ctx.strokeStyle = "#00aeef";
            ctx.lineWidth = 2;
            ctx.strokeRect(-d - 3, -d - 3, d * 2 + 6, d * 2 + 6);
          }
          ctx.restore();
        }
      }

      // 7b. Selected spot: a ring in the selection colour, wide enough to read as an area
      if (highlight?.point) {
        const hx = toPx(highlight.point.x);
        const hy = toPx(highlight.point.y);
        ctx.save();
        ctx.beginPath();
        ctx.arc(hx, hy, toPx(HIGHLIGHT_RADIUS), 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0, 174, 239, 0.12)";
        ctx.fill();
        ctx.strokeStyle = "#00aeef";
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.restore();
      }

      // 8. Interactive Counter-Strat Pin Shapes (tags rendered in unified pass)
      if (layers.counterPins) {
        for (const pin of counterPins) {
          const px = toPx(pin.x);
          const py = toPx(pin.y);
          const rPx = toPx(pin.radius);

          ctx.save();
          if (pin.kind === "smoke") {
            ctx.beginPath();
            ctx.arc(px, py, rPx, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(16, 185, 129, 0.24)";
            ctx.fill();
            ctx.strokeStyle = "#10b981";
            ctx.lineWidth = 2;
            ctx.stroke();
          } else if (pin.kind === "flash") {
            ctx.beginPath();
            ctx.arc(px, py, rPx, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(245, 158, 11, 0.22)";
            ctx.fill();
            ctx.setLineDash([4, 3]);
            ctx.strokeStyle = "#f59e0b";
            ctx.lineWidth = 1.8;
            ctx.stroke();
            ctx.setLineDash([]);
          } else {
            ctx.beginPath();
            ctx.arc(px, py, rPx, 0, Math.PI * 2);
            ctx.fillStyle = "rgba(34, 211, 238, 0.16)";
            ctx.fill();
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle = "#22d3ee";
            ctx.lineWidth = 1.8;
            ctx.stroke();
            ctx.setLineDash([]);
          }

          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.restore();
        }
      }

      // 9. Unified Collision-Free Label Pass (callouts + sample-backed anchor badges + pin tags)
      const labelInputs: LabelInput[] = [];
      const markerObstacles: LabelRect[] = [];

      if (layers.heatmap && heatmapBitmap) {
        heatmap.hotspots.forEach((peak, idx) => {
          const px = toPx(peak.x);
          const py = toPx(peak.y);
          markerObstacles.push({ x: px - 7, y: py - 7, width: 14, height: 14 });
          labelInputs.push({
            id: `hotspot-rank-${idx + 1}`,
            text: `#${idx + 1}`,
            kind: "hotspot",
            x: px,
            y: py,
            color: "rgba(248, 250, 252, 0.78)",
            textColor: "#f8fafc",
          });
        });
      }

      if (layers.blueprint) {
        blueprint.callouts.forEach((callout, idx) => {
          const kind = classifyCalloutKind(callout.name, callout.emphasis);
          // The ring below carries this name, at a priority that crowded maps cannot drop.
          if (highlight?.point && callout.name === highlight.zone && kind !== "site") return;
          labelInputs.push({
            id: `callout-${idx}-${callout.name}`,
            text: callout.name,
            kind,
            x: toPx(callout.x),
            y: toPx(callout.y),
            color:
              kind === "site"
                ? "rgba(208, 214, 224, 0.62)"
                : kind === "spawn"
                  ? "rgba(148, 163, 184, 0.48)"
                  : "rgba(148, 163, 184, 0.35)",
            textColor:
              kind === "site" ? "#edf1f7" : kind === "spawn" ? "#d0d6e0" : "#a6b0c0",
          });
        });
      }

      const isSiteLabelled = blueprint.callouts.some((c) => c.name === highlight?.zone && c.emphasis === "site");
      if (highlight?.point && !(layers.blueprint && isSiteLabelled)) {
        labelInputs.push({
          id: "highlight",
          text: highlight.zone,
          kind: "selected_anchor",
          x: toPx(highlight.point.x),
          y: toPx(highlight.point.y),
          color: "#00aeef",
          textColor: "#f8fafc",
        });
      }

      if (layers.operatorCones) {
        for (const anchor of operatorAnchors) {
          const ax = toPx(anchor.anchor.x);
          const ay = toPx(anchor.anchor.y);
          markerObstacles.push({ x: ax - 6, y: ay - 6, width: 12, height: 12 });

          const isSelected = selectedAnchorId === anchor.id;
          const kills = Math.round(
            (anchor.firstKillWinPct / 100) * anchor.duelCount
          );
          const record = `${kills}/${anchor.duelCount}`;
          const badgeText = isSelected ? `${anchor.primaryPlayer} ${record}` : record;

          labelInputs.push({
            id: `anchor-${anchor.id}`,
            text: badgeText,
            kind: isSelected ? "selected_anchor" : "anchor",
            x: ax,
            y: ay,
            color: isSelected ? "#00aeef" : "rgba(244, 63, 94, 0.78)",
            textColor: "#f8fafc",
            opacity: anchor.duelCount < 3 ? 0.65 : 1,
          });
        }
      }

      if (layers.counterPins) {
        for (const pin of counterPins) {
          const px = toPx(pin.x);
          const py = toPx(pin.y);
          markerObstacles.push({ x: px - 5, y: py - 5, width: 10, height: 10 });

          const color =
            pin.kind === "smoke"
              ? "#10b981"
              : pin.kind === "flash"
                ? "#f59e0b"
                : "#22d3ee";
          const textColor =
            pin.kind === "smoke"
              ? "#34d399"
              : pin.kind === "flash"
                ? "#fbbf24"
                : "#67e8f9";
          labelInputs.push({
            id: `pin-${pin.id}`,
            text: `${pin.kind[0]!.toUpperCase()}${pin.kind.slice(1)}`,
            kind: "pin",
            x: px,
            y: py,
            color,
            textColor,
          });
        }
      }

      const fontForKind = (kind: LabelKind) =>
        kind === "site"
          ? `700 11px ${resolvedFonts.display}`
          : kind === "selected_anchor" || kind === "anchor" || kind === "pin"
            ? `600 10.5px ${resolvedFonts.mono}`
            : `500 10px ${resolvedFonts.mono}`;

      const reservedHudRects: LabelRect[] = [
        // Top-left mode pill
        { x: 6, y: 6, width: Math.min(size * 0.68, 260), height: 34 },
        // Bottom-left map / hovered zone pill
        { x: 6, y: Math.max(6, size - 40), width: 150, height: 34 },
      ];

      const placedLabels = layoutLabels(
        labelInputs,
        reservedHudRects,
        size,
        (text, kind) => {
          ctx.font = fontForKind(kind);
          return {
            width: Math.ceil(ctx.measureText(text).width),
            height: kind === "site" ? 13 : 11,
          };
        },
        markerObstacles
      );

      container.dataset.labels = JSON.stringify(placedLabels.map((l) => l.text));

      for (const lbl of placedLabels) {
        if (lbl.needsLeader) {
          ctx.save();
          ctx.beginPath();
          ctx.setLineDash([2, 2]);
          ctx.moveTo(lbl.anchorX, lbl.anchorY);
          ctx.lineTo(lbl.rect.x + lbl.rect.width * 0.5, lbl.rect.y + lbl.rect.height * 0.5);
          ctx.strokeStyle = lbl.color;
          ctx.globalAlpha = 0.55 * lbl.opacity;
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = lbl.opacity;
        ctx.fillStyle = "rgba(11, 13, 18, 0.90)";
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(lbl.rect.x, lbl.rect.y, lbl.rect.width, lbl.rect.height, 4);
        } else {
          ctx.rect(lbl.rect.x, lbl.rect.y, lbl.rect.width, lbl.rect.height);
        }
        ctx.fill();
        ctx.strokeStyle = lbl.color;
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.font = fontForKind(lbl.kind);
        ctx.fillStyle = lbl.textColor;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(
          lbl.text,
          lbl.rect.x + lbl.rect.width * 0.5,
          lbl.rect.y + lbl.rect.height * 0.5 + 0.5
        );
        ctx.restore();
      }

      ctx.restore();
      drawHoverOverlay();
    };

    drawMain();

    const observer = new ResizeObserver(() => drawMain());
    observer.observe(container);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    blueprint,
    visualWalls,
    heatmapBitmap,
    heatmap.hotspots,
    utilityEvents,
    operatorAnchors,
    counterPins,
    counterSim,
    layers,
    selectedSetup,
    highlight,
    selectedAnchorId,
    isSnapshot,
    resolvedFonts,
    fontsVersion,
  ]);

  // Redraw overlay immediately if toolMode changes while pointer hovers.
  useEffect(() => {
    drawHoverOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolMode]);

  useEffect(() => {
    if (!exportRef) return;
    exportRef.current = (meta: MapExportMeta) => {
      const src = canvasRef.current;
      if (!src || src.width === 0 || src.height === 0) return null;
      const outSize = 1024;
      const headerH = 88;
      const footerH = 40;
      const out = document.createElement("canvas");
      out.width = outSize;
      out.height = outSize + headerH + footerH;
      const ctx = out.getContext("2d");
      if (!ctx) return null;

      ctx.fillStyle = "#0a0b0e";
      ctx.fillRect(0, 0, out.width, out.height);

      ctx.fillStyle = "#111318";
      ctx.fillRect(0, 0, out.width, headerH);
      ctx.fillStyle = "#00aeef";
      ctx.fillRect(0, headerH - 2, out.width, 2);

      ctx.fillStyle = "#00aeef";
      ctx.font = `700 18px ${resolvedFonts.mono}`;
      ctx.fillText("SIGHTLINE", 28, 32);

      ctx.fillStyle = "#edf1f7";
      ctx.font = `700 22px ${resolvedFonts.display}`;
      ctx.fillText(meta.title, 28, 64);

      ctx.fillStyle = "#9aa3b2";
      ctx.font = `500 14px ${resolvedFonts.mono}`;
      ctx.textAlign = "right";
      ctx.fillText(meta.subtitle, out.width - 28, 62);
      ctx.textAlign = "left";

      ctx.drawImage(src, 0, headerH, outSize, outSize);

      ctx.fillStyle = "#111318";
      ctx.fillRect(0, headerH + outSize, out.width, footerH);
      ctx.fillStyle = "#6b7485";
      ctx.font = `500 13px ${resolvedFonts.mono}`;
      ctx.fillText(`sightline-c9.vercel.app  |  ${meta.source}  |  MIT License`, 28, headerH + outSize + 25);

      return out.toDataURL("image/png");
    };
    return () => {
      exportRef.current = null;
    };
  }, [exportRef, resolvedFonts]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const getNormalizedCoords = (e: React.MouseEvent<HTMLCanvasElement>): Vec2 | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) };
  };

  const scheduleOverlayRedraw = () => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      drawHoverOverlay();
    });
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = getNormalizedCoords(e);
    hoverCoordRef.current = pt;
    if (pt && hudTextRef.current) {
      const callout = findNearestCallout(blueprint, pt);
      hudTextRef.current.textContent = callout;
    }
    if (toolMode !== "inspect") {
      scheduleOverlayRedraw();
    }
  };

  const defaultHudLabel = visualWalls ? blueprint.name : `${blueprint.name} (schematic)`;

  const handlePointerLeave = () => {
    hoverCoordRef.current = null;
    if (hudTextRef.current) {
      hudTextRef.current.textContent = defaultHudLabel;
    }
    if (toolMode !== "inspect") {
      scheduleOverlayRedraw();
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = getNormalizedCoords(e);
    if (!pt) return;

    if (e.shiftKey) {
      const existingPin = counterPins.find(
        (pin) => Math.hypot(pin.x - pt.x, pin.y - pt.y) <= 0.032
      );
      if (existingPin) {
        onRemovePin(existingPin.id);
        return;
      }
    }

    if (toolMode !== "inspect") {
      onPlacePin(pt.x, pt.y);
      return;
    }

    const clickedAnchor = operatorAnchors.find(
      (anchor) => Math.hypot(anchor.anchor.x - pt.x, anchor.anchor.y - pt.y) <= 0.04
    );
    if (clickedAnchor) {
      onSelectAnchor(
        selectedAnchorId === clickedAnchor.id ? null : clickedAnchor.id
      );
    } else {
      onSelectAnchor(null);
    }
  };

  return (
    <div
      ref={containerRef}
      data-testid="tactical-canvas-wrap"
      data-highlight={highlight?.zone}
      className="relative flex aspect-square max-h-[540px] w-full items-center justify-center overflow-hidden rounded-md border border-[#20242e] bg-[#0b0d12] xl:max-h-[520px]"
    >
      <canvas
        ref={canvasRef}
        onMouseMove={handlePointerMove}
        onMouseLeave={handlePointerLeave}
        onClick={handleClick}
        aria-label={`${blueprint.name} 2D tactical blueprint canvas`}
        className={
          toolMode === "inspect" ? "cursor-pointer" : "cursor-crosshair"
        }
      />
      <canvas
        ref={overlayCanvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 m-auto"
      />

      {/* Top-left Mode Status Pill */}
      <div className="pointer-events-none absolute left-3 top-3 rounded border border-[#20242e] bg-[#0a0b0e]/90 px-2.5 py-1 text-[11px] font-medium text-[#d0d6e0]">
        {toolMode === "inspect"
          ? "Click an Operator marker for detail"
          : `Click the map to place a ${toolMode}. Shift+click a pin to remove it.`}
      </div>

      {/* Bottom-left Coordinate Telemetry Pill */}
      <div className="pointer-events-none absolute bottom-3 left-3 rounded border border-[#20242e] bg-[#0a0b0e]/90 px-2.5 py-1 text-[11px] text-[#d0d6e0]">
        <span ref={hudTextRef}>
          {defaultHudLabel}
        </span>
      </div>

    </div>
  );
}

/** Legend row under the map. Lives outside the canvas so it never covers the floor plan. */
export function MapLegend({ isSnapshot }: { isSnapshot: boolean }) {
  return (
    <div
      data-testid="canvas-legend"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-[#9aa3b2]"
    >
      <span
        className="flex items-center gap-1.5"
        title="Placed and remote abilities count where the caster stood, because GRID does not publish landing points."
      >
        Fewer casts
        <span className="h-2 w-14 rounded-sm bg-gradient-to-r from-[#204676] via-[#3e8dc7] to-[#bfe0f5]" />
        more
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-2 rotate-45 border border-white bg-[#f43f5e]" />
        Operator, duels won/fought
      </span>
      <span
        className="flex items-center gap-1.5"
        title="Direction of at least 3 real duels, grouped in 30-degree sectors. Thicker means more duels."
      >
        <span className="h-0.5 w-4 bg-[#f43f5e]" />
        Duel line (3+ duels)
      </span>
      <span className="flex items-center gap-1.5">
        <span className="w-4 border-t-2 border-dashed border-[#34d399]" />
        Cut by smoke
      </span>
      {isSnapshot ? null : (
        <>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#00aeef]" />
            Smoke
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#22d3ee]" />
            Recon
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#f59e0b]" />
            Flash
          </span>
        </>
      )}
    </div>
  );
}
