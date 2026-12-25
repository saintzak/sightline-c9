export type LabelKind =
  | "site"
  | "selected_anchor"
  | "pin"
  | "hotspot"
  | "spawn"
  | "mid"
  | "anchor"
  | "lane";

export interface LabelInput {
  id: string;
  text: string;
  kind: LabelKind;
  /** Target anchor coordinate in canvas CSS pixels. */
  x: number;
  y: number;
  color: string;
  textColor?: string;
  opacity?: number;
}

export interface LabelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedLabel {
  id: string;
  text: string;
  kind: LabelKind;
  anchorX: number;
  anchorY: number;
  rect: LabelRect;
  color: string;
  textColor: string;
  opacity: number;
  needsLeader: boolean;
}

export type MeasureLabelFn = (
  text: string,
  kind: LabelKind
) => { width: number; height: number };

const PRIORITY_BY_KIND: Record<LabelKind, number> = {
  site: 0,
  hotspot: 1,
  selected_anchor: 2,
  pin: 3,
  spawn: 4,
  mid: 5,
  anchor: 6,
  lane: 7,
};

const COMPACT_WIDTH_THRESHOLD = 400;
const PILL_GAP = 3;
const CANVAS_PAD = 4;
const MAX_OFFSET_PX = 28;
const SITE_MAX_OFFSET_PX = 64;

function rectsOverlap(a: LabelRect, b: LabelRect, gap: number): boolean {
  return !(
    a.x + a.width + gap <= b.x ||
    b.x + b.width + gap <= a.x ||
    a.y + a.height + gap <= b.y ||
    b.y + b.height + gap <= a.y
  );
}

function clampRect(rect: LabelRect, canvasSize: number): LabelRect {
  const maxX = Math.max(CANVAS_PAD, canvasSize - CANVAS_PAD - rect.width);
  const maxY = Math.max(CANVAS_PAD, canvasSize - CANVAS_PAD - rect.height);
  return {
    x: Math.max(CANVAS_PAD, Math.min(maxX, rect.x)),
    y: Math.max(CANVAS_PAD, Math.min(maxY, rect.y)),
    width: rect.width,
    height: rect.height,
  };
}

function candidateOffsets(kind: LabelKind, w: number, h: number): Array<[number, number]> {
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const stepX = Math.min(26, halfW * 0.5 + 8);
  const stepY = Math.min(26, halfH + 10);

  if (kind === "anchor" || kind === "selected_anchor") {
    return [
      [0, -(halfH + 12)],
      [0, halfH + 12],
      [halfW + 12, 0],
      [-(halfW + 12), 0],
      [stepX, -(halfH + 10)],
      [-stepX, -(halfH + 10)],
      [stepX, halfH + 10],
      [-stepX, halfH + 10],
    ];
  }

  if (kind === "pin" || kind === "hotspot") {
    return [
      [0, halfH + 11],
      [0, -(halfH + 11)],
      [0, halfH + 16],
      [0, -(halfH + 16)],
      [halfW + 14, 0],
      [-(halfW + 14), 0],
      [18, 18],
      [-18, 18],
      [18, -18],
      [-18, -18],
      [24, 10],
      [-24, 10],
      [24, -10],
      [-24, -10],
      [-34, 0],
      [34, 0],
      [-28, 24],
      [28, 24],
      [-28, -24],
      [28, -24],
    ];
  }

  const base: Array<[number, number]> = [
    [0, 0],
    [0, -stepY],
    [0, stepY],
    [stepX, 0],
    [-stepX, 0],
    [stepX, -stepY],
    [-stepX, -stepY],
    [stepX, stepY],
    [-stepX, stepY],
  ];

  if (kind === "site") {
    base.push(
      [0, -40],
      [0, 40],
      [40, 0],
      [-40, 0],
      [40, -32],
      [-40, -32],
      [40, 32],
      [-40, 32]
    );
  }
  return base;
}

/**
 * Computes deterministic, non-overlapping pill placements for all map callouts,
 * Operator anchor badges, and counter-pin tags in one unified pass.
 */
export function layoutLabels(
  items: LabelInput[],
  reserved: LabelRect[],
  canvasSize: number,
  measure: MeasureLabelFn,
  obstacles: LabelRect[] = []
): PlacedLabel[] {
  const compact = canvasSize <= COMPACT_WIDTH_THRESHOLD;
  const eligible = items
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => {
      if (!compact) return true;
      return (
        item.kind === "site" ||
        item.kind === "selected_anchor" ||
        item.kind === "pin" ||
        item.kind === "hotspot" ||
        item.kind === "spawn"
      );
    })
    .sort(
      (a, b) =>
        PRIORITY_BY_KIND[a.item.kind] - PRIORITY_BY_KIND[b.item.kind] || a.idx - b.idx
    );

  const occupied: LabelRect[] = [...reserved.map((r) => ({ ...r })), ...obstacles.map((o) => ({ ...o }))];
  const placed: PlacedLabel[] = [];

  for (const { item } of eligible) {
    const dims = measure(item.text, item.kind);
    const pillW = dims.width + (item.kind === "site" ? 12 : 10);
    const pillH = dims.height + (item.kind === "site" ? 6 : 5);
    const maxShift =
      item.kind === "site" ||
      item.kind === "hotspot" ||
      item.kind === "selected_anchor" ||
      item.kind === "pin"
        ? SITE_MAX_OFFSET_PX
        : MAX_OFFSET_PX;

    let chosenRect: LabelRect | null = null;
    for (const [dx, dy] of candidateOffsets(item.kind, pillW, pillH)) {
      const candidate = clampRect(
        {
          x: item.x + dx - pillW * 0.5,
          y: item.y + dy - pillH * 0.5,
          width: pillW,
          height: pillH,
        },
        canvasSize
      );
      const centerDist = Math.hypot(
        candidate.x + pillW * 0.5 - item.x,
        candidate.y + pillH * 0.5 - item.y
      );
      if (centerDist > maxShift) continue;

      const hits = occupied.some((occ) => rectsOverlap(candidate, occ, PILL_GAP));
      if (!hits) {
        chosenRect = candidate;
        break;
      }
    }

    // Polar fallback for stacked corner-wall hotspot, selected anchor, and pin badges within maxShift
    if (
      !chosenRect &&
      (item.kind === "hotspot" || item.kind === "selected_anchor" || item.kind === "pin")
    ) {
      for (const rad of [24, 34, 46, 56, 62]) {
        for (let step = 0; step < 24; step += 1) {
          const ang = (step * Math.PI * 2) / 24;
          const candidate = clampRect(
            {
              x: item.x + Math.cos(ang) * rad - pillW * 0.5,
              y: item.y + Math.sin(ang) * rad - pillH * 0.5,
              width: pillW,
              height: pillH,
            },
            canvasSize
          );
          const dist = Math.hypot(
            candidate.x + pillW * 0.5 - item.x,
            candidate.y + pillH * 0.5 - item.y
          );
          if (dist <= maxShift && !occupied.some((occ) => rectsOverlap(candidate, occ, PILL_GAP))) {
            chosenRect = candidate;
            break;
          }
        }
        if (chosenRect) break;
      }
    }

    // Never drop SITE or selected anchor badges: expand polar search cleanly before clamping.
    if (!chosenRect && (item.kind === "site" || item.kind === "selected_anchor")) {
      for (const rad of [24, 40, 56, 72, 88, 104]) {
        for (let step = 0; step < 24; step += 1) {
          const ang = (step * Math.PI * 2) / 24;
          const candidate = clampRect(
            {
              x: item.x + Math.cos(ang) * rad - pillW * 0.5,
              y: item.y + Math.sin(ang) * rad - pillH * 0.5,
              width: pillW,
              height: pillH,
            },
            canvasSize
          );
          if (!occupied.some((occ) => rectsOverlap(candidate, occ, PILL_GAP))) {
            chosenRect = candidate;
            break;
          }
        }
        if (chosenRect) break;
      }
      if (!chosenRect && item.kind === "site") {
        chosenRect = clampRect(
          {
            x: item.x - pillW * 0.5,
            y: item.y - pillH * 0.5,
            width: pillW,
            height: pillH,
          },
          canvasSize
        );
      }
    }

    if (!chosenRect) continue;

    occupied.push(chosenRect);
    const placedCx = chosenRect.x + chosenRect.width * 0.5;
    const placedCy = chosenRect.y + chosenRect.height * 0.5;
    const shiftDist = Math.hypot(placedCx - item.x, placedCy - item.y);

    placed.push({
      id: item.id,
      text: item.text,
      kind: item.kind,
      anchorX: item.x,
      anchorY: item.y,
      rect: chosenRect,
      color: item.color,
      textColor: item.textColor ?? "#f8fafc",
      opacity: item.opacity ?? 1,
      needsLeader: shiftDist > 8,
    });
  }

  return placed;
}
