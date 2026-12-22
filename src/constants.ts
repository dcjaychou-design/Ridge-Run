import type {
  EquippedParts,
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
export const CAMERA_SPEED_PULLBACK = 0.16;
export const CAMERA_NITRO_PULLBACK = 0.06;
export const CAMERA_PORTRAIT_MAGNIFICATION = 1.32;

export const GRAVITY = 9.8;
/** Reference cruise speed (24 m/s ≈ 86 km/h) used by camera zoom scaling. */
export const MAX_LINEAR_SPEED = 24;
/** High numerical horizontal safety ceiling so gravity/boost never hit an artificial wall. */
export const MAX_SOLVER_SPEED = 48;
/** Vertical solver safety limit, independent of engine boost. */
export const MAX_VERTICAL_SPEED = 44;
/** Strut travel in metres. A progressive bump stop takes over on hard landings. */
export const SUSPENSION_TRAVEL = 0.26;
export const SPRING = 10800;
export const BUMP_STOP = 62000;
export const DAMPER = 820;
export const REBOUND_DAMPING = 1.38;
/** Powered struts store sustained load, then assist extension over a crest. */
export const CREST_REBOUND_ACCEL = 32;
/** Fraction of the drive torque apportioned by travel instead of axle share. */
export const LOAD_BIAS = 0.4;
/** First gear multiplies wheel torque only at low road speeds. */
export const LOW_GEAR_GAIN = 0.28;
export const BRAKE = 2450;
/**
 * Reverse gear thrust as a fraction of stock `engineBase`, so every vehicle
 * (including the heavy hauler) can reliably reverse up slopes while engine
 * upgrades never make reverse twitchy.
 */
export const REVERSE_THRUST = 0.9;
/** Extra drivetrain drag while actively driving in reverse gear (N per m/s). */
export const REVERSE_DRAG = 65;
/** Below this |vx|, a fresh brake press engages reverse instead of braking. */
export const REVERSE_ENGAGE_SPEED = 0.3;
export const AIR_DAMPING = 0.26;
export const DUAL_PEDAL_DAMPING = 8;
/** Carried throttle builds with clearance. A fresh input reacts immediately. */
export const AIR_CONTROL_GAIN = 1.4;
export const AIR_CONTROL_FULL_HEIGHT = 1.5;
export const GROUND_DAMPING = 0.7;

export const FUEL_BASE_CAPACITY = 82;
export const FUEL_PICKUP_AMOUNT = 36;
export const LOW_FUEL_RATIO = 0.2;
export const REFUEL_NOTICE_RATIO = 0.72;
export const RESPAWN_FUEL_COST = 15;
export const RESCUE_FUEL_COST = 30;
/** Barrels spawn on evenly spaced even chunks, clear of the coin arcs. */
export const FUEL_CHUNK_INTERVAL = 6;
export const CRASH_SETTLE_TIME = 1.35;
/** Engine fuel consumption in units/s: low at idle/coasting, higher under throttle load. */
export const FUEL_BURN_IDLE = 1.0;
export const FUEL_BURN_THROTTLE = 2.4;
export const FUEL_BURN_NITRO = 0.65;
export const FUEL_BURN_REVERSE = 1.3;
export const FUEL_CAPACITY_PER_LEVEL = 12;
export const FUEL_EFFICIENCY_PER_LEVEL = 0.03;
/** Minimum airborne time (s) before triggering takeoff VFX, SFX and landing cues. */
export const AIR_TAKEOFF_THRESHOLD = 0.14;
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
export const RULESET_BACKUP_KEY = "ridge-run-v2-ruleset-5-backup";
export const MAX_UPGRADE_LEVEL = 10;
export const MAX_SAVE_INT = 100_000_000;
/**
 * Bump when a balance or terrain overhaul invalidates old distances. Loading a
 * save written under an older ruleset clears best distances and saved ghosts
 * once (after backing up the raw save), while keeping coins, upgrades & unlocks.
 */
export const CURRENT_RULESET = 5;

/* ---------- stunt scoring ---------- */
export const JUMP_STAGES = [
  { time: 0.35, reward: 1, title: "飞跃", color: "#f0b15e" },
  { time: 0.8, reward: 3, title: "大飞跃", color: "#89d8c8" },
  { time: 1.5, reward: 6, title: "超级飞跃", color: "#fff0bd" },
] as const;

/* ---------- stunts / nitro / power-ups ---------- */
export const MAX_NITRO_TIME = 3.0;
export const NITRO_PICKUP_TIME = 1.8;
export const NITRO_PERFECT_TIME = 1.0;
export const NITRO_FLIP_TIME = 0.7;
export const NITRO_THRUST = 1.45;
/** Engine drive-speed multiplier while nitro is injecting on the ground. */
export const NITRO_SPEED_MULT = 1.32;
/** Speedometer full-scale reference speed (34 m/s = 122 km/h). */
export const NITRO_MAX_SPEED = 34;
/** Chance that a chunk carries a turbo cylinder. */
export const NITRO_SPAWN_CHANCE = 0.22;
export const FLIP_TOLERANCE = 0.42;
export const FLIP_REWARD = 12;
export const PERFECT_MIN_AIR = 0.45;
export const PERFECT_ANGLE = 0.16;
export const PERFECT_IMPULSE = 1.2;
export const PERFECT_MAX_COMBO = 5;
/** Consecutive perfect landings from this combo onward also return fuel. */
export const PERFECT_FUEL_COMBO = 2;
export const PERFECT_FUEL_REBATE = 2;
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
export const QR_CHALLENGE_PREFIX = "RRQ.";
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

/* ---------- 800m sprint time-attack & multi-ghost pack ---------- */
export const SPRINT_DISTANCE = 800;
export const SPRINT_DAILY_BOUNTY = 40;
export const SPRINT_RECORD_BOUNTY = 25;
export const MAX_SPRINT_MS = 3_600_000;
export const MAX_RIVAL_GHOSTS = 4;
export const RIVAL_GHOST_COLORS = ["#f0b15e", "#ff7a59", "#a78bfa", "#60d394"] as const;

/* ---------- pit contracts ---------- */
export const MISSION_SLOTS = 3;

/* ---------- biomes ---------- */
export const STAGE_LENGTH = 500;
export const BIOME_PERIOD = 2000;
export const BIOME_TRANSITION = 45;
export const CURRENT_TERRAIN_VERSION: TerrainVersion = 6;
/** Length of each modular set-piece terrain block in world metres. */
export const TERRAIN_SEGMENT_LENGTH = 56;
/** Distance into the ridge where the profile first leaves the launch apron. */
export const TERRAIN_RAMP_START = 7;
export const TERRAIN_LOOP_BOOST_STEP = 0.12;
/** Multi-loop amplification ceiling (approached smoothly past 12,000 m). */
export const TERRAIN_LOOP_BOOST_CAP = 0.65;
export const TERRAIN_LOOP_BOOST_RAMP = 140;
export const TUNNEL_MIN_CLEARANCE = 3.2;
export const TUNNEL_MAX_CLEARANCE = 4.2;
export const CEILING_WARNING_GAP = 1.2;
export const ICE_GRIP = 0.42;
export const MUD_GRIP = 0.74;
export const GRAVEL_GRIP = 0.81;
export const GRAVEL_ROLLING_RESISTANCE = 310;
export const GRAVEL_DRAG_MULTIPLIER = 1.35;
export const LUNAR_GRAVITY_SCALE = 0.42;
export const TIRE_PENALTY_OFFSET = 0.55;

/* ---------- track interactions ---------- */
export const GATE_RADIUS = 1.28;
export const GATE_NITRO_TIME = 0.8;
export const GATE_COINS = 8;
export const PAD_LENGTH = 3.2;
export const PAD_IMPULSE = 4.5;
export const PAD_COOLDOWN = 0.8;
export const BARRIER_HEIGHT = 1.15;
export const BARRIER_COINS = 2;
export const BARRIER_DRAG = 1.8;
export const TRUCK_BARRIER_REDUCTION = 0.75;
export const WIND_WARNING_DISTANCE = 40;
export const WIND_PEAK_ACCEL = 5;
export const WIND_GROUND_WEIGHT = 0.3;
export const WIND_PITCH_FACTOR = 0.055;
export const BRIDGE_ENTRY_SPEED = 9;
export const BRIDGE_OVERLOAD_MASS = 230;
export const BRIDGE_SLOW_SPEED = 3;
export const BRIDGE_BREAK_TIME = 2;
export const BRIDGE_FLEX_PER_KG = 0.0027;
export const GEOTHERMAL_LIFT = 9.5;
/** Initial steam kick off the road; sustained lift alone is below 1g. */
export const GEOTHERMAL_LAUNCH_SPEED = 3.2;
export const GEOTHERMAL_PERIOD = 6;
export const GEOTHERMAL_WARNING = 1.2;
export const GEOTHERMAL_ERUPTION = 2.2;
export const ROCK_WARNING_DISTANCE = 35;
export const ROCK_FALL_TIME = 2;
export const ROCK_RADIUS = 0.72;
export const ROCK_SPEED_FACTOR = 0.75;
export const CRYSTAL_NITRO_TIME = 0.8;

/* ---------- tactical builds & signature handling ---------- */
export const FACTORY_PARTS: Readonly<EquippedParts> = { tire: "stock", mod: "standard" };
export const RALLY_ANGLE_FACTOR = 1.15;
export const RALLY_IMPULSE_FACTOR = 1.4;
export const MOTO_FLIP_BONUS = 0.4;
export const MOTO_WHEELIE_DRIVE = 1.1;
export const MOTO_WHEELIE_BURN = 0.92;
export const MOTO_WHEELIE_DAMPING = 2.4;
export const TRUCK_MUD_REDUCTION = 0.35;
export const CRAWLER_GRIP_RECOVERY = 0.8;
export const GLIDE_FALL_LIMIT = 4;
export const GLIDE_MAX_LIFT = 5.8;
export const GLIDE_FULL_SPEED = 20;
export const GLIDE_UPDRAFT_FACTOR = 1.6;
export const UPDRAFT_LIFT = 4.4;
export const HOP_COOLDOWN = 2.4;
export const HOP_SPEED = 6.6;
export const LUNAR_ROLL_FACTOR = 0.22;
export const LUNAR_THRUST_ACCEL = 4.5;
/** Seconds of nitro spent per second of airborne thrust. */
export const LUNAR_THRUST_COST = 0.6;

/* ---------- articulated supply rig ---------- */
export const TRAILER_HITCH = { x: -1.66, y: 0.14 } as const;
/** Distance along the drawbar from the bed centre to the tractor hitch. */
export const TRAILER_LENGTH = 1.65;
export const TRAILER_HALF_WIDTH = 1.03;
export const TRAILER_WHEEL_Y = 0.31;
export const TRAILER_WHEEL_RADIUS = 0.37;
export const TRAILER_ANGLE_LIMIT = 1.05;
export const TRAILER_MASS = 58;
export const TRAILER_HINGE_DAMPING = 2.8;
export const TRAILER_MAX_SPIN = 13;
export const CARGO_BUMP_SPEED = 3.1;
export const CARGO_DROP_SPEED = 7.6;
export const CARGO_TIP_ANGLE = 1.08;
export const CARGO_MULTIPLIERS = [0, 1.5, 2, 2.8] as const;
export const CARGO_CRATES = CARGO_MULTIPLIERS.length - 1;
export const CARGO_BASE_COINS = 10;
export const CARGO_FUEL = 10;

/* ---------- parts ---------- */
export const STUD_GRIP_RECOVERY = 0.6;
export const STUD_ROLL_FACTOR = 1.06;
export const MUD_ROLL_REDUCTION = 0.55;
export const MUD_SPEED_FACTOR = 0.97;
export const SLICK_DRY_DRIVE = 1.08;
export const SLICK_SPEED_FACTOR = 1.05;
export const SLICK_WET_GRIP = 0.85;
export const CAGE_MASS_FACTOR = 1.1;
export const CAGE_BOUNCE_SPEED = 1.2;
export const WING_DOWNFORCE = 2.6;
export const WING_TURN_FACTOR = 0.86;
export const TANK_CAPACITY_BONUS = 35;
export const TANK_CENTER_RISE = 0.06;
export const TANK_TURN_FACTOR = 0.92;
export const TURBO_NITRO_CAPACITY = 4.2;
export const TURBO_CHARGE_FACTOR = 1.25;
export const TURBO_BURN_FACTOR = 1.2;

/* ---------- vehicles ---------- */
export const VEHICLES: Record<VehicleId, VehicleConfig> = {
  rally: {
    id: "rally",
    number: "07",
    name: "阿尔卑斯拉力车",
    englishName: "ALPINE RALLY",
    tagline: "均衡 · 四轮驱动",
    blurb:
      "【拉力节奏】完美落地的判定角度放宽 15%，顺坡加速提高 40%。对准落坡，接连抢出弯道。",
    accent: "#f0b15e",
    mass: 155,
    inertia: 158,
    wheelRadius: 0.46,
    engineBase: 775,
    topSpeed: 16.5,
    wheelPositions: [-1.08, 1.08],
    wheelLocalY: 0.34,
    wheelShares: [0.54, 0.46],
    rotTorque: 4.2,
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
      { x: -0.96, y: -0.61 },
      { x: -0.32, y: -0.69 },
      { x: 0.15, y: -0.86 },
      { x: 0.55, y: -0.64 },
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
      "【空中杂技】安全落地时，每圈空翻额外充入 0.4 秒氮气。单轮平衡更稳，加速更快也更省油。",
    accent: "#89d8c8",
    mass: 108,
    inertia: 86,
    wheelRadius: 0.44,
    engineBase: 600,
    topSpeed: 18.2,
    wheelPositions: [-0.94, 0.94],
    wheelLocalY: 0.34,
    wheelShares: [0.5, 0.5],
    rotTorque: 6.1,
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
      "【钢铁破障】撞碎路障时少损失 75% 的速度，泥地滚阻降低 35%。遇上深泥和栅栏也能稳住节奏。",
    accent: "#9ec7b4",
    mass: 252,
    inertia: 280,
    wheelRadius: 0.52,
    engineBase: 1180,
    topSpeed: 14.8,
    wheelPositions: [-1.35, -0.2, 1.35],
    wheelLocalY: 0.34,
    wheelShares: [0.3, 0.36, 0.34],
    rotTorque: 2.6,
    unlockCoins: 900,
    unlockBest: 1200,
    chassisPoints: [
      { x: -2.18, y: 0.3 },
      { x: -0.1, y: 0.36 },
      { x: 1.92, y: 0.24 },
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
  glider: {
    id: "glider",
    number: "24",
    name: "气动滑翔越野车",
    englishName: "AERO GLIDER",
    tagline: "轻翼 · 借风滑翔",
    blurb:
      "【展开滑翔翼】腾空按住主动键或同时踩下双踏板，展开折翼减缓下落。借 1.6 倍上升气流飞越深谷。",
    accent: "#79c7ff",
    mass: 137,
    inertia: 139,
    wheelRadius: 0.43,
    engineBase: 695,
    topSpeed: 17.1,
    wheelPositions: [-1.12, 1.12],
    wheelLocalY: 0.34,
    wheelShares: [0.54, 0.46],
    rotTorque: 3.8,
    unlockCoins: 750,
    unlockBest: 1000,
    chassisPoints: [
      { x: -1.57, y: 0.19 },
      { x: 0, y: 0.28 },
      { x: 1.6, y: 0.16 },
    ],
    // The rigid wing cassette, canopy and nose; fabric is not a crash probe.
    roofPoints: [
      { x: -1.18, y: -0.48 },
      { x: -0.58, y: -0.78 },
      { x: 0.28, y: -0.78 },
      { x: 0.93, y: -0.33 },
    ],
    displayLength: 3.8,
    displayHeight: 2,
    exhaustPoint: { x: -1.57, y: 0.08 },
    exhaustDir: { x: -0.985, y: -0.174 },
    headlightPoint: { x: 1.49, y: -0.11 },
  },
  crawler: {
    id: "crawler",
    number: "55",
    name: "履带雪地工程车",
    englishName: "SNOW CRAWLER",
    tagline: "履带 · 低速强扭",
    blurb:
      "【全地形履带】抵消 80% 冰面和泥地抓地惩罚，破障减速减免 75%。爬陡坡稳健，极速较低，空中转向偏沉。",
    accent: "#ffad58",
    mass: 275,
    inertia: 320,
    // Four independently sprung road wheels per side, radius includes the belt.
    wheelRadius: 0.39,
    engineBase: 1580,
    topSpeed: 13,
    wheelPositions: [-1.38, -0.46, 0.46, 1.38],
    wheelLocalY: 0.37,
    wheelShares: [0.24, 0.26, 0.26, 0.24],
    rotTorque: 2,
    unlockCoins: 650,
    unlockBest: 800,
    chassisPoints: [
      { x: -1.81, y: 0.22 },
      { x: 0, y: 0.34 },
      { x: 1.89, y: 0.18 },
    ],
    // Low engine deck behind the cab, roof corners and windscreen base.
    roofPoints: [
      { x: -1.64, y: -0.6 },
      { x: -0.3, y: -1.07 },
      { x: 0.93, y: -1.07 },
      { x: 1.47, y: -0.53 },
    ],
    displayLength: 4.3,
    displayHeight: 2.3,
    exhaustPoint: { x: -1.66, y: -0.48 },
    exhaustDir: { x: -0.94, y: -0.34 },
    headlightPoint: { x: 1.62, y: -0.22 },
  },
  hopper: {
    id: "hopper",
    number: "31",
    name: "液压弹跳特技车",
    englishName: "HYDRAULIC HOPPER",
    tagline: "液压 · 主动起跳",
    blurb: `【底盘液压跳】车轮接地时点按主动键，原地弹起或抢先跃过路障。每次弹跳冷却 ${HOP_COOLDOWN} 秒。`,
    accent: "#ff815f",
    mass: 145,
    inertia: 143,
    wheelRadius: 0.43,
    engineBase: 730,
    topSpeed: 16.2,
    wheelPositions: [-1.03, 1.03],
    wheelLocalY: 0.39,
    wheelShares: [0.54, 0.46],
    rotTorque: 4.7,
    unlockCoins: 1100,
    unlockBest: 0,
    unlockMedals: 15,
    chassisPoints: [
      { x: -1.39, y: 0.2 },
      { x: 0, y: 0.3 },
      { x: 1.43, y: 0.17 },
    ],
    roofPoints: [
      { x: -0.99, y: -0.44 },
      { x: -0.54, y: -0.75 },
      { x: 0.25, y: -0.75 },
      { x: 0.87, y: -0.4 },
    ],
    displayLength: 3.5,
    displayHeight: 2.05,
    exhaustPoint: { x: -1.36, y: 0.05 },
    exhaustDir: { x: -0.985, y: -0.174 },
    headlightPoint: { x: 1.38, y: -0.12 },
  },
  cargo: {
    id: "cargo",
    number: "70",
    name: "拖挂补给车",
    englishName: "SUPPLY CONVOY",
    tagline: "铰接 · 押运补给",
    blurb: "【物理载货押运】每过 500 米按剩余箱数领取赏金与燃油。落地过猛或拖斗倾覆会甩掉补给箱。",
    accent: "#f6bd66",
    mass: 193,
    inertia: 217,
    wheelRadius: 0.47,
    engineBase: 940,
    topSpeed: 15.2,
    wheelPositions: [-1.1, 1.1],
    wheelLocalY: 0.35,
    wheelShares: [0.53, 0.47],
    rotTorque: 3.1,
    unlockCoins: 1300,
    unlockBest: 1400,
    chassisPoints: [
      { x: -1.53, y: 0.25 },
      { x: 0, y: 0.31 },
      { x: 1.59, y: 0.22 },
    ],
    roofPoints: [
      { x: -1.2, y: -0.49 },
      { x: -0.35, y: -0.91 },
      { x: 0.71, y: -0.91 },
      { x: 1.25, y: -0.44 },
    ],
    displayLength: 3.9,
    displayHeight: 2.25,
    exhaustPoint: { x: -1.47, y: 0.06 },
    exhaustDir: { x: -0.985, y: -0.174 },
    headlightPoint: { x: 1.52, y: -0.13 },
  },
  lunar: {
    id: "lunar",
    number: "99",
    name: "月面探索车",
    englishName: "LUNAR ROVER",
    tagline: "低阻 · 空中微推",
    blurb: "【低阻磁感悬架】超长悬架吸收冲击，松开油门也能滑行很远。腾空按住主动键，消耗少量氮气微调落点。",
    accent: "#c0b0ff",
    mass: 157,
    inertia: 180,
    wheelRadius: 0.43,
    engineBase: 770,
    topSpeed: 16.8,
    wheelPositions: [-1.24, 1.24],
    wheelLocalY: 0.5,
    suspensionTravel: 0.42,
    wheelShares: [0.5, 0.5],
    rotTorque: 3.6,
    unlockCoins: 1600,
    unlockBest: 1000,
    unlockMap: "lunar",
    chassisPoints: [
      { x: -1.45, y: 0.2 },
      { x: 0, y: 0.29 },
      { x: 1.48, y: 0.17 },
    ],
    roofPoints: [
      { x: -1.24, y: -0.52 },
      { x: -0.59, y: -0.86 },
      { x: 0.44, y: -0.86 },
      { x: 0.94, y: -0.53 },
    ],
    displayLength: 3.95,
    displayHeight: 2.3,
    exhaustPoint: { x: -1.33, y: 0.13 },
    exhaustDir: { x: -0.8, y: 0.6 },
    headlightPoint: { x: 1.36, y: -0.12 },
  },
};

/** Permanent RR2 wire indices. New vehicles must be appended. */
export const VEHICLE_ORDER: readonly VehicleId[] = [
  "rally", "moto", "truck", "glider", "crawler", "hopper", "cargo", "lunar",
];

/* ---------- upgrades ---------- */
export const UPGRADES: UpgradeDefinition[] = [
  {
    key: "engine",
    label: "引擎",
    english: "ENGINE",
    blurb: "推力 +11% · 巡航极速 +4.8% / 级",
    accent: "#f0b15e",
  },
  {
    key: "suspension",
    label: "悬挂",
    english: "SUSPENSION",
    blurb: "刚度 +7% · 阻尼 +10% / 级",
    accent: "#89d8c8",
  },
  {
    key: "tires",
    label: "轮胎",
    english: "TIRES",
    blurb: "抓地力 +10% / 级",
    accent: "#e1c79a",
  },
  {
    key: "fuel",
    label: "油箱",
    english: "FUEL TANK",
    blurb: `容量 +${FUEL_CAPACITY_PER_LEVEL} · 全程省油 ${Math.round(FUEL_EFFICIENCY_PER_LEVEL * 100)}% / 级`,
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
    parts: FACTORY_PARTS,
    engineFactor: 1 + engine * 0.11,
    topSpeedFactor: 1 + engine * 0.048,
    springFactor: 1 + suspension * 0.07,
    damperFactor: 1 + suspension * 0.1,
    gripFactor: 1 + tires * 0.1,
    fuelCapacity: FUEL_BASE_CAPACITY + fuel * FUEL_CAPACITY_PER_LEVEL,
    fuelEfficiency: 1 - fuel * FUEL_EFFICIENCY_PER_LEVEL,
  };
}
