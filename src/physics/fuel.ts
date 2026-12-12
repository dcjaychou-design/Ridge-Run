import {
  FUEL_BURN_IDLE,
  FUEL_BURN_NITRO,
  FUEL_BURN_REVERSE,
  FUEL_BURN_THROTTLE,
} from "../constants";

export interface FuelLoad {
  throttle: boolean;
  nitro?: boolean;
  reverse?: boolean;
}

/**
 * Fuel units burned per second based on real engine load rather than free
 * coasting speed. Releasing the throttle downhill or in mid-air drops burn
 * down to idle; tank efficiency upgrades reduce the entire engine burn.
 */
export function fuelBurnRate(load: FuelLoad, efficiency: number): number {
  let burn = FUEL_BURN_IDLE;
  if (load.throttle) {
    burn += FUEL_BURN_THROTTLE;
    if (load.nitro) burn += FUEL_BURN_NITRO;
  } else if (load.reverse) {
    burn += FUEL_BURN_REVERSE;
  }
  return burn * Math.max(0.25, efficiency);
}
