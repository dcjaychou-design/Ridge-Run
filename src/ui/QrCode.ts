/**
 * Zero-dependency ISO/IEC 18004 Byte-mode QR Code encoder (Versions 1–10,
 * Error Correction Level M). Produces integer-aligned module matrices sized
 * for reliable scanning even after social-app JPEG recompression.
 */

export interface QrMatrix {
  readonly version: number;
  readonly size: number;
  /** Row-major 0/1 module buffer (`size * size`). */
  readonly modules: Uint8Array;
}

interface VersionSpec {
  readonly version: number;
  readonly totalCodewords: number;
  readonly ecPerBlock: number;
  readonly group1Blocks: number;
  readonly group1Data: number;
  readonly group2Blocks: number;
  readonly group2Data: number;
  readonly alignment: readonly number[];
}

// ISO/IEC 18004 Table 9 (Error Correction Level M) & Annex E alignment centers.
const VERSION_SPECS: readonly VersionSpec[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, group1Blocks: 1, group1Data: 16, group2Blocks: 0, group2Data: 0, alignment: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, group1Blocks: 1, group1Data: 28, group2Blocks: 0, group2Data: 0, alignment: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, group1Blocks: 1, group1Data: 44, group2Blocks: 0, group2Data: 0, alignment: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, group1Blocks: 2, group1Data: 32, group2Blocks: 0, group2Data: 0, alignment: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, group1Blocks: 2, group1Data: 43, group2Blocks: 0, group2Data: 0, alignment: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, group1Blocks: 4, group1Data: 27, group2Blocks: 0, group2Data: 0, alignment: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, group1Blocks: 4, group1Data: 31, group2Blocks: 0, group2Data: 0, alignment: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecPerBlock: 22, group1Blocks: 2, group1Data: 38, group2Blocks: 2, group2Data: 39, alignment: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecPerBlock: 22, group1Blocks: 3, group1Data: 36, group2Blocks: 2, group2Data: 37, alignment: [6, 26, 46] },
  { version: 10, totalCodewords: 346, ecPerBlock: 26, group1Blocks: 4, group1Data: 43, group2Blocks: 1, group2Data: 44, alignment: [6, 28, 50] },
];

// GF(256) lookup tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d).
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
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

const rsGenCache = new Map<number, Uint8Array>();

function rsGenerator(degree: number): Uint8Array {
  const cached = rsGenCache.get(degree);
  if (cached) return cached;
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = (next[j]! ^ poly[j]!) & 0xff;
      next[j + 1] = (next[j + 1]! ^ gfMul(poly[j]!, factor)) & 0xff;
    }
    poly = next;
  }
  rsGenCache.set(degree, poly);
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] = (rem[j]! ^ gfMul(gen[j + 1]!, factor)) & 0xff;
      }
    }
  }
  return rem;
}

function selectSpec(byteLength: number): VersionSpec | null {
  for (const spec of VERSION_SPECS) {
    const totalData = spec.group1Blocks * spec.group1Data + spec.group2Blocks * spec.group2Data;
    const countBits = spec.version <= 9 ? 8 : 16;
    const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8);
    if (byteLength <= maxBytes) return spec;
  }
  return null;
}

function encodeDataCodewords(payload: Uint8Array, spec: VersionSpec): Uint8Array {
  const totalData = spec.group1Blocks * spec.group1Data + spec.group2Blocks * spec.group2Data;
  const bits: number[] = [];
  const pushBits = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) {
      bits.push((value >>> i) & 1);
    }
  };

  // Byte mode indicator (0100) + character count indicator (8 bits V1-9, 16 bits V10+)
  pushBits(0b0100, 4);
  pushBits(payload.length, spec.version <= 9 ? 8 : 16);
  for (let i = 0; i < payload.length; i++) {
    pushBits(payload[i]!, 8);
  }

  // Up to 4 terminator bits, then pad to byte boundary.
  const capacityBits = totalData * 8;
  const terminator = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(totalData);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) {
      byte = (byte << 1) | bits[i * 8 + b]!;
    }
    out[i] = byte;
  }
  for (let i = byteCount; i < totalData; i++) {
    out[i] = (i - byteCount) % 2 === 0 ? 0xec : 0x11;
  }
  return out;
}

function interleaveCodewords(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < spec.group1Blocks; i++) {
    const block = data.subarray(offset, offset + spec.group1Data);
    offset += spec.group1Data;
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    const block = data.subarray(offset, offset + spec.group2Data);
    offset += spec.group2Data;
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
  }

  const out = new Uint8Array(spec.totalCodewords);
  let cursor = 0;
  const maxDataLen = Math.max(spec.group1Data, spec.group2Data);
  for (let col = 0; col < maxDataLen; col++) {
    for (const block of dataBlocks) {
      if (col < block.length) out[cursor++] = block[col]!;
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const block of ecBlocks) {
      out[cursor++] = block[col]!;
    }
  }
  return out;
}

/** 15-bit BCH(15,5) format bits for EC Level M (00) + 3-bit mask. */
function formatInfoBits(mask: number): number {
  const data = mask & 0x7; // EC level M indicator = 0b00
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if (((rem >>> i) & 1) !== 0) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

/** 18-bit BCH(18,6) version bits for Versions 7+. */
function versionInfoBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if (((rem >>> i) & 1) !== 0) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return false;
  }
}

function placeFunctionPatterns(
  modules: Uint8Array,
  isFunc: Uint8Array,
  spec: VersionSpec,
  size: number,
): void {
  const setFunc = (row: number, col: number, dark: boolean): void => {
    if (row < 0 || col < 0 || row >= size || col >= size) return;
    const idx = row * size + col;
    modules[idx] = dark ? 1 : 0;
    isFunc[idx] = 1;
  };

  // Three 7x7 finder patterns + 1-module light separator border.
  const drawFinder = (topRow: number, leftCol: number): void => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = topRow + dr;
        const c = leftCol + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        const dark = dist !== 2 && dist !== 4;
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns (row 6 and col 6).
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Alignment patterns (5x5).
  const centers = spec.alignment;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if (
        (i === 0 && j === 0) ||
        (i === 0 && j === centers.length - 1) ||
        (i === centers.length - 1 && j === 0)
      ) {
        continue;
      }
      const cr = centers[i]!;
      const cc = centers[j]!;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(cr + dr, cc + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Reserve format info strips + fixed Dark Module at (size - 8, 8).
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
  }
  for (let i = 0; i < 7; i++) {
    setFunc(size - 1 - i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Version info blocks for Versions 7+.
  if (spec.version >= 7) {
    const bits = versionInfoBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(b, a, dark);
      setFunc(a, b, dark);
    }
  }
}

function writeFormatInfo(modules: Uint8Array, size: number, mask: number): void {
  const bits = formatInfoBits(mask);
  const bitAt = (index: number): number => (bits >>> index) & 1;

  // Copy 1 around top-left finder: bits 14..0.
  for (let i = 0; i <= 5; i++) modules[8 * size + i] = bitAt(14 - i);
  modules[8 * size + 7] = bitAt(8);
  modules[8 * size + 8] = bitAt(7);
  modules[7 * size + 8] = bitAt(6);
  for (let i = 0; i <= 5; i++) modules[(5 - i) * size + 8] = bitAt(5 - i);

  // Copy 2 across bottom-left (bits 14..8) and top-right (bits 7..0).
  for (let i = 0; i < 7; i++) modules[(size - 1 - i) * size + 8] = bitAt(14 - i);
  for (let i = 0; i < 8; i++) modules[8 * size + (size - 8 + i)] = bitAt(7 - i);
}

function placeDataBits(
  modules: Uint8Array,
  isFunc: Uint8Array,
  codewords: Uint8Array,
  size: number,
): void {
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) {
        const col = right - offset;
        const idx = row * size + col;
        if (isFunc[idx] !== 0) continue;
        let dark = 0;
        if (bitIndex < totalBits) {
          dark = (codewords[bitIndex >>> 3]! >>> (7 - (bitIndex & 7))) & 1;
          bitIndex++;
        }
        modules[idx] = dark;
      }
    }
    upward = !upward;
  }
}

function penaltyScore(modules: Uint8Array, size: number): number {
  let score = 0;

  // Rule 1: 5+ consecutive modules of the same color in rows and columns.
  for (let r = 0; r < size; r++) {
    let runColor = modules[r * size]!;
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const v = modules[r * size + c]!;
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = modules[c]!;
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      const v = modules[r * size + c]!;
      if (v === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 solid blocks.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r * size + c]!;
      if (
        v === modules[r * size + c + 1] &&
        v === modules[(r + 1) * size + c] &&
        v === modules[(r + 1) * size + c + 1]
      ) {
        score += 3;
      }
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns bordered by 4 light modules.
  const matchFinder = (line: Uint8Array): number => {
    let hits = 0;
    for (let i = 0; i <= size - 11; i++) {
      const patA =
        line[i] === 1 && line[i + 1] === 0 && line[i + 2] === 1 &&
        line[i + 3] === 1 && line[i + 4] === 1 && line[i + 5] === 0 &&
        line[i + 6] === 1 && line[i + 7] === 0 && line[i + 8] === 0 &&
        line[i + 9] === 0 && line[i + 10] === 0;
      const patB =
        line[i] === 0 && line[i + 1] === 0 && line[i + 2] === 0 &&
        line[i + 3] === 0 && line[i + 4] === 1 && line[i + 5] === 0 &&
        line[i + 6] === 1 && line[i + 7] === 1 && line[i + 8] === 1 &&
        line[i + 9] === 0 && line[i + 10] === 1;
      if (patA || patB) hits += 40;
    }
    return hits;
  };
  const line = new Uint8Array(size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) line[c] = modules[r * size + c]!;
    score += matchFinder(line);
  }
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) line[r] = modules[r * size + c]!;
    score += matchFinder(line);
  }

  // Rule 4: balance of dark modules around 50%.
  let dark = 0;
  for (let i = 0; i < modules.length; i++) dark += modules[i]!;
  const ratio = (dark * 100) / modules.length;
  score += Math.floor(Math.abs(ratio - 50) / 5) * 10;
  return score;
}

/**
 * Encodes a UTF-8 string into an ISO/IEC 18004 QR matrix (Level M, V1–V10).
 * Returns `null` if the payload is empty or exceeds V10-M capacity (213 bytes).
 */
export function encodeQrMatrix(text: string): QrMatrix | null {
  if (!text) return null;
  const payload = new TextEncoder().encode(text);
  const spec = selectSpec(payload.length);
  if (!spec) return null;

  const size = 17 + spec.version * 4;
  const data = encodeDataCodewords(payload, spec);
  const codewords = interleaveCodewords(data, spec);

  const base = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);
  placeFunctionPatterns(base, isFunc, spec, size);
  placeDataBits(base, isFunc, codewords, size);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = base;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = new Uint8Array(base);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const idx = r * size + c;
        if (isFunc[idx] === 0 && maskBit(mask, r, c)) {
          candidate[idx] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, size, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  // Ensure winning format info is stamped (already written on candidate).
  writeFormatInfo(bestModules, size, bestMask);
  return { version: spec.version, size, modules: bestModules };
}

/**
 * Draws a QR matrix into a square white-quiet-zone card with crisp integer
 * module dimensions so anti-aliasing never blurs finder patterns.
 */
export function drawQrCode(
  ctx: CanvasRenderingContext2D,
  matrix: QrMatrix,
  x: number,
  y: number,
  boxSize: number,
  darkColor = "#08141c",
  lightColor = "#ffffff",
): void {
  const cell = Math.max(2, Math.floor((boxSize - 16) / (matrix.size + 4)));
  const qrPixels = matrix.size * cell;
  const originX = Math.round(x + (boxSize - qrPixels) * 0.5);
  const originY = Math.round(y + (boxSize - qrPixels) * 0.5);

  ctx.save();
  ctx.fillStyle = lightColor;
  ctx.fillRect(x, y, boxSize, boxSize);
  ctx.fillStyle = darkColor;
  for (let r = 0; r < matrix.size; r++) {
    const rowOffset = r * matrix.size;
    for (let c = 0; c < matrix.size; c++) {
      if (matrix.modules[rowOffset + c] !== 0) {
        ctx.fillRect(originX + c * cell, originY + r * cell, cell, cell);
      }
    }
  }
  ctx.restore();
}
