import {
  BRIDGE_BREAK_TIME, BRIDGE_ENTRY_SPEED, BRIDGE_FLEX_PER_KG, BRIDGE_OVERLOAD_MASS,
  BRIDGE_SLOW_SPEED, START_X, TERRAIN_SEGMENT_LENGTH, WIND_PEAK_ACCEL, WIND_WARNING_DISTANCE,
} from "../constants";
import { clamp, mulberry32, smoothstep, TAU } from "../utils";
import { getLayoutSeed, getWorldMap, getWorldRules, heightAt, onWorldSeedChange, segmentKindAt, slopeAt } from "./terrain";

export interface WindZone {
  index: number;
  start: number;
  end: number;
  sockX: number;
  direction: 1 | -1;
  strength: number;
  phase: number;
}

export interface Bridge {
  index: number;
  start: number;
  end: number;
  y0: number;
  grade: number;
}

// Cache only immutable spans and weather. A menu preview, a rival, or a cache
// eviction cannot transfer damage, bend the player's bridge or change a gust.
const winds = new Map<number, WindZone>();
const HEADWIND_ACCEL = WIND_PEAK_ACCEL * 1.35;
const spans = new Map<number, Bridge | null>();
onWorldSeedChange(() => { winds.clear(); spans.clear(); });

function segmentAt(x: number): number {
  return Math.floor((x - START_X) / TERRAIN_SEGMENT_LENGTH);
}

export function windZoneForSegment(index: number): WindZone | null {
  const headwind = getWorldRules().headwind;
  if ((!headwind && getWorldMap() !== "fjord") || index < 1 || index % 2 !== 1) return null;
  const cached = winds.get(index);
  if (cached) return cached;
  const seed = getLayoutSeed();
  const random = mulberry32(seed ^ Math.imul(index, 0x68e31da4));
  const start = START_X + index * TERRAIN_SEGMENT_LENGTH + 5 + 5 * random();
  const zone: WindZone = {
    index, start, end: start + 34 + 9 * random(), sockX: start - WIND_WARNING_DISTANCE,
    direction: ((index >> 1) ^ seed) & 1 ? -1 : 1,
    strength: WIND_PEAK_ACCEL * (0.8 + 0.2 * random()), phase: TAU * random(),
  };
  if (headwind) {
    zone.direction = -1;
    zone.strength = HEADWIND_ACCEL;
    zone.phase = 0;
  }
  if (winds.size >= 64) winds.clear();
  winds.set(index, zone);
  return zone;
}

/** Direction is fixed over one pass so a 40 m advance warning stays useful;
 * the strength pulses on the race clock, never the animation/audio clock. */
export function gustAt(zone: WindZone, runTime: number): number {
  return zone.direction * zone.strength * gustWave(runTime, zone.phase);
}

function gustWave(runTime: number, phase: number): number {
  return 0.75 + 0.18 * Math.sin(1.7 * runTime + phase) + 0.07 * Math.sin(3.3 * runTime + phase);
}

export function windAt(x: number, runTime: number, headwind = getWorldRules().headwind): number {
  if (headwind) return -HEADWIND_ACCEL * gustWave(runTime, 0);
  const zone = windZoneForSegment(segmentAt(x));
  if (!zone || x <= zone.start || x >= zone.end) return 0;
  return gustAt(zone, runTime) * smoothstep(0, 6, Math.min(x - zone.start, zone.end - x));
}

/** Both approaches are on the banks, inset past the twin lips of a summit
 * gap. The valley itself is unmodified, including on historical canyon routes. */
export function bridgeForSegment(index: number): Bridge | null {
  const map = getWorldMap();
  if ((map !== "trestle" && map !== "canyon") || index < 1 || !Number.isInteger(index)) return null;
  const cached = spans.get(index);
  if (cached !== undefined) return cached;
  const x = START_X + index * TERRAIN_SEGMENT_LENGTH;
  const kind = segmentKindAt(x);
  let bridge: Bridge | null = null;
  if ((kind === "basin" || kind === "summitGap") &&
      (map === "trestle" || mulberry32(getLayoutSeed() ^ Math.imul(index, 0x9e3779b1))() < 0.18)) {
    const inset = kind === "basin" ? 10 : 14;
    const start = x + inset, end = x + TERRAIN_SEGMENT_LENGTH - inset;
    const y0 = heightAt(start);
    bridge = { index, start, end, y0, grade: (heightAt(end) - y0) / (end - start) };
  }
  if (spans.size >= 64) spans.clear();
  spans.set(index, bridge);
  return bridge;
}

/** A clamped beam's first bending mode. Both end posts stay fixed even when
 * a fully loaded crawler is stopped in the middle of the deck. */
function bend(bridge: Bridge, x: number): number {
  const u = clamp((x - bridge.start) / (bridge.end - bridge.start), 0, 1);
  return 16 * u * u * (1 - u) * (1 - u);
}

export function bridgeY(bridge: Bridge, x: number, sag = 0): number {
  return bridge.y0 + (x - bridge.start) * bridge.grade + sag * bend(bridge, x);
}

export function bridgeSlope(bridge: Bridge, x: number, sag = 0): number {
  const length = bridge.end - bridge.start;
  const u = clamp((x - bridge.start) / length, 0, 1);
  return bridge.grade + sag * 32 * u * (1 - u) * (1 - 2 * u) / length;
}

/** One vehicle can load at most one span. Broken IDs survive a rescue;
 * everything here belongs to a single run, not to the route cache. */
export interface BridgeState {
  active: number | null;
  sag: number;
  velocity: number;
  load: number;
  overload: number;
  wheels: number;
  /** Bitmask of unloaded tyres above the deck at the previous fixed sample. */
  above: number;
  broken: Set<number>;
}

export function newBridgeState(): BridgeState {
  return { active: null, sag: 0, velocity: 0, load: 0, overload: 0, wheels: 0, above: 0, broken: new Set() };
}

export function bridgeAt(x: number, state: BridgeState): Bridge | null {
  const bridge = bridgeForSegment(segmentAt(x));
  return bridge && x >= bridge.start && x <= bridge.end && !state.broken.has(bridge.index) ? bridge : null;
}

export function contactY(x: number, state: BridgeState): number {
  const bridge = state.wheels && bridgeAt(x, state);
  return bridge ? bridgeY(bridge, x, state.sag) : heightAt(x);
}

export function contactSlope(x: number, state: BridgeState): number {
  const bridge = state.wheels && bridgeAt(x, state);
  return bridge ? bridgeSlope(bridge, x, state.sag) : slopeAt(x);
}

/** Airborne control and dust should reference the deck only from above. */
export function heightBelow(x: number, y: number, state: BridgeState): number {
  const bridge = bridgeAt(x, state);
  if (bridge) {
    const deck = bridgeY(bridge, x, state.active === bridge.index ? state.sag : 0);
    if (y <= deck) return deck;
  }
  return heightAt(x);
}

/** Span margins exceed every rig's reach. Resolve one candidate per step,
 * but only let individual wheels that actually crossed the deck support it. */
export function beginBridgeStep(state: BridgeState, x: number): Bridge | null {
  const candidate = bridgeForSegment(segmentAt(x));
  const bridge = candidate && !state.broken.has(candidate.index) ? candidate : null;
  const active = bridge?.index ?? null;
  if (active !== state.active) {
    state.active = active;
    state.sag = state.velocity = state.load = state.overload = state.wheels = state.above = 0;
  }
  return bridge;
}

/** Relative motion, not world vy, decides whether a wheel lands on a moving
 * or inclined deck. A compressed strut stays latched through rebound until
 * the tyre separates. The two routes share a short lip at either bank. */
export function deckContact(
  bridge: Bridge, state: BridgeState, i: number, x: number, y: number,
  vx: number, vy: number, radius: number, wasGrounded: boolean, dt: number,
): boolean {
  if (!(dt > 0) || state.broken.has(bridge.index)) return false;
  const bit = 1 << i;
  const above = (state.above & bit) !== 0;
  state.above &= ~bit;
  if (x < bridge.start || x > bridge.end) return false;
  const slope = bridgeSlope(bridge, x, state.sag);
  const depth = y + radius * Math.hypot(1, slope) - bridgeY(bridge, x, state.sag);
  if (depth <= 0) {
    state.above |= bit;
    return false;
  }
  if (wasGrounded && (state.wheels & bit)) return true;
  const closing = vy - slope * vx - deckVelocity(bridge, state, x);
  if (closing <= 0) return false;
  if (above) return true;
  // At speed a planted tyre can roll onto the common lip despite its static
  // strut compression. A slow approach follows the original road into the dip.
  const entered = (vx > 0 && x - bridge.start <= vx * dt) || (vx < 0 && bridge.end - x <= -vx * dt);
  return entered && (wasGrounded ? Math.abs(vx) >= BRIDGE_ENTRY_SPEED : depth <= closing * dt);
}

export function deckVelocity(bridge: Bridge, state: BridgeState, x: number): number {
  return bend(bridge, x) * state.velocity;
}

/** Single damped degree of freedom; load is the sum of supported axle
 * shares, not a full car's weight per wheel. Fracture requires a sustained
 * heavy load at walking speed away from the reinforced end posts. */
export function stepBridge(
  bridge: Bridge, state: BridgeState, wheels: number, load: number,
  x: number, speed: number, mass: number, dt: number, safeLoad = false,
): void {
  if (!(dt > 0) || state.broken.has(bridge.index)) return;
  state.wheels = wheels;
  state.load = load;
  const flex = bend(bridge, x);
  const target = load * flex * mass * BRIDGE_FLEX_PER_KG * (safeLoad ? 0.55 : 1);
  state.velocity += ((target - state.sag) * 65 - state.velocity * 11) * dt;
  state.sag = clamp(state.sag + state.velocity * dt, -0.12, 0.96);
  if (!safeLoad && mass >= BRIDGE_OVERLOAD_MASS && load > 0 && flex > 0.25 && Math.abs(speed) < BRIDGE_SLOW_SPEED) {
    state.overload += dt / BRIDGE_BREAK_TIME;
    if (state.overload >= 1 - 1e-9) {
      state.broken.add(bridge.index);
      state.overload = 1;
      state.wheels = state.load = 0;
    }
  } else state.overload = 0;
}
