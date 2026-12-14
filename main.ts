import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

// Top-10 word frequency over lowercase ASCII words.
// One pass over the raw buffer, never allocating a string per word:
//  - 1..4 letters: base-27 code indexes a direct count array
//  - 5..6 letters: base-27 code is the key in an open-addressing table
//  - 7..12 letters: two base-27 codes (first 6, rest) as the key pair
//  - longer: open-addressing table keyed by a hash of every byte, with
//    exact byte comparison on a hash match, so collisions never merge
//    different words.
// Each distinct word also stores a lexicographic key (letters packed
// 5 bits each, left aligned, zero padded): comparing those integers is
// exactly byte-lexicographic order, so top-10 selection decodes no
// strings until the final ten.

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const names = readdirSync(inDir);
let inName = names[0];
for (const nm of names) if (nm.endsWith('.in')) { inName = nm; break; }
const buf = readFileSync(inDir + '/' + inName);
const n = buf.length;
const u32 = (buf.byteOffset & 3) === 0
  ? new Uint32Array(buf.buffer, buf.byteOffset, n >> 2)
  : null;

// lex key of a base-27 code with `len` digits (1..26), left aligned
function lexOf(code: number, len: number): number {
  let pack = 0;
  for (let p = len - 1; p >= 0; p--) {
    const d = code % 27;
    pack |= d << (25 - 5 * p);
    code = (code - d) / 27;
  }
  return pack;
}

// ---- tier A: len 1..4 direct counts ----
const baseA = [0, 0, 27, 27 + 729, 27 + 729 + 19683];
const countsA = new Int32Array(27 + 729 + 19683 + 531441);
const distinctA: number[] = [];

// ---- tier B: len 5..6, key = code + 1 (0 = empty) ----
let capB = 16384;
while (capB < n / 16 && capB < 262144) capB <<= 1;
let maskB = capB - 1;
let keysB = new Int32Array(capB);
let cntsB = new Int32Array(capB);
let lexB = new Int32Array(capB);
let usedB = 0;
const slotsB: number[] = [];

// ---- tier C: len 7..12, key pair (code, code2 + 1); 0 in keyC2 = empty ----
let capC = 16384;
while (capC < n / 16 && capC < 262144) capC <<= 1;
let maskC = capC - 1;
let keyC1 = new Int32Array(capC);
let keyC2 = new Int32Array(capC);
let cntsC = new Int32Array(capC);
let lexC1 = new Int32Array(capC);
let lexC2 = new Int32Array(capC);
let usedC = 0;
const slotsC: number[] = [];

// ---- tier D: len > 12, open-addressing table ----
// The hash samples the first, middle and last letters plus the length;
// every hash match is confirmed by exact byte comparison, so collisions
// (sampled or otherwise) never merge different words.
let capD = 1024;
let maskD = capD - 1;
let hashD = new Int32Array(capD);
let offD = new Int32Array(capD); // offset + 1, 0 = empty
let lenD = new Int32Array(capD);
let cntsD = new Int32Array(capD);
let lexD1 = new Int32Array(capD);
let lexD2 = new Int32Array(capD);
let usedD = 0;
const slotsD: number[] = [];

function growB() {
  const oldK = keysB, oldC = cntsB, oldL = lexB;
  capB <<= 1; maskB = capB - 1;
  keysB = new Int32Array(capB); cntsB = new Int32Array(capB); lexB = new Int32Array(capB);
  slotsB.length = 0;
  for (let s = 0; s < oldK.length; s++) {
    const k = oldK[s];
    if (k === 0) continue;
    let i = (Math.imul(k, 2654435761) >>> 16) & maskB;
    while (keysB[i] !== 0) i = (i + 1) & maskB;
    keysB[i] = k; cntsB[i] = oldC[s]; lexB[i] = oldL[s]; slotsB.push(i);
  }
}
function growC() {
  const o1 = keyC1, o2 = keyC2, oc = cntsC, ol1 = lexC1, ol2 = lexC2;
  capC <<= 1; maskC = capC - 1;
  keyC1 = new Int32Array(capC); keyC2 = new Int32Array(capC); cntsC = new Int32Array(capC);
  lexC1 = new Int32Array(capC); lexC2 = new Int32Array(capC);
  slotsC.length = 0;
  for (let s = 0; s < o2.length; s++) {
    const k2 = o2[s];
    if (k2 === 0) continue;
    let i = (Math.imul(o1[s] ^ k2, 2654435761) >>> 16) & maskC;
    while (keyC2[i] !== 0) i = (i + 1) & maskC;
    keyC1[i] = o1[s]; keyC2[i] = k2; cntsC[i] = oc[s];
    lexC1[i] = ol1[s]; lexC2[i] = ol2[s]; slotsC.push(i);
  }
}
function growD() {
  const oh = hashD, oo = offD, ol = lenD, oc = cntsD, ol1 = lexD1, ol2 = lexD2;
  capD <<= 1; maskD = capD - 1;
  hashD = new Int32Array(capD); offD = new Int32Array(capD);
  lenD = new Int32Array(capD); cntsD = new Int32Array(capD);
  lexD1 = new Int32Array(capD); lexD2 = new Int32Array(capD);
  slotsD.length = 0;
  for (let s = 0; s < oo.length; s++) {
    if (oo[s] === 0) continue;
    let i = (oh[s] >>> 16) & maskD;
    while (offD[i] !== 0) i = (i + 1) & maskD;
    hashD[i] = oh[s]; offD[i] = oo[s]; lenD[i] = ol[s]; cntsD[i] = oc[s];
    lexD1[i] = ol1[s]; lexD2[i] = ol2[s]; slotsD.push(i);
  }
}

let i = 0;
while (i < n) {
  if (((buf[i] - 97) >>> 0) >= 26) { i++; continue; }
  const start = i;
  let code = 0; // base-27, for the tier A direct index
  let pack = 0; // 5 bits per letter: table key and (shifted) lex key
  let len = 0;
  while (len < 6 && i < n) {
    const d = buf[i] - 96;
    if (((d - 1) >>> 0) >= 26) break;
    code = code * 27 + d;
    pack = (pack << 5) | d;
    len++; i++;
  }
  let pack2 = 0;
  if (len === 6) {
    while (len < 12 && i < n) {
      const d = buf[i] - 96;
      if (((d - 1) >>> 0) >= 26) break;
      pack2 = (pack2 << 5) | d;
      len++; i++;
    }
  }
  if (len === 12 && i < n && ((buf[i] - 97) >>> 0) < 26) {
    // long word: find its end 4 bytes at a time where alignment allows
    // (a chunk is all letters iff no byte is below 'a', the only other
    // bytes being whitespace), then count it in the Map
    if (u32 !== null) {
      while ((i & 3) !== 0 && i < n && buf[i] >= 97) i++;
      while ((i & 3) === 0 && i + 4 <= n) {
        const x = u32[i >> 2];
        if ((((x - 0x61616161) & ~x) & 0x80808080) !== 0) break;
        i += 4;
      }
    }
    while (i < n && buf[i] >= 97) i++;
    const wlen = i - start;
    let tail = 0;
    for (let p = i - 6; p < i; p++) tail = (tail << 5) | (buf[p] - 96);
    let mid = 0;
    const m = start + ((wlen - 6) >> 1);
    for (let p = m; p < m + 6; p++) mid = (mid << 5) | (buf[p] - 96);
    let h = Math.imul(pack ^ wlen, 0x9e3779b1) ^ pack2;
    h = Math.imul(h ^ tail, 0x85ebca6b);
    h = Math.imul(h ^ mid, 0xc2b2ae35);
    h ^= h >>> 13;
    let s = (h >>> 16) & maskD;
    for (;;) {
      const o = offD[s];
      if (o === 0) {
        hashD[s] = h; offD[s] = start + 1; lenD[s] = wlen; cntsD[s] = 1;
        lexD1[s] = pack; lexD2[s] = pack2;
        slotsD.push(s);
        if (++usedD * 10 > capD * 7) growD();
        break;
      }
      if (hashD[s] === h && lenD[s] === wlen &&
          buf.compare(buf, o - 1, o - 1 + wlen, start, i) === 0) {
        cntsD[s]++;
        break;
      }
      s = (s + 1) & maskD;
    }
  } else if (len <= 4) {
    const idx = baseA[len] + code;
    if (countsA[idx] === 0) distinctA.push(idx);
    countsA[idx]++;
  } else if (len <= 6) {
    const key = pack + 1;
    let s = (Math.imul(key, 2654435761) >>> 16) & maskB;
    for (;;) {
      const k = keysB[s];
      if (k === key) { cntsB[s]++; break; }
      if (k === 0) {
        keysB[s] = key; cntsB[s] = 1; lexB[s] = pack << (30 - 5 * len);
        slotsB.push(s);
        if (++usedB * 10 > capB * 7) growB();
        break;
      }
      s = (s + 1) & maskB;
    }
  } else {
    const k2 = pack2 + 1;
    let s = (Math.imul(pack ^ k2, 2654435761) >>> 16) & maskC;
    for (;;) {
      const e = keyC2[s];
      if (e === k2 && keyC1[s] === pack) { cntsC[s]++; break; }
      if (e === 0) {
        keyC1[s] = pack; keyC2[s] = k2; cntsC[s] = 1;
        lexC1[s] = pack; lexC2[s] = pack2 << (30 - 5 * (len - 6));
        slotsC.push(s);
        if (++usedC * 10 > capC * 7) growC();
        break;
      }
      s = (s + 1) & maskC;
    }
  }
}

// ---- top 10 by (count desc, lex asc), no string decoding yet ----
// kind: 0 = tier A idx, 1 = tier B slot, 2 = tier C slot, 3 = tier D slot
const bC = new Int32Array(10);
const bL1 = new Int32Array(10);
const bL2 = new Int32Array(10);
const bKind = new Int32Array(10);
const bRef = new Int32Array(10);
let bLen = 0;

function better(c: number, l1: number, l2: number, kind: number, ref: number, j: number): boolean {
  if (c !== bC[j]) return c > bC[j];
  if (l1 !== bL1[j]) return l1 < bL1[j];
  if (l2 !== bL2[j]) return l2 < bL2[j];
  // first 12 letters equal: a word of <=12 letters is a prefix of a longer
  // one and comes first; two long words compare byte by byte.
  if (kind === 3 && bKind[j] === 3) {
    const o1 = offD[ref] - 1, o2 = offD[bRef[j]] - 1;
    // buf.compare(target, tStart, tEnd, sStart, sEnd) compares the
    // source range against the target range
    return buf.compare(buf, o2, o2 + lenD[bRef[j]], o1, o1 + lenD[ref]) < 0;
  }
  return kind !== 3 && bKind[j] === 3;
}
function consider(c: number, l1: number, l2: number, kind: number, ref: number) {
  if (bLen === 10 && !better(c, l1, l2, kind, ref, 9)) return;
  let p = bLen < 10 ? bLen : 9;
  while (p > 0 && better(c, l1, l2, kind, ref, p - 1)) {
    bC[p] = bC[p - 1]; bL1[p] = bL1[p - 1]; bL2[p] = bL2[p - 1];
    bKind[p] = bKind[p - 1]; bRef[p] = bRef[p - 1];
    p--;
  }
  bC[p] = c; bL1[p] = l1; bL2[p] = l2; bKind[p] = kind; bRef[p] = ref;
  if (bLen < 10) bLen++;
}

for (const idx of distinctA) {
  let len = 1;
  while (len < 4 && idx >= baseA[len + 1]) len++;
  consider(countsA[idx], lexOf(idx - baseA[len], len), 0, 0, idx);
}
for (const s of slotsB) consider(cntsB[s], lexB[s], 0, 1, s);
for (const s of slotsC) consider(cntsC[s], lexC1[s], lexC2[s], 2, s);
for (const s of slotsD) consider(cntsD[s], lexD1[s], lexD2[s], 3, s);

// ---- decode the final ten ----
function decodeCode(code: number, len: number): string {
  const chars = new Array(len);
  for (let p = len - 1; p >= 0; p--) {
    const d = code % 27;
    chars[p] = String.fromCharCode(96 + d);
    code = (code - d) / 27;
  }
  return chars.join('');
}
function decodePack(pack: number, len: number): string {
  const chars = new Array(len);
  for (let p = len - 1; p >= 0; p--) {
    chars[p] = String.fromCharCode(96 + (pack & 31));
    pack >>= 5;
  }
  return chars.join('');
}
let out = '';
for (let j = 0; j < bLen; j++) {
  const kind = bKind[j], ref = bRef[j];
  let w: string;
  if (kind === 0) {
    let len = 1;
    while (len < 4 && ref >= baseA[len + 1]) len++;
    w = decodeCode(ref - baseA[len], len);
  } else if (kind === 1) {
    const pack = keysB[ref] - 1;
    w = decodePack(pack, pack >= 33554432 ? 6 : 5);
  } else if (kind === 2) {
    const pack2 = keyC2[ref] - 1;
    let len2 = 1, minNext = 32;
    while (pack2 >= minNext) { len2++; minNext <<= 5; }
    w = decodePack(keyC1[ref], 6) + decodePack(pack2, len2);
  } else {
    w = buf.toString('latin1', offD[ref] - 1, offD[ref] - 1 + lenD[ref]);
  }
  out += w + ' ' + bC[j] + '\n';
}
try { mkdirSync(outDir, { recursive: true }); } catch {}
writeFileSync(outDir + '/' + inName.replace(/\.in$/, '.out'), out);
