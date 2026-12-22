import {
  TUNING_FIELDS,
  exportLiveTuningJson,
  getLiveTuning,
  isLiveTuningModified,
  onLiveTuningChange,
  resetLiveTuning,
  setLiveTuningField,
  type LiveTuning,
} from "../physics/tuning";
import type { TerrainSegmentKind } from "../types";

export interface TuningTelemetry {
  speedKmh: number;
  slopeDeg: number;
  segmentKind: TerrainSegmentKind;
  cameraWidth: number;
}

export interface TuningPanelDeps {
  getCameraWidth: () => number;
  onCopyResult: (ok: boolean) => void;
  onChange: () => void;
}

const SEGMENT_LABELS: Record<TerrainSegmentKind, string> = {
  rolling: "起伏丘陵",
  launch: "飞跃跳台",
  whoops: "节奏波浪",
  climb: "阶梯长坡",
  basin: "峡谷洼地",
  summitGap: "热流断谷",
  crater: "环形山陨坑",
  tunnel: "限高隧道",
};

/**
 * Non-blocking slide-out physics workshop (`~` key or Settings button).
 * Lets the player adjust driving feel live while running and copy the exact
 * JSON parameters back to code or AI collaborators.
 */
export class TuningPanel {
  private readonly root: HTMLElement | null;
  private readonly list: HTMLElement | null;
  private readonly status: HTMLElement | null;
  private readonly telemetry: HTMLElement | null;
  private readonly resetBtn: HTMLButtonElement | null;
  private readonly copyBtn: HTMLButtonElement | null;
  private readonly closeBtn: HTMLButtonElement | null;
  private readonly inputs = new Map<keyof LiveTuning, { range: HTMLInputElement; value: HTMLElement }>();
  private readonly deps: TuningPanelDeps;
  private openFlag = false;
  private lastTelemetryText = "";

  constructor(deps: TuningPanelDeps) {
    this.deps = deps;
    this.root = document.getElementById("tuningDrawer");
    this.list = document.getElementById("tuningList");
    this.status = document.getElementById("tuningStatus");
    this.telemetry = document.getElementById("tuningTelemetry");
    this.resetBtn = document.getElementById("tuningResetBtn") as HTMLButtonElement | null;
    this.copyBtn = document.getElementById("tuningCopyBtn") as HTMLButtonElement | null;
    this.closeBtn = document.getElementById("tuningCloseBtn") as HTMLButtonElement | null;

    if (this.list) {
      for (const spec of TUNING_FIELDS) {
        const row = document.createElement("label");
        row.className = "tuning-row";
        row.innerHTML = `
          <span class="tuning-row-head">
            <span>${spec.label}</span>
            <b class="tuning-val"></b>
          </span>
          <input class="fov-range tuning-range" type="range" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${spec.defaultValue}">`;
        const range = row.querySelector<HTMLInputElement>("input");
        const value = row.querySelector<HTMLElement>(".tuning-val");
        if (range && value) {
          range.addEventListener("input", () => {
            setLiveTuningField(spec.key, Number(range.value));
            this.deps.onChange();
          });
          this.inputs.set(spec.key, { range, value });
        }
        this.list.appendChild(row);
      }
    }

    this.resetBtn?.addEventListener("click", () => {
      resetLiveTuning();
      this.deps.onChange();
    });
    this.copyBtn?.addEventListener("click", () => {
      void this.copyConfig();
    });
    this.closeBtn?.addEventListener("click", () => this.close());
    onLiveTuningChange(() => this.sync());
    this.sync();
  }

  get isOpen(): boolean {
    return this.openFlag;
  }

  open(): void {
    if (!this.root) return;
    this.openFlag = true;
    this.root.hidden = false;
    this.sync();
  }

  close(): void {
    if (!this.root) return;
    this.openFlag = false;
    this.root.hidden = true;
  }

  toggle(): void {
    if (this.openFlag) this.close();
    else this.open();
  }

  sync(): void {
    const live = getLiveTuning();
    for (const spec of TUNING_FIELDS) {
      const pair = this.inputs.get(spec.key);
      if (!pair) continue;
      const v = live[spec.key];
      pair.range.value = String(v);
      const formatted = spec.unit === "×" ? `${v.toFixed(2)}×` : `${v.toFixed(1)} ${spec.unit}`;
      pair.value.textContent = formatted;
    }
    const modified = isLiveTuningModified();
    if (this.status) {
      this.status.textContent = modified
        ? "已启用自定义参数 · 本局不计入纪录与战书"
        : "默认标准参数 · 快捷键 ` 随时收起";
      this.status.dataset.modified = modified ? "true" : "false";
    }
    if (this.resetBtn) this.resetBtn.disabled = !modified;
  }

  updateTelemetry(info: TuningTelemetry): void {
    if (!this.openFlag || !this.telemetry) return;
    const text = `${Math.round(info.speedKmh)} km/h · 坡度 ${info.slopeDeg >= 0 ? "+" : ""}${info.slopeDeg.toFixed(0)}° · ${SEGMENT_LABELS[info.segmentKind]} · 视野 ${info.cameraWidth}m`;
    if (text !== this.lastTelemetryText) {
      this.lastTelemetryText = text;
      this.telemetry.textContent = text;
    }
  }

  private async copyConfig(): Promise<void> {
    const payload = exportLiveTuningJson(this.deps.getCameraWidth());
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(payload);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      const area = document.createElement("textarea");
      area.value = payload;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-9999px";
      document.body.appendChild(area);
      area.select();
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      area.remove();
    }
    this.deps.onCopyResult(copied);
  }
}
