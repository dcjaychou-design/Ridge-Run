import { VEHICLE_ORDER } from "./constants";
import { MAPS } from "./physics/maps";
import type { GameSave, LiveryId, MapId, MedalTier, VehicleId } from "./types";

export const LIVERY_ORDER: readonly LiveryId[] = ["factory", "rescue", "carbon", "ace"];

export interface LiveryPalette {
  /** Primary body tone stops (light -> mid -> dark). */
  bodyTop: string;
  bodyMid: string;
  bodyDark: string;
  /** Secondary panel / canopy / fairing highlight. */
  secondary: string;
  /** Bold racing stripe or hero accent. */
  accent: string;
  /** Secondary trim / stripe contrast. */
  trim: string;
  /** Glider wing sail fill colors (base / tip / stripe). */
  sailBase: string;
  sailTip: string;
  sailStripe: string;
  /** Turntable / poster hero halo color. */
  halo: string;
  /** Nitro exhaust plume colors. */
  flames: readonly [string, string, string];
  /** Swatch preview colors [primary, secondary, accent]. */
  swatch: readonly [string, string, string];
}

export interface LiveryDefinition {
  id: LiveryId;
  name: string;
  english: string;
  blurb: string;
  palette: LiveryPalette;
}

export interface LiveryUnlockRule {
  /** Map mileage alternative (on standard PB). */
  mapId?: MapId;
  mapDistance?: number;
  /** Total trial medals alternative. */
  medals?: number;
  /** Gold-or-Ace trial medals alternative. */
  goldMedals?: number;
}

export const LIVERIES: Record<LiveryId, LiveryDefinition> = {
  factory: {
    id: "factory",
    name: "破晓原厂",
    english: "FACTORY SPEC",
    blurb: "经典破晓车队出厂涂装与标准青金尾焰。",
    palette: {
      bodyTop: "#ffb04b",
      bodyMid: "#f74216",
      bodyDark: "#87212a",
      secondary: "#fff0cf",
      accent: "#ff4c1d",
      trim: "#ffb030",
      sailBase: "#c7eeff",
      sailTip: "#ffb13f",
      sailStripe: "#1988ca",
      halo: "#f0b15e",
      flames: ["#eafff7", "#a9f2e4", "#f6c66d"],
      swatch: ["#f74216", "#fff0cf", "#ffb030"],
    },
  },
  rescue: {
    id: "rescue",
    name: "冰川救援",
    english: "GLACIER RESCUE",
    blurb: "高能见度雪地救援白青涂装，配冰蓝极寒尾焰。",
    palette: {
      bodyTop: "#f4fdff",
      bodyMid: "#cdeef6",
      bodyDark: "#53869b",
      secondary: "#ffffff",
      accent: "#ff5c24",
      trim: "#3ecbf2",
      sailBase: "#effdff",
      sailTip: "#ff5c24",
      sailStripe: "#2fa9d6",
      halo: "#6fe5ff",
      flames: ["#f2ffff", "#8ef4ff", "#49c9ff"],
      swatch: ["#d9f4fb", "#ff5c24", "#3ecbf2"],
    },
  },
  carbon: {
    id: "carbon",
    name: "极夜碳纤",
    english: "NIGHT CARBON",
    blurb: "暗夜哑光碳纤车体配青翠荧光拉花与等离子尾焰。",
    palette: {
      bodyTop: "#445368",
      bodyMid: "#222c3c",
      bodyDark: "#0c121e",
      secondary: "#d2e8ee",
      accent: "#3cf2c4",
      trim: "#ff9b42",
      sailBase: "#243448",
      sailTip: "#3cf2c4",
      sailStripe: "#152130",
      halo: "#4ef5c8",
      flames: ["#ecfff9", "#4ef5c8", "#18c8a8"],
      swatch: ["#1f2a3a", "#3cf2c4", "#ff9b42"],
    },
  },
  ace: {
    id: "ace",
    name: "王牌鎏金",
    english: "ACE GILDED",
    blurb: "深海曜黑配拉丝鎏金冠军拉花，喷射烈焰金尾流。",
    palette: {
      bodyTop: "#ffe394",
      bodyMid: "#d9942c",
      bodyDark: "#5b3211",
      secondary: "#1a2436",
      accent: "#ffd66b",
      trim: "#ff592b",
      sailBase: "#1e2738",
      sailTip: "#ffd66b",
      sailStripe: "#c78522",
      halo: "#ffd66b",
      flames: ["#fffbe0", "#ffd66b", "#ff7a2b"],
      swatch: ["#1b2538", "#e5a336", "#ff592b"],
    },
  },
};

/** Dual-track honor livery unlock rules: map mastery OR license trial medals. */
const UNLOCK_RULES: Record<VehicleId, Record<Exclude<LiveryId, "factory">, LiveryUnlockRule>> = {
  rally: {
    rescue: { mapId: "alpine", mapDistance: 600, medals: 4 },
    carbon: { mapId: "cavern", mapDistance: 600, medals: 10 },
    ace: { mapId: "medley", mapDistance: 1200, medals: 16, goldMedals: 6 },
  },
  moto: {
    rescue: { mapId: "summit", mapDistance: 500, medals: 4 },
    carbon: { mapId: "trestle", mapDistance: 600, medals: 10 },
    ace: { mapId: "summit", mapDistance: 1100, medals: 16, goldMedals: 6 },
  },
  truck: {
    rescue: { mapId: "canyon", mapDistance: 600, medals: 4 },
    carbon: { mapId: "trestle", mapDistance: 600, medals: 10 },
    ace: { mapId: "canyon", mapDistance: 1100, medals: 16, goldMedals: 6 },
  },
  glider: {
    rescue: { mapId: "fjord", mapDistance: 500, medals: 4 },
    carbon: { mapId: "summit", mapDistance: 700, medals: 10 },
    ace: { mapId: "fjord", mapDistance: 1100, medals: 16, goldMedals: 6 },
  },
  crawler: {
    rescue: { mapId: "glacier", mapDistance: 500, medals: 4 },
    carbon: { mapId: "cavern", mapDistance: 600, medals: 10 },
    ace: { mapId: "glacier", mapDistance: 1100, medals: 16, goldMedals: 6 },
  },
  hopper: {
    rescue: { mapId: "trestle", mapDistance: 500, medals: 4 },
    carbon: { mapId: "cavern", mapDistance: 600, medals: 10 },
    ace: { mapId: "trestle", mapDistance: 1100, medals: 16, goldMedals: 6 },
  },
  cargo: {
    rescue: { mapId: "canyon", mapDistance: 600, medals: 4 },
    carbon: { mapId: "volcano", mapDistance: 600, medals: 10 },
    ace: { mapId: "volcano", mapDistance: 1100, medals: 16, goldMedals: 6 },
  },
  lunar: {
    rescue: { mapId: "lunar", mapDistance: 500, medals: 4 },
    carbon: { mapId: "volcano", mapDistance: 600, medals: 10 },
    ace: { mapId: "lunar", mapDistance: 1100, medals: 16, goldMedals: 6 },
  },
};

export function isLiveryId(value: unknown): value is LiveryId {
  return typeof value === "string" && Object.hasOwn(LIVERIES, value);
}

export function isMedalTier(value: unknown): value is MedalTier {
  return value === "bronze" || value === "silver" || value === "gold" || value === "ace";
}

export function countTrialMedals(medals: Record<string, MedalTier>): number {
  let count = 0;
  for (const tier of Object.values(medals)) {
    if (isMedalTier(tier)) count++;
  }
  return count;
}

export function countGoldOrAceMedals(medals: Record<string, MedalTier>): number {
  let count = 0;
  for (const tier of Object.values(medals)) {
    if (tier === "gold" || tier === "ace") count++;
  }
  return count;
}

export function liveryUnlockRule(vehicleId: VehicleId, liveryId: LiveryId): LiveryUnlockRule | null {
  if (liveryId === "factory") return null;
  return UNLOCK_RULES[vehicleId][liveryId];
}

export function isLiveryEarned(save: GameSave, vehicleId: VehicleId, liveryId: LiveryId): boolean {
  if (liveryId === "factory") return true;
  if (save.unlockedLiveries[vehicleId]?.includes(liveryId)) return true;
  const rule = UNLOCK_RULES[vehicleId][liveryId];
  if (rule.mapId && rule.mapDistance && (save.mapBests[rule.mapId] ?? 0) >= rule.mapDistance) {
    return true;
  }
  if (rule.medals && countTrialMedals(save.trialMedals) >= rule.medals) {
    return true;
  }
  if (rule.goldMedals && countGoldOrAceMedals(save.trialMedals) >= rule.goldMedals) {
    return true;
  }
  return false;
}

/** Sync newly earned liveries into save.unlockedLiveries; returns newly unlocked labels. */
export function syncUnlockedLiveries(save: GameSave): string[] {
  const newlyUnlocked: string[] = [];
  for (const vehicleId of VEHICLE_ORDER) {
    const owned = new Set<LiveryId>(save.unlockedLiveries[vehicleId] ?? ["factory"]);
    owned.add("factory");
    for (const liveryId of LIVERY_ORDER) {
      if (!owned.has(liveryId) && isLiveryEarned(save, vehicleId, liveryId)) {
        owned.add(liveryId);
        newlyUnlocked.push(`${LIVERIES[liveryId].name}`);
      }
    }
    save.unlockedLiveries[vehicleId] = LIVERY_ORDER.filter((id) => owned.has(id));
  }
  return [...new Set(newlyUnlocked)];
}

export function liveryProgressText(save: GameSave, vehicleId: VehicleId, liveryId: LiveryId): string {
  if (liveryId === "factory") return "出厂默认涂装 · 免费切换";
  if (isLiveryEarned(save, vehicleId, liveryId)) return "已解锁 · 纯视觉荣誉涂装（不影响数值）";
  const rule = UNLOCK_RULES[vehicleId][liveryId];
  const parts: string[] = [];
  if (rule.mapId && rule.mapDistance) {
    const cur = Math.min(save.mapBests[rule.mapId] ?? 0, rule.mapDistance);
    parts.push(`${MAPS[rule.mapId].name} ${cur}/${rule.mapDistance}m`);
  }
  if (rule.medals) {
    const cur = Math.min(countTrialMedals(save.trialMedals), rule.medals);
    parts.push(`考核奖牌 ${cur}/${rule.medals} 枚`);
  }
  if (rule.goldMedals) {
    const cur = Math.min(countGoldOrAceMedals(save.trialMedals), rule.goldMedals);
    parts.push(`金/王牌 ${cur}/${rule.goldMedals} 枚`);
  }
  return `解锁条件（任一达标）：${parts.join(" 或 ")}`;
}

/** Pure cosmetic switch — zero coins, never modifies locked vehicles or unowned liveries. */
export function equipLivery(save: GameSave, vehicleId: VehicleId, liveryId: LiveryId): boolean {
  if (!save.unlockedVehicles.includes(vehicleId) || !isLiveryId(liveryId)) return false;
  if (!isLiveryEarned(save, vehicleId, liveryId)) return false;
  const list = save.unlockedLiveries[vehicleId];
  if (!list.includes(liveryId)) {
    save.unlockedLiveries[vehicleId] = LIVERY_ORDER.filter((id) => list.includes(id) || id === liveryId);
  }
  if (save.equippedLivery[vehicleId] === liveryId) return false;
  save.equippedLivery[vehicleId] = liveryId;
  return true;
}

export function liveryFlames(liveryId?: LiveryId): readonly [string, string, string] {
  return LIVERIES[liveryId && isLiveryId(liveryId) ? liveryId : "factory"].palette.flames;
}

export function liveryHalo(liveryId: LiveryId | undefined, fallback: string): string {
  if (!liveryId || liveryId === "factory" || !isLiveryId(liveryId)) return fallback;
  return LIVERIES[liveryId].palette.halo;
}
