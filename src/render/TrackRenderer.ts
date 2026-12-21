import { heightAt, slopeAt } from "../physics/terrain";
import type { CarState, RenderContext, VehicleConfig } from "../types";
import { clamp, mixHex } from "../utils";

interface TrackMark { x: number; y: number; angle: number; born: number; braking: boolean }
const TRAIL_SAMPLES = 24;
const MAX_MARKS = 320;

/** Bounded world-space tire impressions. Sampling never changes the solver. */
export class TrackRenderer {
  // A fixed ring of actual solver samples keeps the wake curved over jumps.
  private readonly wake = Array.from({ length: TRAIL_SAMPLES }, () => ({ x: 0, y: 0, strength: 0, boost: false }));
  private head = 0;
  private marks: TrackMark[] = [];
  private lastX: number[] = [];
  private cursor = 0;
  private time = 0;

  clear(): void {
    this.marks.length = this.lastX.length = 0;
    this.cursor = this.time = this.head = 0;
    this.clearWake();
  }

  clearWake(): void {
    for (const pt of this.wake) pt.strength = 0;
  }

  update(car: CarState, dt: number, rig: VehicleConfig, boost: boolean, braking: boolean, deckWheels = 0): void {
    this.time += dt;
    const sample = this.wake[this.head]!;
    const c = Math.cos(car.angle), s = Math.sin(car.angle);
    const sourceX = rig.exhaustPoint.x, sourceY = rig.exhaustPoint.y;
    sample.x = car.x + sourceX * c - sourceY * s;
    sample.y = car.y + sourceX * s + sourceY * c;
    sample.boost = boost;
    sample.strength = car.crashed ? 0 : boost ? 1 :
      car.contactCount === 0 ? clamp((Math.abs(car.vx) - 9) / 34, 0, 0.48) : 0;
    this.head = (this.head + 1) % TRAIL_SAMPLES;
    if (car.crashed || Math.abs(car.vx) < 1.2) return;
    for (let i = 0; i < car.wheelWorld.length; i++) {
      const wheel = car.wheelWorld[i]!;
      // Upper-route tyres leave no tracks in the dirt several metres below.
      if (!car.contact[i] || (deckWheels & (1 << i)) || Math.abs(wheel.x - (this.lastX[i] ?? -Infinity)) < 0.24) continue;
      this.lastX[i] = wheel.x;
      const mark = { x: wheel.x, y: heightAt(wheel.x), angle: Math.atan(slopeAt(wheel.x)), born: this.time, braking };
      if (this.marks.length < MAX_MARKS) this.marks.push(mark);
      else {
        this.marks[this.cursor] = mark;
        this.cursor = (this.cursor + 1) % MAX_MARKS;
      }
    }
  }

  draw(rc: RenderContext): void {
    const { ctx, width: W, height: H, view, palette: p } = rc;
    ctx.save();
    ctx.strokeStyle = mixHex("#162e29", "#517e8d", p.detailMix.snow);

    for (const mark of this.marks) {
      const x = W * 0.5 + (mark.x - view.x) * view.scale;
      const y = H * 0.5 + (mark.y - view.y) * view.scale + 2;
      const fade = clamp(1 - (this.time - mark.born) / 28, 0, 1);
      if (!fade || x < -20 || x > W + 20 || y > H + 20) continue;
      ctx.lineWidth = Math.max(1, view.scale * (mark.braking ? 0.095 : 0.04));
      ctx.globalAlpha = fade * (mark.braking ? 0.77 : 0.28);
      const dx = Math.cos(mark.angle) * view.scale * 0.08;
      const dy = Math.sin(mark.angle) * view.scale * 0.08;
      ctx.beginPath(); ctx.moveTo(x - dx, y - dy); ctx.lineTo(x + dx, y + dy); ctx.stroke();
    }
    ctx.restore();
  }

  drawWake(rc: RenderContext): void {
    const { ctx, view, width: w, height: h } = rc;
    ctx.save(); ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round";
    for (let i = 1; i < TRAIL_SAMPLES; i++) {
      const a = this.wake[(this.head + i - 1) % TRAIL_SAMPLES]!;
      if (!a.strength) continue;
      const b = this.wake[(this.head + i) % TRAIL_SAMPLES]!;
      const strength = i / TRAIL_SAMPLES;
      ctx.globalAlpha = a.strength * strength * 0.75;
      ctx.strokeStyle = a.boost ? "#6bead6" : "#ffd3a3";
      ctx.lineWidth = Math.max(1, view.scale * strength * (a.boost ? 0.135 : 0.058));
      ctx.beginPath();
      ctx.moveTo((a.x - view.x) * view.scale + w/2, (a.y - view.y) * view.scale + h/2);
      ctx.lineTo((b.x - view.x) * view.scale + w/2, (b.y - view.y) * view.scale + h/2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
