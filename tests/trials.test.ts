import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_TERRAIN_VERSION,
  GOAL_STEP,
  START_X,
  TERRAIN_SEGMENT_LENGTH,
  VEHICLES,
} from "../src/constants.ts";
import { dailyRosterForDate } from "../src/daily.ts";
import { countTrialMedals, equipLivery, syncUnlockedLiveries } from "../src/liveries.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { bridgeForSegment, windZoneForSegment } from "../src/physics/crossings.ts";
import { fuelAfterLanding, fuelBurnRate } from "../src/physics/fuel.ts";
import { pitchError } from "../src/physics/landing.ts";
import { createMutators } from "../src/physics/mutators.ts";
import { deriveBuildStats, equipPart, partCost, perfectAngleFor, perfectImpulseFor } from "../src/physics/parts.ts";
import { ceilingAt, setWorldSeed, slopeAt } from "../src/physics/terrain.ts";
import { newPropState, propsForSegment, stepTrackProps } from "../src/physics/trackProps.ts";
import { defaultSave } from "../src/storage.ts";
import { unlockVehicle } from "../src/ui/GarageModal.ts";
import { selectMap } from "../src/ui/MapSelectModal.ts";
import {
  MEDAL_META,
  TRIALS,
  TRIAL_TIERS,
  evaluateTrial,
  getTrial,
  isTierUnlocked,
  nextTrialId,
  settleTrialResult,
  trialsByTier,
} from "../src/trials.ts";

test.afterEach(() => setWorldSeed(0));

test("24 license trials retain all 4 classes, the v6.2 roster and monotonic 4-tier thresholds", () => {
  assert.equal(TRIALS.length, 24);
  const ids = new Set<string>();
  const mapsCovered = new Set<string>();
  const vehiclesCovered = new Set<string>();

  for (const tierMeta of TRIAL_TIERS) {
    assert.equal(trialsByTier(tierMeta.tier).length, 6, `Tier ${tierMeta.tier} must have 6 trials`);
  }

  for (let i = 0; i < TRIALS.length; i++) {
    const trial = TRIALS[i]!;
    assert.equal(ids.has(trial.id), false, `Duplicate trial id ${trial.id}`);
    ids.add(trial.id);
    assert.equal(trial.index, i + 1);
    assert.equal(getTrial(trial.id), trial);
    assert.ok(trial.seed > 0, `Trial ${trial.id} must have a positive deterministic seed`);
    assert.ok(trial.targetDistance >= 400 && trial.targetDistance <= 950);
    mapsCovered.add(trial.mapId);
    vehiclesCovered.add(trial.vehicleId);

    const { bronze, silver, gold, ace } = trial.medals;
    if (trial.objective === "time") {
      assert.ok(bronze > silver && silver > gold && gold > ace && ace > 0, `Non-monotonic time medals on ${trial.id}`);
    } else {
      assert.ok(bronze > 0 && bronze < silver && silver < gold && gold < ace, `Non-monotonic score medals on ${trial.id}`);
    }
    if (trial.objective === "fuel") {
      assert.ok((trial.mutators?.startingFuel ?? 0) > ace, `Starting fuel must exceed Ace threshold on ${trial.id}`);
      assert.equal(trial.mutators?.disableFuelSpawns, true);
    }
  }

  assert.equal(nextTrialId("C-01"), "C-02");
  assert.equal(nextTrialId("S-06"), null);
  const trialRoster = dailyRosterForDate("2026-12-21");
  assert.deepEqual(mapsCovered, new Set(trialRoster.maps));
  assert.deepEqual(vehiclesCovered, new Set(trialRoster.vehicles));
});

test("new vehicles and maps use distinct medal, global PB and local PB requirements", () => {
  const save = defaultSave();
  save.best = save.mapBests.alpine = 1399;
  save.mapChaseBests.lunar = save.mapRogueliteBests.lunar = 2200;
  assert.equal(unlockVehicle(save, "cargo"), false);
  assert.equal(selectMap(save, "volcano"), false);
  save.best = save.mapBests.alpine = 1400;
  assert.equal(unlockVehicle(save, "cargo"), true);
  assert.equal(selectMap(save, "volcano"), true);
  for (const trial of TRIALS.slice(0, 11)) settleTrialResult(save, trial.id, "bronze");
  settleTrialResult(save, "C-01", "ace"); // Improving the same trial isn't a second medal.
  assert.equal(selectMap(save, "lunar"), false);
  settleTrialResult(save, "B-06", "bronze");
  assert.equal(selectMap(save, "lunar"), true);
  assert.equal(unlockVehicle(save, "lunar"), false);
  save.mapBests.lunar = 999;
  assert.equal(unlockVehicle(save, "lunar"), false);
  save.mapBests.lunar = 1000;
  assert.equal(unlockVehicle(save, "lunar"), true);
  for (const trial of TRIALS.slice(12, 14)) settleTrialResult(save, trial.id, "bronze");
  assert.equal(unlockVehicle(save, "hopper"), false);
  settleTrialResult(save, "A-03", "bronze");
  save.coins = 2000;
  assert.equal(unlockVehicle(save, "hopper"), true);
  assert.equal(save.coins, 2000);
  for (const id of ["hopper", "cargo", "lunar"] as const) {
    assert.deepEqual(save.unlockedLiveries[id], ["factory", "rescue", "carbon"]);
  }
  settleTrialResult(save, "A-04", "bronze");
  for (const id of ["hopper", "cargo", "lunar"] as const) assert.equal(equipLivery(save, id, "ace"), true);
  assert.equal(save.coins, 2000);
});

test("garage charges once and new map mastery awards the corresponding honor liveries", () => {
  const save = defaultSave();
  save.mapBests = { trestle: 1100, volcano: 1100, lunar: 1100 };
  syncUnlockedLiveries(save);
  for (const id of ["hopper", "cargo", "lunar"] as const) {
    assert.ok(save.unlockedLiveries[id].includes("ace"));
    assert.equal(equipLivery(save, id, "ace"), false, "livery awards never grant ownership");
  }
  for (const [id, cost] of [["hopper", 1100], ["cargo", 1300], ["lunar", 1600]] as const) {
    const fresh = defaultSave();
    fresh.coins = cost - 1;
    assert.equal(unlockVehicle(fresh, id), false);
    assert.equal(fresh.coins, cost - 1);
    fresh.coins = cost * 2;
    assert.equal(unlockVehicle(fresh, id), true);
    assert.equal(unlockVehicle(fresh, id), false);
    assert.equal(fresh.coins, cost);
  }
});

test("every trial seed physically provides its required gates, bridges, tunnels and fjord winds before finish", () => {
  for (const trial of TRIALS) {
    setWorldSeed(trial.seed, CURRENT_TERRAIN_VERSION, trial.mapId);
    const maxSeg = Math.floor(trial.targetDistance / TERRAIN_SEGMENT_LENGTH);

    if (trial.objective === "gates" || trial.minGates) {
      let gates = 0;
      for (let seg = 0; seg <= maxSeg; seg++) {
        for (const prop of propsForSegment(seg)) {
          if (prop.kind === "gate" && prop.x - START_X <= trial.targetDistance - 6) gates++;
        }
      }
      const need = trial.objective === "gates" ? trial.medals.ace : trial.minGates!;
      assert.ok(gates >= need, `Trial ${trial.id} needs >= ${need} gates before ${trial.targetDistance}m, found ${gates}`);
    }

    if (trial.minBridges) {
      let bridges = 0;
      for (let seg = 0; seg <= maxSeg; seg++) {
        const b = bridgeForSegment(seg);
        if (b && b.end - START_X <= trial.targetDistance) bridges++;
      }
      assert.ok(bridges >= trial.minBridges, `Trial ${trial.id} needs >= ${trial.minBridges} bridges, found ${bridges}`);
    }

    if (trial.mapId === "cavern") {
      let hasCeiling = false;
      for (let d = 10; d < trial.targetDistance; d += 4) {
        if (Number.isFinite(ceilingAt(START_X + d))) { hasCeiling = true; break; }
      }
      assert.ok(hasCeiling, `Cavern trial ${trial.id} must include at least one tunnel ceiling`);
    }

    if (trial.mapId === "fjord") {
      let zones = 0;
      for (let seg = 0; seg <= maxSeg; seg++) {
        const z = windZoneForSegment(seg);
        if (z && z.start - START_X < trial.targetDistance) zones++;
      }
      assert.ok(zones >= 2, `Fjord trial ${trial.id} must contain wind zones, found ${zones}`);
    }
  }
});

test("trial evaluation enforces constraints, 4 medal tiers, incremental bounties and 5-medal cage unlock without polluting pure boards", () => {
  const save = defaultSave();
  const baseMetrics = {
    finished: true,
    crashed: false,
    stormLost: false,
    elapsedSec: 25,
    remainingFuel: 20,
    flips: 8,
    gates: 4,
    perfectLandings: 6,
    wheelieSec: 9,
    bridgesCrossed: 4,
  };

  // Time trial C-01: bronze 44 / silver 36 / gold 30 / ace 26
  const c01 = getTrial("C-01")!;
  assert.equal(evaluateTrial(c01, { ...baseMetrics, elapsedSec: 45 }).medal, null);
  assert.equal(evaluateTrial(c01, { ...baseMetrics, elapsedSec: 40 }).medal, "bronze");
  assert.equal(evaluateTrial(c01, { ...baseMetrics, elapsedSec: 34 }).medal, "silver");
  assert.equal(evaluateTrial(c01, { ...baseMetrics, elapsedSec: 29 }).medal, "gold");
  assert.equal(evaluateTrial(c01, { ...baseMetrics, elapsedSec: 25.5 }).medal, "ace");

  // Constraint failures override good time.
  const a02 = getTrial("A-02")!;
  assert.equal(evaluateTrial(a02, { ...baseMetrics, bridgesCrossed: 2 }).passed, false);
  assert.equal(evaluateTrial(a02, { ...baseMetrics, crashed: true }).passed, false);
  assert.equal(evaluateTrial(a02, { ...baseMetrics, elapsedSec: 32, bridgesCrossed: 3 }).medal, "ace");

  // Storm engulfment always fails S-04.
  const s04 = getTrial("S-04")!;
  assert.equal(evaluateTrial(s04, { ...baseMetrics, stormLost: true }).passed, false);

  // Incremental one-time bounty: bronze -> gold -> gold (0) -> ace.
  const first = settleTrialResult(save, "C-01", "bronze");
  assert.equal(first.improved, true);
  assert.equal(first.bounty, MEDAL_META.bronze.cumulativeBounty);
  const upgrade = settleTrialResult(save, "C-01", "gold");
  assert.equal(upgrade.improved, true);
  assert.equal(upgrade.bounty, MEDAL_META.gold.cumulativeBounty - MEDAL_META.bronze.cumulativeBounty);
  const repeat = settleTrialResult(save, "C-01", "silver");
  assert.equal(repeat.improved, false);
  assert.equal(repeat.bounty, 0);
  const aceUp = settleTrialResult(save, "C-01", "ace");
  assert.equal(aceUp.bounty, MEDAL_META.ace.cumulativeBounty - MEDAL_META.gold.cumulativeBounty);

  // Earn 5 medals total: unlocks Class B (at 3), Rescue liveries (at 4), and Roll Cage free (at 5).
  assert.equal(isTierUnlocked(save, "B"), false);
  assert.equal(partCost(save, "cage"), 500);
  settleTrialResult(save, "C-02", "bronze");
  settleTrialResult(save, "C-03", "bronze");
  assert.equal(isTierUnlocked(save, "B"), true);
  settleTrialResult(save, "C-04", "bronze");
  assert.ok(save.unlockedLiveries.rally.includes("rescue"));
  assert.equal(partCost(save, "cage"), 500);
  settleTrialResult(save, "C-05", "bronze");
  assert.equal(countTrialMedals(save.trialMedals), 5);
  assert.equal(partCost(save, "cage"), 0);
  assert.equal(equipPart(save, "rally", "cage"), true);
  assert.equal(save.coins, 0);

  // Pure record isolation: none of the standard/daily/sprint fields were touched.
  assert.equal(save.best, 0);
  assert.deepEqual(save.mapBests, {});
  assert.deepEqual(save.mapGhosts, {});
  assert.equal(save.dailyBest, 0);
  assert.equal(save.sprintBestMs, 0);
  assert.deepEqual(save.mapSprintBests, {});
  assert.equal(save.sprintFinishes, 0);
});

test("fuel trials C-02 and S-01 are physically passable up to Ace under eco-coasting with live VehiclePhysics", () => {
  for (const id of ["C-02", "S-01"] as const) {
    const trial = getTrial(id)!;
    setWorldSeed(trial.seed, CURRENT_TERRAIN_VERSION, trial.mapId);
    const rig = new VehiclePhysics(VEHICLES[trial.vehicleId]);
    rig.reset();
    const stats = deriveBuildStats(trial.upgrades, trial.parts);
    const mut = createMutators(trial.mutators);
    const props = newPropState();
    let fuel = mut.startingFuel!;
    let t = 0;
    let air = 0;
    let combo = 0;
    let crashed = false;
    while (t < 80 && rig.car.x - START_X < trial.targetDistance && fuel > 0) {
      const prev = { x: rig.car.x, y: rig.car.y };
      const grounded = rig.car.contactCount > 0;
      const slope = slopeAt(rig.car.x);
      const err = pitchError(rig.car.angle, Math.atan(slope));
      let gasHeld = false;
      let brakeHeld = false;
      if (grounded) {
        gasHeld = slope <= 0 || rig.car.vx < 13.5;
      } else if (err > 0.09 || rig.car.omega > 0.7) {
        gasHeld = true;
      } else if (err < -0.09 || rig.car.omega < -0.7) {
        brakeHeld = true;
      }
      const throttle = gasHeld && !brakeHeld;
      const ev = rig.solve(
        GOAL_STEP,
        { throttle, gasHeld, brake: brakeHeld && !gasHeld, brakeHeld, canDrive: fuel > 0 },
        stats,
        { nitro: false, runTime: t, bridges: props.bridges, mutators: mut },
      );
      if (!ev.grounded) air += GOAL_STEP;
      else if (air >= 0.45) {
        const s = slopeAt(rig.car.x);
        if (Math.abs(pitchError(rig.car.angle, Math.atan(s))) < perfectAngleFor(trial.vehicleId, mut)) {
          combo = Math.min(5, combo + 1);
          fuel = fuelAfterLanding(fuel, stats.fuelCapacity, combo, mut);
          if (fuel > 0) {
            const imp = perfectImpulseFor(trial.vehicleId, mut) / Math.hypot(1, s);
            rig.car.vx += imp;
            rig.car.vy += imp * s;
          }
        } else combo = 0;
        air = 0;
      } else air = 0;
      stepTrackProps(props, rig.car, rig.vehicle, prev, t, GOAL_STEP, () => {}, mut);
      if (ev.crashed) { crashed = true; break; }
      const burn = fuelBurnRate({ throttle, wheelieAssist: ev.wheelieAssist }, stats.fuelEfficiency, mut);
      fuel = Math.max(0, fuel - GOAL_STEP * burn);
      t += GOAL_STEP;
    }
    assert.equal(crashed, false, `${id} should finish cleanly`);
    assert.ok(rig.car.x - START_X >= trial.targetDistance, `${id} reached ${rig.car.x - START_X}m < ${trial.targetDistance}m`);
    const evaluation = evaluateTrial(trial, {
      finished: true,
      crashed: false,
      stormLost: false,
      elapsedSec: t,
      remainingFuel: fuel,
      flips: 0,
      gates: 0,
      perfectLandings: 0,
      wheelieSec: 0,
      bridgesCrossed: 0,
    });
    assert.equal(evaluation.medal, "ace", `${id} eco-coasting left ${fuel.toFixed(2)} fuel (Ace >= ${trial.medals.ace})`);
  }
});
