# sigma 4 spike: can the branch graph drop its two sigma 3 workarounds? (F6 T229, D13)

Record only. The code written to answer this lives in a throwaway worktree and is never merged; this page is the
product. Adoption is not done in F6 whatever the answer (D13): it would change `package-lock.json`, a counted path
(D24), and the branch canvas late in W3.

## Verdict: go by the registered rule, with named costs (2026-11-22)

**Sigma 4.0.6 draws the branch graph the same as sigma 3.0.3, and one of the two workarounds (the shader patch) goes
away for good; the other (the disposal hack) is not needed by the one check we can run, but that check could not
show the problem on sigma 3 either.** At density 10, 100 and 1,000, dark and light, 1440 and 960 wide, every one of the
24 screenshot pairs is inside the tolerance registered below (worst case: 0.015 % of blocks flagged against 1.0 % allowed,
largest region 2 blocks against 8, no flat colour moved). The ported WebGL test is green. Nothing in F6 changes: this is
a record, and adopting sigma 4 is the owner's call after F7. Three things the owner should weigh: the port is real work
(the canvas, the programs, the disposal and the WebGL test all change, and `package-lock.json` is a counted path); the
port needed two new small workarounds of its own (a dash that stays the same length when the camera zooms, and a cut-out
that keeps a stance glyph under the dots), so the count of workarounds does not fall to zero; and sigma 4 drew the
400-note frame about twice as slowly in the software-GL test (28 to 30 ms against 13.5 ms, p95).

## Status

**Registered 2026-11-22, before any port or any run on sigma 4.** This section and everything down to "What is not
decided here" was committed alone, with the noise floor of the capture already measured, and does not change after
that commit. Results and the verdict are appended below the line "Results" by a second commit.

## The question

The branch graph (Map › Grafo, notes view) is drawn by sigma 3.0.3. Two pieces of code exist only to work around
things sigma 3 does. Sigma 4.0.6 is a rewrite (one WebGL 2 context, styles and primitives instead of program
classes). Does a port to sigma 4 let us delete at least one of the two workarounds, with the picture unchanged and the
WebGL test still green? If yes, the owner may want sigma 4 after F7; if no, sigma 3 stays and the page says why.

## The two hacks (file and lines at `bfabf9b9`)

1. **The shader text patch**, `apps/desktop/src/renderer/components/graph/programs.ts:13-26`
   (`premultipliedVertexShader`, used by `GraphNodeProgram` at 28-39, `GraphEdgeProgram` at 42-53 and the arrow
   wrappers at 68-93). Sigma 3 blends with `ONE, ONE_MINUS_SRC_ALPHA` (premultiplied alpha) but its stock programs emit
   straight RGB, so a colour with alpha below 1 came out too bright. The patch string-replaces one line of sigma's
   vertex shader (`v_color.a *= bias;`) to multiply the colour by its alpha, and throws if that line is not there once.
   It is a text edit of another library's GLSL. (The dash cut at `programs.ts:116-170`, `dashedShaderDefinition`, is
   also a shader text patch, but it adds a feature, the dashed suggestion line, instead of correcting sigma; it is
   listed and measured separately and does not count towards the go.)
2. **The disposal hack**, `apps/desktop/src/renderer/components/graph/disposal.ts:3-35`
   (`disposeConnectionGraphRenderer`, wired through `buildRenderer`, 82-90). Sigma 3's `kill()` removes its canvases and
   loses their WebGL contexts in the same task. The code replaces `loseContext` on the renderer's three WebGL layers
   (`edges`, `nodes`, `hoverNodes`) with a recorder while `kill()` runs, then calls the real ones two animation frames
   later (or after 250 ms), "to let the compositor retire its removed canvases before context loss" (its own comment).
   It reaches into `renderer.getCanvases()`, an API sigma 4 does not have.

Everything else in `RelationsCanvas.tsx` that touches sigma (the reducers, the `afterRender` label board, the edge-label
glyph layer, the camera, the events) is port work, not a hack, and is recorded as cost.

## The measure

**What is compared.** The branch graph, dark first, at density 10, 100 and 1,000 (`scripts/screens/fixtures/density.ts`),
captured with the repository's own screens tool, screen `map-relations`, `--locale pt-BR`, 1440 and 960 wide, dark and
light. At 100 and 1,000 notes the lens opens on its topic view, which the canvas draws itself in 2D and which sigma
does not draw; the notes view, which sigma draws, is reached by the same interaction T214 used
(`--interact 'notes=focus:[role=application];key:Escape;click:[data-branch-view-switch] button:nth-of-type(2);wait:900'`).
At density 10 the plain capture already is the notes view. Per theme and width that gives six PNGs per side (three
densities, plain and notes); all six are compared.

**The baseline** is taken from the unported code on sigma 3.0.3: the commit `bfabf9b9` checked out in its own
throwaway worktree (`.claude/worktrees/t229-baseline`), captures in `.cache/f6/screens/T229-baseline/map-relations/`.
**The candidate** is the port in `.claude/worktrees/t229-sigma4` (sigma 4.0.6), captures in
`.cache/f6/screens/T229/map-relations/`. The comparison is `scripts/spikes/sigma4/pixdiff.mjs` in the throwaway branch
(no dependency: PNGs are read with `node:zlib`; `pngjs` is not installed, and nothing is installed for this spike).

**The metrics** (each PNG pair; a pixel's delta is the largest of its R, G, B differences, 0 to 255):

- **Blocks.** Cut both images into 8 x 8 pixel blocks and take each block's mean colour. A block is *flagged* when its
  mean differs by more than **16** (6 %). Two numbers come out: the share of flagged blocks, and the **largest region**,
  the biggest 4-connected cluster of flagged blocks.
- **Flat colours.** A pixel is *core* when its 3 x 3 neighbourhood in the baseline is one colour (so it is at least 2 px
  from any edge, where antialiasing lives). Core pixels are grouped by exact colour; every colour with at least 30
  core pixels (the page ground, a text ink, a large dot's fill) is read at the same pixels in the candidate, and
  that colour is *moved* when its mean there differs from the baseline's by more than **6**.
- **Raw pixels** (delta above 32, as a share of the frame) is reported but is not a bar: see the calibration.

## The noise floor

Every capture was taken twice, from scratch, in the same worktree (`T229-baseline` and `T229-baseline-b`), all 12
combinations (dark and light, 1440 and 960, three densities, plain and notes: 24 PNG pairs), and diffed:

- 23 of 24 pairs are **byte-identical** (0 differing pixels).
- The 24th (light, 1440, density 10, plain) has 18 differing pixels, largest delta 2, largest block delta 0.1.
- So the floor is: **0 flagged blocks, 0 moved flat colours, largest pixel delta 2.**

The tolerance below is far above that. It is not set against the floor alone, because the floor is what one renderer does
to itself; the question is how far a different renderer may differ and still draw the same picture.

## The tolerance (registered)

For the decisive set (dark, 1440 and 960, all six PNGs of each) the candidate equals the baseline within tolerance when,
for every pair:

1. the image size is identical;
2. **at most 1.0 % of the 8 x 8 blocks are flagged** (delta above 16);
3. **the largest flagged region is at most 8 blocks** (64 x 8 px if they stand in a row);
4. **no flat colour is moved** (0 colours with mean delta above 6).

Light 1440 and light 960 are captured and reported against the same four numbers "for the record"; a failure there is
reported as a finding and is not part of the go rule.

**Why these numbers separate "the same picture with other antialiasing" from "a different picture".** Antialiasing
decides how the one-pixel fringe of an edge is shaded; it moves a little colour across an edge, never a mark. A block
mean forgives that (a fringe pixel off by half the contrast changes an 8 x 8 mean by a few units) and does not forgive a
mark that moved, vanished, grew, thinned a lot or changed colour (that changes whole blocks' means). The flat-colour
bar guards what the mean cannot: a fill that is a few per cent too dark or too light, which is exactly what a wrong
alpha does. The numbers were not guessed. Before registering them they were read on stand-ins built from the
baseline captures themselves (`scripts/spikes/sigma4/proxies.mjs`), on all three densities, notes view, dark 1440
(first number density 10, then 100, then 1,000):

| Stand-in | Blocks flagged | Largest region | Flat colours moved |
| --- | --- | --- | --- |
| A1 the same picture, every edge softened by a 1 px blur (stronger than any plausible antialiasing change) | 0 / 0 / 0 % | 0 / 0 / 0 | 0 / 0 / 0 |
| A2 the same picture, shifted by half a pixel | 0.09 / 0.41 / 0.51 % | 1 / 1 / 3 | 0 / 0 / 0 |
| B1 a different picture: everything 2 px to the right | 2.2 / 4.3 / 4.7 % | 106 / 82 / 80 | 1 / 1 / 1 |
| B2 a different picture: every mark 1 px fatter on each side (a 2 px line becomes 4) | 18 / 20 / 22 % | 436 / 269 / 334 | 0 / 0 / 0 |
| B3 a different picture: red and blue swapped (the hues) | 7.7 / 11.8 / 13.1 % | 155 / 466 / 928 | 7 / 10 / 13 |
| C1 a different picture: every colour 10 % darker (a wrong alpha) | 0.17 / 1.2 / 3.8 % | 6 / 21 / 160 | 4 / 7 / 10 |

The bars sit between the two groups: 1.0 % is twice the worst antialiasing stand-in (0.51 %) and less than half the
mildest different picture (2.2 %); 8 blocks is above the largest antialiasing region (3) and a tenth of the smallest
different one (80); and a colour moved by more than 6 is not antialiasing (the 10 % darker stand-in, which the blocks alone
miss at density 10, moves colours by 23 to 24). A raw pixel count cannot do this job: the antialiasing stand-ins already change 4 to 6 % of all pixels by
more than 32 (every line and every letter has edges), against 6.6 to 8.1 % for the 2 px shift, so it is reported and
carries no bar. The stand-ins were applied to the whole frame, text included, so they are harsher than a real
renderer change, which touches only the canvas.

## What counts as a go (D13)

**Go** = all three:

1. **At least one of the two hacks is deleted.** Hack 1 is deleted when the port contains no string surgery on sigma's
   shader sources to correct premultiplied alpha and the picture is right without it. Hack 2 is deleted when the port
   releases the renderer with a plain `kill()` (no interception of `loseContext`, no deferral) and the leak check
   (below) shows no leaked contexts. Deleting a hack while a function with the same job moves elsewhere does not count.
2. **The captures equal the baseline within the tolerance above** (decisive set).
3. **`npm run test:graph-webgl` is green in the spike worktree.** The test today (`scripts/verify-graph-webgl.mjs`)
   is built on sigma 3's program classes (`NodeCircleProgram`, `EdgeRectangleProgram`, `new Program(gl, picking, null)`),
   which sigma 4 does not have, so it cannot run unchanged. It is ported to read the same things off a sigma 4 render:
   the alpha fade of a node and an edge at 0, 0.25, 0.5 and 1, an opaque highlight colour unchanged, the dash and gap
   pattern of a dashed line against a solid one, the picking id, and the 400-note 2,000-relation frame-time scene
   (reported, not a gate). Each assertion that is dropped is named with the reason; a test that is deleted instead of
   ported is not green.

A **no-go** is anything else. Either way the page records what each attempt did: whether it compiled, whether it
rendered, whether it leaked. A leak is checked by mounting and unmounting the renderer repeatedly (at least 40 cycles,
more than Chromium's cap of 16 live WebGL contexts per page) and reading how many contexts are still alive (a lost
context is not alive) and whether the page logged "Too many active WebGL contexts".

## What is recorded but does not decide

Frame time of the 400-note scene on both versions; the cost of a real adoption (files touched, the lockfile, API
differences read from the installed `.d.ts` files); hover, selection and keyboard behaviour as far as the port reaches;
what stays unknown. A person who did not read the code should be able to read the verdict without any of it.

## What is not decided here

Whether to adopt sigma 4. That is the owner's call after F7, with this page in hand.

## Results

Everything below was written after the registration commit above and after the runs; none of it changes a number
registered above.

### What was done

- **The baseline** (sigma 3.0.3, the unported commit `bfabf9b9`, `.claude/worktrees/t229-baseline`) was captured twice
  before the registration; the noise floor above is those two runs.
- **The port** is in `.claude/worktrees/t229-sigma4` (branch `worktree-t229-sigma4`, commits `83dd6c4e` and `897ada29`
  over the install commit `8d253a47`). It is the smallest port that renders the same graph: the reducers, the
  LabelBoard, the arrowheads, the event handlers and the camera code of `RelationsCanvas.tsx` stay as they are; what
  changed is how the renderer is built (sigma 4 takes `primitives`, `styles` and `settings` instead of program classes
  and a flat options object), where the stance glyphs and the labels are drawn, and the programs and disposal files.
  Net change in the source files that touch sigma: `RelationsCanvas.tsx` +115 / -71, `programs.ts` 212 to 74 lines,
  `disposal.ts` 139 to 96 lines, `programs.test.ts` (129 lines) deleted, `scripts/verify-graph-webgl.mjs` +259 / -119.
  `tsc -b` is clean on the port.
- **The captures** of the port, once more from scratch a second time (the port's own noise floor), are in
  `.cache/f6/screens/T229/map-relations/` and `T229-b/`; the diff images are in `T229-diff/` (amber: a pixel that
  differs by up to 32, red: by more than 32).

### The two hacks

**Hack 1, the shader text patch: deleted.** The port has no string surgery on any shader. Sigma 4 emits premultiplied
colour itself (its programs are generated, and it blends with `ONE, ONE_MINUS_SRC_ALPHA`). Checked in the ported WebGL
test by drawing a node and an edge at alpha 0.1, 0, 0.25, 0.5 and 1 and reading the drawing buffer: the colour channel
holds 148 x alpha and the alpha channel 255 x alpha, with nothing patched. The sigma 3 test asserted that the stock
program got this wrong and the patch got it right; there is no "wrong" left to assert. One small difference: an opaque
colour (252, 165, 165, 255) comes back as (251, 164, 164, 254), one level under on every channel, where sigma 3 gave it
back exactly. The ported test allows one level and reports it; the screenshots show the same one-level drift in flat
colours (worst "flat colour" delta 1.0, against the bar of 6). The dashed line, which sigma 3 cut with a second text
patch (`dashedShaderDefinition`), is sigma 4's own `layerDashed` layer here; a solid line is the same layer with a
dash longer than any screen, so one edge program draws both. That replacement needed a correction (see "What the port
had to add").

**Hack 2, the disposal hack: deleted by the registered rule, but the evidence is weak.** The port releases the renderer
with a plain `kill()`. Sigma 4 has one WebGL context instead of three and `kill()` removes its layers and loses the
context in the same task, exactly as sigma 3 did; the two-frame deferral can be written for sigma 4 (it was, to compare),
and the old unit test of the deferral (3 of the 14 cases in `disposal.test.ts`) fails because there is nothing left to
defer. How a leak was checked: `scripts/spikes/sigma4/cycles.mjs` mounts and unmounts a 30-note scene 48 times (three
times Chromium's cap of 16 live contexts) and reads, with a wrapper on `HTMLCanvasElement.getContext`, how many of the
contexts created are still not lost, the peak alive after any cycle, the canvases left in the document and the
console warnings. The ported WebGL test runs the same loop on the real branch scene.

| Renderer and disposal | Contexts made | Alive at the end | Peak alive | Canvases left | Console warnings |
| --- | --- | --- | --- | --- | --- |
| sigma 4, plain `kill()` | 48 | 0 | 0 | 0 | none |
| sigma 4, deferred loss (the hack, rewritten) | 48 | 0 | 1 | 0 | none |
| sigma 3, plain `kill()` | 144 | 0 | 0 | 0 | none |
| sigma 3, deferred loss (the hack as shipped) | 144 | 0 | 3 | 0 | none |

So plain `kill()` leaks nothing on sigma 4, and by the registered rule hack 2 is deleted. The honest reading is weaker:
**the same loop also shows no leak and no warning for sigma 3 with its plain `kill()`**, so this check cannot see the
problem the hack was written for (its own comment says the compositor needs to retire the removed canvases before the
context is lost, which is a flash or a crash on screen, not a leak count). Nothing here proves the hack is unneeded on
sigma 4; it shows only that the one test we have does not need it. Whether a person sees anything is unknown (see
"What stays unknown").

### `npm run test:graph-webgl` in the spike worktree: green

Ported, not deleted (`scripts/verify-graph-webgl.mjs`). What the sigma 3 test asserted and what became of it:

| Sigma 3 assertion | In the port |
| --- | --- |
| a node and an edge at alpha 0.1: the stock program is too bright, the patched one is right | ported: only "right" is asserted (nothing is patched) |
| fade at alpha 0, 0.25, 0.5, 1: channel 148 x alpha, alpha 255 x alpha | ported, node and edge, unchanged tolerance |
| an opaque highlight colour comes back exactly | ported with one level of slack (251, 164, 164, 254): a difference, reported |
| the picking id (0, 0, 12, 255) of a node drawn into the picking framebuffer | dropped: sigma 4 keeps that encoding private. Replaced by: a pointer moved over a node enters it (`enterNode`) |
| dash and gap along a horizontal dashed edge, solid edge as the reference | ported as run lengths (a dash of 5 to 9 px, a gap of 3 to 7, about 7 and 5) |
| the arrow head and arrow shaft programs, solid and dashed | dropped: the branch canvas draws its arrowheads in 2D, and sigma 4 has no such programs |
| (new) the dash keeps its length at 3 frame sizes, 3 paddings and 3 zooms | added, after the first port showed it did not (below) |
| (new) 48 mount and unmount cycles: no context left, no stray canvas, no "too many contexts" warning | added |

Results of the final run: node and edge colour, dashes and picking pass; units measured at camera ratio 1 on a 1x
display: a node of size 16 is 30 CSS px across, an edge of size 4 is 2 px thick; the dash period is 12 px at every size,
padding and zoom after the correction; 48 cycles leave nothing. The frame-time scene (400 notes, 2,000 relations, 120
frames, reported and not a gate): **sigma 4 p95 29.6 ms and 27.9 ms (mean 28.5 and 26.6) in two runs, sigma 3 p95 13.5 ms
(mean 12.8)**, in the software GL the offscreen Electron uses here. Both are inside the "about 33 ms or less" the test
quotes; sigma 4 takes about twice as long.

### The captures

Decisive set, **dark, 1440 and 960, six PNGs each** (density 10 plain, which is the notes view, density 10 notes view,
100 plain, 100 notes view, 1,000 plain, 1,000 notes view), against the baseline. The plain 100 and 1,000 pictures are
the topic view, which the canvas draws itself in 2D: they are byte-identical to the baseline (0 differing pixels), as
they should be. The numbers for the notes views and density 10 (blocks flagged is the share of 8 x 8 blocks; the bars
are 1.0 %, 8 blocks, 0 colours moved):

| Capture | Raw pixels over 32 | Blocks flagged | Largest region | Flat colours moved | Verdict |
| --- | --- | --- | --- | --- | --- |
| dark 1440 density 10 (plain, and its notes view) | 0.001 % | 0 % | 0 | 0 (worst 1.0) | pass |
| dark 1440 density 100, notes view | 0.007 % | 0.015 % | 2 | 0 (worst 0.9) | pass |
| dark 1440 density 1,000, notes view | 0.008 % | 0.010 % | 1 | 0 (worst 0.6) | pass |
| dark 960 density 10 | 0.001 % | 0 % | 0 | 0 (worst 0.9) | pass |
| dark 960 density 100, notes view | 0.006 % | 0.015 % | 2 | 0 (worst 0.7) | pass |
| dark 960 density 1,000, notes view | 0.001 % | 0 % | 0 | 0 (worst 0.3) | pass |

For the record, light 1440 and light 960: all 12 pairs pass as well (worst: 0.015 % of blocks, largest region 2, worst
flat colour 0.9). The noise floors: the baseline against itself, 0 flagged blocks, 0 moved colours, largest pixel delta
2; the port against itself (two runs from scratch), the same, except one light 960 pair with 0.010 % raw pixels over 32
(block delta 3.8). The tool's own `--determinism` check (two renders in one process) fails at density 10 for **both**
versions: 2,792 pixels differ by one level on the baseline, 3,415 on the port, so that check was not usable as a gate
here and is not what the registration relies on.

What the eye sees, looking at the PNGs and the diff images: the two pictures are the same picture. Dots have the same
size, hue and place; the lines have the same weight; the dashes of a suggestion have the same pitch (after the
correction below); the stance glyphs sit on the same midpoints; the labels, the topic names and the legend are where
they were. The differences are a one-pixel fringe on every dot and line (the amber in the diff images, a different
antialiasing: sigma 4's edges are slightly softer or sharper by up to 32 levels, up to about 117 on a few pixels),
a label here and there shifted by a fraction of a pixel (the label canvas is now sigma 4's frame, and a letter's
raster changes), and every flat colour one level off.

Beyond the registered set, six more captures of dark 1440 were taken in emphasised states (`emph`: the first note
chosen by keyboard, its lines in their hue with arrowheads and glyphs; `sugg`: a suggested relation chosen from the
table), each at the three densities, to see the lines that are drawn only on emphasis. These are not part of the go rule,
and one does not meet its numbers: **density 100, `emph`: a region of 9 blocks against the bar of 8** (0.17 % of blocks).
It is a place where about ten near-parallel lines of different hues run over each other: sigma 3 and sigma 4 stack
equal-priority lines in another order, so a different hue shows on top. The other five pass (worst region 6 blocks).

### What the port had to add (two new workarounds)

1. **The dash has to be compensated for the zoom.** Sigma 3's patch measured the dash in screen pixels. Sigma 4's
   `layerDashed` measures it in world units, so a dash of 7 came out 3.5 px long in the test and changed with the
   camera ratio (period 8.5 px at ratio 0.5, 6 at 1, 4.5 at 2, whatever the frame size). The port asks for
   `dash * 2 * sqrt(ratio)`, as the canvas already did for the thickness of a line (`zoomCompensatedEdgeSize`); the
   ported test pins a 12 px period at 3 sizes x 3 paddings x 3 zooms. The 2 is measured on a 1x display; the screens
   tool and the test run at 1x.
2. **The stance glyphs need a cut-out.** Sigma 3 drew edge labels on a layer between the lines and the dots, so a dot
   hid the glyph under it. Sigma 4 has one WebGL layer, no per-edge label canvas and no hook between lines and dots; the
   glyph canvas is drawn on top, so glyphs showed over the dots (a 27-block region in the first emphasised capture).
   The port draws the glyphs and then erases the dots' discs from the glyph layer (`destination-out`), which brings
   the picture back to the baseline. A real adoption would rather keep this than go looking for a way into sigma's
   layers, or decide that a glyph over a dot is acceptable.

### API differences the port met (from the installed `.d.ts` files, sigma 3.0.3 against 4.0.6)

There is no changelog and no migration note in the 4.0.6 package (its README is the usage page), so these are read
from the type declarations in `node_modules/sigma/dist/declarations/src/`:

- `sigma.d.ts`: the constructor takes `{ primitives, styles, settings, nodeReducer, edgeReducer, customNodeState,
  ... }`; sigma 3's flat options are gone (`nodeProgramClasses`, `edgeProgramClasses`, `nodeHoverProgramClasses`,
  `defaultDrawNodeHover`, `defaultDrawEdgeLabel`, `zIndex`, and the label font settings). `getCanvases()` is gone
  (`getStageCanvas()`, `getMouseLayer()`, `getWebGLContext()`, `createLayer`, `createCanvas`, `killLayer` instead). Hover
  and selection became state (`getNodeState`, `setNodeState`, `isHovered`), not something to read back by hand.
- `settings.d.ts`: `renderEdgeLabels`, `labelRenderedSizeThreshold`, `stagePadding`, `minEdgeThickness`,
  `itemSizesReference`, `enableEdgeEvents`, camera limits keep their names but live in `settings`.
- `types.d.ts`: display data has `visibility: "visible" | "hidden"`, no `hidden`; an edge's `head` and `tail` are the
  names of extremities, so the model's boolean `head` clashed and rides as `arrow` in the port; `type` is gone (paths
  and layers replace the edge programs).
- `core/camera.d.ts`: `animatedZoom`, `animatedUnzoom`, `animatedReset` became `zoomIn`, `zoomOut`, `reset`.
- `rendering/index.d.ts`: no `NodeCircleProgram`, `EdgeRectangleProgram` or `createEdge*Program` factories; there are
  `sdfCircle`, `pathLine`, `layerPlain`, `layerDashed`, `extremityArrow` and the like, declared in `primitives`.
- Input: the mouse captor listens for pointer events (`core/captors/mouse.d.ts` and the package source), not mouse
  events, and a hit is read from the picking buffer asynchronously (a GPU fence polled each frame), so `enterNode` fires
  a frame or more after the pointer moved, not inside the event as in sigma 3. A test or a script that fakes the pointer
  has to dispatch pointer events on sigma's own mouse layer.
- WebGL: sigma 4 needs WebGL 2 (sigma 3 fell back to WebGL 1); one context instead of three.

### What a real adoption would cost

- Files: `apps/desktop/package.json` and `package-lock.json` (both counted paths, D24; the install alone is 5 lines
  each), `STACK.md` (lines 60 and 137 to 139 name sigma 3.0.3), `components/graph/programs.ts`, `disposal.ts`,
  `RelationsCanvas.tsx`, `scripts/verify-graph-webgl.mjs`, and the unit tests that pin what goes (`programs.test.ts`
  whole, 3 cases of `disposal.test.ts`). The port is about 300 changed source lines and a rewritten test. Sigma 4's
  own package is 3.8 MB on disk against 1.2 MB, and the unminified screens bundle went from 5.0 to 5.6 MB.
- Risks seen: the two new workarounds above; the frame time doubled in software GL (unknown on a real GPU); hover now
  resolves a frame late; edge stacking order differs; opaque colours are one level off.
- The lockfile is the reason adoption cannot happen in F6: a counted change after the informational runs needs the
  flag-on request snapshots (D18), and the branch canvas would change late in W3.

### What stays unknown

- **A display with 2 device pixels per CSS pixel.** The dash correction (the factor 2) and the line thickness were
  measured at 1x only; the screens tool and the WebGL test run at 1x, and the owner's Mac is a Retina display.
- **The disposal hack's real reason.** If it is a flash or a crash when a canvas is removed with its context still
  live, only a person looking at a real window (or a compositor-level capture) can say whether sigma 4's plain `kill()`
  shows it. Nothing automatic here could reproduce it on sigma 3 either.
- **Interactions not run.** Hover through the asynchronous picking, wheel zoom around the pointer, double click, keyboard
  cursor, drag, the resize observer, context loss and restore, the `unavailable()` fallback when WebGL is missing: the
  port compiles with all of them in place, a pointer entering a node was tested, and nothing else was exercised (no
  journeys, by the card's limits).
- **Frame time on a real GPU,** and with the 2D label layer and the 400-note scene inside the real app.
- **Memory and long-session behaviour** (no soak).
