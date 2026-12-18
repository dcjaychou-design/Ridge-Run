import {
  BIOME_TRANSITION,
  ICE_GRIP,
  MUD_GRIP,
  STAGE_LENGTH,
  START_X,
  TERRAIN_SEGMENT_LENGTH,
  TIRE_PENALTY_OFFSET,
} from "../constants";
import type {
  BiomeId,
  BiomePalette,
  StageInfo,
  SurfacePatch,
  SurfaceState,
  UpdraftVent,
} from "../types";
import { clamp, lerp, mixHex, mulberry32, smoothstep, TAU } from "../utils";
import { getWorldSeed, heightAt, onWorldSeedChange, segmentKindAt } from "./terrain";

interface BiomeDefinition {
  id: BiomeId;
  name: string;
  english: string;
  hint: string;
  accent: string;
  palette: BiomePalette;
}

/* Screen-printed alpine sunrise. Warm lit planes sit against cool ink shadows. */
const ALPINE: BiomePalette = {
  skyTop: "#20466b",
  skyUpper: "#6194b4",
  skyMid: "#ffb792",
  skyLow: "#ff884d",
  skyHorizon: "#ffdf9d",
  skyBottom: "#c67c78",
  sunGlow: "#ff9944",
  sunCore: "#fffad9",
  sunEdge: "#ffe296",
  sunAlpha: 1,
  starAlpha: 0.06,
  cloudAlpha: 1,
  aurora: 0,
  birdAlpha: 1,
  farTop: "#b77c81",
  farBottom: "#ffb583",
  midTop: "#374d71",
  midBottom: "#df8f7b",
  nearTop: "#3e5066",
  nearBottom: "#152e41",
  crestColor: "#ffcc96",
  crestAlpha: 0.2,
  treeColor: "#0d2031",
  treeAlpha: 0.38,
  snowCap: 0,
  hazeColor: "#ffa372",
  hazeAlpha: 0.13,
  groundTop: "#68414a",
  groundUpper: "#372d3e",
  groundMid: "#182135",
  groundBottom: "#0a1423",
  rim: "#ffbf72",
  rimHalo: "#ff8051",
  rimSoft: "#ffedae",
  strataColor: "#e68c5b",
  detailColor: "#feba71",
  rockColor: "#473441",
  detailStyle: "pine",
  detailMix: { pine: 1, snow: 0, rock: 0, aurora: 0 },
  atmosphere: "mote",
  nightFactor: 0,
};

const GLACIER: BiomePalette = {
  skyTop: "#254e72",
  skyUpper: "#5484a2",
  skyMid: "#93bbc9",
  skyLow: "#bed9dc",
  skyHorizon: "#dcecec",
  skyBottom: "#7e9aa0",
  sunGlow: "#dff6ff",
  sunCore: "#ffffff",
  sunEdge: "#cfe9f2",
  sunAlpha: 0.72,
  starAlpha: 0.1,
  cloudAlpha: 0.75,
  aurora: 0,
  birdAlpha: 0.3,
  farTop: "#d7e8ec",
  farBottom: "#8eaeb6",
  midTop: "#9fc1c5",
  midBottom: "#5c818a",
  nearTop: "#557a82",
  nearBottom: "#1d3d47",
  crestColor: "#f4feff",
  crestAlpha: 0.3,
  treeColor: "#16323a",
  treeAlpha: 0.24,
  snowCap: 0.26,
  hazeColor: "#bcdde4",
  hazeAlpha: 0.12,
  groundTop: "#b8d5d8",
  groundUpper: "#8fb2b6",
  groundMid: "#5c7f86",
  groundBottom: "#2c4a53",
  rim: "#f2ffff",
  rimHalo: "#9fe0e6",
  rimSoft: "#ffffff",
  strataColor: "#bfe9ea",
  detailColor: "#eafcff",
  rockColor: "#5c818a",
  detailStyle: "snow",
  detailMix: { pine: 0, snow: 1, rock: 0, aurora: 0 },
  atmosphere: "snow",
  nightFactor: 0,
};

const CANYON: BiomePalette = {
  skyTop: "#1a0f18",
  skyUpper: "#3b1b24",
  skyMid: "#7b3030",
  skyLow: "#c05b3e",
  skyHorizon: "#f0a05c",
  skyBottom: "#8a4a37",
  sunGlow: "#ffc27a",
  sunCore: "#ffe9b8",
  sunEdge: "#e8753f",
  sunAlpha: 1.1,
  starAlpha: 0.06,
  cloudAlpha: 0.5,
  aurora: 0,
  birdAlpha: 0.15,
  farTop: "#d69a76",
  farBottom: "#96604f",
  midTop: "#a95f49",
  midBottom: "#6f3730",
  nearTop: "#5a2a25",
  nearBottom: "#251211",
  crestColor: "#ffc98f",
  crestAlpha: 0.24,
  treeColor: "#2a1512",
  treeAlpha: 0,
  snowCap: 0,
  hazeColor: "#ff9d62",
  hazeAlpha: 0.16,
  groundTop: "#a9523c",
  groundUpper: "#793727",
  groundMid: "#4c2119",
  groundBottom: "#2a110d",
  rim: "#ffb37a",
  rimHalo: "#eb633a",
  rimSoft: "#ffe1b8",
  strataColor: "#f2a063",
  detailColor: "#e8b06f",
  rockColor: "#5d2a1f",
  detailStyle: "rock",
  detailMix: { pine: 0, snow: 0, rock: 1, aurora: 0 },
  atmosphere: "sand",
  nightFactor: 0,
};

const SUMMIT: BiomePalette = {
  skyTop: "#030a18",
  skyUpper: "#071a2e",
  skyMid: "#0d2c3e",
  skyLow: "#123c46",
  skyHorizon: "#1d5354",
  skyBottom: "#08161a",
  sunGlow: "#a8f5e0",
  sunCore: "#d9fff4",
  sunEdge: "#4fd6bd",
  sunAlpha: 0.16,
  starAlpha: 1.15,
  cloudAlpha: 0.28,
  aurora: 1,
  birdAlpha: 0.1,
  farTop: "#203b4a",
  farBottom: "#122a35",
  midTop: "#16363c",
  midBottom: "#0a2429",
  nearTop: "#0c2526",
  nearBottom: "#041113",
  crestColor: "#9fe8da",
  crestAlpha: 0.25,
  treeColor: "#020d0e",
  treeAlpha: 0.5,
  snowCap: 0.06,
  hazeColor: "#3b8f88",
  hazeAlpha: 0.12,
  groundTop: "#163b3c",
  groundUpper: "#0c2a2a",
  groundMid: "#071c1e",
  groundBottom: "#020c0d",
  rim: "#7fe0ce",
  rimHalo: "#2fa99a",
  rimSoft: "#d8fff5",
  strataColor: "#6fb8a8",
  detailColor: "#a7e8da",
  rockColor: "#0b2224",
  detailStyle: "aurora",
  detailMix: { pine: 0, snow: 0, rock: 0, aurora: 1 },
  atmosphere: "night",
  nightFactor: 1,
};

const BIOMES: BiomeDefinition[] = [
  {
    id: "alpine",
    name: "晨雾松林",
    english: "MISTY PINES",
    hint: "路面稳定，找回爬坡节奏",
    accent: "#f0b15e",
    palette: ALPINE,
  },
  {
    id: "glacier",
    name: "高寒冰川",
    english: "GLACIER RIDGE",
    hint: "路面结冰，注意控油与轮胎抓地",
    accent: "#89d8c8",
    palette: GLACIER,
  },
  {
    id: "canyon",
    name: "赤岩峡谷",
    english: "RED CANYON",
    hint: "泥泞洼地，保持推力冲出陷车带",
    accent: "#e3784c",
    palette: CANYON,
  },
  {
    id: "summit",
    name: "极夜山巅",
    english: "NIGHT SUMMIT",
    hint: "夜色降临，开启大灯，借助上升气流",
    accent: "#9fe8da",
    palette: SUMMIT,
  },
];

/* ---------- palette blending ---------- */
export function blendPalettes(
  a: BiomePalette,
  b: BiomePalette,
  t: number,
): BiomePalette {
  return {
    skyTop: mixHex(a.skyTop, b.skyTop, t),
    skyUpper: mixHex(a.skyUpper, b.skyUpper, t),
    skyMid: mixHex(a.skyMid, b.skyMid, t),
    skyLow: mixHex(a.skyLow, b.skyLow, t),
    skyHorizon: mixHex(a.skyHorizon, b.skyHorizon, t),
    skyBottom: mixHex(a.skyBottom, b.skyBottom, t),
    sunGlow: mixHex(a.sunGlow, b.sunGlow, t),
    sunCore: mixHex(a.sunCore, b.sunCore, t),
    sunEdge: mixHex(a.sunEdge, b.sunEdge, t),
    sunAlpha: lerp(a.sunAlpha, b.sunAlpha, t),
    starAlpha: lerp(a.starAlpha, b.starAlpha, t),
    cloudAlpha: lerp(a.cloudAlpha, b.cloudAlpha, t),
    aurora: lerp(a.aurora, b.aurora, t),
    birdAlpha: lerp(a.birdAlpha, b.birdAlpha, t),
    farTop: mixHex(a.farTop, b.farTop, t),
    farBottom: mixHex(a.farBottom, b.farBottom, t),
    midTop: mixHex(a.midTop, b.midTop, t),
    midBottom: mixHex(a.midBottom, b.midBottom, t),
    nearTop: mixHex(a.nearTop, b.nearTop, t),
    nearBottom: mixHex(a.nearBottom, b.nearBottom, t),
    crestColor: mixHex(a.crestColor, b.crestColor, t),
    crestAlpha: lerp(a.crestAlpha, b.crestAlpha, t),
    treeColor: mixHex(a.treeColor, b.treeColor, t),
    treeAlpha: lerp(a.treeAlpha, b.treeAlpha, t),
    snowCap: lerp(a.snowCap, b.snowCap, t),
    hazeColor: mixHex(a.hazeColor, b.hazeColor, t),
    hazeAlpha: lerp(a.hazeAlpha, b.hazeAlpha, t),
    groundTop: mixHex(a.groundTop, b.groundTop, t),
    groundUpper: mixHex(a.groundUpper, b.groundUpper, t),
    groundMid: mixHex(a.groundMid, b.groundMid, t),
    groundBottom: mixHex(a.groundBottom, b.groundBottom, t),
    rim: mixHex(a.rim, b.rim, t),
    rimHalo: mixHex(a.rimHalo, b.rimHalo, t),
    rimSoft: mixHex(a.rimSoft, b.rimSoft, t),
    strataColor: mixHex(a.strataColor, b.strataColor, t),
    detailColor: mixHex(a.detailColor, b.detailColor, t),
    rockColor: mixHex(a.rockColor, b.rockColor, t),
    detailStyle: t < 0.5 ? a.detailStyle : b.detailStyle,
    detailMix: {
      pine: lerp(a.detailMix.pine, b.detailMix.pine, t),
      snow: lerp(a.detailMix.snow, b.detailMix.snow, t),
      rock: lerp(a.detailMix.rock, b.detailMix.rock, t),
      aurora: lerp(a.detailMix.aurora, b.detailMix.aurora, t),
    },
    atmosphere: t < 0.5 ? a.atmosphere : b.atmosphere,
    nightFactor: lerp(a.nightFactor, b.nightFactor, t),
  };
}

/* ---------- stage math ---------- */
const STAGE_COUNT = BIOMES.length;
const stageInfoCache = new Map<number, StageInfo>();
const transitionPaletteCache = new Map<number, BiomePalette>();

export function globalStageAt(distance: number): number {
  return Math.floor(Math.max(0, distance) / STAGE_LENGTH);
}

export function stageInfoAt(distance: number): StageInfo {
  const globalStage = globalStageAt(distance);
  const cached = stageInfoCache.get(globalStage);
  if (cached) return cached;
  const index = ((globalStage % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
  const def = BIOMES[index]!;
  const info: StageInfo = {
    id: def.id,
    index,
    cycle: Math.floor(globalStage / STAGE_COUNT),
    globalStage,
    stageLabel: `STAGE ${String(globalStage + 1).padStart(2, "0")}`,
    name: def.name,
    english: def.english,
    hint: def.hint,
    accent: def.accent,
  };
  if (stageInfoCache.size >= 256) stageInfoCache.clear();
  stageInfoCache.set(globalStage, info);
  return info;
}

function cachedBlend(fromIndex: number, toIndex: number, t: number): BiomePalette {
  const step = Math.round(clamp(t, 0, 1) * 256);
  if (step <= 0) return BIOMES[fromIndex]!.palette;
  if (step >= 256) return BIOMES[toIndex]!.palette;
  const key = (fromIndex << 12) | (toIndex << 9) | step;
  const cached = transitionPaletteCache.get(key);
  if (cached) return cached;
  const blended = blendPalettes(
    BIOMES[fromIndex]!.palette,
    BIOMES[toIndex]!.palette,
    step / 256,
  );
  transitionPaletteCache.set(key, blended);
  return blended;
}

/** Blended palette for the car's current distance. */
export function biomePaletteAt(distance: number): BiomePalette {
  const d = Math.max(0, distance);
  const globalStage = globalStageAt(d);
  const index = ((globalStage % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
  const within = d - globalStage * STAGE_LENGTH;
  const current = BIOMES[index]!.palette;

  // One continuous cross-fade spans 45 m either side of the boundary; at the
  // exact seam both adjacent stages evaluate to t = 0.5.
  if (globalStage > 0 && within < BIOME_TRANSITION) {
    const previousIndex =
      ((globalStage - 1) % STAGE_COUNT + STAGE_COUNT) % STAGE_COUNT;
    const t = smoothstep(
      0,
      BIOME_TRANSITION * 2,
      within + BIOME_TRANSITION,
    );
    return cachedBlend(previousIndex, index, t);
  }
  if (within > STAGE_LENGTH - BIOME_TRANSITION) {
    const nextIndex = (globalStage + 1) % STAGE_COUNT;
    const t = smoothstep(
      0,
      BIOME_TRANSITION * 2,
      within - (STAGE_LENGTH - BIOME_TRANSITION),
    );
    return cachedBlend(index, nextIndex, t);
  }
  return current;
}

/* ---------- deterministic stage profile ---------- */
interface StageProfile {
  patches: SurfacePatch[];
  vents: UpdraftVent[];
}

const profileCache = new Map<number, StageProfile>();

// Seed or terrain-version changes invalidate cached hazard layouts.
onWorldSeedChange(() => profileCache.clear());

/** Sample the ridge and return low points (visual valleys) for hazards. */
function valleyCenters(stage: number): number[] {
  const base = START_X + stage * STAGE_LENGTH;
  const samples = 26;
  const step = (STAGE_LENGTH - 40) / (samples - 1);
  const points: { x: number; h: number }[] = [];
  for (let i = 0; i < samples; i++) {
    const x = base + 20 + i * step;
    points.push({ x, h: heightAt(x) });
  }
  const candidates: { x: number; h: number }[] = [];
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const prev = points[i - 1]!;
    const next = points[i + 1]!;
    if (p.h >= prev.h && p.h >= next.h) candidates.push(p);
  }
  candidates.sort((a, b) => b.h - a.h);
  const chosen: number[] = [];
  for (const c of candidates) {
    if (chosen.every((x) => Math.abs(x - c.x) > 55)) chosen.push(c.x);
    if (chosen.length >= 3) break;
  }
  if (chosen.length < 2) chosen.push(base + 150, base + 340);
  return chosen;
}

function profileForStage(stage: number): StageProfile {
  const cached = profileCache.get(stage);
  if (cached) return cached;

  const local = ((stage % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
  const base = START_X + stage * STAGE_LENGTH;
  const profile: StageProfile = { patches: [], vents: [] };

  if (local === 1 || local === 2) {
    const ice = local === 1;
    const seed = getWorldSeed();
    const rng = mulberry32((((stage + 13) * 0x9e3779b1) ^ seed) >>> 0);
    const count = 4;
    const minLen = ice ? 22 : 18;
    const maxLen = ice ? 36 : 26;
    const valleys = ice ? [] : valleyCenters(stage);
    const preferred: number[] = [];
    if (!ice) {
      const firstSeg = Math.floor((base - START_X) / TERRAIN_SEGMENT_LENGTH);
      const lastSeg = Math.floor((base + STAGE_LENGTH - START_X) / TERRAIN_SEGMENT_LENGTH);
      for (let seg = firstSeg; seg <= lastSeg; seg++) {
        const center = START_X + (seg + 0.5) * TERRAIN_SEGMENT_LENGTH;
        if (center > base + 24 && center < base + STAGE_LENGTH - 24 && segmentKindAt(center) === "basin") {
          preferred.push(center);
        }
      }
      for (const v of valleys) {
        if (preferred.every((p) => Math.abs(p - v) > 42)) preferred.push(v);
      }
    }
    const slot = STAGE_LENGTH / count;

    for (let i = 0; i < count; i++) {
      const len = minLen + rng() * (maxLen - minLen);
      let start: number;
      if (!ice && preferred[i] !== undefined) {
        start = preferred[i]! - len * 0.5 + (rng() - 0.5) * 10;
      } else {
        start = base + 20 + i * slot + rng() * Math.max(8, slot - len - 36);
      }
      start = clamp(start, base + 18, base + STAGE_LENGTH - len - 18);
      if (profile.patches.every((p) => start > p.end + 8 || start + len < p.start - 8)) {
        profile.patches.push({
          kind: ice ? "ice" : "mud",
          start,
          end: start + len,
          stage,
        });
      }
    }
    profile.patches.sort((a, b) => a.start - b.start);
  }

  if (local === 3) {
    const seed = getWorldSeed();
    const rng = mulberry32((((stage + 29) * 0x85ebca6b) ^ seed) >>> 0);
    const valleys = valleyCenters(stage);
    const gapCenters: number[] = [];
    for (let x = base + 36; x < base + STAGE_LENGTH - 36; x += 56) {
      if (segmentKindAt(x) === "summitGap") gapCenters.push(x);
    }
    const anchors = gapCenters.length >= 3 ? gapCenters : [...gapCenters, ...valleys];
    for (let i = 0; i < 3; i++) {
      const center = anchors[i] ?? base + 110 + i * 140;
      if (profile.vents.every((v) => Math.abs(v.x - center) > 36)) {
        profile.vents.push({
          x: center,
          width: 10 + rng() * 4,
          phase: rng() * TAU,
        });
      }
    }
  }

  profileCache.set(stage, profile);
  return profile;
}

/** Surface patches visible between two world-X bounds. */
export function visiblePatches(x0: number, x1: number): SurfacePatch[] {
  const first = Math.max(0, Math.floor((x0 - START_X) / STAGE_LENGTH));
  const last = Math.max(0, Math.floor((x1 - START_X) / STAGE_LENGTH));
  const out: SurfacePatch[] = [];
  for (let stage = first; stage <= last; stage++) {
    for (const patch of profileForStage(stage).patches) {
      if (patch.end > x0 && patch.start < x1) out.push(patch);
    }
  }
  return out;
}

/** Updraft vents visible between two world-X bounds. */
export function visibleVents(x0: number, x1: number): UpdraftVent[] {
  const first = Math.max(0, Math.floor((x0 - START_X) / STAGE_LENGTH));
  const last = Math.max(0, Math.floor((x1 - START_X) / STAGE_LENGTH));
  const out: UpdraftVent[] = [];
  for (let stage = first; stage <= last; stage++) {
    for (const vent of profileForStage(stage).vents) {
      if (vent.x + vent.width > x0 && vent.x - vent.width < x1) out.push(vent);
    }
  }
  return out;
}

const GROUND_SURFACE: SurfaceState = {
  kind: "ground",
  grip: 1,
  rollingResistance: 0,
  dragMultiplier: 1,
};

/** Grip / drag at a world X, with tyre upgrades clawing back up to 45%. */
export function surfaceAt(x: number, gripFactor: number): SurfaceState {
  const d = x - START_X;
  if (d < 0) return GROUND_SURFACE;
  const stage = Math.floor(d / STAGE_LENGTH);
  const local = ((stage % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
  if (local !== 1 && local !== 2) return GROUND_SURFACE;

  for (const patch of profileForStage(stage).patches) {
    if (x < patch.start || x > patch.end) continue;
    const base = patch.kind === "ice" ? ICE_GRIP : MUD_GRIP;
    const offset =
      clamp((gripFactor - 1) / 0.63, 0, 1) * TIRE_PENALTY_OFFSET;
    return {
      kind: patch.kind,
      grip: base + (1 - base) * offset,
      rollingResistance: patch.kind === "ice" ? 0 : 460,
      dragMultiplier: patch.kind === "ice" ? 0.38 : 1.85,
    };
  }
  return GROUND_SURFACE;
}

/** 0–1 lift strength when the car is above a night-summit vent. */
export function updraftAt(x: number): number {
  const d = x - START_X;
  if (d < 0) return 0;
  const stage = Math.floor(d / STAGE_LENGTH);
  const local = ((stage % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
  if (local !== 3) return 0;
  for (const vent of profileForStage(stage).vents) {
    const half = vent.width * 0.5;
    const dist = Math.abs(x - vent.x);
    if (dist >= half) continue;
    const t = 1 - dist / half;
    return t * t * (3 - 2 * t);
  }
  return 0;
}
