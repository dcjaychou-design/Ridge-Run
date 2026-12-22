import {
  CURRENT_TERRAIN_VERSION,
  GHOST_CODE_PREFIX,
  GHOST_DISTANCE_OVERSHOOT,
  GHOST_MAX_FRAMES,
  GHOST_SAMPLE_INTERVAL,
  GHOST_SHARE_MAX_FRAMES,
  MAX_GHOST_DISTANCE,
  MAX_GHOST_STRIDE,
  MAX_SPRINT_MS,
  QR_CHALLENGE_PREFIX,
  SPRINT_DISTANCE,
  START_X,
  VEHICLE_ORDER,
} from "../constants";
import { MAP_ORDER, isMapId } from "../physics/maps";
import { dailyMapFor, dailySeedFor, dailyVehicleFor, isDateKey, sprintSeedFor } from "../daily";
import { isTerrainVersion } from "../physics/terrain";
import type { GhostMode, GhostRecord, MapId, TerrainVersion, VehicleId } from "../types";
import { clamp, lerp } from "../utils";
import { isSprintRecord, isWorkshopConfig, isWorkshopMask } from "../workshop";

export interface GhostFrame {
  x: number;
  y: number;
  angle: number;
}

export interface GhostPose extends GhostFrame {
  /** Horizontal speed in m/s between the two surrounding frames. */
  vx: number;
  /** True once the replay has reached its final stored frame. */
  finished: boolean;
}

export interface GhostMeta {
  mapId: MapId;
  mode: GhostMode;
  seed: number;
  terrainVersion?: TerrainVersion;
  dateKey?: string;
  vehicleId: VehicleId;
  mutatorMask?: number;
  workshopSprint?: boolean;
}

const WIRE_VERSION = 5;
const WIRE_MODES: readonly GhostMode[] = ["standard", "daily", "sprint", "chase", "workshop"];
const HEADER_SIZE = 23;
const DATE_BYTES = 10;
const MAX_WORKSHOP_QR_LENGTH = 38;
const MAX_PLAUSIBLE_STEP_X_COEFF = 120;
const MAX_PLAUSIBLE_STEP_Y_COEFF = 80;
const MIN_PLAUSIBLE_STEP_X = 60;
const MIN_PLAUSIBLE_STEP_Y = 40;

export function ghostTerrainVersion(record: GhostRecord): TerrainVersion {
  return record.terrainVersion ?? CURRENT_TERRAIN_VERSION;
}

function quantize(value: number, scale: number): number {
  return Math.round(value * scale);
}

/** Keep angles on the unit circle so deltas stay inside an int16. */
function normalizeAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function frameOf(x: number, y: number, angle: number): GhostFrame {
  return { x, y, angle: normalizeAngle(angle) };
}

function shortestAngle(delta: number): number {
  return Math.atan2(Math.sin(delta), Math.cos(delta));
}

/* ---------- recording ---------- */

/**
 * Samples the live car at 6.7 Hz and doubles sample stride on overflow so
 * arbitrarily long runs stay within the 1200-frame budget without drift,
 * compression, or truncated endings.
 */
export class GhostRecorder {
  private meta: GhostMeta | null = null;
  private samples: GhostFrame[] = [];
  private stride = 1;
  private since = GHOST_SAMPLE_INTERVAL;
  private elapsed = 0;

  reset(meta: GhostMeta): void {
    this.meta = { ...meta };
    this.samples = [];
    this.stride = 1;
    this.since = GHOST_SAMPLE_INTERVAL;
    this.elapsed = 0;
  }

  tick(dt: number, x: number, y: number, angle: number): void {
    if (!this.meta) return;
    const validDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    this.elapsed += validDt;
    if (this.samples.length === 0) {
      this.samples.push(frameOf(x, y, angle));
      this.since = 0;
      return;
    }
    if (validDt <= 0) return;

    this.since += validDt;
    let step = GHOST_SAMPLE_INTERVAL * this.stride;
    while (this.since + 1e-9 >= step) {
      if (this.samples.length >= GHOST_MAX_FRAMES) {
        if (this.stride * 2 > MAX_GHOST_STRIDE) break;
        const compacted: GhostFrame[] = [];
        for (let i = 0; i < this.samples.length; i += 2) {
          compacted.push(this.samples[i]!);
        }
        this.samples = compacted;
        this.stride *= 2;
        // Deduct the pre-compaction step so the new sample stays anchored at
        // index 600 * (2 * oldStep) = 1200 * oldStep with zero timing shift.
        this.since = Math.max(0, this.since - step);
        step = GHOST_SAMPLE_INTERVAL * this.stride;
        this.samples.push(frameOf(x, y, angle));
      } else {
        this.since = Math.max(0, this.since - step);
        this.samples.push(frameOf(x, y, angle));
      }
    }
  }

  finish(
    distance: number,
    x: number,
    y: number,
    angle: number,
  ): GhostRecord | null {
    if (!this.meta) return null;
    const final = frameOf(x, y, angle);
    const last = this.samples[this.samples.length - 1];
    const step = GHOST_SAMPLE_INTERVAL * this.stride;
    const lastSampleTime = Math.max(0, this.samples.length - 1) * step;
    const turned =
      !last ||
      Math.abs(
        Math.atan2(
          Math.sin(last.angle - final.angle),
          Math.cos(last.angle - final.angle),
        ),
      ) > 0.01;
    const moved =
      !last ||
      Math.abs(last.x - final.x) > 0.001 ||
      Math.abs(last.y - final.y) > 0.001 ||
      turned;
    const heldAfterSample =
      this.samples.length < GHOST_MAX_FRAMES &&
      this.elapsed - lastSampleTime > 0.001;

    if (!last) {
      this.samples.push(final);
    } else if (moved || heldAfterSample) {
      if (this.samples.length >= GHOST_MAX_FRAMES) {
        if (this.stride * 2 <= MAX_GHOST_STRIDE) {
          const compacted: GhostFrame[] = [];
          for (let i = 0; i < this.samples.length; i += 2) {
            compacted.push(this.samples[i]!);
          }
          this.samples = compacted;
          this.stride *= 2;
          this.samples.push(final);
        } else {
          this.samples[this.samples.length - 1] = final;
        }
      } else {
        this.samples.push(final);
      }
    }

    const duration = Math.round(this.elapsed * 1000) / 1000;
    return {
      version: 1,
      mode: this.meta.mode,
      mapId: this.meta.mapId,
      seed: this.meta.seed,
      ...(this.meta.mode === "workshop" ? {
        mutatorMask: this.meta.mutatorMask,
        workshopSprint: this.meta.workshopSprint,
      } : {}),
      terrainVersion: this.meta.terrainVersion ?? CURRENT_TERRAIN_VERSION,
      dateKey:
        this.meta.mode === "daily" || this.meta.mode === "sprint"
          ? this.meta.dateKey
          : undefined,
      vehicleId: this.meta.vehicleId,
      distance: Math.max(0, Math.round(distance)),
      frames: encodeFrames(this.samples),
      stride: this.stride,
      duration,
    };
  }
}

function encodeFrames(frames: GhostFrame[]): number[] {
  const out: number[] = [];
  let px = 0;
  let py = 0;
  let pa = 0;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    const qx = quantize(frame.x, 10);
    const qy = quantize(frame.y, 10);
    const qa = quantize(normalizeAngle(frame.angle), 100);
    if (i === 0) out.push(qx, qy, qa);
    else out.push(qx - px, qy - py, qa - pa);
    px = qx;
    py = qy;
    pa = qa;
  }
  return out;
}

/** Decode the flat delta array into absolute world-space frames. */
export function decodeGhostFrames(record: GhostRecord): GhostFrame[] {
  const data = record.frames;
  if (!Array.isArray(data) || data.length < 3) return [];
  const firstX = Number(data[0]);
  const firstY = Number(data[1]);
  const firstA = Number(data[2]);
  if (![firstX, firstY, firstA].every(Number.isFinite)) return [];

  const frames: GhostFrame[] = [
    { x: firstX / 10, y: firstY / 10, angle: firstA / 100 },
  ];
  let qx = firstX;
  let qy = firstY;
  let qa = firstA;
  const usable = data.length - (data.length % 3);
  for (let i = 3; i < usable; i += 3) {
    const dx = Number(data[i]);
    const dy = Number(data[i + 1]);
    const da = Number(data[i + 2]);
    if (![dx, dy, da].every(Number.isFinite)) return [];
    qx += dx;
    qy += dy;
    qa += da;
    if (Math.abs(qx) > 1e8 || Math.abs(qy) > 1e8 || Math.abs(qa) > 1e7) {
      return [];
    }
    frames.push({ x: qx / 10, y: qy / 10, angle: qa / 100 });
  }
  return frames;
}

/* ---------- playback ---------- */

export class GhostPlayback {
  readonly record: GhostRecord;
  private readonly frames: GhostFrame[];
  private readonly step: number;
  private readonly duration?: number;

  constructor(record: GhostRecord) {
    this.record = record;
    this.frames = decodeGhostFrames(record);
    const stride = Math.max(1, Math.floor(record.stride ?? 1));
    this.step = GHOST_SAMPLE_INTERVAL * stride;
    this.duration =
      typeof record.duration === "number" &&
      Number.isFinite(record.duration) &&
      record.duration >= 0
        ? record.duration
        : undefined;
  }

  get ready(): boolean {
    return this.frames.length > 0;
  }

  sample(time: number): GhostPose {
    const frames = this.frames;
    if (frames.length === 0) {
      return { x: START_X, y: 0, angle: 0, vx: 0, finished: true };
    }
    const clampedTime = Math.max(0, time);
    const lastIndex = frames.length - 1;
    if (lastIndex === 0) {
      const only = frames[0]!;
      const endTime = this.duration ?? 0;
      return {
        x: only.x,
        y: only.y,
        angle: only.angle,
        vx: 0,
        finished: clampedTime >= endTime,
      };
    }

    const penultimateTime = (lastIndex - 1) * this.step;
    const endTime =
      this.duration !== undefined
        ? Math.max(penultimateTime, this.duration)
        : lastIndex * this.step;

    if (clampedTime >= endTime) {
      const last = frames[lastIndex]!;
      return {
        x: last.x,
        y: last.y,
        angle: last.angle,
        vx: 0,
        finished: true,
      };
    }

    if (clampedTime >= penultimateTime) {
      const from = frames[lastIndex - 1]!;
      const to = frames[lastIndex]!;
      const tailStep = Math.max(1e-6, endTime - penultimateTime);
      const t = clamp((clampedTime - penultimateTime) / tailStep, 0, 1);
      return {
        x: lerp(from.x, to.x, t),
        y: lerp(from.y, to.y, t),
        angle: from.angle + shortestAngle(to.angle - from.angle) * t,
        vx: (to.x - from.x) / tailStep,
        finished: false,
      };
    }

    const position = clampedTime / this.step;
    const index = Math.min(lastIndex - 2, Math.floor(position));
    const from = frames[index]!;
    const to = frames[index + 1]!;
    const t = clamp(position - index, 0, 1);
    return {
      x: lerp(from.x, to.x, t),
      y: lerp(from.y, to.y, t),
      angle: from.angle + shortestAngle(to.angle - from.angle) * t,
      vx: (to.x - from.x) / this.step,
      finished: false,
    };
  }
}

/** Distance already covered by the ghost, capped at its recorded finish. */
export function ghostProgress(record: GhostRecord, pose: GhostPose): number {
  if (pose.finished) return record.distance;
  return clamp(pose.x - START_X, 0, record.distance);
}

/* ---------- compact URL-safe codec ---------- */

function fnv1a(bytes: ArrayLike<number>, end: number): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < end; i++) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(
      ...Array.from(bytes.subarray(i, Math.min(i + chunk, bytes.length))),
    );
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const base = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base + "=".repeat((4 - (base.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch (_) {
    return null;
  }
}

interface QuantFrame {
  x: number;
  y: number;
  angle: number;
}

function quantizeFrame(frame: GhostFrame): QuantFrame {
  return {
    x: quantize(frame.x, 10),
    y: quantize(frame.y, 10),
    angle: quantize(normalizeAngle(frame.angle), 100),
  };
}

function clampInt16(value: number): number {
  return clamp(Math.round(value), -32768, 32767);
}

function thinReplay(record: GhostRecord, absolute: GhostFrame[], maxFrames: number) {
  // The incoming record may already have been thinned: its frames then
  // represent `record.stride` sample ticks each. Keep that time base when
  // thinning again, otherwise a re-shared code replays too fast.
  const baseStride = Math.max(1, Math.floor(record.stride ?? 1));
  const thinStep = Math.max(1, Math.ceil(absolute.length / maxFrames));
  const encodedStride = clamp(baseStride * thinStep, 1, MAX_GHOST_STRIDE);
  const kept: GhostFrame[] = [];
  for (let i = 0; i < absolute.length; i += thinStep) kept.push(absolute[i]!);
  const trueLast = absolute[absolute.length - 1]!;
  const keptLast = kept[kept.length - 1]!;
  if (keptLast !== trueLast) {
    if (kept.length >= maxFrames) kept.pop();
    kept.push(trueLast);
  }
  if (thinStep > 1 && kept.length > 2) {
    let peakIdx = 0;
    for (let i = 1; i < absolute.length; i++) {
      if (absolute[i]!.x > absolute[peakIdx]!.x) peakIdx = i;
    }
    const peak = absolute[peakIdx]!;
    let keptMaxX = Number.NEGATIVE_INFINITY;
    for (const frame of kept) if (frame.x > keptMaxX) keptMaxX = frame.x;
    if (peak.x > keptMaxX) {
      const slot = clamp(Math.round(peakIdx / thinStep), 1, kept.length - 2);
      kept[slot] = peak;
    }
  }

  return { kept, encodedStride };
}

/** Shared local/share budget. Keep the original duration and the last partial tick. */
export function compactGhost(record: GhostRecord): GhostRecord {
  if (record.frames.length <= GHOST_SHARE_MAX_FRAMES * 3) return record;
  const absolute = decodeGhostFrames(record);
  const { kept, encodedStride } = thinReplay(record, absolute, GHOST_SHARE_MAX_FRAMES);
  return {
    ...record, frames: encodeFrames(kept), stride: encodedStride,
    duration: record.duration ?? (absolute.length - 1) * (record.stride ?? 1) * GHOST_SAMPLE_INTERVAL,
  };
}

/** A non-workshop code may never silently drop a workshop rule. */
function hasWorkshopRules(record: { mutatorMask?: unknown; workshopSprint?: unknown }): boolean {
  return (record.mutatorMask !== undefined && record.mutatorMask !== 0) ||
    (record.workshopSprint !== undefined && record.workshopSprint !== false);
}

/** Encoding, decoding and hydration must agree on the board's dated roster. */
function matchesRoster(record: GhostMeta): boolean {
  const { mode, mapId, vehicleId, seed, dateKey } = record;
  if (mode === "workshop") return isWorkshopConfig(record) && dateKey === undefined;
  if (hasWorkshopRules(record)) return false;
  if (!isMapId(mapId) || !VEHICLE_ORDER.includes(vehicleId)) return false;
  if (mode === "standard" || mode === "chase") return seed === 0;
  if ((mode !== "daily" && mode !== "sprint") || !isDateKey(dateKey)) return false;
  return seed === (mode === "daily" ? dailySeedFor(dateKey) : sprintSeedFor(dateKey)) &&
    mapId === dailyMapFor(seed, dateKey) && vehicleId === dailyVehicleFor(seed, dateKey);
}

function encodeBinary(record: GhostRecord, maxFrames: number): string {
  const absolute = decodeGhostFrames(record);
  if (!isTerrainVersion(ghostTerrainVersion(record)) || !isValidGhostPayload(record, absolute)) return "";

  const { kept, encodedStride } = thinReplay(record, absolute, maxFrames);
  const baseStride = record.stride ?? 1;
  const terrainVersion = ghostTerrainVersion(record);
  const hasDuration =
    typeof record.duration === "number" &&
    Number.isFinite(record.duration) &&
    record.duration >= 0;
  const bytes: number[] = [];
  const u8 = (value: number): void => {
    bytes.push(value & 0xff);
  };
  const u16 = (value: number): void => {
    u8(value);
    u8(value >>> 8);
  };
  const i16 = (value: number): void => {
    const v = clampInt16(value);
    u8(v & 0xff);
    u8((v >> 8) & 0xff);
  };
  const u32 = (value: number): void => {
    const v = value >>> 0;
    u8(v);
    u8(v >>> 8);
    u8(v >>> 16);
    u8(v >>> 24);
  };
  const i32 = (value: number): void => {
    const v = Math.round(value);
    u8(v & 0xff);
    u8((v >> 8) & 0xff);
    u8((v >> 16) & 0xff);
    u8((v >> 24) & 0xff);
  };

  u8(WIRE_VERSION);
  u8(WIRE_MODES.indexOf(record.mode));
  u32(record.seed);
  u8(VEHICLE_ORDER.indexOf(record.vehicleId));
  u16(encodedStride);
  u32(Math.max(0, Math.round(record.distance)));
  u16(kept.length);
  const duration = hasDuration ? record.duration! : (absolute.length - 1) * baseStride * GHOST_SAMPLE_INTERVAL;
  u32(clamp(Math.round(duration * 1000), 0, 0xffffffff));
  u8(terrainVersion);
  u8(MAP_ORDER.indexOf(record.mapId));
  u16(record.mutatorMask ?? 0);

  if (record.mode === "daily" || record.mode === "sprint") {
    for (let i = 0; i < DATE_BYTES; i++) u8(record.dateKey!.charCodeAt(i));
  } else if (record.mode === "workshop") {
    // Reuse the dated-event slot. Byte 0 is the rule (0 endless, 1 sprint),
    // the other nine bytes must be zero. Legacy records stay byte-identical.
    u8(record.workshopSprint ? 1 : 0);
    for (let i = 1; i < DATE_BYTES; i++) u8(0);
  }

  const quant = kept.map(quantizeFrame);
  let px = 0;
  let py = 0;
  let pa = 0;
  for (let i = 0; i < quant.length; i++) {
    const frame = quant[i]!;
    if (i === 0) {
      i32(frame.x);
      i32(frame.y);
      i16(frame.angle);
      px = frame.x;
      py = frame.y;
      pa = frame.angle;
    } else {
      const dx = clampInt16(frame.x - px);
      const dy = clampInt16(frame.y - py);
      const da = clampInt16(frame.angle - pa);
      i16(dx);
      i16(dy);
      i16(da);
      px += dx;
      py += dy;
      pa += da;
    }
  }

  const checksum = fnv1a(bytes, bytes.length) & 0xffff;
  u16(checksum);
  return toBase64Url(Uint8Array.from(bytes));
}

/** Serialise a lightweight target-only QR challenge code (`RRQ.`). */
export function encodeTargetChallengeCode(spec: {
  mapId: MapId;
  mode: GhostMode;
  vehicleId: VehicleId;
  distance: number;
  dateKey?: string;
  duration?: number;
  seed?: number;
  mutatorMask?: number;
  workshopSprint?: boolean;
}): string {
  if (!isMapId(spec.mapId) || !VEHICLE_ORDER.includes(spec.vehicleId)) return "";
  if (spec.mode === "workshop") {
    if (!isWorkshopConfig(spec)) return "";
    const score = spec.workshopSprint ? Math.round((spec.duration ?? 0) * 1000) : Math.floor(spec.distance);
    if (!Number.isFinite(score) || (spec.workshopSprint
      ? spec.distance !== SPRINT_DISTANCE || score < 100 || score > MAX_SPRINT_MS
      : score < 1 || score > MAX_GHOST_DISTANCE)) return "";
    const fields = [MAP_ORDER.indexOf(spec.mapId), VEHICLE_ORDER.indexOf(spec.vehicleId), spec.seed, spec.mutatorMask];
    const rule = spec.workshopSprint ? "t" : "d";
    const code = `${QR_CHALLENGE_PREFIX}w.${fields.map(n => n.toString(36)).join(".")}.${rule}${score.toString(36)}`;
    return code.length <= MAX_WORKSHOP_QR_LENGTH ? code : "";
  }
  if (hasWorkshopRules(spec) || spec.mode === "chase") return "";
  if (spec.mode === "standard" && spec.seed !== undefined && spec.seed !== 0) return "";
  if (spec.mode !== "standard") {
    if (spec.mode !== "daily" && spec.mode !== "sprint") return "";
    if (!isDateKey(spec.dateKey)) return "";
    const seed = spec.mode === "sprint" ? sprintSeedFor(spec.dateKey) : dailySeedFor(spec.dateKey);
    if (spec.seed !== undefined && spec.seed !== seed) return "";
    if (dailyMapFor(seed, spec.dateKey) !== spec.mapId || dailyVehicleFor(seed, spec.dateKey) !== spec.vehicleId) return "";
  }
  if (spec.mode === "sprint") {
    const ms = Math.round((spec.duration ?? 0) * 1000);
    if (spec.distance !== SPRINT_DISTANCE || !Number.isFinite(ms) || ms < 100 || ms > MAX_SPRINT_MS) return "";
    return `${QR_CHALLENGE_PREFIX}t.${spec.mapId}.${spec.dateKey}.${ms}`;
  }
  const dist = Math.floor(spec.distance);
  if (!Number.isFinite(dist) || dist < 1 || dist > MAX_GHOST_DISTANCE) return "";
  return spec.mode === "daily"
    ? `${QR_CHALLENGE_PREFIX}d.${spec.mapId}.${spec.dateKey}.${dist}`
    : `${QR_CHALLENGE_PREFIX}s.${spec.mapId}.${spec.vehicleId}.${dist}`;
}

/** Pull the first `RRQ.…` token out of a code, hash or full URL. */
export function extractTargetChallengeCode(input: string): string | null {
  if (typeof input !== "string" || input.length === 0) return null;
  let text = input.trim();
  try {
    text = decodeURIComponent(text);
  } catch (_) {
    /* keep raw text when not percent-encoded */
  }
  const start = text.indexOf(QR_CHALLENGE_PREFIX);
  if (start < 0) return null;
  const rest = text.slice(start + QR_CHALLENGE_PREFIX.length);
  const match = /^[A-Za-z0-9._-]+/.exec(rest);
  if (!match) return null;
  return `${QR_CHALLENGE_PREFIX}${match[0]}`;
}

/** Canonical lowercase base36 only: no signs, whitespace, padding or partial parses. */
function parseBase36(field: string): number {
  return /^(?:0|[1-9a-z][0-9a-z]*)$/.test(field) ? Number.parseInt(field, 36) : NaN;
}

function decodeWorkshopTarget(parts: string[]): GhostRecord | null {
  if (parts.length !== 6) return null;
  const mapId = MAP_ORDER[parseBase36(parts[1]!)];
  const vehicleId = VEHICLE_ORDER[parseBase36(parts[2]!)];
  const seed = parseBase36(parts[3]!);
  const mutatorMask = parseBase36(parts[4]!);
  const marker = parts[5]![0];
  if (marker !== "d" && marker !== "t") return null;
  const workshopSprint = marker === "t";
  const config = { mapId, vehicleId, seed, mutatorMask, workshopSprint };
  if (!isWorkshopConfig(config)) return null;
  const score = parseBase36(parts[5]!.slice(1));
  if (!Number.isFinite(score) || (workshopSprint
    ? score < 100 || score > MAX_SPRINT_MS
    : score < 1 || score > MAX_GHOST_DISTANCE)) return null;
  return {
    ...config, version: 1, mode: "workshop", terrainVersion: CURRENT_TERRAIN_VERSION, targetOnly: true, frames: [],
    ...(workshopSprint ? { distance: SPRINT_DISTANCE, duration: score / 1000 } : { distance: score }),
  };
}

/** Decode a lightweight QR target challenge (`RRQ.`) into a target-only GhostRecord. */
export function decodeTargetChallengeCode(input: string): GhostRecord | null {
  const token = extractTargetChallengeCode(input);
  if (!token) return null;
  const parts = token.slice(QR_CHALLENGE_PREFIX.length).split(".");
  const [kind, mapId, key, score] = parts;
  if (kind === "w") return token.length <= MAX_WORKSHOP_QR_LENGTH ? decodeWorkshopTarget(parts) : null;
  if (parts.length !== 4 || !isMapId(mapId) || !/^\d+$/.test(score!)) return null;
  const value = Number(score);
  if (kind === "t" ? value < 100 || value > MAX_SPRINT_MS : value < 1 || value > MAX_GHOST_DISTANCE) return null;
  const target = {
    version: 1, mapId, terrainVersion: CURRENT_TERRAIN_VERSION,
    frames: [] as number[], targetOnly: true,
  } as const;
  if (kind === "s") {
    if (!VEHICLE_ORDER.includes(key as VehicleId)) return null;
    return { ...target, mode: "standard", seed: 0, vehicleId: key as VehicleId, distance: value };
  }
  if ((kind !== "d" && kind !== "t") || !isDateKey(key)) return null;
  const seed = kind === "t" ? sprintSeedFor(key) : dailySeedFor(key);
  if (dailyMapFor(seed, key) !== mapId) return null;
  return {
    ...target, seed, dateKey: key, vehicleId: dailyVehicleFor(seed, key),
    ...(kind === "t"
      ? { mode: "sprint", distance: SPRINT_DISTANCE, duration: value / 1000 }
      : { mode: "daily", distance: value }),
  };
}

/** Serialise a record into a shareable `RR2.` ghost code (or `RRQ.` if target-only). */
export function encodeChallengeCode(record: GhostRecord): string {
  if (!Array.isArray(record.frames) || record.frames.length % 3 !== 0) return "";
  if (record.targetOnly) return record.frames.length === 0 ? encodeTargetChallengeCode(record) : "";
  const payload = encodeBinary(record, GHOST_SHARE_MAX_FRAMES);
  return payload ? `${GHOST_CODE_PREFIX}${payload}` : "";
}

export const encodeGhostCode = encodeChallengeCode;

/** Pull the first `RR2.…` token out of a code, hash or full URL. */
export function extractGhostCode(input: string): string | null {
  if (typeof input !== "string" || input.length === 0) return null;
  let text = input.trim();
  try {
    text = decodeURIComponent(text);
  } catch (_) {
    /* keep the raw text when it is not percent-encoded */
  }
  const start = text.indexOf(GHOST_CODE_PREFIX);
  if (start < 0) return null;
  const rest = text.slice(start + GHOST_CODE_PREFIX.length);
  const match = /^[A-Za-z0-9_-]+/.exec(rest);
  if (!match) return null;
  return `${GHOST_CODE_PREFIX}${match[0]}`;
}

/** Validate and decode a challenge code (`RR2.` full ghost or `RRQ.` QR target). */
export function decodeChallengeCode(input: string): GhostRecord | null {
  try {
    const full = decodeChallengeCodeInner(input);
    if (full) return full;
    return decodeTargetChallengeCode(input);
  } catch (_) {
    // Untrusted strings must never be able to throw out of the decoder.
    return null;
  }
}

function decodeChallengeCodeInner(input: string): GhostRecord | null {
  const token = extractGhostCode(input);
  if (!token) return null;
  const payload = token.slice(GHOST_CODE_PREFIX.length);
  const bytes = fromBase64Url(payload);
  if (!bytes || bytes.length < 16) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wireVersion = view.getUint8(0);
  if (wireVersion !== WIRE_VERSION) return null;
  const mode = WIRE_MODES[view.getUint8(1)];
  if (!mode) return null;
  const seed = view.getUint32(2, true);
  if ((mode === "standard" || mode === "chase") !== (seed === 0)) return null;
  const vehicleId = VEHICLE_ORDER[view.getUint8(6)];
  if (!vehicleId) return null;

  const baseHeader = HEADER_SIZE;
  if (bytes.length < baseHeader + 12) return null;
  const stride = view.getUint16(7, true);
  if (stride < 1 || stride > MAX_GHOST_STRIDE) return null;
  const distance = view.getUint32(9, true);
  if (distance < 1 || distance > MAX_GHOST_DISTANCE) return null;
  const frameCount = view.getUint16(13, true);
  if (frameCount < 1 || frameCount > GHOST_MAX_FRAMES) return null;
  const duration = view.getUint32(15, true) / 1000;
  const terrainVersion = view.getUint8(19);
  const mapId = MAP_ORDER[view.getUint8(20)];
  const mutatorMask = view.getUint16(21, true);
  if (!mapId || (mode === "workshop" ? !isWorkshopMask(mutatorMask) : mutatorMask !== 0)) return null;
  if (!isTerrainVersion(terrainVersion)) return null;

  // Validate the exact payload size before touching any frame/date bytes.
  const hasDate = mode === "daily" || mode === "sprint";
  const headerLength = baseHeader + (hasDate || mode === "workshop" ? DATE_BYTES : 0);
  const expectedLength = headerLength + 10 + (frameCount - 1) * 6 + 2;
  if (bytes.length !== expectedLength) return null;

  let dateKey: string | undefined;
  let workshopSprint = false;
  if (hasDate) {
    let raw = "";
    for (let i = baseHeader; i < headerLength; i++) {
      const char = view.getUint8(i);
      if (char > 0) raw += String.fromCharCode(char);
    }
    if (!isDateKey(raw)) return null;
    dateKey = raw;
  } else if (mode === "workshop") {
    const marker = view.getUint8(baseHeader);
    if (marker > 1) return null;
    workshopSprint = marker === 1;
    for (let i = baseHeader + 1; i < headerLength; i++) {
      if (view.getUint8(i) !== 0) return null;
    }
  }

  const storedChecksum = view.getUint16(expectedLength - 2, true);
  if ((fnv1a(bytes, expectedLength - 2) & 0xffff) !== storedChecksum) {
    return null;
  }

  let offset = headerLength;
  const firstX = view.getInt32(offset, true);
  const firstY = view.getInt32(offset + 4, true);
  const firstA = view.getInt16(offset + 8, true);
  offset += 10;
  if (Math.abs(firstX) > 1e8 || Math.abs(firstY) > 1e8) return null;

  const frames: number[] = [firstX, firstY, firstA];
  let qx = firstX;
  let qy = firstY;
  let qa = firstA;
  for (let i = 1; i < frameCount; i++) {
    const dx = view.getInt16(offset, true);
    const dy = view.getInt16(offset + 2, true);
    const da = view.getInt16(offset + 4, true);
    offset += 6;
    qx += dx;
    qy += dy;
    qa += da;
    if (Math.abs(qx) > 1e8 || Math.abs(qy) > 1e8 || Math.abs(qa) > 1e6) {
      return null;
    }
    frames.push(dx, dy, da);
  }

  const record: GhostRecord = {
    version: 1,
    mode,
    mapId,
    seed,
    ...(mode === "workshop" ? { mutatorMask, workshopSprint } : {}),
    dateKey,
    vehicleId,
    distance,
    frames,
    stride,
    ...(duration !== undefined ? { duration } : {}),
    ...(terrainVersion !== undefined ? { terrainVersion } : {}),
  };
  return isValidGhostPayload(record) ? record : null;
}

/** Read a `#challenge=RR2.…` (or full link) hash; null when absent/invalid. */
export function challengeFromHash(hash: string): GhostRecord | null {
  if (!hash) return null;
  const raw = hash.replace(/^#/, "");
  const direct = decodeChallengeCode(raw);
  if (direct) return direct;
  try {
    const params = new URLSearchParams(raw);
    const code = params.get("challenge");
    return code ? decodeChallengeCode(code) : null;
  } catch (_) {
    return null;
  }
}

/* ---------- persistence validation ---------- */

/**
 * Shared structural, bounds, velocity, and daily-fairness check used by both
 * challenge-code decoding and save hydration.
 */
function isValidGhostPayload(record: GhostRecord, frames = decodeGhostFrames(record)): boolean {
  if (!matchesRoster(record)) return false;
  if (isSprintRecord(record)) {
    if (record.distance !== SPRINT_DISTANCE) return false;
    if (record.duration === undefined || record.duration < 0.1 || record.duration * 1000 > MAX_SPRINT_MS) {
      return false;
    }
  }
  if (
    !Number.isInteger(record.distance) ||
    record.distance < 1 ||
    record.distance > MAX_GHOST_DISTANCE
  ) {
    return false;
  }
  const stride = record.stride ?? 1;
  if (!Number.isInteger(stride) || stride < 1 || stride > MAX_GHOST_STRIDE) {
    return false;
  }

  if (frames.length === 0 || frames.length > GHOST_MAX_FRAMES) return false;

  const first = frames[0]!;
  if (
    first.x < 0 ||
    first.x > START_X + 30 ||
    Math.abs(first.y) > 100 ||
    Math.abs(first.angle) > 10
  ) {
    return false;
  }

  const step = GHOST_SAMPLE_INTERVAL * stride;
  if (record.duration !== undefined) {
    if (!Number.isFinite(record.duration) || record.duration < 0) return false;
    const penultimateTime = Math.max(0, frames.length - 2) * step;
    const maxDuration =
      frames.length === 1 ? step + 1 : frames.length * step + Math.max(1, step);
    if (record.duration + 0.002 < penultimateTime || record.duration > maxDuration) {
      return false;
    }
  }
  const maxStepDeltaX = Math.max(MIN_PLAUSIBLE_STEP_X, MAX_PLAUSIBLE_STEP_X_COEFF * step);
  const maxStepDeltaY = Math.max(MIN_PLAUSIBLE_STEP_Y, MAX_PLAUSIBLE_STEP_Y_COEFF * step);
  let maxFrameDist = Math.max(0, first.x - START_X);

  for (let i = 1; i < frames.length; i++) {
    const prev = frames[i - 1]!;
    const curr = frames[i]!;
    if (
      curr.x < -10 ||
      curr.x > MAX_GHOST_DISTANCE + START_X + 50 ||
      Math.abs(curr.y) > 500 ||
      Math.abs(curr.angle) > 10
    ) {
      return false;
    }
    if (
      Math.abs(curr.x - prev.x) > maxStepDeltaX ||
      Math.abs(curr.y - prev.y) > maxStepDeltaY
    ) {
      return false;
    }
    maxFrameDist = Math.max(maxFrameDist, curr.x - START_X);
  }

  if (maxFrameDist > record.distance + GHOST_DISTANCE_OVERSHOOT) return false;
  if (record.distance > maxFrameDist + maxStepDeltaX) return false;
  return true;
}

/**
 * Copy a raw saved record into a trusted `GhostRecord`, dropping anything
 * malformed. Used by storage migration so a corrupted ghost never crashes a
 * run.
 */
export function sanitizeGhostRecord(raw: unknown): GhostRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  if (Number(source.version) !== 1 || source.targetOnly || !isMapId(source.mapId)) return null;
  // Only PB boards own persisted replays. A challenge must not be relabelled
  // as a standard run by stripping its workshop fields during hydration.
  if (hasWorkshopRules(source)) return null;
  const mode: GhostMode | null =
    source.mode === "sprint"
      ? "sprint"
      : source.mode === "daily"
        ? "daily"
        : source.mode === "standard"
          ? "standard"
          : null;
  if (!mode) return null;
  const seed = Number(source.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return null;
  if (mode === "standard" && seed !== 0) return null;
  if ((mode === "daily" || mode === "sprint") && seed === 0) return null;
  const vehicleId = VEHICLE_ORDER.includes(source.vehicleId as VehicleId)
    ? (source.vehicleId as VehicleId)
    : null;
  if (!vehicleId) return null;
  const rawDistance = Number(source.distance);
  if (!Number.isFinite(rawDistance)) return null;
  const distance = Math.floor(rawDistance);
  if (distance < 1 || distance > MAX_GHOST_DISTANCE) return null;
  if (!Array.isArray(source.frames)) return null;
  if (source.frames.length < 3 || source.frames.length % 3 !== 0) return null;
  if (source.frames.length > GHOST_MAX_FRAMES * 3) return null;

  const frames: number[] = [];
  for (const value of source.frames) {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const rounded = Math.round(number);
    if (Math.abs(rounded) > 1e8) return null;
    frames.push(rounded);
  }

  const strideRaw = source.stride;
  const stride = strideRaw === undefined ? 1 : Number(strideRaw);
  if (!Number.isInteger(stride) || stride < 1 || stride > MAX_GHOST_STRIDE) {
    return null;
  }

  let duration: number | undefined;
  if (source.duration !== undefined) {
    if (typeof source.duration !== "number" || !Number.isFinite(source.duration) || source.duration < 0) {
      return null;
    }
    duration = Math.round(source.duration * 1000) / 1000;
  }

  const terrainVersion = source.terrainVersion;
  if (!isTerrainVersion(terrainVersion)) return null;

  let dateKey: string | undefined;
  if (mode === "daily" || mode === "sprint") {
    if (!isDateKey(source.dateKey)) return null;
    dateKey = source.dateKey;
  } else if (typeof source.dateKey === "string") {
    dateKey = source.dateKey;
  }

  const record: GhostRecord = {
    version: 1,
    mode,
    mapId: source.mapId,
    seed: seed >>> 0,
    dateKey,
    vehicleId,
    distance,
    frames,
    stride,
    ...(duration !== undefined ? { duration } : {}),
    ...(terrainVersion !== undefined ? { terrainVersion } : {}),
  };
  return isValidGhostPayload(record) ? record : null;
}
