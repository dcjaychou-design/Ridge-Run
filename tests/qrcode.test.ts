import test from "node:test";
import assert from "node:assert/strict";
import { drawQrCode, encodeQrMatrix, type QrMatrix } from "../src/ui/QrCode.ts";
import { encodeTargetChallengeCode } from "../src/ghost/GhostSystem.ts";
import { MAX_SPRINT_MS, SPRINT_DISTANCE } from "../src/constants.ts";

// Independent ISO/IEC 18004 verifier: extracts format/version info, unmasks data
// modules, de-interleaves blocks, verifies all GF(256) Reed-Solomon syndromes == 0,
// and decodes the exact Byte-mode UTF-8 payload back out of the matrix.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if ((x & 0x100) !== 0) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
})();

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

const BLOCK_SPECS = [
  { total: 26, ec: 10, g1: 1, d1: 16, g2: 0, d2: 0, align: [] as number[] },
  { total: 44, ec: 16, g1: 1, d1: 28, g2: 0, d2: 0, align: [6, 18] },
  { total: 70, ec: 26, g1: 1, d1: 44, g2: 0, d2: 0, align: [6, 22] },
  { total: 100, ec: 18, g1: 2, d1: 32, g2: 0, d2: 0, align: [6, 26] },
  { total: 134, ec: 24, g1: 2, d1: 43, g2: 0, d2: 0, align: [6, 30] },
  { total: 172, ec: 16, g1: 4, d1: 27, g2: 0, d2: 0, align: [6, 34] },
  { total: 196, ec: 18, g1: 4, d1: 31, g2: 0, d2: 0, align: [6, 22, 38] },
  { total: 242, ec: 22, g1: 2, d1: 38, g2: 2, d2: 39, align: [6, 24, 42] },
  { total: 292, ec: 22, g1: 3, d1: 36, g2: 2, d2: 37, align: [6, 26, 46] },
  { total: 346, ec: 26, g1: 4, d1: 43, g2: 1, d2: 44, align: [6, 28, 50] },
];

function maskFn(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function bchRemainder(bits: number, poly: number, polyDegree: number, totalBits: number): number {
  let rem = bits;
  for (let i = totalBits - 1; i >= polyDegree; i--) {
    if (((rem >>> i) & 1) !== 0) rem ^= poly << (i - polyDegree);
  }
  return rem;
}

function decodeAndVerifyQr(qr: QrMatrix): string {
  const { version, size, modules } = qr;
  const spec = BLOCK_SPECS[version - 1]!;
  const at = (r: number, c: number): number => modules[r * size + c]!;

  // 1. Check all three 7x7 finder patterns + dark module + timing patterns.
  for (const [tr, lc] of [[0, 0], [0, size - 7], [size - 7, 0]] as const) {
    for (let dr = 0; dr < 7; dr++) {
      for (let dc = 0; dc < 7; dc++) {
        const expected = Math.max(Math.abs(dr - 3), Math.abs(dc - 3)) !== 2 ? 1 : 0;
        assert.equal(at(tr + dr, lc + dc), expected, `finder mismatch at (${tr + dr},${lc + dc})`);
      }
    }
  }
  assert.equal(at(size - 8, 8), 1, "dark module must be 1");
  for (let i = 8; i < size - 8; i++) {
    assert.equal(at(6, i), i % 2 === 0 ? 1 : 0, `horizontal timing mismatch at col ${i}`);
    assert.equal(at(i, 6), i % 2 === 0 ? 1 : 0, `vertical timing mismatch at row ${i}`);
  }

  // 2. Read both copies of format info and check BCH(15,5) == 0.
  let fmt1 = 0;
  for (let i = 0; i <= 5; i++) fmt1 = (fmt1 << 1) | at(8, i);
  fmt1 = (fmt1 << 1) | at(8, 7);
  fmt1 = (fmt1 << 1) | at(8, 8);
  fmt1 = (fmt1 << 1) | at(7, 8);
  for (let i = 5; i >= 0; i--) fmt1 = (fmt1 << 1) | at(i, 8);

  let fmt2 = 0;
  for (let i = 0; i < 7; i++) fmt2 = (fmt2 << 1) | at(size - 1 - i, 8);
  for (let i = 0; i < 8; i++) fmt2 = (fmt2 << 1) | at(8, size - 8 + i);

  assert.equal(fmt1, fmt2, "format info copies must match");
  const unmaskedFmt = fmt1 ^ 0x5412;
  assert.equal(bchRemainder(unmaskedFmt, 0x537, 10, 15), 0, "format BCH syndrome must be 0");
  const ecIndicator = (unmaskedFmt >>> 13) & 0x3;
  const mask = (unmaskedFmt >>> 10) & 0x7;
  assert.equal(ecIndicator, 0b00, "EC level indicator must be M (00)");

  // 3. Check Version info for V7+ (both copies + BCH(18,6)).
  if (version >= 7) {
    let verA = 0;
    let verB = 0;
    for (let i = 17; i >= 0; i--) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      verA = (verA << 1) | at(b, a);
      verB = (verB << 1) | at(a, b);
    }
    assert.equal(verA, verB, "version info copies must match");
    assert.equal(verA >>> 12, version, "version info header must match version");
    assert.equal(bchRemainder(verA, 0x1f25, 12, 18), 0, "version BCH syndrome must be 0");
  }

  // 4. Mark function modules identically to ISO spec and extract unmasked codewords.
  const isFunc = new Uint8Array(size * size);
  const mark = (r: number, c: number) => {
    if (r >= 0 && c >= 0 && r < size && c < size) isFunc[r * size + c] = 1;
  };
  for (let r = 0; r <= 8; r++) for (let c = 0; c <= 8; c++) mark(r, c);
  for (let r = 0; r <= 8; r++) for (let c = size - 8; c < size; c++) mark(r, c);
  for (let r = size - 8; r < size; r++) for (let c = 0; c <= 8; c++) mark(r, c);
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }
  for (let i = 0; i < spec.align.length; i++) {
    for (let j = 0; j < spec.align.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === spec.align.length - 1) || (i === spec.align.length - 1 && j === 0)) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) mark(spec.align[i]! + dr, spec.align[j]! + dc);
    }
  }
  if (version >= 7) {
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) {
      mark(size - 11 + j, i);
      mark(i, size - 11 + j);
    }
  }

  const rawBits: number[] = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let off = 0; off < 2; off++) {
        const c = right - off;
        if (isFunc[r * size + c] !== 0) continue;
        const bit = at(r, c) ^ (maskFn(mask, r, c) ? 1 : 0);
        rawBits.push(bit);
      }
    }
    upward = !upward;
  }

  const codewords = new Uint8Array(spec.total);
  for (let i = 0; i < spec.total; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | rawBits[i * 8 + k]!;
    codewords[i] = b;
  }

  // 5. De-interleave data & EC blocks and verify all Reed-Solomon syndromes == 0.
  const totalBlocks = spec.g1 + spec.g2;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let i = 0; i < spec.g1; i++) {
    dataBlocks.push(new Uint8Array(spec.d1));
    ecBlocks.push(new Uint8Array(spec.ec));
  }
  for (let i = 0; i < spec.g2; i++) {
    dataBlocks.push(new Uint8Array(spec.d2));
    ecBlocks.push(new Uint8Array(spec.ec));
  }
  let cursor = 0;
  const maxData = Math.max(spec.d1, spec.d2);
  for (let col = 0; col < maxData; col++) {
    for (let b = 0; b < totalBlocks; b++) {
      if (col < dataBlocks[b]!.length) dataBlocks[b]![col] = codewords[cursor++]!;
    }
  }
  for (let col = 0; col < spec.ec; col++) {
    for (let b = 0; b < totalBlocks; b++) {
      ecBlocks[b]![col] = codewords[cursor++]!;
    }
  }

  for (let b = 0; b < totalBlocks; b++) {
    const poly = new Uint8Array(dataBlocks[b]!.length + ecBlocks[b]!.length);
    poly.set(dataBlocks[b]!, 0);
    poly.set(ecBlocks[b]!, dataBlocks[b]!.length);
    for (let s = 0; s < spec.ec; s++) {
      let evalVal = 0;
      const root = GF_EXP[s]!;
      for (let i = 0; i < poly.length; i++) {
        evalVal = gfMul(evalVal, root) ^ poly[i]!;
      }
      assert.equal(evalVal, 0, `RS syndrome ${s} failed on V${version} block ${b}`);
    }
  }

  // 6. Decode Byte-mode bitstream back to string.
  const stream = new Uint8Array(spec.g1 * spec.d1 + spec.g2 * spec.d2);
  let off = 0;
  for (const blk of dataBlocks) { stream.set(blk, off); off += blk.length; }
  let bitPos = 0;
  const readBits = (n: number): number => {
    let val = 0;
    for (let i = 0; i < n; i++) {
      val = (val << 1) | ((stream[bitPos >>> 3]! >>> (7 - (bitPos & 7))) & 1);
      bitPos++;
    }
    return val;
  };
  assert.equal(readBits(4), 0b0100, "mode indicator must be Byte (0100)");
  const len = readBits(version <= 9 ? 8 : 16);
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = readBits(8);
  return new TextDecoder().decode(bytes);
}

test("encodeQrMatrix produces ISO/IEC 18004 valid QR codes across Versions 1 through 10", () => {
  const samples: Array<{ text: string; expectedVersion: number }> = [
    { text: "RRQ.s.rally.80", expectedVersion: 1 },
    { text: "RRQ.d.2026-12-18.1480", expectedVersion: 2 },
    { text: "RRQ.t.glacier.2026-12-18.3600000", expectedVersion: 3 },
    { text: "https://example.com/#challenge=RRQ.s.medley.moto.99", expectedVersion: 4 },
    { text: "https://dcjaychou-design.github.io/Ridge-Run/#challenge=RRQ.d.glacier.2026-12-18.842", expectedVersion: 5 },
    { text: "https://dcjaychou-design.github.io/Ridge-Run/#challenge=" + "A".repeat(48), expectedVersion: 6 },
    { text: "https://dcjaychou-design.github.io/Ridge-Run/#challenge=" + "B".repeat(64), expectedVersion: 7 },
    { text: "https://dcjaychou-design.github.io/Ridge-Run/#challenge=" + "C".repeat(92), expectedVersion: 8 },
    { text: "https://dcjaychou-design.github.io/Ridge-Run/#challenge=" + "D".repeat(120), expectedVersion: 9 },
    { text: "https://dcjaychou-design.github.io/Ridge-Run/#challenge=" + "E".repeat(150), expectedVersion: 10 },
  ];

  for (const sample of samples) {
    const qr = encodeQrMatrix(sample.text);
    assert.ok(qr, `should encode payload of length ${sample.text.length}`);
    assert.equal(qr.version, sample.expectedVersion);
    assert.equal(qr.size, 17 + sample.expectedVersion * 4);
    assert.equal(decodeAndVerifyQr(qr), sample.text);
  }

  assert.equal(encodeQrMatrix(""), null);
  assert.equal(encodeQrMatrix("X".repeat(220)), null);
});

test("poster-sized workshop QR codes decode independently at Level M, offline and online", () => {
  const code = encodeTargetChallengeCode({
    mode: "workshop", mapId: "lunar", vehicleId: "lunar", seed: 0xffffffff, mutatorMask: 960,
    workshopSprint: true, distance: SPRINT_DISTANCE, duration: MAX_SPRINT_MS / 1000,
  });
  assert.ok(code.startsWith("RRQ.w.") && code.length <= 38);
  for (const payload of [code, `https://dcjaychou-design.github.io/Ridge-Run/#challenge=${code}`]) {
    const qr = encodeQrMatrix(payload)!;
    assert.ok(qr.version <= (payload === code ? 3 : 6));
    assert.equal(decodeAndVerifyQr(qr), payload);
    const ctx = {
      save() {}, restore() {}, fillStyle: "",
      fillRect(x: number, y: number, w: number, h: number) {
        if (w === 166) return;
        assert.ok([x, y, w, h].every(Number.isInteger));
        assert.ok(Math.min(x, y, 166 - x - w, 166 - y - h) >= 4 * w);
      },
    };
    drawQrCode(ctx as unknown as CanvasRenderingContext2D, qr, 0, 0, 166);
  }
});

test("drawQrCode renders integer-aligned modules with quiet-zone margin", () => {
  const qr = encodeQrMatrix("https://dcjaychou-design.github.io/Ridge-Run/#challenge=RRQ.d.glacier.2026-12-18.842")!;
  const rects: Array<[number, number, number, number]> = [];
  const ctx = {
    fillStyle: "",
    save() {},
    restore() {},
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push([x, y, w, h]);
    },
  };
  drawQrCode(ctx as unknown as CanvasRenderingContext2D, qr, 1000, 340, 166);
  assert.ok(rects.length > 200);
  // First rect is the white quiet-zone background card.
  assert.deepEqual(rects[0], [1000, 340, 166, 166]);
  // Every module rect is strictly integer-aligned and inside a >=12px quiet zone.
  for (let i = 1; i < rects.length; i++) {
    const [x, y, w, h] = rects[i]!;
    assert.equal(w, h);
    assert.ok(Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(w) && w >= 2);
    assert.ok(x >= 1000 + 12 && x + w <= 1000 + 166 - 12);
    assert.ok(y >= 340 + 12 && y + h <= 340 + 166 - 12);
  }
});
