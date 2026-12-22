import {
  CARGO_CRATES,
  GHOST_ALPHA,
  GHOST_FINISHED_ALPHA,
  HOP_COOLDOWN,
  START_X,
  TRAILER_HALF_WIDTH,
  TRAILER_HITCH,
  TRAILER_LENGTH,
  TRAILER_WHEEL_RADIUS,
  TRAILER_WHEEL_Y,
} from "../constants";
import { ghostProgress } from "../ghost/GhostSystem";
import type { GhostPose } from "../ghost/GhostSystem";
import { LIVERIES, liveryFlames, liveryHalo } from "../liveries";
import { heightAt, slopeAt } from "../physics/terrain";
import type {
  CarState,
  EquippedParts,
  GhostKind,
  GhostRecord,
  LiveryId,
  RenderContext,
  TireId,
  UpgradeLevels,
  VehicleConfig,
} from "../types";
import { clamp, formatRaceTime, roundRect, TAU, withAlpha } from "../utils";

export interface GhostScreenPos {
  sx: number;
  sy: number;
  offscreen: boolean;
}

/** A launch snapshot, never a lookup into the local garage (especially for rivals). */
export interface VehicleVisual {
  upgrades: UpgradeLevels;
  parts: EquippedParts;
  livery?: LiveryId;
  gliding?: boolean;
  thrusting?: boolean;
  hopCooldown?: number;
}

// One player, four different rivals and a spare slot for a recent garage preview.
const BODY_SPRITE_LIMIT = 6;

// The tractor's displayLength describes the rigid chassis only. Replays and
// stills have no trailer pose; park the drawbar straight behind the hitch.
const BED_X = TRAILER_HITCH.x - TRAILER_LENGTH;
function rearExtension(config: VehicleConfig): number {
  return config.id === "cargo" ? TRAILER_HALF_WIDTH - BED_X - config.displayLength / 2 : 0;
}

/** Attachment points on the painted panels in centimetres. The deck takes
 * either a wing or a fuel rack. Each machine keeps its own engine location. */
const MOUNTS: Record<VehicleConfig["id"], {
  deck: [number, number]; engine: [number, number]; size: number;
}> = {
  rally:   { deck: [-128, -40], engine: [111, -30], size: 1 },
  moto:    { deck: [-80, -43], engine: [30, 6], size: 0.73 },
  truck:   { deck: [-174, -94], engine: [25, -50], size: 1.2 },
  glider:  { deck: [-132, -39], engine: [115, -25], size: 0.94 },
  crawler: { deck: [-126, -60], engine: [-78, -41], size: 1.1 },
  hopper:  { deck: [-114, -40], engine: [103, -32], size: 0.88 },
  cargo:   { deck: [-111, -49], engine: [118, -38], size: 1 },
  lunar:   { deck: [-117, -51], engine: [-82, -34], size: 0.92 },
};

/**
 * Draws the selected machine in the world and the turntable preview in the
 * garage. All rigs share the same local coordinates as the solver, so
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

  draw(rc: RenderContext, car: CarState, config: VehicleConfig, visual?: VehicleVisual): void {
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
    this.drawMachine(ctx, config, car.wheelSpin, time, visual, car, rc.quality?.tier === "lite");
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
    visual?: VehicleVisual,
  ): void {
    const openWing = visual?.gliding && config.id === "glider";
    const extension = rearExtension(config);
    const length = config.displayLength + extension;
    const scale = Math.min(
      width / (length + (openWing ? 1.5 : 1.1)),
      height / (config.displayHeight + (openWing ? 1.15 : 0.55)),
    );
    const bob = Math.sin(time * 1.7) * 0.025;
    const spin = time * 1.9;

    ctx.save();
    ctx.translate(width / 2, height / 2 + scale * (openWing ? 0.4 : 0.04));

    // accent halo behind the machine
    const haloColor = liveryHalo(visual?.livery, config.accent);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.translate(0, -scale * 0.05); ctx.scale(scale * 2.7, scale * 1.25);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, withAlpha(haloColor, 0.16));
    glow.addColorStop(0.45, withAlpha(haloColor, 0.07));
    glow.addColorStop(1, withAlpha(haloColor, 0));
    ctx.fillStyle = glow; ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    // turntable shadow
    const platformY = scale * (config.wheelRadius + config.wheelLocalY) + scale * 0.06;
    const platformWidth = scale * length * 0.5;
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
      scale * length * 0.4,
      scale * 0.14,
      0,
      0,
      TAU,
    );
    ctx.fill();

    ctx.scale(scale, scale);
    ctx.translate(extension * 0.5, bob);
    ctx.rotate(Math.sin(time * 0.7) * 0.015);
    this.drawMachine(
      ctx,
      config,
      this.fillSpins(config.wheelPositions.length, spin),
      time,
      visual,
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
    visual?: VehicleVisual,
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
    let offscreen =
      sx < -s * config.displayLength * 0.35 ||
      sx > W + s * config.displayLength * 0.35 ||
      sy < -s * config.displayHeight * 0.55 ||
      sy > H + s * config.displayHeight * 0.7;

    // A visible trailer still belongs to the same hologram and nameplate.
    // Hand it to the radar only once the entire convoy leaves the screen.
    const extension = rearExtension(config);
    if (extension && offscreen) {
      const c = Math.cos(pose.angle), sn = Math.sin(pose.angle);
      const tx = sx + s * (BED_X * c - TRAILER_HITCH.y * sn);
      const ty = sy + s * (BED_X * sn + TRAILER_HITCH.y * c);
      const margin = s * TRAILER_HALF_WIDTH;
      if (tx < -margin || tx > W + margin || ty < -margin || ty > H + margin) {
        return { sx, sy, offscreen: true };
      }
      offscreen = false;
    }

    if (offscreen && (sx < -cullX || sx > W + cullX || sy < -cullY || sy > H + cullY)) {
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
    this.drawMachine(ctx, config, spins, time, visual, undefined, rc.quality?.tier === "lite");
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

    const frameX = -config.displayLength * 0.56 - extension;
    const frameY = -config.displayHeight * 0.86;
    const frameW = config.displayLength * 1.12 + extension;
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
    visual?: VehicleVisual,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    const extension = rearExtension(config);
    // Fit the complete convoy into the poster slot, keeping tyres on its baseline.
    const heroScale = scale * config.displayLength / (config.displayLength + extension);
    ctx.translate(extension * heroScale / 2, (scale - heroScale) * (config.wheelRadius + config.wheelLocalY));
    ctx.scale(heroScale, heroScale);
    this.drawMachine(
      ctx,
      config,
      this.fillSpins(config.wheelPositions.length, wheelSpin),
      time,
      visual,
    );
    ctx.restore();
  }

  private drawMachine(
    ctx: CanvasRenderingContext2D,
    config: VehicleConfig,
    wheelSpin: number[],
    time: number,
    visual?: VehicleVisual,
    car?: CarState,
    lite = false,
  ): void {
    const compression = car?.wheelCompression;
    const tire = visual?.parts.tire ?? "stock";
    const coils = (visual?.upgrades.suspension ?? 1) >= 5;
    const livery: LiveryId = visual?.livery ?? "factory";
    if (config.id === "glider" && visual?.gliding) this.drawSail(ctx, time, lite, livery);
    if (config.id === "cargo") this.drawTrailer(ctx, config, car, wheelSpin[0] ?? 0, tire, livery, lite);
    if (config.id === "lunar" && visual?.thrusting && !car?.crashed) this.drawJet(ctx, config, time, livery, lite);
    this.drawRunningGear(ctx, config, wheelSpin, compression, tire, lite);
    this.drawBodySprite(ctx, config, visual, coils, tire, livery);
    if (config.id === "moto") this.drawMotoAntenna(ctx, time);
    if (config.id === "hopper" || config.id === "lunar") {
      this.drawStruts(ctx, config, compression, visual?.hopCooldown ?? car?.hopCooldown ?? 0, lite);
    }
    if (coils) this.drawCoils(ctx, config, compression);
    const tracked = config.id === "crawler";
    if (tracked) this.drawBelt(ctx, config, wheelSpin[0]!, compression, tire, lite);
    // Near-side wheels occlude bodywork and expose the brake and alloy faces.
    for (let i = 0; i < config.wheelPositions.length; i++) {
      this.drawTire(ctx, config, config.wheelPositions[i]! + (config.id === "truck" ? 0.06 : 0),
        config.wheelLocalY - (compression?.[i] ?? 0), config.wheelRadius * (tracked ? 0.72 : 1),
        wheelSpin[i] ?? 0, false, tire, lite);
    }
  }

  /** Bodywork is rasterised once at high resolution; moving parts draw live.
   * This also keeps local material gradients correct as the chassis rotates. */
  private drawBodySprite(
    ctx: CanvasRenderingContext2D, config: VehicleConfig, visual: VehicleVisual | undefined,
    coils: boolean, tire: TireId, livery: LiveryId,
  ): void {
    const engine = visual?.upgrades.engine ?? 1;
    const stage = engine >= 9 ? 2 : engine >= 5 ? 1 : 0;
    const mod = visual?.parts.mod ?? "standard";
    // Key only visible tiers, never individual levels, wheel travel or wing motion.
    const key = `${config.id}:${stage}:${+coils}:${tire}:${mod}:${livery}`;
    let sprite = this.bodySprites.get(key);
    if (sprite && this.bodySprites.size === BODY_SPRITE_LIMIT) {
      this.bodySprites.delete(key);
      this.bodySprites.set(key, sprite);
    }
    if (!sprite) {
      const scale = 240;
      const x = -config.displayLength * 0.62;
      const y = -config.displayHeight * 0.8;
      let recycled: HTMLCanvasElement | undefined;
      if (this.bodySprites.size === BODY_SPRITE_LIMIT) {
        const oldest = this.bodySprites.keys().next().value!;
        recycled = this.bodySprites.get(oldest)!.canvas;
        this.bodySprites.delete(oldest);
      }
      const canvas = recycled ?? document.createElement("canvas");
      const width = Math.ceil(-x * 2 * scale), height = Math.ceil((-y + 0.7) * scale);
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const c = canvas.getContext("2d")!;
      if (recycled) {
        c.globalCompositeOperation = "source-over";
        c.clearRect(0, 0, width, height);
      }
      c.save();
      c.scale(scale, scale); c.translate(-x, -y);
      switch (config.id) {
        case "rally": this.drawRally(c, livery); break;
        case "moto": this.drawMoto(c, livery); break;
        case "truck": this.drawTruck(c, livery); break;
        case "glider": this.drawGlider(c, livery); break;
        case "crawler": this.drawCrawler(c, livery); break;
        case "hopper": this.drawHopper(c, config, livery); break;
        case "cargo": this.drawCargo(c, config, livery); break;
        case "lunar": this.drawLunar(c, config, livery); break;
      }
      this.drawHardware(c, config, stage, mod, tire, coils);
      c.restore();
      sprite = { canvas, x, y, scale };
      this.bodySprites.set(key, sprite);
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
    compression: number[] | undefined,
    tire: TireId,
    lite: boolean,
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
          config.wheelRadius * 0.96, wheelSpin[i] ?? 0, true, tire, lite);
      }
    }
  }

  private drawTire(
    ctx: CanvasRenderingContext2D, config: VehicleConfig,
    x: number, y: number, radius: number, spin: number, inner: boolean, tire: TireId, lite: boolean,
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
    rim(0.86, 0.023, "#090f18"); rim(0.725, 0.02, "#49505a");
    if (tire === "slick") {
      rim(0.955, 0.043, "#ffab3a");
      ctx.font = "italic 900 0.19px Arial,sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fffef0";
      for (let i = 0; i < 2; i++) {
        ctx.fillText("RIDGE", 0, -0.8);
        rim(0.81, 0.072, "#fffef0", 0.18, 0.94);
        ctx.rotate(Math.PI);
      }
    } else if (config.id !== "crawler") {
      const tread = tire === "mud" ? 14 : tire === "studs" ? 18 : config.id === "moto" ? 22 : 32;
      for (let k = 0; k < tread; k++) {
        ctx.rotate(TAU / tread);
        if (tire === "mud") {
          ctx.fillStyle = "#0a0f17"; ctx.fillRect(0.76, -0.124, 0.29, 0.25);
          ctx.fillStyle = "#80634e"; ctx.fillRect(0.79, k % 2 ? -0.12 : 0.055, 0.23, 0.066);
        } else if (tire === "studs") {
          ctx.fillStyle = "#506e86"; ctx.fillRect(0.8, -0.085, 0.19, 0.17);
          ctx.fillStyle = "#e1faff"; ctx.fillRect(0.89, -0.046, 0.16, 0.092);
        } else {
          ctx.fillStyle = "#090e17"; ctx.fillRect(0.901, -0.045, 0.12, 0.09);
          if (!lite) { ctx.fillStyle = "#ffffff25"; ctx.fillRect(0.913, 0.041, 0.078, 0.022); }
        }
      }
      if (tire !== "mud") for (let i = 0; i < 2; i++) {
        ctx.rotate(Math.PI);
        rim(0.8, 0.035, "#ece2cbbd", 0.68, 1.07);
        rim(0.8, 0.035, "#ece2cbbd", 1.18, 1.28);
        rim(0.8, 0.035, "#ece2cbbd", 1.38, 1.56);
      }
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

  /** Centimetre-space drawing tools shared by the baked silhouettes. */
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

  /** Painted mounts are fixed to the body. Coils below them shorten in real time. */
  private drawHardware(
    ctx: CanvasRenderingContext2D, config: VehicleConfig, stage: number,
    mod: EquippedParts["mod"], tire: TireId, coils: boolean,
  ): void {
    if (!stage && mod === "standard" && tire === "stock" && !coils) return;
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl, red, panel, box, rule } = this.paintKit(ctx);
    const { deck, engine, size } = MOUNTS[config.id];
    const steel = "#93acbc", gold = "#ffbd36";
    if (stage) {
      const { x, y } = config.exhaustPoint;
      ctx.save(); ctx.translate(x * 100, y * 100);
      if (config.id === "truck") ctx.rotate(Math.PI / 2);
      if (config.id === "lunar") ctx.rotate(Math.atan2(-config.exhaustDir.y, -config.exhaustDir.x));
      if (config.id === "moto") ctx.translate(-15, -24);
      ctx.scale(size, size);
      for (const offset of [-7, 4]) {
        box(ink, -20,offset-5,34,11,3); box(steel, -19,offset-4,31,8,2);
        box(pearl, -17,offset-3,26,2); box(ink, -20,offset-4,7,8,2);
        box(red, -19,offset-2,3,5,1);
      }
      ctx.restore();
    }
    if (stage === 2 || mod === "turbo") {
      ctx.save(); ctx.translate(...engine); ctx.scale(size, size);
      const chrome = ctx.createLinearGradient(0, -17, 0, 14);
      chrome.addColorStop(0,"#56637d"); chrome.addColorStop(0.35,"#fafde9");
      chrome.addColorStop(0.6,"#8da2bc"); chrome.addColorStop(1,"#414757");
      if (stage === 2) {
        rule(ink, 12, -18,10,-20,-7,-12,-12,1,-12);
        rule(steel, 7, -18,10,-20,-7,-12,-12,1,-12);
        ctx.beginPath(); ctx.arc(0,0,15,0,TAU); ctx.fillStyle = chrome; ctx.fill();
        ctx.strokeStyle = ink; ctx.lineWidth = 3; ctx.stroke();
        box(ink,-10,-10,20,20,10);
        ctx.save();
        for (let i = 0; i < 7; i++) { ctx.rotate(TAU/7); rule(steel, 2, 0,0,5,-6); }
        ctx.restore(); box(gold,-3,-3,6,6,3);
      }
      if (mod === "turbo") {
        if (stage === 2) ctx.translate(19,-10);
        rule(ink, 7, -9,13,-9,-12,10,-12,10,9);
        rule("#65f1f8", 3, -9,13,-9,-12,10,-12,10,9);
        box(ink,-6,-19,15,29,3); box("#02a8c3",-4,-16,11,23,2);
        for (let j = 0; j < 3; j++) box("#b8fcff",-4,-13+j*6,11,3,1);
        box(red,-5,-22,14,5,1);
      }
      ctx.restore();
    }
    if (mod === "wing" || mod === "tank") {
      ctx.save(); ctx.translate(...deck); ctx.scale(size, size);
      if (mod === "wing") {
        for (const x of [-13,10]) {
          rule(ink, 7, x,6,x-13,-27); rule(steel, 3, x,4,x-13,-27);
        }
        panel(ink, [-57,-38,19,-30,21,-22,-56,-26], 3);
        rule(gold, 4, -55,-37,18,-29);
        panel(red, [-58,-44,-43,-42,-40,-22,-57,-24], 2);
        rule(pearl, 2, -55,-39,-46,-38);
      } else {
        box(ink, -33,-5,67,11,2); box(steel, -34,-2,69,3);
        box(ink,-30,-29,59,28,8); box("#ce4424",-28,-27,55,24,6);
        box("#ff9a42",-26,-25,51,7,3); box(pearl,-22,-24,41,2);
        for (const x of [-19,11]) { box(ink,x,-29,7,27,2); box(steel,x+1,-27,3,24,1); }
        box(ink,-6,-34,12,6,2); box(steel,-5,-33,10,2);
        panel(pearl,[0,-20,5,-12,0,-8,-5,-12]);
      }
      ctx.restore();
    }
    if (mod === "cage") {
      // Trace the rigid cabin, not flexible appendages, lamps or the rider's face.
      const cage = {
        rally: [-115,-22,-85,-65,42,-67,80,-25],
        moto: [-78,-36,-32,-72,22,-101,56,-99,86,-52],
        truck: [34,-34,35,-99,120,-99,165,-45],
        glider: [-98,-26,-58,-76,28,-76,90,-31],
        crawler: [-36,-41,-28,-105,93,-105,146,-52],
        hopper: [-98,-42,-54,-74,25,-74,87,-39],
        cargo: [-48,-33,-35,-90,71,-90,124,-43],
        lunar: [-89,-36,-59,-84,44,-84,95,-51],
      }[config.id];
      rule(ink, 9, ...cage); rule(gold, 5, ...cage); rule(pearl, 1.4, ...cage);
      const [x,y,topX,topY] = cage;
      rule(ink, 8, x!,y!,topX!+29,topY!);
      rule(gold, 4, x!,y!,topX!+29,topY!);
      for (const i of [0,cage.length - 2]) box(ink, cage[i]!-5,cage[i+1]!-4,10,8,2);
    }
    for (const wx of config.wheelPositions) {
      const x = wx * 100;
      const y = config.id === "crawler" ? -9 : config.id === "moto" ? -21 : -19;
      if (tire !== "stock") rule(tire === "studs" ? "#a8efff" : tire === "mud" ? "#ce8950" : pearl,
        3, x-14,y, x+14,y);
      if (coils) {
        const mount = this.coilMount(config, wx);
        box(ink, mount.x-7, mount.y-5, 14, 10, 3);
        box(steel, mount.x-4, mount.y-3, 8, 6, 2);
      }
    }
    ctx.restore();
  }

  private coilMount(config: VehicleConfig, wx: number) {
    if (config.id === "moto") return wx > 0 ? { x: 69, y: -31 } : { x: -43, y: -9 };
    if (config.id === "crawler") return { x: wx*100 - 21, y: -16 };
    return { x: wx*100 - Math.sign(wx)*44, y: -19 };
  }

  private drawCoils(ctx: CanvasRenderingContext2D, config: VehicleConfig, compression?: number[]): void {
    ctx.save(); ctx.scale(0.01, 0.01); ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (let i = 0; i < config.wheelPositions.length; i++) {
      const wx = config.wheelPositions[i]!;
      const { x, y } = this.coilMount(config, wx);
      const dx = wx*100 - x, dy = (config.wheelLocalY - (compression?.[i] ?? 0))*100 - y;
      const length = Math.hypot(dx, dy);
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(dy,dx));
      ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(length,0);
      ctx.strokeStyle = "#101c2a"; ctx.lineWidth = 7; ctx.stroke();
      ctx.strokeStyle = "#abbfcc"; ctx.lineWidth = 3; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0,0);
      for (let j = 1; j < 10; j++) ctx.lineTo(j*length*0.059, j%2 ? 5 : -5);
      ctx.strokeStyle = "#152231"; ctx.lineWidth = 4.6; ctx.stroke();
      ctx.strokeStyle = config.id === "glider" || config.id === "moto" ? "#ffb538" : "#57f3cf";
      ctx.lineWidth = 2.5; ctx.stroke(); ctx.restore();
    }
    ctx.restore();
  }

  /** The rally machine is built in centimetres: raised arches, roll cage,
   * split paint, rally light rack and a short illuminated Kamm tail. */
  private drawRally(ctx: CanvasRenderingContext2D, livery: LiveryId = "factory"): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl: basePearl, red: baseRed, panel, box, rule } = this.paintKit(ctx);
    const custom = livery !== "factory";
    const pal = LIVERIES[livery].palette;
    const pearl = custom ? pal.secondary : basePearl;
    const red = custom ? pal.accent : baseRed;
    const stripe = custom ? pal.trim : "#ffb030";
    // Skid pan and flexible mud flaps are below the body hem.
    panel("#0b111c", [-153,20,-103,34,105,34,153,15,116,2,-140,-2]);
    panel(custom ? pal.bodyDark : "#c63820", [-158,12,-146,17,-153,51,-163,49],2);
    panel(custom ? pal.bodyDark : "#b22a1b", [59,13,67,19,62,49,53,47],2);
    box("#59586a", -162,19,17,6,2); box(ink,-163,20,5,4,1);
    const paint = ctx.createLinearGradient(0, -66, 0, 33);
    if (custom) {
      paint.addColorStop(0, pal.bodyTop); paint.addColorStop(0.45, pal.bodyMid);
      paint.addColorStop(1, pal.bodyDark);
    } else {
      paint.addColorStop(0, "#ffb04b"); paint.addColorStop(0.36, "#f74216");
      paint.addColorStop(0.44, "#ff7831"); paint.addColorStop(0.46, "#ff521a");
      paint.addColorStop(0.69, "#e83814"); paint.addColorStop(1, "#87212a");
    }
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
    panel(stripe, [-95,-24,-84,-24,-34,21,-44,21]);
    panel(pearl, [-24,13,23,13,82,-18,113,-18,49,21,-25,21]);
    panel(ink,[34,21,90,-17,103,-17,53,21]);
    if (livery === "ace") {
      rule(pal.accent, 3, -152, -20, 144, -15);
    } else if (livery === "carbon") {
      rule(pal.accent, 2.2, -148, 12, 140, 12);
    }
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
    box(basePearl,-29,-21,54,40,1);box(ink,-29,-21,54,7);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = basePearl;ctx.font = 'bold 5px sans-serif';ctx.fillText("RIDGE   /   RALLY",-2,-17);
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
  private drawMoto(ctx: CanvasRenderingContext2D, livery: LiveryId = "factory"): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl, red: baseRed, panel, box, rule } = this.paintKit(ctx);
    const custom = livery !== "factory";
    const pal = LIVERIES[livery].palette;
    const mint = custom ? pal.bodyTop : "#69dfcd";
    const aqua = custom ? pal.bodyDark : "#218b92";
    const red = custom ? pal.accent : baseRed;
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
  private drawTruck(ctx: CanvasRenderingContext2D, livery: LiveryId = "factory"): void {
    ctx.save();ctx.scale(0.01,0.01);
    const { ink, pearl: basePearl, red: baseRed, panel, box, rule } = this.paintKit(ctx);
    const custom = livery !== "factory";
    const pal = LIVERIES[livery].palette;
    const pearl = custom ? (livery === "ace" ? pal.bodyTop : pal.secondary) : basePearl;
    const red = custom ? pal.accent : baseRed;
    const blue = custom ? pal.bodyMid : "#315571";
    const glass = custom ? pal.bodyDark : "#142939";
    const amber = custom ? pal.trim : "#ff9932";
    box(ink,-221,2,416,28,4);
    box("#718591",-86,5,143,28,4);box(ink,-74,12,126,8,2);
    for (const x of [-71,-51,25,43]) box("#99b1b7",x,7,6,24,1);
    box(ink,-218,-95,238,116,5);
    const cargo = ctx.createLinearGradient(0,-92,0,17);
    cargo.addColorStop(0, custom ? pal.bodyTop : "#648b9d");cargo.addColorStop(0.45,blue);cargo.addColorStop(1,glass);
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
    box(basePearl,53,-41,50,38,2);ctx.fillStyle = ink;ctx.font = "italic 900 32px Arial,sans-serif";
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

  /* ---------- aero glider ---------- */
  private drawGlider(ctx: CanvasRenderingContext2D, livery: LiveryId = "factory"): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl: basePearl, red: baseRed, panel, box, rule } = this.paintKit(ctx);
    const custom = livery !== "factory";
    const pal = LIVERIES[livery].palette;
    const pearl = custom ? pal.secondary : basePearl;
    const red = custom ? pal.accent : baseRed;
    const blue = custom ? pal.bodyMid : "#2e78b6";
    const sky = custom ? pal.bodyTop : "#78d6fc";
    const gold = custom ? pal.trim : "#ffba41";
    const enamel = ctx.createLinearGradient(0, -49, 0, 24);
    enamel.addColorStop(0, custom ? pal.bodyTop : "#c6f2ff"); enamel.addColorStop(0.48, sky);
    enamel.addColorStop(0.51, blue); enamel.addColorStop(1, custom ? pal.bodyDark : "#153467");
    // Ground probes: rear skid, centre keel, nose. The spars tuck under the hard cassette.
    panel(ink, [-157,19, 0,28, 160,16, 150,-6, -151,-9], 3);
    panel(enamel, [-157,9,-148,-33,-118,-48,-58,-78,28,-78,93,-33,139,-25,160,-9,160,10,8,21,-156,13], 4);
    rule(pearl, 3, -144,-29,-114,-44,-55,-73,27,-73,91,-29,138,-23);
    // Wraparound canopy with a diagonal brace and a pilot behind the visor.
    const glass = ctx.createLinearGradient(-20, -71, 0, -25);
    glass.addColorStop(0, "#0c1a31"); glass.addColorStop(0.6, "#386486"); glass.addColorStop(1, ink);
    panel(glass, [-98,-33,-52,-69,24,-69,80,-31,68,-25,-91,-27], 3);
    panel("#c9faff40", [-61,-58,-47,-68,-25,-68,-56,-29,-83,-30]);
    rule(ink, 6, -65,-29,-38,-68); rule(sky, 2, -67,-29,-40,-68);
    rule(ink, 7, 26,-68,45,-29); rule("#afdbe8", 2, 27,-67,47,-29);
    panel(ink, [-27,-29,-26,-57,-15,-54,1,-38,24,-28]);
    box(pearl, -11,-59,26,24,11); box(ink, -3,-54,21,11,4); box(gold, -2,-52,17,3);
    rule(red, 5, -13,-30,7,-36,26,-31); rule(ink, 3, 24,-39,31,-27);
    // Folded high-visibility sail skins, articulated root and spindle.
    panel(ink, [-123,-45,-59,-78,28,-78,18,-68,-55,-68,-105,-39], 3);
    rule(gold, 4, -116,-47,-57,-75,21,-75);
    rule("#aabec9", 2, -102,-46,-54,-71,11,-71);
    for (const x of [-51, 7]) { box(ink,x,-78,9,12,2); box("#adc6d0",x+2,-75,5,6,2); }
    panel(pearl, [-143,-26,-73,-24,1,3,83,-24,124,-23,70,11,0,22,-95,-4]);
    panel(gold, [-122,-24,-93,-24,-11,6,-38,8]);
    panel(blue, [36,5,84,-20,112,-21,55,7]);
    panel(ink, [-71,-24,-42,-23,-9,15,-31,16]);
    box(ink,-158,-14,12,21,2); box(red,-158,-13,9,10,2);
    box(ink,-160,4,27,9,2); box("#9ca4aa",-159,5,17,3);
    panel(ink, [130,-23,155,-18,160,-7,140,-4]); box("#fffada",143,-15,14,7,2);
    for (const x of [-112,112]) {
      panel(ink, [x-50,19,x-45,-4,x-26,-16,x+22,-16,x+45,-4,x+49,17]);
      rule(blue, 5, x-48,11,x-42,-3,x-24,-13,x+20,-13,x+40,-3,x+47,12);
      rule(pearl, 1.6, x-41,-5,x-25,-16,x+22,-16,x+40,-6);
    }
    box(ink, -56,17,114,8,2); rule(sky, 2, -45,19,45,19);
    box(ink,-32,-26,67,44,4); box(basePearl,-29,-23,61,38,2);
    ctx.font = "italic 1000 34px Arial,sans-serif"; ctx.fillStyle = ink;
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("24", 0,-2);
    ctx.restore();
  }

  /** Fabric and rigging move with the scene clock, not the body cache. */
  private drawSail(ctx: CanvasRenderingContext2D, time: number, lite: boolean, livery: LiveryId = "factory"): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl, panel, rule } = this.paintKit(ctx);
    const custom = livery !== "factory";
    const pal = LIVERIES[livery].palette;
    const flex = 4 * Math.sin(time * 7.5);
    const tip = -166 + flex;
    rule(ink, 6, -46,-73,-12,-137,14,-72);
    rule("#cadfe7", 2, -46,-73,-12,-137,14,-72);
    rule(ink, 2, -111,-42,-205,tip+18,-10,-128,111,-133,13,-76);
    panel(custom ? pal.bodyDark : "#267bb0", [-12,-134,-129,-171-flex,43,-167,154,-124], 3);
    panel(custom ? pal.sailBase : "#c7eeff", [-234,tip,-75,-154,57,-155,155,-124,-11,-125,-162,-132], 4);
    panel(custom ? pal.sailTip : "#ffb13f", [-234,tip,-164,tip+5,-95,-130,-162,-132]);
    panel(custom ? pal.sailStripe : "#1988ca", [-113,-157,-58,-153,0,-126,-44,-127]);
    panel(custom ? pal.accent : "#e55131", [79,-146,133,-132,155,-124,112,-124]);
    if (!lite) {
      for (let i = 0; i < 5; i++) rule("#17426380", 1.6, -153+i*46,-156,-99+i*40,-129);
      rule(pearl, 2, -225,tip+2,-75,-153,57,-153,143,-127);
    }
    rule(ink, 4, -162,-132,-11,-125,154,-124);
    ctx.restore();
  }

  /* ---------- snow crawler ---------- */
  private drawCrawler(ctx: CanvasRenderingContext2D, livery: LiveryId = "factory"): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl: basePearl, red: baseRed, panel, box, rule } = this.paintKit(ctx);
    const custom = livery !== "factory";
    const pal = LIVERIES[livery].palette;
    const pearl = custom ? pal.secondary : basePearl;
    const red = custom ? pal.accent : baseRed;
    const amber = custom ? pal.bodyTop : "#ffae3f";
    const rust = custom ? pal.bodyDark : "#b4441d";
    const steel = "#7793a3";
    // A riveted hull, stepped rear power deck and raked, heated cab window.
    panel(ink, [-181,22,0,34,189,18,181,1,-172,-2], 3);
    panel("#394c60", [-180,19,-168,-5,152,-5,184,15,0,29]);
    panel(rust, [-174,4,-164,-60,-37,-60,-30,-107,93,-107,147,-53,176,-36,177,8], 5);
    box(amber, -165,-56,126,45,2); box(ink, -149,-48,86,31,2);
    for (let i = 0; i < 7; i++) rule(steel, 4, -143+i*11,-23,-138+i*11,-43);
    box(ink,-169,-52,15,10,2); box(steel,-168,-50,10,4);
    box(red,-173,-28,9,19,2); box("#ffc66e",-173,-25,7,5,1);
    panel(amber, [-37,-5,-28,-104,91,-104,145,-51,173,-34,174,-5]);
    panel(pearl, [-30,-107,93,-107,111,-89,-32,-89]);
    box(ink,-30,-102,132,7,2);
    for (let j = 0; j < 5; j++) box("#ffd362", -24+j*23,-101,14,4,1);
    panel(ink, [-28,-93,99,-93,141,-51,-32,-46], 3);
    const glass = ctx.createLinearGradient(0,-91,0,-49);
    glass.addColorStop(0,"#192a43"); glass.addColorStop(0.6,"#41718c"); glass.addColorStop(1,"#233b4b");
    panel(glass, [-22,-88,65,-88,69,-53,-25,-53]);
    panel(glass, [75,-88,95,-88,130,-55,79,-53]);
    panel("#afddeb99", [6,-88,30,-88,6,-53,-18,-53]);
    panel("#b9edffaa", [85,-88,94,-88,127,-55,108,-55]);
    rule(ink, 3, 113,-79,120,-85,135,-85,140,-66); box(ink,133,-81,14,20,3);
    box(steel,135,-78,10,13,2);
    rule(ink, 2, -33,-44,-35,-6,78,-6,75,-45);
    box(ink,54,-40,15,5,2); box(ink,-24,-45,71,42,2); box(basePearl,-21,-42,65,36,2);
    ctx.font = "italic 1000 34px Arial,sans-serif"; ctx.fillStyle = ink;
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("55", 10,-21);
    for (let i = 0; i < 4; i++) panel(ink, [87+i*12,-36,95+i*12,-36,105+i*12,-16,97+i*12,-16]);
    box(ink,146,-34,29,24,4); box("#ffca68",149,-32,23,19,3); box("#fffee2",155,-31,16,15,3);
    box(ink,159,-8,30,25,3); box(steel,162,-5,25,6,2); box(red,178,6,10,6,1);
    rule(ink, 8, -178,9,-157,-6,141,-6,171,8); rule(steel, 3, -176,8,-157,-6,141,-6,168,7);
    for (let i = 0; i < 12; i++) box(pearl, -150+i*25,-7,2.5,2.5,1);
    ctx.restore();
  }

  /** Belt radius includes the cleats. Follow all four independently sprung
   * hubs on both runs, with one dashed stroke for the moving tread plates. */
  private drawBelt(
    ctx: CanvasRenderingContext2D, config: VehicleConfig, spin: number,
    compression: number[] | undefined, tire: TireId, lite: boolean,
  ): void {
    const xs = config.wheelPositions, last = xs.length - 1;
    const y = (i: number) => config.wheelLocalY - (compression?.[i] ?? 0);
    const r = config.wheelRadius - 0.06;
    ctx.save(); ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(xs[0]!, y(0) - r);
    for (let i = 1; i <= last; i++) ctx.lineTo(xs[i]!, y(i) - r);
    ctx.arc(xs[last]!, y(last), r, -Math.PI / 2, Math.PI / 2);
    for (let i = last - 1; i >= 0; i--) ctx.lineTo(xs[i]!, y(i) + r);
    ctx.arc(xs[0]!, y(0), r, Math.PI / 2, 1.5 * Math.PI);
    ctx.closePath(); ctx.fillStyle = "#17212e"; ctx.fill();
    ctx.strokeStyle = "#080f19"; ctx.lineWidth = 0.12; ctx.stroke();
    const pitch = tire === "mud" ? 0.23 : 0.16;
    ctx.setLineDash([pitch * 0.71, pitch * 0.29]);
    ctx.lineDashOffset = -(spin * config.wheelRadius % pitch);
    ctx.strokeStyle = tire === "mud" ? "#8f6545" : tire === "slick" ? "#dddcca" : "#5d7183";
    ctx.lineWidth = tire === "mud" ? 0.12 : 0.082; ctx.stroke();
    if (tire === "studs" || !lite) {
      ctx.setLineDash([0.04, pitch - 0.04]);
      ctx.strokeStyle = tire === "studs" ? "#e1faff" : "#879095";
      ctx.lineWidth = tire === "studs" ? 0.12 : 0.035; ctx.stroke();
    }
    ctx.restore();
  }

  /** The two specialty suspensions have visible actuators even before the
   * coil upgrade. Telescope the ram to the solver hub, never offset the tyre. */
  private drawStruts(
    ctx: CanvasRenderingContext2D, config: VehicleConfig, compression: number[] | undefined,
    cooldown: number, lite: boolean,
  ): void {
    const hopper = config.id === "hopper";
    const pulse = hopper && cooldown > HOP_COOLDOWN - 0.24;
    const accent = hopper ? (pulse ? "#fff8a7" : "#ff6237") : "#b5a3ff";
    ctx.save(); ctx.lineCap = "round";
    for (let i = 0; i < config.wheelPositions.length; i++) {
      const wx = config.wheelPositions[i]!, wy = config.wheelLocalY - (compression?.[i] ?? 0);
      const x = Math.sign(wx) * (hopper ? 0.46 : 0.58), y = hopper ? -0.21 : -0.08;
      const length = Math.hypot(wx - x, wy - y);
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(wy - y, wx - x));
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(length, 0);
      ctx.lineWidth = 0.13; ctx.strokeStyle = "#101c2a"; ctx.stroke();
      ctx.lineWidth = 0.066; ctx.strokeStyle = "#d4e3e6"; ctx.stroke();
      const sleeve = length * (pulse ? 0.32 : 0.55);
      ctx.fillStyle = "#132536"; ctx.fillRect(-0.05, -0.1, sleeve + 0.05, 0.2);
      ctx.fillStyle = accent; ctx.fillRect(-0.025, -0.071, sleeve, 0.142);
      if (!lite) {
        ctx.fillStyle = "#ffffff91"; ctx.fillRect(0, -0.055, sleeve - 0.04, 0.028);
        ctx.fillStyle = "#42526c"; ctx.fillRect(sleeve - 0.08, -0.09, 0.05, 0.18);
      }
      ctx.restore();
    }
    if (hopper) {
      ctx.fillStyle = "#101c2a"; ctx.fillRect(-0.32, 0.16, 0.64, 0.1);
      ctx.fillStyle = cooldown > 0 ? accent : "#67ffca";
      ctx.fillRect(-0.29, 0.18, 0.58 * clamp(1 - cooldown / HOP_COOLDOWN, 0, 1), 0.06);
    }
    ctx.restore();
  }

  /** A live, livery-coloured plume exits the same angled bell used by the
   * particle system. Scene time freezes its shape along with the vehicle. */
  private drawJet(ctx: CanvasRenderingContext2D, config: VehicleConfig, time: number, livery: LiveryId, lite: boolean): void {
    const [core, plume, tip] = liveryFlames(livery);
    const length = 1.08 + 0.13 * Math.sin(time * 35) + 0.07 * Math.sin(time * 57);
    ctx.save(); ctx.translate(config.exhaustPoint.x, config.exhaustPoint.y);
    ctx.rotate(Math.atan2(config.exhaustDir.y, config.exhaustDir.x));
    ctx.globalCompositeOperation = "lighter";
    if (!lite) {
      ctx.fillStyle = withAlpha(tip, 0.36);
      ctx.beginPath(); ctx.ellipse(length * 0.64, 0, length * 0.74, 0.2, 0, 0, TAU); ctx.fill();
    }
    ctx.fillStyle = plume;
    ctx.beginPath(); ctx.moveTo(0, -0.08); ctx.lineTo(0.34, -0.14); ctx.lineTo(length, 0);
    ctx.lineTo(0.34, 0.14); ctx.lineTo(0, 0.08); ctx.fill();
    ctx.fillStyle = core;
    ctx.beginPath(); ctx.moveTo(0, -0.06); ctx.lineTo(length * 0.71, 0); ctx.lineTo(0, 0.06); ctx.fill();
    ctx.restore();
  }

  /** Live bed, cargo and axle. RR2 only stores the tractor, so the garage,
   * posters and replays use the same fully loaded, straight resting pose. */
  private drawTrailer(
    ctx: CanvasRenderingContext2D, config: VehicleConfig, car: CarState | undefined,
    spin: number, tire: TireId, livery: LiveryId, lite: boolean,
  ): void {
    const trailer = car?.trailer, half = TRAILER_HALF_WIDTH;
    const pal = LIVERIES[livery].palette;
    const color = livery === "factory" ? config.accent : pal.accent;
    const wy = TRAILER_WHEEL_Y - (trailer?.wheelCompression ?? 0);
    const ink = "#101c2a";
    ctx.save();
    if (car && trailer) {
      // Undo the tractor rotation before translating by a world-space vector.
      ctx.rotate(-car.angle); ctx.translate(trailer.x - car.x, trailer.y - car.y); ctx.rotate(trailer.angle);
    } else ctx.translate(BED_X, TRAILER_HITCH.y);

    ctx.fillStyle = ink; ctx.fillRect(half - 0.1, -0.066, TRAILER_LENGTH - half + 0.1, 0.132);
    ctx.fillStyle = "#8fa7b4"; ctx.fillRect(half, -0.035, TRAILER_LENGTH - half, 0.05);
    ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(TRAILER_LENGTH, 0, 0.097, 0, TAU); ctx.fill();
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(TRAILER_LENGTH, 0, 0.046, 0, TAU); ctx.fill();

    // Each remaining package has its own lid, straps and bright supply cross.
    const slot = (2 * half - 0.12) / CARGO_CRATES;
    const crates = trailer?.crates ?? CARGO_CRATES;
    for (let i = 0; i < crates; i++) {
      ctx.save(); ctx.translate(half - 0.06 - (i + 0.5) * slot, -0.1);
      ctx.fillStyle = ink; ctx.fillRect(-0.48 * slot, -0.58, 0.96 * slot, 0.58);
      ctx.fillStyle = "#c37739"; ctx.fillRect(-0.42 * slot, -0.53, 0.84 * slot, 0.52);
      ctx.fillStyle = "#ffcd76"; ctx.fillRect(-0.43 * slot, -0.52, 0.86 * slot, 0.09);
      if (!lite) {
        ctx.fillStyle = "#713a29";
        ctx.fillRect(-0.33 * slot, -0.56, 0.045, 0.54); ctx.fillRect(0.26 * slot, -0.56, 0.045, 0.54);
        ctx.fillStyle = "#893e22"; ctx.fillRect(-0.12, -0.39, 0.24, 0.24);
      }
      ctx.fillStyle = "#fff8da";
      ctx.fillRect(-0.036, -0.37, 0.072, 0.2); ctx.fillRect(-0.1, -0.306, 0.2, 0.072);
      ctx.restore();
    }
    ctx.beginPath(); ctx.moveTo(-0.57, 0.05); ctx.lineTo(0, wy); ctx.lineTo(0.53, 0.05);
    ctx.strokeStyle = ink; ctx.lineWidth = 0.09; ctx.stroke();
    ctx.strokeStyle = "#83949c"; ctx.lineWidth = 0.044; ctx.stroke();
    ctx.fillStyle = ink; ctx.fillRect(-half, -0.1, half * 2, 0.23);
    ctx.fillStyle = color; ctx.fillRect(-half + 0.03, -0.068, half * 2 - 0.06, 0.082);
    ctx.fillStyle = "#ff4828"; ctx.fillRect(-half, -0.04, 0.1, 0.13);
    if (!lite) {
      ctx.fillStyle = "#ffc775";
      for (let i = 0; i < 6; i++) ctx.fillRect(-0.95 + i * 0.35, 0.05, 0.13, 0.04);
    }
    this.drawTire(ctx, config, 0, wy, TRAILER_WHEEL_RADIUS,
      trailer?.wheelSpin ?? spin * config.wheelRadius / TRAILER_WHEEL_RADIUS, false, tire, lite);
    ctx.restore();
  }

  /** Common enamel and race plate. These only run on cache misses. */
  private specialtyKit(ctx: CanvasRenderingContext2D, config: VehicleConfig, livery: LiveryId, mid: string, dark: string) {
    const kit = this.paintKit(ctx);
    const pal = LIVERIES[livery].palette, custom = livery !== "factory";
    const enamel = ctx.createLinearGradient(0, -86, 0, 23);
    enamel.addColorStop(0, custom ? pal.bodyTop : config.accent);
    enamel.addColorStop(0.6, custom ? pal.bodyMid : mid);
    enamel.addColorStop(1, custom ? pal.bodyDark : dark);
    const plate = (x: number, y: number) => {
      kit.box(kit.ink, x - 31, y - 21, 62, 42, 3); kit.box(kit.pearl, x - 28, y - 18, 56, 36, 2);
      ctx.fillStyle = kit.ink; ctx.font = "italic 1000 32px Arial,sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(config.number, x - 1, y + 1);
    };
    return { ...kit, enamel, plate, stripe: custom ? pal.accent : config.accent, trim: pal.secondary };
  }

  private drawHopper(ctx: CanvasRenderingContext2D, config: VehicleConfig, livery: LiveryId): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl, panel, box, rule, enamel, stripe, trim, plate } = this.specialtyKit(ctx, config, livery, "#ef452e", "#832548");
    // Open-tub buggy: wedge nose, stepped rear deck and exposed hydraulic tanks.
    panel(ink, [-139,20,0,30,143,17,137,0,-132,0], 3);
    panel(enamel, [-139,8,-137,-32,-99,-44,-54,-75,25,-75,87,-40,130,-29,143,-16,143,10,42,20,-94,17], 4);
    panel(ink, [-99,-39,-53,-71,24,-71,79,-39,58,-28,-91,-28], 2);
    panel("#27516b", [-86,-35,-51,-66,21,-66,66,-37,40,-31,-80,-31]);
    panel("#9cdce377", [-35,-65,-8,-65,-29,-32,-59,-32]);
    rule(trim, 4, -98,-43,-53,-73,24,-73,83,-40);
    rule(ink, 6, -65,-31,-42,-68,-12,-29); rule(stripe, 3, -65,-31,-42,-68,-12,-29);
    box(pearl, -8,-60,25,25,10); box(ink,0,-55,20,11,4); box("#79f2eb",2,-53,15,3);
    rule(ink, 6, 13,-30,34,-37,38,-29); rule("#ff8249", 4, -6,-32,17,-39,31,-35);
    panel(trim, [-132,-28,-64,-29,-31,-4,-43,10,-86,-12,-138,-16]);
    panel(ink, [22,10,60,-27,111,-31,82,-13,54,15]);
    panel(stripe, [33,10,65,-24,90,-26,55,8]);
    for (const x of [-122,-106]) {
      box(ink,x,-38,14,29,5); box("#91d8dd",x+3,-35,8,23,3); box(pearl,x+4,-34,3,15);
      rule(ink,3,x+7,-11,x+7,-5,-69,-5,-53,-18);
    }
    for (const x of [-103,103]) {
      panel(ink, [x-41,14,x-36,-3,x-21,-13,x+22,-13,x+39,-1,x+42,15]);
      rule(trim, 3, x-36,-4,x-22,-14,x+20,-14,x+38,-3);
    }
    box(ink,121,-22,21,16,3); box("#fffabe",128,-18,13,10,2);
    box(ink,-144,-5,15,16,2); box("#98a9ba",-143,1,11,7,1);
    box("#ff604a",-139,-22,6,12,1); plate(0,-7);
    ctx.restore();
  }

  private drawCargo(ctx: CanvasRenderingContext2D, config: VehicleConfig, livery: LiveryId): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl, panel, box, rule, enamel, stripe, trim, plate } = this.specialtyKit(ctx, config, livery, "#317975", "#163946");
    // Short-wheelbase tractor with a split windscreen and ribbed recovery lockers.
    panel(ink, [-153,25,0,31,159,22,155,0,-151,-2], 3);
    panel(enamel, [-153,12,-150,-38,-120,-49,-47,-49,-35,-91,71,-91,125,-44,152,-36,159,-24,159,13,-48,19], 4);
    box(ink,-145,-44,93,39,3); box(stripe,-141,-41,86,30,2);
    for (let x = -133; x < -61; x += 14) rule("#482c3466", 4, x,-36,x,-15);
    box(ink,-109,-31,17,8,2); box(pearl,-106,-30,11,3,1);
    panel(trim, [-44,-46,-34,-90,70,-90,126,-43,145,-38,-45,-33]);
    panel(ink, [-39,-44,-29,-84,66,-84,114,-45], 2);
    panel("#345a6a", [-33,-49,-24,-79,36,-79,39,-49]);
    panel("#7aafba", [44,-79,64,-79,102,-49,48,-49]);
    panel("#c0f6ef66", [-18,-79,5,-79,-16,-49,-31,-49]);
    rule(ink, 4, 82,-68,102,-68,104,-54); box(ink,98,-67,15,17,2); box("#81a8ae",102,-64,8,9,1);
    rule(stripe, 6, -41,-32,143,-32); rule(trim, 2, -42,-26,140,-26);
    box(ink,-35,-91,105,9,2);
    for (let x = -27; x < 64; x += 20) box("#ffbd43",x,-90,12,5,1);
    box(ink,131,-30,26,41,2); box("#ffc043",137,-23,19,19,2); box("#fffbe5",146,-20,10,13,1);
    box(ink,-156,-29,12,19,2); box("#fa5538",-155,-27,8,12,1);
    rule(ink, 10, -143,14,TRAILER_HITCH.x*100,TRAILER_HITCH.y*100);
    rule("#92a6b7", 4, -142,14,TRAILER_HITCH.x*100,TRAILER_HITCH.y*100);
    for (const x of [-110,110]) {
      panel(ink, [x-46,19,x-42,-8,x-24,-20,x+24,-20,x+42,-8,x+46,19]);
      rule(stripe, 3, x-43,-6,x-24,-20,x+24,-20,x+43,-6);
      for (let i = -1; i <= 1; i++) box(pearl,x+i*21,-16,3,3,1);
    }
    box("#909cac",-53,16,110,8,2); box(ink,-39,-23,12,5,1); plate(8,-7);
    ctx.restore();
  }

  private drawLunar(ctx: CanvasRenderingContext2D, config: VehicleConfig, livery: LiveryId): void {
    ctx.save(); ctx.scale(0.01, 0.01);
    const { ink, pearl, panel, box, rule, enamel, stripe, trim, plate } = this.specialtyKit(ctx, config, livery, "#ede8fa", "#726697");
    // Pressurised cabin, gold visor, photovoltaic deck and angled thruster bell.
    panel(ink, [-145,20,0,29,148,17,131,-12,-135,-8], 3);
    panel(enamel, [-145,9,-141,-33,-124,-52,-82,-52,-59,-86,44,-86,94,-53,133,-39,148,-14,145,11,15,22,-113,16], 4);
    panel(ink, [-76,-48,-55,-80,40,-80,88,-50,75,-34,-45,-34], 2);
    const glass = ctx.createLinearGradient(0,-78,0,-36);
    glass.addColorStop(0,"#192040"); glass.addColorStop(0.65,"#544797"); glass.addColorStop(1,"#94e0ee");
    panel(glass, [-67,-49,-51,-76,39,-76,80,-49,71,-40,-42,-40]);
    panel("#fff8e84d", [-38,-76,-17,-76,-43,-40,-59,-47]);
    rule(ink, 5, 33,-78,53,-37); rule(trim, 2, 34,-78,54,-37);
    box("#f4f2ff",-9,-70,31,31,12); box(ink,-3,-66,27,20,8); box("#ffb54a",0,-63,22,13,6);
    rule(pearl, 2, 6,-60,18,-60); rule(ink, 5, -2,-37,20,-41,32,-39);
    panel(ink, [-141,-33,-124,-51,-82,-51,-67,-31,-77,-17,-133,-17]);
    for (let i = 0; i < 5; i++) {
      const x = -127 + i*11;
      panel("#685eaa", [x,-45,x+8,-45,x+4,-23,x-4,-23]);
    }
    rule("#c6c9ff", 1.5, -131,-34,-78,-34);
    panel(stripe, [-130,-9,-43,-24,47,-24,104,-40,132,-34,72,-4,-102,8]);
    panel(ink, [68,-19,106,-35,128,-31,88,-13]);
    for (const x of [-120,120]) {
      rule(ink, 8, x-35,5,x-23,-7,x+20,-7,x+33,4);
      rule(trim, 3, x-35,4,x-23,-8,x+20,-8,x+33,3);
    }
    box(ink,124,-23,19,18,4); box("#d2fbff",130,-20,12,13,3);
    panel(ink, [-143,6,-134,-4,-110,0,-126,22]); rule("#8adcf9", 4, -141,6,-127,19);
    box(ink,-40,14,80,10,3); rule("#7ae4fe", 2, -34,18,34,18);
    plate(0,-9);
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
