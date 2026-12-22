import { VEHICLE_ORDER } from "./constants";
import { isMapId } from "./physics/maps";
import { createMutators, type RunMutators } from "./physics/mutators";
import type { GhostMode, MapId, VehicleId } from "./types";

/** A run-local loan, never a garage selection or a persistent leaderboard. */
export interface WorkshopConfig {
  readonly mapId: MapId;
  readonly vehicleId: VehicleId;
  readonly seed: number;
  readonly mutatorMask: number;
  readonly workshopSprint: boolean;
}

export const MAX_WORKSHOP_MUTATORS = 4;
export const MAX_WORKSHOP_SEED = 0xffffffff;

function modifier(bit: number, name: string, hint: string, patch: Partial<RunMutators>) {
  return Object.freeze({ bit, mask: 1 << bit, name, hint, patch: Object.freeze(patch) });
}

/** Permanent RR2 / RRQ bit assignments. Labels and order are not wire IDs. */
export const WORKSHOP_MODIFIERS = Object.freeze([
  modifier(0, "月球重力", "轻盈腾空，月面不叠加", { moonGravity: true }),
  modifier(1, "2× 巨坡振幅", "起伏加倍，留意落点", { giantSlopes: true }),
  modifier(2, "无限氮气", "随时加速，氮气不耗尽", { infiniteNitro: true }),
  modifier(3, "1 滴油极限", "没有油桶，完美落地续油", { oneDropFuel: true }),
  modifier(4, "冰面全覆盖", "全程低抓地，提前刹车", { allIce: true }),
  modifier(5, "超灵敏空翻", "空中轻点就能快速翻转", { airTorqueMult: 1.65 }),
  modifier(6, "狂暴逆风", "迎风推进，顶住强风", { headwind: true }),
  modifier(7, "极夜大灯", "循着车灯照亮的路前进", { polarNight: true }),
  modifier(8, "一碰就翻", "禁用救援和防滚架", { disableRescue: true, disableCage: true }),
  modifier(9, "双倍油桶极速狂飙", "油桶加倍，提升巡航极速", { doubleFuel: true, topSpeedMult: 1.25 }),
]);

export function isWorkshopMask(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 0x3ff) return false;
  let count = 0;
  for (let bits = value; bits; bits &= bits - 1) {
    if (++count > MAX_WORKSHOP_MUTATORS) return false;
  }
  return true;
}

export function isWorkshopSeed(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_WORKSHOP_SEED;
}

export function isWorkshopConfig(value: unknown): value is WorkshopConfig {
  if (!value || typeof value !== "object") return false;
  const config = value as Partial<WorkshopConfig>;
  return isMapId(config.mapId) && config.vehicleId !== undefined && VEHICLE_ORDER.includes(config.vehicleId) &&
    isWorkshopSeed(config.seed) && isWorkshopMask(config.mutatorMask) && typeof config.workshopSprint === "boolean";
}

export function workshopLabels(mask: number): string[] {
  return WORKSHOP_MODIFIERS.filter(entry => mask & entry.mask).map(entry => entry.name);
}

export function workshopMutators(mask: number): RunMutators {
  if (!isWorkshopMask(mask)) throw new RangeError("Invalid workshop modifier mask");
  const patch: Partial<RunMutators> = {};
  for (const entry of WORKSHOP_MODIFIERS) {
    if (mask & entry.mask) Object.assign(patch, entry.patch);
  }
  return createMutators(patch);
}

/** Distance alone cannot identify the rule: an endless run can also end at 800m. */
export function isSprintRecord(record: { mode: GhostMode; workshopSprint?: boolean }): boolean {
  return record.mode === "sprint" || (record.mode === "workshop" && record.workshopSprint === true);
}
