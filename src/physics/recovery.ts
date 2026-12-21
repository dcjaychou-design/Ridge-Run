import { RESCUE_FUEL_COST, START_X } from "../constants";
import { slopeAt } from "./terrain";

export interface RescueState {
  /** The run has already spent its single rollover rescue (legacy boolean). */
  used: boolean;
  /** Number of rescues already consumed in this run (for extra-rescue mutators). */
  usedCount?: number;
  /** Maximum rescues allowed (default 1). */
  maxRescues?: number;
  /** True when rescue costs 0 fuel. */
  free?: boolean;
  /** True when rescues are disabled (strict no-crash trials). */
  disabled?: boolean;
  fuel: number;
}

/**
 * A run gets one rollover rescue by default (or 1 + extraRescues with mutators),
 * and only while the tank can pay for it (unless freeRescue is active).
 */
export function canRescue(state: RescueState): boolean {
  if (state.disabled) return false;
  const max = state.maxRescues ?? 1;
  const used = state.usedCount ?? (state.used ? 1 : 0);
  if (used >= max) return false;
  if (state.free) return state.fuel > 0;
  return state.fuel > RESCUE_FUEL_COST;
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
