import {
  BUMP_STOP, CARGO_BASE_COINS, CARGO_BUMP_SPEED, CARGO_CRATES, CARGO_DROP_SPEED,
  CARGO_FUEL, CARGO_MULTIPLIERS, CARGO_TIP_ANGLE, DAMPER, MAX_SOLVER_SPEED,
  MAX_VERTICAL_SPEED, SPRING, SUSPENSION_TRAVEL, TRAILER_ANGLE_LIMIT, TRAILER_HINGE_DAMPING,
  TRAILER_HITCH, TRAILER_LENGTH, TRAILER_MASS, TRAILER_MAX_SPIN, TRAILER_WHEEL_RADIUS,
  TRAILER_WHEEL_Y,
} from "../constants";
import type { CarState, TrailerState } from "../types";
import { clamp } from "../utils";
import { bridgeSlope, bridgeY, deckContact, deckVelocity, type Bridge, type BridgeState } from "./crossings";
import { pitchError } from "./landing";
import { heightAt, slopeAt } from "./terrain";

export function cargoDelivery(crates: number) {
  const multiplier = CARGO_MULTIPLIERS[clamp(Math.floor(crates), 0, CARGO_CRATES)] ?? 0;
  return { coins: Math.round(CARGO_BASE_COINS * multiplier), fuel: multiplier ? CARGO_FUEL : 0, multiplier };
}

function hitch(car: CarState) {
  const c = Math.cos(car.angle), s = Math.sin(car.angle);
  return {
    x: car.x + TRAILER_HITCH.x * c - TRAILER_HITCH.y * s,
    y: car.y + TRAILER_HITCH.x * s + TRAILER_HITCH.y * c,
  };
}

/** Fit the third axle separately. The back of the launch apron is already
 * sloped, and rescue may place the tractor and trailer on different banks. */
export function seatTrailer(
  car: CarState, lift: number, surfaceY = heightAt, surfaceSlope = slopeAt, crates = CARGO_CRATES,
): TrailerState {
  const pin = hitch(car);
  let angle = car.angle;
  for (let i = 0; i < 4; i++) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const wx = pin.x - TRAILER_LENGTH * c - TRAILER_WHEEL_Y * s;
    const wy = pin.y - TRAILER_LENGTH * s + TRAILER_WHEEL_Y * c;
    const slope = surfaceSlope(wx);
    const depth = wy + TRAILER_WHEEL_RADIUS * Math.hypot(1, slope) - surfaceY(wx) + lift;
    const arm = TRAILER_LENGTH * (c + slope * s) + TRAILER_WHEEL_Y * (s - slope * c);
    angle = car.angle + clamp(angle - car.angle + depth / Math.max(0.5, arm), -TRAILER_ANGLE_LIMIT, TRAILER_ANGLE_LIMIT);
  }
  const c = Math.cos(angle), s = Math.sin(angle);
  const x = pin.x - TRAILER_LENGTH * c, y = pin.y - TRAILER_LENGTH * s;
  return {
    x, y, angle, vx: 0, vy: 0, omega: 0, crates, contact: false, wheelSpin: 0, wheelCompression: 0,
    wheelWorld: { x: x - TRAILER_WHEEL_Y * s, y: y + TRAILER_WHEEL_Y * c },
  };
}

/** Reserve the bit after the tractor's driven axles for this unpowered tyre. */
export function trailerOnDeck(t: TrailerState, bridge: Bridge, state: BridgeState, axle: number, dt: number) {
  const rx = -TRAILER_WHEEL_Y * Math.sin(t.angle), ry = TRAILER_WHEEL_Y * Math.cos(t.angle);
  return deckContact(bridge, state, axle, t.x + rx, t.y + ry, t.vx - t.omega * ry, t.vy + t.omega * rx,
    TRAILER_WHEEL_RADIUS, t.contact, dt);
}

/** The tractor supplies a moving pivot. Predict the free axle under gravity
 * and its own suspension, then alternate the strut stop and rigid drawbar
 * constraints. Always finish on the bar so a hard impact cannot stretch it. */
export function stepTrailer(
  t: TrailerState, car: CarState, dt: number, gravity: number, springFactor: number, damperFactor: number,
  deck: Bridge | null, state: BridgeState,
) {
  const pin = hitch(car);
  const c = Math.cos(t.angle), s = Math.sin(t.angle);
  const wx = t.x - TRAILER_WHEEL_Y * s, wy = t.y + TRAILER_WHEEL_Y * c;
  const ground = deck ? bridgeY(deck, wx, state.sag) : heightAt(wx);
  const slope = deck ? bridgeSlope(deck, wx, state.sag) : slopeAt(wx);
  const norm = 1 / Math.hypot(1, slope);
  const vx = t.vx - t.omega * TRAILER_WHEEL_Y * c;
  const vy = t.vy - t.omega * TRAILER_WHEEL_Y * s - (deck ? deckVelocity(deck, state, wx) : 0);
  const closing = (vy - vx * slope) * norm;
  const depth = (wy - ground) * norm + TRAILER_WHEEL_RADIUS;
  const hit = !t.contact && depth > 0 ? Math.max(0, closing) : 0;
  t.contact = depth > 0;
  const spring = SPRING * springFactor * Math.min(depth, SUSPENSION_TRAVEL);
  const stop = BUMP_STOP * Math.max(0, depth - SUSPENSION_TRAVEL * 0.55);
  const support = t.contact ? Math.max(0, spring + stop + DAMPER * damperFactor * closing) / TRAILER_MASS : 0;
  const damping = TRAILER_HINGE_DAMPING * (car.omega - t.omega) * TRAILER_LENGTH;
  let x = t.x + (t.vx + (slope * norm * support + damping * s) * dt) * dt;
  let y = t.y + (t.vy + (gravity - norm * support - damping * c) * dt) * dt;
  let angle = t.angle;
  // Use the same tangent plane for all projections in this fixed step.
  for (let i = 0; i < 4; i++) {
    const strut = TRAILER_WHEEL_Y - SUSPENSION_TRAVEL;
    const dx = x - strut * Math.sin(angle) - wx;
    const dy = y + strut * Math.cos(angle) - ground;
    const excess = Math.max(0, (dy - slope * dx) * norm + TRAILER_WHEEL_RADIUS);
    x += excess * slope * norm;
    y -= excess * norm;
    const requested = Math.atan2(pin.y - y, pin.x - x);
    const turn = clamp(pitchError(requested, t.angle), -TRAILER_MAX_SPIN * dt, TRAILER_MAX_SPIN * dt);
    const relative = pitchError(t.angle + turn, car.angle);
    angle = car.angle + clamp(relative, -TRAILER_ANGLE_LIMIT, TRAILER_ANGLE_LIMIT);
    x = pin.x - TRAILER_LENGTH * Math.cos(angle);
    y = pin.y - TRAILER_LENGTH * Math.sin(angle);
  }

  // A box can be thrown by a sharp shock normal to its bed or when the bed
  // tips past the retaining lip. Resting tilted is not a new loss each tick.
  const tipped = Math.cos(angle) < Math.cos(CARGO_TIP_ANGLE) && Math.cos(t.angle) >= Math.cos(CARGO_TIP_ANGLE);
  const shock = hit * Math.max(0, (c + slope * s) * norm);
  const cargoLost = t.crates > 0 && (shock >= CARGO_DROP_SPEED || tipped) ? 1 : 0;
  t.crates -= cargoLost;
  t.omega = clamp(pitchError(angle, t.angle) / dt, -TRAILER_MAX_SPIN, TRAILER_MAX_SPIN);
  t.vx = clamp((x - t.x) / dt, -MAX_SOLVER_SPEED, MAX_SOLVER_SPEED);
  t.vy = clamp((y - t.y) / dt, -MAX_VERTICAL_SPEED, MAX_VERTICAL_SPEED);
  t.x = x;
  t.y = y;
  t.angle = angle;
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const hubX = x - TRAILER_WHEEL_Y * sin, hubY = y + TRAILER_WHEEL_Y * cos;
  const alignment = cos + slope * sin;
  const penetration = hubY - ground - slope * (hubX - wx) + TRAILER_WHEEL_RADIUS / norm;
  t.wheelCompression = alignment > 0 ? clamp(penetration / alignment, 0, SUSPENSION_TRAVEL) : 0;
  t.wheelWorld.x = hubX + t.wheelCompression * sin;
  t.wheelWorld.y = hubY - t.wheelCompression * cos;
  t.wheelSpin += (t.contact ? (vx + vy * slope) * norm : t.vx * 0.45) * dt / TRAILER_WHEEL_RADIUS;
  return { cargoLost, cargoBump: hit >= CARGO_BUMP_SPEED };
}
