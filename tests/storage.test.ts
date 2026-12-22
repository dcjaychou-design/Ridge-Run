import test from "node:test";
import assert from "node:assert/strict";
import {
  CURRENT_RULESET,
  DEFAULT_CAMERA_WIDTH,
  LEGACY_BACKUP_KEY,
  LEGACY_SAVE_KEY,
  MAX_CAMERA_WIDTH,
  MIN_CAMERA_WIDTH,
  RULESET_BACKUP_KEY,
  SAVE_BACKUP_KEY,
  SAVE_KEY,
} from "../src/constants.ts";
import { DAILY_ROSTER_ERAS, dailyMapFor, dailySeedFor, dailyVehicleFor, settleDaily, settleSprint, sprintSeedFor } from "../src/daily.ts";
import { GhostRecorder } from "../src/ghost/GhostSystem.ts";
import { defaultSave, type SaveWriterManager } from "../src/storage.ts";
import { MissionTracker } from "../src/missions.ts";
import type { GameSave } from "../src/types.ts";

type SaveSession = typeof import("../src/storage.ts");
let sessionId = 0;
const newSession = (): Promise<SaveSession> => import(`../src/storage.ts?test-tab=${++sessionId}`);

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  failGet = false;
  writes = 0;
  failSetKeys = new Set<string>();
  failAllSet = false;

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    if (this.failGet) throw new Error("SecurityError: storage blocked");
    return this.map.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.failAllSet || this.failSetKeys.has(key)) {
      throw new Error("QuotaExceededError");
    }
    this.map.set(key, value);
    this.writes++;
  }
}

async function withMockStorage(storage: Storage, fn: (session: SaveSession) => void | Promise<void>): Promise<void> {
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: storage,
  });
  try {
    const session = await newSession();
    try {
      await session.acquireSaveWriter(null);
      await fn(session);
    } finally {
      session.releaseSaveWriter();
    }
  } finally {
    if (prevDesc) Object.defineProperty(globalThis, "localStorage", prevDesc);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

test("ruleset 5 fills absent garages and credits provable progress without rewriting old PBs", async () => {
  const store = new MemoryStorage();
  const old = { ruleset: 5, coins: 402, mapBests: { glacier: 500, alpine: 1200, canyon: 777 },
    mapSprintBests: { summit: 51000, medley: 49000 }, selectedVehicle: "moto", unlockedVehicles: ["rally", "moto"],
    upgrades: { moto: { engine: 8 } }, dailyDate: "2026-12-20", dailyBest: 725 };
  store.setItem(SAVE_KEY, JSON.stringify(old));
  await withMockStorage(store, session => {
    const save = session.loadSave();
    assert.deepEqual(session.getSaveReport().repairedFields, []);
    assert.equal(session.getSaveReport().recordsReset, false);
    assert.equal(store.writes, 1);
    assert.equal(save.dailyBest, 725);
    assert.deepEqual(save.mapBests, old.mapBests);
    assert.deepEqual(save.mapSprintBests, old.mapSprintBests);
    assert.equal(save.totalDistance, 2477);
    assert.equal(save.sprintFinishes, 2);
    assert.equal(save.upgrades.moto.engine, 8);
    assert.deepEqual(save.unlockedParts, ["stock", "standard"]);
    for (const id of ["glider", "crawler", "hopper", "cargo", "lunar"] as const) {
      assert.deepEqual(save.upgrades[id], session.defaultUpgradeLevels());
      assert.deepEqual(save.equippedParts[id], { tire: "stock", mod: "standard" });
      assert.equal(save.equippedLivery[id], "factory");
      assert.equal(save.unlockedVehicles.includes(id), false);
    }
    save.unlockedParts.push("studs");
    save.equippedParts.moto.tire = "studs";
    session.persistSave(save, true);
    assert.deepEqual(session.loadSave(), save);
    assert.equal(save.equippedParts.rally.tire, "stock");
  });
});

test("v6.0 event scores survive roster expansion only on matching map and vehicle draws", async () => {
  for (const [date, dailyBest, sprintBestMs] of [
    ["2026-12-20", 725, 49000], // Historical boards.
    ["2026-12-21", 0, 0],      // Both maps changed, same daily vehicle.
    ["2027-04-03", 0, 49000],  // Only the sprint still draws cavern / truck.
    ["2027-02-07", 725, 0],    // Only the trial still draws glacier / moto.
  ] as const) {
    const store = new MemoryStorage();
    const old = { ruleset: 5, dailyDate: date, dailyBest: 725, dailyFirstClaimed: true,
      sprintDate: date, sprintBestMs: 49000, sprintFirstClaimed: true,
      mapBests: { alpine: 800 }, mapSprintBests: { medley: 49000 } };
    store.setItem(SAVE_KEY, JSON.stringify(old));
    await withMockStorage(store, session => {
      const save = session.loadSave();
      assert.equal(save.dailyBest, dailyBest, date);
      assert.equal(save.sprintBestMs, sprintBestMs, date);
      assert.equal(save.dailyFirstClaimed && save.sprintFirstClaimed, true);
      assert.deepEqual(save.mapBests, old.mapBests);
      assert.deepEqual(save.mapSprintBests, old.mapSprintBests);
      assert.equal(session.getSaveReport().recordsReset, false);
      save.dailyBest = 850;
      save.sprintBestMs = 42000;
      session.persistSave(save, true);
      assert.deepEqual(session.loadSave(), save, "new event scores survive subsequent loads");
    });
  }
});

test("unmarked v6.1/v6.2 saves compare each draw, keep matching ghosts and never reissue first rewards", async () => {
  const priorEras = DAILY_ROSTER_ERAS.slice(0, 2);
  for (const [date, keepDaily, keepSprint] of [
    ["2026-12-21", true, true],
    ["2026-12-22", false, false], // Sprint is still on alpine, but switched from truck to rally.
    ["2027-01-25", false, true],
    ["2027-05-31", true, false],
  ] as const) {
    const event = (mode: "daily" | "sprint") => {
      const seed = mode === "daily" ? dailySeedFor(date) : sprintSeedFor(date);
      const rec = new GhostRecorder();
      rec.reset({ mode, dateKey: date, seed, mapId: dailyMapFor(seed, date, priorEras), vehicleId: dailyVehicleFor(seed, date, priorEras) });
      for (let i = 0; i < 300; i++) rec.tick(0.15, 6 + 800 * i / 299, -0.8, 0);
      return rec.finish(800, 806, -0.8, 0)!;
    };
    const old = {
      ruleset: CURRENT_RULESET, coins: 1200, unlockedParts: ["stock", "standard", "wing"],
      selectedVehicle: "glider", unlockedVehicles: ["rally", "glider"], upgrades: { glider: { fuel: 9 } },
      equippedParts: { glider: { tire: "stock", mod: "wing" } }, mapBests: { fjord: 510 },
      mapSprintBests: { trestle: 41100 }, mapRogueliteBests: { glacier: 1870 }, mapChaseBests: { cavern: 940 },
      dailyDate: date, dailyBest: 800, dailyFirstClaimed: true, dailyGhost: event("daily"),
      sprintDate: date, sprintBestMs: 45000, sprintFirstClaimed: true, sprintGhost: event("sprint"),
    };
    const store = new MemoryStorage();
    store.setItem(SAVE_KEY, JSON.stringify(old));
    await withMockStorage(store, session => {
      const save = session.loadSave();
      assert.equal(save.dailyBest, keepDaily ? 800 : 0, date);
      assert.equal(save.sprintBestMs, keepSprint ? 45000 : 0, date);
      assert.equal(save.dailyGhost?.distance ?? 0, save.dailyBest);
      assert.equal(save.sprintGhost?.duration ?? 0, save.sprintBestMs / 1000);
      assert.equal(save.rosterEra, "2026-12-22");
      assert.equal(save.coins, old.coins);
      assert.equal(save.selectedVehicle, "glider");
      assert.equal(save.upgrades.glider.fuel, 9);
      assert.deepEqual(save.equippedParts.glider, old.equippedParts.glider);
      assert.deepEqual(save.mapBests, old.mapBests);
      assert.deepEqual(save.mapSprintBests, old.mapSprintBests);
      assert.deepEqual(save.mapRogueliteBests, old.mapRogueliteBests);
      assert.deepEqual(save.mapChaseBests, old.mapChaseBests);
      assert.deepEqual(session.getSaveReport().repairedFields, []);
      assert.equal(session.getSaveReport().recordsReset, false);
      assert.equal(store.writes, 1);
      assert.equal(settleDaily(save, date, 650).firstClaim, false);
      assert.equal(settleSprint(save, date, 46000).firstClaim, false);
      session.persistSave(save, true);
      const reloaded = session.loadSave();
      assert.equal(reloaded.dailyBest, keepDaily ? 800 : 650);
      assert.equal(reloaded.sprintBestMs, keepSprint ? 45000 : 46000);
    });
  }
});

test("medal map unlocks validate trial keys and tiers before restoring the selected map", async () => {
  const trialMedals = Object.fromEntries(["C", "B"].flatMap(tier =>
    Array.from({ length: 6 }, (_, i) => [`${tier}-0${i + 1}`, "bronze"])));
  for (const eligible of [false, true]) {
    const store = new MemoryStorage();
    store.setItem(SAVE_KEY, JSON.stringify({
      ruleset: CURRENT_RULESET, coins: 200, selectedMap: "lunar", mapBests: { alpine: 1400 },
      trialMedals: eligible ? trialMedals : { ...trialMedals, "B-06": "bad", "X-07": "ace" },
    }));
    await withMockStorage(store, session => {
      const save = session.loadSave();
      assert.equal(save.unlockedMaps.includes("volcano"), true);
      assert.equal(save.unlockedMaps.includes("lunar"), eligible);
      assert.equal(save.selectedMap, eligible ? "lunar" : "alpine");
      assert.equal(save.coins, 200);
      assert.equal(session.getSaveReport().repairedFields.includes("selectedMap"), !eligible);
    });
  }
});

test("corrupt, cross-slot and unowned parts cannot silently grant equipment", async () => {
  const store = new MemoryStorage();
  store.setItem(SAVE_KEY, JSON.stringify({ ruleset: 5, unlockedParts: ["cage", "cage", "constructor"],
    equippedParts: { rally: { tire: "cage", mod: "cage" }, moto: { mod: "wing" }, bad: {} }, totalDistance: -1 }));
  await withMockStorage(store, session => {
    const save = session.loadSave();
    assert.deepEqual(save.unlockedParts, ["stock", "standard", "cage"]);
    assert.deepEqual(save.equippedParts.rally, { tire: "stock", mod: "cage" });
    assert.equal(save.equippedParts.moto.mod, "standard");
    for (const key of ["totalDistance", "unlockedParts", "equippedParts.rally.tire", "equippedParts.moto.mod", "equippedParts.bad"]) {
      assert.ok(session.getSaveReport().repairedFields.includes(key));
    }
  });
});

test("migrates v1 save into v2 with stock garage and career progress preserved", async () => {
  const store = new MemoryStorage();
  // A v1 save predates the current balance ruleset, so its fastest-ever
  // distance is cleared by design; the coins and garage survive the migration.
  store.setItem(LEGACY_SAVE_KEY, JSON.stringify({ best: 642, coins: 310, muted: true }));

  await withMockStorage(store, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    const save = loadSave();
    const report = getSaveReport();
    assert.equal(save.best, 0);
    assert.equal(save.ruleset, CURRENT_RULESET);
    assert.equal(report.recordsReset, true);
    assert.equal(save.coins, 310);
    assert.equal(save.muted, true);
    assert.equal(save.selectedVehicle, "rally");
    assert.deepEqual(save.unlockedVehicles, ["rally", "moto"], "earned mileage unlock is honored");
    assert.equal(save.cameraWidth, DEFAULT_CAMERA_WIDTH);
    assert.equal(report.writeFailed, false);
    assert.ok(store.getItem(SAVE_KEY) !== null);
  });
});

test("backs up and resets old records once while keeping the career and today's claimed bounty", async () => {
  const store = new MemoryStorage();
  const old = defaultSave();
  old.best = 1275;
  old.coins = 415;
  old.muted = true;
  old.cameraWidth = 41;
  old.graphicsQuality = "lite";
  old.selectedVehicle = "moto";
  old.unlockedVehicles = ["rally", "moto"];
  old.upgrades.moto.engine = 7;
  old.dailyDate = "2026-11-23";
  old.dailyBest = 420;
  old.dailyFirstClaimed = true;
  old.completedMissions = 6;
  const record = (mode: "standard" | "daily", seed: number) => {
    const recorder = new GhostRecorder();
    recorder.reset({ mode, mapId: seed ? dailyMapFor(seed, old.dailyDate) : "alpine", seed, dateKey: old.dailyDate, vehicleId: seed ? dailyVehicleFor(seed, old.dailyDate) : "rally" });
    recorder.tick(0, 6, -0.8, 0);
    recorder.tick(0.15, 12, -0.8, 0);
    return recorder.finish(6, 12, -0.8, 0)!;
  };
  const oldGhost = record("standard", 0);
  old.dailyGhost = record("daily", dailySeedFor(old.dailyDate));
  assert.equal(CURRENT_RULESET, 5);
  assert.equal(RULESET_BACKUP_KEY, "ridge-run-v2-ruleset-5-backup");
  const legacy = JSON.stringify({
    ...old, ruleset: 4, bestGhost: { ...oldGhost, mapId: undefined, terrainVersion: 5 },
    selectedMap: undefined, unlockedMaps: undefined, mapBests: undefined, mapGhosts: undefined,
    mapSprintBests: undefined, autoNitroAssist: undefined,
  }, null, 2);
  store.setItem(SAVE_KEY, legacy);
  store.setItem(SAVE_BACKUP_KEY, "previous recovery backup");

  await withMockStorage(store, (session) => {
    const save = session.loadSave();
    assert.equal(session.getSaveReport().recordsReset, true);
    assert.equal(session.getSaveReport().backupSaved, true);
    assert.equal(store.getItem(RULESET_BACKUP_KEY), legacy);
    assert.equal(store.getItem(SAVE_BACKUP_KEY), "previous recovery backup");
    assert.deepEqual(save, {
      ...old,
      best: 0, dailyBest: 0, dailyGhost: null,
      unlockedVehicles: ["rally", "moto", "truck"],
    });
    assert.deepEqual(JSON.parse(store.getItem(SAVE_KEY)!), save);
    save.best = 6;
    save.mapBests.alpine = 6;
    save.mapGhosts.alpine = oldGhost;
    session.persistSave(save, true);
  });
  await withMockStorage(store, (session) => {
    const before = store.writes;
    const save = session.loadSave();
    assert.equal(save.best, 6);
    assert.equal(save.mapGhosts.alpine?.distance, 6);
    assert.equal(session.getSaveReport().recordsReset, false);
    assert.equal(store.writes, before);
    assert.equal(store.getItem(RULESET_BACKUP_KEY), legacy);
  });
});

test("keeps primary bytes if the balance migration cannot back them up", async () => {
  const raw = JSON.stringify({ ruleset: 4, best: 740, dailyBest: 320, coins: 415 });
  const store = new MemoryStorage();
  store.setItem(SAVE_KEY, raw);
  store.failSetKeys.add(RULESET_BACKUP_KEY);
  await withMockStorage(store, (session) => {
    const save = session.loadSave();
    assert.equal(save.coins, 415);
    assert.equal(session.getSaveReport().preserveRawPrimary, true);
    assert.equal(session.getSaveReport().writeFailed, true);
    save.coins++;
    session.persistSave(save, true);
    assert.equal(store.getItem(SAVE_KEY), raw);
    assert.equal(store.getItem(RULESET_BACKUP_KEY), null);
  });
});

test("normalizes invalid fields including out-of-range cameraWidth into repairedFields", async () => {
  const store = new MemoryStorage();
  store.setItem(
    SAVE_KEY,
    JSON.stringify({
      best: -10,
      coins: "NaN",
      cameraWidth: 99,
      selectedVehicle: "truck", // not unlocked
      unlockedVehicles: ["rally", "submarine"],
      upgrades: { rally: { engine: 99, tires: -2 } },
      lastSeenNoticeId: 123,
    }),
  );

  await withMockStorage(store, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    const save = loadSave();
    const report = getSaveReport();
    assert.equal(save.best, 0);
    assert.equal(save.coins, 0);
    assert.equal(save.cameraWidth, MAX_CAMERA_WIDTH);
    assert.equal(save.selectedVehicle, "rally");
    assert.deepEqual(save.unlockedVehicles, ["rally"]);
    assert.equal(save.upgrades.rally.engine, 10);
    assert.equal(save.upgrades.rally.tires, 1);
    assert.equal(save.lastSeenNoticeId, "");
    assert.ok(report.repairedFields.includes("best"));
    assert.ok(report.repairedFields.includes("coins"));
    assert.ok(report.repairedFields.includes("cameraWidth"));
    assert.ok(report.repairedFields.includes("selectedVehicle"));
    assert.ok(report.repairedFields.includes("unlockedVehicles"));

    // Below min threshold also gets flagged & clamped
    store.setItem(SAVE_KEY, JSON.stringify({ cameraWidth: MIN_CAMERA_WIDTH - 10 }));
    const nextTab = await newSession();
    const lowSave = nextTab.loadSave();
    assert.equal(lowSave.cameraWidth, MIN_CAMERA_WIDTH);
    assert.ok(nextTab.getSaveReport().repairedFields.includes("cameraWidth"));
  });
});

test("backs up corrupt JSON save and locks read-only memory session if backup fails", async () => {
  const store = new MemoryStorage();
  const badPayload = "{broken-json";
  store.setItem(SAVE_KEY, badPayload);

  await withMockStorage(store, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    const save = loadSave();
    const report = getSaveReport();
    assert.equal(report.corruptRecovered, true);
    assert.equal(report.backupSaved, true);
    assert.equal(report.preserveRawPrimary, false);
    assert.equal(store.getItem(SAVE_BACKUP_KEY), badPayload);
    save.coins = 55;
    persistSave(save, true);
    assert.ok(JSON.parse(store.getItem(SAVE_KEY)!).coins === 55);
  });

  // When backup write fails, raw primary must NOT be overwritten
  const lockedStore = new MemoryStorage();
  lockedStore.setItem(SAVE_KEY, badPayload);
  lockedStore.failSetKeys.add(SAVE_BACKUP_KEY);

  await withMockStorage(lockedStore, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    const save = loadSave();
    const report = getSaveReport();
    assert.equal(report.corruptRecovered, true);
    assert.equal(report.backupSaved, false);
    assert.equal(report.preserveRawPrimary, true);
    assert.equal(report.writeFailed, true);
    assert.equal(getLastWriteError(), "backup-write-failed");
    save.coins = 999;
    persistSave(save, true);
    assert.equal(lockedStore.getItem(SAVE_KEY), badPayload);
  });

  // Corrupt legacy v1 save backup
  const legacyBadStore = new MemoryStorage();
  legacyBadStore.setItem(LEGACY_SAVE_KEY, "{not-json");
  await withMockStorage(legacyBadStore, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    loadSave();
    assert.equal(legacyBadStore.getItem(LEGACY_BACKUP_KEY), "{not-json");
    assert.equal(getSaveReport().corruptRecovered, true);
  });
});

test("protects blocked reads and notifies listener on runtime write failure", async () => {
  const blocked = new MemoryStorage();
  blocked.failGet = true;

  await withMockStorage(blocked, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    const save = loadSave();
    const report = getSaveReport();
    assert.equal(report.storageReadBlocked, true);
    assert.equal(report.preserveRawPrimary, true);
    save.coins = 10;
    persistSave(save, true); // stays read-only, does not throw or touch storage
    assert.equal(save.coins, 10);
  });

  const full = new MemoryStorage();
  await withMockStorage(full, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    const save = loadSave();
    let errorCount = 0;
    const unsub = onStorageError((kind) => {
      if (kind === "write-failed") errorCount++;
    });
    full.failAllSet = true;
    save.coins = 100;
    persistSave(save, true);
    unsub();
    assert.equal(errorCount, 1);
    assert.equal(getSaveReport().writeFailed, true);
    assert.equal(getLastWriteError(), "QuotaExceededError");
    full.failAllSet = false;
    flushSave();
    assert.equal(JSON.parse(full.getItem(SAVE_KEY)!).coins, 100);
    assert.equal(getSaveReport().writeFailed, false);
  });
});

test("rejects stale ghosts whose distance exceeds saved best or dailyBest", async () => {
  const buildGhost = (
    mode: "standard" | "daily",
    seed: number,
    vehicleId: GameSave["selectedVehicle"],
    distance: number,
    dateKey?: string,
  ) => {
    const rec = new GhostRecorder();
    rec.reset({ mode, mapId: seed ? dailyMapFor(seed, dateKey) : "alpine", seed, dateKey, vehicleId });
    for (let i = 0; i <= 10; i++) {
      rec.tick(0.15, 6 + (distance * i) / 10, 0, 0);
    }
    return rec.finish(distance, 6 + distance, 0, 0)!;
  };

  const dailyDate = "2026-11-18";
  const dailySeed = dailySeedFor(dailyDate);
  const dailyVehicle = dailyVehicleFor(dailySeed, dailyDate);

  const inconsistent = new MemoryStorage();
  inconsistent.setItem(
    SAVE_KEY,
    JSON.stringify({
      ruleset: CURRENT_RULESET,
      mapBests: { alpine: 300 },
      mapGhosts: { alpine: buildGhost("standard", 0, "rally", 520) },
      dailyDate,
      dailyBest: 200,
      dailyGhost: buildGhost("daily", dailySeed, dailyVehicle, 480, dailyDate),
    }),
  );

  await withMockStorage(inconsistent, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    const save = loadSave();
    const report = getSaveReport();
    assert.equal(save.mapGhosts.alpine, undefined);
    assert.equal(save.dailyGhost, null);
    assert.ok(report.repairedFields.includes("mapGhosts.alpine"));
    assert.ok(report.repairedFields.includes("dailyGhost"));
  });

  const consistent = new MemoryStorage();
  consistent.setItem(
    SAVE_KEY,
    JSON.stringify({
      ruleset: CURRENT_RULESET,
      mapBests: { alpine: 520 },
      mapGhosts: { alpine: buildGhost("standard", 0, "rally", 520) },
      dailyDate,
      dailyBest: 480,
      dailyGhost: buildGhost("daily", dailySeed, dailyVehicle, 480, dailyDate),
    }),
  );

  await withMockStorage(consistent, async ({ loadSave, getSaveReport, getLastWriteError, onStorageError, persistSave, flushSave }) => {
    const save = loadSave();
    const report = getSaveReport();
    assert.equal(save.mapGhosts.alpine?.distance, 520);
    assert.equal(save.dailyGhost?.distance, 480);
    assert.equal(report.repairedFields.length, 0);
  });
});


class ExclusiveLocks implements SaveWriterManager {
  held = false;

  async request<T>(_name: string, options: LockOptions, callback: LockGrantedCallback<T>): Promise<T> {
    assert.deepEqual(options, { mode: "exclusive", ifAvailable: true });
    if (this.held) return await callback(null);
    this.held = true;
    try {
      return await callback({ name: "ridge-run-v2-writer", mode: "exclusive" } as Lock);
    } finally {
      this.held = false;
    }
  }
}

function savedCoins(store: Storage): number {
  return JSON.parse(store.getItem(SAVE_KEY)!).coins;
}

test("an idle or editing secondary tab cannot overwrite a native writer", async () => {
  const store = new MemoryStorage();
  store.setItem(SAVE_KEY, JSON.stringify({ ...defaultSave(), coins: 100 }));
  await withMockStorage(store, async () => {
    const locks = new ExclusiveLocks();
    const writer = await newSession();
    const secondary = await newSession();
    try {
      await writer.acquireSaveWriter(locks);
      await secondary.acquireSaveWriter(locks);
      const first = writer.loadSave();
      const second = secondary.loadSave();
      assert.equal(second.coins, 100);
      assert.equal(secondary.getSaveReport().writeConflict, true);
      const before = store.writes;
      secondary.flushSave();
      assert.equal(store.writes, before);
      first.coins += 40;
      writer.persistSave(first, true);
      second.coins -= 20;
      second.upgrades.rally.engine++;
      secondary.persistSave(second, true);
      secondary.flushSave();
      assert.equal(savedCoins(store), 140);
      assert.equal(JSON.parse(store.getItem(SAVE_KEY)!).upgrades.rally.engine, 1);
      writer.releaseSaveWriter();
      await secondary.acquireSaveWriter(locks);
      secondary.persistSave(second, true);
      assert.equal(savedCoins(store), 140);
      const fresh = await newSession();
      try {
        await fresh.acquireSaveWriter(locks);
        const current = fresh.loadSave();
        assert.equal(current.coins, 140);
        current.coins -= 20;
        current.upgrades.rally.engine++;
        fresh.persistSave(current, true);
        assert.equal(savedCoins(store), 120);
        assert.equal(JSON.parse(store.getItem(SAVE_KEY)!).upgrades.rally.engine, 2);
      } finally { fresh.releaseSaveWriter(); }
    } finally {
      writer.releaseSaveWriter();
      secondary.releaseSaveWriter();
    }
  });
});

test("an optimistic writer detects newer bytes and keeps the existing save", async () => {
  const store = new MemoryStorage();
  store.setItem(SAVE_KEY, JSON.stringify({ ...defaultSave(), coins: 100 }));
  await withMockStorage(store, async (first) => {
    const stale = await newSession();
    try {
      await stale.acquireSaveWriter(null);
      const a = first.loadSave();
      const b = stale.loadSave();
      const kinds: string[] = [];
      const unsubscribe = stale.onStorageError((kind) => kinds.push(kind));
      a.coins += 40;
      first.persistSave(a, true);
      b.coins -= 20;
      stale.persistSave(b, true);
      stale.flushSave();
      assert.equal(savedCoins(store), 140);
      assert.deepEqual(kinds, ["write-conflict"]);
      unsubscribe();
    } finally { stale.releaseSaveWriter(); }
  });
});

test("dirty data survives a temporary read error and flushes without extra idle writes", async () => {
  const store = new MemoryStorage();
  await withMockStorage(store, (session) => {
    const save = session.loadSave();
    save.coins++;
    session.persistSave(save);
    store.failGet = true;
    session.flushSave();
    assert.equal(store.writes, 0);
    assert.equal(session.getSaveReport().writeFailed, true);
    store.failGet = false;
    session.flushSave();
    session.flushSave();
    assert.equal(store.writes, 1);
    assert.equal(savedCoins(store), 1);
  });
});

test("page restore reacquires a single lock and detects writes while frozen", async () => {
  const store = new MemoryStorage();
  store.setItem(SAVE_KEY, JSON.stringify({ ...defaultSave(), coins: 100 }));
  await withMockStorage(store, async () => {
    const locks = new ExclusiveLocks();
    const session = await newSession();
    try {
      await session.acquireSaveWriter(locks);
      const save = session.loadSave();
      session.releaseSaveWriter();
      const restore = session.acquireSaveWriter(locks);
      assert.equal(restore, session.acquireSaveWriter(locks));
      await restore;
      assert.ok(locks.held);
      save.coins++;
      session.persistSave(save, true);
      assert.equal(savedCoins(store), 101);
      session.releaseSaveWriter();
      store.setItem(SAVE_KEY, JSON.stringify({ ...defaultSave(), coins: 140 }));
      await session.acquireSaveWriter(locks);
      assert.equal(session.getSaveReport().writeConflict, true);
      save.coins++;
      session.persistSave(save, true);
      assert.equal(savedCoins(store), 140);
    } finally { session.releaseSaveWriter(); }
  });
});

test("busy and rejected lock requests cannot migrate or replace backups", async () => {
  const store = new MemoryStorage();
  store.setItem(SAVE_KEY, "{old-damaged-save");
  store.setItem(LEGACY_SAVE_KEY, JSON.stringify({ best: 642, coins: 310 }));
  await withMockStorage(store, async () => {
    const locks = new ExclusiveLocks();
    locks.held = true;
    const busy = await newSession();
    const rejected = await newSession();
    await busy.acquireSaveWriter(locks);
    await rejected.acquireSaveWriter({ request: () => Promise.reject(new Error("lock denied")) });
    for (const session of [busy, rejected]) {
      const save = session.loadSave();
      assert.equal(save.coins, 310);
      assert.equal(session.getSaveReport().preserveRawPrimary, true);
      save.coins--;
      session.persistSave(save, true);
      assert.equal(store.getItem(SAVE_KEY), "{old-damaged-save");
      assert.equal(store.getItem(SAVE_BACKUP_KEY), null);
    }
    assert.equal(busy.getSaveReport().writeConflict, true);
    assert.equal(rejected.getSaveReport().writeFailed, true);
  });
});

test("abandoning a pending lock request does not grant late write permission", async () => {
  const store = new MemoryStorage();
  await withMockStorage(store, async () => {
    const session = await newSession();
    let grant!: () => void;
    const ready = session.acquireSaveWriter({
      request: (_name, _options, callback) => new Promise((resolve) => {
        grant = () => resolve(callback({} as Lock));
      }),
    });
    session.releaseSaveWriter();
    await ready;
    grant();
    const save = session.loadSave();
    save.coins++;
    session.persistSave(save, true);
    assert.equal(store.writes, 0);
  });
});

test("wheelie targets survive a reload and award once at their saved threshold", async () => {
  const store = new MemoryStorage();
  const save = defaultSave();
  save.missions = [
    { id: "wheelie-3.5", kind: "wheelie", target: 3.5, reward: 50, progress: 0, done: false },
    { id: "distance-300", kind: "distance", target: 300, reward: 35, progress: 300, done: true },
    { id: "coins-15", kind: "coins", target: 15, reward: 32, progress: 0, done: false },
  ];
  store.setItem(SAVE_KEY, JSON.stringify(save));
  await withMockStorage(store, async (session) => {
    const loaded = session.loadSave();
    const tracker = new MissionTracker(loaded.missions);
    const progress = { distance: 0, flips: 0, perfect: 0, coins: 0, wheelie: 3, stage: 0 };
    assert.equal(tracker.update(progress).length, 0);
    assert.deepEqual(tracker.update({ ...progress, wheelie: 3.5 }).map(({ reward }) => reward), [50]);
    assert.equal(tracker.update({ ...progress, wheelie: 3.5 }).length, 0);
    session.persistSave(loaded, true);
    const nextTab = await newSession();
    assert.equal(nextTab.loadSave().missions[0]?.target, 3.5);
    assert.equal(nextTab.loadSave().missions[0]?.done, true);
    assert.equal(nextTab.loadSave().missions[1]?.done, true);
    for (const target of [3, 4]) {
      const prior = structuredClone(save);
      prior.missions[0]!.target = target;
      store.setItem(SAVE_KEY, JSON.stringify(prior));
      assert.equal((await newSession()).loadSave().missions[0]?.target, target);
    }
  });
});

test("map records hydrate separately, derive mileage unlocks and quarantine foreign or target ghosts", async () => {
  const store = new MemoryStorage();
  const rec = new GhostRecorder();
  rec.reset({ mode: "standard", mapId: "medley", seed: 0, vehicleId: "rally" });
  for (let i = 0; i <= 660; i++) rec.tick(0.15, 6 + i, -0.8, 0);
  const pb = rec.finish(660, 666, -0.8, 0)!;
  store.setItem(SAVE_KEY, JSON.stringify({
    ...defaultSave(), selectedMap: "canyon", unlockedMaps: ["medley", "fake", "cavern"],
    mapBests: { alpine: 660, medley: 660, fake: 9999, glacier: -1 }, best: 10000,
    mapSprintBests: { glacier: 40000, summit: 1 }, autoNitroAssist: true,
    mapGhosts: { medley: pb, alpine: pb, glacier: { ...pb, targetOnly: true } },
  }));
  await withMockStorage(store, (session) => {
    const save = session.loadSave();
    assert.deepEqual(save.mapBests, { alpine: 660, medley: 660 });
    assert.equal(save.best, 660);
    assert.deepEqual(save.unlockedMaps, ["alpine", "glacier", "medley", "cavern"]);
    assert.equal(save.selectedMap, "alpine");
    assert.equal(save.autoNitroAssist, true);
    assert.deepEqual(save.mapSprintBests, { glacier: 40000 });
    assert.deepEqual(Object.keys(save.mapGhosts), ["medley"]);
    assert.ok(save.mapGhosts.medley!.frames.length <= 240 * 3);
    assert.equal(save.mapGhosts.medley!.duration, pb.duration);
    for (const key of ["mapGhosts.alpine", "mapBests.fake", "mapBests.glacier", "mapSprintBests.summit", "selectedMap"]) {
      assert.ok(session.getSaveReport().repairedFields.includes(key));
    }
    save.selectedMap = "medley";
    session.persistSave(save, true);
    assert.deepEqual(session.loadSave(), save);
  });
});

test("invalid controls and inconsistent sprint ghosts never overwrite legitimate settings or times", async () => {
  const store = new MemoryStorage();
  const sprintDate = "2026-12-18";
  const seed = sprintSeedFor(sprintDate);
  const rec = new GhostRecorder();
  rec.reset({ mode: "sprint", mapId: dailyMapFor(seed, sprintDate), seed, dateKey: sprintDate, vehicleId: dailyVehicleFor(seed, sprintDate) });
  for (let i = 0; i < 300; i++) rec.tick(0.15, 6 + 800 * i / 299, -0.8, 0);
  const sprintGhost = rec.finish(800, 806, -0.8, 0)!;
  for (const ms of [44000, 45000, 46000]) {
    store.setItem(SAVE_KEY, JSON.stringify({ ...defaultSave(), autoNitroAssist: "yes", sprintDate, sprintBestMs: ms, sprintGhost }));
    await withMockStorage(store, (session) => {
      const save = session.loadSave();
      assert.equal(save.sprintBestMs, ms);
      assert.equal(Boolean(save.sprintGhost), ms === 45000);
      assert.equal(save.autoNitroAssist, false);
      assert.ok(session.getSaveReport().repairedFields.includes("autoNitroAssist"));
    });
  }

  store.setItem(SAVE_KEY, JSON.stringify({ ...defaultSave(), boostPos: { inset: 88.4, lift: 42.6 } }));
  await withMockStorage(store, (session) => {
    const save = session.loadSave();
    assert.deepEqual(save.boostPos, { inset: 88, lift: 43 });
    assert.equal(session.getSaveReport().repairedFields.includes("boostPos"), false);
  });

  for (const bad of ["10,20", { inset: -5, lift: 30 }, { inset: 40, lift: 999 }]) {
    store.setItem(SAVE_KEY, JSON.stringify({ ...defaultSave(), boostPos: bad }));
    await withMockStorage(store, (session) => {
      const save = session.loadSave();
      assert.equal(save.boostPos, undefined);
      assert.ok(session.getSaveReport().repairedFields.includes("boostPos"));
    });
  }
});

test("v6.2 expansion keeps ruleset 5 progress intact and repairs invalid trials, liveries and mode bests", async () => {
  const store = new MemoryStorage();
  // A v6.1 save without v6.2 fields loads cleanly with zero repairedFields and preserves all records.
  const v61 = {
    ruleset: CURRENT_RULESET,
    coins: 720,
    mapBests: { alpine: 680, glacier: 520 },
    mapSprintBests: { alpine: 42100 },
    unlockedParts: ["stock", "standard", "studs"],
    equippedParts: { rally: { tire: "studs", mod: "standard" } },
  };
  store.setItem(SAVE_KEY, JSON.stringify(v61));
  await withMockStorage(store, (session) => {
    const save = session.loadSave();
    assert.deepEqual(session.getSaveReport().repairedFields, []);
    assert.equal(session.getSaveReport().recordsReset, false);
    assert.deepEqual(save.mapBests, { alpine: 680, glacier: 520 });
    assert.deepEqual(save.trialMedals, {});
    assert.deepEqual(save.mapRogueliteBests, {});
    assert.deepEqual(save.mapChaseBests, {});
    // Alpine 680m >= 600m unlocks rally rescue livery, Glacier 520m >= 500m unlocks crawler rescue livery.
    assert.ok(save.unlockedLiveries.rally.includes("rescue"));
    assert.ok(save.unlockedLiveries.crawler.includes("rescue"));
    assert.equal(save.equippedLivery.rally, "factory");
  });

  // Invalid trial keys/tiers, unowned liveries and bad roguelite/chase bests are safely repaired.
  store.setItem(SAVE_KEY, JSON.stringify({
    ...defaultSave(),
    trialMedals: { "C-01": "gold", "S-06": "ace", "Z-99": "gold", "C-02": "diamond" },
    unlockedLiveries: { rally: ["factory", "carbon", "neon"], fake: ["ace"] },
    equippedLivery: { rally: "carbon", moto: "ace", bad: "factory" },
    mapRogueliteBests: { alpine: 1450, bogus: 999, glacier: -5 },
    mapChaseBests: { fjord: 920, cavern: "NaN" },
  }));
  await withMockStorage(store, (session) => {
    const save = session.loadSave();
    const repaired = session.getSaveReport().repairedFields;
    assert.deepEqual(save.trialMedals, { "C-01": "gold", "S-06": "ace" });
    assert.deepEqual(save.unlockedLiveries.rally, ["factory", "carbon"]);
    assert.equal(save.equippedLivery.rally, "carbon");
    assert.equal(save.equippedLivery.moto, "factory");
    assert.deepEqual(save.mapRogueliteBests, { alpine: 1450 });
    assert.deepEqual(save.mapChaseBests, { fjord: 920 });
    // Roguelite and chase bests never inflate save.best or unlock standard maps.
    assert.equal(save.best, 0);
    assert.equal(save.unlockedMaps.includes("fjord"), false);
    for (const field of [
      "trialMedals.Z-99",
      "trialMedals.C-02",
      "unlockedLiveries.rally",
      "unlockedLiveries.fake",
      "equippedLivery.moto",
      "equippedLivery.bad",
      "mapRogueliteBests.bogus",
      "mapRogueliteBests.glacier",
      "mapChaseBests.cavern",
    ]) {
      assert.ok(repaired.includes(field), `Expected repaired field: ${field}`);
    }
  });
});
