// Fastest top-10 word frequency (Node 22, standard library only).
//
// The input is lowercase ASCII words separated by whitespace. Instead of
// splitting the text into a string per word and counting those in a Map,
// this scans the raw bytes once. A word of at most 12 letters is packed
// into two integers: the first six letters in k1, the next six in k2,
// five bits per letter (a-z as 1..26) behind a sentinel 1 bit, so the
// packing is unique and the length is recoverable from the bit length.
// Packed words are counted in a small open-addressing hash table over
// typed arrays (bucket from an FNV-1a hash of the letters, full k1/k2
// comparison on every probe, so hash collisions only cost a probe).
// Words longer than 12 letters are rare in prose-like text; they are
// counted as strings in a Map. Finally the 10th-highest count is found,
// every word above it is kept, and among the words tied at that count
// the lexicographically smallest ones that fit are kept (compared on
// their packed digits, without decoding the losers).

const { readFileSync, writeFileSync, readdirSync } = require('node:fs');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
let inName = '';
for (const name of readdirSync(inDir)) {
  if (name.endsWith('.in')) { inName = name; break; }
}
const buf = readFileSync(inDir + '/' + inName);
const n = buf.length;

// Hash table sized from the input length; it doubles past 70% load.
let cap = 4096;
while (cap < n / 24) cap <<= 1;
let mask = cap - 1;
let K1 = new Int32Array(cap);
let K2 = new Int32Array(cap);
let C = new Int32Array(cap);
let H = new Int32Array(cap);
let used = 0;
const longCounts = new Map();

let i = 0;
while (i < n) {
  let c = buf[i];
  if (c < 97 || c > 122) { i++; continue; } // skip whitespace
  const start = i;
  let k1 = 1, k2 = 1, len = 0, h = 0x811c9dc5 | 0;
  while (i < n) {
    c = buf[i];
    if (c < 97 || c > 122) break;
    len++;
    if (len <= 6) { k1 = (k1 << 5) + (c - 96); h = Math.imul(h ^ c, 16777619); }
    else if (len <= 12) { k2 = (k2 << 5) + (c - 96); h = Math.imul(h ^ c, 16777619); }
    i++;
  }
  if (len <= 12) {
    let idx = h & mask;
    for (;;) {
      const a = K1[idx];
      if (a === 0) {
        K1[idx] = k1; K2[idx] = k2; C[idx] = 1; H[idx] = h; used++;
        if (used * 10 > cap * 7) {
          const oK1 = K1, oK2 = K2, oC = C, oH = H;
          cap <<= 1; mask = cap - 1;
          K1 = new Int32Array(cap); K2 = new Int32Array(cap);
          C = new Int32Array(cap); H = new Int32Array(cap);
          for (let j = 0; j < oK1.length; j++) {
            const aa = oK1[j];
            if (aa === 0) continue;
            let id2 = oH[j] & mask;
            while (K1[id2] !== 0) id2 = (id2 + 1) & mask;
            K1[id2] = aa; K2[id2] = oK2[j]; C[id2] = oC[j]; H[id2] = oH[j];
          }
        }
        break;
      }
      if (a === k1 && K2[idx] === k2) { C[idx]++; break; }
      idx = (idx + 1) & mask;
    }
  } else {
    const w = buf.toString('latin1', start, i);
    longCounts.set(w, (longCounts.get(w) || 0) + 1);
  }
}

const distinct = used + longCounts.size;

// The ten highest counts, descending; the last one is the tie threshold.
const top = [];
for (let j = 0; j < cap; j++) {
  if (K1[j] === 0) continue;
  const c = C[j];
  if (top.length < 10) {
    let p = top.length;
    while (p > 0 && top[p - 1] < c) p--;
    top.splice(p, 0, c);
  } else if (c > top[9]) {
    let p = 9;
    while (p > 0 && top[p - 1] < c) p--;
    top.splice(p, 0, c);
    top.length = 10;
  }
}
for (const c of longCounts.values()) {
  if (top.length < 10) {
    let p = top.length;
    while (p > 0 && top[p - 1] < c) p--;
    top.splice(p, 0, c);
  } else if (c > top[9]) {
    let p = 9;
    while (p > 0 && top[p - 1] < c) p--;
    top.splice(p, 0, c);
    top.length = 10;
  }
}
const threshold = distinct > 10 ? top[9] : 0;

function decode(a, b) {
  let s = '';
  const l1 = ((31 - Math.clz32(a)) / 5) | 0;
  for (let p = l1 - 1; p >= 0; p--) s += String.fromCharCode(96 + ((a >> (5 * p)) & 31));
  if (b > 1) {
    const l2 = ((31 - Math.clz32(b)) / 5) | 0;
    for (let p = l2 - 1; p >= 0; p--) s += String.fromCharCode(96 + ((b >> (5 * p)) & 31));
  }
  return s;
}

// Lexicographic comparison of two packed words, digit by digit; a word
// that is a prefix of the other comes first.
function cmpPacked(a1, a2, al, b1, b2, bl) {
  const m = al < bl ? al : bl;
  for (let p = 0; p < m; p++) {
    const da = p < 6 ? (a1 >> (5 * ((al < 6 ? al : 6) - 1 - p))) & 31
                     : (a2 >> (5 * (al - 7 - p))) & 31;
    const db = p < 6 ? (b1 >> (5 * ((bl < 6 ? bl : 6) - 1 - p))) & 31
                     : (b2 >> (5 * (bl - 7 - p))) & 31;
    if (da !== db) return da - db;
  }
  return al - bl;
}

const above = [];     // [word, count] with count above the threshold
const tiedShort = []; // up to 10 smallest packed words tied at threshold
const tiedLong = [];  // long words tied at threshold
for (let j = 0; j < cap; j++) {
  if (K1[j] === 0) continue;
  const c = C[j];
  if (distinct <= 10 || c > threshold) {
    above.push([decode(K1[j], K2[j]), c]);
  } else if (c === threshold) {
    const a = K1[j], b = K2[j];
    const len = b > 1 ? 6 + (((31 - Math.clz32(b)) / 5) | 0)
                      : ((31 - Math.clz32(a)) / 5) | 0;
    if (tiedShort.length < 10) {
      let p = tiedShort.length;
      while (p > 0 && cmpPacked(a, b, len, tiedShort[p - 1][0], tiedShort[p - 1][1], tiedShort[p - 1][2]) < 0) p--;
      tiedShort.splice(p, 0, [a, b, len]);
    } else {
      const w = tiedShort[9];
      if (cmpPacked(a, b, len, w[0], w[1], w[2]) < 0) {
        let p = 9;
        while (p > 0 && cmpPacked(a, b, len, tiedShort[p - 1][0], tiedShort[p - 1][1], tiedShort[p - 1][2]) < 0) p--;
        tiedShort.splice(p, 0, [a, b, len]);
        tiedShort.length = 10;
      }
    }
  }
}
for (const [w, c] of longCounts) {
  if (distinct <= 10 || c > threshold) above.push([w, c]);
  else if (c === threshold) tiedLong.push(w);
}

if (distinct > 10) {
  const need = 10 - above.length;
  const tiedWords = tiedShort.map((e) => decode(e[0], e[1]));
  tiedLong.sort();
  for (let j = 0; j < Math.min(need, tiedLong.length); j++) tiedWords.push(tiedLong[j]);
  tiedWords.sort();
  for (let j = 0; j < need; j++) above.push([tiedWords[j], threshold]);
}

above.sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0));
const out = above.map((e) => e[0] + ' ' + e[1]).join('\n') + (above.length ? '\n' : '');
writeFileSync(outDir + '/' + inName.slice(0, -3) + '.out', out);
