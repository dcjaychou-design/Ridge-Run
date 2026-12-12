import {
  BIOME_PERIOD,
  CURRENT_TERRAIN_VERSION,
  DYNAMIC_TERRAIN_VERSION,
  LEGACY_TERRAIN_VERSION,
  PLANTED_TERRAIN_VERSION,
  SMOOTH_TERRAIN_VERSION,
  START_X,
  TERRAIN_LOOP_BOOST_CAP,
  TERRAIN_LOOP_BOOST_CAP_V2,
  TERRAIN_LOOP_BOOST_CAP_V4,
  TERRAIN_LOOP_BOOST_RAMP,
  TERRAIN_LOOP_BOOST_STEP,
  TERRAIN_RAMP_START,
} from "../constants";
import type { TerrainVersion } from "../types";
import { mulberry32, smoothstep } from "../utils";

/**
 * Endless ridge profile. `x` is world metres.
 * The start line sits on a 2.5 m flat shelf; immediately left of it the
 * ground drops away steeply, and the game clamps the car's X before the fall,
 * so the world has no visible wall.
 *
 * ## Frozen revisions
 * Every shipped revision must keep producing byte-identical heights, because
 * saved ghosts, daily boards and shared codes replay against the revision they
 * were recorded on. Never "clean up" an old branch below — add a new one.
 *
 * - **v1** reproduces the original cycle boost, which faded back to zero at
 *   each 2000 m seam.
 * - **v2** ramps continuously from the previous capped boost to the current
 *   capped boost instead.
 * - **v3** widens and flattens the crests (`v3.0.0`).
 * - **v4** balances alpine jump crests and smooth multi-loop progression (`v3.1.0`).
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

interface RidgeAmplitudes {
  a: number;
  b: number;
  c: number;
}

interface RidgeTuning {
  /** Distance over which the distance term ramps to its full gain. */
  distRamp: number;
  /** Multiplier added once `distRamp` is reached. */
  distGain: number;
  /** Ceiling of the per-loop amplification. */
  loopCap: number;
}

const DEFAULT_PHASES = { phaseA: 0.55, phaseB: 2.1, phaseC: 1.35 };

/**
 * v3 uses a longer, shallower third wave to reduce unwanted airtime at
 * normal driving speeds and leave jumps at faster crests.
 */
const VERSION_AMPLITUDES: Record<TerrainVersion, RidgeAmplitudes> = {
  1: { a: 5.6, b: 2.7, c: 1.05 },
  2: { a: 5.6, b: 2.7, c: 1.05 },
  3: { a: 6.4, b: 2.9, c: 0.62 },
  4: { a: 6.1, b: 2.85, c: 0.9 },
};

const VERSION_BASE_FREQUENCIES: Record<TerrainVersion, RidgeAmplitudes> = {
  1: { a: 0.029, b: 0.073, c: 0.172 },
  2: { a: 0.029, b: 0.073, c: 0.172 },
  3: { a: 0.026, b: 0.062, c: 0.128 },
  4: { a: 0.0275, b: 0.068, c: 0.152 },
};

const VERSION_TUNING: Record<TerrainVersion, RidgeTuning> = {
  1: { distRamp: 2200, distGain: 0.38, loopCap: TERRAIN_LOOP_BOOST_CAP_V2 },
  2: { distRamp: 2200, distGain: 0.38, loopCap: TERRAIN_LOOP_BOOST_CAP_V2 },
  3: { distRamp: 6000, distGain: 0.55, loopCap: TERRAIN_LOOP_BOOST_CAP },
  4: { distRamp: 4500, distGain: 0.46, loopCap: TERRAIN_LOOP_BOOST_CAP_V4 },
};

let currentSeed = 0;
let currentVersion: TerrainVersion = CURRENT_TERRAIN_VERSION;
let params: RidgeParams = deriveParams(0, CURRENT_TERRAIN_VERSION);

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
  return (
    version === LEGACY_TERRAIN_VERSION ||
    version === SMOOTH_TERRAIN_VERSION ||
    version === PLANTED_TERRAIN_VERSION ||
    version === DYNAMIC_TERRAIN_VERSION
  );
}

function assertTerrainVersion(version: TerrainVersion): void {
  if (!isTerrainVersion(version)) throw new RangeError(`Unsupported terrain version: ${version}`);
}

function deriveParams(seed: number, version: TerrainVersion): RidgeParams {
  if (seed === 0) {
    const base = VERSION_BASE_FREQUENCIES[version];
    return {
      ...DEFAULT_PHASES,
      freqA: base.a,
      freqB: base.b,
      freqC: base.c,
    };
  }
  const base = VERSION_BASE_FREQUENCIES[version];
  const rng = mulberry32(seed);
  return {
    phaseA: 0.55 + (rng() - 0.5) * TAU,
    phaseB: 2.1 + (rng() - 0.5) * TAU,
    phaseC: 1.35 + (rng() - 0.5) * TAU,
    // Keep every frequency within ±12% so the solver never meets a
    // pathological slope, while different seeds still feel distinct.
    freqA: base.a * (0.88 + rng() * 0.24),
    freqB: base.b * (0.88 + rng() * 0.24),
    freqC: base.c * (0.88 + rng() * 0.24),
  };
}

/** Per-loop amplification, ramped across the seam for the smooth revisions. */
function cycleBoostFor(d: number, version: TerrainVersion): number {
  const cycle = Math.floor(Math.max(d, 0) / BIOME_PERIOD);
  if (cycle <= 0) return 0;
  const loopCap = VERSION_TUNING[version].loopCap;
  const rampProgress = smoothstep(
    0,
    TERRAIN_LOOP_BOOST_RAMP,
    d - cycle * BIOME_PERIOD,
  );
  const currentBoost = Math.min(cycle * TERRAIN_LOOP_BOOST_STEP, loopCap);
  if (version === LEGACY_TERRAIN_VERSION) {
    // Preserve version-1 coordinates exactly, including its dropped boost.
    return currentBoost * rampProgress;
  }
  const previousBoost = Math.min((cycle - 1) * TERRAIN_LOOP_BOOST_STEP, loopCap);
  return previousBoost + (currentBoost - previousBoost) * rampProgress;
}

function difficultyFor(d: number, version: TerrainVersion): number {
  const tuning = VERSION_TUNING[version];
  return (
    0.82 +
    Math.min(Math.max(d, 0) / tuning.distRamp, 1) * tuning.distGain +
    cycleBoostFor(d, version)
  );
}

/** Current-revision amplitude multiplier at a distance, for docs and tests. */
export function terrainDifficultyAt(distance: number): number {
  return difficultyFor(distance, currentVersion);
}

function heightFor(x: number, ridge: RidgeParams, version: TerrainVersion): number {
  const d = x - START_X;
  if (d < -2.5) {
    const back = d + 2.5;
    return -Math.min(back * back * 0.35, 18);
  }
  if (d < 0) return 0;

  const ramp = smoothstep(TERRAIN_RAMP_START, 43, d);
  const amp = VERSION_AMPLITUDES[version];
  const base =
    amp.a * Math.sin(x * ridge.freqA + ridge.phaseA) +
    amp.b * Math.sin(x * ridge.freqB + ridge.phaseB) +
    amp.c * Math.sin(x * ridge.freqC + ridge.phaseC);
  return base * ramp * difficultyFor(d, version);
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
  const ridge = deriveParams(normalizedSeed, terrainVersion);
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
  currentSeed = nextSeed;
  currentVersion = terrainVersion;
  // Frequencies are revision-specific, so a revision-only change must rebuild.
  params = deriveParams(nextSeed, terrainVersion);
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
