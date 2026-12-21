import { clampMutators, DEFAULT_MUTATORS, type RunMutators } from "./physics/mutators";
import type { GameSave, MapId } from "./types";
import { mulberry32 } from "./utils";

export type CardRarity = "common" | "rare" | "legendary";
export type CardArchetype = "aerial" | "speed" | "survival";

export interface RogueliteCard {
  id: string;
  name: string;
  english: string;
  rarity: CardRarity;
  archetype: CardArchetype;
  effect: string;
  tradeoff?: string;
  maxStacks: number;
  /** Immediate one-shot fuel restored when drafted. */
  instantFuel?: number;
  /** Immediate one-shot nitro seconds added when drafted. */
  instantNitro?: number;
  apply: (mut: RunMutators) => void;
}

export const RARITY_META: Record<CardRarity, { label: string; color: string; weight: number }> = {
  common: { label: "普通", color: "#9ec7b4", weight: 56 },
  rare: { label: "稀有", color: "#79c7ff", weight: 32 },
  legendary: { label: "传奇", color: "#ffd25c", weight: 12 },
};

export const ARCHETYPE_META: Record<CardArchetype, { label: string; color: string }> = {
  aerial: { label: "空翻永动", color: "#a78bfa" },
  speed: { label: "贴地极速", color: "#ff7a59" },
  survival: { label: "生存护航", color: "#60d394" },
};

/** 24 tiered build cards (12 common / 8 rare / 4 legendary) across 3 archetypes. */
export const ROGUELITE_CARDS: readonly RogueliteCard[] = [
  /* ---------- 空翻永动流 (8) ---------- */
  {
    id: "gyro-fuel",
    name: "陀螺储能", english: "GYRO RECUP",
    rarity: "rare", archetype: "aerial",
    effect: "每次完整空翻回油 +5 点",
    tradeoff: "油桶刷新间隔 +1 段",
    maxStacks: 2,
    apply: (m) => { m.flipFuelRebate += 5; m.fuelIntervalOffset += 1; },
  },
  {
    id: "zero-g-membrane",
    name: "失重翼膜", english: "LOW-G MEMBRANE",
    rarity: "rare", archetype: "aerial",
    effect: "滞空重力 −15%，空中旋转扭矩 +20%",
    maxStacks: 2,
    apply: (m) => { m.airGravityMult *= 0.85; m.airTorqueMult *= 1.2; },
  },
  {
    id: "multi-flip-surge",
    name: "连翻暴击", english: "MULTI-FLIP SURGE",
    rarity: "legendary", archetype: "aerial",
    effect: "单次滞空完成 2 圈及以上安全落地直接补满氮气",
    maxStacks: 1,
    instantNitro: 1.0,
    apply: (m) => { m.multiFlipFullNitro = true; },
  },
  {
    id: "acrobat-frame",
    name: "轻量化骨架", english: "ACROBAT FRAME",
    rarity: "common", archetype: "aerial",
    effect: "空中旋转扭矩 +16%，悬架刚度 +10%",
    maxStacks: 3,
    apply: (m) => { m.airTorqueMult *= 1.16; m.suspensionMult *= 1.1; },
  },
  {
    id: "thermal-sails",
    name: "热流导翼", english: "THERMAL SAILS",
    rarity: "common", archetype: "aerial",
    effect: "上升气流托举 ×1.35，滞空重力 −8%",
    maxStacks: 2,
    apply: (m) => { m.updraftMult *= 1.35; m.airGravityMult *= 0.92; },
  },
  {
    id: "flip-mint",
    name: "特技赏金", english: "STUNT MINT",
    rarity: "common", archetype: "aerial",
    effect: "本程金币收益 +30%，氮气充能效率 +25%",
    maxStacks: 3,
    apply: (m) => { m.coinMult *= 1.3; m.nitroChargeMult *= 1.25; },
  },
  {
    id: "feather-touch",
    name: "羽落缓冲", english: "FEATHER TOUCH",
    rarity: "common", archetype: "aerial",
    effect: "完美落地宽容角 +20%，完美顺坡加速 +25%",
    maxStacks: 2,
    apply: (m) => { m.perfectAngleMult *= 1.2; m.perfectImpulseMult *= 1.25; },
  },
  {
    id: "sky-reactor",
    name: "空域反应堆", english: "SKY REACTOR",
    rarity: "rare", archetype: "aerial",
    effect: "每次空翻额外回油 +3 点，氮气上限 +1.0s",
    maxStacks: 2,
    instantNitro: 1.0,
    apply: (m) => { m.flipFuelRebate += 3; m.nitroCapacityBonus += 1.0; },
  },

  /* ---------- 贴地极速流 (8) ---------- */
  {
    id: "ground-suction",
    name: "压地吸盘", english: "GROUND SUCTION",
    rarity: "rare", archetype: "speed",
    effect: "轮胎抓地 +35%，完美落地顺坡加速翻倍",
    tradeoff: "禁用空翻奖励",
    maxStacks: 1,
    apply: (m) => { m.gripMult *= 1.35; m.perfectImpulseMult *= 2.0; m.disableFlipReward = true; },
  },
  {
    id: "berserk-nitro",
    name: "狂暴氮气", english: "BERSERK NITRO",
    rarity: "rare", archetype: "speed",
    effect: "氮气推力 ×1.55，立即补充 1.5s 氮气",
    tradeoff: "氮气消耗速度 +40%",
    maxStacks: 2,
    instantNitro: 1.5,
    apply: (m) => { m.nitroThrustMult *= 1.55; m.nitroBurnMult *= 1.4; },
  },
  {
    id: "gate-overload",
    name: "穿环连爆", english: "GATE OVERLOAD",
    rarity: "legendary", archetype: "speed",
    effect: "穿过高空光环立即补满氮气并额外奖 +20 金币",
    maxStacks: 1,
    apply: (m) => { m.gateResetNitro = true; m.gateCoinBonus += 20; },
  },
  {
    id: "high-octane",
    name: "高辛烷燃料", english: "HIGH OCTANE",
    rarity: "common", archetype: "speed",
    effect: "引擎推力 +14%，巡航极速 +8%",
    tradeoff: "引擎油耗 +10%",
    maxStacks: 3,
    apply: (m) => { m.engineMult *= 1.14; m.topSpeedMult *= 1.08; m.fuelBurnMult *= 1.1; },
  },
  {
    id: "overdrive-gear",
    name: "超速终传", english: "OVERDRIVE GEAR",
    rarity: "common", archetype: "speed",
    effect: "巡航极速 +12%，加速坡板冲量 +25%",
    maxStacks: 3,
    apply: (m) => { m.topSpeedMult *= 1.12; m.padImpulseMult *= 1.25; },
  },
  {
    id: "downforce-kit",
    name: "贴地扰流套件", english: "DOWNFORCE KIT",
    rarity: "common", archetype: "speed",
    effect: "高速下压力 +1.8，轮胎抓地 +15%",
    maxStacks: 2,
    apply: (m) => { m.downforceBonus += 1.8; m.gripMult *= 1.15; },
  },
  {
    id: "pad-capacitor",
    name: "脉冲坡板电容", english: "PAD CAPACITOR",
    rarity: "common", archetype: "speed",
    effect: "加速坡板冲量 +35%，路面滚阻 −18%",
    maxStacks: 2,
    apply: (m) => { m.padImpulseMult *= 1.35; m.rollingDragMult *= 0.82; },
  },
  {
    id: "apex-predator",
    name: "山脊猎手", english: "APEX PREDATOR",
    rarity: "legendary", archetype: "speed",
    effect: "引擎推力 +22%、巡航极速 +14%、氮气推力 +20%",
    maxStacks: 1,
    instantNitro: 1.2,
    apply: (m) => { m.engineMult *= 1.22; m.topSpeedMult *= 1.14; m.nitroThrustMult *= 1.2; },
  },

  /* ---------- 生存护航流 (8) ---------- */
  {
    id: "emergency-bladder",
    name: "应急油囊", english: "SAFETY BLADDER",
    rarity: "rare", archetype: "survival",
    effect: "山脊救援次数 +1，且救援不再扣除燃油",
    maxStacks: 2,
    apply: (m) => { m.extraRescues += 1; m.freeRescue = true; },
  },
  {
    id: "mag-core",
    name: "磁暴核心", english: "MAGNETIC CORE",
    rarity: "legendary", archetype: "survival",
    effect: "常驻 4.5m 金币磁铁，每吸取金币微粒充能 +0.06s 氮气",
    maxStacks: 1,
    apply: (m) => { m.passiveMagnetRadius = Math.max(m.passiveMagnetRadius, 4.5); m.magnetCoinNitro += 0.06; },
  },
  {
    id: "ram-tank",
    name: "破障坦克", english: "RAMMING TANK",
    rarity: "rare", archetype: "survival",
    effect: "撞碎路障不再减速，反而顺向加速 +1.5 m/s",
    maxStacks: 2,
    apply: (m) => { m.barrierDragMult = 0; m.barrierBoost += 1.5; },
  },
  {
    id: "eco-injector",
    name: "电喷节油阀", english: "ECO INJECTOR",
    rarity: "common", archetype: "survival",
    effect: "全程油耗 −18%，每个油桶额外补油 +8 点",
    maxStacks: 3,
    apply: (m) => { m.fuelBurnMult *= 0.82; m.fuelPickupBonus += 8; },
  },
  {
    id: "supply-drop",
    name: "高频空投", english: "SUPPLY DROP",
    rarity: "common", archetype: "survival",
    effect: "油桶刷新更密集（间隔 −1 段），油桶补油 +6 点",
    maxStacks: 2,
    apply: (m) => { m.fuelIntervalOffset -= 1; m.fuelPickupBonus += 6; },
  },
  {
    id: "reserve-tank",
    name: "应急副罐", english: "RESERVE CANISTER",
    rarity: "common", archetype: "survival",
    effect: "立即回复 +28 点燃油，并降低全程油耗 −8%",
    maxStacks: 3,
    instantFuel: 28,
    apply: (m) => { m.fuelBurnMult *= 0.92; },
  },
  {
    id: "perfect-siphon",
    name: "贴坡回油泵", english: "SLOPE SIPHON",
    rarity: "common", archetype: "survival",
    effect: "首次完美落地即可回油，每次完美额外回油 +2 点",
    maxStacks: 2,
    apply: (m) => { m.perfectFuelMinCombo = 1; m.perfectFuelBonus += 2; },
  },
  {
    id: "all-weather-grip",
    name: "全天候防滑链", english: "ALL-WEATHER CHAIN",
    rarity: "rare", archetype: "survival",
    effect: "全地形抓地 +25%、滚阻 −25%，重车过木栈桥不再压断",
    maxStacks: 2,
    apply: (m) => { m.gripMult *= 1.25; m.rollingDragMult *= 0.75; m.bridgeSafeLoad = true; },
  },
];

const CARD_MAP = new Map<string, RogueliteCard>(ROGUELITE_CARDS.map((c) => [c.id, c]));

export function getRogueliteCard(id: string): RogueliteCard | null {
  return CARD_MAP.get(id) ?? null;
}

/** Deterministic weighted 3-of-N card draw respecting per-card stack limits. */
export function drawDraftChoices(
  pickedIds: readonly string[],
  milestone: number,
  seed: number,
  count = 3,
): RogueliteCard[] {
  const counts = new Map<string, number>();
  for (const id of pickedIds) counts.set(id, (counts.get(id) ?? 0) + 1);

  const pool = ROGUELITE_CARDS.filter((card) => (counts.get(card.id) ?? 0) < card.maxStacks);
  if (pool.length <= count) return [...pool];

  const mixed = ((seed >>> 0) ^ Math.imul(milestone + 17, 0x9e3779b1) ^ Math.imul(pickedIds.length + 5, 0x85ebca6b)) >>> 0;
  const rng = mulberry32(mixed || 0x13579bdf);

  // Later milestones slightly elevate rare & legendary odds.
  const lateBoost = Math.min(2, Math.max(0, milestone - 2));
  const weightOf = (card: RogueliteCard): number => {
    const base = RARITY_META[card.rarity].weight;
    if (card.rarity === "legendary") return base + lateBoost * 4;
    if (card.rarity === "rare") return base + lateBoost * 3;
    return base;
  };

  const remaining = [...pool];
  const chosen: RogueliteCard[] = [];
  while (chosen.length < count && remaining.length > 0) {
    let total = 0;
    for (const card of remaining) total += weightOf(card);
    let roll = rng() * total;
    let pickIndex = remaining.length - 1;
    for (let i = 0; i < remaining.length; i++) {
      roll -= weightOf(remaining[i]!);
      if (roll <= 0) {
        pickIndex = i;
        break;
      }
    }
    chosen.push(remaining.splice(pickIndex, 1)[0]!);
  }
  return chosen;
}

/** Compile picked roguelite cards into a safely clamped RunMutators snapshot. */
export function compileRogueliteMutators(pickedIds: readonly string[]): RunMutators {
  const draft: RunMutators = { ...DEFAULT_MUTATORS };
  for (const id of pickedIds) {
    const card = CARD_MAP.get(id);
    if (card) card.apply(draft);
  }
  return clampMutators(draft);
}

/**
 * Updates only `save.mapRogueliteBests[mapId]`.
 * Strictly isolated from standard `mapBests`, `best`, `mapGhosts`, `unlockedMaps`,
 * `dailyBest`, `sprintBestMs`, `mapSprintBests`, and `sprintFinishes`.
 */
export function settleRogueliteBest(save: GameSave, mapId: MapId, distance: number): boolean {
  if (!Number.isFinite(distance)) return false;
  const metres = Math.floor(distance);
  if (metres <= (save.mapRogueliteBests[mapId] ?? 0)) return false;
  save.mapRogueliteBests[mapId] = metres;
  return true;
}
