import {
  BARRIER_DRAG, BARRIER_HEIGHT, CHUNK, GATE_RADIUS, MAX_SOLVER_SPEED, MAX_VERTICAL_SPEED,
  PAD_COOLDOWN, PAD_IMPULSE, PAD_LENGTH, SPRINT_DISTANCE, STAGE_LENGTH, START_X,
  TERRAIN_SEGMENT_LENGTH, TRUCK_BARRIER_REDUCTION,
} from "../constants";
import { generateChunkItems } from "../items";
import type { CarState, Item, Vec2, VehicleConfig } from "../types";
import { clamp, lerp, mulberry32 } from "../utils";
import { newBridgeState, type BridgeState } from "./crossings";
import { MAP_ORDER, themeAtStage } from "./maps";
import type { RunMutators } from "./mutators";
import {
  createTerrainSampler, cycleBoostFor, getLayoutSeed, getWorldMap, getWorldSeed, heightAt, onWorldSeedChange,
  segmentKindAt, slopeAt, terrainDifficultyAt,
} from "./terrain";

export interface TrackProp extends Vec2 {
  readonly id: number;
  readonly kind: "gate" | "pad" | "barrier";
  readonly material: "wood" | "ice" | "post";
}

const layouts = new Map<number, readonly TrackProp[]>();
onWorldSeedChange(() => layouts.clear());

/** Bounded random access: a segment inspects only its own immutable pickup layout.
 * Never use collected/magnetized items or the order in which tiles were visited. */
export function propsForSegment(index: number): readonly TrackProp[] {
  if (index < 0 || !Number.isInteger(index)) return [];
  const cached = layouts.get(index);
  if (cached) return cached;
  const map = getWorldMap();
  const distance = index * TERRAIN_SEGMENT_LENGTH;
  const base = START_X + distance;
  const segment = segmentKindAt(base);
  const theme = themeAtStage(map, Math.floor((distance + TERRAIN_SEGMENT_LENGTH / 2) / STAGE_LENGTH));
  const rng = mulberry32(getLayoutSeed() ^ Math.imul(index + 1, 0x85ebca6b) ^ Math.imul(1 + MAP_ORDER.indexOf(map), 0x9e3779b1));
  const props: TrackProp[] = [];
  // The official course chooses slots. Live relief changes only their world Y.
  const course = createTerrainSampler(getWorldSeed(), undefined, map);
  const pickups: Item[] = [];
  for (let chunk = Math.floor(distance / CHUNK); chunk <= Math.floor((distance + TERRAIN_SEGMENT_LENGTH) / CHUNK); chunk++) {
    generateChunkItems(chunk, pickups, course);
  }
  const place = (kind: TrackProp["kind"], offset: number, lift = 0) => {
    for (const shift of [0, 1.5, -1.5, 3, -3, 4.5, -4.5]) {
      const x = base + offset + shift;
      if (x < base + 5 || x > base + TERRAIN_SEGMENT_LENGTH - 5) continue;
      const d = x - START_X;
      if (Math.abs(d - SPRINT_DISTANCE) < 4 || Math.abs(d - Math.round(d / STAGE_LENGTH) * STAGE_LENGTH) < 4) continue;
      if (Math.abs(d - Math.round(d / 100) * 100) < 2.5) continue;
      if (props.some(p => Math.abs(x - p.x) < 7)) continue;
      const y = course.heightAt(x) - lift;
      if (pickups.some(p => kind === "gate"
        ? Math.hypot(p.x - x, p.y - y) < GATE_RADIUS + 0.7
        : Math.abs(p.x - x) < (kind === "pad" ? PAD_LENGTH / 2 + 0.8 : 1.6))) continue;
      props.push({ id: index * 4 + props.length, kind, x, y: heightAt(x) - lift,
        material: theme === "glacier" ? "ice" : theme === "cavern" ? "post" : "wood" });
      return;
    }
  };
  const density = cycleBoostFor(distance);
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
  layouts.set(index, props);
  return props;
}

/** Consumption belongs to a run, not to a cached tile or a rival replay. */
export interface PropState {
  spent: Set<number>;
  padUntil: number;
  padContact: number | null;
  bridges: BridgeState;
}

export function newPropState(): PropState {
  return { spent: new Set(), padUntil: 0, padContact: null, bridges: newBridgeState() };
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

/** Resolve after each fixed physics step. Segment margins exceed the longest rig's reach. */
export function stepTrackProps(
  state: PropState, car: CarState, config: VehicleConfig, previous: Vec2,
  time: number, dt: number, onHit: (prop: TrackProp) => void,
  mutators?: Readonly<RunMutators>,
): void {
  if (!(dt > 0) || car.crashed) return;
  let touching: number | null = null;
  const segment = Math.floor((car.x - START_X) / TERRAIN_SEGMENT_LENGTH);
  for (const prop of propsForSegment(segment)) {
    if (state.spent.has(prop.id) || Math.abs(car.x - prop.x) > 4) continue;
    if (prop.kind === "gate") {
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
