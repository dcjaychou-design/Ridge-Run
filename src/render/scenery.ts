import { hash, mixHex } from "../utils";

/** Smooth deterministic detail anchored to the world, never the viewport. */
export function noise(x: number, seed = 0): number {
  const i = Math.floor(x), t = x - i, k = t * t * (3 - 2 * t);
  return hash(i + seed) * (1 - k) + hash(i + 1 + seed) * k;
}
export function fbm(x: number, seed = 0): number {
  return noise(x, seed) * 0.57 + noise(x * 2.07, seed + 19) * 0.28 +
    noise(x * 4.13, seed + 47) * 0.1 + noise(x * 8.31, seed + 83) * 0.05;
}

/** Branched conifers with a sun-facing edge, shared across forest depths. */
export function pine(
  ctx: CanvasRenderingContext2D, x: number, y: number, h: number,
  color: string, light: string, seed: number, snow = 0,
): void {
  // Irregular, drooping sprays of needles. Far trees are baked silhouettes;
  // only the tall close pines need the individual cuts between branches.
  const w = h * (0.14 + hash(seed + 3) * 0.053);
  const tiers = h > 105 ? 16 : 8;
  ctx.fillStyle = color;
  ctx.fillRect(x - h * 0.009, y - h * 0.87, h * 0.018, h * 0.91);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    for (let j = 0; j < tiers; j++) {
      const t = (j + 1) / tiers;
      const q = hash(seed + side * j * 1.779);
      const spread = w * (0.065 + t) * (0.58 + q * 0.56);
      const head = y - h + h * (t - 1 / tiers) * 0.82;
      const pitch = h * (0.06 + t * 0.095);
      ctx.moveTo(x, head);
      ctx.lineTo(x + side * spread * 0.39, head + pitch * 0.56);
      if (tiers > 8) {
        ctx.lineTo(x + side * spread * 0.6, head + pitch * 0.56);
        ctx.lineTo(x + side * spread * 0.5, head + pitch * 0.62);
        ctx.lineTo(x + side * spread * 0.82, head + pitch * 0.79);
        ctx.lineTo(x + side * spread * 0.73, head + pitch * 0.8);
      }
      ctx.lineTo(x + side * spread, head + pitch * (0.93 + q * 0.09));
      ctx.lineTo(x + side * spread * 0.6, head + pitch * 0.9);
      ctx.lineTo(x + side * spread * 0.72, head + pitch * 1.02);
      ctx.lineTo(x + side * spread * 0.32, head + pitch * 0.89);
      ctx.lineTo(x, head + pitch * 0.99 + h * 0.025); ctx.closePath();
    }
    ctx.fillStyle = side > 0 ? light : color;
    ctx.fill();
    if (snow > 0.04 || h > 125) {
      ctx.strokeStyle = mixHex(light, "#eaf7f4", snow * 1.6);
      ctx.lineWidth = Math.max(0.65, h * (0.003 + snow * 0.04));
      if (snow <= 0.04 && side === 1) continue;
      ctx.stroke();
    }
  }
}

export function stone(
  ctx: CanvasRenderingContext2D, x: number, y: number, r: number,
  dark: string, light: string, seed: number,
): void {
  const peak = x + r * (hash(seed) - 0.4);
  ctx.fillStyle = dark;
  ctx.beginPath();
  ctx.moveTo(x - r, y);
  ctx.lineTo(x - r * 0.7, y - r * 0.52);
  ctx.lineTo(peak, y - r * 0.82);
  ctx.lineTo(x + r * 0.8, y - r * 0.48);
  ctx.lineTo(x + r, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.moveTo(peak, y - r * 0.82);
  ctx.lineTo(x + r * 0.8, y - r * 0.48);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x + r * 0.1, y - r * 0.12);
  ctx.closePath();
  ctx.fill();
}
