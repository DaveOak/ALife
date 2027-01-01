// Conway's Life with colour genes. Every live cell carries three genes, each red, green or blue
// (0, 1, 2). The highest-ranking gene it holds is the colour it shows. A newborn takes one gene, at
// random, from each of its three parents. The world wraps round at the edges.
//
// In the original rule colour is only passed on. Here each colour can also have its own birth and
// survival counts, so that showing a colour means living by that colour's rule.

// The colour shown by each of the 27 gene triples, by what ranks highest.
const TRIPLES = Array.from({ length: 27 }, (_, g) => [g % 3, Math.floor(g / 3) % 3, Math.floor(g / 9)]);
const RANKINGS = {
  ordered: g => Math.min(...g),                                  // red beats green beats blue
  // Red beats green, green beats blue, blue beats red. Holding all three, the first gene decides.
  cyclic: g => { const s = [...new Set(g)]; return s.length === 1 ? s[0] : s.length === 3 ? g[0] : (s[0] + 1) % 3 === s[1] ? s[0] : s[1]; },
};
const bits = s => [...s].reduce((m, d) => m | 1 << d, 0);
// 'B3/S23' to masks of neighbour counts.
const parse = r => { const [, b, s] = /^B([0-8]*)\/S([0-8]*)$/.exec(r); return { b: bits(b), s: bits(s) }; };

class GeneLife {
  // rules: one 'B3/S23' per colour. Or with ruleBy 'mix', one each for cells whose three genes are all
  // the same, of two colours, and all different. mating: 'any', 'outbreed' (parents must not all show one colour),
  // or 'kin' (they must). mutation: chance that a passed-on gene turns into a random one.
  // red: if set, the share of genes that start red, with green and blue splitting the rest.
  // hidden: false gives every cell three matching genes, and a child copies one parent outright.
  // eat: a cell dies when at least this many neighbours show the colour that eats it. Red eats green,
  // green eats blue, blue eats red. 0 turns it off.
  constructor({ size = 128, rules = ['B3/S23', 'B3/S23', 'B3/S23'], ranking = 'ordered', mating = 'any', mutation = 0, eat = 0, hidden = true, ruleBy = 'colour', red = null, seed = 1, fill = 0.35 } = {}) {
    this.n = size; this.cells = new Uint8Array(size * size); this.next = new Uint8Array(size * size);  // 0 dead, else 1 + triple
    this.ruleBy = ruleBy; this.setRanking(ranking);
    this.setRules(rules); this.mating = mating; this.mutation = mutation; this.eat = eat; this.hidden = hidden; this.red = red;
    this.seed = seed >>> 0 || 1; this.step = 0; this.births = 0; this.deaths = 0; this.fill(fill);
  }
  setRanking(r) {
    this.shows = Uint8Array.from([3, ...TRIPLES.map(RANKINGS[r])]);
    this.lives = this.ruleBy === 'mix' ? Uint8Array.from([3, ...TRIPLES.map(g => new Set(g).size - 1)]) : this.shows;  // which rule a cell lives by
  }
  setRules(rules) { this.rules = rules; const r = rules.map(parse); this.B = r.map(x => x.b); this.S = r.map(x => x.s); this.anyB = this.B[0] | this.B[1] | this.B[2]; }
  rand() { let x = this.seed; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.seed = x >>> 0; return this.seed / 4294967296; }
  // A random live cell.
  newcomer() {
    if (this.red === null) return 1 + Math.floor(this.rand() * (this.hidden ? 27 : 3)) * (this.hidden ? 1 : 13);
    const g = () => { const r = this.rand(); return r < this.red ? 0 : r < (1 + this.red) / 2 ? 1 : 2; };
    return this.hidden ? 1 + g() + 3 * g() + 9 * g() : 1 + 13 * g();
  }
  fill(p) { for (let i = 0; i < this.cells.length; i++) this.cells[i] = this.rand() < p ? this.newcomer() : 0; this.step = 0; }
  run() {
    const { n, cells, next, shows, lives, B, S, anyB, mating, mutation, eat } = this, near = new Int32Array(8);
    let births = 0, deaths = 0;
    for (let y = 0; y < n; y++) {
      const u = (y ? y - 1 : n - 1) * n, m = y * n, d = (y < n - 1 ? y + 1 : 0) * n;
      for (let x = 0; x < n; x++) {
        const l = x ? x - 1 : n - 1, r = x < n - 1 ? x + 1 : 0;
        const a0 = cells[u + l], a1 = cells[u + x], a2 = cells[u + r], a3 = cells[m + l], a4 = cells[m + r], a5 = cells[d + l], a6 = cells[d + x], a7 = cells[d + r];
        const c = (a0 > 0) + (a1 > 0) + (a2 > 0) + (a3 > 0) + (a4 > 0) + (a5 > 0) + (a6 > 0) + (a7 > 0), me = cells[m + x];
        let out = 0;
        if (me) {
          const k = shows[me], foe = (k + 2) % 3;
          const safe = !eat || (shows[a0] === foe) + (shows[a1] === foe) + (shows[a2] === foe) + (shows[a3] === foe) + (shows[a4] === foe) + (shows[a5] === foe) + (shows[a6] === foe) + (shows[a7] === foe) < eat;
          if (safe && S[lives[me]] >> c & 1) out = me; else deaths++;
        }
        else if (c >= 3 && anyB >> c & 1) {
          let k = 0;
          if (a0) near[k++] = a0; if (a1) near[k++] = a1; if (a2) near[k++] = a2; if (a3) near[k++] = a3; if (a4) near[k++] = a4; if (a5) near[k++] = a5; if (a6) near[k++] = a6; if (a7) near[k++] = a7;
          // With more than three neighbours, three of them at random are the parents.
          if (c > 3) for (let i = 0; i < 3; i++) { const j = i + Math.floor(this.rand() * (c - i)), t = near[i]; near[i] = near[j]; near[j] = t; }
          const same = shows[near[0]] === shows[near[1]] && shows[near[1]] === shows[near[2]];
          if (mating === 'any' || (mating === 'kin') === same) {
            const q = this.rand() * 27 | 0, g = TRIPLES[q];   // three independent picks in one draw
            let g0 = TRIPLES[near[0] - 1][g[0]], g1 = TRIPLES[near[1] - 1][g[1]], g2 = TRIPLES[near[2] - 1][g[2]];
            if (mutation) { if (this.rand() < mutation) g0 = this.rand() * 3 | 0; if (this.rand() < mutation) g1 = this.rand() * 3 | 0; if (this.rand() < mutation) g2 = this.rand() * 3 | 0; }
            const child = this.hidden ? 1 + g0 + 3 * g1 + 9 * g2 : near[q % 3];
            if (B[lives[child]] >> c & 1) { out = child; births++; }
          }
        }
        next[m + x] = out;
      }
    }
    this.cells = next; this.next = cells; this.births = births; this.deaths = deaths; this.step++;
  }
  // Live cells, and the share of cells showing and of genes carrying each colour.
  census() {
    const show = [0, 0, 0], gene = [0, 0, 0]; let live = 0;
    for (const c of this.cells) if (c) { live++; show[this.shows[c]]++; for (const g of TRIPLES[c - 1]) gene[g]++; }
    return { live, show: show.map(v => live ? v / live : 0), gene: gene.map(v => live ? v / live / 3 : 0) };
  }
}

if (typeof module !== 'undefined') module.exports = { GeneLife, TRIPLES, RANKINGS };
