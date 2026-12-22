import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_TERRAIN_VERSION, GHOST_SAMPLE_INTERVAL, LUNAR_GRAVITY_SCALE, MAX_GHOST_DISTANCE,
  MAX_SPRINT_MS, SPRINT_DISTANCE, START_X, VEHICLE_ORDER,
} from "../src/constants.ts";
import { MAP_ORDER } from "../src/physics/maps.ts";
import { clampMutators, DEFAULT_MUTATORS, MUTATOR_BOUNDS } from "../src/physics/mutators.ts";
import { getLiveTuning } from "../src/physics/tuning.ts";
import { buildChallengeHash, challengesFromHash, evaluatePackRanking, mergeRivalsIntoPack } from "../src/ghost/GhostPack.ts";
import {
  decodeChallengeCode, encodeChallengeCode, encodeTargetChallengeCode, GhostPlayback, GhostRecorder, sanitizeGhostRecord,
} from "../src/ghost/GhostSystem.ts";
import { isWorkshopConfig, isWorkshopMask, workshopLabels, workshopMutators, WORKSHOP_MODIFIERS } from "../src/workshop.ts";
import type { GhostRecord } from "../src/types.ts";

const workshop = {
  mode: "workshop", mapId: "alpine", vehicleId: "rally", seed: 0xffffffff,
  mutatorMask: 0x381, workshopSprint: false,
} as const;

function race(sprint: boolean): GhostRecord {
  const recorder = new GhostRecorder();
  const meta = { ...workshop, workshopSprint: sprint };
  recorder.reset(meta);
  meta.workshopSprint = !sprint; // editing a draft cannot mutate a live recording
  recorder.tick(0, START_X, -1, 0);
  for (let i = 1; i <= 400; i++) recorder.tick(GHOST_SAMPLE_INTERVAL, START_X + i * 2, -1, 0);
  return recorder.finish(SPRINT_DISTANCE, START_X + SPRINT_DISTANCE, -1, 0)!;
}

/** Recompute the check word to ensure malformed headers fail semantic checks. */
function changeHeader(code: string, alter: (bytes: Buffer) => void): string {
  const bytes = Buffer.from(code.slice(4), "base64url");
  alter(bytes);
  let checksum = 0x811c9dc5;
  for (const byte of bytes.subarray(0, -2)) checksum = Math.imul(checksum ^ byte, 0x01000193);
  bytes.writeUInt16LE(checksum & 0xffff, bytes.length - 2);
  return `RR2.${bytes.toString("base64url")}`;
}

test("workshop has exactly 386 legal configurations of ten permanent flags, independent of live tuning", () => {
  const tuning = { ...getLiveTuning() };
  assert.ok(Object.isFrozen(WORKSHOP_MODIFIERS));
  assert.deepEqual(WORKSHOP_MODIFIERS.map(m => m.mask), [1, 2, 4, 8, 16, 32, 64, 128, 256, 512]);
  assert.ok(WORKSHOP_MODIFIERS.every(entry => Object.isFrozen(entry) && Object.isFrozen(entry.patch)));
  assert.deepEqual(workshopMutators(0), DEFAULT_MUTATORS);
  let count = 0;
  for (let mask = 0; mask < 1024; mask++) {
    const valid = mask.toString(2).replaceAll("0", "").length <= 4;
    assert.equal(isWorkshopMask(mask), valid);
    if (!valid) continue;
    count++;
    const rules = workshopMutators(mask);
    assert.deepEqual(clampMutators(rules), rules);
    assert.equal(workshopLabels(mask).length, mask.toString(2).replaceAll("0", "").length);
    const target = encodeTargetChallengeCode({ ...workshop, mutatorMask: mask, distance: 1 });
    assert.equal(decodeChallengeCode(target)?.mutatorMask, mask);
  }
  assert.equal(count, 386);
  assert.equal(workshopMutators(1).gravityMult, LUNAR_GRAVITY_SCALE);
  assert.equal(workshopMutators(2).giantSlopes, true);
  assert.equal(workshopMutators(4).infiniteNitro, true);
  const drop = workshopMutators(8 | 512);
  assert.ok(drop.oneDropFuel && drop.disableFuelSpawns && drop.doubleFuel);
  assert.equal(drop.startingFuel, 1);
  assert.equal(drop.perfectFuelMinCombo, 1);
  assert.equal(drop.fuelBurnMult, 0.04);
  assert.ok(drop.topSpeedMult > 1);
  assert.equal(workshopMutators(16).allIce, true);
  assert.equal(workshopMutators(32).airTorqueMult, MUTATOR_BOUNDS.airTorqueMult[1]);
  assert.equal(workshopMutators(64).headwind, true);
  assert.equal(workshopMutators(128).polarNight, true);
  assert.ok(workshopMutators(256).disableRescue && workshopMutators(256).disableCage);
  assert.deepEqual(getLiveTuning(), tuning);
  const regular = clampMutators({ startingFuel: 1, gravityMult: 0, fuelBurnMult: 0 });
  assert.equal(regular.startingFuel, 5);
  assert.equal(regular.gravityMult, MUTATOR_BOUNDS.gravityMult[0]);
  assert.equal(regular.fuelBurnMult, MUTATOR_BOUNDS.fuelBurnMult[0]);
});

test("workshop config and both encoders reject malformed seeds, flags, rule types and sprint DNFs", () => {
  const run = race(true);
  assert.ok(isWorkshopConfig(run));
  for (const seed of [0, -1, 1.5, 0x100000000, NaN, Infinity, "1", null, undefined]) {
    assert.equal(isWorkshopConfig({ ...run, seed }), false);
  }
  for (const patch of [
    { seed: 0 }, { seed: -1 }, { seed: 0x100000000 }, { seed: 1.1 }, { workshopSprint: 1 },
    { workshopSprint: undefined }, { mutatorMask: undefined }, { mapId: "constructor" }, { vehicleId: "bogus" },
    { distance: 799 }, { distance: 801 }, { duration: undefined }, { duration: 0 }, { duration: NaN },
    { duration: (MAX_SPRINT_MS + 1) / 1000 },
    ...[-1, 1.2, 31, 1023, 1024, 0x100000000, NaN, "1", null].map(mutatorMask => ({ mutatorMask })),
  ]) {
    const invalid = { ...run, ...patch } as GhostRecord;
    assert.equal(encodeChallengeCode(invalid), "", JSON.stringify(patch));
    assert.equal(encodeTargetChallengeCode(invalid), "", JSON.stringify(patch));
  }
  assert.throws(() => workshopMutators(31), RangeError);
  assert.equal(encodeChallengeCode({ ...run, frames: [] }), "");
  assert.equal(encodeChallengeCode({ ...run, targetOnly: true }), "");
});

test("RR2 v5 and short RRQ.w preserve both scores at 800m for every map and vehicle, including locked loans", () => {
  for (const sprint of [false, true]) {
    const run = race(sprint);
    for (const [mapIndex, mapId] of MAP_ORDER.entries()) {
      for (const [vehicleIndex, vehicleId] of VEHICLE_ORDER.entries()) {
        const spec = { ...run, mapId, vehicleId };
        const full = encodeChallengeCode(spec);
        const bytes = Buffer.from(full.slice(4), "base64url");
        assert.equal(bytes[0], 5);
        assert.equal(bytes[1], 4);
        assert.equal(bytes[6], vehicleIndex);
        assert.equal(bytes[20], mapIndex);
        assert.equal(bytes.readUInt16LE(21), workshop.mutatorMask);
        assert.equal(bytes[23], Number(sprint));
        assert.ok(bytes.subarray(24, 33).every(n => n === 0));
        const target = encodeTargetChallengeCode(spec);
        assert.ok(target.length <= 38);
        assert.equal(target, `RRQ.w.${mapIndex.toString(36)}.${vehicleIndex.toString(36)}.1z141z3.ox.${sprint ? "t1aao" : "dm8"}`);
        for (const token of [full, target]) {
          const record = decodeChallengeCode(`https://example.test/#challenge=${encodeURIComponent(token)}`);
          assert.ok(record);
          assert.equal(record.mode, "workshop");
          assert.equal(record.mapId, mapId);
          assert.equal(record.vehicleId, vehicleId);
          assert.equal(record.workshopSprint, sprint);
          assert.equal(record.seed, workshop.seed);
          assert.equal(record.terrainVersion, CURRENT_TERRAIN_VERSION);
          assert.equal(record.mutatorMask, workshop.mutatorMask);
          assert.equal(record.distance, SPRINT_DISTANCE);
          assert.equal(record.duration, sprint || token === full ? 60 : undefined);
          assert.equal(Boolean(record.targetOnly), token === target);
          assert.equal(new GhostPlayback(record).ready, token === full);
          assert.equal(encodeChallengeCode(record), token);
          assert.equal(sanitizeGhostRecord(record), null);
        }
      }
    }
  }
});

test("wire v5 rejects invalid masks, reserved bytes, unknown modes, forged finish distances and checksum errors", () => {
  const run = race(true);
  const full = encodeChallengeCode(run);
  for (const change of [
    (bytes: Buffer) => bytes.writeUInt16LE(0x400, 21),
    (bytes: Buffer) => bytes.writeUInt16LE(0x1f, 21),
    (bytes: Buffer) => bytes.writeUInt8(2, 23),
    (bytes: Buffer) => bytes.writeUInt8(1, 32),
    (bytes: Buffer) => bytes.writeUInt8(5, 1),
    (bytes: Buffer) => bytes.writeUInt8(255, 6),
    (bytes: Buffer) => bytes.writeUInt32LE(0, 2),
    (bytes: Buffer) => bytes.writeUInt32LE(799, 9),
    (bytes: Buffer) => bytes.writeUInt32LE(0, 15),
  ]) assert.equal(decodeChallengeCode(changeHeader(full, change)), null);
  const broken = Buffer.from(full.slice(4), "base64url");
  broken[21] ^= 1;
  assert.equal(decodeChallengeCode(`RR2.${broken.toString("base64url")}`), null);
  assert.equal(decodeChallengeCode(full.slice(0, -2)), null);

  for (const mode of ["standard", "chase"] as const) {
    const normal = { ...run, mode, seed: 0, mutatorMask: 0, workshopSprint: false };
    const token = encodeChallengeCode(normal);
    assert.equal(Buffer.from(token.slice(4), "base64url")[1], mode === "chase" ? 3 : 0);
    assert.equal(decodeChallengeCode(token)?.mode, mode);
    assert.equal(encodeChallengeCode(decodeChallengeCode(token)!), token);
    assert.equal(decodeChallengeCode(changeHeader(token, b => b.writeUInt16LE(1, 21))), null);
    assert.equal(encodeChallengeCode({ ...normal, mutatorMask: 1 }), "");
    assert.equal(encodeChallengeCode({ ...normal, workshopSprint: true }), "");
    assert.equal(encodeChallengeCode({ ...normal, seed: 7 }), "");
    assert.equal(sanitizeGhostRecord({ ...normal, mutatorMask: 1 }), null);
    if (mode === "chase") assert.equal(encodeTargetChallengeCode(normal), "");
  }
});

test("RRQ.w rejects partial parses, padding, unknown map/car IDs, oversized seeds, illegal scores and missing units", () => {
  const prefix = "RRQ.w.0.0.1.0.";
  const max = MAX_GHOST_DISTANCE.toString(36);
  const maxTime = MAX_SPRINT_MS.toString(36);
  assert.equal(decodeChallengeCode(`${prefix}d${max}`)?.distance, MAX_GHOST_DISTANCE);
  assert.equal(decodeChallengeCode(`${prefix}t${maxTime}`)?.duration, MAX_SPRINT_MS / 1000);
  for (const invalid of [
    "z.0.1.0.d1", "0.z.1.0.d1", "0.0.0.0.d1", "0.0.-1.0.d1", "0.0.1z141z4.0.d1",
    "0.0.01.0.d1", "0.0.1_.0.d1", "0.0.1.v.d1", "0.0.1.sg.d1", "0.0.1.0.1",
    "0.0.1.0.d0", "0.0.1.0.t2r", "0.0.1.0.d1.x", "0.0.1.0.d-1", "0.0.1.0.t",
    "0.0.1.0.d1_", "0.0..0.d1", "0.0.1.0.d01", "0.0.1.0.z10", "0.0.1.0.d" + "1".repeat(50),
    `0.0.1.0.d${(MAX_GHOST_DISTANCE + 1).toString(36)}`, `0.0.1.0.t${(MAX_SPRINT_MS + 1).toString(36)}`,
  ]) assert.equal(decodeChallengeCode(`RRQ.w.${invalid}`), null, invalid);
});

test("workshop packs deduplicate and bind seed, route, scoring rule and modifiers while allowing alternate loan vehicles", () => {
  const run = race(true);
  const target = decodeChallengeCode(encodeTargetChallengeCode({ ...run, vehicleId: "moto", duration: 50 }))!;
  const merged = mergeRivalsIntoPack([run], [
    target, target, { ...target, seed: 3 }, { ...target, mapId: "glacier" },
    { ...target, mutatorMask: 0 }, { ...target, workshopSprint: false },
  ]);
  assert.deepEqual([merged.added, merged.mismatched, merged.duplicates], [1, 4, 1]);
  const pack = challengesFromHash(buildChallengeHash(merged.pack));
  assert.equal(pack.length, 2);
  const player = { mode: "workshop", workshopSprint: true, finished: true, distance: 800, finishMs: 50_000 } as const;
  assert.equal(evaluatePackRanking(player, pack).beatAll, false);
  assert.equal(evaluatePackRanking({ ...player, finishMs: 49_999 }, pack).beatAll, true);
  assert.equal(evaluatePackRanking({ ...player, finished: false }, pack).rank, 3);
  const endless = { ...player, workshopSprint: false, distance: 800.9, finished: false };
  assert.equal(evaluatePackRanking(endless, [race(false)]).beatAll, false);
  assert.equal(evaluatePackRanking({ ...endless, distance: 801 }, [race(false)]).beatAll, true);
});
