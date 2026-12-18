import { PERFECT_ANGLE } from "../constants";
import type { CarState } from "../types";
import { heightAt, slopeAt } from "./terrain";
import { getLiveTuning } from "./tuning";

export function pitchError(angle: number, target: number): number {
  return Math.atan2(Math.sin(angle - target), Math.cos(angle - target));
}

/** A visual reference, not a second solver. Intersect a neutral ballistic arc
 * with the live route; wheel offsets, air inputs and updrafts can change the
 * final touchdown. Recompute every paint so the cue follows those changes. */
export function landingCue(
  car: Pick<CarState, "x" | "y" | "vx" | "vy" | "angle">,
  rideHeight: number,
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
    return { x, y: heightAt(x), angle, error, aligned: Math.abs(error) < PERFECT_ANGLE, seconds: t };
  }
  return null;
}
