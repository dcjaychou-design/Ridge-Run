import type { AudioController } from "../audio/AudioController";
import { stormThemeFor } from "../chase";
import { MAPS, themeAtStage } from "../physics/maps";
import type { GameSave } from "../types";
import { byId } from "./dom";
import { closeOverlay, isOverlayOpen, openOverlay } from "./Overlays";

export interface ActionHallCallbacks {
  onStartRoguelite: () => void;
  onStartChase: () => void;
  onOpenChallenge: () => void;
}

/**
 * Secondary drawer grouping special operations (500m Roguelite Expedition,
 * Storm Chase, and Rival/Pack Challenge queue) so the home ridge stays uncluttered.
 */
export class ActionHallModal {
  private readonly root = byId("actionHallOverlay");
  private readonly closeBtn = byId<HTMLButtonElement>("actionHallCloseBtn");
  private readonly mapNote = byId("actionHallMapNote");
  private readonly rogueliteMeta = byId("rogueliteBtnMeta");
  private readonly chaseMeta = byId("chaseBtnMeta");
  private readonly chaseTitle = byId("chaseCardTitle");

  private readonly save: GameSave;
  private readonly audio: AudioController;
  private readonly cb: ActionHallCallbacks;

  constructor(save: GameSave, audio: AudioController, cb: ActionHallCallbacks) {
    this.save = save;
    this.audio = audio;
    this.cb = cb;

    byId("actionHallBtn").addEventListener("click", () => this.open());
    this.closeBtn.addEventListener("click", () => this.close());
    this.root.addEventListener("click", (event) => {
      if (event.target === this.root) this.close();
    });
    byId("rogueliteStartBtn").addEventListener("click", () => {
      this.close();
      this.cb.onStartRoguelite();
    });
    byId("chaseStartBtn").addEventListener("click", () => {
      this.close();
      this.cb.onStartChase();
    });
    byId("challengeBtn").addEventListener("click", () => {
      this.close();
      this.cb.onOpenChallenge();
    });
  }

  get isOpen(): boolean {
    return isOverlayOpen(this.root);
  }

  open(): void {
    this.audio.ensure();
    this.audio.select();
    this.sync();
    openOverlay(this.root, this.closeBtn);
  }

  close(): void {
    if (!this.isOpen) return;
    closeOverlay(this.root);
  }

  sync(): void {
    const mapId = this.save.selectedMap;
    const map = MAPS[mapId];
    const storm = stormThemeFor(themeAtStage(mapId, 0));
    const rogueBest = this.save.mapRogueliteBests[mapId] ?? 0;
    const chaseBest = this.save.mapChaseBests[mapId] ?? 0;

    this.mapNote.textContent = `当前出征赛区：${map.name} · 特别行动独立记榜，不污染常规 PB 与每日/冲刺榜`;
    this.rogueliteMeta.textContent = rogueBest > 0
      ? `${map.name}远征最佳 ${rogueBest}m · 每 500m 词条三选一`
      : `${map.name}尚未记录 · 24 张三档流派卡自由构筑`;
    this.chaseTitle.textContent = `暴风雪追击 · ${storm.name}`;
    this.chaseMeta.textContent = chaseBest > 0
      ? `${map.name}追击最佳 ${chaseBest}m · 吞没 0.8s 判失联`
      : `${map.name}尚未记录 · 甩开身后的${storm.name}`;
  }
}
