import { CHASE_ENGULF_LIMIT, stormThemeFor, type ChaseState } from "../chase";
import type { RenderContext } from "../types";
import { clamp, hash, roundRect, TAU, withAlpha } from "../utils";

/**
 * Renders the advancing storm pursuit wall (themed per biome/map),
 * screen-edge frost/dust vignette, driving particles, left-edge distance badge,
 * and 0.8s engulfment countdown gauge.
 *
 * Strictly driven by `rc.time` so pause freezes motion completely, and honors
 * `lite` quality tier and `prefers-reduced-motion`.
 */
export class StormRenderer {
  draw(rc: RenderContext, chase: ChaseState, reducedMotion: boolean): void {
    if (!chase.active) return;
    const { ctx, width: W, height: H, view, time } = rc;
    const theme = stormThemeFor(rc.stage.id);
    const lite = rc.quality?.tier === "lite";
    const wallScreenX = W * 0.5 + (chase.wallX - view.x) * view.scale;

    ctx.save();

    // 1. Advancing volumetric storm wall when approaching or on-screen.
    if (wallScreenX > -120) {
      const frontX = clamp(wallScreenX, -80, W + 160);
      const bodyW = Math.max(0, frontX + 60);
      if (bodyW > 0) {
        const wallGrad = ctx.createLinearGradient(0, 0, Math.max(16, frontX + 60), 0);
        wallGrad.addColorStop(0, withAlpha(theme.wallDeep, 0.94));
        wallGrad.addColorStop(0.62, withAlpha(theme.wallMid, 0.82));
        wallGrad.addColorStop(0.86, withAlpha(theme.crest, 0.54));
        wallGrad.addColorStop(1, withAlpha(theme.crest, 0));
        ctx.fillStyle = wallGrad;
        ctx.fillRect(0, 0, Math.min(W, frontX + 60), H);
      }

      // Billowing turbulent crest profile along the storm front.
      const lobes = lite ? 7 : 12;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(frontX, 0);
      for (let i = 0; i <= lobes; i++) {
        const y = (i / lobes) * H;
        const sway = reducedMotion
          ? Math.sin(i * 1.4) * 14
          : Math.sin(time * 5.2 + i * 1.15) * 22 + Math.cos(time * 3.1 - i * 0.7) * 12;
        ctx.lineTo(frontX + sway, y);
      }
      ctx.lineTo(0, H);
      ctx.closePath();
      const crestGrad = ctx.createLinearGradient(frontX - 110, 0, frontX + 36, 0);
      crestGrad.addColorStop(0, withAlpha(theme.wallDeep, 0.78));
      crestGrad.addColorStop(0.65, withAlpha(theme.wallMid, 0.58));
      crestGrad.addColorStop(1, withAlpha(theme.crest, 0.34));
      ctx.fillStyle = crestGrad;
      ctx.fill();

      if (!lite) {
        ctx.strokeStyle = withAlpha(theme.crest, 0.58);
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (let i = 0; i <= lobes; i++) {
          const y = (i / lobes) * H;
          const sway = reducedMotion
            ? Math.sin(i * 1.4) * 14
            : Math.sin(time * 5.2 + i * 1.15) * 22 + Math.cos(time * 3.1 - i * 0.7) * 12;
          if (i === 0) ctx.moveTo(frontX + sway, y);
          else ctx.lineTo(frontX + sway, y);
        }
        ctx.stroke();
      }
    }

    // 2. Screen-edge frost / sand / dust vignette scaled by proximity threat.
    if (chase.threat > 0.04) {
      const pulse = reducedMotion ? 1 : 0.88 + 0.12 * Math.sin(time * 6.5);
      const strength = clamp(chase.threat * pulse, 0, 1);

      const leftVeil = ctx.createLinearGradient(0, 0, W * (0.2 + strength * 0.28), 0);
      leftVeil.addColorStop(0, withAlpha(theme.edgeFrost, 0.42 * strength));
      leftVeil.addColorStop(0.55, withAlpha(theme.edgeFrost, 0.14 * strength));
      leftVeil.addColorStop(1, withAlpha(theme.edgeFrost, 0));
      ctx.fillStyle = leftVeil;
      ctx.fillRect(0, 0, W * 0.52, H);

      if (strength > 0.3) {
        const edgeAlpha = (strength - 0.3) * 0.5;
        const rim = ctx.createRadialGradient(
          W * 0.54, H * 0.5, Math.min(W, H) * 0.28,
          W * 0.5, H * 0.5, Math.max(W, H) * 0.72,
        );
        rim.addColorStop(0, withAlpha(theme.edgeFrost, 0));
        rim.addColorStop(0.7, withAlpha(theme.edgeFrost, edgeAlpha * 0.32));
        rim.addColorStop(1, withAlpha(theme.edgeFrost, edgeAlpha));
        ctx.fillStyle = rim;
        ctx.fillRect(0, 0, W, H);
      }

      // Driving horizontal storm particles swept rightward across the screen.
      if (!reducedMotion && chase.threat > 0.08) {
        const count = Math.round((lite ? 16 : 36) * chase.threat);
        ctx.fillStyle = withAlpha(theme.particle, 0.46 * chase.threat + 0.14);
        ctx.strokeStyle = withAlpha(theme.particle, 0.42 * chase.threat + 0.1);
        ctx.lineWidth = theme.kind === "sand" ? 1.4 : 1.1;
        for (let i = 0; i < count; i++) {
          const speed = 260 + (i % 7) * 58;
          const x = ((hash(i * 5.7) * W + time * speed) % (W + 80)) - 40;
          const y = hash(i * 9.3) * H;
          if (theme.kind === "snow") {
            const r = 1.1 + hash(i * 3.1) * 2.2;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, TAU);
            ctx.fill();
          } else {
            const len = 14 + hash(i * 4.7) * 28;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + len, y + 3);
            ctx.stroke();
          }
        }
      }
    }

    // 3. Left-edge proximity capsule when wall is behind viewport or imminent.
    if (wallScreenX < 36 || chase.engulfTimer > 0) {
      const engulfRatio = clamp(chase.engulfTimer / CHASE_ENGULF_LIMIT, 0, 1);
      const urgent = chase.gap < 10 || engulfRatio > 0;
      const badgeText = engulfRatio > 0
        ? `失联警告 ${Math.max(0, CHASE_ENGULF_LIMIT - chase.engulfTimer).toFixed(1)}s`
        : `◀ ${theme.name} ${Math.max(0, Math.round(chase.gap))}m`;
      const bx = 14;
      const by = clamp(H * 0.48, 96, H - 120);
      ctx.font = '700 12px "IBM Plex Mono","Noto Sans SC",sans-serif';
      const tw = ctx.measureText(badgeText).width;
      const bw = Math.max(118, tw + 24);
      const bh = engulfRatio > 0 ? 34 : 26;
      roundRect(ctx, bx, by, bw, bh, 5);
      ctx.fillStyle = urgent ? "rgba(44, 12, 16, 0.88)" : "rgba(8, 22, 36, 0.84)";
      ctx.fill();
      ctx.strokeStyle = urgent ? "#ff5a36" : withAlpha(theme.accent, 0.72);
      ctx.lineWidth = urgent ? 1.6 : 1;
      ctx.stroke();
      ctx.fillStyle = urgent ? "#ff9878" : theme.crest;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(badgeText, bx + 12, by + (engulfRatio > 0 ? 12 : bh * 0.5));
      if (engulfRatio > 0) {
        ctx.fillStyle = "rgba(255,255,255,0.18)";
        ctx.fillRect(bx + 10, by + 23, bw - 20, 4);
        ctx.fillStyle = "#ff5528";
        ctx.fillRect(bx + 10, by + 23, (bw - 20) * engulfRatio, 4);
      }
    }

    ctx.restore();
  }
}
