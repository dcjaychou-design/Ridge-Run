import { CAMERA_WIDTH_STEP } from "../constants";
import type { BoostPosition, GameState, RunMode } from "../types";
import { clamp } from "../utils";
import { byId } from "../ui/dom";

const BOOST_KEYS = ["ShiftLeft", "ShiftRight", "KeyW", "ArrowUp"];
const BOOST_DRAG_THRESHOLD_PX = 24;
const RESTART_CONFIRM_WINDOW_MS = 1400;

export interface InputCallbacks {
  getState: () => GameState;
  isGarageOpen: () => boolean;
  closeGarage: () => void;
  cycleGarage: (delta: -1 | 1) => void;
  isMapOpen: () => boolean;
  closeMap: () => void;
  cycleMap: (direction: -1 | 1) => void;
  isTitleOpen: () => boolean;
  closeTitle: () => void;
  isNoticeOpen: () => boolean;
  closeNotice: () => void;
  openNotice: () => void;
  isChallengeOpen: () => boolean;
  closeChallenge: () => void;
  isPosterOpen: () => boolean;
  closePoster: () => void;
  isActionHallOpen?: () => boolean;
  closeActionHall?: () => void;
  isTrialsOpen?: () => boolean;
  closeTrials?: () => void;
  isDraftOpen?: () => boolean;
  selectDraftIndex?: (index: number) => void;
  isInstantRestartMode?: () => boolean;
  toggleTuning: () => void;
  startRun: (mode?: RunMode) => void;
  pauseGame: () => void;
  resumeGame: () => void;
  goHome: () => void;
  openGarage: () => void;
  ensureAudio: () => void;
  toggleMuted: () => void;
  toggleFullscreen: () => void;
  stepCameraWidth: (delta: number) => void;
  showRestartConfirm: () => void;
  onBoostMove?: (position: BoostPosition) => void;
}

export function isFormControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/**
 * Coordinates keyboard shortcuts, form-control / overlay focus guards,
 * 1.4s double-tap restart protection, and multi-touch pointer pedals.
 */
export class InputController {
  private readonly keys: Record<string, boolean> = Object.create(null) as Record<
    string,
    boolean
  >;
  private readonly touch = { gas: false, brake: false, boost: false };
  private drag?: { id: number; x: number; y: number; right: number; bottom: number; inset: number; lift: number; moved: boolean };
  private readonly pedalPointers = {
    gas: new Set<number>(),
    brake: new Set<number>(),
    boost: new Set<number>(),
  };
  private restartArmedAt: number | null = null;
  private readonly cb: InputCallbacks;

  constructor(callbacks: InputCallbacks) {
    this.cb = callbacks;
  }

  readGas(): boolean {
    return !!(
      this.keys["ArrowRight"] ||
      this.keys["KeyD"] ||
      this.keys["Space"] ||
      this.touch.gas
    );
  }

  readBrake(): boolean {
    return !!(this.keys["ArrowLeft"] || this.keys["KeyA"] || this.touch.brake);
  }

  readBoost(): boolean {
    return this.touch.boost || BOOST_KEYS.some(code => this.keys[code]);
  }

  disarmRestart(): void {
    this.restartArmedAt = null;
  }

  clearPressed(): void {
    this.drag = undefined;
    for (const name of ["gas", "brake", "boost"] as const) {
      this.touch[name] = false;
      this.pedalPointers[name].clear();
      byId(`${name}Btn`).classList.remove("is-pressed");
    }
    for (const key of Object.keys(this.keys)) this.keys[key] = false;
  }

  attach(): void {
    window.addEventListener("keydown", (event) => this.handleKeyDown(event), {
      passive: false,
    });
    window.addEventListener("keyup", (event) => this.handleKeyUp(event));
    window.addEventListener("blur", () => this.clearPressed());
    this.bindPedal(byId("gasBtn"), "gas");
    this.bindPedal(byId("brakeBtn"), "brake");
    const boost = byId("boostBtn");
    this.bindPedal(boost, "boost");
    boost.addEventListener("pointermove", event => {
      const drag = this.drag;
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < BOOST_DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      drag.inset = clamp(Math.round(drag.right - dx), 0, 210);
      drag.lift = clamp(Math.round(drag.bottom - dy), 16, 200);
      // Clamp to the thumb zone above the pedals, even across orientation changes.
      boost.style.setProperty("--boost-inset", `${drag.inset}px`);
      boost.style.setProperty("--boost-lift", `${drag.lift}px`);
    });
  }

  private syncPedalKeys(code: string): void {
    if (this.cb.getState() !== "playing") return;
    if (["ArrowRight", "KeyD", "Space"].includes(code)) {
      byId("gasBtn").classList.toggle("is-pressed", this.readGas());
    }
    if (BOOST_KEYS.includes(code)) byId("boostBtn").classList.toggle("is-pressed", this.readBoost());
    if (["ArrowLeft", "KeyA"].includes(code)) {
      byId("brakeBtn").classList.toggle("is-pressed", this.readBrake());
    }
  }

  private handleKeyDown(event: KeyboardEvent): void {
    const code = event.code;
    const target = event.target instanceof HTMLElement ? event.target : null;
    const targetTag = target?.tagName;
    const activatesButton =
      code === "Enter" || code === "NumpadEnter" || code === "Space";
    if (event.repeat) {
      if (targetTag === "BUTTON" && activatesButton) event.preventDefault();
      return;
    }

    if (this.cb.isDraftOpen?.()) {
      if (code === "Digit1" || code === "Numpad1") {
        event.preventDefault();
        this.cb.selectDraftIndex?.(0);
      } else if (code === "Digit2" || code === "Numpad2") {
        event.preventDefault();
        this.cb.selectDraftIndex?.(1);
      } else if (code === "Digit3" || code === "Numpad3") {
        event.preventDefault();
        this.cb.selectDraftIndex?.(2);
      }
      return;
    }

    if (this.cb.isGarageOpen()) {
      if (code === "Escape" || code === "KeyG") {
        event.preventDefault();
        this.cb.closeGarage();
      } else if (code === "ArrowLeft") {
        event.preventDefault();
        this.cb.cycleGarage(-1);
      } else if (code === "ArrowRight") {
        event.preventDefault();
        this.cb.cycleGarage(1);
      }
      return;
    }

    if (code === "Tab") return;

    if (this.cb.isMapOpen()) {
      if (code === "Escape") {
        event.preventDefault();
        this.cb.closeMap();
      } else if (!isFormControl(target) && (code === "ArrowLeft" || code === "ArrowRight")) {
        event.preventDefault();
        this.cb.cycleMap(code === "ArrowLeft" ? -1 : 1);
      }
      return;
    }

    if (this.cb.isTitleOpen()) {
      if (code === "Escape") {
        event.preventDefault();
        this.cb.closeTitle();
      }
      return;
    }

    if (this.cb.isNoticeOpen()) {
      const focusOnTab =
        document.activeElement instanceof HTMLElement &&
        document.activeElement.classList.contains("notice-tab");
      if (code === "Escape") {
        event.preventDefault();
        this.cb.closeNotice();
      } else if (
        (code === "Enter" || code === "NumpadEnter") &&
        !focusOnTab
      ) {
        event.preventDefault();
        this.cb.closeNotice();
      }
      return;
    }

    const challengeOpen = this.cb.isChallengeOpen();
    const posterOpen = this.cb.isPosterOpen();
    const actionHallOpen = Boolean(this.cb.isActionHallOpen?.());
    const trialsOpen = Boolean(this.cb.isTrialsOpen?.());
    if (challengeOpen || posterOpen || actionHallOpen || trialsOpen) {
      if (code === "Escape") {
        event.preventDefault();
        if (posterOpen) this.cb.closePoster();
        else if (challengeOpen) this.cb.closeChallenge();
        else if (trialsOpen) this.cb.closeTrials?.();
        else this.cb.closeActionHall?.();
      }
      return;
    }

    if (targetTag === "SUMMARY" && activatesButton) return;

    const state = this.cb.getState();
    if (isFormControl(event.target)) {
      if (code === "Escape") {
        if (state === "paused") {
          event.preventDefault();
          this.cb.resumeGame();
        } else if (event.target instanceof HTMLElement) {
          event.target.blur();
        }
      }
      return;
    }

    if (code === "Backquote") {
      event.preventDefault();
      this.cb.toggleTuning();
      return;
    }

    if (code === "KeyN" && state === "intro") {
      event.preventDefault();
      this.cb.openNotice();
      return;
    }

    if (
      state === "intro" &&
      ["Enter", "Space", "KeyD", "ArrowRight"].includes(code)
    ) {
      if (
        (targetTag === "BUTTON" && activatesButton) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      this.cb.startRun("standard");
      if (code !== "Enter" && this.cb.getState() === "playing") {
        this.keys[code] = true;
        this.syncPedalKeys(code);
      }
      return;
    }
    if (code === "Enter" && state === "over" && targetTag !== "BUTTON") {
      event.preventDefault();
      this.cb.startRun();
      return;
    }
    if (code === "Enter" && state === "paused" && targetTag !== "BUTTON") {
      event.preventDefault();
      this.cb.resumeGame();
      return;
    }
    if (code === "KeyM") {
      event.preventDefault();
      this.cb.ensureAudio();
      this.cb.toggleMuted();
      return;
    }
    if (code === "KeyF") {
      event.preventDefault();
      this.cb.toggleFullscreen();
      return;
    }
    if (state === "intro" || state === "playing" || state === "paused") {
      if (code === "BracketLeft" || code === "Minus") {
        event.preventDefault();
        this.cb.stepCameraWidth(-CAMERA_WIDTH_STEP);
        return;
      }
      if (code === "BracketRight" || code === "Equal") {
        event.preventDefault();
        this.cb.stepCameraWidth(CAMERA_WIDTH_STEP);
        return;
      }
    }
    if (code === "KeyP" || code === "Escape") {
      if (state === "playing") {
        event.preventDefault();
        this.cb.pauseGame();
      } else if (state === "paused") {
        event.preventDefault();
        this.cb.resumeGame();
      }
      return;
    }
    if (code === "KeyR") {
      if (state === "paused" || state === "over") {
        event.preventDefault();
        this.cb.startRun();
      } else if (state === "playing") {
        event.preventDefault();
        if (this.cb.isInstantRestartMode?.()) {
          this.restartArmedAt = null;
          this.cb.startRun();
          return;
        }
        const now = performance.now();
        if (
          this.restartArmedAt !== null &&
          now - this.restartArmedAt <= RESTART_CONFIRM_WINDOW_MS
        ) {
          this.restartArmedAt = null;
          this.cb.startRun();
        } else {
          this.restartArmedAt = now;
          this.cb.showRestartConfirm();
        }
      }
      return;
    }
    if (code === "KeyH" && (state === "paused" || state === "over")) {
      event.preventDefault();
      this.cb.goHome();
      return;
    }
    if (code === "KeyG" && (state === "intro" || state === "over")) {
      event.preventDefault();
      this.cb.openGarage();
      return;
    }
    if (state === "playing" && targetTag === "BUTTON" && activatesButton) {
      if (target?.closest(".hud-tools")) return;
      if (code !== "Space") {
        event.preventDefault();
        return;
      }
    }
    if (
      state !== "playing" &&
      targetTag === "BUTTON" &&
      (code === "Space" || code === "Enter")
    ) {
      return;
    }
    if (
      ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(code)
    ) {
      event.preventDefault();
    }
    this.keys[code] = true;
    this.syncPedalKeys(code);
  }

  private handleKeyUp(event: KeyboardEvent): void {
    this.keys[event.code] = false;
    this.syncPedalKeys(event.code);
  }

  private bindPedal(button: HTMLElement, name: "gas" | "brake" | "boost"): void {
    const active = this.pedalPointers[name];
    const press = (event: PointerEvent): void => {
      if (this.cb.getState() !== "playing" || button.hidden) return;
      event.preventDefault();
      this.cb.ensureAudio();
      if (name === "boost" && !active.size && button.parentElement) {
        const bounds = button.parentElement.getBoundingClientRect();
        const rect = button.getBoundingClientRect();
        const right = clamp(bounds.right - rect.right, 0, bounds.width);
        const bottom = clamp(bounds.top - rect.bottom, 16, 200);
        this.drag = {
          id: event.pointerId, x: event.clientX, y: event.clientY,
          right, bottom, inset: Math.round(right), lift: Math.round(bottom), moved: false,
        };
      }
      active.add(event.pointerId);
      this.touch[name] = true;
      button.classList.add("is-pressed");
      try {
        button.setPointerCapture(event.pointerId);
      } catch (_) {
        /* pointer capture is best-effort */
      }
    };
    const release = (event?: PointerEvent): void => {
      if (event && event.pointerId != null) {
        if (this.drag?.id === event.pointerId) {
          if (this.drag.moved) this.cb.onBoostMove?.({ inset: this.drag.inset, lift: this.drag.lift });
          this.drag = undefined;
        }
        active.delete(event.pointerId);
        try {
          button.releasePointerCapture(event.pointerId);
        } catch (_) {
          /* already released */
        }
      } else {
        active.clear();
      }
      if (active.size === 0) {
        this.touch[name] = false;
        button.classList.toggle(
          "is-pressed",
          name === "gas" ? this.readGas() : name === "boost" ? this.readBoost() : this.readBrake(),
        );
      }
    };
    button.addEventListener("pointerdown", press);
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
    button.addEventListener("contextmenu", (event) => event.preventDefault());
  }
}
