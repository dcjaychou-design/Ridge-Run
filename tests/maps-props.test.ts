import test from "node:test";
import assert from "node:assert/strict";
import {
  GOAL_STEP, VEHICLES, deriveVehicleStats, BIOME_PERIOD, CURRENT_TERRAIN_VERSION, ICE_GRIP, MUD_GRIP, STAGE_LENGTH,
  START_X, TERRAIN_RAMP_START, TERRAIN_SEGMENT_LENGTH,
} from "../src/constants.ts";
import { generateChunkItems } from "../src/items.ts";
import { biomePaletteAt, stageInfoAt, surfaceAt, updraftAt, visiblePatches, visibleVents } from "../src/physics/biomes.ts";
import { MAPS, MAP_ORDER, SEASONS, isMapId } from "../src/physics/maps.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { ceilingAt, createTerrainSampler, getWorldMap, heightAt, setWorldSeed } from "../src/physics/terrain.ts";
import type { Item } from "../src/types.ts";

test.afterEach(() => setWorldSeed(0));

test("six distinct C1 routes keep a flat launch and isolated samplers through ten loops", () => {
  assert.equal(CURRENT_TERRAIN_VERSION, 6);
  assert.equal(MAP_ORDER.length, 6);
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
  assert.equal(profiles.size, 6);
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
      if (id === "glacier" || id === "canyon") {
        assert.ok(patches.length >= 3);
        for (const patch of patches) {
          assert.equal(surfaceAt((patch.start + patch.end) / 2, 1).grip, id === "glacier" ? ICE_GRIP : MUD_GRIP);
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

test("roof probes warn and crash exactly once; all three rigs can be rescued in a tunnel", () => {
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
