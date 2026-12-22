import {
  GHOST_CODE_PREFIX,
  MAX_RIVAL_GHOSTS,
  QR_CHALLENGE_PREFIX,
  RIVAL_GHOST_COLORS,
} from "../constants";
import type { GhostMode, GhostRecord } from "../types";
import { isSprintRecord } from "../workshop";
import { decodeChallengeCode, encodeChallengeCode, ghostTerrainVersion } from "./GhostSystem";

export function rivalColorAt(index: number): string {
  return RIVAL_GHOST_COLORS[index % RIVAL_GHOST_COLORS.length]!;
}

export function rivalTagAt(index: number, total: number): string {
  return total <= 1 ? "RIVAL" : `R${index + 1}`;
}

/**
 * Extracts every `RR2.…` and `RRQ.…` token from pasted multi-line text,
 * space-separated codes, or multi-rival URL hashes (`#challenge=...&r=...`).
 */
export function extractAllChallengeCodes(input: string): string[] {
  if (typeof input !== "string" || input.trim().length === 0) return [];
  let text = input.trim();
  try {
    text = decodeURIComponent(text);
  } catch (_) {
    /* preserve raw string if not valid percent-encoding */
  }
  const tokens: string[] = [];
  const pattern = new RegExp(
    `(?:${GHOST_CODE_PREFIX.replace(".", "\\.")}[A-Za-z0-9_-]+|${QR_CHALLENGE_PREFIX.replace(".", "\\.")}[A-Za-z0-9._-]+)`,
    "g",
  );
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    tokens.push(match[0]);
  }
  return tokens;
}

/** Different vehicles may race together, but the route and scoring rules must match. */
export function isPackCompatible(base: GhostRecord, candidate: GhostRecord): boolean {
  return (
    base.mapId === candidate.mapId &&
    base.mode === candidate.mode &&
    base.seed === candidate.seed &&
    base.dateKey === candidate.dateKey &&
    (base.mutatorMask ?? 0) === (candidate.mutatorMask ?? 0) &&
    isSprintRecord(base) === isSprintRecord(candidate) &&
    ghostTerrainVersion(base) === ghostTerrainVersion(candidate)
  );
}

export interface PackMergeResult {
  pack: GhostRecord[];
  added: number;
  duplicates: number;
  mismatched: number;
  droppedFull: number;
}

/** Deduplicate and merge decoded rivals into a pack capped at MAX_RIVAL_GHOSTS. */
export function mergeRivalsIntoPack(
  existing: readonly GhostRecord[],
  incoming: readonly GhostRecord[],
): PackMergeResult {
  const pack = [...existing];
  const seen = new Set(pack.map((r) => encodeChallengeCode(r)));
  let added = 0;
  let duplicates = 0;
  let mismatched = 0;
  let droppedFull = 0;

  for (const record of incoming) {
    const key = encodeChallengeCode(record);
    if (!key) continue;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    if (pack.length > 0 && !isPackCompatible(pack[0]!, record)) {
      mismatched++;
      continue;
    }
    if (pack.length >= MAX_RIVAL_GHOSTS) {
      droppedFull++;
      continue;
    }
    pack.push(record);
    seen.add(key);
    added++;
  }

  return { pack, added, duplicates, mismatched, droppedFull };
}

/** Decode all valid, compatible rivals from a URL hash (`#challenge=...&r=...`). */
export function challengesFromHash(hash: string): GhostRecord[] {
  if (!hash) return [];
  const raw = hash.replace(/^#/, "");
  const rawCodes: string[] = [];
  try {
    const params = new URLSearchParams(raw);
    const primary = params.get("challenge");
    if (primary) rawCodes.push(primary);
    for (const extra of params.getAll("r")) {
      if (extra) rawCodes.push(extra);
    }
  } catch (_) {
    /* fall through to token scan */
  }
  if (rawCodes.length === 0) {
    rawCodes.push(...extractAllChallengeCodes(raw));
  }

  const decoded: GhostRecord[] = [];
  for (const token of rawCodes) {
    const record = decodeChallengeCode(token);
    if (record) decoded.push(record);
  }
  return mergeRivalsIntoPack([], decoded).pack;
}

/** Serialize 1..4 rivals into `#challenge=…` (or `#challenge=…&r=…` for packs). */
export function buildChallengeHash(records: readonly GhostRecord[]): string {
  const codes = mergeRivalsIntoPack([], records).pack
    .map((r) => encodeChallengeCode(r))
    .filter((c) => c.length > 0);
  if (codes.length === 0) return "";
  const [first, ...rest] = codes;
  if (rest.length === 0) return `#challenge=${first}`;
  return `#challenge=${first}&${rest.map((c) => `r=${c}`).join("&")}`;
}

export interface PackStanding {
  /** 1-based standing across player + all rivals in the pack. */
  rank: number;
  total: number;
  /** Number of rivals the player strictly beat. */
  beatenCount: number;
  /** True when the player finishes strictly ahead of EVERY rival in the pack. */
  beatAll: boolean;
  /** Best rival distance (endless) or finish time in ms (sprint). */
  leaderDistance: number;
  leaderMs: number;
}

export function evaluatePackRanking(
  player: {
    mode: GhostMode;
    workshopSprint?: boolean;
    distance: number;
    finished: boolean;
    finishMs: number;
  },
  rivals: readonly GhostRecord[],
): PackStanding {
  if (rivals.length === 0) {
    return {
      rank: 1,
      total: 1,
      beatenCount: 0,
      beatAll: false,
      leaderDistance: 0,
      leaderMs: 0,
    };
  }
  const total = rivals.length + 1;
  let beatenCount = 0;
  let aheadOfPlayer = 0;
  let leaderDistance = 0;
  let leaderMs = 0;

  if (isSprintRecord(player)) {
    for (const rival of rivals) {
      const rMs = Math.round((rival.duration ?? 0) * 1000);
      if (rMs > 0 && (leaderMs === 0 || rMs < leaderMs)) leaderMs = rMs;
      leaderDistance = Math.max(leaderDistance, rival.distance);
      if (player.finished && player.finishMs > 0) {
        if (rMs <= 0 || player.finishMs < rMs) beatenCount++;
        else if (rMs < player.finishMs) aheadOfPlayer++;
      } else {
        if (rMs > 0) aheadOfPlayer++;
      }
    }
  } else {
    const metres = Math.floor(player.distance);
    for (const rival of rivals) {
      leaderDistance = Math.max(leaderDistance, rival.distance);
      if (metres > rival.distance) beatenCount++;
      else if (rival.distance > metres) aheadOfPlayer++;
    }
  }

  return {
    rank: aheadOfPlayer + 1,
    total,
    beatenCount,
    beatAll: beatenCount === rivals.length,
    leaderDistance,
    leaderMs,
  };
}
