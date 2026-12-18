import { GRAVITY } from "../constants";
import { clamp } from "../utils";

export interface LiveTuning {
  gravity: number;
  engineMult: number;
  topSpeedMult: number;
  springMult: number;
  damperMult: number;
  airControlMult: number;
  fuelBurnMult: number;
  terrainScale: number;
}

export interface TuningFieldSpec {
  key: keyof LiveTuning;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
}

export const DEFAULT_LIVE_TUNING: Readonly<LiveTuning> = Object.freeze({
  gravity: GRAVITY,
  engineMult: 1,
  topSpeedMult: 1,
  springMult: 1,
  damperMult: 1,
  airControlMult: 1,
  fuelBurnMult: 1,
  terrainScale: 1,
});

export const TUNING_FIELDS: readonly TuningFieldSpec[] = [
  { key: "topSpeedMult", label: "巡航极速倍率", unit: "×", min: 0.6, max: 1.5, step: 0.05, defaultValue: 1 },
  { key: "engineMult", label: "引擎推力倍率", unit: "×", min: 0.6, max: 1.6, step: 0.05, defaultValue: 1 },
  { key: "gravity", label: "重力加速度", unit: "m/s²", min: 6.5, max: 13.5, step: 0.2, defaultValue: GRAVITY },
  { key: "springMult", label: "悬挂刚度倍率", unit: "×", min: 0.5, max: 1.8, step: 0.05, defaultValue: 1 },
  { key: "damperMult", label: "悬挂阻尼倍率", unit: "×", min: 0.5, max: 1.8, step: 0.05, defaultValue: 1 },
  { key: "airControlMult", label: "空中控姿力度", unit: "×", min: 0.5, max: 1.6, step: 0.05, defaultValue: 1 },
  { key: "fuelBurnMult", label: "燃油消耗倍率", unit: "×", min: 0.4, max: 1.8, step: 0.05, defaultValue: 1 },
  { key: "terrainScale", label: "地形起伏幅度", unit: "×", min: 0.6, max: 1.4, step: 0.05, defaultValue: 1 },
];

const current: LiveTuning = { ...DEFAULT_LIVE_TUNING };
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function getLiveTuning(): Readonly<LiveTuning> {
  return current;
}

export function isLiveTuningModified(): boolean {
  return TUNING_FIELDS.some(
    (field) => Math.abs(current[field.key] - field.defaultValue) > 1e-6,
  );
}

export function setLiveTuningField<K extends keyof LiveTuning>(
  key: K,
  value: number,
): void {
  const spec = TUNING_FIELDS.find((f) => f.key === key);
  if (!spec || !Number.isFinite(value)) return;
  const clamped = Math.round(clamp(value, spec.min, spec.max) * 1000) / 1000;
  if (Math.abs(current[key] - clamped) < 1e-6) return;
  current[key] = clamped;
  notify();
}

export function applyLiveTuning(patch: Partial<LiveTuning>): void {
  let changed = false;
  for (const spec of TUNING_FIELDS) {
    const raw = patch[spec.key];
    if (typeof raw !== "number" || !Number.isFinite(raw)) continue;
    const clamped = Math.round(clamp(raw, spec.min, spec.max) * 1000) / 1000;
    if (Math.abs(current[spec.key] - clamped) > 1e-6) {
      current[spec.key] = clamped;
      changed = true;
    }
  }
  if (changed) notify();
}

export function resetLiveTuning(): void {
  if (!isLiveTuningModified()) return;
  Object.assign(current, DEFAULT_LIVE_TUNING);
  notify();
}

export function onLiveTuningChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function exportLiveTuningJson(cameraWidth?: number): string {
  return JSON.stringify(
    {
      ...current,
      ...(cameraWidth !== undefined ? { cameraWidth } : {}),
    },
    null,
    2,
  );
}
