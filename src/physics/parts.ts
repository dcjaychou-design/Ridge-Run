import type { EquippedParts, GameSave, MapId, PartId, VehicleId } from "../types";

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
  mud: { name: "宽幅泥浆胎", effect: "泥地滚阻减免 55%，巡航极速 −3%", cost: 300,
    unlock: { label: "峡谷里程", target: 500, progress: s => s.mapBests.canyon ?? 0 } },
  slick: { name: "竞速半热熔胎", effect: "干地推力 +8%、极速 +5%，冰泥抓地 −15%", cost: 450,
    unlock: { label: "冲刺完赛", target: 3, progress: s => s.sprintFinishes } },
  standard: { name: "轻量化标准件", effect: "无额外负重，保留原厂操控", cost: 0 },
  cage: { name: "强化防滚架", effect: "每程首翻免费弹正，保留救援；车重 +10%", cost: 500 },
  wing: { name: "空气动力尾翼", effect: "高速增加下压力，空中转向 −14%", cost: 450,
    unlock: { label: "矿洞里程", target: 600, progress: s => s.mapBests.cavern ?? 0 } },
  tank: { name: "副油箱支架", effect: "油箱容量 +35，重心略高，空翻稍沉", cost: 400,
    unlock: { label: "累计里程", target: 5000, progress: s => s.totalDistance } },
  turbo: { name: "超频涡轮阀", effect: "氮气上限 4.2s，穿环与空翻充能 +25%，喷气油耗 +20%", cost: 550,
    unlock: { label: "完成悬赏", target: 15, progress: s => s.completedMissions } },
};

export const FACTORY_PARTS: Readonly<EquippedParts> = { tire: "stock", mod: "standard" };
const OFFICIAL: Record<MapId, EquippedParts> = {
  alpine: { tire: "slick", mod: "turbo" },
  glacier: { tire: "studs", mod: "wing" },
  canyon: { tire: "mud", mod: "turbo" },
  summit: { tire: "stock", mod: "turbo" },
  medley: { tire: "stock", mod: "tank" },
  cavern: { tire: "stock", mod: "wing" },
  fjord: { tire: "slick", mod: "wing" },
  trestle: { tire: "stock", mod: "cage" },
};

export function recommendedParts(map: MapId): EquippedParts {
  return { ...OFFICIAL[map] };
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
