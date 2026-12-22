import test from "node:test";
import assert from "node:assert/strict";
import {
  CARGO_CRATES, GEOTHERMAL_PERIOD, HOP_COOLDOWN, ROCK_FALL_TIME, STAGE_LENGTH,
  TRAILER_HALF_WIDTH, TRAILER_HITCH, TRAILER_LENGTH, TRAILER_WHEEL_Y, VEHICLES, VEHICLE_ORDER,
} from "../src/constants.ts";
import { biomePaletteAt, stageInfoAt } from "../src/physics/biomes.ts";
import { setWorldSeed } from "../src/physics/terrain.ts";
import { bridgeForSegment, bridgeY, newBridgeState, windZoneForSegment } from "../src/physics/crossings.ts";
import { geothermalPhase, geothermalVentForSegment, newPropState, propsForSegment, rockPosition } from "../src/physics/trackProps.ts";
import { drawTrackProps } from "../src/render/PropRenderer.ts";
import { AtmosphereRenderer } from "../src/render/AtmosphereRenderer.ts";
import { MountainRenderer } from "../src/render/MountainRenderer.ts";
import {
  AdaptiveQualityMonitor,
  QUALITY_PROFILES,
  nextQualitySetting,
  resolveQualityProfile,
} from "../src/render/RenderQuality.ts";
import { LIVERIES, LIVERY_ORDER, liveryFlames } from "../src/liveries.ts";
import { ParticleSystem } from "../src/render/ParticleSystem.ts";
import { SkyRenderer } from "../src/render/SkyRenderer.ts";
import { TerrainRenderer } from "../src/render/TerrainRenderer.ts";
import { VehicleRenderer, type VehicleVisual } from "../src/render/VehicleRenderer.ts";
import { readViewportMetrics } from "../src/ui/ViewportController.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import type { GhostRecord, RenderContext, VehicleId } from "../src/types.ts";

// The four-season route exercises all transitions and weather layers.
test.beforeEach(() => setWorldSeed(0, undefined, "medley"));

test("windsocks lead the viewport and the deflected deck follows the physical beam on every tier", () => {
  const state = { ...newPropState(), bridges: newBridgeState() };
  function paint(x: number, tier: "high" | "lite", time = 3) {
    const points: number[][] = [], shades: string[] = [], anchors: number[] = [], directions: number[] = [];
    const ctx = {
      save() {}, restore() {}, beginPath() {}, closePath() {}, arc() {}, setLineDash() {}, rotate() {}, fillRect() {},
      fillStyle: "", strokeStyle: "", fill() { shades.push(this.fillStyle); }, stroke() { shades.push(this.strokeStyle); },
      translate(x: number) { anchors.push(x); }, scale(x: number) { directions.push(x); },
      moveTo(x: number, y: number) { points.push([x, y]); }, lineTo(x: number, y: number) { points.push([x, y]); },
    };
    drawTrackProps({ ctx: ctx as unknown as CanvasRenderingContext2D, view: { x, y: 0, scale: 30 },
      width: 900, height: 540, stage: stageInfoAt(x), palette: biomePaletteAt(x), time: 0,
      quality: QUALITY_PROFILES[tier] }, state, time, true);
    assert.ok(points.flat().every(Number.isFinite));
    return { points, shades, anchors, directions };
  }
  setWorldSeed(0, undefined, "fjord");
  for (const index of [1, 3]) {
    const zone = windZoneForSegment(index)!;
    const sock = paint(zone.start - 40, "lite");
    assert.ok(sock.anchors.includes(zone.sockX) && sock.directions.includes(zone.direction));
    assert.ok(sock.shades.includes("#ff382b"));
    assert.deepEqual(sock, paint(zone.sockX, "lite"));
    assert.notDeepEqual(sock.points, paint(zone.sockX, "lite", 4).points, "even reduced motion must show the actual gust");
    const center = (zone.start + zone.end) / 2;
    assert.ok(paint(center, "lite").points.length < paint(center, "high").points.length);
  }
  setWorldSeed(0, undefined, "trestle");
  const span = bridgeForSegment(1)!;
  const mid = (span.start + span.end) / 2;
  state.bridges.active = 1;
  for (const tier of ["high", "lite"] as const) {
    state.bridges.broken.clear();
    state.bridges.sag = state.bridges.overload = 0;
    const unloaded = paint(mid, tier);
    state.bridges.sag = 0.6;
    state.bridges.overload = 0.8;
    const loaded = paint(mid, tier);
    assert.ok(loaded.shades.includes("#ff4926"));
    assert.ok(loaded.points.some(([x, y]) => Math.abs(x - mid) < 1 && Math.abs(bridgeY(span, x, 0.6) - y) < 1e-6));
    assert.notDeepEqual(loaded.points, unloaded.points);
    state.bridges.broken.add(1);
    assert.ok(paint(mid, tier).points.length < unloaded.points.length);
  }
});

function sceneryHarness() {
  let scale = 2;
  let paints = 0;
  const images: number[][] = [];
  const gradient = { addColorStop() {} };
  const context = {
    getTransform: () => ({ a: scale, b: 0 }),
    setTransform() {}, clearRect() {}, fillRect() {},
    createLinearGradient: () => gradient,
    drawImage: (_canvas: unknown, ...args: number[]) => images.push(args),
  };
  const oldDocument = globalThis.document;
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => context }),
  } as unknown as Document;
  const renderer = new MountainRenderer();
  // Count actual cache raster jobs, keeping the draw/caching call site intact.
  Object.assign(renderer, { massif() { paints++; }, forest() { paints++; } });
  const rc: RenderContext = {
    ctx: context as unknown as CanvasRenderingContext2D,
    width: 1440, height: 900, time: 0,
    view: { x: 0, y: 0, scale: 40 },
    palette: biomePaletteAt(460), stage: stageInfoAt(460),
  };
  return { renderer, rc, images, get paints() { return paints; },
    setScale(value: number) { scale = value; },
    restore() { globalThis.document = oldDocument; } };
}

test("biome fades spread scenery raster jobs across frames after warmup", () => {
  const h = sceneryHarness();
  try {
    h.renderer.draw(h.rc, 0);
    assert.equal(h.paints, 4);
    for (let frame = 1; frame <= 50; frame++) {
      h.rc.time = frame / 60;
      h.rc.palette = biomePaletteAt(460 + frame * 0.7);
      const previous = h.paints;
      h.renderer.draw(h.rc, frame * 0.1);
      assert.ok(h.paints - previous <= 1,
        `one biome fade frame rebuilt ${h.paints - previous} full scenery layers`);
    }
  } finally { h.restore(); }
});

test("menu preview, restart and still exports refresh every stale layer on the first paint", () => {
  const h = sceneryHarness();
  try {
    h.rc.showcase = true;
    for (const distance of [250, 1750, 1250]) {
      h.rc.stage = stageInfoAt(distance);
      h.rc.palette = biomePaletteAt(distance);
      const last = h.paints;
      h.renderer.draw(h.rc, 0);
      assert.equal(h.paints - last, 4);
      h.renderer.draw(h.rc, 0);
      assert.equal(h.paints - last, 4, "idle title reuses the refreshed artwork");
    }
    h.rc.showcase = false;
    h.rc.still = true;
    h.rc.palette = biomePaletteAt(0);
    h.renderer.draw(h.rc, 0);
    assert.equal(h.paints, 16);
    h.rc.palette = biomePaletteAt(1800);
    h.renderer.draw(h.rc, 0);
    assert.equal(h.paints, 20);
  } finally { h.restore(); }
});

test("slow aurora animation reuses its light field between samples", () => {
  const original = globalThis.document;
  let rasterBlits = 0;
  const gradient = { addColorStop() {} };
  const offscreen = {
    createLinearGradient: () => gradient,
    fillRect() {}, setTransform() {}, clearRect() {}, save() {}, restore() {},
    drawImage() { rasterBlits++; },
  };
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => offscreen }) } as unknown as Document;
  try {
    const ctx = {
      getTransform: () => ({ a: 2, b: 0 }),
      createLinearGradient: () => gradient, fillRect() {}, save() {}, restore() {},
      drawImage() { rasterBlits++; },
    };
    const renderer = new SkyRenderer();
    Object.assign(renderer, { drawStars() {}, drawSun() {}, drawLightShafts() {}, drawClouds() {}, drawBirds() {} });
    const rc: RenderContext = {
      ctx: ctx as unknown as CanvasRenderingContext2D,
      width: 1920, height: 1080, time: 0,
      view: { x: 0, y: 0, scale: 40 }, palette: biomePaletteAt(1690), stage: stageInfoAt(1690),
    };
    renderer.draw(rc);
    assert.ok(rasterBlits > 500);
    const first = rasterBlits;
    for (const time of [0.01, 0.02, 0.03, 0.04]) { rc.time = time; renderer.draw(rc); }
    assert.equal(rasterBlits - first, 4, "distant light must not rebuild hundreds of filaments on every display frame");
    rc.time = 0.06; renderer.draw(rc);
    assert.ok(rasterBlits > first + 4, "aurora animation must keep moving");
  } finally { globalThis.document = original; }
});

test("scenery remains covered after reverse travel, teleports and DPR changes", () => {
  const h = sceneryHarness();
  try {
    for (const x of [0, 47, 95, -100, 2000, 0]) {
      h.images.length = 0;
      h.rc.time += 0.016;
      h.renderer.draw(h.rc, x);
      assert.equal(h.images.length, 4);
      for (const [left, top, width, height] of h.images) {
        assert.ok(left <= 0 && left + width! >= h.rc.width, `uncovered scenery at ${x}`);
        assert.equal(top, 0); assert.equal(height, h.rc.height);
      }
    }
    h.setScale(1);
    const previous = h.paints;
    h.renderer.draw(h.rc, 0);
    assert.equal(h.paints - previous, 4, "resolution changes must refresh every buffer");
  } finally { h.restore(); }
});

test("SkyRenderer quantizes cloud fades and reuses its canvas without reallocation", () => {
  const oldDoc = globalThis.document;
  let canvasAllocs = 0;
  let cloudClears = 0;
  let dimensionWrites = 0;
  const gradient = { addColorStop() {} };
  const makeContext = () => ({
    globalCompositeOperation: "source-over",
    globalAlpha: 1,
    fillStyle: "",
    getTransform: () => ({ a: 2, b: 0 }),
    setTransform() {},
    clearRect() { cloudClears++; },
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    fillRect() {},
    save() {},
    restore() {},
    translate() {},
    scale() {},
    drawImage() {},
  });
  const ctx = makeContext();
  globalThis.document = {
    createElement: () => {
      canvasAllocs++;
      let w = 0, h = 0;
      const c = makeContext();
      return {
        get width() { return w; },
        set width(v: number) { w = v; dimensionWrites++; },
        get height() { return h; },
        set height(v: number) { h = v; dimensionWrites++; },
        getContext: () => c,
      };
    },
  } as unknown as Document;

  try {
    const renderer = new SkyRenderer();
    Object.assign(renderer, { drawStars() {}, drawSun() {}, drawLightShafts() {}, drawAurora() {}, drawBirds() {} });
    for (let i = 0; i < 40; i++) {
      const distance = 460 + i * 2;
      const rc: RenderContext = {
        ctx: ctx as unknown as CanvasRenderingContext2D,
        width: 1280,
        height: 720,
        time: i / 60,
        view: { x: 0, y: 0, scale: 36 },
        palette: biomePaletteAt(distance),
        stage: stageInfoAt(distance),
      };
      renderer.draw(rc);
    }
    assert.equal(canvasAllocs, 1, "cloud offscreen canvas should be allocated once");
    assert.equal(dimensionWrites, 2, "reused cloud buffer should not resize on palette fades");
    assert.ok(cloudClears > 0 && cloudClears < 20, `expected quantized cloud rebuilds (<20), got ${cloudClears}`);
  } finally {
    globalThis.document = oldDoc;
  }
});

test("RenderQuality tiers reduce mobile DPR/overdraw and step down under sustained frame lag", () => {
  assert.equal(nextQualitySetting("auto"), "high");
  assert.equal(nextQualitySetting("high"), "balanced");
  assert.equal(nextQualitySetting("balanced"), "lite");
  assert.equal(nextQualitySetting("lite"), "auto");

  const high = resolveQualityProfile("high");
  const balanced = resolveQualityProfile("balanced");
  const lite = resolveQualityProfile("lite");
  assert.ok(high.maxDpr > balanced.maxDpr && balanced.maxDpr > lite.maxDpr);
  assert.equal(high.filmGrain, true);
  assert.equal(balanced.filmGrain, false);
  assert.equal(lite.gravelEnabled, false);

  const monitor = new AdaptiveQualityMonitor("high");
  for (let i = 0; i < 60; i++) assert.equal(monitor.recordFrame(16.6), false);
  assert.equal(monitor.tier, "high");

  let stepped = false;
  for (let i = 0; i < 120; i++) {
    if (monitor.recordFrame(34)) {
      stepped = true;
      break;
    }
  }
  assert.equal(stepped, true);
  assert.equal(monitor.tier, "balanced");
});

test("TerrainRenderer batches gravel and grass draw calls and skips grain on mobile quality tiers", () => {
  const oldPath2D = globalThis.Path2D;
  const oldDomMatrix = (globalThis as { DOMMatrix?: unknown }).DOMMatrix;
  class StubPath2D {
    moveTo() {}
    lineTo() {}
    closePath() {}
  }
  class StubDOMMatrix {
    translate() { return this; }
  }
  globalThis.Path2D = StubPath2D as unknown as typeof Path2D;
  (globalThis as { DOMMatrix?: unknown }).DOMMatrix = StubDOMMatrix;

  let strokes = 0;
  let fills = 0;
  let fullScreenFillRects = 0;
  const gradient = { addColorStop() {} };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineJoin: "miter",
    getTransform: () => ({ a: 1, b: 0 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => ({ setTransform() {} }),
    save() {}, restore() {}, clip() {}, translate() {}, scale() {},
    beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, arc() {},
    setLineDash() {},
    stroke() { strokes++; },
    fill() { fills++; },
    fillRect(_x: number, _y: number, w: number, h: number) {
      if (w >= 1200 && h >= 700) fullScreenFillRects++;
    },
  };
  try {
    const terrain = new TerrainRenderer();
    const rc: RenderContext = {
      ctx: ctx as unknown as CanvasRenderingContext2D,
      width: 1280,
      height: 720,
      time: 1,
      view: { x: 120, y: 0, scale: 36 },
      palette: biomePaletteAt(120),
      stage: stageInfoAt(120),
      quality: QUALITY_PROFILES.balanced,
    };
    terrain.draw(rc);
    // Batched grass + gravel keeps strokes & fills dramatically below unbatched (~400+) levels
    assert.ok(strokes < 110, `expected batched strokes (<110), got ${strokes}`);
    assert.ok(fills < 200, `expected batched fills (<200), got ${fills}`);
    assert.equal(fullScreenFillRects, 0, "balanced quality must skip full-screen ground grain pattern fillRect");

    const balancedFills = fills;
    fills = 0;
    rc.quality = QUALITY_PROFILES.lite;
    terrain.draw(rc);
    assert.ok(fills < balancedFills, `lite quality should cut terrain fills (${fills} < ${balancedFills})`);
    rc.quality = QUALITY_PROFILES.balanced;

    const atmo = new AtmosphereRenderer();
    (atmo as unknown as { noisePattern: unknown }).noisePattern = {};
    fullScreenFillRects = 0;
    atmo.drawGrain(rc);
    assert.equal(fullScreenFillRects, 0, "balanced quality must skip full-screen film grain overdraw");
    rc.quality = QUALITY_PROFILES.high;
    atmo.drawGrain(rc);
    assert.equal(fullScreenFillRects, 1, "high quality keeps subtle film grain");
  } finally {
    globalThis.Path2D = oldPath2D;
    (globalThis as { DOMMatrix?: unknown }).DOMMatrix = oldDomMatrix;
  }
});

test("ViewportController reads visualViewport bounds over window.innerHeight to avoid mobile chrome overlap", () => {
  const oldWin = globalThis.window;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      innerWidth: 390,
      innerHeight: 844,
      visualViewport: { width: 390, height: 712, offsetTop: 18 },
      matchMedia: () => ({ matches: true }),
    },
  });
  try {
    const metrics = readViewportMetrics();
    assert.equal(metrics.width, 390);
    assert.equal(metrics.height, 712);
    assert.equal(metrics.offsetTop, 18);
    assert.equal(metrics.portrait, true);
    assert.equal(metrics.touchDevice, true);
  } finally {
    Object.defineProperty(globalThis, "window", { configurable: true, value: oldWin });
  }
});

test("biome palette detailMix interpolates smoothly across every transition", () => {
  for (let stage = 0; stage < 4; stage++) {
    const boundary = (stage + 1) * STAGE_LENGTH;
    const before = biomePaletteAt(boundary - 20).detailMix;
    const seam = biomePaletteAt(boundary).detailMix;
    const after = biomePaletteAt(boundary + 20).detailMix;
    for (const mix of [before, seam, after]) {
      const total = mix.pine + mix.snow + mix.rock + mix.aurora;
      assert.ok(Math.abs(total - 1) < 1e-6, `detailMix should sum to 1, got ${total}`);
    }
    assert.notDeepEqual(before, seam);
    assert.notDeepEqual(seam, after);
  }
});

test("AtmosphereRenderer cross-fades weather layers continuously across biome seams", () => {
  const alphas: number[] = [];
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    ellipse() {},
    fill() { alphas.push(this.globalAlpha); },
    stroke() { alphas.push(this.globalAlpha); },
  };
  const atmo = new AtmosphereRenderer();
  atmo.drawMotes({
    ctx: ctx as unknown as CanvasRenderingContext2D,
    width: 1280,
    height: 720,
    time: 1.2,
    view: { x: 500, y: 0, scale: 36 },
    palette: biomePaletteAt(500), // exact Alpine -> Glacier seam (detailMix.pine = 0.5, snow = 0.5)
    stage: stageInfoAt(500),
  });
  assert.ok(
    alphas.length >= 46 + 16 && alphas.every((a) => Math.abs(a - 0.5) < 0.05),
    `seam weather should blend both adjacent layers at ~0.5 alpha, got count=${alphas.length}`,
  );
});

test("VehicleRenderer refreshes baked body sprites after webfonts load and tracks offscreen ghost bounds", async () => {
  const oldDoc = globalThis.document;
  let spriteBakes = 0;
  let resolveFonts!: () => void;
  const fontsReady = new Promise<void>((resolve) => {
    resolveFonts = resolve;
  });
  const gradient = { addColorStop() {} };
  const mockCtx = {
    font: "",
    textAlign: "left",
    textBaseline: "middle",
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    shadowColor: "",
    shadowBlur: 0,
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: (t: string) => ({ width: t.length * 7 }),
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    scale() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arcTo() {},
    arc() {},
    ellipse() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect() {},
    fillText() {},
    drawImage() {},
  };
  globalThis.document = {
    fonts: { ready: fontsReady },
    createElement: () => {
      spriteBakes++;
      return { width: 0, height: 0, getContext: () => mockCtx };
    },
  } as unknown as Document;

  try {
    const renderer = new VehicleRenderer();
    const config = VEHICLES.moto;
    const record: GhostRecord = {
      version: 1,
      mode: "standard",
      seed: 0,
      mapId: "medley",
      vehicleId: "moto",
      distance: 250,
      frames: [],
    };
    const rc: RenderContext = {
      ctx: mockCtx as unknown as CanvasRenderingContext2D,
      width: 1000,
      height: 600,
      time: 0,
      view: { x: 100, y: 0, scale: 36 },
      palette: biomePaletteAt(0),
      stage: stageInfoAt(0),
    };

    const visible = renderer.drawGhost(
      rc, config, { x: 100, y: 0, angle: 0, finished: false }, record, "pb", 90,
    );
    assert.equal(visible.offscreen, false);
    assert.equal(spriteBakes, 1);

    // Repeating with different time animates wheels/antenna without re-baking body sprite.
    rc.time = 0.5;
    const verticalOut = renderer.drawGhost(
      rc, config, { x: 100, y: -20, angle: 0, finished: false }, record, "pb", 90,
    );
    assert.equal(verticalOut.offscreen, true, "ghost high above viewport must activate vertical radar");
    assert.equal(spriteBakes, 1);

    resolveFonts();
    await Promise.resolve();
    await Promise.resolve();
    renderer.drawGhost(
      rc, config, { x: 100, y: 0, angle: 0, finished: false }, record, "pb", 90,
    );
    assert.equal(spriteBakes, 2, "fonts.ready should invalidate cached body sprites once");
  } finally {
    globalThis.document = oldDoc;
  }
});

/** Record actual drawing commands on separate live and offscreen contexts. */
function vehicleHarness(t: import("node:test").TestContext) {
  const original = globalThis.document;
  t.after(() => { globalThis.document = original; });
  const live: string[] = [], bodies: string[][] = [];
  let clears = 0, resizes = 0;
  const gradient = { addColorStop() {} };
  function context(log: string[]) {
    const ctx = {
      globalAlpha: 1,
      createLinearGradient: () => gradient, createRadialGradient: () => gradient,
      measureText: (s: string) => ({ width: s.length * 6 }),
      clearRect() { clears++; log.length = 0; },
      drawImage() { log.push("blit"); },
    };
    return new Proxy(ctx, {
      get(target, prop) {
        if (prop in target) return Reflect.get(target, prop);
        return (...args: unknown[]) => {
          for (const arg of args) if (typeof arg === "number") assert.ok(Number.isFinite(arg));
          log.push(`${String(prop)}:${args.join(",")}`);
        };
      },
      set(target, prop, value) {
        if (typeof value === "string") log.push(`${String(prop)}:${value}`);
        return Reflect.set(target, prop, value);
      },
    }) as unknown as CanvasRenderingContext2D;
  }
  globalThis.document = {
    createElement() {
      const log: string[] = [];
      bodies.push(log);
      const offscreen = context(log);
      let width = 0, height = 0;
      return {
        get width() { return width; }, set width(v: number) { resizes++; width = v; },
        get height() { return height; }, set height(v: number) { resizes++; height = v; },
        getContext: () => offscreen,
      };
    },
  } as unknown as Document;
  const rc: RenderContext = {
    ctx: context(live), width: 720, height: 400, time: 0, view: { x: 6, y: 0, scale: 30 },
    palette: biomePaletteAt(0), stage: stageInfoAt(0), quality: QUALITY_PROFILES.high,
  };
  const renderer = new VehicleRenderer();
  const visual: VehicleVisual = {
    upgrades: { engine: 1, suspension: 1, tires: 1, fuel: 1 }, parts: { tire: "stock", mod: "standard" },
  };
  function preview(id: VehicleId) {
    live.length = 0;
    renderer.drawPreview(rc.ctx, 380, 220, VEHICLES[id], rc.time, visual);
  }
  return { renderer, rc, live, bodies, visual, preview, get clears() { return clears; }, get resizes() { return resizes; } };
}

test("body cache follows visible upgrades and both slots; old canvases are recycled without resizing", t => {
  const h = vehicleHarness(t);
  const { upgrades, parts } = h.visual;
  h.preview("rally");
  Object.assign(upgrades, { engine: 4, tires: 10, suspension: 4, fuel: 10 });
  h.preview("rally");
  assert.equal(h.bodies.length, 1);
  upgrades.engine = 5; h.preview("rally");
  upgrades.engine = 8; h.preview("rally");
  assert.equal(h.bodies.length, 2);
  upgrades.engine = 9; h.preview("rally");
  upgrades.suspension = 5; h.preview("rally");
  assert.ok(h.live.includes("strokeStyle:#57f3cf"));
  parts.tire = "studs"; h.preview("rally");
  assert.ok(h.live.includes("fillStyle:#e1faff"));
  parts.mod = "cage"; h.preview("rally");
  assert.equal(h.bodies.length, 6);
  assert.equal(new Set(h.bodies.map(body => body.join(";"))).size, 6, "each threshold paints a different body");
  const resizes = h.resizes;
  for (const mod of ["wing", "tank", "turbo"] as const) {
    parts.mod = mod; h.preview("rally");
    assert.equal(h.bodies.length, 6);
  }
  assert.equal(h.clears, 3);
  assert.equal(h.resizes, resizes);
  assert.equal(new Set(h.bodies.map(body => body.join(";"))).size, 6);
  parts.mod = "cage"; h.preview("rally");
  assert.equal(h.clears, 3, "the recent cage is still warm");
  parts.tire = "mud"; h.preview("rally");
  assert.ok(h.live.includes("fillStyle:#80634e"));
  parts.tire = "slick"; h.preview("rally");
  assert.ok(h.live.some(s => s.startsWith("fillText:RIDGE,")));
});

test("all numbered silhouettes share previews and posters, while rival ghosts default to factory trim", t => {
  const h = vehicleHarness(t);
  h.visual.parts = { tire: "slick", mod: "tank" };
  for (const id of VEHICLE_ORDER) {
    h.preview(id);
    const config = VEHICLES[id];
    const body = h.bodies.find(log => log.some(s => s.startsWith(`fillText:${config.number},`)));
    assert.ok(body, id);
    const baked = h.bodies.length + h.clears;
    h.renderer.drawHero(h.rc.ctx, config, 100, 200, 60, 0, 1, 2, h.visual);
    assert.equal(h.bodies.length + h.clears, baked, `${id} poster reused its preview`);
  }
  assert.equal(h.bodies.length, 6);
  assert.equal(h.clears, VEHICLE_ORDER.length - 6);
  h.live.length = 0;
  const record: GhostRecord = { version: 1, mode: "standard", mapId: "medley", seed: 0,
    vehicleId: "glider", distance: 300, frames: [] };
  h.renderer.drawGhost(h.rc, VEHICLES.glider, { x: 6, y: 0, angle: 0, finished: false }, record, "rival", 0);
  assert.equal(h.bodies.length, 6);
  assert.ok(!h.live.some(s => s.startsWith("fillText:RIDGE,")));
  assert.ok(h.bodies.some(body => body.some(s => s.startsWith("fillText:24,")) && !body.includes("fillStyle:#ce4424")));
});

test("specialty rigs draw each collision probe and all installed parts across livery changes", t => {
  const h = vehicleHarness(t);
  h.visual.upgrades.engine = 9;
  h.visual.upgrades.suspension = 5;
  h.visual.parts.tire = "mud";
  for (const id of ["hopper", "cargo", "lunar"] as const) {
    const config = VEHICLES[id];
    const art = new Set<string>();
    for (const livery of LIVERY_ORDER) {
      h.visual.livery = livery;
      for (const mod of ["standard", "cage", "wing", "tank", "turbo"] as const) {
        h.visual.parts.mod = mod;
        const index = (h.bodies.length + h.clears) % 6;
        h.preview(id);
        const body = h.bodies[index]!;
        for (const p of [...config.roofPoints, ...config.chassisPoints]) {
          const vertex = `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
          assert.ok(body.includes(`lineTo:${vertex}`) || body.includes(`moveTo:${vertex}`), `${id} missing ${vertex}`);
        }
        art.add(body.join(";"));
        assert.ok(h.live.includes("fillStyle:#80634e"));
      }
    }
    assert.equal(art.size, LIVERY_ORDER.length * 5, `${id} must paint every combination distinctly`);
  }
  assert.equal(h.bodies.length, 6);
});

test("the supply bed pivots independently, loses its cargo live and has a clean ghost fallback", t => {
  const h = vehicleHarness(t), config = VEHICLES.cargo;
  const car = new VehiclePhysics(config).car;
  const bed = car.trailer = {
    x: car.x - 3, y: car.y + 0.5, angle: -0.25, vx: 0, vy: 0, omega: 0,
    wheelCompression: 0.12, wheelSpin: 2.31, wheelWorld: { x: 0, y: 0 }, contact: true, crates: CARGO_CRATES,
  };
  car.angle = 0.18;
  const draw = () => {
    h.live.length = 0;
    h.renderer.draw(h.rc, car, config, h.visual);
    return [...h.live];
  };
  const boxes = () => h.live.filter(s => s === "fillStyle:#fff8da").length;
  const loaded = draw();
  assert.equal(boxes(), CARGO_CRATES);
  assert.ok(loaded.includes("translate:-3,0.5") && loaded.includes("rotate:-0.25"));
  assert.ok(loaded.includes(`translate:0,${TRAILER_WHEEL_Y - bed.wheelCompression}`) && loaded.includes("rotate:2.31"));
  assert.deepEqual(draw(), loaded, "a paused bed must stay in its given pose");
  bed.angle = 0.37; bed.wheelSpin = 3.19; bed.wheelCompression = 0;
  h.rc.quality = QUALITY_PROFILES.lite;
  for (let remaining = CARGO_CRATES; remaining >= 0; remaining--) {
    bed.crates = remaining;
    const lite = draw();
    assert.equal(boxes(), remaining);
    assert.ok(lite.includes("rotate:0.37") && lite.includes("rotate:3.19") && lite.length < loaded.length);
  }
  h.preview("cargo");
  const rear = TRAILER_HITCH.x - TRAILER_LENGTH - TRAILER_HALF_WIDTH;
  const shift = -(rear + config.displayLength / 2) / 2;
  assert.ok(h.live.includes(`translate:${shift},0`), "centre the complete convoy on its turntable");
  assert.equal(boxes(), CARGO_CRATES);
  const record: GhostRecord = { version: 1, mode: "standard", mapId: "medley", seed: 0,
    vehicleId: "cargo", distance: 300, frames: [] };
  h.live.length = 0;
  const ghost = (x: number) => h.renderer.drawGhost(h.rc, config, { x, y: 0, angle: 0, finished: false }, record, "rival", 0);
  const edge = h.rc.view.x + h.rc.width / (2 * h.rc.view.scale);
  assert.equal(ghost(edge + 3).offscreen, false, "trailer still on screen");
  assert.equal(boxes(), CARGO_CRATES);
  assert.ok(h.live.includes(`translate:${TRAILER_HITCH.x - TRAILER_LENGTH},${TRAILER_HITCH.y}`));
  h.live.length = 0;
  assert.equal(ghost(edge + 6).offscreen, true);
  assert.equal(h.live.length, 0, "no hologram or nameplate under the edge radar");
  assert.equal(h.bodies.length, 1);
});

test("hydraulic pressure, long-travel hubs and livery jets update without new body sprites", t => {
  const h = vehicleHarness(t);
  h.visual.livery = "carbon";
  for (const id of ["hopper", "lunar"] as const) {
    const config = VEHICLES[id];
    const car = new VehiclePhysics(config).car;
    const draw = () => {
      h.live.length = 0;
      h.renderer.draw(h.rc, car, config, h.visual);
      return [...h.live];
    };
    const rest = draw();
    car.wheelCompression[0] = config.suspensionTravel ?? 0.15;
    assert.notDeepEqual(draw(), rest);
    assert.ok(h.live.includes(`translate:${config.wheelPositions[0]},${config.wheelLocalY - car.wheelCompression[0]}`));
    car.wheelCompression[0] = 0;
    if (id === "hopper") {
      h.visual.hopCooldown = HOP_COOLDOWN;
      const pulse = draw();
      assert.notDeepEqual(pulse, rest);
      h.visual.hopCooldown = HOP_COOLDOWN / 2;
      assert.notDeepEqual(draw(), pulse);
      h.visual.hopCooldown = 0;
      assert.deepEqual(draw(), rest);
    } else {
      h.visual.thrusting = true;
      const flame = `fillStyle:${liveryFlames("carbon")[1]}`;
      const jets = draw();
      assert.ok(!rest.includes(flame) && jets.includes(flame));
      assert.deepEqual(draw(), jets);
      h.rc.time = 0.02;
      assert.notDeepEqual(draw(), jets);
      h.rc.quality = QUALITY_PROFILES.lite;
      const lite = draw();
      assert.ok(lite.includes(flame) && lite.length < jets.length);
      car.crashed = true;
      assert.ok(!draw().includes(flame));
    }
  }
  assert.equal(h.bodies.length, 2);
});

test("geothermal phases, live falling rocks and spent lunar crystals match gameplay even in reduced motion", t => {
  const h = vehicleHarness(t), state = newPropState();
  const paint = (x: number, time: number, tier: "high" | "lite" = "lite") => {
    h.rc.view.x = x;
    h.rc.stage = stageInfoAt(x);
    h.rc.palette = biomePaletteAt(x);
    h.rc.quality = QUALITY_PROFILES[tier];
    h.live.length = 0;
    drawTrackProps(h.rc, state, time, true);
    return [...h.live];
  };
  setWorldSeed(0, undefined, "volcano");
  const vent = geothermalVentForSegment(1)!;
  const colors = { idle: "#d54b27", warning: "#ff9e3d", eruption: "#fff69b" };
  const seen = new Set<string>();
  for (let i = 0; i < 60; i++) {
    const time = i * GEOTHERMAL_PERIOD / 60;
    const phase = geothermalPhase(vent, time);
    if (seen.has(phase)) continue;
    seen.add(phase);
    const lite = paint(vent.x, time);
    assert.ok(lite.includes(`strokeStyle:${colors[phase]}`), phase);
    assert.deepEqual(paint(vent.x, time), lite);
    assert.ok(paint(vent.x, time, "high").length > lite.length);
  }
  assert.equal(seen.size, 3);
  const target = propsForSegment(2).find(p => p.kind === "rock")!;
  const rock = { target, startTime: 0 };
  state.rocks.set(target.id, rock);
  for (const time of [0.4, ROCK_FALL_TIME - 0.1]) {
    const { x, y } = rockPosition(rock, time);
    const lite = paint(target.x, time);
    assert.ok(lite.includes(`translate:${x},${y}`) && lite.includes("strokeStyle:#ff4b39"));
    assert.ok(paint(target.x, time, "high").length > lite.length);
  }
  assert.ok(!paint(target.x, ROCK_FALL_TIME + 0.01).includes("strokeStyle:#ff4b39"));
  setWorldSeed(0, undefined, "lunar");
  const crystal = propsForSegment(1).find(p => p.kind === "crystal")!;
  const lite = paint(crystal.x, 0);
  assert.ok(lite.includes(`translate:${crystal.x},${crystal.y}`) && lite.includes("strokeStyle:#c4ffff"));
  assert.ok(paint(crystal.x, 0, "high").length > lite.length);
  state.spent.add(crystal.id);
  assert.ok(!paint(crystal.x, 0).includes("strokeStyle:#c4ffff"));
});

test("glider fabric moves only on the live layer and remains visible at lite quality", t => {
  const h = vehicleHarness(t);
  const car = new VehiclePhysics(VEHICLES.glider).car;
  const draw = () => {
    h.live.length = 0;
    h.renderer.draw(h.rc, car, VEHICLES.glider, h.visual);
    return [...h.live];
  };
  const folded = draw();
  h.visual.gliding = true;
  const spread = draw();
  assert.ok(spread.includes("fillStyle:#c7eeff"));
  assert.deepEqual(draw(), spread, "paused scene time freezes wing flex");
  h.rc.time = 0.31;
  assert.notDeepEqual(draw(), spread);
  h.rc.quality = QUALITY_PROFILES.lite;
  const lite = draw();
  assert.ok(lite.includes("fillStyle:#c7eeff") && lite.length < spread.length);
  h.visual.gliding = false; h.rc.time = 0; h.rc.quality = QUALITY_PROFILES.high;
  assert.deepEqual(draw(), folded);
  assert.equal(h.bodies.length, 1);
});

test("crawler belt follows every independent hub and rotating tread without rebaking", t => {
  const h = vehicleHarness(t);
  const config = VEHICLES.crawler;
  const car = new VehiclePhysics(config).car;
  h.visual.upgrades.suspension = 5;
  h.visual.parts.tire = "studs";
  h.rc.quality = QUALITY_PROFILES.lite;
  const belt = () => {
    h.live.length = 0; h.renderer.draw(h.rc, car, config, h.visual);
    const end = h.live.indexOf("strokeStyle:#080f19");
    assert.ok(end > 0 && h.live.includes("strokeStyle:#e1faff"));
    return h.live.slice(h.live.lastIndexOf("beginPath:", end), end);
  };
  const relaxed = belt();
  for (let i = 0; i < config.wheelPositions.length; i++) {
    car.wheelCompression[i] = 0.16;
    assert.notDeepEqual(belt(), relaxed, `support wheel ${i}`);
    car.wheelCompression[i] = 0;
  }
  car.wheelSpin.fill(1.7);
  assert.deepEqual(belt(), relaxed);
  assert.ok(h.live.some(op => op.startsWith("setLineDash:")));
  assert.equal(h.bodies.length, 1);
});

test("honor liveries extend bodySprites cache keys, recycle canvases cleanly and theme glider sails & nitro flames", t => {
  const h = vehicleHarness(t);
  for (const livery of LIVERY_ORDER) {
    h.visual.livery = livery;
    h.preview("rally");
  }
  assert.equal(h.bodies.length, 4, "each livery caches its own body sprite");
  assert.equal(new Set(h.bodies.map(body => body.join(";"))).size, 4, "each livery renders distinct paint");

  // Fill remaining 2 cache slots, then force LRU recycle onto a same-size rally slot.
  h.visual.livery = "rescue"; h.preview("moto");
  h.visual.livery = "carbon"; h.preview("truck");
  assert.equal(h.bodies.length, 6);
  // Oldest entry is rally:0:0:stock:standard:factory (same dimensions as rally with wing).
  const resizesBefore = h.resizes;
  h.visual.parts.mod = "wing";
  h.visual.livery = "ace";
  h.preview("rally");
  assert.equal(h.bodies.length, 6);
  assert.equal(h.clears, 1, "LRU recycled oldest rally canvas via clearRect");
  assert.equal(h.resizes, resizesBefore, "same-vehicle livery recycle reuses canvas without resizing");

  // Glider sail reflects non-factory livery colors live on lite quality.
  const gliderCar = new VehiclePhysics(VEHICLES.glider).car;
  h.visual.parts.mod = "standard";
  h.visual.livery = "ace";
  h.visual.gliding = true;
  h.rc.quality = QUALITY_PROFILES.lite;
  h.live.length = 0;
  h.renderer.draw(h.rc, gliderCar, VEHICLES.glider, h.visual);
  assert.ok(h.live.includes(`fillStyle:${LIVERIES.ace.palette.sailBase}`));
  assert.ok(h.live.includes(`fillStyle:${LIVERIES.ace.palette.sailTip}`));

  // Nitro flame particles pick up each livery's distinct flame palette.
  const particles = new ParticleSystem();
  const rallyCar = new VehiclePhysics(VEHICLES.rally).car;
  particles.spawnNitroFlame(rallyCar, VEHICLES.rally, 1, "rescue");
  const rescueFlames = liveryFlames("rescue");
  const spawnedColors = (particles as unknown as { particles: Array<{ color?: string }> }).particles.map(p => p.color);
  assert.equal(spawnedColors.length, 2);
  assert.ok(spawnedColors.every(c => rescueFlames.includes(c as typeof rescueFlames[number])));
});
