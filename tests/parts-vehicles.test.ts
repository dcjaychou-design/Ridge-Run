import test from "node:test";
import assert from "node:assert/strict";
import {
  BRIDGE_BREAK_TIME, CAGE_BOUNCE_SPEED, FUEL_BURN_NITRO, GOAL_STEP, GRAVITY, MAX_SAVE_INT, MAX_SPRINT_MS,
  MAX_VERTICAL_SPEED, START_X, SUSPENSION_TRAVEL, VEHICLES, WIND_PITCH_FACTOR, deriveVehicleStats,
} from "../src/constants.ts";
import { fairUpgrades, refreshDaily } from "../src/daily.ts";
import { createRunSession, resetRunSession, resolveRunConfig, settleCareer } from "../src/game/RunState.ts";
import { StuntSystem } from "../src/game/StuntSystem.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { surfaceAt, visiblePatches, visibleVents } from "../src/physics/biomes.ts";
import {
  bridgeForSegment, bridgeSlope, bridgeY, contactSlope, contactY, deckContact, gustAt,
  newBridgeState, windAt, windZoneForSegment,
} from "../src/physics/crossings.ts";
import { fuelBurnRate } from "../src/physics/fuel.ts";
import { landingCue } from "../src/physics/landing.ts";
import {
  contactGrip, deriveBuildStats, driveFactor, equipPart, partCost, recommendedParts, rollingFactor,
} from "../src/physics/parts.ts";
import { heightAt, segmentKindAt, setWorldSeed, slopeAt } from "../src/physics/terrain.ts";
import { newPropState, stepTrackProps } from "../src/physics/trackProps.ts";
import { equipLivery, isLiveryEarned, syncUnlockedLiveries } from "../src/liveries.ts";
import { clampMutators, DEFAULT_MUTATORS, MUTATOR_BOUNDS } from "../src/physics/mutators.ts";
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

test("roll cage unlocks free at 5 trial medals while keeping coin purchase, and liveries stay pure cosmetic", () => {
  const save = defaultSave();
  save.coins = 100;
  save.trialMedals = { "C-01": "bronze", "C-02": "silver", "C-03": "gold", "C-04": "bronze" };
  assert.equal(partCost(save, "cage"), 500);
  save.trialMedals["C-05"] = "bronze";
  assert.equal(partCost(save, "cage"), 0);
  assert.equal(equipPart(save, "rally", "cage"), true);
  assert.equal(save.coins, 100);
  assert.equal(save.equippedParts.rally.mod, "cage");

  // 4 medals unlocks rescue livery for every vehicle without charging coins.
  assert.equal(isLiveryEarned(save, "rally", "rescue"), true);
  assert.equal(isLiveryEarned(save, "rally", "ace"), false);
  const unlocked = syncUnlockedLiveries(save);
  assert.ok(unlocked.includes("冰川救援"));
  assert.equal(equipLivery(save, "rally", "rescue"), true);
  assert.equal(save.equippedLivery.rally, "rescue");
  assert.equal(save.coins, 100);
  // Cannot equip on a locked vehicle or equip an unowned livery.
  assert.equal(equipLivery(save, "moto", "rescue"), false);
  assert.equal(equipLivery(save, "rally", "ace"), false);

  // Mutator clamping prevents extreme numeric overflow or NaN.
  const clamped = clampMutators({
    gravityMult: -5,
    engineMult: 99,
    fuelBurnMult: Number.NaN,
    nitroThrustMult: 50,
    extraRescues: 99,
  });
  assert.equal(clamped.gravityMult, MUTATOR_BOUNDS.gravityMult[0]);
  assert.equal(clamped.engineMult, MUTATOR_BOUNDS.engineMult[1]);
  assert.equal(clamped.fuelBurnMult, DEFAULT_MUTATORS.fuelBurnMult);
  assert.equal(clamped.nitroThrustMult, MUTATOR_BOUNDS.nitroThrustMult[1]);
  assert.equal(clamped.extraRescues, MUTATOR_BOUNDS.extraRescues[1]);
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
  near(rollingFactor("gravel", "truck", "mud"), 0.45);
  near(rollingFactor("gravel", "rally", "mud"), 0.45);
  near(rollingFactor("gravel", "truck", "stock"), 1);
  near(contactGrip(0.81, "gravel", "crawler", "slick"), 0.81);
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

test("fjord gusts and 40m warnings are seed-stable; current wheel contact scales force and torque", () => {
  setWorldSeed(73, undefined, "fjord");
  const zone = windZoneForSegment(1)!;
  const x = (zone.start + zone.end) / 2;
  near(zone.start - zone.sockX, 40);
  assert.equal(windAt(zone.start, 0), 0);
  assert.equal(windAt(zone.end, 0), 0);
  assert.equal(windAt(x, 1), gustAt(zone, 1));
  assert.ok(gustAt(windZoneForSegment(3)!, 1) * windAt(x, 1) < 0);
  const delta = windAt(x, 1) - windAt(x, 3);
  assert.ok(Math.abs(delta) > 0.01);
  const sample = (runTime: number, grounded: boolean) => {
    const rig = new VehiclePhysics(VEHICLES.rally);
    rig.teleportTo(x);
    rig.car.y += grounded ? 0.4 : -5;
    const result = rig.solve(GOAL_STEP, idle, build(), { nitro: false, runTime });
    assert.equal(result.grounded, grounded);
    return rig.car;
  };
  for (const grounded of [true, false]) {
    const a = sample(1, grounded), b = sample(3, grounded);
    const impulse = GOAL_STEP * delta * (grounded ? 0.3 : 1);
    near(a.vx - b.vx, impulse);
    near(a.omega - b.omega, impulse * WIND_PITCH_FACTOR);
  }
  setWorldSeed(73, undefined, "trestle");
  assert.equal(windAt(x, 1), 0);
  setWorldSeed(74, undefined, "fjord");
  assert.notDeepEqual(windZoneForSegment(1), zone);
  setWorldSeed(73, undefined, "fjord");
  assert.deepEqual(windZoneForSegment(1), zone);
  assert.equal(windAt(x, 1), gustAt(zone, 1));
});

test("bridge spans keep both banks fixed, sag only inside the valley and occur rarely in canyon basins", () => {
  for (const map of ["trestle", "canyon", "alpine"] as const) {
    setWorldSeed(71, undefined, map);
    const spans = Array.from({ length: 180 }, (_, i) => bridgeForSegment(i));
    let count = 0;
    spans.forEach((span, i) => {
      assert.deepEqual(bridgeForSegment(i), span);
      if (!span) return;
      count++;
      assert.ok(["basin", "summitGap"].includes(segmentKindAt(span.start)));
      near(bridgeY(span, span.start, 0.8), heightAt(span.start));
      near(bridgeY(span, span.end, 0.8), heightAt(span.end));
      const x = (span.start + span.end) / 2;
      near(bridgeY(span, x, 0.8) - bridgeY(span, x), 0.8);
      assert.ok(heightAt(x) - bridgeY(span, x, 0.8) > 2);
    });
    if (map === "trestle") assert.ok(count >= 55);
    else if (map === "canyon") assert.ok(count > 0 && count < 30);
    else assert.equal(count, 0);
  }
});

test("all rigs can take the first trestle at speed or the valley pad at low speed from spawn", () => {
  setWorldSeed(0, undefined, "trestle");
  const span = bridgeForSegment(1)!;
  const mid = (span.start + span.end) / 2;
  const stats = deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 });
  for (const config of Object.values(VEHICLES)) {
    for (const fast of [false, true]) {
      const rig = new VehiclePhysics(config), props = newPropState();
      rig.reset();
      const car = rig.car;
      let loaded = false, pad = false, above: boolean | undefined;
      for (let step = 1; step < 4000 && car.x <= span.end + 2; step++) {
        const before = { x: car.x, y: car.y };
        const input = fast || car.vx < 4 ? gas : car.vx > 5 ? { ...idle, brake: true, brakeHeld: true } : idle;
        const runTime = step * GOAL_STEP;
        const event = rig.solve(GOAL_STEP, input, stats, { nitro: false, runTime, bridges: props.bridges });
        assert.ok(!event.crashed, `${config.id} at ${car.x}`);
        stepTrackProps(props, car, config, before, runTime, GOAL_STEP, prop => {
          if (prop.x > span.start && prop.x < span.end && prop.kind === "pad") pad = true;
        });
        if (props.bridges.load > 0 && props.bridges.sag > 0.1) loaded = true;
        if (before.x < mid && car.x >= mid) above = car.y < bridgeY(span, car.x, props.bridges.sag);
      }
      assert.ok(car.x > span.end, config.id);
      assert.equal(loaded, fast, config.id);
      assert.equal(above, fast, config.id);
      assert.equal(pad, !fast, config.id);
      assert.equal(props.bridges.broken.size, 0);
    }
  }
});

function overBridge(id: VehicleId, initialHeight: number, vy: number, mod: ModId = "standard") {
  const rig = new VehiclePhysics(VEHICLES[id]);
  const stats = build(mod), session = createRunSession(stats.fuelCapacity);
  const span = bridgeForSegment(1)!;
  const x = (span.start + span.end) / 2;
  const ride = rig.vehicle.wheelRadius + rig.vehicle.wheelLocalY;
  const angle = Math.atan(span.grade);
  const y = bridgeY(span, x) - ride / Math.cos(angle) - initialHeight;
  Object.assign(rig.car, { x, y, angle, vy });
  const step = (dt = GOAL_STEP) => rig.solve(dt, idle, stats, { nitro: false, bridges: session.props.bridges });
  return { rig, car: rig.car, session, bridges: session.props.bridges, span, step, ride };
}

test("tyres pass through from below, then catch on descent, even in reverse or at terminal speed", () => {
  setWorldSeed(0, undefined, "trestle");
  const { car, step, bridges, span, ride } = overBridge("rally", -1, -7);
  car.vx = -2;
  for (let i = 0; i < 60; i++) {
    assert.equal(step().grounded, false);
    assert.equal(bridges.wheels, 0);
  }
  assert.ok(car.y + ride < bridgeY(span, car.x));
  for (let i = 0; i < 160; i++) step();
  assert.equal(bridges.wheels, 3);
  assert.ok(car.wheelCompression.every(travel => travel > 0));
  for (const wheel of car.wheelWorld) {
    const ground = bridgeY(span, wheel.x, bridges.sag);
    const slope = bridgeSlope(span, wheel.x, bridges.sag);
    assert.ok(Math.abs((ground - wheel.y) / Math.hypot(1, slope) - VEHICLES.rally.wheelRadius) < 0.001);
  }
  const x = car.x, radius = 0.5;
  const y = bridgeY(span, x) - radius * Math.hypot(1, span.grade) + 0.003;
  const state = newBridgeState();
  assert.equal(deckContact(span, state, 0, x, y, 0, 24, radius, false, GOAL_STEP), false, "already below the deck");
  deckContact(span, state, 0, x, y - 0.01, 0, 0, radius, false, GOAL_STEP);
  state.velocity = 1;
  assert.equal(deckContact(span, state, 0, x, y, 0, 0.5, radius, false, GOAL_STEP), false);
  deckContact(span, state, 0, x, y - 0.01, 0, 0, radius, false, GOAL_STEP);
  state.velocity = -1;
  assert.equal(deckContact(span, state, 0, x, y, 0, -0.1, radius, false, GOAL_STEP), true);
  for (const id of ["moto", "rally", "crawler"] as const) {
    const fall = overBridge(id, 0.12, MAX_VERTICAL_SPEED);
    fall.step();
    const impact = fall.step();
    assert.ok(impact.wheelGrounded && impact.landingSpeed! > 40);
    assert.ok(fall.bridges.load > 0);
    assert.ok(fall.car.y + fall.ride - contactY(fall.car.x, fall.bridges) <= SUSPENSION_TRAVEL + 0.01);
    for (let i = 0; i < 180; i++) fall.step();
    assert.ok(fall.bridges.load > 0 && Math.abs(fall.car.vy) < 0.1);
  }
});

test("reseating under an intact bridge clears the previous deck approach and wheel load", () => {
  setWorldSeed(0, undefined, "trestle");
  for (const steps of [1, 180]) {
    const { rig, car, step, bridges } = overBridge("rally", 0.12, 0);
    for (let i = 0; i < steps; i++) step();
    assert.ok(steps === 1 ? bridges.above : bridges.wheels);
    rig.teleportTo(car.x);
    assert.equal(bridges.above | bridges.wheels, 0);
    assert.equal(bridges.load, 0);
    for (let i = 0; i < 120; i++) {
      step();
      assert.equal(bridges.wheels, 0);
    }
    assert.ok(car.contactCount > 0);
  }
});

test("roll-cage bounce stays on an intact bridge deck while broken or valley crashes seat on ground", () => {
  setWorldSeed(0, undefined, "trestle");
  for (const id of ["rally", "crawler"] as const) {
    const { rig, car, step, bridges, span } = overBridge(id, 0.12, 0, "cage");
    for (let i = 0; i < 180; i++) step();
    assert.ok(bridges.wheels !== 0 && bridges.sag > 0.15);
    rig.forceCrash();
    rig.teleportTo(car.x, span);
    car.vy = -CAGE_BOUNCE_SPEED;
    assert.equal(car.crashed, false);
    assert.ok(car.y < bridgeY(span, car.x));
    step();
    assert.ok(bridges.above !== 0, `${id} arms deck approach above rebounding planks`);
    for (let i = 0; i < 160; i++) step();
    assert.ok(bridges.wheels !== 0 && bridges.load > 0, `${id} lands back on the intact deck`);
    assert.ok(car.y < bridgeY(span, car.x, bridges.sag));
  }

  // Near the bank lip (front on bridge, rear on solid bank) stays continuous.
  const lip = overBridge("rally", 0.12, 0, "cage");
  lip.rig.teleportTo(lip.span.start + 0.4, lip.span);
  lip.car.vy = -CAGE_BOUNCE_SPEED;
  for (let i = 0; i < 120; i++) lip.step();
  assert.ok(lip.car.contactCount > 0 && lip.car.y < bridgeY(lip.span, lip.span.start + 0.4, lip.bridges.sag));

  // A broken bridge ignores the deck hint and seats safely on the valley floor.
  const broken = overBridge("crawler", 0.12, 0, "cage");
  broken.step();
  broken.bridges.broken.add(broken.span.index);
  broken.rig.teleportTo(broken.car.x, broken.span);
  assert.ok(broken.car.y > bridgeY(broken.span, broken.car.x));
  for (let i = 0; i < 120; i++) broken.step();
  assert.equal(broken.bridges.wheels, 0);
  assert.ok(broken.car.contactCount > 0);

  // Flipping in the valley under an intact bridge (deck = null) stays in the valley.
  const valley = overBridge("rally", 0.12, 0, "cage");
  valley.step();
  valley.rig.teleportTo(valley.car.x, null);
  valley.car.vy = -CAGE_BOUNCE_SPEED;
  assert.ok(valley.car.y > bridgeY(valley.span, valley.car.x));
  for (let i = 0; i < 120; i++) valley.step();
  assert.equal(valley.bridges.wheels, 0);
  assert.ok(valley.car.contactCount > 0);
});

test("spring load includes cage mass, relaxes after departure and only sustained overload breaks a span", () => {
  setWorldSeed(0, undefined, "trestle");
  const park = (id: VehicleId, mod: ModId = "standard") => {
    const testRig = overBridge(id, 0.12, 0, mod);
    for (let i = 0; i < 220; i++) testRig.step();
    assert.ok(testRig.bridges.sag > 0);
    const before = structuredClone(testRig.bridges);
    testRig.step(0);
    assert.deepEqual(testRig.bridges, before);
    return testRig;
  };
  const light = park("rally"), cage = park("rally", "cage");
  assert.ok(Math.abs(cage.bridges.sag / light.bridges.sag - 1.1) < 0.005);
  for (let i = 0; i < 250; i++) light.step();
  assert.equal(light.bridges.broken.size, 0);
  light.car.y -= 25;
  for (let i = 0; i < 160; i++) light.step();
  assert.ok(Math.abs(light.bridges.sag) < 0.005);
  for (const id of ["truck", "crawler"] as const) {
    const heavy = park(id, "cage");
    assert.ok(heavy.bridges.sag > cage.bridges.sag && heavy.bridges.overload > 0.5);
    assert.equal(heavy.bridges.broken.size, 0);
    for (let i = 0; i < BRIDGE_BREAK_TIME / GOAL_STEP; i++) heavy.step();
    assert.deepEqual(heavy.bridges.broken, new Set([1]));
    assert.ok(heavy.car.y > bridgeY(heavy.span, heavy.car.x) + 1);
    heavy.rig.teleportTo(heavy.car.x);
    heavy.step();
    assert.ok(heavy.bridges.broken.has(1));
    resetRunSession(heavy.session, 100, false, []);
    assert.equal(heavy.session.props.bridges.broken.size, 0);
  }
});

test("landing hint and perfect-landing kick use the same live plank, not the canyon underneath", () => {
  setWorldSeed(0, undefined, "trestle");
  const { car, session, stunts } = stuntRig("moto");
  const span = bridgeForSegment(1)!;
  const state = session.props.bridges;
  state.active = 1; state.sag = 0.38;
  car.x = span.start + 8;
  const y = bridgeY(span, car.x, state.sag);
  car.y = y - 2;
  const slope = bridgeSlope(span, car.x, state.sag);
  car.angle = Math.atan(slope);
  const predict = () => landingCue(car, 0.78, "moto", state)!;
  near(predict().y, y);
  near(predict().angle, car.angle);
  state.wheels = 3;
  near(contactSlope(car.x, state), slope);
  assert.ok(Math.abs(slope - slopeAt(car.x)) > 0.16);
  session.jump.duration = 0.6;
  stunts.finishJump(false, 1);
  assert.equal(session.perfectLandings, 1);
  near(car.vy, car.vx * slope);
  car.vx = car.vy = 0;
  state.wheels = 0;
  car.y = y - 0.5;
  near(predict().y, heightAt(car.x));
  car.y = y - 2;
  state.broken.add(1);
  near(predict().y, heightAt(car.x));
});
