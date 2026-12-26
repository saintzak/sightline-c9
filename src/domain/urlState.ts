import type { CounterPin, CounterPinKind, EconomyTier, Side } from "@/domain/types";

export type WorkbenchTab = "utility" | "operator" | "counter" | "shift";

/** Dialog a link opens on top of the board. `prep` is the Match Prep plan and needs an opponent. */
export type WorkbenchView = "prep";

export const PIN_RADIUS_BY_KIND: Record<CounterPinKind, number> = {
  smoke: 0.068,
  flash: 0.045,
  recon: 0.082,
};

const KIND_TO_CODE: Record<CounterPinKind, string> = {
  smoke: "s",
  flash: "f",
  recon: "r",
};

const CODE_TO_KIND: Record<string, CounterPinKind> = {
  s: "smoke",
  f: "flash",
  r: "recon",
};

const MAX_URL_PINS = 8;

const VALID_SIDES = new Set<string>(["attack", "defense", "all"]);
const VALID_ECONOMIES = new Set<string>(["all", "pistol", "eco", "force", "full_buy"]);
const VALID_TABS = new Set<string>(["utility", "operator", "counter", "shift"]);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Encodes up to 8 counter pins into a compact URL-safe query value (kind:x,y,t;...). */
export function encodePinsParam(pins: CounterPin[]): string {
  const valid: string[] = [];
  for (const pin of pins.slice(0, MAX_URL_PINS)) {
    if (!Number.isFinite(pin.x) || !Number.isFinite(pin.y) || !Number.isFinite(pin.deployTimeSec)) {
      continue;
    }
    const code = KIND_TO_CODE[pin.kind];
    if (!code) continue;
    const x = clamp(pin.x, 0, 1).toFixed(3);
    const y = clamp(pin.y, 0, 1).toFixed(3);
    const t = Math.round(clamp(pin.deployTimeSec, 0, 100));
    valid.push(`${code}:${x},${y},${t}`);
  }
  return valid.join(";");
}

/** Decodes a compact pin query string, silently ignoring malformed tokens. */
export function decodePinsParam(raw: string | undefined): CounterPin[] {
  if (!raw || raw.trim().length === 0) return [];
  const pins: CounterPin[] = [];
  const tokens = raw.split(";");
  for (const token of tokens) {
    if (pins.length >= MAX_URL_PINS) break;
    const match = /^([sfr]):([0-9.+-]+),([0-9.+-]+),([0-9.+-]+)$/.exec(token.trim());
    if (!match) continue;
    const kind = CODE_TO_KIND[match[1]!];
    const x = Number(match[2]);
    const y = Number(match[3]);
    const t = Number(match[4]);
    if (!kind || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(t)) continue;
    pins.push({
      id: `url-pin-${pins.length + 1}`,
      kind,
      x: round3(clamp(x, 0, 1)),
      y: round3(clamp(y, 0, 1)),
      radius: PIN_RADIUS_BY_KIND[kind],
      deployTimeSec: Math.round(clamp(t, 0, 100)),
    });
  }
  return pins;
}

export interface ShareUrlState {
  seriesId: string;
  side: Side | "all";
  economy: EconomyTier | "all";
  event?: string;
  tab: WorkbenchTab;
  pins: CounterPin[];
  vsSeriesId?: string | null;
  /** Team being prepared, only when the board shows the opponent instead. */
  ourSeriesId?: string | null;
  view?: WorkbenchView;
}

/** Builds the canonical query string (without leading '?') representing full workbench state. */
export function buildShareUrlSearch(state: ShareUrlState): string {
  const params = new URLSearchParams();
  if (state.seriesId) params.set("p", state.seriesId);
  params.set("side", state.side);
  if (state.economy && state.economy !== "all") {
    params.set("eco", state.economy);
  }
  if (state.event && state.event !== "all") {
    params.set("event", state.event);
  }
  if (state.tab !== "utility") {
    params.set("tab", state.tab);
  }
  const pinsStr = encodePinsParam(state.pins);
  if (pinsStr) {
    params.set("pins", pinsStr);
  }
  if (state.vsSeriesId) {
    params.set("vs", state.vsSeriesId);
    if (state.ourSeriesId && state.ourSeriesId !== state.seriesId) params.set("us", state.ourSeriesId);
    if (state.view) params.set("view", state.view);
  }
  return params.toString();
}

export interface ParsedWorkbenchParams {
  seriesId?: string;
  side?: Side | "all";
  economy?: EconomyTier | "all";
  event?: string;
  tab?: WorkbenchTab;
  pins: CounterPin[];
  vsSeriesId?: string;
  ourSeriesId?: string;
  view?: WorkbenchView;
}

function firstParam(val: string | string[] | undefined): string | undefined {
  return Array.isArray(val) ? val[0] : val;
}

/** Parses and validates Next.js `searchParams` for initial Sightline state hydration. */
export function parseInitialWorkbenchParams(
  params: Record<string, string | string[] | undefined>
): ParsedWorkbenchParams {
  const seriesId = firstParam(params.p);
  const rawSide = firstParam(params.side);
  const rawEco = firstParam(params.eco);
  const rawEvent = firstParam(params.event);
  const rawTab = firstParam(params.tab);
  const rawPins = firstParam(params.pins);
  const rawVs = firstParam(params.vs);
  const rawUs = firstParam(params.us);

  return {
    seriesId: seriesId && seriesId.trim().length > 0 ? seriesId.trim() : undefined,
    side: rawSide && VALID_SIDES.has(rawSide) ? (rawSide as Side | "all") : undefined,
    economy:
      rawEco && VALID_ECONOMIES.has(rawEco) ? (rawEco as EconomyTier | "all") : undefined,
    event: rawEvent && rawEvent !== "all" ? rawEvent : undefined,
    tab: rawTab && VALID_TABS.has(rawTab) ? (rawTab as WorkbenchTab) : undefined,
    pins: decodePinsParam(rawPins),
    vsSeriesId: rawVs && rawVs.trim().length > 0 ? rawVs.trim() : undefined,
    ourSeriesId: rawUs && rawUs.trim().length > 0 ? rawUs.trim() : undefined,
    view: firstParam(params.view) === "prep" ? "prep" : undefined,
  };
}
