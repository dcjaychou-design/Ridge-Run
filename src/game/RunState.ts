import { createChaseState, resetChaseState, type ChaseState } from "../chase";
import { effectiveCameraWidth } from "../camera";
import {
  CARGO_CRATES,
  CURRENT_TERRAIN_VERSION,
  MAX_SAVE_INT,
  MAX_SPRINT_MS,
  SPRINT_DISTANCE,
  STAGE_LENGTH,
  VEHICLES,
} from "../constants";
import {
  dailyMapFor,
  dailySeedFor,
  dailyTerrainVersionFor,
  dailyVehicleFor,
  fairUpgrades,
  sprintSeedFor,
} from "../daily";
import { rivalColorAt, rivalTagAt } from "../ghost/GhostPack";
import {
  compactGhost,
  GhostPlayback,
  ghostTerrainVersion,
  type GhostPose,
} from "../ghost/GhostSystem";
import { countTrialMedals } from "../liveries";
import { createMutators, type RunMutators } from "../physics/mutators";
import { newPropState, type PropState } from "../physics/trackProps";
import { isMapEarned, MAP_ORDER, MAPS } from "../physics/maps";
import { nitroCapacity, recommendedParts } from "../physics/parts";
import { stageInfoAt } from "../physics/biomes";
import { getTrial, type TrialDefinition } from "../trials";
import { isWorkshopConfig, workshopMutators, type WorkshopConfig } from "../workshop";
import type {
  EquippedParts,
  FrameFxState,
  GameSave,
  GameState,
  GhostKind,
  GhostMode,
  GhostRecord,
  HudSnapshot,
  Item,
  JumpState,
  LiveryId,
  MapId,
  RunMode,
  TerrainVersion,
  UpgradeLevels,
  VehicleId,
} from "../types";

export interface RunConfig {
  mapId: MapId;
  seed: number;
  terrainVersion: TerrainVersion;
  vehicleId: VehicleId;
  upgrades: UpgradeLevels;
  parts: EquippedParts;
  livery: LiveryId;
  ghosts: GhostRecord[];
  ghostKind: GhostKind;
  recordMode: GhostMode;
  sprintDistance: number;
  dateKey?: string;
  modeLabel: string;
  trialId?: string;
  workshop?: WorkshopConfig;
  mutators: RunMutators;
}

export interface ActiveGhostEntry {
  record: GhostRecord;
  kind: GhostKind;
  color: string;
  tag: string;
  playback: GhostPlayback | null;
  pose: GhostPose | null;
  delta: number;
  overtaken: boolean;
}

export interface RunSession {
  fuel: number;
  runCoins: number;
  distance: number;
  runTime: number;
  emptyTimer: number;
  emptySlowTimer: number;
  emptyWarned: boolean;
  lowFuelWarned: boolean;
  rescueUsed: boolean;
  rescueCount: number;
  cageUsed: boolean;
  careerSettled: boolean;
  /** Applies to solo and rival events; survives switching menus until the next reset. */
  workshop: boolean;
  /** Snapshotted at run launch so returning home never settles a mutated/trial run as standard. */
  countCareerDistance: boolean;
  /** Deterministic fractional coin carry for non-integer coinMult pickups (e.g. 1.3x). */
  coinFraction: number;
  gliding: boolean;
  takeoffAnnounced: boolean;
  stuckTimer: number;
  tippedTimer: number;
  exhaustTimer: number;
  nitroExhaustTimer: number;
  nitroActive: boolean;
  thrusting: boolean;
  nextRockEcho: number;
  hasTouchedGround: boolean;
  chunkCursor: number;
  items: Item[];
  props: PropState;
  lastStageGlobal: number;
  runFlips: number;
  gatesPassed: number;
  crossedBridges: Set<number>;
  trialCrashed: boolean;
  mutators: RunMutators;
  chase: ChaseState;
  rogueliteCards: string[];
  rogueliteMilestone: number;
  rogueliteSeed: number;
  draftSlowTimer: number;
  draftPending: boolean;
  perfectLandings: number;
  wheelieSteps: number;
  coinsCollected: number;
  bestCombo: number;
  highestStunt: string;
  highestStuntScore: number;
  missionEarnings: number;
  cargoEarnings: number;
  missionSyncClock: number;
  runCustomTuned: boolean;
  activeGhosts: ActiveGhostEntry[];
  jump: JumpState;
  frameFx: FrameFxState;
}

export function createInitialJumpState(): JumpState {
  return {
    airborne: false,
    duration: 0,
    tier: 0,
    flash: 0,
    flashColor: "#f0b15e",
    landing: 0,
    landingTier: 0,
    calloutTime: 0,
    calloutTier: 0,
    calloutReward: 0,
    airRotation: 0,
    flipsCompleted: 0,
    wheelieTime: 0,
    wheelieTick: 0,
    perfectCombo: 0,
    nitroTime: 0,
    magnetTime: 0,
    stuntTitle: "",
    stuntSubtitle: "",
  };
}

export function resetJumpState(jump: JumpState): void {
  jump.airborne = false;
  jump.duration = 0;
  jump.tier = 0;
  jump.flash = 0;
  jump.flashColor = "#f0b15e";
  jump.landing = 0;
  jump.landingTier = 0;
  jump.calloutTime = 0;
  jump.calloutTier = 0;
  jump.calloutReward = 0;
  jump.airRotation = 0;
  jump.flipsCompleted = 0;
  jump.wheelieTime = 0;
  jump.wheelieTick = 0;
  jump.perfectCombo = 0;
  jump.nitroTime = 0;
  jump.magnetTime = 0;
  jump.stuntTitle = "";
  jump.stuntSubtitle = "";
}

export function createInitialFrameFx(): FrameFxState {
  return {
    mode: "off",
    airborne: false,
    tier: 0,
    color: "#f0b15e",
    pulse: 0,
  };
}

export function resetFrameFx(frameFx: FrameFxState): void {
  frameFx.mode = "off";
  frameFx.airborne = false;
  frameFx.tier = 0;
  frameFx.color = "#f0b15e";
  frameFx.pulse = 0;
}

export function createRunSession(fuelCapacity: number): RunSession {
  return {
    fuel: fuelCapacity,
    runCoins: 0,
    distance: 0,
    runTime: 0,
    emptyTimer: 0,
    emptySlowTimer: 0,
    emptyWarned: false,
    lowFuelWarned: false,
    rescueUsed: false,
    rescueCount: 0,
    cageUsed: false,
    careerSettled: false,
    workshop: false,
    countCareerDistance: true,
    coinFraction: 0,
    gliding: false,
    takeoffAnnounced: false,
    stuckTimer: 0,
    tippedTimer: 0,
    exhaustTimer: 0,
    nitroExhaustTimer: 0,
    nitroActive: false,
    thrusting: false,
    nextRockEcho: 0,
    hasTouchedGround: false,
    chunkCursor: 0,
    items: [],
    props: newPropState(),
    lastStageGlobal: 0,
    runFlips: 0,
    gatesPassed: 0,
    crossedBridges: new Set(),
    trialCrashed: false,
    mutators: createMutators(),
    chase: createChaseState(false),
    rogueliteCards: [],
    rogueliteMilestone: 0,
    rogueliteSeed: 1,
    draftSlowTimer: 0,
    draftPending: false,
    perfectLandings: 0,
    wheelieSteps: 0,
    coinsCollected: 0,
    bestCombo: 0,
    highestStunt: "",
    highestStuntScore: 0,
    missionEarnings: 0,
    cargoEarnings: 0,
    missionSyncClock: 0,
    runCustomTuned: false,
    activeGhosts: [],
    jump: createInitialJumpState(),
    frameFx: createInitialFrameFx(),
  };
}

export function resetRunSession(
  session: RunSession,
  fuelCapacity: number,
  customTuned: boolean,
  activeGhosts: ActiveGhostEntry[],
  config?: RunConfig,
): void {
  session.fuel = fuelCapacity;
  session.runCoins = 0;
  session.distance = 0;
  session.runTime = 0;
  session.emptyTimer = 0;
  session.emptySlowTimer = 0;
  session.emptyWarned = false;
  session.lowFuelWarned = false;
  session.rescueUsed = false;
  session.rescueCount = 0;
  session.cageUsed = false;
  session.careerSettled = false;
  session.workshop = config?.recordMode === "workshop";
  session.countCareerDistance = !session.workshop;
  session.coinFraction = 0;
  session.gliding = false;
  session.takeoffAnnounced = false;
  session.stuckTimer = 0;
  session.tippedTimer = 0;
  session.exhaustTimer = 0;
  session.nitroExhaustTimer = 0;
  session.nitroActive = false;
  session.thrusting = false;
  session.nextRockEcho = 0;
  session.hasTouchedGround = false;
  session.chunkCursor = 0;
  session.items = [];
  session.props = newPropState();
  session.lastStageGlobal = 0;
  session.runFlips = 0;
  session.gatesPassed = 0;
  session.crossedBridges.clear();
  session.trialCrashed = false;
  session.mutators = createMutators(config?.mutators);
  if (session.mutators.startingFuel !== null) {
    session.fuel = Math.min(fuelCapacity, session.mutators.startingFuel);
  }
  resetChaseState(session.chase, session.mutators.stormEnabled);
  session.rogueliteCards = [];
  session.rogueliteMilestone = 0;
  session.draftSlowTimer = 0;
  session.draftPending = false;
  session.perfectLandings = 0;
  session.wheelieSteps = 0;
  session.coinsCollected = 0;
  session.bestCombo = 0;
  session.highestStunt = "";
  session.highestStuntScore = 0;
  session.missionEarnings = 0;
  session.cargoEarnings = 0;
  session.missionSyncClock = 0;
  session.runCustomTuned = customTuned;
  session.activeGhosts = activeGhosts;
  resetJumpState(session.jump);
  if (config && session.mutators.infiniteNitro) {
    session.jump.nitroTime = nitroCapacity(config.parts.mod, session.mutators);
  }
  resetFrameFx(session.frameFx);
}

/** Settle the peak once, whether the player finished, restarted or returned home.
 * Mutated modes (roguelite) and borrowed trials do not inflate career totals or sprint counts. */
export function settleCareer(
  save: GameSave,
  session: RunSession,
  finishMs = 0,
  options: { countDistance?: boolean; countSprintFinish?: boolean } = {},
): boolean {
  if (session.careerSettled || session.workshop) return false;
  session.careerSettled = true;
  const countDistance = options.countDistance ?? session.countCareerDistance;
  if (!countDistance) return false;
  if (session.runCustomTuned || !Number.isFinite(session.distance) || session.distance < 1) return false;
  const finish =
    options.countSprintFinish !== false &&
    session.distance >= SPRINT_DISTANCE &&
    finishMs >= 100 &&
    finishMs <= MAX_SPRINT_MS;
  const metres = finish ? SPRINT_DISTANCE : Math.floor(session.distance);
  save.totalDistance = Math.min(MAX_SAVE_INT, save.totalDistance + metres);
  if (finish) save.sprintFinishes = Math.min(MAX_SAVE_INT, save.sprintFinishes + 1);
  return true;
}

/** Resolves track seed, vehicle spec, ghost roster, and label for a run mode. */
export function resolveRunConfig(
  save: GameSave,
  mode: RunMode,
  rivals?: readonly GhostRecord[],
  trial?: TrialDefinition | null,
  workshop?: WorkshopConfig,
): RunConfig {
  const rival = mode === "challenge" ? rivals?.[0] : undefined;
  if (mode === "workshop" || rival?.mode === "workshop") {
    const rules = rival ?? workshop;
    if (!isWorkshopConfig(rules)) throw new RangeError("Invalid workshop rules");
    const { mapId, vehicleId, seed, mutatorMask, workshopSprint } = rules;
    const ghosts = rival && rivals ? [...rivals] : [];
    const event = ghosts.length > 1 ? `${ghosts.length}人混战` : rival ? "战书" : "";
    return {
      mapId, vehicleId, seed,
      terrainVersion: CURRENT_TERRAIN_VERSION,
      upgrades: fairUpgrades(),
      parts: recommendedParts(mapId),
      livery: save.equippedLivery[vehicleId] ?? "factory",
      ghosts,
      ghostKind: rival ? "rival" : "pb",
      recordMode: "workshop",
      sprintDistance: workshopSprint ? SPRINT_DISTANCE : 0,
      modeLabel: `奇观工坊${event} · ${workshopSprint ? `${SPRINT_DISTANCE}m` : "无尽"} · ${MAPS[mapId].name}`,
      workshop: { mapId, vehicleId, seed, mutatorMask, workshopSprint },
      mutators: workshopMutators(mutatorMask),
    };
  }
  if (mode === "trial" && trial) {
    return {
      seed: trial.seed,
      mapId: trial.mapId,
      terrainVersion: CURRENT_TERRAIN_VERSION,
      vehicleId: trial.vehicleId,
      upgrades: { ...trial.upgrades },
      parts: { ...trial.parts },
      livery: save.equippedLivery[trial.vehicleId] ?? "factory",
      ghosts: [],
      ghostKind: "pb",
      recordMode: "standard",
      sprintDistance: trial.targetDistance,
      modeLabel: `驾照考核 ${trial.id} · ${trial.name}`,
      trialId: trial.id,
      mutators: createMutators(trial.mutators),
    };
  }
  if (mode === "roguelite") {
    const mapId = save.selectedMap;
    return {
      seed: 0,
      mapId,
      terrainVersion: CURRENT_TERRAIN_VERSION,
      vehicleId: save.selectedVehicle,
      upgrades: { ...save.upgrades[save.selectedVehicle] },
      parts: { ...save.equippedParts[save.selectedVehicle] },
      livery: save.equippedLivery[save.selectedVehicle] ?? "factory",
      ghosts: [],
      ghostKind: "pb",
      recordMode: "standard",
      sprintDistance: 0,
      modeLabel: `补给站远征 · ${MAPS[mapId].name}`,
      mutators: createMutators(),
    };
  }
  if (mode === "chase") {
    const mapId = save.selectedMap;
    return {
      seed: 0,
      mapId,
      terrainVersion: CURRENT_TERRAIN_VERSION,
      vehicleId: save.selectedVehicle,
      upgrades: { ...save.upgrades[save.selectedVehicle] },
      parts: { ...save.equippedParts[save.selectedVehicle] },
      livery: save.equippedLivery[save.selectedVehicle] ?? "factory",
      ghosts: [],
      ghostKind: "pb",
      recordMode: "chase",
      sprintDistance: 0,
      modeLabel: `暴风雪追击 · ${MAPS[mapId].name}`,
      mutators: createMutators({ stormEnabled: true }),
    };
  }
  if (mode === "daily") {
    const dateKey = save.dailyDate;
    const seed = dailySeedFor(dateKey);
    const vehicleId = dailyVehicleFor(seed, dateKey);
    const mapId = dailyMapFor(seed, dateKey);
    const config = VEHICLES[vehicleId];
    return {
      seed,
      mapId,
      terrainVersion: dailyTerrainVersionFor(dateKey),
      vehicleId,
      upgrades: fairUpgrades(),
      parts: recommendedParts(mapId),
      livery: save.equippedLivery[vehicleId] ?? "factory",
      ghosts: save.dailyGhost ? [save.dailyGhost] : [],
      ghostKind: "pb",
      recordMode: "daily",
      sprintDistance: 0,
      dateKey,
      modeLabel: `每日试炼 · ${MAPS[mapId].name} · #${config.number}`,
      mutators: createMutators(),
    };
  }
  if (mode === "sprint") {
    const dateKey = save.sprintDate || save.dailyDate;
    const seed = sprintSeedFor(dateKey);
    const vehicleId = dailyVehicleFor(seed, dateKey);
    const mapId = dailyMapFor(seed, dateKey);
    const config = VEHICLES[vehicleId];
    return {
      seed,
      mapId,
      terrainVersion: dailyTerrainVersionFor(dateKey),
      vehicleId,
      upgrades: fairUpgrades(),
      parts: recommendedParts(mapId),
      livery: save.equippedLivery[vehicleId] ?? "factory",
      ghosts: save.sprintGhost ? [save.sprintGhost] : [],
      ghostKind: "pb",
      recordMode: "sprint",
      sprintDistance: SPRINT_DISTANCE,
      dateKey,
      modeLabel: `800m冲刺 · ${MAPS[mapId].name} · #${config.number}`,
      mutators: createMutators(),
    };
  }
  if (mode === "challenge" && rivals && rivals.length > 0) {
    const primary = rivals[0]!;
    const sprint = primary.mode === "sprint";
    const daily = primary.mode === "daily";
    const fair = daily || sprint;
    const vehicleId = fair
      ? dailyVehicleFor(primary.seed, primary.dateKey)
      : save.selectedVehicle;
    const config = VEHICLES[vehicleId];
    const packSuffix = rivals.length > 1 ? ` · ${rivals.length}人混战` : "";
    const targetTag = sprint
      ? `${SPRINT_DISTANCE}m冲刺`
      : `${primary.distance}m`;
    return {
      seed: primary.seed,
      mapId: primary.mapId,
      terrainVersion: ghostTerrainVersion(primary),
      vehicleId,
      upgrades: fair ? fairUpgrades() : { ...save.upgrades[vehicleId] },
      parts: fair ? recommendedParts(primary.mapId) : { ...save.equippedParts[vehicleId] },
      livery: save.equippedLivery[vehicleId] ?? "factory",
      ghosts: [...rivals],
      ghostKind: "rival",
      recordMode: primary.mode,
      sprintDistance: sprint ? SPRINT_DISTANCE : 0,
      dateKey: fair ? primary.dateKey : undefined,
      modeLabel: `${primary.mode === "chase" ? "追击" : ""}战书${packSuffix} · ${MAPS[primary.mapId].name} · #${config.number} · ${fair ? "公平Lv.5" : "自备车辆"} ${targetTag}`,
      mutators: createMutators({ stormEnabled: primary.mode === "chase" }),
    };
  }
  const mapId = save.selectedMap;
  const ghost = save.mapGhosts[mapId];
  return {
    seed: 0,
    mapId,
    terrainVersion: CURRENT_TERRAIN_VERSION,
    vehicleId: save.selectedVehicle,
    upgrades: { ...save.upgrades[save.selectedVehicle] },
    parts: { ...save.equippedParts[save.selectedVehicle] },
    livery: save.equippedLivery[save.selectedVehicle] ?? "factory",
    ghosts: ghost?.mapId === mapId ? [ghost] : [],
    ghostKind: "pb",
    recordMode: "standard",
    sprintDistance: 0,
    modeLabel: "",
    mutators: createMutators(),
  };
}

/** Medal awards and standard PBs both unlock courses, preserving prior purchases. */
export function syncEarnedMaps(save: GameSave): void {
  const medals = countTrialMedals(save.trialMedals);
  save.unlockedMaps = MAP_ORDER.filter(id => save.unlockedMaps.includes(id) || isMapEarned(id, save.best, medals));
}

/** Standard and standard rival runs share only the launch map's board. */
export function settleMapBest(save: GameSave, mapId: MapId, distance: number, ghost: GhostRecord | null): boolean {
  if (!save.unlockedMaps.includes(mapId) || !Number.isFinite(distance)) return false;
  const metres = Math.floor(distance);
  if (metres <= (save.mapBests[mapId] ?? 0)) return false;
  save.mapBests[mapId] = metres;
  save.best = Math.max(save.best, metres);
  syncEarnedMaps(save);
  if (ghost && ghost.mode === "standard" && ghost.mapId === mapId && ghost.distance === metres && !ghost.targetOnly && ghost.frames.length >= 3) {
    save.mapGhosts[mapId] = compactGhost(ghost);
  } else delete save.mapGhosts[mapId];
  return true;
}

export function buildActiveGhosts(runConfig: RunConfig): ActiveGhostEntry[] {
  const total = runConfig.ghosts.length;
  return runConfig.ghosts.map((record, index) => {
    const isPb = runConfig.ghostKind === "pb";
    const hasFrames = !record.targetOnly && record.frames.length >= 3;
    const playback = hasFrames ? new GhostPlayback(record) : null;
    return {
      record,
      kind: runConfig.ghostKind,
      color: isPb ? "#89d8c8" : rivalColorAt(index),
      tag: isPb ? "PB" : rivalTagAt(index, total),
      playback: playback && playback.ready ? playback : null,
      pose: null,
      delta: 0,
      overtaken: false,
    };
  });
}

export function buildHudSnapshot(params: {
  session: RunSession;
  save: GameSave;
  runMode: RunMode;
  runConfig: RunConfig;
  fuelCapacity: number;
  speed: number;
  state: GameState;
  crashed: boolean;
  hopCooldown?: number;
  crates?: number;
  viewportWidth: number;
  cameraScale: number;
}): HudSnapshot {
  const { session, save, runMode, runConfig } = params;
  const stage = stageInfoAt(session.distance, runConfig.mapId);
  let trialObjective: string | undefined;
  if (runMode === "trial" && runConfig.trialId) {
    const trial = getTrial(runConfig.trialId);
    if (trial) {
      const parts: string[] = [];
      if (trial.objective === "fuel") parts.push(`余油 ${session.fuel.toFixed(1)}`);
      else if (trial.objective === "flips") parts.push(`空翻 ${session.runFlips}/${trial.medals.bronze}`);
      else if (trial.objective === "gates") parts.push(`穿环 ${session.gatesPassed}/${trial.medals.bronze}`);
      else if (trial.objective === "perfect") parts.push(`完美 ${session.perfectLandings}/${trial.medals.bronze}`);
      else if (trial.objective === "wheelie") parts.push(`单轮 ${(session.wheelieSteps / 120).toFixed(1)}s`);
      if (trial.minGates) parts.push(`环 ${session.gatesPassed}/${trial.minGates}`);
      if (trial.minBridges) parts.push(`栈桥 ${session.crossedBridges.size}/${trial.minBridges}`);
      if (trial.noCrash) parts.push("零翻车");
      if (parts.length > 0) trialObjective = parts.join(" · ");
    }
  } else if (runMode === "roguelite") {
    const nextDepot = STAGE_LENGTH - (Math.floor(session.distance) % STAGE_LENGTH);
    trialObjective = `词条 ×${session.rogueliteCards.length} · 距补给站 ${nextDepot}m`;
  } else if (runConfig.recordMode === "chase") {
    trialObjective = `风暴距车 ${Math.max(0, Math.round(session.chase.gap))}m`;
  } else if (runConfig.workshop) {
    trialObjective = session.mutators.oneDropFuel ? "1 滴油 · 完美落地续油" : "工坊 · 不计收益";
  }
  if (params.crates !== undefined) {
    const cargo = `补给箱 ${params.crates}/${CARGO_CRATES}`;
    trialObjective = trialObjective ? `${trialObjective} · ${cargo}` : cargo;
  }
  const best =
    runMode === "daily"
      ? save.dailyBest
      : runMode === "roguelite"
        ? save.mapRogueliteBests[runConfig.mapId] ?? 0
        : runConfig.recordMode === "chase"
          ? save.mapChaseBests[runConfig.mapId] ?? 0
          : runMode === "trial"
            ? runConfig.sprintDistance
            : save.mapBests[runConfig.mapId] ?? 0;
  return {
    distance: session.distance,
    best: runConfig.workshop ? 0 : best,
    coins: save.coins,
    runCoins: session.runCoins,
    fuel: session.fuel,
    fuelCapacity: params.fuelCapacity,
    speed: params.speed,
    playing: params.state === "playing",
    crashed: params.crashed,
    stageLabel: stage.stageLabel,
    stageName: stage.name,
    stageAccent: stage.accent,
    nitro: session.jump.nitroTime,
    infiniteNitro: session.mutators.infiniteNitro,
    nitroCapacity: nitroCapacity(runConfig.parts.mod, session.mutators),
    hopCooldown: runConfig.vehicleId === "hopper" ? params.hopCooldown ?? 0 : undefined,
    magnet: session.jump.magnetTime,
    combo: session.jump.perfectCombo,
    cameraWidth: effectiveCameraWidth(
      params.viewportWidth,
      params.cameraScale,
      save.cameraWidth,
    ),
    baseCameraWidth: save.cameraWidth,
    sprintTimeMs:
      runConfig.sprintDistance > 0 ? Math.round(session.runTime * 1000) : undefined,
    sprintTargetDistance:
      runConfig.sprintDistance > 0 ? runConfig.sprintDistance : undefined,
    trialObjective,
    stormGap: session.chase.active ? session.chase.gap : undefined,
    stormEngulf: session.chase.active ? session.chase.engulfTimer : undefined,
    rogueliteCards: runMode === "roguelite" ? session.rogueliteCards.length : undefined,
  };
}
