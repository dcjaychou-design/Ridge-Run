import { START_X } from "./constants";
import type { BiomeId, GameSave, MapId } from "./types";
import { clamp, smoothstep } from "./utils";

/** Storm wall spawns 18 m behind the start line (x = START_X - 18). */
export const CHASE_START_OFFSET = 18;
/** Continuous engulfment duration (seconds) before communication loss. */
export const CHASE_ENGULF_LIMIT = 0.8;
/** Proximity radius (metres) where frost/dust vignette and wind howl ramp in. */
export const CHASE_THREAT_RANGE = 28;
/** Opening grace period (seconds) while the storm builds up to full pace. */
export const CHASE_GRACE_TIME = 2.0;

export interface ChaseState {
  active: boolean;
  wallX: number;
  speed: number;
  gap: number;
  threat: number;
  engulfTimer: number;
  lost: boolean;
}

export interface StormTheme {
  name: string;
  english: string;
  wallDeep: string;
  wallMid: string;
  crest: string;
  edgeFrost: string;
  particle: string;
  accent: string;
  kind: "snow" | "sand" | "dust" | "mist";
}

export const STORM_THEMES: Record<BiomeId, StormTheme> = {
  alpine: {
    name: "山岭暴风雪", english: "ALPINE BLIZZARD",
    wallDeep: "#13293f", wallMid: "#4d84a8", crest: "#e2f7ff",
    edgeFrost: "#bfeaff", particle: "#f0fbff", accent: "#89d8c8", kind: "snow",
  },
  glacier: {
    name: "极寒雪崩壁", english: "GLACIAL AVALANCHE",
    wallDeep: "#163547", wallMid: "#6cb6cf", crest: "#f4ffff",
    edgeFrost: "#d4f7ff", particle: "#ffffff", accent: "#9fe8f8", kind: "snow",
  },
  canyon: {
    name: "赤岩沙尘暴", english: "CANYON HABOOB",
    wallDeep: "#3b170e", wallMid: "#b55b32", crest: "#ffd39c",
    edgeFrost: "#e5894f", particle: "#ffcf8c", accent: "#f0b15e", kind: "sand",
  },
  summit: {
    name: "极夜磁暴雪幕", english: "POLAR SQUALL",
    wallDeep: "#071829", wallMid: "#236b78", crest: "#b4fff0",
    edgeFrost: "#78e8da", particle: "#d4fff6", accent: "#7ef5e2", kind: "snow",
  },
  cavern: {
    name: "矿洞塌方烟尘", english: "CAVE-IN DUSTWAVE",
    wallDeep: "#1d1414", wallMid: "#6f5348", crest: "#e8cbb0",
    edgeFrost: "#b58b6f", particle: "#f2d6b3", accent: "#e7b7ff", kind: "dust",
  },
  fjord: {
    name: "峡湾狂涛雾墙", english: "FJORD GALE WALL",
    wallDeep: "#0e2436", wallMid: "#457a99", crest: "#d4eef8",
    edgeFrost: "#98d2eb", particle: "#e4f6ff", accent: "#8bd9fa", kind: "mist",
  },
  trestle: {
    name: "山谷狂风岚幕", english: "VALLEY TEMPEST",
    wallDeep: "#18282b", wallMid: "#67857f", crest: "#f2e1c4",
    edgeFrost: "#c7d4c4", particle: "#f5e6cc", accent: "#f5c387", kind: "mist",
  },
  volcano: {
    name: "火山熔岩巨浪", english: "LAVA SURGE",
    wallDeep: "#350d1c", wallMid: "#d93716", crest: "#ffdc63",
    edgeFrost: "#ff622e", particle: "#fff5a7", accent: "#ff8956", kind: "sand",
  },
  lunar: {
    name: "月尘冲击波", english: "LUNAR SHOCKWAVE",
    wallDeep: "#191637", wallMid: "#655ea3", crest: "#def8ff",
    edgeFrost: "#9baffc", particle: "#e7e1ff", accent: "#a4e8ff", kind: "dust",
  },
};

export function stormThemeFor(biomeId: BiomeId): StormTheme {
  return STORM_THEMES[biomeId] ?? STORM_THEMES.alpine;
}

export function createChaseState(active = false): ChaseState {
  const wallX = START_X - CHASE_START_OFFSET;
  return {
    active,
    wallX,
    speed: 0,
    gap: CHASE_START_OFFSET,
    threat: clamp(1 - CHASE_START_OFFSET / CHASE_THREAT_RANGE, 0, 1),
    engulfTimer: 0,
    lost: false,
  };
}

export function resetChaseState(state: ChaseState, active: boolean): void {
  state.active = active;
  state.wallX = START_X - CHASE_START_OFFSET;
  state.speed = 0;
  state.gap = CHASE_START_OFFSET;
  state.threat = active ? clamp(1 - CHASE_START_OFFSET / CHASE_THREAT_RANGE, 0, 1) : 0;
  state.engulfTimer = 0;
  state.lost = false;
}

/**
 * Computes instantaneous storm advancement speed (m/s) from distance,
 * current gap (carX - wallX), and elapsed run time.
 *
 * - Smoothly climbs with distance (9.6 -> 16.2 m/s over 2200m).
 * - Moderate rubber-band catch-up when the player opens a large gap (> 24m),
 *   keeping tension alive without sudden teleportation.
 * - Slight close-range relief (< 8m) so nitro / boost escapes remain viable.
 */
export function computeChaseSpeed(
  distance: number,
  gap: number,
  runTime: number,
  speedMult = 1,
): number {
  const mult = clamp(Number.isFinite(speedMult) ? speedMult : 1, 0.6, 1.6);
  const ramp = 0.52 + 0.48 * smoothstep(0, CHASE_GRACE_TIME, Math.max(0, runTime));
  const base = 9.6 + smoothstep(0, 2200, Math.max(0, distance)) * 6.6;
  const rubber = gap > 24 ? clamp((gap - 24) * 0.14, 0, 4.2) : 0;
  const mercy = gap > 0 && gap < 8 ? 0.93 : 1;
  return clamp((base * mercy + rubber) * ramp * mult, 3.5 * mult, 22.5 * mult);
}

/**
 * Advances the storm pursuit wall by one fixed physics step `dt`.
 * Returns `true` on the step that triggers engulfment loss (`engulfTimer >= 0.8s`).
 */
export function stepChase(
  state: ChaseState,
  carX: number,
  distance: number,
  runTime: number,
  dt: number,
  speedMult = 1,
): boolean {
  if (!state.active || state.lost || !(dt > 0)) return false;

  const priorGap = carX - state.wallX;
  const speed = computeChaseSpeed(distance, priorGap, runTime, speedMult);
  state.speed = speed;
  state.wallX += speed * dt;
  state.gap = carX - state.wallX;
  state.threat = clamp(1 - state.gap / CHASE_THREAT_RANGE, 0, 1);

  if (state.gap <= 0) {
    state.engulfTimer = Math.min(CHASE_ENGULF_LIMIT, state.engulfTimer + dt);
    if (state.engulfTimer >= CHASE_ENGULF_LIMIT - 1e-9) {
      state.lost = true;
      return true;
    }
  } else {
    state.engulfTimer = Math.max(0, state.engulfTimer - dt * 1.6);
  }
  return false;
}

/**
 * Updates only `save.mapChaseBests[mapId]`.
 * Strictly isolated from standard `mapBests`, `best`, `mapGhosts`, `unlockedMaps`,
 * `dailyBest`, `sprintBestMs`, `mapSprintBests`, and `sprintFinishes`.
 */
export function settleChaseBest(save: GameSave, mapId: MapId, distance: number): boolean {
  if (!Number.isFinite(distance)) return false;
  const metres = Math.floor(distance);
  if (metres <= (save.mapChaseBests[mapId] ?? 0)) return false;
  save.mapChaseBests[mapId] = metres;
  return true;
}
