import type {
  TerrainVersion,
  UpgradeDefinition,
  UpgradeLevels,
  VehicleConfig,
  VehicleId,
  VehicleStats,
} from "./types";

/* ---------- world / solver ---------- */
export const START_X = 6;
export const CHUNK = 44;
export const GOAL_STEP = 1 / 120;

/* ---------- camera ---------- */
export const DEFAULT_CAMERA_WIDTH = 36;
export const MIN_CAMERA_WIDTH = 28;
export const MAX_CAMERA_WIDTH = 52;
export const CAMERA_WIDTH_STEP = 2;
export const CAMERA_WIDTH_PRESETS = [32, 36, 41, 46] as const;

export const GRAVITY = 10.2;
/** Design top speed, 26 m/s = 94 km/h. The ridge is tuned to stay planted here. */
export const MAX_LINEAR_SPEED = 26;
/** Vertical solver safety limit, independent of engine boost. */
export const MAX_VERTICAL_SPEED = 45;
export const SPRING = 29000;
export const DAMPER = 1650;
export const BRAKE = 2550;
/**
 * Reverse gear thrust in newtons. Deliberately an absolute force rather than a
 * fraction of `engineBase`, so engine upgrades (and per-vehicle tuning) never
 * change how a rig backs out of a stuck spot.
 */
export const REVERSE_FORCE = 760;
/** Extra drivetrain drag while rolling backward (N per m/s); no hard speed cap. */
export const REVERSE_DRAG = 70;
/** Below this |vx|, a fresh brake press engages reverse instead of braking. */
export const REVERSE_ENGAGE_SPEED = 0.3;
export const AIR_DAMPING = 0.26;
export const DUAL_PEDAL_DAMPING = 2.8;
export const GROUND_DAMPING = 0.7;

export const FUEL_BASE_CAPACITY = 100;
export const FUEL_PICKUP_AMOUNT = 24;
export const LOW_FUEL_RATIO = 0.2;
export const REFUEL_NOTICE_RATIO = 0.7;
export const RESPAWN_FUEL_COST = 15;
export const RESCUE_FUEL_COST = 30;
/** Barrels spawn on evenly spaced even chunks, clear of the coin arcs. */
export const FUEL_CHUNK_INTERVAL = 6;
export const CRASH_SETTLE_TIME = 1.35;
/** Travel consumes fuel even while coasting. Upgrades reduce the engine overhead. */
export const FUEL_BURN_PER_METRE = 0.126;
export const FUEL_BURN_IDLE = 0.35;
export const FUEL_BURN_THROTTLE_PER_METRE = 0.025;
/** Engine load in fuel units/s when trying to pull away or stalled. */
export const FUEL_BURN_MIN_THROTTLE = 0.6;
export const FUEL_CAPACITY_PER_LEVEL = 9;
export const FUEL_EFFICIENCY_PER_LEVEL = 0.025;
/** Grounded + throttle held + no progress for this long triggers auto-recovery. */
export const STUCK_RECOVER_TIME = 4;
/**
 * A car resting this far past vertical (world roll, rad), nearly motionless,
 * for TIPPED_SETTLE_TIME has settled on its tail / side and cannot recover.
 */
export const TIPPED_ROLL = 1.35;
export const TIPPED_MAX_SPEED = 1.2;
export const TIPPED_MAX_SPIN = 1;
export const TIPPED_SETTLE_TIME = 2.2;

/* ---------- persistence ---------- */
export const SAVE_KEY = "ridge-run-v2";
export const LEGACY_SAVE_KEY = "ridge-run-v1";
export const SAVE_BACKUP_KEY = "ridge-run-v2-backup";
export const LEGACY_BACKUP_KEY = "ridge-run-v1-backup";
export const RULESET_BACKUP_KEY = "ridge-run-v2-ruleset-3-backup";
export const MAX_UPGRADE_LEVEL = 10;
export const MAX_SAVE_INT = 100_000_000;
/**
 * Bump when a balance change invalidates old distances. Loading a save written
 * under an older ruleset clears best distances and saved ghosts exactly once,
 * while coins, garage upgrades and vehicle unlocks are kept.
 */
export const CURRENT_RULESET = 3;

/* ---------- stunt scoring ---------- */
export const JUMP_STAGES = [
  { time: 0.35, reward: 1, title: "飞跃", color: "#f0b15e" },
  { time: 0.8, reward: 3, title: "大飞跃", color: "#89d8c8" },
  { time: 1.5, reward: 6, title: "超级飞跃", color: "#fff0bd" },
] as const;

/* ---------- stunts / nitro / power-ups ---------- */
export const MAX_NITRO_TIME = 2.4;
export const NITRO_PICKUP_TIME = 1.5;
export const NITRO_PERFECT_TIME = 0.9;
export const NITRO_FLIP_TIME = 0.5;
export const NITRO_THRUST = 1.4;
/** Nitro burst ceiling, 36 m/s = 130 km/h. */
export const NITRO_MAX_SPEED = 36;
/** Rate at which the temporary speed allowance fades after releasing boost. */
export const NITRO_OVERSPEED_DECEL = 6;
/** Chance that a chunk carries a turbo cylinder. */
export const NITRO_SPAWN_CHANCE = 0.22;
export const FLIP_TOLERANCE = 0.42;
export const FLIP_REWARD = 12;
export const PERFECT_MIN_AIR = 0.45;
export const PERFECT_ANGLE = 0.16;
export const PERFECT_MAX_COMBO = 5;
export const WHEELIE_MIN_SPEED = 2.5;
export const WHEELIE_ANGLE = 0.18;
export const WHEELIE_START = 1.5;
export const WHEELIE_INTERVAL = 1;
export const WHEELIE_REWARD = 2;
export const MAGNET_DURATION = 10;
export const MAGNET_MAX_TIME = 12;
export const MAGNET_RADIUS = 6.8;

/* ---------- ghost replay / challenge codes ---------- */
export const GHOST_SAMPLE_INTERVAL = 0.15;
export const GHOST_MAX_FRAMES = 1200;
export const GHOST_SHARE_MAX_FRAMES = 240;
export const MAX_GHOST_DISTANCE = 250_000;
/** Maximum sampled endpoint travel beyond the scored run distance. */
export const GHOST_DISTANCE_OVERSHOOT = 5;
export const MAX_GHOST_SHARE_STRIDE_V1 = 255;
export const MAX_GHOST_STRIDE = 65535;
export const GHOST_CODE_PREFIX = "RR2.";
export const GHOST_ALPHA = 0.32;
export const GHOST_FINISHED_ALPHA = 0.22;
export const GHOST_RADAR_RANGE = 120;
export const GHOST_MIN_OVERTAKE = 80;

/* ---------- daily trial / rival challenge ---------- */
export const DAILY_FAIR_LEVEL = 5;
export const DAILY_FIRST_MIN_DISTANCE = 150;
export const DAILY_FIRST_BOUNTY = 40;
export const DAILY_RECORD_MIN_DISTANCE = 200;
export const DAILY_RECORD_BOUNTY = 25;
export const CHALLENGE_WIN_BOUNTY = 35;

/* ---------- pit contracts ---------- */
export const MISSION_SLOTS = 3;

/* ---------- biomes ---------- */
export const STAGE_LENGTH = 500;
export const BIOME_PERIOD = 2000;
export const BIOME_TRANSITION = 45;
export const LEGACY_TERRAIN_VERSION = 1;
/** Second revision: smooth loop seams, original crest wavelengths. */
export const SMOOTH_TERRAIN_VERSION = 2;
export const PLANTED_TERRAIN_VERSION = 3;
export const CURRENT_TERRAIN_VERSION = PLANTED_TERRAIN_VERSION;
/** Distance into the ridge where the profile first leaves the launch apron. */
export const TERRAIN_RAMP_START = 7;
/**
 * Frozen: v1 and v2 were identical up to the second loop seam, which is why the
 * first route change ever shipped could project old ghosts frame-by-frame.
 */
export const FIRST_TERRAIN_CHANGE_DISTANCE = BIOME_PERIOD * 2;
/**
 * v1 and v2 differ after the second loop boundary. v3 changes the waves
 * immediately after the launch apron, so old ghosts need an earlier projection.
 */
export function firstTerrainChangeDistance(
  from: TerrainVersion,
  to: TerrainVersion,
): number {
  if (from === to) return Number.POSITIVE_INFINITY;
  const legacyPair =
    from <= SMOOTH_TERRAIN_VERSION && to <= SMOOTH_TERRAIN_VERSION;
  return legacyPair ? FIRST_TERRAIN_CHANGE_DISTANCE : TERRAIN_RAMP_START;
}
export const TERRAIN_LOOP_BOOST_STEP = 0.12;
/** The new cap is first reached after the seam at 14,000 m. */
export const TERRAIN_LOOP_BOOST_CAP = 0.75;
/** Frozen v1/v2 amplification ceiling, kept verbatim for ghost replay fidelity. */
export const TERRAIN_LOOP_BOOST_CAP_V2 = 0.42;
export const TERRAIN_LOOP_BOOST_RAMP = 140;
export const ICE_GRIP = 0.52;
export const MUD_GRIP = 0.78;
export const TIRE_PENALTY_OFFSET = 0.45;

/* ---------- vehicles ---------- */
export const VEHICLES: Record<VehicleId, VehicleConfig> = {
  rally: {
    id: "rally",
    number: "07",
    name: "阿尔卑斯拉力车",
    englishName: "ALPINE RALLY",
    tagline: "均衡 · 双轮驱动",
    blurb:
      "为山脊试炼打磨的经典双门拉力车。重心居中，抓地与姿态都足够宽容，是熟悉赛道的可靠伙伴。",
    accent: "#f0b15e",
    mass: 150,
    inertia: 152,
    wheelRadius: 0.46,
    engineBase: 980,
    wheelPositions: [-1.08, 1.08],
    wheelLocalY: 0.34,
    wheelShares: [0.54, 0.46],
    rotTorque: 4.15,
    unlockCoins: 0,
    unlockBest: 0,
    chassisPoints: [
      { x: -1.48, y: 0.24 },
      { x: 0, y: 0.31 },
      { x: 1.52, y: 0.18 },
    ],
    // Roof probes sit on the drawn body outline (VehicleRenderer.drawRally):
    // rear-window/roof corner, roof-rack lamps and the windscreen header.
    roofPoints: [
      { x: -0.32, y: -0.64 },
      { x: 0.15, y: -0.8 },
      { x: 0.58, y: -0.62 },
    ],
    displayLength: 3.7,
    displayHeight: 2.05,
    exhaustPoint: { x: -1.48, y: 0.24 },
    exhaustDir: { x: -0.985, y: -0.174 },
    headlightPoint: { x: 1.45, y: -0.09 },
  },
  moto: {
    id: "moto",
    number: "12",
    name: "山脊轻骑",
    englishName: "RIDGE RUNNER",
    tagline: "轻量 · 空翻专家",
    blurb:
      "钢管车架与俯冲骑手的全地形轻骑。车轻、起速快，空中旋转扭矩极高，敢在断崖上多翻半圈。",
    accent: "#89d8c8",
    mass: 105,
    inertia: 82,
    wheelRadius: 0.44,
    engineBase: 900,
    wheelPositions: [-0.94, 0.94],
    wheelLocalY: 0.34,
    wheelShares: [0.5, 0.5],
    rotTorque: 6.8,
    unlockCoins: 350,
    unlockBest: 600,
    chassisPoints: [
      { x: -0.98, y: 0.25 },
      { x: 0, y: 0.32 },
      { x: 1.02, y: 0.2 },
    ],
    // Seat tail, rider helmet crown and handlebar end (VehicleRenderer.drawMoto).
    roofPoints: [
      { x: -0.7, y: -0.38 },
      { x: 0.36, y: -1.02 },
      { x: 0.86, y: -0.52 },
    ],
    displayLength: 2.85,
    displayHeight: 2.15,
    exhaustPoint: { x: -0.82, y: 0.08 },
    exhaustDir: { x: -0.985, y: -0.174 },
    headlightPoint: { x: 0.78, y: -0.34 },
  },
  truck: {
    id: "truck",
    number: "88",
    name: "极地重卡",
    englishName: "POLAR HAULER",
    tagline: "重载 · 六轮三轴",
    blurb:
      "方头工业重卡，三轴六轮全部参与悬挂与驱动。车身沉、转向稳，翻车倾角阈值下几乎贴着山脊爬行。",
    accent: "#9ec7b4",
    mass: 245,
    inertia: 270,
    wheelRadius: 0.52,
    engineBase: 1500,
    wheelPositions: [-1.35, -0.2, 1.35],
    wheelLocalY: 0.34,
    wheelShares: [0.3, 0.36, 0.34],
    rotTorque: 2.7,
    unlockCoins: 900,
    unlockBest: 1200,
    chassisPoints: [
      { x: -2.18, y: 0.3 },
      { x: -0.1, y: 0.36 },
      { x: 2.12, y: 0.24 },
    ],
    // Container rear/front top, cab roof and windscreen header
    // (VehicleRenderer.drawTruck); the old front probe floated 0.29 m above the
    // sloped windscreen and the container's rear corner was uncovered.
    roofPoints: [
      { x: -2.1, y: -0.92 },
      { x: -0.4, y: -0.94 },
      { x: 0.8, y: -1.0 },
      { x: 1.5, y: -0.76 },
    ],
    displayLength: 5.1,
    displayHeight: 2.45,
    exhaustPoint: { x: 0.2, y: -1.29 },
    exhaustDir: { x: -0.34, y: -0.94 },
    headlightPoint: { x: 1.62, y: -0.05 },
  },
};

export const VEHICLE_ORDER: VehicleId[] = ["rally", "moto", "truck"];

/* ---------- upgrades ---------- */
export const UPGRADES: UpgradeDefinition[] = [
  {
    key: "engine",
    label: "引擎",
    english: "ENGINE",
    blurb: "推力 +8% / 级",
    accent: "#f0b15e",
  },
  {
    key: "suspension",
    label: "悬挂",
    english: "SUSPENSION",
    blurb: "刚度 +4.5% · 阻尼 +6.5% / 级",
    accent: "#89d8c8",
  },
  {
    key: "tires",
    label: "轮胎",
    english: "TIRES",
    blurb: "抓地力 +7% / 级",
    accent: "#e1c79a",
  },
  {
    key: "fuel",
    label: "油箱",
    english: "FUEL TANK",
    blurb: `容量 +${FUEL_CAPACITY_PER_LEVEL} · 发动机额外油耗 −${FUEL_EFFICIENCY_PER_LEVEL * 100}% / 级`,
    accent: "#eb633a",
  },
];

export function upgradeCost(currentLevel: number): number {
  return Math.round(15 * Math.pow(1.42, currentLevel - 1));
}

export function deriveVehicleStats(
  upgrades: UpgradeLevels,
): VehicleStats {
  const engine = upgrades.engine - 1;
  const suspension = upgrades.suspension - 1;
  const tires = upgrades.tires - 1;
  const fuel = upgrades.fuel - 1;
  return {
    engineFactor: 1 + engine * 0.08,
    springFactor: 1 + suspension * 0.045,
    damperFactor: 1 + suspension * 0.065,
    gripFactor: 1 + tires * 0.07,
    fuelCapacity: FUEL_BASE_CAPACITY + fuel * FUEL_CAPACITY_PER_LEVEL,
    fuelEfficiency: 1 - fuel * FUEL_EFFICIENCY_PER_LEVEL,
  };
}
