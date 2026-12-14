import test from "node:test";
import assert from "node:assert/strict";
import { GRAVITY, PERFECT_ANGLE, START_X, VEHICLES } from "../src/constants.ts";
import { fuelAfterLanding } from "../src/physics/fuel.ts";
import { landingCue, pitchError } from "../src/physics/landing.ts";
import { heightAt, setWorldSeed, slopeAt } from "../src/physics/terrain.ts";

const rig = VEHICLES.rally;
const ride = rig.wheelRadius + rig.wheelLocalY;

test("a level half-second ballistic flight finds the apron and wraps landed rotations", () => {
  setWorldSeed(0);
  const car = { x: START_X, y: -ride - GRAVITY / 8, angle: Math.PI * 4, vx: 5, vy: 0 };
  const target = landingCue(car, ride)!;
  assert.ok(Math.abs(target.seconds - 0.5) < 0.001);
  assert.ok(Math.abs(target.x - (START_X + 2.5)) < 0.005);
  assert.ok(target.aligned);
  assert.ok(!landingCue({ ...car, angle: -PERFECT_ANGLE - 0.0001 }, ride)!.aligned);
  assert.equal(landingCue({ ...car, y: -200 }, ride), null, "do not promise a target beyond the horizon");
  assert.ok(Math.abs(pitchError(2 * Math.PI + 0.22, 0.23) + 0.01) < 1e-9);
});

test("the landing stripe follows the current seeded slope without mutating the rig", () => {
  const car = { x: 77, y: -5, vx: 19, vy: 2, angle: 0 };
  const initial = { ...car };
  try {
    for (const seed of [0, 555, 3122]) {
      setWorldSeed(seed);
      const target = landingCue(car, ride)!;
      assert.ok(target && target.x > car.x);
      assert.equal(target.y, heightAt(target.x));
      assert.equal(target.angle, Math.atan(slopeAt(target.x)));
      assert.ok(landingCue({ ...car, angle: target.angle + 2 * Math.PI }, ride)!.aligned);
    }
    assert.deepEqual(car, initial);
  } finally { setWorldSeed(0); }
});

test("only chained perfect touchdowns rebate fuel and never restart an empty engine", () => {
  assert.equal(fuelAfterLanding(41, 100, 1), 41);
  assert.equal(fuelAfterLanding(43, 100, 2), 45);
  assert.equal(fuelAfterLanding(80, 100, 5), 82);
  assert.equal(fuelAfterLanding(99.25, 100, 4), 100);
  assert.equal(fuelAfterLanding(0, 100, 4), 0);
});
