/* Shared domain types for Ridge Run. */

import type { BridgeState } from "./physics/crossings";

export type VehicleId = "rally" | "moto" | "truck" | "glider" | "crawler" | "hopper" | "cargo" | "lunar";
export type TireId = "stock" | "studs" | "mud" | "slick";
export type ModId = "standard" | "cage" | "wing" | "tank" | "turbo";
export type PartId = TireId | ModId;
export type LiveryId = "factory" | "rescue" | "carbon" | "ace";
export type MedalTier = "bronze" | "silver" | "gold" | "ace";
export interface EquippedParts {
  tire: TireId;
  mod: ModId;
}

export type UpgradeKey = "engine" | "suspension" | "tires" | "fuel";

export interface Vec2 {
  x: number;
  y: number;
}

/** Levels are 1-based: 1 is factory spec, 10 is fully built. */
export interface UpgradeLevels {
  engine: number;
  suspension: number;
  tires: number;
  fuel: number;
}

export type RunMode = GhostMode | "challenge" | "trial" | "roguelite";

export type GhostMode = "standard" | "daily" | "sprint" | "chase" | "workshop";

export type GhostKind = "pb" | "rival";

/**
 * Current modular set-piece ridge revision (v6).
 */
export type TerrainVersion = 6;

export type TerrainSegmentKind =
  | "rolling"
  | "launch"
  | "whoops"
  | "climb"
  | "basin"
  | "summitGap"
  | "crater"
  | "tunnel";

/**
 * A compressed run replay. `frames` stores `[x, y, angle]` triplets: the
 * first is absolute in quantised units (0.1 m / 0.01 rad), every later frame
 * stores the delta from the previous one. `stride` is how many 0.15 s sample
 * ticks each stored frame spans (starts at 1 and doubles on overflow for long runs).
 */
export interface GhostRecord {
  version: 1;
  mode: GhostMode;
  mutatorMask?: number;
  workshopSprint?: boolean;
  mapId: MapId;
  seed: number;
  terrainVersion?: TerrainVersion;
  dateKey?: string;
  vehicleId: VehicleId;
  distance: number;
  frames: number[];
  stride?: number;
  /** Recorded run duration in seconds so end-time playback matches finish exactly. */
  duration?: number;
  /** True for lightweight QR target challenges (`RRQ.`) carrying target metadata without ghost playback frames. */
  targetOnly?: boolean;
}

export type MissionKind =
  | "distance"
  | "flips"
  | "perfect"
  | "coins"
  | "wheelie"
  | "stage";

export interface MissionState {
  id: string;
  kind: MissionKind;
  target: number;
  reward: number;
  progress: number;
  done: boolean;
}

export type RenderQualityTier = "high" | "balanced" | "lite";

export type RenderQualitySetting = "auto" | RenderQualityTier;

export interface BoostPosition {
  inset: number;
  lift: number;
}

export interface GameSave {
  /** Maximum standard map PB, used only for mileage unlocks. */
  best: number;
  coins: number;
  muted: boolean;
  cameraWidth: number;
  graphicsQuality?: RenderQualitySetting;
  selectedVehicle: VehicleId;
  unlockedVehicles: VehicleId[];
  upgrades: Record<VehicleId, UpgradeLevels>;
  unlockedParts: PartId[];
  equippedParts: Record<VehicleId, EquippedParts>;
  unlockedLiveries: Record<VehicleId, LiveryId[]>;
  equippedLivery: Record<VehicleId, LiveryId>;
  trialMedals: Record<string, MedalTier>;
  totalDistance: number;
  sprintFinishes: number;
  selectedMap: MapId;
  unlockedMaps: MapId[];
  mapBests: Partial<Record<MapId, number>>;
  mapGhosts: Partial<Record<MapId, GhostRecord>>;
  mapSprintBests: Partial<Record<MapId, number>>;
  mapRogueliteBests: Partial<Record<MapId, number>>;
  mapChaseBests: Partial<Record<MapId, number>>;
  autoNitroAssist: boolean;
  /** Optional custom mobile boost-button offset above the right pedal (px). */
  boostPos?: BoostPosition;
  dailyDate: string;
  /** Latest daily roster known to the client that wrote this save. */
  rosterEra?: string;
  dailyBest: number;
  dailyFirstClaimed: boolean;
  dailyGhost: GhostRecord | null;
  sprintDate: string;
  /** Fastest 800m sprint finish today in milliseconds (0 = not finished today). */
  sprintBestMs: number;
  sprintFirstClaimed: boolean;
  sprintGhost: GhostRecord | null;
  missions: MissionState[];
  completedMissions: number;
  /** Id of the newest pit-bulletin entry the player has opened. */
  lastSeenNoticeId: string;
  /**
   * Balance ruleset the recorded distances were set under. Records from an
   * older, faster ruleset are cleared once because they would otherwise stand
   * as unbeatable walls forever.
   */
  ruleset: number;
}

export interface VehicleConfig {
  id: VehicleId;
  number: string;
  name: string;
  englishName: string;
  tagline: string;
  blurb: string;
  accent: string;
  /** Rigid-body numbers used by the solver. */
  mass: number;
  inertia: number;
  wheelRadius: number;
  engineBase: number;
  /** Rated engine cruise speed in m/s before power tapers off naturally. */
  topSpeed: number;
  /** Local X of each suspension contact point. */
  wheelPositions: number[];
  /** Local Y of every wheel hub. */
  wheelLocalY: number;
  /** Optional per-vehicle strut travel, in metres. */
  suspensionTravel?: number;
  /** Share of engine/brake force routed to each wheel (sums to 1). */
  wheelShares: number[];
  /** Airborne rotation torque. */
  rotTorque: number;
  unlockCoins: number;
  unlockBest: number;
  unlockMedals?: number;
  unlockMap?: MapId;
  chassisPoints: Vec2[];
  roofPoints: Vec2[];
  displayLength: number;
  displayHeight: number;
  /** Local exhaust / nitro nozzle anchor. */
  exhaustPoint: Vec2;
  /** Unit vector of the exhaust plume in vehicle space. */
  exhaustDir: Vec2;
  /** Local front headlight anchor used by the night beam. */
  headlightPoint: Vec2;
}

export interface VehicleStats {
  /** Fixed at launch; never points into the player's mutable garage. */
  parts: Readonly<EquippedParts>;
  engineFactor: number;
  topSpeedFactor: number;
  springFactor: number;
  damperFactor: number;
  gripFactor: number;
  fuelCapacity: number;
  fuelEfficiency: number;
}

export interface TrailerState {
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  omega: number;
  wheelCompression: number;
  wheelSpin: number;
  wheelWorld: Vec2;
  contact: boolean;
  crates: number;
}

export interface CarState {
  trailer?: TrailerState;
  hopCooldown?: number;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  omega: number;
  wheelSpin: number[];
  /** Suspension travel, in metres along each local strut, positive in bump. */
  wheelCompression: number[];
  contact: boolean[];
  wheelWorld: Vec2[];
  contactCount: number;
  maxX: number;
  crashed: boolean;
  crashTimer: number;
}

export interface DriveInput {
  throttle: boolean;
  brake: boolean;
  gasHeld: boolean;
  brakeHeld: boolean;
  canDrive: boolean;
}

export interface PhysicsModifiers {
  /** Grounded nitro raises wheel torque and engine speed ceiling while boosting. */
  nitro: boolean;
  /** Raw button press, independent of automatic ignition or remaining charge. */
  active?: boolean;
  thrustAvailable?: boolean;
  /** Fixed-step race clock and per-run damage shared with track rendering. */
  runTime?: number;
  bridges?: BridgeState;
  /** Active rule/physics mutators (roguelite cards, trial constraints, future workshop). */
  mutators?: Readonly<import("./physics/mutators").RunMutators>;
}

export interface BodyImpact {
  x: number;
  y: number;
  /** Impact speed along the surface normal. */
  strength: number;
}

export interface PhysicsEvents {
  hopped?: boolean;
  thrustActive?: boolean;
  cargoLost?: number;
  cargoBump?: boolean;
  wasGrounded: boolean;
  grounded: boolean;
  wasWheelGrounded: boolean;
  wheelGrounded: boolean;
  nitroActive: boolean;
  gliding: boolean;
  wheelieAssist: boolean;
  /** Closing speed along the surface normal on first wheel contact (m/s). */
  landingSpeed?: number;
  bodyContact: boolean;
  crashed: boolean;
  impacts: BodyImpact[];
  /** Closest rock face in warning range, including a direct roof strike. */
  ceiling?: Vec2 & { clearance: number };
}

export type JumpTier = 0 | 1 | 2 | 3;

export interface JumpState {
  airborne: boolean;
  duration: number;
  tier: JumpTier;
  flash: number;
  flashColor: string;
  landing: number;
  landingTier: JumpTier;
  calloutTime: number;
  calloutTier: JumpTier;
  calloutReward: number;
  /** Signed net rotation accumulated during the current airborne phase. */
  airRotation: number;
  /** Full 360° flips already announced this airborne phase. */
  flipsCompleted: number;
  /** Seconds the current wheelie has been balanced. */
  wheelieTime: number;
  /** Per-second wheelie payout accumulator. */
  wheelieTick: number;
  /** Consecutive perfect landings, capped at 5. */
  perfectCombo: number;
  /** Remaining nitro boost seconds. */
  nitroTime: number;
  /** Remaining magnetic coin attraction seconds. */
  magnetTime: number;
  /** In-world stunt headline; empty falls back to the jump tier title. */
  stuntTitle: string;
  stuntSubtitle: string;
}

export type ImpactMode = "off" | "air" | "impact" | "crash";

export interface FrameFxState {
  mode: ImpactMode;
  airborne: boolean;
  tier: number;
  color: string;
  pulse: number;
}

export interface CameraState {
  x: number;
  y: number;
  scale: number;
}

export interface ViewState {
  x: number;
  y: number;
  scale: number;
}

export interface RenderContext {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  view: ViewState;
  time: number;
  stage: StageInfo;
  palette: BiomePalette;
  /** Isolated close-up for the title screen. Never changes the live FOV. */
  showcase?: boolean;
  mapSheet?: boolean;
  /** A still has no following frame in which to refresh stale scenery. */
  still?: boolean;
  /** Optional mobile/adaptive render quality budget. */
  quality?: {
    tier: RenderQualityTier;
    mountainPixelBudget: number;
    filmGrain: boolean;
    groundGrain: boolean;
    rockStep: number;
    rockShadows: boolean;
    gravelEnabled: boolean;
    grassSpacing: number;
  };
}

export type ItemType = "coin" | "fuel" | "nitro" | "magnet";

export interface Item {
  type: ItemType;
  x: number;
  y: number;
  /** Velocity used by magnetic attraction; 0 for untouched items. */
  vx: number;
  vy: number;
  phase: number;
  alive: boolean;
}

export type ParticleType =
  | "dust"
  | "smoke"
  | "spark"
  | "streak"
  | "shockwave"
  | "coin"
  | "flame"
  | "debris";

/* ---------- biomes / surface hazards ---------- */
export type BiomeId = "alpine" | "glacier" | "canyon" | "summit" | "cavern" | "fjord" | "trestle" | "volcano" | "lunar";
export type MapId = BiomeId | "medley";
export type SurfaceKind = "ground" | "ice" | "mud" | "gravel";
export type DetailStyle = "pine" | "snow" | "rock" | "aurora";
export type AtmosphereMode = "mote" | "snow" | "sand" | "night";

/**
 * Flat, blendable palette for one 500 m stage. Every colour is a `#rrggbb`
 * string so two stages can be cross-faded with a plain channel lerp.
 */
export interface BiomePalette {
  skyTop: string;
  skyUpper: string;
  skyMid: string;
  skyLow: string;
  skyHorizon: string;
  skyBottom: string;
  sunGlow: string;
  sunCore: string;
  sunEdge: string;
  sunAlpha: number;
  starAlpha: number;
  cloudAlpha: number;
  aurora: number;
  birdAlpha: number;
  farTop: string;
  farBottom: string;
  midTop: string;
  midBottom: string;
  nearTop: string;
  nearBottom: string;
  crestColor: string;
  crestAlpha: number;
  treeColor: string;
  treeAlpha: number;
  snowCap: number;
  hazeColor: string;
  hazeAlpha: number;
  groundTop: string;
  groundUpper: string;
  groundMid: string;
  groundBottom: string;
  rim: string;
  rimHalo: string;
  rimSoft: string;
  strataColor: string;
  detailColor: string;
  rockColor: string;
  detailStyle: DetailStyle;
  detailMix: Record<DetailStyle, number>;
  atmosphere: AtmosphereMode;
  nightFactor: number;
}

export interface StageInfo {
  id: BiomeId;
  /** Local stage slot, 0–3. */
  index: number;
  cycle: number;
  globalStage: number;
  stageLabel: string;
  name: string;
  english: string;
  hint: string;
  accent: string;
}

export interface SurfaceState {
  kind: SurfaceKind;
  grip: number;
  rollingResistance: number;
  dragMultiplier: number;
}

export interface SurfacePatch {
  kind: Exclude<SurfaceKind, "ground">;
  /** World X of the patch bounds. */
  start: number;
  end: number;
  stage: number;
}

export interface UpdraftVent {
  x: number;
  width: number;
  phase: number;
}

export interface Particle {
  type: ParticleType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  length?: number;
  color?: string;
  radius?: number;
  phase?: number;
}

export interface HudSnapshot {
  distance: number;
  best: number;
  coins: number;
  runCoins: number;
  fuel: number;
  fuelCapacity: number;
  speed: number;
  playing: boolean;
  crashed: boolean;
  stageLabel: string;
  stageName: string;
  stageAccent: string;
  nitro: number;
  nitroCapacity: number;
  infiniteNitro?: boolean;
  /** Remaining seconds on the hydraulic jump; other rigs show nitro on the button. */
  hopCooldown?: number;
  magnet: number;
  combo: number;
  cameraWidth: number;
  baseCameraWidth: number;
  /** Active sprint race clock in ms when running an 800m time-attack. */
  sprintTimeMs?: number;
  /** Target sprint distance in metres (0 for endless runs). */
  sprintTargetDistance?: number;
  /** Optional trial objective readout shown under the distance block. */
  trialObjective?: string;
  /** Storm chase gap in metres (undefined outside storm runs). */
  stormGap?: number;
  /** Storm engulf progress [0, 1] when engulfed. */
  stormEngulf?: number;
  /** Number of roguelite draft cards collected in the current expedition. */
  rogueliteCards?: number;
}

export type RunEndReason = "fuel" | "crash" | "finish" | "storm";

/* ---------- pit bulletin / changelog ---------- */
export type NoticeCategory = "update" | "bulletin";

export type NoticeTagTone = "new" | "tune" | "fix" | "event";

export interface NoticeEntryItem {
  tag: string;
  tone: NoticeTagTone;
  text: string;
}

export interface NoticeEntry {
  /** Stable unique id, e.g. `"update-v2.3.0"`. */
  id: string;
  category: NoticeCategory;
  version?: string;
  /** Display date, e.g. `"2026-11-12"`. */
  date: string;
  title: string;
  summary: string;
  pinned?: boolean;
  items: NoticeEntryItem[];
}

export interface RunResult {
  distance: number;
  coins: number;
  best: number;
  record: boolean;
  reason: RunEndReason;
  mode: RunMode;
  recordMode?: GhostMode;
  challengeWin: boolean;
  rivalDistance: number;
  dailyRecord: boolean;
  dailyRolledOver?: boolean;
  highlightStunt: string;
  ghostOutcome: string;
  bounty: number;
  /** True when the run already spent its single ridge-rescue on a rollover. */
  rescueUsed: boolean;
  /** Actual rescues consumed / total rescue capacity (supports roguelite extra rescues & disabled rescue). */
  rescueCount?: number;
  maxRescues?: number;
  rescueDisabled?: boolean;
  /** Sprint finish time in ms (only set when reason === "finish"). */
  finishMs?: number;
  /** Today's best sprint finish time in ms (0 when none). */
  bestMs?: number;
  /** Rival target finish time in ms for sprint challenges. */
  rivalMs?: number;
  /** Target sprint distance when running a sprint or sprint challenge. */
  sprintDistance?: number;
  sprintRecord?: boolean;
  /** 1-based pack standing when racing >=2 rival ghosts. */
  packRank?: number;
  packTotal?: number;
  /** Maps newly unlocked via mileage or medals on this run. */
  unlockedMaps?: MapId[];
  /** License trial settlement metadata when mode === "trial". */
  trialId?: string;
  trialName?: string;
  trialMedal?: MedalTier | null;
  trialBestMedal?: MedalTier | null;
  trialImproved?: boolean;
  trialMetricLabel?: string;
  trialFailNote?: string;
  trialHasNext?: boolean;
  /** Roguelite card count collected during the expedition. */
  rogueliteCardNames?: string[];
  /** Newly unlocked honor liveries earned from this run. */
  unlockedLiveries?: string[];
}

export type GameState = "intro" | "playing" | "paused" | "over";

export interface UpgradeDefinition {
  key: UpgradeKey;
  label: string;
  english: string;
  blurb: string;
  accent: string;
}
