import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_TERRAIN_VERSION,
  GHOST_CODE_PREFIX,
  GHOST_MAX_FRAMES,
  GHOST_SAMPLE_INTERVAL,
  MAX_GHOST_DISTANCE,
  START_X,
  VEHICLE_ORDER,
} from "../src/constants.ts";
import { MAP_ORDER } from "../src/physics/maps.ts";
import { dailyMapFor, dailySeedFor, dailyVehicleFor } from "../src/daily.ts";
import {
  GhostPlayback,
  GhostRecorder,
  challengeFromHash,
  compactGhost,
  decodeGhostFrames,
  decodeChallengeCode,
  decodeTargetChallengeCode,
  encodeChallengeCode,
  encodeTargetChallengeCode,
  ghostProgress,
  ghostTerrainVersion,
  sanitizeGhostRecord,
} from "../src/ghost/GhostSystem.ts";
import type { GhostRecord, VehicleId } from "../src/types.ts";

function buildWireFixture(options: {
  wireVersion: 1 | 2 | 3 | 4 | 5;
  mapIndex?: number;
  flags?: number;
  durationMs?: number;
  terrainVersion?: number;
  mode: "standard" | "daily";
  seed: number;
  vehicleId: VehicleId;
  stride: number;
  distance: number;
  dateKey?: string;
  frames: Array<{ x: number; y: number; angle: number }>;
}): string {
  const bytes: number[] = [];
  const u8 = (v: number): void => {
    bytes.push(v & 0xff);
  };
  const u16 = (v: number): void => {
    u8(v);
    u8(v >>> 8);
  };
  const i16 = (v: number): void => {
    const c = Math.max(-32768, Math.min(32767, Math.round(v)));
    u8(c & 0xff);
    u8((c >> 8) & 0xff);
  };
  const u32 = (v: number): void => {
    const u = v >>> 0;
    u8(u);
    u8(u >>> 8);
    u8(u >>> 16);
    u8(u >>> 24);
  };
  const i32 = (v: number): void => {
    const r = Math.round(v);
    u8(r & 0xff);
    u8((r >> 8) & 0xff);
    u8((r >> 16) & 0xff);
    u8((r >> 24) & 0xff);
  };

  u8(options.wireVersion);
  u8(options.mode === "daily" ? 1 : 0);
  u32(options.seed);
  u8(VEHICLE_ORDER.indexOf(options.vehicleId));
  if (options.wireVersion >= 2) u16(options.stride);
  else u8(options.stride);
  u32(options.distance);
  u16(options.frames.length);
  if (options.wireVersion >= 3) u32(options.durationMs ?? 0);
  if (options.wireVersion >= 4) u8(options.terrainVersion ?? CURRENT_TERRAIN_VERSION);
  if (options.wireVersion === 5) {
    u8(options.mapIndex ?? 0);
    u16(options.flags ?? 0);
  }

  if (options.mode === "daily") {
    const dk = options.dateKey ?? "2026-11-15";
    for (let i = 0; i < 10; i++) u8(dk.charCodeAt(i));
  }

  let px = 0;
  let py = 0;
  let pa = 0;
  options.frames.forEach((f, idx) => {
    const qx = Math.round(f.x * 10);
    const qy = Math.round(f.y * 10);
    const qa = Math.round(f.angle * 100);
    if (idx === 0) {
      i32(qx);
      i32(qy);
      i16(qa);
      px = qx;
      py = qy;
      pa = qa;
    } else {
      const dx = qx - px;
      const dy = qy - py;
      const da = qa - pa;
      i16(dx);
      i16(dy);
      i16(da);
      px += dx;
      py += dy;
      pa += da;
    }
  });

  let hash = 0x811c9dc5;
  for (const b of bytes) {
    hash ^= b;
    hash = Math.imul(hash, 0x01000193);
  }
  u16((hash >>> 0) & 0xffff);

  const bin = String.fromCharCode(...bytes);
  const b64 = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${GHOST_CODE_PREFIX}${b64}`;
}

test("ghost recorder & v5 codec preserve exact duration and final pose", () => {
  const recorder = new GhostRecorder();
  recorder.reset({ mode: "standard", mapId: "alpine", seed: 0, vehicleId: "rally" });

  let x = START_X;
  const totalTime = 12.42;
  const dt = 0.02;
  for (let t = 0; t < totalTime; t += dt) {
    x += 12 * dt;
    recorder.tick(dt, x, Math.sin(t) * 1.2, 0.08 * Math.cos(t));
  }
  const finalX = x + 0.1;
  const finalY = -1.4;
  const finalAngle = 0.25;
  const record = recorder.finish(Math.floor(finalX - START_X), finalX, finalY, finalAngle);
  assert.ok(record);
  assert.equal(record.stride, 1);
  assert.ok(Math.abs((record.duration ?? 0) - totalTime) <= 0.03);

  const code = encodeChallengeCode(record);
  assert.ok(code.startsWith("RR2."));
  const decoded = decodeChallengeCode(code);
  assert.ok(decoded);
  assert.equal(decoded.mode, "standard");
  assert.equal(decoded.vehicleId, "rally");
  assert.equal(decoded.distance, record.distance);
  assert.equal(decoded.duration, record.duration);

  const playback = new GhostPlayback(decoded);
  assert.equal(playback.ready, true);
  const beforeEnd = playback.sample((decoded.duration ?? 0) - 0.05);
  assert.equal(beforeEnd.finished, false);
  const atEnd = playback.sample(decoded.duration ?? 0);
  assert.equal(atEnd.finished, true);
  assert.ok(Math.abs(atEnd.x - finalX) < 0.15);
  assert.ok(Math.abs(atEnd.y - finalY) < 0.15);
  assert.equal(ghostProgress(decoded, atEnd), decoded.distance);
});

test("long runs exceeding 1200 frames compact via stride doubling without finish drift", () => {
  const recorder = new GhostRecorder();
  const dateKey = "2026-11-15";
  const seed = dailySeedFor(dateKey);
  const vehicleId = dailyVehicleFor(seed, dateKey);
  recorder.reset({ mode: "daily", mapId: dailyMapFor(seed, dateKey), seed, dateKey, vehicleId });

  const dt = 0.05;
  const durationSeconds = 420; // 7 minutes -> 2800 samples at 0.15s -> stride 4
  let x = START_X;
  for (let t = 0; t < durationSeconds; t += dt) {
    x += 8 * dt;
    recorder.tick(dt, x, 0.5, 0.02);
  }
  const dist = Math.floor(x - START_X);
  const record = recorder.finish(dist, x, 0.5, 0.02);
  assert.ok(record);
  assert.ok(record.frames.length / 3 <= GHOST_MAX_FRAMES);
  assert.ok((record.stride ?? 1) >= 4);
  assert.ok(Math.abs((record.duration ?? 0) - durationSeconds) < 0.1);

  const shareCode = encodeChallengeCode(record);
  const decoded = decodeChallengeCode(shareCode);
  assert.ok(decoded);
  assert.equal(decoded.mode, "daily");
  assert.equal(decoded.dateKey, dateKey);
  assert.equal(decoded.seed, seed);
  assert.equal(decoded.vehicleId, vehicleId);
  assert.ok((decoded.stride ?? 1) >= record.stride!);
  assert.equal(decoded.duration, record.duration);

  const playback = new GhostPlayback(decoded);
  // Not finished partway through the 7-minute run
  assert.equal(playback.sample(300).finished, false);
  // Finishes at the exact recorded duration
  const donePose = playback.sample(durationSeconds);
  assert.equal(donePose.finished, true);
  assert.equal(ghostProgress(decoded, donePose), decoded.distance);
});

test("rejects obsolete pre-v5 wire challenge codes and round-trips v5 route + duration", () => {
  const frames = [
    { x: START_X, y: -0.8, angle: 0 },
    { x: START_X + 4, y: -1, angle: 0.05 },
    { x: START_X + 7, y: -0.8, angle: 0.08 },
  ];
  const fixture = { stride: 2, distance: 7, durationMs: 573, frames };

  // Obsolete v1 / v2 / v3 wire formats and old terrain versions return null gracefully
  const legacyV1 = buildWireFixture({ ...fixture, wireVersion: 1, mode: "standard", seed: 0, vehicleId: "moto" });
  const legacyV3 = buildWireFixture({ ...fixture, wireVersion: 3, mode: "standard", seed: 0, vehicleId: "rally" });
  const oldTerrainV4 = buildWireFixture({ ...fixture, wireVersion: 4, terrainVersion: 4, mode: "standard", seed: 0, vehicleId: "rally" });
  assert.equal(decodeChallengeCode(legacyV1), null);
  assert.equal(decodeChallengeCode(legacyV3), null);
  assert.equal(decodeChallengeCode(oldTerrainV4), null);

  const dateKey = "2026-12-18";
  const seed = dailySeedFor(dateKey);
  const mapIndex = MAP_ORDER.indexOf(dailyMapFor(seed, dateKey));
  const daily = { ...fixture, wireVersion: 5, mapIndex, mode: "daily", seed, vehicleId: dailyVehicleFor(seed, dateKey), dateKey } as const;
  for (const bad of [{ mapIndex: 255 }, { mapIndex: (mapIndex + 1) % MAP_ORDER.length }, { flags: 1 }, { terrainVersion: 5 }]) {
    assert.equal(decodeChallengeCode(buildWireFixture({ ...daily, ...bad })), null);
  }
  assert.equal(decodeChallengeCode(buildWireFixture({ ...daily, wireVersion: 4, terrainVersion: 5 })), null);
  const v5 = buildWireFixture({ ...daily, terrainVersion: CURRENT_TERRAIN_VERSION });
  const record = decodeChallengeCode(v5);
  assert.ok(record);
  assert.equal(record.dateKey, dateKey);
  assert.equal(record.mapId, dailyMapFor(seed, dateKey));
  assert.equal(record.terrainVersion, CURRENT_TERRAIN_VERSION);
  assert.equal(ghostTerrainVersion(record), CURRENT_TERRAIN_VERSION);
  assert.equal(record.duration, 0.573);
  assert.equal(encodeChallengeCode(record), v5);
  assert.deepEqual(sanitizeGhostRecord(JSON.parse(JSON.stringify(record))), record);

  const playback = new GhostPlayback(record);
  assert.equal(playback.sample(0.572).finished, false);
  assert.deepEqual(playback.sample(0.573), { ...frames[2], vx: 0, finished: true });

  // Also test hash extraction with % encoding and surrounding URL
  const hashRecord = challengeFromHash(`#challenge=${encodeURIComponent(v5)}`);
  assert.ok(hashRecord);
  assert.equal(hashRecord.distance, 7);
  assert.equal(challengeFromHash("#challenge=RR2.INVALID!!"), null);

  assert.equal(sanitizeGhostRecord({ ...record, terrainVersion: 4 }), null);
  assert.equal(decodeChallengeCode(buildWireFixture({ ...daily, terrainVersion: 99 })), null);
  assert.equal(decodeChallengeCode(buildWireFixture({ ...daily, seed: seed ^ 1 })), null);
});

test("rejects corrupt, truncated, mismatched, and implausible challenge codes", () => {
  const recorder = new GhostRecorder();
  recorder.reset({ mode: "standard", mapId: "alpine", seed: 0, vehicleId: "rally" });
  recorder.tick(0.15, START_X + 5, 0, 0);
  const rec = recorder.finish(20, START_X + 20, 0, 0)!;
  const valid = encodeChallengeCode(rec);

  // Flip a character in the payload
  const mid = Math.floor(valid.length / 2);
  const flippedChar = valid[mid] === "A" ? "B" : "A";
  const corrupted = `${valid.slice(0, mid)}${flippedChar}${valid.slice(mid + 1)}`;
  assert.equal(decodeChallengeCode(corrupted), null);

  // Truncated token
  assert.equal(decodeChallengeCode(valid.slice(0, -4)), null);
  assert.equal(decodeChallengeCode("garbage-string"), null);
  assert.equal(decodeChallengeCode(""), null);

  // Daily mode with mismatched vehicle / seed rejected by sanitizeGhostRecord
  const bogusDaily: GhostRecord = {
    version: 1,
    mode: "daily",
    mapId: "alpine",
    seed: 123456,
    dateKey: "2026-11-15",
    vehicleId: "rally",
    distance: 50,
    frames: [Math.round(START_X * 10), 0, 0, 500, 0, 0],
    stride: 1,
  };
  assert.equal(sanitizeGhostRecord(bogusDaily), null);

  // Huge teleport / implausible distance rejected
  const bogusTeleport: GhostRecord = {
    version: 1,
    mode: "standard",
    mapId: "cavern",
    seed: 0,
    vehicleId: "rally",
    distance: MAX_GHOST_DISTANCE + 100,
    frames: [Math.round(START_X * 10), 0, 0, 100, 0, 0],
  };
  assert.equal(sanitizeGhostRecord(bogusTeleport), null);

  const sampleStep = GHOST_SAMPLE_INTERVAL;
  assert.ok(sampleStep > 0);
});

test("lightweight RRQ. target challenge codes round-trip via hash and stay distinct from full ghosts", () => {
  const stdCode = encodeTargetChallengeCode({
    mode: "standard",
    mapId: "cavern",
    vehicleId: "moto",
    distance: 642,
  });
  assert.equal(stdCode, "RRQ.s.cavern.moto.642");
  const stdDecoded = decodeChallengeCode(stdCode);
  assert.ok(stdDecoded);
  assert.equal(stdDecoded.mode, "standard");
  assert.equal(stdDecoded.seed, 0);
  assert.equal(stdDecoded.vehicleId, "moto");
  assert.equal(stdDecoded.distance, 642);
  assert.equal(stdDecoded.targetOnly, true);
  assert.equal(stdDecoded.frames.length, 0);
  assert.equal(encodeChallengeCode(stdDecoded), stdCode);
  // Target-only challenges must never be persisted as local PB ghosts.
  assert.equal(sanitizeGhostRecord(stdDecoded), null);

  const dateKey = "2026-12-18";
  const dailyCode = encodeTargetChallengeCode({
    mode: "daily",
    mapId: dailyMapFor(dailySeedFor(dateKey), dateKey),
    vehicleId: dailyVehicleFor(dailySeedFor(dateKey), dateKey),
    distance: 1120,
    dateKey,
  });
  assert.equal(dailyCode, "RRQ.d.alpine.2026-12-18.1120");
  const fromUrl = challengeFromHash(`#challenge=${encodeURIComponent(dailyCode)}`);
  assert.ok(fromUrl);
  assert.equal(fromUrl.mode, "daily");
  assert.equal(fromUrl.dateKey, dateKey);
  assert.equal(fromUrl.seed, dailySeedFor(dateKey));
  assert.equal(fromUrl.vehicleId, dailyVehicleFor(fromUrl.seed, dateKey));
  assert.equal(fromUrl.distance, 1120);
  assert.equal(fromUrl.targetOnly, true);

  for (const mapId of MAP_ORDER) {
    const code = `RRQ.s.${mapId}.rally.500`;
    assert.equal(decodeChallengeCode(code)?.mapId, mapId);
    const wrong = `RRQ.d.${mapId}.${dateKey}.450`;
    assert.equal(Boolean(decodeChallengeCode(wrong)), mapId === fromUrl.mapId);
  }
  for (const old of ["RRQ.s.rally.500", "RRQ.d.2026-12-18.500", "RRQ.t.2026-12-18.50000", "RRQ.s.unknown.moto.500"]) {
    assert.equal(decodeChallengeCode(old), null);
  }
  // Reject malformed RRQ payloads.
  assert.equal(decodeTargetChallengeCode("RRQ.s.alpine.unknown.500"), null);
  assert.equal(decodeTargetChallengeCode("RRQ.d.medley.2026-99-99.500"), null);
  assert.equal(decodeTargetChallengeCode("RRQ.s.glacier.rally.0"), null);
  assert.equal(decodeTargetChallengeCode(`RRQ.s.canyon.rally.${MAX_GHOST_DISTANCE + 1}`), null);
});

test("thinning a long ghost preserves its peak-distance frame even after reversing or rescue", () => {
  const recorder = new GhostRecorder();
  recorder.reset({
    mode: "standard",
    mapId: "cavern",
    seed: 0,
    terrainVersion: CURRENT_TERRAIN_VERSION,
    vehicleId: "rally",
  });
  let x = START_X;
  // Build > 300 frames so encodeChallengeCode thins with thinStep >= 2, spike
  // briefly to a peak that falls off the thinning grid, then reverse 100 m back.
  for (let i = 0; i < 310; i++) {
    if (i < 240) x += 1.5;
    else if (i === 240) x = START_X + 240 * 1.5; // hold before the spike, not a reverse step
    else if (i === 241) x += 12; // sharp peak at odd index
    else if (i === 242) x -= 12;
    else x -= 1.4;
    recorder.tick(GHOST_SAMPLE_INTERVAL, x, -0.8, 0);
  }
  const peakDistance = Math.floor(START_X + 240 * 1.5 + 12 - START_X);
  const record = recorder.finish(peakDistance, x, -0.8, 0);
  assert.ok(record);
  const code = encodeChallengeCode(record);
  assert.ok(code.startsWith("RR2."));
  const decoded = decodeChallengeCode(code);
  assert.ok(decoded, "thinned ghost after late rollback must still decode cleanly");
  const local = compactGhost(record);
  assert.equal(local.duration, record.duration);
  assert.ok(local.frames.length <= 240 * 3);
  assert.equal(Math.max(...decodeGhostFrames(local).map(f => f.x)), START_X + peakDistance);
  assert.deepEqual(decodeGhostFrames(local).at(-1), decodeGhostFrames(record).at(-1));
  assert.equal(encodeChallengeCode(local), code);
  assert.equal(decoded.distance, peakDistance);
});

test("v6.0 daily and sprint challenge bytes remain valid after roster expansion", () => {
  // Fixed samples captured from v6.0.1, not produced by the current roster.
  for (const [full, target, map] of [
    ["RR2.BQGOMSRIAgIABwAAAAMAPQIAAAYCAAAyMDI2LTEyLTIwPAAAAPj___8AACgA_v8FAB4AAgADAOj7", "RRQ.d.canyon.2026-12-20.7", "canyon"],
    ["RR2.BQLmx9tHAowAIAMAAAMAEKQAAAYDAAAyMDI2LTEyLTIwPAAAAPj___8AAKAP_v8FAKAPAgADAJHe", "RRQ.t.summit.2026-12-20.42000", "summit"],
  ] as const) {
    const record = decodeChallengeCode(full);
    assert.ok(record);
    assert.equal(record.vehicleId, "truck");
    assert.equal(record.mapId, map);
    assert.equal(encodeChallengeCode(record), full);
    assert.equal(encodeTargetChallengeCode(record), target);
    assert.equal(decodeChallengeCode(target)?.vehicleId, "truck");
    assert.deepEqual(sanitizeGhostRecord(record), record);
    const wrong = { ...record, vehicleId: "crawler" as const };
    assert.equal(encodeChallengeCode(wrong), "");
    assert.equal(encodeTargetChallengeCode(wrong), "");
    assert.equal(sanitizeGhostRecord(wrong), null);
  }
});

test("Wire v5 binds every standard route and vehicle to stable bytes and rejects absent identities", () => {
  assert.deepEqual(MAP_ORDER.slice(0, 8), ["alpine", "glacier", "canyon", "summit", "medley", "cavern", "fjord", "trestle"]);
  assert.deepEqual(VEHICLE_ORDER.slice(0, 5), ["rally", "moto", "truck", "glider", "crawler"]);
  for (const [index, mapId] of MAP_ORDER.entries()) {
    const recorder = new GhostRecorder();
    recorder.reset({ mode: "standard", mapId, vehicleId: "rally", seed: 0 });
    recorder.tick(0, START_X, 0, 0);
    recorder.tick(0.15, START_X + 3, 0, 0);
    const record = recorder.finish(3, START_X + 3, 0, 0)!;
    for (const [vehicleIndex, vehicleId] of VEHICLE_ORDER.entries()) {
      const spec = { ...record, vehicleId };
      const code = encodeChallengeCode(spec);
      const bytes = Buffer.from(code.slice(4), "base64url");
      assert.equal(bytes[0], 5);
      assert.equal(bytes[6], vehicleIndex);
      assert.equal(bytes[19], 6);
      assert.equal(bytes[20], index);
      assert.equal(bytes.readUInt16LE(21), 0);
      for (const token of [code, encodeTargetChallengeCode(spec)]) {
        const decoded = decodeChallengeCode(token);
        assert.equal(decoded?.mapId, mapId);
        assert.equal(decoded?.vehicleId, vehicleId);
      }
    }
    assert.equal(sanitizeGhostRecord({ ...record, mapId: undefined }), null);
    assert.equal(sanitizeGhostRecord({ ...record, targetOnly: true }), null);
  }
});
