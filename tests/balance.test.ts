import test from "node:test";
import assert from "node:assert/strict";
import {
  CHUNK,
  CURRENT_TERRAIN_VERSION,
  DAILY_FAIR_LEVEL,
  FLIP_TOLERANCE,
  FUEL_CHUNK_INTERVAL,
  FUEL_PICKUP_AMOUNT,
  GOAL_STEP,
  JUMP_STAGES,
  MAX_LINEAR_SPEED,
  MAX_UPGRADE_LEVEL,
  NITRO_MAX_SPEED,
  NITRO_PICKUP_TIME,
  PERFECT_ANGLE,
  PERFECT_MIN_AIR,
  RESCUE_FUEL_COST,
  START_X,
  TERRAIN_RAMP_START,
  VEHICLE_ORDER,
  VEHICLES,
  deriveVehicleStats,
  upgradeCost,
} from "../src/constants.ts";
import { fuelBurnRate } from "../src/physics/fuel.ts";
import { canRescue } from "../src/physics/recovery.ts";
import {
  createTerrainSampler,
  heightAt,
  setWorldSeed,
  slopeAt,
  terrainDifficultyAt,
} from "../src/physics/terrain.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import {
  applyLiveTuning,
  DEFAULT_LIVE_TUNING,
  exportLiveTuningJson,
  getLiveTuning,
  isLiveTuningModified,
  resetLiveTuning,
  setLiveTuningField,
} from "../src/physics/tuning.ts";
import type { UpgradeLevels, VehicleId } from "../src/types.ts";
import { TAU } from "../src/utils.ts";

const STEP = GOAL_STEP;
const CRUISE_START_X = 40;

function upgrades(level: number): UpgradeLevels {
  return { engine: level, suspension: level, tires: level, fuel: level };
}

function atSpeed(vehicle: VehicleId, x: number, speed: number): VehiclePhysics {
  const config = VEHICLES[vehicle];
  const physics = new VehiclePhysics(config);
  physics.teleportTo(x);
  physics.car.y += 0.32;
  physics.car.vx = speed;
  physics.car.vy = slopeAt(x) * speed;
  return physics;
}

function launchTime(vehicle: VehicleId, level: number): number {
  const physics = new VehiclePhysics(VEHICLES[vehicle]);
  physics.reset();
  const stats = deriveVehicleStats(upgrades(level));
  for (let step = 1; step <= 6 / STEP; step++) {
    physics.solve(
      STEP,
      { throttle: true, brake: false, gasHeld: true, brakeHeld: false, canDrive: true },
      stats,
      { nitro: false },
    );
    assert.equal(physics.car.crashed, false, `${vehicle} launches cleanly`);
    if (physics.car.vx >= 8) return step * STEP;
  }
  assert.fail(`${vehicle} failed to launch`);
}

function steepestSlopeIn(start: number, end: number, sign: 1 | -1): { x: number; slope: number } {
  let bestX = start;
  let bestSlope = 0;
  for (let x = start; x <= end; x += 0.5) {
    const s = slopeAt(x);
    if ((sign > 0 && s > bestSlope) || (sign < 0 && s < bestSlope)) {
      bestSlope = s;
      bestX = x;
    }
  }
  return { x: bestX, slope: bestSlope };
}

/** Fixed-step comparison, stopping at the first crash. Pickups, rescue and
 * stunt boosts are excluded so both drivers use the same engine and tires. */
function driveRidge(vehicle: VehicleId, level: number, technique: "hold" | "trim") {
  const rig = new VehiclePhysics(VEHICLES[vehicle]);
  rig.reset();
  const car = rig.car;
  const stats = deriveVehicleStats(upgrades(level));
  let gas = true;
  let brake = false;
  let air = 0;
  let clearance = 0;
  let fuel = 0;
  let perfect = 0;
  let time80 = Infinity;
  let firstJump: { at: number; air: number; clearance: number; error: number } | undefined;
  for (let i = 0; i < 30 / STEP && !car.crashed; i++) {
    // Sample controls at 12 Hz. Release on takeoff and use short taps to
    // match the slope about a quarter-second ahead, allowing for spin.
    if (technique === "trim" && i % 10 === 0) {
      const target = Math.atan(slopeAt(car.x + car.vx * 0.24));
      const error = target - car.angle - car.omega * 0.24;
      gas = air === 0 || error < -0.07;
      brake = air > 0 && error > 0.07;
    }
    const result = rig.solve(
      STEP,
      { throttle: gas, gasHeld: gas, brake, brakeHeld: brake, canDrive: true },
      stats,
      { nitro: false },
    );
    fuel += STEP * fuelBurnRate({ throttle: gas }, stats.fuelEfficiency);
    const at = car.x - START_X;
    if (at >= 80) time80 = Math.min(time80, (i + 1) * STEP);
    if (!result.grounded) {
      air += STEP;
      const gap = heightAt(car.x) - car.y - rig.vehicle.wheelRadius - rig.vehicle.wheelLocalY;
      clearance = Math.max(clearance, gap);
    } else {
      if (air >= JUMP_STAGES[0].time && !result.crashed && result.wheelGrounded) {
        const angle = car.angle - Math.atan(slopeAt(car.x));
        const error = Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
        firstJump ??= { at, air, clearance, error };
        if (air >= PERFECT_MIN_AIR && error < PERFECT_ANGLE) perfect++;
      }
      air = 0;
      clearance = 0;
    }
  }
  const distance = car.x - START_X;
  return { distance, time80, firstJump, perfect, fuelPer100: 100 * fuel / distance };
}

test("new rigs append to the permanent wire order with independent free and coin unlocks", () => {
  assert.deepEqual(VEHICLE_ORDER, ["rally", "moto", "truck", "glider", "crawler", "hopper", "cargo", "lunar"]);
  assert.deepEqual(VEHICLE_ORDER.map(id => VEHICLES[id].number), ["07", "12", "88", "24", "55", "31", "70", "99"]);
  assert.deepEqual([VEHICLES.glider.unlockBest, VEHICLES.glider.unlockCoins], [1000, 750]);
  assert.deepEqual([VEHICLES.crawler.unlockBest, VEHICLES.crawler.unlockCoins], [800, 650]);
  assert.deepEqual([VEHICLES.hopper.unlockMedals, VEHICLES.hopper.unlockCoins], [15, 1100]);
  assert.deepEqual([VEHICLES.cargo.unlockBest, VEHICLES.cargo.unlockCoins], [1400, 1300]);
  assert.deepEqual([VEHICLES.lunar.unlockMap, VEHICLES.lunar.unlockBest, VEHICLES.lunar.unlockCoins], ["lunar", 1000, 1600]);
  assert.equal(VEHICLES.glider.wheelPositions.length, 2);
  assert.equal(VEHICLES.crawler.wheelPositions.length, 4);
});

test("stock Lv.1 vehicles launch calmly with readable hill-climb pacing", () => {
  setWorldSeed(0);
  for (const config of Object.values(VEHICLES)) {
    const run = driveRidge(config.id, 1, "hold");
    assert.ok(run.time80 > 5.5 && run.time80 < 8.0, `${config.id} reached 80 m in ${run.time80}s (readable pace)`);
    assert.ok(run.distance > 250, `${config.id} drives cleanly across the opening hills`);
  }
  const rallyLaunch = launchTime("rally", 1);
  assert.ok(rallyLaunch > 1.0 && rallyLaunch < 1.8, `stock rally launch=${rallyLaunch.toFixed(2)}s`);
});

test("timed pedal inputs improve landings, fuel economy, and survival on fixed ridges", () => {
  for (const seed of [0, 1, 13, 42]) {
    setWorldSeed(seed);
    const hold = driveRidge("rally", DAILY_FAIR_LEVEL, "hold");
    const trim = driveRidge("rally", DAILY_FAIR_LEVEL, "trim");
    assert.ok(trim.distance > 420 && trim.distance >= hold.distance - 15, `seed ${seed}: trim=${trim.distance} hold=${hold.distance}`);
    assert.ok(trim.perfect >= 4 && trim.perfect > hold.perfect + 2, `seed ${seed}: trimPerf=${trim.perfect} holdPerf=${hold.perfect}`);
    assert.ok(trim.fuelPer100 < hold.fuelPer100 * 0.92, `seed ${seed}: fuel trim=${trim.fuelPer100} hold=${hold.fuelPer100}`);
    if (seed === 0) {
      assert.deepEqual(driveRidge("rally", DAILY_FAIR_LEVEL, "trim"), trim);
    }
  }
  // On agile vehicles where holding gas pitches over crests, trimming avoids crashes and goes much farther
  setWorldSeed(0);
  const motoHold = driveRidge("moto", DAILY_FAIR_LEVEL, "hold");
  const motoTrim = driveRidge("moto", DAILY_FAIR_LEVEL, "trim");
  assert.ok(motoTrim.distance > motoHold.distance + 100, `moto trim=${motoTrim.distance} vs hold=${motoHold.distance}`);
});

test("vehicles roll naturally downhill and roll back on steep uphills in neutral", () => {
  setWorldSeed(0);
  const downhill = steepestSlopeIn(50, 500, 1);
  const uphill = steepestSlopeIn(50, 500, -1);
  const stats = deriveVehicleStats(upgrades(1));

  for (const vehicle of VEHICLE_ORDER) {
    const down = atSpeed(vehicle, downhill.x, 0);
    let maxRoll = 0;
    for (let i = 0; i < 360; i++) {
      down.solve(
        STEP,
        { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: false },
        stats,
        { nitro: false },
      );
      maxRoll = Math.max(maxRoll, down.car.vx);
    }
    assert.ok(
      maxRoll >= 4 && down.car.x - downhill.x >= 5,
      `${vehicle} should roll downhill in neutral, maxVx=${maxRoll.toFixed(2)}`,
    );

    const up = atSpeed(vehicle, uphill.x, 0);
    let minRoll = 0;
    for (let i = 0; i < 360; i++) {
      up.solve(
        STEP,
        { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: false },
        stats,
        { nitro: false },
      );
      minRoll = Math.min(minRoll, up.car.vx);
    }
    assert.ok(
      minRoll <= -4,
      `${vehicle} should roll backward on a steep uphill in neutral, minVx=${minRoll.toFixed(2)}`,
    );
  }
});

test("every vehicle can reverse up a steep slope", () => {
  setWorldSeed(0);
  const downhill = steepestSlopeIn(50, 500, 1); // slope > 0 => reversing climbs uphill
  const stats = deriveVehicleStats(upgrades(1));
  for (const vehicle of VEHICLE_ORDER) {
    const physics = atSpeed(vehicle, downhill.x, 0);
    for (let i = 0; i < 240; i++) {
      physics.solve(
        STEP,
        { throttle: false, brake: true, gasHeld: false, brakeHeld: true, canDrive: true },
        stats,
        { nitro: false },
      );
    }
    assert.ok(
      physics.car.x < downhill.x - 1,
      `${vehicle} should reverse uphill instead of sliding down, dx=${(physics.car.x - downhill.x).toFixed(2)}m`,
    );
  }
});

test("the crawler trades cruise speed and airborne agility for a stronger uphill start", () => {
  setWorldSeed(0);
  const uphill = steepestSlopeIn(50, 500, -1);
  assert.ok(uphill.slope < -0.35);
  const stats = deriveVehicleStats(upgrades(1));
  const gas = { throttle: true, brake: false, gasHeld: true, brakeHeld: false, canDrive: true };
  function climb(vehicle: VehicleId) {
    const rig = atSpeed(vehicle, uphill.x, 0);
    for (let i = 0; i < 2 / STEP; i++) rig.solve(STEP, gas, stats, { nitro: false });
    assert.equal(rig.car.crashed, false);
    return rig.car.x - uphill.x;
  }
  function pitch(vehicle: VehicleId) {
    const rig = atSpeed(vehicle, START_X, 0);
    rig.car.y -= 10;
    for (let i = 0; i < 0.5 / STEP; i++) rig.solve(STEP, gas, stats, { nitro: false });
    return Math.abs(rig.car.angle);
  }
  assert.ok(climb("crawler") > climb("truck") + 1);
  assert.ok(pitch("crawler") < pitch("truck"));
  assert.ok(pitch("crawler") < pitch("glider"));
  assert.equal(VEHICLES.crawler.topSpeed, 13);
});

test("vehicles differentiate naturally in top speed and engine upgrades raise cruise speed", () => {
  setWorldSeed(0);
  const cruiseSpeed = (vehicle: VehicleId, level: number): number => {
    const physics = new VehiclePhysics(VEHICLES[vehicle]);
    physics.reset();
    const stats = deriveVehicleStats(upgrades(level));
    let peak = 0;
    let gas = true;
    let brake = false;
    let air = 0;
    for (let step = 0; step < 120 * 20; step++) {
      if (step % 10 === 0) {
        const target = Math.atan(slopeAt(physics.car.x + physics.car.vx * 0.24));
        const error = target - physics.car.angle - physics.car.omega * 0.24;
        gas = air === 0 || error < -0.07;
        brake = air > 0 && error > 0.07;
      }
      const ev = physics.solve(
        STEP,
        { throttle: gas, brake, gasHeld: gas, brakeHeld: brake, canDrive: true },
        stats,
        { nitro: false },
      );
      if (ev.crashed) break;
      air = ev.grounded ? 0 : air + STEP;
      peak = Math.max(peak, physics.car.vx);
    }
    return peak;
  };
  const crawlerLv1 = cruiseSpeed("crawler", 1);
  const truckLv1 = cruiseSpeed("truck", 1);
  const rallyLv1 = cruiseSpeed("rally", 1);
  const motoLv1 = cruiseSpeed("moto", 1);
  const rallyLv10 = cruiseSpeed("rally", MAX_UPGRADE_LEVEL);
  assert.ok(crawlerLv1 < truckLv1 && truckLv1 < rallyLv1 && rallyLv1 < motoLv1,
    `${crawlerLv1} < ${truckLv1} < ${rallyLv1} < ${motoLv1}`);
  assert.ok(rallyLv10 > rallyLv1 * 1.25, `Lv.10 upgrades must visibly transform cruise speed (${rallyLv10.toFixed(1)} vs ${rallyLv1.toFixed(1)})`);
});

test("a single nitro bottle powers a real jump into a perfect landing on the alpine course", () => {
  setWorldSeed(0);
  // Enter the segment-2 launch dive heading into its kicker lip
  const physics = atSpeed("rally", START_X + 122, 18);
  const stats = deriveVehicleStats(upgrades(5));
  let airtime = 0;
  let speed = 0;
  let landed = false;
  for (let step = 0; step < 5 / STEP; step++) {
    const air = physics.car.contactCount === 0;
    const target = Math.atan(slopeAt(physics.car.x + physics.car.vx * 0.2));
    const err = target - physics.car.angle - physics.car.omega * 0.2;
    const gas = !air || err < -0.06;
    const brake = air && err > 0.06;
    const events = physics.solve(
      STEP,
      { throttle: gas, brake, gasHeld: gas, brakeHeld: brake, canDrive: true },
      stats,
      { nitro: step * STEP < NITRO_PICKUP_TIME },
    );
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
  assert.ok(speed > VEHICLES.rally.topSpeed * stats.topSpeedFactor && speed <= NITRO_MAX_SPEED);
  assert.equal(landed, true, "one bottle should set up a balanced jump and landing");
});

test("the bike can land a full flip off an early alpine launch crest", () => {
  setWorldSeed(0, CURRENT_TERRAIN_VERSION);
  const physics = atSpeed("moto", START_X + 128, 22);
  const stats = deriveVehicleStats(upgrades(5));
  let airborne = false;
  let rotation = 0;
  let landingSteps = 0;
  for (let step = 0; step < 5 / STEP; step++) {
    let gas = true;
    let brake = false;
    if (airborne) {
      if (rotation > -3.5) {
        gas = true;
        brake = false;
      } else if (physics.car.omega < -1.0) {
        gas = false;
        brake = true;
      } else {
        const target = Math.atan(slopeAt(physics.car.x + physics.car.vx * 0.15));
        const angleErr = Math.atan2(
          Math.sin(target - physics.car.angle),
          Math.cos(target - physics.car.angle),
        ) - physics.car.omega * 0.12;
        gas = angleErr < -0.06;
        brake = angleErr > 0.06;
      }
    }
    const events = physics.solve(
      STEP,
      { throttle: gas, brake, gasHeld: gas, brakeHeld: brake, canDrive: true },
      stats,
      { nitro: step * STEP < NITRO_PICKUP_TIME },
    );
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

test("nitro is a throttle gain only, never propels an idle car, and never air-brakes on release", () => {
  setWorldSeed(0);
  const idle = new VehiclePhysics(VEHICLES.rally);
  idle.reset();
  const stats = deriveVehicleStats(upgrades(5));
  for (let i = 0; i < 240; i++) {
    idle.solve(
      STEP,
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
      stats,
      { nitro: true },
    );
  }
  assert.ok(Math.abs(idle.car.vx) < 0.5, `off-throttle nitro must not push the car, got vx=${idle.car.vx.toFixed(2)}`);

  // Mid-air speed above cruise slows only by aerodynamic drag, never an abrupt brake.
  const airborne = new VehiclePhysics(VEHICLES.rally);
  airborne.reset();
  airborne.car.y -= 10;
  airborne.car.vx = 35;
  airborne.solve(
    STEP,
    { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
    stats,
    { nitro: false },
  );
  const airDecel = (35 - airborne.car.vx) / STEP;
  assert.ok(airDecel < 4.5, `mid-air release must use pure aero drag (<4.5 m/s^2), got ${airDecel.toFixed(2)}`);
});

test("stock vehicles launch progressively and Lv.10 upgrades markedly improve rally launch", () => {
  setWorldSeed(0);
  const rally = launchTime("rally", 1);
  const moto = launchTime("moto", 1);
  const truck = launchTime("truck", 1);
  assert.ok(moto >= 1.0 && moto < rally && rally < truck, `${moto}, ${rally}, ${truck}`);
  assert.ok(launchTime("rally", MAX_UPGRADE_LEVEL) < rally * 0.65);
});

test("held nitro accelerates past normal cruise and coasts smoothly once released", () => {
  setWorldSeed(0);
  const stats = deriveVehicleStats(upgrades(5));
  const ratedCruise = VEHICLES.rally.topSpeed * stats.topSpeedFactor;
  const normal = atSpeed("rally", START_X + 2, ratedCruise);
  const boosted = atSpeed("rally", START_X + 2, ratedCruise);
  const drive = { throttle: true, brake: false, gasHeld: true, brakeHeld: false, canDrive: true };
  for (let i = 0; i < 60; i++) {
    normal.solve(STEP, drive, stats, { nitro: false });
    boosted.solve(STEP, drive, stats, { nitro: true });
  }
  assert.ok(
    boosted.car.vx > normal.car.vx + 1.5,
    `nitro should pull ahead by >1.5 m/s in 0.5s (normal=${normal.car.vx.toFixed(2)}, boosted=${boosted.car.vx.toFixed(2)})`,
  );
  const previous = boosted.car.vx;
  boosted.solve(STEP, { ...drive, throttle: false, gasHeld: false }, stats, { nitro: false });
  assert.ok(
    boosted.car.vx > ratedCruise && boosted.car.vx < previous,
    `releasing nitro should coast smoothly above rated cruise ${ratedCruise.toFixed(1)} m/s (prev=${previous.toFixed(2)}, next=${boosted.car.vx.toFixed(2)})`,
  );
});

test("fuel burn responds to engine load, saves fuel off-throttle, and sustains skilled barrel pickups", () => {
  const lv1 = deriveVehicleStats(upgrades(1));
  const lv10 = deriveVehicleStats(upgrades(MAX_UPGRADE_LEVEL));
  const idleBurn = fuelBurnRate({ throttle: false }, lv1.fuelEfficiency);
  const throttleBurn = fuelBurnRate({ throttle: true }, lv1.fuelEfficiency);
  const nitroBurn = fuelBurnRate({ throttle: true, nitro: true }, lv1.fuelEfficiency);
  const reverseBurn = fuelBurnRate({ throttle: false, reverse: true }, lv1.fuelEfficiency);

  assert.ok(idleBurn < throttleBurn * 0.5, "coasting/airborne off-throttle must save >50% fuel");
  assert.ok(nitroBurn > throttleBurn && reverseBurn > idleBurn);
  assert.ok(
    fuelBurnRate({ throttle: true }, lv10.fuelEfficiency) < throttleBurn * 0.8,
    "tank upgrades must meaningfully reduce total engine burn",
  );

  // Upgraded fast driving (~19 m/s, 72% throttle at Lv.5) sustains across 264 m barrels,
  // while Lv.1 stock cruising creates real fuel pressure that rewards upgrades & coasting.
  const lv5 = deriveVehicleStats(upgrades(DAILY_FAIR_LEVEL));
  const barrelGap = CHUNK * FUEL_CHUNK_INTERVAL;
  const avgBurnLv5 =
    fuelBurnRate({ throttle: false }, lv5.fuelEfficiency) * 0.28 +
    fuelBurnRate({ throttle: true }, lv5.fuelEfficiency) * 0.72;
  const cleanDemandPerBarrel = (barrelGap / 19) * avgBurnLv5;
  const stockDemandPerBarrel = (barrelGap / 14) * throttleBurn;
  assert.ok(cleanDemandPerBarrel < FUEL_PICKUP_AMOUNT, "skilled Lv.5 driving should sustain fuel across barrels");
  assert.ok(stockDemandPerBarrel > FUEL_PICKUP_AMOUNT, "stock Lv.1 full-throttle driving should create real fuel tension");
  assert.ok(cleanDemandPerBarrel * 2 > FUEL_PICKUP_AMOUNT, "missing half the barrels must create fuel deficit");
});

test("live physics tuning overrides clamp safely, affect simulation, and reset cleanly", () => {
  try {
    resetLiveTuning();
    assert.equal(isLiveTuningModified(), false);
    assert.deepEqual(getLiveTuning(), DEFAULT_LIVE_TUNING);

    setLiveTuningField("topSpeedMult", 99);
    assert.equal(getLiveTuning().topSpeedMult, 1.5);
    assert.equal(isLiveTuningModified(), true);

    applyLiveTuning({ gravity: 8.0, fuelBurnMult: 0.5 });
    assert.equal(getLiveTuning().gravity, 8.0);
    assert.equal(getLiveTuning().fuelBurnMult, 0.5);

    const exported = JSON.parse(exportLiveTuningJson(38)) as Record<string, number>;
    assert.equal(exported.gravity, 8.0);
    assert.equal(exported.cameraWidth, 38);

    const halfBurn = fuelBurnRate({ throttle: true }, 1);
    resetLiveTuning();
    assert.equal(isLiveTuningModified(), false);
    const baseBurn = fuelBurnRate({ throttle: true }, 1);
    assert.ok(Math.abs(halfBurn * 2 - baseBurn) < 1e-6);
  } finally {
    resetLiveTuning();
  }
});

test("terrain difficulty keeps rising well past the 2km loop boundary", () => {
  setWorldSeed(0);
  const at = (distance: number) => terrainDifficultyAt(distance);
  assert.ok(at(1000) > at(0), "difficulty must rise over the first kilometre");
  assert.ok(at(4000) > at(2000), "difficulty must keep rising past 2km");
  assert.ok(at(10000) > at(4000), "difficulty must keep rising past 4km");
  assert.ok(at(12500) > at(10000), "difficulty must still rise past 10km");
});

test("the nine paid upgrades cost 803 coins per track", () => {
  let total = 0;
  for (let level = 1; level < MAX_UPGRADE_LEVEL; level++) total += upgradeCost(level);
  assert.equal(upgradeCost(1), 15);
  assert.equal(total, 803);
});

test("a run gets exactly one rollover rescue, and only while it can pay", () => {
  assert.equal(canRescue({ used: false, fuel: RESCUE_FUEL_COST + 1 }), true);
  assert.equal(canRescue({ used: true, fuel: 100 }), false);
  assert.equal(canRescue({ used: false, fuel: RESCUE_FUEL_COST }), false);
  assert.equal(canRescue({ used: false, fuel: 0 }), false);
});

test("an empty tank coasting downhill eventually stops instead of running forever", () => {
  setWorldSeed(0);
  const physics = atSpeed("rally", CRUISE_START_X, MAX_LINEAR_SPEED);
  const car = physics.car;
  const stats = deriveVehicleStats(upgrades(1));
  let slowFrames = 0;
  for (let i = 0; i < 120 * 30; i++) {
    physics.solve(
      STEP,
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: false },
      stats,
      { nitro: false },
    );
    if (Math.hypot(car.vx, car.vy) < 0.9) slowFrames++;
    else slowFrames = 0;
    if (slowFrames > 120 * 1.4) break;
  }
  assert.ok(
    slowFrames > 120 * 1.4,
    `an empty tank must come to rest so the run can end, vx=${car.vx.toFixed(2)}`,
  );
});

test("launch apron stays flat up to TERRAIN_RAMP_START across all seeds", () => {
  for (const seed of [0, 1234, 98765]) {
    const sampler = createTerrainSampler(seed, CURRENT_TERRAIN_VERSION);
    for (let x = START_X; x <= START_X + TERRAIN_RAMP_START; x += 0.5) {
      assert.equal(sampler.heightAt(x), 0, `seed ${seed} must stay flat on apron at x=${x}`);
    }
  }
});
