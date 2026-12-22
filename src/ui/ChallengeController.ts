import type { AudioController } from "../audio/AudioController";
import { DAILY_FAIR_LEVEL, MAX_RIVAL_GHOSTS, SPRINT_DISTANCE, VEHICLES } from "../constants";
import { MAPS } from "../physics/maps";
import { dailyMapFor, dailySeedFor, dailyVehicleFor, seedHex, sprintSeedFor, utcDateKey } from "../daily";
import {
  buildChallengeHash,
  challengesFromHash,
  extractAllChallengeCodes,
  mergeRivalsIntoPack,
  rivalColorAt,
  rivalTagAt,
} from "../ghost/GhostPack";
import {
  decodeChallengeCode,
  encodeGhostCode,
  encodeTargetChallengeCode,
} from "../ghost/GhostSystem";
import type { GameSave, GhostMode, GhostRecord, MapId, RunMode, TerrainVersion, VehicleId } from "../types";
import { formatRaceTime } from "../utils";
import { isSprintRecord, workshopLabels } from "../workshop";
import { byId } from "./dom";
import type { HudController } from "./HudController";
import type { Overlays } from "./Overlays";
import { PosterGenerator } from "./PosterGenerator";
import type { VehicleVisual } from "../render/VehicleRenderer";

export interface RunSummary {
  mapId: MapId;
  mode: RunMode;
  recordMode: GhostMode;
  mutatorMask?: number;
  workshopSprint?: boolean;
  modeLabel: string;
  vehicleId: VehicleId;
  distance: number;
  finishMs?: number;
  packRank?: number;
  packTotal?: number;
  record: boolean;
  dailyRecord: boolean;
  challengeWin: boolean;
  rivalDistance: number;
  bounty: number;
  flips: number;
  bestCombo: number;
  highestStunt: string;
  runCoins: number;
  seed: number;
  terrainVersion: TerrainVersion;
  dateKey: string;
  stageCount: number;
  challengeCode: string;
  /** Launch-time visual snapshot preserved even if the player edits the garage later. */
  visual?: VehicleVisual;
}

export interface ChallengeControllerDeps {
  save: GameSave;
  audio: AudioController;
  hud: HudController;
  overlays: Overlays;
}

function challengeLink(code: string): string {
  const base = location.href.split("#")[0] ?? location.href;
  return `${base}#challenge=${code}`;
}

function packLink(records: readonly GhostRecord[]): string {
  const base = location.href.split("#")[0] ?? location.href;
  const hash = buildChallengeHash(records);
  return hash ? `${base}${hash}` : base;
}

function hasChallengeHash(hash: string): boolean {
  if (!hash || hash === "#") return false;
  const raw = hash.replace(/^#/, "");
  if (raw.startsWith("RR2.") || raw.startsWith("RRQ.")) return true;
  try {
    return new URLSearchParams(raw).has("challenge");
  } catch (_) {
    return raw.includes("challenge=");
  }
}

function fallbackCopy(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "-9999px";
  area.style.opacity = "0";
  area.style.userSelect = "text";
  area.style.webkitUserSelect = "text";
  document.body.appendChild(area);
  area.focus();
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch (_) {
    copied = false;
  }
  area.remove();
  return copied;
}

function rivalTargetLabel(record: GhostRecord): string {
  if (isSprintRecord(record) && record.duration) {
    return formatRaceTime(record.duration * 1000);
  }
  return `${record.distance}m`;
}

export class ChallengeController {
  private readonly dailyBtnMeta = byId("dailyBtnMeta");
  private readonly sprintBtnMeta = document.getElementById("sprintBtnMeta");
  private readonly challengeBtnMeta = byId("challengeBtnMeta");
  private readonly challengeBanner = byId("challengeBanner");
  private readonly challengeBannerTarget = byId("challengeBannerTarget");
  private readonly challengeBannerMeta = byId("challengeBannerMeta");
  private readonly challengeInput = byId<HTMLTextAreaElement>("challengeInput");
  private readonly challengeStatus = byId("challengeStatus");
  private readonly challengePackList = document.getElementById("challengePackList");
  private readonly challengeAddBtn = document.getElementById(
    "challengeAddBtn",
  ) as HTMLButtonElement | null;
  private readonly challengeCopyPackBtn = document.getElementById(
    "challengeCopyPackBtn",
  ) as HTMLButtonElement | null;
  private readonly posterCodeOutput = document.getElementById(
    "posterCodeOutput",
  ) as HTMLInputElement | null;

  private readonly deps: ChallengeControllerDeps;
  private readonly posterGenerator = new PosterGenerator();

  private loadedPack: GhostRecord[] = challengesFromHash(location.hash);
  private bootHashInvalid =
    hasChallengeHash(location.hash) && this.loadedPack.length === 0;
  private summary: RunSummary | null = null;
  private posterReady = false;

  constructor(deps: ChallengeControllerDeps) {
    this.deps = deps;
    if (location.protocol === "file:") {
      byId("copyChallengeBtn").textContent = "复制战书码";
      byId("posterCopyBtn").textContent = "复制战书码";
    }

    this.challengeInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        this.loadFromInput(false);
      }
    });

    if (this.challengeAddBtn) {
      this.challengeAddBtn.addEventListener("click", () => {
        this.loadFromInput(true);
      });
    }

    if (this.challengeCopyPackBtn) {
      this.challengeCopyPackBtn.addEventListener("click", () => {
        void this.copyPackLink();
      });
    }

    if (this.posterCodeOutput) {
      this.posterCodeOutput.addEventListener("click", () => {
        this.posterCodeOutput?.select();
      });
    }
  }

  get loadedChallenge(): GhostRecord | null {
    return this.loadedPack[0] ?? null;
  }

  get loadedChallenges(): readonly GhostRecord[] {
    return this.loadedPack;
  }

  get lastSummary(): RunSummary | null {
    return this.summary;
  }

  setLastSummary(summary: RunSummary | null): void {
    this.summary = summary;
    this.posterReady = false;
    byId<HTMLButtonElement>("copyChallengeBtn").disabled = !summary?.challengeCode;
    byId<HTMLButtonElement>("posterCopyBtn").disabled = !summary?.challengeCode;
    byId("posterCodeBar").hidden = !summary?.challengeCode;
    if (this.posterCodeOutput) {
      this.posterCodeOutput.value = summary?.challengeCode ?? "";
    }
  }

  notifyInvalidBootHash(): void {
    if (!this.bootHashInvalid) return;
    this.bootHashInvalid = false;
    this.deps.hud.showToast(
      "战书链接无效",
      "挑战码损坏或被截断，请重新复制完整链接",
      "high",
    );
  }

  handleHashChange(): void {
    if (!location.hash) {
      if (this.loadedPack.length > 0) {
        this.loadedPack = [];
        this.updateModeUi();
      }
      return;
    }
    const records = challengesFromHash(location.hash);
    if (records.length > 0) {
      this.bootHashInvalid = false;
      this.loadedPack = records;
      this.updateModeUi();
      return;
    }
    if (hasChallengeHash(location.hash)) {
      this.loadedPack = [];
      this.updateModeUi();
      this.deps.audio.deny();
      this.deps.hud.showToast(
        "战书链接无效",
        "挑战码损坏或被截断，请重新复制完整链接",
        "high",
      );
    }
  }

  updateModeUi(): void {
    const { save } = this.deps;
    const dateKey = save.dailyDate || utcDateKey();
    const seed = dailySeedFor(dateKey);
    const vehicle = VEHICLES[dailyVehicleFor(seed, dateKey)];
    const bestLine = save.dailyBest > 0 ? ` · 今日最佳 ${save.dailyBest}m` : "";
    this.dailyBtnMeta.textContent = `${MAPS[dailyMapFor(seed, dateKey)].name} · #${vehicle.number}`;
    byId("dailyBtn").title = `${dateKey} · ${this.dailyBtnMeta.textContent} ${vehicle.name}${bestLine}`;

    if (this.sprintBtnMeta) {
      const sDate = save.sprintDate || dateKey;
      const sSeed = sprintSeedFor(sDate);
      const sVehicle = VEHICLES[dailyVehicleFor(sSeed, sDate)];
      const sBest =
        save.sprintBestMs > 0
          ? ` · 今日最快 ${formatRaceTime(save.sprintBestMs)}`
          : ` · ${SPRINT_DISTANCE}m 限时冲刺`;
      this.sprintBtnMeta.textContent = `${MAPS[dailyMapFor(sSeed, sDate)].name} · #${sVehicle.number}`;
      byId("sprintBtn").title = `${sDate} · ${this.sprintBtnMeta.textContent} ${sVehicle.name}${sBest}`;
    }

    const primary = this.loadedPack[0];
    if (primary) {
      const count = this.loadedPack.length;
      const sprint = isSprintRecord(primary);
      const daily = primary.mode === "daily";
      const workshop = primary.mode === "workshop";
      const fair = daily || sprint || workshop;
      const locked = !fair && !save.unlockedMaps.includes(primary.mapId);
      byId("challengeStartBtn").textContent = locked ? "解锁赛道" : "应战发车";
      const config = VEHICLES[primary.vehicleId];
      const modeName = workshop ? `奇观工坊 · ${sprint ? `${SPRINT_DISTANCE}m冲刺` : "无尽"}`
        : sprint ? `${SPRINT_DISTANCE}m冲刺` : daily ? "每日" : primary.mode === "chase" ? "追击" : "常规";
      const loan = `#${config.number} ${config.name} · Lv.${DAILY_FAIR_LEVEL}`;
      const rules = workshop
        ? `借用 ${loan} · 种子 ${primary.seed} · ${workshopLabels(primary.mutatorMask!).join("、") || "无词条"}`
        : fair ? `官方同车 ${loan} 公平 · SEED ${seedHex(primary.seed)}`
        : `同地形自备车库 · ${count > 1 ? `${count} 名对手` : `对手 #${config.number} ${config.name}`} · SEED ${seedHex(primary.seed)}`;
      this.challengeBanner.hidden = false;
      if (count > 1) {
        let leadLabel = "";
        if (sprint) {
          const fastest = Math.min(
            ...this.loadedPack.map((r) => Math.round((r.duration ?? 9999) * 1000)),
          );
          leadLabel = `领跑 ${formatRaceTime(fastest)}`;
        } else {
          const farthest = Math.max(...this.loadedPack.map((r) => r.distance));
          leadLabel = `领跑 ${farthest}m`;
        }
        this.challengeBannerTarget.textContent = `${MAPS[primary.mapId].name} · ${count} 人混战 · ${leadLabel}`;
        this.challengeBannerMeta.textContent = `${modeName}战书团 · ${rules}`;
        this.challengeBtnMeta.textContent = `已载入 ${count} 名${modeName}对手 · ${leadLabel}`;
      } else {
        const targetOnly = Boolean(primary.targetOnly || primary.frames.length < 3);
        const kindTag = targetOnly ? "扫码目标" : "幽灵战书";
        const targetStr = rivalTargetLabel(primary);
        this.challengeBannerTarget.textContent = `${MAPS[primary.mapId].name} · 目标 ${targetStr}`;
        this.challengeBannerMeta.textContent = `${modeName}${kindTag} · ${rules}`;
        this.challengeBtnMeta.textContent = `已载入${modeName}${kindTag} · 目标 ${targetStr}`;
      }
      this.challengeBannerMeta.title = this.challengeBannerMeta.textContent;
    } else {
      this.challengeBanner.hidden = true;
      this.challengeBtnMeta.textContent = "粘贴战书码 / 最多 4 人同屏混战";
    }
    this.renderPackList();
  }

  openChallengeModal(): void {
    const { audio, overlays } = this.deps;
    audio.ensure();
    this.challengeInput.value =
      this.loadedPack.length === 1 ? encodeGhostCode(this.loadedPack[0]!) : "";
    this.challengeStatus.dataset.tone = "";
    this.challengeStatus.textContent =
      this.loadedPack.length > 0
        ? `当前队列 ${this.loadedPack.length}/${MAX_RIVAL_GHOSTS} 名对手。可继续粘贴同赛道战书点击「追加对手」，或直接替换。`
        : "";
    this.renderPackList();
    overlays.showChallenge();
  }

  loadFromInput(append = false): void {
    const { audio, overlays, hud } = this.deps;
    const rawTokens = extractAllChallengeCodes(this.challengeInput.value);
    const decoded: GhostRecord[] = [];
    for (const token of rawTokens) {
      const rec = decodeChallengeCode(token);
      if (rec) decoded.push(rec);
    }
    if (decoded.length === 0) {
      audio.deny();
      this.challengeStatus.dataset.tone = "error";
      this.challengeStatus.textContent =
        "请完整粘贴带地图的新版 RR2. 或 RRQ. 战书，旧赛道战书不可用。";
      return;
    }

    const base = append ? this.loadedPack : [];
    const merged = mergeRivalsIntoPack(base, decoded);
    if (merged.added === 0) {
      audio.deny();
      this.challengeStatus.dataset.tone = "error";
      if (merged.mismatched > 0) {
        this.challengeStatus.textContent =
          "地图、种子、模式和词条必须一致才能混战。请点「载入战书」替换队列。";
      } else if (merged.droppedFull > 0) {
        this.challengeStatus.textContent = `混战队列已满（最多 ${MAX_RIVAL_GHOSTS} 名好友幽灵）。`;
      } else {
        this.challengeStatus.textContent = "该战书已在当前混战队列中。";
      }
      return;
    }

    this.acceptChallengePack(merged.pack);
    this.challengeInput.value = "";
    const count = merged.pack.length;
    const note =
      merged.mismatched > 0
        ? `（已跳过 ${merged.mismatched} 条赛道或规则不同的战书）`
        : merged.droppedFull > 0
          ? `（已达 ${MAX_RIVAL_GHOSTS} 人上限）`
          : "";
    this.challengeStatus.dataset.tone = "ok";
    this.challengeStatus.textContent = `已载入 ${count} 名对手${note}。`;
    audio.select();
    if (!append) {
      overlays.hideChallenge();
      const first = merged.pack[0]!;
      if ((first.mode === "standard" || first.mode === "chase") && !this.deps.save.unlockedMaps.includes(first.mapId)) {
        hud.showToast("战书已加载", `需先解锁${MAPS[first.mapId].name}，队列已保留`);
        return;
      }
      hud.showToast(
        count > 1 ? `混战队列已加载（${count} 人）` : "战书已加载",
        count > 1
          ? `最多 ${MAX_RIVAL_GHOSTS} 名幽灵同屏竞速 · 点击应战发车`
          : `目标 ${rivalTargetLabel(merged.pack[0]!)} · 点击应战发车`,
      );
    } else {
      hud.showToast(
        `已追加对手（${count}/${MAX_RIVAL_GHOSTS}）`,
        "可继续追加或直接应战发车",
      );
    }
  }

  removeRivalAt(index: number): void {
    if (index < 0 || index >= this.loadedPack.length) return;
    const next = this.loadedPack.filter((_, i) => i !== index);
    if (next.length === 0) {
      this.clearLoadedChallenge();
      return;
    }
    this.acceptChallengePack(next);
    this.deps.audio.select();
  }

  clearLoadedChallenge(): void {
    this.loadedPack = [];
    try {
      const base = location.href.split("#")[0] ?? location.href;
      history.replaceState(null, "", base);
    } catch (_) {
      /* ignore restricted history */
    }
    this.updateModeUi();
    this.deps.hud.showToast("战书已移除", "当前将按常规赛发车");
  }

  async copyChallengeLink(): Promise<void> {
    const code = this.currentShareCode();
    if (!code) {
      this.deps.hud.showToast("暂无可分享战书", "先完成一程，再复制挑战链接");
      return;
    }
    const targetText =
      this.summary?.finishMs && this.summary.finishMs > 0
        ? `用时 ${formatRaceTime(this.summary.finishMs)}`
        : `目标 ${this.summary?.distance ?? this.loadedPack[0]?.distance ?? 0}m`;
    const offline = location.protocol === "file:";
    await this.copyText(
      offline ? code : challengeLink(code),
      offline ? "战书码已复制" : "战书链接已复制",
      `${targetText} · ${offline ? "在战书挑战中粘贴即可应战" : "打开链接即可同屏竞速"}`,
    );
  }

  async copyPackLink(): Promise<void> {
    if (this.loadedPack.length === 0) return;
    const offline = location.protocol === "file:";
    const payload = offline
      ? this.loadedPack.map((r) => encodeGhostCode(r)).join("\n")
      : packLink(this.loadedPack);
    await this.copyText(
      payload,
      `混战链接已复制（${this.loadedPack.length} 人）`,
      "发给群友打开即可同屏挑战全员幽灵",
    );
  }

  async openPoster(): Promise<void> {
    const { hud, overlays } = this.deps;
    if (!this.summary) {
      hud.showToast("尚无战报", "完成一程后再生成战术战报");
      return;
    }
    const summary = this.summary;
    this.posterReady = false;
    if (this.posterCodeOutput) {
      this.posterCodeOutput.value = summary.challengeCode;
    }
    overlays.showPoster();
    try {
      const qrCode = summary.challengeCode && encodeTargetChallengeCode({
        mapId: summary.mapId,
        mode: summary.recordMode,
        seed: summary.seed,
        mutatorMask: summary.mutatorMask,
        workshopSprint: summary.workshopSprint,
        vehicleId: summary.vehicleId,
        distance: summary.distance,
        dateKey: summary.dateKey,
        duration: summary.finishMs ? summary.finishMs / 1000 : undefined,
      });
      const offline = location.protocol === "file:";
      const qrPayload = qrCode ? (offline ? qrCode : challengeLink(qrCode)) : "";
      const packLabel =
        summary.packTotal && summary.packTotal > 2 && summary.packRank
          ? `PACK #${summary.packRank} / ${summary.packTotal}`
          : undefined;
      await this.posterGenerator.render({
        mapId: summary.mapId,
        vehicleId: summary.vehicleId,
        distance: summary.distance,
        mode: summary.mode,
        mutatorMask: summary.recordMode === "workshop" ? summary.mutatorMask : undefined,
        workshopSprint: summary.workshopSprint,
        modeLabel: summary.modeLabel,
        seed: summary.seed,
        terrainVersion: summary.terrainVersion,
        dateKey: summary.dateKey,
        record: summary.record,
        dailyRecord: summary.dailyRecord,
        challengeWin: summary.challengeWin,
        runCoins: summary.runCoins,
        flips: summary.flips,
        bestCombo: summary.bestCombo,
        bounty: summary.bounty,
        stageCount: summary.stageCount,
        challengeCode: summary.challengeCode,
        qrCode,
        qrPayload,
        finishMs: summary.finishMs,
        packLabel,
        visual: summary.visual,
        generatedLabel: utcDateKey(),
      });
      this.posterReady = true;
    } catch (_) {
      this.posterReady = false;
      overlays.hidePoster();
      hud.showToast("战报生成失败", "请关闭弹窗后重试");
    }
  }

  downloadPoster(): void {
    const { hud } = this.deps;
    if (!this.summary) return;
    if (!this.posterReady) {
      hud.showToast("战报尚未生成", "请稍候再下载");
      return;
    }
    try {
      this.posterGenerator.download(this.summary.distance);
      hud.showToast(
        "战报海报已保存",
        `ridge-run-${this.summary.distance}m.png`,
      );
    } catch (_) {
      this.posterReady = false;
      hud.showToast("导出失败", "请重新生成战报后再试");
    }
  }

  private renderPackList(): void {
    if (!this.challengePackList) return;
    const count = this.loadedPack.length;
    this.challengePackList.hidden = count === 0;
    if (this.challengeCopyPackBtn) {
      this.challengeCopyPackBtn.hidden = count < 2;
    }
    if (this.challengeAddBtn) {
      this.challengeAddBtn.hidden = count === 0 || count >= MAX_RIVAL_GHOSTS;
    }
    if (count === 0) {
      this.challengePackList.innerHTML = "";
      return;
    }
    this.challengePackList.innerHTML = "";
    this.loadedPack.forEach((record, index) => {
      const chip = document.createElement("div");
      chip.className = "pack-chip";
      const color = rivalColorAt(index);
      const tag = rivalTagAt(index, count);
      const vehicle = VEHICLES[record.vehicleId];
      const dot = document.createElement("span");
      dot.className = "pack-dot";
      dot.style.background = color;
      const text = document.createElement("span");
      text.className = "pack-meta";
      const targetOnly = record.targetOnly || record.frames.length < 3;
      const rules = record.mode === "workshop"
        ? ` · 工坊${record.workshopSprint ? "冲刺" : "无尽"} · ${record.seed} · ${workshopLabels(record.mutatorMask!).join("、") || "无词条"}`
        : record.mode === "chase" ? " · 追击" : "";
      text.textContent = `${tag} · ${MAPS[record.mapId].name} · #${vehicle.number} ${vehicle.name} · ${rivalTargetLabel(record)}${targetOnly ? " (目标)" : ""}${rules}`;
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "pack-remove";
      removeBtn.setAttribute("aria-label", `移除对手 ${tag}`);
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", () => this.removeRivalAt(index));
      chip.appendChild(dot);
      chip.appendChild(text);
      chip.appendChild(removeBtn);
      this.challengePackList!.appendChild(chip);
    });
  }

  private acceptChallengePack(records: GhostRecord[]): void {
    this.loadedPack = records.slice(0, MAX_RIVAL_GHOSTS);
    try {
      const url = packLink(this.loadedPack);
      history.replaceState(null, "", url);
    } catch (_) {
      /* file:// or restricted history: the banner still works this session */
    }
    this.updateModeUi();
  }

  private currentShareCode(): string | null {
    if (this.summary) {
      return this.summary.distance >= 1 && this.summary.challengeCode
        ? this.summary.challengeCode
        : null;
    }
    if (this.loadedPack[0] && this.loadedPack[0].distance >= 1) {
      return encodeGhostCode(this.loadedPack[0]);
    }
    return null;
  }

  private async copyText(
    text: string,
    main: string,
    detail: string,
  ): Promise<void> {
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (_) {
      copied = false;
    }
    if (!copied) copied = fallbackCopy(text);
    if (copied) this.deps.hud.showToast(main, detail);
    else this.deps.hud.showToast("复制失败", "请手动选中挑战码复制");
  }
}
