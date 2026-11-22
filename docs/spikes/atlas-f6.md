# Atlas prototype: a Gosper-curve map of the topic tree (F6 T228, D12)

Record only: no lens, no renderer code, no model, no embedding run, no remote call. The question (D12; design
`docs/design/f6-visualizations.md` §5.4): does a deterministic tree-order layout on a Gosper curve give the person a
map that is identical on every draw, stays put as the library grows, keeps similar notes side by side, names every
area at level 1 and lays out and draws fast enough? F5's UMAP spike (`docs/spikes/atlas-f5.md`) was a no-go because
random-start layouts were compared with each other; this gate measures a stored layout against its own update.

## Gate (frozen before any run)

This section is committed alone, before any layout is computed on a reference library. After that commit the
thresholds, statistics, data and procedures below do not change. A bar found ill-defined later is reported as such in
the results, never edited here.

### What was read before the freeze

Only data facts, to define the trial (no layout, no bar): both clones' change-set history, note counts and source
groups (`scripts/spikes/atlas-f6/explore.ts`, read-only SQL).

| | golden-small (`env-g` clone) | ENV-C (`env-c` clone) |
| --- | --- | --- |
| Active tree | `ad4365de…`, generation 25, 16 live topics, 7 at level 1 | `4aa3915b…`, generation 327, 1,523 live topics, 11 at level 1 |
| Notes with a primary placement | 160 of 160 | 18,632 of 18,632 |
| Stored history | 25 applied change-sets in 7 minutes on 2026-10-17 (place, build, naming, rebalance, one rebuild at generation 6, gate) | 327 applied change-sets in 6 hours on 2026-10-16/17 (build, gate, place, naming, rebalance, rebuilds at 183 and 259) |
| Note creation | one day | every note created on one day (2026-10-16 local) |
| Source groups (`created_from_source_item_id`) | 26, median 6.5 notes, max 12 | 800, median 25, max 25 |

**What D12 needs that is not stored:** neither library holds four weeks of a person's use or a 5 % growth of notes in
its history (ENV-C's build placed 18,495 of its 18,632 notes at generation 1). The trial below therefore holds out
about 5 % of the notes as arrivals and replays the stored applied change-sets after the last rebuild as "the four
weeks". This is a construction from stored data, stated here before the run; it is not a measured month of use.

### The layout under test (both libraries)

- **Notes:** the notes with a primary (rank 0) placement in the clone's active tree. **Topics:** the live topics.
  **Areas:** the live level-1 topics (children of the root).
- **Tree order:** depth-first from the root; siblings by (`position`, id); at each topic its own notes first, then its
  children's runs. Notes on the root itself come first and belong to no area.
- **In-topic order (the "fixed in-topic order"):** recursive principal-axis bisection of the topic's own notes on
  their stored unit vectors: the principal axis of the centred set (power iteration on the set's Gram matrix, 30
  iterations, deterministic start, sign chosen so the projection order agrees with the parent split's), notes sorted
  by projection (ties by id), split at the middle (first half `ceil(n/2)`), each half ordered the same way, recursively
  down to sets of 3 or fewer (sorted by projection). Notes without a vector follow, by id.
- **Curve:** the L-system A→A−B−−B+A++AA+B−, B→+A−BB−−B−A++A+B, 60°, from cell (0, 0) heading +q, axial hex
  coordinates. The level-n string is a prefix of the level-(n+1) string, so the first M cells of a deep level are used
  (M = notes + reserved cells); consecutive cells are adjacent, so every run of the tree order is one connected
  region.
- **Orientation:** one of 12 lattice symmetries (6 rotations × mirror), the one with the largest cell pitch that fits
  the level-1 map box (832 × 652 px at x 128, y 212 in a 1440 × 900 frame, the mock's geometry); ties by index. Chosen
  once at edition 0 and kept by every later edition in the trial.
- **Edition:** the stored map: the orientation, a cell for every note, and each topic's block (its own-notes run plus
  its reserved cells, a contiguous range of the curve). A new edition is a full layout of the current state (the pure
  function above), the orientation kept.
- **Update in place** (one step = one replayed change-set or one arrival batch): a removed note frees its cell. A note
  keeps its cell while the block's topic is still live, is its current topic or a current ancestor of it, and the
  block's area at edition time is the note's current area. Every other note (an arrival, a note whose cell no longer
  qualifies) is placed, in tree order of its current topic then by id, on the first free cell (lowest curve index) of
  the block of its topic or, failing that, of its nearest current ancestor below the root that has a qualifying block
  with a free cell. When no such cell exists, the step makes a new edition.
- **Reserved cells:** attempt 1 reserves none (R = 0). The one retry (below) reserves R = floor(0.10 × notes) cells at
  each new edition, apportioned to the topics with own notes in proportion to their own-note count by largest
  remainder (ties by tree order), placed at the end of each topic's own-notes run; drawn hatched.
- **Rendering at level 1:** cells as hexagons in their area's land (design §3.4 hues, two lightness levels by maximum
  cut, then the exhaustive hue search), 1 px sheet-colour gaps, topic hairlines, area borders, coast and halo, the
  trial's arrivals as `--viz-seq-4` cells; area and topic names placed through the LabelBoard
  (`apps/desktop/src/renderer/components/viz/label-board.ts`) with the committed font table (`tableMeasure`); SVG
  rasterised to PNG by the repository's Electron in a hidden window, dark first, then light.

### Bar 1: byte identity

- **Measure:** the layout file (orientation, every note's cell, topic blocks, outlines and lands, canonical JSON) and
  the level-1 SVG of each theme, produced by two separate processes from the same snapshot; and the layout of the
  snapshot with its rows shuffled. sha256 of each.
- **Threshold:** all hashes equal (two runs and the shuffled rows), on both libraries. The two PNG captures are compared
  and reported, not gated (rasterisation is Chromium's, not the layout's).
- **Command:** `npx tsx scripts/spikes/atlas-f6/run.ts bars --snapshot <dir> --out <dir>` twice, then
  `npx tsx scripts/spikes/atlas-f6/run.ts identity --out <dir>`; unit test `layout.test.ts` ("two runs byte-identical").

### Bar 2: stability

- **Data:** S0 = the active tree as it stood after the clone's last applied `rebuild` change-set (golden-small
  generation 6, ENV-C 259), reconstructed by reverting, newest first, the structure events of every later applied
  change-set; a forward replay must give back today's tree exactly, or the bar is reported as not measurable. The
  arrivals H: the source groups ordered by sha256 of the group id, a group taken while |H| + |group| ≤ ceil(1.25 × N /
  21), until |H| ≥ ceil(N / 21) (N = today's notes; so the base grows by about 5 %). Base B0 = S0 without H.
- **Trial ("four weeks"):** edition 0 = the full layout of B0. The change-sets after the rebuild, in generation order,
  split into four consecutive quarters by count; before each quarter, one arrival batch (H's groups split into four
  consecutive runs by cumulative count). Each change-set and each batch is one update step. An arrival takes its topic
  in the replay state at its batch (a note not yet placed then arrives with its placement event).
- **Measure:** (a) over the notes of B0 still on the map at the end, the share whose cell at the end is within hex
  distance 3 (axial: (|Δq| + |Δr| + |Δq + Δr|) / 2) of its cell in edition 0; (b) the number of new editions the trial
  makes.
- **Threshold:** (a) ≥ 0.95 and (b) ≤ 1, on both libraries.
- **Retry (the only one, D12):** if attempt 1 (R = 0) fails on either library, attempt 2 runs the same trial with
  reserved cells (R above) on both libraries; nothing else changes. Bars 1, 3, 4 and 5 are then measured on attempt 2's
  layout as well and the verdict is attempt 2's. Both attempts are recorded.
- **Command:** `npx tsx scripts/spikes/atlas-f6/run.ts bars --snapshot <dir> --out <dir> [--reserve 0.10]`.

### Bar 3: locality

- **Measure:** on today's library laid out as edition 0 (the attempt's R), for each note with a vector, the share of
  its occupied hex neighbours (up to 6) that are among its 30 nearest notes (cosine on the stored unit vectors, exact,
  among every note on the map with a vector, itself excluded, ties by id). The library's value is the mean over notes
  with at least one occupied neighbour. The baseline is the same statistic with a random in-topic order (everything
  else identical), mean of seeds 1 to 5.
- **Threshold:** value ≥ 0.5 and value ≥ 2 × baseline, on both libraries.
- **Command:** the `bars` run above (it writes `locality` into its metrics).

### Bar 4: every area named at level 1, zero overlaps

- **Measure:** on today's library at level 1 (the whole map in the map box), through the LabelBoard: (a) the areas
  (live level-1 topics holding at least one note) whose name is placed: inside their land (Source Serif 4 caps 550,
  tracking 0.12, 17, 13 or 12 px, one or two lines, the box over the area's own cells, sampled every 3 px) or as a
  callout in the sea beside a coast cell of the area (13 or 12 px, offsets 22, 34, 48 px, box over sea only, a leader
  from that cell crossing only sea and no label), whole words only (no cut form is offered); (b) overlaps between
  placed labels (area names, topic names of topics of 40 notes or more, the kicker and headline), and between a label
  and a new-note cell or a leader, checked on the placed boxes independently of the board; (c) the rendered PNGs of both
  libraries, dark then light, looked at.
- **Threshold:** (a) every area named, (b) 0 overlaps, on both libraries; (c) no name cut inside a word, no two names
  touching or overlapping, every level-1 name legible at 100 %. A defect seen in (c) fails the bar whatever (a) and (b)
  say. The record's known open items (quiet lands reading as shadow in dark, grey-sage lands merging in light, one cyan
  for trail, pin and new-note cells, the headline's area not looking the most grown, the mock's library not being the
  Árvore's) are design work for later and no part of this bar.
- **Command:** the `bars` run writes the SVGs and the label check;
  `npx tsx scripts/spikes/atlas-f6/run.ts render --out <dir> --screens /Users/marcosbellezi/Projetos/memoraeterna/.cache/f6/screens/T228`
  rasterises them; the PNGs are read with the Read tool and described in the results.

### Bar 5: timing (ENV-C)

- **Load rule:** before and after: `uptime`, `ps -Ao pcpu,comm | sort -rn | head -8`, and the last three lines of
  `.cache/f6/heartbeat.log` (a fresh `GAP` line means the Mac slept: the timing is discarded). Timed only with at most
  two other agents running, none of them running vitest, tsc, Electron or PostgreSQL.
- **(a) Layout:** every ENV-C note, input in memory (topics, primary placements, the vectors as one Float32Array),
  computed in a fresh Node `worker_thread` per repeat: in-topic order, tree order, curve cells, outlines and lands.
  Wall time from posting the input to the reply. Five repeats; **threshold: median ≤ 10 s** (each repeat and the
  maximum reported).
- **(b) Frames:** the repository's Electron, hidden window, a 1440 × 900 canvas at device ratio 2 (2880 × 1800
  backing), the ENV-C level-1 drawing (cells in their lands, new-note cells, hairlines, borders, coast, the level-1
  labels). Zoom steps 1, 2, 4 and 8 (the scale ladder's four levels), 65 frames per step along a fixed pan path over
  the map, the first 5 dropped as warm-up; each frame clears, draws what the viewport shows and reads back one pixel
  (`getImageData`) so the drawing has completed. **Threshold: p95 ≤ 16 ms at every step** (median and maximum
  reported).
- **Command:** `npx tsx scripts/spikes/atlas-f6/run.ts time --snapshot <dir> --out <dir>`.

### What counts as a go

Go only when bars 1 to 4 hold on both libraries and bar 5 holds on ENV-C (golden-small's timings reported), in
attempt 1 or, after attempt 1 fails bar 2, in attempt 2. Anything else is a no-go. Either way no Atlas lens ships in
F6 (D12): a go is a recommendation to the owner for after F7, with the open design items above.

### Data handling

The two bases are cloned with `cp -cR` (the `database/` folder only) into `.cache/f6/scratch/T228/` of this checkout;
PostgreSQL starts only there, through `scripts/lib/profile-server.ts`, with read-only transactions; a snapshot of the
data the bars need (`npx tsx scripts/spikes/atlas-f6/run.ts export --profile <abs clone dir> --name <library>
--snapshot <dir>`) is written once next to the clone, and every later step reads the snapshot. Both libraries are read
from their clone alone: golden-small's vectors are the `env-g` clone's own stored vectors in its active tree's space
(F5 showed they equal the replay store's, cosine 1.0000).
