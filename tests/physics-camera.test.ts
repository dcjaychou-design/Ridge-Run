import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCameraView,
  computeBaseScale,
  computeTargetCamera,
  computeZoomMultiplier,
  effectiveCameraWidth,
  stepCameraState,
} from "../src/camera.ts";
import {
  CAMERA_PORTRAIT_MAGNIFICATION,
  GOAL_STEP,
  GRAVITY,
  MAX_LINEAR_SPEED,
  NITRO_MAX_SPEED,
  START_X,
  SUSPENSION_TRAVEL,
  VEHICLES,
  deriveVehicleStats,
} from "../src/constants.ts";
import { remainingNitro, requestNitro } from "../src/physics/fuel.ts";
import { visiblePatches } from "../src/physics/biomes.ts";
import { heightAt, setWorldSeed, slopeAt } from "../src/physics/terrain.ts";
import { VehiclePhysics } from "../src/physics/VehiclePhysics.ts";
import { posterTerrainScreenY } from "../src/ui/PosterGenerator.ts";

function stepPhysics(
  physics: VehiclePhysics,
  steps: number,
  input: {
    throttle: boolean;
    brake: boolean;
    gasHeld: boolean;
    brakeHeld: boolean;
    canDrive: boolean;
  },
  stats = deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 }),
  nitro = false,
) {
  let last = physics.solve(GOAL_STEP, input, stats, { nitro });
  for (let i = 1; i < steps; i++) {
    last = physics.solve(GOAL_STEP, input, stats, { nitro });
  }
  return last;
}

test("start shelf provides a 2.5m flat launch apron and VehiclePhysics rests cleanly on it", () => {
  setWorldSeed(0);
  assert.equal(heightAt(START_X), 0);
  assert.equal(heightAt(START_X - 1.5), 0);
  assert.equal(heightAt(START_X - 2.49), 0);
  assert.ok(heightAt(START_X - 4) < -0.5);

  const physics = new VehiclePhysics(VEHICLES.rally);
  physics.reset();
  assert.equal(physics.car.x, START_X);
  assert.equal(physics.car.vx, 0);

  // Settling at idle on the launch pad should stay calm and grounded
  const idle = stepPhysics(physics, 60, {
    throttle: false,
    brake: false,
    gasHeld: false,
    brakeHeld: false,
    canDrive: true,
  });
  assert.equal(idle.wheelGrounded, true);
  assert.equal(idle.crashed, false);
  assert.ok(Math.abs(physics.car.vx) < 1.2);
});

test("brake slows forward motion first, fresh brake at standstill reverses naturally without hard cap", () => {
  setWorldSeed(0);
  const physics = new VehiclePhysics(VEHICLES.rally);
  const stats = deriveVehicleStats({ engine: 5, suspension: 5, tires: 5, fuel: 5 });
  physics.reset();

  // Accelerate forward first
  stepPhysics(
    physics,
    180,
    { throttle: true, brake: false, gasHeld: true, brakeHeld: false, canDrive: true },
    stats,
  );
  const speedBeforeBraking = physics.car.vx;
  assert.ok(speedBeforeBraking > 6);

  // Holding brake continuously from speed slows down without shifting straight into reverse
  stepPhysics(
    physics,
    240,
    { throttle: false, brake: true, gasHeld: false, brakeHeld: true, canDrive: true },
    stats,
  );
  const speedAfterBraking = physics.car.vx;
  assert.ok(speedAfterBraking < speedBeforeBraking);
  assert.ok(speedAfterBraking > -0.5, `expected braking without reverse gear, got ${speedAfterBraking}`);

  // Fresh brake press at standstill enters natural reverse gear
  physics.reset();
  stepPhysics(
    physics,
    180,
    { throttle: false, brake: true, gasHeld: false, brakeHeld: true, canDrive: true },
    stats,
  );
  const reverseSpeed = physics.car.vx;
  assert.ok(reverseSpeed < -2, `expected natural reverse acceleration, got ${reverseSpeed}`);

  // Holding both pedals clears reverse mode ("brake wins" stops reverse drive)
  stepPhysics(
    physics,
    120,
    { throttle: false, brake: true, gasHeld: true, brakeHeld: true, canDrive: true },
    stats,
  );
  assert.ok(physics.car.vx > reverseSpeed, "expected dual-pedal brake to slow reverse");
});

test("bodyContact detects belly/bumper scraping separately from wheelGrounded", () => {
  setWorldSeed(0);
  const physics = new VehiclePhysics(VEHICLES.truck);
  const stats = deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 });
  physics.reset();

  // High in the air: neither wheels nor chassis touch ground
  physics.car.y -= 10;
  const airborne = physics.solve(
    1 / 120,
    { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
    stats,
    { nitro: false },
  );
  assert.equal(airborne.wheelGrounded, false);
  assert.equal(airborne.bodyContact, false);
  assert.equal(airborne.grounded, false);

  // Drop lower nose-down so chassis probe dips past ground
  physics.reset();
  physics.car.y += 1.4;
  const scrape = physics.solve(
    1 / 120,
    { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
    stats,
    { nitro: false },
  );
  assert.equal(scrape.bodyContact, true);
  assert.equal(scrape.grounded, true);
});

test("camera scale is strictly linear across desktop and mobile and reflects dynamic zoom", () => {
  const desktopBase = computeBaseScale(1920, 36);
  const mobileBase = computeBaseScale(390, 36);
  assert.equal(effectiveCameraWidth(1920, desktopBase), 36);
  assert.equal(effectiveCameraWidth(390, mobileBase), 36);

  // Intro screen preserves exact requested cameraWidth
  const introCam = computeTargetCamera(
    "intro",
    1920,
    1080,
    desktopBase,
    desktopBase,
    { x: START_X, y: 0, vx: 0 },
    false,
  );
  assert.equal(introCam.scale, desktopBase);

  // Playing at high speed + nitro widens live effective FOV consistently
  const targetCam = computeTargetCamera(
    "playing",
    1920,
    1080,
    desktopBase,
    desktopBase,
    { x: START_X + 100, y: 0, vx: NITRO_MAX_SPEED },
    true,
  );
  const zoom = computeZoomMultiplier(NITRO_MAX_SPEED, true);
  assert.ok(zoom < 0.9);
  assert.equal(targetCam.scale, desktopBase * zoom);
  assert.ok(effectiveCameraWidth(1920, targetCam.scale) > 36);
});

test("empty fuel blocks reverse gear and boosted throttle", () => {
  setWorldSeed(0);
  const stats = deriveVehicleStats({ engine: 5, suspension: 5, tires: 5, fuel: 5 });

  // Dry tank + fresh brake press at standstill must not reverse
  const physics = new VehiclePhysics(VEHICLES.rally);
  physics.reset();
  stepPhysics(
    physics,
    180,
    { throttle: false, brake: true, gasHeld: false, brakeHeld: true, canDrive: false },
    stats,
    false,
  );
  assert.ok(
    physics.car.vx > -0.2,
    `empty tank should not power reverse, got vx=${physics.car.vx}`,
  );

  // A dry tank takes priority even when the caller requests boosted throttle.
  physics.reset();
  stepPhysics(
    physics,
    180,
    { throttle: true, brake: false, gasHeld: true, brakeHeld: false, canDrive: false },
    stats,
    true,
  );
  assert.ok(
    physics.car.vx < 0.5,
    `empty tank should not drive boosted throttle, got vx=${physics.car.vx}`,
  );
});

test("coasting drag is a shared deceleration rather than a per-wheel force", () => {
  setWorldSeed(0);
  const stats = deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 });
  const coast = (config: (typeof VEHICLES)[keyof typeof VEHICLES]) => {
    const physics = new VehiclePhysics(config);
    physics.reset();
    // Settle the suspension on the flat apron before measuring pure coasting.
    stepPhysics(
      physics,
      60,
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
      stats,
      false,
    );
    physics.car.vx = 10;
    const res = stepPhysics(
      physics,
      60, // 0.5 s over x = 6..11 (all within the flat d < 7 smoothstep zone)
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
      stats,
      false,
    );
    assert.equal(res.wheelGrounded, true);
    return 10 - physics.car.vx;
  };
  // Rolling resistance + coasting drag is expressed as m/s^2, so axle count and
  // mass must not change it, even with four contact patches on each track.
  const rallyDrop = coast(VEHICLES.rally);
  assert.ok(
    rallyDrop > 0.7 && rallyDrop < 1.6,
    `coasting should slow naturally without slamming brakes, dropped ${rallyDrop.toFixed(2)} m/s`,
  );
  for (const config of Object.values(VEHICLES)) {
    if (config.id === "rally") continue;
    const drop = coast(config);
    if (config.id === "lunar") {
      assert.ok(drop > 0 && drop < rallyDrop * 0.8, `low-resistance rover lost ${drop} m/s`);
      continue;
    }
    assert.ok(Math.abs(drop - rallyDrop) < 0.03,
      `${config.id} coasting should match the rally car, got ${drop.toFixed(3)} vs ${rallyDrop.toFixed(3)}`);
  }
});

test("updated roofPoints trigger crashes when inverted and forceCrash transitions cleanly", () => {
  setWorldSeed(0);
  const stats = deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 });

  for (const config of Object.values(VEHICLES)) {
    const physics = new VehiclePhysics(config);
    physics.reset();
    physics.car.angle = Math.PI;
    physics.car.y = -0.3;
    const ev = physics.solve(
      1 / 120,
      { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true },
      stats,
      { nitro: false },
    );
    assert.equal(ev.crashed, true, `${config.id} inverted on ground should crash`);
  }

  const tipped = new VehiclePhysics(VEHICLES.rally);
  tipped.reset();
  assert.equal(tipped.forceCrash(), true);
  assert.equal(tipped.car.crashed, true);
  assert.equal(tipped.forceCrash(), false);
});

const idleInput = { throttle: false, brake: false, gasHeld: false, brakeHeld: false, canDrive: true };
const gasInput = { ...idleInput, throttle: true, gasHeld: true };
const brakeInput = { ...idleInput, brake: true, brakeHeld: true };

test("each rig seats every wheel, shares one drivetrain and keeps rigid probes clear of the apron", () => {
  setWorldSeed(0);
  const rig = new VehiclePhysics(VEHICLES.rally);
  for (const config of Object.values(VEHICLES)) {
    const { wheelPositions, wheelShares, wheelRadius, wheelLocalY, chassisPoints, roofPoints } = config;
    assert.equal(wheelPositions.length, wheelShares.length);
    assert.ok(wheelShares.every(share => share > 0));
    assert.ok(Math.abs(wheelShares.reduce((sum, share) => sum + share, 0) - 1) < 1e-9);
    assert.ok(wheelPositions.every((x, i) => i === 0 || x > wheelPositions[i - 1]!));
    assert.ok(chassisPoints.every(p => p.y < wheelLocalY + wheelRadius - (config.suspensionTravel ?? SUSPENSION_TRAVEL)));
    assert.ok(roofPoints.every(p => p.y < 0 && Math.abs(p.x) < config.displayLength / 2));
    rig.setVehicle(config);
    rig.reset();
    const atRest = stepPhysics(rig, 180, idleInput);
    assert.equal(atRest.bodyContact, false);
    assert.equal(rig.car.contactCount, wheelPositions.length, config.id);
    for (const wheel of rig.car.wheelWorld) assert.ok(Math.abs(wheel.y + wheelRadius) < 1e-6);
  }
});

test("the rally light rack catches an inverted landing at the new roof line", () => {
  setWorldSeed(0);
  const rig = new VehiclePhysics(VEHICLES.rally);
  rig.reset();
  rig.car.angle = Math.PI;
  rig.car.y = -0.9;
  assert.equal(stepPhysics(rig, 1, idleInput).crashed, false);
  rig.car.y = -0.87;
  assert.equal(stepPhysics(rig, 1, idleInput).crashed, true);
});

test("a one metre drop compresses the struts, rebounds and settles faster with damping upgrades", () => {
  setWorldSeed(0);
  function drop(suspension: number) {
    const rig = new VehiclePhysics(VEHICLES.rally);
    rig.reset();
    rig.car.y -= 1;
    const stats = deriveVehicleStats({ engine: 1, suspension, tires: 1, fuel: 1 });
    const hits: number[] = [];
    let peak = 0;
    let rebound = 0;
    for (let step = 0; step < 240; step++) {
      const event = rig.solve(GOAL_STEP, idleInput, stats, { nitro: false });
      if (event.landingSpeed) hits.push(event.landingSpeed);
      const travel = rig.car.wheelCompression[0]!;
      assert.ok(travel >= 0 && travel <= SUSPENSION_TRAVEL);
      peak = Math.max(peak, travel);
      rebound = Math.max(rebound, -rig.car.vy);
      if (travel > 0) assert.ok(Math.abs(rig.car.wheelWorld[0]!.y + rig.vehicle.wheelRadius) < 1e-6);
    }
    assert.equal(hits.length, 1, "impact is a single transition, not a continuous signal");
    assert.ok(Math.abs(hits[0]! - Math.sqrt(2 * GRAVITY)) < 0.1);
    const rest = rig.car.wheelCompression[0]!;
    assert.ok(Math.abs(rig.car.vy) < 0.001 && rest > 0.03 && peak > rest * 2);
    return { peak, rest, rebound };
  }
  const stock = drop(1);
  const upgraded = drop(10);
  assert.ok(stock.peak > 0.15 && stock.rebound > 0.8);
  assert.ok(upgraded.peak < stock.peak * 0.8 && upgraded.rebound < stock.rebound * 0.7);
  assert.ok(upgraded.rest < stock.rest);
});

test("load moves to the rear under power and the nose under braking on every chassis", () => {
  setWorldSeed(0);
  const rig = new VehiclePhysics(VEHICLES.rally);
  for (const config of Object.values(VEHICLES)) {
    rig.setVehicle(config);
    rig.reset();
    const travel = rig.car.wheelCompression;
    assert.equal(travel.length, config.wheelPositions.length);
    stepPhysics(rig, 120, idleInput);
    stepPhysics(rig, 80, gasInput);
    assert.ok(travel[0]! > travel.at(-1)! + 0.015 && rig.car.angle < 0);
    stepPhysics(rig, 25, brakeInput);
    assert.ok(travel.at(-1)! > travel[0]! + 0.02 && rig.car.angle > 0);
    rig.teleportTo(START_X);
    assert.ok(travel.every((t) => t === 0));
    assert.ok(Math.abs(rig.car.wheelWorld[0]!.y + config.wheelRadius + 0.32) < 1e-6);
  }
});

test("on ice, improved grip turns wheelspin into forward speed", () => {
  setWorldSeed(0, undefined, "medley");
  const ice = visiblePatches(START_X + 500, START_X + 1000).find((p) => p.kind === "ice")!;
  const launch = (tires: number) => {
    const rig = new VehiclePhysics(VEHICLES.rally);
    rig.teleportTo((ice.start + ice.end) / 2);
    const stats = deriveVehicleStats({ engine: 5, suspension: 1, tires, fuel: 1 });
    stepPhysics(rig, 120, idleInput, stats);
    rig.car.vx = rig.car.vy = 0;
    rig.car.wheelSpin.fill(0);
    stepPhysics(rig, 45, gasInput, stats);
    assert.ok(rig.car.wheelWorld.every(({ x }) => x > ice.start && x < ice.end));
    return { speed: rig.car.vx, spin: rig.car.wheelSpin[1]! };
  };
  const stock = launch(1);
  const grip = launch(10);
  assert.ok(grip.speed > stock.speed + 1 && grip.spin < stock.spin);
});

test("airborne taps pitch either way, counter-steering bites and two pedals arrest spin", () => {
  setWorldSeed(0);
  const airborne = (input: typeof idleInput, omega = 0) => {
    const rig = new VehiclePhysics(VEHICLES.rally);
    rig.reset();
    rig.car.y -= 8;
    rig.car.vx = 20;
    rig.car.omega = omega;
    stepPhysics(rig, 30, input);
    return rig.car;
  };
  const back = airborne(gasInput);
  const front = airborne(brakeInput);
  assert.ok(back.angle < -0.2 && front.angle > 0.2);
  assert.equal(back.vx, front.vx);
  assert.ok(Math.abs(airborne(gasInput, 2).omega) < 0.12);
  assert.ok(airborne({ ...brakeInput, gasHeld: true }, 4).omega < 0.6);
  assert.ok(airborne(idleInput, 4).omega > 3);
  assert.ok(Math.abs(airborne({ ...gasInput, canDrive: false }).angle) < 0.04);
});

test("a zero-time solve leaves the pose and the next pedal edge untouched", () => {
  setWorldSeed(0);
  const rig = new VehiclePhysics(VEHICLES.rally);
  rig.reset();
  stepPhysics(rig, 120, idleInput);
  const before = structuredClone(rig.car);
  rig.solve(0, brakeInput, deriveVehicleStats({ engine: 1, suspension: 1, tires: 1, fuel: 1 }), { nitro: false });
  assert.deepEqual(rig.car, before);
  assert.equal(rig.isReversing, false);
  stepPhysics(rig, 1, brakeInput);
  assert.equal(rig.isReversing, true);
});

test("landing detection uses the slope normal even with zero vertical velocity", () => {
  setWorldSeed(0);
  let uphillX = START_X + 40;
  for (let x = START_X + 20; x <= START_X + 400; x += 0.5) {
    if (slopeAt(x) < -0.25) {
      uphillX = x;
      break;
    }
  }
  const rig = new VehiclePhysics(VEHICLES.rally);
  rig.teleportTo(uphillX);
  rig.car.y += 0.34;
  rig.car.vx = 22;
  assert.ok(slopeAt(rig.car.x) < -0.25);
  assert.equal(rig.car.vy, 0);
  const hit = stepPhysics(rig, 1, idleInput);
  assert.ok(hit.wheelGrounded && !hit.wasWheelGrounded && hit.landingSpeed! > 5);
  assert.equal(stepPhysics(rig, 1, idleInput).landingSpeed, 0);
});

test("the chase camera previews rising and falling grades, with bounded look in reverse", () => {
  setWorldSeed(0);
  const base = computeBaseScale(1440, 36);
  const target = (x: number, vx: number) =>
    computeTargetCamera("playing", 1440, 900, base, base, { x, y: 0, vx }, false);
  const still = target(START_X, 0);
  // Find an actual rising grade and falling grade ahead on the current ridge
  let uphillX = START_X + 60;
  let downhillX = START_X + 120;
  for (let x = START_X + 30; x <= START_X + 400; x += 1) {
    const grade = heightAt(x + 12) - heightAt(x);
    if (grade < -2.2) { uphillX = x; break; }
  }
  for (let x = START_X + 30; x <= START_X + 400; x += 1) {
    const grade = heightAt(x + 12) - heightAt(x);
    if (grade > 1.8) { downhillX = x; break; }
  }
  const uphill = target(uphillX, MAX_LINEAR_SPEED);
  const downhill = target(downhillX, MAX_LINEAR_SPEED);
  assert.ok(uphill.y < still.y - 0.5 && downhill.y > still.y + 0.25);
  assert.ok(uphill.x > uphillX + 8);
  const reverse = target(uphillX, -MAX_LINEAR_SPEED);
  assert.ok(reverse.x < uphillX && reverse.x > uphillX - 7);
  assert.ok(still.scale > target(START_X, 14).scale && target(START_X, 14).scale > uphill.scale);
  assert.equal(effectiveCameraWidth(1440, uphill.scale), 43);
});

test("lunar flight widens the lens with altitude and keeps the touchdown area in frame", () => {
  const scale = computeBaseScale(900, 36);
  const target = (y: number) => computeTargetCamera("playing", 900, 400, scale, scale, { x: START_X, y, vx: 0 }, false);
  try {
    setWorldSeed(0);
    const standard = target(-8);
    setWorldSeed(0, undefined, "lunar");
    assert.equal(target(-1).scale, standard.scale);
    const flight = target(-8);
    assert.ok(flight.scale < target(-4).scale && target(-4).scale < standard.scale);
    assert.ok(flight.y > standard.y && -flight.y * flight.scale < 200);
  } finally { setWorldSeed(0); }
});

test("portrait framing blends smoothly and keeps the rig clear through boost, braking and reverse", () => {
  setWorldSeed(0);
  const ratio = (w: number, h: number) => {
    const base = computeBaseScale(w, 36);
    const car = { x: START_X, y: 0, vx: 0 };
    const frame = computeTargetCamera("playing", w, h, base, base, car, false);
    return frame.scale / base;
  };
  assert.ok(Math.abs(ratio(390, 844) - CAMERA_PORTRAIT_MAGNIFICATION) < 1e-8);
  assert.equal(ratio(880, 1000), 1);
  assert.ok(ratio(530, 1000) > ratio(680, 1000) && ratio(680, 1000) > ratio(800, 1000));
  for (const [w, h] of [[390, 844], [844, 390], [1920, 1080]] as const) {
    const base = computeBaseScale(w, 28);
    const car = { x: START_X, y: -0.8, vx: 0, vy: 0 };
    const camera = computeTargetCamera("playing", w, h, base, base, car, false);
    const view = { ...camera };
    for (let i = 0; i < 540; i++) {
      car.vx = Math.min(NITRO_MAX_SPEED, i / 6, Math.max(-5, (420 - i) * 0.3));
      car.x += car.vx / 60;
      car.y = heightAt(car.x) - 0.8;
      car.vy = car.vx * slopeAt(car.x);
      const target = computeTargetCamera("playing", w, h, camera.scale, base, car, i >= 150 && i < 230);
      stepCameraState(camera, target, "playing", 1 / 60);
      applyCameraView(view, camera, i >= 180 && i < 210 ? 0.9 : 0, i / 60);
      const x = 0.5 + (car.x - view.x) * view.scale / w;
      const y = 0.5 + (car.y - view.y) * view.scale / h;
      assert.ok(x > 0.18 && x < 0.7 && y > 0.4 && y < 0.75, `${w}x${h}: ${x}, ${y}`);
      if (car.vx >= 25) assert.ok(x < 0.46, `expect a clear view ahead at speed, got ${x}`);
    }
  }
});

test("chase damping is frame independent and landing shake is bounded in pixels", () => {
  const target = { x: 46, y: -12, scale: 34 };
  const follow = (fps: number) => {
    const camera = { x: 24, y: -3, scale: 40 };
    for (let i = 0; i < fps / 2; i++) stepCameraState(camera, target, "playing", 1 / fps);
    return camera;
  };
  const slow = follow(30);
  const fast = follow(120);
  assert.ok(Math.abs(slow.x - fast.x) + Math.abs(slow.y - fast.y) + Math.abs(slow.scale - fast.scale) < 1e-8);
  for (const scale of [18, 54]) {
    const camera = { x: 10, y: 4, scale };
    const view = { ...camera };
    stepCameraState(camera, target, "paused", 1);
    stepCameraState(camera, target, "playing", 0);
    assert.deepEqual(camera, view);
    applyCameraView(view, camera, 0.75, 0);
    assert.ok(Math.abs((view.y - camera.y) * scale - 3) < 1e-8);
    applyCameraView(view, camera, 3, 0.1);
    assert.ok(Math.abs(view.x - camera.x) * scale <= 2 && Math.abs(view.y - camera.y) * scale <= 5);
    applyCameraView(view, camera, 0, 0.2);
    assert.deepEqual(view, { x: 10, y: 4, scale });
  }
});

test("posterTerrainScreenY matches Canvas Y-down terrain orientation", () => {
  const groundY = 505;
  // Uphill to the right: world height becomes smaller (more negative), so screen Y must rise (< groundY)
  assert.ok(posterTerrainScreenY(groundY, -2, 0) < groundY);
  // Downhill to the right: world height becomes larger (positive), so screen Y must drop (> groundY)
  assert.ok(posterTerrainScreenY(groundY, 2, 0) > groundY);
});

test("manual nitro stores charge until grounded gas + boost, assist restores automatic ignition", () => {
  setWorldSeed(0);
  const rig = new VehiclePhysics(VEHICLES.rally);
  const stats = deriveVehicleStats({ engine: 5, suspension: 5, tires: 5, fuel: 5 });
  const charge = 1.8;
  const step = (input: typeof gasInput, held: boolean, auto: boolean, dt = GOAL_STEP) => {
    const nitro = requestNitro(input, charge, held, auto);
    const event = rig.solve(dt, input, stats, { nitro });
    return remainingNitro(charge, event.nitroActive, dt);
  };
  rig.reset();
  stepPhysics(rig, 90, idleInput);
  assert.equal(step(gasInput, false, false), charge);
  assert.equal(step(gasInput, true, false), charge - GOAL_STEP);
  assert.equal(step(gasInput, false, true), charge - GOAL_STEP);
  assert.equal(step(gasInput, true, true, 0), charge);
  assert.equal(step({ ...gasInput, canDrive: false }, true, true), charge);
  assert.equal(step({ ...gasInput, brake: true, brakeHeld: true }, true, true), charge);
  assert.equal(step(idleInput, true, true), charge);
  assert.equal(requestNitro(gasInput, 0, true, true), false);
  assert.equal(remainingNitro(0.001, true, GOAL_STEP), 0);
  rig.car.y -= 5;
  assert.equal(step(gasInput, true, false), charge);
  assert.equal(step(gasInput, false, true), charge);
});
