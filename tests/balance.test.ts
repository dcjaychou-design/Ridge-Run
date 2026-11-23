import test from "node:test";
import assert from "node:assert/strict";
import {
  CHUNK,
  CURRENT_TERRAIN_VERSION,
  FIRST_TERRAIN_CHANGE_DISTANCE,
  FLIP_TOLERANCE,
  FUEL_CHUNK_INTERVAL,
  FUEL_PICKUP_AMOUNT,
  GOAL_STEP,
  JUMP_STAGES,
  LEGACY_TERRAIN_VERSION,
  MAX_LINEAR_SPEED,
  MAX_UPGRADE_LEVEL,
  NITRO_MAX_SPEED,
  NITRO_PICKUP_TIME,
  PERFECT_ANGLE,
  PERFECT_MIN_AIR,
  RESCUE_FUEL_COST,
  SMOOTH_TERRAIN_VERSION,
  START_X,
  TERRAIN_RAMP_START,
  VEHICLES,
  deriveVehicleStats,
  firstTerrainChangeDistance,
  upgradeCost,
} from "../src/constants.ts";
import { fuelBurnRate } from "../src/physics/fuel.ts";
import { canRescue } from "../src/physics/recovery.ts";
import {
  createTerrainSampler,
  setWorldSeed,
  slopeAt,
  terrainDifficultyAt,
} from "../src/physics/terrain.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import type { UpgradeLevels, VehicleId } from "../src/types.ts";
import { TAU } from "../src/utils.ts";

const STEP = GOAL_STEP;
const CRUISE_START_X = 40;

function upgrades(level: number): UpgradeLevels {
  return { engine: level, suspension: level, tires: level, fuel: level };
}

/**
 * Tow the car through the live ridge at an exactly held speed and count how
 * often a wheel is in contact. This isolates "does the terrain hold the car
 * down at this speed" from the player's own throttle and attitude input.
 */
function towAtSpeed(speed: number, vehicle: VehicleId = "rally", startX = CRUISE_START_X) {
  const physics = atSpeed(vehicle, startX, speed);
  const car = physics.car;
  const stats = deriveVehicleStats(upgrades(5));
  let grounded = 0;
  let steps = 0;
  let airRun = 0;
  let longestAir = 0;
  for (let i = 0; i < 12 / STEP; i++) {
    car.vx = speed;
    const events = physics.solve(
      STEP,
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
      stats,
      { nitro: false },
    );
    assert.equal(events.crashed, false, "controlled launch should land without a rollover");
    if (events.wheelGrounded) {
      grounded++;
      airRun = 0;
    } else {
      airRun += STEP;
      longestAir = Math.max(longestAir, airRun);
    }
    steps++;
    if (!Number.isFinite(car.x)) break;
  }
  return { groundedRatio: grounded / steps, longestAir };
}

function atSpeed(vehicle: VehicleId, x: number, speed: number): VehiclePhysics {
  const config = VEHICLES[vehicle];
  const physics = new VehiclePhysics(config);
  physics.teleportTo(x);
  physics.car.y += 0.32; // seat the suspension instead of starting in the air
  physics.car.vx = speed;
  physics.car.vy = slopeAt(x) * speed;
  return physics;
}

/** Release both pedals from a cruising state and measure peak forward progress. */
function coastDistance(speed: number, vehicle: VehicleId, startX: number) {
  const physics = atSpeed(vehicle, startX, speed);
  const car = physics.car;
  let maxX = car.x;
  const stats = deriveVehicleStats(upgrades(5));
  for (let i = 0; i < 20 / STEP; i++) {
    physics.solve(
      STEP,
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
      stats,
      { nitro: true }, // a bottle is still charged while the pedals are released
    );
    maxX = Math.max(maxX, car.x);
    if (Math.abs(car.vx) < 2 || car.crashed) break;
  }
  return maxX - startX;
}

function launchTime(vehicle: VehicleId, level: number): number {
  const physics = new VehiclePhysics(VEHICLES[vehicle]);
  physics.reset();
  const stats = deriveVehicleStats(upgrades(level));
  for (let step = 1; step <= 6 / STEP; step++) {
    physics.solve(STEP, {
      throttle: true, brake: false, gasHeld: true, brakeHeld: false, canDrive: true,
    }, stats, { nitro: false });
    assert.equal(physics.car.crashed, false, `${vehicle} launches cleanly`);
    if (physics.car.vx >= 8) return step * STEP;
  }
  assert.fail(`${vehicle} failed to launch`);
}

/** Fuel picked up per metre of ridge, assuming every barrel is collected. */
function fuelSupplyPerMetre(): number {
  return FUEL_PICKUP_AMOUNT / (CHUNK * FUEL_CHUNK_INTERVAL);
}

/** Fuel burned per metre at a held cruise speed. */
function fuelDemandPerMetre(speed: number, level: number, throttle: boolean): number {
  return fuelBurnRate(speed, throttle, deriveVehicleStats(upgrades(level)).fuelEfficiency) / speed;
}

test("terrain holds the car down at the designed top speed", () => {
  setWorldSeed(0);
  const cruise = towAtSpeed(MAX_LINEAR_SPEED);
  assert.ok(
    cruise.groundedRatio >= 0.7,
    `top speed should stay planted (>=70% wheel contact), got ${(cruise.groundedRatio * 100).toFixed(1)}%`,
  );
  assert.ok(
    cruise.longestAir <= 0.9,
    `top speed should not launch the car for long, got ${cruise.longestAir.toFixed(2)}s`,
  );
});

test("a single bottle can still carry a real jump into a perfect landing", () => {
  setWorldSeed(0);
  const physics = atSpeed("rally", START_X + 156, MAX_LINEAR_SPEED);
  const stats = deriveVehicleStats(upgrades(5));
  let airtime = 0;
  let speed = 0;
  let landed = false;
  for (let step = 0; step < 4 / STEP; step++) {
    const gas = step < 2 || physics.car.contactCount > 0;
    const events = physics.solve(STEP, {
      throttle: gas, brake: false, gasHeld: gas, brakeHeld: false, canDrive: true,
    }, stats, { nitro: step * STEP < NITRO_PICKUP_TIME });
    assert.equal(events.crashed, false);
    speed = Math.max(speed, physics.car.vx);
    if (!events.grounded) {
      airtime += STEP;
      continue;
    }
    const difference = Math.abs(physics.car.angle - Math.atan(slopeAt(physics.car.x)));
    if (airtime >= Math.max(JUMP_STAGES[0].time, PERFECT_MIN_AIR) && difference < PERFECT_ANGLE) {
      landed = true;
      break;
    }
    airtime = 0;
  }
  assert.ok(speed > MAX_LINEAR_SPEED && speed <= NITRO_MAX_SPEED);
  assert.equal(landed, true, "one bottle can still set up a balanced jump and landing");
});

test("the bike can land a full flip off an early v3 crest", () => {
  setWorldSeed(0, CURRENT_TERRAIN_VERSION);
  const physics = atSpeed("moto", START_X + 45, MAX_LINEAR_SPEED);
  const stats = deriveVehicleStats(upgrades(5));
  let airborne = false;
  let rotation = 0;
  let landingSteps = 0;
  for (let step = 0; step < 4 / STEP; step++) {
    const gas = !airborne || rotation > -4.4;
    const events = physics.solve(STEP, {
      throttle: gas, brake: !gas, gasHeld: gas, brakeHeld: !gas, canDrive: true,
    }, stats, { nitro: step * STEP < NITRO_PICKUP_TIME });
    assert.equal(events.crashed, false);
    if (!events.grounded && events.wasGrounded) {
      airborne = true;
      rotation = 0;
      landingSteps = 0;
    }
    if (!events.grounded && airborne) rotation += physics.car.omega * STEP;
    if (events.grounded && airborne) {
      airborne = false;
      if (Math.abs(rotation) + FLIP_TOLERANCE >= TAU) landingSteps = 1;
    } else if (events.grounded && landingSteps > 0 && ++landingSteps > 12) {
      return;
    }
  }
  assert.fail("a full flip should end with the bike upright and grounded");
});

test("releasing the throttle bleeds speed instead of driving the car uphill", () => {
  setWorldSeed(0);
  for (const vehicle of ["rally", "moto", "truck"] as const) {
    const carried = coastDistance(MAX_LINEAR_SPEED, vehicle, CRUISE_START_X);
    assert.ok(
      carried <= 90,
      `${vehicle} should coast under 90m from top speed here, got ${carried.toFixed(1)}m`,
    );
  }
});

test("nitro is a throttle gain only and never propels an idle car", () => {
  setWorldSeed(0);
  const physics = new VehiclePhysics(VEHICLES.rally);
  physics.reset();
  const stats = deriveVehicleStats(upgrades(5));
  for (let i = 0; i < 240; i++) {
    physics.solve(
      STEP,
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
      stats,
      { nitro: true },
    );
  }
  assert.ok(
    Math.abs(physics.car.vx) < 0.5,
    `off-throttle nitro must not push the car, got vx=${physics.car.vx.toFixed(2)}`,
  );
});

test("stock vehicles launch progressively and upgrades improve the rally launch", () => {
  setWorldSeed(0);
  const rally = launchTime("rally", 1);
  const moto = launchTime("moto", 1);
  const truck = launchTime("truck", 1);
  assert.ok(moto >= 0.8 && moto < rally && rally < truck, `${moto}, ${rally}, ${truck}`);
  assert.ok(launchTime("rally", MAX_UPGRADE_LEVEL) < rally);
});

test("held nitro helps under throttle and coasts smoothly once the pedal is released", () => {
  setWorldSeed(0);
  // Start both runs near the regular speed limit on the same flat shelf.
  const stats = deriveVehicleStats(upgrades(5));
  const normal = atSpeed("rally", START_X + 3, 25);
  const boosted = atSpeed("rally", START_X + 3, 25);
  const drive = { throttle: true, brake: false, gasHeld: true, brakeHeld: false, canDrive: true };
  for (let i = 0; i < 20; i++) {
    normal.solve(STEP, drive, stats, { nitro: false });
    boosted.solve(STEP, drive, stats, { nitro: true });
  }
  assert.ok(normal.car.vx <= MAX_LINEAR_SPEED);
  assert.ok(boosted.car.vx > MAX_LINEAR_SPEED && boosted.car.vx <= NITRO_MAX_SPEED);
  const previous = boosted.car.vx;
  boosted.solve(STEP, { ...drive, throttle: false, gasHeld: false }, stats, { nitro: true });
  assert.ok(boosted.car.vx > MAX_LINEAR_SPEED && boosted.car.vx < previous);
});

test("fuel supply stays below demand so a tank can actually run dry", () => {
  const supply = fuelSupplyPerMetre();
  for (const speed of [18, 22, MAX_LINEAR_SPEED]) {
    for (const throttle of [false, true]) {
      const demand = fuelDemandPerMetre(speed, MAX_UPGRADE_LEVEL, throttle);
      assert.ok(demand > supply, `at ${speed} m/s, ${throttle ? "throttle" : "coast"} demand exceeds supply`);
    }
  }
});

test("fuel endurance is finite and grows with the tank upgrade", () => {
  const supply = fuelSupplyPerMetre();
  const endurance = (level: number, speed: number) =>
    deriveVehicleStats(upgrades(level)).fuelCapacity /
    (fuelDemandPerMetre(speed, level, true) - supply);

  const lv1 = endurance(1, 22);
  const lv10 = endurance(MAX_UPGRADE_LEVEL, 22);
  assert.ok(
    lv1 >= 1200 && lv1 <= 1800,
    `Lv.1 should run dry around 1.2-1.8km, got ${lv1.toFixed(0)}m`,
  );
  assert.ok(lv10 > lv1, `tank upgrade must extend range, got ${lv10.toFixed(0)}m vs ${lv1.toFixed(0)}m`);
  assert.ok(
    lv10 <= 3200,
    `a fully upgraded tank must still run dry, got ${lv10.toFixed(0)}m`,
  );
});

test("terrain difficulty keeps rising well past the old 2km plateau", () => {
  setWorldSeed(0);
  const at = (distance: number) => terrainDifficultyAt(distance);
  assert.ok(at(1000) > at(0), "difficulty must rise over the first kilometre");
  assert.ok(at(4000) > at(2000), "difficulty must keep rising past 2km");
  assert.ok(at(10000) > at(4000), "difficulty must keep rising past 4km");
  assert.ok(at(14000) > at(10000), "difficulty must still rise past 10km");
});

test("the nine paid upgrades cost 803 coins per track", () => {
  let total = 0;
  for (let level = 1; level < MAX_UPGRADE_LEVEL; level++) total += upgradeCost(level);
  assert.equal(upgradeCost(1), 15);
  assert.equal(total, 803);
});

test("a run gets exactly one rollover rescue, and only while it can pay", () => {
  // First rollover with fuel to spare: rescue is allowed.
  assert.equal(canRescue({ used: false, fuel: RESCUE_FUEL_COST + 1 }), true);
  // The same rollover spent: the next one ends the run.
  assert.equal(canRescue({ used: true, fuel: 100 }), false);
  // Exactly at the cost is not enough — the tank must stay above the price.
  assert.equal(canRescue({ used: false, fuel: RESCUE_FUEL_COST }), false);
  // A dry tank cannot buy a rescue, so fuel exhaustion stays fatal.
  assert.equal(canRescue({ used: false, fuel: 0 }), false);
});

test("an empty tank coasting downhill eventually stops instead of running forever", () => {
  setWorldSeed(0);
  const physics = atSpeed("rally", CRUISE_START_X, MAX_LINEAR_SPEED);
  const car = physics.car;
  const stats = deriveVehicleStats(upgrades(1));
  let slowFrames = 0;
  for (let i = 0; i < 120 * 30; i++) {
    // canDrive false == tank empty: no throttle, no nitro, no reverse.
    physics.solve(
      STEP,
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: false },
      stats,
      { nitro: false },
    );
    if (Math.hypot(car.vx, car.vy) < 0.9) slowFrames++;
    else slowFrames = 0;
    // The main loop ends the run after ~1.4 s of standing still.
    if (slowFrames > 120 * 1.4) break;
  }
  assert.ok(
    slowFrames > 120 * 1.4,
    `an empty tank must come to rest so the run can end, vx=${car.vx.toFixed(2)}`,
  );
});

test("legacy and current ridges disagree only from the documented revision seam", () => {
  // v1 -> v2 diverged at the second loop seam; every later revision reshapes the
  // wave itself, so ghosts must be re-projected from the end of the apron.
  assert.equal(
    firstTerrainChangeDistance(LEGACY_TERRAIN_VERSION, SMOOTH_TERRAIN_VERSION),
    FIRST_TERRAIN_CHANGE_DISTANCE,
  );
  assert.equal(
    firstTerrainChangeDistance(LEGACY_TERRAIN_VERSION, CURRENT_TERRAIN_VERSION),
    TERRAIN_RAMP_START,
  );
  assert.equal(
    firstTerrainChangeDistance(SMOOTH_TERRAIN_VERSION, CURRENT_TERRAIN_VERSION),
    TERRAIN_RAMP_START,
  );
  assert.equal(
    firstTerrainChangeDistance(CURRENT_TERRAIN_VERSION, CURRENT_TERRAIN_VERSION),
    Number.POSITIVE_INFINITY,
  );

  setWorldSeed(0);
  const legacy = createTerrainSampler(0, LEGACY_TERRAIN_VERSION);
  const current = createTerrainSampler(0, CURRENT_TERRAIN_VERSION);
  // Both revisions must agree on the launch apron so a ghost never pops on frame 0.
  for (let x = START_X; x <= START_X + TERRAIN_RAMP_START; x += 0.5) {
    assert.equal(current.heightAt(x), legacy.heightAt(x));
  }
});
