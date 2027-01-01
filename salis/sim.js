// A world that follows the rules of Salis, Paul Oliver's relative of Tierra. Written for this page from how
// Salis behaves, with an ancestor of its own.
//
// Memory is a ring of bytes, all readable by everyone. An organism owns one block, or two while it builds a
// child. It has an instruction pointer, four registers, a stack of eight, and a seeker: a second pointer
// that must walk, one byte a turn, to wherever it wants to look, read, write or claim memory. Distance
// costs time. Each round gives every organism one turn, oldest first. When more than half of memory is
// owned, the oldest die.

const SALIS_OPS = ('noop nop0 nop1 nop2 nop3 jmpb jmpf adrb adrf ifnz allb allf bswp bclr splt ' +
  'addn subn muln divn incn decn notn shfl shfr zero unit pshn popn load wrte dupl swap').split(' ')
  .concat([...'abcdefghijklmnop'].map(c => 'key' + c), [...'abcdefghijklmnop'].map(c => 'lok' + c));
const OP = Object.fromEntries(SALIS_OPS.map((n, i) => [n, i]));

// The ancestor written for this page, 46 instructions long. It always builds to its right.
const SALIS_ANCESTOR = `
  lokp                 start marker
  adrb keyp nop0       r0 = where I start
  adrf keyo nop1       r1 = where I end
  incn nop1
  subn nop1 nop1 nop0  r1 = my length
  loka                 BREED
  pshn nop0            remember my start
  pshn nop1            and my length
  allf nop1 nop2       claim that much free memory to the right; r2 = where it is
  lokb                 COPY
  load nop0 nop3       read one of my instructions
  wrte nop2 nop3       write it into the child
  incn nop0
  incn nop2
  decn nop1            one fewer to go
  ifnz nop1            any left?
  jmpb keyb            then back to COPY
  splt                 let the child go
  popn nop1            recall my length
  popn nop0            and my start
  jmpb keya            back to BREED
  loko                 end marker`;
const assemble = text => text.trim().split('\n').flatMap(l => l.trim().split(/\s{2,}/)[0].split(' ').map(w => OP[w]));

// Where each of an organism's numbers sits in its slice of the table. R and STACK start runs of 4 and 8.
const IP = 0, SEEK = 1, OWN = 2, OWNLEN = 3, KID = 4, KIDLEN = 5, R = 6, STACK = 10, BORN = 18, KIDS = 19, FIELDS = 20;

class Salis {
  // rays: the chance each round that one random byte of memory is replaced is size / 2 ** rays.
  // copies: how many ancestors to start with, spread evenly.
  constructor({ order = 16, rays = 25, seed = 1, ancestor = assemble(SALIS_ANCESTOR), copies = 1 } = {}) {
    this.size = 2 ** order; this.mask = this.size - 1; this.rays = rays;
    this.mem = new Uint8Array(this.size);      // 7 bits; the low 6 say which instruction
    this.used = new Uint8Array(this.size);     // 1 where somebody owns the byte
    this.owned = 0; this.round = 0; this.turns = 0; this.seed = seed >>> 0;
    this.slots = 1024; this.table = new Uint32Array(this.slots * FIELDS);
    this.first = 0; this.last = -1;            // the queue of living organisms, oldest to youngest
    this.kinds = new Map(); this.tags = new Map(); this.kindAt = new Array(this.slots);
    for (let c = 0; c < copies; c++) {
      const at = this.size / copies * c;
      for (let i = 0; i < ancestor.length; i++) { this.mem[at + i] = ancestor[i]; this.used[at + i] = 1; }
      this.owned += ancestor.length; this.birth(at, ancestor.length);
    }
  }
  rand() { let s = this.seed = (this.seed + 0x6D2B79F5) >>> 0; s = Math.imul(s ^ s >>> 15, 1 | s); s = s + Math.imul(s ^ s >>> 7, 61 | s) ^ s; return (s ^ s >>> 14) >>> 0; }
  get count() { return this.last - this.first + 1; }
  base(id) { return (id & this.slots - 1) * FIELDS; }

  birth(start, length) {
    if (this.count === this.slots) {
      const old = this.table, kinds = this.kindAt, n = this.slots; this.slots *= 2; this.table = new Uint32Array(this.slots * FIELDS); this.kindAt = new Array(this.slots);
      for (let id = this.first; id <= this.last; id++) { const o = (id & n - 1) * FIELDS; this.table.set(old.subarray(o, o + FIELDS), this.base(id)); this.kindAt[id & this.slots - 1] = kinds[id & n - 1]; }
    }
    const b = this.base(++this.last), t = this.table;
    t.fill(0, b, b + FIELDS);
    t[b + IP] = t[b + SEEK] = t[b + OWN] = start; t[b + OWNLEN] = length; t[b + BORN] = this.round;
    const k = this.kindAt[this.last & this.slots - 1] = this.register(start, length);
    if (++k.count > k.peak) k.peak = k.count;
  }
  // An organism's kind is the code it was born with, named by length and then a tag: 0046aaa. Changes made to
  // it later don't count until it has children. Kinds that never reached five at once are forgotten.
  register(start, length) {
    let code = '';
    for (let i = 0; i < length; i++) code += String.fromCharCode(48 + (this.mem[start + i & this.mask] & 63));
    let k = this.kinds.get(code);
    if (!k) {
      let n = this.tags.get(length) || 0, tag = ''; this.tags.set(length, n + 1);
      for (let i = 0; i < 3 || n > 0; i++) { tag = String.fromCharCode(97 + n % 26) + tag; n = Math.floor(n / 26); }
      k = { code, name: String(length).padStart(4, '0') + tag, size: length, count: 0, peak: 0 };
      this.kinds.set(code, k);
    }
    return k;
  }
  kind(id) { return this.kindAt[id & this.slots - 1]; }
  top(n) { return [...this.kinds.values()].filter(k => k.count).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, n); }
  // Whether an organism is running code outside its own blocks.
  borrowing(id) { const t = this.table, b = this.base(id), ip = t[b + IP]; return (ip - t[b + OWN] & this.mask) >= t[b + OWNLEN] && (ip - t[b + KID] & this.mask) >= t[b + KIDLEN]; }
  release(start, length) { for (let i = 0; i < length; i++) this.used[start + i & this.mask] = 0; this.owned -= length; }
  death() {
    const k = this.kind(this.first), t = this.table, b = this.base(this.first++);
    if (--k.count === 0 && k.peak < 5) this.kinds.delete(k.code);
    this.release(t[b + OWN], t[b + OWNLEN]); this.release(t[b + KID], t[b + KIDLEN]);
  }

  run() {
    this.round++;
    while (this.owned > this.size / 2 && this.count > 1) this.death();
    const where = this.rand(), what = this.rand();
    if (this.rays >= 32 ? where < this.size : where % 2 ** this.rays < this.size) this.mem[where & this.mask] = what & 127;
    for (let id = this.first; id <= this.last; id++) this.turn(id);
  }

  turn(id) {
    const { mem, mask, used } = this, t = this.table, b = this.base(id), ip = t[b + IP], op = mem[ip & mask] & 63;
    this.turns++;
    // Up to three register names may follow an instruction. Ones left out mean r0.
    const reg = (skip, k) => {
      for (let i = 0; i <= k; i++) { const m = mem[ip + skip + i & mask] & 63; if (m < 1 || m > 4) return b + R; if (i === k) return b + R + m - 1; }
    };
    const next = () => { t[b + IP] = ip + 1; t[b + SEEK] = ip + 1; };
    let a, c, seek = t[b + SEEK];
    switch (op) {
      case 5: case 6: case 7: case 8: {        // jmpb jmpf adrb adrf: walk the seeker to the lock that fits
        const key = mem[ip + 1 & mask] & 63;
        if (key < 32 || key > 47) return next();
        if ((mem[seek & mask] & 63) !== key + 16) { t[b + SEEK] = op & 1 ? seek - 1 : seek + 1; return; }
        if (op < 7) { t[b + IP] = seek; return; }
        t[reg(2, 0)] = seek; return next();
      }
      case 9: {                                // ifnz: on zero, skip the next instruction
        const m = mem[ip + 1 & mask] & 63;
        t[b + IP] = ip + (m > 0 && m < 5 ? 1 : 0) + (t[reg(1, 0)] ? 1 : 2); t[b + SEEK] = t[b + IP]; return;
      }
      case 10: case 11: {                      // allb allf: claim a free run of bytes, one a turn
        const right = op === 11, want = t[reg(1, 0)], have = t[b + KIDLEN];
        if (!want) return next();
        if (have && seek !== (t[b + KID] + (right ? have : -1)) >>> 0) return next();
        if (have === want) { a = reg(1, 1); next(); t[a] = t[b + KID]; return; }
        if (used[seek & mask]) {               // somebody's in the way: give it up and start again past them
          if (have) { this.release(t[b + KID], have); t[b + KID] = t[b + KIDLEN] = 0; }
        } else {
          used[seek & mask] = 1; this.owned++;
          if (!have || !right) t[b + KID] = seek;
          t[b + KIDLEN]++;
        }
        t[b + SEEK] = right ? seek + 1 : seek - 1; return;
      }
      case 12:                                 // bswp: trade places with the child block
        if (t[b + KIDLEN]) { a = t[b + OWN]; c = t[b + OWNLEN]; t[b + OWN] = t[b + KID]; t[b + OWNLEN] = t[b + KIDLEN]; t[b + KID] = a; t[b + KIDLEN] = c; }
        return next();
      case 13:                                 // bclr: give up the child block
        if (t[b + KIDLEN]) { this.release(t[b + KID], t[b + KIDLEN]); t[b + KID] = t[b + KIDLEN] = 0; }
        return next();
      case 14:                                 // splt: the child block becomes an organism
        a = t[b + KID]; c = t[b + KIDLEN]; t[b + KID] = t[b + KIDLEN] = 0; next();
        if (c) { t[b + KIDS]++; this.birth(a, c); }
        return;
      case 15: t[reg(1, 0)] = t[reg(1, 1)] + t[reg(1, 2)]; return next();
      case 16: t[reg(1, 0)] = t[reg(1, 1)] - t[reg(1, 2)]; return next();
      case 17: t[reg(1, 0)] = Math.imul(t[reg(1, 1)], t[reg(1, 2)]); return next();
      case 18: c = t[reg(1, 2)]; if (c) t[reg(1, 0)] = Math.floor(t[reg(1, 1)] / c); return next();
      case 19: t[reg(1, 0)]++; return next();
      case 20: t[reg(1, 0)]--; return next();
      case 21: a = reg(1, 0); t[a] = t[a] ? 0 : 1; return next();
      case 22: t[reg(1, 0)] <<= 1; return next();
      case 23: t[reg(1, 0)] >>>= 1; return next();
      case 24: t[reg(1, 0)] = 0; return next();
      case 25: t[reg(1, 0)] = 1; return next();
      case 26: a = t[reg(1, 0)]; t.copyWithin(b + STACK + 1, b + STACK, b + STACK + 7); t[b + STACK] = a; return next();
      case 27: t[reg(1, 0)] = t[b + STACK]; t.copyWithin(b + STACK, b + STACK + 1, b + STACK + 8); t[b + STACK + 7] = 0; return next();
      case 28: case 29: {                      // load wrte: walk the seeker there first
        const to = t[reg(1, 0)];
        if (seek !== to) { t[b + SEEK] = (seek - to) >>> 0 <= (to - seek) >>> 0 ? seek - 1 : seek + 1; return; }
        if (op === 28) t[reg(1, 1)] = mem[to & mask];
        else if (!used[to & mask] || (to - t[b + OWN] & mask) < t[b + OWNLEN] || (to - t[b + KID] & mask) < t[b + KIDLEN]) mem[to & mask] = t[reg(1, 1)] & 127;
        return next();
      }
      case 30: t[reg(1, 1)] = t[reg(1, 0)]; return next();
      case 31: a = reg(1, 0); c = reg(1, 1); [t[a], t[c]] = [t[c], t[a]]; return next();
      default: return next();                  // blanks, register names, keys and locks do nothing when run
    }
  }
}
if (typeof module !== 'undefined') module.exports = { Salis, SALIS_OPS, SALIS_ANCESTOR, assemble, IP, SEEK, OWN, OWNLEN, KID, KIDLEN, R, STACK, BORN, KIDS, FIELDS };
