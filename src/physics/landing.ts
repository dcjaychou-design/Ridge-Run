import { WHEELIE_ANGLE, WHEELIE_MIN_SPEED } from "../constants";
import type { CarState, VehicleId } from "../types";
import { bridgeAt, bridgeSlope, bridgeY, type BridgeState } from "./crossings";
import type { RunMutators } from "./mutators";
import { perfectAngleFor } from "./parts";
import { heightAt, slopeAt } from "./terrain";
import { gravityScale } from "./trackProps";
import { getLiveTuning } from "./tuning";

/** Workshop moon gravity replaces the map scale; the two never compound. */
export function effectiveGravityScale(mutators?: Readonly<RunMutators>): number {
  const mapScale = mutators?.moonGravity ? 1 : gravityScale();
  return (mutators?.gravityMult ?? 1) * mapScale;
}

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
  bridges?: BridgeState,
  mutators?: Readonly<RunMutators>,
) {
  const scale = effectiveGravityScale(mutators) * (mutators?.airGravityMult ?? 1);
  const gravity = getLiveTuning().gravity * scale;
  // Keep the warning horizon long enough for lunar and workshop jumps.
  const samples = Math.min(78, Math.ceil(26 / Math.min(1, Math.sqrt(scale))));
  const bottom = (t: number) => car.y + car.vy * t + gravity * t * t / 2 + rideHeight;
  let previous = 0;
  for (let step = 1; step <= samples; step++) {
    let t = step * 0.06;
    const nextX = car.x + car.vx * t;
    const bridge = bridges && bridgeAt(nextX, bridges);
    const sag = bridge && bridge.index === bridges?.active ? bridges.sag : 0;
    // Sweep from the preceding sample, never project through a deck overhead.
    const deck = bridge && bottom(previous) <= bridgeY(bridge, car.x + car.vx * previous, sag);
    const nextY = deck ? bridgeY(bridge, nextX, sag) : heightAt(nextX);
    if (nextY > bottom(t)) {
      previous = t;
      continue;
    }
    for (let n = 0; n < 6; n++) {
      const mid = (previous + t) * 0.5;
      const x = car.x + car.vx * mid;
      if ((deck ? bridgeY(bridge, x, sag) : heightAt(x)) > bottom(mid)) previous = mid;
      else t = mid;
    }
    const x = car.x + car.vx * t;
    const angle = Math.atan(deck ? bridgeSlope(bridge, x, sag) : slopeAt(x));
    const y = deck ? bridgeY(bridge, x, sag) : heightAt(x);
    const error = pitchError(car.angle, angle);
    return { x, y, angle, error, aligned: Math.abs(error) < perfectAngleFor(vehicleId, mutators), seconds: t };
  }
  return null;
}
