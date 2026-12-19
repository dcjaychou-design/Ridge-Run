import {
  CURRENT_TERRAIN_VERSION,
  DAILY_FAIR_LEVEL,
  DAILY_FIRST_BOUNTY,
  DAILY_FIRST_MIN_DISTANCE,
  DAILY_RECORD_BOUNTY,
  DAILY_RECORD_MIN_DISTANCE,
  MAX_SPRINT_MS,
  SPRINT_DAILY_BOUNTY,
  SPRINT_RECORD_BOUNTY,
  VEHICLE_ORDER,
} from "./constants";
import { MAP_ORDER } from "./physics/maps";
import type { GameSave, MapId, TerrainVersion, UpgradeLevels, VehicleId } from "./types";

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function dailyTerrainVersionFor(_dateKey?: string): TerrainVersion {
  return CURRENT_TERRAIN_VERSION;
}

/** UTC calendar day used by the daily trial, e.g. `"2026-11-06"`. */
export function utcDateKey(date: Date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_KEY_PATTERN.test(value)) return false;
  const [yStr, mStr, dStr] = value.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/** FNV-1a over the date string, guaranteed non-zero so seed 0 stays standard. */
export function dailySeedFor(dateKey: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < dateKey.length; i++) {
    hash ^= dateKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  hash >>>= 0;
  return hash === 0 ? 1 : hash;
}

/** Separate daily deterministic seed for the 800m sprint time-attack board. */
export function sprintSeedFor(dateKey: string): number {
  return dailySeedFor(`sprint:${dateKey}`);
}

/** Each themed course has two slots; the nostalgic medley has one. */
const ROTATION = MAP_ORDER.flatMap(id => id === "medley" ? [id] : [id, id]);

export function dailyMapFor(seed: number): MapId {
  return ROTATION[(seed >>> 0) % ROTATION.length]!;
}

/** The official daily machine: the seed itself picks one of the three rigs. */
export function dailyVehicleFor(seed: number): VehicleId {
  const index = (seed >>> 0) % VEHICLE_ORDER.length;
  return VEHICLE_ORDER[index]!;
}

/** Everyone races the daily in the same Lv.5 spec, even locked vehicles. */
export function fairUpgrades(): UpgradeLevels {
  return {
    engine: DAILY_FAIR_LEVEL,
    suspension: DAILY_FAIR_LEVEL,
    tires: DAILY_FAIR_LEVEL,
    fuel: DAILY_FAIR_LEVEL,
  };
}

/**
 * Roll the daily board over at UTC midnight. Coins, the standard PB and the
 * garage are deliberately untouched.
 */
export function refreshDaily(
  save: GameSave,
  today: string = utcDateKey(),
): boolean {
  const validToday = isDateKey(today) ? today : utcDateKey();
  let changed = false;
  if (save.dailyDate !== validToday) {
    save.dailyDate = validToday;
    save.dailyBest = 0;
    save.dailyFirstClaimed = false;
    save.dailyGhost = null;
    changed = true;
  }
  if (save.sprintDate !== validToday) {
    const hadSprintDate = save.sprintDate !== "";
    save.sprintDate = validToday;
    save.sprintBestMs = 0;
    save.sprintFirstClaimed = false;
    save.sprintGhost = null;
    if (hadSprintDate) changed = true;
  }
  return changed;
}

export function seedHex(seed: number): string {
  return (seed >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

export interface DailySettlement {
  dailyRecord: boolean;
  firstClaim: boolean;
  bounty: number;
}

/**
 * Apply a finished daily run to the save. The first run over 150 m pays the
 * daily bounty once; every run over 200 m that improves the day's best pays
 * the record bounty.
 */
export function settleDaily(
  save: GameSave,
  runDateKey: string | undefined,
  finalDistance: number,
): DailySettlement {
  // Wall-clock midnight is allowed during a run. A different board is not.
  if (!runDateKey || save.dailyDate !== runDateKey) {
    return { dailyRecord: false, firstClaim: false, bounty: 0 };
  }
  const dist = Number.isFinite(finalDistance)
    ? Math.max(0, Math.floor(finalDistance))
    : 0;
  const previousBest = Number.isFinite(save.dailyBest)
    ? Math.max(0, Math.floor(save.dailyBest))
    : 0;
  const dailyRecord = dist > previousBest;
  let firstClaim = false;
  let bounty = 0;

  if (!save.dailyFirstClaimed && dist > DAILY_FIRST_MIN_DISTANCE) {
    save.dailyFirstClaimed = true;
    firstClaim = true;
    bounty += DAILY_FIRST_BOUNTY;
  }
  if (dist > DAILY_RECORD_MIN_DISTANCE && dist > previousBest) {
    bounty += DAILY_RECORD_BOUNTY;
  }
  if (dailyRecord) save.dailyBest = dist;

  return { dailyRecord, firstClaim, bounty };
}

export interface SprintSettlement {
  sprintRecord: boolean;
  firstClaim: boolean;
  bounty: number;
}

/**
 * Settle a completed 800m sprint time-attack against today's board. Lower
 * finish time wins; first daily finish pays SPRINT_DAILY_BOUNTY and beating
 * an existing record pays SPRINT_RECORD_BOUNTY.
 */
export function settleSprint(
  save: GameSave,
  runDateKey: string | undefined,
  finishMs: number,
): SprintSettlement {
  if (!runDateKey || save.sprintDate !== runDateKey) {
    return { sprintRecord: false, firstClaim: false, bounty: 0 };
  }
  const ms = Math.round(finishMs);
  if (!Number.isFinite(ms) || ms < 100 || ms > MAX_SPRINT_MS) return { sprintRecord: false, firstClaim: false, bounty: 0 };
  const prevBest = Number.isFinite(save.sprintBestMs) && save.sprintBestMs > 0
    ? Math.round(save.sprintBestMs)
    : 0;
  const sprintRecord = prevBest === 0 || ms < prevBest;
  let firstClaim = false;
  let bounty = 0;
  if (!save.sprintFirstClaimed) {
    save.sprintFirstClaimed = true;
    firstClaim = true;
    bounty += SPRINT_DAILY_BOUNTY;
  }
  if (prevBest > 0 && ms < prevBest) {
    bounty += SPRINT_RECORD_BOUNTY;
  }
  if (sprintRecord) save.sprintBestMs = ms;
  const mapId = dailyMapFor(sprintSeedFor(runDateKey));
  save.mapSprintBests[mapId] = Math.min(save.mapSprintBests[mapId] ?? ms, ms);
  return { sprintRecord, firstClaim, bounty };
}
