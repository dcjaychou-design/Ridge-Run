import test from "node:test";
import assert from "node:assert/strict";
import {
  GEOTHERMAL_ERUPTION, GEOTHERMAL_LIFT, GEOTHERMAL_PERIOD, GEOTHERMAL_WARNING,
  GOAL_STEP, GRAVITY, HOP_COOLDOWN, LUNAR_GRAVITY_SCALE, START_X, SUSPENSION_TRAVEL,
  TRAILER_ANGLE_LIMIT, TRAILER_HITCH, TRAILER_LENGTH, TRAILER_WHEEL_RADIUS, VEHICLES,
  deriveVehicleStats,
} from "../src/constants.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { newBridgeState } from "../src/physics/crossings.ts";
import { heightAt, setWorldSeed, slopeAt } from "../src/physics/terrain.ts";
import { geothermalPhase, geothermalVentForSegment } from "../src/physics/trackProps.ts";
import { cargoDelivery } from "../src/physics/trailer.ts";
import type { CarState } from "../src/types.ts";
import { TAU } from "../src/utils.ts";

const stats = deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 });
const idle = { throttle: false, gasHeld: false, brake: false, brakeHeld: false, canDrive: true };
const gas = { ...idle, throttle: true, gasHeld: true };
const off = { nitro: false };
const press = { nitro: false, active: true };

test("the hydraulic hop fires at rest on a fresh edge, with a fixed cooldown and no input buffering", () => {
  setWorldSeed(0);
  const rig = new VehiclePhysics(VEHICLES.hopper);
  rig.reset();
  const car = rig.car;
  const step = (active: boolean) => rig.solve(GOAL_STEP, idle, stats, { nitro: false, active });
  const before = structuredClone(car);
  rig.solve(0, idle, stats, press);
  assert.deepEqual(car, before);
  assert.ok(step(true).hopped);
  assert.equal(car.hopCooldown, 2.4);
  assert.ok(car.vy < -5);
  let rise = 0;
  const duration = Math.round(HOP_COOLDOWN / GOAL_STEP);
  for (let i = 1; i <= duration; i++) {
    // Release, then press a single tick too soon while back on the ground.
    const event = step(i !== duration - 2);
    assert.equal(event.hopped, false);
    if (i === duration - 1) assert.ok(event.wheelGrounded && car.hopCooldown! > 0);
    rise = Math.max(rise, before.y - car.y);
  }
  assert.ok(rise > 1.5);
  assert.equal(car.hopCooldown, 0);
  assert.equal(step(true).hopped, false);
  step(false);
  assert.ok(step(true).hopped);
  rig.teleportTo(START_X);
  assert.equal(car.hopCooldown, HOP_COOLDOWN);
  rig.reset();
  assert.equal(car.hopCooldown, 0);
  assert.equal(rig.solve(GOAL_STEP, gas, stats, { nitro: true }).hopped, false);
  car.y -= 1;
  for (let i = 0; i < 180; i++) assert.equal(step(true).hopped, false);
  assert.ok(car.contactCount > 0);
  step(false);
  assert.equal(rig.solve(GOAL_STEP, { ...idle, canDrive: false }, stats, press).hopped, false);
});

test("rover struts use the extra stroke and the air jet requires manual input, fuel and charge", () => {
  setWorldSeed(0);
  const rig = new VehiclePhysics(VEHICLES.lunar);
  const car = rig.car;
  rig.reset();
  car.y -= 2;
  let travel = 0;
  for (let i = 0; i < 240; i++) {
    rig.solve(GOAL_STEP, idle, stats, off);
    travel = Math.max(travel, ...car.wheelCompression);
  }
  assert.equal(rig.vehicle.suspensionTravel, 0.42);
  assert.ok(travel > SUSPENSION_TRAVEL && travel <= 0.42);
  const jet = { ...press, thrustAvailable: true };
  assert.equal(rig.solve(GOAL_STEP, idle, stats, jet).thrustActive, false);
  car.y -= 5;
  assert.equal(rig.solve(GOAL_STEP, idle, stats, press).thrustActive, false);
  assert.equal(rig.solve(GOAL_STEP, gas, stats, { nitro: true, thrustAvailable: true }).thrustActive, false);
  assert.equal(rig.solve(GOAL_STEP, { ...idle, canDrive: false }, stats, jet).thrustActive, false);
  car.vx = car.vy = car.angle = 0;
  const fired = rig.solve(GOAL_STEP, idle, stats, jet);
  assert.ok(fired.thrustActive && !fired.nitroActive && !fired.grounded);
  assert.ok(car.vx > 0 && car.vy < GRAVITY * GOAL_STEP);
  rig.forceCrash();
  assert.equal(rig.solve(GOAL_STEP, idle, stats, jet).thrustActive, false);
});

function checkDrawbar(car: CarState) {
  const t = car.trailer!;
  const c = Math.cos(car.angle), s = Math.sin(car.angle);
  const dx = car.x + TRAILER_HITCH.x * c - TRAILER_HITCH.y * s - t.x;
  const dy = car.y + TRAILER_HITCH.x * s + TRAILER_HITCH.y * c - t.y;
  assert.ok(Math.abs(dx - TRAILER_LENGTH * Math.cos(t.angle)) < 1e-9);
  assert.ok(Math.abs(dy - TRAILER_LENGTH * Math.sin(t.angle)) < 1e-9);
  assert.ok(Math.abs(t.angle - car.angle) <= TRAILER_ANGLE_LIMIT + 1e-9);
  assert.ok(t.wheelCompression >= 0 && t.wheelCompression <= SUSPENSION_TRAVEL);
  assert.ok([t.vx, t.vy, t.omega, t.wheelSpin, t.wheelWorld.x, t.wheelWorld.y].every(Number.isFinite));
}

test("an independent supply axle stays pinned over real trestle decks and uneven terrain", () => {
  setWorldSeed(0, undefined, "trestle");
  const run = () => {
    const rig = new VehiclePhysics(VEHICLES.cargo);
    const bridges = newBridgeState();
    rig.reset();
    const car = rig.car, t = car.trailer!;
    const wheel = t.wheelWorld;
    const gap = (heightAt(wheel.x) - wheel.y) / Math.hypot(1, slopeAt(wheel.x));
    assert.ok(Math.abs(gap - TRAILER_WHEEL_RADIUS) < 1e-6);
    const before = structuredClone(car);
    rig.solve(0, gas, stats, { nitro: false, bridges });
    assert.deepEqual(car, before);
    let deck = false, airborne = false, articulated = false;
    for (let i = 0; i < 4200; i++) {
      rig.solve(GOAL_STEP, car.contactCount ? gas : idle, stats, { nitro: false, bridges });
      checkDrawbar(car);
      deck ||= !!(bridges.wheels & (1 << car.contact.length)) && t.contact;
      airborne ||= !t.contact && car.contactCount > 0;
      articulated ||= Math.abs(t.angle - car.angle) > 0.2;
    }
    assert.ok(deck && airborne && articulated && car.x > 400 && !car.crashed);
    assert.equal(t.crates, 3);
    return car;
  };
  assert.deepEqual(run(), run());
});

test("hard landings and overturns lose cargo once per incident; rescues never refill the bed", () => {
  setWorldSeed(0);
  const rig = new VehiclePhysics(VEHICLES.cargo);
  const car = rig.car;
  rig.parkAt(10);
  const drop = (height: number) => {
    car.y -= height;
    car.trailer!.y -= height;
    let lost = 0, bumped = false;
    for (let i = 0; i < 420; i++) {
      const event = rig.solve(GOAL_STEP, idle, stats, off);
      checkDrawbar(car);
      bumped ||= !!event.cargoBump;
      lost += event.cargoLost!;
    }
    assert.ok(bumped);
    return lost;
  };
  assert.equal(drop(1), 0);
  assert.equal(drop(4), 1);
  rig.teleportTo(10);
  checkDrawbar(car);
  assert.equal(car.trailer!.crates, 2);
  car.y -= 20;
  car.trailer!.y -= 20;
  car.omega = 9;
  for (let i = 0; i < 60; i++) {
    rig.solve(GOAL_STEP, idle, stats, off);
    checkDrawbar(car);
  }
  assert.equal(car.trailer!.crates, 1);
  rig.teleportTo(10);
  assert.equal(drop(5), 1);
  assert.equal(drop(5), 0);
  rig.teleportTo(10);
  assert.equal(car.trailer!.crates, 0);
  rig.reset();
  assert.equal(car.trailer!.crates, 3);
  rig.setVehicle(VEHICLES.rally);
  assert.equal(car.trailer, undefined);
  assert.deepEqual([0, 1, 2, 3].map(cargoDelivery), [
    { coins: 0, fuel: 0, multiplier: 0 },
    { coins: 15, fuel: 10, multiplier: 1.5 },
    { coins: 20, fuel: 10, multiplier: 2 },
    { coins: 28, fuel: 10, multiplier: 2.8 },
  ]);
});

test("low gravity belongs to the map, and periodic vents lift both resting and airborne rigs", () => {
  const rig = new VehiclePhysics(VEHICLES.rally);
  const flight = (x: number, runTime = 0) => {
    rig.parkAt(x);
    rig.car.y -= 5;
    rig.solve(GOAL_STEP, idle, stats, { nitro: false, runTime });
    return rig.car.vy / GOAL_STEP;
  };
  setWorldSeed(0, undefined, "lunar");
  assert.ok(Math.abs(flight(START_X) - GRAVITY * LUNAR_GRAVITY_SCALE) < 1e-9);
  setWorldSeed(0, undefined, "volcano");
  const vent = geothermalVentForSegment(1)!;
  const warning = GEOTHERMAL_PERIOD * (1 - vent.phase / TAU);
  const eruption = warning + GEOTHERMAL_WARNING;
  assert.equal(geothermalPhase(vent, warning), "warning");
  assert.equal(geothermalPhase(vent, eruption), "eruption");
  assert.equal(geothermalPhase(vent, eruption + GEOTHERMAL_ERUPTION), "idle");
  assert.ok(Math.abs(flight(vent.x, warning) - GRAVITY) < 1e-9);
  assert.ok(Math.abs(flight(vent.x, eruption) - (GRAVITY - GEOTHERMAL_LIFT)) < 1e-9);
  const launch = (time: number) => {
    rig.parkAt(vent.x);
    for (let i = 0; i < 30; i++) rig.solve(GOAL_STEP, idle, stats, { nitro: false, runTime: time - (30 - i) * GOAL_STEP });
    assert.ok(rig.car.contactCount > 0);
    const start = rig.car.y;
    for (let i = 0; i < 60; i++) rig.solve(GOAL_STEP, idle, stats, { nitro: false, runTime: time + i * GOAL_STEP });
    assert.equal(rig.car.contactCount, 0);
    assert.ok(rig.car.y < start - 1);
    return structuredClone(rig.car);
  };
  assert.deepEqual(launch(eruption), launch(eruption + GEOTHERMAL_PERIOD));
});
