export interface ViewportMetrics {
  width: number;
  height: number;
  offsetTop: number;
  portrait: boolean;
  touchDevice: boolean;
}

export interface FullscreenResult {
  active: boolean;
  supported: boolean;
  lockedLandscape: boolean;
}

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: string) => Promise<void>;
  unlock?: () => void;
};

/**
 * Measures true usable viewport bounds via `visualViewport` (so mobile browser
 * chrome and dynamic address bars never clip HUD or pedals) and handles
 * fullscreen + landscape orientation lock with graceful iOS/WebView fallback.
 */
export function readViewportMetrics(): ViewportMetrics {
  if (typeof window === "undefined") {
    return { width: 1280, height: 720, offsetTop: 0, portrait: false, touchDevice: false };
  }
  const vv = window.visualViewport;
  const width = Math.max(1, Math.round(vv?.width || window.innerWidth || 1));
  const height = Math.max(1, Math.round(vv?.height || window.innerHeight || 1));
  const offsetTop = Math.max(0, Math.round(vv?.offsetTop || 0));
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const touchDevice =
    coarse || (typeof navigator !== "undefined" && (navigator.maxTouchPoints ?? 0) > 0);
  return {
    width,
    height,
    offsetTop,
    portrait: width < height * 0.94,
    touchDevice,
  };
}

export function isFullscreenSupported(): boolean {
  if (typeof document === "undefined") return false;
  const el = document.documentElement as FullscreenElement | null;
  return Boolean(el && (el.requestFullscreen || el.webkitRequestFullscreen));
}

export function isFullscreenActive(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as FullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

export async function toggleFullscreenLandscape(touchDevice: boolean): Promise<FullscreenResult> {
  if (typeof document === "undefined") {
    return { active: false, supported: false, lockedLandscape: false };
  }
  const doc = document as FullscreenDocument;
  const el = document.documentElement as FullscreenElement | null;
  if (!el || (!el.requestFullscreen && !el.webkitRequestFullscreen)) {
    return { active: false, supported: false, lockedLandscape: false };
  }

  try {
    if (isFullscreenActive()) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
      try {
        (screen.orientation as LockableOrientation | undefined)?.unlock?.();
      } catch {
        /* orientation unlock is optional */
      }
      return { active: false, supported: true, lockedLandscape: false };
    }

    if (el.requestFullscreen) {
      await el.requestFullscreen({ navigationUI: "hide" } as FullscreenOptions);
    } else if (el.webkitRequestFullscreen) {
      await el.webkitRequestFullscreen();
    }

    let lockedLandscape = false;
    if (touchDevice) {
      try {
        const orient = screen.orientation as LockableOrientation | undefined;
        if (orient?.lock) {
          await orient.lock("landscape");
          lockedLandscape = true;
        }
      } catch {
        /* Some browsers disallow orientation lock even in fullscreen */
      }
    }
    return { active: true, supported: true, lockedLandscape };
  } catch {
    return { active: isFullscreenActive(), supported: false, lockedLandscape: false };
  }
}

export function applyViewportCss(app: HTMLElement, metrics: ViewportMetrics): void {
  app.style.setProperty("--app-w", `${metrics.width}px`);
  app.style.setProperty("--app-h", `${metrics.height}px`);
  app.style.setProperty("--app-top", `${metrics.offsetTop}px`);
  app.classList.toggle("is-touch", metrics.touchDevice);
  app.classList.toggle("is-portrait", metrics.portrait);
  app.classList.toggle("is-fullscreen", isFullscreenActive());
}
