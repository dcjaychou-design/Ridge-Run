import test from "node:test";
import assert from "node:assert/strict";
import {
  GOAL_STEP, VEHICLES, deriveVehicleStats, BIOME_PERIOD, CURRENT_TERRAIN_VERSION, ICE_GRIP, MUD_GRIP, STAGE_LENGTH,
  START_X, TERRAIN_RAMP_START, TERRAIN_SEGMENT_LENGTH, FUEL_PICKUP_AMOUNT, SPRINT_DISTANCE,
  GRAVEL_GRIP, GEOTHERMAL_PERIOD, ROCK_FALL_TIME, ROCK_RADIUS,
} from "../src/constants.ts";
import { fairUpgrades } from "../src/daily.ts";
import { fuelBurnRate } from "../src/physics/fuel.ts";
import { resetLiveTuning, setLiveTuningField } from "../src/physics/tuning.ts";
import { generateChunkItems, pickupRadius } from "../src/items.ts";
import { biomePaletteAt, stageInfoAt, surfaceAt, updraftAt, visiblePatches, visibleVents } from "../src/physics/biomes.ts";
import { MAPS, MAP_ORDER, SEASONS, isMapEarned, isMapId } from "../src/physics/maps.ts";
import {
  geothermalLiftAt, geothermalPhase, geothermalVentForSegment, gravityScale, newPropState,
  propsForSegment, rockPosition, stepTrackProps, type TrackProp,
} from "../src/physics/trackProps.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { ceilingAt, createTerrainSampler, getWorldMap, heightAt, setWorldSeed, slopeAt } from "../src/physics/terrain.ts";
import type { Item } from "../src/types.ts";

test.afterEach(() => setWorldSeed(0));

test("all C1 routes keep a flat launch and isolated samplers through ten loops", () => {
  assert.equal(CURRENT_TERRAIN_VERSION, 6);
  assert.deepEqual(MAP_ORDER, ["alpine", "glacier", "canyon", "summit", "medley", "cavern", "fjord", "trestle", "volcano", "lunar"]);
  assert.ok(!isMapId("constructor") && !isMapId("__proto__"));
  const profiles = new Set<string>();
  for (const id of MAP_ORDER) {
    for (const seed of [0, 1234, 0xffffffff]) {
      const route = createTerrainSampler(seed, CURRENT_TERRAIN_VERSION, id);
      assert.equal(route.heightAt(START_X + TERRAIN_RAMP_START), 0);
      const eps = 1e-5;
      for (const step of [TERRAIN_SEGMENT_LENGTH, STAGE_LENGTH]) {
        for (let d = step; d <= 10 * BIOME_PERIOD; d += step) {
          const x = START_X + d;
          const left = route.heightAt(x - eps), right = route.heightAt(x + eps);
          assert.ok(Math.abs(right - left) < 0.0001);
          assert.ok(Math.abs(left + right - 2 * route.heightAt(x)) / eps < 0.0001, `C1 ${id}:${seed}:${d}`);
          assert.ok(Math.abs(route.slopeAt(x - eps) - route.slopeAt(x + eps)) < 0.0001);
        }
      }
      if (!seed) profiles.add([130, 723, 1489, 1660].map(route.heightAt).join());
      assert.equal(getWorldMap(), "alpine");
    }
  }
  assert.equal(profiles.size, MAP_ORDER.length);
});

test("trestle provides an early deep valley and both kinds of spans on every seeded sprint", () => {
  for (const seed of [0, 1, 57, 1234, 0xffffffff]) {
    const route = createTerrainSampler(seed, CURRENT_TERRAIN_VERSION, "trestle");
    const spans = new Set<string>();
    for (let d = TERRAIN_SEGMENT_LENGTH; d + TERRAIN_SEGMENT_LENGTH <= SPRINT_DISTANCE; d += TERRAIN_SEGMENT_LENGTH) {
      const start = START_X + d;
      const kind = route.segmentKindAt(start);
      if (d === TERRAIN_SEGMENT_LENGTH) assert.equal(kind, "basin");
      if (kind !== "basin" && kind !== "summitGap") continue;
      const bankHeight = (route.heightAt(start) + route.heightAt(start + TERRAIN_SEGMENT_LENGTH)) / 2;
      assert.ok(route.heightAt(start + TERRAIN_SEGMENT_LENGTH / 2) - bankHeight > 2.5, `shallow span at ${d}m`);
      spans.add(kind);
    }
    assert.deepEqual(spans, new Set(["basin", "summitGap"]));
  }
});

test("four local moods blend over seams while only medley changes biome", () => {
  for (const id of MAP_ORDER) {
    setWorldSeed(0, undefined, id);
    const skies = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const d = i * STAGE_LENGTH;
      const stage = stageInfoAt(d);
      assert.equal(stage.id, id === "medley" ? SEASONS[i] : id);
      assert.equal(stage.name, MAPS[id].stages[i]);
      assert.equal(stageInfoAt(d + BIOME_PERIOD).name, stage.name);
      const p = biomePaletteAt(d + 150);
      skies.add(p.skyTop);
      if (id === "summit") assert.equal(p.nightFactor, 1);
      assert.deepEqual(biomePaletteAt(d + STAGE_LENGTH - 0.001), biomePaletteAt(d + STAGE_LENGTH + 0.001));
    }
    assert.equal(skies.size, 4);
    assert.equal(stageInfoAt(BIOME_PERIOD).stageLabel, "STAGE 05");
  }
});

test("map changes invalidate hazard layouts without changing deterministic pickups", () => {
  const layout = () => {
    const items: Item[] = [];
    for (let i = 0; i < 50; i++) generateChunkItems(i, items);
    return { items, height: heightAt(87), patches: visiblePatches(START_X, START_X + BIOME_PERIOD) };
  };
  setWorldSeed(19, undefined, "glacier");
  const ice = layout();
  for (const id of MAP_ORDER) {
    if (id === "medley") continue;
    setWorldSeed(19, undefined, id);
    for (let stage = 0; stage < 4; stage++) {
      const x = START_X + stage * STAGE_LENGTH;
      const patches = visiblePatches(x, x + STAGE_LENGTH);
      const vents = visibleVents(x, x + STAGE_LENGTH);
      if (id === "glacier" || id === "canyon" || id === "volcano") {
        assert.ok(patches.length >= 3);
        for (const patch of patches) {
          const surface = surfaceAt((patch.start + patch.end) / 2, 1);
          assert.equal(surface.grip, id === "glacier" ? ICE_GRIP : id === "volcano" ? GRAVEL_GRIP : MUD_GRIP);
          if (id === "volcano") {
            assert.equal(surface.kind, "gravel");
            assert.ok(surface.rollingResistance > 0 && surface.dragMultiplier > 1);
          }
        }
      } else assert.equal(patches.length, 0);
      if (id === "summit") {
        assert.ok(vents.length >= 4);
        for (const vent of vents) assert.equal(updraftAt(vent.x), 1);
      } else assert.equal(vents.length, 0);
    }
  }
  setWorldSeed(19, undefined, "glacier");
  assert.deepEqual(layout(), ice);
});

const neutral = { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true };
const stock = deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 });

test("only local mine tunnels have solid rock, with lifted portals and clear pickups", () => {
  for (const id of MAP_ORDER) {
    const sampler = createTerrainSampler(57, undefined, id);
    let length = 0, tunnels = 0;
    for (let x = START_X; x < START_X + 4000; x += 0.25) {
      const y = sampler.ceilingAt(x);
      if (!Number.isFinite(y)) {
        if (length) {
          assert.ok(length >= 35 && length <= 60);
          tunnels++;
        }
        length = 0;
        continue;
      }
      assert.equal(id, "cavern");
      assert.equal(sampler.segmentKindAt(x), "tunnel");
      const gap = sampler.heightAt(x) - y;
      assert.ok(gap >= 3.2);
      if (!length) assert.ok(gap > 9);
      length += 0.25;
    }
    if (id === "cavern") assert.ok(tunnels > 10);
  }
  setWorldSeed(57, undefined, "cavern");
  const items: Item[] = [];
  for (let i = 0; i < 120; i++) generateChunkItems(i, items);
  assert.ok(items.every(item => item.y > ceilingAt(item.x) + 0.5));
});

test("roof probes warn and crash exactly once; all rigs can be rescued in a tunnel", () => {
  setWorldSeed(0, undefined, "cavern");
  const x = START_X + 1.5 * TERRAIN_SEGMENT_LENGTH;
  for (const config of Object.values(VEHICLES)) {
    const rig = new VehiclePhysics(config);
    const step = (dt = GOAL_STEP) => rig.solve(dt, neutral, stock, { nitro: false });
    for (let at = x - 16; at < x + 16; at += 0.5) {
      rig.teleportTo(at);
      assert.equal(step().crashed, false);
    }
    rig.teleportTo(x);
    rig.car.angle = 0;
    const limit = Math.max(...config.roofPoints.map(p => ceilingAt(x + p.x) - p.y));
    rig.car.y = limit + 1.21;
    assert.equal(step().ceiling, undefined);
    rig.car.y = limit + 1.18;
    assert.ok(step().ceiling!.clearance > 1.17);
    rig.car.y = limit - 0.02;
    assert.equal(step(0).crashed, false);
    const impact = step();
    assert.ok(impact.crashed && impact.ceiling!.clearance < 0 && !impact.grounded);
    assert.equal(step().crashed, false);
    assert.equal(rig.car.crashed, true);
  }
});

test("track furniture is reproducible after eviction, never overlaps or spawns inside rock", () => {
  for (const map of MAP_ORDER) {
    for (const seed of [0, 17, 0xffffffff]) {
      setWorldSeed(seed, undefined, map);
      const segments = Array.from({ length: 180 }, (_, i) => propsForSegment(i));
      const props = segments.flat();
      assert.equal(new Set(props.map(p => p.id)).size, props.length);
      for (let i = 0; i < segments.length; i++) assert.deepEqual(propsForSegment(i), segments[i]);
      for (let i = 0; i < props.length; i++) {
        const prop = props[i]!;
        const d = prop.x - START_X;
        assert.ok(Math.abs(d - Math.round(d / 100) * 100) >= 2.5);
        if (i) assert.ok(prop.x - props[i - 1]!.x >= 7);
        if (prop.kind === "gate") assert.ok(prop.y - 1.28 > ceilingAt(prop.x));
        else assert.equal(prop.y, heightAt(prop.x));
        if (map === "glacier" && prop.kind === "barrier") assert.equal(prop.material, "ice");
      }
      const expected = ["pad", "gate", "barrier"];
      if (map === "volcano") expected.push("rock");
      if (map === "lunar") expected.push("crystal");
      assert.deepEqual(new Set(props.map(p => p.kind)), new Set(expected));
    }
  }
});

test("new maps use distinct free routes, with lunar gravity and crater rims isolated to the Moon", () => {
  assert.equal(isMapEarned("volcano", 1399, 24), false);
  assert.equal(isMapEarned("volcano", 1400, 0), true);
  assert.equal(isMapEarned("lunar", 10_000_000, 11), false);
  assert.equal(isMapEarned("lunar", 0, 12), true);
  for (const id of MAP_ORDER) {
    setWorldSeed(73, undefined, id);
    assert.equal(gravityScale(), id === "lunar" ? 0.42 : 1);
    const route = createTerrainSampler(73, undefined, id);
    const x = START_X + TERRAIN_SEGMENT_LENGTH;
    if (id !== "lunar") {
      for (let i = 0; i < 80; i++) assert.notEqual(route.segmentKindAt(x + i * TERRAIN_SEGMENT_LENGTH), "crater");
      continue;
    }
    assert.equal(route.segmentKindAt(x), "crater");
    const h = (u: number) => route.heightAt(x + u * TERRAIN_SEGMENT_LENGTH);
    assert.ok(h(0.5) > Math.max(h(0.2), h(0.8)) + 2);
  }
});

test("geothermal warning and lift share a seeded, periodic clock and never leak between maps", () => {
  setWorldSeed(57, undefined, "volcano");
  const vent = geothermalVentForSegment(1)!;
  const start = GEOTHERMAL_PERIOD * (1 - vent.phase / (2 * Math.PI));
  for (const cycle of [0, 1, 100]) {
    const t = start + cycle * GEOTHERMAL_PERIOD;
    for (const [offset, phase] of [[0, "warning"], [1.199, "warning"], [1.2, "eruption"], [3.399, "eruption"], [3.4, "idle"]] as const) {
      assert.equal(geothermalPhase(vent, t + offset), phase);
      assert.equal(geothermalLiftAt(vent.x, t + offset), phase === "eruption" ? -9.5 : 0);
      assert.equal(geothermalLiftAt(vent.x + vent.width / 2 + 0.01, t + offset), 0);
    }
  }
  for (let i = 0; i < 130; i++) {
    const slot = geothermalVentForSegment(i);
    if (slot) assert.ok(propsForSegment(i).every(p => Math.abs(p.x - slot.x) >= 7));
  }
  assert.deepEqual(geothermalVentForSegment(1), vent);
  setWorldSeed(58, undefined, "volcano");
  assert.notDeepEqual(geothermalVentForSegment(1), vent);
  setWorldSeed(57, undefined, "summit");
  assert.equal(geothermalVentForSegment(1), null);
  assert.equal(geothermalLiftAt(vent.x, start + 2), 0);
});

test("falling rocks arm 35m ahead once, share the visible arc, and expire even if dodged", () => {
  setWorldSeed(57, undefined, "volcano");
  const target = propsForSegment(2).find(p => p.kind === "rock")!;
  const rig = new VehiclePhysics(VEHICLES.rally);
  for (const dodge of [true, false]) {
    const state = newPropState(), hits: TrackProp[] = [];
    const step = (time: number, dt = GOAL_STEP) => stepTrackProps(state, rig.car, rig.vehicle, rig.car, time, dt, p => {
      if (p.kind === "rock") hits.push(p);
    });
    rig.teleportTo(target.x - 35.01); step(1);
    rig.teleportTo(target.x - 35); step(2, 0);
    assert.equal(state.rocks.size, 0);
    step(2);
    const rock = state.rocks.get(target.id)!;
    assert.equal(rock.startTime, 2);
    const endTime = 2 + ROCK_FALL_TIME;
    assert.deepEqual(rockPosition(rock, endTime), { x: target.x, y: target.y - ROCK_RADIUS });
    rig.teleportTo(target.x - 40); step(2.1);
    assert.equal(state.rocks.get(target.id), rock);
    rig.teleportTo(target.x + (dodge ? 5 : 0));
    for (let i = 0; i <= 120; i++) {
      const time = endTime - (120 - i) * GOAL_STEP;
      step(time);
      if (hits.length) {
        const impact = rockPosition(rock, time);
        assert.deepEqual(hits[0], { ...target, ...impact });
        break;
      }
    }
    assert.equal(state.rocks.size, 0);
    assert.ok(state.spent.has(target.id));
    rig.teleportTo(target.x - 35); step(8);
    assert.equal(state.rocks.size, 0);
    assert.equal(hits.length, dodge ? 0 : 1);
  }
});

test("lunar crystals can be missed or collected once, never mistaken for barriers", () => {
  setWorldSeed(0, undefined, "lunar");
  const prop = propsForSegment(1).find(p => p.kind === "crystal")!;
  const rig = new VehiclePhysics(VEHICLES.rally), state = newPropState();
  const hits: TrackProp[] = [];
  const step = () => stepTrackProps(state, rig.car, rig.vehicle, rig.car, 2, GOAL_STEP, p => hits.push(p));
  rig.teleportTo(prop.x); rig.car.y -= 4; step();
  assert.equal(hits.length, 0);
  rig.teleportTo(prop.x); rig.car.vx = 12; step(); step();
  assert.equal(rig.car.vx, 12);
  assert.deepEqual(hits, [prop]);
});

test("a real fixed-step alpine launch threads the gate and cannot farm it on reverse", () => {
  const rig = new VehiclePhysics(VEHICLES.rally);
  const car = rig.car;
  rig.teleportTo(START_X + TERRAIN_SEGMENT_LENGTH * 2);
  car.y += 0.32;
  car.vx = 22;
  car.vy = 22 * slopeAt(car.x);
  const stats = deriveVehicleStats({ engine: 5, suspension: 5, tires: 5, fuel: 5 });
  const state = newPropState(), hits: TrackProp[] = [];
  for (let i = 0; i < 420 && !hits.length; i++) {
    const previous = { x: car.x, y: car.y };
    const gas = car.contactCount > 0;
    rig.solve(GOAL_STEP, { ...neutral, gasHeld: gas, throttle: gas }, stats, { nitro: false });
    stepTrackProps(state, car, rig.vehicle, previous, i * GOAL_STEP, GOAL_STEP, p => hits.push(p));
  }
  assert.equal(hits[0]?.kind, "gate");
  const gate = hits[0]!;
  car.y = gate.y;
  for (const side of [-1, 1]) {
    car.x = gate.x + side * 0.1;
    stepTrackProps(state, car, rig.vehicle, { x: gate.x - side * 0.1, y: car.y }, 9, GOAL_STEP, p => hits.push(p));
  }
  assert.equal(hits.length, 1);
});

test("pad requires tyre contact, gives a tangent impulse once per crossing and observes cooldown", () => {
  const pad = propsForSegment(0)[0]!;
  const rig = new VehiclePhysics(VEHICLES.truck);
  rig.teleportTo(pad.x);
  const state = newPropState();
  let hits = 0;
  const step = (time: number, dt = GOAL_STEP) => stepTrackProps(state, rig.car, rig.vehicle, rig.car, time, dt, () => hits++);
  step(0);
  rig.car.contact.fill(true);
  step(0, 0);
  assert.equal(hits, 0);
  step(1);
  assert.ok(Math.abs(Math.hypot(rig.car.vx, rig.car.vy) - 4.5) < 1e-8);
  assert.ok(Math.abs(rig.car.vy / rig.car.vx - slopeAt(pad.x)) < 1e-8);
  rig.car.contact.fill(false); step(1.1);
  rig.car.contact.fill(true); step(1.79); step(2);
  assert.equal(hits, 1);
  rig.car.contact.fill(false); step(2.1);
  rig.car.contact.fill(true); step(2.2);
  assert.equal(hits, 2);
});

test("barriers allow a clean jump, shatter once and reduce truck and crawler drag by 75%", () => {
  const prop = propsForSegment(1).find(p => p.kind === "barrier")!;
  for (const config of Object.values(VEHICLES)) {
    const rig = new VehiclePhysics(config);
    const state = newPropState();
    let hits = 0;
    const step = () => stepTrackProps(state, rig.car, config, rig.car, 1, GOAL_STEP, () => hits++);
    rig.teleportTo(prop.x);
    rig.car.y -= 4;
    rig.car.wheelWorld.forEach(w => w.y -= 4);
    step();
    assert.equal(hits, 0);
    rig.teleportTo(prop.x - config.wheelPositions.at(-1)!);
    rig.car.vx = 10;
    rig.car.wheelWorld.at(-1)!.x = prop.x;
    rig.car.wheelWorld.at(-1)!.y = prop.y - config.wheelRadius;
    step(); step();
    assert.equal(hits, 1);
    assert.equal(rig.car.vx, 10 - (config.id === "truck" || config.id === "crawler" ? 0.45 : 1.8));
  }
});

test("adjusting live relief cannot reroll slots or alter an official poster sampler", () => {
  try {
    for (const map of MAP_ORDER) {
      setWorldSeed(0, undefined, map);
      const sampler = createTerrainSampler(0, undefined, map);
      const layout = () => Array.from({ length: 200 }, (_, i) => propsForSegment(i).map(p => [p.id, p.kind, p.x]));
      const initial = layout();
      const height = sampler.heightAt(90);
      assert.equal(heightAt(90), height);
      setLiveTuningField("terrainScale", 1.4);
      assert.equal(sampler.heightAt(90), height);
      assert.notEqual(heightAt(90), height);
      assert.deepEqual(layout(), initial);
      resetLiveTuning();
    }
  } finally { resetLiveTuning(); }
});

test("fair-spec rally can run 800m on all maps with real fuel, tyre contacts and track interactions", () => {
  const stats = deriveVehicleStats(fairUpgrades());
  for (const id of MAP_ORDER) {
    setWorldSeed(0, undefined, id);
    const rig = new VehiclePhysics(VEHICLES.rally);
    rig.reset();
    const car = rig.car;
    const props = newPropState();
    const items: Item[] = [];
    for (let chunk = 0; chunk < 20; chunk++) generateChunkItems(chunk, items);
    const barrels = items.filter(item => item.type === "fuel");
    let fuel = stats.fuelCapacity, air = false, gas = true, brake = false;
    let hits = 0;
    for (let i = 0; i < 90 / GOAL_STEP && car.x < START_X + SPRINT_DISTANCE; i++) {
      const previous = { x: car.x, y: car.y };
      if (i % 10 === 0) {
        const target = Math.atan(slopeAt(car.x + car.vx * 0.24));
        const err = target - car.angle - car.omega * 0.24;
        gas = !air || err < -0.07;
        brake = air && err > 0.07;
      }
      const input = { gasHeld: gas, throttle: gas, brakeHeld: brake, brake, canDrive: fuel > 0 };
      const e = rig.solve(GOAL_STEP, input, stats, { nitro: false, bridges: props.bridges, runTime: (i + 1) * GOAL_STEP });
      assert.ok(!e.crashed, `${id}: crashed at ${car.x}`);
      stepTrackProps(props, car, rig.vehicle, previous, i * GOAL_STEP, GOAL_STEP, () => hits++);
      air = !e.grounded;
      fuel -= GOAL_STEP * fuelBurnRate({ throttle: gas }, stats.fuelEfficiency);
      for (const barrel of barrels) {
        if (barrel.alive && Math.hypot(car.x - barrel.x, car.y - barrel.y) < pickupRadius("fuel")) {
          fuel = Math.min(stats.fuelCapacity, fuel + FUEL_PICKUP_AMOUNT);
          barrel.alive = false;
        }
      }
    }
    assert.ok(hits > 0 && car.x >= START_X + SPRINT_DISTANCE, `${id}: stopped at ${car.x}`);
  }
});
