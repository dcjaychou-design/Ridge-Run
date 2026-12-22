import { countTrialMedals, syncUnlockedLiveries } from "./liveries";
import type { RunMutators } from "./physics/mutators";
import type { EquippedParts, GameSave, MapId, MedalTier, UpgradeLevels, VehicleId } from "./types";

export type TrialTier = "C" | "B" | "A" | "S";

export type TrialObjectiveKind =
  | "time"
  | "fuel"
  | "flips"
  | "gates"
  | "perfect"
  | "wheelie";

export interface TrialMedalTargets {
  bronze: number;
  silver: number;
  gold: number;
  ace: number;
}

export interface TrialDefinition {
  id: string;
  tier: TrialTier;
  index: number;
  name: string;
  english: string;
  brief: string;
  mapId: MapId;
  seed: number;
  vehicleId: VehicleId;
  upgrades: UpgradeLevels;
  parts: EquippedParts;
  targetDistance: number;
  objective: TrialObjectiveKind;
  medals: TrialMedalTargets;
  noCrash?: boolean;
  minGates?: number;
  minBridges?: number;
  mutators?: Partial<RunMutators>;
}

export interface TrialAttemptMetrics {
  finished: boolean;
  crashed: boolean;
  stormLost: boolean;
  elapsedSec: number;
  remainingFuel: number;
  flips: number;
  gates: number;
  perfectLandings: number;
  wheelieSec: number;
  bridgesCrossed: number;
}

export interface TrialEvaluation {
  passed: boolean;
  medal: MedalTier | null;
  metricValue: number;
  metricLabel: string;
  failReason: string;
}

export const TRIAL_TIERS: readonly {
  tier: TrialTier;
  name: string;
  english: string;
  unlockMedals: number;
}[] = [
  { tier: "C", name: "C 级山野执照", english: "CLASS C · TRAIL", unlockMedals: 0 },
  { tier: "B", name: "B 级控姿执照", english: "CLASS B · AIRCRAFT", unlockMedals: 3 },
  { tier: "A", name: "A 级极境执照", english: "CLASS A · EXTREME", unlockMedals: 8 },
  { tier: "S", name: "S 级王牌试炼", english: "CLASS S · ACE", unlockMedals: 14 },
];

export const MEDAL_RANK: Record<MedalTier, number> = {
  bronze: 1,
  silver: 2,
  gold: 3,
  ace: 4,
};

export const MEDAL_META: Record<MedalTier, { label: string; short: string; color: string; cumulativeBounty: number }> = {
  bronze: { label: "铜牌", short: "铜", color: "#d68d54", cumulativeBounty: 25 },
  silver: { label: "银牌", short: "银", color: "#d4e4ef", cumulativeBounty: 65 },
  gold: { label: "金牌", short: "金", color: "#ffd25c", cumulativeBounty: 130 },
  ace: { label: "王牌 ACE", short: "王牌", color: "#6ef7dc", cumulativeBounty: 230 },
};

function levelSpec(level: number): UpgradeLevels {
  return { engine: level, suspension: level, tires: level, fuel: level };
}

/** 24 curated License Trials spanning all 8 maps, 5 vehicles and signature mechanics. */
export const TRIALS: readonly TrialDefinition[] = [
  /* ---------- CLASS C · 山野执照 ---------- */
  {
    id: "C-01", tier: "C", index: 1,
    name: "破晓起跑", english: "DAWN SPRINT",
    brief: "在晨雾松林完成 450m 基础冲刺，顺坡压加速板并在落坡轻收油门。",
    mapId: "alpine", seed: 0x620101, vehicleId: "rally",
    upgrades: levelSpec(4), parts: { tire: "stock", mod: "standard" },
    targetDistance: 450, objective: "time",
    medals: { bronze: 44, silver: 36, gold: 30, ace: 26 },
  },
  {
    id: "C-02", tier: "C", index: 2,
    name: "惯性之舞", english: "COASTING RHYTHM",
    brief: "仅给 56 点燃油且全程无油桶！下坡松油门滑行、连续完美落地回油冲过 450m。",
    mapId: "alpine", seed: 0x620102, vehicleId: "rally",
    upgrades: levelSpec(4), parts: { tire: "stock", mod: "standard" },
    targetDistance: 450, objective: "fuel",
    medals: { bronze: 2, silver: 7, gold: 11, ace: 14 },
    mutators: { startingFuel: 56, disableFuelSpawns: true },
  },
  {
    id: "C-03", tier: "C", index: 3,
    name: "寒冰刹车", english: "GLACIER GRIP",
    brief: "换装破冰钢钉胎跑穿高寒冰川 500m，冰坡提前收油并跃过冰柱路障。",
    mapId: "glacier", seed: 0x620103, vehicleId: "rally",
    upgrades: levelSpec(5), parts: { tire: "studs", mod: "standard" },
    targetDistance: 500, objective: "time",
    medals: { bronze: 52, silver: 42, gold: 35, ace: 30 },
  },
  {
    id: "C-04", tier: "C", index: 4,
    name: "泥谷破障", english: "MUD BREAKER",
    brief: "驾驶 #88 极地重卡配泥浆胎，利用钢铁破障硬冲赤岩峡谷深泥与栅栏。",
    mapId: "canyon", seed: 0x620104, vehicleId: "truck",
    upgrades: levelSpec(5), parts: { tire: "mud", mod: "standard" },
    targetDistance: 480, objective: "time",
    medals: { bronze: 54, silver: 44, gold: 37, ace: 32 },
  },
  {
    id: "C-05", tier: "C", index: 5,
    name: "低空贴地", english: "LOW CLEARANCE",
    brief: "废弃矿洞限高隧道零碰撞冲刺 500m：收油压低车头，碰顶或翻车即出局。",
    mapId: "cavern", seed: 0x620105, vehicleId: "rally",
    upgrades: levelSpec(5), parts: { tire: "stock", mod: "wing" },
    targetDistance: 500, objective: "time",
    medals: { bronze: 54, silver: 44, gold: 36, ace: 31 },
    noCrash: true, mutators: { disableRescue: true },
  },
  {
    id: "C-06", tier: "C", index: 6,
    name: "穿环入门", english: "GATE LINE",
    brief: "驾 #24 气动滑翔越野车腾空按住主动键展翼，在 620m 内精准穿过高空光环。",
    mapId: "alpine", seed: 0x620110, vehicleId: "glider",
    upgrades: levelSpec(5), parts: { tire: "stock", mod: "turbo" },
    targetDistance: 620, objective: "gates",
    medals: { bronze: 1, silver: 2, gold: 3, ace: 4 },
  },

  /* ---------- CLASS B · 控姿执照 ---------- */
  {
    id: "B-01", tier: "B", index: 7,
    name: "贴坡节拍", english: "PERFECT CADENCE",
    brief: "发挥 #07 拉力节奏被动，在晨雾松林 600m 内让落点线变绿并串联完美落地。",
    mapId: "alpine", seed: 0x620201, vehicleId: "rally",
    upgrades: levelSpec(5), parts: { tire: "slick", mod: "turbo" },
    targetDistance: 600, objective: "perfect",
    medals: { bronze: 2, silver: 3, gold: 5, ace: 7 },
  },
  {
    id: "B-02", tier: "B", index: 8,
    name: "单轮火线", english: "WHEELIE SPARK",
    brief: "驾 #12 山脊轻骑在四季巡礼 520m 内保持后轮平衡，累计抬头秒数定级。",
    mapId: "medley", seed: 0x620202, vehicleId: "moto",
    upgrades: levelSpec(5), parts: { tire: "stock", mod: "standard" },
    targetDistance: 520, objective: "wheelie",
    medals: { bronze: 3, silver: 5, gold: 8, ace: 11 },
  },
  {
    id: "B-03", tier: "B", index: 9,
    name: "空中芭蕾", english: "AERIAL BALLET",
    brief: "用 #12 轻骑在极夜山巅 700m 内穿过至少 2 个高空环，并尽可能完成更多 360° 空翻！",
    mapId: "summit", seed: 0x620203, vehicleId: "moto",
    upgrades: levelSpec(6), parts: { tire: "stock", mod: "turbo" },
    targetDistance: 700, objective: "flips",
    medals: { bronze: 3, silver: 5, gold: 7, ace: 9 },
    minGates: 2,
  },
  {
    id: "B-04", tier: "B", index: 10,
    name: "极夜乘风", english: "THERMAL SOAR",
    brief: "驾 #24 滑翔车吃满极夜谷底 1.6 倍上升气流，腾空滑翔串联多个高空光环。",
    mapId: "summit", seed: 0x620204, vehicleId: "glider",
    upgrades: levelSpec(6), parts: { tire: "stock", mod: "turbo" },
    targetDistance: 650, objective: "gates",
    medals: { bronze: 2, silver: 3, gold: 4, ace: 5 },
  },
  {
    id: "B-05", tier: "B", index: 11,
    name: "履带攀岩", english: "CRAWLER ASCENT",
    brief: "驾 #55 履带雪地工程车硬爬高寒冰川 500m，体验全地形履带防滑抓地。",
    mapId: "glacier", seed: 0x620205, vehicleId: "crawler",
    upgrades: levelSpec(6), parts: { tire: "studs", mod: "tank" },
    targetDistance: 500, objective: "time",
    medals: { bronze: 58, silver: 48, gold: 41, ace: 36 },
  },
  {
    id: "B-06", tier: "B", index: 12,
    name: "逆风飞跃", english: "FJORD GUSTS",
    brief: "风暴峡湾 620m：看准提前 40m 的红色风向袋，顺风展翼远跳、逆风压头贴坡。",
    mapId: "fjord", seed: 0x620206, vehicleId: "glider",
    upgrades: levelSpec(6), parts: { tire: "slick", mod: "wing" },
    targetDistance: 620, objective: "time",
    medals: { bronze: 56, silver: 46, gold: 39, ace: 34 },
  },

  /* ---------- CLASS A · 极境执照 ---------- */
  {
    id: "A-01", tier: "A", index: 13,
    name: "矿道疾走", english: "TUNNEL BLITZ",
    brief: "轻骑高速钻越废弃矿洞 620m 多段低顶隧道，零碰顶零翻车高速完赛。",
    mapId: "cavern", seed: 0x620301, vehicleId: "moto",
    upgrades: levelSpec(6), parts: { tire: "slick", mod: "wing" },
    targetDistance: 620, objective: "time",
    medals: { bronze: 52, silver: 43, gold: 36, ace: 31 },
    noCrash: true, mutators: { disableRescue: true },
  },
  {
    id: "A-02", tier: "A", index: 14,
    name: "断桥轻功", english: "TRESTLE WALK",
    brief: "在断裂索道 620m 保持速度冲上上层木栈桥，连续通过至少 3 座栈桥并零翻车冲线！",
    mapId: "trestle", seed: 0x620302, vehicleId: "rally",
    upgrades: levelSpec(6), parts: { tire: "slick", mod: "wing" },
    targetDistance: 620, objective: "time",
    medals: { bronze: 54, silver: 45, gold: 38, ace: 33 },
    noCrash: true, minBridges: 3, mutators: { disableRescue: true },
  },
  {
    id: "A-03", tier: "A", index: 15,
    name: "冰川极速", english: "ICE EXPRESS",
    brief: "高寒冰川 700m 竞速考核：将手动氮气留给冰面出口与上坡冲刺。",
    mapId: "glacier", seed: 0x620303, vehicleId: "rally",
    upgrades: levelSpec(7), parts: { tire: "studs", mod: "turbo" },
    targetDistance: 700, objective: "time",
    medals: { bronze: 58, silver: 48, gold: 41, ace: 36 },
  },
  {
    id: "A-04", tier: "A", index: 16,
    name: "峡谷狂飙", english: "CANYON HAUL",
    brief: "驾 #88 重卡高速横穿赤岩峡谷 680m 深泥盆地，把氮气与坡板连成一气。",
    mapId: "canyon", seed: 0x620304, vehicleId: "truck",
    upgrades: levelSpec(7), parts: { tire: "mud", mod: "turbo" },
    targetDistance: 680, objective: "time",
    medals: { bronze: 64, silver: 53, gold: 45, ace: 39 },
  },
  {
    id: "A-05", tier: "A", index: 17,
    name: "峡湾穿云", english: "SQUALL PRECISION",
    brief: "在风暴峡湾 700m 强阵风中穿过至少 2 个高空环，同时用精准落地累计完美次数。",
    mapId: "fjord", seed: 0x620305, vehicleId: "glider",
    upgrades: levelSpec(7), parts: { tire: "stock", mod: "turbo" },
    targetDistance: 700, objective: "perfect",
    medals: { bronze: 3, silver: 4, gold: 6, ace: 8 },
    minGates: 2,
  },
  {
    id: "A-06", tier: "A", index: 18,
    name: "重载过桥", english: "HEAVY CROSSING",
    brief: "驾 252kg 重卡在断裂索道 600m 全速碾过至少 2 座木栈桥，切忌桥中减速压断！",
    mapId: "trestle", seed: 0x620306, vehicleId: "truck",
    upgrades: levelSpec(7), parts: { tire: "stock", mod: "cage" },
    targetDistance: 600, objective: "time",
    medals: { bronze: 62, silver: 51, gold: 44, ace: 38 },
    minBridges: 2,
  },

  /* ---------- CLASS S · 王牌试炼 ---------- */
  {
    id: "S-01", tier: "S", index: 19,
    name: "极限省油", english: "VAPOR RUN",
    brief: "高寒冰川 600m 仅给 58 点燃油且无油桶！单轮省油、下坡松油滑行与完美回油缺一不可。",
    mapId: "glacier", seed: 0x620401, vehicleId: "moto",
    upgrades: levelSpec(6), parts: { tire: "studs", mod: "standard" },
    targetDistance: 600, objective: "fuel",
    medals: { bronze: 3, silver: 8, gold: 13, ace: 17 },
    mutators: { startingFuel: 58, disableFuelSpawns: true },
  },
  {
    id: "S-02", tier: "S", index: 20,
    name: "旋风杂技", english: "CYCLONE FLIPS",
    brief: "极夜山巅 800m：穿过至少 3 个高空环，利用轻骑额外氮气完成高难度连翻。",
    mapId: "summit", seed: 0x620402, vehicleId: "moto",
    upgrades: levelSpec(8), parts: { tire: "stock", mod: "turbo" },
    targetDistance: 800, objective: "flips",
    medals: { bronze: 5, silver: 7, gold: 10, ace: 13 },
    minGates: 3,
  },
  {
    id: "S-03", tier: "S", index: 21,
    name: "悬索疾影", english: "SKYLINE TRESTLE",
    brief: "驾 #24 滑翔车高速飞跃断裂索道 760m，串联至少 3 座栈桥并零翻车冲线。",
    mapId: "trestle", seed: 0x620403, vehicleId: "glider",
    upgrades: levelSpec(8), parts: { tire: "slick", mod: "turbo" },
    targetDistance: 760, objective: "time",
    medals: { bronze: 60, silver: 50, gold: 43, ace: 37 },
    noCrash: true, minBridges: 3, mutators: { disableRescue: true },
  },
  {
    id: "S-04", tier: "S", index: 22,
    name: "极夜无光", english: "BLACKOUT STORM",
    brief: "极夜山巅 800m 暴风雪压迫试炼：甩开身后的极夜风暴，全程零翻车冲过终点！",
    mapId: "summit", seed: 0x620404, vehicleId: "rally",
    upgrades: levelSpec(7), parts: { tire: "slick", mod: "turbo" },
    targetDistance: 800, objective: "time",
    medals: { bronze: 66, silver: 55, gold: 47, ace: 41 },
    noCrash: true, mutators: { disableRescue: true, stormEnabled: true, stormSpeedMult: 0.96 },
  },
  {
    id: "S-05", tier: "S", index: 23,
    name: "岩洞雪崩", english: "MINE COLLAPSE",
    brief: "废弃矿洞塌方烟尘紧追不舍！驾 #55 履带车贴地避开低岩顶，零失误逃出 650m。",
    mapId: "cavern", seed: 0x620405, vehicleId: "crawler",
    upgrades: levelSpec(8), parts: { tire: "stock", mod: "wing" },
    targetDistance: 650, objective: "time",
    medals: { bronze: 68, silver: 57, gold: 49, ace: 43 },
    noCrash: true, mutators: { disableRescue: true, stormEnabled: true, stormSpeedMult: 0.85 },
  },
  {
    id: "S-06", tier: "S", index: 24,
    name: "山脊王牌", english: "RIDGE ACE",
    brief: "四季巡礼 900m 终极考核：横跨松林与冰川、零翻车甩开暴风雪，冲向王牌鎏金荣耀！",
    mapId: "medley", seed: 0x620406, vehicleId: "rally",
    upgrades: levelSpec(8), parts: { tire: "slick", mod: "turbo" },
    targetDistance: 900, objective: "time",
    medals: { bronze: 72, silver: 60, gold: 51, ace: 44 },
    noCrash: true, mutators: { disableRescue: true, stormEnabled: true, stormSpeedMult: 1.0 },
  },
];

const TRIAL_MAP = new Map<string, TrialDefinition>(TRIALS.map((t) => [t.id, t]));

export function getTrial(id: string): TrialDefinition | null {
  return TRIAL_MAP.get(id) ?? null;
}

export function nextTrialId(id: string): string | null {
  const index = TRIALS.findIndex((t) => t.id === id);
  return index >= 0 && index + 1 < TRIALS.length ? TRIALS[index + 1]!.id : null;
}

export function trialsByTier(tier: TrialTier): TrialDefinition[] {
  return TRIALS.filter((t) => t.tier === tier);
}

export function isTierUnlocked(save: GameSave, tier: TrialTier): boolean {
  const meta = TRIAL_TIERS.find((t) => t.tier === tier)!;
  return countTrialMedals(save.trialMedals) >= meta.unlockMedals;
}

export function formatTrialThreshold(kind: TrialObjectiveKind, value: number): string {
  switch (kind) {
    case "time": return `≤ ${value}s`;
    case "fuel": return `≥ ${value} 油`;
    case "flips": return `≥ ${value} 圈`;
    case "gates": return `≥ ${value} 环`;
    case "perfect": return `≥ ${value} 次`;
    case "wheelie": return `≥ ${value}s`;
  }
}

export function formatTrialMetric(kind: TrialObjectiveKind, value: number): string {
  switch (kind) {
    case "time": return `${value.toFixed(2)}s`;
    case "fuel": return `余油 ${value.toFixed(1)}`;
    case "flips": return `空翻 ${Math.floor(value)} 圈`;
    case "gates": return `穿环 ${Math.floor(value)} 个`;
    case "perfect": return `完美落地 ${Math.floor(value)} 次`;
    case "wheelie": return `单轮 ${value.toFixed(1)}s`;
  }
}

/** Pure deterministic evaluation of a trial attempt against constraints & 4 medal tiers. */
export function evaluateTrial(trial: TrialDefinition, m: TrialAttemptMetrics): TrialEvaluation {
  const metricValue =
    trial.objective === "time"
      ? m.elapsedSec
      : trial.objective === "fuel"
        ? m.remainingFuel
        : trial.objective === "flips"
          ? m.flips
          : trial.objective === "gates"
            ? m.gates
            : trial.objective === "perfect"
              ? m.perfectLandings
              : m.wheelieSec;

  const metricLabel = formatTrialMetric(trial.objective, metricValue);

  if (m.stormLost) {
    return { passed: false, medal: null, metricValue, metricLabel, failReason: "被风暴追击吞没失联" };
  }
  if (trial.noCrash && m.crashed) {
    return { passed: false, medal: null, metricValue, metricLabel, failReason: "本关要求零翻车零碰顶" };
  }
  if (!m.finished) {
    return { passed: false, medal: null, metricValue, metricLabel, failReason: `未能抵达 ${trial.targetDistance}m 终点` };
  }
  if (trial.minGates && m.gates < trial.minGates) {
    return {
      passed: false,
      medal: null,
      metricValue,
      metricLabel,
      failReason: `高空穿环不足（${m.gates}/${trial.minGates}）`,
    };
  }
  if (trial.minBridges && m.bridgesCrossed < trial.minBridges) {
    return {
      passed: false,
      medal: null,
      metricValue,
      metricLabel,
      failReason: `上层木栈桥通过不足（${m.bridgesCrossed}/${trial.minBridges}）`,
    };
  }

  const { bronze, silver, gold, ace } = trial.medals;
  let medal: MedalTier | null = null;
  if (trial.objective === "time") {
    if (metricValue <= ace) medal = "ace";
    else if (metricValue <= gold) medal = "gold";
    else if (metricValue <= silver) medal = "silver";
    else if (metricValue <= bronze) medal = "bronze";
  } else {
    if (metricValue >= ace) medal = "ace";
    else if (metricValue >= gold) medal = "gold";
    else if (metricValue >= silver) medal = "silver";
    else if (metricValue >= bronze) medal = "bronze";
  }

  if (!medal) {
    return {
      passed: false,
      medal: null,
      metricValue,
      metricLabel,
      failReason: `未达到铜牌门槛（要求 ${formatTrialThreshold(trial.objective, bronze)}）`,
    };
  }
  return { passed: true, medal, metricValue, metricLabel, failReason: "" };
}

export interface TrialSettlement {
  improved: boolean;
  bestMedal: MedalTier | null;
  bounty: number;
  unlockedLiveries: string[];
}

/**
 * Persists a trial medal improvement and computes one-time incremental coin bounty.
 * Never modifies standard mapBests, mapGhosts, daily/sprint records, or sprintFinishes.
 */
export function settleTrialResult(
  save: GameSave,
  trialId: string,
  earned: MedalTier | null,
): TrialSettlement {
  const prev = save.trialMedals[trialId] ?? null;
  if (!earned || !TRIAL_MAP.has(trialId)) {
    return { improved: false, bestMedal: prev, bounty: 0, unlockedLiveries: [] };
  }
  const prevRank = prev ? MEDAL_RANK[prev] : 0;
  const nextRank = MEDAL_RANK[earned];
  if (nextRank <= prevRank) {
    return { improved: false, bestMedal: prev, bounty: 0, unlockedLiveries: [] };
  }
  const prevPaid = prev ? MEDAL_META[prev].cumulativeBounty : 0;
  const bounty = MEDAL_META[earned].cumulativeBounty - prevPaid;
  save.trialMedals[trialId] = earned;
  const unlockedLiveries = syncUnlockedLiveries(save);
  return { improved: true, bestMedal: earned, bounty, unlockedLiveries };
}
