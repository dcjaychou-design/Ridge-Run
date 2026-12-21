import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_TERRAIN_VERSION,
  deriveVehicleStats,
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
  settleCareer,
  settleMapBest,
} from "../src/game/RunState.ts";
import { getTrial } from "../src/trials.ts";
import { StuntSystem } from "../src/game/StuntSystem.ts";
import { GhostRecorder } from "../src/ghost/GhostSystem.ts";
import { selectMap } from "../src/ui/MapSelectModal.ts";
import { MAP_ORDER, MAPS } from "../src/physics/maps.ts";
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
  assert.equal(daily.mapId, dailyMapFor(daily.seed, daily.dateKey));
  assert.equal(daily.vehicleId, dailyVehicleFor(daily.seed, daily.dateKey));
  assert.equal(daily.upgrades.engine, 5);

  const sprint = resolveRunConfig(save, "sprint");
  assert.equal(sprint.seed, sprintSeedFor("2026-12-18"));
  assert.equal(sprint.mapId, dailyMapFor(sprint.seed, sprint.dateKey));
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
    getStats: () => deriveVehicleStats(save.upgrades.rally),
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

test("standard PB, rival route and garage mileage use different scopes", () => {
  const save = defaultSave();
  const recorder = new GhostRecorder();
  recorder.reset({ mode: "standard", seed: 0, mapId: "medley", vehicleId: "moto" });
  for (let i = 0; i <= 450; i++) recorder.tick(0.15, START_X + i, -1, 0);
  const rival = recorder.finish(450, START_X + 450, -1, 0)!;
  assert.equal(settleMapBest(save, "canyon", 999, null), false);
  const pack = resolveRunConfig(save, "challenge", [rival]);
  assert.equal(settleMapBest(save, pack.mapId, 450.3, rival), true);
  assert.equal(save.selectedMap, "alpine");
  assert.ok(save.unlockedMaps.includes("glacier"));
  assert.equal(settleMapBest(save, "alpine", 200, null), true);
  assert.equal(settleMapBest(save, "alpine", 199, null), false);
  assert.equal(save.best, 450);
  assert.equal(resolveRunConfig(save, "standard").ghosts.length, 0);
  save.selectedMap = "medley";
  const selected = resolveRunConfig(save, "standard");
  assert.equal(selected.mapId, "medley");
  assert.equal(selected.ghosts[0]?.distance, 450);
  assert.ok(selected.ghosts[0]!.frames.length <= 240 * 3);
  assert.equal(settleMapBest(save, "medley", 450.99, null), false);
  assert.equal(settleMapBest(save, "medley", 1000, null), true);
  assert.deepEqual(save.unlockedMaps, MAP_ORDER.filter(id => id !== "trestle"));
  assert.equal(settleMapBest(save, "medley", 1100, null), true);
  assert.deepEqual(save.unlockedMaps, MAP_ORDER);
  assert.equal(save.mapGhosts.medley, undefined);
  assert.equal(save.mapBests.alpine, 200);
});

test("browsing cannot spend coins; mileage unlocks are free and purchases are idempotent", () => {
  for (const id of MAP_ORDER) {
    const save = defaultSave();
    const map = MAPS[id];
    assert.equal(save.unlockedMaps.includes(id), map.unlockCoins === 0);
    if (!map.unlockCoins) continue;
    save.coins = map.unlockCoins - 1;
    assert.equal(selectMap(save, id, true), false);
    save.coins++;
    assert.equal(selectMap(save, id), false);
    assert.equal(save.selectedMap, "alpine");
    assert.equal(selectMap(save, id, true), true);
    assert.equal(save.selectedMap, id);
    assert.equal(selectMap(save, id, true), true);
    assert.equal(save.coins, 0);
    assert.equal(save.unlockedMaps.filter(m => m === id).length, 1);
    const earned = defaultSave();
    earned.best = map.unlockBest;
    earned.coins = 1000;
    assert.equal(selectMap(earned, id), true);
    assert.equal(earned.coins, 1000);
  }
});

test("RunState resolves trial, roguelite and chase modes with isolated HUD and career boundaries", () => {
  const save = defaultSave();
  save.selectedMap = "alpine";
  save.equippedLivery.rally = "carbon";
  save.mapRogueliteBests.alpine = 1120;
  save.mapChaseBests.alpine = 740;

  const trial = getTrial("S-04")!;
  const trialCfg = resolveRunConfig(save, "trial", undefined, trial);
  assert.equal(trialCfg.seed, trial.seed);
  assert.equal(trialCfg.mapId, trial.mapId);
  assert.equal(trialCfg.vehicleId, trial.vehicleId);
  assert.equal(trialCfg.sprintDistance, trial.targetDistance);
  assert.equal(trialCfg.livery, "carbon");
  assert.equal(trialCfg.mutators.stormEnabled, true);
  assert.equal(trialCfg.mutators.disableRescue, true);
  assert.equal(trialCfg.ghosts.length, 0);

  const rogueCfg = resolveRunConfig(save, "roguelite");
  assert.equal(rogueCfg.mapId, "alpine");
  assert.equal(rogueCfg.sprintDistance, 0);
  assert.equal(rogueCfg.ghosts.length, 0);
  assert.match(rogueCfg.modeLabel, /补给站远征/);

  const chaseCfg = resolveRunConfig(save, "chase");
  assert.equal(chaseCfg.mutators.stormEnabled, true);
  assert.equal(chaseCfg.ghosts.length, 0);
  assert.match(chaseCfg.modeLabel, /暴风雪追击/);

  const session = createRunSession(82);
  session.distance = 620;
  session.rogueliteCards = ["feather_frame", "nitro_reserve"];
  const rogueHud = buildHudSnapshot({
    session, save, runMode: "roguelite", runConfig: rogueCfg,
    fuelCapacity: 82, speed: 12, state: "playing", crashed: false,
    viewportWidth: 1280, cameraScale: 36,
  });
  assert.equal(rogueHud.best, 1120);
  assert.equal(rogueHud.rogueliteCards, 2);
  assert.match(rogueHud.trialObjective ?? "", /词条 ×2/);

  session.chase.active = true;
  session.chase.gap = 19.4;
  const chaseHud = buildHudSnapshot({
    session, save, runMode: "chase", runConfig: chaseCfg,
    fuelCapacity: 82, speed: 12, state: "playing", crashed: false,
    viewportWidth: 1280, cameraScale: 36,
  });
  assert.equal(chaseHud.best, 740);
  assert.equal(chaseHud.trialObjective, "风暴距车 19m");

  // Trial and roguelite never inflate totalDistance or sprintFinishes; chase credits distance only.
  const trialSession = createRunSession(82);
  trialSession.distance = 900;
  assert.equal(settleCareer(save, trialSession, 40_000, { countDistance: false, countSprintFinish: false }), false);
  assert.equal(save.totalDistance, 0);
  assert.equal(save.sprintFinishes, 0);

  const chaseSession = createRunSession(82);
  chaseSession.distance = 860;
  assert.equal(settleCareer(save, chaseSession, 0, { countDistance: true, countSprintFinish: false }), true);
  assert.equal(save.totalDistance, 860);
  assert.equal(save.sprintFinishes, 0);
});
