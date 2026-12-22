import {
  BARRIER_DRAG, BARRIER_HEIGHT, CHUNK, GATE_RADIUS, GEOTHERMAL_ERUPTION, GEOTHERMAL_LIFT,
  GEOTHERMAL_PERIOD, GEOTHERMAL_WARNING, GRAVITY, LUNAR_GRAVITY_SCALE, MAX_SOLVER_SPEED, MAX_VERTICAL_SPEED,
  PAD_COOLDOWN, PAD_IMPULSE, PAD_LENGTH, ROCK_FALL_TIME, ROCK_RADIUS, ROCK_WARNING_DISTANCE,
  SPRINT_DISTANCE, STAGE_LENGTH, START_X,
  TERRAIN_SEGMENT_LENGTH, TRUCK_BARRIER_REDUCTION,
} from "../constants";
import { generateChunkItems } from "../items";
import type { CarState, Item, Vec2, VehicleConfig } from "../types";
import { clamp, lerp, mulberry32, TAU } from "../utils";
import { newBridgeState, type BridgeState } from "./crossings";
import { MAP_ORDER, themeAtStage } from "./maps";
import type { RunMutators } from "./mutators";
import {
  createTerrainSampler, cycleBoostFor, getLayoutSeed, getWorldMap, getWorldSeed, heightAt, onWorldSeedChange,
  segmentKindAt, slopeAt, terrainDifficultyAt,
} from "./terrain";

export interface TrackProp extends Vec2 {
  readonly id: number;
  readonly kind: "gate" | "pad" | "barrier" | "rock" | "crystal";
  readonly material: "wood" | "ice" | "post" | "basalt" | "crystal";
}

export interface GeothermalVent {
  readonly x: number;
  readonly width: number;
  readonly phase: number;
}

interface SegmentLayout {
  props: TrackProp[];
  vent: GeothermalVent | null;
}

const layouts = new Map<number, SegmentLayout>();
onWorldSeedChange(() => layouts.clear());

export function gravityScale(): number {
  return getWorldMap() === "lunar" ? LUNAR_GRAVITY_SCALE : 1;
}

export function geothermalVentForSegment(index: number): GeothermalVent | null {
  return getWorldMap() === "volcano" ? layoutForSegment(index).vent : null;
}

/** Both the warning plume and the force use this same run-clock phase, including after a rescue. */
export function geothermalPhase(vent: GeothermalVent, runTime: number): "idle" | "warning" | "eruption" {
  const elapsed = (runTime + vent.phase / TAU * GEOTHERMAL_PERIOD + 1e-9) % GEOTHERMAL_PERIOD;
  if (elapsed < GEOTHERMAL_WARNING) return "warning";
  return elapsed < GEOTHERMAL_WARNING + GEOTHERMAL_ERUPTION ? "eruption" : "idle";
}

export function geothermalLiftAt(x: number, runTime: number): number {
  if (getWorldMap() !== "volcano" || x < START_X) return 0;
  const vent = geothermalVentForSegment(Math.floor((x - START_X) / TERRAIN_SEGMENT_LENGTH));
  return vent && Math.abs(x - vent.x) < vent.width / 2 && geothermalPhase(vent, runTime) === "eruption"
    ? -GEOTHERMAL_LIFT : 0;
}

export function propsForSegment(index: number): readonly TrackProp[] {
  return layoutForSegment(index).props;
}

/** Bounded random access: a segment inspects only its own immutable pickup layout.
 * Never use collected/magnetized items or the order in which tiles were visited. */
function layoutForSegment(index: number): SegmentLayout {
  if (index < 0 || !Number.isInteger(index)) return { props: [], vent: null };
  const cached = layouts.get(index);
  if (cached) return cached;
  const map = getWorldMap();
  const distance = index * TERRAIN_SEGMENT_LENGTH;
  const base = START_X + distance;
  const segment = segmentKindAt(base);
  const theme = themeAtStage(map, Math.floor((distance + TERRAIN_SEGMENT_LENGTH / 2) / STAGE_LENGTH));
  const rng = mulberry32(getLayoutSeed() ^ Math.imul(index + 1, 0x85ebca6b) ^ Math.imul(1 + MAP_ORDER.indexOf(map), 0x9e3779b1));
  const layout: SegmentLayout = { props: [], vent: null };
  const { props } = layout;
  // The official course chooses slots. Live relief changes only their world Y.
  const course = createTerrainSampler(getWorldSeed(), undefined, map);
  const pickups: Item[] = [];
  for (let chunk = Math.floor(distance / CHUNK); chunk <= Math.floor((distance + TERRAIN_SEGMENT_LENGTH) / CHUNK); chunk++) {
    generateChunkItems(chunk, pickups, course);
  }
  const place = (kind: TrackProp["kind"] | "vent", offset: number, lift = 0) => {
    // Signature objects get first choice and can search the whole block. Keep the seven
    // original candidate positions (and their order) for all pre-existing furniture.
    const attempts = kind === "vent" || kind === "rock" || kind === "crystal" ? 37 : 7;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const shift = Math.ceil(attempt / 2) * (attempt % 2 ? 1.5 : -1.5);
      const x = base + offset + shift;
      if (x < base + 5 || x > base + TERRAIN_SEGMENT_LENGTH - 5) continue;
      const d = x - START_X;
      if (Math.abs(d - SPRINT_DISTANCE) < 4 || Math.abs(d - Math.round(d / STAGE_LENGTH) * STAGE_LENGTH) < 4) continue;
      if (Math.abs(d - Math.round(d / 100) * 100) < 2.5) continue;
      if (props.some(p => Math.abs(x - p.x) < 7) || (layout.vent && Math.abs(x - layout.vent.x) < 7)) continue;
      const y = course.heightAt(x) - lift;
      if (pickups.some(p => kind === "gate"
        ? Math.hypot(p.x - x, p.y - y) < GATE_RADIUS + 0.7
        : Math.abs(p.x - x) < (kind === "pad" ? PAD_LENGTH / 2 + 0.8 : 1.6))) continue;
      if (kind === "vent") {
        layout.vent = { x, width: 8 + rng() * 2, phase: rng() * TAU };
        return;
      }
      props.push({ id: index * 4 + props.length, kind, x, y: heightAt(x) - lift,
        material: kind === "rock" ? "basalt" : kind === "crystal" ? "crystal" :
          theme === "glacier" ? "ice" : theme === "cavern" || theme === "volcano" || theme === "lunar" ? "post" : "wood" });
      return;
    }
  };
  const density = cycleBoostFor(distance);
  if (index > 0 && theme === "volcano") {
    if (index % 4 === 1 || (index % 4 === 3 && rng() < 0.5 + density * 0.6)) place("vent", 24 + rng() * 8);
    else if (index % 4 === 2 || (index % 4 === 0 && rng() < 0.24 + density * 0.6)) place("rock", 20 + rng() * 16);
  }
  if (segment === "crater") place("crystal", 34 + rng() * 6);
  // A safe first valley teaches the pad; later loops fill more of the free slots.
  if (index === 0 || rng() < 0.72 + density * 0.4 || segment === "summitGap" || segment === "launch") {
    switch (segment) {
      case "launch": {
        const lift = 3.15 + (terrainDifficultyAt(distance) - 0.84) * 1.4;
        place("gate", 45, lift);
        if (theme === "summit") place("gate", 37, lift - 0.6);
        break;
      }
      case "summitGap":
        place("gate", 24, 2.8);
        place("gate", 48, 3.1);
        break;
      case "climb": place("pad", 7); break;
      case "basin": place("pad", 14); break;
      case "crater": place("gate", 21, 4.2); break;
      case "rolling":
        if (index === 0 || rng() < 0.55) place("pad", 38);
        else place("barrier", 22);
        break;
      case "tunnel": case "whoops": place("barrier", 30); break;
    }
    if (index > 0 && segment !== "tunnel" && segment !== "summitGap" && rng() < 0.1 + density * 0.55) {
      place(segment === "launch" ? "pad" : "barrier", segment === "launch" ? 16 : 43);
    }
  }
  props.sort((a, b) => a.x - b.x);
  if (layouts.size >= 64) layouts.clear();
  layouts.set(index, layout);
  return layout;
}

export interface FallingRock {
  readonly target: TrackProp;
  readonly startTime: number;
}

/** The red ring marks the end of a two-second arc, independent of rendering cadence. */
export function rockPosition(rock: FallingRock, time: number): Vec2 {
  const t = clamp((time - rock.startTime) / ROCK_FALL_TIME, 0, 1);
  return {
    x: rock.target.x + 4 * (1 - t),
    y: heightAt(rock.target.x) - ROCK_RADIUS - 0.5 * GRAVITY * ROCK_FALL_TIME ** 2 * (1 - t * t),
  };
}

/** Consumption belongs to a run, not to a cached tile or a rival replay. */
export interface PropState {
  spent: Set<number>;
  padUntil: number;
  padContact: number | null;
  bridges: BridgeState;
  rocks: Map<number, FallingRock>;
}

export function newPropState(): PropState {
  return { spent: new Set(), padUntil: 0, padContact: null, bridges: newBridgeState(), rocks: new Map() };
}

function hitsBarrier(car: CarState, config: VehicleConfig, prop: TrackProp): boolean {
  const bottom = prop.y, top = bottom - BARRIER_HEIGHT;
  for (const wheel of car.wheelWorld) {
    const dx = wheel.x - prop.x;
    const dy = wheel.y - clamp(wheel.y, top, bottom);
    if (dx * dx + dy * dy <= config.wheelRadius ** 2) return true;
  }
  // The three belly probes also cover bumper contact when the front wheel is raised.
  const c = Math.cos(car.angle), s = Math.sin(car.angle);
  return config.chassisPoints.some(p => {
    const y = car.y + s * p.x + c * p.y;
    return Math.abs(car.x + c * p.x - s * p.y - prop.x) < 0.25 && y >= top && y <= bottom;
  });
}

function hitsRock(car: CarState, config: VehicleConfig, rock: Vec2): boolean {
  if (Math.abs(rock.x - car.x) > 4 || Math.abs(rock.y - car.y) > 4) return false;
  const reach = config.wheelRadius + ROCK_RADIUS;
  if (car.wheelWorld.some(w => (w.x - rock.x) ** 2 + (w.y - rock.y) ** 2 <= reach ** 2)) return true;

  // Work in car space. Join consecutive probes to cover the wide gaps along a truck roof.
  const c = Math.cos(car.angle), s = Math.sin(car.angle);
  const x = c * (rock.x - car.x) + s * (rock.y - car.y);
  const y = c * (rock.y - car.y) - s * (rock.x - car.x);
  for (const points of [config.roofPoints, config.chassisPoints]) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!, b = points[i]!;
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
      if ((x - a.x - dx * t) ** 2 + (y - a.y - dy * t) ** 2 <= ROCK_RADIUS ** 2) return true;
    }
  }
  return false;
}

function stepRocks(
  state: PropState, car: CarState, config: VehicleConfig, segment: number, time: number, onHit: (prop: TrackProp) => void,
): void {
  // Only the current block and its neighbour can enter warning range. An armed rock
  // keeps falling even if the driver backs out, and a missed rock stays spent.
  for (let i = segment; i <= segment + 1; i++) {
    for (const prop of propsForSegment(i)) {
      if (prop.kind !== "rock" || state.spent.has(prop.id) || state.rocks.has(prop.id)) continue;
      if (prop.x >= car.x && prop.x - car.x <= ROCK_WARNING_DISTANCE) {
        state.rocks.set(prop.id, { target: prop, startTime: time });
      }
    }
  }
  for (const [id, rock] of state.rocks) {
    const elapsed = time - rock.startTime;
    const position = rockPosition(rock, time);
    const hit = elapsed <= ROCK_FALL_TIME + 1e-9 && hitsRock(car, config, position);
    if (!hit && elapsed < ROCK_FALL_TIME - 1e-9) continue;
    state.rocks.delete(id);
    state.spent.add(id);
    if (hit) onHit({ ...rock.target, ...position });
  }
}

/** Resolve after each fixed physics step. Segment margins exceed the longest rig's reach. */
export function stepTrackProps(
  state: PropState, car: CarState, config: VehicleConfig, previous: Vec2,
  time: number, dt: number, onHit: (prop: TrackProp) => void,
  mutators?: Readonly<RunMutators>,
): void {
  if (!(dt > 0) || car.crashed) return;
  let touching: number | null = null;
  const segment = Math.floor((car.x - START_X) / TERRAIN_SEGMENT_LENGTH);
  if (getWorldMap() === "volcano") stepRocks(state, car, config, segment, time, onHit);
  for (const prop of propsForSegment(segment)) {
    if (prop.kind === "rock" || state.spent.has(prop.id) || Math.abs(car.x - prop.x) > 4) continue;
    if (prop.kind === "crystal") {
      if (Math.hypot(car.x - prop.x, car.y - (prop.y - 1.1)) > 1.55) continue;
    } else if (prop.kind === "gate") {
      if (previous.x >= prop.x || car.x < prop.x) continue;
      const y = lerp(previous.y, car.y, (prop.x - previous.x) / (car.x - previous.x));
      if (Math.abs(y - prop.y) > GATE_RADIUS) continue;
    } else if (prop.kind === "pad") {
      if (!car.wheelWorld.some((wheel, i) => car.contact[i] && !(state.bridges.wheels & (1 << i)) &&
        Math.abs(wheel.x - prop.x) <= PAD_LENGTH / 2)) continue;
      touching = prop.id;
      if (state.padContact === prop.id || time < state.padUntil) continue;
      state.padUntil = time + PAD_COOLDOWN;
      const slope = slopeAt(prop.x);
      const impulse = PAD_IMPULSE * (mutators?.padImpulseMult ?? 1);
      const dx = impulse / Math.hypot(1, slope);
      car.vx = clamp(car.vx + dx, -MAX_SOLVER_SPEED, MAX_SOLVER_SPEED);
      car.vy = clamp(car.vy + dx * slope, -MAX_VERTICAL_SPEED, MAX_VERTICAL_SPEED);
    } else {
      if (!hitsBarrier(car, config, prop)) continue;
      const boost = mutators?.barrierBoost ?? 0;
      if (boost > 0) {
        const dir = car.vx >= 0 ? 1 : -1;
        car.vx = clamp(car.vx + dir * boost, -MAX_SOLVER_SPEED, MAX_SOLVER_SPEED);
      } else {
        const reinforced = config.id === "truck" || config.id === "crawler";
        const drag = BARRIER_DRAG * (reinforced ? 1 - TRUCK_BARRIER_REDUCTION : 1) * (mutators?.barrierDragMult ?? 1);
        car.vx = Math.sign(car.vx) * Math.max(0, Math.abs(car.vx) - drag);
      }
    }
    if (prop.kind !== "pad") state.spent.add(prop.id);
    onHit(prop);
  }
  state.padContact = touching;
}
