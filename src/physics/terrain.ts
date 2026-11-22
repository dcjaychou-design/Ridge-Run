import {
  BIOME_PERIOD,
  CURRENT_TERRAIN_VERSION,
  LEGACY_TERRAIN_VERSION,
  START_X,
  TERRAIN_LOOP_BOOST_CAP,
  TERRAIN_LOOP_BOOST_RAMP,
  TERRAIN_LOOP_BOOST_STEP,
} from "../constants";
import type { TerrainVersion } from "../types";
import { mulberry32, smoothstep } from "../utils";

/**
 * Endless ridge profile. `x` is world metres.
 * The start line sits on a 2.5 m flat shelf; immediately left of it the
 * ground drops away steeply, and the game clamps the car's X before the fall,
 * so the world has no visible wall.
 *
 * Version 1 preserves the original cycle boost, which faded back to zero at
 * each 2000 m seam. Version 2 continuously ramps from the previous capped
 * boost to the current capped boost instead.
 *
 * When a daily / challenge seed is active, the same three sine terms get a
 * deterministic phase offset and a ±12% frequency modulation. Seed 0 is the
 * untouched standard ridge.
 */

interface RidgeParams {
  phaseA: number;
  phaseB: number;
  phaseC: number;
  freqA: number;
  freqB: number;
  freqC: number;
}

const DEFAULT_PARAMS: RidgeParams = {
  phaseA: 0.55,
  phaseB: 2.1,
  phaseC: 1.35,
  freqA: 0.029,
  freqB: 0.073,
  freqC: 0.172,
};

let currentSeed = 0;
let currentVersion: TerrainVersion = CURRENT_TERRAIN_VERSION;
let params: RidgeParams = { ...DEFAULT_PARAMS };

type SeedListener = () => void;
const seedListeners = new Set<SeedListener>();

const TAU = Math.PI * 2;
export const SLOPE_SAMPLE_HALF_WIDTH = 0.18;

export interface TerrainSampler {
  heightAt: (x: number) => number;
  slopeAt: (x: number) => number;
}

function normalizeSeed(seed: number): number {
  const value = Math.floor(seed);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >>> 0;
}

export function isTerrainVersion(version: unknown): version is TerrainVersion {
  return version === LEGACY_TERRAIN_VERSION || version === CURRENT_TERRAIN_VERSION;
}

function assertTerrainVersion(version: TerrainVersion): void {
  if (!isTerrainVersion(version)) throw new RangeError(`Unsupported terrain version: ${version}`);
}

function deriveParams(seed: number): RidgeParams {
  if (seed === 0) return { ...DEFAULT_PARAMS };
  const rng = mulberry32(seed);
  return {
    phaseA: 0.55 + (rng() - 0.5) * TAU,
    phaseB: 2.1 + (rng() - 0.5) * TAU,
    phaseC: 1.35 + (rng() - 0.5) * TAU,
    // Keep every frequency within ±12% so the solver never meets a
    // pathological slope, while different seeds still feel distinct.
    freqA: 0.029 * (0.88 + rng() * 0.24),
    freqB: 0.073 * (0.88 + rng() * 0.24),
    freqC: 0.172 * (0.88 + rng() * 0.24),
  };
}

function heightFor(x: number, ridge: RidgeParams, version: TerrainVersion): number {
  const d = x - START_X;
  if (d < -2.5) {
    const back = d + 2.5;
    return -Math.min(back * back * 0.35, 18);
  }
  if (d < 0) return 0;

  const ramp = smoothstep(7, 43, d);
  const cycle = Math.floor(Math.max(d, 0) / BIOME_PERIOD);
  let cycleBoost = 0;
  if (cycle > 0) {
    const rampProgress = smoothstep(
      0,
      TERRAIN_LOOP_BOOST_RAMP,
      d - cycle * BIOME_PERIOD,
    );
    const currentBoost = Math.min(cycle * TERRAIN_LOOP_BOOST_STEP, TERRAIN_LOOP_BOOST_CAP);
    if (version === LEGACY_TERRAIN_VERSION) {
      // Preserve version-1 coordinates exactly, including its dropped boost.
      cycleBoost = currentBoost * rampProgress;
    } else {
      const previousBoost = Math.min(
        (cycle - 1) * TERRAIN_LOOP_BOOST_STEP,
        TERRAIN_LOOP_BOOST_CAP,
      );
      cycleBoost = previousBoost + (currentBoost - previousBoost) * rampProgress;
    }
  }
  const difficulty =
    0.82 + Math.min(Math.max(d, 0) / 2200, 1) * 0.38 + cycleBoost;
  const base =
    5.6 * Math.sin(x * ridge.freqA + ridge.phaseA) +
    2.7 * Math.sin(x * ridge.freqB + ridge.phaseB) +
    1.05 * Math.sin(x * ridge.freqC + ridge.phaseC);
  return base * ramp * difficulty;
}

function slopeFor(
  x: number,
  ridge: RidgeParams,
  version: TerrainVersion,
): number {
  return (
    heightFor(x + SLOPE_SAMPLE_HALF_WIDTH, ridge, version) -
    heightFor(x - SLOPE_SAMPLE_HALF_WIDTH, ridge, version)
  ) / (SLOPE_SAMPLE_HALF_WIDTH * 2);
}

/**
 * Create an isolated terrain reader for replay/poster work. It does not change
 * the active world seed, selected revision, caches, or seed listeners.
 */
export function createTerrainSampler(
  seed: number,
  terrainVersion: TerrainVersion,
): TerrainSampler {
  assertTerrainVersion(terrainVersion);
  const normalizedSeed = normalizeSeed(seed);
  const ridge = deriveParams(normalizedSeed);
  return {
    heightAt: (x) => heightFor(x, ridge, terrainVersion),
    slopeAt: (x) => slopeFor(x, ridge, terrainVersion),
  };
}

/** 0 keeps the standard ridge; any positive 32-bit value seeds the world. */
export function setWorldSeed(
  seed: number,
  terrainVersion: TerrainVersion = CURRENT_TERRAIN_VERSION,
): void {
  assertTerrainVersion(terrainVersion);
  const nextSeed = normalizeSeed(seed);
  if (nextSeed === currentSeed && terrainVersion === currentVersion) return;
  const seedChanged = nextSeed !== currentSeed;
  currentSeed = nextSeed;
  currentVersion = terrainVersion;
  if (seedChanged) params = deriveParams(nextSeed);
  // Terrain caches must also invalidate on a route-revision-only change.
  for (const listener of seedListeners) listener();
}

export function getWorldSeed(): number {
  return currentSeed;
}

export function getWorldTerrainVersion(): TerrainVersion {
  return currentVersion;
}

/** Lets caches (biome profiles) drop when the seed or terrain revision changes. */
export function onWorldSeedChange(listener: SeedListener): void {
  seedListeners.add(listener);
}

export function heightAt(x: number): number {
  return heightFor(x, params, currentVersion);
}

export function slopeAt(x: number): number {
  return slopeFor(x, params, currentVersion);
}
