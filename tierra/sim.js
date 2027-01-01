// A Tierra-style virtual computer, after Tom Ray's 32-instruction set.
// All creatures share one circular memory ("the soup"). Anyone may read or run
// any cell; a creature may only write to its own block and its embryo's block.
const OPS = ['nop_0','nop_1','or1','shl','zero','if_cz','sub_ab','sub_ac','inc_a','inc_b','dec_c','inc_c',
  'push_ax','push_bx','push_cx','push_dx','pop_ax','pop_bx','pop_cx','pop_dx','jmp','jmpb','call','ret',
  'mov_cd','mov_ab','mov_iab','adr','adrb','adrf','mal','divide'];

const ANCESTOR = `nop_1 nop_1 nop_1 nop_1 zero or1 shl shl mov_cd adrb nop_0 nop_0 nop_0 nop_0 sub_ac mov_ab
adrf nop_0 nop_0 nop_0 nop_1 inc_a sub_ab
nop_1 nop_1 nop_0 nop_1 mal call nop_0 nop_0 nop_1 nop_1 divide jmp nop_0 nop_0 nop_1 nop_0 if_cz
nop_1 nop_1 nop_0 nop_0 push_ax push_bx push_cx
nop_1 nop_0 nop_1 nop_0 mov_iab dec_c if_cz jmp nop_0 nop_1 nop_0 nop_0 inc_a inc_b jmp nop_0 nop_1 nop_0 nop_1 if_cz
nop_1 nop_0 nop_1 nop_1 pop_cx pop_bx pop_ax ret nop_1 nop_1 nop_1 nop_0 if_cz`.split(/\s+/).map(n => OPS.indexOf(n));

// Takeovers: how often the world is sampled, and how many samples in a row a new kind must lead.
const SAMPLE = 1e6, HOLD = 5;

class Creature {
  constructor(id, start, size) {
    this.id = id; this.start = start; this.size = size;
    this.ax = 0; this.bx = 0; this.cx = 0; this.dx = 0; this.ip = start;
    this.stack = new Int32Array(10); this.sp = 0;
    this.errors = 0; this.live = false;
    this.embryo = null; this.written = 0;   // embryo block and cells copied into it
    this.outside = 0;                       // instructions run outside own block since last birth
    this.borrower = false; this.children = 0; this.born = 0; this.geno = null;
    this.up = null; this.down = null;       // reaper queue: head dies next
    this.next = null; this.prev = null;     // slicer ring
  }
}

class Tierra {
  constructor({ bits = 16, seed = 1, mutation = 1, slicePower = 0 } = {}) {
    this.N = 1 << bits; this.mask = this.N - 1;
    this.soup = new Uint8Array(this.N);
    this.owner = new Int32Array(this.N);    // 0 = free, else creature or embryo id
    this.byId = [null]; this.freeIds = [];
    this.endOf = new Int32Array(this.N + 1); // by id: the cell just past its block
    this.rng = (seed | 0) || 1;
    this.slicePower = slicePower; this.searchLimit = 400;
    this.clock = 0; this.births = 0; this.deaths = 0; this.population = 0; this.borrowers = 0;
    this.freeCells = this.N;
    this.head = null; this.tail = null; this.cur = null;
    this.genos = new Map(); this.sizeCount = new Map();
    this.established = [];                  // kinds that have just bred true ten times, for the page to report
    this.leader = null; this.rival = null; this.nextSample = SAMPLE; // who leads, and who may be taking over
    this.takeovers = [];                    // changes of leader, for the page to report
    this.setMutation(mutation);
    this.leader = this.seedAncestor(this.N >> 1).geno;
    this.leader.host = this.leader; this.leader.led = 1;
  }

  rand(n) {                                 // xorshift32
    let x = this.rng; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.rng = x;
    return (x >>> 0) % n;
  }
  gap(period) { return period === Infinity ? Infinity : 1 + this.rand(2 * period); }
  setMutation(m) {
    this.copyPeriod = m > 0 ? Math.max(1, Math.round(2000 / m)) : Infinity;
    this.flawPeriod = m > 0 ? Math.max(1, Math.round(20000 / m)) : Infinity;
    this.rayPeriod = m > 0 ? Math.max(1, Math.round(40000 / m)) : Infinity;
    this.toCopy = this.gap(this.copyPeriod); this.toFlaw = this.gap(this.flawPeriod); this.toRay = this.gap(this.rayPeriod);
  }

  // ---- memory ----
  claim(start, size) {
    const id = this.freeIds.length ? this.freeIds.pop() : this.byId.length;
    const c = new Creature(id, start, size);
    this.byId[id] = c; this.endOf[id] = (start + size) & this.mask;
    for (let i = 0; i < size; i++) this.owner[(start + i) & this.mask] = id;
    this.freeCells -= size;
    return c;
  }
  release(c) {
    for (let i = 0; i < c.size; i++) this.owner[(c.start + i) & this.mask] = 0;
    this.freeCells += c.size;
    this.byId[c.id] = null; this.freeIds.push(c.id);
  }
  // First gap of `size` free cells at or after `from`, going once round the soup.
  // Tests each window from its far end, so gaps that are too small are jumped over.
  findGap(size, from) {
    if (this.freeCells < size) return -1;
    const { owner, mask, N, endOf } = this;
    for (let w = 0; w <= N;) {
      let k = size - 1, o = 0;
      while (k >= 0 && (o = owner[(from + w + k) & mask]) === 0) k--;
      if (k < 0) return (from + w) & mask;
      w += k + ((endOf[o] - (from + w + k)) & mask);
    }
    return -1;
  }
  // The gap left around a block just freed, if it is big enough.
  gapAt(start, size, need) {
    const { owner, mask } = this; let a = start, n = size;
    while (n < need && owner[(a - 1) & mask] === 0) { a = (a - 1) & mask; n++; }
    while (n < need && owner[(a + n) & mask] === 0) n++;
    return n >= need ? a : -1;
  }
  allocate(size, near, keep) {
    let at = this.findGap(size, near);
    while (at < 0) {
      const v = this.head === keep ? keep.down : this.head;
      if (!v) return null;
      const s = v.start, n = v.size;
      this.kill(v);
      at = this.gapAt(s, n, size);
    }
    return this.claim(at, size);
  }

  // ---- life and death ----
  bringToLife(c, parent) {
    c.live = true; c.ip = c.start; c.born = this.clock;
    c.up = this.tail; if (this.tail) this.tail.down = c; else this.head = c; this.tail = c;
    if (!this.cur) { this.cur = c; c.next = c.prev = c; }
    else { const p = this.cur.prev; p.next = c; c.prev = p; c.next = this.cur; this.cur.prev = c; }
    this.population++;
    if (parent) this.setBorrower(c, parent.borrower);
    c.geno = this.register(c, parent); c.geno.count++;
    if (parent && parent.geno === c.geno && ++c.geno.trueBirths === 10)
      this.established.push({ geno: c.geno, at: this.clock, borrower: c.geno.borrowedBirths > c.geno.ownBirths });
    if (c.geno.count > c.geno.peak) c.geno.peak = c.geno.count;
  }
  setBorrower(c, b) { if (c.borrower !== b) { c.borrower = b; this.borrowers += b ? 1 : -1; } }
  kill(c) {
    if (c.up) c.up.down = c.down; else this.head = c.down;
    if (c.down) c.down.up = c.up; else this.tail = c.up;
    if (c.next === c) this.cur = null;
    else { c.prev.next = c.next; c.next.prev = c.prev; if (this.cur === c) this.cur = c.next; }
    c.live = false; this.setBorrower(c, false);
    if (c.embryo) { this.release(c.embryo); c.embryo = null; }
    this.release(c);
    this.population--; this.deaths++;
    const g = c.geno;
    if (--g.count === 0 && g.peak < 5) this.genos.delete(g.code);
  }
  register(c, parent) {
    let code = '';
    for (let i = 0; i < c.size; i++) code += String.fromCharCode(48 + this.soup[(c.start + i) & this.mask]);
    let g = this.genos.get(code);
    if (!g) {
      let n = this.sizeCount.get(c.size) || 0; this.sizeCount.set(c.size, n + 1);
      let tag = ''; for (let k = 0; k < 3 || n > 0; k++) { tag = String.fromCharCode(97 + n % 26) + tag; n = Math.floor(n / 26); }
      g = { code, name: String(c.size).padStart(4, '0') + tag, size: c.size, count: 0, peak: 0,
        parent: parent ? parent.geno.name : null, from: parent ? parent.geno : null, born: this.clock,
        ownBirths: 0, borrowedBirths: 0, trueBirths: 0,
        ran: 0, turns: 0, inOther: 0, inDead: 0, marks: [], host: null, led: 0 };  // see sample()
      this.genos.set(code, g);
    }
    return g;
  }
  seedAncestor(near = this.rand(this.N)) {
    const c = this.allocate(ANCESTOR.length, near, null);
    ANCESTOR.forEach((op, i) => { this.soup[(c.start + i) & this.mask] = op; });
    this.bringToLife(c, null);
    return c;
  }
  cull(fraction) {
    let n = Math.floor(this.population * fraction);
    while (n-- > 0 && this.population > 1) {
      let c = this.head; for (let k = this.rand(this.population); k > 0; k--) c = c.down;
      this.kill(c);
    }
  }
  // Mistakes move a creature towards death, successes away from it.
  fault(c) {
    c.errors++;
    const u = c.up; if (u && c.errors > u.errors) this.swap(u, c);
  }
  reward(c) { const d = c.down; if (d && c.errors <= d.errors) this.swap(c, d); }
  swap(a, b) {                              // a is directly above b
    const u = a.up, d = b.down;
    b.up = u; b.down = a; a.up = b; a.down = d;
    if (u) u.down = b; else this.head = b;
    if (d) d.up = a; else this.tail = a;
  }

  // ---- templates ----
  // Address just past the nearest complement of the nops after `ip`, or -1.
  // dir: 0 = both ways, 1 = forwards, -1 = backwards. Leaves the length in this.tlen.
  seek(ip, dir) {
    const { soup, mask } = this, t = ip + 1; let n = 0;
    while (n < 10 && soup[(t + n) & mask] < 2) n++;
    this.tlen = n;
    if (n === 0) return -1;
    // Pack the wanted pattern into bits and slide a window along, rather than
    // comparing cell by cell. A real instruction inside the window spoils it.
    const full = (1 << n) - 1, limit = this.searchLimit;
    let want = 0; for (let k = 0; k < n; k++) want = want << 1 | (1 - soup[(t + k) & mask]);
    const top = 1 << (n - 1);
    let f = 0, fn = 0, b = 0, bn = 0;       // window bits, and nops in a row so far
    let fp = t + n, bp = ip - 1;            // next cell to take in on each side
    if (dir >= 0) for (let k = 1; k < n; k++) { const v = soup[fp++ & mask]; if (v < 2) { f = (f << 1 | v) & full; fn++; } else fn = 0; }
    if (dir <= 0) for (let k = 1; k < n; k++) { const v = soup[bp-- & mask]; if (v < 2) { b = b >> 1 | (v ? top : 0); bn++; } else bn = 0; }
    for (let d = 0; d < limit; d++) {
      if (dir >= 0) { const v = soup[fp++ & mask]; if (v < 2) { f = (f << 1 | v) & full; if (++fn >= n && f === want) return fp & mask; } else fn = 0; }
      if (dir <= 0) { const v = soup[bp-- & mask]; if (v < 2) { b = b >> 1 | (v ? top : 0); if (++bn >= n && b === want) return (bp + 1 + n) & mask; } else bn = 0; }
    }
    return -1;
  }

  // ---- processor ----
  run(count) {
    const end = this.clock + count;
    while (this.clock < end && this.cur) {
      const c = this.cur;
      const slice = this.slicePower === 0 ? 25 : Math.max(1, Math.round(25 * Math.pow(c.size / 80, this.slicePower)));
      // Where the turn starts is a fair sample of whose code this kind runs.
      const g = c.geno, o = this.owner[c.ip]; g.ran += slice; g.turns++;
      if (o !== c.id) { if (o !== 0 && this.byId[o].live) g.inOther++; else if (!c.embryo || o !== c.embryo.id) g.inDead++; }
      this.turn(c, slice);
      this.cur = c.next;                    // a creature never dies during its own turn
      if (this.clock >= this.nextSample) { this.nextSample += SAMPLE; this.sample(); }
    }
  }

  // ---- takeovers ----
  // Taken at fixed points on the world's own clock, and it never touches the world or
  // its random numbers, so a seed gives the same takeovers and figures on any computer.
  sample() {
    const all = this.top(Infinity), at = this.clock;
    for (const g of all.slice(0, 12)) {
      g.marks.push({ at, ran: g.ran, births: g.ownBirths + g.borrowedBirths, exact: g.trueBirths, turns: g.turns, other: g.inOther, dead: g.inDead });
      if (g.marks.length > 40) g.marks.shift();
    }
    const first = all[0];
    if (!first || first === this.leader) { this.rival = null; return; }
    if (!this.rival || this.rival.geno !== first) this.rival = { geno: first, since: at, held: 0 };
    if (++this.rival.held < HOLD) return;
    const old = this.leader, now = first, bor = g => g.borrowedBirths > g.ownBirths;
    // The kind it is best compared with: for a host its last successful host ancestor, otherwise
    // the old leader if it came from that, or else its last successful ancestor.
    let base = now.from; const line = new Set(); for (let g = base; g; g = g.from) line.add(g);
    if (bor(now) && line.has(old)) base = old;
    else while (base && (base.peak < 20 || (!bor(now) && bor(base)))) base = base.from;
    const common = f => all.find(g => g.count >= 5 && f(g)) || null, host = bor(now) ? common(g => !bor(g)) : now;
    this.takeovers.push({ now, old, nowBor: bor(now), oldBor: bor(old), base, again: now.led > 0, since: this.rival.since, at,
      ...this.compare(now, old, this.rival.since), hosts: [bor(now) ? old.host : base, host], guest: common(bor) });
    now.led++;
    now.host = host; this.leader = now; this.rival = null;
  }
  // Both kinds over the same stretch: from up to ten samples before the lead changed until now.
  compare(now, old, since) {
    const from = Math.max(since - 10 * SAMPLE, now.marks[0].at, old.marks.length ? old.marks[0].at : 0);
    const over = g => {
      const a = g.marks.find(m => m.at >= from), b = g.marks[g.marks.length - 1];
      if (!a || a === b) return null;
      const d = k => b[k] - a[k], births = d('births'), exact = d('exact'), turns = d('turns');
      if (exact < 20) return null;
      return { cost: Math.round(d('ran') / exact), perBirth: Math.round(d('ran') / births), exact: Math.round(exact / births * 100),
        other: Math.round(d('other') / turns * 100), dead: Math.round(d('dead') / turns * 100), births };
    };
    return { from, nowStats: over(now), oldStats: over(old) };
  }
  // Same results as calling step(c) n times, but quicker: registers are kept in
  // locals, and anything rare (a mutation, a flaw, mal, divide) is left to step().
  turn(c, n) {
    if (this.toRay <= n || this.toFlaw <= n) { for (let i = 0; i < n; i++) this.step(c); return; }
    const { soup, mask, owner } = this, id = c.id, stack = c.stack;
    let ax = c.ax, bx = c.bx, cx = c.cx, dx = c.dx, ip = c.ip, sp = c.sp, outside = 0, done = 0;
    let embryo = c.embryo ? c.embryo.id : id;
    for (let i = 0; i < n; i++) {
      const op = soup[ip];
      if (op >= 30) {
        c.ax = ax; c.bx = bx; c.cx = cx; c.dx = dx; c.ip = ip; c.sp = sp; c.outside += outside; outside = 0;
        const k = i - done; this.clock += k; this.toRay -= k; this.toFlaw -= k;
        this.step(c); done = i + 1;
        ax = c.ax; ip = c.ip; embryo = c.embryo ? c.embryo.id : id;
        continue;
      }
      if (owner[ip] !== id) outside++;
      let nip = ip + 1;
      switch (op) {
        case 0: case 1: break;
        case 2: cx ^= 1; break;
        case 3: cx <<= 1; break;
        case 4: cx = 0; break;
        case 5: if (cx !== 0) nip++; break;
        case 6: cx = (ax - bx) | 0; break;
        case 7: ax = (ax - cx) | 0; break;
        case 8: ax = (ax + 1) | 0; break;
        case 9: bx = (bx + 1) | 0; break;
        case 10: cx = (cx - 1) | 0; break;
        case 11: cx = (cx + 1) | 0; break;
        case 12: sp = sp === 9 ? 0 : sp + 1; stack[sp] = ax; break;
        case 13: sp = sp === 9 ? 0 : sp + 1; stack[sp] = bx; break;
        case 14: sp = sp === 9 ? 0 : sp + 1; stack[sp] = cx; break;
        case 15: sp = sp === 9 ? 0 : sp + 1; stack[sp] = dx; break;
        case 16: ax = stack[sp]; sp = sp === 0 ? 9 : sp - 1; break;
        case 17: bx = stack[sp]; sp = sp === 0 ? 9 : sp - 1; break;
        case 18: cx = stack[sp]; sp = sp === 0 ? 9 : sp - 1; break;
        case 19: dx = stack[sp]; sp = sp === 0 ? 9 : sp - 1; break;
        case 20: case 21: case 22: {
          const a = this.seek(ip, op === 21 ? -1 : 0);
          if (a < 0) this.fault(c);
          else { if (op === 22) { sp = sp === 9 ? 0 : sp + 1; stack[sp] = nip & mask; } nip = a; }
          break;
        }
        case 23: nip = stack[sp]; sp = sp === 0 ? 9 : sp - 1; break;
        case 24: dx = cx; break;
        case 25: bx = ax; break;
        case 26: {
          const to = ax & mask, o = owner[to];
          if (o !== 0 && (o === id || o === embryo)) {
            let v = soup[bx & mask];
            if (--this.toCopy <= 0) { v ^= 1 << this.rand(5); this.toCopy = this.gap(this.copyPeriod); }
            soup[to] = v;
            if (o !== id) c.written++;
          } else this.fault(c);
          break;
        }
        default: {
          const a = this.seek(ip, op === 27 ? 0 : op === 28 ? -1 : 1);
          if (a < 0) this.fault(c); else { ax = a; cx = this.tlen; }
        }
      }
      ip = nip & mask;
    }
    c.ax = ax; c.bx = bx; c.cx = cx; c.dx = dx; c.ip = ip; c.sp = sp; c.outside += outside;
    const k = n - done; this.clock += k; this.toRay -= k; this.toFlaw -= k;
  }
  step(c) {
    const { soup, mask, owner } = this;
    this.clock++;
    if (--this.toRay <= 0) { soup[this.rand(this.N)] ^= 1 << this.rand(5); this.toRay = this.gap(this.rayPeriod); }
    let flaw = 0;
    if (--this.toFlaw <= 0) { flaw = this.rand(2) ? 1 : -1; this.toFlaw = this.gap(this.flawPeriod); }
    const ip = c.ip; let nip = ip + 1;
    if (owner[ip] !== c.id) c.outside++;
    switch (soup[ip]) {
      case 0: case 1: break;
      case 2: c.cx ^= 1 + flaw; break;           // flawed: flips the next bit up, or none
      case 3: c.cx <<= 1 + flaw; break;          // flawed: shifts twice, or not at all
      case 4: c.cx = flaw; break;
      case 5: if (c.cx !== 0) nip++; break;
      case 6: c.cx = (c.ax - c.bx + flaw) | 0; break;
      case 7: c.ax = (c.ax - c.cx + flaw) | 0; break;
      case 8: c.ax = (c.ax + 1 + flaw) | 0; break;
      case 9: c.bx = (c.bx + 1 + flaw) | 0; break;
      case 10: c.cx = (c.cx - 1 + flaw) | 0; break;
      case 11: c.cx = (c.cx + 1 + flaw) | 0; break;
      case 12: this.push(c, c.ax); break;
      case 13: this.push(c, c.bx); break;
      case 14: this.push(c, c.cx); break;
      case 15: this.push(c, c.dx); break;
      case 16: c.ax = this.pop(c); break;
      case 17: c.bx = this.pop(c); break;
      case 18: c.cx = this.pop(c); break;
      case 19: c.dx = this.pop(c); break;
      case 20: case 21: case 22: {
        const op = soup[ip], a = this.seek(ip, op === 21 ? -1 : 0);
        if (a < 0) this.fault(c);
        else { if (op === 22) this.push(c, nip & mask); nip = a; }  // returns to the template, whose nops then run
        break;
      }
      case 23: nip = this.pop(c); break;
      case 24: c.dx = c.cx + flaw; break;
      case 25: c.bx = c.ax + flaw; break;
      case 26: {
        const to = c.ax & mask, o = owner[to], e = c.embryo;
        if (o !== 0 && (o === c.id || (e && o === e.id))) {
          let v = soup[c.bx & mask];
          if (--this.toCopy <= 0) { v ^= 1 << this.rand(5); this.toCopy = this.gap(this.copyPeriod); }
          soup[to] = v;
          if (o !== c.id) c.written++;
        } else this.fault(c);
        break;
      }
      case 27: case 28: case 29: {
        const op = soup[ip], a = this.seek(ip, op === 27 ? 0 : op === 28 ? -1 : 1);
        if (a < 0) this.fault(c); else { c.ax = a + flaw; c.cx = this.tlen; }
        break;
      }
      case 30: {
        const n = c.cx;
        if (n < 12 || n > c.size * 3 || n > 1000) { this.fault(c); break; }
        if (c.embryo) { this.release(c.embryo); c.embryo = null; }
        const e = this.allocate(n, (c.start + c.size) & mask, c);
        if (e) { c.embryo = e; c.written = 0; c.ax = e.start; this.reward(c); } else this.fault(c);
        break;
      }
      case 31: {
        const e = c.embryo;
        if (!e || c.written < e.size * 0.5) { this.fault(c); break; }
        c.embryo = null; c.children++; this.births++;
        const b = c.outside > 8; c.outside = 0;
        this.setBorrower(c, b);
        if (b) c.geno.borrowedBirths++; else c.geno.ownBirths++;
        this.bringToLife(e, c); this.reward(c);
        break;
      }
    }
    c.ip = nip & mask;
  }
  push(c, v) { c.sp = (c.sp + 1) % 10; c.stack[c.sp] = v; }
  pop(c) { const v = c.stack[c.sp]; c.sp = (c.sp + 9) % 10; return v; }

  top(n) {
    return [...this.genos.values()].filter(g => g.count).sort((a, b) => b.count - a.count).slice(0, n);
  }
}
if (typeof module !== 'undefined') module.exports = { Tierra, ANCESTOR, OPS };
