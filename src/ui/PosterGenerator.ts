import { STAGE_LENGTH, START_X, VEHICLES } from "../constants";
import { LIVERIES, liveryHalo } from "../liveries";
import { MAPS } from "../physics/maps";
import { seedHex } from "../daily";
import { biomePaletteAt, stageInfoAt } from "../physics/biomes";
import { createTerrainSampler, type TerrainSampler } from "../physics/terrain";
import { SkyRenderer } from "../render/SkyRenderer";
import { MountainRenderer } from "../render/MountainRenderer";
import { pine } from "../render/scenery";
import { VehicleRenderer, type VehicleVisual } from "../render/VehicleRenderer";
import type { BiomePalette, MapId, RunMode, StageInfo, TerrainVersion, VehicleId } from "../types";
import { clamp, formatRaceTime, hash, mixHex, roundRect, withAlpha } from "../utils";
import { workshopLabels, workshopMutators } from "../workshop";
import { byId } from "./dom";
import { drawQrCode, encodeQrMatrix } from "./QrCode";

const POSTER_WIDTH = 1200;
const POSTER_HEIGHT = 630;
const PAPER = "#fff6dc";
const AMBER = "#f0b15e";
const SIGNAL = "#ff5528";
const ICE = "#89d8c8";
const DISPLAY = '"Barlow Condensed","Arial Narrow",sans-serif';
const MONO = '"IBM Plex Mono","SFMono-Regular",monospace';
const SANS = '"Noto Sans SC","PingFang SC",sans-serif';

export interface PosterData {
  mapId: MapId;
  vehicleId: VehicleId;
  distance: number;
  mode: RunMode;
  modeLabel: string;
  seed: number;
  mutatorMask?: number;
  workshopSprint?: boolean;
  terrainVersion: TerrainVersion;
  dateKey: string;
  record: boolean;
  dailyRecord: boolean;
  challengeWin: boolean;
  runCoins: number;
  flips: number;
  bestCombo: number;
  bounty: number;
  stageCount: number;
  challengeCode: string;
  /** Lightweight `RRQ.` code displayed in footer / encoded when offline. */
  qrCode?: string;
  /** Full share URL (or bare `RRQ.` code offline) encoded into the poster QR. */
  qrPayload?: string;
  /** Sprint finish time in ms (renders MM:SS.cc hero stat when present). */
  finishMs?: number;
  /** Optional multi-rival pack standing label (e.g. `PACK #1 / 4`). */
  packLabel?: string;
  /** Launch-time upgrades and parts so the poster matches the raced machine. */
  visual?: VehicleVisual;
  generatedLabel: string;
}

function digestCode(code: string): string {
  if (!code) return "NO CODE";
  return code.length <= 24 ? code : `${code.slice(0, 14)}…${code.slice(-4)}`;
}

const POSTER_TERRAIN_RELIEF = 14;

/** Maps a world ridge height onto poster screen Y (matching Canvas Y-down slope). */
export function posterTerrainScreenY(
  groundY: number,
  height: number,
  baseHeight: number,
): number {
  return groundY + (height - baseHeight) * POSTER_TERRAIN_RELIEF;
}

/**
 * Renders the Alpine Dusk tactical report card at a fixed 1200 × 630. The
 * canvas is the same element shown in the preview dialog, so downloading
 * simply serialises what the player already sees.
 */
export class PosterGenerator {
  private readonly canvas = byId<HTMLCanvasElement>("posterCanvas");
  private readonly renderer = new VehicleRenderer();
  private readonly sky = new SkyRenderer();
  private readonly mountains = new MountainRenderer();
  private currentCode = "";

  get code(): string {
    return this.currentCode;
  }

  async render(data: PosterData): Promise<void> {
    try {
      await document.fonts.ready;
    } catch (_) {
      /* fall back to the CSS font stack */
    }
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    if (
      this.canvas.width !== POSTER_WIDTH ||
      this.canvas.height !== POSTER_HEIGHT
    ) {
      this.canvas.width = POSTER_WIDTH;
      this.canvas.height = POSTER_HEIGHT;
    }
    this.draw(ctx, data);
    this.currentCode = data.challengeCode;
  }

  download(distance: number): void {
    const link = document.createElement("a");
    link.href = this.canvas.toDataURL("image/png");
    link.download = `ridge-run-${Math.max(0, Math.floor(distance))}m.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  /* ---------- composition ---------- */

  private draw(ctx: CanvasRenderingContext2D, data: PosterData): void {
    const palette = biomePaletteAt(data.distance, data.mapId);
    const stage = stageInfoAt(data.distance, data.mapId);
    const finalX = START_X + data.distance;
    const rules = data.mutatorMask === undefined ? undefined : workshopMutators(data.mutatorMask);
    const terrain = createTerrainSampler(data.seed, data.terrainVersion, data.mapId, rules);
    const groundY = 505;

    ctx.save();
    ctx.clearRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
    const rc = { ctx, width: POSTER_WIDTH, height: POSTER_HEIGHT,
      view: { x: finalX, y: 0, scale: 30 }, time: 18, stage, palette, still: true };
    this.sky.draw(rc);
    this.mountains.draw(rc, finalX);
    this.drawForeground(ctx, palette, terrain, finalX, groundY);
    this.drawDataScrim(ctx);
    this.drawVehicle(ctx, data, terrain, finalX, groundY);
    this.drawHeader(ctx, data);
    this.drawDistance(ctx, data);
    this.drawStats(ctx, data);
    this.drawStages(ctx, data, stage);
    if (data.mutatorMask !== undefined) {
      const rules = workshopLabels(data.mutatorMask).join(" · ") || "无词条";
      const title = `奇观工坊 / ${data.workshopSprint ? "冲刺" : "无尽"} · 种子 ${data.seed} · ${rules}`;
      ctx.fillStyle = "rgba(8,19,37,.88)";
      roundRect(ctx, 62, 510, 578, 28, 3);
      ctx.fill();
      this.text(ctx, title, 72, 529, `600 12px ${SANS}`, ICE);
    }
    this.drawFooter(ctx, data);
    this.drawFilm(ctx);
    // Draw QR card last so vignette & film grain never speckle the quiet zone.
    this.drawQrCard(ctx, data);
    ctx.restore();
  }

  private drawForeground(
    ctx: CanvasRenderingContext2D,
    p: BiomePalette,
    terrain: TerrainSampler,
    finalX: number,
    groundY: number,
  ): void {
    const baseHeight = terrain.heightAt(finalX);
    const worldAt = (px: number): number => finalX + (px - 790) / 30;
    const screenAt = (px: number): number =>
      posterTerrainScreenY(groundY, terrain.heightAt(worldAt(px)), baseHeight);

    const path = (): void => {
      ctx.beginPath();
      ctx.moveTo(0, POSTER_HEIGHT);
      for (let px = 0; px <= POSTER_WIDTH; px += 6) {
        ctx.lineTo(px, screenAt(px));
      }
      ctx.lineTo(POSTER_WIDTH, POSTER_HEIGHT);
      ctx.closePath();
    };

    path();
    const ground = ctx.createLinearGradient(0, groundY - 90, 0, POSTER_HEIGHT);
    ground.addColorStop(0, p.groundTop);
    ground.addColorStop(0.32, p.groundUpper);
    ground.addColorStop(0.72, p.groundMid);
    ground.addColorStop(1, p.groundBottom);
    ctx.fillStyle = ground;
    ctx.fill();

    // strata lines under the crest
    ctx.save();
    for (let layer = 1; layer <= 3; layer++) {
      ctx.beginPath();
      for (let px = 0; px <= POSTER_WIDTH; px += 6) {
        const y = screenAt(px) + layer * (18 + layer * 7);
        if (px === 0) ctx.moveTo(px, y);
        else ctx.lineTo(px, y);
      }
      ctx.strokeStyle = withAlpha(p.strataColor, 0.16 / layer);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    ctx.beginPath();
    for (let px = 0; px <= POSTER_WIDTH; px += 6) {
      const y = screenAt(px);
      if (px === 0) ctx.moveTo(px, y);
      else ctx.lineTo(px, y);
    }
    ctx.strokeStyle = withAlpha(p.rimHalo, 0.36);
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = p.rim;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.strokeStyle = withAlpha(p.rimSoft, 0.5);
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // sparse pines, kept clear of the hero vehicle
    if (p.treeAlpha > 0.02) {
      for (let i = 0; i < 16; i++) {
        const px = 42 + i * 78 + hash(i * 4.3) * 24;
        if (px > 630 && px < 1000) continue;
        const py = screenAt(px);
        const height = 15 + hash(i * 8.7) * 22;
        pine(ctx, px, py + 2, height * 1.7, p.treeColor,
          mixHex(p.treeColor, p.crestColor, 0.22), i * 8.1, p.snowCap);
      }
    }
  }

  /** Dark tactical scrim so the data rail stays legible over the ridge. */
  private drawDataScrim(ctx: CanvasRenderingContext2D): void {
    const scrim = ctx.createLinearGradient(0, 0, 790, 0);
    scrim.addColorStop(0, "rgba(6,17,37,.8)");
    scrim.addColorStop(0.55, "rgba(6,17,37,.5)");
    scrim.addColorStop(0.82, "rgba(6,17,37,.13)");
    scrim.addColorStop(1, "rgba(6,17,37,0)");
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, 790, POSTER_HEIGHT);

    ctx.strokeStyle = withAlpha(PAPER, 0.12);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(44, 88);
    ctx.lineTo(44, 536);
    ctx.stroke();
    ctx.strokeStyle = withAlpha(AMBER, 0.5);
    ctx.beginPath();
    ctx.moveTo(44, 88);
    ctx.lineTo(44, 124);
    ctx.stroke();
  }

  private drawVehicle(
    ctx: CanvasRenderingContext2D,
    data: PosterData,
    terrain: TerrainSampler,
    finalX: number,
    groundY: number,
  ): void {
    const config = VEHICLES[data.vehicleId];
    const scale = 380 / config.displayLength;
    const x = 790;
    const y = groundY - scale * (config.wheelRadius + config.wheelLocalY) + 3;
    const angle = Math.atan(terrain.slopeAt(finalX) * POSTER_TERRAIN_RELIEF / 30);
    const accent = liveryHalo(data.visual?.livery, config.accent);

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.save();
    ctx.translate(x, y - 20);
    ctx.scale(330, 190);
    const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    halo.addColorStop(0, withAlpha(accent, 0.22));
    halo.addColorStop(0.5, withAlpha(accent, 0.07));
    halo.addColorStop(1, withAlpha(accent, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    // speed streaks behind the machine
    for (let i = 0; i < 6; i++) {
      const sy = y - 74 + i * 24;
      const length = 130 + hash(i * 7.7) * 160;
      const streak = ctx.createLinearGradient(470, sy, 720, sy);
      streak.addColorStop(0, withAlpha(accent, 0));
      streak.addColorStop(0.65, withAlpha(accent, 0.1));
      streak.addColorStop(1, withAlpha(accent, 0.24));
      ctx.strokeStyle = streak;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(720 - length, sy);
      ctx.lineTo(720, sy);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.translate(x, groundY + 6);
    ctx.scale(220, 22);
    const shadow = ctx.createRadialGradient(0, 0, 0.1, 0, 0, 1);
    shadow.addColorStop(0, "rgba(2,10,8,.48)");
    shadow.addColorStop(0.5, "rgba(2,10,8,.24)");
    shadow.addColorStop(1, "rgba(2,10,8,0)");
    ctx.fillStyle = shadow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();

    this.renderer.drawHero(ctx, config, x, y, scale, angle, 3.35, 2.4, data.visual);
  }

  private drawHeader(ctx: CanvasRenderingContext2D, data: PosterData): void {
    ctx.fillStyle = SIGNAL;
    ctx.fillRect(44, 36, 5, 34);
    this.text(ctx, "RIDGE RUN", 62, 58, `italic 800 30px ${DISPLAY}`, PAPER);
    const liveryName = data.visual?.livery && data.visual.livery !== "factory"
      ? ` · ${LIVERIES[data.visual.livery].name}`
      : "";
    this.text(
      ctx,
      `山脊冲刺 · ${MAPS[data.mapId].name}${liveryName} / TACTICAL RUN REPORT`,
      62,
      78,
      `500 11px ${MONO}, ${SANS}`,
      withAlpha(PAPER, 0.62),
    );

    ctx.textAlign = "right";
    this.text(
      ctx,
      `${data.generatedLabel} · UTC`,
      1156,
      46,
      `500 11px ${MONO}`,
      withAlpha(PAPER, 0.6),
      "right",
    );
    this.text(
      ctx,
      `${data.modeLabel || "STANDARD RUN"} · SEED ${seedHex(data.seed)}`,
      1156,
      68,
      `500 11px ${MONO}, ${SANS}`,
      AMBER,
      "right",
    );
  }

  private drawDistance(ctx: CanvasRenderingContext2D, data: PosterData): void {
    const isTimedSprint = Boolean(data.finishMs && data.finishMs > 0);
    this.text(
      ctx,
      isTimedSprint ? "SPRINT TIME / 800M 冲刺用时" : "DISTANCE / 本次行进",
      62,
      128,
      `500 11px ${MONO}, ${SANS}`,
      withAlpha(PAPER, 0.52),
    );

    if (isTimedSprint) {
      const value = formatRaceTime(data.finishMs!);
      this.text(ctx, value, 58, 276, `italic 800 124px ${DISPLAY}`, PAPER);
    } else {
      const value = String(Math.max(0, Math.floor(data.distance)));
      const size =
        value.length >= 6
          ? 108
          : value.length === 5
            ? 136
            : value.length === 4
              ? 164
              : 178;
      ctx.font = `italic 800 ${size}px ${DISPLAY}`;
      const width = ctx.measureText(value).width;
      this.text(ctx, value, 58, 286, `italic 800 ${size}px ${DISPLAY}`, PAPER);
      this.text(
        ctx,
        "m",
        58 + width + 12,
        282,
        `500 34px ${MONO}`,
        withAlpha(PAPER, 0.55),
      );
    }

    const badge = data.packLabel
      ? `${data.packLabel} · ${data.challengeWin ? "横扫群雄" : "山脊混战"}`
      : data.challengeWin
        ? "挑战成功 · 击败对手"
        : isTimedSprint && data.dailyRecord
          ? "今日最快 · SPRINT BEST"
          : data.dailyRecord
            ? "今日最佳 · DAILY BEST"
            : data.record
              ? "NEW PERSONAL BEST · 新纪录"
              : data.modeLabel || "STANDARD RUN";
    const accent = data.challengeWin || data.record ? AMBER : ICE;
    ctx.font = `600 12px ${MONO}, ${SANS}`;
    const badgeWidth = Math.min(
      560,
      ctx.measureText(badge).width + 34,
    );
    roundRect(ctx, 62, 306, badgeWidth, 32, 3);
    ctx.fillStyle = withAlpha(accent, 0.12);
    ctx.fill();
    ctx.strokeStyle = withAlpha(accent, 0.55);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = accent;
    ctx.fillRect(62, 306, 3, 32);
    this.text(
      ctx,
      badge,
      76,
      327,
      `600 12px ${MONO}, ${SANS}`,
      accent,
    );
  }

  private drawStats(ctx: CanvasRenderingContext2D, data: PosterData): void {
    const stats = [
      ["本程金币", String(data.runCoins), AMBER],
      ["空翻", String(data.flips), ICE],
      ["最高连击", `×${data.bestCombo}`, SIGNAL],
      ["悬赏收益", `+${data.bounty}`, AMBER],
    ] as const;
    ctx.strokeStyle = withAlpha(PAPER, 0.16);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(62, 356);
    ctx.lineTo(640, 356);
    ctx.stroke();
    stats.forEach(([label, value, color], index) => {
      const x = 62 + index * 148;
      this.text(
        ctx,
        label,
        x,
        380,
        `500 9px ${MONO}, ${SANS}`,
        withAlpha(PAPER, 0.62),
      );
      this.text(ctx, value, x, 414, `600 30px ${DISPLAY}`, color);
    });
  }

  private drawStages(
    ctx: CanvasRenderingContext2D,
    data: PosterData,
    current: StageInfo,
  ): void {
    this.text(
      ctx,
      current.cycle > 0
        ? `赛段足迹 · 第 ${current.cycle + 1} 周目 / STAGE ROUTE`
        : "赛段足迹 / STAGE ROUTE",
      62,
      448,
      `500 9px ${MONO}, ${SANS}`,
      withAlpha(PAPER, 0.62),
    );
    const reached = clamp(data.stageCount, 0, 4);
    for (let i = 0; i < 4; i++) {
      const info = stageInfoAt(i * STAGE_LENGTH, data.mapId);
      const lit = i < reached;
      const active = i === current.index;
      const x = 62 + i * 116;
      const y = 462;
      roundRect(ctx, x, y, 108, 34, 2);
      ctx.fillStyle = lit
        ? withAlpha(info.accent, 0.14)
        : "rgba(5,15,12,.34)";
      ctx.fill();
      ctx.strokeStyle = active
        ? withAlpha(info.accent, 0.8)
        : withAlpha(PAPER, lit ? 0.22 : 0.1);
      ctx.lineWidth = active ? 1.4 : 1;
      ctx.stroke();
      if (active) {
        ctx.fillStyle = info.accent;
        ctx.fillRect(x, y, 2, 34);
      }
      this.text(
        ctx,
        `0${i + 1}`,
        x + 10,
        y + 14,
        `600 10px ${MONO}`,
        lit ? info.accent : withAlpha(PAPER, 0.3),
      );
      this.text(
        ctx,
        info.name,
        x + 10,
        y + 27,
        `500 10px ${SANS}`,
        lit ? withAlpha(PAPER, 0.82) : withAlpha(PAPER, 0.28),
      );
    }
  }

  private drawFooter(ctx: CanvasRenderingContext2D, data: PosterData): void {
    ctx.fillStyle = "rgba(8,19,37,.96)";
    ctx.fillRect(0, 552, POSTER_WIDTH, 78);
    ctx.strokeStyle = withAlpha(PAPER, 0.18);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 552.5);
    ctx.lineTo(POSTER_WIDTH, 552.5);
    ctx.stroke();

    this.text(ctx, "RIDGE RUN", 62, 584, `700 24px ${DISPLAY}`, PAPER);
    this.text(
      ctx,
      "山脊冲刺 · BREAK OF DAWN",
      62,
      602,
      `500 9px ${MONO}, ${SANS}`,
      withAlpha(PAPER, 0.46),
    );

    this.text(
      ctx,
      `${data.dateKey} · ${data.modeLabel || "STANDARD RUN"} · SEED ${seedHex(data.seed)}`,
      600,
      584,
      `500 10px ${MONO}, ${SANS}`,
      withAlpha(PAPER, 0.66),
      "center",
    );
    this.text(
      ctx,
      data.qrCode ? "扫码挑战同图目标 · 复制战书链接可同屏竞速幽灵"
        : data.challengeCode ? "复制战书链接可同屏竞速幽灵" : "本程仅供留念 · 未生成战书",
      600,
      602,
      `500 11px ${MONO}, ${SANS}`,
      withAlpha(PAPER, 0.72),
      "center",
    );

    this.text(
      ctx,
      digestCode(data.qrCode || data.challengeCode),
      1138,
      584,
      `600 10px ${MONO}`,
      AMBER,
      "right",
    );
    this.text(
      ctx,
      data.qrPayload ? "QR TARGET · 扫码直达应战" : "RUN REPORT",
      1138,
      602,
      `500 8px ${MONO}, ${SANS}`,
      withAlpha(PAPER, 0.42),
      "right",
    );
  }

  /** Renders a crisp high-contrast QR badge above the right footer. */
  private drawQrCard(ctx: CanvasRenderingContext2D, data: PosterData): void {
    const payload = (data.qrPayload || data.qrCode || "").trim();
    if (!payload) return;
    const matrix = encodeQrMatrix(payload) ?? encodeQrMatrix(data.qrCode ?? "");
    if (!matrix) return;

    const cardW = 166;
    const qrBox = 166;
    const captionH = 26;
    const x = POSTER_WIDTH - cardW - 34;
    const y = 552 - qrBox - captionH - 14;

    ctx.save();
    // Subtle drop shadow + clean frame separating QR from terrain behind it.
    ctx.fillStyle = "rgba(4, 12, 22, 0.88)";
    roundRect(ctx, x - 4, y - 4, cardW + 8, qrBox + captionH + 8, 6);
    ctx.fill();
    ctx.strokeStyle = withAlpha(AMBER, 0.65);
    ctx.lineWidth = 1.2;
    ctx.stroke();

    drawQrCode(ctx, matrix, x, y, qrBox, "#08141c", "#ffffff");

    ctx.fillStyle = "#081624";
    ctx.fillRect(x, y + qrBox, cardW, captionH);
    this.text(
      ctx,
      "扫码应战 · SCAN",
      x + cardW * 0.5,
      y + qrBox + 17,
      `600 11px ${MONO}, ${SANS}`,
      AMBER,
      "center",
    );
    ctx.restore();
  }

  private drawFilm(ctx: CanvasRenderingContext2D): void {
    // vignette
    const vignette = ctx.createRadialGradient(680, 320, 160, 680, 320, 820);
    vignette.addColorStop(0, "rgba(2,8,6,0)");
    vignette.addColorStop(0.72, "rgba(2,8,6,.18)");
    vignette.addColorStop(1, "rgba(2,8,6,.5)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

    // deterministic film grain
    for (let i = 0; i < 1400; i++) {
      const x = hash(i * 2.17 + 7) * POSTER_WIDTH;
      const y = hash(i * 5.71 + 19) * POSTER_HEIGHT;
      const alpha = 0.015 + hash(i * 9.3) * 0.035;
      ctx.fillStyle =
        i % 3 === 0 ? withAlpha(PAPER, alpha) : `rgba(2,8,6,${alpha})`;
      ctx.fillRect(x, y, 1, 1);
    }

    // frame + corner brackets
    ctx.strokeStyle = withAlpha(PAPER, 0.2);
    ctx.lineWidth = 1;
    ctx.strokeRect(16.5, 16.5, POSTER_WIDTH - 33, POSTER_HEIGHT - 33);
    ctx.strokeStyle = withAlpha(PAPER, 0.07);
    ctx.strokeRect(24.5, 24.5, POSTER_WIDTH - 49, POSTER_HEIGHT - 49);

    ctx.strokeStyle = withAlpha(AMBER, 0.78);
    ctx.lineWidth = 2;
    const inset = 16;
    const corner = 34;
    const corners: Array<[number, number, number, number]> = [
      [inset, inset, 1, 1],
      [POSTER_WIDTH - inset, inset, -1, 1],
      [inset, POSTER_HEIGHT - inset, 1, -1],
      [POSTER_WIDTH - inset, POSTER_HEIGHT - inset, -1, -1],
    ];
    for (const [x, y, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(x + dx * corner, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * corner);
      ctx.stroke();
    }

    // small registration ticks along the left edge
    ctx.strokeStyle = withAlpha(PAPER, 0.18);
    ctx.lineWidth = 1;
    for (let y = 64; y < POSTER_HEIGHT - 48; y += 26) {
      const long = y % 52 === 12;
      ctx.beginPath();
      ctx.moveTo(8, y);
      ctx.lineTo(8 + (long ? 8 : 4), y);
      ctx.stroke();
    }
  }

  private text(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    font: string,
    color: string,
    align: CanvasTextAlign = "left",
  ): void {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(text, x, y);
  }
}
