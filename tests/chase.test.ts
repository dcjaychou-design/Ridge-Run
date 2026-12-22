import test from "node:test";
import assert from "node:assert/strict";
import { GOAL_STEP, START_X } from "../src/constants.ts";
import {
  CHASE_ENGULF_LIMIT,
  CHASE_START_OFFSET,
  STORM_THEMES,
  computeChaseSpeed,
  createChaseState,
  resetChaseState,
  settleChaseBest,
  stepChase,
  stormThemeFor,
} from "../src/chase.ts";
import { biomePaletteAt, stageInfoAt } from "../src/physics/biomes.ts";
import { QUALITY_PROFILES } from "../src/render/RenderQuality.ts";
import { StormRenderer } from "../src/render/StormRenderer.ts";
import { defaultSave } from "../src/storage.ts";
import type { BiomeId, RenderContext } from "../src/types.ts";

test("storm chase starts at x = START_X - 18m, climbs with distance and rubber-bands smoothly", () => {
  const chase = createChaseState(true);
  assert.equal(chase.wallX, START_X - CHASE_START_OFFSET);
  assert.equal(chase.gap, CHASE_START_OFFSET);
  assert.equal(chase.lost, false);

  const early = computeChaseSpeed(0, 18, 5, 1);
  const mid = computeChaseSpeed(1000, 18, 40, 1);
  const late = computeChaseSpeed(2400, 18, 90, 1);
  assert.ok(early < mid && mid < late, "storm base speed must climb monotonically with distance");

  // Rubber-band accelerates when car pulls far ahead (> 24m), while close range (< 8m) gives slight relief.
  const close = computeChaseSpeed(500, 4, 20, 1);
  const normal = computeChaseSpeed(500, 18, 20, 1);
  const far = computeChaseSpeed(500, 60, 20, 1);
  assert.ok(close < normal && normal < far);
  assert.ok(far - normal <= 4.21, "rubber-band catch-up stays bounded");

  // Grace period gently ramps from launch rather than slamming immediately at t = 0.
  assert.ok(computeChaseSpeed(0, 18, 0, 1) < computeChaseSpeed(0, 18, 3, 1));
});

test("continuous 0.8s engulfment triggers storm loss while escaping decays the timer", () => {
  const chase = createChaseState(true);
  // Put wall right on the car.
  chase.wallX = START_X + 100;
  const carX = START_X + 100;

  // Engulf for 0.6s -> not lost yet.
  let lost = false;
  for (let i = 0; i < 72; i++) {
    lost = stepChase(chase, carX, 100, 15 + i * GOAL_STEP, GOAL_STEP);
  }
  assert.equal(lost, false);
  assert.ok(chase.engulfTimer >= 0.59 && chase.engulfTimer < CHASE_ENGULF_LIMIT);

  // Escape ahead -> engulfTimer decays back down.
  const aheadX = chase.wallX + 20;
  for (let i = 0; i < 60; i++) {
    stepChase(chase, aheadX, 120, 16 + i * GOAL_STEP, GOAL_STEP);
  }
  assert.equal(chase.engulfTimer, 0);
  assert.equal(chase.lost, false);

  // Stay engulfed for a full 0.8s -> triggers lost === true on the threshold step.
  chase.wallX = aheadX + 2;
  let triggered = false;
  for (let i = 0; i < 100; i++) {
    if (stepChase(chase, aheadX, 120, 18 + i * GOAL_STEP, GOAL_STEP)) {
      triggered = true;
      break;
    }
  }
  assert.equal(triggered, true);
  assert.equal(chase.lost, true);

  resetChaseState(chase, false);
  assert.equal(chase.active, false);
  assert.equal(chase.engulfTimer, 0);
  assert.equal(chase.lost, false);
});

test("every biome has a tailored storm skin and StormRenderer honors lite quality, reducedMotion and pause freeze", () => {
  const biomes: BiomeId[] = ["alpine", "glacier", "canyon", "summit", "cavern", "fjord", "trestle", "volcano", "lunar"];
  const names = new Set<string>();
  for (const id of biomes) {
    const theme = stormThemeFor(id);
    assert.equal(theme, STORM_THEMES[id]);
    names.add(theme.name);
  }
  assert.equal(names.size, biomes.length);

  const renderer = new StormRenderer();
  const chase = createChaseState(true);
  chase.wallX = START_X - 2;
  chase.gap = 8;
  chase.threat = 0.72;

  const drawOps = (tier: "high" | "lite", reducedMotion: boolean, time: number): string[] => {
    const ops: string[] = [];
    const gradient = { addColorStop() {} };
    const ctx = new Proxy(
      {
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
        measureText: (s: string) => ({ width: s.length * 7 }),
      },
      {
        get(target, prop) {
          if (prop in target) return Reflect.get(target, prop);
          return (...args: unknown[]) => ops.push(`${String(prop)}:${args.join(",")}`);
        },
        set(target, prop, value) {
          ops.push(`${String(prop)}=${String(value)}`);
          return Reflect.set(target, prop, value);
        },
      },
    ) as unknown as CanvasRenderingContext2D;

    const rc: RenderContext = {
      ctx, width: 900, height: 500, time, view: { x: START_X + 6, y: 0, scale: 30 },
      stage: stageInfoAt(0, "canyon"), palette: biomePaletteAt(0, "canyon"),
      quality: QUALITY_PROFILES[tier],
    };
    renderer.draw(rc, chase, reducedMotion);
    return ops;
  };

  const high = drawOps("high", false, 4.2);
  const lite = drawOps("lite", false, 4.2);
  const reducedA = drawOps("high", true, 4.2);
  const reducedB = drawOps("high", true, 9.7);
  assert.ok(high.length > lite.length, "lite quality renders fewer storm elements than high");
  assert.deepEqual(reducedA, reducedB, "reduced-motion storm wall stays static across time");
  assert.deepEqual(drawOps("high", false, 4.2), high, "frozen rc.time produces identical paused output");
});

test("chase records save only to mapChaseBests without touching pure boards or map unlocks", () => {
  const save = defaultSave();
  assert.equal(settleChaseBest(save, "alpine", 1240.8), true);
  assert.equal(save.mapChaseBests.alpine, 1240);
  assert.equal(settleChaseBest(save, "alpine", 900), false);
  assert.equal(save.mapChaseBests.alpine, 1240);

  assert.equal(save.best, 0);
  assert.deepEqual(save.mapBests, {});
  assert.deepEqual(save.mapGhosts, {});
  assert.equal(save.unlockedMaps.includes("glacier"), false);
  assert.equal(save.dailyBest, 0);
  assert.equal(save.sprintBestMs, 0);
  assert.deepEqual(save.mapSprintBests, {});
  assert.equal(save.sprintFinishes, 0);
});
