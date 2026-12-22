import {
  BARRIER_HEIGHT, GATE_RADIUS, PAD_LENGTH, ROCK_FALL_TIME, ROCK_RADIUS, START_X, TERRAIN_SEGMENT_LENGTH, WIND_PEAK_ACCEL,
} from "../constants";
import {
  bridgeForSegment, bridgeY, gustAt, windZoneForSegment,
  type Bridge, type BridgeState, type WindZone,
} from "../physics/crossings";
import {
  geothermalPhase, geothermalVentForSegment, propsForSegment, rockPosition,
  type FallingRock, type GeothermalVent, type PropState,
} from "../physics/trackProps";
import { ceilingAt, heightAt, slopeAt } from "../physics/terrain";
import type { RenderContext } from "../types";
import { hash, mixHex, TAU, withAlpha } from "../utils";

function worldSpace({ ctx, width, height, view }: RenderContext): number {
  ctx.save();
  ctx.translate(width / 2 - view.x * view.scale, height / 2 - view.y * view.scale);
  ctx.scale(view.scale, view.scale);
  return width / (2 * view.scale);
}

/** A lit gallery behind the road. Only the continuous bright lip is solid. */
export function drawCavern(rc: RenderContext): void {
  const { ctx, palette: p, view } = rc;
  const half = worldSpace(rc);
  const left = Math.floor(view.x - half - 3), right = Math.ceil(view.x + half + 3);
  const top = view.y - rc.height / (2 * view.scale) - 2;
  const lite = rc.quality?.tier === "lite";
  const edge = mixHex(p.rim, "#f9d7ae", 0.24);
  const rock = ctx.createLinearGradient(0, top, 0, view.y);
  rock.addColorStop(0, "#070915");
  rock.addColorStop(0.8, p.groundUpper);
  rock.addColorStop(1, p.groundTop);

  // Batch the timber supports and cross-bracing, including open stretches.
  ctx.beginPath();
  for (let i = Math.floor(left / 6); i <= Math.ceil(right / 6); i++) {
    const x = i * 6, y = heightAt(x);
    ctx.moveTo(x, y + 1); ctx.lineTo(x, y - 6);
    ctx.moveTo(x, y - 2); ctx.lineTo(x + 2.5, y - 5);
    ctx.moveTo(x, y - 4.5); ctx.lineTo(x + 6, heightAt(x + 6) - 4.5);
  }
  ctx.strokeStyle = "#16131fd9"; ctx.lineWidth = 0.23; ctx.stroke();
  ctx.strokeStyle = withAlpha(edge, 0.16); ctx.lineWidth = 0.045; ctx.stroke();

  const step = lite ? 0.4 : 0.2;
  let open = false;
  ctx.beginPath();
  for (let x = left; x <= right + step; x += step) {
    const y = ceilingAt(x);
    if (Number.isFinite(y)) {
      if (!open) ctx.moveTo(x, top);
      ctx.lineTo(x, y);
      open = true;
    } else if (open) {
      ctx.lineTo(x - step, top);
      open = false;
    }
  }
  if (open) ctx.lineTo(right, top);
  ctx.fillStyle = rock; ctx.fill();
  ctx.lineJoin = "round";
  ctx.strokeStyle = withAlpha(edge, 0.18); ctx.lineWidth = 0.24; ctx.stroke();
  ctx.strokeStyle = edge; ctx.lineWidth = 0.045; ctx.stroke();

  if (!lite) {
    ctx.beginPath();
    for (let i = left * 2; i <= right * 2; i++) {
      const x = i / 2, y = ceilingAt(x);
      if (!Number.isFinite(y)) continue;
      const length = 0.3 + hash(i) * 1.1;
      ctx.moveTo(x - 0.4, y - length); ctx.lineTo(x, y - 0.08);
      ctx.lineTo(x + 0.45, y - length - 0.4); ctx.closePath();
    }
    ctx.fillStyle = withAlpha(p.rimHalo, 0.22); ctx.fill();
  }
  for (let x = Math.ceil(left / 4) * 4; x <= right; x += 4) {
    const y = ceilingAt(x);
    if (!Number.isFinite(y)) continue;
    if (x % 8 === 0) {
      ctx.fillStyle = "#140f19"; ctx.fillRect(x - 0.03, y - 0.2, 0.06, 0.53);
      ctx.fillRect(x - 0.28, y + 0.28, 0.56, 0.11);
      ctx.fillStyle = "#fff5c9"; ctx.fillRect(x - 0.16, y + 0.39, 0.32, 0.09);
      const beam = ctx.createLinearGradient(x, y + 0.4, x, y + 4.4);
      beam.addColorStop(0, withAlpha(edge, 0.5)); beam.addColorStop(1, withAlpha(edge, 0));
      ctx.fillStyle = beam; ctx.beginPath();
      ctx.moveTo(x - 0.18, y + 0.4); ctx.lineTo(x - 1.9, y + 4.4);
      ctx.lineTo(x + 1.9, y + 4.4); ctx.lineTo(x + 0.18, y + 0.4); ctx.fill();
    } else {
      ctx.beginPath();
      for (let j = -1; j <= 1; j++) {
        const dx = x + j * 0.16;
        ctx.moveTo(dx - 0.1, y - 0.21); ctx.lineTo(dx + j * 0.12, y + (j ? 0.22 : 0.46));
        ctx.lineTo(dx + 0.1, y - 0.16); ctx.closePath();
      }
      ctx.fillStyle = mixHex(p.rim, "#73dbff", 0.55); ctx.fill();
    }
  }
  ctx.restore();
}

/** Signed gust sets the vane even when decorative motion is disabled. */
function drawWind(rc: RenderContext, zone: WindZone, time: number, motion: boolean, half: number): void {
  const { ctx, view } = rc;
  const gust = gustAt(zone, time);
  const force = Math.min(1, Math.abs(gust) / WIND_PEAK_ACCEL);
  const direction = Math.sign(gust) || zone.direction;
  if (Math.abs(zone.sockX - view.x) < half) {
    ctx.save();
    ctx.translate(zone.sockX, heightAt(zone.sockX));
    ctx.fillStyle = "#202635"; ctx.fillRect(-0.08, -3.04, 0.16, 3.2);
    ctx.fillStyle = "#ffe8bb"; ctx.fillRect(-0.035, -3.02, 0.04, 3);
    ctx.fillStyle = "#ef472f"; ctx.fillRect(-0.12, -3.16, 0.24, 0.18);
    ctx.translate(0, -2.7); ctx.scale(direction, 1);
    const wave = motion ? 0.08 * Math.sin(time * 10 + zone.phase) : 0;
    const length = 1.1 + force * 1.3;
    const drop = (u: number) => (1 - force) * u * u * 1.1 + wave * u * Math.sin(5 * u);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0.32, -0.35); ctx.lineTo(0.32, 0.35); ctx.closePath();
    ctx.lineWidth = 0.034; ctx.strokeStyle = "#452d37"; ctx.stroke();
    for (let i = 0; i < 5; i++) {
      const a = i / 5, b = a + 0.2;
      const ha = 0.35 - 0.18 * a, hb = 0.35 - 0.18 * b;
      ctx.beginPath();
      ctx.moveTo(0.32 + length * a, drop(a) - ha); ctx.lineTo(0.32 + length * b, drop(b) - hb);
      ctx.lineTo(0.32 + length * b, drop(b) + hb); ctx.lineTo(0.32 + length * a, drop(a) + ha);
      ctx.closePath(); ctx.fillStyle = i % 2 ? "#fff3d8" : "#ff382b"; ctx.fill();
      ctx.strokeStyle = "#601c2977"; ctx.stroke();
    }
    ctx.restore();
  }
  if (zone.start > view.x + half || zone.end < view.x - half) return;
  const count = rc.quality?.tier === "lite" ? 7 : rc.quality?.tier === "balanced" ? 14 : 25;
  // Keep advection monotonic even as the gust weakens late in a long run.
  const travel = motion ? time * (0.48 + zone.strength / WIND_PEAK_ACCEL * 0.45) : 0;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const seed = zone.index * 37 + i;
    const phase = (hash(seed) + travel) % 1;
    const x = zone.start + (direction > 0 ? phase : 1 - phase) * (zone.end - zone.start);
    if (Math.abs(x - view.x) > half) continue;
    const y = heightAt(x) - 0.8 - hash(seed + 91) * 7;
    const dx = direction * (0.48 + 2.7 * force) * (0.45 + hash(seed + 51));
    ctx.moveTo(x, y); ctx.lineTo(x + dx, y - 0.13 * Math.abs(dx));
  }
  ctx.lineWidth = 0.046; ctx.strokeStyle = withAlpha("#e0faff", 0.24 + force * 0.49); ctx.stroke();
}

/** Deck, hangers and warning stripe all sample the solver's deflected beam. */
function drawBridge(rc: RenderContext, bridge: Bridge, state: BridgeState): void {
  const { ctx } = rc;
  const { start, end, index } = bridge;
  const active = state.active === index;
  const broken = state.broken.has(index);
  const sag = active ? state.sag : 0;
  const warning = active && state.overload > 0;
  const lite = rc.quality?.tier === "lite";
  const spans = Math.ceil((end - start) / (lite ? 1.6 : 0.78));
  const step = (end - start) / spans;
  const leftY = bridgeY(bridge, start), rightY = bridgeY(bridge, end);
  const cable = (u: number) => leftY + (rightY - leftY) * u - 3.3 + 2.38 * 4 * u * (1 - u);
  ctx.beginPath();
  for (const x of [start, end]) {
    const y = bridgeY(bridge, x);
    ctx.moveTo(x, heightAt(x) + 0.2); ctx.lineTo(x, y - 3.58);
  }
  ctx.strokeStyle = "#382b2b"; ctx.lineWidth = 0.31; ctx.stroke();
  ctx.strokeStyle = "#bb8656"; ctx.lineWidth = 0.17; ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(start, cable(0));
  for (let i = 1; i <= spans; i++) ctx.lineTo(start + step * i, cable(i / spans));
  for (let i = 1; i < spans; i += lite ? 2 : 3) {
    const x = start + step * i;
    const y = cable(i / spans);
    ctx.moveTo(x, y); ctx.lineTo(x, broken ? y + 0.3 + hash(i) * 0.7 : bridgeY(bridge, x, sag) + 0.12);
  }
  ctx.strokeStyle = "#253239"; ctx.lineWidth = 0.075; ctx.stroke();
  if (broken) return;
  ctx.beginPath();
  for (let i = 0; i < spans; i++) {
    const x = start + i * step, next = x + step - 0.036;
    const y = bridgeY(bridge, x, sag), other = bridgeY(bridge, next, sag);
    ctx.moveTo(x, y); ctx.lineTo(next, other); ctx.lineTo(next, other + 0.25);
    ctx.lineTo(x, y + 0.25); ctx.closePath();
  }
  ctx.fillStyle = warning ? "#ce5327" : "#bb7942"; ctx.fill();
  ctx.strokeStyle = "#41291e"; ctx.lineWidth = 0.05; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(start, leftY);
  for (let i = 1; i <= spans; i++) {
    const x = start + i * step;
    ctx.lineTo(x, bridgeY(bridge, x, sag));
  }
  ctx.lineWidth = warning ? 0.09 + state.overload * 0.08 : 0.065;
  ctx.strokeStyle = warning ? "#ff4926" : "#ffdc93"; ctx.stroke();
}

/** The ground trace spans the exact lift zone. Only cosmetic motion can be suppressed. */
function drawGeothermal(rc: RenderContext, vent: GeothermalVent, runTime: number, motion: boolean): void {
  const { ctx } = rc;
  const lite = rc.quality?.tier === "lite";
  const phase = geothermalPhase(vent, runTime);
  const active = phase === "eruption";
  const centerY = heightAt(vent.x);
  const left = vent.x - vent.width / 2;
  const count = lite ? 10 : 20;
  ctx.beginPath();
  for (let i = 0; i <= count; i++) {
    const x = left + vent.width * (i / count), y = heightAt(x);
    if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = "#461a25"; ctx.lineWidth = 0.36; ctx.stroke();
  ctx.strokeStyle = active ? "#fff69b" : phase === "warning" ? "#ff9e3d" : "#d54b27";
  ctx.lineWidth = active ? 0.24 : 0.12; ctx.stroke();
  if (phase === "idle") return;

  const height = active ? 8.5 : 2.6;
  const plume = ctx.createLinearGradient(0, centerY, 0, centerY - height);
  plume.addColorStop(0, active ? "#ff6116df" : "#ffac677d");
  plume.addColorStop(0.44, active ? "#ffc84388" : "#ffe2cf66");
  plume.addColorStop(1, "#fff7d100");
  ctx.fillStyle = plume;
  ctx.lineTo(left + vent.width * 1.12, centerY - height);
  ctx.lineTo(left - vent.width * 0.12, centerY - height); ctx.closePath(); ctx.fill();

  const jets = lite ? 4 : rc.quality?.tier === "balanced" ? 9 : 15;
  ctx.beginPath();
  for (let i = 0; i < jets; i++) {
    const x = left + vent.width * ((i + 0.5) / jets);
    const t = (hash(i + vent.x) + (motion ? runTime * (active ? 1.2 : 0.6) : 0)) % 1;
    const y = heightAt(x) - 0.2 - t * height * 0.72;
    if (active) {
      ctx.moveTo(x, y); ctx.lineTo(x + (x - vent.x) * 0.045, y - 1.15 - hash(i) * 0.7);
    } else {
      const r = 0.18 + t * 0.32;
      ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
    }
  }
  if (active) { ctx.lineWidth = 0.085; ctx.strokeStyle = "#fffbd2cd"; ctx.stroke(); }
  else { ctx.fillStyle = "#fff5df80"; ctx.fill(); }
}

function drawRock(rc: RenderContext, rock: FallingRock, runTime: number, motion: boolean): void {
  const { ctx } = rc;
  const { target } = rock;
  const progress = (runTime - rock.startTime) / ROCK_FALL_TIME;
  if (progress < 0 || progress > 1) return;
  const lite = rc.quality?.tier === "lite";
  const { x, y } = rockPosition(rock, runTime);
  ctx.save(); ctx.translate(target.x, heightAt(target.x)); ctx.rotate(Math.atan(slopeAt(target.x)));
  ctx.beginPath(); ctx.ellipse(0, -0.08, 1.38, 0.31, 0, 0, TAU);
  ctx.fillStyle = "#ff392865"; ctx.fill();
  ctx.strokeStyle = "#541526"; ctx.lineWidth = 0.21; ctx.stroke();
  ctx.strokeStyle = "#ff4b39"; ctx.lineWidth = 0.13; ctx.stroke();
  if (!lite) {
    ctx.beginPath(); ctx.ellipse(0, -0.08, 1.38, 0.31, 0, -Math.PI / 2, TAU * progress - Math.PI / 2);
    ctx.strokeStyle = "#fff29c"; ctx.lineWidth = 0.065; ctx.stroke();
  }
  ctx.restore();
  ctx.save(); ctx.translate(x, y);
  if (!lite) {
    ctx.beginPath(); ctx.moveTo(-0.5, -0.25); ctx.lineTo(0.55, -2.8); ctx.lineTo(0.57, 0.12);
    ctx.fillStyle = "#ff703f66"; ctx.fill();
  }
  if (motion) ctx.rotate(progress * TAU * 1.4);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = i * TAU / 8, r = ROCK_RADIUS * (0.9 + 0.14 * hash(i + target.id));
    ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
  }
  ctx.closePath(); ctx.fillStyle = "#392535"; ctx.fill();
  ctx.strokeStyle = "#ff964e"; ctx.lineWidth = 0.08; ctx.stroke();
  if (!lite) {
    ctx.beginPath(); ctx.moveTo(-0.25, -0.6); ctx.lineTo(0.12, -0.12); ctx.lineTo(-0.24, 0.04); ctx.lineTo(0.25, 0.6);
    ctx.strokeStyle = "#ff673a"; ctx.lineWidth = 0.085; ctx.stroke();
  }
  ctx.restore();
}

function drawCrystal(ctx: CanvasRenderingContext2D, time: number, lite: boolean): void {
  if (!lite) {
    const halo = ctx.createRadialGradient(0, -1, 0, 0, -1, 1.62);
    halo.addColorStop(0, "#7aeaff96"); halo.addColorStop(1, "#72bcff00");
    ctx.fillStyle = halo; ctx.fillRect(-1.65, -2.65, 3.3, 3.3);
  }
  ctx.beginPath();
  for (let i = -1; i <= 1; i++) {
    const x = i * 0.38, top = i ? -1.18 : -2.24;
    ctx.moveTo(x, 0); ctx.lineTo(x - 0.23, top + 0.52); ctx.lineTo(x + 0.18 * i, top);
    ctx.lineTo(x + 0.23, top + 0.52); ctx.closePath();
  }
  ctx.fillStyle = "#6199ef"; ctx.fill();
  ctx.strokeStyle = "#c4ffff"; ctx.lineWidth = 0.056; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -2.2); ctx.lineTo(-0.21, -1.72); ctx.lineTo(0, -0.03); ctx.closePath();
  ctx.fillStyle = "#98ffff"; ctx.fill();
  if (!lite) {
    ctx.beginPath(); ctx.ellipse(0, -1.08 + Math.sin(time * 3) * 0.24, 0.86, 0.24, -0.12, 0, TAU);
    ctx.strokeStyle = "#95ffff"; ctx.lineWidth = 0.048; ctx.stroke();
  }
}

/** Visible segments share the same immutable layout and spent IDs as the solver. */
export function drawTrackProps(rc: RenderContext, state: PropState, runTime: number, reducedMotion = false): void {
  const { ctx, view } = rc;
  const time = reducedMotion ? 0 : runTime;
  const half = worldSpace(rc) + 3;
  const first = Math.max(0, Math.floor((view.x - half - START_X) / TERRAIN_SEGMENT_LENGTH));
  const last = Math.floor((view.x + half - START_X) / TERRAIN_SEGMENT_LENGTH);
  const lite = rc.quality?.tier === "lite";
  if (rc.stage.id === "fjord") {
    // A windsock can be in the preceding segment, 40 m before its zone.
    for (let i = first; i <= last + 1; i++) {
      const zone = windZoneForSegment(i);
      if (zone) drawWind(rc, zone, runTime, !reducedMotion, half);
    }
  }
  for (let i = first; i <= last; i++) {
    const bridge = bridgeForSegment(i);
    if (bridge) drawBridge(rc, bridge, state.bridges);
    if (rc.stage.id === "volcano") {
      const vent = geothermalVentForSegment(i);
      if (vent && Math.abs(vent.x - view.x) < half + vent.width / 2) drawGeothermal(rc, vent, runTime, !reducedMotion);
    }
    for (const prop of propsForSegment(i)) {
      if (state.spent.has(prop.id) || Math.abs(prop.x - view.x) > half) continue;
      if (prop.kind === "rock") {
        const rock = state.rocks.get(prop.id);
        if (rock) drawRock(rc, rock, runTime, !reducedMotion);
        continue;
      }
      ctx.save();
      ctx.translate(prop.x, prop.y);
      if (prop.kind === "crystal") {
        drawCrystal(ctx, time, lite);
      } else if (prop.kind === "gate") {
        const r = GATE_RADIUS;
        ctx.strokeStyle = "#124844"; ctx.lineWidth = 0.11;
        ctx.beginPath();
        for (const dx of [-r, r]) {
          ctx.moveTo(dx, 0); ctx.lineTo(dx, heightAt(prop.x + dx) - prop.y);
        }
        ctx.stroke();
        ctx.strokeStyle = "#73ffed"; ctx.lineWidth = 0.035; ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
        if (!lite) {
          ctx.fillStyle = "#46ffed24"; ctx.fill();
          ctx.strokeStyle = "#66ffdf4a"; ctx.lineWidth = 0.38; ctx.stroke();
        }
        ctx.strokeStyle = "#114047"; ctx.lineWidth = 0.19; ctx.stroke();
        ctx.strokeStyle = "#7dffed"; ctx.lineWidth = 0.12; ctx.stroke();
        ctx.rotate(time * 2);
        ctx.setLineDash([r * TAU / 12, r * TAU / 12]);
        ctx.beginPath(); ctx.arc(0, 0, r + 0.16, 0, TAU);
        ctx.strokeStyle = "#ffeab3"; ctx.lineWidth = 0.055; ctx.stroke();
      } else if (prop.kind === "pad") {
        const angle = Math.atan(slopeAt(prop.x));
        ctx.rotate(angle);
        const width = PAD_LENGTH / Math.cos(angle);
        ctx.fillStyle = "#173a44"; ctx.fillRect(-width / 2, -0.22, width, 0.34);
        ctx.fillStyle = "#ffbd4e"; ctx.fillRect(-width / 2, -0.25, width, 0.055);
        ctx.beginPath();
        for (let j = 0; j < 5; j++) {
          const x = ((j + time * 3) % 5 / 5 - 0.5) * (width - 0.4);
          ctx.moveTo(x - 0.14, -0.23); ctx.lineTo(x + 0.05, -0.06); ctx.lineTo(x - 0.14, 0.1);
        }
        ctx.lineWidth = 0.09; ctx.strokeStyle = "#83fff0"; ctx.stroke();
      } else {
        const h = BARRIER_HEIGHT;
        if (prop.material === "ice") {
          ctx.beginPath();
          for (let j = -1; j <= 1; j++) {
            const x = j * 0.24;
            ctx.moveTo(x - 0.2, 0); ctx.lineTo(x + j * 0.12, j ? -h * 0.68 : -h);
            ctx.lineTo(x + 0.2, 0); ctx.closePath();
          }
          ctx.fillStyle = "#52b6da"; ctx.fill();
          ctx.strokeStyle = "#dcffff"; ctx.lineWidth = 0.065; ctx.stroke();
        } else {
          ctx.fillStyle = "#462425"; ctx.fillRect(-0.15, -h, 0.3, h);
          ctx.fillStyle = prop.material === "post" ? "#f26638" : "#b56938";
          ctx.fillRect(-0.1, -h, 0.2, h);
          for (const y of [-h + 0.06, -h + 0.51]) {
            const w = prop.material === "post" ? 0.36 : 1.04;
            ctx.fillStyle = "#502620"; ctx.fillRect(-w / 2, y, w, 0.28);
            ctx.fillStyle = "#f69a45"; ctx.fillRect(-w / 2, y, w, 0.2);
            ctx.fillStyle = "#fff0b7"; ctx.fillRect(-w / 2, y, w, 0.065);
          }
        }
      }
      ctx.restore();
    }
  }
  ctx.restore();
}
