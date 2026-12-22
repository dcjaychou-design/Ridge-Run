import {
  CAMERA_NITRO_PULLBACK,
  CAMERA_PORTRAIT_MAGNIFICATION,
  CAMERA_SPEED_PULLBACK,
  CAMERA_WIDTH_PRESETS,
  DEFAULT_CAMERA_WIDTH,
  MAX_CAMERA_WIDTH,
  MAX_LINEAR_SPEED,
  MIN_CAMERA_WIDTH,
} from "./constants";
import type { RunMutators } from "./physics/mutators";
import { heightAt } from "./physics/terrain";
import { gravityScale } from "./physics/trackProps";
import type { CameraState, CarState, GameState, ViewState } from "./types";
import { clamp, lerp, smoothstep } from "./utils";

export function clampCameraWidth(cameraWidth: number): number {
  if (!Number.isFinite(cameraWidth)) return DEFAULT_CAMERA_WIDTH;
  return clamp(Math.round(cameraWidth), MIN_CAMERA_WIDTH, MAX_CAMERA_WIDTH);
}

export function cameraWidthTag(width: number): string {
  const w = clampCameraWidth(width);
  if (w <= 33) return "特写近景";
  if (w <= 38) return w === DEFAULT_CAMERA_WIDTH ? "默认近景" : "标准近景";
  if (w <= 43) return "均衡中景";
  return "广角远景";
}

export function computeBaseScale(viewportWidth: number, cameraWidth: number): number {
  const targetWidth = clampCameraWidth(cameraWidth);
  const safeWidth = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1;
  return safeWidth / targetWidth;
}

export function computeZoomMultiplier(
  vx: number,
  nitroActive: boolean,
): number {
  // Ease into the wider lens so low-speed maneuvers don't pump the zoom.
  const speed = smoothstep(0, MAX_LINEAR_SPEED, Math.abs(vx));
  return (1 - speed * CAMERA_SPEED_PULLBACK) * (nitroActive ? 1 - CAMERA_NITRO_PULLBACK : 1);
}

export function effectiveCameraWidth(
  viewportWidth: number,
  scale: number,
  fallbackWidth = DEFAULT_CAMERA_WIDTH,
): number {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return fallbackWidth;
  if (!Number.isFinite(scale) || scale <= 0) return fallbackWidth;
  return Math.max(1, Math.round(viewportWidth / scale));
}

export function nextPresetCameraWidth(currentWidth: number): number {
  const current = clampCameraWidth(currentWidth);
  let nextIndex = CAMERA_WIDTH_PRESETS.findIndex((preset) => preset > current);
  if (nextIndex < 0) nextIndex = 0;
  return CAMERA_WIDTH_PRESETS[nextIndex]!;
}

export function computeTargetCamera(
  state: GameState,
  viewportWidth: number,
  viewportHeight: number,
  currentScale: number,
  baseScale: number,
  renderCar: Pick<CarState, "x" | "y" | "vx"> & Partial<Pick<CarState, "vy" | "contactCount">>,
  boosting: boolean,
  mutators?: Readonly<RunMutators>,
): CameraState {
  const safeScale = currentScale > 0 ? currentScale : baseScale;
  const visW = viewportWidth / safeScale;
  const visH = viewportHeight / safeScale;
  if (state === "intro") {
    return {
      x: renderCar.x - visW * 0.18,
      y: renderCar.y - visH * 0.15,
      scale: baseScale,
    };
  }
  const portrait = 1 - smoothstep(0.53, 0.88, viewportWidth / viewportHeight);
  const ground = heightAt(renderCar.x);
  // A long low-gravity arc can hide the entire track. Ease the lens back as
  // the car rises, keeping the normal ground-level framing on every map.
  const gravity = gravityScale() * (mutators?.gravityMult ?? 1) * (mutators?.airGravityMult ?? 1);
  const flight = renderCar.contactCount ? 0 : smoothstep(1, 8, ground - renderCar.y);
  const pullback = flight * clamp(1 - Math.sqrt(gravity), 0, 0.4);
  const zoom = computeZoomMultiplier(renderCar.vx, boosting) * (1 - pullback);
  const scale = baseScale * lerp(1, CAMERA_PORTRAIT_MAGNIFICATION, portrait) * zoom;
  // Limit the lead against both lenses during a resize or a zoom change.
  // Anticipate the slope beyond a lip before the car starts descending.
  const width = Math.min(visW, viewportWidth / scale);
  const look = clamp(renderCar.vx * 0.64, -width * 0.18, width * lerp(0.3, 0.27, portrait));
  const grade = heightAt(renderCar.x + look) - ground;
  const rise = grade * 0.32 + (renderCar.vy ?? 0) * 0.085 + visH * pullback * 0.4;
  return {
    x: renderCar.x + look + portrait * width * 0.03,
    y: renderCar.y - visH * 0.12 + clamp(rise, -visH * 0.09, visH * 0.14),
    scale,
  };
}

export function stepCameraState(
  camera: CameraState,
  target: CameraState,
  state: GameState,
  dt: number,
): void {
  if (!(dt > 0) || state === "paused") return;
  const intro = state === "intro";
  // Keep pace horizontally. Filter vertical suspension chatter separately,
  // and release the wide lens slowly when a nitro burst or landing ends.
  const followX = 1 - Math.exp(-dt * (intro ? 1.25 : 11));
  const followY = 1 - Math.exp(-dt * (intro ? 1.25 : 5.4));
  const zoomRate = intro ? 2.3 : target.scale < camera.scale ? 4.2 : 2.2;
  camera.x = lerp(camera.x, target.x, followX);
  camera.y = lerp(camera.y, target.y, followY);
  camera.scale = lerp(camera.scale, target.scale, 1 - Math.exp(-dt * zoomRate));
}

export function applyCameraView(
  view: ViewState,
  camera: CameraState,
  shake: number,
  time: number,
): void {
  // The simulation decays the impulse. Apply it only to the view and in
  // pixels, so high DPI, boost and stacked effects never amplify a landing.
  const amplitude = clamp(shake, 0, 1.25) / camera.scale;
  view.x = camera.x + Math.sin(time * 67) * amplitude * 1.6;
  view.y = camera.y + Math.cos(time * 51) * amplitude * 4;
  view.scale = camera.scale;
}
