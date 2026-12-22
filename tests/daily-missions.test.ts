import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_TERRAIN_VERSION,
  DAILY_FIRST_BOUNTY,
  DAILY_RECORD_BOUNTY,
  VEHICLE_ORDER,
} from "../src/constants.ts";
import {
  DAILY_ROSTER_ERAS,
  dailyMapFor,
  dailyRosterForDate,
  dailySeedFor,
  sprintSeedFor,
  dailyTerrainVersionFor,
  dailyVehicleFor,
  fairUpgrades,
  refreshDaily,
  settleDaily,
  utcDateKey,
  type DailyRosterEra,
} from "../src/daily.ts";
import { MAP_ORDER } from "../src/physics/maps.ts";
import {
  MISSION_TEMPLATES,
  MissionTracker,
  missionDetail,
  missionTitle,
  rollMissions,
  settleCompletedMissions,
} from "../src/missions.ts";
import { defaultSave } from "../src/storage.ts";

test("utcDateKey formats UTC midnight boundaries cleanly", () => {
  const before = new Date("2026-11-15T23:59:59.999Z");
  const after = new Date("2026-11-16T00:00:00.000Z");
  assert.equal(utcDateKey(before), "2026-11-15");
  assert.equal(utcDateKey(after), "2026-11-16");
});

test("dailySeedFor and dailyVehicleFor are deterministic and non-zero", () => {
  const s1 = dailySeedFor("2026-11-15");
  const s2 = dailySeedFor("2026-11-15");
  const s3 = dailySeedFor("2026-11-16");
  assert.equal(s1, s2);
  assert.notEqual(s1, 0);
  assert.notEqual(s1, s3);
  assert.ok(VEHICLE_ORDER.includes(dailyVehicleFor(s1, "2026-11-15")));
  assert.deepEqual(fairUpgrades(), {
    engine: 5,
    suspension: 5,
    tires: 5,
    fuel: 5,
  });
});

test("refreshDaily resets only daily state and keeps career progress", () => {
  const save = defaultSave();
  save.best = 980;
  save.coins = 420;
  save.dailyDate = "2026-11-15";
  save.dailyBest = 540;
  save.dailyFirstClaimed = true;

  assert.equal(refreshDaily(save, "2026-11-15"), false);
  assert.equal(save.dailyBest, 540);

  assert.equal(refreshDaily(save, "2026-11-16"), true);
  assert.equal(save.dailyDate, "2026-11-16");
  assert.equal(save.dailyBest, 0);
  assert.equal(save.dailyFirstClaimed, false);
  assert.equal(save.dailyGhost, null);
  assert.equal(save.best, 980);
  assert.equal(save.coins, 420);
});

test("settleDaily awards first completion, record bonus, and supports pre-rollover cross-midnight finish", () => {
  const save = defaultSave();
  save.dailyDate = "2026-11-15";

  // Under thresholds: sets dailyBest, zero bounty
  const r1 = settleDaily(save, "2026-11-15", 120);
  assert.equal(r1.dailyRecord, true);
  assert.equal(r1.firstClaim, false);
  assert.equal(r1.bounty, 0);
  assert.equal(save.dailyBest, 120);

  // Beats previous best and passes 200m + first >150m claim: earns both bounties
  const r2 = settleDaily(save, "2026-11-15", 240);
  assert.equal(r2.dailyRecord, true);
  assert.equal(r2.firstClaim, true);
  assert.equal(r2.bounty, DAILY_FIRST_BOUNTY + DAILY_RECORD_BOUNTY);
  assert.equal(save.dailyBest, 240);

  // Slower run: no record, no duplicate first claim
  const r3 = settleDaily(save, "2026-11-15", 190);
  assert.equal(r3.dailyRecord, false);
  assert.equal(r3.firstClaim, false);
  assert.equal(r3.bounty, 0);
  assert.equal(save.dailyBest, 240);

  // Rollover clears daily fields on transition to next UTC day
  assert.equal(refreshDaily(save, "2026-11-16"), true);
  assert.equal(save.dailyBest, 0);
  assert.equal(save.dailyFirstClaimed, false);
});

test("daily payout uses the launch board and refuses to credit a different date", () => {
  const save = defaultSave();
  const launchDate = "2026-11-22";
  const nextDate = "2026-11-23";
  assert.equal(dailyTerrainVersionFor(launchDate), CURRENT_TERRAIN_VERSION);
  assert.equal(dailyTerrainVersionFor(nextDate), CURRENT_TERRAIN_VERSION);
  assert.equal(dailyTerrainVersionFor("2026-12-18"), CURRENT_TERRAIN_VERSION);
  refreshDaily(save, launchDate);
  save.dailyBest = 200;
  save.dailyFirstClaimed = true;

  const settlement = settleDaily(save, launchDate, 240);
  assert.deepEqual(settlement, { dailyRecord: true, firstClaim: false, bounty: DAILY_RECORD_BOUNTY });
  assert.equal(save.dailyBest, 240);

  refreshDaily(save, nextDate);
  const nextBoard = { ...save };
  assert.deepEqual(settleDaily(save, launchDate, 360), { dailyRecord: false, firstClaim: false, bounty: 0 });
  assert.deepEqual(save, nextBoard);
});

test("missions roll without duplicate kinds and scale tier every 5 completions", () => {
  let seed = 1;
  const detRng = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const tier0 = rollMissions(0, [], detRng, 3);
  const kinds = new Set(tier0.map((m) => m.kind));
  assert.equal(tier0.length, 3);
  assert.equal(kinds.size, 3);

  const tier2 = rollMissions(10, [], detRng, 3);
  for (const m of tier2) {
    assert.ok(m.reward >= 45);
  }
});

test("MissionTracker updates progress and settleCompletedMissions rotates completed contracts", () => {
  const initial = rollMissions(0, [], () => 0, 3);
  const tracker = new MissionTracker(initial);

  const newlyDone = tracker.update({
    distance: initial[0]!.target + 10,
    flips: 10,
    perfect: 10,
    coins: 0,
    wheelie: 1.24,
    stage: 100,
  });
  assert.ok(newlyDone.length >= 1);
  assert.equal(newlyDone[0]!.done, true);

  const beforeIds = initial.map((m) => m.id);
  const doneKinds = new Set(initial.filter((m) => m.done).map((m) => m.kind));
  const nextCount = settleCompletedMissions(tracker, 0, () => 0);
  assert.equal(nextCount, newlyDone.length);
  const afterKinds = new Set(tracker.missions.map((m) => m.kind));
  assert.equal(afterKinds.size, 3);
  for (const m of tracker.missions) {
    assert.equal(m.done, false);
    assert.equal(m.progress, 0);
    assert.equal(
      doneKinds.has(m.kind),
      false,
      `completed contract kind ${m.kind} must not immediately re-roll`,
    );
  }
  assert.notDeepEqual(
    tracker.missions.map((m) => m.id),
    beforeIds,
  );
});

test("all six mission templates scale targets and rewards across three tiers", () => {
  for (const template of Object.values(MISSION_TEMPLATES)) {
    assert.equal(template.targets.length, 3);
    assert.equal(template.rewards.length, 3);
    for (let i = 1; i < 3; i++) {
      assert.ok(template.targets[i]! > template.targets[i - 1]!);
      assert.ok(template.rewards[i]! > template.rewards[i - 1]!);
    }
  }
  const summitStage = {
    id: "stage-1500",
    kind: "stage" as const,
    target: 1500,
    reward: MISSION_TEMPLATES.stage.rewards[2]!,
    progress: 0,
    done: false,
  };
  assert.equal(missionTitle(summitStage), "驶入第 4 赛段");
  assert.match(missionDetail(summitStage), /1500m/);
});

test("v6.0 daily and sprint seeds keep their exact six-map rotation and direct vehicle draw", () => {
  const rotation = Array.from({ length: 11 }, (_, i) => dailyMapFor(i + 1, "2026-12-20"));
  assert.deepEqual(rotation.slice().sort(), ["alpine", "alpine", "canyon", "canyon", "cavern", "cavern", "glacier", "glacier", "medley", "summit", "summit"]);
  for (const seedFor of [dailySeedFor, sprintSeedFor]) {
    const seen = new Set();
    for (let day = 1; day <= 180; day++) {
      const date = utcDateKey(new Date(Date.UTC(2026, 0, day)));
      const seed = seedFor(date);
      const id = dailyMapFor(seed, date);
      assert.equal(id, rotation[(seed - 1) % 11]);
      assert.equal(dailyVehicleFor(seed, date), ["rally", "moto", "truck"][seed % 3]);
      seen.add(id);
    }
    assert.equal(seen.size, 6);
  }
});

test("v6.1 and v6.3 give every vehicle every course, with half weight for medley", () => {
  const oldMaps = ["alpine", "glacier", "canyon", "summit", "medley", "cavern", "fjord", "trestle"];
  const oldVehicles = ["rally", "moto", "truck", "glider", "crawler"];
  for (const [date, maps, vehicles, slots] of [
    ["2026-12-21", oldMaps, oldVehicles, 15],
    ["2026-12-22", [...oldMaps, "volcano", "lunar"], [...oldVehicles, "hopper", "cargo", "lunar"], 19],
  ] as const) {
    const era = dailyRosterForDate(date);
    assert.deepEqual(era, { effectiveFrom: date, maps, vehicles });
    const weights = new Map<string, number>();
    for (let seed = 1; seed <= slots * vehicles.length; seed++) {
      const map = dailyMapFor(seed, date);
      const vehicle = dailyVehicleFor(seed, date);
      assert.equal(vehicle, vehicles[Math.floor(seed / slots) % vehicles.length]);
      const key = `${map}/${vehicle}`;
      weights.set(key, (weights.get(key) ?? 0) + 1);
    }
    for (const map of maps) {
      for (const vehicle of vehicles) {
        assert.equal(weights.get(`${map}/${vehicle}`), map === "medley" ? 1 : 2);
      }
    }
    // A client from this era continued to use its last draw on subsequent days.
    const shipped = DAILY_ROSTER_ERAS.filter(item => item.effectiveFrom <= date);
    for (const seedFor of [dailySeedFor, sprintSeedFor]) {
      const seen = new Set<string>();
      for (let day = 0; day < 730; day++) {
        const key = utcDateKey(new Date(Date.parse(date) + day * 86400000));
        const seed = seedFor(key);
        seen.add(`${dailyMapFor(seed, key, shipped)}/${dailyVehicleFor(seed, key, shipped)}`);
      }
      assert.deepEqual(seen, new Set(weights.keys()));
    }
  }
});

test("dated daily roster eras freeze historical courses and vehicles across future expansions", () => {
  assert.deepEqual(DAILY_ROSTER_ERAS[0], {
    effectiveFrom: "0000-01-01",
    maps: ["alpine", "glacier", "canyon", "summit", "medley", "cavern"],
    vehicles: ["rally", "moto", "truck"],
  });
  for (let i = 1; i < DAILY_ROSTER_ERAS.length; i++) {
    assert.ok(DAILY_ROSTER_ERAS[i]!.effectiveFrom > DAILY_ROSTER_ERAS[i - 1]!.effectiveFrom);
  }
  const latest = DAILY_ROSTER_ERAS[DAILY_ROSTER_ERAS.length - 1]!;
  assert.deepEqual([...latest.maps], [...MAP_ORDER]);
  assert.deepEqual([...latest.vehicles], [...VEHICLE_ORDER]);

  const expanded: readonly DailyRosterEra[] = [
    ...DAILY_ROSTER_ERAS,
    {
      effectiveFrom: "2099-01-01",
      maps: ["alpine", "glacier", "canyon"],
      vehicles: ["rally", "moto"],
    },
  ];
  const oldDate = "2026-12-20";
  const newDate = "2099-01-01";
  const future = expanded.at(-1)!;
  const oldSeed = dailySeedFor(oldDate);
  const newSeed = dailySeedFor(newDate);
  assert.equal(dailyRosterForDate(oldDate, expanded), DAILY_ROSTER_ERAS[0]);
  assert.equal(dailyRosterForDate(newDate, expanded), future);
  assert.equal(dailyRosterForDate(undefined, expanded), future);
  assert.equal(dailyMapFor(oldSeed, oldDate, expanded), dailyMapFor(oldSeed, oldDate));
  assert.equal(dailyVehicleFor(oldSeed, oldDate, expanded), dailyVehicleFor(oldSeed, oldDate));
  assert.ok(future.maps.includes(dailyMapFor(newSeed, newDate, expanded)));
  assert.ok(future.vehicles.includes(dailyVehicleFor(newSeed, newDate, expanded)));
});
