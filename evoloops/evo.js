// Evoloop, Hiroki Sayama's evolving self-reproducing loops (1998). Nine states, and each cell looks only at
// itself and its four neighbours. Nothing is random: the same start always gives the same history. The
// world wraps round at the edges.
//
// 0 empty, 1 core, 2 sheath, 3, 5 and 6 short-lived helpers for turning, joining and budding, 4 the turn
// gene, 7 the grow gene, 8 the dissolver.

// Sayama's listed rules, by centre state. Each is the neighbours going round (north, east, south, west) and
// then the new state, and holds for all four rotations.
const EVO_LISTED = {
  0: `00012 00043 00122 00152 00212 00242 00422 00452 00752 01022 02141 02171 02322 11221 12121 12321 12421 12451
      12526 12626 12721 12751 13421 13721 14221 14251 14321 14351 14421 14621 17221 17251 17561 17621 17721`,
  1: `00011 00121 00211 00244 00277 01211 01244 01277 02021 02111 02121 02131 02211 02244 02277 02324 02414 02424
      02434 02511 02527 02543 02577 02717 02727 02735 05121 05424 05727 06211 06244 06277 11121 11221 11244 11251
      11277 11621 12121 12131 12151 12221 12244 12277 12321 12424 12434 12527 12543 12577 12626 12727 12735 13221
      13321 15424 15727 16244 16277 22244 22277 22434 22737 23244 23277 24266 24333 26276`,
  2: `00012 00022 00042 00052 00060 00071 00122 00152 00212 00222 00232 00242 00260 00272 00324 00423 00452 00545
      00575 00620 00722 00752 01022 01122 01222 01422 01722 02022 02032 02052 02065 02073 02122 02152 02212 02222
      02232 02323 02422 02452 02525 02620 02650 02722 02752 03122 03222 03422 03452 03722 04122 04222 04422 05122
      05425 05725 06125 06212 06425 06725 07122 07222 07722 11222 12222 12232 12242 12272 12323 13222 14222 16222
      17222 22242 22272 22342 22372 22432 22442 22732 22772 23243 23273`,
  3: `00013 00022 00032 00043 00074 00123 00322 00421 01021 01250 02123 02423 02521 02723 03321 12123 12423 12521
      12723 24243 24251 24273 25271 27273`,
  4: `00001 00021 01020 01120 01220 01250 01620 02120 02150 02221 02321 02626 03120 03221`,
  5: `00025 00125 00215 00232 00245 00275 00425 00725 02022 02052 02125 02152 02425 02725 03120`,
  6: `02022 02122 02220 02422 02722 12220 22240 22270`,
  7: `01020 01120 01220 01250 01620 02120 02150 02221 02320 02626 03120`,
};

const EVO_RULES = (() => {
  const T = new Uint8Array(9 ** 5);
  for (let i = 0; i < T.length; i++) {
    const [c, ...a] = i.toString(9).padStart(5, '0').split('').map(Number), has = s => a.includes(s);
    const busy = a.filter(s => s === 1 || s === 2 || s === 4 || s === 6 || s === 7).length > 1;
    // What happens where no listed rule fits. A dissolver spreads through whatever it touches, then goes.
    if (c === 8) T[i] = 0;
    else if (has(8)) T[i] = c < 2 ? (a.some(s => s > 1 && s < 8) ? 8 : c) : c === 2 || c === 3 || c === 5 ? 0 : 1;
    // Evoloop's own additions let damaged or crowded loops carry on. Anything left over starts to dissolve.
    else if (c === 0) T[i] = has(1) && busy ? 1 : 0;
    else if (c === 1) T[i] = busy && has(7) ? 7 : busy && has(6) ? 6 : busy && has(4) ? 4 : 8;
    else if (c === 2) T[i] = has(3) ? 1 : has(2) ? 2 : 8;
    else if (c === 4 || c === 6 || c === 7) T[i] = has(0) && busy ? 0 : 8;
    else T[i] = 8;
  }
  for (const c in EVO_LISTED) for (const r of EVO_LISTED[c].split(/\s+/)) {
    for (let k = 0; k < 4; k++) T[parseInt(c + r.slice(k, 4) + r.slice(0, k), 9)] = +r[4];
  }
  return T;
})();

// The ancestor: a loop of size 13, the length of a side of its inner sheath.
const EVO_ANCESTOR = [
  '02222222222222220', '27017017017011112', '21222222222222212', '20200000000000212', '27200000000000212',
  '21200000000000212', '20200000000000212', '27200000000000212', '21200000000000212', '20200000000000212',
  '27200000000000272', '21200000000000202', '20200000000000212', '27200000000000272', '21222222222222202',
  '20710710710410412', '02222222222222250',
];

class Evoloop {
  // One ancestor in the middle, or several scattered by the seed.
  constructor({ size = 200, loops = 1, seed = 1 } = {}) {
    this.n = size; this.step = 0; this.cells = new Uint8Array(size * size); this.next = new Uint8Array(size * size);
    if (loops === 1) { this.place(size / 2 - 8 | 0, size / 2 - 8 | 0); return; }
    let s = seed >>> 0;
    const rand = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    for (let i = 0, tries = 0; i < loops && tries < 500; tries++) if (this.place(Math.floor(rand() * size), Math.floor(rand() * size))) i++;
  }
  at(x, y) { const n = this.n; return ((y % n + n) % n) * n + (x % n + n) % n; }
  // Puts an ancestor with its corner at x, y, unless something is in the way.
  place(x, y) {
    for (let j = -2; j < 19; j++) for (let i = -2; i < 19; i++) if (this.cells[this.at(x + i, y + j)]) return false;
    EVO_ANCESTOR.forEach((r, j) => { for (let i = 0; i < 17; i++) this.cells[this.at(x + i, y + j)] = +r[i]; });
    return true;
  }
  erase(x, y, r) { for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r) this.cells[this.at(x + i, y + j)] = 0; }
  run() {
    const { n, cells: A, next: B } = this;
    for (let y = 0; y < n; y++) {
      const up = (y ? y - 1 : n - 1) * n, row = y * n, down = (y + 1 === n ? 0 : y + 1) * n;
      let w = A[row + n - 1], c = A[row];
      for (let x = 0; x < n; x++) {
        const e = A[row + (x + 1 === n ? 0 : x + 1)];
        B[row + x] = EVO_RULES[(((c * 9 + A[up + x]) * 9 + e) * 9 + A[down + x]) * 9 + w];
        w = c; c = e;
      }
    }
    this.cells = B; this.next = A; this.step++;
  }
  // Every whole loop: its inner sheath's corner, its size, and its genes read round the ring. A loop is a
  // square of sheath with nothing inside and an unbroken ring of core outside. Ones being built, or
  // dissolving, don't count.
  loops() {
    const { n, cells: A } = this, out = [], get = (x, y) => A[this.at(x, y)];
    for (let y = 0; y < n; y++) search: for (let x = 0; x < n; x++) {
      if (A[y * n + x] !== 2 || get(x + 1, y) !== 2 || get(x, y + 1) !== 2) continue;
      let s = 2, h = 2;
      while (s < 60 && get(x + s, y) === 2) s++;
      while (h < 60 && get(x, y + h) === 2) h++;
      if (s !== h) continue;
      for (let k = 0; k < s; k++) if (get(x + k, y + s - 1) !== 2 || get(x + s - 1, y + k) !== 2) continue search;
      for (let j = 1; j < s - 1; j++) for (let i = 1; i < s - 1; i++) if (get(x + i, y + j)) continue search;
      let ring = '';
      for (let k = -1; k < s; k++) ring += get(x + k, y - 1);
      for (let k = -1; k < s; k++) ring += get(x + s, y + k);
      for (let k = s; k > -1; k--) ring += get(x + k, y + s);
      for (let k = s; k > -1; k--) ring += get(x - 1, y + k);
      if (/[28]/.test(ring) || !/[47]/.test(ring)) continue;
      out.push({ x, y, size: s, ring });
    }
    return out;
  }
}
if (typeof module !== 'undefined') module.exports = { Evoloop, EVO_RULES, EVO_ANCESTOR };
