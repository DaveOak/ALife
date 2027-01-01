// Lenia, after Bert Wang-Chak Chan. Follows the OpenLenia tutorial "From Conway to Lenia" stage by stage.
// The world wraps round at the edges. Cells hold 0 to 1; each step adds growth(weighted sum of neighbours) / T.

const bell = (x, m, s) => Math.exp(-(((x - m) / s) ** 2) / 2);

// 2D Fourier transform of an N x N complex field, N a power of two. Forward leaves the result in
// bit-reversed order and inverse expects it that way, so nothing is ever reordered.
class FFT2 {
  constructor(n) {
    this.n = n;
    this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / n); this.sin[i] = Math.sin(2 * Math.PI * i / n); }
  }
  forward(re, im) { this.rows(re, im, false); this.cols(re, im, false); }
  inverse(re, im) {
    this.cols(re, im, true); this.rows(re, im, true);
    const k = 1 / (this.n * this.n);
    for (let i = 0; i < re.length; i++) { re[i] *= k; im[i] *= k; }
  }
  rows(re, im, inv) {
    const { n, cos, sin } = this;
    for (let r = 0; r < n * n; r += n) {
      for (let h = inv ? 1 : n / 2; inv ? h < n : h >= 1; h = inv ? h * 2 : h / 2) {
        const st = n / 2 / h;
        for (let b = r; b < r + n; b += 2 * h) for (let j = 0; j < h; j++) {
          const p = b + j, q = p + h, c = cos[j * st], s = sin[j * st];
          if (inv) {
            const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
            re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
          } else {
            const x = re[p] - re[q], y = im[p] - im[q];
            re[p] += re[q]; im[p] += im[q]; re[q] = x * c + y * s; im[q] = y * c - x * s;
          }
        }
      }
    }
  }
  cols(re, im, inv) {
    const { n, cos, sin } = this;
    for (let h = inv ? 1 : n / 2; inv ? h < n : h >= 1; h = inv ? h * 2 : h / 2) {
      const st = n / 2 / h;
      for (let b = 0; b < n; b += 2 * h) for (let j = 0; j < h; j++) {
        const c = cos[j * st], s = sin[j * st];
        for (let p = (b + j) * n, q = p + h * n, e = p + n; p < e; p++, q++) {
          if (inv) {
            const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
            re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
          } else {
            const x = re[p] - re[q], y = im[p] - im[q];
            re[p] += re[q]; im[p] += im[q]; re[q] = x * c + y * s; im[q] = y * c - x * s;
          }
        }
      }
    }
  }
}

// Kernel shapes: weight at offset (x, y) from the cell. Every one is symmetric, so its transform is real.
const HAND = ['00001110000', '00111111100', '01111111110', '01111111110', '11110001111', '11110001111', '11110001111', '01111111110', '01111111110', '00111111100', '00001110000'];
const SHAPES = {
  // Square neighbourhood. `self` counts the cell itself.
  square: R => (x, y) => Math.max(Math.abs(x), Math.abs(y)) <= R && (x || y) ? 1 : 0,
  squareSelf: R => (x, y) => Math.max(Math.abs(x), Math.abs(y)) <= R ? 1 : 0,
  hand: () => (x, y) => +(HAND[y + 5]?.[x + 5] || 0),
  // Smooth rings, one per entry in k.b, out to radius R * k.r.
  rings: (R, k) => (x, y) => {
    const b = k.b, d = Math.sqrt(x * x + y * y) / R * b.length / (k.r || 1);
    return d < b.length ? b[Math.floor(d)] * bell(d % 1, 0.5, 0.15) : 0;
  },
};

// Growth rules. The transform leaves dust in the last decimal places, and sums often land exactly on a
// cut-off (two full neighbours of eight is 0.25), so every rule with a hard edge rounds the dust away first.
const snap = u => Math.round(u * 1e9) / 1e9;
const GROWTH = {
  life: u => { u = Math.round(u); return u === 3 ? 1 : u < 2 || u > 3 ? -1 : 0; },
  bosco: u => { u = Math.round(u); return (u >= 34 && u <= 45 ? 1 : 0) - (u < 34 || u > 58 ? 1 : 0); },
  primordia: u => { u = Math.round(u * 12); return u >= 20 && u <= 24 ? 1 : u <= 18 || u >= 32 ? -1 : 0; },
  steps: u => { u = snap(u); return u >= 0.20 && u <= 0.25 ? 1 : u <= 0.19 || u >= 0.33 ? -1 : 0; },
  band: u => { u = snap(u); return u >= 0.12 && u <= 0.15 ? 1 : -1; },
  bell: (u, k) => bell(u, k.m, k.s) * 2 - 1,
};

// rule: { R, T, shape, growth, sum (kernel not normalised), kernels: [{b,m,s,h,r,c0,c1}], target: [per channel], soft }
class Lenia {
  constructor(rule, size, scale = 1) {
    this.rule = rule; this.n = size; this.scale = scale; this.T = rule.T; this.R = rule.R * scale;
    this.kernels = rule.kernels.map(k => ({ h: 1, r: 1, c0: 0, c1: 0, ...k }));
    this.channels = 1 + Math.max(...this.kernels.map(k => Math.max(k.c0, k.c1)));
    const cells = size * size, field = () => new Float64Array(cells), each = () => Array.from({ length: this.channels }, field);
    this.A = each(); this.U = each(); this.H = each();
    this.fft = new FFT2(size); this.fr = each(); this.fi = each(); this.wr = field(); this.wi = field();
    this.fK = this.kernels.map(k => this.spectrum(k));
    this.step = 0;
  }
  // Kernel weights on the world's grid, cell (0,0) at the centre of the kernel.
  weights(k) {
    const { n } = this, w = SHAPES[this.rule.shape](this.R, k), K = new Float64Array(n * n);
    let sum = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) sum += K[y * n + x] = w(x < n / 2 ? x : x - n, y < n / 2 ? y : y - n);
    if (!this.rule.sum) for (let i = 0; i < K.length; i++) K[i] /= sum;
    return K;
  }
  spectrum(k) { const re = this.weights(k), im = new Float64Array(re.length); this.fft.forward(re, im); return re; }

  run() {
    const { A, U, H, fr, fi, wr, wi, fK, fft, kernels, rule, T } = this, N = wr.length, grow = GROWTH[rule.growth];
    for (let c = 0; c < this.channels; c++) { fr[c].set(A[c]); fi[c].fill(0); fft.forward(fr[c], fi[c]); U[c].fill(0); H[c].fill(0); }
    // Two real sums come out of each inverse transform: one in the real part, one in the imaginary part.
    for (let i = 0; i < kernels.length; i += 2) {
      const k = kernels[i], l = kernels[i + 1], P = fK[i], ar = fr[k.c0], ai = fi[k.c0];
      if (l) { const Q = fK[i + 1], br = fr[l.c0], bi = fi[l.c0]; for (let j = 0; j < N; j++) { wr[j] = P[j] * ar[j] - Q[j] * bi[j]; wi[j] = P[j] * ai[j] + Q[j] * br[j]; } }
      else for (let j = 0; j < N; j++) { wr[j] = P[j] * ar[j]; wi[j] = P[j] * ai[j]; }
      fft.inverse(wr, wi);
      this.add(k, wr, grow); if (l) this.add(l, wi, grow);
    }
    for (let c = 0; c < this.channels; c++) {
      const a = A[c], h = H[c];
      if (rule.soft) for (let j = 0; j < N; j++) a[j] = 1 / (1 + Math.exp(-4 * (a[j] + h[j] / T - 0.5)));
      else for (let j = 0; j < N; j++) { const v = a[j] + h[j] / T; a[j] = v < 0 ? 0 : v > 1 ? 1 : v; }
    }
    this.step++;
  }
  add(k, u, grow) {
    const h = this.H[k.c1], s = this.U[k.c0], a = this.A[k.c1], target = this.rule.target?.[k.c1];
    if (target) for (let j = 0; j < u.length; j++) { h[j] += k.h * (bell(u[j], k.m, k.s) - a[j]); s[j] += u[j]; }
    else for (let j = 0; j < u.length; j++) { h[j] += k.h * grow(u[j], k); s[j] += u[j]; }
  }

  clear() { for (const a of this.A) a.fill(0); this.step = 0; }
  // Random soup. The rules for whole states get whole states.
  soup(rand = Math.random) {
    const q = this.rule.states;
    for (const a of this.A) for (let i = 0; i < a.length; i++) a[i] = q ? Math.floor(rand() * (q + 1)) / q : rand();
    this.step = 0;
  }
  // Put a creature down with its top left cell at (x, y). Enlarging repeats the nearest cell, as the tutorial does.
  place(creature, x, y) {
    const { n } = this;
    creature.forEach((rows, c) => {
      const h = rows.length, w = rows[0].length, H = Math.round(h * this.scale), W = Math.round(w * this.scale);
      const near = (i, a, b) => b > 1 ? Math.floor(i * (a - 1) / (b - 1) + 0.5) : 0;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const v = rows[near(j, h, H)][near(i, w, W)];
        if (v) this.A[c][((y + j) % n + n) % n * n + ((x + i) % n + n) % n] = v;
      }
    });
  }
  // Paint (or rub out) a soft-edged disc.
  brush(x, y, r, erase) {
    const { n } = this;
    for (let j = Math.ceil(-r); j <= r; j++) for (let i = Math.ceil(-r); i <= r; i++) {
      const d = Math.hypot(i, j) / r; if (d > 1) continue;
      const p = ((Math.floor(y) + j) % n + n) % n * n + ((Math.floor(x) + i) % n + n) % n;
      for (const a of this.A) a[p] = erase ? 0 : this.rule.states ? 1 : Math.max(a[p], Math.random() * (1 - d * d));
    }
  }
  get mass() { let m = 0; for (const a of this.A) for (let i = 0; i < a.length; i++) m += a[i]; return m; }
}

if (typeof module !== 'undefined') module.exports = { Lenia, GROWTH, bell };
