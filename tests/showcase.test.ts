import test from "node:test";
import assert from "node:assert/strict";
import { START_X, TRAILER_HALF_WIDTH, TRAILER_WHEEL_RADIUS, VEHICLES } from "../src/constants.ts";
import { biomePaletteAt, stageInfoAt } from "../src/physics/biomes.ts";
import { MAP_ORDER } from "../src/physics/maps.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { heightAt, setWorldSeed } from "../src/physics/terrain.ts";
import { HomeShowcase } from "../src/render/HomeShowcase.ts";
import type { RenderContext } from "../src/types.ts";

test("menu showcase seats every vehicle on the real slope without moving the live spawn or FOV", () => {
  setWorldSeed(0);
  const live = new VehiclePhysics(VEHICLES.rally);
  live.reset();
  const original = structuredClone(live.car);
  const view = { x: START_X, y: 0, scale: 40 };
  const rc: RenderContext = {
    ctx: {} as CanvasRenderingContext2D,
    width: 1440, height: 900, view, time: 0,
    stage: stageInfoAt(0), palette: biomePaletteAt(0),
  };
  const showcase = new HomeShowcase();
  for (const config of Object.values(VEHICLES)) {
    const composed = showcase.compose(rc, config);
    assert.notEqual(composed.view, view);
    assert.equal(composed.showcase, true);
    const { trailer } = showcase.car;
    assert.equal(Boolean(trailer), config.id === "cargo");
    const front = showcase.car.x + config.displayLength / 2;
    const rear = trailer ? trailer.x - TRAILER_HALF_WIDTH : front - config.displayLength;
    const ratio = (front - rear) * composed.view.scale / rc.width;
    assert.ok(ratio > 0.27 && ratio < (trailer ? 0.43 : 0.4), `${config.id} must be featured without cropping`);
    const centre = ((front + rear) / 2 - composed.view.x) * composed.view.scale / rc.width + 0.5;
    if (trailer) {
      const { x, y } = trailer.wheelWorld;
      assert.ok(Math.abs((heightAt(x) - y) * Math.cos(trailer.angle) - TRAILER_WHEEL_RADIUS) < 0.12);
    }
    assert.ok(centre - ratio / 2 > 0.47 && centre + ratio / 2 < 0.98);
    const lens = composed.view.scale;
    showcase.compose({ ...rc, view: { ...view, scale: 21 } }, config);
    assert.equal(composed.view.scale, lens, "live FOV settings cannot crop the menu car");
    assert.ok(showcase.car.x > START_X + 20);
    for (const wheel of showcase.car.wheelWorld) {
      const clearance = (heightAt(wheel.x) - wheel.y) * Math.cos(showcase.car.angle) - config.wheelRadius;
      assert.ok(Math.abs(clearance) < 0.12, `${config.id} wheel must sit on the slope, clearance=${clearance}`);
    }
    assert.deepEqual(live.car, original);
    assert.deepEqual(view, { x: START_X, y: 0, scale: 40 });
  }

  // The car sits between the upper wordmark and lower controls in portrait.
  for (const config of Object.values(VEHICLES)) {
    for (const [width, height] of [[320,568], [390,844], [768,1024]] as const) {
      const frame = showcase.compose({ ...rc, width, height }, config);
      const { x, y, scale } = frame.view;
      const cx = width / 2 + (showcase.car.x - x) * scale;
      const cy = height / 2 + (showcase.car.y - y) * scale;
      const rear = showcase.car.trailer ? width / 2 + (showcase.car.trailer.x - TRAILER_HALF_WIDTH - x) * scale : cx - config.displayLength * scale / 2;
      const centre = (rear + cx + config.displayLength * scale / 2) / 2;
      assert.ok(centre > width * 0.45 && centre < width * 0.65);
      assert.ok(rear > 0, "rear bumper or trailer must be visible");
      assert.ok(cy > height * 0.42 && cy < height * 0.55);
      assert.ok(cx + config.displayLength * scale * 0.5 < width, "front bumper visible");
      assert.ok(cy + config.displayHeight * scale * 0.5 < height * 0.7, "wheels clear of controls");
    }
  }
});

test("same-seed map changes refit the parked rig above the portrait map drawer", () => {
  const showcase = new HomeShowcase();
  const slopes = new Set<number>();
  try {
    for (const map of MAP_ORDER) {
      setWorldSeed(0, undefined, map);
      const rc = showcase.compose({
        ctx: {} as CanvasRenderingContext2D, width: 390, height: 844, time: 0,
        view: { x: 0, y: 0, scale: 38 }, mapSheet: true,
        stage: stageInfoAt(0), palette: biomePaletteAt(0),
      }, VEHICLES.truck);
      slopes.add(showcase.car.angle);
      for (const wheel of showcase.car.wheelWorld) {
        assert.ok(Math.abs((heightAt(wheel.x) - wheel.y) * Math.cos(showcase.car.angle) - VEHICLES.truck.wheelRadius) < 0.12);
        const bottom = rc.height / 2 + (wheel.y + VEHICLES.truck.wheelRadius - rc.view.y) * rc.view.scale;
        assert.ok(bottom < rc.height * 0.37);
      }
    }
    // Alpine and the medley opening share the same ridge.
    assert.equal(slopes.size, MAP_ORDER.length - 1);
  } finally { setWorldSeed(0); }
});
