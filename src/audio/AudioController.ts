import type { VehicleId } from "../types";

const ENGINE_TONE: Record<VehicleId, { pitch: number; filter: number }> = {
  rally: { pitch: 1, filter: 1 },
  moto: { pitch: 1.38, filter: 1.28 },
  truck: { pitch: 0.68, filter: 0.72 },
};

/**
 * All game audio is synthesised at runtime. Every scheduled sound is anchored
 * to AudioContext.currentTime — no bare timers — so muting / pausing cannot
 * leave a delayed note hanging in the graph.
 */
export class AudioController {
  muted: boolean;
  private readonly onMutedChange: (muted: boolean) => void;
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private oscA: OscillatorNode | null = null;
  private oscB: OscillatorNode | null = null;

  constructor(initialMuted: boolean, onMutedChange: (muted: boolean) => void) {
    this.muted = initialMuted;
    this.onMutedChange = onMutedChange;
  }

  get ready(): boolean {
    return this.ac !== null;
  }

  ensure(): void {
    if (this.ac) {
      if (this.ac.state === "suspended") void this.ac.resume();
      return;
    }
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return;

    try {
      const ac = new Ctor();
      const master = ac.createGain();
      master.gain.value = this.muted ? 0 : 0.7;
      master.connect(ac.destination);

      const engineGain = ac.createGain();
      engineGain.gain.value = 0;
      const filter = ac.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 280;
      filter.Q.value = 1.2;

      const oscA = ac.createOscillator();
      const oscB = ac.createOscillator();
      oscA.type = "sawtooth";
      oscB.type = "square";
      oscA.frequency.value = 48;
      oscB.frequency.value = 24;
      const subGain = ac.createGain();
      subGain.gain.value = 0.18;
      oscA.connect(filter);
      oscB.connect(subGain);
      subGain.connect(filter);
      filter.connect(engineGain);
      engineGain.connect(master);
      oscA.start();
      oscB.start();

      this.ac = ac;
      this.master = master;
      this.engineGain = engineGain;
      this.filter = filter;
      this.oscA = oscA;
      this.oscB = oscB;
      if (ac.state === "suspended") void ac.resume();
    } catch (_) {
      this.ac = null;
    }
  }

  setMuted(next: boolean): void {
    this.muted = next;
    if (this.master && this.ac) {
      const t = this.ac.currentTime;
      this.master.gain.setTargetAtTime(next ? 0 : 0.7, t, 0.03);
    }
    document.body.classList.toggle("is-muted", next);
    this.onMutedChange(next);
  }

  toggleMuted(): void {
    this.setMuted(!this.muted);
  }

  /** Suspends hardware synthesis while the tab is hidden to cut idle power. */
  setBackgrounded(hidden: boolean): void {
    if (!this.ac) return;
    if (hidden) {
      if (this.ac.state === "running") void this.ac.suspend().catch(() => {});
      return;
    }
    if (!this.muted && this.ac.state === "suspended") {
      void this.ac.resume().catch(() => {});
    }
  }

  /** Continuous engine note; called every animation frame. */
  updateEngine(
    active: boolean,
    gasHeld: boolean,
    speed: number,
    nitro = false,
    vehicleId: VehicleId = "rally",
  ): void {
    if (!this.ac || !this.oscA || !this.oscB || !this.filter || !this.engineGain) {
      return;
    }
    const t = this.ac.currentTime;
    if (active) {
      const tone = ENGINE_TONE[vehicleId];
      const boost = nitro ? 1.22 : 1;
      const base =
        (39 + Math.min(speed * 4.1, 118) + (gasHeld ? 18 : 0)) *
        tone.pitch *
        boost;
      this.oscA.frequency.setTargetAtTime(base, t, 0.08);
      this.oscB.frequency.setTargetAtTime(base * 0.5, t, 0.08);
      this.filter.frequency.setTargetAtTime(
        (210 + speed * 32 + (gasHeld ? 170 : 0) + (nitro ? 260 : 0)) *
          tone.filter,
        t,
        0.08,
      );
      const target =
        0.012 +
        (gasHeld ? 0.028 : 0.006) +
        Math.min(speed * 0.0007, 0.012) +
        (nitro ? 0.012 : 0);
      this.engineGain.gain.setTargetAtTime(target, t, 0.12);
    } else {
      this.engineGain.gain.setTargetAtTime(0, t, 0.08);
    }
  }

  /** Stunt chord when a full 360° flip is banked. */
  flip(): void {
    this.chime(880, 0.12, "triangle", 0.034);
    this.chime(1174, 0.14, "triangle", 0.03, 0, 0.055);
    this.chime(1568, 0.2, "triangle", 0.028, 0, 0.11);
  }

  /** Turbo ignition: a fast sawtooth whoosh sliding upward. */
  nitro(): void {
    this.chime(240, 0.34, "sawtooth", 0.026, 1500);
    this.chime(640, 0.28, "triangle", 0.02, 2400, 0.02);
  }

  /** Magnet activation: a two-step electromagnetic pulse. */
  magnet(): void {
    this.chime(196, 0.28, "sine", 0.032, 392);
    this.chime(392, 0.22, "triangle", 0.026, 784, 0.1);
  }

  fuelPickup(): void {
    this.chime(392, 0.16, "triangle", 0.05);
    this.chime(587, 0.22, "triangle", 0.045, 0, 0.09);
  }

  coinPickup(runCoins: number): void {
    const note = 620 + ((runCoins % 5) * 75);
    this.chime(note, 0.09, "triangle", 0.026);
  }

  crash(): void {
    this.chime(132, 0.4, "sawtooth", 0.055, 44);
    this.chime(82, 0.55, "triangle", 0.04, 32);
  }

  jump(tier: number): void {
    const note = tier === 3 ? 1320 : tier === 2 ? 920 : 680;
    this.chime(note, 0.17 + tier * 0.035, "triangle", 0.035 + tier * 0.01, note * 1.42);
  }

  takeoff(): void {
    this.chime(480, 0.12, "triangle", 0.035, 720);
  }

  landing(tier: number): void {
    if (tier > 0) this.chime(220 + tier * 90, 0.2, "sine", 0.03, 160);
  }

  upgrade(): void {
    this.chime(523, 0.14, "triangle", 0.04);
    this.chime(659, 0.16, "triangle", 0.038, 0, 0.08);
    this.chime(784, 0.24, "triangle", 0.036, 0, 0.16);
  }

  unlock(): void {
    this.chime(392, 0.18, "square", 0.03);
    this.chime(587, 0.2, "triangle", 0.04, 0, 0.12);
    this.chime(880, 0.3, "triangle", 0.038, 0, 0.24);
  }

  select(): void {
    this.chime(440, 0.08, "triangle", 0.03);
    this.chime(660, 0.12, "triangle", 0.026, 0, 0.06);
  }

  deny(): void {
    this.chime(180, 0.14, "square", 0.03, 120);
  }

  /** Ghost finish line crossed: a bright two-step ridge-call. */
  overtake(): void {
    this.chime(1046, 0.12, "triangle", 0.042);
    this.chime(1568, 0.18, "triangle", 0.038, 0, 0.07);
    this.chime(2093, 0.26, "triangle", 0.03, 0, 0.15);
  }

  /** Pit contract banked. */
  mission(): void {
    this.chime(740, 0.12, "triangle", 0.034);
    this.chime(988, 0.16, "triangle", 0.032, 0, 0.08);
    this.chime(1318, 0.24, "triangle", 0.028, 0, 0.16);
  }

  /** Rival challenge won: a short alpine fanfare. */
  challengeWin(): void {
    this.chime(523, 0.14, "square", 0.026);
    this.chime(659, 0.16, "triangle", 0.034, 0, 0.1);
    this.chime(784, 0.18, "triangle", 0.034, 0, 0.2);
    this.chime(1046, 0.36, "triangle", 0.038, 0, 0.3);
  }

  /** Daily trial opened: a single bright seed-note. */
  dailyStart(): void {
    this.chime(880, 0.12, "triangle", 0.028);
    this.chime(1174, 0.2, "sine", 0.026, 0, 0.09);
  }

  private chime(
    freq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    slide = 0,
    delay = 0,
  ): void {
    if (!this.ac || !this.master || this.muted) return;
    const ac = this.ac;
    const start = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slide) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, slide), start + duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.03);
  }
}
