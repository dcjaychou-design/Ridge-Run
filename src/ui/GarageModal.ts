import {
  MAX_UPGRADE_LEVEL,
  UPGRADES,
  VEHICLES,
  VEHICLE_ORDER,
  upgradeCost,
} from "../constants";
import {
  LIVERIES, LIVERY_ORDER, countTrialMedals, equipLivery, isLiveryEarned, liveryProgressText, syncUnlockedLiveries,
} from "../liveries";
import { MAPS } from "../physics/maps";
import {
  MODS, PARTS, TIRES, deriveBuildStats, driveFactor, equipPart, isTire, partCost, recommendedParts,
} from "../physics/parts";
import { VehicleRenderer } from "../render/VehicleRenderer";
import type {
  EquippedParts,
  GameSave,
  LiveryId,
  MapId,
  PartId,
  UpgradeDefinition,
  UpgradeKey,
  VehicleConfig,
  VehicleId,
} from "../types";
import { clamp, formatCoins } from "../utils";
import { byId } from "./dom";
import { closeOverlay, openOverlay } from "./Overlays";

export type GarageActionKind = "upgrade" | "unlock" | "select" | "equip";

function vehicleUnlockProgress(save: GameSave, config: VehicleConfig) {
  if (config.unlockMedals !== undefined) {
    return { label: "考核奖牌", value: countTrialMedals(save.trialMedals), target: config.unlockMedals, unit: "枚" };
  }
  const mapId = config.unlockMap;
  return {
    label: mapId ? `${MAPS[mapId].name}最佳` : "常规赛最佳",
    value: mapId ? save.mapBests[mapId] ?? 0 : save.best,
    target: config.unlockBest,
    unit: "m",
  };
}

/** Only a confirmed garage action may buy a vehicle. Earned claims always take priority. */
export function unlockVehicle(save: GameSave, id: VehicleId): boolean {
  if (save.unlockedVehicles.includes(id)) return false;
  const config = VEHICLES[id];
  const { value, target } = vehicleUnlockProgress(save, config);
  if (value < target) {
    if (save.coins < config.unlockCoins) return false;
    save.coins -= config.unlockCoins;
  }
  save.unlockedVehicles = VEHICLE_ORDER.filter(key => key === id || save.unlockedVehicles.includes(key));
  return true;
}

export interface GarageCallbacks {
  /** The shared save object has already been mutated. */
  onAction: (kind: GarageActionKind) => void;
  onClose: () => void;
}

interface UpgradeRow {
  def: UpgradeDefinition;
  row: HTMLElement;
  pips: HTMLElement[];
  level: HTMLElement;
  cost: HTMLElement;
  button: HTMLButtonElement;
}

/**
 * The turntable and specs use the draft build. Only an explicit slot action
 * can spend coins or change the machine that leaves the garage.
 */
export class GarageModal {
  private readonly root = byId("garageOverlay");
  private readonly closeBtn = byId<HTMLButtonElement>("garageCloseBtn");
  private readonly doneBtn = byId<HTMLButtonElement>("garageDoneBtn");
  private readonly prevBtn = byId<HTMLButtonElement>("vehiclePrevBtn");
  private readonly nextBtn = byId<HTMLButtonElement>("vehicleNextBtn");
  private readonly tag = byId("garageVehicleTag");
  private readonly name = byId("garageVehicleName");
  private readonly tagline = byId("garageVehicleTagline");
  private readonly blurb = byId("garageVehicleBlurb");
  private readonly state = byId("garageVehicleState");
  private readonly specs = byId("garageVehicleSpecs");
  private readonly dots = byId("garageDots");
  private readonly upgradeList = byId("garageUpgradeList");
  private readonly upgradesBtn = byId("garageUpgradesBtn");
  private readonly partsBtn = byId("garagePartsBtn");
  private readonly liveriesBtn = byId("garageLiveriesBtn");
  private readonly partsPanel = byId("garageParts");
  private readonly liveriesPanel = byId("garageLiveries");
  private readonly partButtons = new Map<PartId, HTMLButtonElement>();
  private readonly liveryButtons = new Map<LiveryId, HTMLButtonElement>();
  private activeTab: "upgrades" | "parts" | "liveries" = "upgrades";
  private draft: EquippedParts;
  private draftLivery: LiveryId;
  private readonly modeNote = document.getElementById("garageModeNote");
  private readonly coinValue = byId("garageCoins");
  private readonly actionBtn = byId<HTMLButtonElement>("garageActionBtn");
  private readonly preview = byId<HTMLCanvasElement>("garagePreview");
  private readonly previewCtx = this.preview.getContext("2d");

  private readonly save: GameSave;
  private readonly callbacks: GarageCallbacks;
  private readonly renderer = new VehicleRenderer();
  private readonly rows: UpgradeRow[] = [];
  private readonly dotButtons: HTMLButtonElement[] = [];
  private index = 0;
  private openFlag = false;
  private previewDirty = true;
  private previewCssW = 0;
  private previewCssH = 0;
  private previewDpr = 1;
  private readonly reducedMotionQuery =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  constructor(save: GameSave, callbacks: GarageCallbacks) {
    this.save = save;
    this.callbacks = callbacks;
    this.draft = { ...save.equippedParts[save.selectedVehicle] };
    this.draftLivery = save.equippedLivery[save.selectedVehicle] ?? "factory";

    this.closeBtn.addEventListener("click", () => this.close());
    this.doneBtn.addEventListener("click", () => this.close());
    this.prevBtn.addEventListener("click", () => this.cycle(-1));
    this.nextBtn.addEventListener("click", () => this.cycle(1));
    this.actionBtn.addEventListener("click", () => this.runAction());
    this.upgradesBtn.addEventListener("click", () => this.showTab("upgrades"));
    this.partsBtn.addEventListener("click", () => this.showTab("parts"));
    this.liveriesBtn.addEventListener("click", () => this.showTab("liveries"));
    for (const part of [...TIRES, ...MODS]) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.part = part;
      button.textContent = PARTS[part].name;
      button.addEventListener("click", () => {
        if (isTire(part)) this.draft.tire = part;
        else this.draft.mod = part;
        this.renderBuild();
      });
      this.partButtons.set(part, button);
      byId(isTire(part) ? "tireOptions" : "modOptions").appendChild(button);
    }
    for (const slot of ["tire", "mod"] as const) {
      byId(`${slot}EquipBtn`).addEventListener("click", () => {
        const part = this.draft[slot];
        const owned = this.save.unlockedParts.includes(part);
        if (!equipPart(this.save, this.currentId, part)) return;
        this.callbacks.onAction(owned ? "equip" : "unlock");
        this.render();
      });
    }
    const liveryList = byId("liveryOptions");
    for (const livery of LIVERY_ORDER) {
      const def = LIVERIES[livery];
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.livery = livery;
      const [c1, c2, c3] = def.palette.swatch;
      button.innerHTML = `<span class="livery-swatch" aria-hidden="true"><i style="background:${c1}"></i><i style="background:${c2}"></i><i style="background:${c3}"></i></span><span>${def.name}</span>`;
      button.addEventListener("click", () => {
        this.draftLivery = livery;
        this.renderBuild();
      });
      this.liveryButtons.set(livery, button);
      liveryList.appendChild(button);
    }
    byId("liveryEquipBtn").addEventListener("click", () => {
      if (!equipLivery(this.save, this.currentId, this.draftLivery)) return;
      this.callbacks.onAction("select");
      this.render();
    });
    window.addEventListener("resize", () => {
      this.previewDirty = true;
    });
    if (typeof document !== "undefined" && document.fonts) {
      document.fonts.ready
        .then(() => {
          this.previewDirty = true;
          if (this.openFlag) this.drawPreview(this.prefersReducedMotion ? 0 : performance.now() / 1000);
        })
        .catch(() => {});
    }

    for (const def of UPGRADES) {
      const row = document.createElement("div");
      row.className = "upgrade-row";
      row.dataset.key = def.key;
      row.innerHTML = `
        <div class="upgrade-name"><span>${def.label}</span><small>${def.english}</small></div>
        <div class="upgrade-core">
          <div class="upgrade-pips" aria-hidden="true">${Array.from(
            { length: MAX_UPGRADE_LEVEL },
            () => '<i class="upgrade-pip"></i>',
          ).join("")}</div>
          <p class="upgrade-effect">${def.blurb}</p>
        </div>
        <span class="upgrade-level">Lv.<b>1</b></span>
        <button class="upgrade-buy" type="button" aria-label="升级${def.label}">
          <span class="coin-mark" aria-hidden="true"></span>
          <span class="upgrade-cost">20</span>
          <span class="upgrade-max">MAX</span>
        </button>`;
      const buy = row.querySelector<HTMLButtonElement>(".upgrade-buy");
      if (!buy) throw new Error("upgrade button missing");
      buy.addEventListener("click", () => this.buyUpgrade(def.key));
      this.rows.push({
        def,
        row,
        pips: Array.from(row.querySelectorAll<HTMLElement>(".upgrade-pip")),
        level: row.querySelector<HTMLElement>(".upgrade-level")!,
        cost: row.querySelector<HTMLElement>(".upgrade-cost")!,
        button: buy,
      });
      this.upgradeList.appendChild(row);
    }

    for (const id of VEHICLE_ORDER) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = "vehicle-dot";
      dot.setAttribute("aria-label", VEHICLES[id].name);
      dot.addEventListener("click", () => {
        this.index = VEHICLE_ORDER.indexOf(id);
        this.resetDrafts();
        this.render();
      });
      this.dotButtons.push(dot);
      this.dots.appendChild(dot);
    }
  }

  get isOpen(): boolean {
    return this.openFlag;
  }

  get prefersReducedMotion(): boolean {
    return this.reducedMotionQuery?.matches ?? false;
  }

  get currentVehicle(): VehicleConfig {
    return VEHICLES[VEHICLE_ORDER[this.index]!];
  }

  open(modeNote?: string, mapId: MapId = this.save.selectedMap): void {
    syncUnlockedLiveries(this.save);
    this.index = Math.max(
      0,
      VEHICLE_ORDER.indexOf(this.save.selectedVehicle),
    );
    if (this.modeNote) {
      this.modeNote.textContent = modeNote ?? "";
      this.modeNote.hidden = !modeNote;
    }
    this.openFlag = true;
    this.previewDirty = true;
    const { tire, mod } = recommendedParts(mapId);
    byId("garageRecommendation").textContent = `${MAPS[mapId].name}推荐 · ${PARTS[tire].name} + ${PARTS[mod].name}`;
    byId("garageBody").scrollTop = 0;
    openOverlay(this.root, this.closeBtn);
    this.showTab("upgrades");
  }

  private resetDrafts(): void {
    this.draft = { ...this.save.equippedParts[this.currentId] };
    this.draftLivery = this.save.equippedLivery[this.currentId] ?? "factory";
  }

  private showTab(tab: "upgrades" | "parts" | "liveries"): void {
    this.activeTab = tab;
    this.upgradesBtn.setAttribute("aria-pressed", String(tab === "upgrades"));
    this.partsBtn.setAttribute("aria-pressed", String(tab === "parts"));
    this.liveriesBtn.setAttribute("aria-pressed", String(tab === "liveries"));
    byId("garageUpgrades").hidden = tab !== "upgrades";
    this.partsPanel.hidden = tab !== "parts";
    this.liveriesPanel.hidden = tab !== "liveries";
    byId("garageBuild").scrollTop = 0;
    this.resetDrafts();
    this.render();
  }

  close(): void {
    if (!this.openFlag) return;
    this.openFlag = false;
    closeOverlay(this.root);
    this.callbacks.onClose();
  }

  cycle(dir: number): void {
    if (!this.openFlag) return;
    const count = VEHICLE_ORDER.length;
    this.index = (this.index + dir + count) % count;
    this.resetDrafts();
    this.render();
  }

  tick(time: number): void {
    if (!this.openFlag) return;
    if (this.prefersReducedMotion) {
      if (this.previewDirty) this.drawPreview(0);
      return;
    }
    this.drawPreview(time);
  }

  private get currentId(): VehicleId {
    return VEHICLE_ORDER[this.index]!;
  }

  private isUnlocked(id: VehicleId): boolean {
    return this.save.unlockedVehicles.includes(id);
  }

  private render(): void {
    const config = this.currentVehicle;
    const unlocked = this.isUnlocked(config.id);
    const selected = this.save.selectedVehicle === config.id;
    const progress = vehicleUnlockProgress(this.save, config);

    this.name.textContent = config.name;
    this.tagline.textContent = config.tagline;
    this.blurb.textContent = config.blurb;

    if (selected) {
      this.state.textContent = "出战中 · 本车已完成整备";
      this.state.dataset.tone = "active";
    } else if (unlocked) {
      this.state.textContent = "已解锁 · 可立即切换";
      this.state.dataset.tone = "ready";
    } else {
      const { label, value, target, unit } = progress;
      this.state.textContent = value >= target
        ? `${label} ${target}${unit} 已达成`
        : `未解锁 · ${label} ${value} / ${target}${unit}`;
      this.state.dataset.tone = value >= target ? "ready" : "locked";
    }

    this.dotButtons.forEach((dot, i) => {
      dot.setAttribute("aria-pressed", String(i === this.index));
      dot.classList.toggle("is-active", i === this.index);
      dot.classList.toggle(
        "is-locked",
        !this.isUnlocked(VEHICLE_ORDER[i]!),
      );
    });

    if (this.activeTab === "upgrades") this.renderUpgrades(!unlocked);
    this.renderAction(config, unlocked, selected, progress);
    this.coinValue.textContent = formatCoins(this.save.coins);
    this.renderBuild();
  }

  private renderBuild(): void {
    const config = this.currentVehicle;
    const equipped = this.save.equippedParts[config.id];
    const currentLivery = this.save.equippedLivery[config.id] ?? "factory";
    const trying =
      this.draft.tire !== equipped.tire ||
      this.draft.mod !== equipped.mod ||
      this.draftLivery !== currentLivery;
    this.tag.textContent = `#${config.number} · ${config.englishName}${trying ? " · 试装中" : ""}`;
    const stats = deriveBuildStats(this.save.upgrades[config.id], this.draft);
    const wheelLabel = config.id === "crawler" ? "履带" : config.id === "moto" ? "2 轮"
      : config.id === "cargo" ? "2+1 轴" : `${config.wheelPositions.length * 2} 轮`;
    this.specs.innerHTML = [
      ["干地推力", `${Math.round(config.engineBase * driveFactor(stats, "ground"))} N`],
      ["巡航", `${Math.round(config.topSpeed * stats.topSpeedFactor * 3.6)} km/h`],
      ["油箱", String(stats.fuelCapacity)],
      ["轮组", wheelLabel],
    ].map(([label, value]) => `<span class="vehicle-spec"><small>${label}</small><b>${value}</b></span>`).join("");
    if (this.activeTab === "parts") {
      for (const [id, option] of this.partButtons) {
        const slot = isTire(id) ? "tire" : "mod";
        const mounted = equipped[slot] === id;
        option.setAttribute("aria-pressed", String(this.draft[slot] === id));
        option.setAttribute("aria-label", `${PARTS[id].name}${mounted ? "，已装配" : "，点选试装"}`);
        option.classList.toggle("is-mounted", mounted);
      }
      this.renderSlot("tire", equipped);
      this.renderSlot("mod", equipped);
    } else if (this.activeTab === "liveries") {
      this.renderLiveries(currentLivery);
    }
    this.drawPreview(this.prefersReducedMotion ? 0 : performance.now() / 1000);
  }

  private renderLiveries(equipped: LiveryId): void {
    const id = this.currentId;
    const vehicleLocked = !this.isUnlocked(id);
    for (const [livery, btn] of this.liveryButtons) {
      const earned = isLiveryEarned(this.save, id, livery);
      const mounted = equipped === livery;
      btn.setAttribute("aria-pressed", String(this.draftLivery === livery));
      btn.classList.toggle("is-mounted", mounted);
      btn.classList.toggle("is-locked", !earned);
      btn.setAttribute(
        "aria-label",
        `${LIVERIES[livery].name}${mounted ? "，已装配" : earned ? "，点选预览" : "，未解锁，可预览"}`,
      );
    }
    const chosen = this.draftLivery;
    const def = LIVERIES[chosen];
    const earned = isLiveryEarned(this.save, id, chosen);
    const mounted = equipped === chosen;
    byId("liveryBlurb").textContent = `${def.name}（${def.english}）· ${def.blurb}`;
    byId("liveryProgress").textContent = liveryProgressText(this.save, id, chosen);
    const actionBtn = byId<HTMLButtonElement>("liveryEquipBtn");
    actionBtn.disabled = vehicleLocked || !earned || mounted;
    actionBtn.textContent = vehicleLocked
      ? "请先解锁车辆"
      : mounted
        ? "当前已装配"
        : earned
          ? `免费切换为「${def.name}」`
          : "未达到解锁条件（仅预览）";
  }

  private renderSlot(slot: keyof EquippedParts, equipped: EquippedParts): void {
    const id = this.draft[slot];
    const { name, effect, unlock } = PARTS[id];
    const cost = partCost(this.save, id);
    const owned = this.save.unlockedParts.includes(id);
    const mounted = equipped[slot] === id;
    const locked = !this.isUnlocked(this.currentId);
    const button = byId<HTMLButtonElement>(`${slot}EquipBtn`);
    byId(`${slot}Effect`).textContent = effect;
    const progress = byId(`${slot}Progress`);
    const unit = unlock?.label.endsWith("里程") ? "m" : "";
    progress.textContent = !owned && unlock
      ? `${unlock.label} ${Math.min(unlock.progress(this.save), unlock.target)} / ${unlock.target}${unit} · 达成后免费解锁`
      : "";
    button.disabled = locked || mounted || this.save.coins < cost;
    const action = mounted ? "已装配" : owned ? "免费换装" : cost === 0 ? "免费解锁并装配" : `${cost} 金币解锁并装配`;
    button.textContent = locked ? `请先解锁车辆${cost ? ` · 配件 ${cost} 金币` : ""}` : action;
    button.setAttribute("aria-label", `${name}，${button.textContent}`);
  }

  private renderUpgrades(locked: boolean): void {
    const levels = this.save.upgrades[this.currentId];
    for (const row of this.rows) {
      const level = levels[row.def.key];
      const maxed = level >= MAX_UPGRADE_LEVEL;
      const cost = upgradeCost(level);
      row.pips.forEach((pip, i) => {
        pip.classList.toggle("is-on", i < level);
        pip.classList.toggle("is-next", i === level && !maxed);
      });
      row.level.innerHTML = `Lv.<b>${level}</b>`;
      row.cost.textContent = String(cost);
      row.button.disabled = locked || maxed || this.save.coins < cost;
      row.button.classList.toggle("is-max", maxed);
      row.button.classList.toggle(
        "is-affordable",
        !locked && !maxed && this.save.coins >= cost,
      );
      row.button.setAttribute(
        "aria-label",
        locked
          ? `解锁车辆后可改装${row.def.label}`
          : maxed
            ? `${row.def.label}已满级`
            : `升级${row.def.label}，花费 ${cost} 金币`,
      );
      row.row.classList.toggle("is-max", maxed);
      row.row.classList.toggle("is-locked", locked);
      row.row.classList.toggle(
        "is-poor",
        !locked && !maxed && this.save.coins < cost,
      );
    }
  }

  private renderAction(
    config: VehicleConfig,
    unlocked: boolean,
    selected: boolean,
    { value, target, unit }: ReturnType<typeof vehicleUnlockProgress>,
  ): void {
    const button = this.actionBtn;
    button.disabled = false;
    button.dataset.action = "none";
    button.classList.remove("is-disabled");

    if (selected) {
      button.textContent = "本车出战中";
      button.disabled = true;
      button.classList.add("is-disabled");
      return;
    }
    if (unlocked) {
      button.textContent = "切换至该车";
      button.dataset.action = "select";
      return;
    }
    if (value >= target) {
      button.textContent = "条件达成 · 免费解锁";
      button.dataset.action = "unlock-free";
      return;
    }
    if (this.save.coins >= config.unlockCoins) {
      button.textContent = `解锁车辆 · ${config.unlockCoins} 金币`;
      button.dataset.action = "unlock";
      return;
    }
    button.textContent = `未解锁 · ${target}${unit} 或 ${config.unlockCoins} 金币`;
    button.disabled = true;
    button.classList.add("is-disabled");
  }

  private runAction(): void {
    const config = this.currentVehicle;
    if (this.isUnlocked(config.id)) {
      if (this.save.selectedVehicle === config.id) return;
      this.save.selectedVehicle = config.id;
      this.callbacks.onAction("select");
      this.render();
      return;
    }

    if (!unlockVehicle(this.save, config.id)) return;
    this.save.selectedVehicle = config.id;
    this.callbacks.onAction("unlock");
    this.render();
  }

  private buyUpgrade(key: UpgradeKey): void {
    if (!this.isUnlocked(this.currentId)) return;
    const levels = this.save.upgrades[this.currentId];
    const level = levels[key];
    if (level >= MAX_UPGRADE_LEVEL) return;
    const cost = upgradeCost(level);
    if (this.save.coins < cost) return;
    this.save.coins -= cost;
    levels[key] = clamp(level + 1, 1, MAX_UPGRADE_LEVEL);
    this.callbacks.onAction("upgrade");
    this.render();
  }

  private drawPreview(time: number): void {
    const ctx = this.previewCtx;
    if (!ctx) return;
    if (this.previewDirty || this.previewCssW < 2 || this.previewCssH < 2) {
      const rect = this.preview.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      this.previewCssW = rect.width;
      this.previewCssH = rect.height;
      this.previewDpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(rect.width * this.previewDpr));
      const height = Math.max(1, Math.round(rect.height * this.previewDpr));
      if (this.preview.width !== width || this.preview.height !== height) {
        this.preview.width = width;
        this.preview.height = height;
      }
      this.previewDirty = false;
    }
    ctx.setTransform(this.previewDpr, 0, 0, this.previewDpr, 0, 0);
    ctx.clearRect(0, 0, this.previewCssW, this.previewCssH);
    this.renderer.drawPreview(
      ctx,
      this.previewCssW,
      this.previewCssH,
      this.currentVehicle,
      time,
      { upgrades: this.save.upgrades[this.currentId], parts: this.draft, livery: this.draftLivery },
    );
  }
}
