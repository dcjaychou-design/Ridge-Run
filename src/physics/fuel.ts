import {
  FUEL_BURN_IDLE,
  FUEL_BURN_MIN_THROTTLE,
  FUEL_BURN_PER_METRE,
  FUEL_BURN_THROTTLE_PER_METRE,
} from "../constants";

/** Fuel units per second, mostly tied to horizontal travel. Coasting saves the
 * throttle overhead. Braking itself consumes no extra fuel. */
export function fuelBurnRate(speed: number, throttle: boolean, efficiency: number): number {
  const speedAbs = Math.abs(speed);
  const throttleLoad = throttle
    ? Math.max(FUEL_BURN_MIN_THROTTLE, speedAbs * FUEL_BURN_THROTTLE_PER_METRE)
    : 0;
  return speedAbs * FUEL_BURN_PER_METRE + (FUEL_BURN_IDLE + throttleLoad) * efficiency;
}
