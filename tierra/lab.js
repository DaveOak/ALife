// Runs in the background to test one kind of creature against another: fills a fresh world
// with one host, mutation off, adds a few of a parasite, and sees whether it lives there.
if (typeof importScripts === 'function') importScripts('sim.js');
else if (typeof require === 'function') globalThis.Tierra = require('./sim.js').Tierra;

const SEEDS = [5, 6, 7], FILL = 6e6, TRIAL = 14e6;

function put(sim, code) {
  const c = sim.allocate(code.length, sim.rand(sim.N), null);
  for (let i = 0; i < code.length; i++) sim.soup[(c.start + i) & sim.mask] = code.charCodeAt(i) - 48;
  sim.bringToLife(c, null);
  return c.geno;
}
// How many of the guest kind are left at the end, or null if the host can't keep a world going alone.
function trial(host, guest, seed) {
  const sim = new Tierra({ seed, mutation: 0 });
  sim.kill(sim.head); sim.soup.fill(0);
  let h, g; for (let i = 0; i < 20; i++) h = put(sim, host);
  sim.run(FILL);
  if (h.count < 100) return null;
  for (let i = 0; i < 20; i++) g = put(sim, guest);
  for (let t = 0; t < TRIAL && g.count; t += 1e6) sim.run(1e6);
  return g.count;
}
if (typeof importScripts === 'function') onmessage = e => {
  const { id, tests } = e.data;             // tests: [host code, guest code]
  tests.forEach(([host, guest], i) => {
    const alive = [];
    for (const seed of SEEDS) { const n = trial(host, guest, seed); if (n === null) break; alive.push(n); postMessage({ id, i, part: alive.length }); }
    postMessage({ id, i, alive });
  });
  postMessage({ id, done: true });
};
if (typeof module !== 'undefined') module.exports = { trial, SEEDS };
