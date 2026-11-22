# sigma 4 spike: can the branch graph drop its two sigma 3 workarounds? (F6 T229, D13)

Record only. The code written to answer this lives in a throwaway worktree and is never merged; this page is the
product. Adoption is not done in F6 whatever the answer (D13): it would change `package-lock.json`, a counted path
(D24), and the branch canvas late in W3.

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
