"use client";

import { useEffect, useRef } from "react";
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

export interface CanvasLayerVisibility {
  blueprint: boolean;
  heatmap: boolean;
  utilityVectors: boolean;
  operatorCones: boolean;
  counterPins: boolean;
}

export type CanvasToolMode = "inspect" | CounterPinKind;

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
  selectedAnchorId: string | null;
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

function heatmapColor(t: number): [number, number, number, number] {
  if (t <= 0.06) return [0, 0, 0, 0];
  const clamped = Math.min(1, Math.max(0, t));
  if (clamped < 0.45) {
    const k = clamped / 0.45;
    return [
      Math.round(0 + k * 0),
      Math.round(115 + k * 65),
      Math.round(215 + k * 25),
      Math.round(35 + k * 115),
    ];
  }
  if (clamped < 0.78) {
    const k = (clamped - 0.45) / 0.33;
    return [
      Math.round(0 + k * 245),
      Math.round(180 - k * 22),
      Math.round(240 - k * 229),
      Math.round(150 + k * 55),
    ];
  }
  const k = (clamped - 0.78) / 0.22;
  return [
    Math.round(245 - k * 1),
    Math.round(158 - k * 95),
    Math.round(11 + k * 83),
    Math.round(205 + k * 35),
  ];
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
  selectedAnchorId,
  onPlacePin,
  onRemovePin,
  onSelectAnchor,
}: TacticalCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverCoordRef = useRef<Vec2 | null>(null);
  const hudTextRef = useRef<HTMLSpanElement>(null);
  const renderTriggerRef = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const size = Math.max(300, Math.min(rect.width, rect.height));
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

      // 1. Deep dark blueprint backdrop
      ctx.fillStyle = "#080d16";
      ctx.fillRect(0, 0, size, size);

      // Architectural coordinate grid
      ctx.strokeStyle = "rgba(30, 44, 66, 0.45)";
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

      // 2. Floor polygon & Site Zones
      if (layers.blueprint) {
        for (const poly of blueprint.floorPolygons) {
          if (poly.length < 3) continue;
          ctx.beginPath();
          poly.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(toPx(pt.x), toPx(pt.y));
            else ctx.lineTo(toPx(pt.x), toPx(pt.y));
          });
          ctx.closePath();
          ctx.fillStyle = "rgba(15, 24, 38, 0.88)";
          ctx.fill();
        }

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
              ? "rgba(0, 174, 239, 0.065)"
              : "rgba(148, 163, 184, 0.045)";
          ctx.fill();
          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle =
            zone.kind === "site"
              ? "rgba(0, 174, 239, 0.34)"
              : "rgba(148, 163, 184, 0.22)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();
        }
      }

      // 3. 2D Gaussian KDE Utility Heatmap (offscreen pixel buffer)
      if (layers.heatmap && heatmap.sampleCount > 0) {
        const off = document.createElement("canvas");
        off.width = heatmap.gridSize;
        off.height = heatmap.gridSize;
        const offCtx = off.getContext("2d");
        if (offCtx) {
          const img = offCtx.createImageData(heatmap.gridSize, heatmap.gridSize);
          for (let i = 0; i < heatmap.values.length; i += 1) {
            const [r, g, b, a] = heatmapColor(heatmap.values[i] ?? 0);
            const p = i * 4;
            img.data[p] = r;
            img.data[p + 1] = g;
            img.data[p + 2] = b;
            img.data[p + 3] = a;
          }
          offCtx.putImageData(img, 0, 0);
          ctx.save();
          ctx.imageSmoothingEnabled = true;
          ctx.globalCompositeOperation = "screen";
          ctx.drawImage(off, 0, 0, size, size);
          ctx.restore();

          // Hotspot contour reticles
          for (const peak of heatmap.hotspots) {
            const px = toPx(peak.x);
            const py = toPx(peak.y);
            ctx.beginPath();
            ctx.arc(px, py, size * 0.022, 0, Math.PI * 2);
            ctx.strokeStyle = "rgba(255, 255, 255, 0.52)";
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }

      // 4. Operator Raycast Sightline Cones (Baseline vs Countered Occlusion)
      if (layers.operatorCones) {
        const impactById = new Map(
          counterSim.anchorImpacts.map((imp) => [imp.anchorId, imp])
        );

        for (const anchor of operatorAnchors) {
          const isSelected = selectedAnchorId === anchor.id;
          const isDimmed = selectedAnchorId !== null && !isSelected;
          const impact = impactById.get(anchor.id);
          const hasOcclusion = (impact?.smokeOccludedPct ?? 0) > 1;

          // Baseline sightline polygon
          const basePoly = anchor.sightline.baselinePolygon;
          if (basePoly.length >= 3) {
            ctx.beginPath();
            basePoly.forEach((pt, idx) => {
              if (idx === 0) ctx.moveTo(toPx(pt.x), toPx(pt.y));
              else ctx.lineTo(toPx(pt.x), toPx(pt.y));
            });
            ctx.closePath();

            if (hasOcclusion) {
              // Show the baseline area that has now been denied in translucent emerald
              ctx.fillStyle = isDimmed
                ? "rgba(16, 185, 129, 0.07)"
                : "rgba(16, 185, 129, 0.18)";
              ctx.fill();
              ctx.save();
              ctx.setLineDash([4, 3]);
              ctx.strokeStyle = "rgba(16, 185, 129, 0.55)";
              ctx.lineWidth = 1;
              ctx.stroke();
              ctx.restore();
            } else {
              const grad = ctx.createRadialGradient(
                toPx(anchor.anchor.x),
                toPx(anchor.anchor.y),
                2,
                toPx(anchor.anchor.x),
                toPx(anchor.anchor.y),
                size * 0.44
              );
              grad.addColorStop(
                0,
                isDimmed ? "rgba(244, 63, 94, 0.12)" : "rgba(244, 63, 94, 0.36)"
              );
              grad.addColorStop(
                1,
                isDimmed ? "rgba(245, 158, 11, 0.02)" : "rgba(245, 158, 11, 0.06)"
              );
              ctx.fillStyle = grad;
              ctx.fill();
              ctx.strokeStyle = isSelected
                ? "rgba(245, 158, 11, 0.95)"
                : "rgba(244, 63, 94, 0.55)";
              ctx.lineWidth = isSelected ? 1.8 : 1.1;
              ctx.stroke();
            }
          }

          // Remaining active sightline polygon when smoke pins clip the corridor
          if (hasOcclusion && impact && impact.counteredPolygon.length >= 3) {
            ctx.beginPath();
            impact.counteredPolygon.forEach((pt, idx) => {
              if (idx === 0) ctx.moveTo(toPx(pt.x), toPx(pt.y));
              else ctx.lineTo(toPx(pt.x), toPx(pt.y));
            });
            ctx.closePath();
            ctx.fillStyle = isDimmed
              ? "rgba(244, 63, 94, 0.1)"
              : "rgba(244, 63, 94, 0.34)";
            ctx.fill();
            ctx.strokeStyle = "rgba(244, 63, 94, 0.85)";
            ctx.lineWidth = 1.4;
            ctx.stroke();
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

          // Trajectory line
          ctx.beginPath();
          ctx.setLineDash([3, 3]);
          ctx.moveTo(ox, oy);
          ctx.lineTo(tx, ty);
          ctx.strokeStyle = color;
          ctx.lineWidth = isHighlighted ? 1.8 : 1;
          ctx.stroke();
          ctx.setLineDash([]);

          // Landing AoE ring
          ctx.beginPath();
          ctx.arc(tx, ty, rPx, 0, Math.PI * 2);
          ctx.fillStyle = `${color}22`;
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = isHighlighted ? 1.8 : 1.1;
          ctx.stroke();

          // Center impact dot
          ctx.beginPath();
          ctx.arc(tx, ty, isHighlighted ? 3.5 : 2.3, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();

          ctx.restore();
        }
      }

      // 6. Architectural Wall Segments (Single source of truth with raycaster)
      if (layers.blueprint) {
        ctx.save();
        ctx.strokeStyle = "#89a5c9";
        ctx.lineWidth = 2.4;
        ctx.lineCap = "square";
        for (const wall of blueprint.wallSegments) {
          ctx.beginPath();
          ctx.moveTo(toPx(wall.x1), toPx(wall.y1));
          ctx.lineTo(toPx(wall.x2), toPx(wall.y2));
          ctx.stroke();
        }
        ctx.restore();
      }

      // 7. Operator Anchor Diamonds & Labels (drawn above walls for clarity)
      if (layers.operatorCones) {
        for (const anchor of operatorAnchors) {
          const ax = toPx(anchor.anchor.x);
          const ay = toPx(anchor.anchor.y);
          const isSelected = selectedAnchorId === anchor.id;

          ctx.save();
          ctx.translate(ax, ay);
          ctx.rotate(Math.PI / 4);
          const d = isSelected ? 7 : 5.5;
          ctx.fillStyle = isSelected ? "#f59e0b" : "#f43f5e";
          ctx.fillRect(-d, -d, d * 2, d * 2);
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 1.4;
          ctx.strokeRect(-d, -d, d * 2, d * 2);
          ctx.restore();

          // Anchor micro badge
          const label = `${anchor.primaryPlayer} · ${anchor.firstKillWinPct}% FK`;
          ctx.font = `600 10px "JetBrains Mono", monospace`;
          const textW = ctx.measureText(label).width;
          const bx = Math.min(size - textW - 14, Math.max(8, ax - textW / 2 - 5));
          const by = Math.max(10, ay - 22);

          ctx.fillStyle = "rgba(7, 11, 18, 0.88)";
          ctx.fillRect(bx, by, textW + 10, 15);
          ctx.strokeStyle = isSelected ? "#f59e0b" : "rgba(244, 63, 94, 0.7)";
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, textW + 10, 15);

          ctx.fillStyle = "#f8fafc";
          ctx.fillText(label, bx + 5, by + 11);
        }
      }

      // 8. Interactive Counter-Strat Pins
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

          // Center pin glyph
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();

          const tag = pin.kind.toUpperCase();
          ctx.font = `700 9px "JetBrains Mono", monospace`;
          const tw = ctx.measureText(tag).width;
          ctx.fillStyle = "#070b12";
          ctx.fillRect(px - tw / 2 - 4, py + 7, tw + 8, 13);
          ctx.fillStyle =
            pin.kind === "smoke"
              ? "#34d399"
              : pin.kind === "flash"
                ? "#fbbf24"
                : "#67e8f9";
          ctx.fillText(tag, px - tw / 2, py + 16);
          ctx.restore();
        }
      }

      // 9. Hover Placement Ghost Preview
      const hover = hoverCoordRef.current;
      if (hover && toolMode !== "inspect") {
        const hx = toPx(hover.x);
        const hy = toPx(hover.y);
        const radius = toPx(PIN_RADIUS_BY_KIND[toolMode]);
        ctx.save();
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
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        ctx.fill();
        ctx.restore();
      }

      // 10. Crisp Map Callout Typography
      if (layers.blueprint) {
        ctx.save();
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (const callout of blueprint.callouts) {
          const cx = toPx(callout.x);
          const cy = toPx(callout.y);
          if (callout.emphasis === "site") {
            ctx.font = `700 12px "Space Grotesk", sans-serif`;
            ctx.fillStyle = "rgba(0, 174, 239, 0.92)";
          } else {
            ctx.font = `500 9.5px "JetBrains Mono", monospace`;
            ctx.fillStyle = "rgba(176, 198, 224, 0.65)";
          }
          ctx.fillText(callout.name, cx, cy);
        }
        ctx.restore();
      }

      ctx.restore();
    };

    renderTriggerRef.current = draw;
    draw();

    const observer = new ResizeObserver(() => draw());
    observer.observe(container);
    return () => observer.disconnect();
  }, [
    blueprint,
    heatmap,
    utilityEvents,
    operatorAnchors,
    counterPins,
    counterSim,
    layers,
    toolMode,
    selectedSetup,
    selectedAnchorId,
  ]);

  const getNormalizedCoords = (e: React.MouseEvent<HTMLCanvasElement>): Vec2 | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) };
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = getNormalizedCoords(e);
    hoverCoordRef.current = pt;
    if (pt && hudTextRef.current) {
      const callout = findNearestCallout(blueprint.id, pt);
      hudTextRef.current.textContent = `X ${pt.x.toFixed(3)} · Y ${pt.y.toFixed(3)} · ${callout}`;
    }
    if (toolMode !== "inspect") {
      renderTriggerRef.current();
    }
  };

  const handlePointerLeave = () => {
    hoverCoordRef.current = null;
    if (hudTextRef.current) {
      hudTextRef.current.textContent = `${blueprint.name.toUpperCase()} · NORMALIZED GRID [0.000 - 1.000]`;
    }
    if (toolMode !== "inspect") {
      renderTriggerRef.current();
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = getNormalizedCoords(e);
    if (!pt) return;

    // Clicking an existing counter pin removes it immediately
    const existingPin = counterPins.find(
      (pin) => Math.hypot(pin.x - pt.x, pin.y - pt.y) <= 0.032
    );
    if (existingPin) {
      onRemovePin(existingPin.id);
      return;
    }

    if (toolMode !== "inspect") {
      onPlacePin(pt.x, pt.y);
      return;
    }

    // In inspect mode, clicking near an Operator anchor selects/deselects it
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
      className="relative flex aspect-square max-h-[500px] w-full items-center justify-center overflow-hidden rounded-lg border border-[#1e2c42] bg-[#080d16] xl:max-h-[520px]"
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

      {/* Top-left Mode Status Badge */}
      <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded border border-[#1e2c42] bg-[#070b12]/90 px-2.5 py-1 text-[11px] font-medium text-[#cbd5e1]">
        <span
          className={`h-2 w-2 rounded-full ${
            toolMode === "inspect"
              ? "bg-[#00aeef]"
              : toolMode === "smoke"
                ? "bg-[#10b981]"
                : toolMode === "flash"
                  ? "bg-[#f59e0b]"
                  : "bg-[#22d3ee]"
          }`}
        />
        <span className="font-mono uppercase tracking-wider">
          {toolMode === "inspect"
            ? "INSPECT MODE · CLICK OP ANCHOR"
            : `DEPLOY ${toolMode.toUpperCase()} · CLICK MAP TO SIMULATE`}
        </span>
      </div>

      {/* Bottom-left Coordinate Telemetry Pill */}
      <div className="pointer-events-none absolute bottom-3 left-3 rounded border border-[#1e2c42] bg-[#070b12]/90 px-2.5 py-1 font-mono text-[11px] text-[#9bb0c9]">
        <span ref={hudTextRef}>
          {blueprint.name.toUpperCase()} · NORMALIZED GRID [0.000 - 1.000]
        </span>
      </div>

      {/* Bottom-right Compact Legend */}
      <div className="pointer-events-none absolute bottom-3 right-3 hidden items-center gap-3 rounded border border-[#1e2c42] bg-[#070b12]/90 px-2.5 py-1 font-mono text-[10px] text-[#9bb0c9] sm:flex">
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#00aeef]" />
          SMOKE
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#22d3ee]" />
          RECON
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#f59e0b]" />
          FLASH
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rotate-45 bg-[#f43f5e]" />
          OP LINE
        </span>
        <span className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#10b981]" />
          BLOCKED
        </span>
      </div>
    </div>
  );
}
