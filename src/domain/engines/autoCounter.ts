import { findOptimalSmokePin, findOptimalSmokePlan } from "@/domain/engines/counterOptimizer";
import { selectTakeawayAnchor, simulateCounterStrats } from "@/domain/engines/counterStrat";
import type {
  CounterPin,
  CounterSimResult,
  OperatorAnchorProfile,
  TacticalMapBlueprint,
} from "@/domain/types";

/** Two smokes closer than this mostly overlap; the optimizer's own plan uses the same spacing. */
const MIN_PIN_SPACING_RADII = 1.4;
/** The optimizer keeps a crossing smoke at least this far beyond its own radius. */
const CROSSING_CLEARANCE = 0.01;

function hasNoEffect(sim: CounterSimResult): boolean {
  return sim.totalCorridorOccludedPct === 0 && sim.duelRaysHitTotal === 0;
}

/** Whether a smoke is too close to an Operator to be in front of them: it covers where they stand. */
export function isSmokeOnPosition(pin: CounterPin, anchors: OperatorAnchorProfile[]): boolean {
  return (
    pin.kind === "smoke" &&
    anchors.some(
      ({ anchor }) =>
        Math.hypot(anchor.x - pin.x, anchor.y - pin.y) <= pin.radius + CROSSING_CLEARANCE
    )
  );
}

/**
 * The smoke Auto-Counter puts on the map. When a wall ends the Operator's view closer than the
 * nearest legal crossing smoke, that smoke covers nothing, so the position itself is smoked. The
 * stage backtest keeps calling the optimizer directly: this only changes what a coach is offered.
 */
export function findAutoCounterPin(
  anchor: OperatorAnchorProfile,
  blueprint: TacticalMapBlueprint,
  smokeRadius: number,
  mode: "crossing" | "on-anchor" = "crossing"
): CounterPin {
  const pin = findOptimalSmokePin(anchor, blueprint, smokeRadius, undefined, mode);
  if (
    mode === "crossing" &&
    hasNoEffect(simulateCounterStrats([anchor], blueprint.wallSegments, [pin]))
  ) {
    return findOptimalSmokePin(anchor, blueprint, smokeRadius, undefined, "on-anchor");
  }
  return pin;
}

/**
 * The optimizer's two crossing smokes, as long as each one does something and together they cover at
 * least what the single Auto-Counter smoke does. Otherwise that single smoke plus the best addition.
 * In "on-anchor" mode both smokes go on Operator positions.
 */
export function findAutoCounterPlan(
  anchors: OperatorAnchorProfile[],
  blueprint: TacticalMapBlueprint,
  smokeRadius: number,
  mode: "crossing" | "on-anchor" = "crossing"
): CounterPin[] {
  const mainAnchor = selectTakeawayAnchor(anchors);
  if (!mainAnchor) return [];
  const simulate = (pins: CounterPin[]) =>
    simulateCounterStrats(anchors, blueprint.wallSegments, pins);

  const mainPin = findAutoCounterPin(mainAnchor, blueprint, smokeRadius, mode);
  const mainCoverage = simulate([mainPin]).totalCorridorOccludedPct;
  const plan = mode === "crossing" ? findOptimalSmokePlan(anchors, blueprint, smokeRadius, 2) : [];
  if (
    plan.length > 0 &&
    plan.every((pin) => !hasNoEffect(simulate([pin]))) &&
    simulate(plan).totalCorridorOccludedPct >= mainCoverage
  ) {
    return plan;
  }

  let best = [mainPin];
  let bestCoverage = mainCoverage;
  for (const anchor of anchors) {
    if (anchor.id === mainAnchor.id) continue;
    const pin = findAutoCounterPin(anchor, blueprint, smokeRadius, mode);
    const spacing = Math.hypot(pin.x - mainPin.x, pin.y - mainPin.y);
    if (spacing < smokeRadius * MIN_PIN_SPACING_RADII) continue;
    const candidate = [mainPin, { ...pin, id: `${pin.id}-${anchor.id}` }];
    const coverage = simulate(candidate).totalCorridorOccludedPct;
    if (coverage > bestCoverage) {
      best = candidate;
      bestCoverage = coverage;
    }
  }
  return best;
}
