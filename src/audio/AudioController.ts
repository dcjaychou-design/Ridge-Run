import { MAX_SOLVER_SPEED, NITRO_MAX_SPEED, VEHICLES, WIND_PEAK_ACCEL } from "../constants";
import type { BiomeId, SurfaceKind, VehicleId } from "../types";
import { clamp, mulberry32, smoothstep, TAU } from "../utils";

export interface EngineUpdateOptions {
  grounded?: boolean;
  /** Excludes reverse drive. */
  braking?: boolean;
  surface?: SurfaceKind;
  biome?: BiomeId;
  gliding?: boolean;
  /** The rover's airborne jets have their own solver flag, independent of gas. */
  thrusting?: boolean;
  /** Proximity-weighted intensity of an erupting geothermal vent [0, 1]. */
  eruption?: number;
  /** Signed acceleration at the car, from the fixed-step weather field. */
  wind?: number;
  /** Storm chase proximity threat [0, 1] modulating low wind howl. */
  stormThreat?: number;
  /** Optional normalized drivetrain load; inferred from motion if absent. */
  load?: number;
}

const ENGINE = {
  rally: { pitch: 1, brightness: 1, shaft: 0.32 },
  moto: { pitch: 1.32, brightness: 1.24, shaft: 0.19 },
  truck: { pitch: 0.74, brightness: 0.75, shaft: 0.5 },
  glider: { pitch: 1.15, brightness: 1.32, shaft: 0.21 },
  crawler: { pitch: 0.61, brightness: 0.86, shaft: 0.66 },
  hopper: { pitch: 1.24, brightness: 1.42, shaft: 0.26 },
  cargo: { pitch: 0.83, brightness: 0.69, shaft: 0.58 },
  lunar: { pitch: 1.54, brightness: 0.48, shaft: 0.81 },
};
// Acoustic shift points relative to rated cruise speed, not solver gears.
const GEARS = [0.3, 0.54, 0.79, 1.06, 1.47];
const ROAD = {
  ground: { roll: 535, gain: 0.044, rate: 0.9, slip: 890 },
  mud: { roll: 210, gain: 0.069, rate: 0.52, slip: 360 },
  ice: { roll: 1380, gain: 0.019, rate: 1.26, slip: 1510 },
  gravel: { roll: 940, gain: 0.084, rate: 1.12, slip: 1160 },
};
const RIDGE = {
  alpine: { hz: 540, gain: 0.015 },
  glacier: { hz: 910, gain: 0.018 },
  canyon: { hz: 295, gain: 0.021 },
  summit: { hz: 720, gain: 0.022 },
  cavern: { hz: 165, gain: 0.024 },
  fjord: { hz: 810, gain: 0.028 },
  trestle: { hz: 410, gain: 0.019 },
  volcano: { hz: 116, gain: 0.071 },
  lunar: { hz: 880, gain: 0.042 },
};
const COINS = [784, 880, 988, 1175, 1319];
const MASTER = 0.74;
const MAX_TRANSIENTS = 16;
const SAMPLE_RATE = 24000;
const FIRING_HZ = 80;

/** A short uneven firing order, not a pitched sawtooth. Each exhaust puff has
 * its own spark timing, cylinder pressure, damped resonances and turbulent tail.
 * Wrap the tails into the next cycle so the loop has no hard splice. */
function makeTextures(ac: AudioContext) {
  const random = mulberry32(0x72696467);
  const stride = SAMPLE_RATE / FIRING_HZ;
  const exhaust = ac.createBuffer(1, stride * 48, SAMPLE_RATE);
  const pcm = exhaust.getChannelData(0);
  const pressure = [1, 0.74, 0.89, 0.65];
  let dc = 0;
  for (let i = 0; i < 48; i++) {
    const start = i * stride + Math.floor(stride * random() * 0.052);
    const power = pressure[i % 4] * (0.92 + 0.16 * random());
    for (let j = 0; j < stride * 2; j++) {
      const x = j / stride;
      const pulse = power * (1 - Math.exp(-65 * x)) * Math.exp(-3.1 * x);
      const body = Math.sin(TAU * 1.23 * x) + 0.52 * Math.sin(TAU * 2.36 * x)
        + 0.36 * Math.sin(TAU * 4.7 * x) + 0.25 * Math.sin(TAU * 7.2 * x);
      const puff = Math.tanh(1.65 * pulse * (body + (random() - 0.5) * 1.5));
      pcm[(start + j) % pcm.length] += puff;
      dc += puff;
    }
  }
  for (let i = 0; i < pcm.length; i++) pcm[i] -= dc / pcm.length;

  // Independent stereo gusts; sparse, decaying grains give the tyres grit.
  // All air, road and one-shot filters read different offsets of this buffer.
  const noise = ac.createBuffer(2, SAMPLE_RATE * 3, SAMPLE_RATE);
  for (let channel = 0; channel < 2; channel++) {
    const samples = noise.getChannelData(channel);
    let body = 0, grain = 0;
    for (let i = 0; i < samples.length; i++) {
      const white = random() * 2 - 1;
      body += (white - body) * 0.22;
      grain = random() < 0.0012 ? 0.65 : grain * 0.993;
      samples[i] = (0.47 * white + 0.72 * body) * (0.77 + grain);
    }
  }
  return { exhaust, noise };
}

function gainTo(ac: AudioContext, dest: AudioNode, level = 0): GainNode {
  const node = ac.createGain();
  node.gain.value = level;
  node.connect(dest);
  return node;
}

function filterTo(ac: AudioContext, dest: AudioNode, type: BiquadFilterType, hz: number, q: number) {
  const node = ac.createBiquadFilter();
  node.type = type;
  node.frequency.value = hz;
  node.Q.value = q;
  node.connect(dest);
  return node;
}

function stopSource(source: AudioScheduledSourceNode, t: number): void {
  try { source.stop(t); } catch { /* older WebKit rejects a second stop */ }
}

/** Allocate once per driving session. Control-rate updates only retune existing
 * nodes. The oscillator-only path still gives older WebKit builds a motor. */
function makeDrive(
  ac: AudioContext,
  master: GainNode,
  textures: ReturnType<typeof makeTextures> | null,
  sources: AudioScheduledSourceNode[],
) {
  const engineGain = gainTo(ac, master);
  const muffler = filterTo(ac, engineGain, "lowpass", 330, 0.4);
  const shaftGain = gainTo(ac, muffler, 0.32);
  const shaft = ac.createOscillator();
  shaft.type = "triangle";
  shaft.frequency.value = 22;
  shaft.connect(shaftGain);
  sources.push(shaft);

  function loop(buffer: AudioBuffer, dest: AudioNode, rate: number, offset: number) {
    const source = ac.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = rate;
    source.connect(dest);
    source.start(ac.currentTime, offset);
    sources.push(source);
    return source.playbackRate;
  }
  function layer(buffer: AudioBuffer, hz: number, q: number, rate: number, offset: number, lowpass = false) {
    const gain = gainTo(ac, master);
    const filter = filterTo(ac, gain, lowpass ? "lowpass" : "bandpass", hz, q);
    return { level: gain.gain, hz: filter.frequency, q: filter.Q, rate: loop(buffer, filter, rate, offset) };
  }

  let firing: AudioParam;
  let layers;
  if (textures) {
    const { exhaust, noise } = textures;
    firing = loop(exhaust, muffler, 0.45, 0);
    layers = {
      road: layer(noise, 530, 0.86, 0.8, 0),
      skid: layer(noise, 890, 3.8, 1.23, 0.45),
      wind: layer(noise, 180, 0.3, 0.91, 1.1, true),
      ridge: layer(noise, 510, 1.7, 0.62, 1.83),
      jet: layer(noise, 1250, 1.15, 1.44, 2.47),
    };
  } else {
    const fallback = ac.createOscillator();
    fallback.type = "sawtooth";
    fallback.frequency.value = 36;
    fallback.connect(gainTo(ac, muffler, 0.6));
    fallback.start();
    sources.push(fallback);
    firing = fallback.frequency;
  }
  shaft.start();
  return { sources, engineGain, muffler, shaftGain, shaft, firing, layers };
}

/** All synthesis, including delayed notes, uses the audio clock, never timers. */
export class AudioController {
  muted: boolean;
  private readonly onMutedChange: (muted: boolean) => void;
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private textures: ReturnType<typeof makeTextures> | null = null;
  private drive: ReturnType<typeof makeDrive> | null = null;
  private readonly transients = new Set<AudioScheduledSourceNode>();
  private readonly fading = new Set<AudioScheduledSourceNode>();
  private driveUnavailable = false;
  private backgrounded = false;
  private gear = 0;
  private lastUpdate = -Infinity;
  private lastSpeed = 0;
  private lastShift = -Infinity;
  private lastBoost = -Infinity;
  private boosting = false;
  private lastCharge = -Infinity;
  private lastCoin = -Infinity;
  private lastLanding = -Infinity;
  private lastCreak = -Infinity;
  private lastBump = -Infinity;

  constructor(initialMuted: boolean, onMutedChange: (muted: boolean) => void) {
    this.muted = initialMuted;
    this.onMutedChange = onMutedChange;
  }

  get ready(): boolean {
    return this.ac !== null;
  }

  ensure(): void {
    if (this.muted || this.backgrounded || typeof window === "undefined") return;
    if (this.ac) {
      if (this.ac.state !== "running") this.power(true);
      return;
    }
    const Ctor = window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    let ac: AudioContext | undefined;
    try {
      ac = new Ctor();
      const master = gainTo(ac, ac.destination, MASTER);
      if (!master.gain.setTargetAtTime || !master.gain.setValueAtTime) {
        throw new Error("Missing AudioParam automation");
      }
      this.master = master;
      this.ac = ac;
      if (ac.state !== "running") this.power(true);
    } catch {
      try { void ac?.close?.()?.catch(() => {}); } catch { /* unavailable audio device */ }
      return;
    }
    if (typeof ac.createBufferSource === "function") {
      try { this.textures = makeTextures(ac); } catch { /* oscillator fallback */ }
    }
  }

  private power(on: boolean): void {
    const ac = this.ac;
    if (!ac) return;
    try {
      const request = on ? ac.resume?.() : ac.suspend?.();
      void request?.catch(() => {});
    } catch { /* WebKit may reject or throw during an interruption. */ }
  }

  setMuted(next: boolean): void {
    this.muted = next;
    if (!next && !this.ac) this.ensure();
    else this.syncOutput();
    if (typeof document !== "undefined") document.body?.classList.toggle("is-muted", next);
    this.onMutedChange(next);
  }

  toggleMuted(): void {
    this.setMuted(!this.muted);
  }

  setBackgrounded(hidden: boolean): void {
    this.backgrounded = hidden;
    this.syncOutput();
  }

  private syncOutput(): void {
    if (!this.ac || !this.master) return;
    const on = !this.muted && !this.backgrounded;
    const t = this.ac.currentTime;
    if (!on) {
      this.stopDrive(true);
      // The audio clock freezes on suspend. Cancel future notes now, otherwise
      // the end of a fanfare would play on return, potentially minutes later.
      for (const source of this.transients) stopSource(source, t);
      for (const source of this.fading) stopSource(source, t);
      this.transients.clear();
      this.fading.clear();
      this.lastCoin = this.lastLanding = this.lastCharge = this.lastCreak = this.lastBump = -Infinity;
      this.master.gain.setValueAtTime(0, t);
    } else {
      this.master.gain.setTargetAtTime(MASTER, t, 0.018);
    }
    this.power(on);
  }

  private stopDrive(immediate = false): void {
    const drive = this.drive;
    if (!drive || !this.ac) return;
    const t = this.ac.currentTime;
    drive.engineGain.gain.setTargetAtTime(0, t, 0.022);
    if (drive.layers) {
      for (const layer of Object.values(drive.layers)) layer.level.setTargetAtTime(0, t, 0.022);
    }
    for (const source of drive.sources) {
      if (!immediate) {
        // A visibility change can suspend the clock in the middle of a fade.
        this.fading.add(source);
        source.onended = () => this.fading.delete(source);
      }
      stopSource(source, t + (immediate ? 0 : 0.16));
    }
    this.drive = null;
    this.lastUpdate = this.lastShift = -Infinity;
    this.boosting = false;
  }

  updateEngine(
    active: boolean,
    gasHeld: boolean,
    speed: number,
    nitro = false,
    vehicleId: VehicleId = "rally",
    options?: EngineUpdateOptions,
  ): void {
    if (!this.ac || !this.master || this.muted || this.backgrounded || this.driveUnavailable) return;
    if (!active) {
      this.stopDrive();
      return;
    }
    const t = this.ac.currentTime;
    const dt = t - this.lastUpdate;
    if (dt < 1 / 48) return; // audio-rate ramps interpolate between control samples
    this.lastUpdate = t;
    if (!this.drive) {
      const sources: AudioScheduledSourceNode[] = [];
      try {
        this.drive = makeDrive(this.ac, this.master, this.textures, sources);
      } catch {
        // A partial implementation can fail after one loop already started.
        // Release it, try the simple motor once, then leave only UI feedback.
        for (const source of sources) stopSource(source, t);
        this.driveUnavailable = !this.textures;
        this.textures = null;
        this.lastUpdate = -Infinity;
        return;
      }
    }
    const drive = this.drive;
    const tone = ENGINE[vehicleId];
    const v = Number.isFinite(speed) ? clamp(Math.abs(speed), 0, MAX_SOLVER_SPEED) : 0;
    const travel = Math.min(1, v / NITRO_MAX_SPEED);
    const grounded = options?.grounded ?? true;
    const braking = options?.braking ?? false;
    const boost = nitro && gasHeld && grounded && !braking;
    const thrust = vehicleId === "lunar" && !grounded && options?.thrusting;
    const road = ROAD[options?.surface ?? "ground"];
    const ridge = RIDGE[options?.biome ?? "alpine"];
    const ratio = v / VEHICLES[vehicleId].topSpeed;
    const reset = dt > 0.4 || Math.abs(v - this.lastSpeed) > 10;
    const accel = reset ? 0 : clamp((v - this.lastSpeed) / dt, -10, 10);
    this.lastSpeed = v;

    // Hysteresis and a minimum dwell prevent clicking on rolling crests. Do
    // not shift while free-revving in flight, or on the first frame after pause.
    if (reset) {
      this.gear = 0;
      while (this.gear < GEARS.length - 1 && ratio > GEARS[this.gear]) this.gear++;
      this.lastShift = -Infinity;
    } else if (grounded && t - this.lastShift > 0.28) {
      const prev = this.gear;
      if (this.gear < GEARS.length - 1 && ratio > GEARS[this.gear]) this.gear++;
      else if (this.gear > 0 && ratio < GEARS[this.gear - 1] * 0.82) this.gear--;
      if (prev !== this.gear) {
        this.lastShift = t;
        this.burst(470, 165, 0.095, gasHeld ? 0.046 : 0.026);
      }
    }
    const firingJet = boost || !!thrust;
    if (firingJet && !this.boosting) this.lastBoost = t;
    this.boosting = firingJet;
    const shift = Math.exp(-(t - this.lastShift) / 0.067);
    const throttle = gasHeld && !braking;
    const demand = throttle ? (grounded ? 0.82 - 0.017 * accel : 0.31) : 0.06;
    const measured = options?.load ?? demand;
    const load = Number.isFinite(measured) ? clamp(measured, 0, 1) : demand;
    const wheelRev = clamp(ratio / GEARS[this.gear], 0, 1.12);
    const rev = grounded ? wheelRev : throttle ? 0.64 + wheelRev * 0.42 : wheelRev * 0.6;
    const flutter = 1 + 0.008 * Math.sin(9 * t) + 0.005 * Math.sin(21 * t);
    const firing = (35 + rev * 107 + load * 16 + (boost ? 15 : 0)) * tone.pitch * flutter;
    drive.firing.setTargetAtTime(firing / (drive.layers ? FIRING_HZ : 1), t, 0.059);
    drive.shaft.frequency.setTargetAtTime(firing * 0.5, t, 0.06);
    drive.shaftGain.gain.setTargetAtTime(tone.shaft, t, 0.09);
    drive.muffler.frequency.setTargetAtTime(
      (235 + 650 * rev + 560 * load + (boost ? 320 : 0)) * tone.brightness, t, 0.068,
    );
    const level = 0.031 + 0.058 * load + 0.014 * rev + (boost ? 0.012 : 0);
    drive.engineGain.gain.setTargetAtTime(level * (1 - 0.62 * shift), t, shift > 0.4 ? 0.016 : 0.06);
    if (!drive.layers) return;

    const { road: roll, skid, wind, ridge: air, jet } = drive.layers;
    const contact = grounded ? smoothstep(0.3, 4, v) : 0;
    roll.rate.setTargetAtTime(road.rate * (0.6 + 0.98 * travel), t, 0.086);
    roll.hz.setTargetAtTime(road.roll * (0.74 + travel * 0.88), t, 0.08);
    roll.level.setTargetAtTime(contact * road.gain * (0.22 + travel), t, 0.042);
    skid.hz.setTargetAtTime(road.slip * (0.68 + travel * 0.61 + 0.06 * Math.sin(t * 27)), t, 0.042);
    skid.level.setTargetAtTime(braking ? contact * (0.052 + 0.079 * travel) : 0, t, 0.032);

    const pressure = options?.biome === "fjord" ? clamp(Math.abs(options.wind || 0) / WIND_PEAK_ACCEL, 0, 1) : 0;
    const storm = clamp(options?.stormThreat ?? 0, 0, 1);
    const wing = !grounded && options?.gliding ? 1 : 0;
    // Tune the same noise bed into a low, broad vent roar or a narrow, slowly
    // drifting lunar shimmer. No extra sources need starting on a map change.
    const moon = options?.biome === "lunar", volcanic = options?.biome === "volcano";
    const eruption = volcanic ? clamp(options.eruption || 0, 0, 1) : 0;
    const gust = 1 + Math.sin(t * 0.81) * 0.19 + Math.sin(t * 1.73) * 0.12;
    const band = moon ? ridge.hz + 22 * Math.sin(t * 0.47) : ridge.hz * gust + eruption * 77;
    air.q.setTargetAtTime(moon ? 26 : volcanic ? 0.72 : 1.7, t, 0.12);
    air.hz.setTargetAtTime(band + pressure * 690 + storm * 340, t, pressure || storm || volcanic ? 0.14 : 0.67);
    air.level.setTargetAtTime(ridge.gain * gust + pressure * 0.093 + storm * 0.095 + eruption * 0.19, t, 0.16);
    wind.hz.setTargetAtTime(170 + travel * 670 + (grounded ? 0 : 180) + wing * 620 + storm * 220, t, 0.16);
    wind.level.setTargetAtTime(
      travel ** 1.45 * (moon ? 0.016 : grounded ? 0.079 : 0.102) + wing * (0.036 + travel * 0.048) + storm * 0.09,
      t,
      0.14,
    );
    const ignition = Math.exp(-(t - this.lastBoost) / 0.17);
    jet.hz.setTargetAtTime(thrust ? 2470 + 670 * ignition : 1000 + 790 * travel + 930 * ignition, t, 0.06);
    jet.level.setTargetAtTime(firingJet ? (thrust ? 0.038 : 0.052) + 0.041 * ignition : 0, t, 0.045);
  }

  /** Charge cue is separate from the sustained jet while tyres have traction. */
  nitro(): void {
    if (!this.ac || this.muted || this.backgrounded || this.ac.currentTime - this.lastCharge < 0.1) return;
    this.lastCharge = this.ac.currentTime;
    this.burst(380, 2050, 0.27, 0.052);
    this.note(294, 0.21, 0.027, 587);
    this.note(880, 0.23, 0.019, 1175, 0.092);
  }

  coinPickup(runCoins: number): void {
    if (!this.ac || this.muted || this.backgrounded || this.ac.currentTime - this.lastCoin < 0.034) return;
    this.lastCoin = this.ac.currentTime;
    const pitch = COINS[runCoins % COINS.length];
    this.note(pitch, 0.145, 0.029);
    this.note(pitch * 2.04, 0.061, 0.009, 0, 0.004);
  }

  takeoff(): void {
    this.burst(310, 1270, 0.23, 0.063);
    this.note(150, 0.132, 0.021, 250);
  }

  jump(tier: number): void {
    const pitch = tier === 3 ? 1175 : tier === 2 ? 880 : 659;
    this.note(pitch * 0.93, 0.21, 0.027, pitch);
  }

  /** Normal impact speed in m/s. Older callers only report a jump tier. */
  landing(tier: number, speed?: number): void {
    if (!this.ac || this.muted || this.backgrounded || this.ac.currentTime - this.lastLanding < 0.105) return;
    const v = speed !== undefined && Number.isFinite(speed) ? Math.abs(speed) : 3 + 2.5 * tier;
    if (!tier && v < 1.4) return;
    this.lastLanding = this.ac.currentTime;
    const hit = clamp(v / 13, 0, 1);
    this.note(107 + hit * 61, 0.14 + 0.18 * hit, 0.023 + 0.066 * hit, 45);
    this.burst(780 + 460 * hit, 130, 0.11 + hit * 0.13, 0.048 + 0.12 * hit);
    if (hit > 0.38) this.note(195, 0.095, 0.025 * hit, 91, 0.045, "triangle");
  }

  aerialGate(): void { this.call([784, 988, 1175, 1568], 0.044); }

  boostPad(): void {
    this.burst(320, 2450, 0.36, 0.095);
    this.note(225, 0.28, 0.03, 660);
  }

  hop(): void {
    this.note(96, 0.16, 0.068, 49, 0, "triangle");
    this.burst(420, 3300, 0.27, 0.11);
    this.note(240, 0.19, 0.029, 650, 0.035);
  }

  cargoBump(lost = false): void {
    if (!this.ac || this.muted || this.backgrounded) return;
    // Coalesce chatter on washboard sections, but never swallow a dropped box.
    if (!lost && this.ac.currentTime - this.lastBump < 0.24) return;
    this.lastBump = this.ac.currentTime;
    this.burst(780, 215, 0.13, lost ? 0.095 : 0.051);
    this.note(184, 0.11, 0.036, 93, 0, "triangle");
    if (lost) {
      this.note(440, 0.24, 0.032, 165, 0.055, "triangle");
      this.burst(1060, 120, 0.18, 0.085, 0.15);
    }
  }

  rockfall(): void {
    this.burst(1100, 104, 0.42, 0.16);
    this.note(108, 0.35, 0.084, 38, 0, "triangle");
    this.burst(710, 160, 0.21, 0.09, 0.12);
  }

  crystal(): void {
    this.note(880, 0.31, 0.032);
    this.note(1319, 0.39, 0.022, 0, 0.062);
    this.note(1760, 0.51, 0.015, 0, 0.121);
  }

  breakBarrier(ice: boolean): void {
    this.burst(ice ? 4100 : 1350, ice ? 1600 : 190, 0.17, 0.14);
    this.note(ice ? 1800 : 320, 0.13, 0.035, ice ? 1300 : 100, 0, "triangle");
    this.burst(ice ? 2900 : 780, 320, 0.12, 0.095, 0.055);
  }

  bridgeCreak(strain: number, broken = false): void {
    if (!this.ac || this.muted || this.backgrounded || !Number.isFinite(strain)) return;
    if (!broken && (strain <= 0 || this.ac.currentTime - this.lastCreak < 0.52)) return;
    this.lastCreak = this.ac.currentTime;
    const tension = clamp(strain, 0, 1);
    this.note(206 + 74 * tension, 0.31, 0.019 + 0.02 * tension, 91, 0, "triangle");
    this.note(173, 0.21, 0.022, 108, 0.068, "triangle");
    this.burst(820, 210, 0.3, 0.042 + 0.043 * tension);
    if (broken) this.breakBarrier(false);
  }

  rockEcho(): void {
    this.burst(460, 105, 0.24, 0.055);
    this.note(137, 0.32, 0.047, 71);
    this.note(114, 0.31, 0.022, 59, 0.135);
  }

  crash(): void {
    this.burst(1970, 145, 0.49, 0.17);
    this.note(171, 0.42, 0.083, 37, 0, "triangle");
    this.burst(840, 267, 0.26, 0.082, 0.134);
  }

  select(): void {
    this.note(548, 0.077, 0.026, 523, 0, "triangle");
    this.note(784, 0.11, 0.014, 0, 0.026);
  }

  deny(): void {
    this.note(233, 0.14, 0.029, 147, 0, "triangle");
    this.note(165, 0.105, 0.018, 123, 0.072);
  }

  magnet(): void {
    this.note(196, 0.24, 0.03, 392);
    this.note(392, 0.25, 0.024, 784, 0.09);
  }

  flip(): void { this.call([659, 880, 1175], 0.056); }
  fuelPickup(): void { this.call([392, 587], 0.087); }
  upgrade(): void { this.call([523, 659, 784], 0.075); }
  unlock(): void { this.call([392, 587, 880], 0.119); }
  overtake(): void { this.call([784, 1175, 1568], 0.078); }
  mission(): void { this.call([740, 988, 1318], 0.086); }
  challengeWin(): void { this.call([523, 659, 784, 1046], 0.104); }
  dailyStart(): void { this.call([880, 1175], 0.094); }
  draftOpen(): void { this.call([587, 784, 1046], 0.064); }
  medalWin(ace = false): void {
    this.call(ace ? [587, 784, 988, 1175, 1568] : [523, 659, 784, 1046], 0.072);
  }

  private call(notes: number[], gap: number): void {
    notes.forEach((pitch, i) => this.note(pitch, i === notes.length - 1 ? 0.31 : 0.18,
      0.031 - i * 0.002, 0, gap * i, "triangle"));
  }

  private note(hz: number, duration: number, level: number, end = 0, delay = 0, type: OscillatorType = "sine"): void {
    this.play(hz, end, duration, level, delay, type);
  }

  private burst(hz: number, end: number, duration: number, level: number, delay = 0): void {
    if (this.textures) this.play(hz, end, duration, level, delay, "noise");
  }

  private play(hz: number, end: number, duration: number, level: number, delay: number, type: OscillatorType | "noise"): void {
    const ac = this.ac;
    if (!ac || !this.master || this.muted || this.backgrounded || this.transients.size >= MAX_TRANSIENTS) return;
    const start = ac.currentTime + delay;
    const stop = start + duration;
    try {
      const gain = gainTo(ac, this.master);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, stop);
      let source: AudioScheduledSourceNode;
      if (type === "noise") {
        const filter = filterTo(ac, gain, "bandpass", hz, 0.85);
        filter.frequency.setValueAtTime(hz, start);
        filter.frequency.exponentialRampToValueAtTime(end, stop);
        const buffer = ac.createBufferSource();
        buffer.buffer = this.textures!.noise;
        buffer.connect(filter);
        buffer.start(start, start % 2);
        source = buffer;
      } else {
        const osc = ac.createOscillator();
        osc.type = type;
        osc.frequency.setValueAtTime(hz, start);
        if (end) osc.frequency.exponentialRampToValueAtTime(end, stop);
        osc.connect(gain);
        osc.start(start);
        source = osc;
      }
      source.onended = () => this.transients.delete(source);
      source.stop(stop + 0.008);
      this.transients.add(source);
    } catch { /* Optional device audio must never block controls or simulation. */ }
  }
}
