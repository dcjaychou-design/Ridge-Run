import { STAGE_LENGTH, START_X } from "../constants";
import { stageInfoAt, visiblePatches, visibleVents } from "../physics/biomes";
import { heightAt, slopeAt } from "../physics/terrain";
import type { RenderContext, SurfacePatch, UpdraftVent } from "../types";
import { clamp, hash, mixHex, TAU, withAlpha } from "../utils";
import { pine, stone } from "./scenery";
import { StrataCache } from "./StrataCache";

// Beyond the hard return limit the procedural backstop used to fill the sky.
// Show its reachable face, then cap the unreachable scenery as a launch deck.
const BACKSTOP = START_X - 5.15;
function roadY(x: number): number { return heightAt(Math.max(BACKSTOP, x)); }

const ICE_LAYERS = ["rgba(177,235,233,.28)", "rgba(177,235,233,.16)",
  "rgba(177,235,233,.1)", "rgba(177,235,233,.05)", "rgba(177,235,233,.015)"];
const MUD_LAYERS = ["rgba(84,51,39,.7)", "rgba(84,51,39,.5)",
  "rgba(84,51,39,.27)", "rgba(84,51,39,.12)", "rgba(84,51,39,.025)"];

interface ScreenPoint {
  x: number;
  y: number;
  wx: number;
  wy: number;
}

/** Playable ridge, biome-tinted cut faces, ice/mud bands, vents and gates. */
export class TerrainRenderer {
  private patchX: number[] = [];
  private patchY: number[] = [];
  private surfaceBuffer: ScreenPoint[] = [];
  private groundGradKey = "";
  private groundGrad: CanvasGradient | null = null;
  private grain: CanvasPattern | null = null;
  private strata = new StrataCache();

  draw(rc: RenderContext): void {
    const { ctx, width: W, height: H, view, palette: p } = rc;
    const pts = this.surfacePoints(rc, 5);
    if (!pts.length) return;
    this.drawWayside(rc);
    this.drawCourseFurniture(rc);
    const land = new Path2D();
    land.moveTo(pts[0]!.x, H + 40);
    for (const point of pts) land.lineTo(point.x, point.y);
    land.lineTo(pts[pts.length - 1]!.x, H + 40);
    land.closePath();
    const gradKey = `${ctx.getTransform().a}|${H}|${p.groundTop}|${p.groundUpper}|${p.groundMid}|${p.groundBottom}`;
    if (!this.groundGrad || this.groundGradKey !== gradKey) {
      const g = ctx.createLinearGradient(0, H * 0.42, 0, H + 20);
      g.addColorStop(0, p.groundTop); g.addColorStop(0.3, p.groundUpper);
      g.addColorStop(0.72, p.groundMid); g.addColorStop(1, p.groundBottom);
      this.groundGrad = g; this.groundGradKey = gradKey;
    }
    ctx.fillStyle = this.groundGrad; ctx.fill(land);
    ctx.save(); ctx.clip(land);

    // Rock strata bend with the terrain but break independently of it.
    const strata = this.strata.get(pts[0]!.wx, pts[pts.length - 1]!.wx);
    ctx.save();
    ctx.translate(W * 0.5 - view.x * view.scale, H * 0.5 - view.y * view.scale);
    ctx.scale(view.scale, view.scale);
    const strataLight = withAlpha(p.strataColor, 0.085);
    const strataDark = withAlpha(p.groundBottom, 0.17);
    for (let layer = 0; layer < 9; layer++) {
      ctx.strokeStyle = layer % 3 === 0 ? strataLight : strataDark;
      ctx.lineWidth = layer % 3 === 0 ? 0.07 : 0.12;
      for (const tile of strata) ctx.stroke(tile[layer]!);
    }
    ctx.restore();
    // Embedded, bevelled rock fragments with stable world coordinates.
    const q = rc.quality;
    const rockStep = q?.rockStep ?? 1;
    const rockShadows = q?.rockShadows ?? true;
    const first = Math.floor(view.x - W / view.scale / 2) - 2;
    const end = Math.ceil(view.x + W / view.scale / 2) + 2;
    const rockDark = mixHex(p.rockColor, p.groundBottom, 0.3);
    const rockLight = mixHex(p.rockColor, p.strataColor, 0.18);
    const shadowCoords: number[] = [];
    for (let i = first; i <= end; i += rockStep) {
      for (let j = 0; j < 5; j++) {
        const qh = hash(i * 7.9 + j * 31);
        if (qh < 0.35) continue;
        const wx = i + qh;
        const x = this.toScreenX(rc, wx);
        const y = this.toScreenY(rc, roadY(wx)) + (0.5 + j * 1.6 + qh) * view.scale;
        if (y > H + 30) continue;
        const r = view.scale * (0.055 + qh * 0.16);
        stone(ctx, x, y, r, rockDark, rockLight, i + j * 91);
        if (rockShadows) shadowCoords.push(x, y + 1, x - r * 0.4, y + r * 2.8);
      }
    }
    if (shadowCoords.length > 0) {
      ctx.strokeStyle = withAlpha(p.groundBottom, 0.25);
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      for (let k = 0; k < shadowCoords.length; k += 4) {
        ctx.moveTo(shadowCoords[k]!, shadowCoords[k + 1]!);
        ctx.lineTo(shadowCoords[k + 2]!, shadowCoords[k + 3]!);
      }
      ctx.stroke();
    }
    if (q?.groundGrain ?? true) {
      if (!this.grain) this.grain = this.makeGrain(ctx);
      if (this.grain) {
        const matrix = new DOMMatrix().translate(W * 0.5 - view.x * view.scale, H * 0.5 - view.y * view.scale);
        this.grain.setTransform(matrix);
        ctx.fillStyle = this.grain; ctx.globalAlpha = 0.44;
        ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
      }
    }
    ctx.restore();

    // A soil shoulder and moss/snow lip read as a physical road thickness.
    const trace = (offset: number): void => {
      ctx.beginPath();
      pts.forEach((pt, i) => i === 0 ? ctx.moveTo(pt.x, pt.y + offset) : ctx.lineTo(pt.x, pt.y + offset));
    };
    ctx.save(); ctx.clip(land); ctx.lineJoin = "round";
    trace(view.scale * 0.17);
    ctx.strokeStyle = mixHex(p.groundTop, p.strataColor, 0.35);
    ctx.lineWidth = view.scale * 0.38; ctx.stroke();
    trace(view.scale * 0.37);
    ctx.strokeStyle = withAlpha(p.groundBottom, 0.52); ctx.lineWidth = view.scale * 0.07; ctx.stroke();
    trace(0); ctx.strokeStyle = p.rim; ctx.lineWidth = view.scale * 0.16; ctx.stroke();
    // The shoulder catches light according to the real surface normal.
    // Batch similar normals so this costs three strokes for the whole ridge.
    for (let band = 0; band < 3; band++) {
      ctx.beginPath();
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!, b = pts[i]!;
        const dx = b.x - a.x, dy = b.y - a.y;
        const light = (dx * 0.83 + dy * 0.55) / Math.hypot(dx, dy);
        const group = light < 0.55 ? 0 : light < 0.85 ? 1 : 2;
        if (group !== band) continue;
        ctx.moveTo(a.x, a.y + view.scale * 0.06);
        ctx.lineTo(b.x, b.y + view.scale * 0.06);
      }
      ctx.strokeStyle = band === 0 ? withAlpha(p.groundBottom, 0.28) :
        withAlpha(mixHex(p.rim, p.sunCore, 0.25), band === 1 ? 0.12 : 0.4);
      ctx.lineWidth = view.scale * 0.13; ctx.stroke();
    }
    trace(0); ctx.strokeStyle = withAlpha(p.rimSoft, 0.57); ctx.lineWidth = 1.35; ctx.stroke();
    // Broken gravel and splintered edges give the driving surface a sense of speed.
    // Batch into two passes (rim flecks + gravel chips) instead of hundreds of per-chip fills.
    if (q?.gravelEnabled ?? true) {
      const gravel = mixHex(p.groundUpper, p.groundTop, 0.35);
      const stride = q?.tier === "balanced" ? 2 : 1;
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let i = first * 6; i < end * 6; i += stride) {
          const isRim = (i & 3) === 1;
          if ((pass === 0) !== isRim) continue;
          const qh = hash(i + 4.9), wx = (i + qh) / 6;
          const px = this.toScreenX(rc, wx), py = this.toScreenY(rc, roadY(wx));
          const span = view.scale * (0.06 + qh * 0.18);
          const depth = py + view.scale * (0.11 + 0.28 * hash(i * 4.3));
          const dy = (roadY(wx + 0.12) - roadY(wx)) * view.scale;
          ctx.moveTo(px, depth);
          ctx.lineTo(px + span, depth + dy);
          ctx.lineTo(px + span * 0.54, depth + span * 0.18 + dy / 2);
          ctx.closePath();
          if (pass === 1 && qh >= 0.63) {
            ctx.moveTo(px - span * 1.7, py + view.scale * 0.33);
            ctx.lineTo(px + span, py + view.scale * 0.34 + dy);
            ctx.lineTo(px - span * 0.13, py + view.scale * (0.37 + hash(i * 1.4) * 0.16));
            ctx.closePath();
          }
        }
        ctx.fillStyle = pass === 0 ? p.rim : gravel;
        ctx.globalAlpha = pass === 0 ? 0.54 : 0.46;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    this.drawHazards(rc);
    this.drawGrass(rc);
    this.drawSurfaceDetail(rc);
  }

  private makeGrain(ctx: CanvasRenderingContext2D): CanvasPattern | null {
    const c = document.createElement("canvas"); c.width = c.height = 192;
    const k = c.getContext("2d")!;
    const image = k.createImageData(192, 192);
    for (let i = 0; i < image.data.length; i += 4) {
      const q = hash(i * 0.17), light = q > 0.5;
      image.data[i] = light ? 223 : 8;
      image.data[i + 1] = light ? 215 : 19;
      image.data[i + 2] = light ? 177 : 17;
      image.data[i + 3] = Math.abs(q - 0.5) * 70;
    }
    k.putImageData(image, 0, 0);
    return ctx.createPattern(c, "repeat");
  }

  private drawWayside(rc: RenderContext): void {
    const { ctx, width: W, view, palette: p } = rc;
    if (rc.showcase) {
      this.drawClosePines(rc);
      return;
    }
    const left = Math.floor((view.x - W / view.scale / 2 - 8) / 6);
    const right = Math.ceil((view.x + W / view.scale / 2 + 8) / 6);
    const treeFade = clamp(p.treeAlpha / 0.25, 0, 1);
    ctx.save();
    for (let i = left; i <= right; i++) {
      const q = hash(i * 9.31), wx = i * 6 + q * 3;
      if (wx > START_X - 6 && wx < START_X + 13) continue;
      const x = this.toScreenX(rc, wx), y = this.toScreenY(rc, roadY(wx)) + 4;
      if (treeFade > 0.02 && q > 0.33) {
        const h = (1.6 + q * 2.9) * view.scale;
        ctx.globalAlpha = treeFade;
        pine(ctx, x, y, h, mixHex(p.treeColor, p.nearTop, 0.3),
          mixHex(p.treeColor, p.rim, 0.1), i * 31, p.snowCap);
      } else if (q < 0.3) {
        ctx.globalAlpha = 1;
        stone(ctx, x, y, (0.25 + q) * view.scale, p.rockColor,
          mixHex(p.rockColor, p.crestColor, 0.25), i * 17);
      }
    }
    ctx.restore();
  }

  private drawClosePines(rc: RenderContext): void {
    const { ctx, width: w, height: h, view, palette: p } = rc;
    const strength = clamp(p.treeAlpha / 0.24, 0, 1);
    if (strength < 0.01) return;
    ctx.save(); ctx.globalAlpha = strength;
    for (const [u, size] of [[0.03,0.55],[0.095,0.38],[0.13,0.24],[0.431,0.146],[0.466,0.234],[0.5,0.135],[0.96,0.171],[0.986,0.29],[1.024,0.41]] as const) {
      if (w < h * 0.94 && u > 0.15 && u < 0.9) continue;
      const x = u * w;
      const wx = view.x + (x - w / 2) / view.scale;
      const y = this.toScreenY(rc, roadY(wx)) + h * 0.028;
      pine(ctx, x, y, Math.min(w * 0.58, h * size), p.treeColor,
        mixHex(p.treeColor, p.crestColor, 0.083), u * 199, p.snowCap);
    }
    ctx.restore();
  }

  private drawCourseFurniture(rc: RenderContext): void {
    const { ctx, width: w, view, palette: p, time } = rc;
    const s = view.scale;
    const left = view.x - w / 2 / s, right = view.x + w / 2 / s;
    const line = (color: string, width: number, x: number, y: number, dx: number, dy: number) => {
      ctx.strokeStyle = color; ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+dx,y+dy); ctx.stroke();
    };
    ctx.save();
    if (!rc.showcase && left < START_X + 4) {
      const y = this.toScreenY(rc, roadY(BACKSTOP));
      const end = this.toScreenX(rc, BACKSTOP);
      // Stanchions, a double rail and steel hazard chevrons above the apron.
      for (let i = 0; i < 13; i++) {
        const x = end - i * s * 2.5;
        if (x < -s) break;
        ctx.fillStyle = "#13283a"; ctx.fillRect(x-s*0.08, y-s*1.15, s*0.16, s*1.2);
        ctx.fillStyle = p.rim; ctx.fillRect(x-s*0.08, y-s*1.15, s*0.16, s*0.24);
      }
      for (const offset of [0.35, 0.89]) {
        line("#192737",s*0.14,0,y-offset*s,end,0);
        line(p.rimSoft,s*0.036,0,y-(offset+0.06)*s,end,0);
      }
      const x = this.toScreenX(rc, START_X - 4.23);
      ctx.fillStyle = "#0d1c2d";ctx.fillRect(x,y-s*1.52,s*0.12,s*3.93);
      ctx.fillRect(x-s*1.2,y-s*1.48,s*2.5,s*1.24);
      for (let j=0;j<3;j++) {
        const bx=x+s*(-0.96+j*0.7), by=y-s*1.32;
        line("#ffb450",s*0.2,bx,by,s*0.44,s*0.46);
        line("#ffb450",s*0.2,bx+s*0.44,by+s*0.46,-s*0.44,s*0.46);
      }
    }
    // Roadside rally tape and reflective posts are fixed to the ridge, not
    // to the camera. Each strip sags between surveyed anchor positions.
    const period = 34;
    for (let i = Math.floor((left - 21) / period); i <= Math.floor(right / period); i++) {
      const start = i * period + 11;
      if (rc.showcase || start < START_X || start > right + 2 || start + 10 < left) continue;
      for (let j = 0; j <= 4; j++) {
        const wx = start + j * 2.22;
        const x = this.toScreenX(rc, wx), y = this.toScreenY(rc, roadY(wx));
        const top = y-s*0.97;
        line("#142639", s*0.09, x,y+1,0,-s*1.06);
        line(p.rimSoft,s*0.074,x,top-s*0.08,0,s*0.19);
        if (j === 4) break;
        const nextY = this.toScreenY(rc, roadY(wx+2.22)) - s*0.97;
        const sag = (0.12 + 0.027 * Math.sin(time * 5.2 + j)) * s;
        ctx.lineWidth = s*0.09;
        for (let k = 0; k < 2; k++) {
          if (k) ctx.setLineDash([s*0.35,s*0.35]);
          ctx.strokeStyle = k ? "#e8461e" : "#fff3d1";
          ctx.beginPath();ctx.moveTo(x,top);
          ctx.quadraticCurveTo(x+s*1.1,(top+nextY)/2+sag,x+s*2.22,nextY);ctx.stroke();
        }
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  private drawGrass(rc: RenderContext): void {
    const { ctx, width: W, view, palette: p, time } = rc;
    const spacing = rc.showcase ? 0.063 : (rc.quality?.grassSpacing ?? 0.28);
    const first = Math.floor((view.x - W / view.scale / 2 - 1) / spacing);
    const end = Math.ceil((view.x + W / view.scale / 2 + 1) / spacing);
    const pebbleWeight = p.detailMix.snow + p.detailMix.rock;
    const grassWeight = p.detailMix.pine + p.detailMix.aurora;
    const blossomWeight = p.detailMix.pine;
    ctx.save();
    if (pebbleWeight > 0.02) {
      ctx.globalAlpha = pebbleWeight;
      for (let i = first; i <= end; i++) {
        const q = hash(i * 4.7);
        if (q <= 0.8) continue;
        const wx = i * spacing;
        const x = this.toScreenX(rc, wx), y = this.toScreenY(rc, roadY(wx));
        stone(ctx, x, y + 2, view.scale * (0.04 + q * 0.07), p.rockColor, p.rimSoft, i);
      }
    }
    if (grassWeight > 0.02) {
      // Bucket grass blades into 2 tonal batches (shaded + rim-lit) so an entire
      // hillside costs 2 stroke calls instead of ~160 individual paths.
      const tones = [mixHex(p.groundTop, p.rim, 0.22), mixHex(p.groundTop, p.rim, 0.58)];
      ctx.globalAlpha = grassWeight;
      ctx.lineWidth = Math.max(0.65, view.scale * 0.017);
      for (let bucket = 0; bucket < 2; bucket++) {
        ctx.beginPath();
        for (let i = first; i <= end; i++) {
          const q = hash(i * 4.7);
          if ((q >= 0.5 ? 1 : 0) !== bucket) continue;
          const wx = i * spacing;
          const x = this.toScreenX(rc, wx), y = this.toScreenY(rc, roadY(wx));
          const h = view.scale * (0.025 + q * q * 0.19) * (rc.showcase ? 0.78 + 0.5 * Math.sin(i * 0.25) : 1);
          const sway = Math.sin(time * 1.7 + wx * 2) * h * 0.18;
          ctx.moveTo(x, y + 1);
          ctx.quadraticCurveTo(x - h * 0.3, y - h * 0.7, x + sway, y - h);
          ctx.moveTo(x + 2, y + 1);
          ctx.lineTo(x + h * 0.4 + sway, y - h * 0.6);
        }
        ctx.strokeStyle = tones[bucket]!;
        ctx.stroke();
      }
      if (blossomWeight > 0.02) {
        const r = Math.max(1, view.scale * 0.025);
        ctx.globalAlpha = blossomWeight;
        for (let tint = 0; tint < 2; tint++) {
          ctx.beginPath();
          for (let i = first; i <= end; i++) {
            const q = hash(i * 4.7);
            if (q <= 0.94 || ((i & 1) !== tint)) continue;
            const wx = i * spacing;
            const x = this.toScreenX(rc, wx), y = this.toScreenY(rc, roadY(wx));
            const h = view.scale * (0.025 + q * q * 0.19) * (rc.showcase ? 0.78 + 0.5 * Math.sin(i * 0.25) : 1);
            const sway = Math.sin(time * 1.7 + wx * 2) * h * 0.18;
            ctx.moveTo(x + sway + r, y - h);
            ctx.arc(x + sway, y - h, r, 0, TAU);
          }
          ctx.fillStyle = tint ? "#f2d99c" : "#d4c8cb";
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  drawMarkers(rc: RenderContext): void {
    this.marker(rc, START_X + 3.25, "START", true, "#ff5828");

    const { width: W, view } = rc;
    const leftWorld = view.x - W / view.scale / 2 - 20;
    const rightWorld = view.x + W / view.scale / 2 + 20;
    const first = Math.max(
      100,
      Math.ceil((leftWorld - START_X) / 100) * 100,
    );
    for (let m = first; m <= rightWorld - START_X; m += 100) {
      if (m % STAGE_LENGTH === 0) this.stageGate(rc, START_X + m, m);
      else this.marker(rc, START_X + m, String(m), false, stageInfoAt(m).accent);
    }
  }

  /** Warm updraft columns rising out of night-summit valleys. */
  drawVents(rc: RenderContext): void {
    const { width: W, view, palette: p, time } = rc;
    if (p.aurora < 0.15) return;
    const left = view.x - W / view.scale / 2 - 8;
    const right = view.x + W / view.scale / 2 + 8;
    for (const vent of visibleVents(left, right)) {
      this.drawVent(rc, vent, time);
    }
  }

  private drawVent(
    rc: RenderContext,
    vent: UpdraftVent,
    time: number,
  ): void {
    const { ctx, view } = rc;
    const s = view.scale;
    const baseY = heightAt(vent.x);
    const sx = this.toScreenX(rc, vent.x);
    const sy = this.toScreenY(rc, baseY);
    const height = 7.2;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const column = ctx.createLinearGradient(0, sy - height * s, 0, sy);
    column.addColorStop(0, "rgba(240,177,94,0)");
    column.addColorStop(0.45, "rgba(240,177,94,.05)");
    column.addColorStop(0.9, "rgba(159,232,218,.1)");
    column.addColorStop(1, "rgba(159,232,218,0)");
    ctx.fillStyle = column;
    ctx.beginPath();
    ctx.ellipse(
      sx,
      sy - height * s * 0.5,
      vent.width * 0.42 * s,
      height * s * 0.5,
      0,
      0,
      TAU,
    );
    ctx.fill();

    for (let i = 0; i < 12; i++) {
      const seed = vent.phase + i * 1.73;
      const cycle = (time * 0.32 + hash(seed) + i * 0.083) % 1;
      const x =
        sx +
        (hash(seed * 2.3) - 0.5) * vent.width * 0.8 * s +
        Math.sin(time * 1.7 + i) * 3;
      const y = sy - cycle * height * s;
      const alpha = Math.sin(cycle * Math.PI) * 0.4;
      ctx.strokeStyle = withAlpha(
        i % 3 === 0 ? "#9fe8da" : "#f0b15e",
        alpha,
      );
      ctx.lineWidth = Math.max(1, s * 0.028);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.sin(time * 2 + i) * 3, y - s * 0.55);
      ctx.stroke();
    }

    const groundGlow = ctx.createRadialGradient(sx, sy, 0, sx, sy, s * 2.4);
    groundGlow.addColorStop(0, "rgba(240,177,94,.16)");
    groundGlow.addColorStop(1, "rgba(240,177,94,0)");
    ctx.fillStyle = groundGlow;
    ctx.beginPath();
    ctx.ellipse(sx, sy, s * 2.4, s * 0.4, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  private surfacePoints(rc: RenderContext, stepPx: number): ScreenPoint[] {
    const { width: W, view } = rc;
    const pts = this.surfaceBuffer;
    let count = 0;
    for (let x = -20; x <= W + 20; x += stepPx) {
      const wx = view.x + (x - W * 0.5) / view.scale;
      const wy = roadY(wx);
      const point = pts[count] ?? { x: 0, y: 0, wx: 0, wy: 0 };
      point.x = x; point.y = this.toScreenY(rc, wy); point.wx = wx; point.wy = wy;
      pts[count++] = point;
    }
    pts.length = count;
    return pts;
  }

  /* ---------- ice / gravel / mud ---------- */
  private drawHazards(rc: RenderContext): void {
    const { width: W, view } = rc;
    const left = view.x - W / view.scale / 2 - 6;
    const right = view.x + W / view.scale / 2 + 6;
    for (const patch of visiblePatches(left, right)) {
      if (patch.kind === "ice") this.drawIcePatch(rc, patch);
      else if (patch.kind === "gravel") this.drawGravelPatch(rc, patch);
      else this.drawMudPatch(rc, patch);
    }
  }

  private fillPatchPoints(rc: RenderContext, patch: SurfacePatch): number {
    const patchX = this.patchX;
    const patchY = this.patchY;
    let count = 0;
    // Sample at the same visual density as the ridge. Long straight chords
    // used to cut through crests and leave ice floating above the road.
    const step = Math.min(0.35, 5 / rc.view.scale);
    for (let x = patch.start; x < patch.end; x += step) {
      patchX[count] = this.toScreenX(rc, x);
      patchY[count] = this.toScreenY(rc, heightAt(x));
      count++;
    }
    const endX = patch.end;
    patchX[count] = this.toScreenX(rc, endX);
    patchY[count] = this.toScreenY(rc, heightAt(endX));
    count++;
    return count;
  }

  private drawIcePatch(rc: RenderContext, patch: SurfacePatch): void {
    const { ctx, view } = rc;
    const count = this.fillPatchPoints(rc, patch);
    if (count < 2) return;
    const s = view.scale;
    const depth = Math.max(8, 0.8 * s);

    ctx.save();
    this.patchShape(ctx, count, depth);
    ctx.fillStyle = "rgba(126,206,220,.12)";
    ctx.fill();
    ctx.clip();

    // Translucent layers follow the slope instead of a screen-space gradient.
    for (let j = 0; j < 5; j++) {
      this.tracePatch(ctx, count, depth * (j + 0.5) / 5);
      ctx.strokeStyle = ICE_LAYERS[j]!;
      ctx.lineWidth = depth / 5 + 1;
      ctx.stroke();
    }

    // Fractures and submerged facets are anchored to world metres, so they
    // neither shimmer with camera movement nor multiply when the FOV changes.
    const first = Math.ceil(patch.start / 0.9);
    const end = Math.floor(patch.end / 0.9);
    for (let i = first; i <= end; i++) {
      const wx = i * 0.9, q = hash(i * 7.31);
      const x = this.toScreenX(rc, wx), y = this.toScreenY(rc, roadY(wx));
      if (x < -s || x > rc.width + s) continue;
      const d = depth * (0.28 + q * 0.52);
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan(slopeAt(wx)));
      ctx.fillStyle = withAlpha(q > 0.5 ? "#ddfbef" : "#376b80", 0.07 + q * 0.06);
      ctx.beginPath(); ctx.moveTo(-s * 0.22, 2); ctx.lineTo(s * 0.13, d * 0.42);
      ctx.lineTo(-s * 0.04, d); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(226,255,250,.42)"; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.moveTo(-s * 0.18, 2);
      ctx.lineTo(s * 0.08, d * 0.4); ctx.lineTo(-s * 0.06, d * 0.58);
      ctx.lineTo(s * 0.13, d); ctx.stroke();
      ctx.strokeStyle = "rgba(72,124,145,.32)";
      ctx.beginPath(); ctx.moveTo(s * 0.08, d * 0.4);
      ctx.lineTo(s * 0.26, d * 0.35); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    ctx.save();
    this.tracePatch(ctx, count, 0.7);
    ctx.strokeStyle = "rgba(197,251,244,.38)"; ctx.lineWidth = 3.5; ctx.stroke();
    ctx.strokeStyle = "#b2ebe2"; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();
  }

  private tracePatch(ctx: CanvasRenderingContext2D, count: number, offset: number): void {
    ctx.beginPath();
    ctx.moveTo(this.patchX[0]!, this.patchY[0]! + offset);
    for (let i = 1; i < count; i++) {
      ctx.lineTo(this.patchX[i]!, this.patchY[i]! + offset);
    }
  }

  private patchShape(ctx: CanvasRenderingContext2D, count: number, depth: number): void {
    this.tracePatch(ctx, count, 0);
    const start = this.patchX[0]!, end = this.patchX[count - 1]!;
    const feather = Math.min(depth * 0.9, (end - start) * 0.25);
    for (let i = count - 1; i >= 0; i--) {
      const x = this.patchX[i]!;
      const t = Math.max(0, Math.min(1, (x - start) / feather, (end - x) / feather));
      ctx.lineTo(x, this.patchY[i]! + depth * t * t * (3 - 2 * t));
    }
    ctx.closePath();
  }

  private drawGravelPatch(rc: RenderContext, patch: SurfacePatch): void {
    const { ctx, view } = rc;
    const n = this.fillPatchPoints(rc, patch);
    if (n < 2) return;
    const s = view.scale;
    ctx.save();
    this.patchShape(ctx, n, s * 0.5);
    ctx.fillStyle = "#4c2730";
    ctx.fill();
    ctx.clip();
    // The hot seam remains legible on lite. Batch the clinker facets into one
    // path on higher tiers, keyed to metres so they stay put during camera zoom.
    this.tracePatch(ctx, n, 0.08 * s);
    ctx.strokeStyle = "#ff9149";
    ctx.lineWidth = Math.max(2, 0.14 * s);
    ctx.stroke();
    if (rc.quality?.gravelEnabled ?? true) {
      ctx.beginPath();
      for (let i = Math.ceil(patch.start * 4); i < patch.end * 4; i++) {
        const h = hash(i * 12.35);
        const wx = (i + h) / 4;
        const x = this.toScreenX(rc, wx);
        if (x < -s || x > rc.width + s) continue;
        const y = this.toScreenY(rc, roadY(wx)) + s * (0.09 + h * 0.26);
        const r = s * (0.05 + h * 0.09);
        ctx.moveTo(x - r, y);
        ctx.lineTo(x, y - r * 0.75);
        ctx.lineTo(x + r, y + r * 0.44);
        ctx.closePath();
      }
      ctx.fillStyle = "#c25f42";
      ctx.fill();
    }
    ctx.restore();
  }

  private drawMudPatch(rc: RenderContext, patch: SurfacePatch): void {
    const { ctx, view } = rc;
    const count = this.fillPatchPoints(rc, patch);
    if (count < 2) return;
    const s = view.scale;
    const depth = Math.max(9, 0.9 * s);

    ctx.save();
    this.patchShape(ctx, count, depth);
    ctx.fillStyle = "rgba(48,30,23,.3)";
    ctx.fill();
    ctx.clip();

    for (let j = 0; j < 5; j++) {
      this.tracePatch(ctx, count, depth * (j + 0.5) / 5);
      ctx.strokeStyle = MUD_LAYERS[j]!;
      ctx.lineWidth = depth / 5 + 1; ctx.stroke();
    }

    const first = Math.ceil(patch.start / 0.7), end = Math.floor(patch.end / 0.7);
    for (let i = first; i <= end; i++) {
      const q = hash(i * 6.1), wx = i * 0.7;
      const x = this.toScreenX(rc, wx), y = this.toScreenY(rc, roadY(wx));
      if (x < -s || x > rc.width + s) continue;
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan(slopeAt(wx)));
      // Small reflective wet patches sit in the ruts, under the road edge.
      const w = s * (0.1 + q * 0.22), d = depth * (0.14 + q * 0.4);
      ctx.fillStyle = "rgba(20,29,30,.34)";
      ctx.beginPath(); ctx.ellipse(0, d, w, Math.max(1, w * 0.12), -0.06, 0, TAU); ctx.fill();
      ctx.strokeStyle = withAlpha(rc.palette.sunCore, 0.13 + q * 0.16);
      ctx.lineWidth = 0.85;
      ctx.beginPath(); ctx.moveTo(-w * 0.75, d - 0.8); ctx.lineTo(w * 0.4, d - 0.8); ctx.stroke();
      if (q > 0.55) {
        stone(ctx, s * 0.17, depth * 0.64, s * (0.025 + q * 0.035), "#362a24", "#957654", i);
      }
      ctx.restore();
    }
    ctx.restore();

    ctx.save();
    this.tracePatch(ctx, count, 1);
    ctx.strokeStyle = "rgba(81,46,29,.9)"; ctx.lineWidth = Math.max(3, s * 0.13); ctx.stroke();
    ctx.strokeStyle = "rgba(207,155,105,.6)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();
  }

  /* ---------- surface detail ---------- */
  private drawSurfaceDetail(rc: RenderContext): void {
    const { ctx, width: W, view, palette: p } = rc;
    const worldStart = Math.floor((view.x - W / view.scale / 2 - 4) / 2.6);
    const worldEnd = Math.ceil((view.x + W / view.scale / 2 + 4) / 2.6);
    const w = p.detailMix;
    ctx.save();
    for (let i = worldStart; i <= worldEnd; i++) {
      const r = hash(i * 7.17);
      const wx = i * 2.6 + r * 1.9;
      const x = this.toScreenX(rc, wx);
      const y = this.toScreenY(rc, roadY(wx));
      if (x < -20 || x > W + 20) continue;

      if (w.snow > 0.02) {
        ctx.globalAlpha = w.snow;
        this.drawSnowDetail(ctx, x, y, r, p.detailColor, p.rim);
      }
      if (w.rock > 0.02) {
        ctx.globalAlpha = w.rock;
        this.drawRockDetail(ctx, x, y, r, p.detailColor, p.rockColor);
      }
      if (w.aurora > 0.02) {
        ctx.globalAlpha = w.aurora;
        this.drawAuroraDetail(ctx, x, y, r, p.detailColor, p.rockColor);
      }
      if (w.pine > 0.02) {
        ctx.globalAlpha = w.pine;
        this.drawPineDetail(ctx, x, y, r, p.detailColor, p.rockColor);
      }
    }
    ctx.restore();
  }

  private drawSnowDetail(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    detailColor: string,
    rimColor: string,
  ): void {
    if (r > 0.52) {
      ctx.fillStyle = withAlpha(detailColor, 0.32 + r * 0.3);
      ctx.beginPath();
      ctx.ellipse(x, y - 1, 2.4 + r * 5.2, 0.9 + r * 1.3, 0, 0, TAU);
      ctx.fill();
    } else if (r < 0.12) {
      ctx.strokeStyle = withAlpha(rimColor, 0.3 + r);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, y - 1);
      ctx.lineTo(x + 2.4, y - 5 - r * 8);
      ctx.moveTo(x + 1, y - 2);
      ctx.lineTo(x - 2, y - 4 - r * 5);
      ctx.stroke();
    }
  }

  private drawRockDetail(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    detailColor: string,
    rockColor: string,
  ): void {
    if (r > 0.47) {
      ctx.strokeStyle = withAlpha(detailColor, 0.27 + r * 0.28);
      ctx.lineWidth = 1.3;
      const len = 5 + r * 14;
      ctx.beginPath();
      ctx.moveTo(x - len * 0.5, y - 1);
      ctx.lineTo(x + len * 0.5, y - 2);
      ctx.stroke();
    } else if (r < 0.14) {
      ctx.fillStyle = withAlpha(rockColor, 0.9);
      ctx.beginPath();
      ctx.moveTo(x - 3.4, y + 2);
      ctx.lineTo(x - 1, y - 4 - r * 12);
      ctx.lineTo(x + 3.4, y + 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = withAlpha(detailColor, 0.2);
      ctx.fillRect(x, y - 2, 1.4, 1.4);
    }
  }

  private drawAuroraDetail(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    detailColor: string,
    rockColor: string,
  ): void {
    if (r > 0.58) {
      ctx.strokeStyle = withAlpha(detailColor, 0.2 + r * 0.32);
      ctx.lineWidth = 1;
      const h = 3.5 + r * 7;
      ctx.beginPath();
      ctx.moveTo(x, y - 1);
      ctx.lineTo(x - 1.2, y - h);
      ctx.moveTo(x + 1, y - 1);
      ctx.lineTo(x + 2, y - h * 0.7);
      ctx.stroke();
    } else if (r < 0.12) {
      ctx.fillStyle = withAlpha(rockColor, 0.9);
      ctx.beginPath();
      ctx.moveTo(x - 3.5, y + 2);
      ctx.lineTo(x - 1, y - 4 - r * 16);
      ctx.lineTo(x + 3.5, y + 2);
      ctx.closePath();
      ctx.fill();
    }
  }

  private drawPineDetail(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    detailColor: string,
    rockColor: string,
  ): void {
    if (r > 0.61) {
      ctx.strokeStyle = withAlpha(detailColor, 0.27 + r * 0.24);
      ctx.lineWidth = 1;
      const h = 4 + r * 8;
      ctx.beginPath();
      ctx.moveTo(x, y - 1);
      ctx.lineTo(x - 1.4, y - h);
      ctx.moveTo(x + 1, y - 1);
      ctx.lineTo(x + 2.2, y - h * 0.72);
      if (r > 0.84) {
        ctx.moveTo(x + 0.3, y - 1);
        ctx.lineTo(x + 0.8, y - h * 1.24);
      }
      ctx.stroke();
    } else if (r < 0.15) {
      ctx.fillStyle = withAlpha(rockColor, 0.8);
      ctx.beginPath();
      ctx.moveTo(x - 3.5, y + 2);
      ctx.lineTo(x - 1, y - 4 - r * 16);
      ctx.lineTo(x + 3.5, y + 2);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = withAlpha(detailColor, 0.16);
      ctx.fillRect(x, y - 2, 1.4, 1.4);
    }
  }

  /* ---------- markers / gates ---------- */
  private marker(
    rc: RenderContext,
    x: number,
    label: string,
    start: boolean,
    accent: string,
  ): void {
    const { ctx, width: W, view, time, palette: p } = rc;
    const gy = heightAt(x);
    const bx = this.toScreenX(rc, x);
    const by = this.toScreenY(rc, gy);
    if (bx < -80 || bx > W + 80) return;
    const s = view.scale;
    const poleH = (start ? 3.2 : 2.5) * s;
    ctx.save();
    ctx.strokeStyle = withAlpha("#f4e8d2", 0.7);
    ctx.lineWidth = Math.max(1, 0.055 * s);
    ctx.beginPath();
    ctx.moveTo(bx, by + 2);
    ctx.lineTo(bx, by - poleH);
    ctx.stroke();

    const flagH = Math.max(9, 0.52 * s);
    const flagW = Math.max(18, (start ? 1.5 : 1) * s);
    const flutter = Math.sin(time * 2.4 + x) * 2.2;
    if (start) {
      const unit = flagH / 3;
      for (let i = 0; i < 7; i++) {
        const x = bx + i * unit;
        const dy = Math.sin(i * 0.78 - time * 4) * s * 0.045;
        const next = Math.sin((i + 1) * 0.78 - time * 4) * s * 0.045;
        for (let j = 0; j < 4; j++) {
          const y = by - poleH + j * unit;
          ctx.fillStyle = (i + j) % 2 ? "#fff4d8" : "#101e31";
          ctx.beginPath();ctx.moveTo(x,y+dy);ctx.lineTo(x+unit+0.5,y+next);
          ctx.lineTo(x+unit+0.5,y+next+unit+0.5);ctx.lineTo(x,y+dy+unit+0.5);ctx.fill();
        }
      }
    } else {
      ctx.fillStyle = withAlpha(accent, 0.85);
      ctx.beginPath();
      ctx.moveTo(bx, by - poleH);
      ctx.lineTo(bx + flagW, by - poleH + flagH * 0.2 + flutter);
      ctx.lineTo(bx, by - poleH + flagH);
      ctx.closePath();
      ctx.fill();
    }
    if (start || label !== "") {
      const pw = Math.max(28, (label.length > 3 ? 2.4 : 1.45) * s);
      const ph = Math.max(14, 0.48 * s);
      const px = bx - pw * 0.5;
      const py = by - poleH * 0.58;
      ctx.fillStyle = start ? accent : "#101c2b";
      ctx.strokeStyle = withAlpha(p.rimSoft, 0.32);
      ctx.lineWidth = 1;
      ctx.fillRect(px, py, pw, ph);
      ctx.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
      ctx.fillStyle = "#f4e8d2";
      ctx.font = `italic 800 ${Math.max(9, Math.round(ph * 0.77))}px "Barlow Condensed",sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, bx, py + ph * 0.52);
    }
    ctx.restore();
  }

  /** Brighter two-post stage gate every 500 m. */
  private stageGate(rc: RenderContext, x: number, distance: number): void {
    const { ctx, width: W, view, palette: p } = rc;
    const info = stageInfoAt(distance);
    const s = view.scale;
    const span = 1.55;
    const leftX = this.toScreenX(rc, x - span);
    const rightX = this.toScreenX(rc, x + span);
    const midX = this.toScreenX(rc, x);
    if (midX < -140 || midX > W + 140) return;
    const leftGround = this.toScreenY(rc, heightAt(x - span));
    const rightGround = this.toScreenY(rc, heightAt(x + span));
    const top = Math.min(leftGround, rightGround) - 3.35 * s;
    const bh = Math.max(24, 1.05 * s);
    const boardW = Math.max(70, 2.9 * s);
    const boardTop = top - bh;

    ctx.save();
    ctx.strokeStyle = withAlpha(p.rimSoft, 0.55);
    ctx.lineWidth = Math.max(1.2, 0.06 * s);
    ctx.beginPath();
    ctx.moveTo(leftX, leftGround + 2);
    ctx.lineTo(leftX, top);
    ctx.moveTo(rightX, rightGround + 2);
    ctx.lineTo(rightX, top);
    ctx.stroke();

    // crossbar + accent line
    ctx.strokeStyle = withAlpha(info.accent, 0.9);
    ctx.lineWidth = Math.max(1.6, 0.07 * s);
    ctx.beginPath();
    ctx.moveTo(leftX, top);
    ctx.lineTo(rightX, top);
    ctx.stroke();

    // pennants
    ctx.fillStyle = withAlpha(info.accent, 0.85);
    ctx.beginPath();
    ctx.moveTo(leftX, top + 1);
    ctx.lineTo(leftX + 8, top + 5);
    ctx.lineTo(leftX, top + 10);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(rightX, top + 1);
    ctx.lineTo(rightX - 8, top + 5);
    ctx.lineTo(rightX, top + 10);
    ctx.closePath();
    ctx.fill();

    // board
    ctx.fillStyle = "rgba(4,13,10,.9)";
    ctx.fillRect(midX - boardW * 0.5, boardTop, boardW, bh);
    ctx.strokeStyle = withAlpha(info.accent, 0.65);
    ctx.lineWidth = 1;
    ctx.strokeRect(midX - boardW * 0.5 + 0.5, boardTop + 0.5, boardW - 1, bh - 1);
    ctx.fillStyle = withAlpha(info.accent, 0.9);
    ctx.fillRect(midX - boardW * 0.5, boardTop, boardW, Math.max(1.4, s * 0.045));

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = withAlpha(info.accent, 0.95);
    ctx.font = `600 ${Math.max(7, Math.round(bh * 0.3))}px "IBM Plex Mono",monospace`;
    ctx.fillText(info.stageLabel, midX, boardTop + bh * 0.31);
    ctx.fillStyle = "#f4e8d2";
    ctx.font = `700 ${Math.max(8, Math.round(bh * 0.34))}px "Noto Sans SC",sans-serif`;
    ctx.fillText(info.name, midX, boardTop + bh * 0.7);
    ctx.restore();
  }

  /** Checkered two-tower finish arch for fixed-distance sprint time-attacks. */
  drawSprintFinish(rc: RenderContext, finishDistance: number): void {
    const { ctx, width: W, view, time } = rc;
    const worldX = START_X + finishDistance;
    const midX = this.toScreenX(rc, worldX);
    if (midX < -180 || midX > W + 180) return;
    const s = view.scale;
    const span = 1.8;
    const leftX = this.toScreenX(rc, worldX - span);
    const rightX = this.toScreenX(rc, worldX + span);
    const leftGround = this.toScreenY(rc, heightAt(worldX - span));
    const rightGround = this.toScreenY(rc, heightAt(worldX + span));
    const archTop = Math.min(leftGround, rightGround) - 4.1 * s;
    const beamH = Math.max(20, 0.86 * s);
    const cols = 12;
    const cellW = (rightX - leftX) / cols;
    const cellH = beamH * 0.5;
    const pulse = 0.72 + Math.sin(time * 4.2) * 0.22;

    ctx.save();
    // Vertical finish laser glow
    ctx.globalCompositeOperation = "lighter";
    const glow = ctx.createLinearGradient(midX, archTop - beamH, midX, Math.max(leftGround, rightGround));
    glow.addColorStop(0, withAlpha("#ff5528", 0.34 * pulse));
    glow.addColorStop(0.6, withAlpha("#f0b15e", 0.14 * pulse));
    glow.addColorStop(1, "rgba(240,177,94,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(midX - s * 0.42, archTop, s * 0.84, Math.max(leftGround, rightGround) - archTop + 4);
    ctx.restore();

    ctx.save();
    // Twin steel towers
    ctx.strokeStyle = "#f4e8d2";
    ctx.lineWidth = Math.max(2, 0.11 * s);
    ctx.beginPath();
    ctx.moveTo(leftX, leftGround + 2);
    ctx.lineTo(leftX, archTop - beamH);
    ctx.moveTo(rightX, rightGround + 2);
    ctx.lineTo(rightX, archTop - beamH);
    ctx.stroke();

    // Checkered crossbar
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? "#fff6dc" : "#0b1828";
        ctx.fillRect(leftX + c * cellW, archTop - beamH + r * cellH, cellW + 0.5, cellH + 0.5);
      }
    }
    ctx.strokeStyle = "#ff5528";
    ctx.lineWidth = Math.max(1.5, s * 0.055);
    ctx.strokeRect(leftX, archTop - beamH, rightX - leftX, beamH);

    // Header badge
    const badgeW = Math.max(106, 3.6 * s);
    const badgeH = Math.max(22, 0.74 * s);
    const badgeY = archTop - beamH - badgeH - 4;
    ctx.fillStyle = "rgba(7,19,35,.94)";
    ctx.fillRect(midX - badgeW * 0.5, badgeY, badgeW, badgeH);
    ctx.strokeStyle = "#f0b15e";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(midX - badgeW * 0.5 + 0.5, badgeY + 0.5, badgeW - 1, badgeH - 1);
    ctx.fillStyle = "#fff6dc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `italic 800 ${Math.max(10, Math.round(badgeH * 0.56))}px "Barlow Condensed",sans-serif`;
    ctx.fillText(`FINISH · ${finishDistance}M`, midX, badgeY + badgeH * 0.54);
    ctx.restore();
  }

  private toScreenX(rc: RenderContext, x: number): number {
    return rc.width * 0.5 + (x - rc.view.x) * rc.view.scale;
  }

  private toScreenY(rc: RenderContext, y: number): number {
    return rc.height * 0.5 + (y - rc.view.y) * rc.view.scale;
  }
}
