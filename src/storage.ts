import {
  CURRENT_RULESET,
  DEFAULT_CAMERA_WIDTH,
  LEGACY_BACKUP_KEY,
  LEGACY_SAVE_KEY,
  MAX_CAMERA_WIDTH,
  MAX_SAVE_INT,
  MAX_SPRINT_MS,
  MAX_UPGRADE_LEVEL,
  MIN_CAMERA_WIDTH,
  MISSION_SLOTS,
  RULESET_BACKUP_KEY,
  SAVE_BACKUP_KEY,
  SAVE_KEY,
  SPRINT_DISTANCE,
  VEHICLES,
  VEHICLE_ORDER,
} from "./constants";
import { DAILY_ROSTER_ERAS, dailyMapFor, dailySeedFor, dailyVehicleFor, isDateKey, sprintSeedFor, type DailyRosterEra } from "./daily";
import { LIVERY_ORDER, countTrialMedals, isLiveryId, isMedalTier, syncUnlockedLiveries } from "./liveries";
import { FACTORY_PARTS, isPartId, isTire } from "./physics/parts";
import { DEFAULT_MAP, MAP_ORDER, isMapEarned, isMapId } from "./physics/maps";
import { compactGhost, sanitizeGhostRecord } from "./ghost/GhostSystem";
import {
  defaultMissions,
  rollMissions,
} from "./missions";
import { isRenderQualitySetting } from "./render/RenderQuality";
import type {
  GameSave,
  MissionKind,
  MissionState,
  UpgradeKey,
  UpgradeLevels,
  VehicleId,
} from "./types";
import { clamp, mulberry32 } from "./utils";

export interface SaveReport {
  corruptRecovered: boolean;
  backupSaved: boolean;
  recordsReset: boolean;
  repairedFields: string[];
  storageReadBlocked: boolean;
  preserveRawPrimary: boolean;
  writeFailed: boolean;
  writeConflict: boolean;
}

export type StorageErrorKind = "write-failed" | "write-conflict";
export type StorageErrorListener = (kind: StorageErrorKind) => void;

const UPGRADE_KEYS: UpgradeKey[] = ["engine", "suspension", "tires", "fuel"];

export function defaultUpgradeLevels(): UpgradeLevels {
  return { engine: 1, suspension: 1, tires: 1, fuel: 1 };
}

export function defaultSave(): GameSave {
  return {
    best: 0,
    coins: 0,
    muted: false,
    cameraWidth: DEFAULT_CAMERA_WIDTH,
    graphicsQuality: "auto",
    selectedVehicle: "rally",
    unlockedVehicles: ["rally"],
    upgrades: Object.fromEntries(VEHICLE_ORDER.map(id => [id, defaultUpgradeLevels()])) as GameSave["upgrades"],
    unlockedParts: [FACTORY_PARTS.tire, FACTORY_PARTS.mod],
    equippedParts: Object.fromEntries(VEHICLE_ORDER.map(id => [id, { ...FACTORY_PARTS }])) as GameSave["equippedParts"],
    unlockedLiveries: Object.fromEntries(VEHICLE_ORDER.map(id => [id, ["factory"]])) as GameSave["unlockedLiveries"],
    equippedLivery: Object.fromEntries(VEHICLE_ORDER.map(id => [id, "factory"])) as GameSave["equippedLivery"],
    trialMedals: {},
    totalDistance: 0,
    sprintFinishes: 0,
    selectedMap: DEFAULT_MAP,
    unlockedMaps: MAP_ORDER.filter(id => isMapEarned(id, 0, 0)),
    mapBests: {},
    mapGhosts: {},
    mapSprintBests: {},
    mapRogueliteBests: {},
    mapChaseBests: {},
    autoNitroAssist: false,
    rosterEra: DAILY_ROSTER_ERAS.at(-1)!.effectiveFrom,
    dailyDate: "",
    dailyBest: 0,
    dailyFirstClaimed: false,
    dailyGhost: null,
    sprintDate: "",
    sprintBestMs: 0,
    sprintFirstClaimed: false,
    sprintGhost: null,
    missions: defaultMissions(),
    completedMissions: 0,
    lastSeenNoticeId: "",
    ruleset: CURRENT_RULESET,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeNonNegInt(
  value: unknown,
  field: string,
  repaired: string[],
  max = MAX_SAVE_INT,
): number {
  if (value === undefined) return 0;
  const parsed = parseFiniteNumber(value);
  if (parsed === null || parsed < 0 || parsed > max) {
    repaired.push(field);
    if (parsed !== null && parsed > max) return max;
    return 0;
  }
  return Math.floor(parsed);
}

function isVehicleId(value: unknown): value is VehicleId {
  return typeof value === "string" && VEHICLE_ORDER.includes(value as VehicleId);
}

function normalizeLevel(
  value: unknown,
  field: string,
  repaired: string[],
): number {
  if (value === undefined) return 1;
  const parsed = parseFiniteNumber(value);
  if (parsed === null || parsed < 1 || parsed > MAX_UPGRADE_LEVEL) {
    repaired.push(field);
    if (parsed !== null) {
      return clamp(Math.floor(parsed), 1, MAX_UPGRADE_LEVEL);
    }
    return 1;
  }
  return Math.floor(parsed);
}

function normalizeUpgrades(
  value: unknown,
  vehicleId: VehicleId,
  repaired: string[],
): UpgradeLevels {
  if (value !== undefined && !isPlainObject(value)) {
    repaired.push(`upgrades.${vehicleId}`);
  }
  const source = isPlainObject(value) ? value : {};
  const levels = defaultUpgradeLevels();
  for (const key of UPGRADE_KEYS) {
    levels[key] = normalizeLevel(source[key], `upgrades.${vehicleId}.${key}`, repaired);
  }
  return levels;
}

const MISSION_KINDS: MissionKind[] = [
  "distance",
  "flips",
  "perfect",
  "coins",
  "wheelie",
  "stage",
];

function normalizeMission(value: unknown): MissionState | null {
  if (!isPlainObject(value)) return null;
  const source = value;
  const kind = MISSION_KINDS.includes(source.kind as MissionKind)
    ? (source.kind as MissionKind)
    : null;
  if (!kind) return null;
  const rawTarget = parseFiniteNumber(source.target);
  const rawReward = parseFiniteNumber(source.reward);
  if (rawTarget === null || rawReward === null) return null;
  // Wheelie contracts are timed in tenths of a second; keep legacy targets
  // such as 3 s and 4 s as authored instead of rewriting them during hydrate.
  const target = kind === "wheelie" ? rawTarget : Math.floor(rawTarget);
  const reward = Math.floor(rawReward);
  if (target < 1 || target > 100000) return null;
  if (reward < 0 || reward > 10000) return null;
  const done = source.done === true;
  const rawProgress = parseFiniteNumber(source.progress);
  const progress = done
    ? target
    : rawProgress !== null
      ? clamp(rawProgress, 0, target)
      : 0;
  return {
    id:
      typeof source.id === "string" && source.id
        ? source.id
        : `${kind}-${target}`,
    kind,
    target,
    reward,
    progress,
    done,
  };
}

function normalizeMissions(
  value: unknown,
  completed: number,
  repaired: string[],
): MissionState[] {
  if (value !== undefined && !Array.isArray(value)) {
    repaired.push("missions");
  }
  const source = Array.isArray(value) ? value : [];
  const out: MissionState[] = [];
  const used: MissionKind[] = [];
  for (const raw of source) {
    if (out.length >= MISSION_SLOTS) break;
    const mission = normalizeMission(raw);
    if (!mission || used.includes(mission.kind)) {
      repaired.push("missions");
      continue;
    }
    used.push(mission.kind);
    out.push(mission);
  }
  if (out.length < MISSION_SLOTS) {
    if (value !== undefined && source.length < MISSION_SLOTS) {
      repaired.push("missions");
    }
    out.push(
      ...rollMissions(
        completed,
        used,
        mulberry32(0x51ce + completed),
        MISSION_SLOTS - out.length,
      ),
    );
  }
  return out;
}

function readRuleset(source: Record<string, unknown>): number {
  const value = source.ruleset;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

function parseSaveObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function normalizeMaps(save: GameSave, source: Record<string, unknown>, repaired: string[]): void {
  const owned = new Set(save.unlockedMaps);
  if (Array.isArray(source.unlockedMaps)) {
    for (const id of source.unlockedMaps) {
      if (isMapId(id)) owned.add(id);
      else repaired.push("unlockedMaps");
    }
  } else if (source.unlockedMaps !== undefined) repaired.push("unlockedMaps");

  for (const field of ["mapBests", "mapSprintBests", "mapRogueliteBests", "mapChaseBests"] as const) {
    const raw = source[field];
    if (raw === undefined) continue;
    if (!isPlainObject(raw)) { repaired.push(field); continue; }
    for (const [id, value] of Object.entries(raw)) {
      const key = `${field}.${id}`;
      if (!isMapId(id)) { repaired.push(key); continue; }
      const sprint = field === "mapSprintBests";
      const n = normalizeNonNegInt(value, key, repaired, sprint ? MAX_SPRINT_MS : MAX_SAVE_INT);
      if (sprint && n > 0 && n < 100) repaired.push(key);
      else if (n > 0) save[field][id] = n;
    }
  }
  save.best = Math.max(0, ...Object.values(save.mapBests));
  const medals = countTrialMedals(save.trialMedals);
  save.unlockedMaps = MAP_ORDER.filter(id => owned.has(id) || isMapEarned(id, save.best, medals));
  if (isMapId(source.selectedMap) && save.unlockedMaps.includes(source.selectedMap)) {
    save.selectedMap = source.selectedMap;
  } else if (source.selectedMap !== undefined) repaired.push("selectedMap");

  if (typeof source.autoNitroAssist === "boolean") save.autoNitroAssist = source.autoNitroAssist;
  else if (source.autoNitroAssist !== undefined) repaired.push("autoNitroAssist");

  if (source.boostPos !== undefined) {
    if (isPlainObject(source.boostPos)) {
      const inset = parseFiniteNumber(source.boostPos.inset);
      const lift = parseFiniteNumber(source.boostPos.lift);
      if (inset !== null && lift !== null && inset >= 0 && inset <= 240 && lift >= 16 && lift <= 240) {
        save.boostPos = { inset: Math.round(inset), lift: Math.round(lift) };
      } else {
        repaired.push("boostPos");
      }
    } else {
      repaired.push("boostPos");
    }
  }

  if (isPlainObject(source.mapGhosts)) {
    for (const [id, raw] of Object.entries(source.mapGhosts)) {
      const ghost = isMapId(id) ? sanitizeGhostRecord(raw) : null;
      if (!ghost || ghost.mapId !== id || ghost.mode !== "standard" || ghost.distance !== save.mapBests[ghost.mapId]) {
        repaired.push(`mapGhosts.${id}`);
        continue;
      }
      save.mapGhosts[ghost.mapId] = compactGhost(ghost);
    }
  } else if (source.mapGhosts !== undefined) repaired.push("mapGhosts");
}

function normalizeParts(save: GameSave, source: Record<string, unknown>, repaired: string[]): void {
  // Old saves prove at least one finish per sprint board and one run per map PB.
  save.totalDistance = Math.max(normalizeNonNegInt(source.totalDistance, "totalDistance", repaired),
    Math.min(MAX_SAVE_INT, Object.values(save.mapBests).reduce((sum, d) => sum + d, 0)));
  save.sprintFinishes = Math.max(normalizeNonNegInt(source.sprintFinishes, "sprintFinishes", repaired),
    Object.keys(save.mapSprintBests).length);
  if (Array.isArray(source.unlockedParts)) {
    for (const id of source.unlockedParts) {
      if (!isPartId(id)) repaired.push("unlockedParts");
      else if (!save.unlockedParts.includes(id)) save.unlockedParts.push(id);
    }
  } else if (source.unlockedParts !== undefined) repaired.push("unlockedParts");
  if (source.equippedParts === undefined) return;
  if (!isPlainObject(source.equippedParts)) { repaired.push("equippedParts"); return; }
  for (const [id, raw] of Object.entries(source.equippedParts)) {
    if (!isVehicleId(id) || !isPlainObject(raw)) { repaired.push(`equippedParts.${id}`); continue; }
    for (const slot of ["tire", "mod"] as const) {
      const part = raw[slot];
      if (part === undefined) continue;
      if (isPartId(part) && save.unlockedParts.includes(part)) {
        if (slot === "tire" && isTire(part)) { save.equippedParts[id].tire = part; continue; }
        if (slot === "mod" && !isTire(part)) { save.equippedParts[id].mod = part; continue; }
      }
      repaired.push(`equippedParts.${id}.${slot}`);
    }
  }
}

const TRIAL_ID_PATTERN = /^[CBAS]-0[1-6]$/;

function normalizeTrials(save: GameSave, source: Record<string, unknown>, repaired: string[]): void {
  if (source.trialMedals !== undefined) {
    if (!isPlainObject(source.trialMedals)) {
      repaired.push("trialMedals");
    } else {
      for (const [id, tier] of Object.entries(source.trialMedals)) {
        if (!TRIAL_ID_PATTERN.test(id) || !isMedalTier(tier)) {
          repaired.push(`trialMedals.${id}`);
          continue;
        }
        save.trialMedals[id] = tier;
      }
    }
  }
}

function normalizeLiveries(save: GameSave, source: Record<string, unknown>, repaired: string[]): void {
  if (source.unlockedLiveries !== undefined) {
    if (!isPlainObject(source.unlockedLiveries)) {
      repaired.push("unlockedLiveries");
    } else {
      for (const [veh, rawList] of Object.entries(source.unlockedLiveries)) {
        if (!isVehicleId(veh) || !Array.isArray(rawList)) {
          repaired.push(`unlockedLiveries.${veh}`);
          continue;
        }
        const owned = new Set(save.unlockedLiveries[veh]);
        for (const item of rawList) {
          if (isLiveryId(item)) owned.add(item);
          else repaired.push(`unlockedLiveries.${veh}`);
        }
        save.unlockedLiveries[veh] = LIVERY_ORDER.filter((id) => owned.has(id));
      }
    }
  }
  syncUnlockedLiveries(save);

  if (source.equippedLivery !== undefined) {
    if (!isPlainObject(source.equippedLivery)) {
      repaired.push("equippedLivery");
    } else {
      for (const [veh, raw] of Object.entries(source.equippedLivery)) {
        if (!isVehicleId(veh)) {
          repaired.push(`equippedLivery.${veh}`);
          continue;
        }
        if (raw === undefined) continue;
        if (isLiveryId(raw) && save.unlockedLiveries[veh].includes(raw)) {
          save.equippedLivery[veh] = raw;
        } else {
          repaired.push(`equippedLivery.${veh}`);
        }
      }
    }
  }
}

/** A client only knew the rosters shipped with it, even if it played on a later date. */
function savedRosters(source: Record<string, unknown>, repaired: string[]): readonly DailyRosterEra[] {
  if (source.rosterEra !== undefined) {
    const index = DAILY_ROSTER_ERAS.findIndex(era => era.effectiveFrom === source.rosterEra);
    if (index >= 0) return DAILY_ROSTER_ERAS.slice(0, index + 1);
    repaired.push("rosterEra");
  }
  // v6.0 predates parts; v6.1 and v6.2 share the second draw and wrote no era marker.
  const hasParts = source.unlockedParts !== undefined || source.equippedParts !== undefined;
  return DAILY_ROSTER_ERAS.slice(0, hasParts || source.trialMedals !== undefined ? 2 : 1);
}

function boardChanged(date: string, seed: number, rosters: readonly DailyRosterEra[]): boolean {
  if (!date || rosters.length === DAILY_ROSTER_ERAS.length) return false;
  return dailyMapFor(seed, date, rosters) !== dailyMapFor(seed, date) ||
    dailyVehicleFor(seed, date, rosters) !== dailyVehicleFor(seed, date);
}

function normalize(source: Record<string, unknown>, repaired: string[]): GameSave {
  const save = defaultSave();
  save.ruleset = Math.max(CURRENT_RULESET, readRuleset(source));

  const migrating = readRuleset(source) < CURRENT_RULESET;
  if (migrating) save.best = normalizeNonNegInt(source.best, "best", repaired);
  else {
    // Validate medal keys and tiers before granting map ownership or accepting a selection.
    normalizeTrials(save, source, repaired);
    normalizeMaps(save, source, repaired);
  }
  save.coins = normalizeNonNegInt(source.coins, "coins", repaired);
  if (source.muted !== undefined && typeof source.muted !== "boolean") {
    repaired.push("muted");
  }
  save.muted = source.muted === true;

  const parsedCam = parseFiniteNumber(source.cameraWidth);
  if (source.cameraWidth !== undefined) {
    if (
      parsedCam === null ||
      parsedCam <= 0 ||
      Math.round(parsedCam) < MIN_CAMERA_WIDTH ||
      Math.round(parsedCam) > MAX_CAMERA_WIDTH
    ) {
      repaired.push("cameraWidth");
    }
  }
  save.cameraWidth =
    parsedCam !== null && parsedCam > 0
      ? clamp(Math.round(parsedCam), MIN_CAMERA_WIDTH, MAX_CAMERA_WIDTH)
      : DEFAULT_CAMERA_WIDTH;

  if (source.graphicsQuality !== undefined && !isRenderQualitySetting(source.graphicsQuality)) {
    repaired.push("graphicsQuality");
  }
  save.graphicsQuality = isRenderQualitySetting(source.graphicsQuality)
    ? source.graphicsQuality
    : "auto";

  const unlocked = new Set<VehicleId>(["rally"]);
  if (source.unlockedVehicles !== undefined && !Array.isArray(source.unlockedVehicles)) {
    repaired.push("unlockedVehicles");
  }
  if (Array.isArray(source.unlockedVehicles)) {
    for (const id of source.unlockedVehicles) {
      if (isVehicleId(id)) unlocked.add(id);
      else repaired.push("unlockedVehicles");
    }
  }
  if (migrating) {
    // Redeem earned ownership before validating a selected but unclaimed vehicle.
    for (const id of DAILY_ROSTER_ERAS[0]!.vehicles) if (save.best >= VEHICLES[id].unlockBest) unlocked.add(id);
  }
  save.unlockedVehicles = VEHICLE_ORDER.filter((id) => unlocked.has(id));

  if (source.selectedVehicle !== undefined && !isVehicleId(source.selectedVehicle)) {
    repaired.push("selectedVehicle");
  }
  const selected = isVehicleId(source.selectedVehicle)
    ? source.selectedVehicle
    : "rally";
  if (selected !== "rally" && !unlocked.has(selected)) {
    repaired.push("selectedVehicle");
  }
  save.selectedVehicle = unlocked.has(selected) ? selected : "rally";

  if (source.upgrades !== undefined && !isPlainObject(source.upgrades)) {
    repaired.push("upgrades");
  }
  const upgrades = isPlainObject(source.upgrades) ? source.upgrades : {};
  for (const id of VEHICLE_ORDER) {
    save.upgrades[id] = normalizeUpgrades(upgrades[id], id, repaired);
  }
  if (!migrating) {
    normalizeParts(save, source, repaired);
    normalizeLiveries(save, source, repaired);
  }

  // Resolve the two events independently. A changed draw retires only that
  // event's score and ghost, never the day's claim or a lifetime map record.
  const rosters = readRuleset(source) === CURRENT_RULESET ? savedRosters(source, repaired) : DAILY_ROSTER_ERAS;
  if (
    source.dailyDate !== undefined &&
    source.dailyDate !== "" &&
    !isDateKey(source.dailyDate)
  ) {
    repaired.push("dailyDate");
  }
  save.dailyDate = isDateKey(source.dailyDate) ? source.dailyDate : "";
  save.dailyBest = normalizeNonNegInt(source.dailyBest, "dailyBest", repaired);
  if (
    source.dailyFirstClaimed !== undefined &&
    typeof source.dailyFirstClaimed !== "boolean"
  ) {
    repaired.push("dailyFirstClaimed");
  }
  save.dailyFirstClaimed = source.dailyFirstClaimed === true;

  const dailyChanged = boardChanged(save.dailyDate, dailySeedFor(save.dailyDate), rosters);
  if (dailyChanged) save.dailyBest = 0;
  const dailyGhost = migrating || dailyChanged ? null : sanitizeGhostRecord(source.dailyGhost);
  save.dailyGhost =
    dailyGhost &&
    dailyGhost.mode === "daily" &&
    dailyGhost.dateKey === save.dailyDate &&
    dailyGhost.seed === dailySeedFor(save.dailyDate) &&
    dailyGhost.distance === save.dailyBest
      ? compactGhost(dailyGhost)
      : null;
  if (
    !migrating && !dailyChanged && source.dailyGhost !== undefined &&
    source.dailyGhost !== null &&
    save.dailyGhost === null
  ) {
    repaired.push("dailyGhost");
  }

  if (
    source.sprintDate !== undefined &&
    source.sprintDate !== "" &&
    !isDateKey(source.sprintDate)
  ) {
    repaired.push("sprintDate");
  }
  save.sprintDate = isDateKey(source.sprintDate) ? source.sprintDate : "";
  save.sprintBestMs = normalizeNonNegInt(
    source.sprintBestMs,
    "sprintBestMs",
    repaired,
    MAX_SPRINT_MS,
  );
  if (
    source.sprintFirstClaimed !== undefined &&
    typeof source.sprintFirstClaimed !== "boolean"
  ) {
    repaired.push("sprintFirstClaimed");
  }
  save.sprintFirstClaimed = source.sprintFirstClaimed === true;

  if (save.sprintBestMs > 0 && save.sprintBestMs < 100) {
    save.sprintBestMs = 0;
    repaired.push("sprintBestMs");
  }
  const sprintChanged = boardChanged(save.sprintDate, sprintSeedFor(save.sprintDate), rosters);
  if (sprintChanged) save.sprintBestMs = 0;
  const sprintGhost = migrating || sprintChanged ? null : sanitizeGhostRecord(source.sprintGhost);
  save.sprintGhost =
    sprintGhost &&
    sprintGhost.mode === "sprint" &&
    sprintGhost.dateKey === save.sprintDate &&
    sprintGhost.seed === sprintSeedFor(save.sprintDate) &&
    sprintGhost.distance === SPRINT_DISTANCE &&
    save.sprintBestMs > 0 &&
    sprintGhost.duration !== undefined &&
    Math.round(sprintGhost.duration * 1000) === save.sprintBestMs
      ? compactGhost(sprintGhost)
      : null;
  if (
    !migrating && !sprintChanged && source.sprintGhost !== undefined &&
    source.sprintGhost !== null &&
    save.sprintGhost === null
  ) {
    repaired.push("sprintGhost");
  }

  save.completedMissions = normalizeNonNegInt(
    source.completedMissions,
    "completedMissions",
    repaired,
  );
  save.missions = normalizeMissions(
    source.missions,
    save.completedMissions,
    repaired,
  );

  // v2.2 additions: the pit bulletin remembers which entry was last opened.
  if (
    source.lastSeenNoticeId !== undefined &&
    typeof source.lastSeenNoticeId !== "string"
  ) {
    repaired.push("lastSeenNoticeId");
  }
  save.lastSeenNoticeId =
    typeof source.lastSeenNoticeId === "string" ? source.lastSeenNoticeId : "";

  return save;
}

/** Called once for pre-map saves after ownership has been redeemed. */
function resetOldRecords(save: GameSave, report: SaveReport): void {
  report.recordsReset = save.best > 0 || save.dailyBest > 0 || save.sprintBestMs > 0;
  save.best = 0;
  save.dailyBest = 0;
  save.dailyGhost = null;
  save.sprintBestMs = 0;
  save.sprintGhost = null;
  // The first-completion reward is still once per UTC date.
}

function emptyReport(): SaveReport {
  return {
    corruptRecovered: false,
    backupSaved: false,
    recordsReset: false,
    repairedFields: [],
    storageReadBlocked: false,
    preserveRawPrimary: false,
    writeFailed: false,
    writeConflict: false,
  };
}

const SAVE_LOCK_NAME = "ridge-run-v2-writer";

export interface SaveWriterManager {
  request<T>(
    name: string,
    options: LockOptions,
    callback: LockGrantedCallback<T>,
  ): Promise<T>;
}

type WriterState = "idle" | "writable" | "released" | "conflict" | "blocked";
interface WriterAttempt {
  ready: Promise<void>;
  finish: () => void;
}

let writerState: WriterState = "idle";
let writerAttempt: WriterAttempt | null = null;
let lockRequest: Promise<unknown> | null = null;
let releaseWriterLock: (() => void) | null = null;
// undefined means the primary was never successfully read. null means it was absent.
let expectedPrimaryRaw: string | null | undefined;
let pending: GameSave | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastSaveReport: SaveReport = emptyReport();
let lastWriteError: string | null = null;
const errorListeners = new Set<StorageErrorListener>();

export function getSaveReport(): SaveReport {
  return {
    ...lastSaveReport,
    repairedFields: [...lastSaveReport.repairedFields],
  };
}

export function getLastWriteError(): string | null {
  return lastWriteError;
}

export function onStorageError(listener: StorageErrorListener): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch (_) {
    return null;
  }
}

function emitStorageError(kind: StorageErrorKind): void {
  for (const listener of errorListeners) listener(kind);
}

function cancelSaveTimer(): void {
  if (timer !== null) globalThis.clearTimeout(timer);
  timer = null;
}

function stopWriter(nextState: "released" | "conflict" | "blocked"): void {
  writerState = nextState;
  cancelSaveTimer();
  releaseWriterLock?.();
  releaseWriterLock = null;
  const attempt = writerAttempt;
  writerAttempt = null;
  attempt?.finish();
}

function markWriteConflict(): void {
  if (lastSaveReport.writeConflict) return;
  lastSaveReport.writeConflict = true;
  lastSaveReport.preserveRawPrimary = true;
  lastWriteError = "write-conflict";
  pending = null;
  stopWriter("conflict");
  emitStorageError("write-conflict");
}

function markWriteFailure(error: unknown): void {
  lastWriteError = error instanceof Error ? error.message : "write-failed";
  lastSaveReport.writeFailed = true;
  emitStorageError("write-failed");
}

function markWriterBlocked(error: unknown): void {
  lastSaveReport.preserveRawPrimary = true;
  pending = null;
  stopWriter("blocked");
  markWriteFailure(error);
}

function protectUnreadableSave(report: SaveReport): void {
  report.storageReadBlocked = true;
  report.preserveRawPrimary = true;
  expectedPrimaryRaw = undefined;
  if (writerState !== "conflict" && writerState !== "blocked") stopWriter("blocked");
}

function canWrite(): boolean {
  return (
    writerState === "writable" &&
    expectedPrimaryRaw !== undefined &&
    !lastSaveReport.preserveRawPrimary
  );
}

function primaryUnchanged(storage: Storage): boolean {
  let current: string | null;
  try {
    current = storage.getItem(SAVE_KEY);
  } catch (error) {
    markWriteFailure(error);
    return false;
  }
  if (current === expectedPrimaryRaw) return true;
  markWriteConflict();
  return false;
}

/** Detect writes by a different document, including tabs using an older build. */
export function checkSaveForConflict(): void {
  if (!canWrite()) return;
  const storage = safeStorage();
  if (storage) primaryUnchanged(storage);
}

function backupRawPayload(
  storage: Storage,
  sourceKey: string,
  backupKey: string,
  raw: string,
): boolean {
  if (!canWrite()) return false;
  if (!primaryUnchanged(storage)) {
    lastSaveReport.preserveRawPrimary = true;
    return false;
  }
  try {
    if (sourceKey === SAVE_KEY || storage.getItem(sourceKey) === raw) {
      storage.setItem(backupKey, raw);
      return true;
    }
  } catch (_) {
    lastSaveReport.preserveRawPrimary = true;
    markWriteFailure(new Error("backup-write-failed"));
    return false;
  }
  markWriteConflict();
  return false;
}

function activateWriter(): void {
  writerState = "writable";
  // A restored document retains its old memory state. Check the primary even
  // when nothing is pending so it cannot resume on top of another writer.
  if (expectedPrimaryRaw === undefined) return;
  const storage = safeStorage();
  if (storage) primaryUnchanged(storage);
  else markWriteFailure(new Error("storage-unavailable"));
}

async function requestWriter(
  attempt: WriterAttempt,
  manager: SaveWriterManager | null | undefined,
): Promise<void> {
  try {
    // A prior lock is released when its callback promise settles. Wait before
    // requesting again so ifAvailable cannot reject our own pending release.
    if (lockRequest) await lockRequest;
    if (writerAttempt !== attempt) return;

    const locks = manager === undefined ? globalThis.navigator?.locks : manager;
    if (!locks || typeof locks.request !== "function") {
      activateWriter();
      attempt.finish();
      return;
    }

    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const request = locks.request(
      SAVE_LOCK_NAME,
      { mode: "exclusive", ifAvailable: true },
      (lock) => {
        if (writerAttempt !== attempt) return;
        if (!lock) {
          markWriteConflict();
          return;
        }
        releaseWriterLock = release;
        activateWriter();
        attempt.finish();
        return hold;
      },
    ).then(
      () => {
        if (writerAttempt === attempt) {
          markWriterBlocked(new Error("save writer lock ended"));
        }
      },
      (error: unknown) => {
        if (writerAttempt === attempt) markWriterBlocked(error);
      },
    );
    lockRequest = request;
    void request.then(() => {
      if (lockRequest === request) lockRequest = null;
    });
  } catch (error) {
    if (writerAttempt === attempt) markWriterBlocked(error);
  }
}

/** Resolve when the document can load its save. The lock outlives this promise. */
export function acquireSaveWriter(manager?: SaveWriterManager | null): Promise<void> {
  if (lastSaveReport.preserveRawPrimary) return Promise.resolve();
  if (writerAttempt) return writerAttempt.ready;
  let finish!: () => void;
  const ready = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const attempt = { ready, finish };
  writerAttempt = attempt;
  void requestWriter(attempt, manager);
  return ready;
}

/** Call after the synchronous pagehide flush. Retain dirty data for BFcache. */
export function releaseSaveWriter(): void {
  if (writerState === "conflict" || writerState === "blocked") return;
  stopWriter("released");
}

export function loadSave(): GameSave {
  cancelSaveTimer();
  pending = null;
  const report = emptyReport();
  if (writerState === "conflict") {
    report.writeConflict = true;
    report.preserveRawPrimary = true;
    lastWriteError = "write-conflict";
  } else if (writerState === "blocked") {
    report.preserveRawPrimary = true;
    report.writeFailed = true;
  } else {
    lastWriteError = null;
  }
  lastSaveReport = report;

  const storage = safeStorage();
  if (!storage) {
    protectUnreadableSave(report);
    return defaultSave();
  }

  let raw: string | null;
  try {
    raw = storage.getItem(SAVE_KEY);
  } catch (_) {
    protectUnreadableSave(report);
    return defaultSave();
  }

  if (expectedPrimaryRaw === undefined) {
    expectedPrimaryRaw = raw;
  } else if (writerState === "writable" && raw !== expectedPrimaryRaw) {
    markWriteConflict();
  }

  if (raw !== null) {
    const parsed = parseSaveObject(raw);
    if (parsed) {
      const save = normalize(parsed, report.repairedFields);
      const storedRuleset = readRuleset(parsed);
      if (storedRuleset > CURRENT_RULESET) {
        report.preserveRawPrimary = true;
      } else if (storedRuleset < CURRENT_RULESET) {
        if (canWrite()) {
          report.backupSaved = backupRawPayload(storage, SAVE_KEY, RULESET_BACKUP_KEY, raw);
          if (!report.backupSaved && !report.writeConflict) markWriterBlocked(new Error("backup-write-failed"));
        } else {
          report.preserveRawPrimary = true;
        }
        resetOldRecords(save, report);
        if (report.backupSaved) persistSave(save, true);
      }
      return save;
    }

    report.corruptRecovered = true;
    report.backupSaved = backupRawPayload(
      storage,
      SAVE_KEY,
      SAVE_BACKUP_KEY,
      raw,
    );
    if (!report.backupSaved) {
      report.preserveRawPrimary = true;
      if (writerState !== "conflict" && writerState !== "blocked") {
        markWriterBlocked(new Error("backup-write-failed"));
      }
    }
  }

  let legacyRaw: string | null = null;
  try {
    legacyRaw = storage.getItem(LEGACY_SAVE_KEY);
  } catch (_) {
    protectUnreadableSave(report);
    return defaultSave();
  }

  if (legacyRaw !== null) {
    const parsedLegacy = parseSaveObject(legacyRaw);
    if (parsedLegacy) {
      // v1 did not have a garage. Start with stock upgrades and honor any
      // mileage already earned before clearing the record. Keep the v1 bytes.
      const { best, coins, muted } = parsedLegacy;
      const save = normalize({ best, coins, muted }, report.repairedFields);
      resetOldRecords(save, report);
      if (canWrite()) {
        persistSave(save, true);
      } else if (!report.storageReadBlocked) {
        report.preserveRawPrimary = true;
      }
      return save;
    }

    report.corruptRecovered = true;
    const legacyBackedUp = backupRawPayload(
      storage,
      LEGACY_SAVE_KEY,
      LEGACY_BACKUP_KEY,
      legacyRaw,
    );
    report.backupSaved ||= legacyBackedUp;
    if (!legacyBackedUp) {
      report.preserveRawPrimary = true;
      if (writerState !== "conflict" && writerState !== "blocked") {
        markWriterBlocked(new Error("backup-write-failed"));
      }
    }
  }

  return defaultSave();
}

/* ---------- debounced persistence ---------- */
function flushSaveInternal(): void {
  cancelSaveTimer();
  const snapshot = pending;
  if (!snapshot) return;
  if (!canWrite()) return;
  const storage = safeStorage();
  if (!storage) {
    markWriteFailure(new Error("storage-unavailable"));
    return;
  }
  if (!primaryUnchanged(storage)) return;
  const raw = JSON.stringify(snapshot);
  try {
    storage.setItem(SAVE_KEY, raw);
    expectedPrimaryRaw = raw;
    lastWriteError = null;
    lastSaveReport.writeFailed = false;
    lastSaveReport.preserveRawPrimary = false;
    pending = null;
  } catch (error) {
    // Keep the object pending: pagehide or a later explicit flush can retry.
    markWriteFailure(error);
  }
}

/** Coalesce high-frequency coin pickups into one write. */
export function persistSave(save: GameSave, immediate = false): void {
  if (lastSaveReport.preserveRawPrimary) return;
  pending = save;
  if (immediate) {
    flushSaveInternal();
    return;
  }
  if (timer !== null || writerState !== "writable") return;
  timer = globalThis.setTimeout(() => {
    timer = null;
    flushSaveInternal();
  }, 220);
}

/** Flush only pending state. A caller must call persistSave before this. */
export function flushSave(): void {
  flushSaveInternal();
}
