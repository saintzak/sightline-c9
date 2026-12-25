import type {
  HandDrawnMapId,
  MapId,
  TacticalMapBlueprint,
  Vec2,
  WallSegment,
} from "@/domain/types";

function rectWalls(x: number, y: number, w: number, h: number): WallSegment[] {
  return [
    { x1: x, y1: y, x2: x + w, y2: y },
    { x1: x + w, y1: y, x2: x + w, y2: y + h },
    { x1: x + w, y1: y + h, x2: x, y2: y + h },
    { x1: x, y1: y + h, x2: x, y2: y },
  ];
}

const ASCENT_BLUEPRINT: TacticalMapBlueprint = {
  id: "ascent",
  name: "Ascent",
  subtitle: "2-Site Mid-Control Courtyard",
  attackerSpawn: { x: 0.5, y: 0.9 },
  defenderSpawn: { x: 0.5, y: 0.1 },
  floorPolygons: [
    // Outer playable footprint
    [
      { x: 0.08, y: 0.08 },
      { x: 0.92, y: 0.08 },
      { x: 0.92, y: 0.92 },
      { x: 0.08, y: 0.92 },
    ],
  ],
  siteZones: [
    {
      id: "ascent-a",
      label: "A SITE",
      kind: "site",
      points: [
        { x: 0.12, y: 0.14 },
        { x: 0.36, y: 0.14 },
        { x: 0.36, y: 0.39 },
        { x: 0.12, y: 0.39 },
      ],
    },
    {
      id: "ascent-b",
      label: "B SITE",
      kind: "site",
      points: [
        { x: 0.65, y: 0.14 },
        { x: 0.89, y: 0.14 },
        { x: 0.89, y: 0.4 },
        { x: 0.65, y: 0.4 },
      ],
    },
    {
      id: "ascent-mid",
      label: "MID COURTYARD",
      kind: "mid",
      points: [
        { x: 0.4, y: 0.35 },
        { x: 0.61, y: 0.35 },
        { x: 0.61, y: 0.72 },
        { x: 0.4, y: 0.72 },
      ],
    },
  ],
  wallSegments: [
    ...rectWalls(0.08, 0.08, 0.84, 0.84),
    // A Main / Wine divider
    { x1: 0.08, y1: 0.41, x2: 0.19, y2: 0.41 },
    { x1: 0.28, y1: 0.41, x2: 0.39, y2: 0.41 },
    // A Tree / Catwalk wall
    { x1: 0.38, y1: 0.16, x2: 0.38, y2: 0.33 },
    { x1: 0.38, y1: 0.41, x2: 0.38, y2: 0.64 },
    // A Site Generator box
    ...rectWalls(0.2, 0.25, 0.07, 0.06),
    // A Dice box
    ...rectWalls(0.28, 0.19, 0.045, 0.045),
    // Mid Market / Pizza wall
    { x1: 0.62, y1: 0.17, x2: 0.62, y2: 0.32 },
    { x1: 0.62, y1: 0.39, x2: 0.62, y2: 0.63 },
    // Mid Bottom Cubby / Link divider
    { x1: 0.42, y1: 0.72, x2: 0.56, y2: 0.72 },
    // B Main choke wall
    { x1: 0.64, y1: 0.43, x2: 0.74, y2: 0.43 },
    { x1: 0.83, y1: 0.43, x2: 0.92, y2: 0.43 },
    // B Boathouse / Switch cover
    ...rectWalls(0.75, 0.22, 0.065, 0.07),
    // Defender Spawn arch pillars
    { x1: 0.42, y1: 0.18, x2: 0.58, y2: 0.18 },
  ],
  callouts: [
    { name: "A SITE", x: 0.24, y: 0.18, emphasis: "site" },
    { name: "A HEAVEN", x: 0.32, y: 0.12, emphasis: "lane" },
    { name: "A TREE", x: 0.43, y: 0.27, emphasis: "lane" },
    { name: "A MAIN", x: 0.23, y: 0.52, emphasis: "lane" },
    { name: "WINE", x: 0.13, y: 0.48, emphasis: "lane" },
    { name: "CATWALK", x: 0.44, y: 0.45, emphasis: "lane" },
    { name: "MID MARKET", x: 0.57, y: 0.31, emphasis: "lane" },
    { name: "MID TOP", x: 0.51, y: 0.62, emphasis: "lane" },
    { name: "B SITE", x: 0.78, y: 0.18, emphasis: "site" },
    { name: "B LANE", x: 0.71, y: 0.33, emphasis: "lane" },
    { name: "B MAIN", x: 0.78, y: 0.56, emphasis: "lane" },
    { name: "TILES", x: 0.67, y: 0.68, emphasis: "lane" },
    { name: "ATK SPAWN", x: 0.5, y: 0.88, emphasis: "lane" },
    { name: "DEF SPAWN", x: 0.5, y: 0.12, emphasis: "lane" },
  ],
};

const HAVEN_BLUEPRINT: TacticalMapBlueprint = {
  id: "haven",
  name: "Haven",
  subtitle: "3-Site Rotation Monastery",
  attackerSpawn: { x: 0.5, y: 0.9 },
  defenderSpawn: { x: 0.5, y: 0.1 },
  floorPolygons: [
    [
      { x: 0.06, y: 0.08 },
      { x: 0.94, y: 0.08 },
      { x: 0.94, y: 0.92 },
      { x: 0.06, y: 0.92 },
    ],
  ],
  siteZones: [
    {
      id: "haven-a",
      label: "A SITE",
      kind: "site",
      points: [
        { x: 0.69, y: 0.15 },
        { x: 0.91, y: 0.15 },
        { x: 0.91, y: 0.4 },
        { x: 0.69, y: 0.4 },
      ],
    },
    {
      id: "haven-b",
      label: "B SITE",
      kind: "site",
      points: [
        { x: 0.41, y: 0.25 },
        { x: 0.59, y: 0.25 },
        { x: 0.59, y: 0.45 },
        { x: 0.41, y: 0.45 },
      ],
    },
    {
      id: "haven-c",
      label: "C SITE",
      kind: "site",
      points: [
        { x: 0.09, y: 0.15 },
        { x: 0.31, y: 0.15 },
        { x: 0.31, y: 0.4 },
        { x: 0.09, y: 0.4 },
      ],
    },
  ],
  wallSegments: [
    ...rectWalls(0.06, 0.08, 0.88, 0.84),
    // C Long corridor walls
    { x1: 0.19, y1: 0.42, x2: 0.19, y2: 0.72 },
    { x1: 0.06, y1: 0.42, x2: 0.12, y2: 0.42 },
    // C Garage / Double Doors
    { x1: 0.32, y1: 0.18, x2: 0.32, y2: 0.36 },
    { x1: 0.32, y1: 0.43, x2: 0.32, y2: 0.64 },
    { x1: 0.24, y1: 0.48, x2: 0.32, y2: 0.48 },
    // B Site pillar & Mid Window
    ...rectWalls(0.47, 0.32, 0.06, 0.06),
    { x1: 0.39, y1: 0.47, x2: 0.46, y2: 0.47 },
    { x1: 0.54, y1: 0.47, x2: 0.61, y2: 0.47 },
    // A Short / Sewers & A Long divider
    { x1: 0.67, y1: 0.18, x2: 0.67, y2: 0.36 },
    { x1: 0.67, y1: 0.43, x2: 0.67, y2: 0.66 },
    { x1: 0.79, y1: 0.43, x2: 0.79, y2: 0.71 },
    // A Site cover box & C Site cover box
    ...rectWalls(0.77, 0.24, 0.06, 0.06),
    ...rectWalls(0.17, 0.24, 0.06, 0.06),
  ],
  callouts: [
    { name: "C SITE", x: 0.2, y: 0.18, emphasis: "site" },
    { name: "C LONG", x: 0.13, y: 0.6, emphasis: "lane" },
    { name: "GARAGE", x: 0.32, y: 0.53, emphasis: "lane" },
    { name: "B SITE", x: 0.5, y: 0.28, emphasis: "site" },
    { name: "MID WINDOW", x: 0.46, y: 0.55, emphasis: "lane" },
    { name: "MID COURTYARD", x: 0.5, y: 0.69, emphasis: "lane" },
    { name: "A SITE", x: 0.8, y: 0.18, emphasis: "site" },
    { name: "A HEAVEN", x: 0.74, y: 0.12, emphasis: "lane" },
    { name: "A SHORT", x: 0.72, y: 0.55, emphasis: "lane" },
    { name: "A LONG", x: 0.86, y: 0.6, emphasis: "lane" },
    { name: "DEF SPAWN", x: 0.5, y: 0.12, emphasis: "lane" },
    { name: "ATK SPAWN", x: 0.5, y: 0.88, emphasis: "lane" },
  ],
};

const SPLIT_BLUEPRINT: TacticalMapBlueprint = {
  id: "split",
  name: "Split",
  subtitle: "Vertical Mid-Ropes Fortress",
  attackerSpawn: { x: 0.5, y: 0.9 },
  defenderSpawn: { x: 0.5, y: 0.1 },
  floorPolygons: [
    [
      { x: 0.08, y: 0.08 },
      { x: 0.92, y: 0.08 },
      { x: 0.92, y: 0.92 },
      { x: 0.08, y: 0.92 },
    ],
  ],
  siteZones: [
    {
      id: "split-a",
      label: "A SITE",
      kind: "site",
      points: [
        { x: 0.65, y: 0.16 },
        { x: 0.89, y: 0.16 },
        { x: 0.89, y: 0.4 },
        { x: 0.65, y: 0.4 },
      ],
    },
    {
      id: "split-b",
      label: "B SITE",
      kind: "site",
      points: [
        { x: 0.11, y: 0.16 },
        { x: 0.35, y: 0.16 },
        { x: 0.35, y: 0.4 },
        { x: 0.11, y: 0.4 },
      ],
    },
    {
      id: "split-mid",
      label: "MID VENT / MAIL",
      kind: "mid",
      points: [
        { x: 0.41, y: 0.34 },
        { x: 0.59, y: 0.34 },
        { x: 0.59, y: 0.67 },
        { x: 0.41, y: 0.67 },
      ],
    },
  ],
  wallSegments: [
    ...rectWalls(0.08, 0.08, 0.84, 0.84),
    // B Main & Garage wall
    { x1: 0.08, y1: 0.43, x2: 0.19, y2: 0.43 },
    { x1: 0.27, y1: 0.43, x2: 0.39, y2: 0.43 },
    { x1: 0.38, y1: 0.16, x2: 0.38, y2: 0.35 },
    { x1: 0.38, y1: 0.43, x2: 0.38, y2: 0.67 },
    // B Pillar
    ...rectWalls(0.2, 0.25, 0.06, 0.065),
    // Mid pillar & Vent split
    ...rectWalls(0.47, 0.44, 0.06, 0.07),
    { x1: 0.62, y1: 0.16, x2: 0.62, y2: 0.35 },
    { x1: 0.62, y1: 0.43, x2: 0.62, y2: 0.67 },
    // A Ramp & A Main choke
    { x1: 0.62, y1: 0.43, x2: 0.72, y2: 0.43 },
    { x1: 0.81, y1: 0.43, x2: 0.92, y2: 0.43 },
    // A Screens cover
    ...rectWalls(0.75, 0.24, 0.055, 0.06),
  ],
  callouts: [
    { name: "B SITE", x: 0.23, y: 0.19, emphasis: "site" },
    { name: "B HEAVEN", x: 0.32, y: 0.29, emphasis: "lane" },
    { name: "B GARAGE", x: 0.23, y: 0.56, emphasis: "lane" },
    { name: "MAIL", x: 0.44, y: 0.36, emphasis: "lane" },
    { name: "VENTS", x: 0.56, y: 0.36, emphasis: "lane" },
    { name: "MID BOTTOM", x: 0.5, y: 0.63, emphasis: "lane" },
    { name: "A SITE", x: 0.77, y: 0.19, emphasis: "site" },
    { name: "A RAMPS", x: 0.68, y: 0.33, emphasis: "lane" },
    { name: "A MAIN", x: 0.78, y: 0.56, emphasis: "lane" },
    { name: "SEWERS", x: 0.68, y: 0.7, emphasis: "lane" },
    { name: "DEF SPAWN", x: 0.5, y: 0.12, emphasis: "lane" },
    { name: "ATK SPAWN", x: 0.5, y: 0.88, emphasis: "lane" },
  ],
};

const BIND_BLUEPRINT: TacticalMapBlueprint = {
  id: "bind",
  name: "Bind",
  subtitle: "No-Mid Dual-Teleporter Refinery",
  attackerSpawn: { x: 0.5, y: 0.9 },
  defenderSpawn: { x: 0.5, y: 0.1 },
  floorPolygons: [
    [
      { x: 0.08, y: 0.08 },
      { x: 0.92, y: 0.08 },
      { x: 0.92, y: 0.92 },
      { x: 0.08, y: 0.92 },
    ],
  ],
  siteZones: [
    {
      id: "bind-a",
      label: "A SITE",
      kind: "site",
      points: [
        { x: 0.62, y: 0.16 },
        { x: 0.89, y: 0.16 },
        { x: 0.89, y: 0.42 },
        { x: 0.62, y: 0.42 },
      ],
    },
    {
      id: "bind-b",
      label: "B SITE",
      kind: "site",
      points: [
        { x: 0.11, y: 0.16 },
        { x: 0.38, y: 0.16 },
        { x: 0.38, y: 0.42 },
        { x: 0.11, y: 0.42 },
      ],
    },
  ],
  wallSegments: [
    ...rectWalls(0.08, 0.08, 0.84, 0.84),
    // Central solid spine (no mid lane on Bind)
    ...rectWalls(0.43, 0.24, 0.14, 0.46),
    // B Long & Hookah walls
    { x1: 0.22, y1: 0.44, x2: 0.22, y2: 0.72 },
    { x1: 0.08, y1: 0.44, x2: 0.14, y2: 0.44 },
    { x1: 0.29, y1: 0.44, x2: 0.43, y2: 0.44 },
    // B Tube cover
    ...rectWalls(0.21, 0.25, 0.07, 0.06),
    // A Lamps (U-Hall) & Showers divider
    { x1: 0.57, y1: 0.44, x2: 0.68, y2: 0.44 },
    { x1: 0.78, y1: 0.44, x2: 0.78, y2: 0.72 },
    // A Truck cover
    ...rectWalls(0.71, 0.25, 0.065, 0.06),
  ],
  callouts: [
    { name: "B SITE", x: 0.24, y: 0.19, emphasis: "site" },
    { name: "B LONG", x: 0.14, y: 0.58, emphasis: "lane" },
    { name: "HOOKAH", x: 0.33, y: 0.54, emphasis: "lane" },
    { name: "B ELBOW", x: 0.14, y: 0.26, emphasis: "lane" },
    { name: "TP A->B", x: 0.5, y: 0.38, emphasis: "lane" },
    { name: "TP B->A", x: 0.5, y: 0.56, emphasis: "lane" },
    { name: "A SITE", x: 0.75, y: 0.19, emphasis: "site" },
    { name: "LAMPS", x: 0.64, y: 0.32, emphasis: "lane" },
    { name: "A SHORT", x: 0.68, y: 0.56, emphasis: "lane" },
    { name: "SHOWERS", x: 0.85, y: 0.56, emphasis: "lane" },
    { name: "DEF SPAWN", x: 0.5, y: 0.12, emphasis: "lane" },
    { name: "ATK SPAWN", x: 0.5, y: 0.88, emphasis: "lane" },
  ],
};

const LOTUS_BLUEPRINT: TacticalMapBlueprint = {
  id: "lotus",
  name: "Lotus",
  subtitle: "3-Site Rotating-Door Ruins",
  attackerSpawn: { x: 0.5, y: 0.9 },
  defenderSpawn: { x: 0.5, y: 0.1 },
  floorPolygons: [
    [
      { x: 0.06, y: 0.08 },
      { x: 0.94, y: 0.08 },
      { x: 0.94, y: 0.92 },
      { x: 0.06, y: 0.92 },
    ],
  ],
  siteZones: [
    {
      id: "lotus-a",
      label: "A SITE",
      kind: "site",
      points: [
        { x: 0.69, y: 0.15 },
        { x: 0.91, y: 0.15 },
        { x: 0.91, y: 0.4 },
        { x: 0.69, y: 0.4 },
      ],
    },
    {
      id: "lotus-b",
      label: "B SITE",
      kind: "site",
      points: [
        { x: 0.41, y: 0.27 },
        { x: 0.59, y: 0.27 },
        { x: 0.59, y: 0.47 },
        { x: 0.41, y: 0.47 },
      ],
    },
    {
      id: "lotus-c",
      label: "C SITE",
      kind: "site",
      points: [
        { x: 0.09, y: 0.15 },
        { x: 0.31, y: 0.15 },
        { x: 0.31, y: 0.4 },
        { x: 0.09, y: 0.4 },
      ],
    },
  ],
  wallSegments: [
    ...rectWalls(0.06, 0.08, 0.88, 0.84),
    // C Mound & Waterfall wall
    { x1: 0.32, y1: 0.17, x2: 0.32, y2: 0.36 },
    { x1: 0.32, y1: 0.44, x2: 0.32, y2: 0.67 },
    { x1: 0.06, y1: 0.43, x2: 0.17, y2: 0.43 },
    // C Pillar
    ...rectWalls(0.18, 0.24, 0.06, 0.06),
    // B Main Pillars
    { x1: 0.41, y1: 0.5, x2: 0.47, y2: 0.5 },
    { x1: 0.53, y1: 0.5, x2: 0.59, y2: 0.5 },
    // A Tree & Rubble walls
    { x1: 0.68, y1: 0.17, x2: 0.68, y2: 0.37 },
    { x1: 0.68, y1: 0.44, x2: 0.68, y2: 0.67 },
    { x1: 0.82, y1: 0.43, x2: 0.94, y2: 0.43 },
    // A Stairs / Hut cover
    ...rectWalls(0.77, 0.24, 0.06, 0.065),
  ],
  callouts: [
    { name: "C SITE", x: 0.2, y: 0.18, emphasis: "site" },
    { name: "C MOUND", x: 0.18, y: 0.57, emphasis: "lane" },
    { name: "WATERFALL", x: 0.35, y: 0.24, emphasis: "lane" },
    { name: "B SITE", x: 0.5, y: 0.31, emphasis: "site" },
    { name: "B PILLARS", x: 0.5, y: 0.61, emphasis: "lane" },
    { name: "A TREE", x: 0.66, y: 0.32, emphasis: "lane" },
    { name: "A SITE", x: 0.8, y: 0.18, emphasis: "site" },
    { name: "A RUBBLE", x: 0.78, y: 0.56, emphasis: "lane" },
    { name: "A ROOT", x: 0.84, y: 0.68, emphasis: "lane" },
    { name: "DEF SPAWN", x: 0.5, y: 0.12, emphasis: "lane" },
    { name: "ATK SPAWN", x: 0.5, y: 0.88, emphasis: "lane" },
  ],
};

export const MAP_BLUEPRINTS: Record<HandDrawnMapId, TacticalMapBlueprint> = {
  ascent: ASCENT_BLUEPRINT,
  haven: HAVEN_BLUEPRINT,
  split: SPLIT_BLUEPRINT,
  bind: BIND_BLUEPRINT,
  lotus: LOTUS_BLUEPRINT,
};

export function isHandDrawnMap(mapId: MapId): mapId is HandDrawnMapId {
  return Object.prototype.hasOwnProperty.call(MAP_BLUEPRINTS, mapId);
}

/** Hand-drawn schematic. Throws for other maps: analysing a profile on the wrong floor plan is worse than failing. */
export function getMapBlueprint(mapId: MapId): TacticalMapBlueprint {
  if (!isHandDrawnMap(mapId)) throw new Error(`No hand-drawn blueprint for map "${mapId}".`);
  return MAP_BLUEPRINTS[mapId];
}

export function findNearestCallout(blueprint: TacticalMapBlueprint, point: Vec2): string {
  let bestName = blueprint.name;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (const callout of blueprint.callouts) {
    const dx = point.x - callout.x;
    const dy = point.y - callout.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestName = callout.name;
    }
  }

  return bestName;
}
