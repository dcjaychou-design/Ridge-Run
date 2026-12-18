import type { RenderContext } from "../types";
import { clamp, hash, mixHex, roundRect, TAU, withAlpha } from "../utils";

/** Floating sun motes and a faint generated film grain. */
export class AtmosphereRenderer {
  private noisePattern: CanvasPattern | null = null;
  private vignetteKey = "";
  private vignetteGrad: CanvasGradient | null = null;

  init(ctx: CanvasRenderingContext2D): void {
    try {
      const n = document.createElement("canvas");
      n.width = 180;
      n.height = 180;
      const nctx = n.getContext("2d");
      if (!nctx) return;
      const data = nctx.createImageData(n.width, n.height);
      for (let i = 0; i < data.data.length; i += 4) {
        const v = Math.random() * 255;
        data.data[i] = v;
        data.data[i + 1] = v;
        data.data[i + 2] = v;
        data.data[i + 3] = 30;
      }
      nctx.putImageData(data, 0, 0);
      this.noisePattern = ctx.createPattern(n, "repeat");
    } catch (_) {
      this.noisePattern = null;
    }
  }

  /** A second, slower moving scale reference: the shuttle climbs the pass
   * while its cable pylons slide behind the road. One span repeats every 480 m. */
  drawPass(rc: RenderContext): void {
    const { ctx, width: W, height: H, view, palette: p, time } = rc;
    const span = Math.max(H * 0.82, W * 0.49);
    const offset = (view.x - 85) * (span / 240);
    const anchor = W * 0.926 - offset;
    const weight = 1 - p.detailMix.rock;
    if (weight < 0.025) return;
    const ink = mixHex(p.nearTop, p.treeColor, 0.46);
    const size = Math.min(H / 850, W / 740);
    const floor = H * 0.72;
    ctx.save(); ctx.globalAlpha = weight * 0.85;
    for (let i = Math.floor(-anchor / span); i <= Math.floor((W - anchor) / span) + 1; i++) {
      const x = anchor + i * span;
      const upper = i % 2 === 0;
      const y = H * (upper ? 0.382 : 0.657);
      const endY = H * (upper ? 0.657 : 0.382);
      const midY = (y + endY) / 2 + H * 0.056;
      ctx.strokeStyle = ink;ctx.lineWidth = Math.max(0.65, 1.32 * size);
      ctx.beginPath();ctx.moveTo(x, y);ctx.quadraticCurveTo(x - span / 2, midY, x - span, endY);ctx.stroke();
      if (x > -40 && x < W + 40) {
        ctx.lineWidth = Math.max(1, 3 * size);
        ctx.beginPath();ctx.moveTo(x - 18 * size, floor);ctx.lineTo(x - 3 * size, y);
        ctx.lineTo(x + 3 * size, y);ctx.lineTo(x + 18 * size, floor);ctx.stroke();
        const levels = upper ? 9 : 3;
        ctx.lineWidth = 1.45 * size;
        ctx.beginPath();
        for (let j = 0; j < levels; j++) {
          const a = j / levels, b = (j + 1) / levels;
          const side = j % 2 ? 1 : -1;
          ctx.moveTo(x + side * (3 + a * 15) * size, y + a * (floor - y));
          ctx.lineTo(x - side * (3 + b * 15) * size, y + b * (floor - y));
        }
        ctx.stroke();ctx.fillStyle = ink;
        ctx.fillRect(x - 18 * size, y - 1, 36 * size, 4 * size);
        ctx.fillRect(x - size, y - 18 * size, 2 * size, 22 * size);
        ctx.fillStyle = "#ff5732";
        ctx.beginPath();ctx.moveTo(x + 1,y-18*size);
        ctx.lineTo(x+19*size, y-(13+Math.sin(time*4)*2)*size);ctx.lineTo(x+1, y-10*size);ctx.fill();
      }
      const phase = (time * 0.029 + 0.20) % 1;
      const cx = x - span * phase;
      const cy = (1-phase)**2*y + 2*(1-phase)*phase*midY + phase**2*endY;
      if (cx < -30 || cx > W + 30) continue;
      ctx.save();ctx.translate(cx,cy);ctx.scale(size,size);ctx.rotate(Math.sin(time*1.7)*0.04);
      ctx.fillStyle = ink;ctx.fillRect(-4,-2,8,4);ctx.fillRect(-1,0,2,12);
      roundRect(ctx,-12,10,24,18,4);ctx.fill();
      ctx.fillStyle = mixHex("#fd7042", p.crestColor, 0.15);ctx.fillRect(-10,22,20,4);
      ctx.fillStyle = p.sunCore;ctx.fillRect(-10,13,7,7);ctx.fillRect(-1,13,5,7);ctx.fillRect(6,13,4,7);ctx.restore();
    }
    ctx.restore();
  }

  drawMotes(rc: RenderContext): void {
    const mix = rc.palette.detailMix;
    if (mix.pine > 0.02) this.drawSunMotes(rc, mix.pine);
    if (mix.snow > 0.02) this.drawSnow(rc, mix.snow);
    if (mix.rock > 0.02) this.drawSand(rc, mix.rock);
    if (mix.aurora > 0.02) this.drawNightMotes(rc, mix.aurora);
  }

  /** Peripheral streaks leave the car and the next landing area readable. */
  drawMotion(rc: RenderContext, speed: number, nitro: boolean): void {
    const amount = clamp((Math.abs(speed) - 17) / 24, 0, 1);
    if (amount <= 0) return;
    const { ctx, width: W, height: H, time } = rc;
    ctx.save();
    ctx.lineWidth = nitro ? 1.3 : 0.8;
    ctx.strokeStyle = nitro ? "#c4f4e9" : rc.palette.rimSoft;
    for (let i = 0; i < 16; i++) {
      const q = hash(i * 13.7);
      const cycle = (time * (0.5 + q) + q * 5) % 1;
      const side = i % 2 ? 1 : -1;
      const x = W * 0.5 + side * W * (0.3 + cycle * 0.26);
      const y = H * (0.23 + hash(i * 7.3) * 0.55);
      ctx.globalAlpha = Math.sin(cycle * Math.PI) * amount * (nitro ? 0.26 : 0.1);
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x + side * (20 + q * 70) * amount, y + (y - H * 0.55) * 0.025);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSunMotes(rc: RenderContext, weight: number): void {
    const { ctx, width: W, height: H, time: t } = rc;
    ctx.save();
    ctx.globalAlpha = weight;
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 16; i++) {
      const x = ((hash(i * 8.3) * W + t * (3 + i * 0.22)) % (W + 60)) - 30;
      const y = hash(i * 5.1) * H * 0.7 + Math.sin(t * 0.3 + i) * 8;
      const a = 0.13 + hash(i * 2.7) * 0.31;
      ctx.fillStyle = `rgba(244,196,123,${a})`;
      ctx.beginPath();
      ctx.arc(x, y, 0.8 + hash(i * 4.2) * 1.3, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Glacier: flakes drifting toward the car, with a little side-sway. */
  private drawSnow(rc: RenderContext, weight: number): void {
    const { ctx, width: W, height: H, time: t } = rc;
    ctx.save();
    ctx.globalAlpha = weight;
    for (let i = 0; i < 46; i++) {
      const speed = 24 + (i % 7) * 7;
      const x =
        (hash(i * 4.3) * W -
          t * (12 + (i % 5) * 4) +
          Math.sin(t * 0.7 + i * 1.4) * 18 +
          W * 2) %
        (W + 40);
      const y = (hash(i * 9.1) * H + t * speed) % (H + 30);
      const r = 0.8 + hash(i * 2.3) * 1.9;
      ctx.fillStyle = `rgba(238,252,255,${0.2 + hash(i * 6.5) * 0.42})`;
      ctx.beginPath();
      ctx.ellipse(x - 20, y - 15, r, r * 0.7, 0.5, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Canyon: fast horizontal sand streaks. */
  private drawSand(rc: RenderContext, weight: number): void {
    const { ctx, width: W, height: H, time: t } = rc;
    ctx.save();
    ctx.globalAlpha = weight;
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 34; i++) {
      const speed = 90 + (i % 6) * 26;
      const x =
        (((hash(i * 6.7) * W - t * speed) % (W + 120)) + W + 120) %
          (W + 120) -
        60;
      const y = hash(i * 3.9) * H * 0.78 + 20;
      const len = 10 + hash(i * 8.2) * 34;
      const alpha = 0.06 + hash(i * 5.1) * 0.14;
      ctx.strokeStyle = withAlpha(i % 4 === 0 ? "#f0b15e" : "#d98a5a", alpha);
      ctx.lineWidth = 0.7 + hash(i * 4.4) * 1.1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y - 1.5);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Night summit: faint cold motes drifting up from the ridge. */
  private drawNightMotes(rc: RenderContext, weight: number): void {
    const { ctx, width: W, height: H, time: t } = rc;
    ctx.save();
    ctx.globalAlpha = weight;
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 22; i++) {
      const x =
        ((hash(i * 7.1) * W + Math.sin(t * 0.4 + i) * 16) % (W + 40)) - 20;
      const y =
        H -
        ((hash(i * 4.9) * H * 0.8 + t * (4 + (i % 5) * 2)) % (H * 0.8));
      const a = 0.05 + hash(i * 3.3) * 0.16;
      ctx.fillStyle = withAlpha(i % 3 === 0 ? "#f0b15e" : "#9fe8da", a);
      ctx.beginPath();
      ctx.arc(x, y, 0.7 + hash(i * 8.8) * 1.4, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  drawGrain(rc: RenderContext): void {
    const { ctx, width: W, height: H, palette } = rc;
    if (palette.nightFactor > 0.01) {
      const quantNight = Math.round(palette.nightFactor * 256) / 256;
      const key = `${ctx.getTransform().a}|${W}|${H}|${quantNight}`;
      if (!this.vignetteGrad || this.vignetteKey !== key) {
        const vignette = ctx.createRadialGradient(
          W * 0.5,
          H * 0.48,
          Math.min(W, H) * 0.24,
          W * 0.5,
          H * 0.52,
          Math.max(W, H) * 0.76,
        );
        vignette.addColorStop(0, "rgba(1,6,12,0)");
        vignette.addColorStop(
          1,
          withAlpha("#010610", 0.16 + quantNight * 0.2),
        );
        this.vignetteGrad = vignette;
        this.vignetteKey = key;
      }
      ctx.save();
      ctx.fillStyle = this.vignetteGrad;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
    if (!this.noisePattern || rc.quality?.filmGrain === false) return;
    ctx.save();
    ctx.globalAlpha = 0.088;
    ctx.fillStyle = this.noisePattern;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}
