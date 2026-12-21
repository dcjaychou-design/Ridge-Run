import type { AudioController } from "../audio/AudioController";
import { VEHICLES } from "../constants";
import { countTrialMedals } from "../liveries";
import { MAPS } from "../physics/maps";
import {
  MEDAL_META,
  TRIALS,
  TRIAL_TIERS,
  formatTrialThreshold,
  getTrial,
  isTierUnlocked,
  trialsByTier,
  type TrialDefinition,
  type TrialTier,
} from "../trials";
import type { GameSave } from "../types";
import { byId } from "./dom";
import { closeOverlay, isOverlayOpen, openOverlay } from "./Overlays";

export class TrialsModal {
  private readonly root = byId("trialsOverlay");
  private readonly closeBtn = byId<HTMLButtonElement>("trialsCloseBtn");
  private readonly summary = byId("trialsSummary");
  private readonly tabsEl = byId("trialsTabs");
  private readonly listEl = byId("trialsList");
  private readonly detailTitle = byId("trialDetailTitle");
  private readonly detailBrief = byId("trialDetailBrief");
  private readonly detailTargets = byId("trialDetailTargets");
  private readonly startBtn = byId<HTMLButtonElement>("trialStartBtn");

  private readonly save: GameSave;
  private readonly audio: AudioController;
  private readonly onLaunch: (trial: TrialDefinition) => void;
  private activeTier: TrialTier = "C";
  private selectedId: string = TRIALS[0]!.id;

  constructor(
    save: GameSave,
    audio: AudioController,
    onLaunch: (trial: TrialDefinition) => void,
  ) {
    this.save = save;
    this.audio = audio;
    this.onLaunch = onLaunch;

    this.closeBtn.addEventListener("click", () => this.close());
    this.root.addEventListener("click", (event) => {
      if (event.target === this.root) this.close();
    });
    this.startBtn.addEventListener("click", () => {
      const trial = getTrial(this.selectedId);
      if (!trial || !isTierUnlocked(this.save, trial.tier)) {
        this.audio.deny();
        return;
      }
      this.close();
      this.onLaunch(trial);
    });

    for (const meta of TRIAL_TIERS) {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.className = "trial-tab";
      tab.dataset.tier = meta.tier;
      tab.addEventListener("click", () => {
        this.audio.ensure();
        this.audio.select();
        this.activeTier = meta.tier;
        const first = trialsByTier(meta.tier)[0];
        if (first) this.selectedId = first.id;
        this.render();
      });
      this.tabsEl.appendChild(tab);
    }
  }

  get isOpen(): boolean {
    return isOverlayOpen(this.root);
  }

  open(focusTrialId?: string): void {
    this.audio.ensure();
    this.audio.select();
    const target = focusTrialId ? getTrial(focusTrialId) : null;
    if (target) {
      this.activeTier = target.tier;
      this.selectedId = target.id;
    }
    this.render();
    openOverlay(this.root, this.closeBtn);
  }

  close(): void {
    if (!this.isOpen) return;
    closeOverlay(this.root);
  }

  syncBadge(): void {
    const total = countTrialMedals(this.save.trialMedals);
    const meta = document.getElementById("trialsBtnMeta");
    if (meta) meta.textContent = `${total}/${TRIALS.length} 奖牌`;
  }

  private render(): void {
    const total = countTrialMedals(this.save.trialMedals);
    const aces = Object.values(this.save.trialMedals).filter((m) => m === "ace").length;
    const cageNote = total < 5 ? ` · 再获 ${5 - total} 枚免费解锁强化防滚架` : " · 强化防滚架已达免费解锁门槛";
    this.summary.textContent = `已获 ${total}/${TRIALS.length} 枚奖牌（王牌 ${aces}）${cageNote}`;

    for (const tab of Array.from(this.tabsEl.children) as HTMLButtonElement[]) {
      const tier = tab.dataset.tier as TrialTier;
      const meta = TRIAL_TIERS.find((t) => t.tier === tier)!;
      const unlocked = isTierUnlocked(this.save, tier);
      const earned = trialsByTier(tier).filter((t) => Boolean(this.save.trialMedals[t.id])).length;
      tab.setAttribute("aria-pressed", String(tier === this.activeTier));
      tab.classList.toggle("is-locked", !unlocked);
      tab.textContent = unlocked
        ? `${tier} 级 (${earned}/6)`
        : `${tier} 级 · ${meta.unlockMedals}牌`;
    }

    const tierUnlocked = isTierUnlocked(this.save, this.activeTier);
    const list = trialsByTier(this.activeTier);
    this.listEl.innerHTML = "";
    for (const trial of list) {
      const medal = this.save.trialMedals[trial.id];
      const card = document.createElement("button");
      card.type = "button";
      card.className = "trial-card";
      card.dataset.trial = trial.id;
      card.setAttribute("aria-pressed", String(trial.id === this.selectedId));
      card.classList.toggle("is-locked", !tierUnlocked);
      if (medal) card.dataset.medal = medal;
      const badge = medal
        ? `<span class="trial-medal" style="--medal:${MEDAL_META[medal].color}">${MEDAL_META[medal].short}</span>`
        : `<span class="trial-medal is-empty">—</span>`;
      const veh = VEHICLES[trial.vehicleId];
      card.innerHTML = `
        <div class="trial-card-head">
          <span class="trial-code">${trial.id}</span>
          ${badge}
        </div>
        <strong>${trial.name}</strong>
        <span class="trial-meta">${MAPS[trial.mapId].name} · #${veh.number} · ${trial.targetDistance}m</span>
      `;
      card.addEventListener("click", () => {
        this.audio.ensure();
        this.audio.select();
        this.selectedId = trial.id;
        this.render();
      });
      this.listEl.appendChild(card);
    }

    const selected = getTrial(this.selectedId) ?? list[0]!;
    this.selectedId = selected.id;
    const veh = VEHICLES[selected.vehicleId];
    const flags: string[] = [];
    if (selected.noCrash) flags.push("零翻车");
    if (selected.mutators?.disableFuelSpawns) flags.push(`限油 ${selected.mutators.startingFuel}`);
    if (selected.minGates) flags.push(`穿环 ≥${selected.minGates}`);
    if (selected.minBridges) flags.push(`木栈桥 ≥${selected.minBridges}`);
    if (selected.mutators?.stormEnabled) flags.push("暴风雪压迫");
    const flagStr = flags.length > 0 ? ` · ${flags.join(" / ")}` : "";
    this.detailTitle.textContent = `${selected.id} ${selected.name} · ${MAPS[selected.mapId].name} · #${veh.number} ${veh.name}${flagStr}`;
    this.detailBrief.textContent = selected.brief;
    const { bronze, silver, gold, ace } = selected.medals;
    this.detailTargets.innerHTML = (
      [
        ["bronze", bronze],
        ["silver", silver],
        ["gold", gold],
        ["ace", ace],
      ] as const
    )
      .map(
        ([tier, val]) =>
          `<span class="trial-target" style="--medal:${MEDAL_META[tier].color}"><b>${MEDAL_META[tier].short}</b>${formatTrialThreshold(selected.objective, val)}</span>`,
      )
      .join("");

    const tierMeta = TRIAL_TIERS.find((t) => t.tier === selected.tier)!;
    this.startBtn.disabled = !tierUnlocked;
    this.startBtn.textContent = tierUnlocked
      ? `开始考核 · ${selected.id} ${selected.name}`
      : `需累计 ${tierMeta.unlockMedals} 枚奖牌解锁 ${selected.tier} 级（当前 ${total}）`;
  }
}
