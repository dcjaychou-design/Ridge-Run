import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_TERRAIN_VERSION,
  MAX_RIVAL_GHOSTS,
  SPRINT_DAILY_BOUNTY,
  SPRINT_DISTANCE,
  SPRINT_RECORD_BOUNTY,
  START_X,
} from "../src/constants.ts";
import {
  dailyMapFor,
  dailySeedFor,
  dailyVehicleFor,
  refreshDaily,
  settleSprint,
  sprintSeedFor,
} from "../src/daily.ts";
import {
  buildChallengeHash,
  challengesFromHash,
  evaluatePackRanking,
  extractAllChallengeCodes,
  mergeRivalsIntoPack,
} from "../src/ghost/GhostPack.ts";
import {
  GhostRecorder,
  decodeChallengeCode,
  encodeChallengeCode,
  encodeTargetChallengeCode,
} from "../src/ghost/GhostSystem.ts";
import { defaultSave } from "../src/storage.ts";
import type { VehicleId } from "../src/types.ts";
import { formatRaceTime } from "../src/utils.ts";

function recordStandardRun(distance: number, vehicleId: VehicleId = "rally") {
  const recorder = new GhostRecorder();
  recorder.reset({
    mode: "standard",
    mapId: "alpine",
    seed: 0,
    terrainVersion: CURRENT_TERRAIN_VERSION,
    vehicleId,
  });
  let x = START_X;
  const steps = Math.max(4, Math.ceil(distance / 8));
  for (let i = 0; i < steps; i++) {
    x = START_X + (distance * (i + 1)) / steps;
    recorder.tick(0.3, x, -0.5, 0.02);
  }
  return recorder.finish(distance, START_X + distance, -0.5, 0.02)!;
}

function recordSprintRun(dateKey: string, durationSeconds: number) {
  const seed = sprintSeedFor(dateKey);
  const vehicleId = dailyVehicleFor(seed, dateKey);
  const recorder = new GhostRecorder();
  recorder.reset({
    mode: "sprint",
    mapId: dailyMapFor(seed, dateKey),
    seed,
    dateKey,
    terrainVersion: CURRENT_TERRAIN_VERSION,
    vehicleId,
  });
  const steps = Math.max(10, Math.round(durationSeconds / 0.15));
  const dt = durationSeconds / steps;
  for (let i = 0; i < steps; i++) {
    const x = START_X + (SPRINT_DISTANCE * (i + 1)) / steps;
    recorder.tick(dt, x, -0.4, 0.01);
  }
  const rec = recorder.finish(SPRINT_DISTANCE, START_X + SPRINT_DISTANCE, -0.4, 0.01)!;
  rec.duration = Math.round(durationSeconds * 1000) / 1000;
  return rec;
}

test("800m sprint seed, settlement, formatting, and UTC rollover stay deterministic and fair", () => {
  const dateKey = "2026-12-18";
  const dailySeed = dailySeedFor(dateKey);
  const sprintSeed = sprintSeedFor(dateKey);
  assert.notEqual(sprintSeed, 0);
  assert.notEqual(sprintSeed, dailySeed, "daily sprint should generate a distinct ridge from endless daily");
  assert.equal(formatRaceTime(0), "00:00.00");
  assert.equal(formatRaceTime(42380), "00:42.38");
  assert.equal(formatRaceTime(68050), "01:08.05");

  const save = defaultSave();
  assert.equal(refreshDaily(save, dateKey), true);
  assert.equal(save.sprintDate, dateKey);
  assert.equal(save.sprintBestMs, 0);

  for (const invalid of [0, -1, 3_600_001, NaN]) {
    assert.equal(settleSprint(save, dateKey, invalid).sprintRecord, false);
  }
  assert.deepEqual(save.mapSprintBests, {});
  // First sprint finish pays first-completion bounty and records time
  const first = settleSprint(save, dateKey, 45200);
  assert.equal(first.sprintRecord, true);
  assert.equal(first.firstClaim, true);
  assert.equal(first.bounty, SPRINT_DAILY_BOUNTY);
  assert.equal(save.sprintBestMs, 45200);

  // Slower finish pays nothing and does not overwrite faster time
  const slower = settleSprint(save, dateKey, 47100);
  assert.equal(slower.sprintRecord, false);
  assert.equal(slower.bounty, 0);
  assert.equal(save.sprintBestMs, 45200);

  // Faster finish beats record and pays record bounty
  const faster = settleSprint(save, dateKey, 41950);
  assert.equal(faster.sprintRecord, true);
  assert.equal(faster.firstClaim, false);
  assert.equal(faster.bounty, SPRINT_RECORD_BOUNTY);
  assert.equal(save.sprintBestMs, 41950);

  // Wrong date board is refused
  const wrongDay = settleSprint(save, "2026-12-17", 30000);
  assert.equal(wrongDay.sprintRecord, false);
  assert.equal(save.sprintBestMs, 41950);

  // Next UTC day resets sprint board cleanly while keeping career coins
  save.coins = 500;
  assert.equal(refreshDaily(save, "2026-12-19"), true);
  assert.equal(save.sprintDate, "2026-12-19");
  assert.equal(save.sprintBestMs, 0);
  assert.equal(save.sprintFirstClaimed, false);
  assert.equal(save.coins, 500);
  assert.deepEqual(save.mapSprintBests, { [dailyMapFor(sprintSeed, dateKey)]: 41950 });
  assert.deepEqual(save.mapBests, {});
});

test("sprint ghosts round-trip in RR2. binary wire v5 and RRQ.t. QR target codes", () => {
  const dateKey = "2026-12-18";
  const sprintGhost = recordSprintRun(dateKey, 43.25);
  const fullCode = encodeChallengeCode(sprintGhost);
  assert.ok(fullCode.startsWith("RR2."));

  const decoded = decodeChallengeCode(fullCode);
  assert.ok(decoded);
  assert.equal(decoded.mode, "sprint");
  assert.equal(decoded.dateKey, dateKey);
  assert.equal(decoded.seed, sprintSeedFor(dateKey));
  assert.equal(decoded.distance, SPRINT_DISTANCE);
  assert.equal(decoded.duration, 43.25);

  const qrCode = encodeTargetChallengeCode({
    mode: "sprint",
    vehicleId: sprintGhost.vehicleId,
    mapId: sprintGhost.mapId,
    distance: SPRINT_DISTANCE,
    dateKey,
    duration: 43.25,
  });
  assert.equal(qrCode, "RRQ.t.alpine.2026-12-18.43250");
  const qrDecoded = decodeChallengeCode(qrCode);
  assert.ok(qrDecoded);
  assert.equal(qrDecoded.mode, "sprint");
  assert.equal(qrDecoded.distance, SPRINT_DISTANCE);
  assert.equal(qrDecoded.duration, 43.25);
  assert.equal(qrDecoded.targetOnly, true);
});

test("sprint packs use frozen roster boundaries and the full expanded fleet on later dates", () => {
  for (const [date, map, vehicle] of [
    ["2026-12-21", "trestle", "rally"], ["2026-12-22", "alpine", "rally"],
    ["2027-01-05", "fjord", "glider"], ["2027-01-07", "trestle", "crawler"],
    ["2026-12-28", "volcano", "hopper"], ["2027-06-02", "volcano", "cargo"],
    ["2027-06-12", "lunar", "lunar"],
  ] as const) {
    const ghost = recordSprintRun(date, 43.25);
    const target = decodeChallengeCode(`RRQ.t.${map}.${date}.44000`);
    assert.ok(target);
    const pack = challengesFromHash(buildChallengeHash([ghost, target]));
    assert.equal(pack.length, 2);
    for (const record of pack) {
      assert.equal(record.mapId, map);
      assert.equal(record.vehicleId, vehicle);
    }
    const save = defaultSave();
    refreshDaily(save, date);
    settleSprint(save, date, 43250);
    assert.deepEqual(save.mapSprintBests, { [map]: 43250 });
  }
});

test("multi-ghost pack supports up to 4 compatible rivals, pack URL round-trip, and ranking", () => {
  const r1 = recordStandardRun(420, "rally");
  const r2 = recordStandardRun(680, "moto");
  const r3 = recordStandardRun(510, "truck");
  const r4 = recordStandardRun(920, "glider");
  const r5 = recordStandardRun(1100, "crawler");
  const mismatchedDaily = recordSprintRun("2026-12-18", 44.5);

  const foreign = { ...r1, mapId: "medley" as const };
  assert.equal(mergeRivalsIntoPack([r1], [foreign]).mismatched, 1);
  assert.equal(challengesFromHash(buildChallengeHash([r1, foreign])).length, 1);
  assert.equal(mergeRivalsIntoPack([r1], [decodeChallengeCode("RRQ.s.canyon.moto.500")!]).mismatched, 1);
  const merged = mergeRivalsIntoPack([], [r1, r2, r2, mismatchedDaily, r3, r4, r5]);
  assert.equal(merged.pack.length, MAX_RIVAL_GHOSTS);
  assert.equal(merged.added, 4);
  assert.equal(merged.duplicates, 1);
  assert.equal(merged.mismatched, 1);
  assert.equal(merged.droppedFull, 1);

  const hash = buildChallengeHash(merged.pack);
  assert.ok(hash.startsWith("#challenge=RR2.") && hash.includes("&r=RR2."));
  const parsed = challengesFromHash(hash);
  assert.equal(parsed.length, 4);
  assert.deepEqual(
    parsed.map((r) => r.distance),
    [420, 680, 510, 920],
  );

  // Extract multi-line pasted codes mixing RR2. and RRQ.
  const mixedText = `${encodeChallengeCode(r1)}\nRRQ.s.alpine.truck.777`;
  assert.equal(extractAllChallengeCodes(mixedText).length, 2);

  // Endless pack ranking: 700m beats 420, 510, 680 (3/4 rivals) -> Rank 2 / 5
  const midStanding = evaluatePackRanking(
    { mode: "standard", distance: 700, finished: false, finishMs: 0 },
    parsed,
  );
  assert.equal(midStanding.rank, 2);
  assert.equal(midStanding.total, 5);
  assert.equal(midStanding.beatenCount, 3);
  assert.equal(midStanding.beatAll, false);
  assert.equal(midStanding.leaderDistance, 920);

  // 950m sweeps the whole pack -> Rank 1 / 5
  const sweepStanding = evaluatePackRanking(
    { mode: "standard", distance: 950, finished: false, finishMs: 0 },
    parsed,
  );
  assert.equal(sweepStanding.rank, 1);
  assert.equal(sweepStanding.beatAll, true);

  // Sprint pack ranking: lower time wins; DNF ranks behind all finishers
  const s1 = recordSprintRun("2026-12-18", 45.0);
  const s2 = recordSprintRun("2026-12-18", 41.2);
  const sprintWin = evaluatePackRanking(
    { mode: "sprint", distance: 800, finished: true, finishMs: 40500 },
    [s1, s2],
  );
  assert.equal(sprintWin.rank, 1);
  assert.equal(sprintWin.beatAll, true);
  assert.equal(sprintWin.leaderMs, 41200);

  const sprintDnf = evaluatePackRanking(
    { mode: "sprint", distance: 640, finished: false, finishMs: 0 },
    [s1, s2],
  );
  assert.equal(sprintDnf.rank, 3);
  assert.equal(sprintDnf.beatAll, false);
});
