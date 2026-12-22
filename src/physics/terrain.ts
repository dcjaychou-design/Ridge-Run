import {
  BIOME_PERIOD,
  CURRENT_TERRAIN_VERSION,
  STAGE_LENGTH,
  START_X,
  TERRAIN_LOOP_BOOST_CAP,
  TERRAIN_LOOP_BOOST_RAMP,
  TERRAIN_LOOP_BOOST_STEP,
  TERRAIN_RAMP_START,
  TERRAIN_SEGMENT_LENGTH,
  TUNNEL_MAX_CLEARANCE,
  TUNNEL_MIN_CLEARANCE,
} from "../constants";
import { DEFAULT_MAP, MAPS, TERRAIN_THEMES, isMapId, themeAtStage } from "./maps";
import type { MapId, TerrainSegmentKind, TerrainVersion } from "../types";
import { mulberry32, smoothstep, TAU } from "../utils";
import { getLiveTuning, onLiveTuningChange } from "./tuning";
import type { RunMutators } from "./mutators";

/**
 * Modular C1-smooth set-piece ridge generator (v6).
 *
 * The world past `START_X` is partitioned into fixed 56 m macro blocks.
 * Each block connects deterministic boundary anchors `(height, slope)` via a
 * cubic Hermite spine and overlays a biome-weighted set-piece feature
 * (`rolling`, `launch`, `whoops`, `climb`, `basin`, `summitGap`, `tunnel`, `crater`) windowed by a
 * C1-flat smoothstep envelope (`env(0) = env'(0) = env(1) = env'(1) = 0`).
 *
 * This guarantees:
 * - O(1) random-access evaluation at any world X (no sequential drift)
 * - Exact C1 continuity across every segment, biome, and 2000 m loop boundary
 * - Map-specific rhythms, including the classic four-season itinerary
 */

export const SLOPE_SAMPLE_HALF_WIDTH = 0.18;

export interface TerrainSampler {
  heightAt: (x: number) => number;
  ceilingAt: (x: number) => number;
  slopeAt: (x: number) => number;
  segmentKindAt: (x: number) => TerrainSegmentKind;
}

export interface TerrainSegmentInfo {
  index: number;
  kind: TerrainSegmentKind;
  startX: number;
  endX: number;
}

type RouteRules = Pick<RunMutators, "giantSlopes" | "allIce" | "headwind">;

interface Route extends RouteRules {
  mapId: MapId;
  seed: number;
  layoutSeed: number;
}

function routeFor(seed: number, mapId: MapId, rules?: Partial<RouteRules>): Route {
  if (!isMapId(mapId)) throw new RangeError(`Unsupported map: ${mapId}`);
  const normalized = normalizeSeed(seed);
  return {
    mapId, seed: normalized, layoutSeed: (normalized ^ MAPS[mapId].salt) >>> 0,
    giantSlopes: rules?.giantSlopes === true,
    allIce: rules?.allIce === true,
    headwind: rules?.headwind === true,
  };
}

let current = routeFor(0, DEFAULT_MAP);
let currentVersion: TerrainVersion = CURRENT_TERRAIN_VERSION;

type SeedListener = () => void;
const seedListeners = new Set<SeedListener>();

function normalizeSeed(seed: number): number {
  const value = Math.floor(seed);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >>> 0;
}

export function isTerrainVersion(version: unknown): version is TerrainVersion {
  return version === CURRENT_TERRAIN_VERSION;
}

function assertTerrainVersion(version: TerrainVersion): void {
  if (!isTerrainVersion(version)) {
    throw new RangeError(`Unsupported terrain version: ${version}`);
  }
}

/** Deterministic unit float in [0, 1) keyed strictly by `(seed, index, salt)`. */
function segRandom(seed: number, index: number, salt: number): number {
  const mixed =
    (Math.imul(index + 17, 0x9e3779b1) ^
      Math.imul(salt + 31, 0x85ebca6b) ^
      Math.imul(seed + 1, 0xc2b2ae35)) >>>
    0;
  return mulberry32(mixed)();
}

function themeFor(distance: number, mapId: MapId) {
  return TERRAIN_THEMES[themeAtStage(mapId, Math.floor(distance / STAGE_LENGTH))];
}

function segmentKindFor(seg: number, route: Route): TerrainSegmentKind {
  if (seg <= 0) return "rolling";
  const { mapId, seed, layoutSeed } = route;
  // Guarantee a signature segment even on short runs.
  if (mapId === "cavern" && seg % 5 === 1) return "tunnel";
  if (mapId === "canyon" && seg % 4 === 1) return "basin";
  if (mapId === "summit" && seg % 4 === 1) return "summitGap";
  if (mapId === "lunar" && seg % 3 === 1) return "crater";
  if (mapId === "volcano" && seg % 4 === 1) return "basin";
  // Leave two approach blocks between spans. Both valley shapes start and
  // finish on the same C1 spine as the rest of the lower route.
  if (mapId === "trestle" && seg % 3 === 1) return seg % 6 === 1 ? "basin" : "summitGap";
  if (seg === 1 && seed === 0) return "rolling";
  if (seg === 2 && seed === 0) return "launch";
  const table = themeFor((seg + 0.5) * TERRAIN_SEGMENT_LENGTH, mapId).segments;
  return table[Math.floor(segRandom(layoutSeed, seg, 7) * table.length)]!;
}

function anchorAt(k: number, route: Route): { h: number; s: number } {
  if (k <= 0) return { h: 0, s: 0 };
  const dist = k * TERRAIN_SEGMENT_LENGTH;
  const span = themeFor(dist, route.mapId).span;
  const seed = route.layoutSeed;
  const r1 = segRandom(seed, k, 1);
  const r2 = segRandom(seed, k, 2);
  if (k === 1) {
    // Keep the opening block lively yet predictable across every seed.
    return {
      h: -0.35 + (r1 - 0.5) * 0.8,
      s: -0.02 + (r2 - 0.5) * 0.05,
    };
  }
  return {
    h: (r1 - 0.5) * 2 * span,
    s: (r2 - 0.5) * 0.14,
  };
}

/**
 * Analytic C1-zero interior set-piece profiles (value = 0 and slope = 0 at both
 * u = 0 and u = 1 without steep window shoulders). Y increases downward, so
 * negative values are crests and positive values are valleys.
 */
function featureProfile(kind: TerrainSegmentKind, u: number): number {
  const bell = 0.5 * (1 - Math.cos(TAU * u)); // [0, 1], peak at 0.5
  const sWave = 0.77 * (Math.sin(TAU * u) - 0.5 * Math.sin(2 * TAU * u)); // [-1, 1]
  switch (kind) {
    case "rolling":
      // Classic sweeping hill rising first, dipping cleanly to a valley.
      return -2.1 * sWave;
    case "launch":
      // Downhill dive (u ≈ 0.33) into a crisp kicker lip (u ≈ 0.67) and catch slope.
      return 2.35 * sWave;
    case "whoops":
      // Rhythmic multi-crest washboard with smooth C1 entry and exit.
      return -1.85 * bell * Math.sin(2 * TAU * u);
    case "climb":
      // Sustained elevated ridge crest with subtle stepped benches.
      return -3.6 * bell - 0.65 * (0.5 * (1 - Math.cos(3 * TAU * u)));
    case "basin":
      // Deep canyon valley bowl that rewards carrying speed across the floor.
      return 5.4 * bell - 0.55 * (0.5 * (1 - Math.cos(2 * TAU * u)));
    case "tunnel":
      return 1.4 * bell - 0.9 * sWave;
    case "crater":
      // Raised rims around a broad, shallow floor. Both factors are C1-flat at the seams.
      return 4.2 * bell * bell - 1.8 * Math.sin(TAU * u) ** 2;
    case "summitGap":
      // Twin flanking ridges around a soaring thermal valley trough.
      return 4.8 * bell - 1.9 * (0.5 * (1 - Math.cos(2 * TAU * u)));
  }
}

/** Per-loop amplification, ramped smoothly across every 2000 m seam. */
export function cycleBoostFor(d: number): number {
  const cycle = Math.floor(Math.max(d, 0) / BIOME_PERIOD);
  if (cycle <= 0) return 0;
  const rampProgress = smoothstep(
    0,
    TERRAIN_LOOP_BOOST_RAMP,
    d - cycle * BIOME_PERIOD,
  );
  const currentBoost = Math.min(cycle * TERRAIN_LOOP_BOOST_STEP, TERRAIN_LOOP_BOOST_CAP);
  const previousBoost = Math.min((cycle - 1) * TERRAIN_LOOP_BOOST_STEP, TERRAIN_LOOP_BOOST_CAP);
  return previousBoost + (currentBoost - previousBoost) * rampProgress;
}

function difficultyFor(d: number): number {
  return 0.84 + smoothstep(0, 4500, Math.max(d, 0)) * 0.44 + cycleBoostFor(d);
}

/** Current amplitude multiplier at a distance, for docs and tests. */
export function terrainDifficultyAt(distance: number): number {
  return difficultyFor(distance);
}

function heightFor(x: number, route: Route, scale = getLiveTuning().terrainScale): number {
  const d = x - START_X;
  if (d < -2.5) {
    const back = d + 2.5;
    return -Math.min(back * back * 0.35, 18);
  }
  if (d < 0) return 0;

  const ramp = smoothstep(TERRAIN_RAMP_START, 38, d);
  if (ramp <= 0) return 0;

  const seg = Math.floor(d / TERRAIN_SEGMENT_LENGTH);
  const u = (d - seg * TERRAIN_SEGMENT_LENGTH) / TERRAIN_SEGMENT_LENGTH;
  const a0 = anchorAt(seg, route);
  const a1 = anchorAt(seg + 1, route);

  // Cubic Hermite basis connecting anchor heights and tangents cleanly.
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  const spine =
    h00 * a0.h +
    h10 * TERRAIN_SEGMENT_LENGTH * a0.s +
    h01 * a1.h +
    h11 * TERRAIN_SEGMENT_LENGTH * a1.s;

  const kind = segmentKindFor(seg, route);
  const featureScale = seg === 0 ? 0.87 : 0.88 + segRandom(route.layoutSeed, seg, 3) * 0.24;
  const base = spine + featureProfile(kind, u) * featureScale;
  return base * ramp * difficultyFor(d) * scale * (route.giantSlopes ? 2 : 1);
}

/** World Y grows downward. Open sky is -Infinity, never a collidable sentinel. */
function ceilingFor(x: number, route: Route, scale = getLiveTuning().terrainScale): number {
  if (route.mapId !== "cavern") return -Infinity;
  const d = x - START_X;
  const seg = Math.floor(d / TERRAIN_SEGMENT_LENGTH);
  if (segmentKindFor(seg, route) !== "tunnel") return -Infinity;
  const span = 35 + 17 * segRandom(route.layoutSeed, seg, 23);
  const offset = d - (seg + 0.5) * TERRAIN_SEGMENT_LENGTH;
  const inset = span / 2 - Math.abs(offset);
  if (inset < 0) return -Infinity;
  const wave = 0.5 + 0.5 * Math.cos(offset * 0.36 + TAU * segRandom(route.layoutSeed, seg, 37));
  const gap = TUNNEL_MIN_CLEARANCE + (TUNNEL_MAX_CLEARANCE - TUNNEL_MIN_CLEARANCE) * wave;
  // Lift the portals clear of the approach; keep the exact same edge for drawing and probes.
  return heightFor(x, route, scale) - gap - 7 * (1 - smoothstep(0, 8, inset));
}

export function ceilingAt(x: number): number {
  return ceilingFor(x, current);
}

function slopeFor(x: number, route: Route, scale = getLiveTuning().terrainScale): number {
  return (
    (heightFor(x + SLOPE_SAMPLE_HALF_WIDTH, route, scale) -
      heightFor(x - SLOPE_SAMPLE_HALF_WIDTH, route, scale)) /
    (SLOPE_SAMPLE_HALF_WIDTH * 2)
  );
}

/**
 * Create an isolated terrain reader for replay/poster work without mutating
 * active world seed, caches, or seed listeners. Ignore developer sliders.
 */
export function createTerrainSampler(
  seed: number,
  terrainVersion: TerrainVersion = CURRENT_TERRAIN_VERSION,
  mapId: MapId = DEFAULT_MAP,
  rules?: Pick<RouteRules, "giantSlopes">,
): TerrainSampler {
  assertTerrainVersion(terrainVersion);
  const route = routeFor(seed, mapId, rules);
  return {
    heightAt: (x) => heightFor(x, route, 1),
    ceilingAt: (x) => ceilingFor(x, route, 1),
    slopeAt: (x) => slopeFor(x, route, 1),
    segmentKindAt: (x) =>
      segmentKindFor(
        Math.max(0, Math.floor((x - START_X) / TERRAIN_SEGMENT_LENGTH)),
        route,
      ),
  };
}

/** 0 keeps the standard ridge; any positive 32-bit value seeds the world. */
export function setWorldSeed(
  seed: number,
  terrainVersion: TerrainVersion = CURRENT_TERRAIN_VERSION,
  mapId: MapId = DEFAULT_MAP,
  rules?: Partial<RouteRules>,
): void {
  assertTerrainVersion(terrainVersion);
  const next = routeFor(seed, mapId, rules);
  if (next.seed === current.seed && next.mapId === current.mapId && terrainVersion === currentVersion &&
      next.giantSlopes === current.giantSlopes && next.allIce === current.allIce && next.headwind === current.headwind) return;
  current = next;
  currentVersion = terrainVersion;
  for (const listener of seedListeners) listener();
}

export function getWorldSeed(): number {
  return current.seed;
}

export function getWorldMap(): MapId {
  return current.mapId;
}

export function getWorldRules(): Readonly<RouteRules> {
  return current;
}

/** For deterministic item and hazard layouts only; wire seeds never contain the map salt. */
export function getLayoutSeed(): number {
  return current.layoutSeed;
}

export function getWorldTerrainVersion(): TerrainVersion {
  return currentVersion;
}

/** Lets caches (biome profiles, strata) drop when the map, seed or terrain scale changes. */
export function onWorldSeedChange(listener: SeedListener): void {
  seedListeners.add(listener);
}

let lastTerrainScale = 1;
onLiveTuningChange(() => {
  const next = getLiveTuning().terrainScale;
  if (Math.abs(next - lastTerrainScale) > 1e-6) {
    lastTerrainScale = next;
    for (const listener of seedListeners) listener();
  }
});

export function segmentInfoAt(x: number): TerrainSegmentInfo {
  const index = Math.max(0, Math.floor((x - START_X) / TERRAIN_SEGMENT_LENGTH));
  const startX = START_X + index * TERRAIN_SEGMENT_LENGTH;
  return {
    index,
    kind: segmentKindFor(index, current),
    startX,
    endX: startX + TERRAIN_SEGMENT_LENGTH,
  };
}

export function segmentKindAt(x: number): TerrainSegmentKind {
  return segmentInfoAt(x).kind;
}

export function heightAt(x: number): number {
  return heightFor(x, current);
}

export function slopeAt(x: number): number {
  return slopeFor(x, current);
}
