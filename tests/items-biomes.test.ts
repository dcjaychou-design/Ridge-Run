import test from "node:test";
import assert from "node:assert/strict";
import {
  BIOME_PERIOD,
  CHUNK,
  CURRENT_TERRAIN_VERSION,
  FUEL_CHUNK_INTERVAL,
  STAGE_LENGTH,
  START_X,
  TERRAIN_SEGMENT_LENGTH,
} from "../src/constants.ts";
import { generateChunkItems } from "../src/items.ts";
import { stageInfoAt, visiblePatches, visibleVents } from "../src/physics/biomes.ts";
import {
  createTerrainSampler,
  getWorldSeed,
  getWorldTerrainVersion,
  heightAt,
  segmentKindAt,
  setWorldSeed,
} from "../src/physics/terrain.ts";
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

test("modular set-piece terrain is C1-continuous across segment and loop boundaries", () => {
  const epsilon = 0.0005;
  for (const seed of [0, 1234, 987654321]) {
    const route = createTerrainSampler(seed, CURRENT_TERRAIN_VERSION);
    // Verify segment boundaries across the first 40 blocks (> 2.2 km)
    for (let seg = 1; seg <= 40; seg++) {
      const seam = START_X + seg * TERRAIN_SEGMENT_LENGTH;
      const dh = Math.abs(route.heightAt(seam + epsilon) - route.heightAt(seam - epsilon));
      const ds = Math.abs(route.slopeAt(seam + epsilon) - route.slopeAt(seam - epsilon));
      assert.ok(dh < 0.002, `height discontinuity at seg ${seg} (seed ${seed}): ${dh}`);
      assert.ok(ds < 0.01, `slope discontinuity at seg ${seg} (seed ${seed}): ${ds}`);
    }
    // Verify multi-loop 2000m boundaries up to 20 km
    for (let loop = 1; loop <= 10; loop++) {
      const seam = START_X + loop * BIOME_PERIOD;
      const dh = Math.abs(route.heightAt(seam + epsilon) - route.heightAt(seam - epsilon));
      const ds = Math.abs(route.slopeAt(seam + epsilon) - route.slopeAt(seam - epsilon));
      assert.ok(dh < 0.002, `loop ${loop} height jump: ${dh}`);
      assert.ok(ds < 0.01, `loop ${loop} slope jump: ${ds}`);
    }
  }
});

test("each biome exhibits its signature modular set-pieces and hazards", () => {
  try {
    setWorldSeed(0, undefined, "medley");
    // Red Canyon (1000..1500m) features canyon basins and mud patches
    const canyonKinds = new Set<string>();
    for (let d = 1000; d < 1500; d += TERRAIN_SEGMENT_LENGTH) {
      canyonKinds.add(segmentKindAt(START_X + d + 10));
    }
    assert.ok(canyonKinds.has("basin"), "Red Canyon should generate basin set-pieces");
    assert.ok(
      visiblePatches(START_X + 1000, START_X + 1500).filter((p) => p.kind === "mud").length >= 3,
      "Red Canyon should contain multiple mud basins",
    );

    // Glacier Ridge (500..1000m) contains multiple ice stretches
    assert.ok(
      visiblePatches(START_X + 500, START_X + 1000).filter((p) => p.kind === "ice").length >= 3,
      "Glacier Ridge should contain multiple ice patches",
    );

    // Night Summit (1500..2000m) features summitGap valleys and updraft vents
    const summitKinds = new Set<string>();
    for (let d = 1500; d < 2000; d += TERRAIN_SEGMENT_LENGTH) {
      summitKinds.add(segmentKindAt(START_X + d + 10));
    }
    assert.ok(summitKinds.has("summitGap"), "Night Summit should generate summitGap valleys");
    assert.ok(
      visibleVents(START_X + 1500, START_X + 2000).length >= 2,
      "Night Summit should spawn thermal updraft vents",
    );
  } finally {
    setWorldSeed(0);
  }
});

test("isolated terrain sampler leaves live world seed untouched", () => {
  try {
    setWorldSeed(1234, CURRENT_TERRAIN_VERSION);
    const probe = START_X + 420;
    const before = heightAt(probe);
    const standard = createTerrainSampler(0, CURRENT_TERRAIN_VERSION);
    assert.notEqual(standard.heightAt(probe), before);
    assert.equal(getWorldSeed(), 1234);
    assert.equal(getWorldTerrainVersion(), CURRENT_TERRAIN_VERSION);
    assert.equal(heightAt(probe), before);
  } finally {
    setWorldSeed(0);
  }
});
