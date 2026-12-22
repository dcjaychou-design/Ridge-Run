import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { AudioController } from "../src/audio/AudioController.ts";
import { VEHICLES } from "../src/constants.ts";

// Record the actual Web Audio graph and scheduling calls, not private controller
// state. Time advances only when a test requests it, including while muted.
class Param {
  value = 0;
  targets: number[] = [];
  peak = 0;
  setTargetAtTime(value: number, time: number, ramp: number) {
    assert.ok(Number.isFinite(value) && time >= 0 && ramp > 0);
    this.value = value;
    this.targets.push(value);
  }
  setValueAtTime(value: number) { this.value = value; }
  linearRampToValueAtTime(value: number) { this.peak = value; }
  exponentialRampToValueAtTime(value: number) { this.value = value; }
}

class NodeStub {
  output!: NodeStub;
  gain = new Param();
  frequency = new Param();
  Q = new Param();
  type = "";
  connect(node: NodeStub) { this.output = node; }
}

class Source extends NodeStub {
  playbackRate = new Param();
  loop = false;
  startAt = NaN;
  stopAt = Infinity;
  onended?: () => void;
  start(t = 0) { this.startAt = t; }
  stop(t: number) { this.stopAt = t; }
}

class Context {
  currentTime = 2;
  state = "running";
  destination = new NodeStub();
  gains: NodeStub[] = [];
  sources: Source[] = [];
  buffers: Float32Array[][] = [];
  createGain() {
    const gain = new NodeStub();
    this.gains.push(gain);
    return gain;
  }
  createBiquadFilter() { return new NodeStub(); }
  createBuffer(n: number, size: number) {
    const channels = Array.from({ length: n }, () => new Float32Array(size));
    this.buffers.push(channels);
    return { getChannelData: (i: number) => channels[i] };
  }
  createOscillator() {
    const source = new Source();
    this.sources.push(source);
    return source;
  }
  createBufferSource() { return this.createOscillator(); }
  async suspend() { this.state = "suspended"; }
  async resume() { this.state = "running"; }
}

function fixture(t: TestContext, muted = false) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const ac = new Context();
  const changes: boolean[] = [];
  const audio = new AudioController(muted, (value) => changes.push(value));
  const browser = { AudioContext: class { constructor() { return ac; } } };
  Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  return { ac, audio, browser, changes };
}

test("gesture creates reusable non-silent PCM; high refresh rates do not allocate per frame", (t) => {
  const { ac, audio } = fixture(t);
  audio.updateEngine(true, true, 10);
  assert.equal(audio.ready, false);
  audio.ensure();
  audio.ensure();
  assert.equal(ac.sources.length, 0, "menus must not start any loops");
  assert.equal(ac.buffers.length, 2);
  const [motor, stereo] = ac.buffers;
  const pcm = motor[0];
  assert.ok(pcm.every(Number.isFinite));
  assert.ok(Math.abs(pcm.reduce((a, b) => a + b) / pcm.length) < 1e-6, "no DC rumble");
  assert.ok(pcm.some(v => v > 0.4) && pcm.some(v => v < -0.4));
  assert.notDeepEqual(stereo[0], stereo[1]);
  audio.updateEngine(true, true, 10);
  const initial = ac.sources.length;
  assert.ok(initial > 2 && initial <= 8);
  for (let i = 0; i < 240; i++) {
    ac.currentTime += 1 / 240;
    audio.updateEngine(true, true, 10);
  }
  const calls = ac.sources.find(s => s.loop)!.playbackRate.targets.length;
  assert.ok(calls > 20 && calls <= 49, `control updates in one second: ${calls}`);
  assert.equal(ac.sources.length, initial);
  assert.equal(ac.buffers.length, 2);
  audio.updateEngine(false, false, 0);
  assert.ok(ac.sources.every(s => s.stopAt <= ac.currentTime + 0.2));
  audio.updateEngine(false, false, 0);
  assert.equal(ac.sources.length, initial);
  audio.updateEngine(true, false, 3);
  assert.equal(ac.sources.length, 2 * initial);
  assert.equal(ac.buffers.length, 2, "resuming must reuse both PCM buffers");
});

test("motor follows load, gear hysteresis, air revs and each rig's timbre", (t) => {
  const { ac, audio } = fixture(t);
  audio.ensure();
  const threshold = VEHICLES.rally.topSpeed * 0.3;
  audio.updateEngine(true, false, threshold - 0.1, false, "rally", { load: 0 });
  const motor = ac.sources.find(s => s.loop)!;
  const filter = motor.output;
  const gain = filter.output.gain;
  const coasting = [motor.playbackRate.value, gain.value, filter.frequency.value];
  ac.currentTime += 0.05;
  audio.updateEngine(true, true, threshold - 0.1, false, "rally", { load: 1 });
  const revving = motor.playbackRate.value;
  assert.ok(revving > coasting[0] && gain.value > coasting[1] && filter.frequency.value > coasting[2]);
  const count = ac.sources.length;
  ac.currentTime += 0.05;
  audio.updateEngine(true, true, threshold + 0.1, false, "rally", { grounded: false });
  assert.equal(ac.sources.length, count, "no mechanical shift in midair");
  ac.currentTime += 0.05;
  audio.updateEngine(true, true, threshold + 0.1);
  assert.ok(motor.playbackRate.value < revving * 0.85, "upshift must actually drop RPM");
  const shift = ac.sources.length;
  assert.ok(shift > count);
  for (const offset of [-0.2, 0.1, -0.1, 0.2]) {
    ac.currentTime += 0.31;
    audio.updateEngine(true, true, threshold + offset);
  }
  assert.equal(ac.sources.length, shift, "speed jitter must not chatter near a shift point");
  ac.currentTime += 0.31;
  audio.updateEngine(true, false, threshold * 0.7);
  assert.ok(ac.sources.length > shift, "downshift on deceleration");
  const rates = (["crawler", "truck", "cargo", "rally", "glider", "hopper", "moto", "lunar"] as const).map(id => {
    ac.currentTime += 1;
    audio.updateEngine(true, true, VEHICLES[id].topSpeed * 0.5, false, id);
    return motor.playbackRate.value;
  });
  assert.ok(rates.every((rate, i) => !i || rates[i - 1] < rate));
  ac.currentTime += 0.1;
  audio.updateEngine(true, true, NaN, false, "moto", { load: Infinity });
  assert.ok(Number.isFinite(motor.playbackRate.value));
});

test("road, slip, gusts, wind pressure and nitro respond independently to telemetry", (t) => {
  const { ac, audio } = fixture(t);
  audio.ensure();
  audio.updateEngine(true, false, 0);
  const [, road, skid, wind, ridge, jet] = ac.sources.filter(s => s.loop);
  const level = (source: Source) => source.output.output.gain.value;
  assert.equal(level(road) + level(skid) + level(wind) + level(jet), 0);
  assert.ok(level(ridge) > 0);
  const bands = (["mud", "ground", "ice"] as const).map(surface => {
    ac.currentTime += 0.1;
    audio.updateEngine(true, false, 18, false, "rally", { surface, braking: true });
    assert.ok(level(road) > 0 && level(skid) > 0);
    return road.output.frequency.value;
  });
  assert.ok(bands[0] < bands[1] && bands[1] < bands[2]);
  const slowWind = level(wind);
  const alpine = ridge.output.frequency.value;
  ac.currentTime += 0.1;
  audio.updateEngine(true, true, 33, true, "rally", { grounded: false, braking: true, biome: "glacier" });
  assert.equal(level(road) + level(skid) + level(jet), 0);
  assert.ok(level(wind) > slowWind && ridge.output.frequency.value > alpine);
  ac.currentTime += 0.1;
  audio.updateEngine(true, true, 33, true);
  const ignition = level(jet);
  ac.currentTime += 0.1;
  audio.updateEngine(true, true, 33, true, "rally", { biome: "cavern" });
  assert.ok(ridge.output.frequency.value < alpine && level(ridge) > 0);
  ac.currentTime += 0.32;
  audio.updateEngine(true, true, 33, true);
  assert.ok(ignition > level(jet) && level(jet) > 0);
  ac.currentTime += 0.1;
  audio.updateEngine(true, false, 33, true);
  assert.equal(level(jet), 0);
  audio.updateEngine(false, false, 33);
  for (const s of [road, skid, wind, ridge, jet]) assert.equal(level(s), 0);
});

test("landing scales with normal speed; charge and coin bursts coalesce; voices are bounded and reclaimed", (t) => {
  const { ac, audio } = fixture(t);
  audio.ensure();
  audio.landing(0, 0.35);
  assert.equal(ac.sources.length, 0);
  audio.landing(1, 2);
  const light = ac.sources[0].output.gain.peak;
  ac.currentTime += 0.2;
  const n = ac.sources.length;
  audio.landing(1, -11);
  assert.ok(ac.sources[n].output.gain.peak > light * 1.6);
  audio.nitro();
  audio.coinPickup(1);
  const once = ac.sources.length;
  assert.ok(once >= n + 5);
  audio.nitro();
  audio.coinPickup(2);
  assert.equal(ac.sources.length, once, "combine simultaneous flip/perfect landing charges and magnet pickups");
  for (let i = 0; i < 60; i++) audio.select();
  assert.ok(ac.sources.length > once && ac.sources.length <= 16);
  for (const source of ac.sources) {
    assert.ok(source.startAt >= 2 && source.stopAt > source.startAt && source.stopAt < source.startAt + 1);
    source.onended?.();
  }
  const after = ac.sources.length;
  audio.takeoff(); audio.crash(); audio.deny();
  assert.ok(ac.sources.length >= after + 5, "ended voices must free the budget");
});

test("mute and background stop fading loops and future notes without restarting a paused race", (t) => {
  const { ac, audio, changes } = fixture(t, true);
  audio.ensure();
  assert.equal(audio.ready, false);
  audio.toggleMuted();
  audio.updateEngine(true, true, 14);
  audio.challengeWin();
  assert.ok(ac.sources.some(s => s.startAt > ac.currentTime));
  audio.updateEngine(false, false, 0);
  audio.setBackgrounded(true);
  assert.ok(ac.sources.every(s => s.stopAt === ac.currentTime));
  assert.equal(ac.state, "suspended");
  const count = ac.sources.length;
  audio.ensure(); audio.select(); audio.updateEngine(true, true, 12);
  assert.equal(ac.sources.length, count);
  assert.equal(ac.state, "suspended");
  audio.setMuted(true);
  audio.setBackgrounded(false);
  assert.equal(ac.state, "suspended", "foregrounding must not override mute");
  audio.setMuted(false);
  assert.equal(ac.state, "running");
  assert.equal(ac.sources.length, count, "foregrounding must not restart the race");
  audio.select();
  assert.ok(ac.sources.length > count, "menu feedback survives a pause");
  audio.setMuted(true);
  assert.ok(ac.sources.every(s => s.stopAt === ac.currentTime));
  assert.deepEqual(changes, [false, true, false, true]);
});

test("a mid-construction device failure drops partial loops and retries only the lightweight graph", (t) => {
  const { ac, audio } = fixture(t);
  let attempts = 0;
  ac.createBufferSource = () => {
    if (++attempts > 1) throw new Error("device allocation limit");
    return ac.createOscillator();
  };
  audio.ensure();
  audio.updateEngine(true, true, 7);
  assert.ok(ac.sources.some(s => s.loop));
  assert.ok(ac.sources.every(s => s.stopAt === ac.currentTime));
  audio.updateEngine(true, true, 7);
  const playing = ac.sources.filter(s => s.stopAt === Infinity);
  assert.ok(playing.length > 0 && playing.every(s => !s.loop));
  assert.equal(attempts, 2);
});

test("unsupported, prefixed and partially available Web Audio degrade without interrupting play", async (t) => {
  const { ac, audio, browser } = fixture(t);
  const ctor = browser.AudioContext;
  Object.assign(browser, { AudioContext: undefined });
  audio.ensure();
  assert.equal(audio.ready, false);
  Object.assign(browser, { webkitAudioContext: ctor });
  audio.setBackgrounded(true);
  audio.ensure();
  assert.equal(audio.ready, false);
  audio.setBackgrounded(false);
  ac.state = "suspended";
  Object.assign(ac, {
    createBufferSource: undefined,
    resume: async () => { throw new Error("interrupted"); },
    suspend: () => { throw new Error("device gone"); },
  });
  audio.ensure();
  audio.updateEngine(true, true, 4);
  assert.equal(audio.ready, true);
  assert.ok(ac.sources.length >= 1 && ac.sources.every(s => !s.loop));
  audio.fuelPickup();
  audio.setBackgrounded(true);
  assert.ok(ac.sources.every(s => s.stopAt === ac.currentTime));
  await Promise.resolve();
});

test("fjord wind and gliding retune separate loops; bridge stress is throttled until failure", t => {
  const { ac, audio } = fixture(t);
  audio.ensure();
  const update = (gliding: boolean, wind: number) => {
    ac.currentTime += 0.1;
    audio.updateEngine(true, false, 15, false, "glider", { grounded: false, biome: "fjord", gliding, wind });
  };
  update(false, 0);
  const [, , , air, ridge] = ac.sources.filter(s => s.loop);
  const windLevel = air.output.output.gain.value, ridgeLevel = ridge.output.output.gain.value;
  const before = ac.sources.length;
  update(true, -5);
  assert.ok(air.output.output.gain.value > windLevel);
  assert.ok(ridge.output.output.gain.value > 2 * ridgeLevel);
  update(false, 5);
  assert.equal(air.output.output.gain.value, windLevel);
  assert.equal(ac.sources.length, before);
  audio.bridgeCreak(0.65);
  const creak = ac.sources.length;
  assert.ok(creak > before);
  audio.bridgeCreak(1);
  assert.equal(ac.sources.length, creak);
  audio.bridgeCreak(1, true);
  assert.ok(ac.sources.length > creak);
  const count = ac.sources.length;
  audio.setBackgrounded(true);
  audio.bridgeCreak(1, true);
  assert.equal(ac.sources.length, count);
  assert.ok(ac.sources.every(s => s.stopAt === ac.currentTime));
});

test("mine warning echoes use bounded audio-clock voices and respect mute", (t) => {
  const { ac, audio } = fixture(t);
  audio.ensure();
  audio.rockEcho();
  assert.ok(ac.sources.some(source => source.startAt > ac.currentTime));
  const count = ac.sources.length;
  audio.setMuted(true);
  audio.rockEcho();
  assert.equal(ac.sources.length, count);
  assert.ok(ac.sources.every(source => source.stopAt === ac.currentTime));
});

test("volcanic gravel and eruptions, lunar resonance and air jets share the existing drive graph", t => {
  const { ac, audio } = fixture(t);
  audio.ensure();
  audio.updateEngine(true, false, 12, false, "lunar", { biome: "volcano" });
  const [, road, , wind, air, jet] = ac.sources.filter(s => s.loop);
  const level = (s: Source) => s.output.output.gain.value;
  const count = ac.sources.length, quiet = level(air), dirt = level(road), normalWind = level(wind);
  ac.currentTime += 0.1;
  audio.updateEngine(true, false, 12, false, "lunar", { biome: "volcano", surface: "gravel", eruption: 1, thrusting: true });
  assert.ok(level(air) > quiet * 2 && air.output.frequency.value < 250);
  assert.ok(level(road) > dirt);
  assert.equal(level(jet), 0, "grounded rovers still need ground nitro");
  const rumbleQ = air.output.Q.value;
  ac.currentTime += 0.1;
  audio.updateEngine(true, false, 12, false, "lunar", { grounded: false, biome: "lunar", thrusting: true });
  assert.ok(level(wind) < normalWind && air.output.frequency.value > 800 && air.output.Q.value > rumbleQ);
  assert.ok(level(jet) > 0, "rover thrust is independent of the throttle");
  assert.equal(level(road), 0);
  ac.currentTime += 0.1;
  audio.updateEngine(true, true, 12, true, "lunar", { grounded: false, biome: "lunar" });
  assert.equal(level(jet), 0, "ground nitro must not leak into flight");
  ac.currentTime += 0.1;
  audio.updateEngine(true, false, 12, false, "cargo", { grounded: false, thrusting: true });
  assert.equal(level(jet), 0, "a stale thrust flag cannot power another vehicle");
  assert.equal(ac.sources.length, count);
  audio.setBackgrounded(true);
  assert.ok(ac.sources.every(s => s.stopAt === ac.currentTime));
});

test("box bumps coalesce without dropping loss feedback; special cues respect mute and background", t => {
  const { ac, audio } = fixture(t);
  audio.ensure();
  audio.cargoBump();
  const first = ac.sources.length;
  assert.ok(first > 0);
  ac.currentTime += 0.05;
  audio.cargoBump();
  assert.equal(ac.sources.length, first);
  audio.cargoBump(true);
  assert.ok(ac.sources.length > 2 * first);
  const cues = [() => audio.hop(), () => audio.crystal(), () => audio.rockfall(), () => audio.cargoBump(true)];
  for (const cue of cues) {
    for (const source of ac.sources) source.onended?.();
    const before = ac.sources.length;
    cue();
    assert.ok(ac.sources.length > before);
    assert.ok(ac.sources.slice(before).every(s => s.stopAt > s.startAt && s.stopAt < ac.currentTime + 1));
  }
  const count = ac.sources.length;
  audio.setBackgrounded(true);
  for (const cue of cues) cue();
  audio.setBackgrounded(false);
  audio.setMuted(true);
  for (const cue of cues) cue();
  assert.equal(ac.sources.length, count);
});

test("storm threat modulates existing wind/ridge loops with zero allocations and pauses cleanly", (t) => {
  const { ac, audio } = fixture(t);
  audio.ensure();
  ac.currentTime += 0.1;
  audio.updateEngine(true, true, 14, false, "rally", { grounded: true, biome: "glacier", stormThreat: 0 });
  const [, , , windLoop, ridgeLoop] = ac.sources.filter(s => s.loop);
  const calmWind = windLoop!.output.output.gain.value;
  const calmRidge = ridgeLoop!.output.output.gain.value;
  const countBefore = ac.sources.length;

  ac.currentTime += 0.1;
  audio.updateEngine(true, true, 14, false, "rally", { grounded: true, biome: "glacier", stormThreat: 0.9 });
  assert.equal(ac.sources.length, countBefore, "storm howl reuses existing loops without allocating nodes");
  assert.ok(windLoop!.output.output.gain.value > calmWind);
  assert.ok(ridgeLoop!.output.output.gain.value > calmRidge);

  audio.draftOpen();
  audio.medalWin(true);
  assert.ok(ac.sources.length > countBefore);

  audio.updateEngine(false, false, 0, false);
  assert.ok(windLoop!.output.output.gain.value === 0);
});
