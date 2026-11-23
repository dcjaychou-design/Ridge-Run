import { RESCUE_FUEL_COST, START_X } from "../constants";
import { slopeAt } from "./terrain";

export interface RescueState {
  /** The run has already spent its single rollover rescue. */
  used: boolean;
  fuel: number;
}

/**
 * A run gets exactly one rollover rescue, and only while the tank can pay for
 * it. Keeping the decision pure makes the "second rollover ends the run" and
 * "too dry to rescue" rules directly testable.
 */
export function canRescue(state: RescueState): boolean {
  return !state.used && state.fuel > RESCUE_FUEL_COST;
}

/** Prefer a gentler spot a short distance behind the car. */
export function recoveryPosition(x: number): number {
  const target = Math.max(START_X, x - 7);
  let best = target;
  let steepness = Math.abs(slopeAt(target));
  for (let offset = 2; offset <= 6 && steepness > 0.3; offset += 2) {
    const candidate = Math.max(START_X, target - offset);
    const slope = Math.abs(slopeAt(candidate));
    if (slope < steepness) {
      best = candidate;
      steepness = slope;
    }
  }
  return best;
}
