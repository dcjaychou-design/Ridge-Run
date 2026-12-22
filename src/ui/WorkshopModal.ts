import type { AudioController } from "../audio/AudioController";
import { DAILY_FAIR_LEVEL, VEHICLES, VEHICLE_ORDER } from "../constants";
import { MAP_ORDER, MAPS } from "../physics/maps";
import type { GameSave } from "../types";
import {
  isWorkshopConfig, isWorkshopMask, isWorkshopSeed, MAX_WORKSHOP_MUTATORS,
  MAX_WORKSHOP_SEED, WORKSHOP_MODIFIERS, workshopLabels, workshopMutators, type WorkshopConfig,
} from "../workshop";
import { byId } from "./dom";
import { closeOverlay, isOverlayOpen, openOverlay } from "./Overlays";

function addOption(select: HTMLSelectElement, id: string, label: string): void {
  const option = document.createElement("option");
  option.value = id;
  option.textContent = label;
  select.appendChild(option);
}

/** Keeps a draft in the dialog, independent of the garage and developer tuning. */
export class WorkshopModal {
  private readonly root = byId("workshopOverlay");
  private readonly map = byId<HTMLSelectElement>("workshopMap");
  private readonly vehicle = byId<HTMLSelectElement>("workshopVehicle");
  private readonly rule = byId<HTMLSelectElement>("workshopRule");
  private readonly seed = byId<HTMLInputElement>("workshopSeed");
  private readonly grid = byId("workshopGrid");
  private readonly count = byId("workshopCount");
  private readonly status = byId("workshopStatus");
  private readonly clear = byId<HTMLButtonElement>("workshopClearBtn");
  private readonly buttons: HTMLButtonElement[] = [];
  private mask = 0;
  private readonly save: GameSave;
  private readonly audio: AudioController;

  constructor(save: GameSave, audio: AudioController, onStart: (config: WorkshopConfig) => void) {
    this.save = save;
    this.audio = audio;
    byId("workshopNote").textContent = `${MAP_ORDER.length} 张地图、${VEHICLE_ORDER.length} 款车均可临时借用 · 统一 Lv.${DAILY_FAIR_LEVEL} 与赛区推荐配件，不计入排行榜。`;
    for (const map of MAP_ORDER) addOption(this.map, map, MAPS[map].name);
    for (const id of VEHICLE_ORDER) addOption(this.vehicle, id, `#${VEHICLES[id].number} ${VEHICLES[id].name}`);
    for (const entry of WORKSHOP_MODIFIERS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "workshop-mod";
      const title = document.createElement("strong");
      title.textContent = entry.name;
      const hint = document.createElement("small");
      hint.textContent = entry.hint;
      button.appendChild(title);
      button.appendChild(hint);
      button.addEventListener("click", () => {
        const next = this.mask ^ entry.mask;
        if (!isWorkshopMask(next)) {
          audio.deny();
          return;
        }
        this.mask = next;
        audio.select();
        this.sync();
      });
      this.grid.appendChild(button);
      this.buttons.push(button);
    }

    byId("workshopCloseBtn").addEventListener("click", () => this.close());
    this.root.addEventListener("click", event => {
      if (event.target === this.root) this.close();
    });
    byId("workshopRandomBtn").addEventListener("click", () => {
      this.randomize();
      audio.select();
      this.sync();
    });
    this.clear.addEventListener("click", () => {
      this.mask = 0;
      audio.select();
      this.sync();
      this.buttons[0]?.focus();
    });
    this.seed.addEventListener("input", () => this.sync());
    byId("workshopForm").addEventListener("submit", event => {
      event.preventDefault();
      if (!this.isOpen) return;
      const config = {
        mapId: this.map.value, vehicleId: this.vehicle.value, seed: this.readSeed(),
        mutatorMask: this.mask, workshopSprint: this.rule.value === "sprint",
      };
      if (!isWorkshopConfig(config) || !["endless", "sprint"].includes(this.rule.value)) {
        audio.deny();
        this.sync();
        this.seed.focus();
        return;
      }
      this.close();
      onStart(config);
    });
  }

  get isOpen(): boolean {
    return isOverlayOpen(this.root);
  }

  open(): void {
    this.audio.ensure();
    this.audio.select();
    if (!this.map.value || !this.seed.value) {
      this.map.value = this.save.selectedMap;
      this.vehicle.value = this.save.selectedVehicle;
      this.rule.value = "endless";
      this.randomize();
    }
    this.sync();
    openOverlay(this.root, this.map);
  }

  close(): void {
    if (this.isOpen) closeOverlay(this.root);
  }

  private randomize(): void {
    this.seed.value = String(1 + Math.floor(Math.random() * MAX_WORKSHOP_SEED));
  }

  private readSeed(): number {
    const text = this.seed.value.trim();
    return /^\d{1,10}$/.test(text) ? Number(text) : NaN;
  }

  private sync(): void {
    const count = workshopLabels(this.mask).length;
    this.count.textContent = `奇观词条 · ${count} / ${MAX_WORKSHOP_MUTATORS}`;
    this.clear.disabled = count === 0;
    this.buttons.forEach((button, i) => {
      const active = Boolean(this.mask & WORKSHOP_MODIFIERS[i]!.mask);
      button.setAttribute("aria-pressed", String(active));
      button.disabled = !active && count === MAX_WORKSHOP_MUTATORS;
    });
    const valid = isWorkshopSeed(this.readSeed());
    this.seed.setAttribute("aria-invalid", String(!valid));
    const rules = workshopMutators(this.mask);
    this.status.dataset.tone = valid ? "" : "error";
    this.status.textContent = !valid ? `种子请输入 1 至 ${MAX_WORKSHOP_SEED} 的整数。`
      : rules.oneDropFuel && rules.doubleFuel ? "1 滴油优先：保留极速加成，不生成油桶。"
      : count === MAX_WORKSHOP_MUTATORS ? "已选满，取消一条即可更换。"
      : "相同种子可重现赛道，完赛后可分享战书。";
  }
}
