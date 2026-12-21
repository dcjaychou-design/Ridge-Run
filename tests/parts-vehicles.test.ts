import test from "node:test";
import assert from "node:assert/strict";
import {
  FUEL_BURN_NITRO, GOAL_STEP, GRAVITY, MAX_SAVE_INT, MAX_SPRINT_MS, START_X, VEHICLES,
  deriveVehicleStats,
} from "../src/constants.ts";
import { fairUpgrades, refreshDaily } from "../src/daily.ts";
import { createRunSession, resetRunSession, resolveRunConfig, settleCareer } from "../src/game/RunState.ts";
import { StuntSystem } from "../src/game/StuntSystem.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { surfaceAt, visiblePatches, visibleVents } from "../src/physics/biomes.ts";
import { fuelBurnRate } from "../src/physics/fuel.ts";
import { landingCue } from "../src/physics/landing.ts";
import {
  contactGrip, deriveBuildStats, driveFactor, equipPart, partCost, recommendedParts, rollingFactor,
} from "../src/physics/parts.ts";
import { setWorldSeed, slopeAt } from "../src/physics/terrain.ts";
import { defaultSave } from "../src/storage.ts";
import type { ModId, TireId, VehicleId } from "../src/types.ts";

test.afterEach(() => setWorldSeed(0));

const idle = { throttle: false, gasHeld: false, brake: false, brakeHeld: false, canDrive: true };
const gas = { ...idle, throttle: true, gasHeld: true };
const dual = { ...idle, gasHeld: true, brakeHeld: true, brake: true };
const build = (mod: ModId = "standard", tire: TireId = "stock") => deriveBuildStats(fairUpgrades(), { tire, mod });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test("unlock once across vehicles, switch freely and keep each build independent", () => {
  const save = defaultSave();
  save.coins = 500;
  assert.equal(equipPart(save, "moto", "cage"), false);
  assert.equal(equipPart(save, "rally", "cage"), true);
  assert.equal(save.coins, 0);
  assert.equal(equipPart(save, "rally", "cage"), false);
  assert.equal(equipPart(save, "rally", "turbo"), false);
  save.unlockedVehicles.push("moto");
  assert.equal(equipPart(save, "moto", "cage"), true);
  assert.equal(equipPart(save, "rally", "standard"), true);
  assert.equal(save.equippedParts.moto.mod, "cage");
  assert.equal(save.equippedParts.rally.mod, "standard");
  assert.equal(save.unlockedParts.filter(id => id === "cage").length, 1);
});

test("free unlocks require their own map, career or finish thresholds", () => {
  const save = defaultSave();
  save.best = 9999;
  save.mapBests = { glacier: 499, canyon: 499, cavern: 599 };
  save.totalDistance = 4999;
  save.completedMissions = 14;
  save.sprintFinishes = 2;
  const ids = ["studs", "mud", "wing", "tank", "turbo", "slick"] as const;
  assert.deepEqual(ids.map(id => partCost(save, id)), [300, 300, 450, 400, 550, 450]);
  save.mapBests = { glacier: 500, canyon: 500, cavern: 600 };
  save.totalDistance++; save.completedMissions++; save.sprintFinishes++;
  for (const id of ids) assert.equal(equipPart(save, "rally", id), true);
  assert.equal(save.coins, 0);
  const loan = recommendedParts("glacier");
  loan.tire = "stock";
  assert.equal(recommendedParts("glacier").tire, "studs");
});

test("daily, sprint and their rivals borrow the official build without changing any garage slot", () => {
  const save = defaultSave();
  save.coins = 400;
  equipPart(save, "rally", "tank");
  for (const date of ["2026-12-26", "2027-01-15"]) {
    refreshDaily(save, date);
    const before = structuredClone(save);
    for (const mode of ["daily", "sprint"] as const) {
      const run = resolveRunConfig(save, mode);
      const rival = resolveRunConfig(save, "challenge", [{
        version: 1, mode, mapId: run.mapId, vehicleId: run.vehicleId, dateKey: date,
        seed: run.seed, frames: [], distance: 800, targetOnly: true,
      }]);
      assert.deepEqual(run.parts, recommendedParts(run.mapId));
      assert.deepEqual(run.upgrades, fairUpgrades());
      assert.deepEqual(rival.parts, run.parts);
      assert.deepEqual(rival.upgrades, run.upgrades);
      if (mode === "sprint") {
        assert.ok(!save.unlockedVehicles.includes(run.vehicleId));
        assert.ok(!save.unlockedMaps.includes(run.mapId));
        assert.ok(!save.unlockedParts.includes(run.parts.mod));
      }
    }
    assert.deepEqual(save, before);
  }
  const standard = resolveRunConfig(save, "standard");
  const challenge = resolveRunConfig(save, "challenge", [{
    version: 1, mode: "standard", mapId: "medley", seed: 0, vehicleId: "moto", distance: 100, frames: [], targetOnly: true,
  }]);
  equipPart(save, "rally", "standard");
  save.upgrades.rally.engine = 6;
  for (const run of [standard, challenge]) {
    assert.equal(run.vehicleId, "rally");
    assert.equal(run.parts.mod, "tank");
    assert.equal(run.upgrades.engine, 1);
  }
});

test("career distance uses the peak once, caps finish overshoot and excludes tuned attempts", () => {
  const save = defaultSave(), session = createRunSession(80);
  session.distance = 499.99;
  assert.ok(settleCareer(save, session));
  assert.equal(settleCareer(save, session), false);
  assert.equal(save.totalDistance, 499);
  session.gliding = session.cageUsed = true;
  for (const [ms, tuned] of [[0, false], [99, false], [MAX_SPRINT_MS + 1, false], [45000, true]] as const) {
    resetRunSession(session, 80, tuned, []);
    assert.ok(!session.gliding && !session.cageUsed);
    session.distance = 800;
    settleCareer(save, session, ms);
  }
  assert.equal(save.sprintFinishes, 0);
  assert.equal(save.totalDistance, 499 + 3 * 800);
  resetRunSession(session, 80, false, []);
  session.distance = 801.2;
  settleCareer(save, session, 45000);
  assert.equal(save.sprintFinishes, 1);
  assert.equal(save.totalDistance, 499 + 4 * 800);
  resetRunSession(session, 80, false, []);
  session.distance = MAX_SAVE_INT;
  settleCareer(save, session);
  assert.equal(save.totalDistance, MAX_SAVE_INT);
});

test("tire tradeoffs and passive reductions apply only to the remaining local surface penalty", () => {
  const stock = deriveVehicleStats(fairUpgrades());
  assert.deepEqual(build(), stock);
  const slicks = build("standard", "slick");
  near(slicks.topSpeedFactor, stock.topSpeedFactor * 1.05);
  near(build("standard", "mud").topSpeedFactor, stock.topSpeedFactor * 0.97);
  near(driveFactor(slicks, "ground"), stock.engineFactor * 1.08);
  for (const map of ["glacier", "canyon"] as const) {
    setWorldSeed(7, undefined, map);
    const patch = visiblePatches(START_X, START_X + 500)[0]!;
    const { kind, grip } = surfaceAt((patch.start + patch.end) / 2, stock.gripFactor);
    near(driveFactor(slicks, kind), stock.engineFactor);
    near(contactGrip(grip, kind, "rally", "slick"), grip * 0.85);
    near(contactGrip(grip, kind, "crawler", "stock"), 1 - (1 - grip) * 0.2);
    near(contactGrip(grip, kind, "crawler", "studs"), 1 - (1 - grip) * 0.2 * (kind === "ice" ? 0.4 : 1));
  }
  near(rollingFactor("mud", "truck", "mud"), 0.65 * 0.45);
  near(rollingFactor("mud", "truck", "studs"), 0.65 * 1.06);
  near(rollingFactor("ground", "truck", "studs"), 1.06);
  near(rollingFactor("ice", "truck", "studs"), 1);
});

test("cage changes sprung mass, wing adds downforce and slows turns, auxiliary tank trades capacity for agility", () => {
  function step(mod: ModId, airborne: boolean) {
    const rig = new VehiclePhysics(VEHICLES.rally);
    rig.reset();
    rig.car.y += airborne ? -10 : 0.08;
    rig.car.vx = 22;
    rig.solve(GOAL_STEP, gas, build(mod), { nitro: false });
    return rig.car;
  }
  const ground = step("standard", false), air = step("standard", true);
  const support = (vy: number) => GRAVITY - vy / GOAL_STEP;
  near(support(step("cage", false).vy), support(ground.vy) / 1.1);
  assert.ok(step("wing", false).vy > ground.vy);
  near(step("wing", true).omega, air.omega * 0.86);
  assert.equal(build("tank").fuelCapacity, build().fuelCapacity + 35);
  assert.ok(Math.abs(step("tank", true).omega) < Math.abs(air.omega));
  const normal = fuelBurnRate({ throttle: true, nitro: true }, 1);
  near(fuelBurnRate({ throttle: true, nitro: true, turbo: true }, 1) - normal, FUEL_BURN_NITRO * 0.2);
  near(fuelBurnRate({ throttle: true, turbo: true }, 1), fuelBurnRate({ throttle: true }, 1));
});

function stuntRig(id: VehicleId, mod: ModId = "standard") {
  const stats = build(mod), save = defaultSave();
  const session = createRunSession(stats.fuelCapacity);
  const rig = new VehiclePhysics(VEHICLES[id]);
  rig.reset();
  const noop = () => {};
  const stunts = new StuntSystem({
    session, save, car: rig.car, getVehicleId: () => id, getStats: () => stats,
    hud: { bumpCoins: noop, showToast: noop, syncImpactFrame: noop },
    particles: { spawnShockwave: noop, spawnCoinReward: noop, spawnLandingBurst: noop, spawnPickup: noop },
    audio: { aerialGate: noop, landing: noop, nitro: noop, coinPickup: noop }, addShake: noop,
  } as unknown as ConstructorParameters<typeof StuntSystem>[0]);
  return { session, stunts, car: rig.car };
}

test("rally has a 15% wider landing cue and scoring window and a 40% larger tangent kick", () => {
  for (const id of ["rally", "moto"] as const) {
    const { session, stunts, car } = stuntRig(id);
    car.angle = 0.18;
    const cue = landingCue({ ...car, y: -2 }, 0.8, id)!;
    assert.equal(cue.aligned, id === "rally");
    session.jump.duration = 0.5;
    stunts.finishJump(false, 1);
    assert.equal(session.perfectLandings, id === "rally" ? 1 : 0);
    car.x = START_X + 32;
    const slope = slopeAt(car.x);
    car.angle = Math.atan(slope);
    car.vx = car.vy = 0;
    session.jump.duration = 0.5;
    stunts.finishJump(false, 1);
    near(car.vy, car.vx * slope);
    near(Math.hypot(car.vx, car.vy), id === "rally" ? 1.68 : 1.2);
    session.fuel = 0;
    car.vx = car.vy = 0;
    session.jump.duration = 0.5;
    stunts.finishJump(true, 1);
    assert.equal(car.vx, 0);
    assert.equal(session.fuel, 0);
  }
});

test("multiple flips award one base charge, bike earns 0.4 per turn and turbo multiplies only flips and gates", () => {
  for (const id of ["truck", "moto"] as const) {
    const { session, stunts, car } = stuntRig(id, "turbo");
    const jump = session.jump;
    jump.duration = 1.6;
    jump.airRotation = 4 * Math.PI;
    car.angle = 0.4;
    stunts.finishJump(false, 1);
    near(jump.nitroTime, (id === "moto" ? 1.5 : 0.7) * 1.25);
    jump.nitroTime = 0;
    stunts.hitProp({ id: 1, kind: "gate", material: "wood", x: 10, y: -4 });
    near(jump.nitroTime, 1);
    car.angle = 0;
    jump.duration = 0.5;
    stunts.finishJump(false, 1);
    near(jump.nitroTime, 2);
    const bottle = { type: "nitro", x: 10, y: -1, vx: 0, vy: 0, alive: true, phase: 0 } as const;
    stunts.collectItem({ ...bottle });
    near(jump.nitroTime, 3.8);
    stunts.collectItem({ ...bottle });
    near(jump.nitroTime, 4.2);
  }
});

test("bike rear-wheel balance damps oscillation and raises drive while trimming fuel", () => {
  function step(id: VehicleId, omega: number) {
    // Identical geometry isolates the signature bonus from wheelbase and engine differences.
    const rig = new VehiclePhysics({ ...VEHICLES.moto, id });
    rig.reset();
    const car = rig.car;
    car.angle = -0.3 - 2 * Math.PI;
    car.omega = omega;
    car.y = -0.96;
    car.vx = 5;
    car.contact[0] = true;
    car.contactCount = 1;
    const e = rig.solve(GOAL_STEP, gas, build(), { nitro: false });
    assert.equal(e.wheelieAssist, id === "moto");
    return car;
  }
  assert.ok(step("moto", 0).vx > step("rally", 0).vx);
  assert.ok(step("moto", 1).omega < step("rally", 1).omega);
  near(fuelBurnRate({ throttle: true, wheelieAssist: true }, 1), 0.92 * fuelBurnRate({ throttle: true }, 1));
});

test("glider deploys only in air, responds to either input, limits descent and amplifies updraft by 1.6", () => {
  function fly(id: VehicleId, active: boolean, input = idle, speed = 20, vy = 0, x = START_X) {
    const rig = new VehiclePhysics(VEHICLES[id]);
    rig.reset();
    Object.assign(rig.car, { x, y: -20, vx: speed, vy });
    const stats = build();
    const e = rig.solve(GOAL_STEP, input, stats, { active, nitro: true });
    assert.equal(e.nitroActive, false);
    return { rig, deployed: e.gliding, vy: rig.car.vy };
  }
  const free = fly("glider", false, gas), open = fly("glider", true);
  assert.ok(!free.deployed && open.deployed && open.vy < free.vy);
  assert.ok(fly("glider", true, idle, 5).vy > open.vy);
  assert.equal(fly("glider", false, dual).vy, open.vy);
  assert.equal(fly("rally", true, dual).vy, free.vy);
  const fall = fly("glider", true, idle, 10, 15);
  assert.equal(fall.vy, 4);
  fall.rig.solve(GOAL_STEP, idle, build(), { nitro: false });
  assert.ok(fall.rig.car.vy > 4);
  fall.rig.reset();
  fall.rig.car.y += 0.05;
  const grounded = fall.rig.solve(GOAL_STEP, gas, build(), { nitro: true, active: true });
  assert.ok(grounded.nitroActive && !grounded.gliding);
  setWorldSeed(0, undefined, "summit");
  const vent = visibleVents(START_X, START_X + 500)[0]!;
  const foldedLift = free.vy - fly("glider", false, idle, 20, 0, vent.x).vy;
  const openLift = open.vy - fly("glider", true, idle, 20, 0, vent.x).vy;
  near(openLift / foldedLift, 1.6);
});
