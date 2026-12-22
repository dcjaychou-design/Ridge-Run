import assert from "node:assert/strict";
import test from "node:test";
import { computeTargetCamera } from "../src/camera.ts";
import { GOAL_STEP, GRAVITY, LUNAR_GRAVITY_SCALE, SPRINT_DISTANCE, START_X, VEHICLES } from "../src/constants.ts";
import { fairUpgrades } from "../src/daily.ts";
import {
  buildActiveGhosts, buildHudSnapshot, createRunSession, resetRunSession, resolveRunConfig, settleCareer,
} from "../src/game/RunState.ts";
import { StuntSystem, type StuntDeps } from "../src/game/StuntSystem.ts";
import { runPaletteAt } from "../src/game/WorldRenderer.ts";
import { generateChunkItems } from "../src/items.ts";
import { stageInfoAt, surfaceAt, visiblePatches } from "../src/physics/biomes.ts";
import { windAt } from "../src/physics/crossings.ts";
import { fuelAfterLanding, fuelBurnRate, remainingNitro, requestNitro } from "../src/physics/fuel.ts";
import { landingCue } from "../src/physics/landing.ts";
import { deriveBuildStats, nitroCapacity, recommendedParts } from "../src/physics/parts.ts";
import { canRescue } from "../src/physics/recovery.ts";
import { createTerrainSampler, heightAt, setWorldSeed, slopeAt } from "../src/physics/terrain.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { defaultSave } from "../src/storage.ts";
import type { GhostRecord, Item } from "../src/types.ts";
import { workshopMutators, type WorkshopConfig } from "../src/workshop.ts";

const rig: WorkshopConfig = {
  mapId: "trestle", vehicleId: "cargo", seed: 0xffffffff,
  mutatorMask: (1 << 2) | (1 << 3) | (1 << 8) | (1 << 9), workshopSprint: true,
};
const throttle = { throttle: true, brake: false, gasHeld: true, brakeHeld: false, canDrive: true };

test("workshop borrows the exact official rig for direct runs, rival targets, packs and retries", () => {
  const save = defaultSave();
  const before = structuredClone(save);
  assert.ok(!save.unlockedMaps.includes(rig.mapId));
  const rivals: GhostRecord[] = [35, 36, 37, 38].map(duration => ({
    ...rig, mode: "workshop", version: 1, distance: SPRINT_DISTANCE, duration, frames: [], targetOnly: true,
  }));
  const solo = resolveRunConfig(save, "workshop", [], null, rig);
  const challenge = resolveRunConfig(save, "challenge", rivals);
  const retry = resolveRunConfig(save, "challenge", challenge.ghosts);
  const session = createRunSession(140);
  for (const config of [solo, challenge, retry]) {
    assert.deepEqual(config.workshop, rig);
    assert.equal(config.mapId, rig.mapId);
    assert.equal(config.vehicleId, rig.vehicleId);
    assert.equal(config.seed, rig.seed);
    assert.deepEqual(config.upgrades, fairUpgrades());
    assert.deepEqual(config.parts, recommendedParts(rig.mapId));
    assert.equal(config.sprintDistance, SPRINT_DISTANCE);
    resetRunSession(session, 140, false, buildActiveGhosts(config), config);
    assert.equal(session.activeGhosts.length, config === solo ? 0 : 4);
    assert.ok(session.activeGhosts.every(entry => !entry.playback && entry.kind === "rival"));
    assert.equal(session.fuel, 1);
    assert.equal(session.jump.nitroTime, nitroCapacity(config.parts.mod, session.mutators));
    assert.equal(remainingNitro(session.jump.nitroTime, true, 100, session.mutators), session.jump.nitroTime);
    assert.equal(requestNitro(throttle, session.jump.nitroTime, false, false), false);
    assert.ok(requestNitro(throttle, session.jump.nitroTime, true, false));
    assert.equal(requestNitro({ ...throttle, canDrive: false }, session.jump.nitroTime, true, false), false);
    assert.ok(session.mutators.disableCage);
    assert.equal(canRescue({ used: false, fuel: 100, disabled: session.mutators.disableRescue }), false);
    session.distance = SPRINT_DISTANCE;
    session.runTime = 32;
    const hud = buildHudSnapshot({ session, save, runMode: config === solo ? "workshop" : "challenge",
      runConfig: config, fuelCapacity: 1, speed: 12, state: "playing", crashed: false, viewportWidth: 800, cameraScale: 20 });
    assert.equal(hud.sprintTimeMs, 32000);
    assert.equal(hud.sprintTargetDistance, SPRINT_DISTANCE);
    assert.equal(hud.infiniteNitro, true);
    assert.equal(settleCareer(save, session, 32000, { countDistance: true, countSprintFinish: true }), false);
    assert.equal(settleCareer(save, session), false);
  }
  const endless = resolveRunConfig(save, "workshop", [], null, { ...rig, workshopSprint: false });
  assert.equal(endless.sprintDistance, 0);
  for (const seed of [0, -1, 1.5, 0x100000000]) {
    assert.throws(() => resolveRunConfig(save, "workshop", [], null, { ...rig, seed }), RangeError);
  }
  const standard = resolveRunConfig(save, "standard");
  resetRunSession(session, 140, false, [], standard);
  assert.equal(session.workshop, false);
  assert.equal(session.fuel, 140);
  assert.equal(session.jump.nitroTime, 0);
  assert.ok(session.countCareerDistance);
  assert.deepEqual(save, before);
});

test("workshop denies pickups and stunt income but a perfect landing restarts one dry drop", () => {
  const save = defaultSave();
  const before = structuredClone(save);
  const config = resolveRunConfig(save, "workshop", [], null, rig);
  const session = createRunSession(1);
  resetRunSession(session, 1, false, [], config);
  const physics = new VehiclePhysics(VEHICLES[rig.vehicleId]);
  setWorldSeed(rig.seed, undefined, rig.mapId, config.mutators);
  physics.reset();
  const stats = deriveBuildStats(config.upgrades, config.parts);
  const effects = new Proxy({}, { get: () => () => {} });
  const stunts = new StuntSystem({
    save, session, car: physics.car, getVehicleId: () => rig.vehicleId, getStats: () => stats,
    getMutators: () => session.mutators, addShake() {},
    audio: effects as StuntDeps["audio"], hud: effects as StuntDeps["hud"], particles: effects as StuntDeps["particles"],
  });
  stunts.grantCoins(123);
  session.fuel = 0;
  stunts.enterStage(stageInfoAt(501, rig.mapId));
  assert.equal(session.cargoEarnings, 0);
  for (const type of ["coin", "fuel"] as const) {
    stunts.collectItem({ type, x: START_X, y: 0, vx: 0, vy: 0, phase: 0, alive: true });
  }
  assert.equal(session.fuel, 0);
  assert.equal(fuelAfterLanding(0, 100, 5), 0);
  session.emptyTimer = 14;
  session.emptyWarned = true;
  stunts.beginJump();
  Object.assign(session.jump, { tier: 2, duration: 1, airRotation: 2 * Math.PI });
  stunts.finishJump(false, 2);
  assert.equal(session.perfectLandings, 1);
  assert.equal(session.runFlips, 1);
  assert.equal(session.fuel, 1);
  assert.equal(session.emptyTimer, 0);
  assert.equal(session.emptyWarned, false);
  assert.ok(fuelBurnRate(throttle, 1, session.mutators) < 0.2);
  assert.equal(session.runCoins, 0);
  assert.equal(session.jump.calloutReward, 0);
  assert.deepEqual(save, before);
});

test("giant slopes match poster, camera, slope and landing cue, then reset on the same seed", () => {
  const rules = workshopMutators(1 << 1);
  const normal = createTerrainSampler(91, undefined, "alpine");
  const giant = createTerrainSampler(91, undefined, "alpine", rules);
  setWorldSeed(91, undefined, "alpine", rules);
  for (const x of [START_X, 22, 62, 118, 306, 2006, 4506]) {
    assert.equal(heightAt(x), 2 * normal.heightAt(x));
    assert.equal(heightAt(x), giant.heightAt(x));
    assert.equal(slopeAt(x), 2 * normal.slopeAt(x));
    assert.ok(Math.abs(slopeAt(x - 1e-5) - slopeAt(x + 1e-5)) < 1e-4);
  }
  const car = { x: 50, y: heightAt(50) - 1.5, vx: 0, vy: 0, angle: 0 };
  const cue = landingCue(car, 0.5, "rally", undefined, rules)!;
  assert.equal(cue.y, giant.heightAt(50));
  assert.equal(cue.angle, Math.atan(giant.slopeAt(50)));
  const camera = () => computeTargetCamera("playing", 900, 600, 25, 25, { ...car, vx: 8 }, false);
  const doubled = camera();
  setWorldSeed(91, undefined, "alpine");
  assert.equal(heightAt(50), normal.heightAt(50));
  assert.notEqual(camera().y, doubled.y);
});

test("moon gravity is used once by solver and cue; ice, flips, headwind and night stay run-local", () => {
  const stats = deriveBuildStats(fairUpgrades(), recommendedParts("alpine"));
  function flight(mask: number) {
    const physics = new VehiclePhysics(VEHICLES.rally);
    physics.reset();
    physics.car.y = -4;
    physics.solve(GOAL_STEP, throttle, stats, { nitro: false, mutators: workshopMutators(mask) });
    return physics.car;
  }
  for (const map of ["alpine", "lunar"] as const) {
    setWorldSeed(3, undefined, map);
    const gravity = GRAVITY * LUNAR_GRAVITY_SCALE;
    const lens = computeTargetCamera("playing", 900, 600, 25, 25, { x: START_X, y: -10, vx: 0 }, false, workshopMutators(1));
    assert.ok(Math.abs(lens.scale - 25 * Math.sqrt(LUNAR_GRAVITY_SCALE)) < 1e-8);
    assert.ok(Math.abs(flight(1).vy / GOAL_STEP - gravity) < 1e-8);
    const cue = landingCue({ x: START_X, y: -1, vy: 0, vx: 0, angle: 0 }, 0.5, "rally", undefined, workshopMutators(1));
    assert.ok(cue && Math.abs(cue.seconds - Math.sqrt(1 / gravity)) < 0.002);
  }
  setWorldSeed(3, undefined, "alpine");
  assert.ok(Math.abs(flight(1 << 5).omega) > Math.abs(flight(0).omega));
  const weather = workshopMutators((1 << 4) | (1 << 6) | (1 << 7));
  const day = runPaletteAt(0).nightFactor;
  setWorldSeed(3, undefined, "alpine", weather);
  assert.equal(surfaceAt(START_X, 1).kind, "ice");
  assert.equal(surfaceAt(1240, 1).kind, "ice");
  assert.equal(visiblePatches(3, 55)[0]?.kind, "ice");
  assert.ok(windAt(10, 4) < 0 && flight(1 << 6).vx < 0);
  assert.equal(runPaletteAt(0, weather.polarNight).nightFactor, 1);
  setWorldSeed(3, undefined, "alpine");
  assert.equal(runPaletteAt(0).nightFactor, day);
  assert.equal(surfaceAt(START_X, 1).kind, "ground");
  assert.equal(windAt(10, 4), 0);
});

test("double barrels stay evenly separated from other pickups; one drop takes precedence", () => {
  setWorldSeed(404, undefined, "cavern");
  function items(mask: number) {
    const results: Item[] = [];
    const rules = workshopMutators(mask);
    for (let i = 0; i < 120; i++) generateChunkItems(i, results, undefined, rules);
    return results.sort((a, b) => a.x - b.x);
  }
  const fuel = (list: Item[]) => list.filter(item => item.type === "fuel").length;
  const doubled = items(1 << 9);
  assert.deepEqual(doubled, items(1 << 9));
  assert.equal(fuel(doubled), fuel(items(0)) * 2);
  assert.equal(fuel(items((1 << 9) | (1 << 3))), 0);
  assert.ok(workshopMutators(1 << 9).topSpeedMult > 1);
  const equipment = doubled.filter(i => i.type !== "coin");
  for (let i = 1; i < equipment.length; i++) assert.ok(equipment[i]!.x - equipment[i - 1]!.x > 5.5);
});

test("chase rivals retain the pursuing storm and do not load conventional PB ghosts", () => {
  const save = defaultSave();
  const chase = resolveRunConfig(save, "chase");
  assert.equal(chase.recordMode, "chase");
  const rival: GhostRecord = { version: 1, mode: "chase", mapId: chase.mapId, seed: 0,
    vehicleId: "rally", distance: 116, frames: [0, 0, 0] };
  const answer = resolveRunConfig(save, "challenge", [rival]);
  const session = createRunSession(100);
  resetRunSession(session, 100, false, buildActiveGhosts(answer), answer);
  assert.ok(session.chase.active);
  assert.equal(answer.recordMode, "chase");
  assert.equal(session.activeGhosts[0]?.record, rival);
  resetRunSession(session, 100, false, [], resolveRunConfig(save, "standard"));
  assert.equal(session.chase.active, false);
});
