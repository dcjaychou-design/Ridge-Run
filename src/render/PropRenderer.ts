import { BARRIER_HEIGHT, GATE_RADIUS, PAD_LENGTH, START_X, TERRAIN_SEGMENT_LENGTH } from "../constants";
import { propsForSegment, type PropState } from "../physics/trackProps";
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

/** Visible segments share the same immutable layout and spent IDs as the solver. */
export function drawTrackProps(rc: RenderContext, state: PropState, time: number): void {
  const { ctx, view } = rc;
  const half = worldSpace(rc) + 3;
  const first = Math.max(0, Math.floor((view.x - half - START_X) / TERRAIN_SEGMENT_LENGTH));
  const last = Math.floor((view.x + half - START_X) / TERRAIN_SEGMENT_LENGTH);
  const lite = rc.quality?.tier === "lite";
  for (let i = first; i <= last; i++) {
    for (const prop of propsForSegment(i)) {
      if (state.spent.has(prop.id) || Math.abs(prop.x - view.x) > half) continue;
      ctx.save();
      ctx.translate(prop.x, prop.y);
      if (prop.kind === "gate") {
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
