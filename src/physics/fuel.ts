import {
  FUEL_BURN_IDLE,
  PERFECT_FUEL_COMBO,
  PERFECT_FUEL_REBATE,
  FUEL_BURN_NITRO,
  FUEL_BURN_REVERSE,
  FUEL_BURN_THROTTLE,
  MOTO_WHEELIE_BURN,
  TURBO_BURN_FACTOR,
} from "../constants";
import type { DriveInput } from "../types";
import { getLiveTuning } from "./tuning";

export interface FuelLoad {
  throttle: boolean;
  nitro?: boolean;
  reverse?: boolean;
  turbo?: boolean;
  wheelieAssist?: boolean;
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
    if (load.nitro) burn += FUEL_BURN_NITRO * (load.turbo ? TURBO_BURN_FACTOR : 1);
  } else if (load.reverse) {
    burn += FUEL_BURN_REVERSE;
  }
  if (load.wheelieAssist) burn *= MOTO_WHEELIE_BURN;
  return burn * Math.max(0.25, efficiency) * getLiveTuning().fuelBurnMult;
}

/** A streak rewards precision, but a dry engine still needs a real fuel can. */
export function fuelAfterLanding(fuel: number, capacity: number, combo: number): number {
  return fuel > 0 && combo >= PERFECT_FUEL_COMBO
    ? Math.min(capacity, fuel + PERFECT_FUEL_REBATE)
    : fuel;
}

/** Authorize ignition before solving. The solver applies torque only at tyre contacts. */
export function requestNitro(drive: DriveInput, seconds: number, boostHeld: boolean, assist: boolean): boolean {
  return drive.canDrive && drive.throttle && !drive.brakeHeld && seconds > 0 && (boostHeld || assist);
}

/** Spend only on the fixed steps that actually delivered boost, including touchdown. */
export function remainingNitro(seconds: number, active: boolean, dt: number): number {
  return active && dt > 0 ? Math.max(0, seconds - dt) : seconds;
}
