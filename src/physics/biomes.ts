import {
  BIOME_TRANSITION,
  GRAVEL_DRAG_MULTIPLIER,
  GRAVEL_GRIP,
  GRAVEL_ROLLING_RESISTANCE,
  ICE_GRIP,
  MUD_GRIP,
  STAGE_LENGTH,
  START_X,
  TERRAIN_SEGMENT_LENGTH,
  TIRE_PENALTY_OFFSET,
} from "../constants";
import type {
  MapId,
  BiomePalette,
  StageInfo,
  SurfacePatch,
  SurfaceState,
  UpdraftVent,
} from "../types";
import { clamp, lerp, mixHex, mulberry32, smoothstep, TAU } from "../utils";
import { MAP_ORDER, MAPS, SEASONS, themeAtStage } from "./maps";
import { getLayoutSeed, getWorldMap, getWorldRules, heightAt, onWorldSeedChange, segmentKindAt } from "./terrain";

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

/** Grade the sky and lighting without changing the underlying terrain material. */
function grade(base: BiomePalette, light: BiomePalette, amount: number, overrides: Partial<BiomePalette>): BiomePalette {
  return {
    ...blendPalettes(base, light, amount),
    detailStyle: base.detailStyle, detailMix: base.detailMix, atmosphere: base.atmosphere,
    snowCap: base.snowCap, treeAlpha: base.treeAlpha, aurora: base.aurora,
    ...overrides,
  };
}

const MINE = grade(CANYON, SUMMIT, 0.8, {
  skyTop: "#0c0b17", skyUpper: "#161327", skyMid: "#292238", skyLow: "#413347",
  skyHorizon: "#81545b", sunAlpha: 0, cloudAlpha: 0, birdAlpha: 0, starAlpha: 0,
  rim: "#ecaf78", rimHalo: "#d97e54", rimSoft: "#ffe6be", nightFactor: 1,
});

const FJORD = grade(SUMMIT, GLACIER, 0.68, {
  skyTop: "#326478", skyHorizon: "#d8f4ee", sunAlpha: 0.32, hazeAlpha: 0.34,
  cloudAlpha: 1, treeAlpha: 0.14, aurora: 0, nightFactor: 0,
  groundTop: "#4c7180", groundUpper: "#304956", rim: "#abf2ee", rimHalo: "#56bbc8",
});

const TRESTLE = grade(ALPINE, GLACIER, 0.35, {
  skyTop: "#316968", skyHorizon: "#fff1b4", treeColor: "#122f2c", treeAlpha: 0.78,
  midTop: "#51796b", nearTop: "#28574d", nearBottom: "#112e2c", hazeColor: "#f6dc99",
  groundTop: "#795237", groundUpper: "#483a32", rim: "#ffcf7d", rimHalo: "#da8245",
});

const VOLCANO = grade(CANYON, SUMMIT, 0.5, {
  skyTop: "#24182f", skyUpper: "#47223c", skyMid: "#9e3940", skyLow: "#e95a34", skyHorizon: "#ffb450",
  sunGlow: "#ff5521", sunCore: "#ffe8af", sunAlpha: 0.74, starAlpha: 0.09, birdAlpha: 0,
  farTop: "#bf5152", farBottom: "#ec723b", midTop: "#723144", nearTop: "#362539", nearBottom: "#211829",
  groundTop: "#5b3341", groundUpper: "#382334", groundMid: "#1f182b", groundBottom: "#110f1d",
  hazeColor: "#ff6933", rim: "#ff9450", rimHalo: "#fc3f1a", rimSoft: "#ffe8a9",
  rockColor: "#241b2d", strataColor: "#fe653d", detailColor: "#ffa142",
});

// A star field above bare basalt; grading between these four moods can't introduce clouds or pines.
const LUNAR = grade(CANYON, SUMMIT, 0.9, {
  skyTop: "#04081d", skyUpper: "#0a1132", skyMid: "#192557", skyLow: "#374583", skyHorizon: "#788bca",
  skyBottom: "#202546", sunGlow: "#a8bcff", sunCore: "#f7feff", sunEdge: "#dceaff", sunAlpha: 0.5,
  starAlpha: 1.65, cloudAlpha: 0, birdAlpha: 0, atmosphere: "night", nightFactor: 1,
  farTop: "#808abd", farBottom: "#515b8f", midTop: "#525d88", midBottom: "#292f55",
  nearTop: "#353b61", nearBottom: "#171c3e", crestColor: "#dbe4ff", hazeAlpha: 0.03, hazeColor: "#789aff",
  groundTop: "#8589ab", groundUpper: "#565879", groundMid: "#323654", groundBottom: "#161832",
  rim: "#bfeaff", rimHalo: "#828eff", rimSoft: "#f6fcff", strataColor: "#adafd8",
  detailColor: "#ccd8ef", rockColor: "#454667",
});

const PALETTES: Record<MapId, readonly [BiomePalette, BiomePalette, BiomePalette, BiomePalette]> = {
  medley: [ALPINE, GLACIER, CANYON, SUMMIT],
  alpine: [
    ALPINE,
    grade(ALPINE, GLACIER, 0.44, { skyTop: "#20648d", sunCore: "#fffade", treeColor: "#184139", hazeColor: "#ffe3a2" }),
    grade(ALPINE, CANYON, 0.58, { skyHorizon: "#ffd277", sunGlow: "#ff852b", treeAlpha: 0.52 }),
    grade(ALPINE, SUMMIT, 0.86, { skyTop: "#101733", starAlpha: 1.2, sunAlpha: 0.18, treeAlpha: 0.68 }),
  ],
  glacier: [
    GLACIER,
    grade(GLACIER, SUMMIT, 0.32, { skyTop: "#173e94", skyHorizon: "#65dcff", rim: "#86ecff", snowCap: 0.36 }),
    grade(GLACIER, ALPINE, 0.13, { skyTop: "#687990", skyUpper: "#8da4bd", cloudAlpha: 1, hazeAlpha: 0.32, sunAlpha: 0.22, snowCap: 0.54 }),
    grade(GLACIER, SUMMIT, 0.8, { skyTop: "#061439", skyHorizon: "#528cbd", aurora: 0.92, rim: "#c0faff" }),
  ],
  canyon: [
    CANYON,
    grade(CANYON, ALPINE, 0.55, { skyTop: "#783e36", skyHorizon: "#ffda83", sunGlow: "#ffb83e" }),
    grade(CANYON, ALPINE, 0.23, { skyTop: "#763326", skyMid: "#d57a35", hazeAlpha: 0.38, sunAlpha: 0.46 }),
    grade(CANYON, SUMMIT, 0.56, { skyTop: "#210f28", skyLow: "#8a2635", skyHorizon: "#ce4836", sunCore: "#ff795d", sunAlpha: 0.93 }),
  ],
  summit: [
    grade(SUMMIT, GLACIER, 0.22, { skyTop: "#0a1642", skyHorizon: "#415883", aurora: 0.18, nightFactor: 1 }),
    grade(SUMMIT, GLACIER, 0.06, { skyTop: "#020715", skyHorizon: "#21417a", aurora: 0.35, starAlpha: 1.4, nightFactor: 1 }),
    SUMMIT,
    grade(SUMMIT, CANYON, 0.19, { skyTop: "#220e42", skyMid: "#382565", skyHorizon: "#74488c", rim: "#f0adff", nightFactor: 1 }),
  ],
  cavern: [
    MINE,
    grade(MINE, SUMMIT, 0.25, { skyTop: "#040811", skyHorizon: "#382f36", sunAlpha: 0, rim: "#da9552" }),
    grade(MINE, SUMMIT, 0.5, { skyTop: "#0e0a29", skyHorizon: "#313977", rim: "#83f7ef", rimHalo: "#8057e8", sunAlpha: 0 }),
    grade(MINE, CANYON, 0.42, { skyTop: "#240d19", skyHorizon: "#921f28", rim: "#ff9258", rimHalo: "#fa4521", sunAlpha: 0, nightFactor: 1 }),
  ],
  fjord: [
    FJORD,
    grade(FJORD, GLACIER, 0.24, { skyTop: "#254968", skyHorizon: "#a3e8ed", hazeAlpha: 0.17, treeAlpha: 0.06 }),
    grade(FJORD, SUMMIT, 0.48, { skyTop: "#12293e", skyMid: "#455e79", cloudAlpha: 1, birdAlpha: 0, treeAlpha: 0 }),
    grade(FJORD, SUMMIT, 0.82, { skyTop: "#110f2d", skyHorizon: "#b399d0", sunCore: "#ffdc89", rim: "#c5deff", cloudAlpha: 1, starAlpha: 0.05 }),
  ],
  trestle: [
    TRESTLE,
    grade(TRESTLE, ALPINE, 0.38, { skyTop: "#38658c", skyHorizon: "#ffcd85", treeAlpha: 0.52, hazeAlpha: 0.24 }),
    grade(TRESTLE, CANYON, 0.69, { skyTop: "#643540", skyHorizon: "#f8b570", treeAlpha: 0.22, rim: "#ffbb72" }),
    grade(TRESTLE, GLACIER, 0.64, { skyTop: "#4b5892", skyHorizon: "#ffecca", hazeAlpha: 0.39, treeAlpha: 0.12, snowCap: 0.33 }),
  ],
  volcano: [
    VOLCANO,
    { ...VOLCANO, skyTop: "#45303d", skyMid: "#be813c", skyHorizon: "#fff798", hazeColor: "#ffe86a", hazeAlpha: 0.32, rim: "#ffdf68" },
    { ...VOLCANO, skyTop: "#350e2a", skyMid: "#a62036", skyHorizon: "#ff6836", groundTop: "#84302b", rim: "#ff6536", rimHalo: "#ff190e" },
    { ...VOLCANO, skyTop: "#120b28", skyMid: "#572144", skyHorizon: "#ffd58c", starAlpha: 0.75, sunAlpha: 0.15, nightFactor: 1 },
  ],
  lunar: [
    LUNAR,
    { ...LUNAR, skyTop: "#100c2e", skyMid: "#332264", skyHorizon: "#cf98ff", rim: "#e1cfff", sunAlpha: 0.22 },
    { ...LUNAR, skyTop: "#020715", skyMid: "#161e36", skyHorizon: "#868ca1", groundTop: "#9396a9", rim: "#e9eeff", sunAlpha: 0.05 },
    { ...LUNAR, skyTop: "#071733", skyMid: "#184775", skyHorizon: "#7adce8", rim: "#95f6ff", sunCore: "#acefff", sunGlow: "#58a8ff", sunAlpha: 1 },
  ],
};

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
const STAGE_COUNT = SEASONS.length;
const stageInfoCache = new Map<number, StageInfo>();
const transitionPaletteCache = new Map<number, BiomePalette>();

export function globalStageAt(distance: number): number {
  return Math.floor(Math.max(0, distance) / STAGE_LENGTH);
}

export function stageInfoAt(distance: number, mapId = getWorldMap()): StageInfo {
  const globalStage = globalStageAt(distance);
  const key = globalStage * MAP_ORDER.length + MAP_ORDER.indexOf(mapId);
  const cached = stageInfoCache.get(key);
  if (cached) return cached;
  const index = ((globalStage % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
  const id = themeAtStage(mapId, index);
  const def = MAPS[id];
  const info: StageInfo = {
    id,
    index,
    cycle: Math.floor(globalStage / STAGE_COUNT),
    globalStage,
    stageLabel: `STAGE ${String(globalStage + 1).padStart(2, "0")}`,
    name: MAPS[mapId].stages[index]!,
    english: def.english,
    hint: def.hint,
    accent: def.accent,
  };
  if (stageInfoCache.size >= 256) stageInfoCache.clear();
  stageInfoCache.set(key, info);
  return info;
}

function cachedBlend(mapId: MapId, fromIndex: number, toIndex: number, t: number): BiomePalette {
  const step = Math.round(clamp(t, 0, 1) * 256);
  if (step <= 0) return PALETTES[mapId][fromIndex]!;
  if (step >= 256) return PALETTES[mapId][toIndex]!;
  const key = (MAP_ORDER.indexOf(mapId) << 16) | (fromIndex << 12) | (toIndex << 9) | step;
  const cached = transitionPaletteCache.get(key);
  if (cached) return cached;
  const blended = blendPalettes(
    PALETTES[mapId][fromIndex]!,
    PALETTES[mapId][toIndex]!,
    step / 256,
  );
  transitionPaletteCache.set(key, blended);
  return blended;
}

/** Blended palette for the car's current distance. */
export function biomePaletteAt(distance: number, mapId = getWorldMap()): BiomePalette {
  const d = Math.max(0, distance);
  const globalStage = globalStageAt(d);
  const index = ((globalStage % STAGE_COUNT) + STAGE_COUNT) % STAGE_COUNT;
  const within = d - globalStage * STAGE_LENGTH;
  const current = PALETTES[mapId][index]!;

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
    return cachedBlend(mapId, previousIndex, index, t);
  }
  if (within > STAGE_LENGTH - BIOME_TRANSITION) {
    const nextIndex = (globalStage + 1) % STAGE_COUNT;
    const t = smoothstep(
      0,
      BIOME_TRANSITION * 2,
      within - (STAGE_LENGTH - BIOME_TRANSITION),
    );
    return cachedBlend(mapId, index, nextIndex, t);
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

  const theme = themeAtStage(getWorldMap(), stage);
  const base = START_X + stage * STAGE_LENGTH;
  const profile: StageProfile = { patches: [], vents: [] };

  if (theme === "volcano") {
    // Each hundred-metre interval retains a clear approach and exit at its marker.
    const rng = mulberry32(getLayoutSeed() ^ Math.imul(stage + 1, 0xe31a7643));
    for (let x = base; x < base + STAGE_LENGTH; x += 100) {
      const start = x + 22 + rng() * 32;
      profile.patches.push({ kind: "gravel", start, end: start + 18 + rng() * 12, stage });
    }
  }

  if (theme === "glacier" || theme === "canyon") {
    const ice = theme === "glacier";
    const seed = getLayoutSeed();
    const rng = mulberry32((((stage + 13) * 0x9e3779b1) ^ seed) >>> 0);
    const classic = getWorldMap() === "medley";
    const count = classic ? 4 : 5;
    const minLen = classic ? (ice ? 22 : 18) : (ice ? 44 : 22);
    const maxLen = classic ? (ice ? 36 : 26) : (ice ? 62 : 32);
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

  if (theme === "summit") {
    const seed = getLayoutSeed();
    const rng = mulberry32((((stage + 29) * 0x85ebca6b) ^ seed) >>> 0);
    const valleys = valleyCenters(stage);
    const gapCenters: number[] = [];
    const first = Math.floor((base - START_X) / TERRAIN_SEGMENT_LENGTH);
    for (let x = START_X + (first + 0.5) * TERRAIN_SEGMENT_LENGTH; x < base + STAGE_LENGTH - 18; x += TERRAIN_SEGMENT_LENGTH) {
      if (x < base + 18) continue;
      if (segmentKindAt(x) === "summitGap") gapCenters.push(x);
    }
    const count = getWorldMap() === "medley" ? 3 : 5;
    const fallback = Array.from({ length: count }, (_, i) => base + (i + 0.5) * STAGE_LENGTH / count);
    for (const center of [...gapCenters, ...valleys, ...fallback]) {
      if (profile.vents.length === count) break;
      if (profile.vents.every((v) => Math.abs(v.x - center) > 36)) {
        profile.vents.push({
          x: center,
          width: 10 + rng() * 4,
          phase: rng() * TAU,
        });
      }
    }
  }

  if (profileCache.size >= 64) profileCache.clear();
  profileCache.set(stage, profile);
  return profile;
}

/** Surface patches visible between two world-X bounds. */
export function visiblePatches(x0: number, x1: number): SurfacePatch[] {
  if (getWorldRules().allIce) {
    // Keep the frost pattern anchored in world space as the camera moves.
    return [{ kind: "ice", start: Math.floor(x0) - 1, end: Math.ceil(x1) + 1, stage: 0 }];
  }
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

export const GROUND_SURFACE: SurfaceState = {
  kind: "ground",
  grip: 1,
  rollingResistance: 0,
  dragMultiplier: 1,
};

/** Grip / drag at a world X, with tyre upgrades clawing back up to 55%. */
export function surfaceAt(x: number, gripFactor: number, allIce = getWorldRules().allIce): SurfaceState {
  if (allIce) {
    const offset = clamp((gripFactor - 1) / 0.9, 0, 1) * TIRE_PENALTY_OFFSET;
    return { kind: "ice", grip: ICE_GRIP + (1 - ICE_GRIP) * offset, rollingResistance: 0, dragMultiplier: 0.38 };
  }
  const d = x - START_X;
  if (d < 0) return GROUND_SURFACE;
  const stage = Math.floor(d / STAGE_LENGTH);
  const theme = themeAtStage(getWorldMap(), stage);
  if (theme !== "glacier" && theme !== "canyon" && theme !== "volcano") return GROUND_SURFACE;

  for (const patch of profileForStage(stage).patches) {
    if (x < patch.start || x > patch.end) continue;
    const gravel = patch.kind === "gravel";
    const base = gravel ? GRAVEL_GRIP : patch.kind === "ice" ? ICE_GRIP : MUD_GRIP;
    const offset =
      clamp((gripFactor - 1) / 0.9, 0, 1) * TIRE_PENALTY_OFFSET;
    return {
      kind: patch.kind,
      grip: base + (1 - base) * offset,
      rollingResistance: gravel ? GRAVEL_ROLLING_RESISTANCE : patch.kind === "ice" ? 0 : 460,
      dragMultiplier: gravel ? GRAVEL_DRAG_MULTIPLIER : patch.kind === "ice" ? 0.38 : 1.85,
    };
  }
  return GROUND_SURFACE;
}

/** 0–1 lift strength when the car is above a night-summit vent. */
export function updraftAt(x: number): number {
  const d = x - START_X;
  if (d < 0) return 0;
  const stage = Math.floor(d / STAGE_LENGTH);
  const theme = themeAtStage(getWorldMap(), stage);
  if (theme !== "summit") return 0;
  for (const vent of profileForStage(stage).vents) {
    const half = vent.width * 0.5;
    const dist = Math.abs(x - vent.x);
    if (dist >= half) continue;
    const t = 1 - dist / half;
    return t * t * (3 - 2 * t);
  }
  return 0;
}
