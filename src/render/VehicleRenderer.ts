import {
  GHOST_ALPHA,
  GHOST_FINISHED_ALPHA,
  START_X,
} from "../constants";
import { ghostProgress } from "../ghost/GhostSystem";
import type { GhostPose } from "../ghost/GhostSystem";
import { heightAt, slopeAt } from "../physics/terrain";
import type {
  CarState,
  GhostKind,
  GhostRecord,
  RenderContext,
  VehicleConfig,
} from "../types";
import { clamp, formatRaceTime, roundRect, TAU, withAlpha } from "../utils";

export interface GhostScreenPos {
  sx: number;
  sy: number;
  offscreen: boolean;
}

/**
 * Draws the selected machine in the world and the turntable preview in the
 * garage. All three rigs share the same local coordinates as the solver, so
 * wheels always line up with their suspension contact points.
 */
export class VehicleRenderer {
  private spinBuf: number[] = [0, 0, 0];
  private bodySprites = new Map<string, { canvas: HTMLCanvasElement; x: number; y: number; scale: number }>();
  private fontRefreshQueued = false;

  private fillSpins(count: number, spin: number): number[] {
    this.spinBuf.length = count;
    for (let i = 0; i < count; i++) this.spinBuf[i] = spin;
    return this.spinBuf;
  }

  draw(rc: RenderContext, car: CarState, config: VehicleConfig): void {
    const { ctx, width: W, height: H, view, time } = rc;
    const sx = this.toScreenX(rc, car.x);
    const sy = this.toScreenY(rc, car.y);
    const s = view.scale;

    // ground shadow
    const gy = heightAt(car.x);
    const shadowY = this.toScreenY(rc, gy + 0.04);
    ctx.save();
    const clearance = Math.max(0, gy - car.y - config.wheelLocalY - config.wheelRadius);
    ctx.globalAlpha = 0.6 / (1 + clearance * 0.5);
    ctx.translate(sx, shadowY);
    ctx.rotate(Math.atan(slopeAt(car.x)));
    ctx.scale(s * config.displayLength * (0.45 + clearance * 0.025), Math.max(3, s * 0.19));
    const shadow = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
    shadow.addColorStop(0, "rgba(4,20,23,.8)");
    shadow.addColorStop(0.45, "rgba(4,20,23,.4)");
    shadow.addColorStop(1, "rgba(4,20,23,0)");
    ctx.fillStyle = shadow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    if (sx < -160 || sx > W + 160 || sy < -160 || sy > H + 160) return;

    const night = Math.max(rc.palette.nightFactor, rc.showcase ? 0.58 : 0);
    if (night > 0.05 && !car.crashed) {
      this.drawHeadlightPool(rc, car, config, night);
    }

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(car.angle);
    ctx.scale(s, s);
    if (night > 0.05 && !car.crashed) {
      this.drawHeadlightCone(ctx, config, night, time);
    }
    this.drawMachine(ctx, config, car.wheelSpin, time, car.wheelCompression);
    if (!car.crashed && config.id === "rally") this.runningLights(ctx, time, night);
    ctx.restore();
  }

  /** Warm pool on the ridge ahead so the beam actually reads as lighting. */
  private drawHeadlightPool(
    rc: RenderContext,
    car: CarState,
    config: VehicleConfig,
    night: number,
  ): void {
    const { ctx } = rc;
    const s = rc.view.scale;
    const ahead = 5.6;
    const c = Math.cos(car.angle);
    const sn = Math.sin(car.angle);
    const wx = car.x + ahead * c - config.headlightPoint.y * sn;
    const gy = heightAt(wx) + 0.05;
    const beamY = car.y + ahead * sn + config.headlightPoint.y * c;
    const heightGap = Math.max(0, gy - beamY);
    // Fade the ground pool away when the car is airborne or pointing skyward.
    const aimAttenuation = clamp(1 - heightGap / 5.2, 0, 1) * clamp(c, 0, 1);
    const strength = night * aimAttenuation;
    if (strength <= 0.02) return;
    const x = this.toScreenX(rc, wx);
    const y = this.toScreenY(rc, gy);
    const radius = Math.max(30, 3.6 * s);
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
    g.addColorStop(0, `rgba(255,228,166,${0.2 * strength})`);
    g.addColorStop(0.45, `rgba(255,210,138,${0.08 * strength})`);
    g.addColorStop(1, "rgba(255,200,120,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(
      x,
      y,
      radius * 1.55,
      radius * 0.42,
      Math.atan(slopeAt(wx)),
      0,
      TAU,
    );
    ctx.fill();
    ctx.restore();
  }

  /** Cone-shaped additive beam in vehicle space. */
  private drawHeadlightCone(
    ctx: CanvasRenderingContext2D,
    config: VehicleConfig,
    night: number,
    time: number,
  ): void {
    const hx = config.headlightPoint.x;
    const hy = config.headlightPoint.y;
    const flicker = 0.94 + Math.sin(time * 11.3) * 0.03;
    const length = 9.2 * flicker;
    const half = 0.135;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const beam = ctx.createLinearGradient(hx, hy, hx + length, hy);
    beam.addColorStop(0, `rgba(255,238,199,${0.28 * night})`);
    beam.addColorStop(0.18, `rgba(255,224,166,${0.17 * night})`);
    beam.addColorStop(0.62, `rgba(255,206,138,${0.07 * night})`);
    beam.addColorStop(1, "rgba(255,196,120,0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.quadraticCurveTo(
      hx + length * 0.42,
      hy - length * half * 0.55,
      hx + length,
      hy - length * half,
    );
    ctx.lineTo(hx + length, hy + length * half);
    ctx.quadraticCurveTo(
      hx + length * 0.42,
      hy + length * half * 0.55,
      hx,
      hy,
    );
    ctx.closePath();
    ctx.fill();

    const core = ctx.createLinearGradient(hx, hy, hx + length * 0.72, hy);
    core.addColorStop(0, `rgba(255,248,226,${0.16 * night})`);
    core.addColorStop(1, "rgba(255,232,180,0)");
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(hx + length * 0.72, hy - length * half * 0.38);
    ctx.lineTo(hx + length * 0.72, hy + length * half * 0.38);
    ctx.closePath();
    ctx.fill();

    const flare = ctx.createRadialGradient(hx, hy, 0, hx, hy, 0.55);
    flare.addColorStop(0, `rgba(255,244,210,${0.5 * night})`);
    flare.addColorStop(0.4, `rgba(255,220,160,${0.16 * night})`);
    flare.addColorStop(1, "rgba(255,208,140,0)");
    ctx.fillStyle = flare;
    ctx.beginPath();
    ctx.arc(hx, hy, 0.55, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /** Static, gently animated showcase used by the garage modal. */
  drawPreview(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    config: VehicleConfig,
    time: number,
  ): void {
    const scale = Math.min(
      width / (config.displayLength + 1.1),
      height / (config.displayHeight + 0.55),
    );
    const bob = Math.sin(time * 1.7) * 0.025;
    const spin = time * 1.9;

    ctx.save();
    ctx.translate(width / 2, height / 2 + scale * 0.04);

    // accent halo behind the machine
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.translate(0, -scale * 0.05); ctx.scale(scale * 2.7, scale * 1.25);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, withAlpha(config.accent, 0.16));
    glow.addColorStop(0.45, withAlpha(config.accent, 0.07));
    glow.addColorStop(1, withAlpha(config.accent, 0));
    ctx.fillStyle = glow; ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    // turntable shadow
    const platformY = scale * (config.wheelRadius + config.wheelLocalY) + scale * 0.06;
    const platformWidth = scale * config.displayLength * 0.5;
    ctx.fillStyle = "#0a2025";
    ctx.beginPath(); ctx.ellipse(0, platformY + scale * 0.055, platformWidth, scale * 0.2, 0, 0, TAU); ctx.fill();
    const platform = ctx.createLinearGradient(0, platformY - scale * 0.14, 0, platformY + scale * 0.15);
    platform.addColorStop(0, "#57706a"); platform.addColorStop(0.4, "#2a4948"); platform.addColorStop(1, "#122e32");
    ctx.fillStyle = platform; ctx.strokeStyle = "rgba(232,214,171,.27)"; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.ellipse(0, platformY, platformWidth, scale * 0.17, 0, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "rgba(2,12,9,.5)";
    ctx.beginPath();
    ctx.ellipse(
      0,
      scale * (config.wheelRadius + config.wheelLocalY) + scale * 0.08,
      scale * config.displayLength * 0.4,
      scale * 0.14,
      0,
      0,
      TAU,
    );
    ctx.fill();

    ctx.scale(scale, scale);
    ctx.translate(0, bob);
    ctx.rotate(Math.sin(time * 0.7) * 0.015);
    this.drawMachine(
      ctx,
      config,
      this.fillSpins(config.wheelPositions.length, spin),
      time,
    );
    ctx.restore();
  }

  /**
   * Holographic replay car with a tactical nameplate. Returns the ghost's
   * screen coordinates and offscreen status so the radar takes over cleanly.
   */
  drawGhost(
    rc: RenderContext,
    config: VehicleConfig,
    pose: GhostPose,
    record: GhostRecord,
    kind: GhostKind,
    playerDistance: number,
    accentColor?: string,
    tagLabel?: string,
  ): GhostScreenPos {
    const { ctx, width: W, height: H, view, time } = rc;
    const sx = this.toScreenX(rc, pose.x);
    const sy = this.toScreenY(rc, pose.y);
    const s = view.scale;
    const color = accentColor ?? (kind === "pb" ? "#89d8c8" : "#f0b15e");
    const alpha = pose.finished
      ? GHOST_FINISHED_ALPHA * (0.86 + Math.sin(time * 2.3) * 0.14)
      : GHOST_ALPHA;
    const cullX = Math.max(160, s * config.displayLength * 0.72 + 40);
    const cullY = Math.max(140, s * config.displayHeight * 1.1 + 40);
    const offscreen =
      sx < -s * config.displayLength * 0.35 ||
      sx > W + s * config.displayLength * 0.35 ||
      sy < -s * config.displayHeight * 0.55 ||
      sy > H + s * config.displayHeight * 0.7;

    if (sx < -cullX || sx > W + cullX || sy < -cullY || sy > H + cullY) {
      return { sx, sy, offscreen: true };
    }

    const groundWorldY = heightAt(pose.x);
    const ghostClearance = Math.max(
      0,
      groundWorldY - pose.y - config.wheelLocalY - config.wheelRadius,
    );
    const glowFade = 1 / (1 + ghostClearance * 0.45);
    const groundY = this.toScreenY(rc, groundWorldY + 0.04);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const glow = ctx.createRadialGradient(
      sx,
      groundY,
      0,
      sx,
      groundY,
      s * config.displayLength * 0.72,
    );
    glow.addColorStop(0, withAlpha(color, 0.18 * glowFade));
    glow.addColorStop(0.55, withAlpha(color, 0.05 * glowFade));
    glow.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(
      sx,
      groundY,
      s * config.displayLength * 0.7,
      s * 0.4,
      Math.atan(slopeAt(pose.x)),
      0,
      TAU,
    );
    ctx.fill();
    ctx.restore();

    const spin = (pose.x - START_X) / Math.max(0.18, config.wheelRadius);
    const spins = this.fillSpins(config.wheelPositions.length, spin);

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(pose.angle);
    ctx.scale(s, s);
    ctx.globalAlpha = alpha;
    this.drawMachine(ctx, config, spins, time);
    ctx.restore();

    // Hologram wires + scanlines, drawn over the translucent body.
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(pose.angle);
    ctx.scale(s, s);
    ctx.globalCompositeOperation = "screen";
    ctx.strokeStyle = withAlpha(color, 0.72);
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.lineWidth = 0.026;
    ctx.lineJoin = "round";
    ctx.beginPath();
    const roof = config.roofPoints;
    ctx.moveTo(roof[0]!.x, roof[0]!.y);
    for (let i = 1; i < roof.length; i++) ctx.lineTo(roof[i]!.x, roof[i]!.y);
    ctx.stroke();
    ctx.beginPath();
    const chassis = config.chassisPoints;
    ctx.moveTo(chassis[0]!.x, chassis[0]!.y);
    for (let i = 1; i < chassis.length; i++) {
      ctx.lineTo(chassis[i]!.x, chassis[i]!.y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    const frameX = -config.displayLength * 0.56;
    const frameY = -config.displayHeight * 0.86;
    const frameW = config.displayLength * 1.12;
    const frameH = config.displayHeight * 0.98;
    ctx.save();
    roundRect(ctx, frameX, frameY, frameW, frameH, 0.14);
    ctx.clip();
    const gap = 0.13;
    const shift = (time * 1.35) % 1;
    ctx.strokeStyle = withAlpha(color, 0.24);
    ctx.lineWidth = 0.012;
    for (let y = frameY - gap + shift * gap; y < frameY + frameH; y += gap) {
      ctx.beginPath();
      ctx.moveTo(frameX, y);
      ctx.lineTo(frameX + frameW, y);
      ctx.stroke();
    }
    ctx.restore();

    // Four corner brackets keep the scan box reading as instrumentation.
    const corner = Math.min(0.34, frameW * 0.16);
    ctx.strokeStyle = withAlpha(color, 0.2);
    ctx.lineWidth = 0.016;
    const corners = [
      [frameX, frameY, 1, 1],
      [frameX + frameW, frameY, -1, 1],
      [frameX, frameY + frameH, 1, -1],
      [frameX + frameW, frameY + frameH, -1, -1],
    ] as const;
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * corner, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + dy * corner);
      ctx.stroke();
    }
    ctx.restore();

    if (offscreen) return { sx, sy, offscreen: true };

    const progress = ghostProgress(record, pose);
    const delta = Math.round(playerDistance - progress);
    const label = tagLabel ?? (kind === "pb" ? "PB" : "RIVAL");
    const targetTag =
      record.mode === "sprint" && record.duration
        ? formatRaceTime(record.duration * 1000)
        : `${record.distance}m`;
    const mainText = `${label} · ${targetTag}`;
    const deltaText = `${delta >= 0 ? "+" : ""}${delta}m`;
    const mainFont = `${Math.max(9, Math.min(13, s * 0.36))}px "IBM Plex Mono", monospace`;
    const deltaFont = `${Math.max(9, Math.min(13, s * 0.36))}px "IBM Plex Mono", monospace`;
    ctx.save();
    ctx.font = mainFont;
    const mainWidth = ctx.measureText(mainText).width;
    ctx.font = deltaFont;
    const deltaWidth = ctx.measureText(deltaText).width;
    const pad = 8;
    const gapWidth = 7;
    const boxHeight = 21;
    const boxWidth = mainWidth + deltaWidth + gapWidth + pad * 2 + 3;
    const boxX = clamp(sx - boxWidth * 0.5, 8, Math.max(8, W - boxWidth - 8));
    const boxY = clamp(
      sy - s * config.displayHeight * 0.95 - 34,
      8,
      Math.max(8, H - boxHeight - 8),
    );
    roundRect(ctx, boxX, boxY, boxWidth, boxHeight, 3);
    ctx.fillStyle = "rgba(5,15,12,.8)";
    ctx.fill();
    ctx.strokeStyle = withAlpha(color, 0.5);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillRect(boxX, boxY, 2, boxHeight);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = mainFont;
    ctx.fillStyle = color;
    ctx.fillText(mainText, boxX + pad + 2, boxY + boxHeight * 0.5 + 0.5);
    ctx.font = deltaFont;
    ctx.fillStyle = delta >= 0 ? "#f4e8d2" : "#eb633a";
    ctx.fillText(
      deltaText,
      boxX + pad + mainWidth + gapWidth + 2,
      boxY + boxHeight * 0.5 + 0.5,
    );
    ctx.restore();

    return { sx, sy, offscreen: false };
  }

  /** Glowing ghost finish pennant planted at the replay's final distance. */
  drawGhostMarker(
    rc: RenderContext,
    worldX: number,
    kind: GhostKind,
    distance: number,
    accentColor?: string,
    tagLabel?: string,
    timeMs?: number,
  ): void {
    const { ctx, width: W, view, time } = rc;
    const sx = this.toScreenX(rc, worldX);
    if (sx < -140 || sx > W + 140) return;
    const s = view.scale;
    const baseY = this.toScreenY(rc, heightAt(worldX));
    const height = 2.45 * s;
    const color = accentColor ?? (kind === "pb" ? "#89d8c8" : "#f0b15e");
    const label = tagLabel ?? (kind === "pb" ? "PB" : "RIVAL");
    const pulse = 0.72 + Math.sin(time * 2.4) * 0.2;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const groundGlow = ctx.createRadialGradient(
      sx,
      baseY,
      0,
      sx,
      baseY,
      s * 2.2,
    );
    groundGlow.addColorStop(0, withAlpha(color, 0.18 * pulse));
    groundGlow.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = groundGlow;
    ctx.beginPath();
    ctx.ellipse(sx, baseY, s * 2.2, s * 0.5, 0, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = withAlpha(color, 0.5 * pulse);
    ctx.lineWidth = Math.max(1, s * 0.045);
    ctx.beginPath();
    ctx.moveTo(sx, baseY);
    ctx.lineTo(sx, baseY - height);
    ctx.stroke();

    ctx.fillStyle = withAlpha(color, 0.26 * pulse);
    ctx.beginPath();
    ctx.moveTo(sx, baseY - height);
    ctx.lineTo(sx + s * 2.15, baseY - height + s * 0.5);
    ctx.lineTo(sx, baseY - height + s * 1.05);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = withAlpha(color, 0.46 * pulse);
    ctx.lineWidth = Math.max(1, s * 0.018);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `600 ${Math.max(9, Math.min(13, s * 0.36))}px "IBM Plex Mono", monospace`;
    ctx.fillStyle = withAlpha(color, 0.88);
    ctx.fillText(
      timeMs && timeMs > 0 ? `${label} ${formatRaceTime(timeMs)}` : `${label} ${distance}m`,
      sx + s * 0.5,
      baseY - height - Math.max(8, s * 0.3),
    );
    ctx.restore();
  }

  /** Full-bleed hero pose used by the tactical poster. */
  drawHero(
    ctx: CanvasRenderingContext2D,
    config: VehicleConfig,
    x: number,
    y: number,
    scale: number,
    angle: number,
    wheelSpin: number,
    time: number,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    this.drawMachine(
      ctx,
      config,
      this.fillSpins(config.wheelPositions.length, wheelSpin),
      time,
    );
    ctx.restore();
  }

  private drawMachine(
    ctx: CanvasRenderingContext2D,
    config: VehicleConfig,
    wheelSpin: number[],
    time: number,
    compression?: number[],
  ): void {
    this.drawRunningGear(ctx, config, wheelSpin, compression);
    this.drawBodySprite(ctx, config);
    if (config.id === "moto") this.drawMotoAntenna(ctx, time);
    // Near-side wheels occlude bodywork and expose the brake and alloy faces.
    for (let i = 0; i < config.wheelPositions.length; i++) {
      this.drawTire(ctx, config, config.wheelPositions[i]! + (config.id === "truck" ? 0.06 : 0),
        config.wheelLocalY - (compression?.[i] ?? 0), config.wheelRadius, wheelSpin[i] ?? 0, false);
    }
  }

  /** Bodywork is rasterised once at high resolution; moving parts draw live.
   * This also keeps local material gradients correct as the chassis rotates. */
  private drawBodySprite(ctx: CanvasRenderingContext2D, config: VehicleConfig): void {
    let sprite = this.bodySprites.get(config.id);
    if (!sprite) {
      const scale = 240;
      const x = -config.displayLength * 0.62;
      const y = -config.displayHeight * 0.8;
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(-x * 2 * scale);
      canvas.height = Math.ceil((-y + 0.7) * scale);
      const c = canvas.getContext("2d")!;
      c.scale(scale, scale); c.translate(-x, -y);
      if (config.id === "rally") this.drawRally(c);
      else if (config.id === "moto") this.drawMoto(c);
      else this.drawTruck(c);
      sprite = { canvas, x, y, scale };
      this.bodySprites.set(config.id, sprite);
      this.queueFontRefresh();
    }
    ctx.imageSmoothingQuality = "medium";
    ctx.drawImage(sprite.canvas, sprite.x, sprite.y,
      sprite.canvas.width / sprite.scale, sprite.canvas.height / sprite.scale);
  }

  /** Sprites baked before display fonts resolve keep fallback metrics; clear once ready. */
  private queueFontRefresh(): void {
    if (this.fontRefreshQueued) return;
    const fonts = typeof document === "undefined" ? undefined : document.fonts;
    if (!fonts) return;
    this.fontRefreshQueued = true;
    if (fonts.status === "loaded") return;
    fonts.ready.then(() => { this.bodySprites.clear(); }).catch(() => {});
  }

  /* ---------- wheels / suspension ---------- */
  private drawRunningGear(
    ctx: CanvasRenderingContext2D,
    config: VehicleConfig,
    wheelSpin: number[],
    compression?: number[],
  ): void {
    const dual = config.id === "truck";

    // The fork sliders and swingarm pivot with the actual hubs.
    ctx.save();ctx.lineCap = "round";
    for (let i = 0; i < config.wheelPositions.length; i++) {
      const wx = config.wheelPositions[i]!;
      const wy = config.wheelLocalY - (compression?.[i] ?? 0);
      const bike = config.id === "moto";
      const fork = bike && i === 1;
      const px = fork ? 0.62 : wx * 0.38, py = fork ? -0.37 : 0.13;
      ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(wx,wy);
      ctx.strokeStyle = "#0d1826";ctx.lineWidth = bike ? 0.13 : 0.075;ctx.stroke();
      if (bike) {
        ctx.strokeStyle = fork ? "#ffb657" : "#668692"; ctx.lineWidth=0.078;ctx.stroke();
        ctx.strokeStyle = "#ffeac0";ctx.lineWidth=0.018;ctx.stroke();
      }
    }
    ctx.restore();

    if (dual) {
      for (let i = 0; i < config.wheelPositions.length; i++) {
        this.drawTire(ctx, config, config.wheelPositions[i]! - 0.11, config.wheelLocalY - (compression?.[i] ?? 0),
          config.wheelRadius * 0.96, wheelSpin[i] ?? 0, true);
      }
    }
  }

  private drawTire(
    ctx: CanvasRenderingContext2D, config: VehicleConfig,
    x: number, y: number, radius: number, spin: number, inner: boolean,
  ): void {
    ctx.save(); ctx.translate(x, y);
    if (inner) ctx.globalAlpha *= 0.62;
    ctx.scale(radius, radius);
    const disc = (r: number, paint: string | CanvasGradient) => {
      ctx.fillStyle = paint; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    };
    const rim = (r: number, width: number, paint: string, start = 0, end = TAU) => {
      ctx.lineWidth = width; ctx.strokeStyle = paint;
      ctx.beginPath(); ctx.arc(0, 0, r, start, end); ctx.stroke();
    };
    const rubber = ctx.createLinearGradient(-0.3, -1, 0.43, 1);
    rubber.addColorStop(0, "#454c58"); rubber.addColorStop(0.36, "#1a2130");
    rubber.addColorStop(1, "#0c101b");
    disc(1.02, "#0c111b"); disc(0.968, rubber);
    ctx.save(); ctx.rotate(spin);
    const tread = config.id === "moto" ? 22 : 32;
    for (let k = 0; k < tread; k++) {
      ctx.rotate(TAU / tread);
      ctx.fillStyle = "#090e17"; ctx.fillRect(0.901, -0.045, 0.12, 0.09);
      ctx.fillStyle = "#ffffff25"; ctx.fillRect(0.913, 0.041, 0.078, 0.022);
    }
    rim(0.86, 0.023, "#090f18"); rim(0.725, 0.02, "#49505a");
    for (let i = 0; i < 2; i++) {
      ctx.rotate(Math.PI);
      rim(0.8, 0.035, "#ece2cbbd", 0.68, 1.07);
      rim(0.8, 0.035, "#ece2cbbd", 1.18, 1.28);
      rim(0.8, 0.035, "#ece2cbbd", 1.38, 1.56);
    }
    ctx.restore();
    const alloy = ctx.createLinearGradient(0, -0.67, 0.21, 0.67);
    alloy.addColorStop(0, "#fff4d8"); alloy.addColorStop(0.43, "#c7bda6");
    alloy.addColorStop(0.55, "#fff3d0"); alloy.addColorStop(1, "#818491");
    disc(0.69, "#080f19"); disc(0.625, alloy); disc(0.556, "#5a5360");
    disc(0.485, "#141b29"); disc(0.38, "#606470"); disc(0.336, "#323541");
    ctx.fillStyle = "#f76223"; ctx.fillRect(0.21, -0.24, 0.15, 0.41);
    ctx.save(); ctx.rotate(spin);
    const spokes = config.id === "moto" ? 13 : 8;
    for (let k = 0; k < spokes; k++) {
      ctx.rotate(TAU / spokes);
      const w = config.id === "moto" ? 0.025 : 0.069;
      ctx.fillStyle = alloy; ctx.beginPath(); ctx.moveTo(0.09, -w); ctx.lineTo(0.5, -w * 0.86);
      ctx.lineTo(0.539, w * 1.45); ctx.lineTo(0.09, w); ctx.fill();
      ctx.fillStyle = "#2323357a"; ctx.fillRect(0.2, -w, 0.3, w * 0.43);
      ctx.fillStyle = "#f5ead2"; ctx.fillRect(0.57, -0.019, 0.04, 0.038);
    }
    disc(0.225, alloy); disc(0.165, "#0f1724"); disc(0.082, "#ff6436");
    ctx.fillStyle = "#ffeac4";
    for (let k = 0; k < 5; k++) {
      ctx.rotate(TAU / 5);
      ctx.fillRect(0.101, -0.02, 0.043, 0.04);
    }
    ctx.restore();
    rim(0.98, 0.023, "#fff4d475", 4.18, 5.88);
    ctx.restore();
  }

  /** Centimetre-space drawing tools shared by the three baked silhouettes. */
  private paintKit(ctx: CanvasRenderingContext2D) {
    const ink = "#101c2a", pearl = "#fff0cf", red = "#ff4c1d";
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    const panel = (color: string | CanvasGradient, points: number[], outline = 0) => {
      ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(points[0]!, points[1]!);
      for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i]!, points[i + 1]!);
      ctx.closePath(); ctx.fill();
      if (outline) { ctx.strokeStyle = ink; ctx.lineWidth = outline; ctx.stroke(); }
    };
    const box = (color: string, x: number, y: number, w: number, h: number, r = 0) => {
      ctx.fillStyle = color; roundRect(ctx, x, y, w, h, r); ctx.fill();
    };
    const rule = (color: string, width: number, ...points: number[]) => {
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(points[0]!, points[1]!);
      for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i]!, points[i + 1]!);
      ctx.stroke();
    };
    return { ink, pearl, red, panel, box, rule };
  }

  /** The rally machine is built in centimetres: raised arches, roll cage,
   * split paint, rally light rack and a short illuminated Kamm tail. */
  private drawRally(ctx: CanvasRenderingContext2D): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl, red, panel, box, rule } = this.paintKit(ctx);
    // Skid pan and flexible mud flaps are below the body hem.
    panel("#0b111c", [-153,20,-103,34,105,34,153,15,116,2,-140,-2]);
    panel("#c63820", [-158,12,-146,17,-153,51,-163,49],2);
    panel("#b22a1b", [59,13,67,19,62,49,53,47],2);
    box("#59586a", -162,19,17,6,2); box(ink,-163,20,5,4,1);
    const paint = ctx.createLinearGradient(0, -66, 0, 33);
    paint.addColorStop(0, "#ffb04b"); paint.addColorStop(0.36, "#f74216");
    paint.addColorStop(0.44, "#ff7831"); paint.addColorStop(0.46, "#ff521a");
    paint.addColorStop(0.69, "#e83814"); paint.addColorStop(1, "#87212a");
    panel(paint, [-159,14,-157,-24,-135,-33,-100,-63,-64,-69,42,-69,55,-64,89,-32,145,-23,157,-14,156,11,148,23,-141,26],4);
    // Tail wing, aerial, rack and weatherproof auxiliary lamps.
    panel(ink, [-147,-33,-150,-47,-141,-47,-130,-30]);
    panel(ink, [-169,-52,-122,-49,-119,-43,-165,-45],2);
    rule(red,3,-167,-51,-122,-48);
    rule(ink,1.7,-68,-68,-91,-109);rule("#fff1d59c",0.65,-68,-69,-91,-110);
    box(ink,-73,-73,11,5,1);
    rule(ink,4,-46,-70,-46,-75,39,-75,39,-68); rule(ink,4,-10,-75,-10,-69);
    rule("#b4b1a4",1.4,-48,-76,44,-76);
    for (let j = 0; j < 4; j++) {
      const x = -9 + j * 14;
      box(ink,x,-86,13,12,3); box("#62656c",x+1,-85,11,9,2);
      box("#ffbe72",x+2,-84,10,7,1.6); box("#fffbe1",x+4,-84,8,5,1.5);
    }
    // Long cream canopy over a navy glasshouse, bronze cage and helmet.
    panel(pearl, [-143,-27,-101,-64,-70,-68,43,-68,55,-63,89,-32,140,-24,142,-20,-126,-17]);
    panel(ink, [-133,-30,-97,-60,-67,-63,40,-63,51,-59,81,-32,80,-27,-133,-25],1.8);
    const glass = ctx.createLinearGradient(-25,-60,-18,-27);
    glass.addColorStop(0, "#101e35"); glass.addColorStop(0.56, "#386079"); glass.addColorStop(1, "#172640");
    panel(glass, [-121,-29,-94,-56,-44,-58,-46,-29]);
    panel(glass, [-32,-58,37,-58,62,-30,-35,-29]);
    panel("#f9bd82", [47,-60,53,-58,78,-31,70,-31]);
    rule("#d8844b",2,-102,-30,-57,-55);rule("#cf7346",2,-92,-55,-54,-30);
    rule("#d0d6ce",1.4,-34,-30,1,-57);rule("#75848b",1.3,30,-57,36,-30);
    panel("#101a28", [-15,-30,-11,-50,-4,-51,6,-36,26,-31]);
    box("#eee2c6",0,-53,20,21,9);box("#eb481b",1,-49,18,4,1);
    box(ink,6,-47,16,8,3);rule("#78bace",1.1,10,-45,20,-45);
    rule("#e5602a",3,11,-32,27,-34);rule(ink,2.6,24,-39,32,-30);
    panel("#f1f6e026", [-79,-56,-65,-57,-88,-30,-105,-30]);
    panel("#ffdfba21", [-8,-57,14,-57,-6,-30,-28,-30]);
    rule("#fed5a2",2,-128,-28,-77,-28);rule("#fff9da",2.3,-90,-65,40,-68,54,-63);
    // Bonnet vents, impact strips, recessed handles and red-hot tail lamp.
    panel(ink,[94,-32,113,-32,123,-27,97,-27]);
    rule("#ffddb1",1.5,93,-32,143,-23);rule("#ffcd91",1,-156,-21,143,-18);
    box(ink,-161,-19,13,21,2);box("#ff3b1c",-161,-17,10,11,1);box("#ffb467",-160,-16,7,3);
    box(ink,135,-20,23,21,3);box("#ffe299",139,-18,17,13,2);box("#fffbe6",146,-18,10,11,2);
    box(ink,147,4,16,14,2);box("#8396a0",149,6,13,2);box("#ed471d",151,11,7,3);
    box(ink,-164,3,15,14,3);box("#868990",-163,5,12,2);
    // The diagonal bands echo the custom title lettering.
    panel(ink, [-139,-24,-74,-24,-20,23,-79,23]);
    panel(pearl, [-120,-24,-98,-24,-46,21,-64,21]);
    panel("#ffb030", [-95,-24,-84,-24,-34,21,-44,21]);
    panel(pearl, [-24,13,23,13,82,-18,113,-18,49,21,-25,21]);
    panel(ink,[34,21,90,-17,103,-17,53,21]);
    box(ink,-60,21,120,9,1);box("#758186",-55,22,112,2);
    rule("#512932",1.1,-41,-25,-44,17,54,17,62,-23);box(ink,-36,-21,14,3,1);
    box(ink,45,-34,18,9,2);box(red,48,-33,13,3,1);
    // Raised riveted fenders with wide dark negative space for wheel travel.
    for (const x of [-108,108]) {
      panel(ink,[x-53,25,x-53,3,x-36,-15,x-21,-19,x+25,-19,x+44,-9,x+54,5,x+54,25],2);
      rule("#3b4655",4,x-52,19,x-50,4,x-34,-12,x-21,-16,x+23,-16,x+42,-6,x+52,7,x+52,18);
      rule("#f7b077",1.5,x-38,-13,x-21,-19,x+23,-19,x+42,-9);
      for (const v of [[-49,6],[-34,-9],[-17,-16],[14,-16],[36,-8],[49,6]]) {
        box("#dbd4bd",x+v[0]!-1,v[1]!-1,2,2,0.9);
      }
    }
    box(pearl,-29,-21,54,40,1);box(ink,-29,-21,54,7);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = pearl;ctx.font = 'bold 5px sans-serif';ctx.fillText("RIDGE   /   RALLY",-2,-17);
    ctx.fillStyle = ink;ctx.font = 'italic 1000 34px Arial,sans-serif';ctx.fillText("07",-3,4);
    box(pearl,30,-17,10,3);box(pearl,30,-12,16,1.6);box(ink,31,-8,8,1.5);
    for (let j=0; j<3; j++) rule(red,3,36+j*6,26,39+j*6,23);
    ctx.restore();
  }

  private runningLights(ctx: CanvasRenderingContext2D, time: number, intensity: number): void {
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    for (const [x,y,r,c] of [[1.52,-0.13,0.43,"#ffe0a0"],[-1.58,-0.12,0.24,"#ff3015"],[0.39,-0.81,0.32,"#ffe2aa"]] as const) {
      const glow = ctx.createRadialGradient(x,y,0,x,y,r);
      glow.addColorStop(0, withAlpha(c, 0.68)); glow.addColorStop(0.3, withAlpha(c, 0.18));
      glow.addColorStop(1, withAlpha(c, 0)); ctx.globalAlpha = Math.min(1, 0.27 + intensity * 0.85);
      ctx.fillStyle = glow; ctx.fillRect(x-r,y-r,2*r,2*r);
      ctx.globalAlpha *= 0.45 + Math.sin(time * 2.7) * 0.14;
      ctx.fillRect(x-r*2, y-0.008, 4*r, 0.016);
    }
    ctx.restore();
  }

  /* ---------- ridge runner ---------- */
  private drawMoto(ctx: CanvasRenderingContext2D): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl, red, panel, box, rule } = this.paintKit(ctx);
    const mint = "#69dfcd", aqua = "#218b92";
    // Trellis frame, skid plate and finned crankcase.
    rule(ink,9,-85,5,-22,-37,48,-27,44,6,16,29,-33,28,-65,-15);
    rule(mint,4,-85,5,-22,-37,48,-27,44,6,16,29,-33,28,-65,-15);
    panel("#424759",[-42,-20,-20,-26,11,-19,33,8,14,27,-36,26],3);
    rule("#d98a45",6,26,-21,39,-5,34,13,12,21,-52,19);
    rule("#ffcf80",2,26,-22,40,-5,35,13,12,22,-52,20);
    for (let i=0; i<6; i++) rule("#99a6ae",1.7,3,-17+i*3.3,21,-17+i*3.3);
    box(ink,-18,-2,29,24,12); box("#8796a1",-16,0,24,20,10); box("#374153",-12,3,17,14,8);
    rule("#9094a1",4,-35,29,14,31,26,25);
    // Carbon tail, high exhaust, two-tone fairing and sponsor number.
    panel(ink,[-99,-42,-16,-49,12,-42,-12,-24,-52,-14,-89,-31],3);
    panel(mint,[-99,-42,-58,-43,-32,-37,-61,-27,-81,-31]);
    rule(pearl,2,-97,-41,-63,-42,-36,-38);
    rule(ink,11,-84,6,-52,8,-21,16);rule("#858d9a",7,-84,5,-52,7,-21,15);
    box("#273044",-89,0,12,9,2);
    panel(pearl,[-76,-34,-31,-32,-43,-6,-71,-6],3);
    ctx.font = "italic 900 23px Arial,sans-serif";ctx.fillStyle=ink;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText("12",-55,-18);
    panel(aqua,[-33,-27,8,-54,47,-48,69,-32,34,-10,14,3,8,-24],3);
    panel(mint,[-12,-36,13,-55,48,-48,64,-36,14,-37]);
    panel(pearl,[3,-38,52,-35,24,-15,38,-30,12,-29]);
    panel(red,[27,-10,53,-31,66,-31,42,-15]);
    // Handguards, vented headlight mask and high mudguard.
    rule(ink,5,61,-33,72,-54,88,-53);
    panel(mint,[61,-53,84,-53,87,-30,69,-26],3);
    panel(ink,[70,-46,85,-47,85,-34,75,-32]);
    box("#fff4bb",76,-44,9,9,2);
    panel(mint,[68,-28,107,-23,127,-15,93,-18,69,-15],2);
    rule(pearl,1.7,72,-27,105,-22,119,-18);
    // Bent knee and boot close around the tank rather than disappearing behind it.
    rule(ink,20,-22,-49,7,-29,-27,6);
    rule("#35415d",13,-22,-49,7,-29,-27,6);
    rule(pearl,4,-26,-52,0,-33,-9,-26);
    panel(ink,[-19,-15,-35,2,-32,16,-6,14,-6,8,-18,4,-8,-8],2);
    rule(red,5,-31,7,-23,-4);rule(pearl,3,-31,12,-10,11);
    // Rider in a striped windproof suit, closed visor and reinforced gloves.
    panel(red,[-33,-49,-19,-66,11,-83,25,-82,35,-69,1,-41,-13,-37],4);
    panel(pearl,[-24,-60,-3,-75,8,-60,-10,-48]);
    panel(ink,[-30,-55,-12,-46,-17,-40,-34,-49]);
    rule(ink,14,21,-71,38,-53,69,-49);rule(red,9,20,-71,38,-53,67,-49);
    rule(pearl,8,30,-61,37,-54,43,-53);rule(ink,10,62,-50,70,-48);
    panel(pearl,[21,-91,28,-101,43,-103,53,-96,54,-87,59,-79,48,-73,32,-74,22,-82],3);
    panel(ink,[30,-94,55,-95,53,-85,44,-82,33,-87]);
    panel(mint,[40,-92,52,-93,49,-88,39,-87]);
    panel(red,[19,-91,28,-102,47,-102,62,-98,38,-97,24,-87]);
    rule(red,4,45,-77,54,-80);rule(ink,2,32,-80,41,-78);
    ctx.restore();
  }

  private drawMotoAntenna(ctx: CanvasRenderingContext2D, time: number): void {
    ctx.save(); ctx.strokeStyle = "#172031";ctx.lineWidth = 0.014;
    ctx.beginPath();ctx.moveTo(-0.74,-0.39);
    ctx.quadraticCurveTo(-0.8+Math.sin(time*3.1)*0.03,-0.59,-0.89,-0.78); ctx.stroke();
    ctx.fillStyle = "#ff6732";
    ctx.beginPath(); ctx.moveTo(-0.89,-0.78);ctx.lineTo(-1.1,-0.73+Math.sin(time*5)*0.035);
    ctx.lineTo(-0.855,-0.66);ctx.fill();ctx.restore();
  }

  /* ---------- polar hauler ---------- */
  private drawTruck(ctx: CanvasRenderingContext2D): void {
    ctx.save();ctx.scale(0.01,0.01);
    const { ink, pearl, red, panel, box, rule } = this.paintKit(ctx);
    const blue = "#315571", glass = "#142939", amber = "#ff9932";
    box(ink,-221,2,416,28,4);
    box("#718591",-86,5,143,28,4);box(ink,-74,12,126,8,2);
    for (const x of [-71,-51,25,43]) box("#99b1b7",x,7,6,24,1);
    box(ink,-218,-95,238,116,5);
    const cargo = ctx.createLinearGradient(0,-92,0,17);
    cargo.addColorStop(0,"#648b9d");cargo.addColorStop(0.45,blue);cargo.addColorStop(1,glass);
    box("#c5dfda",-214,-91,229,103,1);ctx.fillStyle = cargo;ctx.fillRect(-211,-87,224,96);
    // Ridgeline vinyl, rear ladder and window ports.
    panel("#aecaca",[-210,-25,-163,-48,-144,-38,-76,-78,-31,-42,-15,-51,12,-24,12,-10,-210,-9]);
    panel(pearl,[-114,-53,-76,-78,-37,-48,-79,-67,-88,-54,-86,-61]);
    panel(blue,[-181,-13,-123,-46,-137,-29,-74,-62,-84,-42,-57,-52,-12,-22,13,-14]);
    box(red,-213,-26,226,15);box(amber,-213,-11,226,5);
    for (const x of [-197,-174]) rule(ink,3.4,x,-91,x,-1);
    for(let i=0;i<6;i++)rule("#9daeb8",2.6,-197,-81+i*14,-174,-81+i*14);
    for (const x of [-158,-122,-39]) {
      box(ink,x,-81,29,13,2);box("#93bfc5",x+2,-79,24,8,1);
      box("#264156",x+9,-79,17,8);
    }
    box(ink,-161,-58,77,29,2);ctx.fillStyle=pearl;ctx.font="italic 900 18px Arial,sans-serif";
    ctx.textBaseline="middle";ctx.fillText("POLAR",-156,-42);
    box(amber,-92,-53,4,20);
    // Cab and crease through the belt line.
    panel(pearl,[34,-100,121,-100,136,-91,168,-47,171,19,34,21],5);
    panel(amber,[36,-44,166,-44,169,13,35,14]);
    panel(red,[36,-30,163,-30,168,17,36,12]);
    panel(ink,[43,-93,118,-93,130,-83,151,-52,43,-49]);
    panel(blue,[62,-89,114,-89,139,-55,62,-54]);
    panel("#99c9cd",[69,-89,97,-89,72,-54,64,-54]);
    rule("#6b92a3",4,51,-87,51,-55);rule(ink,3.5,119,-92,139,-53);
    box(ink,134,-69,18,15,3);box("#899dac",137,-67,12,4,1);
    rule(ink,2,42,-46,42,14,119,14,126,-45);
    box(pearl,53,-41,50,38,2);ctx.fillStyle = ink;ctx.font = "italic 900 32px Arial,sans-serif";
    ctx.fillText("88",58,-20);
    box(ink,107,-41,12,4,1);box(ink,146,-38,25,47,2);
    for(let j=0;j<4;j++)box("#92a4ae",149,-36+5*j,21,1);
    box("#ffbc63",151,-14,20,15,1);box("#fffbe0",156,-12,15,10,1);
    box(ink,157,10,38,17,3);box("#8b98a2",162,12,30,4,1);box(red,169,18,13,6,1);
    box("#e84c24",-220,-3,8,15,1);
    // Protective wheel arches, chrome stack and beacon rack.
    for (const x of [-135,-20,135]) {
      panel(ink,[x-60,28,x-58,2,x-35,-22,x+24,-22,x+55,4,x+59,28]);
      rule("#617a89",4,x-58,15,x-54,2,x-33,-19,x+23,-19,x+54,5);
      rule(pearl,1.5,x-34,-22,x+24,-22,x+53,2);
    }
    rule(ink,10,20,3,20,-129);rule("#8699a8",3,22,-10,22,-127);box(ink,13,-131,14,5,2);
    rule(ink,1.7,48,-102,34,-145);box(ink,43,-106,82,6,1);
    for(let j=0;j<4;j++)box(amber,50+j*19,-107,12,5,1);
    ctx.restore();
  }

  /* ---------- helpers ---------- */
  private toScreenX(rc: RenderContext, x: number): number {
    return rc.width * 0.5 + (x - rc.view.x) * rc.view.scale;
  }

  private toScreenY(rc: RenderContext, y: number): number {
    return rc.height * 0.5 + (y - rc.view.y) * rc.view.scale;
  }
}
