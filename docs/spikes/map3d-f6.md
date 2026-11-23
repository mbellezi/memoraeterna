# 3D map spike: is a 2.5D Atlas of the topic tree (and then a Cidade) worth building after F6? (F6 T249-T250)

**FROZEN 2026-11-20 (Fri, about 19:40 -03), frozen by the orchestrator on the owner's decision A; repaired the same
evening (about 20:30 -03) after two checks, before any run** (`.cache/f6/reviews/map3d-spike-1120.md`, "Repairs after the
check"; the text before the repairs is in `reviews/map3d-spike-1120-before-repairs/map3d/`). Nothing below changes after
the first run of any instrument named in section 5. T249 commits this text word for word as the gate part of
`docs/spikes/map3d-f6.md`, together with `scripts/spikes/map3d/criterion.ts` (the thresholds) and its pinning test, in
one commit before any run. A later change of a threshold, a statistic, a dataset or the method is a re-registration:
it is reported as one, beside the first result, and section 7.3 limits it to one per stage.

**The owner's decision.** He asked on 2026-11-20 for research on 3D knowledge maps with a "UAU" effect (report:
`.cache/research/reports/Mapas 3D de conhecimento.md`) and a mockup of the two recommended options (private Artifact
"Atlas e Cidade do Mapa", source `.cache/f6/mockups/map3d/mapa-3d.html`, captures in `.cache/f6/mockups/map3d/shots/`).
He wrote "Gostei das visualizações Atlas e Cidade". Offered A (a time-boxed spike in F6, criteria frozen before the
first run, no delivery promise, F6's dates moving by the spike's size), B (a deliverable of F6) or C (after F7), he
answered **"Pode ser A"**. He did not say one view or both.

**The orchestrator's reading [I].** The spike's subject is the **Atlas**: territories from the topic tree on a stable
plane, each note placed inside its own territory by its embedding, and the same map raised into a 2.5D relief. It is
built on a base (the layout module, the instrument, the camera, the labels) that the **Cidade** can share. The Cidade
is the treemap of the same tree, extruded. It is a second, smaller stage, and it runs only if the Atlas passes its
stability gate: criteria (a) and (b) of stage 1, measured at milestone M1 (section 7.2). Owner page 30 asked whether he
wanted the Cidade at all; he answered "yes, as stage 2" on 2026-11-20 ("30 e 32 - OK").

**What a pass means.** A pass is a recommendation to the owner, never a delivery. Nothing of the spike is a product lens
in F6, and nothing of the lens reaches `refactoring`: the lens, deck.gl and the DEV knob live only in T249's throwaway
worktree (T229's model, D13), which is never merged. What merges is pure code and documents: the layout module and the
instrument under `scripts/spikes/map3d/` and the record `docs/spikes/map3d-f6.md`. No packaged build, no lockfile and
no product IPC changes. A go is put to him with the captures, as an F7-or-later card on his call (D49, section 8).

## 1. The question and the verdicts

**The question.** Can the topic tree give the Map a geography that stays where the person left it as the library
grows, including under the tree's own operations (splits, merges, re-parents, Area changes), keeps each branch in one
place, is legible flat and tilted, runs offline at 30,000 notes on this Mac, and is beautiful enough to be the Map's
"uau"?

F5's Atlas spike (`docs/spikes/atlas-f5.md`) answered the UMAP version of this question no. On ENV-C:
- local contiguity was good: 0.958;
- the seed-to-seed Procrustes disparity was up to 0.910, against a limit of 0.20;
- every level-1 branch split into 9 to 59 islands.

The report's answer, which this spike tests, inverts the order: the tree decides the global arrangement, and the
embeddings decide only the local one.

**Stage 1 verdicts** (section 7.1 gives the rule):
- **GO.** Every bar of (a)-(f) is met.
- **NO-GO FOR 2.5D, FLAT ATLAS FEASIBLE.** Every whole-spike bar is met, and at least one relief-only bar is missed.
  This is not a pass of what the owner liked: it means **the relief, the "uau" or the flight did not hold**, and only
  a flat Atlas could be proposed. The owner is told so in those words, in pt-BR ("NÃO para o relevo 2.5D: o relevo não
  se sustentou; só o Atlas plano é viável").
- **NO-GO.** A whole-spike bar is missed, or is not measured when the time box runs out. The record names the
  milestone reached (M1, M2 or M3, section 7.2).

**Stage 2 verdicts.** GO, NO-GO, or NOT RUN. It is NOT RUN when stage 1 misses (a) or (b), when the owner declines the
Cidade (page 30: he did not, 2026-11-20), or when the stage's calendar window has passed.

## 2. What stage 1 builds (registered method; T249)

### 2.1 Inputs

The instrument's clone readers (`scripts/spikes/map3d/sources.ts`) read each clone and write one **input file** per
dataset (`export-input.ts`: a JSON header and a raw Float32 body). The Node instrument and the worktree's lens read the
same file, and the same module computes the layout from it. The lens has no database read of its own (file mode only).

**From the active topic tree:**
- every live topic: id, parent, depth, title, direct notes, subtree notes, new this week (from the read model of
  `packages/db/src/repositories/topicReadRepository.ts`);
- every note's primary placement (rank 0), title and creation time, and its source's id and creation time (the order
  that (a4) replays);
- each note's stored vector in the active tree's embedding space (about 1,024 dimensions, unit length).

**The reference "now".** "New this week" is computed against a fixed reference time written into the header: the
latest note creation time in the clone (`--now` overrides it). The clones hold old data, so a wall-clock "now" would
give no new-note marks [I]. The lens reads the header's value; it never reads the clock for this.

Notes with no placement are not on the map. They are counted and reported, with the placed count of each dataset.

**Synthetic vectors.** A note without a stored vector in the active space gets a deterministic synthetic vector:
- each topic has a direction: the unit Gaussian vector seeded by the SHA-256 of its id, mixed 1 : 0.5 with its parent's
  direction and normalised;
- each note's vector mixes its topic's direction and its own seeded vector (SHA-256 of the note id) 0.7 : 0.3, then
  normalised.

On the 30k seed the vectors are expected to be synthetic for every note [I: `scripts/objects/synthetic-library.ts`
writes random vectors only for its book pair's chunks; T249 counts the seed's note vectors at its start]. So criterion
(c) and the relief are judged on real vectors only (ENV-C). The seed is the cost and frame dataset.

### 2.2 The layout `map3d-atlas/v1`

The layout is pure TypeScript with no DOM, in `scripts/spikes/map3d/layout/`. It runs in a `worker_threads` worker in
the instrument and, in T249's worktree only, in a renderer Web Worker (`rules/frontend.md`, Visualizations).
Coordinates are Float64. It uses no `Math.random`; the only randomness is mulberry32 seeded by stated integers, or
SHA-256 of ids. Its input rows are sorted by id at its start.

1. **Centroids and weights.** Each topic gets a centroid: the normalised mean of its subtree notes' vectors. Its weight
   is its subtree note count, with a minimum of 1.
2. **Sibling order (seriation).** The children of each parent are ordered as follows:
   - first, the heaviest child (ties broken by id);
   - then, repeatedly, the unplaced child whose centroid has the highest cosine similarity to the last one placed (ties
     broken by id).

   A topic's direct notes form one pseudo-child, "notas diretas", which goes last.
3. **Territories.** Territories are a weighted Voronoi treemap built from clipped power diagrams, computed top-down:
   - The root region is a 128-gon circle of **unit area**: the layout's frame, which the view fits. (Before the
     repairs it was "of area proportional to the note count"; under growth that would rescale the whole map.)
   - The children's sites start on a golden-angle spiral in seriation order. The site weights are adapted (the
     Nocaj-Brandes rule) until every cell's area is within 1 % of its share, or for at most 60 iterations.
   - Each child is then partitioned inside its own cell.
   - The code is in-house (`scripts/spikes/map3d/layout/power-diagram.ts`): no new dependency, and no
     `d3-voronoi-treemap`, which uses `Math.random` and d3 v4-v6.

   Every topic's territory is one simple polygon, nested inside its parent's: contiguous by construction.
4. **Notes inside their territory.**
   - A topic's direct notes are projected onto the two principal axes of their own vectors. Each axis's sign is fixed so
     that its largest-magnitude component is positive.
   - They are then mapped into the "notas diretas" cell and spread by 30 iterations of centroidal relaxation inside it.
     The relaxation keeps their rank order on each axis.
   - A cell with 1 or 2 notes uses its pole of inaccessibility, then points 0.25 of its inradius from it.
5. **Relief (2.5D).** The height is derived: it is never a third layout dimension, so the flat and tilted views are the
   same geography.
   - **The height variable is within-topic semantic density.** For each note, s = the mean cosine similarity to its
     k = min(5, n − 1) nearest vectors among the direct notes of its own topic (exact, 1,024-d); a topic with one note
     takes s = its topic's median over the map. s is rank-normalised over the map to [0, 1].
   - Why not note density: territories have area proportional to their notes and notes are spread by relaxation, so
     the density of notes is about constant across the map by construction, and a density estimate of it would be a
     plateau with dips at borders [I]. Semantic density varies independently of the layout: a tight cluster of very
     similar notes is a peak, a loose topic is a lowland.
   - The height field on a 512 × 512 grid is the Gaussian-weighted mean of s (Nadaraya-Watson), with a bandwidth of
     0.5 × the median territory's equivalent radius. A grid cell whose total weight is under 1 % of the median cell's
     (outside the map, or an empty territory) has height 0.
   - The field is normalised to [0, 1] and drawn at most 0.08 D high (D is defined in section 3).

   Height encodes semantic density only, and colour lightness repeats it, because height alone was the worst encoding
   measured (Tory 2007, in the report).
6. **Labels.** Each label has a priority, in this order: level-1 areas first, then depth, then weight, then id.
   - The bundled font is loaded with `document.fonts.load` before the label boxes are measured and before the
     `TextLayer` is created; the lens shows its loading state until then.
   - Labels are placed on the CPU by greedy collision, in priority order, in screen space, on each camera settle. The
     boxes come from the loaded font's measured metrics.
   - Each label keeps the zoom at which it first appeared and stays shown at closer zooms, so labels do not flicker
     (Mapbox's rule, in the report).
   - deck.gl's `TextLayer` draws them as billboards (always facing the camera), at a size of at least 12 CSS px.
   - The GPU `CollisionFilterExtension` is not used in v1, because its survivors cannot be read back. (e) does not
     trust the placer: it measures the drawn pixels (section 3 (e)).
7. **Colour.** Each level-1 area takes the topic hue that Grafo's branch scope uses (`--graph-topic-*`; the owner kept
   the topic colours, Q4), so the app has one colour language. Children vary in lightness and chroma only, at 6 to 12
   hues (Munzner, in the report). Borders are drawn in ink. Links are never drawn globally.

**The stored layout and the update path `U(stored layout, delta)`.** This is the product path: the stored layout is
the state. In the spike, a stored layout is a file (`layout-<dataset>-<step>.bin`: the polygons, the sites and weights
of every diagram, the note positions, each "notas diretas" cell's note count at its last placement) that the
instrument writes after every step and that the worktree's lens can open in file mode (section 2.3). The spike
persists nothing in the app. The terms used below:
- **The polygon map** of a topic from an old polygon to a new one: a translation of the centroid and a scale of
  √(new area / old area), applied to its notes and descendants; a point that falls outside the new polygon is clamped
  inside it at the minimum spacing.
- **A local re-layout of a scope topic S** (S's own polygon stays where it is): S's children's sites start at the
  area-weighted centroids of their old content clamped into S's polygon (a child with no old content at the point of
  S's polygon farthest from the other sites, ties broken by angle, then id); the weights are warm-started and adapted
  for up to 60 iterations; each child that existed before then follows the polygon map from its old cell to its new
  one; notes are re-placed (step 4's relaxation, started from their current positions) only in cells whose membership
  changed.

The delta is a list of events, applied in order:
- **A new note in an existing topic** is placed at the similarity-weighted mean position of its 5 most similar placed
  siblings (fixed reference: only the new note moves), then clamped inside its territory at the minimum spacing. A topic
  with no placed notes uses its pole of inaccessibility.
- **A "notas diretas" cell holding more than 1.5 × the notes it held at its last placement** has its own notes
  re-spread inside the same polygon by 30 steps of centroidal relaxation **started from their current positions** (the
  new notes at their insertion positions). Before the repairs this re-ran step 4's PCA from scratch, which reshuffles
  the whole topic.
- **A new leaf topic under an existing parent** (with its notes) gets a site at the point of its parent's polygon
  farthest from the existing sites (ties broken by angle, then id). The parent's diagram is recomputed with the old
  sites fixed and their weights warm-started, for up to 20 iterations that adapt weights only. Each sibling follows the
  polygon map.
- **A leaf split** (I4, hard above 45 direct items; new child topics take existing notes out of the parent's "notas
  diretas"): the old "notas diretas" cell is partitioned in place. The new children and the remaining "notas diretas"
  get sites at the centroids of their notes' current positions; a power diagram is computed inside that cell only
  (weights adapted, up to 60 iterations); each note is re-placed inside its new cell by relaxation started from its
  current position. The parent's other children do not move.
- **A push-down, a sideways split, a merge, a dissolve, a collapse, or a retire with redirect**: a local re-layout of
  the parent whose children changed (for a push-down, of the node that keeps its id; the new intermediate's site starts
  at the area-weighted centroid of the children it takes, and those children are then re-laid out inside it, starting
  from their old centroids). A merged topic's site starts at the weighted centroid of the merged cells.
- **A re-parent** (a topic moves from parent A to parent B): a local re-layout of A without it and of B with it (its
  site at B's farthest point); the moved topic's whole subtree follows the polygon map from its old cell to its new
  one, so its inside keeps its arrangement. It visibly moves across the map, as the person expects when a branch is
  moved.
- **An Area change** (a level-2 topic regrouped into another Area, `pending_review` in the plan) is a re-parent at
  level 2; **a new level-1 Area** is a local re-layout of the root. Level 1 moves only through these events, never
  through note growth.
- **A rename** changes no geometry.
- **The rebalance.** After each delta, every parent where some child's note share differs from its area share by more
  than 25 % (|note share / area share − 1| > 0.25) has its diagram re-adapted with its sites fixed and its weights
  warm-started, up to 20 iterations; each child follows the polygon map. Parents are processed top-down. This keeps
  area proportional to notes as the library grows; without it, the territories of the first days would keep their
  first sizes.
- **A shadow rebuild** reaches U as the ordinary operations it emits (`docs/plan.md:254-255`).
- **A full re-layout** is never automatic. It is what the product would do on an embedding-space change (the plan's
  "reset Atlas positions", `docs/plan.md:256-258`), on a new tree from bootstrap, and on a layout-version change. It is
  measured only, as (a3).

**Free parameters.** These are fixed in `scripts/spikes/map3d/layout/config.ts` in the freeze commit: the 128-gon, the
1 % area tolerance, 60 and 20 iterations, the 0.7 : 0.3 and 1 : 0.5 synthetic mixes, 30 relaxation steps, k = 5 for
insertion, the 1.5 × re-place rule, the 0.25 rebalance trigger, the 512 grid, the 0.5 bandwidth factor, the 0.08 D
height, the 1 % empty-cell weight and **the height variable** (registered: within-topic semantic density with k = 5;
the two named alternatives are recency, the age of the topic's newest notes against the reference "now", and topic
depth). Changing any of them after the first run is the stage's one re-registration (section 7.3).

### 2.3 The DEV lens and the rendering library (T249's throwaway worktree only)

**Where it lives.** In a throwaway worktree of T249, branched from `refactoring` after T216 merged (or before it, on
the then-current Map), never merged and moved to `~/.Trash` when the stage's record is written. Nothing of this section
reaches `refactoring`, a lockfile on it, STACK.md or a packaged build.

**The DEV lens.** "Atlas 3D (DEV)" is an extra tab of the Map in that worktree.
- It is shown only when the worktree's knob `MEMORA_DEV_MAP3D=1` is set on an unpackaged app (forced false when
  `app.isPackaged`, the `readWindowBackgroundKnob` rule).
- **File mode only.** With `MEMORA_DEV_MAP3D_INPUT=<absolute path>` main reads an input file of section 2.1 and, with
  `MEMORA_DEV_MAP3D_LAYOUT=<absolute path>`, a stored layout of section 2.2 (a path under `.cache/profiles/` is
  refused). With a stored layout it draws that layout as it is; without one it computes a full layout. So the lens can
  show the map the person would live with after growth (the (a4) end state), not only a fresh full layout.
- It offers "Plano" and "Relevo", turntable orbit (the vertical axis fixed), tilt up to the cap that (e) finds, a key
  back to flat top-down, search to a topic, selection, and fly-to a topic.
- It covers four states: loading (the font, the file, then the layout's progress), empty (fewer than 2 topics), error
  (the file refused, the worker failed, or no WebGL2) and success.
- The transition from "Plano" to "Relevo" is staged and lasts 1.5-2 s (the report): tilt, relief rising, the camera
  descending. Under `prefers-reduced-motion` it is a crossfade of at most 200 ms (WCAG 2.3.3).
- Main also holds the worktree's request log (a `session.defaultSession.webRequest.onBeforeRequest` listener that
  cancels and records every request whose scheme is not `file:`, `devtools:`, `data:` or `blob:`) and a DEV preload
  member that returns `process.getProcessMemoryInfo()` for (d). The app registers no custom protocol, so `file:` is its
  only own scheme.

**The rendering library.** It comes from the report's shortlist: **deck.gl 9.4.1, MIT** (OpenJS Foundation; the
registry's latest at the report). The modules are:
- `@deck.gl/core`, `@deck.gl/layers` (points, polygons, text) and `@deck.gl/mesh-layers` (the relief mesh, built in the
  worker), all `9.4.1`;
- the `@luma.gl/*` packages at the exact versions `@deck.gl/core@9.4.1` declares (no `@luma.gl/webgpu`: WebGPU is
  reported from `navigator.gpu` alone);
- `OrbitView` (non-geographic, with no basemap and no tiles).

The orchestrator installs them in the worktree only, as exact `devDependencies` of `@app/desktop` there, after its
licence and maintenance sweep of the transitive tree (rules/security-privacy.md, Licensing; recorded in
`.cache/f6/proofs/map3d-deps/<date>/`). Rejected: three.js r187 with r3f and drei; the report keeps it for a free 3D
galaxy. It has no ready label collision and no cluster LOD, troika fetches fonts from CDNs by default, and drei pulls
heavy dependencies.

The mockup's three.js r128 from a CDN is a design reference only. Nothing of it is carried over.

## 3. Stage 1 criteria, in order

**Definitions.**
- **D, the map's diameter**, is the longer side of the layout's axis-aligned bounding box: the extent the initial
  fit-to-view shows.
- **Displacement** of a note is the Euclidean distance between its two positions, divided by D of the earlier layout.
  The coordinates are as stored, with no re-centring or alignment, because the person sees no alignment.
- **Touched topics** of a delta: every topic that received a note, had its notes re-placed, or whose polygon changed
  (by a new site, a split, a local re-layout, a rebalance or the polygon map), with their descendants. **The global
  statistics of (a) are computed over the never-left notes of the touched topics**, not over the whole library, where
  the untouched majority would pin them at 0. The whole-library values are reported beside them.
- **Local statistics** of a touched topic T whose notes moved: its **local displacement**, the median over T's
  never-left notes of their distance divided by T's equivalent radius r_eq = √(area / π) after the delta; and its
  **rank agreement** ρ, the smaller of the Spearman correlations of the notes' x before and after and of their y
  before and after. For a topic moved by a re-parent, ρ is computed and the local displacement is not judged (the move
  is the event).
- **Disparity** is F5's `procrustesDisparity` (`scripts/spikes/atlas/procrustes.ts`; scipy's statistic: both
  configurations centred and scaled to unit norm, then the best rotation or reflection fitted).
- **Neighbours.** Two topics of the same depth are neighbours when their territory polygons share a boundary of length
  at least 0.001 D. Vertices count as coincident within 1e-9 D.
- **Thinness** of a territory: its inradius divided by its equivalent radius (1 for a disc, 0.886 for a square, about
  0.45 for a 4 : 1 rectangle).
- **Seeds 1, 2, 3** drive mulberry32. Where a criterion runs on several seeds, the worst seed is judged.

**The scale of the bars** comes from the mean territory width. A square map of side D, split into n equal territories,
has territories of side D/√n:
- 0.0225 D on ENV-C (1,975 topics);
- 0.020 D on the 30k seed (2,500 topics).

The mockup's map is about 1,065 px wide at 1440 (`shots/atlas-plano-1440.png`). So 0.005 D is about 5 px (a dot and a
half), 0.02 D is about 21 px (less than one territory), and 0.03 D is about 32 px.

### (a) Stability under growth (whole spike)

**Data.** The ENV-C clone (the largest reference library [I: 18,632 placed notes in F5's spike; T249 counts rank-0
placements on each reference clone at its start and, if another holds more, adds it as a third dataset that must also
pass]) and the 30k seed clone, except where a row says otherwise.

**(a1) Notes grow by 5 %: a check of the construction, not evidence.**
- Remove round(0.05 n) placed notes, chosen uniformly without replacement by seeds 1, 2 and 3.
- L95 = the full layout of the rest.
- L100 = U(L95, the removed notes put back).

Under U a new note moves no other note, and a uniform 5 % removal rarely reaches the 1.5 × re-place rule or the
rebalance, so most of these bars hold by construction: they check that the code does what section 2.2 says. They are
still bars (a miss is a defect), but **(a1) is not evidence of stability**, and the record says so. The evidence is
(a2) and (a4).

On the never-left notes of the touched topics:

| Statistic | Bar |
| --- | --- |
| Median displacement | ≤ 0.005 |
| 95th-percentile displacement | ≤ 0.02 (the maximum is reported) |
| Disparity between L95 and L100 (the touched topics' never-left notes) | ≤ 0.01 |
| Level-1 areas whose neighbour set changed | 0 (by construction: note growth never moves level 1) |
| Topics whose neighbour set changed | ≤ 2 % |
| Re-inserted notes inside their own topic's territory | 100 % (the clamp, checked) |
| Each re-placed or rebalanced topic: local displacement | median over those topics ≤ 0.25, 95th percentile ≤ 0.6 (reported if fewer than 10 such topics) |
| Each re-placed or rebalanced topic: rank agreement ρ | median ≥ 0.9, 5th percentile ≥ 0.6 (reported if fewer than 10) |

**(a2) A new leaf topic arrives with its own notes, 5 % of the topics.**
- Remove round(0.05 t) topics, chosen by seeds 1-3 among leaf topics at depth ≥ 2, with their direct notes.
- Lay out the rest.
- Put them back with U (the new-leaf event).

The app creates topics through operations (a split, mostly), not as blank leaves with their own notes, so (a2) models
the simplest case; (a4) carries the operations. On the never-left notes and topics of the touched topics:

| Statistic | Bar |
| --- | --- |
| Median displacement | ≤ 0.01 |
| 95th-percentile displacement | ≤ 0.03 |
| Disparity (the touched topics' never-left notes) | ≤ 0.02 |
| Level-1 neighbour changes | 0 (by construction: level 1 is not touched) |
| Topics whose neighbour set changed, new topics excluded from the sets | ≤ 10 % |
| New topics whose territory is one polygon inside its parent's | 100 % |
| Each touched topic whose notes moved: local displacement | median ≤ 0.25, 95th percentile ≤ 0.6 |
| Each touched topic whose notes moved: rank agreement ρ | median ≥ 0.9, 5th percentile ≥ 0.6 |

**(a3) Full re-layout (reported, no bar).** Compare the full layout of the 100 % with L95, both normalised to the view
frame (bounding-box centre, longer side = 1): the same statistics. (a3) says whether a rare full re-layout (an
embedding-space change, a new tree, a layout-version change) could ever be adopted without Procrustes or landmark
alignment (the report's third rule). If (a3) would miss (a1)'s bars, the record says so, as an item for F7 or later.

**(a4) A growth trajectory with the tree's operations (judged on ENV-C; the evidence for a heavy first import).** The
owner's first use is heavy importing onto an empty library (owner, 2026-11-15). (a4) grows ENV-C from about a tenth.
- **The start S0**: the notes of ENV-C's sources in source creation order until at least 10 % of the placed notes;
  the tree is ENV-C's final tree pruned to the topics that hold an S0 note. S0's full layout is the first stored
  layout. (Bootstrap below about 12 items, `docs/plan.md:247-249`, is not modelled: the record says that the first
  days are covered only from the 10 % point.)
- **The batches**: the following sources in creation order, each batch adding at least 10 % of the current note
  count (about 24 batches). Each note goes to its final topic; a topic appears (the new-leaf event, or a new inner
  topic as the parent's new child) when its first note arrives. U applies each batch, then the rebalance.
- **The registered operation mix (route S, judged)**, applied by the instrument once per seed, targets chosen by the
  seed among the candidates named:
  - at batch 6, **a 200-note source in one leaf**: 200 synthetic notes (section 2.1's mix, on that leaf's direction)
    land in the largest leaf, which then holds more than 45 direct notes and splits (I4) into k = ⌈n / 15⌉ children by
    seeded balanced spherical k-means, taking its existing notes;
  - at batch 10, **a merge** of the two smallest sibling leaves under one parent (the larger id retires as a redirect);
  - at batch 14, **an Area change**: the level-2 topic of the largest Area whose centroid is nearest another Area's
    centroid moves to that Area (a re-parent at level 2);
  - at batch 18, **a dissolve** of a depth-3 topic with 2-6 children (its children and notes go to its parent);
  - at batch 20, **a push-down**: in the parent with the most children (at least 8), the three most similar sibling
    children go under a new intermediate topic.
- **Route R, reported only**: if T249's start check finds ENV-C's change-set history (generation 327 [I]) replayable
  from an early generation, the same trajectory is replayed from the clone's own `topic_change_sets` and structure
  events instead of the mix. It is first on the cut list (section 7.2). **If route R is not run, the record says that
  stability under real history was not shown, only under the registered mix.**

Per batch (the worst batch and the worst seed are judged), over the notes present before the batch:

| Statistic | Bar |
| --- | --- |
| Median displacement over the touched topics' never-left notes, the subtree moved by an Area change excluded | ≤ 0.01 |
| 95th-percentile displacement, the same notes | ≤ 0.03 |
| Topics whose neighbour set changed, new topics excluded | ≤ 10 % |
| Level-1 neighbour changes | 0 on every batch whose events hold no operation at depth ≤ 2; reported otherwise |
| Each operation's touched topics whose notes moved, and each rebalanced topic: local displacement | median ≤ 0.25, 95th percentile ≤ 0.6 over all events of the trajectory |
| The same: rank agreement ρ (for the subtree moved by the Area change, its inside) | median ≥ 0.9, 5th percentile ≥ 0.6 over all events |
| Territories still one simple polygon inside their parent's | 100 % at every step |

At the end state (the whole of ENV-C grown by U, with the mix):

| Statistic | Bar |
| --- | --- |
| (c)'s barred statistics | as (c) |
| **Area drift**: p95 over topics with at least 10 subtree notes of \|note share / area share − 1\| (shares within the parent) | ≤ 0.25 (the maximum reported). It holds by construction only if the fixed-site re-adaptation converges; that is what it tests |
| **Note spacing**: the 5th percentile of each note's distance to its nearest note, in px at the initial fit at 1440 | ≥ 0.5 × the same statistic for the full layout of the same notes |

Reported: the end state against the full layout of the same notes, with (a3)'s statistics; the cumulative displacement
from S0; the timeline of per-batch statistics. On the 30k seed, (a4) is not run; its 400 held-back notes (unplaced in
the seed [I: `scripts/objects/synthetic-library.ts:303-320`]) are placed as one real batch on the stored full layout
and reported with (a1)'s statistics.

**Why these numbers.**
- p95 ≤ 0.02 D keeps 95 % of the notes within less than one mean territory of where the person saw them. The median of
  0.005 D is a quarter of a territory, about 5 px at 1440.
- The disparity bar is one twentieth of F5's 0.20. F5 compared unstored layouts seed against seed; a stored layout
  under growth must hold the shape far more tightly.
- Note growth adds no territory, so only an overfull cell's re-placement or a rebalance can alter an adjacency: 2 % is
  about 40 of ENV-C's 1,975 topics.
- A territory has fewer than 6 neighbours on average, because the territories form a planar map. Each new topic can
  separate about one old pair of touching siblings, which changes 2 topics' sets. So 5 % new topics give about 10 %
  [I]. A batch of (a4) adds at most about as many topics as (a2), so it takes the same bars.
- The local bars [I]: a quarter of a territory's radius is about the size of the territory's own note spacing at ENV-C
  density; ρ ≥ 0.9 means the topic's inside keeps its order, so the person finds a note where its neighbours were. The
  normalisation by the whole map's D hid exactly these moves (a re-placed topic sits in a cell about 0.02 D wide).
- The area-drift bar is the rebalance trigger: between rebalances no share may drift past it.
- The spacing bar: growth by U must not crowd notes to under half the spacing a fresh layout would give.

**Failure.** Any miss on any dataset is a **NO-GO for the whole spike.** (a) is also the stability gate for stage 2,
together with (b). The report: "Se a estabilidade passar, o resto é design. Se falhar, nenhuma camada de efeito salva o
mapa."

### (b) Global determinism (whole spike)

F5's UMAP failed exactly here.

**(b1)** The same input, in the same order, laid out in two separate processes gives **byte-identical** Float64
coordinates and polygons: equal SHA-256 of the serialised layout. This is checked on golden-small, ENV-C and the 30k
seed.

**(b2)** The same input with its topic and note rows shuffled (three seeded permutations) gives a maximum absolute
coordinate difference **≤ 1e-9 D**. Disparity is reported; 0 is expected. The layout sorts its input by id at its start,
so (b2) checks that input step: a check of the construction.

**(b3)** The update path is deterministic: the same stored layout and the same delta (including every event type of
(a4)), applied twice, give a byte-identical result.

**(b4)** The worktree's renderer worker and the Node instrument agree. The same input file, laid out in the lens and
exported through its debug hook, differs by at most 1e-9 D on golden-small and ENV-C.

**Failure.** Any miss is a **NO-GO for the whole spike**, and stage 2 does not run.

### (c) Local quality (whole spike; judged on ENV-C, reported on golden-small and the 30k seed)

(c) is judged on three ENV-C layouts: the full layout, (a2)'s L100 (worst seed) and (a4)'s end state (worst seed).
Every barred statistic must hold on all three.

| Statistic | Bar |
| --- | --- |
| **Level-1 contiguity** (F5's statistic exactly: the share of a note's 10 nearest 2-D neighbours, Euclidean among all points, that carry its level-1 branch; note-weighted mean; a note on the root is not measured) | ≥ **0.958**, the UMAP baseline (mean of three seeds on ENV-C, `docs/spikes/atlas-f5.md:12`). A tree-first map that kept branches together worse than UMAP did would refute its own premise. On the full layout it is nearly guaranteed by nested contiguous polygons; the U-grown layouts are where it can fail |
| **Islands per level-1 area** (F5's measure: connected components of the area's notes in the 2-D 10-NN graph) | exactly **1** for every area (F5: 9 to 59) |
| **Territory polygons** (each topic's territory one simple polygon, inside its parent's) | **100 %**: the construction, checked |
| **Islands per topic** (10-NN components among a topic's subtree notes, for topics with at least 10 notes) | share with exactly 1 component **≥ 0.95**. The 5 % allows for the thin territories the report names as the main risk ("países finos demais") |
| **Thinness** of the territories at depth ≤ 2 | share with inradius / equivalent radius ≥ 0.45 (about 4 : 1 or rounder) **≥ 0.90** [I: the report's main risk made a bar; the Cidade's aspect bar C-b3 is its counterpart] |

**Failure.** Any miss is a **NO-GO for the whole spike.**

**Reported without a bar:**
- **Sibling agreement:** for notes in topics with at least 20 direct notes, the share of a note's 5 nearest 2-D siblings
  that are among its 5 nearest-vector siblings (cosine, exact). It is reported beside the same statistic for a seeded
  random placement in the same territories (seeds 1-3), as the value the embeddings add.
- The share of a note's 10 nearest 2-D neighbours among its 10 nearest 1,024-d neighbours (the ceiling: F5's purity,
  0.925).
- The number of topics whose territory is at least 24 × 24 px at the initial fit at 1440 (a legible area), on the three
  layouts.

### (d) Cost (this Mac; the load rule below)

**The load rule.** Every timed part records, before it starts and every 10 s, the 1-minute load average
(`sysctl -n vm.loadavg`) and the HID idle time (`ioreg -c IOHIDSystem`, `HIDIdleTime`). If the 1-minute load average
at its start exceeds the number of performance cores (`sysctl -n hw.perflevel0.physicalcpu`), or the HID idle time
drops under 60 s during it (someone is using the Mac), or more than two other agents run commands, the timed part runs
once more after 10 minutes and **the second result counts**, whatever it is. Every timed part runs in a window the
owner opened (his go for that night, or a weekend slot he confirmed), never in a quiet time.

**Layout and update cost** is measured in the instrument's worker, with the worktree app's worker reported beside it.

| Statistic | Bar | Failure |
| --- | --- | --- |
| Full layout at 3k (a seeded sample of 3,000 ENV-C notes, the tree pruned to topics that hold a sampled note), median of 3 | ≤ **1 s** (a tenth of the 30k bar: the cost is about linear [I]) | whole |
| Full layout at 30k (the 30k seed), median of 3 | ≤ **10 s** (D12's bar 5) | whole |
| One note insertion with U at 30k, p95 over 200 seeded insertions | ≤ **16 ms**: one frame, D12's frame bar, so a new note appears without a visible pause. It compares cosine against at most about 45 siblings, so it is expected to hold easily; the costly events are reported below | whole |
| One new-topic insertion at 30k, p95 over 50 | ≤ **100 ms**: a topic arrives with an import, with no frame budget, so the 100 ms response limit applies [I] | whole |
| The relief at 30k: the within-topic semantic densities and the 512² grid | ≤ **1 s** [I] | relief only |

Reported: the p95 times of a leaf split, a 1.5 × re-place, a local re-layout of a level-1 Area and a root rebalance at
30k (30 events each, seeded); the time to write the 30k input file; the ENV-C timings.

**Renderer** is measured in the worktree's built, unpackaged Electron app (`MEMORA_WINDOW_BACKGROUND=1`), with its
window's content at **1440 × 900 CSS px and the device pixel ratio forced to 2** (`--force-device-scale-factor=2`, a
launch argument of the worktree's run only), so the canvas is 2,880 × 1,800 device px whatever display the Mac has (the
lid is closed at night). The canvas size and ratio are recorded. The input is the 30k seed's input file in file mode;
ENV-C is reported beside it.

**Frame cost** is CPU and GPU time per forced redraw: `deck.redraw` in a timed loop, with a 1-pixel `readPixels`
fence. It is not the requestAnimationFrame rate (the knob already keeps an occluded window rendering:
`backgroundThrottling: false` and `disable-backgrounding-occluded-windows`, `M/window-background.ts`; the forced redraw
is kept because it times each frame alone). The camera follows two scripted 10 s paths:
- **the flat path**: zoom in and out, pan, and two fly-tos to topics, at 0°;
- **the relief path**: the "Plano" → "Relevo" transition (1.5-2 s), a turntable orbit at 45°, a fly-to at 45°, then
  60°.

| Statistic | Bar | Failure |
| --- | --- | --- |
| Frame cost p95, the flat path, WebGL2 | ≤ **16.7 ms** (60 Hz) | whole |
| Frame cost p95, the relief path, WebGL2 | ≤ **16.7 ms** | relief only |
| Renderer memory: the renderer process's `private` (KB, from `process.getProcessMemoryInfo()`, read through the worktree's DEV preload member; Web Workers live in that process), after a forced garbage collection (`--js-flags=--expose-gc`, a launch argument of the worktree's run only, then `gc()`; the layout worker is terminated once it has delivered its result), the minimum of 30 samples 1 s apart. **Baseline**: the same session, the same scratch profile and window, on the Map's Árvore lens before the Atlas tab first opens, sampled the same way. **Measured**: after the Atlas has laid out the 30k input file | ≤ **+100 MB** (100,000,000 bytes; `private` is reported in KB of 1,024 bytes) over the baseline. The vectors alone are 30,000 × 1,024 × 4 B = 117 MiB, so a retained copy fails it; coordinates, polygons, the 512² grid and the font atlas are a few MB [I] | whole |
| Network: requests attempted outside `file:`, `devtools:`, `data:` and `blob:`, during the whole renderer run (counted by the worktree's request log in main and by the Playwright context route in the renderer; both cancel). This also catches a CDN fetch by a dependency (loaders.gl workers, fonts) | **0** (the app is offline and local-first) | whole |

Reported:
- the GPU process's `workingSetSize` (from `app.getAppMetrics()`, the entry of type `GPU`) at the baseline and after
  the layout, where deck.gl's buffers, the 512² mesh and the font atlas live; the peak of both processes;
- whether `navigator.gpu.requestAdapter()` returns an adapter in Electron 43 on this Mac (WebGPU is not timed);
- the lens chunk's size in the worktree's built renderer.

### (e) Legibility

The instrument runs at window widths 1440 and 960 (heights 900 and 800 [I]), in dark and light, on ENV-C's (a4) end
state (seed 1) in file mode, the device pixel ratio forced to 2. It reads pixels, not the placer's boxes:
- **the label coverage pass**: the `TextLayer` drawn alone, each character quad writing 1/255 with additive blending,
  read back with `readPixels` (a pixel at ≥ 2/255 belongs to two labels);
- **the label id pass**: the `TextLayer` drawn alone with a picking colour per label, giving each label's glyph pixels;
- **the full capture**, and the same camera with labels hidden (the background).

| Bar | Tilt 0° | 30° and 45° | 60° |
| --- | --- | --- | --- |
| Drawn labels overlapping (any pixel of the coverage pass at ≥ 2/255) | 0, **whole** | 0, **relief only** | reported |
| Every level-1 area named at the initial view | all, **whole** | all at 45°, **relief only** | reported |
| **Coverage**: of the level-2 territories whose on-screen bounding box is at least 120 × 40 CSS px in the initial view, the share named | ≥ **0.75** [I], **whole** | ≥ 0.75 at 45°, **relief only** | reported |
| **Text size**: every drawn label's rendered glyph height (from the id pass, cap height of its tallest capital or ascender) | ≥ **8 CSS px**, i.e. a 12 px font [I], **whole** | the same, **relief only** | reported |
| **Visibility**: each drawn label's share of glyph pixels (id pass) that differ visibly from the label-free capture (ΔE2000 ≥ 10) in the full capture; this catches labels hidden behind relief or under marks | every label ≥ **0.80**, **whole** | the same at 30° and 45°, **relief only** | reported |
| **Contrast**: each drawn label's ink colour (the median of its glyph pixels in the full capture) against the 5th-percentile luminance-contrast pixel of the ring 1-2 device px outside its glyphs, in the full capture (a halo counts only as drawn) | ≥ 4.5:1 (≥ 3:1 at ≥ 24 px, or ≥ 18.66 px bold; WCAG AA), **whole** | the same, **relief only** | reported |

Before any capture the instrument asserts `document.fonts.check` for the bundled font, so the CPU metrics and the
`TextLayer`'s glyphs come from the same font.

**The tilt cap.** The product's tilt cap is the largest of 30°, 45° and 60° at which every bar holds. The relief needs
45°: the report puts the cap at "por volta de 45-60°", and Mapbox switches to raised labels from 60°.

**Reduced motion.** It is emulated with `prefers-reduced-motion: reduce`. After each trigger (fly to a topic, select,
search, "Plano" ↔ "Relevo"), the camera matrix is recorded for 3 s on every frame. The bar:
- no camera change on any frame after the first one without input;
- no animation longer than 200 ms;
- no pulsing marks (the mockup's pulsing "new this week" dots become static).

A miss in flat mode is a miss for the **whole spike**; a miss only in the relief's transition is **relief only**.

**Reported:** the labels shown per tilt and width, and the level-2 names shown at the initial view.

### (f) Design

**Captures** (all dark first; ENV-C; captures 1-8 on the (a4) end state of seed 1 in file mode, the map the owner
would live with after growth; the device pixel ratio forced to 2):
1. flat, the initial view;
2. flat, mid zoom on the largest area;
3. flat, close on one topic with note titles;
4. relief at 45°, the initial view;
5. relief at 45°, close;
6. a selected topic;
7. a search result;
8. the transition's last frame;
9. empty;
10. loading;
11. error (no WebGL2);
12. (reported) the full layout's initial view, flat, beside capture 1.

**The scored set is the dark captures 1-11 at 1440.** The same eleven in light and at 960 are taken and read for
findings only: they go into the fix round and are not scored. All of them are saved under
`.cache/f6/map3d/runs/<date>/captures/`.

**The critics.** Two independent critics (Opus 5.5, fresh contexts: not the builder, and not shown each other's output)
open every PNG of the scored set, then the findings-only set. Each scores intuitive, beautiful and professional, 0-10,
per capture: the axes of F5's gate U2. The reasons for "beautiful" name colour and composition explicitly, and the
reasons for "intuitive" name usefulness (the owner's criteria of 2026-11-12). Each critic also scores **"uau" 0-10** on
captures 4, 5 and 8.

**The bar.** For each critic and each axis, **the minimum over the scored captures of a group is at least 8**:
- the flat group (captures 1-3, 6, 7, 9-11), on intuitive, beautiful and professional: **whole spike**;
- the relief group (captures 4, 5, 8), on intuitive, beautiful and professional: **relief only**;
- **"uau"** on captures 4, 5 and 8: **≥ 8 from each critic on each, relief only.** The owner liked the relief; a relief
  the critics do not find striking does not carry what he liked. (Before the repairs "uau" was reported with no bar.)

**The fix round.** One fix round is booked (D1's pattern): the critics' findings are fixed, the scored set is
re-captured in the next booked night slot, and both critics read it again in fresh contexts; the second reading's
scores are the result. There is no second fix round and no new design-candidate round.

**Reported: the relief's variation**, so a flat relief shows in the numbers and not only in the critics' scores: the
coefficient of variation of the 512² height grid over the map's cells before normalisation, on ENV-C's full layout and
(a4) end state, beside the same statistic for a Gaussian density of note counts at the same bandwidth (the relief
variable before the repairs).

**The owner's look is the last word.** After the critics, the orchestrator puts the captures, the verdict and the "uau"
scores on his private design page, in pt-BR. The verdict is recorded without waiting for him (decision 34), and his
word decides any later card.

## 4. Data

| Dataset | Source (never started in place: an APFS clone only) | Use |
| --- | --- | --- |
| golden-small | `.cache/profiles/env-g/database` → `.cache/f6/scratch/map3d/env-g/database` (160 notes, 7 level-1 branches at F5) | (b); (c) reported; the debug-hook check (b4) |
| ENV-C | `.cache/profiles/env-c/database` → `.cache/f6/scratch/map3d/env-c/database`; for the app, the whole profile `.cache/profiles/env-c` → `.cache/f6/scratch/map3d/app-env-c` (the scratch profile the worktree app starts on, for the Árvore baseline) | (a1)-(a4), (b), (c) judged, (d) 3k sample and reported timings, (e), (f) |
| The 30k seed | `.cache/f5/scratch/gate-m/seed30k/database` → `.cache/f6/scratch/map3d/seed30k/database` (DS-S: 30,000 notes, 2,500 topics, 3,000 sources; synthetic vectors, section 2.1; 400 notes held back unplaced [I], so about 29,600 placed: T249 reports the placed count) | (a1), (a2), the 400-note batch reported, (b), (d) 30k; its input file for the app run |

Throwaway PostgreSQL servers start on the clones through `scripts/lib/profile-server.ts`, read only, as in F5's spike,
only in the M1 block (the export); every later step reads the input files. The scratch folder is moved to `~/.Trash`
when the stage's record is written.

## 5. Instruments (command shapes)

**Stage 1, M1: the export and geometry block, about 2 h [I].**

```sh
mkdir -p .cache/f6/scratch/map3d/{env-g,env-c,seed30k}
cp -cR .cache/profiles/env-g/database .cache/f6/scratch/map3d/env-g/database
cp -cR .cache/profiles/env-c/database .cache/f6/scratch/map3d/env-c/database
cp -cR .cache/f5/scratch/gate-m/seed30k/database .cache/f6/scratch/map3d/seed30k/database
npm run spike:map3d -- --stage atlas --run geometry \
  --gs-profile "$PWD/.cache/f6/scratch/map3d/env-g" \
  --profile "$PWD/.cache/f6/scratch/map3d/env-c" --profile "$PWD/.cache/f6/scratch/map3d/seed30k" \
  --out .cache/f6/map3d/runs/<yyyymmdd>
```

It writes `input-<dataset>.bin` (section 2.1), one `metrics.json` per dataset with (a1)-(a4), (b1)-(b3), (c) and the
layout and update costs of (d) with their load records, the stored layouts the app run opens
(`layout-env-c-a4-end-s1.bin`, `layout-env-c-full.bin`), and `stage1-m1.json` with M1's verdict (section 7.2). With
`--only <dataset>` it runs one dataset and gives no verdict. `--timed-only` re-runs only (d)'s timed parts (the load
rule's second run).

**Stage 1, M2 and M3: the app block, about 1.5 h, in the worktree.** A scratch profile is used, the knob is on and the
window stays in the background:

```sh
# in T249's throwaway worktree
npm run build -w @app/desktop          # [I: T249 names the build the journeys use]
cp -cR .cache/profiles/env-c .cache/f6/scratch/map3d/app-env-c
MEMORA_WINDOW_BACKGROUND=1 MEMORA_DEV_MAP3D=1 MAP3D_PROFILE="$PWD/.cache/f6/scratch/map3d/app-env-c" \
  MAP3D_RUN="$PWD/.cache/f6/map3d/runs/<yyyymmdd>" \
  npx playwright test -c e2e/spikes/map3d/playwright.config.ts
```

The config's `testMatch` is `*.map3d.ts`. It covers `frames.map3d.ts` ((d) renderer, (b4), the request log),
`legibility.map3d.ts` ((e)) and `captures.map3d.ts` ((f)); `--grep @m2` runs only the flat part. The launch reuses
`e2e/support`'s offline setup, with the jobs held and no remote [I: T249 names the knobs at its start], and adds the
run-only arguments `--force-device-scale-factor=2` and `--js-flags=--expose-gc`. The app takes `MEMORA_USER_DATA_DIR`
from `MAP3D_PROFILE`; the file mode takes `MEMORA_DEV_MAP3D_INPUT` and `MEMORA_DEV_MAP3D_LAYOUT` from the files under
`MAP3D_RUN`. One Electron runs at a time, holding the DEV-app slot (`LOCAL_MODEL_BUSY` is not needed: no model runs).

**The verdict** (on `refactoring`'s merged instrument or in the worktree):

```sh
npm run spike:map3d -- --verdict .cache/f6/map3d/runs/<yyyymmdd>
```

It reads the run's JSON files and the critics' scores (`critics.json`, written by the orchestrator from the two critics'
answers, per capture and axis) and writes `verdict.json` with the milestone reached. T249 copies the numbers and the
verdict into `docs/spikes/map3d-f6.md`.

**Stage 2:** the same commands with `--stage city`. The app files are `city.map3d.ts`, in the same worktree.

## 6. Stage 2: the Cidade (T250; only if stage 1 met (a) and (b))

**What it builds.** The Cidade sits inside the same worktree lens, with a switch "Atlas | Cidade". The same input
files, camera, labels, colours and instruments are used.
- **The layout** is d3-hierarchy 3.1.2's treemap (in STACK.md already; no new dependency) with `treemapResquarify`.
  Children keep the stage-1 seriation order, frozen at the first layout, and a new topic is appended at the end of its
  parent's order. Level 1 is frozen. Squarify in the seriation order (unsorted) gives worse aspect ratios than d3's
  usual sorted use; that is the price of the frozen order.
- **What resquarify keeps, and what it does not.** d3 keeps the row structure on the node objects
  (`node._squarify` [I: T250 confirms the name in `node_modules/d3-hierarchy`]) and reuses it only while the topology
  is unchanged. A value change keeps the rows (the rectangles resize in place). **A new topic is in no cached row: its
  parent's cache is dropped and all that parent's children re-squarify and move.** C-a2 measures exactly that.
  Value-only growth keeps the rows but lets aspect ratios degrade without limit; C-b4 measures it over a trajectory.
- **The stored layout.** T250 serialises the row structure with the rectangles into the stored layout file, so U
  reloads it; if it cannot, every U step re-runs resquarify on the previous step's in-memory hierarchy inside one
  instrument process, and the record says that the Cidade has no stored layout and that a product would need a second
  persistence point for its rows (section 8).
- **The buildings are the leaves plus each topic's "notas diretas" pseudo-child.** `@deck.gl/layers`'
  `SolidPolygonLayer`, extruded, of height √(notes in the building) × k [I: a square root keeps a 500-note topic from
  hiding its district]. A non-leaf topic is a district: its cell is outlined on the ground and labelled, not extruded.
  Colour repeats the area hue; a light roof edge marks the buildings with the most notes new this week (against the
  reference "now").
- **Relations** are drawn only for the selection (CodeCharta's rule, in the report).
- **The baseline**, reported only: plain `treemapSquarify` with children sorted by value (d3's common use), which the
  report expects to reshuffle.
- **The one mitigation named now**, used only as the stage's re-registration if resquarify misses (C-a): ordered
  `treemapSliceDice` in the frozen order below level 1, which is stable by construction and has worse aspect ratios.

**Criteria.** D is the city's bounding-box longer side. Positions are building cell centroids. The datasets, seeds and
the touched-topic rule are those of (a).

| # | Criterion | Bar | Failure |
| --- | --- | --- | --- |
| C-a1 | Notes +5 % (value changes only), on the touched buildings | median displacement ≤ 0.005, p95 ≤ 0.02; district (level-1) neighbour changes 0; building neighbour changes ≤ 2 %. The Atlas's bars: one person, one mental map | Cidade NO-GO |
| C-a2 | New topics +5 % (as (a2)): each new topic re-squarifies its parent | over the buildings of the re-squarified parents: median ≤ 0.01, p95 ≤ 0.03; district changes 0; building changes ≤ 10 %; no rectangle outside a re-squarified parent moves | Cidade NO-GO |
| C-b1 | Labels at 0°, 30°, 45° and 60°, at 1440 and 960 | 0 overlaps at 0°, 30° and 45°; every district named at the initial 45° view; text size, visibility and contrast as (e) | Cidade NO-GO |
| C-b2 | Occlusion at the initial 45° view (the report's tall-hides-low risk) | share of buildings with ≥ 3 notes whose roof is at least half visible (an id-buffer pick of the roof pixels) ≥ 0.90. **Provisional [I]**: fixed now with no measured basis; the record prints the sorted-squarify baseline's value beside it, and a miss is a miss | Cidade NO-GO |
| C-b3 | Cell aspect ratio (long side / short side) on the full layout | median ≤ 3, p95 ≤ 8. **Provisional [I]**, as C-b2 | Cidade NO-GO |
| C-b4 | Aspect ratio after growth: (a4)'s trajectory (route S, the same batches and operation mix), at its end state | median ≤ 3, p95 ≤ 8 (C-b3's bars) | Cidade NO-GO |
| C-c | Frame cost p95 with the 30k seed's buildings, flat and 45° paths, WebGL2, at (d)'s window and ratio; network 0 | ≤ 16.7 ms; 0 requests | Cidade NO-GO |
| C-d | Design: captures 1, 4, 5, 6, 9-11 of (f) for the Cidade, dark at 1440 scored, the same two-critic protocol and aggregation | 8 / 8 / 8 minimum per critic and axis; "uau" on 4 and 5 reported | Cidade NO-GO |

Stage 2 has no fix round. Stage 2's result never changes stage 1's verdict.

## 7. Verdict rule, milestones, time boxes, re-registration

### 7.1 Stage 1

**Whole-spike bars:**
- all of (a) and (b);
- all of (c)'s barred statistics, on the three layouts;
- in (d): the layout and update costs, the flat path's frame cost, memory and network;
- in (e): the 0° bars and the flat reduced-motion bar;
- in (f): the flat group.

**Relief-only bars:**
- in (d): the relief path's frame cost and the relief's cost;
- in (e): the 30° and 45° bars and the relief transition's reduced-motion bar;
- in (f): the relief group and "uau".

**The rule:**
- GO = every bar met.
- NO-GO FOR 2.5D, FLAT ATLAS FEASIBLE = every whole-spike bar met and at least one relief-only bar missed.
- NO-GO = any whole-spike bar missed or unmeasured.

Every reported item is printed with no judgement.

### 7.2 Milestones, early stop, time boxes and the cut order

**Stage 1 is T249: 6.25 agent-days (Opus high), in three milestones with an early stop.**

| Milestone | Cumulative box | What it holds | Measured at its end | A miss |
| --- | --- | --- | --- | --- |
| **M1** | 2.75 d | the layout module, U with every event type, the clone readers and input export, the Node instrument, the criterion and the freeze commit (before any run) | the M1 block: (a1)-(a4), (b1)-(b3), (c) on its three layouts, (d)'s layout and update costs | **the stage stops before any lens work**: NO-GO at M1; stage 2 is NOT RUN; T228 is unaffected (section 8) |
| **M2** | 4.75 d | the throwaway worktree with deck.gl (the orchestrator's sweep and install), the knob, the file mode, the request log, the memory member, the flat lens with its four states, labels, search, selection, fly-to | the app block's flat part (`@m2`): (b4), (d)'s flat path, memory and network, (e) at 0°, flat reduced motion, the flat captures | NO-GO at M2 |
| **M3** | 6.25 d | the relief, the tilt, the staged transition, the relief path; the critics; the one fix round; the verdict and the record | the app block's relief part, the critics' readings, the re-capture | the verdict by section 7.1 |

The lens work starts only after M1's verdict passes. The record names the milestone reached.

**Calendar** (section 6.2 of the spec; every measured block on the owner's go, never in a quiet time):
- **M1 code**: from Mon 11-23, text and code, narrow tests by day.
- **The M1 block** (about 2 h): the Thu 11-26 night after O-L8b (planned), or the Tue 11-24 night after gate M and its
  arms if M1 is ready, at the latest Sat 11-28 by day (a weekend slot), with (d)'s timed parts re-run by the load rule
  in the Sat 11-28 night slot if needed. **M1's calendar bound: its verdict by Sat 11-28 18:00.**
- **M2 and M3 code**: in the worktree, after M1 passes (Fri 11-27 → Sun 11-29).
- **The app block** (about 1.5 h): the Sat 11-28 night, 20:00 → 00:15 (before I-02's quiet time) if M2 and M3 are
  ready, else the Sun 11-29 night, 20:00 → 23:15 (before I-03's quiet time).
- **The critics**: by day after the block (reading PNGs is text work).
- **The fix round's re-capture** (about 45 min): the next night slot: the Sun 11-29 night before I-03's quiet time if
  the block ran on Saturday, else the Mon 11-30 night after merges; the critics' second reading the next morning.
- **Stage 1's calendar bound: the verdict by Tue 12-01 12:00 [I]** (Mon 11-30 20:00 before the repairs, which left
  no slot for a fix round).

**Stage 2 is T250: 2.0 agent-days (Sonnet high)**, launched once M1 has met (a) and (b), page 30 is not "no", and the
worktree lens of M2 exists, no later than Tue 12-01 [I]; its blocks are the Mon 11-30 night after merges or the Tue
12-01 night [I]; its calendar bound is the last-merge cut of the final build's night (21:15).

**The cut order** (registered now; applied in this order when a box or a calendar bound is at risk, each cut named in
the record):
1. route R of (a4) (the replay);
2. the WebGPU line (only `navigator.gpu`'s adapter is reported anyway);
3. search: capture 7 and the search trigger of reduced motion leave the scored set and the bars;
4. es, fr and it in the worktree's locale keys (pt-BR and en stay);
5. the 960 width in (e): **its bars are then not measured, and the record says (e) was judged at 1440 only**;
6. the fix round: the first critics' reading is then the result.

**When a box runs out**, in agent-days or on a calendar bound, whichever comes first:
1. The stage stops where it is.
2. What is not measured counts as not met: the verdict reads "NO-GO (stopped by the time box at M1/M2/M3)", with what
   was measured.
3. What merges is only `scripts/spikes/map3d/**` and the record, and only if green. The worktree is never merged.
4. There is **no extension without the owner's word**, asked in pt-BR with what is left and its cost in agent-days and
   dates.

**The spike never holds the final build.** A record not written by the last-merge cut is kept in `.cache/f6/map3d/`.
It is committed with F7's first docs, because gate X's diff check allows only T234's docs after the final build.

### 7.3 Re-registration

Each stage allows one re-registration, before its time box ends:
- **stage 1:** a change to the free parameters of section 2.2 (the height variable included);
- **stage 2:** the fallback tiling of section 6.

No threshold, statistic or dataset ever changes. The first result is kept beside the second.

## 8. After the verdict

- **GO, or NO-GO FOR 2.5D with a flat Atlas feasible.** The owner gets the captures and numbers in pt-BR, with the
  verdict's meaning in plain words. A product lens is an F7-or-later card on his call, sized then. In that card:
  - **a persisted layout** (the spike persists nothing in the app): either a table with its migration in
    `packages/db`, or a file under `userData`, to be decided with the owner (section 11 page 32, answered "OK" on 2026-11-20: decided in
    that card); its **writer in main**, which applies U on the tree's placement and operation events while the lens is
    closed (an import moves the map without the lens open); and its **invalidation rules**: a full re-layout on an
    embedding-space change (the plan's "reset Atlas positions"), on a new tree from bootstrap and on a layout-version
    change; the Cidade's rows (section 6), if it goes too, persisted the same way. Estimate: about 2.5-4 agent-days
    beyond the lens [I];
  - deck.gl enters `@app/desktop`'s `dependencies` (its first appearance on `refactoring`'s lockfile, counted), with
    STACK.md's "Desktop and user interface" row: "3D and 2.5D map rendering: `@deck.gl/core`, `@deck.gl/layers`,
    `@deck.gl/mesh-layers` `9.4.1` (MIT) on `OrbitView`, offline, WebGL2";
  - the layout module moves from `scripts/spikes/map3d/layout/` into the renderer;
  - the read becomes a product IPC read, which is counted work;
  - plan §6's lens table gains the row.
- **NO-GO.** Recorded. Nothing to remove from `refactoring`: the worktree goes to `~/.Trash` and no lockfile changed.
  `scripts/spikes/map3d/` stays as a record, like F5's `scripts/spikes/atlas/`. The trial guide does not name the
  spike.

  The research and the mockup stay as documents.
- **T228 (D12's Gosper prototype).** The owner keeps both (his answer to page 31, 2026-11-20): T228 is the flat
  prototype of D12 and runs unconditionally, whatever any verdict here; this stage is the 3D variant for visualization.
  Neither verdict stands in for the other. A choice between the two, if one is needed, is his, later, with both
  results side by side. They share the reference library and may share captures; neither waits for the other.

## Deviations and disclosures (before the measured run)

This section is added after the gate text above, which stays byte-identical. It was written on 2026-11-22, after the
freeze review (round 2) and before the M1 block. It records how the instrument departs from the gate's wording, the
constants the gate does not name, and the first result. It gives no verdict.

### The weight solver (§2.2 step 2)

The record names the Nocaj-Brandes rule. The layout adapts the site weights by damped Newton steps on the
power-diagram area function instead (Kitagawa, Mérigot and Thibert), with the record's 1 % tolerance and its 60 and 20
iteration caps. For fixed sites the power diagram that meets the target areas is unique, so Newton reaches exactly the
map the record specifies. The orchestrator accepted this on 2026-11-22 as a deviation from the named method, made
before any data. It is not a §7.3 re-registration, because no result existed when it was made.

The evidence is the reviewer's table: the first iteration at which every cell is within 1 %, with a cap of 60, on a unit
square from a golden-spiral start.

| Shares | A faithful d3-voronoi-map | The instrument's Nocaj-Brandes branch | Newton |
| --- | --- | --- | --- |
| 3 sites [1, 5, 20] | 20 | 29 | 3 |
| 20 equal | 19 | never (worst 1.38) | 10 |
| 20 of 12-13 notes | 19 | never (1.32) | 11 |
| 20 shares 1..20 | never (worst 0.139; 0.0375 at 300) | never (2.14) | 41 |
| 20 lognormal | never (0.129; reached at 192) | never (2.18) | 49 |
| Weights only, 20 iterations | never (0.15-8.9) | never (1.17-9.3) | 2-4 steps |

- **The Nocaj-Brandes branch is defective and not used.** `layout/config.ts` keeps a `"nocaj-brandes-ratio"` option.
  It applies w × target / area with no clamp: the published form and d3-voronoi-map 2.1.1 clamp each step to
  [0.9, 1.1] and damp the site moves. It lowers the heavier weight where the reference raises the lighter one, and it
  starts at half the target. It fails even on 20 equal shares. The worst errors of 1.6-2.3 that T249's first report
  gave for "the ratio rule" measured this defect, not the published method. The branch is never selected.
- **The moving-site stop is not the record's.** With moving sites, `centroidalNewton` solves the weights and then moves
  the sites to their cells' centroids (Lloyd moves, halved up to three times when the weights cannot balance a move).
  It keeps making these moves even when the start is already within 1 %. The record's "until within 1 %" loop would
  stop at 0 iterations there. The reviewer measured 10-41 iterations and site moves of 0.13-0.26 of the region's side
  where the record's loop makes none. This leans against the layout. It stays as it is, because changing it now would
  be a change after the first result.

### Constants the record does not name

These values were fixed in code before any data. None was tuned on a result.

- **The power diagram** (`layout/power-diagram.ts`):
  - The empty-cell revive: a sliver of 1e-6 × the region's area, ×10 per round, for up to 8 rounds.
  - The spread of coincident sites: a golden-angle spiral of radius 1e-4 × √(region area) × √k.
  - The Newton line search: up to 12 halvings, with a floor of ½ × the smaller of the smallest current area and the
    smallest target.
  - The site move fractions: 1, ½, ¼ and ⅛.
- **The local revive of round 2** (B1 below):
  - The cluster reach: ½ × √(area / n).
  - The revive sliver: ¼ of the squared distance to the nearest site.
  - The smallest cluster radius: 1e-4 × √area.
  - Up to 8 rounds, then equal weights.
- **The notes** (`layout/place-notes.ts`):
  - Coincident notes are separated on a spiral of radius 0.1 × √(area / n).
  - Gram-matrix projections up to 256 notes (`gramLimit`), power iteration above.
- **The growth** (`growth.ts`): the balanced spherical k-means of the split runs 20 iterations.
- **The local statistics** (`stability.ts`):
  - They take a topic only when it keeps at least 3 never-left direct notes.
  - The local displacement is measured in the topic territory's equivalent radius, inner topics included.
- **`layout/config.ts`:**

  | Parameter | Value |
  | --- | --- |
  | `minSpacingFactor` | 0.25 |
  | `syntheticDimensions` | 1024 |
  | `farthestPointGrid` | 48 |
  | `farthestPointEdgeSamples` | 8 |
  | `weightRule` | `"newton"` |
  | `newtonStepsPerIteration` | 20 |
  | `initialWeightFactor` | 0.5 (used only by the defective branch) |
  | `minWeightShare` | 1e-12 |
  | `relaxationNeighbours` | 24 |
  | `principalAxisIterations` | 100 |
  | `polePrecision` | 1e-6 |
  | `epsilon` | 1e-12 |

### Properties of the registered layout and of the statistics

- **The 30k seed's 400 held-back notes.** The seed was expected to hold 400 notes held back unplaced. It holds 30,000
  placed notes and 0 unplaced. The 400 were placed by a "place" change-set at generation 2, after the generation-1
  build. The instrument takes them as the notes placed after the last bootstrap. A note insertion moves no other note,
  so the seed's held-back batch reads all zeros, truthfully.
- **The seed's vectors.** The seed stores no note vector (its tree's own space is `local:synthetic:256`), so every note
  carries §2.1's synthetic vector at 1,024 dimensions. Criterion (c) and the relief are judged on ENV-C's real vectors
  only. If ENV-C misses vectors, the export counts and prints them and the verdict flags (c).
- **The rebalance reaches level 1.**
  - The rebalance runs on the root too, and its 25 % trigger has no minimum size. On the seed the root holds 5 direct
    notes.
  - So note growth can move level 1. This is a property of the registered layout.
  - It is a predictable source of misses in (a1), (a2) and (a4).
- **The "touched" closure.**
  - `touchedClosure` follows the record literally: it takes in every descendant of a touched topic, even one that
    only received a note. On the seed's (a1) at seed 1, the touched set is all 28,500 never-left notes.
  - This leans toward GO, because the many unmoved descendants dilute the median and the 95th percentile.
  - A reported-only variant now stands beside the registered statistic (`polygonTouched` in the metrics). It takes
    descendants in only through polygon changes. On that run it holds 1,312 topics and 15,108 notes: median 0,
    p95 0.00118 D.
- **Spearman ρ is close to a tautology here.** The relaxation keeps each axis's ranks by construction, so ρ near 1
  says little.
- **Descendants are re-cut, not moved rigidly.** When a territory changes, its descendants' sites map by translation
  and √(area ratio) scale, and their cells are recomputed inside the new region.
- **The relief's cost and normalisation.**
  - The record's relief row names no statistic. The verdict reads the median of 3, like the two layout rows, and
    reports the slowest run beside it.
  - The height field is divided by its maximum (values in [0, 1], empty ground at 0). It is not min-max scaled. The
    record's "normalised to [0, 1]" holds either way, and the barred field statistic is taken before normalisation.
- **(a4)'s local pool.**
  - The record pools "each operation's touched topics whose notes moved, and each rebalanced topic". The judged pool
    now follows that text: the topics touched by the tree operations (split, merge, re-parent, dissolve, push-down),
    plus the rebalanced topics, with their subtrees.
  - The pool of every touched topic, growth included, is reported beside it (`localAllTouched`).
  - A new level-1 Area counts as an operation (round 3): the topics its root re-layout touched join the judged pool,
    the stricter reading, consistent with the Area's operation depth 1 for the level-1 exemption.
- **Cuts 3 and 5.** A bar removed by cut 3 or cut 5 of §7.2 reads "cut" and leaves the judged set. For cut 5, the
  record's own words are "its bars are then not measured, and the record says (e) was judged at 1440 only".

### Fixes of round 2, and why they change no archived result

Every fix below applies only where the code failed or did not yet look. The first result was re-run afterwards (next
part).

- **B1, a crash on the registered operation mix.**
  - The case: a split right after 200 notes landed in a 3-note leaf clustered the new children's sites. The revive's
    sliver, scaled to the region, emptied neighbours round after round, until the layout threw.
  - The fix runs only where the old loop still leaves a cell empty. It restarts from the entry weights, spreads the
    clusters that hold an empty cell at their own scale, and revives with a local sliver. Equal weights are the last
    resort.
  - The planted test (a 3-note leaf, 200 inserts and a split in one delta, at 1,024 dimensions) throws before the fix
    and passes after.
  - A failure inside one seed or one dataset is now recorded as not measured with its message, and the run goes on.
- **B2, a verdict on an unmeasured gate.** The M1 verdict passes only when all of these hold:
  - The registered datasets are all present: golden-small, ENV-C (judged) and the 30k seed, plus any reference dataset
    added by the start count below.
  - Seeds 1, 2 and 3 ran on every seeded experiment.
  - No bar is missing a number (NaN and null read as not measured).
  - (d)'s timings were taken with the 10-minute wait and with `--other-agents` stated. That flag is now required
    whenever timed parts run.
- **B3, a new Area in growth.** A new level-1 Area in (a4) now arrives as the Area event: a local re-layout of the
  root, at operation depth 1. That batch's level-1 changes are therefore reported, not judged.
- **B4, §3 (a)'s start count.**
  - The export counts rank-0 placements on every reference clone it is given (`--reference-profile` for clones that
    are only counted) and writes `references.json`.
  - A clone holding more than ENV-C joins the run as a further reference dataset that must pass.

### The first result

The 30k seed's smoke run of 2026-11-22 19:43 -03 is the stage's first result on a gate dataset. The layout is
deterministic. The run used seed 1 only, without the ceiling, under a broken load rule (3 other agents), so it cannot
carry a verdict.

- **The seed's full layout:**
  - SHA-256 99fcc80f…a585a3, laid out in 2.65 s.
  - 131 diagrams, worst area error 0.0100, none unconverged.
- **(a1), seed 1:**
  - Displacement median 0 and p95 0.00086 D, maximum 0.0035 D, disparity 0.
  - Topics whose neighbour set changed: **0.0196**, against a bar of ≤ 0.02.
  - Level-1 changes 0.
  - Local displacement median 0.068; ρ 1.
  - 17 diagrams rebalanced.
- **(a2), seed 1:**
  - Displacement median 0.0023 D and p95 0.0093 D, disparity 0.00014.
  - Topics whose neighbour set changed: **0.282**, against ≤ 0.10. **Missed.**
  - Local displacement median 0.230; **p95 0.890**, against ≤ 0.6. **Missed.**
  - ρ p5 0.965; new topics nested 1.
- **The 400-note batch:** all zeros.
- **Costs** (indicative only, under the broken rule and a lowered priority): layout 2.65 s, note insert p95 1.8 ms,
  topic insert p95 10.2 ms, relief 0.32 s.
- **golden-small:**
  - SHA-256 72ba13e4…f292.
  - (b1) identical in both processes; (b2) worst difference 0.
  - Level-1 contiguity 0.753 (reported on golden-small).

**Re-run after round 2's fixes** (fresh `cp -cR` clones, the same flags, 2026-11-22 20:31 -03):
- Both full-layout SHA-256s are unchanged.
- The layout and input files are byte-identical.
- The seed's and golden-small's metrics files are byte-identical to the archived ones in every field but the timings
  and the added fields `a1[].polygonTouched`, `a2[].polygonTouched` and `heldBack.polygonTouched`.

## Results

### Verdict

**NO-GO at M1. Stage 2 (the Cidade, T250) is not run.**

**What was measured.** The measured block ran the Atlas layout `map3d-atlas/v1` on three libraries:
- golden-small: 160 notes, 16 topics;
- the ENV-C corpus clone: 18,632 notes, 1,523 topics, all with stored vectors;
- the 30k seed: 30,000 notes, 2,500 topics, synthetic vectors.

The layout is a weighted Voronoi treemap of the topic tree.

**What held.**
- The same map comes out on every draw: byte-identical across processes, row orders and stored reloads.
- The territories are well formed: each is one simple polygon inside its parent, each Area is one piece, and level-1
  contiguity is 0.97.
- It is fast enough: 0.46 s for a full layout at 3k notes, 2.9 s at 30k, 1.8 ms to insert a note, 11 ms to insert a
  topic, and 0.31 s for the relief.
- A single note arriving moves almost nothing: (a1) met every bar on both libraries.

**What did not hold.** When topics come and go, or the library grows by batches with reorganisations, neighbours change
and notes move far more than the bars allow:
- When 5 % of the topics arrive, 27-28 % of topics change neighbours, against at most 10 %.
- In the growth trajectory the worst batch moves its notes 3 to 4 times the bar.
- Level 1 itself shifts on 33 of 66 judged batches.
- At the end, notes sit 5 times closer than in a fresh layout.

The stage therefore stops at M1 by its own early-stop rule: no lens was built and stage 2 is not run.

This layout is not T228's Gosper Atlas, which also failed on stability, by a different mechanism. The Gosper Atlas lays
the tree out in order along one curve, so any arrival shifts every later note. This Atlas keeps each topic in a cell of
its own, but every arrival changes area shares. The 25 % rebalance then re-adapts whole diagrams, the root's included,
so neighbouring territories are re-cut and their notes re-placed.

A declared diagnostic re-ran the same geometry with the record's literal site loop instead of T249's variant. It
gives nearly the same numbers: the registered design itself does not hold.


### The bars (all 105, from `stage1-m1.json`)

- **Measured:** the measured block of 2026-11-22. Of the 105 bars, 78 are met, 15 reported and 12 missed; none is
  unmeasured.
- **First result:** the 30k seed's and golden-small's smoke of 2026-11-22 19:43 -03 (seed 1 only), read by the same
  verdict code. It is blank where the smoke has no value: ENV-C, (d), and the completeness rows.
- **Diagnostic:** the literal-stop re-run below, labelled DIAGNOSTIC. It is not a verdict.
- Displacements are in units of D, the map's diameter. Local displacement is in units of the topic territory's
  equivalent radius.
- † These reported-only rows read a wrong path in `stage1-m1.json`, which shows `null`. The value shown is the one in
  the metrics files, read by the corrected code after the run. No judged bar is affected.

| # | Bar id | Statistic | Dataset | Measured | Bar | Outcome | First result (smoke) | Diagnostic (literal stop) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `a.referenceCount` | §3 (a) start count of rank-0 placements on the reference clones, complete | — | 1 | = 1 | met |  | 1 (met) |
| 2 | `datasets.golden-small.present` | registered dataset present with its role | golden-small | 1 | = 1 | met |  | 1 (met) |
| 3 | `datasets.env-c.present` | registered dataset present with its role | env-c | 1 | = 1 | met |  | 1 (met) |
| 4 | `datasets.seed30k.present` | registered dataset present with its role | seed30k | 1 | = 1 | met |  | 1 (met) |
| 5 | `b1.golden-small.identical` | (b1) byte-identical layout in two processes | golden-small | 1 | = 1 | met | 1 | 1 (met) |
| 6 | `b2.golden-small.maxDifference` | (b2) largest coordinate difference with shuffled input rows (× D) | golden-small | 0 | ≤ 1e-9 | met | 0 | 0 (met) |
| 7 | `c.golden-small.levelOneContiguity` | (c) level-1 contiguity (reported on golden-small) | golden-small | 0.753 | reported | reported | 0.753 | 0.747 (reported) |
| 8 | `b1.env-c.identical` | (b1) byte-identical layout in two processes | env-c | 1 | = 1 | met |  | 1 (met) |
| 9 | `b2.env-c.maxDifference` | (b2) largest coordinate difference with shuffled input rows (× D) | env-c | 0 | ≤ 1e-9 | met |  | 0 (met) |
| 10 | `seeds.env-c` | the run's seeds are 1, 2, 3 | env-c | 1 | = 1 | met |  | 1 (met) |
| 11 | `a1.env-c.seeds` | (a1) every registered seed ran | env-c | 1 | = 1 | met |  | 1 (met) |
| 12 | `a1.env-c.median` | (a1) median displacement of the touched topics' kept notes (× D) | env-c | 0 | ≤ 0.005 | met |  | 0 (met) |
| 13 | `a1.env-c.p95` | (a1) 95th-percentile displacement (× D) | env-c | 0.00086 | ≤ 0.02 | met |  | 0.0012 (met) |
| 14 | `a1.env-c.max` | (a1) largest displacement (× D, reported) | env-c | 0.0069 | reported | reported |  | 0.0066 (reported) |
| 15 | `a1.env-c.disparity` | (a1) Procrustes disparity of the touched kept notes | env-c | 0.0000011 | ≤ 0.01 | met |  | 0.0000023 (met) |
| 16 | `a1.env-c.levelOneNeighbourChanges` | (a1) level-1 Areas whose neighbours changed | env-c | 0 | = 0 | met |  | 0 (met) |
| 17 | `a1.env-c.topicNeighbourShare` | (a1) share of topics whose neighbours changed | env-c | 0.0085 | ≤ 0.02 | met |  | 0.013 (met) |
| 18 | `a1.env-c.reinsertedInside` | (a1) re-inserted notes inside their own topic | env-c | 1 | = 1 | met |  | 1 (met) |
| 19 | `a1.env-c.local.displacement.median` | (a1) local displacement per moved topic, median (× territory radius) | env-c | 0.08 | ≤ 0.25 | met |  | 0.075 (met) |
| 20 | `a1.env-c.local.displacement.p95` | (a1) local displacement per moved topic, p95 (× territory radius) | env-c | 0.271 | ≤ 0.6 | met |  | 0.269 (met) |
| 21 | `a1.env-c.local.rho.median` | (a1) rank agreement ρ, median | env-c | 1 | ≥ 0.9 | met |  | 1 (met) |
| 22 | `a1.env-c.local.rho.p5` | (a1) rank agreement ρ, 5th percentile | env-c | 0.99 | ≥ 0.6 | met |  | 0.991 (met) |
| 23 | `a1.env-c.whole.p95` | (a1) p95 displacement over every kept note (reported) | env-c | 0.00048 | reported | reported |  | 0.00068 (reported) |
| 24 | `a1.env-c.polygonTouched.p95` | (a1) p95 displacement, closure through polygon changes (reported) † | env-c | 0.00086 | reported | reported |  | — (reported) |
| 25 | `a2.env-c.seeds` | (a2) every registered seed ran | env-c | 1 | = 1 | met |  | 1 (met) |
| 26 | `a2.env-c.median` | (a2) median displacement of the touched topics' kept notes (× D) | env-c | 0.0039 | ≤ 0.01 | met |  | 0.0046 (met) |
| 27 | `a2.env-c.p95` | (a2) 95th-percentile displacement (× D) | env-c | 0.014 | ≤ 0.03 | met |  | 0.018 (met) |
| 28 | `a2.env-c.disparity` | (a2) Procrustes disparity of the touched kept notes | env-c | 0.00040 | ≤ 0.02 | met |  | 0.00060 (met) |
| 29 | `a2.env-c.levelOneNeighbourChanges` | (a2) level-1 Areas whose neighbours changed | env-c | 0 | = 0 | met |  | 0 (met) |
| 30 | `a2.env-c.topicNeighbourShare` | (a2) share of topics whose neighbours changed | env-c | 0.268 | ≤ 0.1 | **missed** |  | 0.317 (**missed**) |
| 31 | `a2.env-c.newTopicsNested` | (a2) new topics one polygon inside their parent | env-c | 1 | = 1 | met |  | 1 (met) |
| 32 | `a2.env-c.local.displacement.median` | (a2) local displacement per moved topic, median (× territory radius) | env-c | 0.285 | ≤ 0.25 | **missed** |  | 0.347 (**missed**) |
| 33 | `a2.env-c.local.displacement.p95` | (a2) local displacement per moved topic, p95 (× territory radius) | env-c | 1.133 | ≤ 0.6 | **missed** |  | 1.498 (**missed**) |
| 34 | `a2.env-c.local.rho.median` | (a2) rank agreement ρ, median | env-c | 1 | ≥ 0.9 | met |  | 1 (met) |
| 35 | `a2.env-c.local.rho.p5` | (a2) rank agreement ρ, 5th percentile | env-c | 0.963 | ≥ 0.6 | met |  | 0.953 (met) |
| 36 | `a2.env-c.polygonTouched.p95` | (a2) p95 displacement, closure through polygon changes (reported) † | env-c | 0.014 | reported | reported |  | — (reported) |
| 37 | `c.env-c.syntheticVectors` | (c) notes with a synthetic vector on the judged dataset | env-c | 0 | reported | reported |  | 0 (reported) |
| 38 | `a4.env-c.seeds` | (a4) every registered seed ran | env-c | 1 | = 1 | met |  | 1 (met) |
| 39 | `a4.env-c.batch.median` | (a4) worst batch: median displacement of the touched topics' kept notes (× D) | env-c | 0.034 | ≤ 0.01 | **missed** |  | 0.044 (**missed**) |
| 40 | `a4.env-c.batch.p95` | (a4) worst batch: 95th-percentile displacement (× D) | env-c | 0.11 | ≤ 0.03 | **missed** |  | 0.113 (**missed**) |
| 41 | `a4.env-c.batch.topicNeighbourShare` | (a4) worst batch: share of topics whose neighbours changed | env-c | 0.552 | ≤ 0.1 | **missed** |  | 0.581 (**missed**) |
| 42 | `a4.env-c.batch.levelOneNeighbourChanges(judged batches)` | (a4) level-1 neighbour changes, worst judged batch | env-c | 7 | = 0 | **missed** |  | 7 (**missed**) |
| 43 | `a4.env-c.batch.levelOneNeighbourChanges(operation batches)` | (a4) level-1 neighbour changes, operation batches (reported) | env-c | 0 | reported | reported |  | 2 (reported) |
| 44 | `a4.env-c.polygonsNested.everyStep` | (a4) territories one simple polygon in their parent, every step | env-c | 1 | = 1 | met |  | 1 (met) |
| 45 | `a4.env-c.local.displacement.median` | (a4) local displacement per moved topic, median (× territory radius) | env-c | 1.236 | ≤ 0.25 | **missed** |  | 1.176 (**missed**) |
| 46 | `a4.env-c.local.displacement.p95` | (a4) local displacement per moved topic, p95 (× territory radius) | env-c | 4.291 | ≤ 0.6 | **missed** |  | 4.199 (**missed**) |
| 47 | `a4.env-c.local.rho.median` | (a4) rank agreement ρ, median | env-c | 1 | ≥ 0.9 | met |  | 1 (met) |
| 48 | `a4.env-c.local.rho.p5` | (a4) rank agreement ρ, 5th percentile | env-c | 0.964 | ≥ 0.6 | met |  | 0.964 (met) |
| 49 | `a4.env-c.localAllTouched.displacement.p95` | (a4) local displacement p95, every touched topic's pool (reported) | env-c | 4.291 | reported | reported |  | 4.199 (reported) |
| 50 | `a4.env-c.end.areaDrift.p95` | (a4) end: area drift p95 | env-c | 0.139 | ≤ 0.25 | met |  | 0.129 (met) |
| 51 | `a4.env-c.end.areaDrift.max` | (a4) end: area drift, worst | env-c | 0.236 | reported | reported |  | 0.249 (reported) |
| 52 | `a4.env-c.end.noteSpacingRatio` | (a4) end: note spacing p5 against a fresh layout of the same notes | env-c | 0.19 | ≥ 0.5 | **missed** |  | 0.205 (**missed**) |
| 53 | `b3.env-c.identical` | (b3) a stored layout plus the same delta, twice: identical | env-c | 1 | = 1 | met |  | 1 (met) |
| 54 | `b3.env-c.matchesTrajectory` | (b3) stored-and-reloaded step equals the in-memory trajectory | env-c | 1 | = 1 | met |  | 1 (met) |
| 55 | `c.env-c.full.levelOneContiguity` | (c) level-1 contiguity, full layout | env-c | 0.973 | ≥ 0.958 | met |  | 0.972 (met) |
| 56 | `c.env-c.full.islandsPerArea.max` | (c) islands per level-1 Area, worst, full layout | env-c | 1 | ≤ 1 | met |  | 1 (met) |
| 57 | `c.env-c.full.polygons.share` | (c) territories one simple polygon inside their parent, full layout | env-c | 1 | = 1 | met |  | 1 (met) |
| 58 | `c.env-c.full.topicIslands.singleShare` | (c) topics whose notes form one island, full layout | env-c | 1 | ≥ 0.95 | met |  | 1 (met) |
| 59 | `c.env-c.full.thinness.share` | (c) territories not too thin, full layout | env-c | 1 | ≥ 0.9 | met |  | 0.957 (met) |
| 60 | `c.env-c.a2L100.levelOneContiguity` | (c) level-1 contiguity, (a2)'s L100 | env-c | 0.974 | ≥ 0.958 | met |  | 0.973 (met) |
| 61 | `c.env-c.a2L100.islandsPerArea.max` | (c) islands per level-1 Area, worst, (a2)'s L100 | env-c | 1 | ≤ 1 | met |  | 1 (met) |
| 62 | `c.env-c.a2L100.polygons.share` | (c) territories one simple polygon inside their parent, (a2)'s L100 | env-c | 1 | = 1 | met |  | 1 (met) |
| 63 | `c.env-c.a2L100.topicIslands.singleShare` | (c) topics whose notes form one island, (a2)'s L100 | env-c | 0.997 | ≥ 0.95 | met |  | 0.998 (met) |
| 64 | `c.env-c.a2L100.thinness.share` | (c) territories not too thin, (a2)'s L100 | env-c | 1 | ≥ 0.9 | met |  | 0.936 (met) |
| 65 | `c.env-c.a4End.levelOneContiguity` | (c) level-1 contiguity, (a4)'s end state | env-c | 0.983 | ≥ 0.958 | met |  | 0.983 (met) |
| 66 | `c.env-c.a4End.islandsPerArea.max` | (c) islands per level-1 Area, worst, (a4)'s end state | env-c | 1 | ≤ 1 | met |  | 1 (met) |
| 67 | `c.env-c.a4End.polygons.share` | (c) territories one simple polygon inside their parent, (a4)'s end state | env-c | 1 | = 1 | met |  | 1 (met) |
| 68 | `c.env-c.a4End.topicIslands.singleShare` | (c) topics whose notes form one island, (a4)'s end state | env-c | 0.99 | ≥ 0.95 | met |  | 0.989 (met) |
| 69 | `c.env-c.a4End.thinness.share` | (c) territories not too thin, (a4)'s end state | env-c | 0.989 | ≥ 0.9 | met |  | 1 (met) |
| 70 | `b1.seed30k.identical` | (b1) byte-identical layout in two processes | seed30k | 1 | = 1 | met | 1 | 1 (met) |
| 71 | `b2.seed30k.maxDifference` | (b2) largest coordinate difference with shuffled input rows (× D) | seed30k | 0 | ≤ 1e-9 | met | 0 | 0 (met) |
| 72 | `seeds.seed30k` | the run's seeds are 1, 2, 3 | seed30k | 1 | = 1 | met |  | 1 (met) |
| 73 | `a1.seed30k.seeds` | (a1) every registered seed ran | seed30k | 1 | = 1 | met |  | 1 (met) |
| 74 | `a1.seed30k.median` | (a1) median displacement of the touched topics' kept notes (× D) | seed30k | 0 | ≤ 0.005 | met | 0 | 0 (met) |
| 75 | `a1.seed30k.p95` | (a1) 95th-percentile displacement (× D) | seed30k | 0.0011 | ≤ 0.02 | met | 0.00086 | 0.0011 (met) |
| 76 | `a1.seed30k.max` | (a1) largest displacement (× D, reported) | seed30k | 0.0035 | reported | reported | 0.0035 | 0.0037 (reported) |
| 77 | `a1.seed30k.disparity` | (a1) Procrustes disparity of the touched kept notes | seed30k | 0.0000015 | ≤ 0.01 | met | 9.7e-7 | 0.0000016 (met) |
| 78 | `a1.seed30k.levelOneNeighbourChanges` | (a1) level-1 Areas whose neighbours changed | seed30k | 0 | = 0 | met | 0 | 0 (met) |
| 79 | `a1.seed30k.topicNeighbourShare` | (a1) share of topics whose neighbours changed | seed30k | 0.02 | ≤ 0.02 | met | 0.02 | 0.022 (**missed**) |
| 80 | `a1.seed30k.reinsertedInside` | (a1) re-inserted notes inside their own topic | seed30k | 1 | = 1 | met | 1 | 1 (met) |
| 81 | `a1.seed30k.local.displacement.median` | (a1) local displacement per moved topic, median (× territory radius) | seed30k | 0.069 | ≤ 0.25 | met | 0.068 | 0.074 (met) |
| 82 | `a1.seed30k.local.displacement.p95` | (a1) local displacement per moved topic, p95 (× territory radius) | seed30k | 0.172 | ≤ 0.6 | met | 0.172 | 0.198 (met) |
| 83 | `a1.seed30k.local.rho.median` | (a1) rank agreement ρ, median | seed30k | 1 | ≥ 0.9 | met | 1 | 1 (met) |
| 84 | `a1.seed30k.local.rho.p5` | (a1) rank agreement ρ, 5th percentile | seed30k | 0.995 | ≥ 0.6 | met | 1 | 0.995 (met) |
| 85 | `a1.seed30k.whole.p95` | (a1) p95 displacement over every kept note (reported) | seed30k | 0.00086 | reported | reported | 0.00086 | 0.00095 (reported) |
| 86 | `a1.seed30k.polygonTouched.p95` | (a1) p95 displacement, closure through polygon changes (reported) † | seed30k | 0.0012 | reported | reported | — | — (reported) |
| 87 | `a2.seed30k.seeds` | (a2) every registered seed ran | seed30k | 1 | = 1 | met |  | 1 (met) |
| 88 | `a2.seed30k.median` | (a2) median displacement of the touched topics' kept notes (× D) | seed30k | 0.0024 | ≤ 0.01 | met | 0.0023 | 0.0027 (met) |
| 89 | `a2.seed30k.p95` | (a2) 95th-percentile displacement (× D) | seed30k | 0.0093 | ≤ 0.03 | met | 0.0093 | 0.01 (met) |
| 90 | `a2.seed30k.disparity` | (a2) Procrustes disparity of the touched kept notes | seed30k | 0.00014 | ≤ 0.02 | met | 0.00014 | 0.00019 (met) |
| 91 | `a2.seed30k.levelOneNeighbourChanges` | (a2) level-1 Areas whose neighbours changed | seed30k | 0 | = 0 | met | 0 | 0 (met) |
| 92 | `a2.seed30k.topicNeighbourShare` | (a2) share of topics whose neighbours changed | seed30k | 0.283 | ≤ 0.1 | **missed** | 0.282 | 0.322 (**missed**) |
| 93 | `a2.seed30k.newTopicsNested` | (a2) new topics one polygon inside their parent | seed30k | 1 | = 1 | met | 1 | 1 (met) |
| 94 | `a2.seed30k.local.displacement.median` | (a2) local displacement per moved topic, median (× territory radius) | seed30k | 0.236 | ≤ 0.25 | met | 0.23 | 0.269 (**missed**) |
| 95 | `a2.seed30k.local.displacement.p95` | (a2) local displacement per moved topic, p95 (× territory radius) | seed30k | 0.89 | ≤ 0.6 | **missed** | 0.89 | 1.03 (**missed**) |
| 96 | `a2.seed30k.local.rho.median` | (a2) rank agreement ρ, median | seed30k | 1 | ≥ 0.9 | met | 1 | 1 (met) |
| 97 | `a2.seed30k.local.rho.p5` | (a2) rank agreement ρ, 5th percentile | seed30k | 0.962 | ≥ 0.6 | met | 0.965 | 0.972 (met) |
| 98 | `a2.seed30k.polygonTouched.p95` | (a2) p95 displacement, closure through polygon changes (reported) † | seed30k | 0.0093 | reported | reported | — | — (reported) |
| 99 | `a4.seed30k.heldBack.p95` | the seed's 400 held-back notes as one batch: displacement p95 (× D) | seed30k | 0 | reported | reported | 0 | 0 (reported) |
| 100 | `d.layout3k.medianSeconds` | (d) full layout at 3k notes, median of 3 (s) | — | 0.462 | ≤ 1 | met |  | not re-timed |
| 101 | `d.layout30k.medianSeconds` | (d) full layout at 30k notes, median of 3 (s) | — | 2.87 | ≤ 10 | met |  | not re-timed |
| 102 | `d.noteInsert30k.p95Ms` | (d) one note insertion at 30k, p95 of 200 (ms) | — | 1.765 | ≤ 16 | met |  | not re-timed |
| 103 | `d.topicInsert30k.p95Ms` | (d) one new-topic insertion at 30k, p95 of 50 (ms) | — | 10.907 | ≤ 100 | met |  | not re-timed |
| 104 | `d.relief30k.seconds` | (d) relief at 30k, median of 3 (s; relief only) | — | 0.311 | ≤ 1 | met |  | not re-timed |
| 105 | `d.relief30k.maxSeconds` | (d) relief at 30k, slowest of 3 (s, reported) | — | 0.344 | reported | reported |  | not re-timed |


### The diagnostic: the record's literal site loop (DIAGNOSTIC, not a verdict)

**Why it was run.** Before the run, the freeze review named one behaviour of T249's solver that is not the record's
and leans against the layout. When sites move, `centroidalNewton` keeps making Lloyd moves even after every cell is
within 1 %. The record's "until within 1 %" loop stops there. The question was whether the registered design failed,
or only T249's variant of it.

**How it was run.**
- A switch was added: `movingSiteStop`. Its default `"lloyd"` is the measured behaviour, and it is inert: the full
  layouts of the measured input files still hash to the measured SHA-256s (golden-small 72ba13e4…, the seed 99fcc80f…,
  ENV-C 53500e96…).
- `"literal"` checks the start first and leaves it untouched if it already holds. Otherwise each iteration moves the
  sites to their centroids once, then solves the weights, and the loop stops as soon as every cell is within 1 %.
- The same geometry was re-run with `"literal"` on the measured run's own input files (no PostgreSQL, no clone):
  `MAP3D_MOVING_SITE_STOP=literal npm run spike:map3d -- … --inputs-from .cache/f6/map3d/runs/20261122 --out
  .cache/f6/map3d/runs/20261122-literal-stop`.
- (d) was not re-timed, so the (d) bars read "not measured" in `diagnostic-m1.json`.

**The stage's verdict is the measured run's**, whatever this shows.

**What it shows.** Under the literal loop, every one of the 12 measured misses is still missed, by about the same
margin:

| Bar | Measured | Diagnostic |
| --- | --- | --- |
| (a2) ENV-C, topic neighbour share | 0.268 | 0.317 |
| (a2) ENV-C, local displacement median | 0.285 | 0.347 |
| (a2) ENV-C, local displacement p95 | 1.133 | 1.498 |
| (a2) seed, topic neighbour share | 0.283 | 0.322 |
| (a2) seed, local displacement p95 | 0.890 | 1.030 |
| (a4) worst batch, median displacement | 0.0337 | 0.0436 |
| (a4) worst batch, p95 displacement | 0.110 | 0.113 |
| (a4) worst batch, topic neighbour share | 0.552 | 0.581 |
| (a4) level-1 neighbour changes, worst judged batch | 7 | 7 |
| (a4) local displacement median | 1.236 | 1.176 |
| (a4) local displacement p95 | 4.291 | 4.199 |
| (a4) end note spacing ratio | 0.190 | 0.205 |

Two bars that the measured run met are missed in the diagnostic: (a1) seed topic neighbour share 0.022 (measured
0.0196, bar ≤ 0.02) and (a2) seed local displacement median 0.269 (measured 0.236, bar ≤ 0.25).

Everything else met in the measured run is met again: (a1) on ENV-C, every (b) and (c) bar, and the end area drift.

**The literal loop does not rescue the layout.** It moves the (a2) and the median (a4) numbers the wrong way, and the
others by a few percent. The moving-site variant was not the cause: the registered design itself does not hold its
stability bars on these libraries.

Files: `diagnostic-m1.json`, `metrics-*.json`, `references.json` (copied from the measured run) and `run.log`, all in
`.cache/f6/map3d/runs/20261122-literal-stop/`. Each metrics file carries the `DIAGNOSTIC` label, and no `cost.json` was
written.


### Reported readings (no bar)

- **Level-1 movement in (a4) follows root rebalances.** This was read from the stored step layouts: the root's
  partition polygons, compared between consecutive steps.
  - Of the 66 judged batches (22 per seed), 33 changed level-1 neighbours (171 changes in total, 7 at most in one
    batch).
  - All 33 followed a re-adaptation of the root's own diagram in the same batch.
  - The root was re-adapted in 63 of the 66 judged batches.
  - On ENV-C the root holds no direct notes. It is re-adapted whenever an Area's share of the notes drifts more than
    25 % from its share of the area. Growth by batches does that almost every time, and the trigger has no minimum
    size.
- **The closure through polygon changes** (`polygonTouched`, the variant disclosed above):
  - On ENV-C it equals the registered closure: (a1) p95 0.00054-0.00086, (a2) p95 0.0125-0.0139.
  - On the seed it halves the (a1) note count (about 15,000 against 28,500) and raises (a1)'s p95 to 0.0010-0.0012.
    Both stay far under the bar.
- **The ceiling and sibling agreement** on ENV-C's full layout:
  - 10-NN overlap with the vector space: 0.362.
  - Sibling agreement: 0.503, against 0.22 for a random order.
  - Legible territories: 1,280.
- **The relief:**
  - Field CV 0.307 against a count-density CV of 0.235 on ENV-C.
  - Golden-small's level-1 contiguity is 0.753 (reported).
- **Growth and operations:** every operation of route S was applied on all three seeds. S0 held 1,875 notes, and there
  were 24 batches per seed.

### Costs (d)

From the measured run. No part broke the load rule, so the first run counts for every part.

| Part | Median | p95 | Slowest | Bar |
| --- | --- | --- | --- | --- |
| Full layout, 3k ENV-C sample (×3) | 462 ms | 486 ms | 488 ms | ≤ 1 s (median) |
| Full layout, 30k seed (×3) | 2,870 ms | 2,872 ms | 2,872 ms | ≤ 10 s (median) |
| Note insertion at 30k (×200) | 1.21 ms | 1.76 ms | 9.69 ms | ≤ 16 ms (p95) |
| New-topic insertion at 30k (×50) | 4.39 ms | 10.9 ms | 38.9 ms | ≤ 100 ms (p95) |
| Relief at 30k (×3) | 311 ms | 341 ms | 344 ms | ≤ 1 s (relief only) |
| Reported events at 30k (×30) | 2.18 ms | 4.34 ms | 14.3 ms | reported |
| ENV-C full layout (×3) | 1,577 ms | 1,663 ms | 1,672 ms | reported |
| ENV-C note insertion (×200) | 0.80 ms | 1.26 ms | 2.65 ms | reported |
| ENV-C relief (×3) | 314 ms | 314 ms | 314 ms | reported |

The input files took 1 ms to write for golden-small, 70 ms for ENV-C and 89 ms for the seed. The first result's
costs, under a broken load rule, were within 10 % of these.

### The run's identity

- **Code:** head `55cc32b4` of `worktree-agent-a4baaeaf2b8335217`.
- **When:** 2026-11-22, 20:49:42 to 20:58:34 -03 (the log prints UTC, 23:49:42 to 23:58:34). The orchestrator ran
  it.
- **Command:**
  `npm run spike:map3d -- --stage atlas --run geometry --gs-profile <scratch>/env-g --profile <scratch>/env-c
  --profile <scratch>/seed30k --reference-profile <scratch>/env-f --out .cache/f6/map3d/runs/20261122
  --other-agents 2`.
  - `<scratch>` is `.cache/f6/scratch/map3d` in T249's worktree, holding `cp -cR` clones.
- **The start count of §3 (a):**
  - golden-small 160, ENV-C 18,632, env-f 138 rank-0 placements.
  - No dataset was added.
- **Load:**
  - At each part's start the 1-minute load was 4.64-5.41, against 12 performance cores.
  - HID idle was at least 413 s throughout.
  - The operator stated 2 other agents.
  - No violation.
- **Files:** in `.cache/f6/map3d/runs/20261122/`:
  - `stage1-m1.json` (the verdict), `metrics-golden-small.json`, `metrics-env-c.json`, `metrics-seed30k.json`;
  - `cost.json`, `references.json`, `run.log`;
  - the input files, and the stored layouts (`layout-*-full.bin`, `layout-env-c-a4-{start,end}-s{1,2,3}.bin`, every
    (a4) step under `layouts/`).
- **The first result:** `.cache/f6/map3d/smoke-20261122/`.
- **The round-3 inertness re-run:** `.cache/f6/map3d/inertness-r3/`.
- **The diagnostic:** `.cache/f6/map3d/runs/20261122-literal-stop/`.

### Milestone reached

Stopped at M1 by the early stop. M2 and M3 were not started: no worktree lens, no deck.gl, no app block, no critics.

About 2.5 of the stage's 6.25 agent-days were used, inside M1's 2.75-day box. That covers the layout and U, the
instrument and the freeze, three review rounds, the measured block and this record.

### What a product version would have to solve

Drawn only from what was measured:

1. **Arrivals must not re-cut their neighbours.** A new topic changed the neighbours of 27-28 % of the topics.
2. **The rebalance must not reach level 1 on ordinary growth.** Every judged batch with level-1 changes followed a
   re-adaptation of the root, which growth triggers through the Areas' note shares.
3. **Notes already placed must stay put under reorganisation.** The worst (a4) batch moved notes 3-4 times the bar,
   and locally up to 4.3 territory radii.
4. **Repeated insertion must keep its spacing.** At the end of growth, the 5th-percentile spacing between notes was
   0.19 of a fresh layout's.
5. **What already holds should be kept:** determinism, well-formed territories, speed, and single-note stability.
