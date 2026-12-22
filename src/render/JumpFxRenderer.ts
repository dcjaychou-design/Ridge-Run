import { AIR_TAKEOFF_THRESHOLD, JUMP_STAGES, PERFECT_MIN_AIR } from "../constants";
import type { BridgeState } from "../physics/crossings";
import { landingCue } from "../physics/landing";
import type { RunMutators } from "../physics/mutators";
import type { CarState, GhostKind, JumpState, RenderContext, VehicleConfig } from "../types";
import { clamp, roundRect, TAU, withAlpha } from "../utils";

/** Screen-space stunt feedback: aura, flash, callout text. */
export class JumpFxRenderer {
  /** Two small chevrons paint the tangent of the predicted landing. The
   * tint compares current pitch, not a promised score or automatic steering. */
  drawLandingLine(
    rc: RenderContext,
    car: CarState,
    jump: JumpState,
    rig: VehicleConfig,
    bridges?: BridgeState,
    mutators?: Readonly<RunMutators>,
  ): void {
    if (!jump.airborne || car.crashed || jump.duration < AIR_TAKEOFF_THRESHOLD) return;
    const cue = landingCue(car, rig.wheelRadius + rig.wheelLocalY, rig.id, bridges, mutators);
    if (!cue || jump.duration + cue.seconds < PERFECT_MIN_AIR || cue.seconds < 0.045) return;
    const x = this.toScreenX(rc, cue.x), y = this.toScreenY(rc, cue.y);
    const { ctx, view } = rc;
    const size = clamp(view.scale, 16, 48);
    if (x < -size * 2 || x > rc.width + size * 2 || y > rc.height + 12) return;
    ctx.save(); ctx.translate(x, y); ctx.rotate(cue.angle);
    ctx.globalAlpha = clamp((jump.duration - AIR_TAKEOFF_THRESHOLD) * 8, 0, 1) *
      clamp(cue.seconds * 8, 0, 1);
    const accent = cue.aligned ? "#74ffda" : "#ffaf59";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const side of [-1,1]) {
      ctx.moveTo(side * size * 1.3, -size * 0.42);
      ctx.lineTo(side * size * 1.48, -size * 0.14);
      ctx.lineTo(side * size * 0.16, -size * 0.14);
    }
    ctx.strokeStyle = "rgba(9,22,39,0.8)"; ctx.lineWidth = 5; ctx.stroke();
    ctx.strokeStyle = accent; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.beginPath();ctx.moveTo(-5,-size*0.14-10);ctx.lineTo(5,-size*0.14-10);ctx.lineTo(0,-size*0.14-3);
    ctx.fillStyle = accent;ctx.fill();ctx.restore();
  }

  /** Amber gravity rings while the magnet power-up is live. */
  drawMagnetAura(rc: RenderContext, car: CarState, jump: JumpState): void {
    if (jump.magnetTime <= 0 || car.crashed) return;
    const { ctx, view, time } = rc;
    const sx = this.toScreenX(rc, car.x);
    const sy = this.toScreenY(rc, car.y);
    const s = view.scale;
    const fade = Math.min(1, jump.magnetTime * 1.4);
    const pulse = 0.82 + Math.sin(time * 5.2) * 0.18;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const glow = ctx.createRadialGradient(
      sx,
      sy,
      s * 0.6,
      sx,
      sy,
      s * 6.4 * pulse,
    );
    glow.addColorStop(0, "rgba(240,177,94,0)");
    glow.addColorStop(0.72, `rgba(240,177,94,${0.05 * fade})`);
    glow.addColorStop(1, "rgba(235,99,58,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(sx, sy, s * 6.4 * pulse, s * 4.1 * pulse, 0, 0, TAU);
    ctx.fill();

    ctx.translate(sx, sy);
    for (let i = 0; i < 2; i++) {
      const radius = s * (2.62 + i * 0.69) * pulse;
      ctx.strokeStyle = `rgba(240,177,94,${(0.28 - i * 0.06) * fade})`;
      ctx.lineWidth = Math.max(1, s * 0.028);
      ctx.setLineDash([radius * 0.22, radius * 0.3]);
      ctx.lineDashOffset = time * (26 + i * 9) * (i % 2 ? -1 : 1);
      ctx.beginPath();
      ctx.ellipse(0, 0, radius * 1.15, radius * 0.74, 0, 0, TAU);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  drawFlash(rc: RenderContext, car: CarState, jump: JumpState): void {
    const strength = Math.max(jump.flash, jump.landing * 0.5);
    if (strength <= 0) return;
    const { ctx, width: W, height: H } = rc;
    const color = jump.flashColor;
    const sx = this.toScreenX(rc, car.x);
    const sy = this.toScreenY(rc, car.y);
    ctx.save();
    const flash = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(W, H) * 0.65);
    flash.addColorStop(
      0,
      color +
        Math.round(Math.min(0.16, strength * 0.16) * 255)
          .toString(16)
          .padStart(2, "0"),
    );
    flash.addColorStop(0.36, withAlpha(color, Math.min(0.06, strength * 0.12)));
    flash.addColorStop(1, `${color}00`);
    ctx.fillStyle = flash;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  drawCallout(rc: RenderContext, car: CarState, jump: JumpState): void {
    if (jump.calloutTime <= 0 || !jump.calloutTier) return;
    const { ctx, view, width: W, height: H } = rc;
    const stage = JUMP_STAGES[jump.calloutTier - 1]!;
    const title = jump.stuntTitle || stage.title;
    const subtitle = jump.stuntSubtitle || (jump.calloutReward
      ? `+${jump.calloutReward} 金币` : `${jump.duration.toFixed(2)}s / AIR TIME`);
    const small = H < 545 || W < 620;
    const size = small ? 16 : clamp(view.scale * 0.72, 18, 26);
    const font = `italic 900 ${size}px "PingFang SC","Noto Sans SC",sans-serif`;
    const subFont = `bold ${small ? 10 : 12}px "PingFang SC",sans-serif`;
    ctx.save();
    const fade = Math.min(1, jump.calloutTime * 4);
    ctx.globalAlpha = fade;
    ctx.font = font;
    const titleWidth = ctx.measureText(title).width;
    ctx.font = subFont;
    const w = Math.min(W - 34, Math.max(96, titleWidth + 32, ctx.measureText(subtitle).width + 28));
    const h = size + (small ? 24 : 29);
    const x = clamp(this.toScreenX(rc, car.x), w / 2 + 15, W - w / 2 - 15);
    const peak = this.toScreenY(rc, car.y) - 1.7 * view.scale - 20;
    const y = clamp(peak - h, H < 545 ? 74 : 114, Math.max(114, H - h - 100));
    ctx.translate(x,y - (1 - fade) * 9);
    ctx.rotate(-0.042);
    ctx.fillStyle = "#0e1b30ed";
    ctx.beginPath();ctx.moveTo(-w/2+8,0);ctx.lineTo(w/2+6,0);
    ctx.lineTo(w/2-4,h);ctx.lineTo(-w/2-6,h);ctx.fill();
    ctx.fillStyle = jump.flashColor;
    ctx.beginPath();ctx.moveTo(-w/2,0);ctx.lineTo(-w/2+5,0);
    ctx.lineTo(-w/2-9,h);ctx.lineTo(-w/2-14,h);ctx.fill();
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff9e9"; ctx.font = font;
    ctx.fillText(title, 1, size / 2 + 6, w - 20);
    ctx.fillStyle = jump.flashColor; ctx.font = subFont;
    ctx.fillText(subtitle, -1, h - (small ? 10 : 12), w - 17);
    ctx.restore();
  }

  /**
   * Edge capsule pointing at an off-screen ghost within radar range.
   * `delta` is player distance minus ghost progress, in metres.
   */
  drawGhostRadar(
    rc: RenderContext,
    screenX: number,
    screenY: number,
    delta: number,
    kind: GhostKind,
    accentColor?: string,
    tagLabel?: string,
  ): void {
    const { ctx, width: W, height: H } = rc;
    const outX = screenX < 0 || screenX > W;
    const left = screenX < 0;
    const top = screenY < H * 0.5;
    const color = accentColor ?? (kind === "pb" ? "#89d8c8" : "#f0b15e");
    const label = tagLabel ?? (kind === "pb" ? "PB" : "RIVAL");
    const text = `${label} ${delta >= 0 ? "+" : ""}${Math.round(delta)}m`;
    const arrow = outX ? (left ? "◀" : "▶") : top ? "▲" : "▼";
    const font = '600 11px "IBM Plex Mono", monospace';
    ctx.save();
    ctx.font = font;
    const textWidth = ctx.measureText(text).width;
    const arrowWidth = ctx.measureText(arrow).width;
    const pad = 9;
    const gap = 6;
    const boxW = textWidth + arrowWidth + gap + pad * 2;
    const boxH = 24;
    const maxY = Math.max(92, H - boxH - 110);
    const x = outX
      ? left
        ? 14
        : Math.max(14, W - boxW - 14)
      : clamp(screenX - boxW * 0.5, 14, Math.max(14, W - boxW - 14));
    const y = outX ? clamp(screenY - boxH * 0.5, 92, maxY) : top ? 92 : maxY;
    roundRect(ctx, x, y, boxW, boxH, 12);
    ctx.fillStyle = "rgba(5,15,12,.8)";
    ctx.fill();
    ctx.strokeStyle = withAlpha(color, 0.52);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = withAlpha(color, 0.55);
    if (outX) {
      ctx.fillRect(x + (left ? 0 : boxW - 2), y + 5, 2, boxH - 10);
    } else {
      ctx.fillRect(x + 6, top ? y : y + boxH - 2, boxW - 12, 2);
    }
    ctx.textBaseline = "middle";
    ctx.fillStyle = delta >= 0 ? color : "#eb633a";
    if (!outX || left) {
      ctx.textAlign = "left";
      ctx.fillText(arrow, x + pad, y + boxH * 0.5 + 0.5);
      ctx.textAlign = "right";
      ctx.fillText(text, x + boxW - pad, y + boxH * 0.5 + 0.5);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(text, x + pad, y + boxH * 0.5 + 0.5);
      ctx.textAlign = "right";
      ctx.fillText(arrow, x + boxW - pad, y + boxH * 0.5 + 0.5);
    }
    ctx.restore();
  }

  private toScreenX(rc: RenderContext, x: number): number {
    return rc.width * 0.5 + (x - rc.view.x) * rc.view.scale;
  }

  private toScreenY(rc: RenderContext, y: number): number {
    return rc.height * 0.5 + (y - rc.view.y) * rc.view.scale;
  }
}
