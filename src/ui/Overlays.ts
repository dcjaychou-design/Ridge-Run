import { STAGE_LENGTH } from "../constants";
import { stageInfoAt } from "../physics/biomes";
import { MAPS } from "../physics/maps";
import { MEDAL_META } from "../trials";
import type { RunResult } from "../types";
import { formatRaceTime } from "../utils";
import { byId } from "./dom";

const openStack: HTMLElement[] = [];
const previousFocus = new WeakMap<HTMLElement, HTMLElement | null>();
const stackListeners = new Set<() => void>();
let trapBound = false;

export function onOverlayStackChange(listener: () => void): () => void {
  stackListeners.add(listener);
  return () => stackListeners.delete(listener);
}

function notifyStackListeners(): void {
  for (const listener of stackListeners) listener();
}

function focusables(root: HTMLElement): HTMLElement[] {
  const nodes = root.querySelectorAll<HTMLElement>(
    'button:not([disabled]), summary, [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  return Array.from(nodes).filter(
    (node) => node.offsetParent !== null || node === document.activeElement,
  );
}

function bindFocusTrap(): void {
  if (trapBound) return;
  trapBound = true;
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || openStack.length === 0) return;
    const top = openStack[openStack.length - 1]!;
    const items = focusables(top);
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement as HTMLElement | null;
    if (!active || !top.contains(active)) {
      event.preventDefault();
      first.focus({ preventScroll: true });
      return;
    }
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus({ preventScroll: true });
    }
  });
}

export function openOverlay(node: HTMLElement, focusTarget?: HTMLElement): void {
  bindFocusTrap();
  if (!node.classList.contains("is-hidden") && openStack.includes(node)) {
    focusTarget?.focus({ preventScroll: true });
    return;
  }
  if (!previousFocus.has(node)) {
    previousFocus.set(node, document.activeElement as HTMLElement | null);
  }
  node.classList.remove("is-hidden");
  node.removeAttribute("inert");
  node.setAttribute("aria-hidden", "false");
  const existing = openStack.indexOf(node);
  if (existing >= 0) openStack.splice(existing, 1);
  openStack.push(node);
  notifyStackListeners();
  if (focusTarget) {
    window.setTimeout(() => {
      if (topOverlay() !== node) return;
      try {
        focusTarget.focus({ preventScroll: true });
      } catch (_) {
        /* element may have been hidden meanwhile */
      }
    }, 60);
  }
}

export function closeOverlay(node: HTMLElement): void {
  if (node.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  node.classList.add("is-hidden");
  node.setAttribute("inert", "");
  node.setAttribute("aria-hidden", "true");
  const index = openStack.indexOf(node);
  if (index >= 0) openStack.splice(index, 1);
  notifyStackListeners();

  const restore = previousFocus.get(node);
  previousFocus.delete(node);
  if (restore && restore.isConnected) {
    window.setTimeout(() => {
      if (restore.closest(".is-hidden,[inert]")) return;
      try {
        restore.focus({ preventScroll: true });
      } catch (_) {
        /* ignore */
      }
    }, 0);
  }
}

export function isOverlayOpen(node: HTMLElement): boolean {
  return openStack.includes(node);
}

export function topOverlay(): HTMLElement | null {
  return openStack[openStack.length - 1] ?? null;
}

export interface PauseSnapshot {
  distance: number;
  coins: number;
  fuelPercent: number;
}

export class Overlays {
  readonly intro = byId("intro");
  readonly pause = byId("pauseOverlay");
  readonly over = byId("overOverlay");
  readonly challenge = byId("challengeOverlay");
  readonly poster = byId("posterOverlay");
  readonly notice = byId("noticeOverlay");

  private readonly pauseDistance = byId("pauseDistance");
  private readonly pauseCoins = byId("pauseCoins");
  private readonly pauseFuel = byId("pauseFuel");
  private readonly resumeBtn = byId<HTMLButtonElement>("resumeBtn");
  private readonly againBtn = byId<HTMLButtonElement>("againBtn");
  private readonly nextTrialBtn = document.getElementById("nextTrialBtn") as HTMLButtonElement | null;
  private readonly overTitle = byId("overTitle");
  private readonly overCopy = byId("overCopy");
  private readonly resultRunStatus = byId("resultRunStatus");
  private readonly sectorDistance = byId("sectorDistance");
  private readonly sectorTrack = byId("sectorTrack");
  private readonly resultDistance = byId("resultDistance");
  private readonly resultCoins = byId("resultCoins");
  private readonly resultBest = byId("resultBest");
  private readonly resultBestLabel = byId("resultBestLabel");
  private readonly resultStunt = byId("resultStunt");
  private readonly resultGhost = byId("resultGhost");
  private readonly resultBounty = byId("resultBounty");
  private readonly newRecord = byId("newRecord");
  private readonly challengeInput = byId<HTMLTextAreaElement>("challengeInput");
  private readonly posterDownloadBtn = byId<HTMLButtonElement>("posterDownloadBtn");

  showIntro(): void {
    openOverlay(this.intro);
  }

  hideIntro(): void {
    closeOverlay(this.intro);
  }

  showPause(snapshot: PauseSnapshot): void {
    this.pauseDistance.innerHTML = `${Math.floor(snapshot.distance)}<small>m</small>`;
    this.pauseCoins.textContent = String(snapshot.coins);
    this.pauseFuel.innerHTML = `${snapshot.fuelPercent}<small>%</small>`;
    byId("pauseSheet").scrollTop = 0;
    openOverlay(this.pause, this.resumeBtn);
  }

  hidePause(): void {
    closeOverlay(this.pause);
  }

  showResult(result: RunResult): void {
    const isTrial = result.mode === "trial";
    const workshop = result.recordMode === "workshop" || result.mode === "workshop";
    const isSprint = !isTrial && (result.mode === "sprint" || (result.sprintDistance ?? 0) > 0);
    const sprintTarget = result.sprintDistance ?? 800;

    if (this.nextTrialBtn) {
      this.nextTrialBtn.hidden = !(isTrial && result.trialMedal && result.trialHasNext);
    }

    if (isTrial) {
      const rem = Math.max(0, sprintTarget - result.distance);
      this.sectorDistance.textContent =
        result.reason === "finish"
          ? `${result.trialId ?? ""} ${result.trialName ?? ""} · ${result.trialMetricLabel ?? ""}`
          : `距考核终点还差 ${rem} m`;
      this.sectorTrack.style.transform = `scaleX(${Math.min(1, result.distance / Math.max(1, sprintTarget))})`;
    } else if (isSprint) {
      const rem = Math.max(0, sprintTarget - result.distance);
      this.sectorDistance.textContent =
        result.reason === "finish"
          ? `800m 冲刺完赛 · ${formatRaceTime(result.finishMs ?? 0)}`
          : `距 ${sprintTarget}m 冲刺终点还差 ${rem} m`;
      this.sectorTrack.style.transform = `scaleX(${Math.min(1, result.distance / sprintTarget)})`;
    } else {
      const progress = result.distance % STAGE_LENGTH;
      const remaining = STAGE_LENGTH - progress;
      const next = stageInfoAt(result.distance + remaining);
      this.sectorDistance.textContent = `距${next.name}还有 ${remaining} m`;
      this.sectorTrack.style.transform = `scaleX(${progress / STAGE_LENGTH})`;
    }

    this.resultDistance.innerHTML =
      (isSprint || isTrial) && result.reason === "finish" && result.finishMs
        ? formatRaceTime(result.finishMs)
        : `${result.distance}<small>m</small>`;
    this.resultCoins.textContent = String(result.coins);
    if (workshop && result.mode !== "challenge") {
      this.resultBestLabel.textContent = "奇观工坊";
      this.resultBest.textContent = "不计榜";
    } else if (workshop && !isSprint) {
      this.resultBestLabel.textContent = "领跑距离";
      this.resultBest.innerHTML = `${result.rivalDistance}<small>m</small>`;
    } else if (isTrial) {
      this.resultBestLabel.textContent = "本关最佳";
      this.resultBest.textContent = result.trialBestMedal ? MEDAL_META[result.trialBestMedal].label : "未获牌";
    } else if (isSprint) {
      if (result.mode === "sprint") {
        this.resultBestLabel.textContent = "今日最快";
        this.resultBest.innerHTML =
          result.bestMs && result.bestMs > 0
            ? formatRaceTime(result.bestMs)
            : "—";
      } else {
        this.resultBestLabel.textContent =
          result.packTotal && result.packTotal > 2 ? "领跑用时" : "对手用时";
        this.resultBest.innerHTML =
          result.rivalMs && result.rivalMs > 0
            ? formatRaceTime(result.rivalMs)
            : "—";
      }
    } else {
      this.resultBest.innerHTML = `${result.best}<small>m</small>`;
      this.resultBestLabel.textContent =
        result.mode === "daily"
          ? "今日最佳"
          : result.mode === "roguelite"
            ? "远征最佳"
            : result.mode === "chase" || result.recordMode === "chase"
              ? "追击最佳"
              : "本图最佳";
    }
    this.resultStunt.textContent = result.highlightStunt || "—";
    this.resultGhost.textContent = result.ghostOutcome || "—";
    this.resultBounty.textContent = result.bounty > 0 ? `+${result.bounty}` : "+0";
    const maxRescues = result.maxRescues ?? 1;
    const usedRescues = result.rescueCount ?? (result.rescueUsed ? 1 : 0);
    const rescue = result.rescueDisabled
      ? "禁止救援"
      : usedRescues > 0
        ? `救援已用 ${usedRescues}/${maxRescues}`
        : `救援未用 0/${maxRescues}`;
    const cause =
      result.reason === "finish"
        ? "冲线完赛"
        : result.reason === "storm"
          ? "风暴吞没失联"
          : result.reason === "fuel"
            ? "燃油耗尽"
            : "翻车";
    const packSuffix =
      result.packTotal && result.packTotal > 2 && result.packRank
        ? ` · 混战第 ${result.packRank}/${result.packTotal} 名`
        : "";
    this.resultRunStatus.textContent = `${workshop ? "工坊 · 不计收益 · " : ""}${cause} · ${rescue}${packSuffix}`;

    const achieved =
      result.mode !== "standard" &&
      (result.record || result.challengeWin || result.dailyRecord || result.sprintRecord || Boolean(result.trialImproved));
    const unlockedNames =
      result.unlockedMaps && result.unlockedMaps.length > 0
        ? result.unlockedMaps.map((id) => MAPS[id].name).join("、")
        : "";
    const liveryNames =
      result.unlockedLiveries && result.unlockedLiveries.length > 0
        ? result.unlockedLiveries.join("、")
        : "";
    this.overTitle.classList.toggle(
      "is-long",
      (result.mode === "challenge" && result.challengeWin) || isTrial,
    );
    this.newRecord.hidden = !achieved && !unlockedNames && !liveryNames;
    const achievedText =
      isTrial && result.trialMedal
        ? `${MEDAL_META[result.trialMedal].label}达成${result.trialImproved ? " · 刷新本关最佳奖牌" : ""}`
        : result.mode === "roguelite" && result.record
          ? "补给站远征新纪录"
          : result.mode === "chase" && result.record
            ? "暴风雪追击新纪录"
            : result.challengeWin && result.record
              ? "击败对手 · 并刷新个人最佳"
              : result.challengeWin
                ? result.packTotal && result.packTotal > 2
                  ? `横扫群雄 · 混战第 1 / ${result.packTotal} 名`
                  : "击败对手 · 战书告捷"
                : result.sprintRecord
                  ? "今日 800m 冲刺最快纪录"
                  : result.dailyRecord
                    ? "今日最佳刷新"
                    : result.mode === "challenge" && result.record
                      ? "新的个人纪录 · 已同步常规赛"
                      : "新的个人纪录";
    const extras: string[] = [];
    if (achieved) extras.push(achievedText);
    if (unlockedNames) extras.push(`已解锁新赛区：${unlockedNames}`);
    if (liveryNames) extras.push(`已解锁荣誉涂装：${liveryNames}`);
    this.newRecord.textContent = extras.join(" · ") || achievedText;

    if (isTrial) {
      if (result.trialMedal) {
        this.overTitle.textContent = `考核通过 · ${MEDAL_META[result.trialMedal].label}`;
        this.overCopy.textContent = `${result.trialId ?? ""} ${result.trialName ?? ""} 实测 ${result.trialMetricLabel ?? ""}。单按 R 可无缝再刷更高奖牌。`;
      } else {
        this.overTitle.textContent = "考核未通过";
        this.overCopy.textContent = `${result.trialFailNote || "未达成铜牌条件"}。单按 R 立即重开本关。`;
      }
    } else if (result.mode === "workshop") {
      this.overTitle.textContent = isSprint ? result.reason === "finish" ? "工坊冲刺完赛" : "工坊冲刺未完赛" : "奇观工坊";
      this.overCopy.textContent = "工坊不发放奖励，也不改变纪录。再来一次将沿用本程车型、种子和词条。";
    } else if (result.mode === "roguelite") {
      this.overTitle.textContent = result.record ? "远征新纪录" : "远征结束";
      const cards = result.rogueliteCardNames ?? [];
      this.overCopy.textContent = cards.length > 0
        ? `本程共构筑 ${cards.length} 张词条卡（${cards.slice(-4).join(" · ")}）。独立记入本图远征最佳，不污染常规榜。`
        : "驶过 500m 门牌即可开启三选一词条构筑。独立记入本图远征最佳。";
    } else if (result.mode === "chase") {
      this.overTitle.textContent =
        result.reason === "storm"
          ? "风暴吞没失联"
          : result.record
            ? "追击新纪录"
            : result.reason === "crash"
              ? "翻车出局"
              : "油箱见底";
      this.overCopy.textContent =
        result.reason === "storm"
          ? "风暴吞没持续满 0.8s 导致失联！把氮气、加速坡板和完美落地连起来甩开风墙。"
          : result.record
            ? `已刷新本图暴风雪追击最佳至 ${result.best}m，独立于常规纪录保存。`
            : `本图暴风雪追击最佳 ${result.best}m，保持高速切忌低速拖延。`;
    } else if (result.mode === "challenge") {
      if (result.challengeWin) {
        this.overTitle.textContent =
          result.packTotal && result.packTotal > 2
            ? `混战夺魁 · 第 1 / ${result.packTotal} 名`
            : "挑战成功 · 击败对手";
        this.overCopy.textContent =
          "山脊战书已盖章。把这个链接传下去，等待下一位应战者。";
      } else if (isSprint) {
        this.overTitle.textContent = result.reason === "finish" ? "完赛未夺魁" : "冲刺未完赛";
        const targetClock = result.rivalMs ? formatRaceTime(result.rivalMs) : "—";
        this.overCopy.textContent =
          result.reason === "finish" && result.finishMs && result.rivalMs
            ? `本程用时 ${formatRaceTime(result.finishMs)}，领跑对手 ${targetClock}（慢 ${((result.finishMs - result.rivalMs) / 1000).toFixed(2)}s）。`
            : `距 ${sprintTarget}m 终点还差 ${Math.max(0, sprintTarget - result.distance)}m。收好油门节奏再冲一次！`;
      } else {
        const gap = Math.max(0, result.rivalDistance - result.distance);
        this.overTitle.textContent =
          result.packTotal && result.packTotal > 2 && result.packRank
            ? `混战第 ${result.packRank} / ${result.packTotal} 名`
            : "战书未破";
        this.overCopy.textContent =
          gap === 0
            ? `与领跑对手打平（${result.distance}m），再多冲出 1m 即可拿下胜利。`
            : `距离领跑对手还差 ${gap}m。换一条走线，再向山脊要一次机会。`;
      }
    } else if (result.mode === "sprint") {
      if (result.reason === "finish") {
        this.overTitle.textContent = result.sprintRecord
          ? "800m 冲刺新纪录"
          : "800m 冲线完赛";
        const clock = formatRaceTime(result.finishMs ?? 0);
        this.overCopy.textContent = result.sprintRecord
          ? `以 ${clock} 刷新今日 800m 冲刺最快！生成战报或复制链接，让好友来破你的秒表。`
          : `本程完赛 ${clock}（今日最快 ${formatRaceTime(result.bestMs ?? 0)}）。善用氮气和完美落地还能压榨几秒！`;
      } else {
        this.overTitle.textContent = "冲刺中止";
        const rem = Math.max(0, sprintTarget - result.distance);
        this.overCopy.textContent = `距 800m 终点拱门还差 ${rem}m，未计入完赛成绩。`;
      }
    } else if (result.mode === "daily") {
      this.overTitle.textContent =
        result.reason === "crash" ? "试炼中止" : "试炼结束";
      if (result.dailyRolledOver) {
        this.overCopy.textContent = result.dailyRecord
          ? `本局金币已入账，旧日试炼最佳（${result.best}m）可在当前结算页生成战报或复制战书；UTC 零点已过，返回首页、刷新页面或开始下一局将切换今日新榜单。`
          : "本局金币已入账，成绩可在当前结算页生成战报或复制战书；UTC 零点已过，返回首页、刷新页面或开始下一局将切换今日新榜单。";
      } else {
        this.overCopy.textContent = result.dailyRecord
          ? `今日最佳刷新至 ${result.best}m。明日 UTC 零点，新的山脊会重新生成。`
          : "今日试炼成绩已记录。明日 UTC 零点，新的种子与官方车型会重新抽取。";
      }
    } else {
      this.overTitle.textContent = result.record ? "新的个人纪录" :
        result.reason === "crash" ? "翻车出局" : "油箱见底";
      const target = result.record ? "下次出发，挑战自己的幽灵。" :
        `再跑 ${Math.max(1, result.best - result.distance + 1)} 米就能刷新纪录。`;
      const tip = result.reason === "crash" ? "腾空时双踏板同按，能稳住旋转。" :
        "下坡松开油门滑行，连续完美落地还能补油。";
      this.overCopy.textContent = `${target}${tip}`;
    }
    byId("resultSheet").scrollTop = 0;
    openOverlay(this.over, this.againBtn);
  }

  hideResult(): void {
    closeOverlay(this.over);
  }

  showChallenge(): void {
    openOverlay(this.challenge, this.challengeInput);
  }

  hideChallenge(): void {
    closeOverlay(this.challenge);
  }

  showPoster(): void {
    openOverlay(this.poster, this.posterDownloadBtn);
  }

  hidePoster(): void {
    closeOverlay(this.poster);
  }

  showNotice(focusTarget?: HTMLElement | null): void {
    openOverlay(this.notice, focusTarget ?? undefined);
  }

  hideNotice(): void {
    closeOverlay(this.notice);
  }

  isNoticeOpen(): boolean {
    return isOverlayOpen(this.notice);
  }

  hideAll(): void {
    closeOverlay(this.intro);
    closeOverlay(this.pause);
    closeOverlay(this.over);
    closeOverlay(this.challenge);
    closeOverlay(this.poster);
    closeOverlay(this.notice);
  }
}
