import type { AudioController } from "../audio/AudioController";
import { countTrialMedals } from "../liveries";
import { MAP_ORDER, MAPS, isMapEarned } from "../physics/maps";
import { PARTS, recommendedParts } from "../physics/parts";
import { persistSave } from "../storage";
import type { GameSave, MapId } from "../types";
import { formatCoins, formatRaceTime } from "../utils";
import { byId } from "./dom";
import { closeOverlay, isOverlayOpen, openOverlay } from "./Overlays";

/** Only this explicit action can spend coins. Browsing never purchases a course. */
export function selectMap(save: GameSave, id: MapId, buy = false): boolean {
  const map = MAPS[id];
  if (!save.unlockedMaps.includes(id)) {
    if (!isMapEarned(id, save.best, countTrialMedals(save.trialMedals))) {
      if (!buy || save.coins < map.unlockCoins) return false;
      save.coins -= map.unlockCoins;
    }
    save.unlockedMaps = MAP_ORDER.filter(key => key === id || save.unlockedMaps.includes(key));
  }
  save.selectedMap = id;
  return true;
}

/** The sheet previews a draft. Arrows outside the sheet commit unlocked maps immediately. */
export class MapSelectModal {
  private readonly root = byId("mapOverlay");
  private readonly confirm = byId<HTMLButtonElement>("mapConfirmBtn");
  private readonly cards = new Map<MapId, HTMLButtonElement>();
  private readonly save: GameSave;
  private readonly audio: AudioController;
  private readonly onPreview: (id: MapId) => void;
  private preview: MapId;
  private beforeOpen: MapId;

  constructor(save: GameSave, audio: AudioController, onPreview: (id: MapId) => void) {
    this.save = save;
    this.audio = audio;
    this.onPreview = onPreview;
    this.preview = this.beforeOpen = save.selectedMap;
    const list = byId("mapList");
    for (const id of MAP_ORDER) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "map-card";
      card.style.setProperty("--accent", MAPS[id].accent);
      card.addEventListener("click", () => {
        card.focus({ preventScroll: true });
        this.show(id);
      });
      this.cards.set(id, card);
      list.appendChild(card);
    }
    byId("prevStageBtn").addEventListener("click", () => this.cycle(-1));
    byId("nextStageBtn").addEventListener("click", () => this.cycle(1));
    byId("mapSelectBtn").addEventListener("click", () => this.open());
    byId("mapCloseBtn").addEventListener("click", () => this.close());
    this.root.addEventListener("click", event => {
      if (event.target === this.root) this.close();
    });
    this.confirm.addEventListener("click", () => this.commit());
    this.bindSwipe();
    this.syncHome();
  }

  get isOpen(): boolean { return isOverlayOpen(this.root); }
  get mapId(): MapId { return this.preview; }
  get locked(): boolean { return !this.save.unlockedMaps.includes(this.preview); }

  private bindSwipe(): void {
    const home = byId("intro");
    let start: { id: number; x: number; y: number } | undefined;
    home.addEventListener("pointerdown", event => {
      if (!event.isPrimary || (event.target as Element)?.closest("button")) return;
      start = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });
    home.addEventListener("pointercancel", () => { start = undefined; });
    home.addEventListener("pointerup", event => {
      if (!start || event.pointerId !== start.id) return;
      const dx = event.clientX - start.x, dy = event.clientY - start.y;
      start = undefined;
      if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.5)) this.cycle(dx < 0 ? 1 : -1);
    });
  }

  syncHome(): void {
    const id = this.preview;
    const map = MAPS[id];
    byId("previewName").textContent = map.name;
    byId("previewStage").textContent = this.locked ? "未解锁" : "本图最佳";
    byId("previewBest").hidden = this.locked;
    byId("introBest").textContent = String(this.save.mapBests[id] ?? 0);
    byId("mapSelectBtn").style.setProperty("--accent", map.accent);
    byId("startLabel").textContent = this.locked ? "查看解锁" : "发车出发";
    byId("startBtn").title = this.locked ? "查看地图解锁条件" : "Enter 开始 · 按住 D 直接加速发车";
  }

  restoreSelection(): void {
    this.preview = this.save.selectedMap;
    this.syncHome();
  }

  cycle(direction: number): void {
    const index = (MAP_ORDER.indexOf(this.preview) + direction + MAP_ORDER.length) % MAP_ORDER.length;
    const id = MAP_ORDER[index]!;
    if (!this.isOpen && selectMap(this.save, id)) persistSave(this.save, true);
    this.show(id);
    if (this.isOpen) this.cards.get(id)?.focus();
  }

  open(id = this.preview): void {
    this.beforeOpen = this.preview;
    this.audio.ensure();
    this.audio.select();
    this.preview = id;
    this.syncHome();
    this.syncSheet();
    openOverlay(this.root);
    byId("intro").inert = true;
    this.cards.get(id)?.focus({ preventScroll: true });
    this.cards.get(id)?.scrollIntoView?.({ block: "nearest" });
    this.onPreview(id);
  }

  close(): void {
    if (!this.isOpen) return;
    byId("intro").inert = false;
    closeOverlay(this.root);
    this.preview = this.beforeOpen;
    this.syncHome();
    this.onPreview(this.preview);
  }

  private show(id: MapId): void {
    this.audio.ensure();
    this.audio.select();
    this.preview = id;
    this.syncHome();
    if (this.isOpen) this.syncSheet();
    this.onPreview(id);
  }

  private syncSheet(): void {
    const { save, preview } = this;
    byId("mapBalance").textContent = formatCoins(save.coins);
    for (const [id, card] of this.cards) {
      const map = MAPS[id];
      const owned = save.unlockedMaps.includes(id);
      const fastest = save.mapSprintBests[id];
      const threshold = map.unlockMedals !== undefined ? `${map.unlockMedals} 枚奖牌` : `${map.unlockBest}m`;
      card.setAttribute("aria-pressed", String(id === preview));
      card.classList.toggle("is-locked", !owned);
      card.innerHTML = `<span class="map-id">${map.english}</span>
        <strong>${map.name}</strong><span class="map-tags">${map.tags}</span>
        <span class="map-record">${owned ? `最佳 ${save.mapBests[id] ?? 0}m` : `未解锁 · ${threshold} / ${map.unlockCoins} 币`}</span>
        ${fastest ? `<span class="map-time">冲刺 ${formatRaceTime(fastest)}</span>` : ""}`;
    }
    const map = MAPS[preview];
    const medals = countTrialMedals(save.trialMedals);
    const earned = isMapEarned(preview, save.best, medals);
    byId("mapDetail").textContent = !this.locked || earned ? map.stages.join(" → ")
      : map.unlockMedals !== undefined
        ? `累计 ${map.unlockMedals} 枚考核奖牌免费解锁，或使用金币。已获 ${medals} 枚。`
        : `任意常规赛达到 ${map.unlockBest}m 免费解锁，或使用金币。当前最佳 ${save.best}m。`;
    const { tire, mod } = recommendedParts(preview);
    byId("mapRecommendation").textContent = `官方推荐 · ${PARTS[tire].name} + ${PARTS[mod].name}`;
    const short = map.unlockCoins - save.coins;
    this.confirm.disabled = this.locked && !earned && short > 0;
    this.confirm.textContent = !this.locked ? `选择${map.name}`
      : earned ? `免费解锁${map.name}`
      : short > 0 ? `还差 ${short} 金币` : `确认花 ${map.unlockCoins} 金币解锁${map.name}`;
  }

  private commit(): void {
    if (!this.isOpen) return;
    const locked = this.locked;
    if (!selectMap(this.save, this.preview, true)) return;
    persistSave(this.save, true);
    if (locked) this.audio.unlock();
    else this.audio.select();
    this.beforeOpen = this.preview;
    this.close();
  }
}
