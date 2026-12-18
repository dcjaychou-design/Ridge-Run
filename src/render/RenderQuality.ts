import type { RenderQualitySetting, RenderQualityTier } from "../types";

export interface RenderQualityProfile {
  tier: RenderQualityTier;
  maxDpr: number;
  mountainPixelBudget: number;
  filmGrain: boolean;
  groundGrain: boolean;
  rockStep: number;
  rockShadows: boolean;
  gravelEnabled: boolean;
  grassSpacing: number;
  maxSimSteps: number;
}

export const RENDER_QUALITY_ORDER: readonly RenderQualitySetting[] = [
  "auto",
  "high",
  "balanced",
  "lite",
];

export const RENDER_QUALITY_LABELS: Record<RenderQualitySetting, string> = {
  auto: "自动",
  high: "高清",
  balanced: "流畅",
  lite: "极速",
};

export const QUALITY_PROFILES: Record<RenderQualityTier, RenderQualityProfile> = {
  high: {
    tier: "high",
    maxDpr: 2,
    mountainPixelBudget: 4_000_000,
    filmGrain: true,
    groundGrain: true,
    rockStep: 1,
    rockShadows: true,
    gravelEnabled: true,
    grassSpacing: 0.28,
    maxSimSteps: 6,
  },
  balanced: {
    tier: "balanced",
    maxDpr: 1.5,
    mountainPixelBudget: 1_800_000,
    filmGrain: false,
    groundGrain: false,
    rockStep: 2,
    rockShadows: false,
    gravelEnabled: true,
    grassSpacing: 0.56,
    maxSimSteps: 6,
  },
  lite: {
    tier: "lite",
    maxDpr: 1.15,
    mountainPixelBudget: 950_000,
    filmGrain: false,
    groundGrain: false,
    rockStep: 4,
    rockShadows: false,
    gravelEnabled: false,
    grassSpacing: 1.1,
    maxSimSteps: 6,
  },
};

export function isRenderQualitySetting(value: unknown): value is RenderQualitySetting {
  return (
    value === "auto" ||
    value === "high" ||
    value === "balanced" ||
    value === "lite"
  );
}

export function nextQualitySetting(current: RenderQualitySetting): RenderQualitySetting {
  const idx = RENDER_QUALITY_ORDER.indexOf(current);
  return RENDER_QUALITY_ORDER[(idx + 1) % RENDER_QUALITY_ORDER.length] ?? "auto";
}

export function detectDefaultQualityTier(): RenderQualityTier {
  if (typeof window === "undefined") return "high";
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const narrow = Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 640;
  const touch = typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0;
  return coarse || (touch && narrow) ? "balanced" : "high";
}

export function resolveQualityProfile(
  setting: RenderQualitySetting,
  autoTier: RenderQualityTier = detectDefaultQualityTier(),
): RenderQualityProfile {
  const tier = setting === "auto" ? autoTier : setting;
  return QUALITY_PROFILES[tier];
}

/**
 * Watches active driving frame intervals and gently steps down quality under
 * sustained thermal throttling on mobile browsers without jittering back and forth.
 */
export class AdaptiveQualityMonitor {
  private autoTier: RenderQualityTier;
  private emaMs = 16.7;
  private slowStreak = 0;

  constructor(initialTier: RenderQualityTier = detectDefaultQualityTier()) {
    this.autoTier = initialTier;
  }

  get tier(): RenderQualityTier {
    return this.autoTier;
  }

  reset(initialTier: RenderQualityTier = detectDefaultQualityTier()): void {
    this.autoTier = initialTier;
    this.emaMs = 16.7;
    this.slowStreak = 0;
  }

  /** Feed raw frame interval in ms during active play; returns true if tier stepped down. */
  recordFrame(deltaMs: number): boolean {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0 || deltaMs > 120) return false;
    this.emaMs += (deltaMs - this.emaMs) * 0.08;
    if (this.emaMs > 25) {
      this.slowStreak++;
      if (this.slowStreak >= 75) {
        this.slowStreak = 0;
        if (this.autoTier === "high") {
          this.autoTier = "balanced";
          this.emaMs = 18;
          return true;
        }
        if (this.autoTier === "balanced") {
          this.autoTier = "lite";
          this.emaMs = 18;
          return true;
        }
      }
    } else {
      this.slowStreak = Math.max(0, this.slowStreak - 1);
    }
    return false;
  }
}
