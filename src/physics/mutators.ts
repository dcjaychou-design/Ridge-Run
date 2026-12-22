import { LUNAR_GRAVITY_SCALE, PERFECT_FUEL_COMBO } from "../constants";
import { clamp } from "../utils";

/**
 * Unified, clamped physics and rule modifiers shared by License Trials,
 * 500m Roguelite Expeditions, and Workshop presets.
 *
 * Every numeric multiplier defaults to 1 (neutral) and is clamped to a safe
 * envelope so stacked cards or custom presets can never trigger NaN, zero/
 * negative gravity, negative fuel burn, or solver instability.
 */
export interface RunMutators {
  /** Global gravity multiplier (1 = stock 9.8 m/s²). */
  gravityMult: number;
  /** Additional gravity multiplier while airborne. */
  airGravityMult: number;
  /** Engine drive force multiplier. */
  engineMult: number;
  /** Rated cruise top-speed multiplier. */
  topSpeedMult: number;
  /** Tire grip multiplier. */
  gripMult: number;
  /** Airborne pitch rotation torque multiplier. */
  airTorqueMult: number;
  /** Suspension spring stiffness multiplier. */
  suspensionMult: number;
  /** Natural & mud rolling resistance multiplier. */
  rollingDragMult: number;
  /** Extra grounded aerodynamic downforce (m/s² at high speed). */
  downforceBonus: number;
  /** Updraft thermal lift multiplier. */
  updraftMult: number;
  /** Fjord wind force multiplier. */
  windMult: number;
  /** Engine fuel burn rate multiplier. */
  fuelBurnMult: number;
  /** Grounded nitro thrust multiplier (scales NITRO_THRUST). */
  nitroThrustMult: number;
  /** Nitro time depletion rate multiplier. */
  nitroBurnMult: number;
  /** Extra nitro tank capacity in seconds. */
  nitroCapacityBonus: number;
  /** Flip / gate / pickup nitro charge multiplier. */
  nitroChargeMult: number;
  /** Perfect landing tangent impulse multiplier. */
  perfectImpulseMult: number;
  /** Perfect landing pitch angle tolerance multiplier. */
  perfectAngleMult: number;
  /** Coin reward multiplier (stunts, gates, pickups). */
  coinMult: number;
  /** Boost pad tangent impulse multiplier. */
  padImpulseMult: number;
  /** Barrier collision drag multiplier (0 = no slowdown). */
  barrierDragMult: number;
  /** Forward speed bonus (m/s) on smashing a breakable barrier. */
  barrierBoost: number;
  /** Optional override for starting fuel (null = full tank). */
  startingFuel: number | null;
  /** Suppress fuel barrel spawns on the track. */
  disableFuelSpawns: boolean;
  /** Offset added to FUEL_CHUNK_INTERVAL (+1 sparser, -1 denser). */
  fuelIntervalOffset: number;
  /** Bonus fuel restored per barrel pickup. */
  fuelPickupBonus: number;
  /** Fuel restored per completed 360° flip on landing. */
  flipFuelRebate: number;
  /** Extra fuel restored on eligible perfect landings. */
  perfectFuelBonus: number;
  /** Minimum consecutive perfect landings required for fuel rebate. */
  perfectFuelMinCombo: number;
  /** Landing 2+ flips in one jump refills nitro tank to 100%. */
  multiFlipFullNitro: boolean;
  /** Disable flip coin & nitro bonuses (tradeoff for ground-suction builds). */
  disableFlipReward: boolean;
  /** Passing an aerial gate refills nitro tank to 100%. */
  gateResetNitro: boolean;
  /** Extra coins awarded per aerial gate passed. */
  gateCoinBonus: number;
  /** Extra ridge rescues granted beyond the default 1. */
  extraRescues: number;
  /** Ridge rescue consumes 0 fuel when triggered. */
  freeRescue: boolean;
  /** Disables ridge rescue entirely (strict no-crash trials). */
  disableRescue: boolean;
  /** Always-on passive coin magnet radius in metres (0 = off). */
  passiveMagnetRadius: number;
  /** Nitro seconds charged per coin picked up while magnetized. */
  magnetCoinNitro: number;
  /** Prevents heavy rigs from overloading wooden trestle bridges. */
  bridgeSafeLoad: boolean;
  /** Enables the advancing storm pursuit wall during this run. */
  stormEnabled: boolean;
  /** Multiplier on storm wall base speed. */
  stormSpeedMult: number;
  /** Use lunar gravity once, even on the moon course. */
  moonGravity: boolean;
  giantSlopes: boolean;
  infiniteNitro: boolean;
  /** One-point tank; only perfect landings can refill it. */
  oneDropFuel: boolean;
  allIce: boolean;
  headwind: boolean;
  polarNight: boolean;
  disableCage: boolean;
  doubleFuel: boolean;
}

export const MUTATOR_BOUNDS = {
  gravityMult: [0.62, 1.35],
  airGravityMult: [0.65, 1.35],
  engineMult: [0.72, 1.65],
  topSpeedMult: [0.78, 1.45],
  gripMult: [0.6, 1.65],
  airTorqueMult: [0.68, 1.65],
  suspensionMult: [0.75, 1.5],
  rollingDragMult: [0.35, 1.5],
  downforceBonus: [0, 5.0],
  updraftMult: [0.5, 2.2],
  windMult: [0, 2.0],
  fuelBurnMult: [0.45, 1.6],
  nitroThrustMult: [0.8, 1.85],
  nitroBurnMult: [0.5, 1.8],
  nitroCapacityBonus: [0, 3.0],
  nitroChargeMult: [0.5, 2.0],
  perfectImpulseMult: [0.5, 2.5],
  perfectAngleMult: [0.75, 1.6],
  coinMult: [0.5, 3.0],
  padImpulseMult: [0.5, 1.8],
  barrierDragMult: [0, 1.5],
  barrierBoost: [0, 3.5],
  fuelIntervalOffset: [-2, 4],
  fuelPickupBonus: [-12, 30],
  flipFuelRebate: [0, 12],
  perfectFuelBonus: [0, 8],
  perfectFuelMinCombo: [1, 5],
  gateCoinBonus: [0, 40],
  extraRescues: [0, 3],
  passiveMagnetRadius: [0, 7.5],
  magnetCoinNitro: [0, 0.25],
  stormSpeedMult: [0.6, 1.6],
} as const satisfies Record<string, readonly [number, number]>;

export const DEFAULT_MUTATORS: Readonly<RunMutators> = Object.freeze({
  gravityMult: 1,
  airGravityMult: 1,
  engineMult: 1,
  topSpeedMult: 1,
  gripMult: 1,
  airTorqueMult: 1,
  suspensionMult: 1,
  rollingDragMult: 1,
  downforceBonus: 0,
  updraftMult: 1,
  windMult: 1,
  fuelBurnMult: 1,
  nitroThrustMult: 1,
  nitroBurnMult: 1,
  nitroCapacityBonus: 0,
  nitroChargeMult: 1,
  perfectImpulseMult: 1,
  perfectAngleMult: 1,
  coinMult: 1,
  padImpulseMult: 1,
  barrierDragMult: 1,
  barrierBoost: 0,
  startingFuel: null,
  disableFuelSpawns: false,
  fuelIntervalOffset: 0,
  fuelPickupBonus: 0,
  flipFuelRebate: 0,
  perfectFuelBonus: 0,
  perfectFuelMinCombo: PERFECT_FUEL_COMBO,
  multiFlipFullNitro: false,
  disableFlipReward: false,
  gateResetNitro: false,
  gateCoinBonus: 0,
  extraRescues: 0,
  freeRescue: false,
  disableRescue: false,
  passiveMagnetRadius: 0,
  magnetCoinNitro: 0,
  bridgeSafeLoad: false,
  stormEnabled: false,
  stormSpeedMult: 1,
  moonGravity: false,
  giantSlopes: false,
  infiniteNitro: false,
  oneDropFuel: false,
  allIce: false,
  headwind: false,
  polarNight: false,
  disableCage: false,
  doubleFuel: false,
});

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** Clamp every numeric field into its safe physics envelope. */
export function clampMutators(raw: Partial<RunMutators>): RunMutators {
  const out: RunMutators = { ...DEFAULT_MUTATORS };
  const clampField = <K extends keyof typeof MUTATOR_BOUNDS>(key: K): void => {
    const [min, max] = MUTATOR_BOUNDS[key];
    const value = finiteOr(raw[key], DEFAULT_MUTATORS[key]);
    out[key] = clamp(value, min, max);
  };
  clampField("gravityMult");
  clampField("airGravityMult");
  clampField("engineMult");
  clampField("topSpeedMult");
  clampField("gripMult");
  clampField("airTorqueMult");
  clampField("suspensionMult");
  clampField("rollingDragMult");
  clampField("downforceBonus");
  clampField("updraftMult");
  clampField("windMult");
  clampField("fuelBurnMult");
  clampField("nitroThrustMult");
  clampField("nitroBurnMult");
  clampField("nitroCapacityBonus");
  clampField("nitroChargeMult");
  clampField("perfectImpulseMult");
  clampField("perfectAngleMult");
  clampField("coinMult");
  clampField("padImpulseMult");
  clampField("barrierDragMult");
  clampField("barrierBoost");
  clampField("fuelIntervalOffset");
  out.fuelIntervalOffset = Math.round(out.fuelIntervalOffset);
  clampField("fuelPickupBonus");
  clampField("flipFuelRebate");
  clampField("perfectFuelBonus");
  clampField("perfectFuelMinCombo");
  out.perfectFuelMinCombo = Math.round(out.perfectFuelMinCombo);
  clampField("gateCoinBonus");
  out.gateCoinBonus = Math.round(out.gateCoinBonus);
  clampField("extraRescues");
  out.extraRescues = Math.round(out.extraRescues);
  clampField("passiveMagnetRadius");
  clampField("magnetCoinNitro");
  clampField("stormSpeedMult");

  if (typeof raw.startingFuel === "number" && Number.isFinite(raw.startingFuel)) {
    out.startingFuel = clamp(raw.startingFuel, 5, 300);
  }
  out.disableFuelSpawns = raw.disableFuelSpawns === true;
  out.multiFlipFullNitro = raw.multiFlipFullNitro === true;
  out.disableFlipReward = raw.disableFlipReward === true;
  out.gateResetNitro = raw.gateResetNitro === true;
  out.freeRescue = raw.freeRescue === true;
  out.disableRescue = raw.disableRescue === true;
  out.bridgeSafeLoad = raw.bridgeSafeLoad === true;
  out.stormEnabled = raw.stormEnabled === true;
  out.moonGravity = raw.moonGravity === true;
  out.giantSlopes = raw.giantSlopes === true;
  out.infiniteNitro = raw.infiniteNitro === true;
  out.oneDropFuel = raw.oneDropFuel === true;
  out.allIce = raw.allIce === true;
  out.headwind = raw.headwind === true;
  out.polarNight = raw.polarNight === true;
  out.disableCage = raw.disableCage === true;
  out.doubleFuel = raw.doubleFuel === true;

  // These two fixed presets sit outside the card/tuning envelope. Keep a
  // second clamp idempotent without widening normal trial/expedition bounds.
  if (out.moonGravity) out.gravityMult = LUNAR_GRAVITY_SCALE;
  if (out.oneDropFuel) {
    out.startingFuel = 1;
    out.fuelBurnMult = 0.04; // allow a launch and first jump on a single point
    out.perfectFuelMinCombo = 1;
    out.disableFuelSpawns = true;
  }
  return out;
}

export function createMutators(patch?: Partial<RunMutators>): RunMutators {
  return patch ? clampMutators(patch) : { ...DEFAULT_MUTATORS };
}
