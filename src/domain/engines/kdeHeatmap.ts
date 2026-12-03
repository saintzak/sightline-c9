import type {
  KdeHeatmapGrid,
  KdeHotspot,
  MapId,
  TacticalMapBlueprint,
  UtilityEvent,
} from "@/domain/types";
import { findNearestCallout, getMapBlueprint } from "@/domain/maps/blueprints";

export interface KdeOptions {
  gridSize?: number;
  bandwidth?: number;
  maxHotspots?: number;
}

/**
 * Computes a normalized 2D Gaussian Kernel Density Estimation grid over
 * normalized [0, 1] x [0, 1] utility landing coordinates.
 */
export function computeKdeHeatmap(
  events: UtilityEvent[],
  map: MapId | TacticalMapBlueprint,
  roundCount: number,
  options: KdeOptions = {}
): KdeHeatmapGrid {
  const gridSize = Math.max(8, Math.min(96, Math.round(options.gridSize ?? 48)));
  const bandwidth = Math.max(0.015, Math.min(0.25, options.bandwidth ?? 0.058));
  const maxHotspots = options.maxHotspots ?? 5;
  const totalCells = gridSize * gridSize;

  if (events.length === 0) {
    return {
      gridSize,
      bandwidth,
      values: new Array<number>(totalCells).fill(0),
      maxDensity: 0,
      sampleCount: 0,
      roundCount,
      hotspots: [],
    };
  }

  const raw = new Float64Array(totalCells);
  const invTwoSigmaSq = 1 / (2 * bandwidth * bandwidth);
  const cutoffDistSq = (bandwidth * 3.2) * (bandwidth * 3.2);
  let maxDensity = 0;

  for (let row = 0; row < gridSize; row += 1) {
    const gy = (row + 0.5) / gridSize;
    for (let col = 0; col < gridSize; col += 1) {
      const gx = (col + 0.5) / gridSize;
      let sum = 0;

      for (let i = 0; i < events.length; i += 1) {
        const ev = events[i];
        if (!ev) continue;
        const dx = gx - ev.target.x;
        const dy = gy - ev.target.y;
        const distSq = dx * dx + dy * dy;
        if (distSq > cutoffDistSq) continue;
        sum += Math.exp(-distSq * invTwoSigmaSq);
      }

      const idx = row * gridSize + col;
      raw[idx] = sum;
      if (sum > maxDensity) {
        maxDensity = sum;
      }
    }
  }

  const values = new Array<number>(totalCells);
  if (maxDensity <= 0) {
    values.fill(0);
  } else {
    for (let i = 0; i < totalCells; i += 1) {
      values[i] = Number(((raw[i] ?? 0) / maxDensity).toFixed(4));
    }
  }

  const hotspots = extractHotspotPeaks(
    values,
    gridSize,
    events,
    typeof map === "string" ? getMapBlueprint(map) : map,
    maxHotspots
  );

  return {
    gridSize,
    bandwidth,
    values,
    maxDensity: Number(maxDensity.toFixed(4)),
    sampleCount: events.length,
    roundCount,
    hotspots,
  };
}

function extractHotspotPeaks(
  values: number[],
  gridSize: number,
  events: UtilityEvent[],
  blueprint: TacticalMapBlueprint,
  maxHotspots: number
): KdeHotspot[] {
  const candidates: Array<{ x: number; y: number; intensity: number }> = [];

  for (let row = 1; row < gridSize - 1; row += 1) {
    for (let col = 1; col < gridSize - 1; col += 1) {
      const center = values[row * gridSize + col] ?? 0;
      if (center < 0.35) continue;

      let isLocalMax = true;
      for (let dr = -1; dr <= 1 && isLocalMax; dr += 1) {
        for (let dc = -1; dc <= 1; dc += 1) {
          if (dr === 0 && dc === 0) continue;
          const neighbor = values[(row + dr) * gridSize + (col + dc)] ?? 0;
          if (neighbor > center) {
            isLocalMax = false;
            break;
          }
        }
      }

      if (isLocalMax) {
        candidates.push({
          x: (col + 0.5) / gridSize,
          y: (row + 0.5) / gridSize,
          intensity: center,
        });
      }
    }
  }

  candidates.sort((a, b) => b.intensity - a.intensity);

  const selected: KdeHotspot[] = [];
  const minSeparationSq = 0.09 * 0.09;
  const countRadiusSq = 0.09 * 0.09;

  for (const cand of candidates) {
    if (selected.length >= maxHotspots) break;
    const tooClose = selected.some((existing) => {
      const dx = existing.x - cand.x;
      const dy = existing.y - cand.y;
      return dx * dx + dy * dy < minSeparationSq;
    });
    if (tooClose) continue;

    let eventCount = 0;
    for (const ev of events) {
      const dx = ev.target.x - cand.x;
      const dy = ev.target.y - cand.y;
      if (dx * dx + dy * dy <= countRadiusSq) {
        eventCount += 1;
      }
    }

    selected.push({
      x: Number(cand.x.toFixed(3)),
      y: Number(cand.y.toFixed(3)),
      intensity: Number(cand.intensity.toFixed(3)),
      nearestCallout: findNearestCallout(blueprint, { x: cand.x, y: cand.y }),
      eventCount,
    });
  }

  return selected;
}
