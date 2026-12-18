import { AudioController } from "./audio/AudioController";
import {
  applyCameraView,
  cameraWidthTag,
  clampCameraWidth,
  computeBaseScale,
  computeTargetCamera,
  effectiveCameraWidth,
  nextPresetCameraWidth,
  stepCameraState,
} from "./camera";
import {
  AIR_TAKEOFF_THRESHOLD,
  CAMERA_WIDTH_STEP,
  CHALLENGE_WIN_BOUNTY,
  CRASH_SETTLE_TIME,
  CURRENT_TERRAIN_VERSION,
  DEFAULT_CAMERA_WIDTH,
  FLIP_REWARD,
  FLIP_TOLERANCE,
  FUEL_PICKUP_AMOUNT,
  GHOST_MIN_OVERTAKE,
  GHOST_RADAR_RANGE,
  GOAL_STEP,
  JUMP_STAGES,
  LOW_FUEL_RATIO,
  MAGNET_DURATION,
  MAGNET_MAX_TIME,
  MAX_LINEAR_SPEED,
  MAX_NITRO_TIME,
  MAX_VERTICAL_SPEED,
  NITRO_FLIP_TIME,
  NITRO_MAX_SPEED,
  NITRO_PERFECT_TIME,
  NITRO_PICKUP_TIME,
  PERFECT_ANGLE,
  PERFECT_MAX_COMBO,
  PERFECT_MIN_AIR,
  REFUEL_NOTICE_RATIO,
  RESCUE_FUEL_COST,
  RESPAWN_FUEL_COST,
  SAVE_KEY,
  SPRINT_DISTANCE,
  STAGE_LENGTH,
  START_X,
  STUCK_RECOVER_TIME,
  TIPPED_MAX_SPEED,
  TIPPED_MAX_SPIN,
  TIPPED_ROLL,
  TIPPED_SETTLE_TIME,
  VEHICLES,
  WHEELIE_ANGLE,
  WHEELIE_INTERVAL,
  WHEELIE_MIN_SPEED,
  WHEELIE_REWARD,
  WHEELIE_START,
  deriveVehicleStats,
} from "./constants";
import {
  dailySeedFor,
  dailyTerrainVersionFor,
  dailyVehicleFor,
  fairUpgrades,
  refreshDaily,
  settleDaily,
  settleSprint,
  sprintSeedFor,
  utcDateKey,
} from "./daily";
import {
  evaluatePackRanking,
  rivalColorAt,
  rivalTagAt,
} from "./ghost/GhostPack";
import {
  GhostPlayback,
  GhostRecorder,
  encodeGhostCode,
  ghostProgress,
  ghostTerrainVersion,
} from "./ghost/GhostSystem";
import type { GhostPose } from "./ghost/GhostSystem";
import { ensureChunksAhead, updateWorldItems } from "./items";
import {
  MissionTracker,
  missionTitle,
  settleCompletedMissions,
} from "./missions";
import {
  biomePaletteAt,
  stageInfoAt,
  surfaceAt,
} from "./physics/biomes";
import { fuelAfterLanding, fuelBurnRate } from "./physics/fuel";
import { pitchError } from "./physics/landing";
import { canRescue, recoveryPosition } from "./physics/recovery";
import {
  heightAt,
  segmentKindAt,
  slopeAt,
  setWorldSeed,
} from "./physics/terrain";
import { isLiveTuningModified } from "./physics/tuning";
import { VehiclePhysics } from "./physics/VehiclePhysics";
import { AtmosphereRenderer } from "./render/AtmosphereRenderer";
import { HomeShowcase } from "./render/HomeShowcase";
import { ItemRenderer } from "./render/ItemRenderer";
import { JumpFxRenderer } from "./render/JumpFxRenderer";
import { MountainRenderer } from "./render/MountainRenderer";
import { ParticleSystem } from "./render/ParticleSystem";
import {
  AdaptiveQualityMonitor,
  RENDER_QUALITY_LABELS,
  nextQualitySetting,
  resolveQualityProfile,
  type RenderQualityProfile,
} from "./render/RenderQuality";
import { SkyRenderer } from "./render/SkyRenderer";
import { TerrainRenderer } from "./render/TerrainRenderer";
import { TrackRenderer } from "./render/TrackRenderer";
import { VehicleRenderer, type GhostScreenPos } from "./render/VehicleRenderer";
import {
  acquireSaveWriter,
  checkSaveForConflict,
  flushSave,
  getSaveReport,
  loadSave,
  onStorageError,
  persistSave,
  releaseSaveWriter,
  type StorageErrorKind,
} from "./storage";
import type {
  CameraState,
  CarState,
  FrameFxState,
  GameState,
  GhostKind,
  GhostMode,
  GhostRecord,
  HudSnapshot,
  ImpactMode,
  Item,
  JumpState,
  JumpTier,
  RenderContext,
  RunEndReason,
  RunMode,
  RunResult,
  TerrainVersion,
  UpgradeLevels,
  VehicleId,
  VehicleStats,
  ViewState,
} from "./types";
import { ChallengeController, type RunSummary } from "./ui/ChallengeController";
import { GarageModal } from "./ui/GarageModal";
import { HudController } from "./ui/HudController";
import { MissionBoard } from "./ui/MissionBoard";
import { NoticeModal } from "./ui/NoticeModal";
import { TitleScreen } from "./ui/TitleScreen";
import { TuningPanel } from "./ui/TuningPanel";
import {
  applyViewportCss,
  isFullscreenActive,
  readViewportMetrics,
  toggleFullscreenLandscape,
} from "./ui/ViewportController";
import { Overlays, onOverlayStackChange } from "./ui/Overlays";
import { byId } from "./ui/dom";
import { clamp, formatRaceTime, lerp, TAU } from "./utils";

/* ---------- canvas / state ---------- */
const canvas = byId<HTMLCanvasElement>("scene");
const context2d = canvas.getContext("2d", { alpha: false });
if (!context2d) throw new Error("Canvas 2D is unavailable");
const ctx: CanvasRenderingContext2D = context2d;

let W = 1;
let H = 1;
let DPR = 1;
let baseScale = 30;
let isTouchViewport = false;
let accumulator = 0;
let lastFrame = 0;
let elapsed = 0;
let sceneTime = 0;
let freshRoute = true;
let overSettleTimer = 0;
let sceneDirty = true;
let rafId = 0;
let shake = 0;
let state: GameState = "intro";
const reducedMotionQuery =
  typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : null;

const camera: CameraState = { x: START_X, y: 0, scale: 30 };
const view: ViewState = { x: START_X, y: 0, scale: 30 };

const hud = new HudController();
const overlays = new Overlays();
const save = loadSave();
const qualityMonitor = new AdaptiveQualityMonitor();
let activeQuality: RenderQualityProfile = resolveQualityProfile(
  save.graphicsQuality ?? "auto",
  qualityMonitor.tier,
);

const missionTracker = new MissionTracker(save.missions);
const missionBoard = new MissionBoard();

const audio = new AudioController(save.muted, (muted) => {
  save.muted = muted;
  persistSave(save, true);
  hud.setMuted(muted);
});

const titleScreen = new TitleScreen(audio, requestSceneRefresh, () => missionBoard.sync(save.missions, true));

const tuningPanel = new TuningPanel({
  getCameraWidth: () => save.cameraWidth,
  onCopyResult: (ok) => {
    hud.showToast(
      ok ? "调参 JSON 已复制" : "复制失败",
      ok ? "可直接粘贴发给 AI 固化手感参数" : "请检查剪贴板权限",
    );
  },
  onChange: () => {
    if (state === "playing" && isLiveTuningModified()) runCustomTuned = true;
    requestSceneRefresh();
  },
});

const challengeController = new ChallengeController({
  save,
  audio,
  hud,
  overlays,
});

const noticeModal = new NoticeModal({
  save,
  audio,
  overlays,
  canOpen: () =>
    state === "intro" &&
    !garage.isOpen &&
    !titleScreen.isOpen &&
    overlays.challenge.classList.contains("is-hidden"),
});

let runMode: RunMode = "standard";
let runConfig: RunConfig = resolveRunConfig("standard");

const physics = new VehiclePhysics(VEHICLES[save.selectedVehicle]);
const car = physics.car;
let stats: VehicleStats = deriveVehicleStats(
  save.upgrades[save.selectedVehicle],
);

// The solver runs at 120 Hz; the renderer samples between the previous and
// current step so 120/144 Hz displays stay smooth.
const renderCar: CarState = {
  ...car,
  wheelSpin: car.wheelSpin,
  contact: car.contact,
  wheelWorld: car.wheelWorld,
};
const previousCar = { x: car.x, y: car.y, angle: car.angle, vx: car.vx };

/* ---------- run state ---------- */
let fuel = stats.fuelCapacity;
let runCoins = 0;
let distance = 0;
let emptyTimer = 0;
let emptySlowTimer = 0;
let emptyWarned = false;
let lowFuelWarned = false;
/** One rollover rescue per run; spending it keeps the run alive at a fuel cost. */
let rescueUsed = false;
let takeoffAnnounced = false;
let stuckTimer = 0;
let tippedTimer = 0;
let exhaustTimer = 0;
let nitroExhaustTimer = 0;
let hasTouchedGround = false;
let chunkCursor = 0;
let items: Item[] = [];
let lastStageGlobal = 0;

interface RunConfig {
  seed: number;
  terrainVersion: TerrainVersion;
  vehicleId: VehicleId;
  upgrades: UpgradeLevels;
  ghosts: GhostRecord[];
  ghostKind: GhostKind;
  recordMode: GhostMode;
  sprintDistance: number;
  dateKey?: string;
  modeLabel: string;
}

interface ActiveGhostEntry {
  record: GhostRecord;
  kind: GhostKind;
  color: string;
  tag: string;
  playback: GhostPlayback | null;
  pose: GhostPose | null;
  delta: number;
  overtaken: boolean;
}

const ghostRecorder = new GhostRecorder();
let activeGhosts: ActiveGhostEntry[] = [];
let runTime = 0;

let runFlips = 0;
let perfectLandings = 0;
let wheelieSteps = 0;
let coinsCollected = 0;
let bestCombo = 0;
let highestStunt = "";
let highestStuntScore = 0;
let missionEarnings = 0;
let missionSyncClock = 0;
let runCustomTuned = false;

const jump: JumpState = {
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

const frameFx: FrameFxState = {
  mode: "off",
  airborne: false,
  tier: 0,
  color: "#f0b15e",
  pulse: 0,
};

/* ---------- renderers ---------- */
const skyRenderer = new SkyRenderer();
const homeShowcase = new HomeShowcase();
const mountainRenderer = new MountainRenderer();
const terrainRenderer = new TerrainRenderer();
const trackRenderer = new TrackRenderer();
const itemRenderer = new ItemRenderer();
const vehicleRenderer = new VehicleRenderer();
const jumpFxRenderer = new JumpFxRenderer();
const atmosphereRenderer = new AtmosphereRenderer();
const particles = new ParticleSystem();

/* ---------- input ---------- */
const RESTART_CONFIRM_WINDOW_MS = 1400;
const keys: Record<string, boolean> = Object.create(null) as Record<string, boolean>;
const touch = { gas: false, brake: false };
const pedalPointers = {
  gas: new Set<number>(),
  brake: new Set<number>(),
};
let restartArmedAt: number | null = null;

function readGas(): boolean {
  return !!(keys["ArrowRight"] || keys["KeyD"] || keys["Space"] || touch.gas);
}

function readBrake(): boolean {
  return !!(keys["ArrowLeft"] || keys["KeyA"] || touch.brake);
}

function clearPressed(): void {
  touch.gas = false;
  touch.brake = false;
  pedalPointers.gas.clear();
  pedalPointers.brake.clear();
  for (const key of Object.keys(keys)) keys[key] = false;
  byId("gasBtn").classList.remove("is-pressed");
  byId("brakeBtn").classList.remove("is-pressed");
}

function nitroDriving(): boolean {
  return (
    state === "playing" &&
    fuel > 0 &&
    !car.crashed &&
    jump.nitroTime > 0 &&
    readGas() &&
    !readBrake() &&
    car.contactCount > 0
  );
}

/* ---------- camera ---------- */
function targetCamera(): CameraState {
  return computeTargetCamera(
    state,
    W,
    H,
    camera.scale,
    baseScale,
    renderCar,
    nitroDriving(),
  );
}

function syncQualityUi(): void {
  const setting = save.graphicsQuality ?? "auto";
  activeQuality = resolveQualityProfile(setting, qualityMonitor.tier);
  const btn = document.getElementById("settingsQualityBtn");
  if (btn) {
    const suffix = setting === "auto" ? `（${RENDER_QUALITY_LABELS[activeQuality.tier]}）` : "";
    btn.textContent = `画质：${RENDER_QUALITY_LABELS[setting]}${suffix}`;
  }
}

function syncFullscreenUi(): void {
  const active = isFullscreenActive();
  for (const id of ["homeFullscreenBtn", "hudFullscreenBtn"] as const) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.setAttribute("aria-pressed", String(active));
      btn.setAttribute("aria-label", active ? "退出全屏" : "全屏横屏");
    }
  }
  const pauseBtn = document.getElementById("pauseFullscreenBtn");
  if (pauseBtn) pauseBtn.textContent = active ? "全屏：开" : "全屏：关";
  byId("app").classList.toggle("is-fullscreen", active);
}

async function handleToggleFullscreen(): Promise<void> {
  audio.ensure();
  const result = await toggleFullscreenLandscape(isTouchViewport);
  syncFullscreenUi();
  if (!result.supported) {
    hud.showToast(
      "浏览器限制全屏",
      isTouchViewport
        ? "请横持手机，或在 Safari 点「分享 → 添加到主屏幕」全屏游玩"
        : "当前窗口不支持网页全屏",
    );
    return;
  }
  resize();
  snapCamera();
  requestSceneRefresh();
  if (result.active) {
    hud.showToast(
      result.lockedLandscape ? "已进入全屏横屏" : "已进入全屏",
      "按 F 或 Esc 随时退出",
      "low",
    );
  }
}

function resize(): void {
  const metrics = readViewportMetrics();
  W = metrics.width;
  H = metrics.height;
  isTouchViewport = metrics.touchDevice;
  applyViewportCss(byId("app"), metrics);
  const portraitTip = document.getElementById("portraitTip");
  if (portraitTip) portraitTip.hidden = !(metrics.touchDevice && metrics.portrait);
  DPR = Math.min(window.devicePixelRatio || 1, activeQuality.maxDpr);
  canvas.width = Math.max(1, Math.floor(W * DPR));
  canvas.height = Math.max(1, Math.floor(H * DPR));
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  baseScale = computeBaseScale(W, save.cameraWidth);
  if (state !== "playing") camera.scale = targetCamera().scale;
  sceneDirty = true;
}

function setCameraWidth(
  nextWidth: number,
  options: { announce?: boolean; sound?: boolean } = {},
): void {
  const clamped = clampCameraWidth(nextWidth);
  const changed = clamped !== save.cameraWidth;
  save.cameraWidth = clamped;
  baseScale = computeBaseScale(W, clamped);
  if (state !== "playing") snapCamera();
  hud.setCameraWidth(clamped, effectiveCameraWidth(W, camera.scale, clamped));
  persistSave(save);
  requestSceneRefresh();
  if (options.sound && changed) {
    audio.ensure();
    audio.select();
  }
  if (options.announce) {
    hud.showToast(
      `镜头视野 · ${clamped}m`,
      `${cameraWidthTag(clamped)} · 按 [ / ] 可随时微调`,
    );
  }
}

function stepCameraWidth(delta: number): void {
  const next = clampCameraWidth(save.cameraWidth + delta);
  if (next === save.cameraWidth) {
    audio.ensure();
    audio.deny();
    hud.showToast(
      `镜头视野 · ${next}m`,
      delta < 0 ? "已达最近视野下限" : "已达最远视野上限",
    );
    return;
  }
  setCameraWidth(next, { announce: true, sound: true });
}

function cycleCameraPreset(): void {
  setCameraWidth(nextPresetCameraWidth(save.cameraWidth), {
    announce: true,
    sound: true,
  });
}

function updateCamera(dt: number): void {
  stepCameraState(camera, targetCamera(), state, dt);
  shake *= Math.exp(-dt * 6.5);
  if (shake < 0.001) shake = 0;
}

function snapCamera(): void {
  camera.scale = targetCamera().scale;
  // Recompute position at the new lens; a portrait restart would otherwise
  // use the old width's vertical offset for a fraction of a second.
  const target = targetCamera();
  camera.x = target.x;
  camera.y = target.y;
}

function makeView(time: number): void {
  applyCameraView(view, camera, reducedMotionQuery?.matches ? 0 : shake, time);
}

function addShake(value: number): void {
  shake = Math.min(2.6, shake + value);
}

/** Drop both interpolation endpoints onto the current solver state. */
function snapVisualCar(): void {
  previousCar.x = car.x;
  previousCar.y = car.y;
  previousCar.angle = car.angle;
  previousCar.vx = car.vx;
  renderCar.x = car.x;
  renderCar.y = car.y;
  renderCar.angle = car.angle;
  renderCar.vx = car.vx;
  renderCar.vy = car.vy;
  renderCar.omega = car.omega;
  renderCar.crashed = car.crashed;
  renderCar.crashTimer = car.crashTimer;
  renderCar.contactCount = car.contactCount;
  renderCar.maxX = car.maxX;
  renderCar.wheelSpin = car.wheelSpin;
  renderCar.wheelCompression = car.wheelCompression;
  renderCar.contact = car.contact;
  renderCar.wheelWorld = car.wheelWorld;
}

/** Render sample = previous step + alpha × current step. */
function syncRenderCar(): void {
  if (state !== "playing") {
    snapVisualCar();
    return;
  }
  const alpha = clamp(accumulator / GOAL_STEP, 0, 1);
  renderCar.x = lerp(previousCar.x, car.x, alpha);
  renderCar.y = lerp(previousCar.y, car.y, alpha);
  renderCar.angle = lerp(previousCar.angle, car.angle, alpha);
  renderCar.vx = lerp(previousCar.vx, car.vx, alpha);
  renderCar.vy = car.vy;
  renderCar.omega = car.omega;
  renderCar.crashed = car.crashed;
  renderCar.crashTimer = car.crashTimer;
  renderCar.contactCount = car.contactCount;
  renderCar.maxX = car.maxX;
  renderCar.wheelSpin = car.wheelSpin;
  renderCar.wheelCompression = car.wheelCompression;
  renderCar.contact = car.contact;
  renderCar.wheelWorld = car.wheelWorld;
}

/* ---------- effects ---------- */
function setFrameFx(
  mode: ImpactMode,
  tier: number,
  color: string,
  pulse: number,
): void {
  frameFx.mode = mode;
  frameFx.airborne = mode === "air";
  frameFx.tier = tier;
  frameFx.color = color;
  frameFx.pulse = pulse;
  hud.syncImpactFrame(frameFx);
}

function beginJump(): void {
  jump.airborne = true;
  jump.duration = 0;
  jump.tier = 0;
  jump.airRotation = 0;
  jump.flipsCompleted = 0;
  jump.wheelieTime = 0;
  jump.wheelieTick = 0;
  jump.landing = 0;
  takeoffAnnounced = false;
}

function announceTakeoff(): void {
  takeoffAnnounced = true;
  jump.calloutTime = 0;
  jump.stuntTitle = "";
  jump.stuntSubtitle = "";
  jump.flash = 0.12;
  jump.flashColor = "#f0b15e";
  setFrameFx("air", 0, "#f0b15e", 0.48);
  // Let the sudden loss of wheel noise sell the takeoff. Save the impact for touchdown.
  particles.spawnDust(car.x - 0.8, heightAt(car.x - 0.8), -1, car.vx);
  particles.spawnDust(car.x + 0.8, heightAt(car.x + 0.8), 1, car.vx);
  audio.takeoff();
}

function triggerJumpTier(tier: JumpTier): void {
  const stage = JUMP_STAGES[tier - 1]!;
  const scale = tier === 3 ? 1.6 : tier === 2 ? 1.25 : 1;
  jump.tier = tier;
  jump.flash = 0.25 + tier * 0.12;
  jump.flashColor = stage.color;
  jump.calloutTime = 1.05;
  jump.calloutTier = tier;
  jump.calloutReward = 0;
  jump.stuntTitle = "";
  jump.stuntSubtitle = "";
  setFrameFx("air", tier, stage.color, 0.58);
  if (tier > 1) {
    addShake(0.12 * scale);
    particles.spawnJumpBurst(car.x, car.y, tier - 1, stage.color);
  }
  audio.jump(tier);
}

function triggerFlip(totalFlips: number): void {
  jump.flash = 0.24;
  jump.flashColor = "#ffe9a8";
  setFrameFx("air", Math.min(3, totalFlips + 1) as JumpTier, "#ffe9a8", 0.68);
  addShake(0.34);
  particles.spawnShockwave(
    car.x,
    car.y,
    "#ffe9a8",
    3.8 + totalFlips * 1.4,
  );
  particles.spawnJumpBurst(
    car.x,
    car.y,
    Math.min(3, totalFlips + 1),
    "#ffe9a8",
  );
  audio.flip();
}

function grantCoins(amount: number): void {
  if (amount <= 0) return;
  runCoins += amount;
  save.coins += amount;
  persistSave(save);
  hud.bumpCoins();
}

function finishJump(throttle: boolean, impactSpeed: number): void {
  const tier = jump.tier;
  const stage = tier ? JUMP_STAGES[(tier - 1) as number]! : null;
  const baseColor = stage ? stage.color : "#f0b15e";
  const duration = jump.duration;
  const airRotation = jump.airRotation;
  // Re-evaluate flips from the final net rotation at touchdown so unwinding a
  // spin back upright mid-air does not still pay out an unlanded flip.
  const flips = Math.floor((Math.abs(airRotation) + FLIP_TOLERANCE) / TAU);
  const announced = takeoffAnnounced;
  takeoffAnnounced = false;

  // Brief micro-hops under the takeoff threshold settle silently instead of
  // spamming shockwaves, screen flashes and audio on every small bump.
  if (!announced && !tier && flips === 0 && duration < PERFECT_MIN_AIR) {
    jump.airborne = false;
    jump.duration = 0;
    jump.tier = 0;
    jump.airRotation = 0;
    jump.flipsCompleted = 0;
    jump.wheelieTime = 0;
    jump.wheelieTick = 0;
    return;
  }

  jump.airborne = false;
  jump.landing = tier ? 0.86 : 0.34;
  jump.landingTier = tier;
  jump.flash = tier ? 0.24 : 0.1;
  jump.calloutTime = tier ? 1.2 : 0;
  jump.calloutTier = tier;
  jump.wheelieTime = 0;
  jump.wheelieTick = 0;

  let reward = 0;
  let flashColor = baseColor;
  let perfectLanded = false;
  let recovered = 0;

  if (stage) {
    reward += stage.reward;
  }

  if (!car.crashed) {
    const jumpScore = tier * 2;
    if (jumpScore > highestStuntScore) {
      highestStuntScore = jumpScore;
      highestStunt = stage ? stage.title : "";
    }

    if (flips > 0) {
      const flipReward = FLIP_REWARD * flips;
      reward += flipReward;
      runFlips += flips;
      jump.nitroTime = Math.min(
        MAX_NITRO_TIME,
        jump.nitroTime + NITRO_FLIP_TIME,
      );
      const direction = airRotation > 0 ? "前空翻" : "后空翻";
      const stuntScore = flips * 8 + tier;
      if (stuntScore > highestStuntScore) {
        highestStuntScore = stuntScore;
        highestStunt = `${direction} ×${flips}`;
      }
      jump.stuntTitle = `${direction} ×${flips}`;
      jump.calloutTime = 1.25;
      jump.calloutTier = Math.max(1, tier) as JumpTier;
      audio.nitro();
      particles.spawnShockwave(car.x, car.y, "#ffe9a8", 4.8 + flips * 1.4);
    }

    const slope = slopeAt(car.x);
    const slopeAngle = Math.atan(slope);
    const angleDiff = Math.abs(pitchError(car.angle, slopeAngle));
    if (duration >= PERFECT_MIN_AIR) {
      if (angleDiff < PERFECT_ANGLE) {
        perfectLanded = true;
        jump.perfectCombo = Math.min(
          PERFECT_MAX_COMBO,
          jump.perfectCombo + 1,
        );
        perfectLandings += 1;
        bestCombo = Math.max(bestCombo, jump.perfectCombo);
        const perfectReward = 5 * jump.perfectCombo;
        reward += perfectReward;
        jump.nitroTime = Math.min(
          MAX_NITRO_TIME,
          jump.nitroTime + NITRO_PERFECT_TIME,
        );
        const norm = 1 / Math.sqrt(1 + slope * slope);
        if (fuel > 0) {
          const speedCap = throttle
            ? Math.max(NITRO_MAX_SPEED, car.vx)
            : Math.max(MAX_LINEAR_SPEED, car.vx);
          car.vx = Math.min(speedCap, car.vx + norm * 1.2);
          car.vy = clamp(car.vy + slope * norm * 1.2, -MAX_VERTICAL_SPEED, MAX_VERTICAL_SPEED);
        }
        const nextFuel = fuelAfterLanding(fuel, stats.fuelCapacity, jump.perfectCombo);
        recovered = nextFuel - fuel;
        fuel = nextFuel;
        if (fuel / stats.fuelCapacity > LOW_FUEL_RATIO) lowFuelWarned = false;
        jump.stuntTitle = (jump.stuntTitle ? `${jump.stuntTitle} · ` : "") +
          `完美落地 ×${jump.perfectCombo}`;
        jump.calloutTime = 1.25;
        jump.calloutTier = Math.max(1, tier) as JumpTier;
        flashColor = "#89d8c8";
        particles.spawnShockwave(
          car.x,
          heightAt(car.x) - 0.04,
          "#89d8c8",
          4.4 + jump.perfectCombo * 0.9,
        );
        audio.nitro();
      } else {
        jump.perfectCombo = 0;
      }
    }
  }

  jump.flashColor = flashColor;
  jump.calloutReward = reward;
  setFrameFx(
    "impact",
    tier,
    flashColor,
    tier === 3 ? 1.3 : tier === 2 ? 1.05 : tier === 1 ? 0.72 : 0.34,
  );
  if (!perfectLanded) {
    particles.spawnShockwave(
      car.x,
      heightAt(car.x) - 0.04,
      flashColor,
      tier ? 4 + tier * 2.2 : 2.6,
    );
  }
  particles.spawnLandingBurst(car.x, heightAt(car.x), tier, flashColor);
  addShake(clamp(impactSpeed * 0.09, 0.12, 0.95) * (perfectLanded ? 0.64 : 1));
  audio.landing(tier, impactSpeed);

  if (reward > 0) {
    grantCoins(reward);
    particles.spawnCoinReward(car.x, car.y - 0.7, Math.min(20, reward));
    audio.coinPickup(runCoins);
    // One readable receipt per landing, never a second toast over the in-world callout.
    const bonus = [`+${reward} 金币`];
    if (perfectLanded || flips) bonus.push("氮气充能");
    if (recovered >= 0.05) bonus.push(`燃油 +${Number(recovered.toFixed(1))}`);
    jump.stuntSubtitle = bonus.join("  ·  ");
  }

  jump.duration = 0;
  jump.tier = 0;
  jump.airRotation = 0;
  jump.flipsCompleted = 0;
}

function collectItem(item: Item): void {
  item.alive = false;
  if (item.type === "coin") {
    runCoins++;
    coinsCollected++;
    save.coins++;
    persistSave(save);
    audio.coinPickup(runCoins);
    particles.spawnPickup(item.x, item.y, "#f4c76d");
    hud.bumpCoins();
    return;
  }
  if (item.type === "fuel") {
    const before = fuel;
    fuel = Math.min(stats.fuelCapacity, fuel + FUEL_PICKUP_AMOUNT);
    emptyTimer = 0;
    emptySlowTimer = 0;
    emptyWarned = false;
    lowFuelWarned = false;
    audio.fuelPickup();
    particles.spawnPickup(item.x, item.y, "#ffd08a");
    // Only banner a refuel that actually mattered; a full tank does not need a
    // screen-wide toast every few hundred metres.
    if (before / stats.fuelCapacity <= REFUEL_NOTICE_RATIO) {
      hud.showToast(`燃油 +${Math.round(fuel - before)}`, "继续向山脊深处");
    }
    return;
  }
  if (item.type === "nitro") {
    jump.nitroTime = Math.min(
      MAX_NITRO_TIME,
      jump.nitroTime + NITRO_PICKUP_TIME,
    );
    audio.nitro();
    particles.spawnPickup(item.x, item.y, "#89d8c8");
    particles.spawnShockwave(item.x, item.y, "#89d8c8", 2.6);
    addShake(0.18);
    hud.showToast("涡轮充能", `接地踩油门释放 · NITRO ${jump.nitroTime.toFixed(1)}s`);
    return;
  }
  jump.magnetTime = Math.min(
    MAGNET_MAX_TIME,
    jump.magnetTime + MAGNET_DURATION,
  );
  audio.magnet();
  particles.spawnPickup(item.x, item.y, "#f0b15e");
  particles.spawnShockwave(item.x, item.y, "#f0b15e", 3.2);
  addShake(0.22);
  hud.showToast("磁铁信标", `引力场展开 · ${MAGNET_DURATION.toFixed(0)}s`);
}

function updateItems(dt: number): void {
  updateWorldItems(
    items,
    car,
    jump.magnetTime > 0 && !car.crashed,
    dt,
    collectItem,
  );
}

/* ---------- run lifecycle ---------- */
function refreshDailyBoard(): void {
  if (refreshDaily(save)) persistSave(save, true);
}

function updateHomeModes(): void {
  refreshDailyBoard();
  challengeController.updateModeUi();
}

function resolveRunConfig(mode: RunMode, rivals?: readonly GhostRecord[]): RunConfig {
  if (mode === "daily") {
    refreshDailyBoard();
    const dateKey = save.dailyDate;
    const seed = dailySeedFor(dateKey);
    const vehicleId = dailyVehicleFor(seed);
    const config = VEHICLES[vehicleId];
    return {
      seed,
      terrainVersion: dailyTerrainVersionFor(dateKey),
      vehicleId,
      upgrades: fairUpgrades(),
      ghosts: save.dailyGhost ? [save.dailyGhost] : [],
      ghostKind: "pb",
      recordMode: "daily",
      sprintDistance: 0,
      dateKey,
      modeLabel: `每日试炼 · #${config.number} ${config.name}`,
    };
  }
  if (mode === "sprint") {
    refreshDailyBoard();
    const dateKey = save.sprintDate || save.dailyDate;
    const seed = sprintSeedFor(dateKey);
    const vehicleId = dailyVehicleFor(seed);
    const config = VEHICLES[vehicleId];
    return {
      seed,
      terrainVersion: dailyTerrainVersionFor(dateKey),
      vehicleId,
      upgrades: fairUpgrades(),
      ghosts: save.sprintGhost ? [save.sprintGhost] : [],
      ghostKind: "pb",
      recordMode: "sprint",
      sprintDistance: SPRINT_DISTANCE,
      dateKey,
      modeLabel: `800m冲刺 · #${config.number} ${config.name}`,
    };
  }
  if (mode === "challenge" && rivals && rivals.length > 0) {
    const primary = rivals[0]!;
    const sprint = primary.mode === "sprint";
    const daily = primary.mode === "daily";
    const fair = daily || sprint;
    const vehicleId = fair
      ? dailyVehicleFor(primary.seed)
      : save.selectedVehicle;
    const config = VEHICLES[vehicleId];
    const packSuffix = rivals.length > 1 ? ` · ${rivals.length}人混战` : "";
    const targetTag = sprint
      ? `${SPRINT_DISTANCE}m冲刺`
      : `${primary.distance}m`;
    return {
      seed: primary.seed,
      terrainVersion: ghostTerrainVersion(primary),
      vehicleId,
      upgrades: fair ? fairUpgrades() : save.upgrades[vehicleId],
      ghosts: [...rivals],
      ghostKind: "rival",
      recordMode: primary.mode,
      sprintDistance: sprint ? SPRINT_DISTANCE : 0,
      dateKey: fair ? primary.dateKey : undefined,
      modeLabel: `战书${packSuffix} · #${config.number} · ${fair ? "公平Lv.5" : "自备车辆"} ${targetTag}`,
    };
  }
  return {
    seed: 0,
    terrainVersion: CURRENT_TERRAIN_VERSION,
    vehicleId: save.selectedVehicle,
    upgrades: save.upgrades[save.selectedVehicle],
    ghosts: save.bestGhost ? [save.bestGhost] : [],
    ghostKind: "pb",
    recordMode: "standard",
    sprintDistance: 0,
    modeLabel: "",
  };
}

function settleMissions(): void {
  const nextCompleted = settleCompletedMissions(
    missionTracker,
    save.completedMissions,
  );
  if (nextCompleted !== save.completedMissions) {
    save.completedMissions = nextCompleted;
    persistSave(save, true);
  }
}

function resetRun(): void {
  const config = VEHICLES[runConfig.vehicleId];
  stats = deriveVehicleStats(runConfig.upgrades);
  setWorldSeed(runConfig.seed, runConfig.terrainVersion);
  freshRoute = true;
  physics.setVehicle(config);
  physics.reset();

  fuel = stats.fuelCapacity;
  runCoins = 0;
  distance = 0;
  emptyTimer = 0;
  emptySlowTimer = 0;
  emptyWarned = false;
  lowFuelWarned = false;
  rescueUsed = false;
  takeoffAnnounced = false;
  stuckTimer = 0;
  tippedTimer = 0;
  exhaustTimer = 0;
  nitroExhaustTimer = 0;
  hasTouchedGround = false;
  lastStageGlobal = 0;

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
  frameFx.mode = "off";
  frameFx.airborne = false;
  frameFx.tier = 0;
  frameFx.color = "#f0b15e";
  frameFx.pulse = 0;
  hud.syncImpactFrame(frameFx);
  shake = 0;

  runTime = 0;
  runFlips = 0;
  perfectLandings = 0;
  wheelieSteps = 0;
  coinsCollected = 0;
  bestCombo = 0;
  highestStunt = "";
  highestStuntScore = 0;
  missionEarnings = 0;
  missionSyncClock = 0;
  runCustomTuned = isLiveTuningModified();
  const totalGhosts = runConfig.ghosts.length;
  activeGhosts = runConfig.ghosts.map((record, index) => {
    const isPb = runConfig.ghostKind === "pb";
    const hasFrames = !record.targetOnly && record.frames.length >= 3;
    const playback = hasFrames ? new GhostPlayback(record) : null;
    return {
      record,
      kind: runConfig.ghostKind,
      color: isPb ? "#89d8c8" : rivalColorAt(index),
      tag: isPb ? "PB" : rivalTagAt(index, totalGhosts),
      playback: playback && playback.ready ? playback : null,
      pose: null,
      delta: 0,
      overtaken: false,
    };
  });
  ghostRecorder.reset({
    mode: runConfig.recordMode,
    seed: runConfig.seed,
    terrainVersion: runConfig.terrainVersion,
    dateKey: runConfig.dateKey,
    vehicleId: runConfig.vehicleId,
  });
  settleMissions();

  items = [];
  particles.clear();
  trackRenderer.clear();
  chunkCursor = ensureChunksAhead(car.x, 0, items);
  snapVisualCar();
  hud.setModeChip(
    runMode === "standard" ? "" : runConfig.modeLabel,
    runMode,
  );
  hud.update(snapshot(), true);
  missionBoard.sync(save.missions, true);
}

function snapshot(): HudSnapshot {
  const stage = stageInfoAt(distance);
  return {
    distance,
    best: runMode === "daily" ? save.dailyBest : save.best,
    coins: save.coins,
    runCoins,
    fuel,
    fuelCapacity: stats.fuelCapacity,
    speed: car.vx,
    playing: state === "playing",
    crashed: car.crashed,
    stageLabel: stage.stageLabel,
    stageName: stage.name,
    stageAccent: stage.accent,
    nitro: jump.nitroTime,
    magnet: jump.magnetTime,
    combo: jump.perfectCombo,
    cameraWidth: effectiveCameraWidth(W, camera.scale, save.cameraWidth),
    baseCameraWidth: save.cameraWidth,
    sprintTimeMs: runConfig.sprintDistance > 0 ? Math.round(runTime * 1000) : undefined,
    sprintTargetDistance: runConfig.sprintDistance > 0 ? runConfig.sprintDistance : undefined,
  };
}

function startRun(mode: RunMode = runMode): void {
  const loadedPack = state !== "intro" && runMode === "challenge"
    ? runConfig.ghosts
    : challengeController.loadedChallenges;
  if (mode === "challenge" && loadedPack.length === 0) {
    audio.deny();
    hud.showToast("尚无战书", "先在首页载入好友的挑战码");
    return;
  }
  const fromMenu = state === "intro";
  const previousDailyDate = save.dailyDate;
  runMode = mode;
  runConfig = resolveRunConfig(mode, loadedPack);
  const dailyRolledOnStart =
    (mode === "daily" || mode === "sprint") &&
    previousDailyDate !== "" &&
    previousDailyDate !== save.dailyDate;
  if (dailyRolledOnStart) challengeController.updateModeUi();
  if (garage.isOpen) garage.close();
  audio.ensure();
  overlays.hideAll();
  overlays.hideNotice();
  resetRun();
  restartArmedAt = null;
  overSettleTimer = 0;
  state = "playing";
  snapCamera();
  if (fromMenu && !reducedMotionQuery?.matches) {
    // Pull out from a short lens on the actual starting apron, never the menu rig.
    camera.scale *= 1.44;
    const launch = targetCamera();
    camera.x = launch.x;
    camera.y = launch.y;
  }
  clearPressed();
  accumulator = 0;
  requestSceneRefresh();
  hud.hideToast();
  hud.setMode("playing");
  hud.setModeChip(runConfig.modeLabel, mode);
  hud.update(snapshot(), true);
  missionBoard.sync(save.missions, true);

  const config = VEHICLES[runConfig.vehicleId];
  if (mode !== "daily" && mode !== "sprint") audio.select();
  if (mode === "daily") {
    audio.dailyStart();
    hud.showToast(
      dailyRolledOnStart ? "UTC 新日切换 · 每日试炼" : "每日试炼发车",
      `${save.dailyDate} · #${config.number} ${config.name} · Lv.5 公平规格`,
    );
  } else if (mode === "sprint") {
    audio.dailyStart();
    const targetNote =
      save.sprintBestMs > 0
        ? `今日最快 ${formatRaceTime(save.sprintBestMs)}`
        : "全速冲向 800m 终点拱门";
    hud.showToast(
      "800m 冲刺计时发车",
      `#${config.number} ${config.name} · Lv.5 公平 · ${targetNote}`,
    );
  } else if (mode === "challenge" && loadedPack.length > 0) {
    const primary = loadedPack[0]!;
    const fair = primary.mode === "daily" || primary.mode === "sprint";
    const packDesc =
      loadedPack.length > 1
        ? `${loadedPack.length} 名幽灵同屏混战`
        : primary.mode === "sprint" && primary.duration
          ? `目标 ${formatRaceTime(primary.duration * 1000)}`
          : `目标 ${primary.distance}m`;
    hud.showToast(
      loadedPack.length > 1 ? "山脊混战应战" : "战书应战",
      fair
        ? `${packDesc} · 官方 #${config.number} ${config.name} · Lv.5 公平规格`
        : `${packDesc} · 使用自备 #${config.number} ${config.name} 同地形竞速`,
    );
  } else if (runConfig.ghosts.length > 0) {
    hud.showToast(
      "发车",
      `PB 幽灵 · ${runConfig.ghosts[0]!.distance}m 同屏陪跑`,
    );
  } else {
    hud.showToast("按住油门出发", "腾空后松油门，车身对齐绿色落点线", "low");
  }
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function pauseGame(): void {
  if (state !== "playing") return;
  restartArmedAt = null;
  state = "paused";
  clearPressed();
  audio.updateEngine(false, false, 0, false);
  hud.hideToast();
  hud.update(snapshot(), true);
  missionBoard.sync(save.missions, true);
  overlays.showPause({
    distance,
    coins: runCoins,
    fuelPercent: Math.ceil((fuel / stats.fuelCapacity) * 100),
  });
  hud.setMode("paused");
  requestSceneRefresh();
}

function resumeGame(): void {
  if (state !== "paused") return;
  state = "playing";
  overlays.hidePause();
  hud.setMode("playing");
  accumulator = 0;
  audio.ensure();
  requestSceneRefresh();
}

function endRun(reason: RunEndReason): void {
  if (state !== "playing") return;
  const isSprintRun = runConfig.sprintDistance > 0;
  const finishedSprint = isSprintRun && reason === "finish";
  const finalDistance = finishedSprint
    ? runConfig.sprintDistance
    : Math.floor(distance);
  const finishMs = finishedSprint
    ? Math.max(100, Math.round(runTime * 1000))
    : 0;
  const mode = runMode;
  const standardChallenge =
    mode === "challenge" && runConfig.recordMode === "standard";
  let record = false;
  let dailyRecord = false;
  let sprintRecord = false;
  let challengeWin = false;
  let endBounty = 0;

  const packStanding =
    mode === "challenge" && activeGhosts.length > 0
      ? evaluatePackRanking(
          {
            mode: runConfig.recordMode,
            distance: finalDistance,
            finished: finishedSprint,
            finishMs,
          },
          activeGhosts.map((g) => g.record),
        )
      : null;

  const customRun = runCustomTuned || isLiveTuningModified();
  if (!customRun) {
    if (mode === "standard") {
      record = finalDistance > save.best;
      if (record) save.best = finalDistance;
    } else if (mode === "daily") {
      const settlement = settleDaily(save, runConfig.dateKey, finalDistance);
      dailyRecord = settlement.dailyRecord;
      endBounty += settlement.bounty;
      record = dailyRecord;
    } else if (mode === "sprint" && finishedSprint) {
      const settlement = settleSprint(save, runConfig.dateKey, finishMs);
      sprintRecord = settlement.sprintRecord;
      dailyRecord = sprintRecord;
      endBounty += settlement.bounty;
      record = sprintRecord;
    } else if (mode === "challenge" && packStanding) {
      challengeWin = packStanding.beatAll;
      if (challengeWin) endBounty += CHALLENGE_WIN_BOUNTY;
      if (standardChallenge) {
        record = finalDistance > save.best;
        if (record) save.best = finalDistance;
      }
    }
  }

  const canRecordGhost = !customRun && (!isSprintRun || finishedSprint);
  const finishedGhost = canRecordGhost
    ? ghostRecorder.finish(
        finalDistance,
        car.x,
        car.y,
        car.angle,
      )
    : null;
  if (finishedGhost && finishedSprint) {
    finishedGhost.duration = finishMs / 1000;
  }
  if (finishedGhost) {
    if ((mode === "standard" || standardChallenge) && record) {
      save.bestGhost = finishedGhost;
    }
    if (mode === "daily" && dailyRecord) save.dailyGhost = finishedGhost;
    if (mode === "sprint" && sprintRecord) save.sprintGhost = finishedGhost;
  }

  settleMissions();

  if (endBounty > 0) {
    grantCoins(endBounty);
    if (challengeWin || finishedSprint) audio.challengeWin();
    else audio.mission();
  } else if (finishedSprint) {
    audio.challengeWin();
  }

  let rivalDistance = 0;
  let rivalMs = 0;
  let ghostOutcome = "—";
  if (packStanding) {
    rivalDistance = packStanding.leaderDistance;
    rivalMs = packStanding.leaderMs;
    if (activeGhosts.length > 1) {
      ghostOutcome = `第 ${packStanding.rank}/${packStanding.total} 名 · 胜 ${packStanding.beatenCount}/${activeGhosts.length}`;
    } else if (isSprintRun) {
      if (finishedSprint && rivalMs > 0) {
        const diffSec = (finishMs - rivalMs) / 1000;
        ghostOutcome =
          diffSec < 0
            ? `领先 ${Math.abs(diffSec).toFixed(2)}s`
            : diffSec > 0
              ? `落后 ${diffSec.toFixed(2)}s`
              : "秒表持平";
      } else {
        ghostOutcome = "未完赛";
      }
    } else {
      const diff = finalDistance - rivalDistance;
      ghostOutcome =
        diff > 0
          ? `领先 ${diff}m`
          : diff < 0
            ? `落后 ${Math.abs(diff)}m`
            : "并驾齐驱";
    }
  } else if (activeGhosts.length === 1) {
    const pb = activeGhosts[0]!.record;
    rivalDistance = pb.distance;
    if (isSprintRun) {
      const pbMs = Math.round((pb.duration ?? 0) * 1000);
      rivalMs = pbMs;
      if (finishedSprint && pbMs > 0) {
        const diffSec = (finishMs - pbMs) / 1000;
        ghostOutcome =
          diffSec < 0
            ? `快 PB ${Math.abs(diffSec).toFixed(2)}s`
            : diffSec > 0
              ? `慢 PB ${diffSec.toFixed(2)}s`
              : "追平 PB";
      } else {
        ghostOutcome = "未完赛";
      }
    } else {
      const diff = finalDistance - rivalDistance;
      ghostOutcome =
        diff > 0
          ? `领先 ${diff}m`
          : diff < 0
            ? `落后 ${Math.abs(diff)}m`
            : "并驾齐驱";
    }
  }

  const resultBest = mode === "daily" ? save.dailyBest : save.best;
  const bountyTotal = missionEarnings + endBounty;
  const summary: RunSummary = {
    mode,
    recordMode: runConfig.recordMode,
    modeLabel: runConfig.modeLabel || "STANDARD RUN",
    vehicleId: runConfig.vehicleId,
    distance: finalDistance,
    finishMs: finishedSprint ? finishMs : undefined,
    packRank: packStanding && packStanding.total > 2 ? packStanding.rank : undefined,
    packTotal: packStanding && packStanding.total > 2 ? packStanding.total : undefined,
    record,
    dailyRecord,
    challengeWin,
    rivalDistance,
    bounty: bountyTotal,
    flips: runFlips,
    bestCombo,
    highestStunt,
    runCoins,
    seed: runConfig.seed,
    terrainVersion: runConfig.terrainVersion,
    dateKey: runConfig.dateKey ?? utcDateKey(),
    stageCount: Math.min(
      4,
      Math.floor(finalDistance / STAGE_LENGTH) + 1,
    ),
    challengeCode:
      finishedGhost && finalDistance >= 1
        ? encodeGhostCode(finishedGhost)
        : "",
  };
  challengeController.setLastSummary(summary);

  // Keep a just-settled daily result intact across UTC midnight through persistence
  // and the summary screen; the next "again" run, home transition or reload rolls over.
  if (mode === "standard") runConfig = resolveRunConfig("standard");
  const dailyRolledOver =
    (mode === "daily" || mode === "sprint") &&
    Boolean(runConfig.dateKey) &&
    runConfig.dateKey !== utcDateKey();

  persistSave(save, true);

  restartArmedAt = null;
  overSettleTimer = 1.25;
  state = "over";
  clearPressed();
  audio.updateEngine(false, false, 0, false);
  hud.setMode("over");
  hud.updateMeta(save.best, save.coins);
  hud.update(snapshot(), true);
  const result: RunResult = {
    distance: finalDistance,
    coins: runCoins,
    best: resultBest,
    record,
    reason,
    mode,
    challengeWin,
    rivalDistance,
    dailyRecord,
    dailyRolledOver,
    highlightStunt: highestStunt,
    ghostOutcome,
    bounty: bountyTotal,
    rescueUsed,
    finishMs: finishedSprint ? finishMs : undefined,
    bestMs: isSprintRun ? save.sprintBestMs : undefined,
    rivalMs: rivalMs > 0 ? rivalMs : undefined,
    sprintDistance: isSprintRun ? runConfig.sprintDistance : undefined,
    sprintRecord,
    packRank: packStanding ? packStanding.rank : undefined,
    packTotal: packStanding ? packStanding.total : undefined,
  };
  hud.hideToast();
  overlays.showResult(result);
  missionBoard.sync(save.missions, true);
  requestSceneRefresh();
}

function goHome(): void {
  if (garage.isOpen) garage.close();
  restartArmedAt = null;
  overSettleTimer = 0;
  state = "intro";
  runMode = "standard";
  runConfig = resolveRunConfig("standard");
  challengeController.setLastSummary(null);
  clearPressed();
  overlays.hidePause();
  overlays.hideResult();
  overlays.hidePoster();
  overlays.hideChallenge();
  overlays.hideNotice();
  hud.setMode("intro");
  hud.setModeChip("", "standard");
  hud.updateMeta(save.best, save.coins);
  hud.update(snapshot(), true);
  overlays.showIntro();
  updateHomeModes();
  resetRun();
  snapCamera();
  missionBoard.sync(save.missions, true);
  requestSceneRefresh();
}

function respawn(kind: "stall" | "rescue"): void {
  const rescue = kind === "rescue";
  const cost = rescue ? RESCUE_FUEL_COST : RESPAWN_FUEL_COST;
  physics.teleportTo(recoveryPosition(car.x));
  trackRenderer.clearWake();
  stuckTimer = 0;
  tippedTimer = 0;
  emptySlowTimer = 0;
  takeoffAnnounced = false;
  fuel -= cost;
  jump.airborne = false;
  jump.duration = 0;
  jump.tier = 0;
  jump.flash = 0;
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
  jump.stuntTitle = "";
  jump.stuntSubtitle = "";
  setFrameFx("off", 0, "#f0b15e", 0);
  hasTouchedGround = false;
  snapVisualCar();
  addShake(rescue ? 0.28 : 0.45);
  const low = fuel / stats.fuelCapacity <= LOW_FUEL_RATIO;
  if (low) lowFuelWarned = true;
  hud.showToast(
    rescue ? "山脊救援 · 已用 1/1" : "脱困整备",
    `消耗 ${cost} 点燃油 · ${low ? "油量告急" : "已退回坡面"}`,
    "high",
  );
}

/** Front wheel up, rear wheel down, nose held above the local slope. */
function updateWheelie(dt: number): void {
  const frontContact = car.contact[car.contact.length - 1] === true;
  const rearContact = car.contact[0] === true;
  const slopeAngle = Math.atan(slopeAt(car.x));
  const pitch = slopeAngle - car.angle;
  const balancing =
    !car.crashed &&
    !jump.airborne &&
    car.contactCount > 0 &&
    car.vx > WHEELIE_MIN_SPEED &&
    !frontContact &&
    rearContact &&
    pitch > WHEELIE_ANGLE;

  if (!balancing) {
    jump.wheelieTime = 0;
    jump.wheelieTick = 0;
    return;
  }

  jump.wheelieTime += dt;
  // Count fixed physics steps so an exact target such as 3.5 s is
  // not postponed by accumulated floating-point error.
  wheelieSteps++;
  if (jump.wheelieTime < WHEELIE_START) return;
  jump.wheelieTick += dt;
  if (jump.wheelieTick < WHEELIE_INTERVAL) return;
  jump.wheelieTick -= WHEELIE_INTERVAL;
  grantCoins(WHEELIE_REWARD);
  const rear = car.wheelWorld[0]!;
  particles.spawnWheelieSpark(rear.x, heightAt(rear.x));
  audio.coinPickup(runCoins);
  hud.showToast(`单轮平衡 +${WHEELIE_REWARD}`, "后轮着地摩擦火花", "low");
}

function updateGhost(): void {
  if (activeGhosts.length === 0) return;
  for (const entry of activeGhosts) {
    if (entry.playback) {
      const pose = entry.playback.sample(runTime);
      entry.pose = pose;
      entry.delta = distance - ghostProgress(entry.record, pose);
    } else {
      entry.pose = null;
      entry.delta = distance - entry.record.distance;
    }
    if (
      runConfig.sprintDistance === 0 &&
      !entry.overtaken &&
      entry.record.distance >= GHOST_MIN_OVERTAKE &&
      Math.floor(distance) > entry.record.distance
    ) {
      entry.overtaken = true;
      triggerGhostOvertake(entry);
    }
  }
}

function triggerGhostOvertake(entry: ActiveGhostEntry): void {
  audio.overtake();
  addShake(0.6);
  particles.spawnShockwave(car.x, car.y, entry.color, 6.2);
  particles.spawnShockwave(car.x, car.y, "#fff0bd", 4.4);
  particles.spawnJumpBurst(car.x, car.y, 3, "#fff0bd");
  hud.showToast(
    "超越目标 · 刷新山脊领跑线！",
    `${entry.tag} ${entry.record.distance}m 已甩在身后`,
    "high",
  );
}

function updateMissions(dt: number): void {
  const completed = missionTracker.update({
    distance,
    flips: runFlips,
    perfect: perfectLandings,
    coins: coinsCollected,
    wheelie: wheelieSteps * GOAL_STEP,
    stage: distance,
  });
  for (const mission of completed) {
    missionEarnings += mission.reward;
    grantCoins(mission.reward);
    particles.spawnShockwave(car.x, car.y, "#f0b15e", 4.4);
    audio.mission();
    hud.showToast(
      `悬赏达成 · ${missionTitle(mission)}`,
      `+${mission.reward} 金币 · 已入账`,
      "high",
    );
  }
  if (completed.length > 0) persistSave(save, true);
  missionSyncClock += dt;
  if (completed.length > 0 || missionSyncClock >= 0.12) {
    missionSyncClock = 0;
    missionBoard.sync(save.missions, completed.length > 0);
  }
}

/* ---------- fixed-step simulation ---------- */
function simulate(dt: number): void {
  elapsed += dt;
  sceneTime += dt;
  runTime += dt;
  jump.flash = Math.max(0, jump.flash - dt);
  jump.landing = Math.max(0, jump.landing - dt);
  jump.calloutTime = Math.max(0, jump.calloutTime - dt);
  jump.magnetTime = Math.max(0, jump.magnetTime - dt);
  if (!frameFx.airborne && frameFx.pulse > 0) {
    frameFx.pulse = Math.max(0, frameFx.pulse - dt);
    if (frameFx.pulse === 0) setFrameFx("off", 0, frameFx.color, 0);
  }

  const gasHeld = readGas();
  const brakeHeld = readBrake();
  const brake = !car.crashed && brakeHeld;
  const canDrive = fuel > 0 && !car.crashed;
  const throttle = canDrive && gasHeld && !brakeHeld;
  const nitroRequested = throttle && jump.nitroTime > 0;

  previousCar.x = car.x;
  previousCar.y = car.y;
  previousCar.angle = car.angle;
  previousCar.vx = car.vx;

  const events = physics.solve(
    dt,
    { throttle, brake, gasHeld, brakeHeld, canDrive },
    stats,
    { nitro: nitroRequested },
  );

  // Nitro only injects & burns while tires are actually biting the ridge under
  // throttle, so coasting, braking, or pitching in mid-air never wastes charge.
  const nitroActive = nitroRequested && events.wheelGrounded;
  if (nitroActive) {
    jump.nitroTime = Math.max(0, jump.nitroTime - dt);
  }
  if (!car.crashed && fuel > 0) {
    const reverseActive =
      canDrive && brake && physics.isReversing && events.wheelGrounded;
    const burn = fuelBurnRate(
      {
        throttle: gasHeld && !brakeHeld,
        nitro: nitroActive,
        reverse: reverseActive,
      },
      stats.fuelEfficiency,
    );
    fuel = Math.max(0, fuel - dt * burn);
  }

  for (const impact of events.impacts) {
    particles.spawnPickup(impact.x, impact.y, "#f0b15e");
    addShake(clamp(impact.strength * 0.06, 0.08, 0.44));
  }
  ghostRecorder.tick(dt, car.x, car.y, car.angle);
  // Record distance before any recovery can move the car back down the ridge.
  car.maxX = Math.max(car.maxX, car.x);
  distance = car.maxX - START_X;

  if (runConfig.sprintDistance > 0 && distance >= runConfig.sprintDistance) {
    particles.spawnShockwave(car.x, car.y, "#f0b15e", 7.4);
    particles.spawnShockwave(car.x, car.y, "#89d8c8", 5.2);
    particles.spawnJumpBurst(car.x, car.y, 3, "#fff0bd");
    endRun("finish");
    return;
  }

  let respawned = false;
  if (events.grounded && !car.crashed) {
    stuckTimer =
      Math.abs(car.vx) < 0.35 && throttle ? stuckTimer + dt : 0;
    if (stuckTimer > STUCK_RECOVER_TIME && fuel > RESPAWN_FUEL_COST) {
      respawn("stall");
      respawned = true;
    } else {
      const roll = Math.abs(Math.atan2(Math.sin(car.angle), Math.cos(car.angle)));
      const settledTipped =
        roll > TIPPED_ROLL &&
        Math.hypot(car.vx, car.vy) < TIPPED_MAX_SPEED &&
        Math.abs(car.omega) < TIPPED_MAX_SPIN;
      tippedTimer = settledTipped ? tippedTimer + dt : 0;
      if (tippedTimer > TIPPED_SETTLE_TIME && physics.forceCrash()) {
        events.crashed = true;
        tippedTimer = 0;
      }
    }
  } else {
    stuckTimer = 0;
    tippedTimer = 0;
  }

  if (!respawned && !car.crashed) {
    const groundedNow = events.grounded;
    if (!jump.airborne && !groundedNow && events.wasGrounded && hasTouchedGround) {
      beginJump();
    }
    if (!groundedNow && jump.airborne) {
      jump.duration += dt;
      jump.airRotation += car.omega * dt;
      if (!takeoffAnnounced && jump.duration >= AIR_TAKEOFF_THRESHOLD) {
        announceTakeoff();
      }
      const totalFlips = Math.floor(
        (Math.abs(jump.airRotation) + FLIP_TOLERANCE) / TAU,
      );
      if (totalFlips > jump.flipsCompleted) {
        jump.flipsCompleted = totalFlips;
        triggerFlip(totalFlips);
      }
      while (jump.tier < JUMP_STAGES.length) {
        const stage = JUMP_STAGES[jump.tier as number]!;
        if (jump.duration + 0.000001 < stage.time) break;
        triggerJumpTier((jump.tier + 1) as JumpTier);
      }
    } else if (groundedNow && jump.airborne) {
      finishJump(throttle, events.landingSpeed ?? 0);
    }
    const hit = events.landingSpeed ?? 0;
    if (groundedNow && !events.wasGrounded && hit > 2.7 && !jump.landing) {
      addShake(Math.min(0.6, hit * 0.064));
      audio.landing(0, hit);
      particles.spawnDust(car.x - 0.75, car.y + 0.45, -1, car.vx);
      particles.spawnDust(car.x + 0.75, car.y + 0.45, 1, car.vx);
    }
    if (events.wheelGrounded) hasTouchedGround = true;
    updateWheelie(dt);
  }

  if (events.crashed) {
    addShake(1.05);
    takeoffAnnounced = false;
    jump.airborne = false;
    jump.duration = 0;
    jump.tier = 0;
    jump.airRotation = 0;
    jump.flipsCompleted = 0;
    jump.wheelieTime = 0;
    jump.wheelieTick = 0;
    jump.perfectCombo = 0;
    jump.stuntTitle = "";
    jump.stuntSubtitle = "";
    jump.calloutTime = 0;
    jump.flash = 0.4;
    jump.flashColor = "#eb633a";
    setFrameFx("crash", 2, "#eb633a", 1.5);
    particles.spawnShockwave(car.x, car.y, "#eb633a", 5.5);
    particles.spawnJumpBurst(car.x, car.y, 2, "#eb633a");
    audio.crash();
    const rescue = canRescue({ used: rescueUsed, fuel });
    hud.showToast(
      "翻车失控",
      rescue ? `即将救援 · 消耗 ${RESCUE_FUEL_COST} 点燃油` : "本程即将结算",
      "high",
    );
  }

  if (car.crashed) {
    car.crashTimer += dt;
    if (car.crashTimer > CRASH_SETTLE_TIME) {
      if (canRescue({ used: rescueUsed, fuel })) {
        rescueUsed = true;
        respawn("rescue");
        respawned = true;
      } else {
        endRun("crash");
        return;
      }
    }
  }

  if (car.contactCount > 0 && (throttle || brake) && Math.random() < dt * 28) {
    for (let i = 0; i < car.contact.length; i++) {
      if (car.contact[i]) {
        particles.spawnDust(
          car.wheelWorld[i]!.x,
          car.wheelWorld[i]!.y + 0.3,
          i % 2 === 0 ? -1 : 1,
          car.vx,
        );
      }
    }
  }

  if (car.contactCount > 0 && !car.crashed && Math.abs(car.vx) > 2) {
    for (let i = 0; i < car.contact.length; i++) {
      if (!car.contact[i]) continue;
      const wheel = car.wheelWorld[i]!;
      const surface = surfaceAt(wheel.x, stats.gripFactor);
      if (surface.kind === "mud" && Math.random() < dt * 20) {
        particles.spawnMud(wheel.x, wheel.y + 0.28, -1, car.vx);
      } else if (surface.kind === "ice" && Math.random() < dt * 10) {
        particles.spawnSnowSpray(wheel.x, wheel.y + 0.24, -1, car.vx);
      }
    }
  }

  if (nitroActive && !car.crashed && !respawned) {
    nitroExhaustTimer -= dt;
    if (nitroExhaustTimer <= 0) {
      particles.spawnNitroFlame(car, physics.vehicle, 1);
      nitroExhaustTimer = 0.016 + Math.random() * 0.012;
    }
  } else {
    nitroExhaustTimer = 0;
  }

  if (throttle || (canDrive && gasHeld && car.contactCount === 0)) {
    exhaustTimer -= dt;
    if (exhaustTimer <= 0) {
      particles.spawnExhaust(car, physics.vehicle);
      exhaustTimer = 0.055 + Math.random() * 0.05;
    }
  }

  const stage = stageInfoAt(distance);
  if (stage.globalStage > lastStageGlobal) {
    lastStageGlobal = stage.globalStage;
    hud.showToast(
      stage.cycle > 0 ? `第 ${stage.cycle + 1} 周目 · ${stage.name}` : `进入赛段 · ${stage.name}`,
      stage.cycle > 0 ? `${stage.hint} · 地势起伏加剧` : stage.hint,
      "high",
    );
  }

  updateGhost();
  updateMissions(dt);
  updateItems(dt);
  chunkCursor = ensureChunksAhead(car.x, chunkCursor, items);
  particles.update(dt);
  trackRenderer.update(car, dt, physics.vehicle, nitroActive, brake && !physics.isReversing);

  const fuelRatio = fuel / stats.fuelCapacity;
  if (fuelRatio <= LOW_FUEL_RATIO && !lowFuelWarned && !car.crashed) {
    lowFuelWarned = true;
    hud.showToast("燃油告急", "寻找下一个红色油桶", "high");
  }
  if (fuel <= 0 && !car.crashed) {
    emptyTimer += dt;
    if (!emptyWarned) {
      emptyWarned = true;
      hud.showToast("燃油耗尽", "靠惯性寻找下坡", "high");
    }
    const speed = Math.hypot(car.vx, car.vy);
    emptySlowTimer = speed < 0.9 ? emptySlowTimer + dt : 0;
    if (emptySlowTimer >= 1.4 || emptyTimer > 15) {
      endRun("fuel");
      return;
    }
  } else {
    emptySlowTimer = 0;
  }
}

/* ---------- render ---------- */
function render(time: number): void {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.imageSmoothingEnabled = true;
  // Bilinear sampling keeps scrolling layers smooth. Cubic filtering four
  // viewport-size bitmaps can saturate Retina fills even on a short frame.
  ctx.imageSmoothingQuality = "low";
  // The opaque sky covers every pixel; a separate full-resolution clear is
  // redundant, especially on high-DPI screens.

  makeView(time);
  const sceneryDistance = state === "intro" ? titleScreen.previewDistance : distance;
  const stage = stageInfoAt(sceneryDistance);
  const palette = biomePaletteAt(sceneryDistance);
  const baseContext: RenderContext = {
    ctx,
    width: W,
    height: H,
    view,
    time,
    stage,
    palette,
    still: freshRoute,
    quality: activeQuality,
  };
  freshRoute = false;
  const rc = state === "intro" ? homeShowcase.compose(baseContext, physics.vehicle) : baseContext;
  const displayedCar = state === "intro" ? homeShowcase.car : renderCar;
  skyRenderer.draw(rc);
  mountainRenderer.draw(rc, rc.view.x, () => atmosphereRenderer.drawPass(rc));
  terrainRenderer.draw(rc);
  trackRenderer.draw(rc);
  terrainRenderer.drawVents(rc);
  if (state !== "intro") {
    terrainRenderer.drawMarkers(rc);
    if (runConfig.sprintDistance > 0) {
      terrainRenderer.drawSprintFinish(rc, runConfig.sprintDistance);
    }
    itemRenderer.draw(rc, items);
  }

  let radarTarget: {
    screen: GhostScreenPos;
    entry: ActiveGhostEntry;
  } | null = null;
  if (state !== "intro" && activeGhosts.length > 0) {
    for (const entry of activeGhosts) {
      const sprintMs =
        entry.record.mode === "sprint" && entry.record.duration
          ? Math.round(entry.record.duration * 1000)
          : undefined;
      vehicleRenderer.drawGhostMarker(
        rc,
        START_X + entry.record.distance,
        entry.kind,
        entry.record.distance,
        entry.color,
        entry.tag,
        sprintMs,
      );
      if (entry.playback && entry.pose) {
        const screen = vehicleRenderer.drawGhost(
          rc,
          VEHICLES[entry.record.vehicleId],
          entry.pose,
          entry.record,
          entry.kind,
          distance,
          entry.color,
          entry.tag,
        );
        if (
          screen.offscreen &&
          Math.abs(entry.delta) <= GHOST_RADAR_RANGE &&
          (!radarTarget || Math.abs(entry.delta) < Math.abs(radarTarget.entry.delta))
        ) {
          radarTarget = { screen, entry };
        }
      }
    }
  }

  if (state === "intro" && !reducedMotionQuery?.matches) {
    particles.drawIdle(rc, displayedCar, physics.vehicle);
  }
  particles.draw(rc, false);
  if (state === "playing" || state === "paused") {
    if (!reducedMotionQuery?.matches) trackRenderer.drawWake(rc);
    jumpFxRenderer.drawLandingLine(rc, renderCar, jump, physics.vehicle);
    jumpFxRenderer.drawMagnetAura(rc, renderCar, jump);
  }
  vehicleRenderer.draw(rc, displayedCar, physics.vehicle);
  particles.draw(rc, true);
  atmosphereRenderer.drawMotes(rc);
  if (state === "playing" && !reducedMotionQuery?.matches) atmosphereRenderer.drawMotion(rc, renderCar.vx, nitroDriving());
  if (state === "playing" || state === "paused") {
    if (!reducedMotionQuery?.matches) jumpFxRenderer.drawFlash(rc, renderCar, jump);
    jumpFxRenderer.drawCallout(rc, renderCar, jump);
  }
  if (state === "playing" && radarTarget) {
    jumpFxRenderer.drawGhostRadar(
      rc,
      radarTarget.screen.sx,
      radarTarget.screen.sy,
      radarTarget.entry.delta,
      radarTarget.entry.kind,
      radarTarget.entry.color,
      radarTarget.entry.tag,
    );
  }
  atmosphereRenderer.drawGrain(rc);
}

/* ---------- frame loop ---------- */
function hasCoveringOverlay(): boolean {
  return (
    garage.isOpen ||
    titleScreen.isOpen ||
    overlays.isNoticeOpen() ||
    !overlays.challenge.classList.contains("is-hidden") ||
    !overlays.poster.classList.contains("is-hidden")
  );
}

function shouldAnimateScene(): boolean {
  if (document.hidden) return false;
  if (state === "playing") return true;
  if (hasCoveringOverlay()) return false;
  if (state === "paused") return false;
  if (state === "over") return overSettleTimer > 0;
  return !(reducedMotionQuery?.matches ?? false);
}

function shouldContinueLoop(): boolean {
  if (document.hidden) return false;
  if (shouldAnimateScene()) return true;
  return garage.isOpen && !garage.prefersReducedMotion;
}

function scheduleFrame(): void {
  if (rafId !== 0 || document.hidden) return;
  rafId = requestAnimationFrame(frame);
}

function requestSceneRefresh(): void {
  sceneDirty = true;
  scheduleFrame();
}

function frame(now: number): void {
  rafId = 0;
  if (document.hidden) {
    audio.updateEngine(false, false, 0, false);
    return;
  }
  if (!lastFrame) lastFrame = now;
  const rawDeltaMs = now - lastFrame;
  const dt = clamp(rawDeltaMs / 1000, 0, 0.05);
  lastFrame = now;

  const animateScene = shouldAnimateScene();
  if (state === "playing") {
    if ((save.graphicsQuality ?? "auto") === "auto" && qualityMonitor.recordFrame(rawDeltaMs)) {
      syncQualityUi();
      resize();
    }
    accumulator += dt;
    let steps = 0;
    const maxSteps = activeQuality.maxSimSteps;
    while (accumulator >= GOAL_STEP && steps < maxSteps && state === "playing") {
      simulate(GOAL_STEP);
      accumulator -= GOAL_STEP;
      steps++;
    }
    if (steps === maxSteps) accumulator = 0;
    hud.update(snapshot());
    if (tuningPanel.isOpen) {
      tuningPanel.updateTelemetry({
        speedKmh: Math.abs(car.vx) * 3.6,
        slopeDeg: (Math.atan(slopeAt(car.x)) * 180) / Math.PI,
        segmentKind: segmentKindAt(car.x),
        cameraWidth: effectiveCameraWidth(W, camera.scale, save.cameraWidth),
      });
    }
  } else if (animateScene) {
    sceneTime += dt;
    if (state === "over") overSettleTimer = Math.max(0, overSettleTimer - dt);
    particles.update(dt);
  }

  if (animateScene || sceneDirty) {
    sceneDirty = false;
    syncRenderCar();
    if (animateScene) updateCamera(dt);
    render(sceneTime);
  }

  const engineAlive = state === "playing" && !car.crashed && fuel > 0;
  const revving =
    engineAlive &&
    ((readGas() && !readBrake()) || (readBrake() && physics.isReversing));
  audio.updateEngine(
    engineAlive,
    revving,
    Math.abs(car.vx),
    nitroDriving(),
    runConfig.vehicleId,
    engineAlive ? {
      grounded: car.contactCount > 0,
      braking: readBrake() && !physics.isReversing,
      surface: surfaceAt(car.x, stats.gripFactor).kind,
      biome: stageInfoAt(distance).id,
    } : undefined,
  );
  if (garage.isOpen) garage.tick(now / 1000);

  if (shouldContinueLoop() || sceneDirty) {
    scheduleFrame();
  } else if (rafId === 0) {
    lastFrame = 0;
  }
}

/* ---------- garage / meta ---------- */
const garage = new GarageModal(save, {
  onAction: (kind) => {
    persistSave(save, true);
    if (kind === "upgrade") audio.upgrade();
    else if (kind === "unlock") audio.unlock();
    else audio.select();
    hud.updateMeta(save.best, save.coins);
    hud.update(snapshot(), true);
    if (kind !== "upgrade" && state === "intro") {
      runConfig = resolveRunConfig("standard");
      resetRun();
      snapCamera();
      challengeController.updateModeUi();
      requestSceneRefresh();
    }
  },
  onClose: () => {
    hud.updateMeta(save.best, save.coins);
    hud.update(snapshot(), true);
    requestSceneRefresh();
  },
});

function openGarage(): void {
  if (state === "playing") return;
  audio.ensure();
  const fairLocked =
    state === "over" &&
    (runMode === "daily" ||
      runMode === "sprint" ||
      (runMode === "challenge" &&
        (runConfig.recordMode === "daily" || runConfig.recordMode === "sprint")));
  garage.open(
    fairLocked
      ? "当前为每日公平赛（锁定官方车型与全 Lv.5 规格）；此处的选车与改装仅对常规赛及常规战书生效。"
      : undefined,
  );
}

/* ---------- events ---------- */
function isFormControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

function handleKeyDown(event: KeyboardEvent): void {
  const code = event.code;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const targetTag = target?.tagName;
  const activatesButton = code === "Enter" || code === "NumpadEnter" || code === "Space";
  if (event.repeat) {
    // A held Enter must not activate the next button after a focus change.
    if (targetTag === "BUTTON" && activatesButton) event.preventDefault();
    return;
  }

  if (garage.isOpen) {
    if (code === "Escape" || code === "KeyG") {
      event.preventDefault();
      garage.close();
    } else if (code === "ArrowLeft") {
      event.preventDefault();
      garage.cycle(-1);
    } else if (code === "ArrowRight") {
      event.preventDefault();
      garage.cycle(1);
    }
    return;
  }

  if (code === "Tab") return;

  if (titleScreen.isOpen) {
    if (code === "Escape") {
      event.preventDefault();
      titleScreen.close();
    }
    return;
  }

  if (overlays.isNoticeOpen()) {
    const focusOnTab =
      document.activeElement instanceof HTMLElement &&
      document.activeElement.classList.contains("notice-tab");
    if (code === "Escape") {
      event.preventDefault();
      overlays.hideNotice();
    } else if (
      (code === "Enter" || code === "NumpadEnter") &&
      !focusOnTab
    ) {
      event.preventDefault();
      overlays.hideNotice();
    }
    return;
  }

  const challengeOpen = !overlays.challenge.classList.contains("is-hidden");
  const posterOpen = !overlays.poster.classList.contains("is-hidden");
  if (challengeOpen || posterOpen) {
    if (code === "Escape") {
      event.preventDefault();
      if (posterOpen) overlays.hidePoster();
      else overlays.hideChallenge();
    }
    return;
  }

  if (targetTag === "SUMMARY" && activatesButton) return;

  if (isFormControl(event.target)) {
    if (code === "Escape") {
      if (state === "paused") {
        event.preventDefault();
        resumeGame();
      } else if (event.target instanceof HTMLElement) {
        event.target.blur();
      }
    }
    return;
  }

  if (code === "Backquote") {
    event.preventDefault();
    tuningPanel.toggle();
    return;
  }

  if (code === "KeyN" && state === "intro") {
    event.preventDefault();
    noticeModal.open();
    return;
  }

  if (state === "intro" && ["Enter", "Space", "KeyD", "ArrowRight"].includes(code)) {
    if ((targetTag === "BUTTON" && activatesButton) || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    startRun("standard");
    if (code !== "Enter") {
      keys[code] = true;
      syncPedalKeys(code);
    }
    return;
  }
  if (code === "Enter" && state === "over" && targetTag !== "BUTTON") {
    event.preventDefault();
    startRun();
    return;
  }
  if (code === "Enter" && state === "paused" && targetTag !== "BUTTON") {
    event.preventDefault();
    resumeGame();
    return;
  }
  if (code === "KeyM") {
    event.preventDefault();
    audio.ensure();
    audio.toggleMuted();
    return;
  }
  if (code === "KeyF") {
    event.preventDefault();
    void handleToggleFullscreen();
    return;
  }
  if (state === "intro" || state === "playing" || state === "paused") {
    if (code === "BracketLeft" || code === "Minus") {
      event.preventDefault();
      stepCameraWidth(-CAMERA_WIDTH_STEP);
      return;
    }
    if (code === "BracketRight" || code === "Equal") {
      event.preventDefault();
      stepCameraWidth(CAMERA_WIDTH_STEP);
      return;
    }
  }
  if (code === "KeyP" || code === "Escape") {
    if (state === "playing") {
      event.preventDefault();
      pauseGame();
    } else if (state === "paused") {
      event.preventDefault();
      resumeGame();
    }
    return;
  }
  if (code === "KeyR") {
    if (state === "paused" || state === "over") {
      event.preventDefault();
      startRun();
    } else if (state === "playing") {
      event.preventDefault();
      const now = performance.now();
      if (restartArmedAt !== null && now - restartArmedAt <= RESTART_CONFIRM_WINDOW_MS) {
        restartArmedAt = null;
        startRun();
      } else {
        restartArmedAt = now;
        hud.showToast("再按一次 R 重开本程", "防止误触 · 1.4 秒内确认", "high");
      }
    }
    return;
  }
  if (code === "KeyH" && (state === "paused" || state === "over")) {
    event.preventDefault();
    goHome();
    return;
  }
  if (code === "KeyG" && (state === "intro" || state === "over")) {
    event.preventDefault();
    openGarage();
    return;
  }
  // Tab-focused HUD controls keep native activation. Pointer clicks release focus.
  if (state === "playing" && targetTag === "BUTTON" && activatesButton) {
    if (target?.closest(".hud-tools")) return;
    if (code !== "Space") {
      event.preventDefault();
      return;
    }
  }
  if (
    state !== "playing" &&
    targetTag === "BUTTON" &&
    (code === "Space" || code === "Enter")
  ) {
    return;
  }
  if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(code)) {
    event.preventDefault();
  }
  keys[code] = true;
  syncPedalKeys(code);
}

function syncPedalKeys(code: string): void {
  if (state !== "playing") return;
  if (["ArrowRight", "KeyD", "Space"].includes(code)) byId("gasBtn").classList.toggle("is-pressed", readGas());
  if (["ArrowLeft", "KeyA"].includes(code)) byId("brakeBtn").classList.toggle("is-pressed", readBrake());
}

function handleKeyUp(event: KeyboardEvent): void {
  keys[event.code] = false;
  syncPedalKeys(event.code);
}

function bindPedal(button: HTMLElement, name: "gas" | "brake"): void {
  const active = pedalPointers[name];
  const press = (event: PointerEvent): void => {
    event.preventDefault();
    audio.ensure();
    active.add(event.pointerId);
    touch[name] = true;
    button.classList.add("is-pressed");
    try {
      button.setPointerCapture(event.pointerId);
    } catch (_) {
      /* pointer capture is best-effort */
    }
  };
  const release = (event?: PointerEvent): void => {
    if (event && event.pointerId != null) {
      active.delete(event.pointerId);
      try {
        button.releasePointerCapture(event.pointerId);
      } catch (_) {
        /* already released */
      }
    } else {
      active.clear();
    }
    if (active.size === 0) {
      touch[name] = false;
      button.classList.toggle("is-pressed", name === "gas" ? readGas() : readBrake());
    }
  };
  button.addEventListener("pointerdown", press);
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("lostpointercapture", release);
  button.addEventListener("contextmenu", (event) => event.preventDefault());
}

/* ---------- boot ---------- */
let lastStorageToastAt = 0;

function updateStorageStatus(): void {
  const report = getSaveReport();
  const message = report.writeConflict
    ? "存档由另一页面占用或已更新。本页进度仅暂存，关闭其他游戏页后刷新可重新读取。"
    : report.preserveRawPrimary
      ? "本页进度仅暂存。检查浏览器的本地存储设置后再刷新。"
      : "";
  const homeStatus = byId("homeSaveStatus");
  const hudStatus = byId("hudSaveStatus");
  if (homeStatus.textContent !== message) homeStatus.textContent = message;
  homeStatus.hidden = !message;
  hudStatus.hidden = !message;
  hudStatus.title = message;
}

function notifyStorageError(kind: StorageErrorKind): void {
  updateStorageStatus();
  if (kind === "write-conflict") {
    hud.showToast("本页进度仅暂存", "另一页面正在使用存档或已写入新进度", "high");
    return;
  }
  const now = performance.now();
  if (lastStorageToastAt && now - lastStorageToastAt < 6000) return;
  lastStorageToastAt = now;
  hud.showToast(
    "存档写入受限",
    "本地存储空间不足或已禁用，当前进度仅保存在内存中",
    "high",
  );
}

function boot(): void {
  onStorageError(notifyStorageError);
  syncQualityUi();
  syncFullscreenUi();
  resize();
  atmosphereRenderer.init(ctx);

  document.body.classList.toggle("is-muted", save.muted);
  hud.setMuted(save.muted);
  hud.setCameraWidth(
    save.cameraWidth,
    effectiveCameraWidth(W, camera.scale, save.cameraWidth),
  );
  hud.updateMeta(save.best, save.coins);

  overlays.hidePause();
  overlays.hideResult();
  overlays.hideChallenge();
  overlays.hidePoster();
  overlays.hideNotice();
  overlays.showIntro();
  noticeModal.updateBadge();
  updateHomeModes();

  state = "intro";
  hud.setMode("intro");
  hud.setModeChip("", "standard");
  resetRun();
  snapCamera();
  hud.update(snapshot(), true);
  missionBoard.sync(save.missions, true);
  hud.hideToast();
  const startupReport = getSaveReport();
  updateStorageStatus();
  if (startupReport.writeConflict) {
    notifyStorageError("write-conflict");
  } else if (startupReport.storageReadBlocked) {
    lastStorageToastAt = performance.now();
    hud.showToast(
      "本地存档受限",
      "浏览器禁止读取存储，将以只读内存模式运行并保留原存档",
      "high",
    );
  } else if (startupReport.corruptRecovered) {
    if (startupReport.writeFailed) lastStorageToastAt = performance.now();
    hud.showToast(
      startupReport.backupSaved ? "异常存档已备份" : "本地存档需要恢复",
      startupReport.preserveRawPrimary || startupReport.writeFailed
        ? "已保留现有数据，本页进度暂存于内存"
        : "恢复数据已写入本地存档",
      "high",
    );
  } else if (startupReport.writeFailed) {
    lastStorageToastAt = performance.now();
    hud.showToast(
      "存档写入受限",
      "初始存档写入或迁移失败（存储空间不足或已禁用），当前仅保存在内存中",
      "high",
    );
  } else if (startupReport.recordsReset) {
    hud.showToast("新版纪录已启用", "旧纪录已保留在原始存档中，金币和车库进度不变", "high");
  } else if (startupReport.repairedFields.length > 0) {
    hud.showToast(
      "存档字段已修复",
      "检测到异常数值或记录，其余有效进度已保留",
      "high",
    );
  } else {
    challengeController.notifyInvalidBootHash();
  }

  // Prime the same item sprites the race uses, after the title's first paint.
  // The small guide illustration is retained for subsequent visits.
  const drawKey = () => itemRenderer.drawKey(byId<HTMLCanvasElement>("pickupKey"));
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(drawKey, { timeout: 700 });
  else window.setTimeout(drawKey, 0);
  onOverlayStackChange(requestSceneRefresh);
  reducedMotionQuery?.addEventListener?.("change", requestSceneRefresh);
  if (typeof document !== "undefined" && document.fonts) {
    document.fonts.ready.then(requestSceneRefresh).catch(() => {});
  }
  requestSceneRefresh();
}

window.addEventListener("keydown", handleKeyDown, { passive: false });
window.addEventListener("keyup", handleKeyUp);
window.addEventListener("blur", clearPressed);
window.addEventListener("pagehide", () => {
  flushSave();
  releaseSaveWriter();
});
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) return;
  void acquireSaveWriter().then(() => {
    flushSave();
    updateStorageStatus();
  });
});
window.addEventListener("storage", (event) => {
  if (event.key === SAVE_KEY || event.key === null) checkSaveForConflict();
});
window.addEventListener("hashchange", () => challengeController.handleHashChange());

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    flushSave();
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrame = 0;
    audio.updateEngine(false, false, 0, false);
    audio.setBackgrounded(true);
    if (state === "playing") pauseGame();
    return;
  }
  audio.setBackgrounded(false);
  if (state === "intro") updateHomeModes();
  requestSceneRefresh();
});
window.addEventListener("focus", () => {
  if (state === "intro") updateHomeModes();
});
window.setInterval(() => {
  if (state === "intro") updateHomeModes();
}, 30_000);

byId("startBtn").addEventListener("click", () => startRun("standard"));
byId("dailyBtn").addEventListener("click", () => startRun("daily"));
document.getElementById("sprintBtn")?.addEventListener("click", () => startRun("sprint"));
byId("challengeBtn").addEventListener("click", () =>
  challengeController.openChallengeModal(),
);
byId("challengeStartBtn").addEventListener("click", () =>
  startRun("challenge"),
);
byId("challengeClearBtn").addEventListener("click", () =>
  challengeController.clearLoadedChallenge(),
);
byId("challengeLoadBtn").addEventListener("click", () =>
  challengeController.loadFromInput(),
);
byId("challengeCloseBtn").addEventListener("click", () =>
  overlays.hideChallenge(),
);
byId("copyChallengeBtn").addEventListener("click", () =>
  void challengeController.copyChallengeLink(),
);
byId("posterBtn").addEventListener("click", () =>
  void challengeController.openPoster(),
);
byId("posterDownloadBtn").addEventListener("click", () =>
  challengeController.downloadPoster(),
);
byId("posterCopyBtn").addEventListener("click", () =>
  void challengeController.copyChallengeLink(),
);
byId("posterCloseBtn").addEventListener("click", () =>
  overlays.hidePoster(),
);
byId("pauseBtn").addEventListener("click", (event) => {
  if ((event as MouseEvent).detail > 0) (event.currentTarget as HTMLElement).blur();
  pauseGame();
});
byId("resumeBtn").addEventListener("click", resumeGame);
byId("pauseRestartBtn").addEventListener("click", () => startRun());
byId("pauseHomeBtn").addEventListener("click", goHome);
byId("againBtn").addEventListener("click", () => startRun());
byId("homeBtn").addEventListener("click", goHome);
byId("muteBtn").addEventListener("click", (event) => {
  audio.ensure();
  audio.toggleMuted();
  if ((event as MouseEvent).detail > 0) (event.currentTarget as HTMLElement).blur();
});
byId("pauseMuteBtn").addEventListener("click", () => {
  audio.ensure();
  audio.toggleMuted();
});
byId("fovBtn").addEventListener("click", (event) => {
  cycleCameraPreset();
  if ((event as MouseEvent).detail > 0) (event.currentTarget as HTMLElement).blur();
});
canvas.addEventListener("contextmenu", (event) => event.preventDefault());
for (const id of ["introFovRange", "pauseFovRange"] as const) {
  const input = byId<HTMLInputElement>(id);
  const apply = (): void => setCameraWidth(Number(input.value));
  input.addEventListener("input", apply);
  input.addEventListener("change", apply);
}
byId("introFovDecBtn").addEventListener("click", () =>
  stepCameraWidth(-CAMERA_WIDTH_STEP),
);
byId("introFovIncBtn").addEventListener("click", () =>
  stepCameraWidth(CAMERA_WIDTH_STEP),
);
byId("introFovResetBtn").addEventListener("click", () =>
  setCameraWidth(DEFAULT_CAMERA_WIDTH, { announce: true, sound: true }),
);
byId("pauseFovDecBtn").addEventListener("click", () =>
  stepCameraWidth(-CAMERA_WIDTH_STEP),
);
byId("pauseFovIncBtn").addEventListener("click", () =>
  stepCameraWidth(CAMERA_WIDTH_STEP),
);
byId("pauseFovResetBtn").addEventListener("click", () =>
  setCameraWidth(DEFAULT_CAMERA_WIDTH, { announce: true, sound: true }),
);
byId("garageHomeBtn").addEventListener("click", openGarage);
byId("resultUpgradeBtn").addEventListener("click", openGarage);
for (const id of ["homeFullscreenBtn", "hudFullscreenBtn", "pauseFullscreenBtn"] as const) {
  document.getElementById(id)?.addEventListener("click", (event) => {
    if ((event as MouseEvent).detail > 0) (event.currentTarget as HTMLElement).blur();
    void handleToggleFullscreen();
  });
}
document.addEventListener("fullscreenchange", () => {
  syncFullscreenUi();
  resize();
  snapCamera();
  requestSceneRefresh();
});
document.getElementById("settingsQualityBtn")?.addEventListener("click", () => {
  audio.ensure();
  audio.select();
  save.graphicsQuality = nextQualitySetting(save.graphicsQuality ?? "auto");
  if (save.graphicsQuality === "auto") qualityMonitor.reset();
  syncQualityUi();
  resize();
  persistSave(save, true);
  requestSceneRefresh();
});
document.getElementById("settingsTuningBtn")?.addEventListener("click", () => {
  titleScreen.close();
  tuningPanel.open();
});

bindPedal(byId("gasBtn"), "gas");
bindPedal(byId("brakeBtn"), "brake");

function handleResize(): void {
  resize();
  snapCamera();
  requestSceneRefresh();
}
window.addEventListener("resize", handleResize);
window.addEventListener("orientationchange", handleResize);
window.visualViewport?.addEventListener("resize", handleResize);
window.visualViewport?.addEventListener("scroll", handleResize);

boot();
