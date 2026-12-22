import {
  CRAWLER_GRIP_RECOVERY, MAX_NITRO_TIME, MOTO_FLIP_BONUS, MUD_ROLL_REDUCTION,
  MUD_SPEED_FACTOR, NITRO_FLIP_TIME, PERFECT_ANGLE, PERFECT_IMPULSE, RALLY_ANGLE_FACTOR,
  RALLY_IMPULSE_FACTOR, SLICK_DRY_DRIVE, SLICK_SPEED_FACTOR, SLICK_WET_GRIP, STUD_GRIP_RECOVERY,
  STUD_ROLL_FACTOR, TANK_CAPACITY_BONUS, TRUCK_MUD_REDUCTION, TURBO_CHARGE_FACTOR,
  TURBO_NITRO_CAPACITY, deriveVehicleStats,
} from "../constants";
import { countTrialMedals } from "../liveries";
import type { RunMutators } from "./mutators";
import type {
  EquippedParts, GameSave, MapId, ModId, PartId, SurfaceKind, TireId, UpgradeLevels,
  VehicleId, VehicleStats,
} from "../types";

export { FACTORY_PARTS } from "../constants";

interface PartDefinition {
  name: string;
  effect: string;
  cost: number;
  unlock?: { label: string; target: number; progress: (save: GameSave) => number };
}

export const TIRES = ["stock", "studs", "mud", "slick"] as const;
export const MODS = ["standard", "cage", "wing", "tank", "turbo"] as const;
export const PARTS: Record<PartId, PartDefinition> = {
  stock: { name: "原厂全地形胎", effect: "适合混合路面，抓地与滚阻均衡", cost: 0 },
  studs: { name: "破冰钢钉胎", effect: "冰面抓地惩罚减免 60%，泥土滚阻 +6%", cost: 300,
    unlock: { label: "冰川里程", target: 500, progress: s => s.mapBests.glacier ?? 0 } },
  mud: { name: "宽幅泥浆胎", effect: "泥地与火山碎石滚阻减免 55%，巡航极速 −3%", cost: 300,
    unlock: { label: "峡谷里程", target: 500, progress: s => s.mapBests.canyon ?? 0 } },
  slick: { name: "竞速半热熔胎", effect: "干地推力 +8%、极速 +5%，冰泥抓地 −15%", cost: 450,
    unlock: { label: "冲刺完赛", target: 3, progress: s => s.sprintFinishes } },
  standard: { name: "轻量化标准件", effect: "无额外负重，保留原厂操控", cost: 0 },
  cage: { name: "强化防滚架", effect: "每程首翻免费弹正，保留救援；车重 +10%", cost: 500,
    unlock: { label: "考核奖牌", target: 5, progress: s => countTrialMedals(s.trialMedals) } },
  wing: { name: "空气动力尾翼", effect: "高速增加下压力，空中转向 −14%", cost: 450,
    unlock: { label: "矿洞里程", target: 600, progress: s => s.mapBests.cavern ?? 0 } },
  tank: { name: "副油箱支架", effect: "油箱容量 +35，重心略高，空翻稍沉", cost: 400,
    unlock: { label: "累计里程", target: 5000, progress: s => s.totalDistance } },
  turbo: { name: "超频涡轮阀", effect: "氮气上限 4.2s，穿环与空翻充能 +25%，喷气油耗 +20%", cost: 550,
    unlock: { label: "完成悬赏", target: 15, progress: s => s.completedMissions } },
};

const OFFICIAL: Record<MapId, EquippedParts> = {
  alpine: { tire: "slick", mod: "turbo" },
  glacier: { tire: "studs", mod: "wing" },
  canyon: { tire: "mud", mod: "turbo" },
  summit: { tire: "stock", mod: "turbo" },
  medley: { tire: "stock", mod: "tank" },
  cavern: { tire: "stock", mod: "wing" },
  fjord: { tire: "slick", mod: "wing" },
  trestle: { tire: "stock", mod: "cage" },
  volcano: { tire: "mud", mod: "cage" },
  lunar: { tire: "stock", mod: "turbo" },
};

export function recommendedParts(map: MapId): EquippedParts {
  return { ...OFFICIAL[map] };
}

/** Base upgrade curves stay intact. Only the selected build changes the limits. */
export function deriveBuildStats(upgrades: UpgradeLevels, parts: EquippedParts): VehicleStats {
  const stats = deriveVehicleStats(upgrades);
  stats.parts = { ...parts };
  if (parts.tire === "mud") stats.topSpeedFactor *= MUD_SPEED_FACTOR;
  if (parts.tire === "slick") stats.topSpeedFactor *= SLICK_SPEED_FACTOR;
  if (parts.mod === "tank") stats.fuelCapacity += TANK_CAPACITY_BONUS;
  return stats;
}

export function driveFactor(stats: VehicleStats, kind: SurfaceKind): number {
  return stats.engineFactor * (kind === "ground" && stats.parts.tire === "slick" ? SLICK_DRY_DRIVE : 1);
}

/** Apply recovery to the penalty left *after* ordinary tyre upgrades, never to total grip. */
export function contactGrip(grip: number, kind: SurfaceKind, vehicle: VehicleId, tire: TireId): number {
  if (kind === "ground" || kind === "gravel") return grip;
  let penalty = 1 - grip;
  if (vehicle === "crawler") penalty *= 1 - CRAWLER_GRIP_RECOVERY;
  if (tire === "studs" && kind === "ice") penalty *= 1 - STUD_GRIP_RECOVERY;
  return (1 - penalty) * (tire === "slick" ? SLICK_WET_GRIP : 1);
}

export function rollingFactor(kind: SurfaceKind, vehicle: VehicleId, tire: TireId): number {
  if (kind === "ice") return 1;
  let factor = tire === "studs" ? STUD_ROLL_FACTOR : 1;
  if (kind === "mud" && vehicle === "truck") factor *= 1 - TRUCK_MUD_REDUCTION;
  if ((kind === "mud" || kind === "gravel") && tire === "mud") factor *= 1 - MUD_ROLL_REDUCTION;
  return factor;
}

export function perfectAngleFor(vehicle?: VehicleId, mutators?: Readonly<RunMutators>): number {
  return PERFECT_ANGLE * (vehicle === "rally" ? RALLY_ANGLE_FACTOR : 1) * (mutators?.perfectAngleMult ?? 1);
}

export function perfectImpulseFor(vehicle: VehicleId, mutators?: Readonly<RunMutators>): number {
  return PERFECT_IMPULSE * (vehicle === "rally" ? RALLY_IMPULSE_FACTOR : 1) * (mutators?.perfectImpulseMult ?? 1);
}

export function nitroCapacity(mod: ModId, mutators?: Readonly<RunMutators>): number {
  return (mod === "turbo" ? TURBO_NITRO_CAPACITY : MAX_NITRO_TIME) + (mutators?.nitroCapacityBonus ?? 0);
}

export function stuntCharge(amount: number, mod: ModId, mutators?: Readonly<RunMutators>): number {
  return amount * (mod === "turbo" ? TURBO_CHARGE_FACTOR : 1) * (mutators?.nitroChargeMult ?? 1);
}

/** A successful landing grants the base charge once; only the bike adds a per-turn bonus. */
export function flipCharge(flips: number, vehicle: VehicleId, mod: ModId, mutators?: Readonly<RunMutators>): number {
  if (flips < 1) return 0;
  return stuntCharge(NITRO_FLIP_TIME + (vehicle === "moto" ? MOTO_FLIP_BONUS * flips : 0), mod, mutators);
}

export function isPartId(value: unknown): value is PartId {
  return typeof value === "string" && Object.hasOwn(PARTS, value);
}

export function isTire(id: PartId): id is EquippedParts["tire"] {
  return TIRES.some(tire => tire === id);
}

export function partCost(save: GameSave, id: PartId): number {
  const { unlock, cost } = PARTS[id];
  return save.unlockedParts.includes(id) || (unlock && unlock.progress(save) >= unlock.target) ? 0 : cost;
}

/** Pay once for the whole garage. Never mutate a borrowed or locked vehicle. */
export function equipPart(save: GameSave, vehicle: VehicleId, id: PartId): boolean {
  if (!save.unlockedVehicles.includes(vehicle) || !isPartId(id)) return false;
  const cost = partCost(save, id);
  if (save.coins < cost) return false;
  const slots = save.equippedParts[vehicle];
  if (slots.tire === id || slots.mod === id) return false;
  save.coins -= cost;
  if (!save.unlockedParts.includes(id)) save.unlockedParts.push(id);
  if (isTire(id)) slots.tire = id;
  else slots.mod = id;
  return true;
}
