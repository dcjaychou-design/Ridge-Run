import test from "node:test";
import assert from "node:assert/strict";
import {
  BIOME_PERIOD,
  CHUNK,
  CURRENT_TERRAIN_VERSION,
  FIRST_TERRAIN_CHANGE_DISTANCE,
  FUEL_CHUNK_INTERVAL,
  LEGACY_TERRAIN_VERSION,
  PLANTED_TERRAIN_VERSION,
  SMOOTH_TERRAIN_VERSION,
  STAGE_LENGTH,
  START_X,
  TERRAIN_LOOP_BOOST_RAMP,
} from "../src/constants.ts";
import { generateChunkItems } from "../src/items.ts";
import { stageInfoAt } from "../src/physics/biomes.ts";
import { createTerrainSampler, getWorldSeed, getWorldTerrainVersion, heightAt, setWorldSeed } from "../src/physics/terrain.ts";
import type { Item } from "../src/types.ts";

test("chunk items avoid overlap and space fuel evenly after launch", () => {
  const seeds = [0, 1234, 987654321];
  try {
    for (const seed of seeds) {
      setWorldSeed(seed);
      const all: Item[] = [];
      for (let chunk = 0; chunk < 40; chunk++) {
        const before = all.length;
        generateChunkItems(chunk, all);
        const chunkItems = all.slice(before);
        const fuels = chunkItems.filter((item) => item.type === "fuel");
        if (chunk >= 2 && chunk % FUEL_CHUNK_INTERVAL === 2) {
          assert.equal(fuels.length, 1, `expected 1 fuel in chunk ${chunk}`);
        } else {
          assert.equal(fuels.length, 0, `unexpected fuel in chunk ${chunk}`);
        }

        const powerups = chunkItems.filter((item) => item.type !== "coin");
        const coins = chunkItems.filter((item) => item.type === "coin");
        for (let i = 0; i < powerups.length; i++) {
          for (let j = i + 1; j < powerups.length; j++) {
            assert.ok(
              Math.abs(powerups[i]!.x - powerups[j]!.x) > 5.4,
              `overlapping powerups in chunk ${chunk} (seed=${seed})`,
            );
          }
          for (const coin of coins) {
            assert.ok(
              Math.abs(powerups[i]!.x - coin.x) > 4.4,
              `powerup overlapped coin in chunk ${chunk} (seed=${seed})`,
            );
          }
        }
        for (const item of chunkItems) {
          assert.ok(item.x >= START_X + chunk * CHUNK);
        }
      }
    }
  } finally {
    setWorldSeed(0);
  }
});

test("stageInfoAt formats multi-loop global stage numbers continuously", () => {
  const s1 = stageInfoAt(0);
  assert.equal(s1.stageLabel, "STAGE 01");
  assert.equal(s1.cycle, 0);

  const s5 = stageInfoAt(4 * STAGE_LENGTH);
  assert.equal(s5.index, 0);
  assert.equal(s5.cycle, 1);
  assert.equal(s5.stageLabel, "STAGE 05");

  const s10 = stageInfoAt(9 * STAGE_LENGTH + 120);
  assert.equal(s10.index, 1);
  assert.equal(s10.cycle, 2);
  assert.equal(s10.stageLabel, "STAGE 10");
});


test("v2, v3, and v4 join successive loops without height or slope jumps", () => {
  const epsilon = 0.0001;
  for (const seed of [0, 1234, 987654321]) {
    const legacy = createTerrainSampler(seed, LEGACY_TERRAIN_VERSION);
    const smooth = createTerrainSampler(seed, SMOOTH_TERRAIN_VERSION);
    const planted = createTerrainSampler(seed, PLANTED_TERRAIN_VERSION);
    const dynamic = createTerrainSampler(seed, CURRENT_TERRAIN_VERSION);
    for (let loop = 1; loop <= 10; loop++) {
      const seam = START_X + loop * BIOME_PERIOD;
      for (const route of [smooth, planted, dynamic]) {
        assert.ok(Math.abs(route.heightAt(seam + epsilon) - route.heightAt(seam - epsilon)) < 0.001);
        assert.ok(Math.abs(route.slopeAt(seam + epsilon) - route.slopeAt(seam - epsilon)) < 0.001);
      }
      const afterRamp = seam + TERRAIN_LOOP_BOOST_RAMP;
      assert.ok(Math.abs(smooth.heightAt(afterRamp) - legacy.heightAt(afterRamp)) < 1e-12);
    }
    for (let distance = 0; distance < FIRST_TERRAIN_CHANGE_DISTANCE; distance += 17) {
      assert.equal(smooth.heightAt(START_X + distance), legacy.heightAt(START_X + distance));
    }
  }
});

test("isolated old-route sampler preserves known heights and leaves live world selection alone", () => {
  const firstSeam = START_X + FIRST_TERRAIN_CHANGE_DISTANCE;
  try {
    setWorldSeed(1234, CURRENT_TERRAIN_VERSION);
    const before = heightAt(firstSeam);
    const historical = createTerrainSampler(0, LEGACY_TERRAIN_VERSION);
    assert.ok(Math.abs(historical.heightAt(firstSeam - 0.0001) - -6.89533) < 0.00001);
    assert.ok(Math.abs(historical.heightAt(firstSeam + 0.0001) - -6.26845) < 0.00001);
    assert.equal(getWorldSeed(), 1234);
    assert.equal(getWorldTerrainVersion(), CURRENT_TERRAIN_VERSION);
    assert.equal(heightAt(firstSeam), before);
  } finally { setWorldSeed(0); }
});
