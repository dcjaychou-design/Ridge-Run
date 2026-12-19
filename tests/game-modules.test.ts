import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_TERRAIN_VERSION,
  SPRINT_DISTANCE,
  START_X,
} from "../src/constants.ts";
import { dailyMapFor, dailySeedFor, dailyVehicleFor, refreshDaily, sprintSeedFor } from "../src/daily.ts";
import {
  buildActiveGhosts,
  buildHudSnapshot,
  createRunSession,
  resetRunSession,
  resolveRunConfig,
} from "../src/game/RunState.ts";
import { StuntSystem } from "../src/game/StuntSystem.ts";
import { GhostRecorder } from "../src/ghost/GhostSystem.ts";
import { defaultSave } from "../src/storage.ts";

test("RunState resolves configs, builds multi-ghost entries, and snapshots sprint HUD cleanly", () => {
  const save = defaultSave();
  refreshDaily(save, "2026-12-18");

  const std = resolveRunConfig(save, "standard");
  assert.equal(std.seed, 0);
  assert.equal(std.recordMode, "standard");
  assert.equal(std.sprintDistance, 0);

  const daily = resolveRunConfig(save, "daily");
  assert.equal(daily.seed, dailySeedFor("2026-12-18"));
  assert.equal(daily.mapId, dailyMapFor(daily.seed));
  assert.equal(daily.vehicleId, dailyVehicleFor(daily.seed));
  assert.equal(daily.upgrades.engine, 5);

  const sprint = resolveRunConfig(save, "sprint");
  assert.equal(sprint.seed, sprintSeedFor("2026-12-18"));
  assert.equal(sprint.mapId, dailyMapFor(sprint.seed));
  assert.equal(sprint.sprintDistance, SPRINT_DISTANCE);
  assert.equal(sprint.recordMode, "sprint");

  const rec = new GhostRecorder();
  rec.reset({
    mode: "standard",
    mapId: "medley",
    seed: 0,
    terrainVersion: CURRENT_TERRAIN_VERSION,
    vehicleId: "rally",
  });
  rec.tick(0.15, START_X + 10, 0, 0);
  const fullGhost = rec.finish(10, START_X + 10, 0, 0)!;
  const targetGhost = { ...fullGhost, distance: 500, frames: [], targetOnly: true };

  const packCfg = resolveRunConfig(save, "challenge", [fullGhost, targetGhost]);
  assert.equal(packCfg.mapId, "medley");
  const entries = buildActiveGhosts(packCfg);
  assert.equal(entries.length, 2);
  assert.equal(entries[0]!.tag, "R1");
  assert.ok(entries[0]!.playback !== null);
  assert.equal(entries[1]!.tag, "R2");
  assert.equal(entries[1]!.playback, null);
  assert.notEqual(entries[0]!.color, entries[1]!.color);

  const session = createRunSession(82);
  session.distance = 320;
  session.runTime = 18.42;
  const hudSnap = buildHudSnapshot({
    session,
    save,
    runMode: "sprint",
    runConfig: sprint,
    fuelCapacity: 82,
    speed: 14,
    state: "playing",
    crashed: false,
    viewportWidth: 1280,
    cameraScale: 36,
  });
  assert.equal(hudSnap.sprintTargetDistance, SPRINT_DISTANCE);
  assert.equal(hudSnap.sprintTimeMs, 18420);

  resetRunSession(session, 94, true, entries);
  assert.equal(session.fuel, 94);
  assert.equal(session.distance, 0);
  assert.equal(session.runCustomTuned, true);
  assert.equal(session.activeGhosts.length, 2);
});

test("track rewards preserve combo, cap nitro and reset spent IDs only on a new run", () => {
  const save = defaultSave();
  const session = createRunSession(82);
  const noop = () => {};
  const stunts = new StuntSystem({
    save, session, addShake: noop,
    hud: { bumpCoins: noop, showToast: noop },
    particles: { spawnShockwave: noop, spawnDebris: noop, spawnCoinReward: noop },
    audio: { aerialGate: noop, boostPad: noop, breakBarrier: noop },
  } as unknown as ConstructorParameters<typeof StuntSystem>[0]);
  session.jump.perfectCombo = 3;
  const prop = { id: 1, x: 100, y: 0, material: "wood" } as const;
  stunts.hitProp({ ...prop, kind: "gate" });
  assert.equal(session.jump.nitroTime, 0.8);
  assert.equal(save.coins, 8);
  session.jump.nitroTime = 2.8;
  stunts.hitProp({ ...prop, kind: "gate" });
  stunts.hitProp({ ...prop, kind: "pad" });
  stunts.hitProp({ ...prop, kind: "barrier" });
  assert.equal(session.jump.nitroTime, 3);
  assert.equal(session.jump.perfectCombo, 3);
  assert.equal(session.fuel, 82);
  assert.equal(session.runCoins, 18);
  assert.equal(save.coins, 18);
  session.props.spent.add(1);
  resetRunSession(session, 82, false, []);
  assert.equal(session.props.spent.size, 0);
});
