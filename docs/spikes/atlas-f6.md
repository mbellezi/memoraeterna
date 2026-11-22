# Atlas prototype: a Gosper-curve map of the topic tree (F6 T228, D12)

Record only: no lens, no renderer code, no model, no embedding run, no remote call. The question (D12; design
`docs/design/f6-visualizations.md` §5.4): does a deterministic tree-order layout on a Gosper curve give the person a
map that is identical on every draw, stays put as the library grows, keeps similar notes side by side, names every
area at level 1 and lays out and draws fast enough? F5's UMAP spike (`docs/spikes/atlas-f5.md`) was a no-go because
random-start layouts were compared with each other; this gate measures a stored layout against its own update.

## Verdict: no-go (2026-11-22)

**The Gosper Atlas does not pass its frozen gate.** It is perfectly repeatable and fast to lay out, but it does not stay
put when the library grows, it puts similar notes side by side only a little better than chance would inside a topic,
it cannot name every area at level 1, and drawn the simple way it is far too slow to pan. No Atlas lens ships in F6 and
no Atlas card is opened; D21 and D12's "no-go" branch stand ("não nesta versão" in the trial guide).

What was measured, in plain terms, on the two reference libraries (golden-small: 160 notes, 7 areas; ENV-C, the corpus
clone: 18,632 notes, 11 areas), first without and then, as D12 allows once, with reserved cells:

| Bar | Question | golden-small | ENV-C | Bar | Result |
| --- | --- | --- | --- | --- | --- |
| 1 | Is the map the same every time? | yes: layout, SVG and PNG byte-identical, also with the input rows shuffled | yes | identical | **pass** |
| 2 | After about 5 % new notes and the stored change-sets, do old notes stay within 3 cells? | 15 % stay; 9 re-layouts | 2.7 % stay (median move 26 cells); 4 re-layouts | ≥ 95 % and ≤ 1 re-layout | **fail** |
| 3 | Are a note's map neighbours among its 30 most similar notes? | 0.67, chance-in-topic 0.55 (× 1.23) | 0.55, chance-in-topic 0.43 (× 1.28) | ≥ 0.5 and ≥ 2 × chance | **fail** |
| 4 | Is every area named at level 1, with no overlap? | 3 of 7 named, 0 overlaps | 7 of 11 named, 0 overlaps | all named, 0 overlaps | **fail** |
| 5 | Layout ≤ 10 s, a frame ≤ 16 ms at every zoom step (ENV-C)? | 0.05 s; frames ≤ 3.2 ms | layout 0.61 s; frames p95 309 / 301 / 82 / 30 ms at zoom 1 / 2 / 4 / 8 | ≤ 10 s, ≤ 16 ms | layout pass, **frames fail** |

(Values are attempt 2's, the verdict attempt; attempt 1 failed the same bars, below.)

Why, in short:

- **Stability (bar 2)** fails by construction, as the design lead expected: the map is the tree order laid along one
  curve, so a note that arrives early in the order pushes every later note along the curve. Reserved cells (10 % of the
  cells, spread over 1,500 topics, about one per topic) absorb almost nothing, because new notes arrive by source and
  several land in the same topic: 138 to 186 of every ~220-note weekly batch found no free cell, and each batch forced a
  full re-layout. After four re-layouts the median old note sits 26 cells from where it started. The island's outline
  also depends on the cell count (ENV-C's level-1 pitch is 4.3 px at 18,632 cells, 3.3 px at 20,495 with the slack), so
  growth reshapes the coast as well.
- **Locality (bar 3)** is decent in absolute terms (half of a note's map neighbours are among its 30 most similar
  notes) but most of that comes from the tree order itself: shuffling notes inside each topic keeps 0.43 of it. The
  in-topic ordering adds a quarter, not the doubling the bar asks for.
- **Labels (bar 4):** the island fills the map box, so there is little sea for callouts, and at ENV-C density the 5 %
  new-note cells (which no label may cover) are spread through every area. Three ENV-C areas ("Ciências da vida e
  saúde", "Política, direito e instituições", "Ciências físicas e do universo") and four golden-small areas (whose
  names are long sentences) get no name. Even with every cell tried as an anchor and new cells allowed under labels,
  ENV-C names only 9 of 11 and golden-small 3 of 7. What is named is clean: no overlap, no word cut.
- **Frames (bar 5):** drawing 20,495 hexagons and 20,404 topic hairlines as canvas paths every frame takes about 0.3 s
  at level 1. Drawn without the read-back (0.27 s) or paced by the display (0.26 s) it is the same, so the cost is the
  drawing, not the measurement. A pre-rendered bitmap per zoom level would be the obvious remedy; it was not tried
  (no tuning beyond the one retry).

The pictures (`.cache/f6/screens/T228/`, dark then light, both attempts) show a compact island of cleanly separated
lands with legible serif names where there is room, and four to seven bare lands where there is not. At ENV-C scale
the topic hairlines (one per topic boundary at a 3-4 px cell) turn every land into a maze-like texture in which area
borders no longer stand out from topic borders; the new-note cells read as scattered cyan specks rather than "where
the week landed".

A go would have needed all five bars; this is a no-go on bars 2, 3, 4 and 5 (frames). The 3D variant (T249, D49)
is a separate spike with its own gate and is not affected by this result.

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

## Results (2026-11-22, measured after the gate commit `20fb129e`)

Code at the commit that carries this section; snapshots exported once from the clones (golden-small: tree `ad4365de…`
generation 25, 19 topic rows, 160 notes, 25 change-sets; ENV-C: tree `4aa3915b…` generation 327, 1,975 topic rows,
18,632 notes, 327 change-sets; every note has a vector). Metrics, layout files and timings are copied to
`.cache/f6/screens/T228/metrics/` (main checkout; `a1/` attempt 1, `a2/` attempt 2).

### Bar 1: byte identity: pass (both attempts, both libraries)

Two `bars` processes per attempt, then `identity`: layout file, dark SVG and light SVG equal between the runs and
equal for the shuffled snapshot (`twoRunsEqual` and `shuffledEqual` true for all four library × attempt pairs). The two
PNG captures of every picture are byte-identical too (reported, not gated). Attempt 2 hashes: golden-small layout
`8aa1e939…`, ENV-C layout `c93cbf35…`.

### Bar 2: stability: fail (both attempts, both libraries)

| | golden-small, attempt 1 (R = 0) | golden-small, attempt 2 (R = 10 %) | ENV-C, attempt 1 | ENV-C, attempt 2 |
| --- | --- | --- | --- | --- |
| S0 (after the rebuild at generation) | 6 | 6 | 259 | 259 |
| Change-sets replayed / note and topic events | 19 / 181 | 19 / 181 | 68 / 33 | 68 / 33 |
| History round trip (revert, replay = today) | exact, 0 mismatches | exact | exact, 0 mismatches | exact |
| Base B0 / arrivals H (groups) | 73 / 8 (2) | 73 / 8 (2) | 17,720 / 912 (37), +5.1 % | 17,720 / 912 (37) |
| Edition 0 cells (reserved) | 73 (0) | 80 (7) | 17,720 (0) | 19,492 (1,772) |
| Notes measured | 73 | 73 | 17,720 | 17,720 |
| Within 3 cells | 13 (0.178) | 11 (0.151) | 514 (0.029) | 484 (0.027) |
| Distance p50 / p95 / max (cells) | 6 / 13 / 16 | 7 / 13 / 15 | 25 / 48 / 67 | 26 / 51 / 75 |
| New editions | 13 | 9 | 4 | 4 |
| Notes with no free cell at a step that re-laid out | every placed note | 2 to 19 per step | the whole batch (250, 225, 220, 217) | 186/250, 153/225, 154/220, 138/217 |

ENV-C's four re-layouts are its four arrival batches: its 68 change-sets after the last rebuild move only 33 note or
topic events (most are naming and source gates). The retry (attempt 2) was taken because attempt 1 failed; it changed
nothing else.

**Reported as ill-defined on golden-small (the gate is not edited):** the stored history places half of golden-small
after its rebuild (S0 holds 73 of today's 160 notes), so its trial grows the base by about 120 %, not 5 %, and every
`place` change-set forces a re-layout. The ENV-C trial is the one that matches D12's "+5 %".

### Bar 3: locality: fail (both attempts, both libraries)

| | value | random in-topic order, seeds 1-5 | baseline | ratio | measured notes |
| --- | --- | --- | --- | --- | --- |
| golden-small, attempt 1 | 0.657 | 0.500, 0.526, 0.536, 0.526, 0.525 | 0.523 | 1.26 | 160 |
| golden-small, attempt 2 | 0.671 | 0.536, 0.549, 0.542, 0.542, 0.562 | 0.546 | 1.23 | 160 |
| ENV-C, attempt 1 | 0.512 | 0.405, 0.405, 0.405, 0.404, 0.407 | 0.405 | 1.27 | 18,632 |
| ENV-C, attempt 2 | 0.554 | 0.434, 0.434, 0.432, 0.433, 0.434 | 0.433 | 1.28 | 18,632 |

The 0.5 floor is met everywhere (ENV-C barely); the ×2 is missed everywhere: inside a topic every note is already
fairly similar to every other, so the order inside a topic changes little. (Exact 30-NN over 18,632 × 1,024-d took
41 s on six threads; cached next to the snapshot.)

### Bar 4: every area named, zero overlaps: fail (both attempts, both libraries)

| | areas named | inside / callout | unnamed | overlaps (label-label, label-new cell, label-leader) | cut forms / cut inside a word |
| --- | --- | --- | --- | --- | --- |
| golden-small, attempt 1 | 4 of 7 | 1 / 3 | Medida de economia na memória; Modelos matemáticos do esquecimento; Estudo clássico do esquecimento por Ebbinghaus | 0, 0, 0 | 0 / 0 |
| golden-small, attempt 2 | 3 of 7 | 1 / 2 | the three above and Replicação e características da curva do esquecimento | 0, 0, 0 | 0 / 0 |
| ENV-C, attempt 1 | 8 of 11 | 1 / 7 | Ciências da vida e saúde; Política, direito e instituições; Linguagem e línguas | 0, 0, 0 | 0 / 0 |
| ENV-C, attempt 2 | 7 of 11 | 1 / 6 | Ciências da vida e saúde; Política, direito e instituições; Ciências físicas e do universo; Esporte e competições | 0, 0, 0 | 0 / 0 |

No topic reaches the 40-note threshold for a topic name at level 1 (ENV-C's largest topic holds 30 own notes), so the
level-1 maps carry area names only. Diagnostics (not gated): trying every cell as an anchor instead of the 160 deepest
(the design generator's rule) and letting labels cover new-note cells names ENV-C 8 to 9 of 11 and golden-small 3 to 4
of 7; the missing names are geometric (no box of the name's size lies wholly over the area, and the sea inside the map
box is too narrow for a callout). A label-search defect was found and fixed during the run: the two-line form of a
name was never offered (the board wraps at the width it is given, and the full map width fits one line); the gated
values above are after the fix (it raised ENV-C attempt 1 from 6 to 8 named); the pre-fix outputs were discarded.

**What the PNGs show** (`.cache/f6/screens/T228/{golden-small,env-c}-level1-{a1,a2}.{dark,light}.png`, 2880 × 1800,
with `.nw`, `.ne`, `.sw`, `.se` quarter crops of the map at the same ratio; looked at dark first, then light):

- Every placed name is legible at 100 % (Source Serif caps on a land or sheet halo); no name is cut, none touches
  another; leaders are short and cross only sea.
- The unnamed areas are plain lands with no name anywhere on the map; on golden-small the headline names the area that
  grew most ("Replicação e características da curva do esquecimento"), which has no name on the map in attempt 2.
- A callout's leader sometimes starts at a coast cell where two lands meet (ENV-C attempt 1, "Ciências físicas e do
  universo" and "Ambiente, tecnologia e sociedade"), so which land it names is ambiguous.
- At ENV-C's 3-4 px cells the 1 px topic hairlines (20,404 segments) dominate: each land reads as a maze texture and
  the 1.5 px area borders no longer stand out; in light the lands are pale and the hairlines darker than the tints. The
  new-note cells read as cyan specks and the hatched reserved cells (attempt 2) are invisible at that size; on
  golden-small (43 px cells) both read clearly.
- On golden-small the island reaches the top of the map box, so the coast's waterlines run under the headline's last
  line (a frame-geometry defect of the prototype: the map box starts at y 212, the two-line headline ends at about y
  218).
- Neighbouring lands never share a tint (checked on the layout: 20 ENV-C neighbour pairs, none on the same land). The
  record's known open items (quiet lands as shadow in dark, grey sage merging in light, one cyan for several marks) are
  visible and are not this bar's business.

### Bar 5: timing (ENV-C): layout pass, frames fail

Load: at most two other agents' processes, none running vitest, tsc or PostgreSQL; another agent's Electron was
active during repeats 2 and 5 (`metrics/load-repeats.txt`); `heartbeat.log` had no fresh line (no `GAP`); load
averages 2.7 to 4.6 before and after. The five repeats agree within 4 %, so none was discarded.

| Repeat | Layout in a worker (5 runs, s) | median | Frame p95 at zoom 1 / 2 / 4 / 8 (ms) | median at zoom 1 (ms) |
| --- | --- | --- | --- | --- |
| 1 | 0.638, 0.615, 0.611, 0.600, 0.607 | 0.611 | 308.6 / 307.7 / 82.9 / 30.6 | 291.5 |
| 2 | 0.623, 0.618, 0.614, 0.609, 0.603 | 0.614 | 309.1 / 298.6 / 83.8 / 29.8 | 306.6 |
| 3 | 0.638, 0.609, 0.601, 0.607, 0.610 | 0.609 | 311.4 / 301.2 / 81.7 / 29.5 | 307.2 |
| 4 | 0.662, 0.620, 0.617, 0.604, 0.610 | 0.617 | 307.2 / 303.7 / 83.6 / 30.4 | 303.1 |
| 5 | 0.621, 0.607, 0.607, 0.605, 0.605 | 0.607 | 310.8 / 288.7 / 80.1 / 27.8 | 305.7 |

Median of the repeats: layout 0.611 s (bar ≤ 10 s: pass; an upper bound, since the worker also places the labels and
writes the SVG: 0.22 s order and layout, 0.33 s the rest); frame p95 309 / 301 / 82 / 30 ms (bar ≤ 16 ms at every
step: fail). Electron 43.0.0, GPU compositing and 2D canvas acceleration enabled (Skia Graphite). Diagnostics (not
gated): without the read-back the frames take 270 / 244 / 51 / 10 ms (p95); one frame per animation frame, 267 / 242 /
42 / 9 ms. golden-small (reported): layout 0.05 s, frames ≤ 3.2 ms.

### Deviations from the gate's wording, stated

- The callout box stays inside the level-1 map box (the design generator's rule; the gate does not say which frame).
- Bar 3's denominator counts occupied neighbours that have a vector (every note has one in both libraries, so this
  changes nothing).
- Bar 5's frames ran in five separate processes (each a fresh Electron) rather than once; the gate's statistic is
  applied to each.

### Reproduce

```sh
mkdir -p .cache/f6/scratch/T228/env-c .cache/f6/scratch/T228/env-g
cp -cR /Users/marcosbellezi/Projetos/memoraeterna/.cache/profiles/env-c/database .cache/f6/scratch/T228/env-c/database
cp -cR /Users/marcosbellezi/Projetos/memoraeterna/.cache/profiles/env-g/database .cache/f6/scratch/T228/env-g/database
S=$PWD/.cache/f6/scratch/T228
npx tsx scripts/spikes/atlas-f6/run.ts export --profile $S/env-g --name golden-small --snapshot $S/snapshot
npx tsx scripts/spikes/atlas-f6/run.ts export --profile $S/env-c --name env-c --snapshot $S/snapshot
npx tsx scripts/spikes/atlas-f6/run.ts bars --snapshot $S/snapshot --out $S/out-a1
npx tsx scripts/spikes/atlas-f6/run.ts bars --snapshot $S/snapshot --out $S/out-a1b
npx tsx scripts/spikes/atlas-f6/run.ts identity --a $S/out-a1 --b $S/out-a1b
npx tsx scripts/spikes/atlas-f6/run.ts bars --snapshot $S/snapshot --out $S/out-a2 --reserve 0.10
npx tsx scripts/spikes/atlas-f6/run.ts bars --snapshot $S/snapshot --out $S/out-a2b --reserve 0.10
npx tsx scripts/spikes/atlas-f6/run.ts identity --a $S/out-a2 --b $S/out-a2b
npx tsx scripts/spikes/atlas-f6/run.ts render --out $S/out-a1 --screens /Users/marcosbellezi/Projetos/memoraeterna/.cache/f6/screens/T228 --tag a1
npx tsx scripts/spikes/atlas-f6/run.ts render --out $S/out-a2 --screens /Users/marcosbellezi/Projetos/memoraeterna/.cache/f6/screens/T228 --tag a2
npx tsx scripts/spikes/atlas-f6/run.ts time --snapshot $S/snapshot --out $S/out-a2 --reserve 0.10
```

Tests: `npx vitest run scripts/spikes/atlas-f6` (curve adjacency and prefix, byte identity and row-order independence,
the update rule, the history round trip, the arrival rule, locality).
