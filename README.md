# ALife

Artificial life experiments that run in your browser, live at <https://oakgames.co.uk/alife/>.
Plain HTML and JavaScript: no build step and nothing to install.

- **[Tom Ray's Tierra](https://oakgames.co.uk/alife/tierra/)**: small programs copy themselves in a
  shared memory, mutate, and evolve parasites. Uses Ray's instruction set and ancestor.
- **[Salis](https://oakgames.co.uk/alife/salis/)**: a world like Tierra, by Paul Oliver, where organisms
  must walk through memory to reach things, so distance costs time.
- **[Lenia](https://oakgames.co.uk/alife/lenia/)**: 15 stages from Conway's Game of Life to the smooth,
  gliding creatures of Bert Wang-Chak Chan's Lenia.
- **[Life with genes](https://oakgames.co.uk/alife/genes/)**: Conway's Game of Life where each cell
  carries three colour genes, one from each parent, and shows only the highest-ranking one.
- **[Evoloops](https://oakgames.co.uk/alife/evoloops/)**: Hiroki Sayama's loops of cells, which copy
  themselves, collide and evolve.

To run it locally, serve this folder and open <http://localhost:8000/>:

```bash
python3 -m http.server 8000
```

`index.html` lists the experiments, one `<article>` each, with a live picture made by the
experiments' own scripts.

## Tierra

`sim.js` is the simulator. The same seed and settings always give the same world.

It samples the world every million instructions and records a takeover when a new kind has been the
commonest for five samples running. Sampling never changes the world. `lab.js` is a background
worker that tests whether a parasite can live on a host, for the page's Why? panel.

The memory size, limits and mutation rates are this version's own, not Ray's.

### The Explain link

`explain.php` asks Google's Gemini about a creature's code, or about why one kind took over from
another. It is optional: without it the page offers a link to Google's AI Mode instead. To set it up
on a host that runs PHP:

1. In Google AI Studio, create an API key on a project with billing on. Check Google's terms first:
   they allow only the paid service for sites open to UK, EEA or Swiss visitors, and bar sites aimed
   at, or likely to be used by, under-18s.
2. On the host, copy `tierra/private/config.sample.php` to `config.php` in the same folder and put the
   key in. Git ignores it. Never commit it.
3. Check that `tierra/private/config.sample.php` gives a 403 in a browser. `private/.htaccess` does
   that on Apache. It is a hidden file, so make sure the upload included it. Other servers need their
   own rule.

Answers are saved in `private/cache/`, one per question. New ones are limited per day and per visitor
in `config.php`. `usage.json` holds the counts, with visitors' addresses hashed, and `log.txt` has a
line for each request with its timing, tokens used and any error. To switch Explain off, rename
`config.php`.

## Salis

`sim.js` is a new engine that follows the rules of [Salis version 3](https://github.com/PaulTOliver/salis-v3)
by Paul Oliver. None of his code or ancestors are included, as his repositories have no licence. The
ancestor here, 46 instructions long, was written for this page. The same seed and settings always give the
same world.

It was checked against his C code, built with memory joined into a ring, 32-bit numbers and this engine's
random numbers. Memory and every organism matched at all 3,540 checks across 30 runs, including 24 that
started from scrambled code.

With 65,536 bytes and high mutation, two of six worlds had collapsed to under 12 organisms by 16.5 million
rounds, including the one the page opens with. The other four were still going when stopped, at 36 million
or more. The mutation rate there is 128 times the original's default per byte, so that things happen within
minutes. With 16,384 bytes and very high mutation, 93 of 94 had collapsed within 4 million.

Oliver [described](https://www.youtube.com/watch?v=S8ea0_3ZuEs) storms, walkers, reefs, nests and
"metabolism" in an earlier version. Storms and metabolism turn up here within a few million rounds, and so do
short kinds that breed through each other's code, as walkers do. One world grew something like a reef, over
2 billion rounds after it had collapsed. Full nests haven't been seen.

## Lenia

Follows the [OpenLenia tutorial](https://github.com/OpenLenia/Lenia-Tutorial), "From Conway to Lenia".
`lenia.js` is the engine, `stages.js` the 15 stages and their rules, and `creatures.js` the tutorial's
creatures. The engine was checked against the tutorial's Python code over 60 steps and agrees to
rounding error.

## Life with genes

`genes.js` is the engine. In the original rule colour is only passed on, so the shapes are exactly
Conway's. The variations add a circular ranking, colours that eat each other, limits on who can breed,
other Life rules, and a separate rule for mixed cells, whose three genes aren't all the same. The same seed and settings always give the same world.

In a 48 by 48 world under B3/S0123 with eating, 24 runs of 6,000 steps all kept three colours with
three genes per cell, and none did with a single copied colour.

With a separate rule for mixed cells and no eating, over 12 seeds each:

- **Hybrid vigour** (pure B3/S23, mixed B3/S0123): started at 98% red, all three colours were back to
  about a third each by step 2,000. Each rule on its own settles down.
- **Hybrid zones** (pure B3/S01234, mixed B3/S67): started at 90% red, green and blue died out every time.
- **Conway that won't settle** (pure B3/S23, mixed B3/S236): still at about 5% births a step after 15,000
  steps, against about 0.5% for plain Conway.

## Evoloops

`evo.js` is the engine: Sayama's listed rules, then the general ones that cover every other case. It was
checked against the `Evoloop` rule that comes with Golly. All 59,049 possible neighbourhoods give the same
result, and so does a 200 by 200 world after 8,000 steps. The table in CellPyLib lists the same rules but
fills the gaps without Evoloop's additions. Loops still evolve there, along a different path.

Starting from one loop of size 13, size 4 was the commonest by the end in all five worlds run, 128 to 320
cells wide. From scattered loops it won in 10 of 12. The other two, both 128 wide, jammed into a repeating
cycle of four loops.

## Credits

- Evoloop was created by [Hiroki Sayama](https://bingdev.binghamton.edu/sayama/sdsr/). The rules were read
  from the tables in [Golly](https://golly.sourceforge.io/) and
  [CellPyLib](https://github.com/lantunes/cellpylib).
- Tierra was created by [Tom Ray](https://www.tomray.me/tierra/index.html).
- Salis was created by [Paul Oliver](https://github.com/PaulTOliver/salis-v3).
- Lenia was created by [Bert Wang-Chak Chan](https://chakazul.github.io/lenia.html).
- The creature data in `lenia/creatures.js` is from the OpenLenia tutorial, copyright (c) 2021 Open
  Science Lenia, under the MIT License included in that file.

## Licence

MIT, see [LICENSE](LICENSE). The creature data in `lenia/creatures.js` keeps its own MIT notice.
