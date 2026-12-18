import type { BiomePalette, RenderContext } from "../types";
import { clamp, hash, lerp, mixHex, quantizeHex, withAlpha } from "../utils";
import { fbm, pine } from "./scenery";

interface Point { x: number; y: number }
interface SceneryCache {
  canvas: HTMLCanvasElement;
  key: string;
  origin: number;
  paintedAt: number;
}

/** Sculpted massifs, glacial snowfields and independent forest parallax. */
export class MountainRenderer {
  private caches: SceneryCache[] = [];
  private paletteRef: BiomePalette | null = null;
  private paletteKey = "";
  private mistKey = "";
  private mistGradients: CanvasGradient[] = [];
  private refreshDepth = 0;
  private preview = -1;

  draw(rc: RenderContext, cameraX: number, drawPass?: () => void): void {
    const { ctx, width: W, height: H, palette: p } = rc;
    // Preserve fine branches and snow edges on Retina displays. The four
    // reusable layers share a 64 MB pixel budget at normal viewport sizes.
    const logicalWidth = Math.ceil(W + 768);
    const transform = ctx.getTransform();
    const pixelBudget = rc.quality?.mountainPixelBudget ?? 4_000_000;
    const rasterScale = Math.max(0.125, Math.floor(Math.min(
      2, Math.hypot(transform.a, transform.b),
      Math.sqrt(pixelBudget / (logicalWidth * H)),
    ) * 8) / 8);
    if (this.paletteRef !== p) {
      this.paletteRef = p;
      this.paletteKey = [p.farTop, p.farBottom, p.midTop, p.midBottom,
        p.nearTop, p.nearBottom, p.crestColor, p.treeColor, p.skyHorizon]
        .map((c) => quantizeHex(c)).join("");
    }
    const mistKey = `${H}:${p.hazeColor}:${transform.a}`;
    if (this.mistKey !== mistKey) {
      this.mistKey = mistKey; this.mistGradients.length = 0;
      for (let depth = 0; depth < 3; depth++) {
        const y = H * (0.392 + depth * 0.086);
        const mist = ctx.createLinearGradient(0, y - H * 0.04, 0, y + H * 0.17);
        mist.addColorStop(0, withAlpha(p.hazeColor, 0));
        mist.addColorStop(0.45, withAlpha(p.hazeColor, depth === 0 ? 0.22 : 0.155));
        mist.addColorStop(1, withAlpha(p.hazeColor, 0));
        this.mistGradients.push(mist);
      }
    }
    // A fade changes dozens of colours. Repainting all four large rasters in
    // the same frame causes visible hitches; colour refreshes take turns.
    // The spare strip also lets scrolling reuse a raster across cell edges.
    // A manual scenic cut (including reduced-motion single paints) must not
    // leave three stale depths behind. Live biome fades still take turns.
    const preview = rc.showcase ? rc.stage.index : -1;
    const sceneCut = this.preview !== preview || rc.still === true;
    this.preview = preview;
    const refreshDepth = this.refreshDepth;
    this.refreshDepth = (refreshDepth + 1) % 4;
    const pixelWidth = Math.ceil(logicalWidth * rasterScale);
    const pixelHeight = Math.ceil(H * rasterScale);
    for (let depth = 0; depth < 4; depth++) {
      const offset = cameraX * [0.46, 1.08, 3.3, 6.5][depth]!;
      let cache = this.caches[depth];
      const key = `${W}:${H}:${rasterScale}:${this.paletteKey}:${Math.round(p.treeAlpha * 64)}`;
      const resized = !cache || cache.canvas.width !== pixelWidth || cache.canvas.height !== pixelHeight;
      const uncovered = !cache || offset < cache.origin || offset + W > cache.origin + logicalWidth;
      const colourRefresh = depth === refreshDepth && cache?.key !== key &&
        (rc.time - (cache?.paintedAt ?? 0) >= 0.12 || rc.time < (cache?.paintedAt ?? 0));
      // Missing pixels and changed dimensions are urgent; never postpone them.
      if (!cache || resized || uncovered || colourRefresh || (sceneCut && cache.key !== key)) {
        const origin = uncovered || resized ? Math.floor(offset / 256) * 256 - 256 : cache.origin;
        const canvas = cache?.canvas ?? document.createElement("canvas");
        if (resized) { canvas.width = pixelWidth; canvas.height = pixelHeight; }
        const c = canvas.getContext("2d")!;
        // Resizing an unchanged canvas discards its GPU allocation as well as
        // the bitmap. Clear and reuse it for palette and scrolling updates.
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalCompositeOperation = "source-over";
        c.clearRect(0, 0, canvas.width, canvas.height);
        const sx = canvas.width / logicalWidth, sy = canvas.height / H;
        c.setTransform(sx, 0, 0, sy, -origin * sx, 0);
        if (depth < 2) this.massif(c, rc, origin, logicalWidth, depth);
        else this.forest(c, rc, origin, logicalWidth, depth);
        cache = { canvas, key, origin, paintedAt: rc.time };
        this.caches[depth] = cache;
      }
      if (depth === 2) drawPass?.();
      ctx.drawImage(cache.canvas, cache.origin - offset, 0, logicalWidth, H);
      if (depth < 3) {
        const y = H * (0.392 + depth * 0.086);
        ctx.fillStyle = this.mistGradients[depth]!;
        ctx.fillRect(0, y - H * 0.04, W, H * 0.21);
      }
    }
  }

  /** An asymmetric ridge, in units of peak height. The centre is the summit,
   * not the centre of the bounding box. A second path carves its sunny face. */
  private massif(
    ctx: CanvasRenderingContext2D, rc: RenderContext,
    origin: number, width: number, depth: number,
  ): void {
    const { palette: p, width: W, height: H } = rc;
    const far = depth === 0;
    const mesa = p.detailMix.rock;
    const top = far ? p.farTop : p.midTop;
    const bottom = far ? p.farBottom : p.midBottom;
    const snow = mixHex(p.sunCore, p.crestColor, 0.29 + p.nightFactor * 0.66);
    const base = H * (far ? 0.52 : 0.625);
    const step = H * (far ? 0.319 : 0.709);
    const anchor = far ? W * 0.365 : W * (W < H * 0.94 ? 0.438 : 0.567) + 82;
    const start = Math.floor((origin - anchor) / step) - 2;
    const end = Math.ceil((origin + width - anchor) / step) + 2;
    const floor = ctx.createLinearGradient(0, base - H * 0.09, 0, base + H * 0.05);
    floor.addColorStop(0, mixHex(top, bottom, 0.65)); floor.addColorStop(1, bottom);
    ctx.fillStyle = floor;
    ctx.fillRect(origin, base - H * 0.046, width + 1, H);
    // Low outlying peaks first; the taller rock faces overlap them.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = start; i <= end; i++) {
        if (Math.abs(i % 2) === pass) continue;
        const seed = i * 43.74 + depth * 71;
        const amplitude = far ? 0.108 + hash(seed + 1) * 0.136 :
          i === 0 ? 0.457 : 0.258 + hash(seed + 1) * 0.165;
        const h = H * amplitude;
        const w = step * (0.63 + hash(seed + 17) * 0.2);
        const center = i * step + anchor + (i === 0 ? 0 : (hash(seed + 7) - 0.5) * step * 0.24);
        if (center + w * 1.2 < origin || center - w * 1.2 > origin + width) continue;
        ctx.save();
        ctx.translate(center, base - h);
        ctx.scale(w / 1000, h / 1000);
        // The folded rock planes and snow cornices share a serrated edge.
        const ridge = [-1190,980,-890,706,-814,675,-692,518,-621,473,-587,497,-514,450,-473,375,-411,328,-353,349,-314,312,-262,295,-180,184,-133,160,-69,49,-32,35,0,0,49,20,114,147,168,210,219,295,249,282,310,367,365,399,405,445,460,412,510,452,576,555,636,571,709,651,796,685,982,892,1190,982];
        const pts: Point[] = [];
        for (let k = 0; k < ridge.length; k += 2) {
          const x = ridge[k]!;
          const detail = i && x ? (hash(seed + k * 3.7) - 0.5) * 122 : 0;
          const y = lerp(ridge[k + 1]! + detail,
            140 + Math.floor(Math.max(0, Math.abs(x) - 115) / 218) * 181 + detail * 0.55, mesa);
          pts.push({ x, y });
        }
        const face = ctx.createLinearGradient(0, 0, 0, 990);
        face.addColorStop(0, mixHex(top, p.crestColor, 0.12));
        face.addColorStop(0.43, top); face.addColorStop(1, bottom);
        ctx.beginPath(); ctx.moveTo(-1190, 2000);
        for (let j = 1; j < pts.length; j++) {
          const a = pts[j - 1]!, b = pts[j]!;
          for (let k = 0; k < 9; k++) {
            const y = lerp(a.y, b.y, k / 9) + (k ? (hash(seed + j * 53 + k) - 0.53) * 16 : 0);
            ctx.lineTo(lerp(a.x, b.x, k / 9), y);
          }
        }
        ctx.lineTo(1190, 2000); ctx.closePath(); ctx.fillStyle = face; ctx.fill(); ctx.clip();
        const plane = (color: string, alpha: number, v: number[]) => {
          ctx.fillStyle = color; ctx.globalAlpha = alpha;
          ctx.beginPath(); ctx.moveTo(v[0]!, v[1]!);
          for (let j = 2; j < v.length; j += 2) ctx.lineTo(v[j]!, v[j + 1]!);
          ctx.closePath(); ctx.fill();
        };
        const dark = mixHex(top, p.nearBottom, 0.66);
        const rockLight = mixHex(p.crestColor, top, 0.34);
        const ice = mixHex(top, p.sunCore, far ? 0.51 : 0.62);
        const snowAmount = (1 - mesa) * (1 - p.nightFactor * 0.61);
        const spill = Math.max(0, 1 - mesa * 1.4);
        // Oblique strata. The warm face always points in the sun's direction.
        plane(rockLight, 0.68, [0,-35,1090,600,1090,1050,418,847,238,712,277,716,119,528,135,509,69,438,75,338,19,180,32,161]);
        for (let j = 1; j < pts.length - 2; j++) {
          const a = pts[j]!, b = pts[j + 1]!;
          const q = hash(j * 5.18 + seed);
          const length = (850 - a.y) * (0.29 + q * 0.81);
          const dx = length * (a.x > 20 ? 1.08 : -0.72) + (q - 0.5) * 320;
          const x = a.x + dx, y = a.y + length;
          plane(j % 3 === 0 ? rockLight : dark, (q * 0.35 + 0.18) * spill,
            [a.x,a.y-10,b.x,b.y-10,lerp(x,b.x,0.48),lerp(y,b.y,0.38),x+35,y-9,x,y,lerp(x,a.x,0.64)-12,lerp(y,a.y,0.55)]);
          const reach = (0.33 + p.snowCap * 1.52) * (1 - a.y / 870) * (0.48 + q);
          if (reach <= 0.01) continue;
          const depthY = 745 * reach * (far ? 0.52 : 1);
          const tip = a.x + (a.x < 0 ? -1 : 1) * depthY * (0.36 + q * 0.88);
          const tint = a.x < 0 && a.y > b.y ? ice : snow;
          plane(tint, snowAmount * (far ? 0.48 : 0.85),
            [a.x-2,a.y-22,b.x+3,b.y-22,b.x,b.y+16,lerp(b.x,tip,0.47)+17,a.y+depthY*0.4,
              lerp(b.x,tip,0.55)-8,a.y+depthY*0.46,tip,a.y+depthY,lerp(a.x,tip,0.31),a.y+depthY*0.39,a.x,a.y+7]);
        }
        if (!far) {
          // Designed negative spaces cut through the scree on the principal face.
          plane(snow, 0.97 * snowAmount, [-4,-22,84,26,176,203,265,302,226,314,363,501,196,350,234,435,123,321,82,238,80,277,41,183,24,98,-7,48]);
          plane(dark, 0.98 * spill, [1,1,-47,116,-44,144,-119,268,-102,266,-227,422,-174,403,-371,624,-225,536,-153,459,-158,484,-42,355,-3,269,6,167,36,150]);
          plane(ice, 0.86 * snowAmount, [-1,1,-69,47,-128,155,-175,182,-289,318,-173,241,-221,312,-76,156,-97,217,-40,127,-56,142]);
          plane(rockLight, 0.96 * spill, [-310,308,-412,322,-567,548,-478,457,-497,509,-382,386,-346,345,-418,457]);
          plane(dark, 0.77 * spill, [243,282,299,361,333,444,482,650,337,515,367,570,280,461,310,473,236,376,274,396]);
          plane(dark, 0.68 * spill, [41,224,95,334,117,413,214,558,161,530,323,732,171,613,92,497,121,516,71,411,83,409]);
          // Broken flecks align with the rock grain, never a screen-space noise field.
          for (let k = 0; k < 238; k++) {
            const x = hash(k * 5.9 + seed) * 1500 - 750;
            const y = hash(k * 3.32 + seed) * 672 + Math.abs(x) * 0.47;
            const len = (hash(k * 79 + seed) ** 2 * 98 + 7);
            const dx = (x < 0 ? -1 : 1) * len * (0.38 + hash(k * 6.4) * 1.3);
            const edge = x + (x < 0 ? -1 : 1) * (4 + hash(k * 11.34) * 15);
            plane(k % 3 === 0 ? snow : dark, 0.15 + hash(k + seed) * 0.48,
              [x,y,edge,y+6,x+dx,y+len, x+dx*0.33,y+len*0.43]);
          }
        }
        ctx.globalAlpha = 1;
        const haze = ctx.createLinearGradient(0, 350, 0, 1030);
        haze.addColorStop(0, withAlpha(bottom, 0)); haze.addColorStop(1, bottom);
        ctx.fillStyle = haze; ctx.fillRect(-1300, 350, 2600, 1700);
        ctx.restore();
      }
    }
  }

  private forest(
    ctx: CanvasRenderingContext2D, rc: RenderContext,
    origin: number, width: number, depth: number,
  ): void {
    const { height: H, palette: p } = rc;
    const near = depth === 3;
    const forest = clamp(p.treeAlpha / 0.25, 0, 1);
    for (let layer = 0; layer < 2; layer++) {
      const z = (near ? 2 : 0) + layer;
      const seed = z * 33.4;
      const base = (x: number) => H * (0.452 + z * 0.072 +
        Math.sin(x / H * 4 + seed * 0.2) * 0.054 + fbm(x / H * 3.1, seed) * 0.138);
      const color = mixHex(p.nearTop, z === 0 ? p.midBottom : p.nearBottom, [0.41,0.02,0.5,0.87][z]!);
      const fill = ctx.createLinearGradient(0, H * (0.44 + z * 0.058), 0, H * (0.59 + z * 0.077));
      fill.addColorStop(0, color);
      fill.addColorStop(1, mixHex(color, p.hazeColor, near ? 0.14 : 0.32));
      ctx.beginPath(); ctx.moveTo(origin - 20, H);
      for (let x = origin - 20; x <= origin + width + 20; x += 5) ctx.lineTo(x, base(x));
      ctx.lineTo(origin + width + 20, H); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
      if (forest < 0.01) continue;
      ctx.save(); ctx.globalAlpha = forest;
      const spacing = Math.max(2, H * [0.003,0.005,0.01,0.018][z]!);
      const start = Math.floor((origin - H * 0.08) / spacing);
      const end = Math.ceil((origin + width + H * 0.08) / spacing);
      for (let i = start; i <= end; i++) {
        const q = hash(i * 3.7 + seed), x = (i + q) * spacing;
        const h = spacing * (1.7 + q * 5.6) * (0.62 + fbm(x / 91, seed));
        const y = base(x) + h * 0.15;
        if (near) {
          pine(ctx, x, y, h, color, mixHex(color, p.crestColor, 0.065), i * 8.3, p.snowCap);
        } else {
          ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(x - h * 0.18, y);
          ctx.lineTo(x, y - h); ctx.lineTo(x + h * 0.15, y); ctx.fill();
        }
      }
      ctx.restore();
    }
  }
}
