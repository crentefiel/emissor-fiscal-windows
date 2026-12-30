/**
 * Zero-dependency pure-JS SVG generators for:
 * 1. Code 128 Subset C (44-digit NF-e access key barcode)
 * 2. ISO/IEC 18004 QR Code (Byte mode, ECC Level M, Versions 1..15)
 */

const CODE128_PATTERNS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
  '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
  '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
  '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
  '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
  '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ');

const START_C = 105;
const STOP = 106;

export function encodeCode128C(digits) {
  const clean = String(digits ?? '').replace(/\D/g, '');
  if (!clean || clean.length % 2 !== 0) {
    throw new Error('Code 128C requer quantidade par de dígitos numéricos.');
  }
  const values = [];
  for (let i = 0; i < clean.length; i += 2) {
    values.push(Number(clean.slice(i, i + 2)));
  }
  const checksum =
    (START_C + values.reduce((sum, v, idx) => sum + v * (idx + 1), 0)) % 103;
  return [START_C, ...values, checksum, STOP];
}

export function generateCode128CSvg(digits, { height = 46, quietModules = 10 } = {}) {
  const symbols = encodeCode128C(digits);
  const widths = symbols.flatMap((s) => [...CODE128_PATTERNS[s]].map(Number));
  const totalModules = widths.reduce((a, b) => a + b, 0) + quietModules * 2;

  let x = quietModules;
  const rects = [];
  for (let i = 0; i < widths.length; i++) {
    const w = widths[i];
    if (i % 2 === 0) {
      rects.push(`<rect x="${x}" y="0" width="${w}" height="${height}" fill="#000"/>`);
    }
    x += w;
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${height}" ` +
    `preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="Código de barras">` +
    `<rect width="${totalModules}" height="${height}" fill="#fff"/>` +
    rects.join('') +
    `</svg>`
  );
}

// --- ISO/IEC 18004 QR Code (Byte Mode, ECC Level M, Versions 1..15) ---

// [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
const QR_M_SPECS = [
  null,
  [10, 1, 16, 0, 0], // v1  (16 data, max 14 bytes)
  [16, 1, 28, 0, 0], // v2  (28 data, max 26 bytes)
  [26, 1, 44, 0, 0], // v3  (44 data, max 42 bytes)
  [18, 2, 32, 0, 0], // v4  (64 data, max 62 bytes)
  [24, 2, 43, 0, 0], // v5  (86 data, max 84 bytes)
  [16, 4, 27, 0, 0], // v6  (108 data, max 106 bytes)
  [18, 4, 31, 0, 0], // v7  (124 data, max 122 bytes)
  [22, 2, 38, 2, 39], // v8  (154 data, max 152 bytes)
  [22, 3, 36, 2, 37], // v9  (182 data, max 180 bytes)
  [26, 4, 43, 1, 44], // v10 (216 data, max 213 bytes)
  [30, 1, 50, 4, 51], // v11 (254 data, max 251 bytes)
  [22, 6, 36, 2, 37], // v12 (290 data, max 287 bytes)
  [22, 8, 37, 1, 38], // v13 (334 data, max 331 bytes)
  [24, 4, 40, 5, 41], // v14 (365 data, max 362 bytes)
  [24, 5, 41, 5, 42], // v15 (415 data, max 412 bytes)
];

const ALIGNMENT_POS = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

function chooseQrVersion(byteLen) {
  for (let v = 1; v < QR_M_SPECS.length; v++) {
    const [, g1b, g1d, g2b, g2d] = QR_M_SPECS[v];
    const totalDataCodewords = g1b * g1d + g2b * g2d;
    const countBits = v < 10 ? 8 : 16;
    const neededBits = 4 + countBits + byteLen * 8;
    if (neededBits <= totalDataCodewords * 8) {
      return v;
    }
  }
  throw new Error(`Texto excede capacidade máxima do QR Code (${byteLen} bytes > 412 bytes).`);
}

function encodeQrCodewords(bytes, version) {
  const [ecPerBlock, g1b, g1d, g2b, g2d] = QR_M_SPECS[version];
  const totalData = g1b * g1d + g2b * g2d;
  const countBits = version < 10 ? 8 : 16;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, countBits);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalData * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminator; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataCodewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataCodewords.push(val);
  }

  let padToggle = 0;
  while (dataCodewords.length < totalData) {
    dataCodewords.push(padToggle % 2 === 0 ? 0xec : 0x11);
    padToggle++;
  }

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1b; i++) {
    const blk = dataCodewords.slice(offset, offset + g1d);
    offset += g1d;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecPerBlock));
  }
  for (let i = 0; i < g2b; i++) {
    const blk = dataCodewords.slice(offset, offset + g2d);
    offset += g2d;
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecPerBlock));
  }

  const interleaved = [];
  const maxDataLen = Math.max(g1d, g2d);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) {
      if (i < blk.length) interleaved.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) {
      interleaved.push(ec[i]);
    }
  }
  return interleaved;
}

function bchFormatBits(mask) {
  // ECC M = 00
  const data = mask & 0b111;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if ((rem >>> (i + 10)) & 1) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersionBits(version) {
  let rem = version << 12;
  for (let i = 5; i >= 0; i--) {
    if ((rem >>> (i + 12)) & 1) rem ^= 0x1f25 << i;
  }
  return (version << 12) | rem;
}

function buildFunctionMatrix(version) {
  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    modules[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const drawFinder = (row, col) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = row + dr;
        const c = col + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        const dark = dist !== 2 && dist !== 4;
        setFunc(r, c, dark);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Dark module
  setFunc(size - 8, 8, true);

  // Alignment patterns
  const pos = ALIGNMENT_POS[version];
  for (const r of pos) {
    for (const c of pos) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info cells
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    if (i < 7) setFunc(size - 1 - i, 8, false);
  }

  // Version info for v >= 7
  if (version >= 7) {
    const vBits = bchVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vBits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }

  return { size, modules, isFunc };
}

function drawFormatInfo(modules, size, mask) {
  const fmt = bchFormatBits(mask);
  for (let i = 0; i < 15; i++) {
    const dark = ((fmt >>> i) & 1) === 1 ? 1 : 0;
    // Vertical copy (top-left + bottom-left)
    if (i < 6) modules[i][8] = dark;
    else if (i < 8) modules[i + 1][8] = dark;
    else modules[size - 15 + i][8] = dark;

    // Horizontal copy (top-right + top-left)
    if (i < 8) modules[8][size - 1 - i] = dark;
    else if (i < 9) modules[8][15 - i] = dark;
    else modules[8][14 - i] = dark;
  }
}

function placeCodewords(modules, isFunc, size, codewords) {
  const allBits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) allBits.push((cw >>> i) & 1);
  }
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!isFunc[r][c]) {
          modules[r][c] = bitIdx < allBits.length ? allBits[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }
}

function maskCondition(mask, r, c) {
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

function penaltyScore(modules, size) {
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in row/col
  const evalRun = (isRow) => {
    for (let i = 0; i < size; i++) {
      let runColor = -1;
      let runLen = 0;
      for (let j = 0; j < size; j++) {
        const val = isRow ? modules[i][j] : modules[j][i];
        if (val === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = val;
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
  };
  evalRun(true);
  evalRun(false);

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = modules[r][c];
      if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns
  const matchFinderLike = (arr) => {
    for (let i = 0; i <= arr.length - 11; i++) {
      if (
        (arr[i] === 1 && !arr[i + 1] && arr[i + 2] && arr[i + 3] && arr[i + 4] && !arr[i + 5] && arr[i + 6] && !arr[i + 7] && !arr[i + 8] && !arr[i + 9] && !arr[i + 10]) ||
        (!arr[i] && !arr[i + 1] && !arr[i + 2] && !arr[i + 3] && arr[i + 4] && !arr[i + 5] && arr[i + 6] && arr[i + 7] && arr[i + 8] && !arr[i + 9] && arr[i + 10])
      ) {
        penalty += 40;
      }
    }
  };
  const colBuf = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    matchFinderLike(modules[i]);
    for (let r = 0; r < size; r++) colBuf[r] = modules[r][i];
    matchFinderLike(colBuf);
  }

  // Rule 4: balance of dark modules
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) dark += modules[r][c];
  }
  const pct = (dark * 100) / (size * size);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

export function buildQrMatrix(text) {
  const str = String(text ?? '');
  if (!str) throw new Error('Texto do QR Code vazio.');
  const bytes = Buffer.from(str, 'utf8');
  const version = chooseQrVersion(bytes.length);
  const codewords = encodeQrCodewords(bytes, version);
  const { size, modules, isFunc } = buildFunctionMatrix(version);
  placeCodewords(modules, isFunc, size, codewords);

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = null;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = modules.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCondition(mask, r, c)) {
          candidate[r][c] ^= 1;
        }
      }
    }
    drawFormatInfo(candidate, size, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  return bestModules.map((row) => Array.from(row, (v) => v === 1));
}

export function generateQrSvg(text, { sizePx = 140, quietModules = 2 } = {}) {
  const matrix = buildQrMatrix(text);
  const n = matrix.length;
  const total = n + quietModules * 2;
  const rects = [];
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!matrix[r][c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && matrix[r][c]) c++;
      rects.push(
        `<rect x="${start + quietModules}" y="${r + quietModules}" width="${c - start}" height="1" fill="#000"/>`
      );
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" ` +
    `viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="QR Code">` +
    `<rect width="${total}" height="${total}" fill="#fff"/>` +
    rects.join('') +
    `</svg>`
  );
}
