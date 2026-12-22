import test from "node:test";
import assert from "node:assert/strict";
import {
  CRASH_SETTLE_TIME,
  CURRENT_RULESET,
  CURRENT_TERRAIN_VERSION,
  DAILY_RECORD_BOUNTY,
  GOAL_STEP,
  HOP_COOLDOWN,
  LUNAR_THRUST_COST,
  MAX_LINEAR_SPEED,
  NITRO_PICKUP_TIME,
  RESCUE_FUEL_COST,
  SAVE_KEY,
  START_X,
  deriveVehicleStats,
} from "../src/constants.ts";
import { StuntSystem } from "../src/game/StuntSystem.ts";
import { decodeChallengeCode, GhostRecorder, encodeGhostCode, ghostTerrainVersion } from "../src/ghost/GhostSystem.ts";
import { resetLiveTuning, setLiveTuningField } from "../src/physics/tuning.ts";
import { PosterGenerator, type PosterData } from "../src/ui/PosterGenerator.ts";
import { GarageModal } from "../src/ui/GarageModal.ts";
import { VehicleRenderer, type VehicleVisual } from "../src/render/VehicleRenderer.ts";
import { MAP_ORDER, MAPS } from "../src/physics/maps.ts";
import { recommendedParts } from "../src/physics/parts.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { getWorldMap, getWorldTerrainVersion } from "../src/physics/terrain.ts";
import { acquireSaveWriter, defaultSave, releaseSaveWriter } from "../src/storage.ts";
import type { GameSave } from "../src/types.ts";

class Events {
  private listeners = new Map<string, Array<(event: Event) => void>>();

  addEventListener(type: string, callback: (event: Event) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(callback);
    this.listeners.set(type, list);
  }

  dispatch(type: string, properties: Record<string, unknown> = {}): Event {
    const event = new Event(type, { cancelable: true });
    for (const [key, value] of Object.entries({ target: this, currentTarget: this, ...properties })) {
      Object.defineProperty(event, key, { value });
    }
    for (const callback of this.listeners.get(type) ?? []) callback(event);
    return event;
  }
}

function browserFixture() {
  let paints = 0;
  let reducedMotion = true;
  let instant = Date.parse("2026-11-22T23:59:58Z");
  const storage = new Map([[SAVE_KEY, JSON.stringify({
    ruleset: CURRENT_RULESET, coins: 500,
    dailyDate: "2026-11-22", dailyBest: 200, dailyFirstClaimed: true,
    missions: [
      { id: "wheelie-3.5", kind: "wheelie", target: 3.5, reward: 50, progress: 0, done: false },
      { id: "distance-300", kind: "distance", target: 300, reward: 35, progress: 0, done: false },
      { id: "stage-500", kind: "stage", target: 500, reward: 45, progress: 0, done: false },
    ],
  })]]);
  const noop = () => {};
  const gradient = { addColorStop: noop };
  const query = Object.defineProperty(new Events(), "matches", { get: () => reducedMotion });
  const raf = new Map<number, FrameRequestCallback>();
  const timers = new Map<number, () => void>();
  let nextId = 1;
  let timestamp = 100;

  class Element extends Events {
    private classes = new Set<string>();
    readonly classList = {
      add: (name: string) => this.classes.add(name),
      remove: (name: string) => this.classes.delete(name),
      contains: (name: string) => this.classes.has(name),
      toggle: (name: string, on: boolean) => on ? this.classes.add(name) : this.classes.delete(name),
    };
    readonly tagName: string;
    readonly styleProps = new Map<string, string>();
    readonly style = {
      setProperty: (key: string, value: string) => { this.styleProps.set(key, value); },
    };
    readonly dataset: Record<string, string> = {};
    readonly children: Element[] = [];
    disabled = false;
    readonly isConnected = true;
    readonly offsetWidth = 20;
    readonly values = new Map<string, string>();
    private readonly queries = new Map<string, Element>();
    parentElement: Element | null = null;
    rect = { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 80 };
    textContent = "";
    private _innerHTML = "";
    get innerHTML() { return this._innerHTML; }
    set innerHTML(value: string) {
      this._innerHTML = value;
      if (value === "") this.children.length = 0;
    }
    value = "";
    hidden = false;
    inert = false;
    width = 1200;
    height = 630;

    readonly id: string;

    constructor(id = "") {
      super();
      this.id = id;
      this.tagName = id.endsWith("Btn") ? "BUTTON" : id.endsWith("Range") ? "INPUT" : "DIV";
      if (id.endsWith("Overlay")) this.classes.add("is-hidden");
    }

    getBoundingClientRect() { return this.rect; }

    getContext() {
      const context = {
        getTransform: () => ({ a: 1, b: 0 }),
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
        createPattern: () => null,
        createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
        measureText: (text: string) => ({ width: text.length * 8 }),
        setTransform: this.id === "scene" ? () => paints++ : noop,
      };
      return new Proxy(context, { get: (target, key) => Reflect.get(target, key) ?? noop });
    }

    setAttribute(key: string, value: string) { this.values.set(key, value); }
    removeAttribute(key: string) { this.values.delete(key); }
    closest(selector: string) {
      if (selector === ".hud-tools") return ["muteBtn", "fovBtn", "hudFullscreenBtn", "pauseBtn"].includes(this.id) ? this : null;
      return (this.classes.has("is-hidden") || this.inert) ? this : null;
    }
    querySelector(selector = "") {
      let match = this.queries.get(selector);
      if (!match) {
        match = new Element();
        this.queries.set(selector, match);
      }
      return match;
    }
    querySelectorAll(selector: string) {
      return selector === ".upgrade-pip" ? Array.from({ length: 10 }, () => new Element()) : [];
    }
    appendChild(child: Element) { this.children.push(child); return child; }
    contains(other: Element) { return this === other; }
    focus() { document.activeElement = this; }
    blur() { if (document.activeElement === this) document.activeElement = document.body; }
    click(detail = 0) { return this.dispatch("click", { detail }); }
  }

  const nodes = new Map<string, Element>();
  const node = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, new Element(id));
    return nodes.get(id)!;
  };
  const body = node("body");
  const document = Object.assign(new Events(), {
    body, activeElement: body, hidden: false,
    createElement: (tag: string) => new Element(tag), getElementById: node,
  });
  const window = Object.assign(new Events(), {
    innerWidth: 390, innerHeight: 844, devicePixelRatio: 2,
    matchMedia: () => query,
    setTimeout(callback: () => void, delay = 0) {
      const id = nextId++;
      // Keep focus restoration controllable. Toast expiration is irrelevant here.
      if (delay < 100) timers.set(id, callback);
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
    setInterval: noop,
  });
  const RealDate = Date;
  const location = { href: "https://ridge-run.test/", hash: "" };
  const globals = {
    document, window, location, HTMLElement: Element,
    performance: { now: () => timestamp },
    Path2D: class { moveTo() {} lineTo() {} closePath() {} },
    Date: class extends RealDate {
      constructor(...args: [string?]) { super(args.length ? args[0]! : instant); }
      static now() { return instant; }
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    requestAnimationFrame(callback: FrameRequestCallback) { raf.set(nextId, callback); return nextId++; },
    cancelAnimationFrame(id: number) { raf.delete(id); },
  };
  const original = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  return {
    body, document, node, window, location,
    tick(ms = 1000 / 60 + 0.001) {
      const before = paints;
      timestamp += ms;
      for (const [id, callback] of [...raf]) if (raf.delete(id)) callback(timestamp);
      return { paints: paints - before, pending: raf.size };
    },
    focusTimers() {
      for (const [id, callback] of [...timers]) if (timers.delete(id)) callback();
    },
    key(code: string, target = document.activeElement) {
      return window.dispatch("keydown", { code, target, repeat: false });
    },
    keyUp(code: string) { window.dispatch("keyup", { code }); },
    setReduced(value: boolean) { reducedMotion = value; query.dispatch("change"); },
    advanceClock(ms: number) { instant += ms; },
    save: (): GameSave => JSON.parse(storage.get(SAVE_KEY)!),
    restore() {
      for (const [key, descriptor] of original) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test("game entry coalesces end and restart frames, keeps UTC entry dates and routes focused buttons", async t => {
  const h = browserFixture();
  const originalSolve = VehiclePhysics.prototype.solve;
  let forceFinish = false;
  let driveLimit = 240.2;
  let rolloverAt: number | undefined;
  let draining = false;
  let deadEngineSteps = 0;
  let balancing = false;
  let balancedSteps = 0;
  let steps = 0;
  let gasSteps = 0;
  VehiclePhysics.prototype.solve = function (dt, input) {
    assert.equal(dt, GOAL_STEP);
    steps++;
    if (input.throttle) gasSteps++;
    let crashed = false;
    if (forceFinish) {
      this.car.crashed = true;
      this.car.crashTimer = 10;
    } else if (rolloverAt !== undefined) {
      this.car.x = START_X + rolloverAt;
      this.car.vx = 0;
      this.car.vy = 0;
      crashed = this.forceCrash();
      rolloverAt = undefined;
    } else if (this.car.crashed) {
      // The wreck stays in place while the real crash timer runs.
    } else if (draining) {
      this.car.vx = input.canDrive ? MAX_LINEAR_SPEED : 0;
      if (!input.canDrive) {
        assert.equal(input.throttle, false);
        deadEngineSteps++;
      }
    } else if (balancing) {
      balancedSteps++;
      this.car.angle = -0.5;
      this.car.vx = 5;
      this.car.contact[0] = true;
      this.car.contactCount = 1;
    } else {
      if (this.car.x < START_X + driveLimit) {
        this.car.x = Math.min(START_X + driveLimit, this.car.x + 36 * dt);
      }
      this.car.y = -15;
    }
    return { nitroActive: false, gliding: false, wheelieAssist: false,
      wasGrounded: balancing, grounded: balancing, wasWheelGrounded: balancing, wheelGrounded: balancing,
      bodyContact: false, crashed, impacts: [] };
  };

  try {
    await acquireSaveWriter(null);
    await import("../src/main.ts");
    assert.deepEqual(h.tick(), { paints: 1, pending: 0 });
    h.node("prevStageBtn").click();
    assert.equal(h.node("previewName").textContent, "高空月面");
    h.node("prevStageBtn").click();
    assert.equal(h.node("previewName").textContent, "火山裂谷");
    h.node("prevStageBtn").click();
    assert.equal(h.node("previewName").textContent, "断裂索道");
    assert.equal(h.node("previewStage").textContent, "未解锁");
    assert.equal(h.node("startLabel").textContent, "查看解锁");
    assert.equal(getWorldMap(), "trestle");
    h.key("KeyD", h.body);
    assert.equal(h.node("mapOverlay").classList.contains("is-hidden"), false);
    assert.equal(h.node("gasBtn").classList.contains("is-pressed"), false);
    assert.equal(h.node("mapList").children.length, MAP_ORDER.length);
    assert.match(h.node("mapRecommendation").textContent, /原厂全地形胎.*强化防滚架/);
    assert.equal(h.save().coins, 500);
    h.key("ArrowLeft", h.body);
    assert.equal(getWorldMap(), "fjord");
    assert.equal(h.node("previewName").textContent, "风暴峡湾");
    assert.match(h.node("mapRecommendation").textContent, /竞速半热熔胎.*空气动力尾翼/);
    h.key("ArrowLeft", h.body);
    assert.equal(getWorldMap(), "cavern");
    h.key("ArrowLeft", h.body);
    assert.equal(getWorldMap(), "medley");
    h.key("Escape");
    assert.equal(getWorldMap(), "trestle");
    assert.equal(h.save().coins, 500);
    assert.deepEqual(h.tick(), { paints: 1, pending: 0 });
    h.node("nextStageBtn").click();
    h.node("nextStageBtn").click();
    h.node("nextStageBtn").click();
    assert.equal(h.node("previewName").textContent, "晨雾松林");
    assert.equal(h.node("startLabel").textContent, "发车出发");
    h.location.hash = "#challenge=RRQ.s.cavern.rally.200";
    h.window.dispatch("hashchange");
    h.node("challengeStartBtn").click();
    assert.equal(h.node("mapOverlay").classList.contains("is-hidden"), false);
    assert.equal(h.save().selectedMap, "alpine");
    h.node("mapConfirmBtn").click();
    assert.equal(h.save().coins, 100);
    assert.equal(h.save().selectedMap, "cavern");
    h.node("challengeStartBtn").click();
    assert.equal(getWorldMap(), "cavern");
    h.key("Escape", h.body);
    h.node("pauseHomeBtn").click();
    h.node("challengeClearBtn").click();
    for (const preview of ["fjord", "trestle", "volcano", "lunar", "alpine"]) {
      h.node("nextStageBtn").click();
      assert.equal(getWorldMap(), preview);
      assert.equal(h.save().selectedMap, preview === "alpine" ? "alpine" : "cavern");
    }
    assert.equal(h.save().selectedMap, "alpine");
    const boost = h.node("boostBtn");
    const assist = h.node("settingsNitroBtn");
    assert.equal(boost.hidden, false);
    h.node("settingsBtn").click();
    assist.click();
    assert.equal(assist.values.get("aria-pressed"), "true");
    assert.equal(h.save().autoNitroAssist, true);
    assert.equal(boost.hidden, true);
    assist.click();
    assert.equal(h.save().autoNitroAssist, false);
    assert.equal(boost.hidden, false);
    h.key("Escape");
    h.node("missionsBtn").click();
    assert.equal(h.node("pitOverlay").classList.contains("is-hidden"), false);
    assert.equal(h.node("missionsPanel").hidden, false);
    assert.equal(h.node("guidePanel").hidden, true);
    assert.match(h.node("missionBoardList").innerHTML, /长途奔袭/);
    h.key("Enter", h.body);
    assert.equal(h.node("intro").classList.contains("is-hidden"), false);
    h.key("Escape");
    assert.equal(h.node("pitOverlay").classList.contains("is-hidden"), true);
    h.node("nextStageBtn").click();
    h.node("dailyBtn").click();
    assert.match(h.node("stageChip").textContent, /STAGE 01/);
    assert.ok(h.node("toastDetail").textContent.includes(MAPS[getWorldMap()].name));
    assert.equal(getWorldTerrainVersion(), CURRENT_TERRAIN_VERSION);
    assert.equal(h.tick().paints, 1);
    for (let i = 0; i < 20; i++) h.tick();
    const firstRunDistance = h.node("distanceValue").textContent;
    assert.ok(Number(firstRunDistance) > 0);
    h.key("KeyR", h.body);
    h.keyUp("KeyR");
    assert.equal(h.node("distanceValue").textContent, firstRunDistance);
    assert.match(h.node("toastMain").textContent, /再按一次 R/);
    h.key("KeyR", h.body);
    h.keyUp("KeyR");
    assert.equal(h.node("distanceValue").textContent, "0");
    assert.equal(h.save().totalDistance, Number(firstRunDistance), "confirmed restart banks the previous peak");
    const initialSteps = steps;
    for (let i = 0; i < 410; i++) assert.equal(h.tick().paints, 1);
    assert.equal(steps - initialSteps, 820);

    h.advanceClock(5000);
    h.location.hash = "#challenge=invalid";
    h.window.dispatch("hashchange");
    assert.equal(h.save().dailyDate, "2026-11-22");
    assert.equal(h.save().dailyFirstClaimed, true);
    forceFinish = true;
    assert.deepEqual(h.tick(), { paints: 1, pending: 1 });
    assert.deepEqual(h.tick(), { paints: 1, pending: 1 });
    assert.equal(h.node("resultBounty").textContent, `+${DAILY_RECORD_BOUNTY}`);
    assert.equal(h.save().dailyBest, 240);
    assert.equal(h.save().totalDistance, Number(firstRunDistance) + 240);
    assert.equal(h.save().dailyGhost?.mapId, getWorldMap());
    assert.equal(h.save().dailyGhost?.dateKey, "2026-11-22");
    assert.equal(decodeChallengeCode(h.node("posterCodeOutput").value)?.dateKey, "2026-11-22");
    h.window.dispatch("hashchange");
    assert.equal(h.save().dailyDate, "2026-11-22");

    forceFinish = false;
    h.node("againBtn").click();
    assert.deepEqual(h.tick(), { paints: 1, pending: 1 });
    assert.equal(h.save().dailyDate, "2026-11-23");
    assert.equal(h.save().dailyBest, 0);
    assert.equal(h.save().totalDistance, Number(firstRunDistance) + 240, "again does not bank a settled run twice");
    // The daily board keeps riding the route it was seeded with; the v3 ridge
    // only takes over the daily slot from the next UTC boundary onward, so a
    // board that already has entries is never re-cut mid-day.
    assert.equal(getWorldTerrainVersion(), CURRENT_TERRAIN_VERSION);

    const mute = h.node("muteBtn");
    mute.focus();
    assert.equal(h.key("Enter").defaultPrevented, false);
    assert.equal(h.key("Space").defaultPrevented, false);
    h.tick();
    assert.equal(gasSteps, 0);
    mute.click(0);
    assert.equal(h.document.activeElement, mute);
    mute.click(1);
    assert.equal(h.document.activeElement, h.body);
    assert.equal(h.key("Space").defaultPrevented, true);
    h.tick();
    assert.ok(gasSteps > 0);
    h.keyUp("Space");

    const gasPedal = h.node("gasBtn");
    const brakePedal = h.node("brakeBtn");
    gasPedal.dispatch("pointerdown", { pointerId: 1 });
    gasPedal.dispatch("pointerdown", { pointerId: 2 });
    brakePedal.dispatch("pointerdown", { pointerId: 3 });
    for (const key of ["ShiftLeft", "ShiftRight", "KeyW", "ArrowUp"]) {
      h.key(key, h.node("introFovRange"));
      assert.equal(boost.classList.contains("is-pressed"), false);
      h.key(key, h.body);
      assert.equal(boost.classList.contains("is-pressed"), true);
      h.keyUp(key);
      assert.equal(boost.classList.contains("is-pressed"), false);
    }
    boost.dispatch("pointerdown", { pointerId: 4 });
    boost.dispatch("pointerdown", { pointerId: 5 });
    boost.dispatch("lostpointercapture", { pointerId: 4 });
    assert.equal(boost.classList.contains("is-pressed"), true);
    boost.dispatch("pointercancel", { pointerId: 5 });
    assert.equal(boost.classList.contains("is-pressed"), false);
    boost.parentElement = h.node("controls");
    h.node("controls").rect = { left: 0, top: 740, right: 390, bottom: 844, width: 390, height: 104 };
    boost.rect = { left: 260, top: 650, right: 320, bottom: 710, width: 60, height: 60 };
    boost.dispatch("pointerdown", { pointerId: 7, clientX: 290, clientY: 680 });
    boost.dispatch("pointermove", { pointerId: 7, clientX: 300, clientY: 672 });
    boost.dispatch("pointerup", { pointerId: 7 });
    assert.equal(h.save().boostPos, undefined, "minor thumb wobble below drag threshold must not move boost button");
    boost.dispatch("pointerdown", { pointerId: 8, clientX: 290, clientY: 680 });
    boost.dispatch("pointermove", { pointerId: 8, clientX: 250, clientY: 640 });
    boost.dispatch("pointerup", { pointerId: 8 });
    assert.deepEqual(h.save().boostPos, { inset: 110, lift: 70 });
    assert.equal(boost.styleProps.get("--boost-inset"), "110px");
    assert.equal(boost.styleProps.get("--boost-lift"), "70px");
    boost.dispatch("pointerdown", { pointerId: 6 });
    const beforePedals = gasSteps;
    h.tick();
    assert.equal(gasSteps, beforePedals, "both pedals keep ground braking priority");
    brakePedal.dispatch("pointercancel", { pointerId: 3 });
    gasPedal.dispatch("lostpointercapture", { pointerId: 1 });
    h.tick();
    assert.ok(gasSteps > beforePedals, "releasing one finger must retain the other");
    assert.equal(gasPedal.classList.contains("is-pressed"), true);
    h.window.dispatch("blur");
    assert.equal(boost.classList.contains("is-pressed"), false);
    const afterBlur = gasSteps;
    h.tick();
    assert.equal(gasSteps, afterBlur);
    assert.equal(gasPedal.classList.contains("is-pressed"), false);

    const pause = h.node("pauseBtn");
    pause.focus();
    assert.equal(h.key("NumpadEnter").defaultPrevented, false);
    pause.click(0);
    h.focusTimers();
    assert.equal(h.document.activeElement, h.node("resumeBtn"));
    const beforePause = steps;
    assert.deepEqual(h.tick(), { paints: 1, pending: 0 });
    assert.deepEqual(h.tick(10_000), { paints: 0, pending: 0 });
    h.node("resumeBtn").click();
    h.focusTimers();
    assert.equal(h.document.activeElement, pause);
    h.tick();
    assert.equal(steps, beforePause);
    h.tick();
    assert.equal(steps, beforePause + 2);

    h.document.hidden = true;
    h.document.dispatch("visibilitychange");
    assert.deepEqual(h.tick(10_000), { paints: 0, pending: 0 });
    h.document.hidden = false;
    h.document.dispatch("visibilitychange");
    assert.deepEqual(h.tick(), { paints: 1, pending: 0 });
    const beforeHome = h.save().totalDistance;
    const peakBeforeHome = Number(h.node("distanceValue").textContent);
    h.node("pauseHomeBtn").click();
    assert.ok(peakBeforeHome > 0);
    assert.equal(h.save().totalDistance, beforeHome + peakBeforeHome);
    assert.deepEqual(h.tick(), { paints: 1, pending: 0 });
    h.setReduced(false);
    assert.deepEqual(h.tick(), { paints: 1, pending: 1 });
    h.setReduced(true);
    assert.deepEqual(h.tick(), { paints: 1, pending: 0 });

    const recorder = new GhostRecorder();
    recorder.reset({ mode: "standard", mapId: "alpine", seed: 0, vehicleId: "rally" });
    recorder.tick(0.15, START_X, 0, 0);
    recorder.tick(0.15, START_X + 4, -0.8, 0);
    h.location.hash = `#challenge=${encodeGhostCode(recorder.finish(4, START_X + 4, -0.8, 0)!)}`;
    h.window.dispatch("hashchange");
    h.node("challengeStartBtn").click();
    assert.equal(getWorldTerrainVersion(), CURRENT_TERRAIN_VERSION);
    h.location.hash = "";
    h.window.dispatch("hashchange");
    h.key("Escape", h.body);
    h.node("pauseRestartBtn").click();
    assert.equal(getWorldTerrainVersion(), CURRENT_TERRAIN_VERSION);
    assert.match(h.node("modeChip").textContent, /战书/);

    h.tick();
    balancing = true;
    const tickMs = GOAL_STEP * 1000 + 0.0001;
    const targetSteps = Math.round(3.5 / GOAL_STEP);
    for (let i = 0; i < targetSteps - 1; i++) h.tick(tickMs);
    assert.equal(balancedSteps, targetSteps - 1);
    assert.equal(h.save().missions[0]?.done, false);
    h.tick(tickMs);
    assert.equal(balancedSteps, targetSteps);
    assert.equal(h.save().missions[0]?.done, true);
    assert.equal(h.save().missions[0]?.progress, 3.5);
    const afterClaim = h.save().coins;
    h.tick(tickMs);
    assert.equal(h.save().coins, afterClaim);

    const crashAndSettle = (at: number) => {
      rolloverAt = at;
      h.tick(tickMs);
      for (let step = 0; step <= Math.ceil(CRASH_SETTLE_TIME / GOAL_STEP); step++) h.tick(tickMs);
    };
    const verifyRescue = (capacity: number) => {
      // Let the solver stub drive up to the test stretch before forcing a
      // rollover, keeping the sampled ghost trajectory within its limits.
      for (let frame = 0; frame < 150; frame++) h.tick(50);
      const before = Number.parseInt(h.node("fuelValue").textContent, 10);
      const result = h.node("overOverlay");
      crashAndSettle(271.8);
      assert.equal(result.classList.contains("is-hidden"), true, "the first rollover keeps the run going");
      assert.match(h.node("toastMain").textContent, /山脊救援/);
      assert.equal(h.node("distanceValue").textContent, "271", "the moved car keeps the peak distance");
      const after = Number.parseInt(h.node("fuelValue").textContent, 10);
      assert.ok(Math.abs(before - after - RESCUE_FUEL_COST * 100 / capacity) <= 1);
      crashAndSettle(278.5);
      assert.equal(result.classList.contains("is-hidden"), false, "a second rollover settles the run");
      assert.equal(h.node("resultRunStatus").textContent, "翻车 · 救援已用 1/1");
      const shared = decodeChallengeCode(h.node("posterCodeOutput").value);
      assert.equal(shared?.distance, 278);
      assert.ok(shared);
      assert.equal(ghostTerrainVersion(shared), getWorldTerrainVersion());
    };

    balancing = false;
    verifyRescue(deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 }).fuelCapacity);
    h.node("homeBtn").click();
    h.advanceClock(24 * 60 * 60 * 1000);
    h.node("dailyBtn").click();
    assert.equal(getWorldTerrainVersion(), CURRENT_TERRAIN_VERSION);
    verifyRescue(deriveVehicleStats({ engine: 5, suspension: 5, tires: 5, fuel: 5 }).fuelCapacity);
    h.node("homeBtn").click();
    h.advanceClock(18 * 24 * 60 * 60 * 1000);
    h.node("dailyBtn").click();
    assert.equal(getWorldTerrainVersion(), CURRENT_TERRAIN_VERSION);
    h.node("homeBtn").click();
    h.key("KeyD", h.body);
    assert.equal(h.node("intro").classList.contains("is-hidden"), true);
    assert.equal(gasPedal.classList.contains("is-pressed"), true);
    const oldGas = gasSteps;
    h.tick(); h.tick();
    assert.ok(gasSteps > oldGas, "quick launch carries the pressed key into the first race step");
    h.keyUp("KeyD");
    assert.equal(gasPedal.classList.contains("is-pressed"), false);
    verifyRescue(deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 }).fuelCapacity);

    h.node("againBtn").click();
    draining = true;
    h.key("Space", h.body);
    for (let i = 0; i < 900 && h.node("overOverlay").classList.contains("is-hidden"); i++) h.tick(50);
    assert.ok(deadEngineSteps > 0, "the actual solver input cuts throttle on fuel exhaustion");
    assert.equal(h.node("fuelValue").textContent, "0%");
    assert.equal(h.node("resultRunStatus").textContent, "燃油耗尽 · 救援未用 0/1");
    draining = false;
    h.node("homeBtn").click();
    const prior = h.save();
    h.node("sprintBtn").click();
    const board = h.save().sprintDate;
    const course = getWorldMap();
    assert.ok(h.node("toastDetail").textContent.includes(MAPS[course].name));
    const poster = PosterGenerator.prototype.render;
    const posters: PosterData[] = [];
    PosterGenerator.prototype.render = async function (data) { posters.push(data); };
    const report = async () => {
      h.node("posterBtn").click();
      await Promise.resolve();
      h.node("posterCloseBtn").click();
      return posters.at(-1)!;
    };
    const finishRun = () => {
      for (let i = 0; i < 550 && h.node("overOverlay").classList.contains("is-hidden"); i++) h.tick(50);
      assert.equal(h.node("overOverlay").classList.contains("is-hidden"), false);
    };
    try {
      h.tick(); h.tick();
      forceFinish = true;
      finishRun();
      forceFinish = false;
      assert.equal(h.save().sprintBestMs, 0);
      assert.equal(h.save().sprintFinishes, 0, "DNF cannot count toward the slicks");
      const distanceBeforeSprint = h.save().totalDistance;
      assert.equal((await report()).qrCode, "");
      h.node("againBtn").click();
      driveLimit = 800;
      h.tick(); h.tick();
      h.advanceClock(86400000);
      finishRun();
      const sprint = h.save();
      assert.equal(sprint.sprintDate, board);
      assert.equal(sprint.totalDistance, distanceBeforeSprint + 800);
      assert.equal(sprint.sprintFinishes, 1);
      assert.equal(sprint.sprintGhost?.mapId, course);
      assert.equal(sprint.sprintBestMs, sprint.mapSprintBests[course]);
      assert.ok(sprint.sprintBestMs > 0);
      assert.deepEqual(sprint.mapBests, prior.mapBests);
      assert.deepEqual(sprint.unlockedMaps, prior.unlockedMaps);
      const card = await report();
      assert.equal(decodeChallengeCode(card.qrCode!)?.mapId, course);
      assert.equal(decodeChallengeCode(card.challengeCode)?.dateKey, board);
      assert.deepEqual(card.visual, {
        upgrades: { engine: 5, suspension: 5, tires: 5, fuel: 5 },
        parts: recommendedParts(course),
        livery: "factory",
      });
      h.node("homeBtn").click();
      assert.notEqual(h.save().sprintDate, board);
      assert.equal(h.save().sprintBestMs, 0);
      assert.deepEqual(h.save().mapSprintBests, sprint.mapSprintBests);
      h.node("sprintBtn").click();
      h.tick(); h.tick();
      h.node("pauseBtn").click();
      setLiveTuningField("gravity", 8);
      resetLiveTuning();
      h.node("resumeBtn").click();
      finishRun();
      assert.equal(h.save().sprintBestMs, 0);
      assert.equal(h.save().sprintGhost, null);
      assert.equal(h.save().sprintFinishes, 1);
      assert.equal(h.save().totalDistance, sprint.totalDistance, "tuned sprint earns no career progress");
      assert.deepEqual(h.save().mapSprintBests, sprint.mapSprintBests);
      const custom = await report();
      assert.equal(custom.qrPayload, "");
      assert.equal(custom.challengeCode, "");

      // Sprint challenge shows rival target clock rather than empty map sprint best.
      h.node("homeBtn").click();
      h.location.hash = `#challenge=RRQ.t.${course}.${board}.45000`;
      h.window.dispatch("hashchange");
      h.node("challengeStartBtn").click();
      assert.ok(h.node("toastDetail").textContent.includes(MAPS[course].name));
      finishRun();
      assert.equal(h.node("resultBestLabel").textContent, "对手用时");
      assert.equal(h.node("resultBest").innerHTML, "00:45.00");
      assert.equal(h.save().sprintFinishes, 2, "a fair sprint challenge also counts");

      // Crossing a map mileage threshold announces newly unlocked courses on the result card.
      h.node("homeBtn").click();
      h.node("challengeClearBtn").click();
      assert.equal(h.save().unlockedMaps.includes("glacier"), false);
      driveLimit = 460;
      h.node("startBtn").click();
      for (let i = 0; i < 400; i++) h.tick(50);
      forceFinish = true;
      finishRun();
      forceFinish = false;
      assert.equal(h.save().unlockedMaps.includes("glacier"), true);
      assert.equal(h.node("newRecord").hidden, false);
      assert.match(h.node("newRecord").textContent, /高寒冰川/);
      const standardCard = await report();
      assert.deepEqual(standardCard.visual, {
        upgrades: { engine: 1, suspension: 1, tires: 1, fuel: 1 },
        parts: { tire: "stock", mod: "standard" },
        livery: "factory",
      });
      // Upgrading in the garage after finishing must not rewrite the finished run's poster build.
      h.node("overGarageBtn").click();
      h.node("garageUpgradeList").children[0]!.querySelector(".upgrade-buy")!.click();
      h.node("garageCloseBtn").click();
      assert.equal(h.save().upgrades.rally.engine, 2);
      assert.deepEqual((await report()).visual, standardCard.visual);

      // A borrowed glider keeps its skill button under assist. Switching to a
      // cage-equipped crawler hides it and gives one free bounce, then one rescue.
      h.node("homeBtn").click();
      assist.click();
      assert.equal(boost.hidden, true);
      h.location.hash = "#challenge=RRQ.t.fjord.2027-01-05.45000";
      h.window.dispatch("hashchange");
      h.node("challengeStartBtn").click();
      assert.equal(boost.hidden, false);
      assert.match(boost.values.get("aria-label")!, /滑翔/);
      const draw = t.mock.method(VehicleRenderer.prototype, "draw");
      h.tick();
      const [, , rig, visual] = draw.mock.calls.at(-1)!.arguments;
      draw.mock.restore();
      assert.equal(rig.id, "glider");
      assert.deepEqual(visual?.parts, { tire: "slick", mod: "wing" });
      assert.equal(visual?.upgrades.engine, 5, "the fair build, not the personal garage, reaches Canvas");
      h.node("pauseBtn").click();
      h.node("pauseHomeBtn").click();
      h.node("challengeClearBtn").click();
      h.location.hash = "#challenge=RRQ.t.trestle.2027-01-07.45000";
      h.window.dispatch("hashchange");
      h.node("challengeStartBtn").click();
      assert.equal(boost.hidden, true);
      h.tick(); h.tick();
      const fuelBeforeCage = h.node("fuelValue").textContent;
      rolloverAt = 10;
      h.tick(tickMs);
      assert.match(h.node("toastMain").textContent, /防滚架弹正/);
      assert.equal(h.node("fuelValue").textContent, fuelBeforeCage);
      assert.equal(h.save().unlockedParts.includes("cage"), false);
      crashAndSettle(14);
      assert.match(h.node("toastMain").textContent, /山脊救援/);
      crashAndSettle(18);
      assert.equal(h.node("overOverlay").classList.contains("is-hidden"), false);
      h.node("againBtn").click();
      rolloverAt = 10;
      h.tick(tickMs);
      assert.match(h.node("toastMain").textContent, /防滚架弹正/);

      // --- v6.2.0 License Trials: launch, single-tap instant R, medal payout, nextTrialBtn, pure isolation ---
      h.node("pauseBtn").click();
      h.node("pauseHomeBtn").click();
      const beforeV62 = structuredClone(h.save());
      h.node("trialsBtn").click();
      assert.equal(h.node("trialsOverlay").classList.contains("is-hidden"), false);
      assert.equal(h.node("trialsList").children.length, 6);
      h.node("trialStartBtn").click();
      assert.equal(h.node("trialsOverlay").classList.contains("is-hidden"), true);
      assert.match(h.node("modeChip").textContent, /C-01/);
      driveLimit = 600;
      for (let i = 0; i < 12; i++) h.tick();
      assert.ok(Number(h.node("distanceValue").textContent) > 0);
      // Single-tap R resets immediately in trials (no confirmation toast required).
      h.key("KeyR", h.body);
      h.keyUp("KeyR");
      assert.equal(h.node("distanceValue").textContent, "0");
      finishRun();
      const afterTrial = h.save();
      assert.equal(afterTrial.trialMedals["C-01"], "ace");
      assert.ok(afterTrial.coins > beforeV62.coins, "first trial medal awards one-time bounty");
      assert.deepEqual(afterTrial.mapBests, beforeV62.mapBests);
      assert.equal(afterTrial.best, beforeV62.best);
      assert.equal(afterTrial.totalDistance, beforeV62.totalDistance);
      assert.equal(afterTrial.sprintFinishes, beforeV62.sprintFinishes);
      assert.equal(h.node("nextTrialBtn").hidden, false);
      h.node("nextTrialBtn").click();
      assert.match(h.node("modeChip").textContent, /C-02/);
      // Drive C-02 mid-run then return home via pause: trial distance must NEVER leak into totalDistance.
      const totalBeforeTrialAbort = h.save().totalDistance;
      driveLimit = 180;
      for (let i = 0; i < 60; i++) h.tick(50);
      assert.ok(Number(h.node("distanceValue").textContent) >= 100);
      h.node("pauseBtn").click();
      h.node("pauseHomeBtn").click();
      assert.equal(h.save().totalDistance, totalBeforeTrialAbort, "pausing home from a trial must not leak totalDistance");

      // --- v6.2.0 Roguelite Expedition: Action Hall -> pause-home isolation + 500m draft -> Digit1 quick pick ---
      const beforeRogue = structuredClone(h.save());
      h.node("actionHallBtn").click();
      assert.equal(h.node("actionHallOverlay").classList.contains("is-hidden"), false);
      h.node("rogueliteStartBtn").click();
      assert.equal(h.node("actionHallOverlay").classList.contains("is-hidden"), true);
      assert.match(h.node("modeChip").textContent, /补给站远征/);
      driveLimit = 220;
      for (let i = 0; i < 100; i++) h.tick(50);
      assert.ok(Number(h.node("distanceValue").textContent) >= 150);
      h.node("pauseBtn").click();
      h.node("pauseHomeBtn").click();
      assert.equal(h.save().totalDistance, beforeRogue.totalDistance, "pausing home from roguelite must not leak totalDistance");

      h.node("actionHallBtn").click();
      h.node("rogueliteStartBtn").click();
      driveLimit = 520;
      for (let i = 0; i < 400 && h.node("draftOverlay").classList.contains("is-hidden"); i++) h.tick(50);
      assert.equal(h.node("draftOverlay").classList.contains("is-hidden"), false, "crossing 500m pops 3-of-N draft");
      assert.equal(h.node("draftCards").children.length, 3);
      h.key("Digit1", h.body);
      assert.equal(h.node("draftOverlay").classList.contains("is-hidden"), true);
      assert.match(h.node("trialObjective").textContent, /词条 ×1/);
      forceFinish = true;
      finishRun();
      forceFinish = false;
      const afterRogue = h.save();
      assert.ok((afterRogue.mapRogueliteBests[afterRogue.selectedMap] ?? 0) >= 500);
      assert.deepEqual(afterRogue.mapBests, beforeRogue.mapBests);
      assert.equal(afterRogue.best, beforeRogue.best);
      assert.equal(afterRogue.totalDistance, beforeRogue.totalDistance);
      assert.equal(afterRogue.sprintFinishes, beforeRogue.sprintFinishes);

      // --- v6.2.0 Storm Chase: Action Hall -> storm engulfment 0.8s -> isolated mapChaseBests ---
      h.node("homeBtn").click();
      const beforeChase = structuredClone(h.save());
      h.node("actionHallBtn").click();
      h.node("chaseStartBtn").click();
      assert.match(h.node("modeChip").textContent, /暴风雪追击/);
      driveLimit = 10;
      finishRun();
      const afterChase = h.save();
      assert.equal(h.node("overTitle").textContent, "风暴吞没失联");
      assert.match(h.node("resultRunStatus").textContent, /风暴吞没失联/);
      assert.equal(afterChase.mapChaseBests[afterChase.selectedMap], 10);
      assert.deepEqual(afterChase.mapBests, beforeChase.mapBests);
      assert.equal(afterChase.best, beforeChase.best);
      assert.equal(afterChase.sprintFinishes, beforeChase.sprintFinishes);
      h.node("homeBtn").click();
      await t.test("workshop launch, restart, home, rival wins and DNFs leave progress untouched", async () => {
        await checkWorkshopLifecycle(h);
      });

      // Borrowed skills must remain available with automatic ground ignition.
      h.node("homeBtn").click();
      const borrow = (map: string, date: string) => {
        h.node("challengeClearBtn").click();
        h.location.hash = `#challenge=RRQ.t.${map}.${date}.45000`;
        h.window.dispatch("hashchange");
        h.node("challengeStartBtn").click();
        assert.equal(getWorldMap(), map);
        assert.equal(h.save().autoNitroAssist, true);
        h.tick();
      };
      const leave = () => { h.node("pauseBtn").click(); h.node("pauseHomeBtn").click(); };
      const stub = VehiclePhysics.prototype.solve;
      VehiclePhysics.prototype.solve = originalSolve;
      borrow("volcano", "2026-12-28");
      assert.equal(boost.hidden, false);
      assert.equal(boost.querySelector("small").textContent, "HOP");
      assert.equal(boost.styleProps.get("--charge"), "1turn");
      for (let i = 0; i < 30; i++) h.tick();
      h.key("ShiftLeft", h.body);
      h.tick(tickMs);
      h.keyUp("ShiftLeft");
      assert.equal(boost.styleProps.get("--charge"), "0turn");
      for (let i = 0; i < HOP_COOLDOWN / GOAL_STEP / 2; i++) h.tick(tickMs);
      assert.equal(boost.styleProps.get("--charge"), "0.5turn");
      assert.equal(boost.classList.contains("is-charged"), false);
      for (let i = 0; i < HOP_COOLDOWN / GOAL_STEP / 2; i++) h.tick(tickMs);
      assert.equal(boost.classList.contains("is-charged"), true);
      leave();
      borrow("fjord", "2027-01-16");
      assert.equal(boost.hidden, false);
      assert.equal(boost.querySelector("small").textContent, "THRUST");
      assert.equal(boost.styleProps.get("--charge"), "0turn");
      // Give the live loop one bottle and enough clearance to test the real
      // solver, empty-tank guard and nitro meter independently of the terrain.
      const pickup = t.mock.method(StuntSystem.prototype, "updateItems", function (this: StuntSystem) {
        this.collectItem({ type: "nitro", x: START_X, y: 0, alive: true, vx: 0, vy: 0, phase: 0 });
      });
      const rover = t.mock.method(VehiclePhysics.prototype, "solve", function (this: VehiclePhysics, ...args: Parameters<typeof originalSolve>) {
        this.car.y = -8;
        return originalSolve.apply(this, args);
      });
      h.key("ShiftRight", h.body);
      h.tick(tickMs);
      pickup.mock.restore();
      assert.equal(rover.mock.calls[0]!.arguments[3].thrustAvailable, false);
      assert.equal(rover.mock.calls[0]!.result!.thrustActive, false);
      const jets = t.mock.method(VehicleRenderer.prototype, "draw");
      for (let i = 0; i < 0.5 / GOAL_STEP; i++) h.tick(tickMs);
      assert.equal(rover.mock.calls.at(-1)!.arguments[3].thrustAvailable, true);
      assert.equal(jets.mock.calls.at(-1)!.arguments[3]?.thrusting, true);
      const remaining = `${(NITRO_PICKUP_TIME - 0.5 * LUNAR_THRUST_COST).toFixed(1)}s`;
      assert.equal(h.node("nitroTime").textContent, remaining);
      h.keyUp("ShiftRight");
      for (let i = 0; i < 0.25 / GOAL_STEP; i++) h.tick(tickMs);
      assert.equal(jets.mock.calls.at(-1)!.arguments[3]?.thrusting, false);
      assert.equal(h.node("nitroTime").textContent, remaining);
      jets.mock.restore();
      rover.mock.restore();
      leave();
      VehiclePhysics.prototype.solve = stub;
      borrow("summit", "2026-12-29");
      assert.equal(boost.hidden, true);
      assert.match(h.node("trialObjective").textContent, /补给箱 3\/3/);
      driveLimit = 510;
      for (let i = 0; i < 300; i++) h.tick(50);
      assert.match(h.node("toastDetail").textContent, /押运 3 箱 ×2.8/);
      leave();
      assert.deepEqual(h.save().unlockedVehicles, afterChase.unlockedVehicles);
    } finally {
      PosterGenerator.prototype.render = poster;
      resetLiveTuning();
    }
  } finally {
    VehiclePhysics.prototype.solve = originalSolve;
    releaseSaveWriter();
    h.restore();
  }
});

test("garage previews both slots without spending, unlocks once, and remembers each vehicle", t => {
  const h = browserFixture();
  const save = defaultSave();
  save.coins = 500;
  save.mapBests.cavern = 600;
  save.upgrades.rally.engine = 9;
  save.unlockedVehicles.push("moto");
  const actions: string[] = [];
  let visual: VehicleVisual | undefined;
  const draw = VehicleRenderer.prototype.drawPreview;
  t.mock.method(VehicleRenderer.prototype, "drawPreview", function (this: VehicleRenderer, ...args: Parameters<typeof draw>) {
    visual = structuredClone(args[5]);
    draw.apply(this, args);
  });
  const garage = new GarageModal(save, { onAction: action => actions.push(action), onClose() {} });
  t.after(() => { garage.close(); h.restore(); });
  garage.open(undefined, "fjord");
  assert.equal(h.node("garageUpgradeList").children.length, 4);
  assert.equal(h.node("garageParts").hidden, true);
  assert.match(h.node("garageVehicleBlurb").textContent, /拉力节奏/);
  assert.equal(visual?.upgrades.engine, 9);
  h.node("garagePartsBtn").click();
  assert.equal(h.node("garagePartsBtn").values.get("aria-pressed"), "true");
  assert.equal(h.node("garageUpgrades").hidden, true);
  assert.match(h.node("garageRecommendation").textContent, /风暴峡湾.*竞速半热熔胎.*空气动力尾翼/);
  const tires = h.node("tireOptions").children;
  const mods = h.node("modOptions").children;
  assert.equal(tires.length, 4);
  assert.equal(mods.length, 5);
  const choose = (id: string) => [...tires, ...mods].find(btn => btn.dataset.part === id)!.click();
  const tireAction = h.node("tireEquipBtn"), modAction = h.node("modEquipBtn");
  choose("studs"); choose("tank");
  assert.deepEqual(visual?.parts, { tire: "studs", mod: "tank" });
  assert.equal(save.coins, 500);
  assert.deepEqual(save.equippedParts.rally, { tire: "stock", mod: "standard" });
  assert.match(h.node("garageVehicleTag").textContent, /试装中/);
  assert.match(h.node("garageVehicleSpecs").innerHTML, /117/);
  assert.match(h.node("tireProgress").textContent, /冰川里程 0 \/ 500m/);
  assert.match(tireAction.textContent, /300 金币/);
  assert.match(h.node("modEffect").textContent, /容量 \+35/);
  tireAction.click();
  assert.deepEqual(save.equippedParts.rally, { tire: "studs", mod: "standard" });
  assert.equal(save.coins, 200);
  assert.equal(modAction.disabled, true, "a purchase invalidates the other slot's prior affordability");
  choose("wing");
  assert.match(modAction.textContent, /免费解锁/);
  modAction.click();
  assert.equal(save.coins, 200);
  assert.equal(save.equippedParts.rally.mod, "wing");
  assert.doesNotMatch(h.node("garageVehicleTag").textContent, /试装中/);
  garage.cycle(1);
  assert.deepEqual(visual?.parts, { tire: "stock", mod: "standard" });
  choose("studs");
  assert.equal(tireAction.textContent, "免费换装");
  tireAction.click();
  choose("stock"); tireAction.click();
  assert.equal(save.coins, 200);
  assert.equal(save.equippedParts.moto.tire, "stock");
  assert.deepEqual(actions, ["unlock", "unlock", "equip", "equip"]);
  garage.cycle(2);
  assert.match(h.node("garageVehicleSpecs").innerHTML, /4 轮/);
  choose("studs");
  assert.equal(tireAction.disabled, true, "an owned part cannot be equipped on a borrowed car");
  garage.cycle(1);
  assert.match(h.node("garageVehicleSpecs").innerHTML, /履带/);
  for (const trait of [/底盘液压跳/, /物理载货押运/, /低阻磁感悬架/]) {
    garage.cycle(1);
    assert.match(h.node("garageVehicleBlurb").textContent, trait);
  }
  garage.cycle(1);
  assert.deepEqual(visual?.parts, { tire: "studs", mod: "wing" });
  choose("stock");
  h.node("garageUpgradesBtn").click();
  assert.deepEqual(visual?.parts, save.equippedParts.rally, "leaving the parts bench discards unconfirmed choices");

  // Honor livery tab previews locked & unlocked liveries without spending coins.
  save.mapBests.alpine = 650;
  h.node("garageLiveriesBtn").click();
  const liveries = h.node("liveryOptions").children;
  assert.equal(liveries.length, 4);
  const pickLivery = (id: string) => liveries.find(btn => btn.dataset.livery === id)!.click();
  const liveryBtn = h.node("liveryEquipBtn");
  pickLivery("ace");
  assert.equal(visual?.livery, "ace");
  assert.equal(liveryBtn.disabled, true, "locked livery can be previewed but not equipped");
  pickLivery("rescue");
  assert.equal(visual?.livery, "rescue");
  assert.equal(liveryBtn.disabled, false);
  const coinsBeforeLivery = save.coins;
  liveryBtn.click();
  assert.equal(save.equippedLivery.rally, "rescue");
  assert.equal(save.coins, coinsBeforeLivery, "honor liveries are pure cosmetic and cost zero coins");
});

test("poster generator forwards run visual builds and honor livery to hero vehicle artwork", async t => {
  const h = browserFixture();
  t.after(() => h.restore());
  let rendered: VehicleVisual | undefined;
  t.mock.method(VehicleRenderer.prototype, "drawHero", (...args: Parameters<VehicleRenderer["drawHero"]>) => {
    rendered = args[8];
  });
  const visual: VehicleVisual = {
    upgrades: { engine: 9, suspension: 6, tires: 5, fuel: 4 },
    parts: { tire: "studs", mod: "wing" },
    livery: "ace",
  };
  const generator = new PosterGenerator();
  await generator.render({
    mapId: "fjord",
    vehicleId: "glider",
    distance: 642,
    mode: "standard",
    modeLabel: "STANDARD RUN",
    seed: 0,
    terrainVersion: CURRENT_TERRAIN_VERSION,
    dateKey: "2026-12-21",
    record: true,
    dailyRecord: false,
    challengeWin: false,
    runCoins: 88,
    flips: 2,
    bestCombo: 3,
    bounty: 35,
    stageCount: 2,
    challengeCode: "",
    visual,
    generatedLabel: "2026-12-21",
  });
  assert.deepEqual(rendered, visual);
});

async function checkWorkshopLifecycle(h: ReturnType<typeof browserFixture>) {
  const { encodeTargetChallengeCode } = await import("../src/ghost/GhostSystem.ts");
  const { getWorldSeed, getWorldRules } = await import("../src/physics/terrain.ts");
  let crash = false;
  let rig = "";
  const previous = VehiclePhysics.prototype.solve;
  VehiclePhysics.prototype.solve = function (dt) {
    rig = this.vehicle.id;
    if (!this.car.crashed) this.car.x += 40 * dt;
    this.car.y = -9;
    this.car.vx = 40;
    const crashed = crash && this.forceCrash();
    return { nitroActive: false, gliding: false, wheelieAssist: false,
      wasGrounded: false, grounded: false, wasWheelGrounded: false, wheelGrounded: false,
      bodyContact: false, crashed, impacts: [] };
  };
  try {
    // Force a settings write to observe any leaked in-memory changes, even when the
    // workshop itself deliberately bypasses progress persistence.
    const progress = () => {
      h.node("settingsNitroBtn").click();
      h.node("settingsNitroBtn").click();
      return h.save();
    };
    const baseline = progress();
    const drive = (frames: number) => { for (let i = 0; i < frames; i++) h.tick(50); };
    const home = () => { h.node("pauseBtn").click(); h.node("pauseHomeBtn").click(); };
    h.node("actionHallBtn").click();
    h.node("workshopBtn").click();
    h.node("workshopMap").value = "trestle";
    h.node("workshopVehicle").value = "cargo";
    h.node("workshopRule").value = "sprint";
    h.node("workshopSeed").value = "9191";
    for (const bit of [1, 2, 4, 8]) h.node("workshopGrid").children[bit]!.click();
    h.node("workshopForm").dispatch("submit");
    drive(270);
    assert.equal(rig, "cargo");
    assert.equal(getWorldMap(), "trestle");
    assert.equal(getWorldSeed(), 9191);
    assert.equal(getWorldRules().allIce, true);
    assert.equal(h.node("nitroTime").textContent, "∞");
    assert.match(h.node("modeChip").textContent, /奇观工坊/);
    h.node("pauseBtn").click();
    h.node("pauseRestartBtn").click();
    assert.equal(getWorldSeed(), 9191);
    drive(170);
    home();
    assert.equal(getWorldSeed(), 0);
    assert.equal(getWorldMap(), baseline.selectedMap);
    assert.equal(getWorldRules().allIce, false);
    assert.deepEqual(progress(), baseline);
    const target = encodeTargetChallengeCode({ mode: "workshop", mapId: "trestle", vehicleId: "cargo",
      workshopSprint: true, mutatorMask: 1 << 8, seed: 9191, distance: 800, duration: 45 });
    assert.match(target, /^RRQ\.w\./);
    h.location.hash = "#challenge=" + target;
    h.window.dispatch("hashchange");
    h.node("challengeStartBtn").click();
    drive(450);
    assert.match(h.node("overTitle").textContent, /挑战成功/);
    assert.equal(h.node("resultCoins").textContent, "0");
    assert.equal(h.node("resultBounty").textContent, "+0");
    const code = h.node("posterCodeOutput").value;
    assert.match(code, /^RR2\./);
    const run = decodeChallengeCode(code)!;
    assert.equal(run.mode, "workshop");
    assert.equal(run.workshopSprint, true);
    assert.equal(run.mutatorMask, 1 << 8);
    assert.equal(run.vehicleId, "cargo");
    assert.equal(run.seed, 9191);
    assert.deepEqual(progress(), baseline);
    h.node("againBtn").click();
    crash = true;
    drive(40);
    assert.match(h.node("overTitle").textContent, /未完赛/);
    assert.equal(h.node("copyChallengeBtn").disabled, true);
    assert.equal(h.node("posterCodeOutput").value, "");
    h.node("homeBtn").click();
    assert.deepEqual(progress(), baseline);
  } finally {
    VehiclePhysics.prototype.solve = previous;
  }
}
