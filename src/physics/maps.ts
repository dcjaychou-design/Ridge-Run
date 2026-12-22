import type { BiomeId, MapId, TerrainSegmentKind } from "../types";

/** Permanent wire order. Never reorder when adding a course. */
export const MAP_ORDER: readonly MapId[] = [
  "alpine", "glacier", "canyon", "summit", "medley", "cavern", "fjord", "trestle",
  "volcano", "lunar",
];
export const DEFAULT_MAP: MapId = "alpine";
export const SEASONS = ["alpine", "glacier", "canyon", "summit"] as const;

interface MapDefinition {
  name: string;
  english: string;
  hint: string;
  accent: string;
  tags: string;
  stages: readonly [string, string, string, string];
  unlockBest: number;
  unlockMedals?: number;
  unlockCoins: number;
  salt: number;
}

export const MAPS: Record<MapId, MapDefinition> = {
  alpine: {
    name: "晨雾松林", english: "MISTY PINES", accent: "#f0b15e", tags: "起伏丘陵 · 穿环跳台",
    hint: "路面稳定，顺坡加速穿过光环", stages: ["破晓薄雾", "暖阳林道", "琥珀暮坡", "星夜松岭"],
    unlockBest: 0, unlockCoins: 0, salt: 0,
  },
  glacier: {
    name: "高寒冰川", english: "GLACIER RIDGE", accent: "#89d8c8", tags: "低抓地 · 冰柱",
    hint: "冰面抓地力低，提前收油控速", stages: ["晴雪山口", "蓝冰裂隙", "飞雪寒脊", "极光冰原"],
    unlockBest: 450, unlockCoins: 250, salt: 0x5ac326b1,
  },
  canyon: {
    name: "赤岩峡谷", english: "RED CANYON", accent: "#e3784c", tags: "深泥盆地 · 加速板",
    hint: "洼地泥泞，留氮气冲出陷车带", stages: ["赭石谷口", "炙阳红台", "沙尘深壑", "血月峡底"],
    unlockBest: 750, unlockCoins: 450, salt: 0xae9cf351,
  },
  summit: {
    name: "极夜山巅", english: "NIGHT SUMMIT", accent: "#9fe8da", tags: "热气流 · 连环飞跃",
    hint: "借谷底上升气流，稳住空中姿态", stages: ["暮蓝垭口", "寒星峭壁", "极光断崖", "磁暴绝顶"],
    unlockBest: 1000, unlockCoins: 650, salt: 0x45ad7821,
  },
  medley: {
    name: "四季巡礼", english: "FOUR SEASONS", accent: "#ffd298", tags: "经典 · 四季轮转",
    hint: "每 500 米切换一种路况", stages: ["晨雾松林", "高寒冰川", "赤岩峡谷", "极夜山巅"],
    unlockBest: 0, unlockCoins: 0, salt: 0, // Preserve the classic ridge.
  },
  cavern: {
    name: "废弃矿洞", english: "LOST MINES", accent: "#e7b7ff", tags: "岩顶限高 · 碎障",
    hint: "矿灯下方岩顶低，收油压头贴坡", stages: ["矿坑洞口", "枕木深井", "荧光晶洞", "熔脉暗厅"],
    unlockBest: 600, unlockCoins: 400, salt: 0x70ff43bd,
  },
  fjord: {
    name: "风暴峡湾", english: "STORM FJORD", accent: "#8bd9fa", tags: "顺逆阵风 · 风向袋",
    hint: "看红色风向袋，借顺风飞越海崖", stages: ["雾港堤岸", "迎风峭壁", "狂风海崖", "雷暴灯塔"],
    unlockBest: 900, unlockCoins: 600, salt: 0x18a7c39e,
  },
  trestle: {
    name: "断裂索道", english: "BROKEN TRESTLE", accent: "#f5c387", tags: "承重栈桥 · 双路线",
    hint: "加速上桥或沿谷底通行，重车别在桥上久留", stages: ["林间索站", "悬空栈桥", "断梁峡谷", "云端铁索"],
    unlockBest: 1100, unlockCoins: 750, salt: 0xb1dc8547,
  },
  volcano: {
    name: "火山裂谷", english: "VOLCANIC RIFT", accent: "#ff8956", tags: "地热喷口 · 碎石落岩",
    hint: "借蒸汽喷柱起跳，避开红圈落石", stages: ["黑曜石坡", "硫磺裂隙", "炽岩熔谷", "火山口缘"],
    unlockBest: 1400, unlockCoins: 950, salt: 0xea317c95,
  },
  lunar: {
    name: "高空月面", english: "LUNAR HIGHLANDS", accent: "#a4e8ff", tags: "低重力 · 环形山陨坑",
    hint: "低重力下提早稳姿，收集晶柱补充氮气", stages: ["静海降落区", "环形山带", "钛灰峭脊", "地球升起"],
    unlockBest: Infinity, unlockMedals: 12, unlockCoins: 1200, salt: 0x608dc56f,
  },
};

export const TERRAIN_THEMES: Record<BiomeId, { span: number; segments: TerrainSegmentKind[] }> = {
  alpine: { span: 2.2, segments: ["rolling", "launch", "rolling", "whoops", "climb", "launch"] },
  glacier: { span: 2.8, segments: ["launch", "rolling", "climb", "launch", "whoops", "climb"] },
  canyon: { span: 3.3, segments: ["basin", "climb", "whoops", "basin", "launch", "climb"] },
  summit: { span: 3.6, segments: ["summitGap", "launch", "climb", "summitGap", "whoops", "launch"] },
  cavern: { span: 2.4, segments: ["rolling", "tunnel", "whoops", "climb", "launch", "tunnel"] },
  fjord: { span: 3.1, segments: ["rolling", "launch", "climb", "summitGap", "whoops", "launch"] },
  trestle: { span: 2.7, segments: ["rolling", "launch", "climb", "whoops"] },
  volcano: { span: 3, segments: ["basin", "launch", "climb", "whoops", "rolling", "launch"] },
  lunar: { span: 2.4, segments: ["crater", "launch", "rolling", "crater", "climb", "whoops"] },
};

/** The free route is either distance or medals; purchased ownership is stored separately. */
export function isMapEarned(id: MapId, best: number, medals: number): boolean {
  const map = MAPS[id];
  return map.unlockMedals === undefined ? best >= map.unlockBest : medals >= map.unlockMedals;
}

export function isMapId(value: unknown): value is MapId {
  return typeof value === "string" && Object.hasOwn(MAPS, value);
}

export function themeAtStage(map: MapId, stage: number): BiomeId {
  return map === "medley" ? SEASONS[stage % SEASONS.length]! : map;
}
