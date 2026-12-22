import { AudioController } from "./audio/AudioController";
import {
  settleChaseBest,
  stepChase,
} from "./chase";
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
  CAGE_BOUNCE_SPEED,
  CAMERA_WIDTH_STEP,
  CHALLENGE_WIN_BOUNTY,
  CRASH_SETTLE_TIME,
  DEFAULT_CAMERA_WIDTH,
  FLIP_TOLERANCE,
  GHOST_MIN_OVERTAKE,
  GOAL_STEP,
  JUMP_STAGES,
  LOW_FUEL_RATIO,
  LUNAR_THRUST_COST,
  RESCUE_FUEL_COST,
  RESPAWN_FUEL_COST,
  SAVE_KEY,
  STAGE_LENGTH,
  START_X,
  STUCK_RECOVER_TIME,
  TIPPED_MAX_SPEED,
  TIPPED_MAX_SPIN,
  TIPPED_ROLL,
  TIPPED_SETTLE_TIME,
  VEHICLES,
} from "./constants";
import {
  refreshDaily,
  settleDaily,
  settleSprint,
  utcDateKey,
} from "./daily";
import { InputController } from "./game/InputController";
import {
  buildActiveGhosts,
  buildHudSnapshot,
  createRunSession,
  resetRunSession,
  settleCareer,
  settleMapBest,
  syncEarnedMaps,
  resolveRunConfig as resolveRunConfigFor,
  type ActiveGhostEntry,
  type RunConfig,
} from "./game/RunState";
import { StuntSystem } from "./game/StuntSystem";
import { WorldRenderer } from "./game/WorldRenderer";
import { evaluatePackRanking } from "./ghost/GhostPack";
import {
  compactGhost,
  GhostRecorder,
  encodeGhostCode,
  ghostProgress,
} from "./ghost/GhostSystem";
import { ensureChunksAhead } from "./items";
import { syncUnlockedLiveries } from "./liveries";
import {
  MissionTracker,
  missionTitle,
  settleCompletedMissions,
} from "./missions";
import { MAPS } from "./physics/maps";
import type { WorkshopConfig } from "./workshop";
import { deriveBuildStats, nitroCapacity } from "./physics/parts";
import {
  compileRogueliteMutators,
  drawDraftChoices,
  getRogueliteCard,
  settleRogueliteBest,
  type RogueliteCard,
} from "./roguelite";
import {
  evaluateTrial,
  getTrial,
  isTierUnlocked,
  nextTrialId,
  settleTrialResult,
  MEDAL_META,
  type TrialDefinition,
} from "./trials";
import { VehiclePhysics } from "./physics/VehiclePhysics";
import { stageInfoAt, surfaceAt } from "./physics/biomes";
import { bridgeAt, bridgeY, contactSlope, windAt } from "./physics/crossings";
import { fuelBurnRate, remainingNitro, requestNitro } from "./physics/fuel";
import { canRescue, recoveryPosition } from "./physics/recovery";
import { getWorldMap, segmentKindAt, setWorldSeed } from "./physics/terrain";
import { geothermalLiftAt, stepTrackProps } from "./physics/trackProps";
import { isLiveTuningModified, onLiveTuningChange } from "./physics/tuning";
import {
  AdaptiveQualityMonitor,
  RENDER_QUALITY_LABELS,
  nextQualitySetting,
  resolveQualityProfile,
  type RenderQualityProfile,
} from "./render/RenderQuality";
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
  GameState,
  GhostRecord,
  HudSnapshot,
  JumpTier,
  RunEndReason,
  RunMode,
  RunResult,
  VehicleStats,
  ViewState,
} from "./types";
import { ActionHallModal } from "./ui/ActionHallModal";
import { ChallengeController, type RunSummary } from "./ui/ChallengeController";
import { DraftModal } from "./ui/DraftModal";
import { GarageModal } from "./ui/GarageModal";
import { HudController } from "./ui/HudController";
import { MapSelectModal } from "./ui/MapSelectModal";
import { MissionBoard } from "./ui/MissionBoard";
import { NoticeModal } from "./ui/NoticeModal";
import { Overlays, onOverlayStackChange } from "./ui/Overlays";
import { TitleScreen } from "./ui/TitleScreen";
import { TrialsModal } from "./ui/TrialsModal";
import { TuningPanel } from "./ui/TuningPanel";
import {
  applyViewportCss,
  isFullscreenActive,
  readViewportMetrics,
  toggleFullscreenLandscape,
} from "./ui/ViewportController";
import { byId } from "./ui/dom";
import { clamp, formatRaceTime, lerp, TAU } from "./utils";

/* ---------- canvas / core controllers ---------- */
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
const worldRenderer = new WorldRenderer();
const ghostRecorder = new GhostRecorder();

const audio = new AudioController(save.muted, (muted) => {
  save.muted = muted;
  persistSave(save, true);
  hud.setMuted(muted);
});

const titleScreen = new TitleScreen(audio, () =>
  missionBoard.sync(save.missions, true),
);

const mapSelect = new MapSelectModal(save, audio, (id) => {
  if (state !== "intro") return;
  if (getWorldMap() !== id && !reducedMotionQuery?.matches) {
    // Cross-fade a single CSS-resolution still, not a second running world.
    const still = byId<HTMLCanvasElement>("previewStill");
    if (still.width !== W) still.width = W;
    if (still.height !== H) still.height = H;
    still.getContext("2d")?.drawImage(canvas, 0, 0, W, H);
    still.getAnimations?.().forEach(effect => effect.cancel());
    still.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: "ease-out" });
  }
  setWorldSeed(0, undefined, id);
  freshRoute = true;
  hud.updateMeta(save.mapBests[id] ?? 0, save.coins);
  challengeController.updateModeUi();
  actionHall.sync();
  requestSceneRefresh();
});

const tuningPanel = new TuningPanel({
  getCameraWidth: () => save.cameraWidth,
  onCopyResult: (ok) => {
    hud.showToast(
      ok ? "调参 JSON 已复制" : "复制失败",
      ok ? "可直接粘贴发给 AI 固化手感参数" : "请检查剪贴板权限",
    );
  },
  onChange: () => {
    requestSceneRefresh();
  },
});

const challengeController = new ChallengeController({
  save,
  audio,
  hud,
  overlays,
});

let activeTrial: TrialDefinition | null = null;

const draftModal = new DraftModal();

const trialsModal = new TrialsModal(save, audio, (trial) => {
  activeTrial = trial;
  startRun("trial");
});

const actionHall = new ActionHallModal(save, audio, {
  onStartRoguelite: () => startRun("roguelite"),
  onStartChase: () => startRun("chase"),
  onStartWorkshop: (rules) => startRun("workshop", rules),
  onOpenChallenge: () => challengeController.openChallengeModal(),
});

const noticeModal = new NoticeModal({
  save,
  audio,
  overlays,
  canOpen: () =>
    state === "intro" &&
    !garage.isOpen &&
    !titleScreen.isOpen &&
    !mapSelect.isOpen &&
    !trialsModal.isOpen &&
    !actionHall.isOpen &&
    !draftModal.isOpen &&
    overlays.challenge.classList.contains("is-hidden"),
});

/* ---------- physics & run session ---------- */
function resolveRunConfig(
  mode: RunMode,
  rivals?: readonly GhostRecord[],
  trial?: TrialDefinition | null,
  workshop?: WorkshopConfig,
): RunConfig {
  if (mode === "daily" || mode === "sprint") refreshDailyBoard();
  return resolveRunConfigFor(save, mode, rivals, trial, workshop);
}

let runMode: RunMode = "standard";
let runConfig: RunConfig = resolveRunConfig("standard");

const physics = new VehiclePhysics(VEHICLES[save.selectedVehicle]);
const car = physics.car;
let stats: VehicleStats = deriveBuildStats(runConfig.upgrades, runConfig.parts);
const session = createRunSession(stats.fuelCapacity);
onLiveTuningChange(() => {
  // Latch even when a slider is restored before the next simulation tick.
  if ((state === "playing" || state === "paused") && isLiveTuningModified()) session.runCustomTuned = true;
});

const renderCar: CarState = { ...car, trailer: undefined };
const previousCar = { x: car.x, y: car.y, angle: car.angle, vx: car.vx };
const previousTrailer = { x: 0, y: 0, angle: 0 };

const stunts = new StuntSystem({
  save,
  session,
  car,
  getVehicleId: () => runConfig.vehicleId,
  getStats: () => stats,
  getMutators: () => session.mutators,
  onGatePass: () => {
    session.gatesPassed++;
  },
  audio,
  hud,
  particles: worldRenderer.particles,
  addShake,
});

const input = new InputController({
  getState: () => state,
  isGarageOpen: () => garage.isOpen,
  closeGarage: () => garage.close(),
  cycleGarage: (delta) => garage.cycle(delta),
  isMapOpen: () => mapSelect.isOpen,
  closeMap: () => mapSelect.close(),
  cycleMap: delta => mapSelect.cycle(delta),
  isTitleOpen: () => titleScreen.isOpen,
  closeTitle: () => titleScreen.close(),
  isNoticeOpen: () => overlays.isNoticeOpen(),
  closeNotice: () => overlays.hideNotice(),
  openNotice: () => noticeModal.open(),
  isChallengeOpen: () => !overlays.challenge.classList.contains("is-hidden"),
  closeChallenge: () => overlays.hideChallenge(),
  isPosterOpen: () => !overlays.poster.classList.contains("is-hidden"),
  closePoster: () => overlays.hidePoster(),
  isActionHallOpen: () => actionHall.isOpen,
  closeActionHall: () => actionHall.close(),
  isTrialsOpen: () => trialsModal.isOpen,
  closeTrials: () => trialsModal.close(),
  isDraftOpen: () => draftModal.isOpen,
  selectDraftIndex: (index) => draftModal.selectIndex(index),
  isInstantRestartMode: () => runMode === "trial",
  toggleTuning: () => tuningPanel.toggle(),
  startRun: (mode) => startRun(mode),
  pauseGame,
  resumeGame,
  goHome,
  openGarage,
  ensureAudio: () => audio.ensure(),
  toggleMuted: () => audio.toggleMuted(),
  toggleFullscreen: () => void handleToggleFullscreen(),
  stepCameraWidth,
  showRestartConfirm: () =>
    hud.showToast("再按一次 R 重开本程", "防止误触 · 1.4 秒内确认", "high"),
  onBoostMove: (position) => {
    save.boostPos = position;
    persistSave(save, true);
  },
});

/* ---------- camera / viewport / quality ---------- */
function nitroDriving(): boolean {
  return state === "playing" && session.nitroActive && !car.crashed && session.fuel > 0;
}

function targetCamera(): CameraState {
  return computeTargetCamera(
    state,
    W,
    H,
    camera.scale,
    baseScale,
    renderCar,
    nitroDriving(),
    session.mutators,
  );
}

function syncNitroUi(): void {
  const assist = save.autoNitroAssist;
  const button = byId("settingsNitroBtn");
  button.textContent = `自动氮气辅助：${assist ? "开" : "关"}`;
  button.setAttribute("aria-pressed", String(assist));
  const boost = byId("boostBtn");
  const { vehicleId } = runConfig;
  const skill = vehicleId === "glider" ? { key: "GLIDE", label: "滑翔", hint: "空中按住滑翔" }
    : vehicleId === "hopper" ? { key: "HOP", label: "弹跳", hint: "接地点按弹跳，外圈显示冷却进度" }
    : vehicleId === "lunar" ? { key: "THRUST", label: "推进", hint: "空中按住消耗氮气微推" }
    : null;
  boost.hidden = assist && !skill;
  if (skill) boost.dataset.skill = skill.key;
  else delete boost.dataset.skill;
  boost.querySelector("span")!.textContent = skill?.label ?? "氮气";
  boost.querySelector("small")!.textContent = skill?.key ?? "SHIFT";
  const hint = [skill?.hint, assist ? "接地踩油门自动喷氮气" : "接地配合油门按住喷氮气"].filter(Boolean).join("，");
  boost.setAttribute("aria-label", hint);
  boost.title = `${hint} · Shift / W / ↑ · 可拖动`;
  if (save.boostPos) {
    boost.style.setProperty("--boost-inset", `${save.boostPos.inset}px`);
    boost.style.setProperty("--boost-lift", `${save.boostPos.lift}px`);
  }
}

function syncQualityUi(): void {
  const setting = save.graphicsQuality ?? "auto";
  activeQuality = resolveQualityProfile(setting, qualityMonitor.tier);
  const btn = document.getElementById("settingsQualityBtn");
  if (btn) {
    const suffix =
      setting === "auto" ? `（${RENDER_QUALITY_LABELS[activeQuality.tier]}）` : "";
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

function rememberPose(): void {
  previousCar.x = car.x;
  previousCar.y = car.y;
  previousCar.angle = car.angle;
  previousCar.vx = car.vx;
  if (car.trailer) {
    previousTrailer.x = car.trailer.x;
    previousTrailer.y = car.trailer.y;
    previousTrailer.angle = car.trailer.angle;
  }
}

function snapVisualCar(): void {
  rememberPose();
  syncRenderCar();
}

function syncRenderCar(): void {
  const alpha = state === "playing" ? clamp(accumulator / GOAL_STEP, 0, 1) : 1;
  // Keep the articulated pose separate: interpolation must never write into the solver.
  const trailer = renderCar.trailer;
  Object.assign(renderCar, car);
  renderCar.trailer = undefined;
  if (car.trailer) {
    const t = Object.assign(trailer ?? {}, car.trailer);
    t.x = lerp(previousTrailer.x, car.trailer.x, alpha);
    t.y = lerp(previousTrailer.y, car.trailer.y, alpha);
    t.angle = lerp(previousTrailer.angle, car.trailer.angle, alpha);
    renderCar.trailer = t;
  }
  renderCar.hopCooldown = car.hopCooldown;
  renderCar.x = lerp(previousCar.x, car.x, alpha);
  renderCar.y = lerp(previousCar.y, car.y, alpha);
  renderCar.angle = lerp(previousCar.angle, car.angle, alpha);
  renderCar.vx = lerp(previousCar.vx, car.vx, alpha);
}

/* ---------- run lifecycle ---------- */
function refreshDailyBoard(): void {
  if (refreshDaily(save)) persistSave(save, true);
}

function updateHomeModes(): void {
  refreshDailyBoard();
  challengeController.updateModeUi();
  trialsModal.syncBadge();
  actionHall.sync();
}

function settleMissions(): void {
  if (session.workshop) return;
  const nextCompleted = settleCompletedMissions(
    missionTracker,
    save.completedMissions,
  );
  if (nextCompleted !== save.completedMissions) {
    save.completedMissions = nextCompleted;
    persistSave(save, true);
  }
}

function snapshot(): HudSnapshot {
  return buildHudSnapshot({
    session,
    save,
    runMode,
    runConfig,
    fuelCapacity: stats.fuelCapacity,
    speed: car.vx,
    state,
    crashed: car.crashed,
    hopCooldown: car.hopCooldown,
    crates: car.trailer?.crates,
    viewportWidth: W,
    cameraScale: camera.scale,
  });
}

function resetRun(): void {
  // Cover restart and home as well as normal settlement, without paying twice.
  // Settle using the *prior* session's own countCareerDistance flag so switching
  // runMode (e.g. goHome() -> "standard") can never leak trial/roguelite metres.
  if (settleCareer(save, session, 0, { countSprintFinish: false })) {
    persistSave(save, true);
  }
  settleMissions();
  const config = VEHICLES[runConfig.vehicleId];
  stats = deriveBuildStats(runConfig.upgrades, runConfig.parts);
  if (runConfig.mutators.oneDropFuel) stats.fuelCapacity = 1;
  syncNitroUi();
  setWorldSeed(runConfig.seed, runConfig.terrainVersion, runConfig.mapId, runConfig.mutators);
  freshRoute = true;
  physics.setVehicle(config);
  physics.reset();

  shake = 0;
  resetRunSession(
    session,
    stats.fuelCapacity,
    isLiveTuningModified(),
    buildActiveGhosts(runConfig),
    runConfig,
  );
  session.countCareerDistance = !session.workshop && runMode !== "roguelite" && runMode !== "trial";
  session.rogueliteSeed = ((Date.now() ^ Math.imul(save.totalDistance + 1, 0x9e3779b1)) >>> 0) || 1;
  hud.syncImpactFrame(session.frameFx);

  ghostRecorder.reset({
    mode: runConfig.recordMode,
    mutatorMask: runConfig.workshop?.mutatorMask,
    workshopSprint: runConfig.workshop?.workshopSprint,
    seed: runConfig.seed,
    mapId: runConfig.mapId,
    terrainVersion: runConfig.terrainVersion,
    dateKey: runConfig.dateKey,
    vehicleId: runConfig.vehicleId,
  });

  worldRenderer.clearTransient();
  session.chunkCursor = ensureChunksAhead(car.x, 0, session.items, session.mutators);
  snapVisualCar();
  hud.setModeChip(
    runMode === "standard" ? "" : runConfig.modeLabel,
    runMode,
  );
  hud.update(snapshot(), true);
  missionBoard.sync(save.missions, true);
}

function startRun(mode: RunMode = runMode, workshop = runConfig.workshop): void {
  if (mapSelect.isOpen) return;
  if (state === "intro" && mode === "standard" && mapSelect.locked) {
    mapSelect.open();
    return;
  }
  if (mode === "trial" && !activeTrial) {
    trialsModal.open();
    return;
  }
  const loadedPack =
    state !== "intro" && runMode === "challenge"
      ? runConfig.ghosts
      : challengeController.loadedChallenges;
  if (mode === "challenge" && loadedPack.length === 0) {
    audio.deny();
    hud.showToast("尚无战书", "先在行动大厅载入好友的挑战码");
    return;
  }
  const rival = loadedPack[0];
  if (mode === "challenge" && (rival?.mode === "standard" || rival?.mode === "chase") && !save.unlockedMaps.includes(rival.mapId)) {
    mapSelect.open(rival.mapId);
    return;
  }
  const fromMenu = state === "intro";
  if (fromMenu) byId("previewStill").getAnimations?.().forEach(effect => effect.cancel());
  const previousDailyDate = save.dailyDate;
  runMode = mode;
  runConfig = resolveRunConfig(mode, loadedPack, mode === "trial" ? activeTrial : null, workshop);
  const dailyRolledOnStart =
    (mode === "daily" || mode === "sprint") &&
    previousDailyDate !== "" &&
    previousDailyDate !== save.dailyDate;
  if (dailyRolledOnStart) challengeController.updateModeUi();
  if (garage.isOpen) garage.close();
  if (trialsModal.isOpen) trialsModal.close();
  if (actionHall.isOpen) actionHall.close();
  if (draftModal.isOpen) draftModal.close();
  audio.ensure();
  overlays.hideAll();
  overlays.hideNotice();
  resetRun();
  input.disarmRestart();
  overSettleTimer = 0;
  state = "playing";
  snapCamera();
  if (fromMenu && !reducedMotionQuery?.matches) {
    camera.scale *= 1.44;
    const launch = targetCamera();
    camera.x = launch.x;
    camera.y = launch.y;
  }
  input.clearPressed();
  accumulator = 0;
  requestSceneRefresh();
  hud.hideToast();
  hud.setMode("playing");
  hud.setModeChip(runConfig.modeLabel, mode);
  hud.update(snapshot(), true);
  missionBoard.sync(save.missions, true);

  const config = VEHICLES[runConfig.vehicleId];
  const mapName = MAPS[runConfig.mapId].name;
  if (mode !== "daily" && mode !== "sprint") audio.select();
  if (mode === "trial" && activeTrial) {
    hud.showToast(
      `驾照考核 · ${activeTrial.id} ${activeTrial.name}`,
      `${activeTrial.brief}（单按 R 无延迟重来）`,
    );
  } else if (runConfig.workshop) {
    const target = runConfig.ghosts[0];
    const label = target
      ? `目标 ${runConfig.workshop.workshopSprint && target.duration ? formatRaceTime(target.duration * 1000) : `${target.distance}m`}`
      : runConfig.workshop.workshopSprint ? "800m 冲刺" : "无尽";
    hud.showToast(`奇观工坊 · ${label}`, `#${config.number} ${config.name} · Lv.5 · 不计收益与纪录`);
  } else if (mode === "roguelite") {
    hud.showToast(
      `补给站远征 · ${mapName}`,
      "每驶过 500m 门牌弹出 3 选 1 词条卡 · 独立榜单",
    );
  } else if (mode === "chase") {
    hud.showToast(
      `暴风雪追击 · ${mapName}`,
      "风暴墙正从起点后方逼近！吞没满 0.8s 即失联",
    );
  } else if (mode === "daily") {
    audio.dailyStart();
    hud.showToast(
      dailyRolledOnStart ? "UTC 新日切换 · 每日试炼" : "每日试炼发车",
      `${save.dailyDate} · ${mapName} · #${config.number} ${config.name} · Lv.5 公平`,
    );
  } else if (mode === "sprint") {
    audio.dailyStart();
    const targetNote =
      save.sprintBestMs > 0
        ? `今日最快 ${formatRaceTime(save.sprintBestMs)}`
        : "全速冲向 800m 终点拱门";
    hud.showToast(
      "800m 冲刺计时发车",
      `${mapName} · #${config.number} ${config.name} · Lv.5 公平 · ${targetNote}`,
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
        ? `${mapName} · ${packDesc} · 官方 #${config.number} ${config.name} · Lv.5 公平`
        : `${mapName} · ${packDesc} · 使用自备 #${config.number} ${config.name} 同地形竞速`,
    );
  } else if (runConfig.ghosts.length > 0) {
    hud.showToast(
      "发车",
      `${mapName} · PB 幽灵 ${runConfig.ghosts[0]!.distance}m`,
    );
  } else {
    hud.showToast(`${mapName} · 按住油门出发`, MAPS[runConfig.mapId].hint, "low");
  }
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

function pauseGame(): void {
  if (state !== "playing") return;
  input.disarmRestart();
  state = "paused";
  session.nitroActive = false;
  session.thrusting = false;
  input.clearPressed();
  audio.updateEngine(false, false, 0, false);
  hud.hideToast();
  hud.update(snapshot(), true);
  missionBoard.sync(save.missions, true);
  overlays.showPause({
    distance: session.distance,
    coins: session.runCoins,
    fuelPercent: Math.ceil((session.fuel / stats.fuelCapacity) * 100),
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

function openRogueliteDraft(): void {
  session.draftPending = false;
  if (state !== "playing" || runMode !== "roguelite" || draftModal.isOpen) return;
  const choices = drawDraftChoices(
    session.rogueliteCards,
    session.rogueliteMilestone,
    session.rogueliteSeed,
  );
  if (choices.length === 0) {
    session.draftSlowTimer = 0;
    return;
  }
  session.draftSlowTimer = 0;
  state = "paused";
  session.nitroActive = false;
  session.thrusting = false;
  input.clearPressed();
  audio.updateEngine(false, false, 0, false);
  audio.draftOpen();
  const pickedNames = session.rogueliteCards
    .map((id) => getRogueliteCard(id)?.name ?? "")
    .filter(Boolean);
  draftModal.open(
    session.rogueliteMilestone * STAGE_LENGTH,
    choices,
    pickedNames,
    (card) => applyDraftCard(card),
  );
  requestSceneRefresh();
}

function applyDraftCard(card: RogueliteCard): void {
  session.rogueliteCards.push(card.id);
  session.mutators = compileRogueliteMutators(session.rogueliteCards);
  if (card.instantFuel && card.instantFuel > 0) {
    session.fuel = Math.min(stats.fuelCapacity, session.fuel + card.instantFuel);
    if (session.fuel / stats.fuelCapacity > LOW_FUEL_RATIO) {
      session.lowFuelWarned = false;
    }
  }
  if (card.instantNitro && card.instantNitro > 0) {
    session.jump.nitroTime = Math.min(
      nitroCapacity(runConfig.parts.mod, session.mutators),
      session.jump.nitroTime + card.instantNitro,
    );
  }
  audio.ensure();
  audio.upgrade();
  state = "playing";
  accumulator = 0;
  hud.setMode("playing");
  hud.update(snapshot(), true);
  hud.showToast(`已装配 · ${card.name}`, card.effect, "high");
  requestSceneRefresh();
}

function endRun(reason: RunEndReason): void {
  if (state !== "playing") return;
  const mode = runMode;
  const isTrialRun = mode === "trial";
  const isRogueliteRun = mode === "roguelite";
  const isChaseRun = mode === "chase";
  const isSprintRun = !isTrialRun && runConfig.sprintDistance > 0;
  const finishedTarget = runConfig.sprintDistance > 0 && reason === "finish";
  const finishedSprint = isSprintRun && finishedTarget;
  const finalDistance = finishedTarget
    ? runConfig.sprintDistance
    : Math.floor(session.distance);
  const finishMs = finishedTarget
    ? Math.max(100, Math.round(session.runTime * 1000))
    : 0;
  const standardChallenge =
    mode === "challenge" && runConfig.recordMode === "standard";
  let record = false;
  let dailyRecord = false;
  let sprintRecord = false;
  let challengeWin = false;
  let endBounty = 0;
  let unlockedLiveries: string[] = [];

  const packStanding =
    mode === "challenge" && session.activeGhosts.length > 0
      ? evaluatePackRanking(
          {
            mode: runConfig.recordMode,
            workshopSprint: runConfig.workshop?.workshopSprint,
            distance: finalDistance,
            finished: finishedSprint,
            finishMs,
          },
          session.activeGhosts.map((g) => g.record),
        )
      : null;

  const trialDef = isTrialRun && runConfig.trialId ? getTrial(runConfig.trialId) : null;
  let trialEval: ReturnType<typeof evaluateTrial> | null = null;
  let trialBestMedal: ReturnType<typeof settleTrialResult>["bestMedal"] = null;
  let trialImproved = false;

  const beforeMaps = save.unlockedMaps;
  const customRun = session.runCustomTuned || isLiveTuningModified();
  if (!customRun && session.workshop) {
    // Workshop victories are social only: no progress, rewards or saved ghosts.
    challengeWin = packStanding?.beatAll ?? false;
  } else if (!customRun) {
    settleCareer(save, session, finishedSprint ? finishMs : 0, {
      countDistance: !isTrialRun && !isRogueliteRun,
      countSprintFinish: finishedSprint,
    });
    if (isTrialRun && trialDef) {
      trialEval = evaluateTrial(trialDef, {
        finished: reason === "finish",
        crashed: session.trialCrashed || reason === "crash",
        stormLost: reason === "storm",
        elapsedSec: session.runTime,
        remainingFuel: session.fuel,
        flips: session.runFlips,
        gates: session.gatesPassed,
        perfectLandings: session.perfectLandings,
        wheelieSec: session.wheelieSteps * GOAL_STEP,
        bridgesCrossed: session.crossedBridges.size,
      });
      const settled = settleTrialResult(save, trialDef.id, trialEval.medal);
      if (settled.improved) syncEarnedMaps(save);
      trialImproved = settled.improved;
      trialBestMedal = settled.bestMedal;
      endBounty += settled.bounty;
      unlockedLiveries = settled.unlockedLiveries;
      record = settled.improved;
      trialsModal.syncBadge();
    } else if (isRogueliteRun) {
      record = settleRogueliteBest(save, runConfig.mapId, finalDistance);
      actionHall.sync();
    } else if (isChaseRun) {
      record = settleChaseBest(save, runConfig.mapId, finalDistance);
      actionHall.sync();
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
    }
  } else if (trialDef) {
    trialBestMedal = save.trialMedals[trialDef.id] ?? null;
  }

  const canRecordGhost = !customRun && !isTrialRun && !isRogueliteRun && (!isSprintRun || finishedSprint);
  const finishedGhost = canRecordGhost
    ? ghostRecorder.finish(finalDistance, car.x, car.y, car.angle)
    : null;
  if (finishedGhost && finishedSprint) {
    finishedGhost.duration = finishMs / 1000;
  }
  if (!customRun && (mode === "standard" || standardChallenge)) {
    record = settleMapBest(save, runConfig.mapId, finalDistance, finishedGhost);
    const newlyEarned = syncUnlockedLiveries(save);
    if (newlyEarned.length > 0) unlockedLiveries = newlyEarned;
  }
  const unlockedMaps = save.unlockedMaps.filter((id) => !beforeMaps.includes(id));
  if (mode === "daily" && dailyRecord) save.dailyGhost = finishedGhost ? compactGhost(finishedGhost) : null;
  if (mode === "sprint" && sprintRecord) save.sprintGhost = finishedGhost ? compactGhost(finishedGhost) : null;

  settleMissions();

  if (isTrialRun && trialEval?.medal) {
    if (endBounty > 0) stunts.grantCoins(endBounty);
    audio.medalWin(trialEval.medal === "ace");
  } else if (endBounty > 0) {
    stunts.grantCoins(endBounty);
    if (challengeWin || finishedSprint) audio.challengeWin();
    else audio.mission();
  } else if (finishedSprint || challengeWin) {
    audio.challengeWin();
  } else if (unlockedMaps.length > 0 || unlockedLiveries.length > 0) {
    audio.unlock();
  }

  let rivalDistance = 0;
  let rivalMs = 0;
  let ghostOutcome = "—";
  if (packStanding) {
    rivalDistance = packStanding.leaderDistance;
    rivalMs = packStanding.leaderMs;
    if (session.activeGhosts.length > 1) {
      ghostOutcome = `第 ${packStanding.rank}/${packStanding.total} 名 · 胜 ${packStanding.beatenCount}/${session.activeGhosts.length}`;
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
  } else if (session.activeGhosts.length === 1) {
    const pb = session.activeGhosts[0]!.record;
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

  const resultBest =
    mode === "daily"
      ? save.dailyBest
      : mode === "roguelite"
        ? save.mapRogueliteBests[runConfig.mapId] ?? 0
        : runConfig.recordMode === "chase"
          ? save.mapChaseBests[runConfig.mapId] ?? 0
          : save.mapBests[runConfig.mapId] ?? 0;
  const bountyTotal = session.missionEarnings + session.cargoEarnings + endBounty;
  const posterModeLabel =
    isTrialRun && trialDef
      ? `${runConfig.modeLabel}${trialEval?.medal ? ` · ${MEDAL_META[trialEval.medal].label}` : ""}`
      : runConfig.modeLabel || "STANDARD RUN";
  const summary: RunSummary = {
    mode,
    recordMode: runConfig.recordMode,
    mutatorMask: runConfig.workshop?.mutatorMask,
    workshopSprint: runConfig.workshop?.workshopSprint,
    modeLabel: posterModeLabel,
    vehicleId: runConfig.vehicleId,
    distance: finalDistance,
    finishMs: finishedSprint ? finishMs : undefined,
    packRank:
      packStanding && packStanding.total > 2 ? packStanding.rank : undefined,
    packTotal:
      packStanding && packStanding.total > 2 ? packStanding.total : undefined,
    record,
    dailyRecord,
    challengeWin,
    rivalDistance,
    bounty: bountyTotal,
    flips: session.runFlips,
    bestCombo: session.bestCombo,
    highestStunt: session.highestStunt,
    runCoins: session.runCoins,
    seed: runConfig.seed,
    mapId: runConfig.mapId,
    terrainVersion: runConfig.terrainVersion,
    dateKey: runConfig.dateKey ?? utcDateKey(),
    stageCount: Math.min(4, Math.floor(finalDistance / STAGE_LENGTH) + 1),
    challengeCode:
      finishedGhost && finalDistance >= 1
        ? encodeGhostCode(finishedGhost)
        : "",
    visual: {
      upgrades: { ...runConfig.upgrades },
      parts: { ...runConfig.parts },
      livery: runConfig.livery,
    },
  };
  challengeController.setLastSummary(summary);

  if (mode === "standard") runConfig = resolveRunConfig("standard");
  const dailyRolledOver =
    (mode === "daily" || mode === "sprint") &&
    Boolean(runConfig.dateKey) &&
    runConfig.dateKey !== utcDateKey();

  if (!session.workshop) persistSave(save, true);

  input.disarmRestart();
  overSettleTimer = 1.25;
  state = "over";
  input.clearPressed();
  audio.updateEngine(false, false, 0, false);
  hud.setMode("over");
  hud.updateMeta(save.mapBests[save.selectedMap] ?? 0, save.coins);
  hud.update(snapshot(), true);
  const result: RunResult = {
    distance: finalDistance,
    coins: session.runCoins,
    best: session.workshop ? 0 : resultBest,
    recordMode: runConfig.recordMode,
    record,
    reason,
    mode,
    challengeWin,
    rivalDistance,
    dailyRecord,
    dailyRolledOver,
    highlightStunt: session.highestStunt,
    ghostOutcome,
    bounty: bountyTotal,
    rescueUsed: session.rescueUsed,
    rescueCount: session.rescueCount,
    maxRescues: 1 + session.mutators.extraRescues,
    rescueDisabled: session.mutators.disableRescue,
    finishMs: finishedTarget ? finishMs : undefined,
    bestMs: session.workshop ? undefined : mode === "sprint" ? save.sprintBestMs : save.mapSprintBests[runConfig.mapId],
    rivalMs: rivalMs > 0 ? rivalMs : undefined,
    sprintDistance: runConfig.sprintDistance > 0 ? runConfig.sprintDistance : undefined,
    sprintRecord,
    packRank: packStanding ? packStanding.rank : undefined,
    packTotal: packStanding ? packStanding.total : undefined,
    unlockedMaps: unlockedMaps.length > 0 ? unlockedMaps : undefined,
    trialId: trialDef?.id,
    trialName: trialDef?.name,
    trialMedal: trialEval?.medal ?? null,
    trialBestMedal,
    trialImproved,
    trialMetricLabel: trialEval?.metricLabel,
    trialFailNote: trialEval?.failReason,
    trialHasNext: (() => {
      const nextId = trialDef ? nextTrialId(trialDef.id) : null;
      const next = nextId ? getTrial(nextId) : null;
      return Boolean(next && isTierUnlocked(save, next.tier));
    })(),
    rogueliteCardNames: isRogueliteRun
      ? session.rogueliteCards.map((id) => getRogueliteCard(id)?.name ?? id)
      : undefined,
    unlockedLiveries: unlockedLiveries.length > 0 ? unlockedLiveries : undefined,
  };
  hud.hideToast();
  overlays.showResult(result);
  missionBoard.sync(save.missions, true);
  requestSceneRefresh();
}

function goHome(): void {
  if (garage.isOpen) garage.close();
  if (trialsModal.isOpen) trialsModal.close();
  if (actionHall.isOpen) actionHall.close();
  if (draftModal.isOpen) draftModal.close();
  input.disarmRestart();
  overSettleTimer = 0;
  state = "intro";
  runMode = "standard";
  mapSelect.restoreSelection();
  runConfig = resolveRunConfig("standard");
  challengeController.setLastSummary(null);
  input.clearPressed();
  overlays.hidePause();
  overlays.hideResult();
  overlays.hidePoster();
  overlays.hideChallenge();
  overlays.hideNotice();
  hud.setMode("intro");
  hud.setModeChip("", "standard");
  hud.updateMeta(save.mapBests[save.selectedMap] ?? 0, save.coins);
  hud.update(snapshot(), true);
  overlays.showIntro();
  updateHomeModes();
  resetRun();
  snapCamera();
  missionBoard.sync(save.missions, true);
  requestSceneRefresh();
}

function respawn(kind: "stall" | "rescue" | "cage"): void {
  const rescue = kind === "rescue";
  const cage = kind === "cage";
  const cost = cage
    ? 0
    : rescue
      ? session.mutators.freeRescue
        ? 0
        : RESCUE_FUEL_COST
      : RESPAWN_FUEL_COST;
  session.nitroActive = false;
  session.thrusting = false;
  session.gliding = false;
  const bridges = session.props.bridges;
  const span = cage ? bridgeAt(car.x, bridges) : null;
  const sag = span && bridges.active === span.index ? bridges.sag : 0;
  const deck =
    span && (bridges.wheels !== 0 || car.y <= bridgeY(span, car.x, sag))
      ? span
      : null;
  physics.teleportTo(cage ? car.x : recoveryPosition(car.x), deck);
  if (cage) {
    session.cageUsed = true;
    car.vy = -CAGE_BOUNCE_SPEED;
  }
  worldRenderer.track.clearWake();
  session.stuckTimer = 0;
  session.tippedTimer = 0;
  session.emptySlowTimer = 0;
  session.takeoffAnnounced = false;
  session.fuel -= cost;
  const { jump } = session;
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
  stunts.setFrameFx("off", 0, "#f0b15e", 0);
  session.hasTouchedGround = false;
  snapVisualCar();
  addShake(rescue ? 0.28 : 0.45);
  const low = session.fuel / stats.fuelCapacity <= LOW_FUEL_RATIO;
  if (low) session.lowFuelWarned = true;
  const maxRescues = 1 + session.mutators.extraRescues;
  hud.showToast(
    cage
      ? "防滚架弹正 · 已用 1/1"
      : rescue
        ? `山脊救援 · 已用 ${session.rescueCount}/${maxRescues}`
        : "脱困整备",
    cage
      ? "不扣燃油 · 保留山脊救援"
      : cost === 0
        ? "应急油囊免扣燃油 · 已退回坡面"
        : `消耗 ${cost} 点燃油 · ${low ? "油量告急" : "已退回坡面"}`,
    "high",
  );
}

function updateGhost(): void {
  if (session.activeGhosts.length === 0) return;
  for (const entry of session.activeGhosts) {
    if (entry.playback) {
      const pose = entry.playback.sample(session.runTime);
      entry.pose = pose;
      entry.delta = session.distance - ghostProgress(entry.record, pose);
    } else {
      entry.pose = null;
      entry.delta = session.distance - entry.record.distance;
    }
    if (
      runConfig.sprintDistance === 0 &&
      !entry.overtaken &&
      entry.record.distance >= GHOST_MIN_OVERTAKE &&
      Math.floor(session.distance) > entry.record.distance
    ) {
      entry.overtaken = true;
      triggerGhostOvertake(entry);
    }
  }
}

function triggerGhostOvertake(entry: ActiveGhostEntry): void {
  audio.overtake();
  addShake(0.6);
  worldRenderer.particles.spawnShockwave(car.x, car.y, entry.color, 6.2);
  worldRenderer.particles.spawnShockwave(car.x, car.y, "#fff0bd", 4.4);
  worldRenderer.particles.spawnJumpBurst(car.x, car.y, 3, "#fff0bd");
  hud.showToast(
    "超越目标 · 刷新山脊领跑线！",
    `${entry.tag} ${entry.record.distance}m 已甩在身后`,
    "high",
  );
}

function updateMissions(dt: number): void {
  const completed = missionTracker.update({
    distance: session.distance,
    flips: session.runFlips,
    perfect: session.perfectLandings,
    coins: session.coinsCollected,
    wheelie: session.wheelieSteps * GOAL_STEP,
    stage: session.distance,
  });
  for (const mission of completed) {
    session.missionEarnings += mission.reward;
    stunts.grantCoins(mission.reward);
    worldRenderer.particles.spawnShockwave(car.x, car.y, "#f0b15e", 4.4);
    audio.mission();
    hud.showToast(
      `悬赏达成 · ${missionTitle(mission)}`,
      `+${mission.reward} 金币 · 已入账`,
      "high",
    );
  }
  if (completed.length > 0) persistSave(save, true);
  session.missionSyncClock += dt;
  if (completed.length > 0 || session.missionSyncClock >= 0.12) {
    session.missionSyncClock = 0;
    missionBoard.sync(save.missions, completed.length > 0);
  }
}

/* ---------- fixed-step simulation ---------- */
function simulate(dt: number): void {
  sceneTime += dt;
  session.runTime += dt;
  const { jump, frameFx } = session;
  jump.flash = Math.max(0, jump.flash - dt);
  jump.landing = Math.max(0, jump.landing - dt);
  jump.calloutTime = Math.max(0, jump.calloutTime - dt);
  jump.magnetTime = Math.max(0, jump.magnetTime - dt);
  if (!frameFx.airborne && frameFx.pulse > 0) {
    frameFx.pulse = Math.max(0, frameFx.pulse - dt);
    if (frameFx.pulse === 0) stunts.setFrameFx("off", 0, frameFx.color, 0);
  }

  const gasHeld = input.readGas();
  const brakeHeld = input.readBrake();
  const brake = !car.crashed && brakeHeld;
  const canDrive = session.fuel > 0 && !car.crashed;
  const throttle = canDrive && gasHeld && !brakeHeld;
  const drive = { throttle, brake, gasHeld, brakeHeld, canDrive };
  const active = input.readBoost();
  const nitro = requestNitro(drive, jump.nitroTime, active, save.autoNitroAssist);

  rememberPose();
  const bridges = session.props.bridges;
  const brokenBefore = bridges.broken.size;
  const events = physics.solve(dt, drive, stats, {
    nitro,
    active,
    thrustAvailable: jump.nitroTime > 0,
    runTime: session.runTime,
    bridges,
    mutators: session.mutators,
  });
  if (bridges.active !== null && bridges.wheels !== 0 && !bridges.broken.has(bridges.active)) {
    session.crossedBridges.add(bridges.active);
  }
  if (bridges.broken.size !== brokenBefore) {
    for (const brokenId of bridges.broken) session.crossedBridges.delete(brokenId);
    audio.bridgeCreak(1, true);
    worldRenderer.particles.spawnDebris(car.x, car.y + physics.vehicle.wheelLocalY, "#dfa065");
    addShake(0.46);
  } else if (bridges.load > 0 && (bridges.velocity > 0.12 || bridges.overload > 0)) {
    audio.bridgeCreak(Math.max(bridges.overload, bridges.sag + bridges.velocity * 0.36));
  }
  const { nitroActive } = events;
  session.gliding = events.gliding;
  session.nitroActive = nitroActive;
  session.thrusting = events.thrustActive === true;
  jump.nitroTime = remainingNitro(
    jump.nitroTime, nitroActive || session.thrusting,
    session.thrusting ? dt * LUNAR_THRUST_COST : dt, session.mutators,
  );
  if (!car.crashed && session.fuel > 0) {
    const reverseActive =
      canDrive && brake && physics.isReversing && events.wheelGrounded;
    const burn = fuelBurnRate(
      {
        throttle: gasHeld && !brakeHeld,
        nitro: nitroActive,
        turbo: runConfig.parts.mod === "turbo",
        wheelieAssist: events.wheelieAssist,
        reverse: reverseActive,
      },
      stats.fuelEfficiency,
      session.mutators,
    );
    session.fuel = Math.max(0, session.fuel - dt * burn);
  }

  const particles = worldRenderer.particles;
  if (events.hopped) {
    audio.hop();
    particles.spawnShockwave(car.x, car.y + physics.vehicle.wheelLocalY, physics.vehicle.accent, 3.2);
    addShake(0.32);
  }
  if (car.trailer && (events.cargoLost || events.cargoBump)) {
    audio.cargoBump(Boolean(events.cargoLost));
    if (events.cargoLost) {
      particles.spawnDebris(car.trailer.x, car.trailer.y - 0.4, physics.vehicle.accent);
      addShake(0.38);
      hud.showToast("补给箱掉落", `还剩 ${car.trailer.crates} 箱 · 放慢速度，稳住拖斗`);
    }
  }
  if (events.ceiling && (events.crashed || session.runTime >= session.nextRockEcho)) {
    session.nextRockEcho = session.runTime + 0.55;
    particles.spawnDebris(events.ceiling.x, events.ceiling.y, "#ffd493", true);
    audio.rockEcho();
  }
  for (const impact of events.impacts) {
    particles.spawnPickup(impact.x, impact.y, "#f0b15e");
    addShake(clamp(impact.strength * 0.06, 0.08, 0.44));
  }
  stepTrackProps(
    session.props,
    car,
    physics.vehicle,
    previousCar,
    session.runTime,
    dt,
    stunts.hitProp,
    session.mutators,
  );
  ghostRecorder.tick(dt, car.x, car.y, car.angle);
  car.maxX = Math.max(car.maxX, car.x);
  session.distance = car.maxX - START_X;

  if (
    session.chase.active &&
    stepChase(session.chase, car.x, session.distance, session.runTime, dt, session.mutators.stormSpeedMult)
  ) {
    addShake(0.9);
    audio.crash();
    endRun("storm");
    return;
  }

  if (
    runConfig.sprintDistance > 0 &&
    session.distance >= runConfig.sprintDistance
  ) {
    particles.spawnShockwave(car.x, car.y, "#f0b15e", 7.4);
    particles.spawnShockwave(car.x, car.y, "#89d8c8", 5.2);
    particles.spawnJumpBurst(car.x, car.y, 3, "#fff0bd");
    endRun("finish");
    return;
  }

  let respawned = false;
  if (events.grounded && !car.crashed) {
    session.stuckTimer =
      Math.abs(car.vx) < 0.35 && throttle ? session.stuckTimer + dt : 0;
    if (session.stuckTimer > STUCK_RECOVER_TIME && session.fuel > RESPAWN_FUEL_COST) {
      respawn("stall");
      respawned = true;
    } else {
      const roll = Math.abs(Math.atan2(Math.sin(car.angle), Math.cos(car.angle)));
      const settledTipped =
        roll > TIPPED_ROLL &&
        Math.hypot(car.vx, car.vy) < TIPPED_MAX_SPEED &&
        Math.abs(car.omega) < TIPPED_MAX_SPIN;
      session.tippedTimer = settledTipped ? session.tippedTimer + dt : 0;
      if (session.tippedTimer > TIPPED_SETTLE_TIME && physics.forceCrash()) {
        events.crashed = true;
        session.tippedTimer = 0;
      }
    }
  } else {
    session.stuckTimer = 0;
    session.tippedTimer = 0;
  }

  if (!respawned && !car.crashed) {
    const groundedNow = events.grounded;
    if (
      !jump.airborne &&
      !groundedNow &&
      events.wasGrounded &&
      session.hasTouchedGround
    ) {
      stunts.beginJump();
    }
    if (!groundedNow && jump.airborne) {
      jump.duration += dt;
      jump.airRotation += car.omega * dt;
      if (!session.takeoffAnnounced && jump.duration >= AIR_TAKEOFF_THRESHOLD) {
        stunts.announceTakeoff();
      }
      const totalFlips = Math.floor(
        (Math.abs(jump.airRotation) + FLIP_TOLERANCE) / TAU,
      );
      if (totalFlips > jump.flipsCompleted) {
        jump.flipsCompleted = totalFlips;
        stunts.triggerFlip(totalFlips);
      }
      while (jump.tier < JUMP_STAGES.length) {
        const stage = JUMP_STAGES[jump.tier as number]!;
        if (jump.duration + 0.000001 < stage.time) break;
        stunts.triggerJumpTier((jump.tier + 1) as JumpTier);
      }
    } else if (groundedNow && jump.airborne) {
      stunts.finishJump(throttle, events.landingSpeed ?? 0);
    }
    const hit = events.landingSpeed ?? 0;
    if (groundedNow && !events.wasGrounded && hit > 2.7 && !jump.landing) {
      addShake(Math.min(0.6, hit * 0.064));
      audio.landing(0, hit);
      particles.spawnDust(car.x - 0.75, car.y + 0.45, -1, car.vx);
      particles.spawnDust(car.x + 0.75, car.y + 0.45, 1, car.vx);
    }
    if (events.wheelGrounded) session.hasTouchedGround = true;
    stunts.updateWheelie(dt);
  }

  if (events.crashed && runConfig.parts.mod === "cage" && !session.cageUsed && !session.mutators.disableCage) {
    respawn("cage");
    respawned = true;
    particles.spawnShockwave(car.x, car.y, "#89d8c8", 4.2);
    audio.landing(1, 4);
  } else if (events.crashed) {
    addShake(1.05);
    session.takeoffAnnounced = false;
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
    stunts.setFrameFx("crash", 2, "#eb633a", 1.5);
    particles.spawnShockwave(car.x, car.y, "#eb633a", 5.5);
    particles.spawnJumpBurst(car.x, car.y, 2, "#eb633a");
    audio.crash();
    session.trialCrashed = true;
    const rescue = canRescue({
      used: session.rescueUsed,
      usedCount: session.rescueCount,
      maxRescues: 1 + session.mutators.extraRescues,
      free: session.mutators.freeRescue,
      disabled: session.mutators.disableRescue,
      fuel: session.fuel,
    });
    hud.showToast(
      events.ceiling && events.ceiling.clearance <= 0 ? "撞上岩顶" : "翻车失控",
      rescue
        ? session.mutators.freeRescue
          ? "即将救援 · 应急油囊免扣燃油"
          : `即将救援 · 消耗 ${RESCUE_FUEL_COST} 点燃油`
        : "本程即将结算",
      "high",
    );
  }

  if (car.crashed) {
    car.crashTimer += dt;
    if (car.crashTimer > CRASH_SETTLE_TIME) {
      const maxRescues = 1 + session.mutators.extraRescues;
      if (
        canRescue({
          used: session.rescueUsed,
          usedCount: session.rescueCount,
          maxRescues,
          free: session.mutators.freeRescue,
          disabled: session.mutators.disableRescue,
          fuel: session.fuel,
        })
      ) {
        session.rescueCount++;
        session.rescueUsed = session.rescueCount >= maxRescues;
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
      if (!car.contact[i] || (!session.mutators.allIce && (session.props.bridges.wheels & (1 << i)))) continue;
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
    session.nitroExhaustTimer -= dt;
    if (session.nitroExhaustTimer <= 0) {
      particles.spawnNitroFlame(car, physics.vehicle, 1, runConfig.livery);
      session.nitroExhaustTimer = 0.016 + Math.random() * 0.012;
    }
  } else {
    session.nitroExhaustTimer = 0;
  }

  if (throttle || (canDrive && gasHeld && car.contactCount === 0)) {
    session.exhaustTimer -= dt;
    if (session.exhaustTimer <= 0) {
      particles.spawnExhaust(car, physics.vehicle);
      session.exhaustTimer = 0.055 + Math.random() * 0.05;
    }
  }

  stunts.enterStage(stageInfoAt(session.distance));

  if (
    runMode === "roguelite" &&
    !car.crashed &&
    !draftModal.isOpen &&
    !session.draftPending &&
    session.draftSlowTimer <= 0
  ) {
    const milestone = Math.floor(session.distance / STAGE_LENGTH);
    if (milestone > session.rogueliteMilestone) {
      session.rogueliteMilestone = milestone;
      if (reducedMotionQuery?.matches) {
        openRogueliteDraft();
        return;
      }
      session.draftSlowTimer = 0.26;
      session.draftPending = true;
    }
  }

  updateGhost();
  if (!session.workshop && runMode !== "trial" && runMode !== "roguelite") updateMissions(dt);
  stunts.updateItems(dt);
  session.chunkCursor = ensureChunksAhead(
    car.x,
    session.chunkCursor,
    session.items,
    session.mutators,
  );
  particles.update(dt);
  worldRenderer.track.update(
    car,
    dt,
    physics.vehicle,
    nitroActive,
    brake && !physics.isReversing,
    session.props.bridges.wheels,
  );

  const fuelRatio = session.fuel / stats.fuelCapacity;
  if (fuelRatio <= LOW_FUEL_RATIO && !session.lowFuelWarned && !car.crashed) {
    session.lowFuelWarned = true;
    hud.showToast("燃油告急", session.mutators.oneDropFuel ? "完美落地可续油" : "寻找下一个红色油桶", "high");
  }
  if (session.fuel <= 0 && !car.crashed) {
    session.emptyTimer += dt;
    if (!session.emptyWarned) {
      session.emptyWarned = true;
      hud.showToast("燃油耗尽", "靠惯性寻找下坡", "high");
    }
    const speed = Math.hypot(car.vx, car.vy);
    session.emptySlowTimer = speed < 0.9 ? session.emptySlowTimer + dt : 0;
    if (session.emptySlowTimer >= 1.4 || session.emptyTimer > 15) {
      endRun("fuel");
      return;
    }
  } else {
    session.emptySlowTimer = 0;
  }
}

/* ---------- frame loop ---------- */
function render(time: number): void {
  makeView(time);
  const wasFresh = freshRoute;
  freshRoute = false;
  worldRenderer.render({
    ctx,
    dpr: DPR,
    width: W,
    height: H,
    time,
    state,
    view,
    sceneryDistance: state === "intro" ? 0 : session.distance,
    distance: session.distance,
    freshRoute: wasFresh,
    mapSheet: mapSelect.isOpen,
    quality: activeQuality,
    vehicle: physics.vehicle,
    visual: {
      upgrades: runConfig.upgrades, parts: runConfig.parts, livery: runConfig.livery,
      gliding: session.gliding, hopCooldown: renderCar.hopCooldown,
      thrusting: state === "playing" && !car.crashed && session.thrusting,
    },
    renderCar,
    items: session.items,
    props: session.props,
    runTime: session.runTime,
    sprintDistance: runConfig.sprintDistance,
    activeGhosts: session.activeGhosts,
    jump: session.jump,
    chase: session.chase,
    mutators: session.mutators,
    reducedMotion: Boolean(reducedMotionQuery?.matches),
    nitroActive: nitroDriving(),
  });
}

function hasCoveringOverlay(): boolean {
  return (
    garage.isOpen ||
    titleScreen.isOpen ||
    mapSelect.isOpen ||
    trialsModal.isOpen ||
    actionHall.isOpen ||
    draftModal.isOpen ||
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
    if (
      (save.graphicsQuality ?? "auto") === "auto" &&
      qualityMonitor.recordFrame(rawDeltaMs)
    ) {
      syncQualityUi();
      resize();
    }
    let simDt = dt;
    if (session.draftSlowTimer > 0) {
      session.draftSlowTimer = Math.max(0, session.draftSlowTimer - dt);
      simDt = dt * clamp(session.draftSlowTimer / 0.26, 0.14, 1);
    }
    accumulator += simDt;
    let steps = 0;
    const maxSteps = activeQuality.maxSimSteps;
    while (accumulator >= GOAL_STEP && steps < maxSteps && state === "playing") {
      simulate(GOAL_STEP);
      accumulator -= GOAL_STEP;
      steps++;
    }
    if (steps === maxSteps) accumulator = 0;
    if (
      state === "playing" &&
      runMode === "roguelite" &&
      !car.crashed &&
      session.draftPending &&
      session.draftSlowTimer <= 0 &&
      !draftModal.isOpen
    ) {
      openRogueliteDraft();
    }
    hud.update(snapshot());
    if (tuningPanel.isOpen) {
      tuningPanel.updateTelemetry({
        speedKmh: Math.abs(car.vx) * 3.6,
        slopeDeg: (Math.atan(contactSlope(car.x, session.props.bridges)) * 180) / Math.PI,
        segmentKind: segmentKindAt(car.x),
        cameraWidth: effectiveCameraWidth(W, camera.scale, save.cameraWidth),
      });
    }
  } else if (animateScene) {
    sceneTime += dt;
    if (state === "over") overSettleTimer = Math.max(0, overSettleTimer - dt);
    worldRenderer.particles.update(dt);
  }

  if (animateScene || sceneDirty) {
    sceneDirty = false;
    syncRenderCar();
    if (animateScene) updateCamera(dt);
    render(sceneTime);
  }

  const engineAlive = state === "playing" && !car.crashed && session.fuel > 0;
  const revving =
    engineAlive &&
    ((input.readGas() && !input.readBrake()) ||
      (input.readBrake() && physics.isReversing));
  audio.updateEngine(
    engineAlive,
    revving,
    Math.abs(car.vx),
    nitroDriving(),
    runConfig.vehicleId,
    engineAlive
      ? {
          grounded: car.contactCount > 0,
          braking: input.readBrake() && !physics.isReversing,
          surface: session.props.bridges.wheels && !session.mutators.allIce ? "ground" : surfaceAt(car.x, stats.gripFactor).kind,
          biome: stageInfoAt(session.distance).id,
          gliding: session.gliding,
          thrusting: session.thrusting,
          eruption: geothermalLiftAt(car.x, session.runTime) < 0 ? 1 : 0,
          wind: windAt(car.x, session.runTime),
          stormThreat: session.chase.active ? session.chase.threat : 0,
        }
      : undefined,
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
    hud.updateMeta(save.mapBests[mapSelect.mapId] ?? 0, save.coins);
    hud.update(snapshot(), true);
    if (state === "intro") {
      runConfig = resolveRunConfig("standard");
      resetRun();
      setWorldSeed(0, undefined, mapSelect.mapId);
      snapCamera();
      challengeController.updateModeUi();
      requestSceneRefresh();
    }
  },
  onClose: () => {
    hud.updateMeta(save.mapBests[mapSelect.mapId] ?? 0, save.coins);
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
      session.workshop ||
      (runMode === "challenge" &&
        (runConfig.recordMode === "daily" || runConfig.recordMode === "sprint")));
  const trialLocked = state === "over" && runMode === "trial";
  garage.open(
    fairLocked
      ? "公平赛使用官方车型、全 Lv.5 和赛区推荐配件。自己的改装仅对常规赛及常规战书生效。"
      : trialLocked
        ? "驾照考核采用指定车型与固定改装；在此切换的荣誉涂装会在考核中立即生效。"
        : undefined,
    state === "intro" ? mapSelect.mapId : runConfig.mapId,
  );
}

/* ---------- storage status & boot ---------- */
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
  worldRenderer.init(ctx);

  document.body.classList.toggle("is-muted", save.muted);
  hud.setMuted(save.muted);
  hud.setCameraWidth(
    save.cameraWidth,
    effectiveCameraWidth(W, camera.scale, save.cameraWidth),
  );
  hud.updateMeta(save.mapBests[save.selectedMap] ?? 0, save.coins);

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
    hud.showToast("新版纪录已启用", "旧档已备份，金币、车库和设置不变", "high");
  } else if (startupReport.repairedFields.length > 0) {
    hud.showToast(
      "存档字段已修复",
      "检测到异常数值或记录，其余有效进度已保留",
      "high",
    );
  } else {
    challengeController.notifyInvalidBootHash();
  }

  const drawKey = () =>
    worldRenderer.drawItemKey(byId<HTMLCanvasElement>("pickupKey"));
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(drawKey, { timeout: 700 });
  } else {
    window.setTimeout(drawKey, 0);
  }
  onOverlayStackChange(requestSceneRefresh);
  reducedMotionQuery?.addEventListener?.("change", requestSceneRefresh);
  if (typeof document !== "undefined" && document.fonts) {
    document.fonts.ready.then(requestSceneRefresh).catch(() => {});
  }
  requestSceneRefresh();
}

/* ---------- global & DOM bindings ---------- */
input.attach();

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
window.addEventListener("hashchange", () =>
  challengeController.handleHashChange(),
);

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
    if (state === "playing" && !draftModal.isOpen) pauseGame();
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
document.getElementById("trialsBtn")?.addEventListener("click", () => trialsModal.open());
document.getElementById("nextTrialBtn")?.addEventListener("click", () => {
  const nextId = activeTrial ? nextTrialId(activeTrial.id) : null;
  const next = nextId ? getTrial(nextId) : null;
  if (next && isTierUnlocked(save, next.tier)) {
    activeTrial = next;
    startRun("trial");
  }
});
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
  const inputEl = byId<HTMLInputElement>(id);
  const apply = (): void => setCameraWidth(Number(inputEl.value));
  inputEl.addEventListener("input", apply);
  inputEl.addEventListener("change", apply);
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
for (const id of [
  "homeFullscreenBtn",
  "hudFullscreenBtn",
  "pauseFullscreenBtn",
] as const) {
  document.getElementById(id)?.addEventListener("click", (event) => {
    if ((event as MouseEvent).detail > 0) {
      (event.currentTarget as HTMLElement).blur();
    }
    void handleToggleFullscreen();
  });
}
document.addEventListener("fullscreenchange", () => {
  syncFullscreenUi();
  resize();
  snapCamera();
  requestSceneRefresh();
});
byId("settingsNitroBtn").addEventListener("click", () => {
  audio.ensure();
  audio.select();
  save.autoNitroAssist = !save.autoNitroAssist;
  syncNitroUi();
  persistSave(save, true);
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
