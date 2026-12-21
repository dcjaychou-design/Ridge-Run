import { WHEELIE_ANGLE, WHEELIE_MIN_SPEED } from "../constants";
import type { CarState, VehicleId } from "../types";
import { perfectAngleFor } from "./parts";
import { heightAt, slopeAt } from "./terrain";
import { getLiveTuning } from "./tuning";

export function pitchError(angle: number, target: number): number {
  return Math.atan2(Math.sin(angle - target), Math.cos(angle - target));
}

/** Use wrapped angles: after a full flip the rigid body retains its winding. */
export function isWheelie(car: CarState, slope: number): boolean {
  return !car.crashed && car.contactCount > 0 && car.vx > WHEELIE_MIN_SPEED &&
    car.contact[0] && !car.contact[car.contact.length - 1] &&
    pitchError(Math.atan(slope), car.angle) > WHEELIE_ANGLE;
}

/** A visual reference, not a second solver. Intersect a neutral ballistic arc
 * with the live route; wheel offsets, air inputs and updrafts can change the
 * final touchdown. Recompute every paint so the cue follows those changes. */
export function landingCue(
  car: Pick<CarState, "x" | "y" | "vx" | "vy" | "angle">,
  rideHeight: number,
  vehicleId?: VehicleId,
) {
  const gravity = getLiveTuning().gravity;
  const clearance = (t: number) => heightAt(car.x + car.vx * t) -
    (car.y + car.vy * t + gravity * t * t / 2 + rideHeight);
  let previous = 0;
  for (let step = 1; step <= 26; step++) {
    let t = step * 0.06;
    if (clearance(t) > 0) {
      previous = t;
      continue;
    }
    for (let n = 0; n < 6; n++) {
      const mid = (previous + t) * 0.5;
      if (clearance(mid) > 0) previous = mid;
      else t = mid;
    }
    const x = car.x + car.vx * t;
    const angle = Math.atan(slopeAt(x));
    const error = pitchError(car.angle, angle);
    return { x, y: heightAt(x), angle, error, aligned: Math.abs(error) < perfectAngleFor(vehicleId), seconds: t };
  }
  return null;
}
