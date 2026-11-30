# F6 visualizations: the final design

**In the repository.** T179 (F6 wave 0) moved this record here from `.cache/f6/design/final/design.md` as it stood
after round 4 (2026-11-14). The text from "Design lead's record" to the end of §9 is that file, unchanged. The F6 spec
and `docs/f6-decisions.md` cite its decisions as D-V1..D-V12 and its sections as "design §n". Gate V0 follows §9, and
the annexes follow the gate.

**Where the files are.**
- The five round-4 mockups: [mock-relations.html](f6-mockups/mock-relations.html),
  [mock-shape.html](f6-mockups/mock-shape.html), [mock-branch.html](f6-mockups/mock-branch.html),
  [mock-atlas.html](f6-mockups/mock-atlas.html) and [mock-diff.html](f6-mockups/mock-diff.html). Each has two renders
  beside it, `mock-<name>.dark.png` and `mock-<name>.light.png`. These are round 4's renders, the ones the two critics
  scored (Annexes E and F).
- The generators are `f6-mockups/gen-*.mjs`. `node docs/design/f6-mockups/gen-mocks.mjs` rebuilds the five HTML files
  in that folder and exits 1 on a defect. `node docs/design/f6-mockups/gen-colours.mjs` prints the ratios and colour
  distances of §3. `gen-lib.mjs` reads the two bundled fonts from the repository's `node_modules`.
- The body and the annexes give bare file names as they were written in `.cache/f6/design/final/`. There, "this
  folder" means `.cache/f6/design/final/`, and `design.md` is this record. A `mock-*.html`, a `gen-*.mjs` or a file in
  `png/` is now in `f6-mockups/`. `decisions-for-orchestrator.md`, `round2-notes.md`,
  `round3-notes.md`, `round4-notes.md`, `critic-round4-dataviz.md` and `critic-round4-product.md` are Annexes A to F.
  Some files stay in `.cache/f6/design/final/`, which is not tracked: the three judges, the critic reports of rounds 2
  and 3 and the earlier renders (`png-round1/` to `png-round3/`). `render.sh` is `.cache/f6/design/render/render.sh`
  and "the map" is `.cache/f6/maps/visualizations.md`. Neither is tracked.

**Precedence.** `RULES.md` and `rules/` always win. Where `docs/f6-decisions.md` or a card of the F6 spec states a
visual rule differently, that text binds. Spec D7's direction words are one such case (Annex A). T216's rules for Ramo
at 40 topics are another (Annex G). This record wins over the mockups.

**Change log, 2026-11-21 (T200).** The function-word list that a cut never ends on is no longer the generator's `FN`
(`f6-mockups/gen-relations.mjs:163`, 24 Portuguese words). The LabelBoard's five lists supersede it, one per interface
language (pt, en, es, fr, it, in `apps/desktop/src/renderer/components/viz/label-board.ts`). The same lists also keep
a wrapped line from ending on a function word when the widths allow another break. Where this record or Annex C says
"function word", read those lists.

Design lead's record for the F6 visualization track. It extends the binding F5 record (`docs/design/f5-workspace.md`):
its type families, spacing, surfaces, tone, glossary and layouts stay. Inputs: candidates A (Cartographer),
B (Observatory), C (Editorial), the three judges in this folder, `.cache/f6/maps/visualizations.md` (the map).
"Verified" marks a fact read in code at HEAD `c07c402f`; "inferred" marks my reasoning. Every ratio and colour
distance below is recomputed by `gen-colours.mjs`; every mockup is generated and checked by `gen-mocks.mjs`
(zero label-label, label-mark and label-line overlaps, nothing outside its frame or container, no cut name).

Round 2 (after the orchestrator's render review) redrew the Relations dial and the Atlas and fixed the Árvore rolls;
`round2-notes.md` lists the changes and the measured sizes.

Round 3 (two critics, five criteria each) redrew the dial's marks, bands and centre card, redesigned the Árvore as
cells coloured by the week's share of new notes, rewrote the Ramo's kind words as phrases about "esta nota", gave the
Inbox diff a drawn key and quieter context ribbons, and turned the Atlas's new notes into filled cells. Every rule
changed in round 3 says "round 3"; `round3-notes.md` lists each change, each critic item with its disposition, my
scores and the statements of `spec-final.md` and `f6-decisions.md` that these changes make false.

Round 4 (the same two critics on the round-3 PNGs) worked only on what was still under 4 and on the MUST FIX items.
The Árvore: every drawn part takes the fill step of its own share and prints its own "+N", so growth sums close on the
drawing; a parent whose children would all fall into one roll becomes one row that names them; rolls have one form;
the dark "under 15 %" step became a teal-tinted grey so that the loud boundary is the one into "15 % or more"; one
serif size per frame; "tópico" never counts areas or subtopics. The dial's leaders at 13-40 neighbours got their own
alias (≥2:1 on every band), its copy counts suggestions apart from decided connections. Polish: the Ramo's arcs fan
out and its phrases keep the accent off "esta nota"; the diff's "novo" tag and key; the Atlas's Música callout. Every
rule changed in round 4 says "round 4"; `round4-notes.md` lists the dispositions, scores and spec statements.

Mockups (1440×900 frames, dark by default, light under `data-theme="light"`, one self-contained file each):
`mock-relations.html` (11 neighbours, 40 neighbours, the context panel), `mock-shape.html` (30 and 300 topics),
`mock-branch.html`, `mock-atlas.html`, `mock-diff.html`. Generators: `gen-*.mjs` (Node, under a second each).

## 1. The idea

**One quiet instrument, read like a page.** Every chart is a figure on the F5 sheet: a tracked-caps kicker, a serif
headline that states the finding in one sentence, the chart, one "Como ler" line, "Ver como lista/tabela", and the
400 px inspector that holds the readout and the same numbers as a list. Words sit on the marks, so nothing needs a
legend lookup; the one-line "Como ler" draws what a word cannot carry (the dial's bands, the Árvore's steps). Hue is
scarce and means one thing per mark: the six relation kinds on lines, glyphs and words; only on Grafo's branch scope do
the note dots keep their topic colour, for now (owner, Q4, 2026-11-14; D-V2). The accent means "you": selection, "você
está aqui", the path to the root. One cyan ramp means "more" (the share of an Árvore cell that is new, growth, moved
notes, new cells on the Atlas). Everything else is ink ranks on neutral surfaces: no topic colours outside the branch
scope's dots and legend, no land tints outside the Atlas, no runtime opacity. Every layout is a pure function of the data, so the same library draws the same picture byte for byte, and
labels are placed first and drive the geometry rather than being fitted afterwards.

## 2. Decisions

**D-V1 Direction.** C's figure grammar on every view (kicker, finding headline, "Como ler", list twin) with A's
rules (deterministic layouts, ink ranks instead of opacity, honest copy, the Gosper Atlas) and B's instrument parts
(ruler, "7 de 6" meter, Δ with a zero tick, fixed readout). *Reason:* the three judges agree on these parts; no
candidate passes alone (A clips text and has muddy lands, B fails 3:1 on its own fills, C has ribbons under 3:1).
*Rejected:* any one candidate as drawn.

**D-V2 Hue = relation kind on lines, kind glyphs and kind words; topic hue only on Grafo's branch-scope note dots and
legend.** The six `--stance-*` tokens are re-pointed (§3.2) and are the only categorical hues on lines, kind glyphs and
kind words on every chart; on Grafo's branch scope, note dots and legend swatches also carry the topic hue (owner note
below). Topics are always named; `--graph-topic-1..6` leave every other canvas. *Reason:* 12 topic pastels fail CVD (deutan ΔE 1.1, map §4.3, verified by the map); topic and stance shared one
hue space (ΔE 3.2). *Rejected:* 8 + "outros" topic palette (V-D4): still collides with stance hues and still needs
names. **Owner, 2026-11-14 (Q4): "Por enquanto colorir ainda".** Topics stay coloured on Grafo's branch scope, for now:
its note dots and legend swatches keep `--graph-topic-1..6` and their contrast rule; everywhere else this decision
holds. The two systems never share a mark: topic hue fills note dots and legend swatches only; relation hue colours
lines (on emphasis), kind glyphs and words only, never a dot; topic names are ink. Because of Q3's condition, the
branch scope is accepted only when two independent critics, dark first, score ≥4 on "beautiful" and "colour and
composition" for both systems on one canvas and name the system of sampled marks (spec D6: bound at T214's V1 and
T233's V2; T197's read on F5's branch drawing is informational).

**D-V3 No runtime opacity.** Receding marks step down the ink ranks (`--text-secondary` → `--text-tertiary` →
`--border-strong` → `--thread`); suggestions are dashed or hollow. *Reason:* today's 0.4 / 0.16 alphas give 1.07-2.77:1
(map §4.2; constants verified in `branch-sigma.ts:28-33` and `ego-graph-sigma.ts:17,21`). *Rejected:* raising the
alphas (still unpredictable over fills).

**D-V4 One sequential ramp, one diverging pair.** `--viz-seq-1..5` (cyan, ends in the accent) for growth and moved
notes; loss = `--viz-loss-1/2` (orange) against gain = the ramp. *Reason:* steps ≥1.26:1 apart, the moved ribbon
3.05-3.50:1. *Rejected:* the `--object-topic` icicle tint (`MapChart.tsx:38-42`, verified: olive-brown, depth
invisible at 1.05-1.23:1). *Round 3:* the Árvore cell steps `--viz-cell-1/2` (§3.3) are the ramp's hue held inside
the window where `--text-primary` stays ≥7:1; four steps cannot keep neighbouring steps CIEDE2000 ≥5 apart there
(measured 3.0-4.2 under CVD), so the cells use a neutral and two steps. *Round 4:* the dark middle step is a
teal-tinted grey (`--viz-cell-1` #193233), so the step into `--viz-cell-2` is the loud one (contrast 1.59 against
1.12 for none → under 15 %); light keeps its values.

**D-V5 One graph lens, two scopes.** Map › Grafo keeps its name; its scope picker gains "Centro: uma nota" (the new
deterministic dial, default when the Map is opened from a note) beside "Ramo: …" (today's branch graph on sigma,
restyled). The context panel and the Note page draw the same dial small. *Reason:* the intuitive judge forbids a
fifth lens; the access judge wants the dial in the Map; one picker serves both. *Rejected:* a "Vizinhança" lens; a
force layout for the ego graph (labels need known geometry; no settle wait).

**D-V6 Confidence as three words on three rings (round 3).** alta / média / baixa set the ring a mark sits on, and it
sits exactly on it (crowding moves a mark along its ring, never across); two quiet bands fill alta and média, the ring
words sit at 12 o'clock and name the axis ("confiança baixa" on the outer ring at ≤12 neighbours, "confiança" above the
disc at density). A suggestion is hollow, with a dashed spoke at ≤12; "confiança alta (88%)" appears only in the
inspector, cards and the Inbox (F5 §7.4). *Reason:* the record's glossary; no decimals on canvas; the round-2 dot that
stepped 8 px off its ring for room lied about its band. *Cost:* `objects.neighborhood` edges carry `band`
(apply|suggest) only and nodes no topic path (verified, `object-neighborhood.ts:10-30,45-95`; `knowledge.ts:199`): widen
both (+0.75 d).

**D-V7 Árvore stays an icicle; its fill is the week's share of new notes (round 3; parts and rolls round 4).** A
drawn part (row, roll or direct-notes box) is `--viz-cell-0` when nothing in it arrived in 7 days, `--viz-cell-1`
under 15 %, `--viz-cell-2` at 15 % or more, always from its own notes (a roll from its members, direct notes from
themselves); every part prints its own "+N" at its right end, so the parts of a row sum to the row's "+N"; small
siblings share one roll that names them in size order ("Ajustes exponenciais e de potência 12 · Replicações de
Ebbinghaus 11 · notas diretas 9", then "e mais N"), with "+N no grupo"; a parent whose children would all fall into
one roll is one row that names them after its own name ("Fermentação · 230 notas · 4 tópicos" and the list); outlines
only where they mean something (dashed: notes filed directly on the topic; 2 px accent: selected; a 3 px accent bar
and the "aqui" pill: where you were); no hatching; over ~300 topics the Map opens at an area (hoist). *Reason:* round
2's neutral cells with growth bars read as a grid of equal boxes (both critics: not a picture anyone wants to look
at); the fill shows where the week went at a glance, and every name keeps ≥7:1 on every step (§3.3). *Revises:* round
1's rejection of growth-as-fill, whose objection (contrast under labels) the 7:1 steps answer; round 4: round 3 drew
a roll that held a whole parent as "nothing new" (the roll's fill came from nowhere), which both critics caught.
*Rejected:* bars plus fill (two encodings of one fact); four steps (too close, D-V4); a "mais N:" head on rolls (two
forms; the list and "e mais N" say it).

**D-V8 Ramo is a third Map lens: one-sided tidy tree.** Root left, columns Tópicos · Subtópicos · Notas with headers,
elbow links (no knot at a parent), the selected note's path to the root in accent, its connections as arcs in the
right margin; round 3: each related row ends in a kind phrase about the selected note ("apoia esta nota", "esta nota
depende de 2") in a right-aligned column beside the arc gutter, and the selected row is tagged "esta nota"; round 4:
the accent stays on that tag only ("esta nota" in the phrases is `--text-secondary`), "sugerida" always stands above
the phrase, and each side's arcs fan out by distance. *Reason:* map §3.1 and all judges. *Rejected:* a radial or
two-sided mind map (empty quadrants, root under the fan).

**D-V9 Atlas is a gated card.** The F5 spike no-go and D21 stand. A Gosper-curve layout (deterministic, contiguous by
construction) may be prototyped and must pass the pre-registered gate of §5.4 before any build. *Reason:* the access
judge's §8. *Rejected:* stored UMAP (B) and stored layouts without a method (C).

**D-V10 Inbox diff becomes an alluvial on one scale.** Moved notes are `--viz-seq-3` ribbons with a 1 px sheet-colour
edge drawn over the context ribbons (round 3: `--viz-flow-stay`, quieter than `--thread`); a renamed topic's ribbon
keeps the stay fill with dashed seq-3 edges (round 3); "sai" is a 4 px hatch with a dashed outline; "novo" is a full
block (`--surface-selected`, 1.5 px accent outline, the word **novo** in `--text-secondary` beside its name, round 4);
every right label explains itself and carries a signed Δ with a bar from a zero tick; a drawn key names every form
(round 3; round 4: the "ficam" swatch has a 1 px `--thread` outline, the hatch is drawn in `--text-tertiary`).
*Cost:* change-sets expose `itemsIn/itemsOut` only (verified, `change-sets.ts:296-310`): add `flows` (+0.75 d).
*Rejected:* keeping IcicleDiff (moves are invisible in it); B's middle stub column.

**D-V11 Labels are placed, never hoped for.** One placement module measures text with the bundled font metrics, places
by priority, and refuses any overlap with a label, a mark or a line it does not own. A name is wrapped before it is cut,
in balanced lines (round 3: the greedy line count at the narrowest width, so no line ends on one word): three lines at
most on the dial at ≤12, one or two at density, two in cells; a cut is at a word boundary with "…", never after a
function word, the full name in the readout, the list and the accessible name. Numbers are never cut. *Rejected:*
sigma's grid culling for the dial (`labelDensity 0.7`).

**D-V12 Glossary (round 3; round 4 where marked).** Lenses: Árvore, Ramo, Grafo, Atlas (prévia, gated). Depth: an área
holds tópicos, a tópico holds subtópicos; "tópico" never counts areas or subtopics (round 4: the 300 view's stats read
"38 tópicos · 254 subtópicos", the 30 view's footer "Todas as 30 linhas da árvore", its table head "Área, tópico ou
subtópico"). Kind words, one template with a plural rule: "apoia / apoiam esta nota", "estende / estendem esta
nota", "é exemplo / são exemplos desta nota", "esta nota depende de", "relacionada / relacionadas", "contradiz /
contradizem esta nota"; a header reads "apoiam esta nota · 4" when every edge in its sector points the same way, else
the kind noun and count ("apoio · 4"), each label then saying its own direction (the spec's D7 adds per-edge direction);
round 4: dependsOn carries its count inside the phrase, "esta nota depende de 5", never "depende de · 5". Suggestions
are counted apart from decided connections in every sentence ("Apoiada por 3 notas …; 3 sugestões aguardam decisão: 1
apoio, 1 exemplo, 1 contradição"; "11 conexões, 3 delas sugeridas"). A shared row of small topics is a list in size
order with "e mais N" (round 4: no "mais N:" head); its growth reads "+N no grupo".
Short forms from the same table: Ramo phrases ("contradiz esta nota", "esta nota depende de 2" on a collapsed topic,
"esta nota depende desta" on a note) and the note page's chips ("4 apoiam", "1 é exemplo", "depende de 2"). No
"Relações" tab, no "Vizinhança", no engineer copy ("blocos com menos de 18 px", round 4: "no leitor de tela").

## 3. Colour system

Ratios are WCAG 2.x against `--surface-raised` (the chart ground), then the worst of raised, soft, hover and
selected. Bars: names and titles ≥7:1 (AAA) on raised; coloured words and meta ≥4.5:1 on their worst ground; data
marks ≥3:1; decorative fills carry nothing alone. Mock aliases in brackets.

### 3.1 Base tokens (F5, unchanged; verified in `tokens.css`)

| Token [alias] | Role in charts | Dark | Ratio | Light | Ratio |
| --- | --- | --- | --- | --- | --- |
| `--surface-raised` | chart ground | #171e28 | 1.00 | #ffffff | 1.00 |
| `--surface-soft` [soft] | meter tracks, dial média band, coast halo; light: cell-0 | #202b39 | 1.17 | #eef2f6 | 1.12 |
| `--surface-hover` [hover] | hover; dark: dial alta band, stay ribbon | #283548 | 1.35 | #e8edf3 | 1.18 |
| `--surface-selected` | selection, "novo" block | #19333d | 1.26 | #e1f1f4 | 1.16 |
| `--border-subtle` [rule] | rules, outer waterline; light: dial alta band | #2a3544 | 1.35 | #e3e8ee | 1.23 |
| `--thread` | dial ring lines, leaders, inner waterline; light: stay ribbon | #34425a | 1.65 | #cfd7e1 | 1.45 |
| `--border-strong` [line] | spokes, bars, links | #7a899f | 4.71 / 3.49 | #78859a | 3.74 / 3.17 |
| `--text-primary` [ink-1] | names, numbers | #e4eaf2 | 13.85 / 10.25 | #263140 | 13.16 / 11.18 |
| `--text-secondary` [ink-2] | secondary names, borders | #b6c3d3 | 9.37 / 6.93 | #4a5668 | 7.44 / 6.32 |
| `--text-tertiary` [ink-3] | meta, column heads | #9daabd | 7.12 / 5.27 | #5a6577 | 5.89 / 5.01 |
| `--accent` | you, selection, path, focus | #65d6e8 | 9.85 / 7.29 | #07707f | 5.78 / 4.91 |
| `--text-on-solid` | text on accent / warning | #0e2530 | 9.30 / 8.14 | #ffffff | 5.78 / 6.80 |

`--text-tertiary` stays off chart names (light 5.89 < 7): it is for meta lines, ring words and column heads only.

### 3.2 Relation kinds (re-pointed `--stance-*`; old F5 values verified at `tokens.css:61-66,194-199`)

| Kind | Glyph | Dark old → new | Ratio / worst | Light old → new | Ratio / worst |
| --- | --- | --- | --- | --- | --- |
| supports | ⊕ circle-plus | #5fd08f → #4fd0a0 | 8.67 / 6.42 | #1a7345 → #117950 | 5.42 / 4.60 |
| contradicts | ⇄ facing arrows | #f58b84 → #ff8c72 | 7.38 / 5.46 | #b3261e → #9a1f29 | 8.07 / 6.86 |
| extends | ⊢→ branch arrow | #7db4ee → #6aa3f5 | 6.52 / 4.83 | #2a5f9e → #2b5ac3 | 6.26 / 5.32 |
| dependsOn | ⊂⊃ linked pills | #f0a35a → #ebcd68 | 10.75 / 7.95 | #9a4a00 → #945e02 | 5.44 / 4.62 |
| exampleOf | ▣ framed dot | #b9a3f0 → #f4b9ee | 10.39 / 7.69 | #7048b8 → #6a3378 (round 3) | 8.91 / 7.57 |
| related | ⟋ two dots | #9daabd (same) | 7.12 / 5.27 | #5a6577 (same) | 5.89 / 5.01 |

**Option B (the owner's final choice, 2026-11-28).** Built as a trial on the branch `t233-palette-b` beside option C
(his first choice, 2026-11-27, "Prefiro a C") and merged after he compared the two on live captures ("Visualmente,
gostei mais da B mesmo, inclusive com os meus ajustes"; D88). It replaces option C's kind and topic values. "A topic is an AREA,
a relation is a LINE": the relation kinds above are their values before option C, unchanged; a topic's colour is a pale
tint (`--graph-topic-1..6`: the Grafo's hulls and discs, the Árvore's and the side panel's grounds, every swatch) and,
by the owner's amendment, an ink of the same hue angle at mark strength (`--graph-topic-1..6-ink`: the Grafo's dots
inside a hull and the one dot inside each swatch). A note outside any drawn topic is `--graph-note-dot`
(`var(--text-secondary)`). Ratios: text = `--text-primary` on the tint; tint = the tint on `--surface-raised` (an area,
never judged as a mark); ink = on its own tint / worst of every tint, `--surface-raised` and `--surface-canvas`.

| Token (B's tint) | Dark tint · text · tint | Dark ink · own / worst | Light tint · text · tint | Light ink · own / worst |
| --- | --- | --- | --- | --- |
| `--graph-topic-1` (B2, orange) | #4f2d19 · 10.08 · 1.37 | #d16306 · 3.19 / 3.05 | #ffdcca · 10.24 · 1.29 | #652c03 · 8.53 / 8.52 |
| `--graph-topic-2` (B7, leaf) | #2e3c19 · 9.77 · 1.42 | #688f16 · 3.11 / 3.07 | #d9eecb · 10.68 · 1.23 | #608d39 · 3.18 / 3.04 |
| `--graph-topic-3` (B4, violet) | #3e2e4f · 10.15 · 1.36 | #9078ab · 3.20 / 3.03 | #eddeff · 10.34 · 1.27 | #9076ac · 3.07 / 3.04 |
| `--graph-topic-4` (B5, olive) | #41360c · 9.87 · 1.40 | #9a8012 · 3.11 / 3.04 | #efe7c0 · 10.57 · 1.25 | #8e8142 · 3.14 / 3.04 |
| `--graph-topic-5` (B12, rose) | #4f2938 · 10.17 · 1.36 | #b06f87 · 3.20 / 3.04 | #ffd9e5 · 10.22 · 1.29 | #a67284 · 3.04 / 3.04 |
| `--graph-topic-6` (B11, teal) | #00403d · 9.63 · 1.44 | #478e89 · 3.05 / 3.05 | #bff2ee · 10.75 · 1.22 | #488c88 · 3.19 / 3.03 |

Which six: an ink was sought on each of option B's twelve hue angles (OKLCH, the tint's own hue) that holds 3:1 on all
six tints and both graph grounds and sits as far as it can from every kind (CIEDE2000, `scripts/contrast`). B's two
blues (1, 6) cannot leave "extensão" in dark (best 13.0 and 11.9), green 3 and amber 9 cannot in light (13.4, 11.0),
indigo 8 only as a near-black ultramarine: the six kept are the ones whose inks pass 15 in both themes, and of those
the set whose tints and inks stay furthest apart (tints mutually 11.1 dark / 9.9 light, neighbours 25.3 / 25.2; inks
mutually 14.6 / 14.2, closest pair violet 3 / rose 5). Measured minimum distances to any kind, normal / deutan /
protan: tints 47.4 / 40.9 / 38.5 dark and 39.2 / 37.3 / 33.8 light; inks 19.1 / 13.0 / 13.8 dark (orange 1 /
contradicts, violet 3 / extends, teal 6 / related) and 15.7 / 8.2 / 8.4 light (leaf 2 / supports, leaf 2 / dependsOn,
orange 1 / contradicts). `tokens.test.ts` keeps every tint and ink at 15 or more in normal vision. The registered
"graph-topic" rule (3:1 for topic marks) is replaced on this branch by `graphTopicAreaText` (text on a tint, 4.5:1),
`graphTopicInk` (3:1) and `graphNoteDot` (3:1).

Glyph paths are today's (`glyphs.tsx:43-101`, verified); the mock symbols copy them. Why re-point: F5 stances equal
the state colours (supports = success, contradicts = danger, extends = info) and collapse under CVD (dark extends vs
exampleOf ΔE 1.1 deutan; light contradicts vs dependsOn 1.9; map §4.3). *Round 3:* light exampleOf moves from round 2's
wine #883159, which read as a second red beside contradicts, to plum #6a3378 (deutan CIEDE2000 11.0 from extends); the
critics' violets #7d2f9a and #8a3a9e were measured at 5.1 and 5.6 there, under the kinds' CVD floor.

**CVD distances (CIEDE2000 minimum pair; Machado 2009, severity 1, linear RGB):**

| Set | Normal | Deutan | Protan | Tritan |
| --- | --- | --- | --- | --- |
| kinds, dark | 13.6 ext/rel | 9.2 con/dep | 10.1 exa/rel | 8.5 dep/exa |
| kinds, light | 14.0 ext/rel | 10.8 con/dep | 12.2 sup/dep | 11.3 ext/rel |
| kinds + accent, dark | 13.6 | 4.6 exa/accent | 5.0 exa/accent | 4.8 sup/accent |
| kinds + accent, light | 14.0 | 3.8 rel/accent | 2.4 rel/accent | 3.9 sup/accent |
| object kinds (F5, unchanged), dark | 15.2 | 0.9 source/question | 2.8 | 8.1 |
| object kinds (F5, unchanged), light | 15.7 | 0.9 source/question | 2.6 note/topic | 15.0 |

Accent vs kinds is close only under CVD; the accent never marks a kind: it is a ring around the selected mark, a
plate, a path or a pin, so form separates them. Object kinds keep F5's values because they always travel with their
glyph and never form a colour scale on a chart; a chart that shows object kinds shows the glyph (D-V2). Pairs that
meet: dark contradicts/danger 6.2, dependsOn/warning 10.4 (deutan 5.0); light supports/success 2.8: success never
appears on a relation chart, and the two never share a role or a list.

### 3.3 Sequential and diverging scales (new tokens)

| Token | Use | Dark | Ratio | Light | Ratio |
| --- | --- | --- | --- | --- | --- |
| `--viz-seq-1` | lowest step (spark area) | #1c3f47 | 1.48 | #cdeaf0 | 1.26 |
| `--viz-seq-2` | step | #185a66 | 2.15 | #8ccad6 | 1.82 |
| `--viz-seq-3` | moved ribbon (mark) | #0f7e8c | 3.50 / 2.59 | #3fa0b1 | 3.05 / 2.59 |
| `--viz-seq-4` | inspector growth bars, gain Δ, Atlas new-note cell | #22a7b8 | 5.82 / 4.30 | #178495 | 4.40 / 3.74 |
| `--viz-seq-5` | = accent | #65d6e8 | 9.85 | #07707f | 5.78 |
| `--viz-loss-1` | loss, light step | #b4744a | 4.42 | #c07a49 | 3.43 |
| `--viz-loss-2` | loss Δ bar | #f2a066 | 7.98 / 5.90 | #9a5317 | 5.80 / 4.92 |

Step ratios: dark 1.48 · 1.45 · 1.63 · 1.66 · 1.69; light 1.26 · 1.44 · 1.68 · 1.44 · 1.31 (all ≥1.26). The
moved ribbon sits on raised only (3.05-3.50 ≥3), with a 1 px sheet-colour edge; against the stay ribbon
`--viz-flow-stay` it is 2.59 dark / 2.10 light and CIEDE2000 ≥20.3 / ≥16.9 under every vision type, and moved
ribbons are drawn on top. Diverging ends (loss-2 vs seq-4): ΔE 44.1 / 42.1 / 34.0
/ 54.7 dark and 42.7 / 40.1 / 37.3 / 52.4 light (normal / deutan / protan / tritan); a Δ always prints its sign.

**Round 3 tokens** (three new values, three aliases that point at F5 tokens per theme):

| Token [mock alias] | Use | Dark | vs raised | Light | vs raised |
| --- | --- | --- | --- | --- | --- |
| `--viz-cell-0` [fill-0] | Árvore cell, nothing new in 7 days | #1d2632 | 1.10 | #eef2f6 (= soft) | 1.12 |
| `--viz-cell-1` [fill-1] | Árvore cell, under 15 % new (round 4 dark) | #193233 | 1.23 | #bfe6ef | 1.33 |
| `--viz-cell-2` [fill-2] | Árvore cell, 15 % or more new | #01555d | 1.96 | #7fcbdb | 1.83 |
| `--viz-band-1` [band-1] | dial alta band | = hover #283548 | 1.35 | = rule #e3e8ee | 1.23 |
| `--viz-band-2` [band-2] | dial média band | = soft #202b39 | 1.17 | = soft #eef2f6 | 1.12 |
| `--viz-flow-stay` [flow-stay] | stay ribbon | = hover #283548 | 1.35 | = thread #cfd7e1 | 1.45 |
| `--viz-leader` [leader] (round 4) | dial leaders at 13-40 neighbours | #56647a | 2.79 | #95a1b2 | 2.62 |

Cells (round 4 values): `--text-primary` 12.61 / 11.23 / 7.06 dark and 11.70 / 9.89 / 7.19 light on cell-0 / 1 / 2;
counts, separators and "+N" take `--text-secondary` on cell-0 and cell-1 (8.53, 7.59 dark; 6.61, 5.59 light) and
`--text-primary` on cell-2, where ink-2 would be 4.77 / 4.06. On cell-2 the ⚠ glyph (4.39 / 3.71) and the accent inset
(5.02 / 3.16) are marks (≥3). The dashed direct-notes outline is `--border-strong` on cell-0 and cell-1 (4.29 and
3.82 dark; 3.32 and 2.81 light) and `--text-secondary` on cell-2 (4.77 / 4.06; light `--border-strong` would be 2.04
there). Key swatches carry a 1 px `--thread`
outline (1.65 / 1.45 on the sheet), so "nenhuma" (1.10 / 1.12) still shows as a box.

**The loud boundary (round 4).** Steps vs the sheet 1.10 · 1.23 · 1.96 dark, 1.12 · 1.33 · 1.83 light. Contrast
none → under 15 % is 1.12 dark / 1.18 light, under 15 % → 15 % or more 1.59 / 1.38. CIEDE2000 (normal / deutan /
protan / tritan): dark 0→1 11.5 / 5.4 / 6.6 / 6.5 and 1→2 12.7 / 11.2 / 12.1 / 12.2 (ratio 1.10 / 2.07 / 1.82 / 1.88);
light 0→1 12.0 / 7.5 / 5.1 / 14.6 and 1→2 10.0 / 9.3 / 7.7 / 10.9. The dark 0→1 step keeps the CVD floor of 5 because
it is a hue step (grey → teal-grey) at a small lightness step; the product critic's 1.5× CIEDE2000 target holds under
the three CVD visions, not under normal vision. The values that reach it under normal vision too are a blue-slate (a
second hue, #253842) or a plain grey (#2b3232, which sits exactly on the CVD floor of 5.0 and drops the ramp's hue, so
"under 15 %" would read as a lighter "nenhuma"); searched, `round4-notes.md` §2. The light ramp's top step stops at
#7fcbdb so names keep 7:1; the dark one stops at #01555d for the same reason.

Leaders (round 4): at 13-40 a leader is the only tie between a dot and its label, so it takes `--viz-leader`: 2.79 /
2.39 / 2.07 dark and 2.62 / 2.33 / 2.13 light on the sheet / média / alta (≥2:1 on every band it crosses; `--thread`
was 1.65 / 1.22 and 1.45 / 1.18). At ≤12 leaders stay `--thread`: the spoke carries the tie there.

Dial: raised → média band 1.17 / 1.12, média → alta 1.15 / 1.10; the `--thread` ring on alta 1.22 / 1.18 (structure);
a spoke (`--border-strong`) on alta 3.49 / 3.03. Kind discs carry their glyph knocked out in the sheet colour (≥6.52
dark, ≥5.42 light); the kind hues on the worst band are ≥4.83 dark and, in light, supports 4.40 and dependsOn 4.41:
discs and arcs there are marks (≥3); kind words sit on the sheet (≥5.42). The selected mark's accent ring on alta is
7.29 / 4.69.

### 3.4 Atlas lands (new tokens; decorative, map-coloured on two lightness levels; round 3 hues)

| Token | Level, hue | Dark | vs sheet | Light | vs sheet |
| --- | --- | --- | --- | --- | --- |
| `--viz-land-1` | prominent, terracotta | #6a4335 | 1.97 | #e9baa9 | 1.74 |
| `--viz-land-2` | prominent, sea green | #265451 | 1.97 | #9ecdc9 | 1.75 |
| `--viz-land-3` | prominent, violet | #51476c | 1.97 | #c7bfea | 1.74 |
| `--viz-land-4` | quiet, ochre | #463a1c | 1.50 | #f0debb | 1.32 |
| `--viz-land-5` | quiet, petrol | #13414b | 1.50 | #bae8f3 | 1.32 |
| `--viz-land-6` | quiet, grey sage | #373d37 | 1.50 | #dae2db | 1.32 |

On every land: `--text-primary` ≥7.03 dark / ≥7.54 light (all map lettering; it sits on a halo of its own land);
`--text-secondary` ≥4.75 / ≥4.26 (area borders, coast: marks); `--border-strong` ≥2.39 / ≥2.14 (topic hairlines:
structure, never data); accent ≥5.00 / ≥3.31 (trail, pin). A note new this week is its own hexagon filled in
`--viz-seq-4`, set inside the 1 px sheet-colour lattice gap: 5.82 / 4.40 against the gap that bounds it, 2.95-3.87 /
2.52-3.34 against the land around it, and CIEDE2000 ≥27.4 / ≥21.7 from every land under all four visions. Every
prominent-quiet pair ≥1.309:1 dark / ≥1.315:1 light. Within a level the ratio is ~1.00 and the hues are CIEDE2000
≥9.8 apart (prominent) and ≥10.0 (quiet) under normal, deutan, protan and tritan vision in both themes; across the six
the minimum is 5.5 dark / 6.4 light (pairs that also differ in lightness). *Round 3:* round 2's prominent olive, slate
and rose read as one khaki family in dark; terracotta, sea green and violet keep the level and separate. *Round 4,
kept:* both critics asked to re-hue the dark grey sage (`--viz-land-6`) or the ochre toward a blue or violet at the
same level; at 1.50:1 a deep blue (#2f3d4b, #2a3c55) falls to CIEDE2000 0.6-3.6 against the petrol land under deutan,
and the triplet search still ranks ochre / grey sage / petrol first (minimum 9.9), so the quiet level stays.

**Rule.** Levels come from a maximum cut of the area adjacency graph (ties: fewer notes on the prominent level), so
as many neighbours as possible differ by ≥1.3:1; then the hues are searched exhaustively: neighbours never share a
tint, every neighbour pair as far apart as possible, tint shares as even as possible. *Why not 1.3:1 for every
pair:* `--text-primary` at 7:1 caps a dark tint at 1.98:1 against the sheet and the floor is 1.50:1, a 1.32:1
window that holds two levels; an area that touches an odd ring of others (in the mock, Literatura brasileira and a
ring of seven) would need four. Mock: 16 neighbour pairs, 12 across levels (≥1.3085), 4 within a level (CIEDE2000
21.9, 10.0, 10.0, 20.1), every one split by the 1.5 px area border. Lands only separate neighbours; the name is always
written (D-V2).

### 3.5 States (F5, unchanged)

warning #e8b05a / #8a4b00 (8.61 / 6.80), danger #f58b84 / #b3261e (7.11 / 6.54), success #5fd08f / #1a7345 (8.71 /
5.86), info #7db4ee / #2a5f9e (7.69 / 6.50). On charts a state is a glyph plus a word: ⚠ g-warn and "7 · limite 6"
(round 4; "7 de 6" read as a fraction).

### 3.6 Rules

1. No meaning by colour alone: every coloured mark has a glyph, word, number or position naming it (kind headers,
   "novo", "sai", "+9", ring words). A greyscale capture must still read.
2. No runtime opacity, no `color-mix` for receding marks: pick a lower ink rank token.
3. One meaning per hue per mark: on the one canvas that draws two hue systems (Grafo's branch scope, owner Q4), topic
   hue fills only note dots and legend swatches and relation hue colours only lines, glyphs and words; relation hues
   never fill areas; lands appear only in the Atlas.
4. Dark first: every value is chosen on dark and checked on light; the mock files carry both.

## 4. Shared system

### 4.1 Type (F5 families; no new size token)
- Headline: Source Serif 4, 20/27, 550 (F5 `--type-title`); Atlas area names: Source Serif 4 caps, 17 / 13 / 12 by
  fit, 550, tracking 0.12; Atlas topic names: Inter 12, sentence case; dial card (round 3): "VOCÊ ESTÁ AQUI" Inter
  12/16 caps 550, tracking 0.06, accent, over "esta nota" Source Serif 4 16/21, 550; inspector titles 17/26 serif 550;
  Inbox title 24/32 serif (F5 §7.4).
- Árvore (round 4): area names Source Serif 4 550 at one size per frame, the largest of 17/22, 15/20, 13/18 at which
  every area fits (both mock frames: 15/20, since "Métodos de pesquisa" measures 181 px at 17 and the area column
  leaves 174), two lines at most, then "N notas" Inter 12/16 with "+N" at that line's right; a short area sets "N
  notas" after its name on one line. Topic and subtopic names Inter 13/18 from a drawn row height of 22 px, 12/16
  centred from 16 to 22 px, at 550 / 500, with the count (`--text-secondary`) after the name on its last line; names
  inside a roll or a list Inter 12/16 at 400. A row's words are one SVG `<text>` with `<tspan>`s, so no measured gap
  opens between a name and its count; marks after a run (⚠, "aqui") sit at the measured width without its 3 % safety
  margin.
- Labels on charts: Inter 13/19.5 (balanced, three lines max) or 12/16 at density (one or two lines); meta Inter
  12/16, two lines max. Floor 12 px everywhere.
- Kicker: Inter 12/16, 550, caps, tracking 0.06, `--text-tertiary`. Numbers: Inter 20/27, 550, tabular (F5 §4.3).
- Strings are uppercased in code where caps are wanted (SVG `text-transform` is not relied on).

### 4.2 Composition (1440×900; F5 Map layout: 56 px header, chart 1fr, 400 inspector)
- Rail 72, top bar 48, Map header 56. Sheet x 104-984, y 120-884, 24 px padding: figure x 128-960. Inspector x
  1008-1408. Inbox: list 72-432 (360), detail sheet 456-1416, action bar in the sheet's last 64 px, key bar 40.
- Figure order: kicker → headline (≤2 lines) → standfirst (≤1-2 lines, optional) → chart → "Como ler" (one line at
  1440, two at 960). The chart fills ≥70 % of the figure on its tighter axis; no empty band >25 % of its height.
- Grid 4 px; gaps 8 / 12 / 16 / 24 (F5 spacing).
- At 1280 the inspector stays 400 and the sheet narrows; at compact width (1000/960) the inspector is 320 and every
  chart switches to its dense variant (§5).

### 4.3 Interaction model (one for every chart)
- One tab stop per chart; arrows move by structure (dial: clockwise order; trees: ↑↓ siblings, → open / first child,
  ← close / parent; alluvial: blocks top to bottom per side); Home/End; Enter opens (F5); Space quick look (F5 §10.2);
  Esc goes up one level or back to where you were.
- Hover and focus write the fixed readout in the inspector (never a floating card over the chart on these views); a
  click selects and syncs the list twin; the live region announces focus and selection only, never pointer moves.
- Focus ring: 2 px `--accent` with a 2 px `--surface-raised` gap, drawn in SVG/canvas the same as DOM (≥5.78:1).
- Hit areas ≥24 px (chevrons, dots, list rows) even when the mark is 6-16 px.

### 4.4 Motion
- 160 ms ease-out for open/close, scope change and selection (today's zoom constant, map §5.4); no physics settle on
  any new view; labels never move after rest. Reduced motion: the end state at once. Captures are taken at rest.

### 4.5 States (every chart, captured dark and light)
- Loading: a skeleton in the chart's own shape (rings and two label columns; icicle columns; tree rows).
- Empty: why and what to do ("Esta nota ainda não tem conexões. Elas aparecem quando o Jardineiro…").
- Error: the sentence and "Tentar de novo". Truncation (round 3 copy): "As 40 conexões mais fortes de 63. As 23 mais
  fracas não entram no desenho; estão todas em Conexões."
- Success; selected; keyboard cursor; zoomed-out band (F5 §7.5).

### 4.6 Primitives (built once, in `R/components/viz/`, my proposal)
- **LabelBoard:** measured boxes (font metrics), priority, owner groups, overlap refusal, word-boundary cut; the unit
  tests assert zero overlaps on the density fixtures (the generators here are its reference implementation).
- **Readout:** the inspector block: title, path, numbers, list twin; one per view.
- **HowToRead:** the one-line legend with drawn marks and words (round 3: every key draws its marks: the dial's disc
  and spoke, dashed spoke, two-colour arc and band swatch; the Árvore's three cell swatches, dashed box, ⚠ and "aqui"
  pill; the Ramo's chevrons, dashed box, path and arcs; the diff's ribbon and block forms; the Atlas's cell, new
  cell, trail number and pin). A " · " separator never starts a wrapped line. Round 4: words between two marks are
  one run (no measured gap before a separator); swatches whose fill is under 1.5:1 on the sheet carry a 1 px `--thread`
  outline; the dial's band swatch is a 30×11 strip of the alta and média bands and the sheet; the Árvore's "aqui"
  item draws the 3 px path bar beside the pill ("onde você estava, e o caminho até lá").
- **Scales:** `kind(k)` → token + glyph + word; `seq(step)`; `delta(n)` → bar from zero tick + signed number.
- **Meter:** track, fill, limit tick, value text, `meter`/`progressbar` role (replaces the 10 sites, map §5.4).
- **ChartFrame:** kicker, headline, standfirst, chart|table switch, the states of §4.5, truncation note.
- **FocusRing** and the motion constants.

## 5. The visualizations

### 5.1 Relations: Map › Grafo › "Centro: uma nota", and the small dial

**Encoding (round 3).**

| Channel | Meaning |
| --- | --- |
| centre card 136×60, rx 14 (below) | the note: "Você está aqui · esta nota"; its full title is the headline |
| sector, clockwise from 12 (corridors at 12 and 6) | kind: apoia, estende, exemplo, depende, relacionada, contradiz |
| 6 px arc in the kind hue just outside the disc; header: glyph, plural phrase, count | kind |
| the ring the mark sits on (exactly); two quiet bands; ring words at 12 o'clock | confidence alta / média / baixa |
| ≤12: 16 px disc in the kind hue, glyph knocked out; spoke 2.5 / 2 / 1.5 px by band | a decided neighbour |
| ≤12: hollow disc (2 px ring, glyph in the hue), dashed spoke (6 on, 4 off) | a suggestion ("sugerida") |
| 13-40: 8 px dot in the kind hue, hollow (1.75 px ring) for a suggestion, no spoke | a neighbour |
| meta line | "em <leaf topic>", or "↗ <área>" in another branch; none when it shares the centre's topic |
| accent ring (mark radius + 3, 2 px) and accent spoke; accent bar beside the label | selected neighbour |

Card: "VOCÊ ESTÁ AQUI" over "esta nota", a 2 px accent outline and a 6 px `--surface-selected` halo; nothing on it is
ever cut, because the title is the headline right above. Bands: alta inside r 146 (`--viz-band-1`), média 146-182
(`--viz-band-2`), baixa 182-212 on the sheet; rings at 128 / 164 / 200 in 1 px `--thread`. Ring words sit on
knock-outs of their band at 12 o'clock; the outer one reads "confiança baixa". Leaders: 1 px solid, from the mark's
edge to the label's anchor, drawn under the arcs; `--thread` at ≤12, `--viz-leader` at 13-40 (round 4, §3.3), where
the leader is the only tie between a dot and its label.

**Layout (deterministic, label-first; SVG, no new package).** Sort neighbours by kind order, then band, then title
(pt-BR collation). Fill the right column with kinds in clockwise order until it holds half; the rest go to the left
column bottom-up. Labels are placed first: each column is stacked and centred on the dial, then every block is pulled
toward the centre as far as a circle of radius RL (230; 210 at density) allows at its height, with 64 px corridors at
12 and 6 o'clock. Each label wraps in balanced lines to the width left at its height. Its anchor defines a ray; the
mark sits where the ray meets its ring. Marks are then relaxed along their ring, column by column in angle order, to
a minimum gap (same ring: two radii + 4 px of arc; different rings: one radius + 5 px), never off the ring. Checks:
no leader crosses a leader, no leader passes over a mark, no label touches a mark, a leader, an arc or a spoke. Arcs
span each kind's rays. Headline: the note's title; standfirst from a template that counts decided connections as
facts and the suggestions apart, by kind (round 4): "Apoiada por 3 notas e ligada a 1 outro ramo (↗); 3 sugestões
aguardam decisão: 1 apoio, 1 exemplo, 1 contradição." (11) and "Apoiada por 11 notas e contradita por 1; 5 sugestões
aguardam decisão: 2 apoios, 1 exemplo, 2 contradições." (40); so the header "apoiam esta nota · 4" = 3 + 1 reads off
the sentence. Footer: "11 conexões, 3 delas sugeridas · ↗ = outro ramo · Ver como lista".

**Density.**
- 1-12 neighbours: rings 128 / 164 / 200 (outer ring 400 px across, disc 424, arcs at r 217); labels 13/19.5,
  balanced, up to three lines, plus a meta of at most two lines split at " · "; all named in full (mock frame 1:
  11 neighbours, 0 cuts, label widths 186-224 px, leaders ≤129 px, median 60; nearest marks 43 px apart).
- 13-40: rings 112 / 144 / 176, disc 188, arcs at r 194; labels 12/16 on one line when whole or when the cut keeps
  ≥5 words, else two balanced lines; where a column runs out of height, baixa labels go to one line first; a cut is
  at a word with "…", never after a function word; all 40 named (mock frame 2: 19 cut, the shortest keeps 4 words;
  17 on two lines; leaders ≤133 px, median 61; nearest dots 12 px; the largest move along a ring 13.3 px). The axis
  name "confiança" stands above the disc, clear of the kind headers.
- Beyond 40 (IPC cap, verified): "As 40 conexões mais fortes de N", ranked as the IPC ranks, with "Ver as 40 em
  Conexões".
- Compact (as built in T212, 2026-11-21; replaces the unmocked "rings × 0.75, one-line mode from 9 neighbours"): the
  regime follows the neighbour count alone at every width; below 1346 px of dial width the inspector stacks under the
  chart, capped at 640 px, with a reserved selection summary under the standfirst; the chart keeps 12 px text; the
  ≤12 regime uses rings × 0.85 on a 540 px band (× 0.75 left an alta mark no room for its spoke; dense at × 0.75
  measured 19-28 label defects at 40 neighbours).

**Readout.** ≤12: the selected neighbour's title, its path (from the same record as the dial's meta), "apoia esta
nota · confiança alta (88%)" as one run (round 4: no gap before the separator), "você manteve em 3 nov.", "Abrir ao
lado ↵ · Centrar nesta nota", and the list twin by kind (titles wrap to two lines, never cut; band word or "sugerida
· baixa" at the right). 13-40: "Leitura" (counts by kind × band: 13/7/4/5/8/3; the dependsOn row reads "esta nota
depende de 5"), "Sugestões no desenho · 5", "Nomes no desenho" ("… O título inteiro está na lista abaixo.", round 4),
the alta rows as a list, "Ver as 40 em Conexões". The 40 fixture's "Replicação de Murre e Dros confirma a curva de
1885" is média, as in the 11 fixture (round 4; its alta place went to "Replicações online reproduzem a economia de
1885", so the table is unchanged).

**Context-panel variant (304-320 px; widths verified in `layout-config.ts:41-83`).** Tabs Conexões · Evidência ·
Grafo · Mais. A small dial with the same bands (rings 52 / 72 / 92, bands to 62 and 82, disc 101, 4 px arcs at 105)
marks each neighbour with an 18 px disc in the kind hue carrying its number knocked out (hollow with a 2 px ring for
a suggestion), spokes 2 / 1.75 / 1.5 px (dashed 4-3 for a suggestion) and an "esta nota" pill in the centre. Below
it, one row per number: the same numbered disc, the kind glyph, the title (two lines) and "· sugerida". Above 12:
the 12 strongest are numbered, the row "e mais N · Abrir no Mapa ↗". Foot: "Abrir no Mapa ↗ · Ver como lista". The
note page's "Conexões" chips use the short forms ("4 apoiam", "2 estendem", "1 é exemplo", "depende de 2",
"1 relacionada", "1 contradiz") (mock frame 3).

**Scope "Ramo: …" (today's sigma graph, restyled, not mocked).** Note dots keep their topic colour
(`--graph-topic-1..6`; owner, Q4, for now), and a receding dot steps down to `--text-secondary`; relation lines in
`--border-strong` and in the kind hue only on emphasis (V-D1 b); topic names in ink at their cluster centres via the
LabelBoard; the legend keeps the topic swatches in a group apart from the kind key; no opacity. d3-force stays seeded
(map §1.1).

*As built (T214, 2026-11-21).* The scope is one card in the Árvore's and Ramo's sheet (kicker "Grafo · ramo …", a
headline from its own numbers, the canvas, "Como ler") beside the readout of §4.3, bounded by its host like them.
A resting line is `--border-strong`; the kind hue (`--stance-*`) is on a line only while it is emphasised, and on the
kind glyph at its midpoint and every kind word always; a dot is its topic hue and nothing else, and a receding dot
steps down to `--border-strong`, a receding glyph or label to `--text-tertiary` (the ground of the canvas is the
page's own, `--surface-canvas`; labels have an opaque plate in it, and the pointer's hit line is the same colour
under every visible mark). Pointing writes the readout (overview, note or relation); a click chooses, a double click
opens the note. Zoomed out, a topic is a disc in its hue, named in ink, and the discs are kept apart by
`branchGroupSpread` of the layout's radius. The key is the kind key (the grey line and its hue on emphasis, each kind's
glyph and word, the dashed suggestion, the zoom note) and, in a group of its own, the topic swatches; under 1200 px the
Ramo's "Como ler ›" disclosure. The table reads De before Para as the subject and the object when a direction was given
(ND17), says a directed kind with none as "uma estende a outra" and "sem direção dada", names each note's topic (a
column of its own when wide, under the title beside the drawing), and stacks De over Para under 1180 px; "Agrupar por"
offers only the levels the branch has and is absent on a one-level tree.

*Amended 2026-11-29 (the owner's trial, F7 findings 24 and 25): the picture is kept, and a right click centres.*
His words: "se cancelo para voltar o grafo ele faz reset e se redesenha novamente … para não ficar piscando nem
mexendo nem mudando de zoom ou posição"; then, of the mouse: "Fica como está mas se clico com o botão direito na nota
ele centra na nota", with Back and Esc going back "sem perder o contexto do grafo".
- A click chooses and a double click opens the note beside the Map, as before; **a right click on a note centres
  the Grafo on it** ("Centro: uma nota"), with no menu.
- A note opened beside the Map folds it to its compact list; the branch's Grafo stays mounted beneath, hidden, and
  its canvas does nothing while it has no frame (no fit, no respacing). Shown again at the size it had, it is only
  drawn again: the same layout, zoom, position and chosen note. A lens shown again reads its branch in place, so the
  picture changes only if the answer did.
- Centring from the branch, or from a centred note to another, leaves a trail in the Map. The mouse's Back button,
  the Back shortcut and Esc step back along it (Esc only when nothing in the dial takes it first, and a panel in
  focus goes back first); the branch is mounted beneath the centred note all the while, so the way back is the
  picture left. The trail ends when the Map's address is changed another way (another lens, a branch picked, the Map
  opened anew).

*Rounds 3-5 (T214, 2026-11-21), what the scope is now.*

- **One colour system at a time (D6 amended).** At rest a dot is its topic's hue and a line is `--border-strong`;
  a line between two topics rests one step quieter, in the fixed token `--graph-edge-between` (3:1 on the surface in
  both themes, no runtime opacity; in the contrast token test). While anything is emphasised the lines wear the kind's
  hue, the arrowheads and glyphs with them, and every dot steps to ink. The key says only what is drawn: the kind
  glyphs only where they are drawn (a branch of at most `glyphsAtRestMax`, 40, connections at rest, or any emphasis),
  the sentence about the number in brackets ("notas com o mesmo título") only while such a label is on screen.
- **Two views of one map.** A branch of more than `topicsFirstAbove` notes opens on the topics: a disc for each,
  its area by its notes, the lines between them as thick as their connections. The notes view of one topic is a
  drill-down: a chip "‹ Tópicos · <tópico> · N notas" beside the switch, and "Voltar aos tópicos" in the side panel,
  both go back; Esc does the same when nothing is chosen. It is a SCOPE, not an emphasis: only its notes and the lines
  among them are on the canvas whatever is hovered, chosen or toggled, the camera fits them when another topic is
  chosen from the readout, the table lists only the connections that touch the topic and says so, the canvas is named
  for the topic and its own counts, and the key says that only its notes are drawn and how many connections with
  others are in the list. The topic's name is the chip's, not drawn in the picture.
- **Names.** A label never stands on a dot. A topic's name in the notes view stands outside its cluster's dot mass
  in the nearest free cell, with a leader to a dot of its own topic (a property test on the three density fixtures at
  the three frames); a note's label is refused where it would cover a dot. In the topic view the names are planned
  with the discs and counts: the discs are the largest at which every name has a clean place.
- **One model for the lines between topics.** They are counted from the drawn relations between the notes drawn
  (`topicLines` in `branch-model.ts`), the same ones the readout, the table and the headline count: a line's number
  and thickness are its connections, a suggestion is never in the same sum, and a pair of suggestions only is a dashed
  line with no number. A kind or the suggestions toggled in the readout narrows them (numbers recomputed, dashed for
  suggestions, a pair with none draws no line), and the key says which. Locale-formatted numbers everywhere.
- **What a cut read says.** The read adds the true number of the scope's notes (`noteTotal`, additive on the IPC),
  so the headline is the same cut or not ("X conexões e Y sugestões ligam A das B notas em T tópicos", T the real
  topics) and the line under it says which limit applied: the whole branch's (400) or each topic's (80), with the
  numbers drawn and the total. The notes the tree has not placed are a group of their own, "Sem tópico", in neutral
  ink, with a reserved id.
- **Controls.** Under the three numbers the six kinds are toggle chips (glyph, word, count, `aria-pressed`) and the
  suggestions a toggle of their own; then "Notas mais ligadas". One Esc handler on the lens undoes one thing (the
  chosen note or relation, the pressed kind or the suggestions, the open topic, the chosen topic) and lets the key
  through when there is nothing to undo, so the full window around it closes on it. A model read again drops the
  choices it no longer holds; a scope change clears them all. The full window is a modal layer below the dialogs,
  the palette, the popovers and the toasts (z-30 against their 40-60), with a close button of its own, focus on its
  container on open and back to the opener on close; opening a note or leaving for the tree closes it first.
- **Round 6, what changed the structure.** (G1) Above `glyphsAtRestMax` connections the notes view bundles the
  connections BETWEEN two topics at rest: one band for each pair of topics, from the middle of one cluster to the
  middle of the other, clipped where each cluster's own dots end (`bandClipShare`), under the dots, in the quiet
  between-topics token, as thick as the pair's decided connections on the topic view's scale (`topicLines`; a pair
  of suggestions only is one dashed band), no number. Lines inside a topic stay single lines. Single lines between
  topics appear only on emphasis (a note's own, a pressed kind's, the suggestions'), and while an emphasis is
  active the bands are not drawn at all. The key says so in view, the canvas label too. (G2, G3) A topic's name
  stands on the outer side of its cluster (away from the graph's centre) or on a perpendicular side, never inward:
  touching the cluster (a gap of at most 4 px, no leader) or 12-16 px away on a leader in the topic's colour ending
  on a rim dot; whole in up to three lines, never cut; its nearest dot is its own; no two names within 8 px
  (`branch-names.ts`). The fit reserves the room the names need, the first reserve at which every name holds
  (`branch-fit.ts`). A cluster at the graph's very centre, enclosed by the others, has no free side: its name stands
  at the nearest free cell on a long leader (named `exempt`, one name at most). (G4) A note's label has a 2 px halo in the
  surface colour. (G5) A cut read's headline leads with the limit and what is shown ("As 400 notas mais ligadas
  de 1.000, no máximo 80 por tópico: ..." when both limits applied). (G6) The topic view's key says a line's
  number is the decided connections between the two topics. (G7) One control for the suggestions filter, the chip.
  (G8) The density fixtures repeat one title pair each; the sentence about a number after a title is in view.
- **Round 7.** Band strokes (widened by their thickness and 3 px) and the plates of their counts are obstacles to
  note labels at rest, and a note label keeps 2 px from any dot it does not own. The 12 thickest pairs are bands
  with the topic view's number at their middle (the same collision rules); the other pairs are hairlines in the same
  quiet token with no number, and the key says so in one clause. The bands' explanation is a caption under the view
  switch ("faixa = conexões entre dois tópicos · …"), drawn only while the bands are, kept clear by the fit, the names
  and the labels. A band that would cross a third cluster's clipped disc bends once around it (a quadratic, at most a
  third of its length out); where one bend cannot clear them all it stays straight. Notes are named in the order of
  the overview's "Notas mais ligadas"; the first three wherever free room exists, on a leader that may cross the mass.
- **Round 8.** The enclosed central cluster's name stands ON its own cluster, centred on its middle, on a plate in the
  surface colour, no leader: the one exception to "a name never covers a dot" (own topic's dots only; never another
  topic's dot, a count or another name). A ranked note's leader is at most 60 px and never crosses a name, a label, a
  count or another topic's cluster; with no such place it has no label. A count's plate keeps 4 px from any dot and
  20 px from another count, a count with no place is not printed, a frame under 600 px prints at most 8, and the key
  says the number printed (nothing when every band has one). Hairlines never bend. The caption is in the secondary ink,
  on one line where the frame allows.
- **The picture fits its frame's inner box** (the frame less its margin, the control column and the switch, with a
  gap) at the first draw and at every resize until the person moves the camera.
- **Cost.** The topic view's counts and names are placed once for each frame size, filter and emphasised disc, not for
  each frame the canvas draws; the notes view's names are placed on one board, not one for each try
  (`boardWork` counts boards, marks, requests and options; `branch-work.test.ts` holds the budget at 400 notes and
  12 topics).

**Primitives.** LabelBoard (curve-hugging two-column sweep, along-ring relaxation), Readout ("Leitura", list twin by
kind), HowToRead (disc and spoke "decidida", dashed "sugerida", two-colour arc "arco = tipo de conexão", a three-step
band strip "mais perto do centro, mais confiança", round 4), `kind` scale, FocusRing, ChartFrame with the truncation
note.

**Acceptance.** Zero overlaps in LabelBoard output at 5 / 11 / 24 / 40 neighbours, both locales; every neighbour
named at ≤40, in full at ≤12; every mark exactly on its ring; no leader crosses a leader or passes over a mark;
leaders ≤140 px (mock max 129 / 133) and, at 13-40, ≥2:1 against every band they cross (round 4); at 1440 with ≤12
neighbours the outer ring is ≥400 px across; marks ≥8 px,
spokes ≥1.5 px, arcs 6 px; kind words ≥4.5:1 on the sheet, titles ≥7:1; the selected neighbour's meta names the leaf
topic its readout path ends in; greyscale capture: a reviewer names kind and band of 3 sampled marks; two renders
byte-identical; first paint ≤100 ms at 40 (no worker).

### 5.2 Árvore (Map › Árvore, Home strip)

**Encoding (round 3; round 4 where marked).**

| Channel | Meaning |
| --- | --- |
| x | depth: Áreas · Tópicos · Subtópicos, columns 25 / 37.5 / 37.5 % (verified `map-icicle.ts:1-20`) |
| y, one scale, left ruler | notes |
| fill `--viz-cell-0/1/2` of every drawn part, from its own notes (round 4) | share new in 7 days: none, <15 %, ≥15 % |
| "+N" at the right end of every part with N > 0; "+N no grupo" on a roll (round 4: always) | notes added in 7 days |
| dashed box (`--border-strong`; `--text-secondary` on cell-2) over its own fill | notes filed on the topic itself |
| 2 px accent inset | selected |
| 3 px accent bar on the left edge + the accent "aqui" pill | where you were, and its path |
| g-warn + words | health ("7 tópicos diretos; o limite é 6") |

Names (§4.1): areas in serif at one size per frame with "N notas" below (or after the name in a short area); topics
and subtopics in Inter with the count after the name and " · N subtópicos" when folded. Names `--text-primary`;
counts, separators and "+N" `--text-secondary`, `--text-primary` on cell-2. No other outline: parts are separated by
2 px gaps (each part inset 1 px at its top and bottom, so the cumulative scale stays exact at every boundary).

**The picture (round 4).** Dark: the field is the neutral and the teal-tinted grey, and only the parts where 15 % or
more of the notes are new glow in `--viz-cell-2` (frame 1: Modelos da curva do esquecimento, Medida de savings and O
Alienista; frame 2: the whole Métodos de pesquisa band, the headline's subject). The headline names the place and the
fill points at it, so a reader finds it by colour alone.

**Layout.** d3-hierarchy `partition` (in STACK, verified) as today; siblings sorted by notes, direct notes last.
Every cell is named, named inside a roll or a list, or counted in a fold (" · 4 subtópicos"). A part whose drawn
height is under 16 px joins a roll (round 4: was 14; today's code merges under 18 px, verified): at least two items
and 16 px; a direct-notes box too short for its words joins the same roll as "notas diretas N"; a lone small sibling
or a tail under 16 px takes the smallest named sibling before it (never the "aqui", selected or path cell).
- *Rolls (round 4, one form):* the members with their counts in size order, separated by " · ", then "e mais N" for
  those that do not fit and "notas diretas N" last; no head. "+N no grupo" at the right end of the first line; where
  the words would push the only remaining member out (the 294 px subtopic column), "+N". Lines are 16 px, or two
  lines of 14 px in a 28-32 px roll. A roll always names at least one member (the generator errors otherwise), and a
  roll of two or more lines names at least two.
- *A row that names its children (round 4):* when every child of a row would fall into one roll, the roll is not
  drawn; the row becomes a leaf that spans to the right edge, says " · N tópicos" or " · N subtópicos" after its count,
  and lists the children on its next lines (or after a colon on its own line, only when all of them fit there). Its
  fill is its own share, which is the children's share, so no part can contradict it. Frame 1: Fermentação ("27 notas
  · 1 tópico: Fermentação lática 15 · notas diretas 12"); frame 2: Prática de recuperação and the areas Fermentação,
  Filosofia da mente and Música.
- Names fit by size, then two balanced lines, then the smaller size; never a cut name.

**Density.** 30 nodes (5 áreas, 17 tópicos, 8 subtópicos; mock frame 1: 138 text boxes, 0 defects). 300 nodes (8
áreas, 38 tópicos, 254 subtópicos): subtopics open only in the area of the path, where each topic names them in its
row or folds them (" · 4 subtópicos"); elsewhere a topic ends the row with " · N subtópicos"; of the 38 topics, 10
are rows, 19 share 5 rolls and 9 are named in their area's row, and the legend says "28 tópicos pequenos aparecem
juntos, em ordem de tamanho" (mock frame 2: 147 text boxes, 0 defects; the generator checks 10 + 28 = 38). Over ~300
or at compact width: open at the selected area (hoist) with the zoom-out band "Você está vendo …. Esc volta para …".
Home strip: the area column only.

**Headline (template, round 3).** The kicker counts the tree ("Árvore · 412 notas · 5 áreas, 17 tópicos,
8 subtópicos · +25 em 7 dias"); the headline names where the week went, from the same growth field as the cells:
"Medida de savings recebeu 9 das 25 notas novas da semana"; at 300, "Métodos de pesquisa recebeu 60 das 212 notas
novas da semana, 24 delas em Métodos bayesianos" (the area with most new notes and its largest grower). Round 4: the
generator checks that the headline's topic is drawn as its own row; the 300 fixture's Métodos de pesquisa was rebuilt
so that it is (Métodos bayesianos 104 notas, +24, 7 subtópicos, the area's size warning; sums unchanged: 340, +60).
With real data, when the largest grower would join a roll, the headline drops its second clause and names the area
only ("Métodos de pesquisa recebeu 60 das 212 notas novas da semana"): the headline never names a part the chart does
not draw as its own row.

**Readout.** Selected area (Ciência aberta): "área · 7 tópicos, nenhum subtópico"; 64 notas · 7 tópicos diretos · +2
em 7 dias (3 %); "⚠ grande demais · 7 tópicos diretos; o limite é 6." as one run; Meter "Tópicos diretos · 7 · limite
6" (round 4) with the over-limit segment in solid `--warning`; 90-day sparkline (seq-1 area, seq-4 line); "Próximo
passo"; table twin headed "Área, tópico ou subtópico" with the g-warn glyph and "Todas as 30 linhas da árvore estão
em Só tabela." Whole tree (round 4): four numbers from the kicker's split, "3.000 notas · 38 tópicos · 254 subtópicos
· +212 em 7 dias"; "Avisos na árvore · 6" with "tópico em <área>" lines; "Notas novas por área, 7 dias": seq-4 bars
on one scale, each with "+N", its outlined cell swatch and share ("parte nova").

**Context panel (topic selected).** A one-column list-icicle of the topic's children: name, count and "+N" per row,
the same fill from each row's own share, 8 rows then "e mais N", the health line, "Abrir na Árvore ↗".

**Primitives.** LabelBoard (cell names, rolls, lists), Readout, HowToRead ("altura = notas · cor = parte das notas
que chegou em 7 dias:" with the three outlined swatches "nenhuma", "menos de 15 %", "15 % ou mais", the dashed box
"notas diretas no tópico", ⚠ "aviso", the path bar and "aqui" pill "onde você estava, e o caminho até lá"), `cell`
scale, Meter, FocusRing, ChartFrame with the zoom-out band.

**Acceptance (round 4).** Generator checks, all at 0 in both frames: no part under 16 px drawn alone and no drawn
part unnamed; child note sums and growth sums equal their parents (data); every part with growth prints its "+N" and
is drawn cell-1 or cell-2; the "+N" printed by the parts of a row sum to the row's "+N", and their notes to its notes;
the areas' printed "+N" sum to the kicker's; the headline names the largest grower and its topic is a row; the topics
drawn as rows plus those sharing a line equal the kicker's count. Names ≥7:1 on every step; the chart fills the sheet
height; in the dark capture a reviewer names the headline's area by colour alone.

### 5.3 Ramo (new lens)

> **As built (T216, 2026-11-21; replaces "margin arcs" below wherever they differ).** Connections are orthogonal
> lanes, one per kind, leaving the bracket on the selected row; each row a lane reaches gets a tick with a junction
> dot and an end dot (hollow and dashed when suggested). Lanes stand 7 px apart and keep 14 px plus their half stroke
> from the scroll thumb. A lane reaching two or more rows carries "×N" with its kind glyph in a pinned column; a
> collapsed row holding several kinds reads its breakdown ("⊕ 2 · ⊂⊃ 1 · ⟋ 1  4 conexões") and rides a neutral
> double rail with a ◇. Edge bands count connections and sit in their own strips, drawn only when something is out
> of view. A row whose label would pass under a stuck plate is taken whole and counted above. The key is one line
> at 1440 and a "Como ler ›" disclosure under 1200 px. Both critics preferred lanes to arcs at density, and one form
> at every count was preferred to switching between 8 and 9 connections.


**Encoding (round 3).**

| Mark | Meaning |
| --- | --- |
| column with header ("↑ Árvore inteira" · Tópicos · Subtópicos · Notas · Conexões) | depth |
| chevron box ▾ / ▸ (16 px mark, 24 px hit); dashed box | open / collapsed topic; direct notes ("9 notas diretas") |
| dot; "+k notas ›" in ink-2 | note; notes not shown (opens the topic) |
| accent elbow path, 2 px | the selected note's way to the root |
| `--surface-selected` row + 3 px accent bar, tag "esta nota" | selected note |
| margin arc in the kind hue from a port on the selected row (dashed = suggestion) | a connection to a row in view |
| glyph + kind phrase, right-aligned, on the row's last line; "sugerida" (ink-3) on the line above | which connection |

Phrases (D-V12): "apoia esta nota", "estende esta nota", "é exemplo desta nota", "contradiz esta nota", "esta nota
depende de 2" on a collapsed topic, "esta nota depende desta" on a note. Round 4: the kind words are in the kind hue
and "esta nota" in `--text-secondary` (one `<text>` with two runs), so the accent stays on the selected row's own tag
and the 3 px bar; the phrase still points back at the tag by its words. "sugerida" always stands on the line above its
phrase (a suggested collapsed topic puts its phrase on a second line, 26 px under the row's top), never beside it.

**Layout.** d3-hierarchy `hierarchy()` for the model plus a ~60-line variable-height stacker: leaves stack top-down
with measured heights (notes wrap to ≤2 lines, the selected note ≤3, never cut), each open parent is centred on its
children (anchored at the middle of its name block), the root on its topics. Elbow links: parent port → column spine
→ child, so no parent shows a knot. Collapsed rows put name and count on one line and may run across the columns to
their right. Note titles wrap so the last line leaves room for the phrase. Arcs (round 3): ports spread over the
selected row's height in the order of their targets (targets above take the upper ports), each arc to its row at
x 914, bulge min(40, 10 + 0.12·Δy) px; round 4: on each side of the selected row the bulges then grow by at least
5 px from the nearest target outwards, so the arcs fan out instead of running as one cable (mock: largest bulge
56.6 px, inside the sheet); leaders run 14 px from the phrase column (right edge x 890) to the gutter. The glyph sits
4 px before the rendered phrase (measured width without its safety margin).

**Density.** Default open: the selected note's path plus one level elsewhere; ≤26 visible rows at 1440×900 (mock, round
3, the Árvore's Memória e aprendizagem: 4 topics, 5 subtopics, 6 notes, 3 "+k notas", 3 direct-notes rows). More rows
scroll inside the sheet with sticky column headers; depth >4 hoists at the topic ("↑ Árvore inteira" crumb). Compact:
notes column 200 px, kind phrase only (count in the readout).

**Headline (template, round 3).** Kicker "Ramo · Memória e aprendizagem · 168 notas em 4 tópicos e 5 subtópicos";
headline from the counts: "Esta nota tem 11 conexões: 5 à vista, 4 em tópicos recolhidos e 2 fora deste ramo";
standfirst "A linha destacada liga a nota à raiz; cada arco leva a uma linha que diz o tipo da conexão."

**Readout.** Selected note, path, "Abrir ao lado ↵", "Centrar no Grafo", the same branch as a list (rows aligned with
the tree, "a nota está aqui" on the selected subtopic), and "Fora deste ramo · 2" with each note's phrase and place
("é exemplo desta nota · em Ciência aberta ↗").

**Context panel.** None of its own: the panel's Grafo tab (the small dial) already shows the note's connections and
the navigator is the outline; the topic panel links "Abrir no Ramo ↗".

**Primitives.** LabelBoard (rows, kind phrases), Readout, HowToRead, `kind` scale, FocusRing, ChartFrame.

**Acceptance.** Zero overlaps (mock: 131 text boxes, 0 defects); selected note never truncated; every arc ends at a
row that names its kind; "sugerida" above its phrase and clear of the row's text; no two arcs on one side with bulges
closer than 5 px; the tree is vertically centred on the root; no empty quadrant >25 % of the chart; `role="tree"`
with `aria-expanded`; arrows as §4.3.

### 5.4 Atlas (gated card)

**Encoding (round 3).**

| Mark | Meaning |
| --- | --- |
| hexagon in its land's tint (1 px gaps in the sheet colour) | one note ("cada célula é uma nota") |
| hexagon filled `--viz-seq-4` | note new this week |
| region bounded 1.5 px `--text-secondary` / 1 px `--border-strong` hairline | area / topic (a run / sub-run) |
| coast line, halo and waterlines (below) | the library as one landmass |
| land tint, two lightness levels × three hues (§3.4) | neighbour separation only; the name is written |
| Source Serif 4 caps 550, tracking 0.12, 17 / 13 / 12 by fit (below) | area name (rank 1) |
| Inter 12 `--text-primary`, sentence case, on a 4 px land halo | topic name (rank 2) |
| numbered accent dot; pin + plate | this session's trail; "você está aqui" |

Coast: 2 px `--text-secondary`, a 5 px `--surface-soft` halo, waterlines at 10 and 16 px (`--thread`,
`--border-subtle`). Area names sit on a 5 px halo of their land, or in the sea on a sheet halo with a leader to their
coast; a callout prefers the sea beside or above its coast (below the land costs more), with no dot at the leader's
end. Round 4: every candidate (each coast cell, offsets 22, 34 and 48 px, one or two lines, every size) competes on
one score (leader length, a 6 px cost per extra line, 10 per point below 13 px, 400 for the lower half of the sheet),
so a short leader below the map no longer wins by being found first; the mock's Música callout sits on two lines in
the sea left of its coast. Topic names: topics of ≥40 notes, inside their area with ≥60 % of the box over the topic
(a name may cross a topic hairline, never an area border or the coast). New-note cells block labels. Round 3 drops
the per-note dot: at 11 px it read as noise, and the cell itself is the note.

**Layout (deterministic and contiguous by construction).** Level-n Gosper curve (L-system A→A−B−−B+A++AA+B−,
B→+A−BB−−B−A++A+B, 60°): 7ⁿ distinct lattice cells, consecutive cells adjacent, so every run is one connected
region. Notes in tree order (area, topic, then a fixed in-topic order) take consecutive cells; the orientation (one
of 12 lattice symmetries) is chosen once per edition and stored. Outlines by chaining boundary edges; lands by the
two-level rule of §3.4 (maximum cut, then an exhaustive hue search). Canvas 2D for cells at 18k notes, DOM/SVG for
labels; no UMAP, no WebGL, no new package. Mock: 2,401 notes, 9 areas, 46 topics, cell 11.4 px; 8 area names inside
(six at 17 px, one 13, one 12), 1 callout; 15 topic names at level 1; 88 new-note cells. Kicker "Atlas · prévia ·
2.401 notas em 9 áreas · cada célula é uma nota"; the headline names the area that grew most.

**Honest copy.** "As áreas seguem a ordem da árvore e as notas de um tópico ficam juntas. A distância entre áreas
não mede semelhança; as cores só separam vizinhas." Scale ladder: 1 Áreas · 2 Tópicos · 3 Subtópicos · 4 Notas.

**Density.** Level 1 names areas and the topics that fit; each zoom step names the next level; titles at level 4;
at 18,632 notes the curve runs at level 6 and uses its first 18,632 cells (a prefix keeps every run contiguous);
cells are ≈3-4 px at level 1 and read as texture; new-note cells stay filled at every level.
Compact: area names only, the inset drops. **Context panel:** none before a go (a locator thumbnail after a go).

**Primitives.** LabelBoard (pole and callout placement), Readout (scale ladder, areas with growth), HowToRead,
FocusRing; the Atlas adds only its layout worker and the outline chaining.

**Pre-registered go / no-go (all must hold on golden-small and ENV-C; the access judge's §8 criterion).**
1. Two runs byte-identical (layout and SVG/canvas output).
2. Stability: after +5 % notes and a 4-week replay of applied change-sets, ≥95 % of notes within 3 cells of their old
   cell and ≤1 new edition per 4 weeks. If this fails without slack, one retry with reserved cells at each topic's
   end (≤10 %, drawn hatched) is allowed; no other tuning.
3. Locality: the share of a note's 6 hex neighbours among its 30 nearest vectors ≥0.5 and ≥2× a random in-topic
   order.
4. Every area named (inside or callout) at level 1 on both fixtures; zero label overlaps.
5. Layout ≤10 s in a worker for 18,632 notes; a frame ≤16 ms at every zoom step.
Any failure: record in `docs/spikes/atlas-f6.md`, no card, D21 stands. My expectation: 1 and 4 pass; 2 is the risk
(a run shift moves later areas); 3 is unknown.

### 5.5 Inbox diff (Caixa de entrada › structure item)

**Encoding.**

| Mark | Meaning |
| --- | --- |
| block height, both sides, one k; 14 px rails | notes per topic ("mesma escala dos dois lados") |
| `--viz-seq-3` ribbon with a 1 px sheet-colour edge, drawn last | notes that change topic |
| `--viz-flow-stay` ribbon | notes that stay |
| stay ribbon with dashed seq-3 edges (1.5 px, 5-3) | notes that stay in a renamed topic (round 3) |
| 4 px hatch + dashed outline, "· sai" | topic that leaves |
| `--surface-selected` + accent outline, tag "novo" (12/400 ink-2, round 4) | new topic, a full block with its own row |
| right label line 2 | count, Δ bar from a zero tick (seq-4 gain / loss-2 loss, 4 px per note), signed number |
| right label line 3 | provenance: "6 de Modelos da curva, 3 de Tópico sem nome", "era Repetição espaçada; +8 …" |

Round 4: the tags "novo" and "renomeado" are set like the other label metadata (400, `--text-secondary`); the accent
outline alone marks the new block. The key's "ficam" swatch (`--viz-flow-stay`, 0.98:1 on light raised) gets a 1 px
`--thread` outline so it reads as a swatch; the "sai" hatch strokes are `--text-tertiary`.

**Layout.** Before = tree order; after = barycentre order of sources (fewest crossings); ribbons stacked on each side
in the other side's order; cubic links over 348 px; left labels in a 200 px column, balanced on two lines at most;
right labels relaxed in 1-D (6 px gaps) with a short elbow leader when a label leaves its block's centre; the
"Δ notas" header is centred on the zero tick. Kicker (round 3) "Risco alto · estrutura · proposta do Jardineiro,
ontem"; key with drawn swatches: "altura = notas, mesma escala · trocam de tópico · ficam · ficam, com nome novo ·
sai · novo". Impact numbers from the same flows: 37 notas com caminho novo · 23 trocam de tópico · 1
tópico novo · 2 tópicos saem · 1 renomeado · 0 conexões perdidas, with the definition line ("14 das 37 só porque …").

**Density.** ≤8 blocks per side drawn; more fold into "mais N tópicos sem mudança · X notas" (a stay block); the
"O que muda" table (F5 §7.4) below the chart holds every row; `diffNodesMax` 200 (per the access judge) stays.
Compact: provenance moves to the table; labels keep name + count + Δ.

**Context panel.** When an open topic has a pending structure change, the panel shows one line with the impact
numbers and "Ver na Caixa de entrada ↗"; no chart at 304 px.

**Primitives.** LabelBoard (1-D relaxation), Readout (impact numbers), HowToRead key line, `delta` and `seq` scales,
FocusRing, ChartFrame (chart | "Ver como tabela").

**Acceptance.** All numbers reconcile with flows (unit test: Σ in = Σ out per block, impact counts); the moved
ribbon ≥3:1 on raised; no label under a ribbon or a bar; list titles never under their kind word (the kind word
reserves its width on the first line); "Nada muda até você aplicar…" beside Aplicar.

### 5.6 Small charts
- **Meters** (Activity budgets, Home arrivals "7 de ~18", Settings and onboarding progress): one Meter: 6 px track
  `--surface-soft`, fill `--accent` (8.42 / 5.14 on the track, map §4.2), optional limit tick in `--text-primary`,
  the value always in text, state as a word.
- **Activity:** Meter rows plus an optional 90-day sparkline (seq-1 area, seq-4 line, last value labelled).
- **Path ribbon:** not a chart; F5 type, folding rule unchanged; the accent "aqui" matches the charts' "aqui".

## 6. Migration impact

| Change | Where it shows |
| --- | --- |
| `--stance-*` (5 of 6 values) | every stance line, glyph, word (map §4.1): Grafo, connection rows, Inbox; token tests |
| `--graph-topic-1..6` stay on Grafo's branch scope only (owner, Q4, for now) | Map › Grafo branch dots and legend, no other canvas; the tokens and their contrast rule stay |
| icicle tint → `--viz-cell-*` (round 4: dark cell-1 #193233) | Map › Árvore, Home strip, IcicleDiff, `map-blocks` (was `shape-blocks`, deleted by F5 in `b6f1e0b4`) |
| opacity constants removed | `branch-sigma.ts:28-33`, `ego-graph-sigma.ts:17,21` and their contrast tests |
| new `--viz-seq/loss/land/cell/band-*`, `--viz-flow-stay`, `--viz-leader` (round 4) | additive, both themes |
| ego graph → SVG dial | deletes `EgoGraph.tsx` (791) and `ego-graph-sigma.ts` (176), access judge §0 |
| Inbox IcicleDiff → alluvial | replaces `IcicleDiffChart.tsx` 409 lines; the table twin stays |
| Map lenses | `route.ts:50` `["relations","shape"]` (verified) gains `branch` (and `atlas` only on go) |

## 7. Build order and cost (agent-days, with tests and capture fixtures)

| # | Card | Cost | After |
| --- | --- | --- | --- |
| 1 | Harness: density fixtures, CVD/greyscale filters, contact sheets (map V7) | 2 | — |
| 2 | Colour foundation: tokens, contrast + CVD rules, opacity removal | 1.5 | — |
| 3 | Primitives: LabelBoard, Readout, HowToRead, Meter, ChartFrame, scales, focus ring | 2.5 | 2 |
| 4 | IPC: neighbourhood confidence band + topic path; change-set `flows` | 1.5 | — |
| 5 | Relations dial: context panel, Note page, Map scope "Centro: uma nota" | 3.5 | 3, 4 |
| 6 | Árvore: per-part growth fill, named rolls and "+N", readout, Home strip | 2.5 | 3 |
| 7 | Inbox alluvial | 2 | 3, 4 |
| 8 | Ramo lens | 3.5 | 3, 5 |
| 9 | Grafo "Ramo" scope restyle (topic-coloured dots kept, owner Q4; labels, no opacity) | 2 | 2, 3 |
| 10 | Meters, Activity sparkline, path ribbon type | 1 | 3 |
| 11 | Atlas prototype against §5.4, record only | 2 | 1, 3 |
| 12 | Final AAA review, both themes, two locales (map V11) | 1.5 | 5-10 |

Total ≈ 25.5 with the Atlas prototype, ≈ 23.5 without; an Atlas build after a go adds ≈ 4. Cards 1, 2 and 4 start in
parallel; 5, 6, 7, 9 and 10 run in parallel after 3 (owner files do not overlap).

## 8. Risks
1. **Stance colours change app-wide** (card 2): the owner will see new connection colours outside the charts; the
   CVD gain is the reason. Mitigation: one card owns every token test.
2. **Mock fidelity:** widths come from the bundled Inter and Source Serif 4 WOFF2 metrics (weights 550/500 scaled
   ×1.05/×1.03, 3 % margin); kerning and variable-weight rendering in Chromium can differ by a few px. The real
   LabelBoard must measure in the renderer (canvas `measureText`) and keep the margin.
3. **Template headlines** must reconcile with the marks and have plural forms in two locales; a wrong sentence is
   worse than none. Mitigation: unit-tested templates fed by the same numbers as the chart.
4. **Two graph technologies** (SVG dial, sigma for the branch graph) until a sigma 4 decision (V-D8).
5. **Atlas stability** (§5.4 bar 2) is likely to fail without slack cells.
6. **Ramo depth and width:** long topic names and depth >4 need hoisting; the stacker must be timed at 300 rows.
7. **Dark prominent lands and the moved ribbon** sit at their floors (ink-1 on land 7.03, cross-level 1.309, ribbon
   3.05 light): any later surface change must rerun `gen-colours.mjs`-style checks. Four of the mock's 16 neighbour
   pairs share a lightness level by necessity (§3.4) and rely on hue and the area border.
8. **Árvore steps at the 7:1 floor (round 3; round 4):** cell-2 holds names at 7.06 dark / 7.19 light, so the scale
   has two steps above neutral and the light top step is a pale cyan; a third step needs either a lower name bar or
   text off the cell. Round 4 makes the 0→1 step quiet on purpose (dark 1.12:1, CIEDE2000 11.5) and the 1→2 step the
   loud one (1.59:1, 12.7); with normal vision the two steps differ in ΔE by only 1.1×, so the boundary is carried by
   lightness, and under CVD by 1.8-2.1×. The 15 % boundary is my choice for the fixtures; real libraries may want it
   tuned per edition. The dashed direct-notes box is 2.81:1 on light cell-1, under the 3:1 mark floor; the record
   allows no exception, so the build draws that step's outline at ≥3:1 in both themes (spec D9, T213).
9. **Dense dial titles (round 3; round 4):** 19 of 40 labels are cut (the shortest keeps 4 words); the dense dial's
   leaders are `--viz-leader` at 2.07-2.79:1 dark and 2.13-2.62:1 light, just over the 2:1 floor; the lower sector's
   leaders still run nearly parallel where many labels stack. The inspector's list twin and the accessible names carry
   every full title.
10. **Árvore words in a narrow roll (round 4):** in the 294 px subtopic column a roll may print "+2" instead of
   "+2 no grupo" so that it names a member; the legend and the readout explain the group, the roll itself does not.

## 9. Open questions for the owner (all answered on 2026-11-14)
1. Re-point the relation colours app-wide (default yes, D-V2)? Answered: yes, on a condition (beautiful and coherent,
   mainly in dark; spec D6).
2. Stop colouring topics on the Grafo, naming them instead (default yes)? Answered: no, for now ("Por enquanto colorir
   ainda"): D-V2's owner note.
3. Run the Atlas prototype in F6 as a record-only gate (default yes, 2 d), or drop the Atlas until F7? Answered: yes.
4. Ramo as the third Map lens between Árvore and Grafo (default yes)? Answered: yes.
5. Template headlines without AI, plain and sometimes generic (default yes; no model call on a chart). Answered: yes.

## Gate V0 (design record)

T179 records this gate from the F6 spec (§7.1) and `docs/f6-decisions.md` (gate V0).

- **When and who.** At E', F5's exit day (planned for Sat 2026-11-21), with T179's merge. The orchestrator and two
  independent critics run it.
- **Pass rule.** This record is merged with D-V1..D-V12, the orchestrator's choices (Annex A) and the notes of rounds
  2-4 (Annexes B-D). The mockups are rendered dark and light and published privately for the owner, with no wait. The
  two critics score the round-4 PNGs, dark first, at ≥4 on the five criteria (useful, beautiful, intuitive,
  professional, colour and composition) and check round 4's open risks (Annex D §5).
- **Mockup input: met 2026-11-14.** In round 4 both critics score Grafo, Árvore, Ramo and the Inbox diff ≥4 on every
  criterion, dark and light (Annexes E and F, §1). The Atlas is a gated preview that F6 does not build as a lens
  (D-V9; `docs/f6-decisions.md` D12), so it does not block V0. Its dark scores are 3/3/4/4/3 (dataviz) and 3/4/3/4/3
  (product).
- **Owed at T179's merge (orchestrator).** Three steps:
  - Confirm that the record and the PNGs moved here are round 4's. They came from `png/`, rendered 2026-11-14 07:17;
    round 3's renders stay in `png-round3/`.
  - Render the moved `mock-*.html` dark and light and confirm that the renders match the PNGs. The HTML files were
    written on 2026-11-14 at 07:22, after the PNGs. Annex D's opening says nothing changed after render 4 except
    comments and one print line in `gen-colours.mjs`.
  - Publish the renders as one private page for the owner, with no wait (plan decision 34).
- **Failure.** A render that does not match, or any change to a mock before T179, needs both critics again. A score
  under 4 goes back to the design lead once (≤1 d) before T212, T213 or T216 starts. A defect in the record itself is
  fixed in the record.
- **Not V1.** V0 does not stand in for V1. Every built surface needs two critics ≥4 on its own captures (spec §4.4 and
  §7.1).

## As built (2026-11-27)

T233's third round (D84's whole list, run by single agents on 2026-11-27, merged on the `refactoring` trunk up to
`9363533e`) and the passes on palette B of 2026-11-28 (up to `e215abf1`; D88) changed the built surfaces away from this record in the ways below. Where a line here differs from a
section above, this line binds. Each item gives the commit that carries it: the card's own commit, then the merge
that brought it onto the trunk. The captures behind them are the live captures of that day (flat and deep BASE-J,
dark and light, 960 and 1440).

- **Palette (option B with the owner's amendment; D88).** Option C came first (`b56bab37`, merged `27884b60`: six
  vivid topic hues between the kinds' families, the kind colours adjusted) and was replaced the next day by option
  B (`t233-palette-b`, head `04995f0f`): the relation kinds keep their values from before C; a topic's colour is an
  AREA tint (`--graph-topic-1..6`: the Grafo's hulls, grounds, tinted tiles) plus an INK of the same hue for the
  dots inside its hull (`--graph-topic-1..6-ink`; the owner's amendment: dots inside a group have colour). The colour
  table is §3.2; it is not repeated here. Every index wraps at 6. The registered `graph-topic` mark rule gave way
  to an area rule, an ink rule and the neutral dot's. A test pins the smallest distance from any topic tint or ink
  to any kind at 15 or more (measured: tints 47.4 dark, 39.2 light; inks 19.1 dark, 15.7 light).
- **One source of a topic's hue.** `topics.hues` (`43a28ba2`, merged `512315c8`): the main process reads every live
  topic's hue in one statement (`topicHueRepository.readHues`, area `app:topics:hues`). A first-level topic takes its
  rank among its siblings by creation, modulo 6; a deeper topic takes `(parent's hue + 1 + rank % 5) % 6`, so a child
  never has its parent's hue and siblings share one only past five (`619c3c43`, merged `21851188`; the first form,
  rank modulo 6 at every level, let a child match its parent). Retired siblings keep their place in the rank, so
  retiring a topic (a merge, a split) recolours none of its siblings. A renderer store reads it once and again on `tree.changed`, with no timer
  (`components/graph/topic-hue.ts`). Every lens asks it by topic id: the Árvore (each topic its own hue, not its
  area's), the Ramo, the Grafo, the dial, Home, Explore, the navigator and the side panel's topic block. Earlier passes
  ranked by each lens's own read (`03a57298`, `41057e9f`), which could not agree, because no two lenses hold the same
  tree. Only before the read answers (first paint, a fixture without it) does a lens use a local rank by title.
- **The form grammar.** A topic is a dot or an area; a relation kind is a glyph plus its word with the kind's colour
  on the glyph and the word in neutral ink (`9947e414`, `e69d7a9f`, merged `029b3ca3`). The Grafo's key has two titled
  groups, "Tópicos" (dots) and "Tipos de conexão" (glyph and word), and says "linha tracejada = sugestão". The side
  panel's Conexões headings are in text colour with the colour on the glyph only. This is how a topic hue is told
  apart from a kind colour where the two sit in the same family (see "Not at the bar").
- **The vocabulary.** "Conexão" is a decided relation; "sugestão" is a proposed one and is never counted under
  "conexões"; "ligação" is either, or unknown, and is the word a truncated read uses (`49387d3c`, merged `76452145`;
  `connectionCountWords` rules every surface: "N conexões", "M sugestões", "N conexões e M sugestões"). The Grafo's
  readout says "Conexões decididas 0 / Sugestões 93 / aguardam sua decisão". A subtopic card says "20 notas e 1 fonte".
  Scope has words ("neste ramo", "neste tópico"; "Notas mais ligadas neste ramo"; the Árvore's first column "Primeiro
  nível"; "+N = novas em 7 dias"; "linha grossa entre dois tópicos = quantas ligações há entre eles") (`9a031640`,
  merged `cfcdeb5d`).
- **The counts' one predicate.** A note is a source of kind note, with its primary placement, and current. The tree
  read counts `noteItems` and `directNoteItems` by that predicate in the same statement as the topics
  (`notePlacementsSql` in `topicReadRepository.ts`); `readLeaves` lists the same notes when it lists notes
  (`9571adfc`, `2e4a30aa`, merged `d0df0822`). A note placed on the root is "sem lugar" on every screen, and every
  "Sem lugar" counts notes and opens the list of those notes. The navigator says "Sem lugar · N notas".
- **Explore's list of notes without a place.** Explore's root lists them ("Sem lugar · 3 notas", the first 8, each
  opening beside); Home's link and strip piece go there (`2e4a30aa`, `a0963dae`, merged `d0df0822`). No address
  listed them before.
- **Home's strip as a chart.** One bar that sums to the total, with a dashed "Sem lugar" piece never narrower than
  its words; the readout of a first import says "all new" once (`4643c7e9`, merged `3224f99c`; `93d68f03`, merged
  `41057e9f`; `9a031640`). Since 2026-11-28 every first-level topic is a piece of the bar, largest first, and one
  legend under the bar lists them all in the bar's order: tinted tile, ink dot, the whole name (it wraps, it is never
  cut) and the count, "Sem lugar" last with its dashed tile. The legend's items are the buttons; pointing at an item
  or a piece highlights the other. There are no captions under pieces and no folding (`15104c66`, merged `e215abf1`;
  the form between, labels under the wide pieces and tiles for the rest, read as two keys and is gone).
- **The Árvore.** A single-class Árvore (a first import with one level) colours each first-level topic with its
  own hue as a 6 px bar and says "cor = tópico" (`57af2ad2`, merged `e8eed9be`). At narrow widths the whole tree comes
  first, two levels deep, and hoists a branch only above 300 topics, so the first view is the tree and not one
  branch. Every column below the first level is headed "Subtópicos · N"; when every note shown is new, or none is, no
  block draws a "+N" and the key says "altura = notas" alone (`619c3c43`, `114f7754`, merged `21851188`).
- **The Grafo.** In the notes view a dense cluster spreads its smaller dots inside the topic's disc, and the
  topic's name carries its count (`8e060af2`, merged `e8eed9be`). At rest the canvas names clusters and at most
  three notes whose titles fit whole, never cut with "…" (`9947e414`, merged `029b3ca3`). Under palette B each
  cluster stands on a hull in its topic's tint with its dots in the topic's ink, and every cluster keeps its name at
  rest (merged `e852d589`). The branch scope fits its frame; no two dots stand closer than the larger one's diameter
  plus 2 px (a topic's disc grows instead); a note with no relation in the scope stands inside its topic's disc; in
  the Tópicos view every line carries its count and the discs have a visible edge (`0051d418`, merged `5999a603`).
  A relation's wide hit area is drawn only in the picking pass (painted in the canvas colour it read as a dark
  stroke over a hull), and the Tópicos/Notas switch sits in the card's header (`88962c4c`, merged `e215abf1`).
- **The Ramo.** First view: "você está aqui", "Conexões: escolha uma nota", the largest leaf opened with its notes
  (6 on the reference base), "Comece por uma nota" buttons, no half-drawn row at the cut, empty columns dropped and a
  one-line key under 1200 px (`ddad42fa`, `4cddbf7a`, merged `416d472e`). Strips sit outside the rows' scroll area, so
  nothing is drawn under them; the merged rails are listed above the crumb, each as a glyph and a count in words, and
  one rail is drawn per side and kind with "×N"; notes are 13 px on at most two lines; each topic's hue is on its
  chevron plate or dot; a mixed row says "2 conexões e 1 sugestão" (`c216e4de`, `2de4d51a`, `c49b676f`, `184d6b0e`,
  merged `c9496028`; earlier `f789aa79`, `62fe2244`, merged `32852834`). Since 2026-11-28 the merged rails with "×N"
  are gone: a picked note's rows hang on one neutral spine per side, each row's kind is a glyph and its noun in a
  fixed right column with "sugerida" under it, the kinds are summed once in words under the headline, and the kicker
  says "em N subtópicos" (`3f579d7a`, merged `22a9ef26`). After a pick the list rests where no row crosses the top
  strip, the fade or the bottom cover and the picked note is whole (`5a0fd1ee`, merged `e215abf1`). An empty library
  has its own state: the
  `topics.shape` read answers null when there is no tree, and the lens used to show it as an error ("Não foi possível
  carregar o mapa"). *(amended 2026-11-29, F7 finding 7)* A pick moves no row: the open topics, the notes each lists
  (in their order) and the drawn root stay as they were; a connection to a note not listed ends on its topic's
  "+k notas" row; the picked note is added after its topic's notes only when it was not listed; the columns keep
  their pre-pick x; the kinds' line above the drawing keeps its room before a pick; and the picked row stays at its
  screen position (this replaces the whole-row rest after a pick by the pointer). *(amended 2026-11-29, F7 finding
  8)* Ramo and Grafo open on the topic chosen in the Árvore (its selected part, else the branch opened alone or
  zoomed into); the Árvore gets its own scope back. *(amended 2026-11-29, F7 finding 6)* The Grafo's key keeps the
  room of its taller state (rest or emphasised), so a hover never resizes the canvas and refits the picture.
- **The dial.** The key draws state by stroke in neutral ink and kind in colour, the confidence steps are visible as a
  slice, the kicker names the note's topic ("nota do tópico X"), and the small dial shows its cut: a "+N" tag on the
  ring (moved 6 px lower so it clears the ring, `49387d3c`) and "12 de 14 no desenho · ver todas" (`c032debf`, merged
  `6e3bc853`).

### Not at the bar at F6's exit

The last fresh pair of critics read palette B after its round 4 (2026-11-28, live captures of both bases, the same
instruction file as every pair before) and both said "V2 at the bar: no". The dial (4 / 4) and Explore (4 / 4) are at the bar; the
Árvore, the Ramo, the Grafo's branch scope, the side panel and the coexistence of topic and relation colours scored
3 / 3 (lowest axis, craft critic / first-time reader). Home's strip read 3 / 3 in that pass and was rebuilt after it
(one bar, one legend); no critic has scored the rebuilt strip, by the owner's ruling that the rounds end there. Every
count agreed across screens. Left, as facts (the record is D86 to D88):

1. A topic's ink can still read near a kind's family (inks 19.1 dark and 15.7 light from the nearest kind; 13.0 and
   8.2 under deuteranopia). The tints are far (47.4 and 39.2).
2. Six hues repeat among unrelated topics on one screen (cousins in the Árvore). A child no longer matches its
   parent.
3. The Ramo: scrolling by the arrow keys rests on an arbitrary pixel (the whole-row rest is applied after a pick
   only).
4. The Grafo's branch scope: notes without a drawn topic stand together without a named group; cross-cluster lines
   are not bundled.
5. Explore's empty canvas is plain; the dial's footer sits under its frame's fade at 960 px.

## Annex A. The orchestrator's choices (from `decisions-for-orchestrator.md`)

The design lead's choices for the orchestrator from round 1: items 1-10 and the notes after them. The text is
unchanged and its headings are one level down. T179 added the bracketed lines. Items 2, 3 and 5 and the "light
floors" line are superseded by round 2, as the file's own last section says (Annex B). §3.4 and §5.1 of the body
describe what is drawn now. The addition to D-V12 at the end of this annex is T179's.

Companion to `design.md` in this folder. Mockups were checked by arithmetic only (font metrics read from the bundled
WOFF2 files, a collision board, `gen-mocks.mjs` reports 0 defects on all five); I did not render them (text-only
rule). Render the dark and light frames before any card starts.

### Where the judges disagreed, and what I chose

1. **Lens name.** Intuitive: one lens "Grafo", no "Vizinhança". Access: "Vizinhança" beside Grafo. Chosen: one lens
   Grafo with a scope picker, "Centro: uma nota" (new dial) or "Ramo: …" (today's sigma graph, restyled).
2. **Centre of the dial.** Beauty: A's serif cartouche with a luminous outline. Access: C's small plate, title in the
   header. Chosen: C's size (136×52, "Você está aqui · esta nota"), A's luminous double outline, title as headline.
   **[T179: superseded by round 2 (Annex B); the centre card is the one in §5.1.]**
3. **Leaders at 40.** Beauty: none longer than ~120 px. Chosen: radial leaders, ≤180 px (mock max 171, median
   86-89). They continue their spokes, so they cannot cross; the 120 px cap targeted crossings (B, C). Deviation.
   **[T179: superseded by round 2 (Annex B); the leaders are the ones in §5.1.]**
4. **Árvore fill.** Intuitive: B's growth as a sequential fill. Beauty and access: neutral fills. Chosen: neutral
   cells plus a seq-4 growth bar and "+N" at the row end (fills under labels cost contrast).
5. **Atlas colour.** Intuitive: one distinct hue per area, named in a chip. Beauty: neighbours never share a hue.
   Chosen: five map-coloured lands, no chips, every area name written on the map (inside, or a sea callout). Nine
   distinct hues on dark cannot keep CVD distance next to the six relation hues.
   **[T179: superseded by round 2 (Annex B); the lands are the ones in §3.4.]**
6. **Atlas in F6.** Access: not in F6, at most a record-only prototype. Beauty and intuitive: designed it. Chosen: a
   gated card, 2 d prototype against a pre-registered go/no-go (design §5.4); D21 and the spike no-go stand.
7. **Context panel at >12.** Intuitive: the 12 strongest named, the rest via "Abrir no Mapa". Access: B's numbered
   rim key. Chosen: clock numbers 1-12 on the small dial, a named row per number, "e mais N · Abrir no Mapa ↗".
8. **Δ column.** Intuitive: optional, table-side. Beauty and access: a Δ column. Chosen: Δ inside each right label at
   a fixed x (it reads as a column), zero tick, signed number; the F5 "O que muda" table below the chart.
9. **"O que muda" margin (A) vs provenance lines (C).** Chosen: C's provenance lines in the labels; A's margin dropped
   because it repeated them. A's band contrast kept (moved seq-3 ≥3:1 on raised, stay as `--thread` context).
10. **Text bar.** The map's A1 asks ≥7:1 for every chart label. Kind words in light reach 5.42-8.07, so the bar is:
    names and titles ≥7:1, coloured words and meta ≥4.5:1 on their worst ground. Deviation from the map, not a judge.

### What I am least sure of

- **The re-pointed relation colours** change every stance line, glyph and word in the app (both themes). The CVD
  gain is measured (deutan 9.2 / 10.8 against 1.1 / 1.9 today); the taste is not. Light supports vs success is
  ΔE 2.8: they never share a role, but a reviewer may still see "green = good".
- **Atlas stability.** A run that grows shifts every later area along the curve; gate bar 2 (≥95 % within 3 cells
  after +5 %) probably fails without reserved slack cells. Label fit is also data-dependent: one of nine areas
  needed a sea callout in the mock.
- **The dial at 40.** All 40 are named, but in one line with word-boundary ellipses; whether that reads, or whether
  the dense mode should name the top 24 and list the rest, needs a capture and a first-time reader.
- **Ramo at density.** I drew one frame (6 topics open to 19 rows). The intuitive judge asked for a 40+ topic frame
  before the choice is final; I did not draw it. The stacker, scrolling and hoist rule are specified, not proven.
- **Template headlines** in two locales with plurals: a wrong sentence is worse than none.
- **Light floors:** land text 4.50:1, moved ribbon 3.05:1, accent on land 4.42 (marks). Any surface change breaks
  them; keep the contrast rules automated.
  **[T179: superseded by round 2 (Annex B); the floors are the ones in §3.3 and §3.4.]**
- **Mock fidelity:** weights 550/500 are approximated (×1.05/×1.03 on the 400 metrics, 3 % margin). Chromium may
  differ by a few px; tight spots: Ramo note column, diff right labels, Atlas topic names.
- The generators' code keeps 87 lines over 120 characters (long template strings); prettier at 120 columns left
  them; documents are within the limit.

### What must be seen in a real build before it is believed

1. Captures dark and light at 1440 and 960 (pt-BR and en): dial at 5 / 11 / 24 / 40 neighbours and in the 304 px
   panel; Árvore at 30, 300 and ENV-C's ~1,975 topics (hoist); Ramo with 40+ topics; diff with >8 blocks per side.
2. The LabelBoard measured in the renderer (`measureText`) against my metrics: drift ≤2 px, zero overlaps on the
   density fixtures, no cut name except the stated ellipsis cases.
3. Greyscale and deutan/protan captures: a reviewer names the kind and band of three sampled dots, and moved vs stay
   ribbons in the diff.
4. The stance colours on the Note page, the context panel and the Inbox relation item, both themes, beside the state
   colours (supports next to success).
5. Keyboard and screen reader: one tab stop per chart, arrows by structure, the drawn focus ring, announcements on
   focus and selection only.
6. Timings: dial first paint ≤100 ms at 40; Ramo at 300 rows; Atlas layout ≤10 s for 18,632 notes in a worker.
7. The Atlas gate numbers (byte identity, stability, locality, labels, timing) on golden-small and ENV-C, written to
   `docs/spikes/atlas-f6.md`, before any Atlas card is opened.
8. The `flows` field and the neighbourhood widening (confidence band, topic path) landed and tested before cards 5
   and 7 start; both are small but every number on those views depends on them.

### Round 2 (2026-11-14)

Items 2, 3 and 5 above and the "light floors" line are superseded by `round2-notes.md` and the current `design.md`:
the dial takes the canvas (outer ring 420 px at 11, 388 px at 40; centre card 200x90 with the title's first words),
labels hug the dial, the Atlas lands sit on two lightness levels with hue and a 1.5 px border between same-level
neighbours. Round-1 renders are kept in `png-round1/`.

### Addition to D-V12: direction words (spec D7)

D-V12's kind words point one way, toward "esta nota". Spec D7 (`docs/f6-decisions.md` D7) adds per-edge direction.
Sectors group by kind only. A neighbour's kind word follows the edge's `direction` relative to the focus:

- incoming: "apoia esta nota";
- outgoing: "esta nota apoia";
- `symmetric` or `unknown`: the kind noun, with "sem direção dada" in the meta line (decision 31b;
  `rules/frontend.md:80-81`).

A sector header uses the plural phrase when every edge in the sector points the same way ("apoiam esta nota · 4").
Otherwise it uses the kind noun and the count ("apoio · 4"). Templates count incoming and outgoing edges apart and
never state a direction for `unknown`. The standfirst counts decided connections as facts and suggestions apart, by
kind, so no connection is counted in both clauses. T212's card states the template in full.

## Annex B. Round 2 notes (from `round2-notes.md`)

The design lead's notes for round 2 (2026-11-14). The text is unchanged and its headings are one level down.

Scope: the orchestrator's render review of round 1. Relations and Atlas redrawn, Shape fixed; Branch and the Inbox diff
untouched (their files differ only by the added `--land-6` in the shared token block). `node gen-mocks.mjs` rebuilds all
five with 0 defects; `node gen-colours.mjs` prints every ratio quoted below. design.md §3.1, §3.4, §4.1, §5.1, §5.2,
§5.4 and §8 risk 7 now describe what is drawn. Superseded in `decisions-for-orchestrator.md` (I did not edit it): item 2
(the 136×52 plate), item 3 (leaders ≤180 px), item 5 (five lands) and the "light floors" line (land text 4.50).

### 1. Relations (gen-relations.mjs)

What changed: a banded disc gives the dial a body (alta band `--surface-hover`, média `--surface-soft`, baixa the sheet,
1 px `--thread` ring lines, ring words on knock-outs at 12 o'clock). Each kind's sector carries a 6 px arc in its hue,
spanning the sector to the midpoints with its neighbours. The kind glyph rides every spoke on a 17 px badge. The centre
card (200×90) carries "Você está aqui" and the title's first words in the reading serif, with a halo and an accent
outline. The selected neighbour has an accent spoke, dot ring and label bar. Labels are still placed first and still
define the rays, but each column now hugs the dial (a block moves toward the centre as far as a circle of radius RL
allows at its height, with corridors at 12 and 6 o'clock). Labels sit beside their dots and form straight columns only
near 3 and 9 o'clock. The "Como ler" line draws its marks (a decided and a suggested spoke, arc swatches). Cuts never
end on a function word. The context panel keeps its numbers, with arcs at 4 px, dots at 9 px and spokes 1.5-2 px.

Measured (SVG coordinates at 1440):

| | 11 neighbours | 40 neighbours |
| --- | --- | --- |
| outer confidence ring (baixa) | Ø 420 px (rings 134 / 172 / 210) | Ø 388 px (122 / 158 / 194) |
| disc / arcs | Ø 444; arcs 6 px at r 224, outer Ø 454 | Ø 412; arcs 6 px at r 208, Ø 422 |
| arc lengths | 59-247 px (15°-63°) | 97-262 px (27°-72°) |
| dots | 10 px; selected 12 px in a 22 px accent ring; hollow 11 px | 8 px; hollow 9 px |
| spokes | 2.5 / 2 / 1.5 px; dashed 6-4; selected 2.5 accent | same weights; dashed 4-3 |
| glyphs | 11 of 11 on spokes (12 px on 17 px badges) | 40 of 40, staggered on the ray |
| nearest dots / shortest spoke | 36.7 px / 23 px | 12.7 px / 8.6 px |
| labels | 13/19.5, 178-224 px wide, 2-3 lines, all in full | 12/18, 194-236 px, one line, cut at a word |
| leaders | max 129 px, median 69 | max 103 px, median 62 |

The 40-dial is 8 % smaller so that the one-line labels at 3 and 9 o'clock keep ≥194 px (178 px cut titles to 3 words).
Light theme: the same tokens; bands step 1.18 / 1.12 against white (1.35 / 1.17 on dark), so the disc is quieter in
light; spokes stay ≥3.17:1 on every band, kind hues ≥4.82 on the média band.

### 2. Atlas (gen-atlas.mjs, gen-common.mjs, gen-colours.mjs)

What changed: six land tints on two lightness levels (§3.4); levels from a maximum cut of the area adjacency graph, hues
from an exhaustive search. Topic hairlines are 1 px `--border-strong`; area borders 1.5 px `--text-secondary`; the coast
is 2 px with a 5 px `--surface-soft` halo and waterlines at 10 and 16 px. Each note has a dot (2.8 px `--text-tertiary`)
in its hexagon, and new notes get a 7.2 px `--text-primary` ring around an ink-1 dot. Lettering has two ranks: area
names in Source Serif 4 caps (tracking 0.12, 17 / 13 / 12 by fit) and topic names in Inter 12, both in ink-1 on land
halos. No dot sits under a label. The legend now says "um ponto, uma nota". The headline, scale ladder, growth table and
inset are kept, and the card is still a gated "prévia".

Ratios (WCAG against `--surface-raised`): dark lands 1.97 / 1.97 / 1.97 (prominent) and 1.50 / 1.50 / 1.50 (quiet);
ink-1 on every land ≥7.01 dark, ≥7.91 light; every prominent-quiet pair ≥1.308 dark, ≥1.322 light; within a level
CIEDE2000 ≥9.8 under normal, deutan, protan and tritan, both themes; ink-2 borders ≥4.74 / 4.48; ink-3 dots ≥3.61 /
3.55; hairlines ≥2.39 / 2.25; accent ≥4.99 / 3.48. Mock: 8 area names inside (six at 17 px), 1 sea callout, 15 topic
names, 88 rings, 1,658 of 2,401 dots drawn (the rest under lettering).

**Deviation, with proof:** "neighbours ≥1.3:1 against each other" cannot hold for every pair together with "each ≥1.5:1
against the sheet" and "ink-1 keeps 7:1". The last two leave a 1.50-1.98 window (1.32:1), room for two lightness levels.
Literatura brasileira touches seven areas that form an odd ring, which needs four. Delivered: 12 of the 16 neighbour
pairs ≥1.308:1. The other 4 share a level and are 9.9, 9.9, 10.9 and 21.8 apart in CIEDE2000 (worst vision type, both
themes), always split by the 1.5 px border. To get 1.3:1 everywhere, either lift the 7:1 ceiling (labels on a dark halo
instead of the land; lands up to ~3.3:1, no longer quiet) or accept the hue + border rule.

### 3. Shape (gen-shape.mjs)

Cause: cells of 14-16 px nominal height draw at 12-14 px (2 px gaps), escaped the roll rule and got no name. The
generator now judges "small" on the drawn height, adds small direct notes to the roll as "notas diretas N", grows a roll
until it names two members (never taking the "aqui", selected or path cell), and drops the "mais N:" head only when it
would leave fewer than two names. It now reports any drawn cell without a name as a defect. Under "Medida de savings"
the block reads "Ajustes exponenciais e de potência 12 / Replicações de Ebbinghaus 11 · notas diretas 9". The same
defect existed in two other places, now fixed: "Intervalos de retenção" in frame 1, and four 14 px rows in frame 2
(Linguagem e memória, Procedimentos experimentais, Realismo e naturalismo, Estatística inferencial), which now sit in
named "mais 2 / mais 3 / mais 5" rolls.

### What I could not verify without a render

- Whether the banded disc, 6 px arcs and spoke badges read as one picture or as busy at 40: 40 spokes, 40 badges and 40
  dotted leaders inside a 412 px disc.
- The card excerpt "A medida de savings / estima quanto…": it may read as a truncation, though the full title is the
  headline right above.
- The light dial's bands (1.12-1.18 against white) may be too faint to read as rings; the 1 px ring lines carry them.
- Atlas: the dot texture at 11.4 px, the waterlines, harmony of olive / slate / rose against ochre / petrol / grey sage
  on dark, hairlines at 2.39:1, and 17 px tracked caps against Inter 12 topic names.
- Font drift (weights 550/500 approximated): tight spots are the 178 px labels at 3 and 9 o'clock in the 11 frame and
  the Atlas topic names placed with 2-3 px to spare.

## Annex C. Round 3 notes (from `round3-notes.md`)

The design lead's notes for round 3 (2026-11-14). The text is unchanged and its headings are one level down.

Design lead, round 3. Inputs: `critic-round2-product.md` (MUST 1-12, polish P1-P25) and `critic-round2-dataviz.md`
(MUST 1-12, polish), `design.md` round 2, the round-2 PNGs (now in `png-round2/`). Outputs: the five `gen-*.mjs`
generators and `gen-colours.mjs` changed, `design.md` updated in place (rules changed this round say "round 3"),
this file. `node gen-mocks.mjs` ends with 0 defects on all five mocks (relations 121 / 151 / 87 text boxes, shape
158 / 176, branch 139, atlas 117, diff 106). `node gen-colours.mjs` was rerun; every number below comes from it.

**Renders used: 3 of 6.** Render 1: the first round-3 pass of every mock. Render 2: after the Árvore's fill steps, the
roll variants, the dial's ring words, the panel chips and the navigator. Render 3: the final legend wording of the
300-topic Árvore. The PNGs in `png/` are render 3 (relations and shape are stacked frames, 2700 and 1800 px tall);
round 2's stay in `png-round2/`. I opened every frame of every mock, dark first, then light.

### 1. What changed, per mockup, and why

#### 1.1 Relations (Grafo dial, 11 and 40 neighbours, context panel)

- **One mark per neighbour.** At ≤12 the mark is a 16 px disc in the kind hue with the glyph knocked out in the sheet
  colour; a suggestion is the same disc hollow (2 px ring, glyph in the hue). At 13-40 an 8 px dot, hollow for a
  suggestion; no badges, no spokes except the selected one. *Why:* both critics' first MUST: two circles per
  neighbour inverted the hierarchy and made bubble wrap at 40.
- **Every mark exactly on its ring.** Crowding is resolved along the ring, column by column in angle order (same ring
  two radii + 4 px of arc, different rings one radius + 5 px); the largest move at 40 is 13.3 px along the ring, the
  nearest dots are 12 px apart. Leader-leader crossings and leaders over dots are checked. *Why:* the ±8 px radial
  step made the band unreadable (both critics).
- **Leaders** are 1 px solid `--thread` from the mark's edge to the label anchor (no dotted moiré).
- **Rings** shrank to 128 / 164 / 200 (full) and 112 / 144 / 176 (dense) so the label width floor rose to 186 px (full)
  and 206 px (dense): no one-word last lines (balanced wrap), 0 cuts at 11.
- **Bands:** dark unchanged (`--surface-hover`, `--surface-soft`); light alta band = `--border-subtle` #e3e8ee, média =
  `--surface-soft` (steps 1.12 and 1.10). The ring words sit on knock-outs of their band at 12 o'clock; the outer one
  reads "confiança baixa" at ≤12 (render 1 showed the free-standing "confiança" level with the "apoiam esta nota · 4"
  header); at density "confiança" stays above the disc, because leaders cross 12 o'clock there.
- **Centre card** 136×60: "VOCÊ ESTÁ AQUI" (Inter 12 caps, accent) over "esta nota" (serif 16/21); never cut.
- **Labels:** balanced wrap (the greedy line count at the narrowest width); meta names the leaf topic ("em Ajustes
  exponenciais e de potência"), "↗ <área>" for another branch, or nothing when the neighbour shares the centre's
  topic; meta wraps to two lines (split at " · ", no trailing separator) before any cut. At 40: one line when whole
  or when the cut keeps ≥5 words, else two balanced lines; 19 of 40 cut, 17 on two lines.
- **Kind headers** from one plural template ("apoiam esta nota · 4", "é exemplo desta nota · 1", "são exemplos desta
  nota · 4"); the readout and the key use the same table.
- **"Como ler"** draws its marks: disc + spoke "decidida", dashed "sugerida", a two-colour arc "arco = tipo de
  conexão", a band swatch "mais perto do centro, mais confiança"; footer "11 conexões diretas · 3 sugeridas · ↗ =
  outro ramo · Ver como lista".
- **Inspector (11):** title, path from the same neighbour record as the dial's meta (a generator check), "apoia esta
  nota · confiança alta (88%)", "você manteve em 3 nov." on its own line, the list twin wrapping titles to two lines
  (13/18), band word at the right; everything inside x 1007-1408. **Inspector (40):** "Leitura" sentence, kind × band
  table (13/7/4/5/8/3), "Sugestões no desenho · 5", "Nomes no desenho" in plain copy, the alta rows as a list, "Ver as
  40 em Conexões".
- **Context panel:** the small dial now has the same bands (rings 52 / 72 / 92, bands to 62 and 82) and marks each
  neighbour with an 18 px numbered disc (number knocked out; hollow for a suggestion), so number and mark are one
  thing; the list repeats the numbered disc + glyph + title. The note page's chips use explicit short forms ("4
  apoiam", "2 estendem", "1 é exemplo", "depende de 2", "1 relacionada", "1 contradiz"; render 1 showed "1 é exemplo
  d"). The navigator stays at 13 px with a word cut and "…".
- **Light exampleOf** #883159 → #6a3378 (plum), 8.91:1 on raised, 7.57 worst; it no longer reads as a second red.

#### 1.2 Árvore (30 and 300 topics)

The round-2 Árvore was a grid of equal grey boxes with bars. Round 3 gives it one visual idea: **the fill is the
share of the cell's notes that arrived in 7 days.**
- Three steps, `--viz-cell-0` (none), `--viz-cell-1` (under 15 %), `--viz-cell-2` (15 % or more). Render 1 used four
  steps; they read as one teal in dark (adjacent CIEDE2000 3.0-4.2 under CVD). The 7:1 name rule caps the top step
  (dark ink-1 on cell-2 7.06, light 7.19), so I measured: two steps over neutral reach ≥5.9 dark and ≥5.1 light
  (adjacent minimum under the four visions), four steps cannot. Render 2 confirmed: Modelos da curva, Medida de
  savings and O Alienista glow at 30; Métodos de pesquisa and its "mais 5" roll glow at 300, which is the headline.
- **Growth bars removed**; "+N" stays at the right end of each row (ink-1 on cell-2, else ink-2); a roll prints
  "+N no grupo". One encoding of the count, one of the share.
- **Outlines only where they mean something:** dashed `--border-strong` box = notes filed directly on the topic; 2 px
  accent inset = selected; 3 px accent bar + accent "aqui" pill = where you were. Rolls have no outline.
- **Type:** areas in serif only, 17/22 → 15/20 → 13/18, two lines, then "N notas" (never dropped); topics Inter 13/18 or
  12/16 at 550/500 with the count after the name and " · N subtópicos" when folded.
- **Rolls** always name a member: variants in order (head + "+N"; no head; no "+N"; neither); render 1 showed "mais 2:
  e mais 2 · notas diretas 9" under Medida de savings, now "mais 2: Ajustes exponenciais e de potência 12 /
  Replicações de Ebbinghaus 11 · notas diretas 9" (the generator errors on a roll that names nobody).
- **Glossary:** an área holds tópicos, a tópico holds subtópicos: kicker "Árvore · 412 notas · 5 áreas, 17 tópicos,
  8 subtópicos · +25 em 7 dias"; inspector "área · 7 tópicos, nenhum subtópico", "grande demais · 7 tópicos diretos;
  o limite é 6", meter "Tópicos diretos" with the over-limit segment solid `--warning`; table with the g-warn glyph.
- **Headlines from the growth field:** "Medida de savings recebeu 9 das 25 notas novas da semana"; at 300 "Métodos de
  pesquisa recebeu 60 das 212 notas novas da semana, 24 delas em Métodos bayesianos" (a check asserts it is the
  largest grower; the fixture's growth was rebuilt so sums reconcile: 212 = 30+25+30+60+20+25+8+14).
- **300 topics:** subtopics open only in the area of the path ("Subtópicos de Memória e aprendizagem · 30"); the
  legend says "48 tópicos e subtópicos pequenos estão em “mais N”"; a leading " · " never starts a wrapped key line.
- **Inspector (300):** "Avisos na árvore · 6" with "tópico em <área>" lines; "Notas novas por área, 7 dias" as seq-4
  bars on one scale (116 px max, so "+60" clears the swatch: render 1 had them touching), each with its cell swatch
  and share.

#### 1.3 Ramo

- **Fixture aligned** with the Árvore and the Grafo: Memória e aprendizagem 168, Modelos da curva do esquecimento 46,
  Medida de savings 14 (the selected note's subtopic), the same 11 connections.
- **Kind phrases about "esta nota"** in a right-aligned column ending at x 890, on the row's last line: "apoia esta
  nota", "contradiz esta nota", "esta nota depende de 2" on a collapsed topic; "esta nota" in the accent, and the
  selected row tagged "esta nota", so "esta" always points at one visible row. "sugerida" in ink-3 above the phrase.
- **Leaders 14 px** (phrase column to gutter); **ports** spread over the selected row's height in target order (no
  knot); arcs to x 914, bulge min(40, 10 + 0.12·Δy).
- **Accent only for the path and the selection:** "+k notas ›" in ink-2; "↑ Árvore inteira" in the header row.
- **Headline from the counts:** "Esta nota tem 11 conexões: 5 à vista, 4 em tópicos recolhidos e 2 fora deste
  ramo"; standfirst "A linha destacada liga a nota à raiz; cada arco leva a uma linha que diz o tipo da conexão."
- **Key draws its marks:** chevron boxes, dashed box, accent path, a dashed arc.

#### 1.4 Inbox diff

- **Drawn key, no lightness words:** swatches "trocam de tópico · ficam · ficam, com nome novo · sai · novo" and
  "altura = notas, mesma escala" (both critics' MUST: "faixa clara" was false in light).
- **Ribbons:** moved = `--viz-seq-3` with a 1 px sheet edge, drawn last; stay = `--viz-flow-stay` (dark
  `--surface-hover` 1.35, light `--thread` 1.45: quieter than round 2's dark `--thread`); the renamed topic's stay
  ribbon gets dashed seq-3 edges (1.5 px, 5-3) and the right label "renomeado".
- **Blocks:** rails 14 px; "sai" a 4 px hatch with a dashed outline; "novo" `--surface-selected` + 1.5 px accent.
- **Geometry:** left labels in a 200 px column (balanced, ≤2 lines), ribbons 348 px, "Δ notas" centred on the zero
  tick; kicker "Risco alto · estrutura · proposta do Jardineiro, ontem".

#### 1.5 Atlas (gated preview; about a fifth of the effort)

- Kicker "Atlas · prévia · 2.401 notas em 9 áreas · cada célula é uma nota" (the dots undercounted by 31 %).
- No note dots; a new note is its hexagon filled in `--viz-seq-4` (no rings), the growth hue of the other views and
  of the side table; legend "uma célula, uma nota" and "nota nova da semana"; the level-4 inset uses the same cell.
- Dark lands re-hued at the same two levels: prominent terracotta #6a4335, sea green #265451, violet #51476c (were
  olive, slate, rose: one khaki family); light follows (#e9baa9, #9ecdc9, #c7bfea). Cross-level ≥1.309 dark / ≥1.315
  light; ink-1 on lands ≥7.03 / ≥7.54.
- Callouts prefer the sea beside or above their coast (+60 score penalty below the land); no dot at a leader's end.

### 2. Critic items and dispositions

Legend: **A** accept, **AF** accept in another form, **R** reject. "Pr" = product critic, "DV" = dataviz critic.

#### 2.1 MUST FIX

- **Pr 1 / DV 2 two circles per neighbour; density collapse:** A: disc-is-glyph at ≤12 (Pr), dot only and no spokes at
  13-40 (DV)
- **Pr 2 / DV 2 dots off their rings:** A (Pr's stricter form): exactly on the ring, spacing along it ≥12 px; DV's ≤4 px
  jitter not needed
- **Pr 3 / DV 4 meta cut, widows:** A: leaf topic, "↗ <área>", omitted for the same topic, two lines before a cut;
  balanced wrap
- **Pr 4 40 titles cut to the subject:** AF: Pr's option (b) with a two-line fallback; 19 of 40 cut, one keeps 4 words
  (§4)
- **Pr 5 list twin truncates:** A: two lines at 13/18, band word right
- **Pr 6 inspector overflow:** A: kind line + "· confiança alta (88%)", "você manteve…" on its own line, a container
  check
- **Pr 7 / DV 3 card cuts the title:** A in Pr's form ("VOCÊ ESTÁ AQUI" / "esta nota"); R DV's noun-phrase title (needs
  a parser, not deterministic)
- **Pr 8 light bands too faint:** AF: DV's tokens (alta `--border-subtle`, média `--surface-soft`); R Pr's
  `--border-strong` rings and new #dde4ec
- **Pr 9 Árvore growth two ways:** AF: one count ("+N" at the row's end, "+N no grupo" on rolls) and the share as fill;
  bars gone
- **Pr 10 bars saturate:** AF: moot on the chart (no bars); the inspector's bars scale to the view's maximum
- **Pr 11 / DV 7 headline subject mute:** A: "N notas" never dropped, serif 17 → 15 → 13; R the seq-4 edge bar (the hot
  fill and "+60" mark it)
- **Pr 12 / DV 10 false diff legend:** A: drawn swatches, no lightness word
- **DV 1 chart contradicts readout:** A: one neighbour record feeds meta and path; a generator check
- **DV 5 light exampleOf = wine red:** AF: #6a3378 plum; the critics' violets (#7d2f9a, #8a3a9e) fall to deutan
  CIEDE2000 5.1 / 5.6 against extends, under the ≥8 kind floor (spec D21) and their own ≥9.7 condition; plum gives 11.0
- **DV 6 topic glossary:** A: área → tópicos, tópico → subtópicos everywhere; kicker split
- **DV 8 dashed means two things:** A: dashed only for direct notes; rolls without outline (head "mais N:" in ink-1 550,
  not caps)
- **DV 9 Ramo wording reverses:** AF: "apoia esta nota" with "esta nota" in the accent and the selected row tagged "esta
  nota" (DV + Pr P13)
- **DV 11 Atlas dark muddy, triple texture:** A: no dots, new notes as seq-4 cells (Pr P18, not DV's ink-1 centre), dark
  lands re-hued
- **DV 12 Atlas kicker, Música callout:** A kicker; AF callout: no leader dot, placement prefers beside/above; still in
  the sea below (§4)

#### 2.2 Polish, product (P1-P25)

- **P1 exampleOf violet:** AF: #6a3378 (see DV 5)
- **P2 selected ring blurs with supports:** A: the accent ring sits at mark radius + 3 over its band colour (a 2 px gap)
- **P3 clock numbers ≠ dot position:** AF: the number is inside the mark (numbered discs)
- **P4 ragged three-line labels:** A: balanced wrap
- **P5 fixture mismatch:** A (see DV 1)
- **P6 mixed type in the area column:** A: serif only
- **P7 wording, one-line legend:** A wording; AF legend: two lines at 1440 because it now draws swatches
- **P8 subtopic column of rolls at 300:** A: subtopics only in the path's area
- **P9 hatched meter segment:** A: solid `--warning`
- **P10 large empty "notas diretas" box:** R: its height is its 27 notes on the one scale; shrinking or merging would
  lie
- **P11 Ramo legend glyphs:** A: drawn chevron boxes
- **P12 arc bundle:** A: ports over the selected row
- **P13 "2 · esta depende":** A: "esta nota depende de 2"
- **P14 Ramo headline:** AF: "Esta nota tem 11 conexões: …" ("Esta nota", since the title is the inspector's)
- **P15 fixture naming:** A
- **P16 empty top-left:** A: crumb in the header row; root column kept
- **P17 Atlas dots:** A
- **P18 new-note rings:** A: seq-4 cells
- **P19 dark lands:** AF: re-hued at the same levels instead of raising chroma
- **P20 Música callout:** AF: no dot; inside placement does not fit at 12 px (§4)
- **P21 Atlas headline about orientation:** Deferred: the Atlas is gated and capped at a fifth of the effort
- **P22 ribbons ≥360 px:** AF: 200 px label column, ribbons 348 px (what fits with 14 px rails and the Δ column)
- **P23 invisible rename:** A: dashed seq-3 edges; "renomeado" tag right of the name (not a leading "renomeado:")
- **P24 "sai" hatch, 24 px minimum:** AF: 4 px hatch in `--border-strong`; R the minimum height (breaks the one scale)
- **P25 "Risco alto", Δ header:** A

#### 2.3 Polish, dataviz

- **Grafo key swatch, stray separator:** A: drawn arc swatch; a " · " never starts or ends a wrapped key line
- **Kind headers plural:** A: one template
- **F2 engineer copy; list under counts:** A
- **F1 short spokes under badges:** Moot: badges gone
- **F3 number ticks:** Superseded: numbers inside the marks
- **Árvore two growth encodings, break mark:** A (see Pr 9)
- **Árvore area names switch family:** A
- **Collapsed subtopics invisible:** A: " · 7 subtópicos" on the row
- **Readout ▲ vs ⚠:** A: g-warn
- **Árvore light: 1 px cell outlines:** R: the cell steps (1.12 / 1.33 / 1.83 on white) and 2 px gaps hold the columns;
  the brief asked for fewer outlines
- **Ramo long leaders:** A: phrase column, leaders 14 px
- **Ramo arc knot:** A: ports
- **Ramo accent on "+k notas":** A: ink-2 with "›"
- **Ramo legend bullets:** A
- **Ramo suggestion unmarked:** A: "sugerida"
- **Ramo empty quadrant:** A
- **Diff ribbon crossings:** A: 1 px sheet edge on moved ribbons
- **Diff rails, "novo" fill:** A
- **Cross-mock fixture drift:** A

#### 2.4 Where the critics disagreed, and my choice

- **Card:** Pr "esta nota" vs DV a noun-phrase title. Pr: deterministic, never cut, the title is the headline.
- **Density:** Pr "exactly on the ring" vs DV "≤4 px jitter". Pr: the along-ring spread fits at 40 (max 13.3 px).
- **Light bands:** Pr new `--viz-band-strong` and `--border-strong` rings vs DV `--border-subtle` alias. DV: no new
  value, and 3.74:1 rings would compete with the spokes.
- **Light exampleOf:** neither violet keeps the CVD floor against extends (deutan 5.1 / 5.6); plum #6a3378 does (11.0;
  light kinds overall deutan 10.8, protan 12.2, tritan 11.3).
- **40-neighbour labels:** Pr's two options; (b) with a two-line fallback, since (a) shrinks the rings further.
- **Ramo words:** DV "apoia a nota" vs Pr "esta nota depende de 2". Both: "esta nota" in the accent tied to the tagged
  row.
- **Atlas new notes:** Pr seq-4 cell vs DV ink-1 centre. Pr: it agrees with the growth hue and adds no texture.
- **Árvore growth:** Pr per-view bars vs DV bars with a break legend. Neither: the round-3 brief asked for one visual
  idea, so the share became the fill and the bar left (D-V7 revised).

#### 2.5 D-V decisions changed (all marked "round 3" in `design.md`)

D-V4 (cell steps inside the ramp's hue), D-V6 (marks on the ring, bands, axis word), D-V7 (fill = share of new notes;
revises round 1's rejection of growth-as-fill: names keep ≥7:1 on every step), D-V8 (kind phrases column), D-V10
(stay ribbon token, renamed edges, drawn key), D-V11 (balanced wrap), D-V12 (plural template, depth glossary, short
forms, mixed-direction header falls back to the kind noun). Hue still means only the six kinds; the cyan cells and
seq-4 Atlas cells are ordered quantities on the ramp; the accent marks only you and selection; no runtime opacity;
all layouts remain pure functions.

### 3. My scores (1-5; dark, then light)

| Mock | Useful | Beautiful | Intuitive | Professional | Colour + composition |
| --- | --- | --- | --- | --- | --- |
| Relations (F1 11, F2 40, F3 panel) | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 |
| Árvore (F1 30, F2 300) | 5 / 5 | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 |
| Ramo | 5 / 5 | 4 / 4 | 5 / 5 | 5 / 5 | 4 / 4 |
| Inbox diff | 5 / 5 | 4 / 4 | 5 / 5 | 5 / 5 | 4 / 4 |
| Atlas (gated preview) | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 |

Per frame: Relations F2 is the weakest frame (beautiful 4 by a margin: the dial is calm, but its edges are dense and
the leaders quiet); F3 is a clean 4. Árvore F1 and F2 both 4 on beauty: the hot cells give the picture a subject;
dark is the stronger theme. Atlas usefulness 4 is for a preview: the new-note cells now show where the week landed,
which supports its headline, but its value stays orientation.

### 4. What I could not fix

1. **Dense dial cuts:** 19 of 40 labels are cut; one ("O esquecimento em Borges…") keeps 4 words, under Pr's 5-word
   bar, because its column ran out of height and baixa labels go to one line first.
2. **Atlas:** the "Música e teoria musical" name still sits in the sea below its coast (no inside position fits at
   12 px); P21's orientation headline is deferred.
3. **Árvore:** two steps above neutral is the ceiling under the 7:1 name rule; the 15 % boundary is my choice for the
   fixtures. On cell-2 in light the selected inset (accent 3.16) and ⚠ (3.71) sit near the 3:1 mark floor.
4. **Diff:** ribbons 348 px, not ≥360; "sai" blocks keep their true height (no 24 px minimum).
5. **Not drawn or not verified:** the 960 px and compact variants, the en locale, a sector whose edges point both ways
   (spec D7's direction words; design D-V12 now says the header falls back to "apoio · 4"), the unknown-confidence
   mark, Ramo at 40 topics (T216's first 0.5 d), CVD-simulated renders (the CVD numbers are computed, not viewed).

### 5. Spec sync

Statements in `.cache/f6/spec-final.md` and `.cache/f6/f6-decisions.md` that round 3 makes false, with replacement
text. I edited neither file. Line numbers are at the time of writing.

#### 5.1 `spec-final.md`

1. **:223-224** "Árvore becomes a neutral icicle with named rolls and a growth bar" → "Árvore becomes an icicle whose
   cells show the week's share of new notes, with named rolls and "+N"".
2. **:460** "exampleOf `#f4b9ee`/`#883159`" → "exampleOf `#f4b9ee`/`#6a3378`".
3. **:461** "protan 10.1/11.0, tritan 8.5/9.7" → "protan 10.1/12.2, tritan 8.5/11.3" (light deutan stays 10.8, now
   contradicts/dependsOn).
4. **:464-466** "one sequential ramp `--viz-seq-1..5` (cyan, ending in the accent) for growth and moved notes, one loss
   pair `--viz-loss-1..2` (design §3.3). Atlas lands `--viz-land-1..6` (design §3.4, round 2) are added only with an
   Atlas go (D12)." → "one sequential ramp `--viz-seq-1..5` (cyan, ending in the accent) for growth, moved notes and
   the Atlas's new-note cells; the Árvore's cell steps `--viz-cell-0..2` (a neutral and two steps of the ramp's hue,
   held at ≥7:1 under names); one loss pair `--viz-loss-1..2`; the aliases `--viz-band-1..2` (dial bands) and
   `--viz-flow-stay` (stay ribbons), which point at F5 tokens per theme (design §3.3, round 3). Atlas lands
   `--viz-land-1..6` (design §3.4, round 3 hues) are added only with an Atlas go (D12)."
5. **:480-481** and **:3567** "light kind words reach 5.42-8.07:1" → "light kind words reach 5.42-8.91:1".
6. **:497** "design §5.1 "Encoding (round 2)", "Layout" and "Density" bind" → "design §5.1 "Encoding (round 3)",
   "Layout", "Density" and "Readout" bind".
7. **:498-503** (the "In words" sentence) → "In words: a centre card "Você está aqui · esta nota" (the full title is the
   headline); sectors clockwise from 12 o'clock by kind in the order apoia → estende → exemplo → depende → relacionada
   → contradiz, each with a sector arc in its hue and a header (glyph + plural kind phrase + count); a banded disc whose
   three rings carry confidence alta/média/baixa, each mark exactly on its ring, the ring words at 12 o'clock; at ≤12 a
   neighbour is a disc in the kind hue with its glyph knocked out and a spoke weighted by band, at 13-40 an 8 px dot
   with no spoke; a suggestion is hollow (and its spoke dashed at ≤12); the meta line "em <leaf topic>", "↗ <área>" in
   another branch, or nothing for the centre's own topic; the selected neighbour gets an accent spoke, an accent ring
   and an accent bar on its label."
8. **:514** "The sector header uses the kind noun and count ("apoio · 4")" → "The sector header uses the plural phrase
   when every edge in the sector points the same way ("apoiam esta nota · 4"), else the kind noun and count ("apoio ·
   4")".
9. **:518-519** "each dot sits where its label's ray meets its band's ring, so leaders continue their spokes and cannot
   cross" → "each mark sits where its label's ray meets its ring and is then spread along that ring (never off it);
   leaders run from the mark to the label and are checked: none crosses another or passes over a mark".
10. **:520** "13-40 smaller rings, one line cut at a word" → "13-40 smaller rings, one line when whole or when the cut
    keeps ≥5 words, else two balanced lines, cut at a word".
11. **:525-526** "the record's small dial (rings 46/66/86, unchanged in round 2) with clock numbers 1-12 and one named
    row per number" → "the record's small dial (rings 52/72/92 with the Map dial's bands, round 3) whose marks are
    numbered discs 1-12 in the kind hue, and one named row per number with the same disc".
12. **:530-533** (round 2's open checks) → "Round 2's open checks are answered in `round3-notes.md` (§1.1): badges and
    non-selected spokes are gone at 13-40, marks sit exactly on their rings, light bands use `--border-subtle` /
    `--surface-soft`, and labels are ≥186 px (≤12) and ≥206 px (13-40). Both critics score the round-3 PNGs at gate
    V0 before T212, T213 or T216 starts".
13. **:571-583** (D9) → "**D9. Árvore stays an icicle; its fill is the week's share of new notes; named rolls and
    "+N".** Design D-V7 and §5.2 (round 3): cells `--viz-cell-0` (nothing new in 7 days), `--viz-cell-1` (under 15 %),
    `--viz-cell-2` (15 % or more), from the part's `newThisWeek` in `topics.shape`, F5 D20 as amended 2026-11-20: `topicNewItemsSql`, `topicWindowStartSql`; `topics.history` only for the sparkline; "+N" at each row's right end ("+N no grupo" on a roll); no
    growth bar; outlines only for direct notes (dashed), selection (accent inset) and where you were (accent bar,
    "aqui"); a cell whose drawn height is under 14 px joins a named roll that always names at least one member; areas
    in serif 17 → 15 → 13 with "N notas" never dropped; topics with their count and " · N subtópicos" when folded;
    at 300 topics subtopics open only in the path's area; … (hoist, readout with "7 tópicos diretos", a Meter whose
    over-limit part is solid `--warning`, sparkline, Home strip, context panel as before). *Rejected:* growth bars
    plus fill (two encodings of one fact); four steps (too close under the 7:1 name rule); the `--object-topic` tint.
    *Revises:* the round-1 rejection of growth as a fill (names keep ≥7:1 on every step)."
14. **:586-590** (D10) "columns Ramo · Tópicos · Subtópicos · Notas … "+k notas" in accent … with glyph + kind word
    beside each row; "2 · esta depende" on a collapsed topic" → "columns ↑ Árvore inteira · Tópicos · Subtópicos ·
    Notas · Conexões … "+k notas ›" in `--text-secondary` … with glyph + kind phrase in a right-aligned column beside
    the arc gutter ("apoia esta nota"; "esta nota depende de 2" on a collapsed topic), the selected row tagged "esta
    nota", arcs leaving from ports spread over the selected row".
15. **:609** "moved notes as `--viz-seq-3` ribbons drawn last over `--thread` stay ribbons; a leaving topic hatched with
    a dashed outline" → "moved notes as `--viz-seq-3` ribbons with a 1 px sheet edge, drawn last over
    `--viz-flow-stay` stay ribbons; a renamed topic's stay ribbon with dashed seq-3 edges; a leaving topic in a 4 px
    hatch with a dashed outline; 14 px rails; a key that draws every form".
16. **:1724-1725** (3.5) "new `--viz-seq-1..5`, `--viz-loss-1..2` (values from design §3.3, copied exactly); no new
    surface or text tokens" → "new `--viz-seq-1..5`, `--viz-loss-1..2`, `--viz-cell-0..2` and the aliases
    `--viz-band-1..2`, `--viz-flow-stay` (values from design §3.3, copied exactly); no new surface or text tokens".
    Add rules: `vizCellNames` (`--text-primary` ≥7:1 on each `--viz-cell-*`) and `vizCellSteps` (adjacent steps
    CIEDE2000 ≥5 under normal, deutan, protan and tritan).
17. **:2060** (A12) "§5.1 … dots ≥8 px, … no glyph touching a glyph, dot or card, no leader crossing; §5.2 child sums,
    "+N" agrees with the bar" → "§5.1 … marks ≥8 px, every mark on its ring, no leader crossing a leader or passing
    over a mark; §5.2 child and growth sums, fill step, "+N", headline and readout from one field, names ≥7:1 on
    every step".
18. **:2153-2154** "and `round2-notes.md` as a second annex" → "`round2-notes.md` as a second annex and
    `round3-notes.md` as a third".
19. **:2157** and **:3372** "the two critics score the round-2 PNGs" → "the two critics score the round-3 PNGs
    (`final/png/`; round 2's in `png-round2/`)"; :3372 "answer the open checks of `round2-notes.md`" → "check
    `round3-notes.md` §4".
20. **:2572-2573** (T197) "add `--viz-seq-*`, `--viz-loss-*`" → "add `--viz-seq-*`, `--viz-loss-*`, `--viz-cell-*`,
    `--viz-band-*`, `--viz-flow-stay`".
21. **:2626-2629** (T200) "the dial's curve-hugging two-column sweep (design §5.1 round 2)" → "the dial's curve-hugging
    two-column sweep with the along-ring spread and balanced wrapping (design §5.1 round 3)"; tests "on a round-2
    fixture" → "on a round-3 fixture".
22. **:2891** (T212) "design §5.1 "Encoding (round 2)"" → "design §5.1 "Encoding (round 3)""; **:2908** "Round 2's three
    open checks were answered at V0" → "Round 3's open items (`round3-notes.md` §4) are checked at V0".
23. **:2923** (T213) "rewritten for the ink ranks" → "rewritten for the `--viz-cell-*` steps"; **:2927** "replaced by an
    ink rank" → "replaced by the `--viz-cell-*` step"; **:2932** "the "mais N:" head drops when it would leave fewer
    than two names" → "a roll tries head and "+N", no head, no "+N", neither, and always names a member"; **:2934**
    "growth bar width cap" → "the fill step boundaries (0, under 15 %, 15 % or more)".
24. **:3508** (risk 10) "round 2's three open checks answered at V0" → "round 3 removed badges and non-selected spokes
    at 13-40 and put every mark on its ring; the critics score it at V0".
25. **:3585** (item 25) "round 2 binds" → "round 3 binds"; **:3721** "(round 2's geometry binds)" → "(round 3's geometry
    binds)".

#### 5.2 `f6-decisions.md`

1. **:58** (D6) "exampleOf #f4b9ee/#883159" → "exampleOf #f4b9ee/#6a3378"; "`--viz-seq-1..5`, `--viz-loss-1..2`" →
   "`--viz-seq-1..5`, `--viz-loss-1..2`, `--viz-cell-0..2`, aliases `--viz-band-1..2` and `--viz-flow-stay`".
2. **:59** (D7) "small dial 46/66/86, clock numbers 1-12" → "small dial 52/72/92 with bands, numbered discs 1-12";
   "Geometry, rings and density from design §5.1 round 2" → "… round 3"; "suggestions dashed and hollow" →
   "suggestions hollow (dashed spokes at ≤12; no spokes at 13-40 except the selected one)"; "round 2's open checks
   answered at V0" → "round 3's open items checked at V0"; add "a sector header uses the plural phrase when its edges
   share a direction, else the kind noun".
3. **:61** (D9) "a neutral icicle with named rolls (judged by drawn height <14 px, design §5.2 round 2), a seq-4 growth
   bar and "+N"" → "an icicle whose fill is the week's share of new notes (`--viz-cell-0..2`: none, under 15 %, 15 % or
   more), named rolls (drawn height <14 px; a roll always names a member), "+N" at the row's end"; rationale
   "Rejected: growth as a fill under labels (contrast); the topic tint." → "Rejected: growth bars plus fill; four
   steps; the topic tint. Round 3 revises round 1's rejection of growth as a fill (names keep ≥7:1)."
4. **:62** (D10) "(columns Ramo · Tópicos · Subtópicos · Notas)" → "(columns ↑ Árvore inteira · Tópicos · Subtópicos ·
   Notas · Conexões)"; add "kind phrases about "esta nota" beside the arc gutter".
5. **:176** (V0) "round 2 recorded … score the round-2 PNGs (dark first) ≥4 and answer `round2-notes.md`'s open checks"
   → "rounds 2 and 3 recorded … score the round-3 PNGs (dark first) ≥4 and check `round3-notes.md` §4".

D11, D17 and D21 stay true (D21's kind CVD floors hold: light normal 14.0, deutan 10.8, protan 12.2, tritan 11.3).

## Annex D. Round 4 notes (from `round4-notes.md`)

The design lead's notes for round 4 (2026-11-14). The text is unchanged and its headings are one level down.
Gate V0's critics check its §5.

Inputs: `critic-round3-dataviz.md`, `critic-round3-product.md`, `round3-notes.md`, `design.md` (round 3) and the
round-3 renders (copied to `png-round3/` before any change). Scope: the scores under 4 (Árvore only: dataviz useful,
beautiful and professional 3; product intuitive and colour + composition 3), every MUST FIX (dataviz A, B, C; product
N1, N2, N3) and the cheap polish on the other mockups where it did not move a passing layout. The Atlas got one item.

Method: generators changed in `final/`, `node gen-mocks.mjs` (0 defects in all five files, last run before render 4),
`node gen-colours.mjs` (exit 0), then `render.sh`; frames cut with ffmpeg in the session scratchpad and read at full
size, dark first, then light. **Renders used: 4 of 4.** Renders 1-3 found and fixed: inline area lists drawn in the
serif and at 15 px (runs inherited the area name's family and size), a gap before same-line lists (two `<text>`
elements), the ⚠ glyph placed after the 3 % measuring margin, a two-line roll naming one member, a colon before a list
that moved to the next line, and the Atlas callout still below the map (the first fitting variant won). Render 4 is the
final state in `png/`; nothing changed after it except comments and one print line in `gen-colours.mjs`.

### 1. What changed, by mockup

#### 1.1 Árvore (`gen-shape.mjs`, `gen-common.mjs`, `gen-colours.mjs`)
- **Every drawn part shows its own growth (MUST A, N1).** A row, a roll and a direct-notes box each take the fill step
  of their own share (Σ new ÷ Σ notes) and print their own "+N"; a roll says "+N no grupo", or "+N" when the words
  would push its only named member out (F1: the Ajustes / Replicações roll prints "+2"). A grown part is never
  cell-0. Checks added: grew but step 0; "+N" not printed; Σ printed "+N" of a row's parts = the row's "+N"; Σ notes
  likewise; the areas' printed "+N" = the kicker's (+25, +212). F1 now shows "+1 no grupo" on the Sílabas roll and "+2"
  on the Ajustes roll; the 2 of 11 that were nowhere are printed.
- **A row whose children would all fall into one roll names them itself.** The roll is not drawn; the row spans to the
  right edge with " · N tópicos" / " · N subtópicos" and the list ("Fermentação  27 notas · 1 tópico: Fermentação lática
  15 · notas diretas 12"; F2 Prática de recuperação, Fermentação, Filosofia da mente, Música). The fill can no longer
  disagree with a parent, because there is no separate child box.
- **The loud boundary (N2).** Dark `--viz-cell-1` #06404a → #193233 (teal-grey). Contrast 0→1 1.34 → 1.12 and 1→2
  1.34 → 1.59, so the 15 % boundary is now the step the eye sees; in F2 dark only the Métodos de pesquisa band glows
  (render 4), in F1 the three hot cells (Modelos da curva, Medida de savings, O Alienista). Light unchanged.
- **One roll form (dataviz polish, product N1 order).** Members in size order, " · ", then "e mais N", then "notas
  diretas N"; no "mais N:" head anywhere. Lines 16 px, or two lines of 14 px in a 28-32 px roll.
- **"tópico" counts only topics (MUST B, N3).** F2 stats: "3.000 notas · 38 tópicos · 254 subtópicos · +212 em 7
  dias"; F1 footer "Todas as 30 linhas da árvore estão em Só tabela."; table head "Área, tópico ou subtópico"; the F2
  legend "28 tópicos pequenos aparecem juntos, em ordem de tamanho" (10 rows + 19 in 5 rolls + 9 named in area rows =
  38, checked).
- **Headline subject is a row (A1).** The 300 fixture's Métodos de pesquisa was rebuilt: Métodos bayesianos 104 notas,
  +24, 7 subtópicos (it carries the area's size warning); Desenho experimental 82 +8, Estatística inferencial 64 +14,
  Métodos qualitativos 50 +9, Visualização de dados 25 +3, Questionários 15 +2 (sums 340 / +60 unchanged; 300 nodes
  unchanged). Generator check: the headline's topic is a row. Real data: if it would roll, the clause drops.
- **Type.** One serif size per frame for areas (15/20 in both frames; "Métodos de pesquisa" is 181 px at 17 against a
  174 px column); rows under 22 px set 12/16 centred, 13/18 above; minimum named row 16 px (was 14). "N notas" always
  ("27 notas", A5). Names, counts and separators as one `<text>` with runs, so no gap before a separator (A2).
- **Key.** Swatches 16×10 with a 1 px `--thread` outline ("nenhuma" now shows in dark); "onde você estava, e o caminho
  até lá" beside the bar and the "aqui" pill; F1 key one run "altura = notas · cor = parte das notas que chegou em 7
  dias:". Meter "7 · limite 6" (A4). Inspector warning one run.

#### 1.2 Grafo dial (`gen-relations.mjs`, `gen-common.mjs`)
- Leaders at 13-40 in the new alias `--viz-leader` (MUST C): dark #56647a 2.79 / 2.39 / 2.07 on sheet / média / alta,
  light #95a1b2 2.62 / 2.33 / 2.13 (the critic's #9aa6b6 gives 2.00 on alta, on the floor). ≤12 keeps `--thread`.
- Standfirst counts decided connections as facts and suggestions apart (R1): F1 "Apoiada por 3 notas e ligada a 2
  outros ramos (↗); 3 sugestões aguardam decisão: 1 apoio, 1 exemplo, 1 contradição."; F2 "Apoiada por 11 notas e
  contradita por 1; 5 sugestões aguardam decisão: 2 apoios, 1 exemplo, 2 contradições." Footer "11 conexões, 3 delas
  sugeridas".
- "esta nota depende de 5" (no " · " inside the phrase); the readout's kind line as one run; "O título inteiro está
  na lista abaixo."; Murre e Dros is média in both frames (its alta place went to "Replicações online…"); the key's band
  swatch is a 30×11 three-step strip.
- Geometry unchanged and re-measured: F1 leaders max 128.6 / median 60.0, 0 cut, labels 186-224 px; F2 max 132.8 /
  median 61.1, 19 cut (shortest keeps 4 words), 17 two-line.

#### 1.3 Ramo (`gen-branch.mjs`)
- "esta nota" inside the phrases in `--text-secondary`; the accent stays on the selected row's tag, bar and path (B1).
- "sugerida" always on the line above its phrase (B2): a suggested collapsed topic puts its phrase on a second line.
- Arcs fan out: per side, each bulge ≥5 px more than the next nearer one (the dataviz critic asked ≥4); max 56.6 px,
  checked inside the sheet. The glyph sits 4 px before the rendered phrase.

#### 1.4 Inbox diff (`gen-diff.mjs`, `gen-common.mjs`)
- Tags "novo" and "renomeado" at 400 in `--text-secondary` (the accent outline marks the new block); the key's "ficam"
  swatch with a 1 px `--thread` outline; the "sai" hatch strokes in `--text-tertiary` (D2).

#### 1.5 Atlas (`gen-atlas.mjs`)
- Callout placement: every candidate (offsets 22 / 34 / 48 px, one or two lines, every size) competes on one score
  with a 400 penalty for the lower half; "MÚSICA E TEORIA MUSICAL" now sits on two lines in the sea left of its coast
  (x ≈ 190-308, y ≈ 738-770) instead of at the frame's bottom edge.

### 2. Colour searches

**Dark cell-1** (sheet #171e28, cell-0 #1d2632, cell-2 #01555d; contrast 0→1 / 1→2; CIEDE2000 0→1 and 1→2 as normal
/ deutan / protan / tritan; name contrast `--text-primary`):

| Candidate | 0→1 | 1→2 | ΔE 0→1 | ΔE 1→2 | names | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| #06404a (round 3) | 1.34 | 1.34 | 14.4/6.3/7.3/11.5 | 7.3/5.9/6.8/6.8 | 9.43 | loud edge at 0→1 |
| #14303a (product critic) | 1.10 | 1.62 | 8.0/2.2/3.0/7.1 | 13.8/9.9/11.3/12.2 | 11.46 | fails CVD floor 5 |
| **#193233 (chosen)** | 1.12 | 1.59 | 11.5/5.4/6.6/6.5 | 12.7/11.2/12.1/12.2 | 11.23 | floor kept, 1→2 loud |
| #253842 (blue-slate) | 1.25 | 1.43 | 7.4/5.1/5.5/6.6 | 13.8/7.3/8.7/11.1 | 10.07 | second hue, weaker 1→2 |
| #2b3232 (grey) | 1.17 | 1.53 | 8.4/8.0/7.9/5.0 | 16.9/12.1/12.4/17.3 | 10.81 | on the floor, no hue |

The product critic's "1→2 ≥ 1.5 × 0→1 in CIEDE2000" holds for #193233 under deutan, protan and tritan (2.07 / 1.82 /
1.88), not under normal vision (1.10). Their contrast target (1→2 ≥ 0→1) holds: 1.59 against 1.12. Only the grey
reaches 1.5× in normal vision (2.0), and at the cost of the CVD floor and of "under 15 %" reading as a lighter "none".

**Leader:** dark #56647a as proposed; light #95a1b2 instead of #9aa6b6 (2.13 vs 2.00 on alta, 2.26 on selected).

**Atlas lands (T1 and the dataviz sixth hue):** a deep blue at the quiet level (#2f3d4b, #2a3c55) falls to CIEDE2000
0.6-3.6 against the petrol land under deutan, and the exhaustive triplet search still ranks ochre / grey sage / petrol
first (minimum 9.9). Kept; design §3.4 records it.

### 3. Critic items and dispositions

#### 3.1 Dataviz critic (`critic-round3-dataviz.md`)
| Item | Disposition |
| --- | --- |
| MUST A roll fill contradicts growth | Accepted, extended: each part's own share and "+N"; lists in rows (§1.1) |
| MUST B "300 tópicos" | Accepted in another form: "3.000 notas · 38 tópicos · 254 subtópicos · +212 em 7 dias" |
| MUST C faint leaders at 13-40 | Accepted: `--viz-leader`, light value changed to #95a1b2 (§2); kept 1 px solid |
| Grafo kind line gap | Accepted: one run |
| Grafo "esta nota depende de · 5" | Accepted: "esta nota depende de 5" |
| Grafo "sugerida" first on the meta line | Not done: polish on a passing mock; moving it reruns the label sweep (§5) |
| Grafo F2 lower-sector leaders parallel | Not done: still 8-10 px apart in the lower sectors (§5) |
| Árvore area names change size | Accepted: one size per frame (15/20 in both) |
| Árvore 18-20 px rows touch edges | Accepted: 12/16 centred under 22 px; minimum row 16 px |
| Árvore "nenhuma" swatch invisible | Accepted, other token: 1 px `--thread` outline on all key swatches |
| Árvore one roll form | Accepted in another form: no head at all; "e mais N" at the end when a member is unnamed |
| Árvore path bars not in key | Accepted: "onde você estava, e o caminho até lá" |
| Árvore F2 key line gap | Accepted: one run |
| Árvore dark 1→2 step 1.34 | Accepted via N2: 1.59 |
| Ramo "sugerida" above/below | Accepted: always above |
| Ramo arc cable | Accepted: bulges step ≥5 px per side |
| Ramo column of "esta nota" slogans | Accepted in the product critic's form (B1): ink-2 in the phrase, no column head |
| Ramo empty quadrant | No action (agreed) |
| Diff "novo" in accent | Accepted |
| Diff "ficam" swatch | Accepted: `--thread` outline |
| Atlas Música callout | Accepted (§1.5) |
| Atlas grey-olive lands, sixth hue | Rejected with reason (§2); gated |
| Atlas fixture alignment | Deferred to before any go |

#### 3.2 Product critic (`critic-round3-product.md`)
| Item | Disposition |
| --- | --- |
| N1 rolls and parents disagree | Accepted (with MUST A); "+N" is never dropped; checks as asked |
| N2 dark loud edge on the wrong boundary | Accepted, option (a) with #193233 instead of #14303a (CVD, §2) |
| N3 "tópicos" counts two things | Accepted: stats split; footer "Todas as 30 linhas da árvore estão em Só tabela." |
| R1 suggestions counted as facts; footer | Accepted: suggestions apart, by kind; "11 conexões, 3 delas sugeridas" |
| R2 keep `--thread`, hover leader stronger | Rejected for the dataviz form (`--viz-leader`): a capture has no hover |
| R3 "média" knock-out | Not done (§5) |
| R4 "depende de · 2" | Accepted |
| R5 Murre e Dros band drift | Accepted: média in both frames |
| R6 band swatch is a dot | Accepted: 30×11 three-step strip |
| R7 kind line gap; "no leitor de tela" | Accepted both |
| A1 headline topic inside a roll | Accepted, lifted as a row (fixture) plus the real-data rule (clause drops) |
| A2 floating separator in the key | Accepted: one run |
| A3 thin rows, 18 px minimum | Accepted in another form: 16 px minimum with 12/16 type (§3.3) |
| A4 "7 de 6" | Accepted: "7 · limite 6" |
| A5 inline area counts | Accepted: always "N notas" |
| B1 accent repeated in phrases | Accepted |
| B2 "sugerida" position | Accepted |
| B3 top-align the tree | Rejected: centred parents read as a tidy tree; the dataviz critic accepts the quadrant |
| D1 key row spacing | Not done (§5) |
| D2 hatch weak | Accepted: hatch in `--text-tertiary`; "sai" stays the primary cue |
| T1 re-hue dark Memória land | Rejected with reason (§2); gated |
| T2 trail and pin share seq-4 cyan | Not done; gated, before any go |
| T3 Música callout | Accepted (§1.5) |

#### 3.3 Where the critics disagree
- **Dense leaders:** dataviz (a stronger alias, ≥2:1) over product (hover-only emphasis), because the band must read
  from the static picture and the greyscale capture.
- **Dark cell-1:** product's option (a) in my value; the dataviz critic accepted round 3's step as is, but the product
  critic's five-second test is the owner's test.
- **Roll head:** dataviz wanted "mais N:" whenever a member is unnamed; product wanted the head dropped first. Neither
  head survives: the list ends with "e mais N", which says the same thing in one form and costs no width.
- **Row minimum:** dataviz 12/16 under 22 px (or a 22 px threshold), product 18 px. I take dataviz's type rule with a
  16 px floor: seven parts in the two frames are drawn 16-18 px tall, and an 18 px floor would roll six of them
  (Métodos bayesianos, the headline's topic; Repetição espaçada, Machado de Assis and Pasteur in F2; A Cartomante and
  the "notas diretas · 14" box in F1; the seventh is the protected "aqui" cell, Medida de savings, 16.1 px). At 1× in
  render 4 the 12 px type in a 16 px row does not touch its edges.
- **Swatch outline:** dataviz named `--border-subtle` for the Árvore and `--thread` for "ficam"; one token for every
  key swatch (`--thread`, 1.65 / 1.45 on the sheet).

### 4. My scores (render 4; dark | light)

| Mockup | Useful | Beautiful | Intuitive | Professional | Colour + composition |
| --- | --- | --- | --- | --- | --- |
| Árvore | 5 \| 5 | 4 \| 4 | 4 \| 4 | 4 \| 4 | 4 \| 4 |
| Grafo dial | 4 \| 4 | 4 \| 4 | 4 \| 4 | 4 \| 4 | 4 \| 4 |
| Ramo | 5 \| 5 | 4 \| 4 | 4 \| 4 | 4 \| 4 | 4 \| 4 |
| Inbox diff | 5 \| 5 | 4 \| 4 | 5 \| 5 | 4 \| 4 | 4 \| 4 |
| Atlas (gated) | 3 \| 3 | 3 \| 4 | 4 \| 4 | 4 \| 4 | 3 \| 4 |

Árvore: every number on the sheet now reconciles with the fill; in dark F2 the headline's area is the only band in
cell-2, so it can be named by colour alone. What keeps it from 5 on beauty: F2 is still mostly text in thin rows. The
Atlas stays under 4 in dark (lands read as shadow); it is gated and does not block F6.

### 5. What I could not fix (open risks)
1. **Árvore, normal vision:** the dark 1→2 step is the loud one by contrast (1.59 vs 1.12) but only 1.10× by CIEDE2000;
   1.5× holds under CVD only. Values that reach it in normal vision fail the CVD floor or add a hue (§2).
2. **Árvore narrow rolls** may print "+2" instead of "+2 no grupo" (risk 10 in design §8); the dashed direct-notes box
   is 2.81:1 on light cell-1 (the words carry it).
3. **Grafo polish left:** "sugerida" joins the meta line in one label and stands alone in others; the ring word "média"
   has no knock-out (a dot 6 px from it in F2); the lower sectors' leaders run nearly parallel at 2:1. None moved a
   score in round 3; all three touch the label sweep, which passed, so I left it.
4. **Diff key spacing (D1)** and **Atlas trail colour, dark lands and fixture alignment** stay open; the Atlas is gated.
5. **Mock fidelity:** rows of 16-18 px with 12/16 type look clean at 1× in Chromium; the real LabelBoard must measure
   in the renderer and keep the 3 % margin (design §8 risk 2).
6. **The spec is still at round 2:** none of round 3's sync (`round3-notes.md` §5) is applied yet; §6 below lists what
   rounds 3 and 4 together make false.

### 6. Spec sync

`spec-final.md` and `f6-decisions.md` still carry round 2's text. Round 3's list (`round3-notes.md` §5) stays valid
except where an item below replaces it; its line numbers moved by +4 to +5 in `spec-final.md` and by +4 in
`f6-decisions.md`. Line numbers below are current (2026-11-14). I edited neither file.

#### 6.1 `spec-final.md`
1. **:22-25** "its round-2 sections §3.1, §3.4, §4.1, §5.1, §5.2, §5.4 describe what is drawn" → "its sections marked
   round 3 and round 4 (§3.3, §3.4, §4.1, §4.6, §5.1-§5.5) describe what is drawn; `round3-notes.md` and
   `round4-notes.md` record the dispositions".
2. **:228-229** "Árvore becomes a neutral icicle with named rolls and a growth bar" → "Árvore becomes an icicle whose
   parts show the week's share of new notes, each part with its "+N" and small parts named in rolls" (replaces round 3
   item 1).
3. **:468-470** (ordered encodings; round 3 item 4) → as round 3 item 4, with "the aliases `--viz-band-1..2` (dial
   bands), `--viz-flow-stay` (stay ribbons) and `--viz-leader` (leaders at 13-40 neighbours, round 4)" and "the
   Árvore's cell steps `--viz-cell-0..2` (round 4 dark values; design §3.3)".
4. **:501** "design §5.1 "Encoding (round 2)", "Layout" and "Density" bind" → "design §5.1 "Encoding (round 3)",
   "Layout", "Density" and "Readout" (round 4) bind" (replaces round 3 item 6).
5. **:502-509** ("In words"; round 3 item 7) → round 3's text plus, at its end, "; at 13-40 the leaders are
   `--viz-leader`, ≥2:1 on every band they cross; a dependsOn header carries its count inside the phrase ("esta nota
   depende de 5")".
6. **:518** (sector header; round 3 item 8) → round 3's text; the headline template sentence gains "the standfirst
   counts decided connections as facts and suggestions apart, by kind ("…; 3 sugestões aguardam decisão: 1 apoio, 1
   exemplo, 1 contradição"), and the footer says "N conexões, M delas sugeridas"".
7. **:534-537** (round 2's open checks; round 3 item 12) → "Rounds 2-4 answered the open checks (`round3-notes.md`
   §1.1, `round4-notes.md` §1.2): no badges and no non-selected spokes at 13-40, marks on their rings, leaders ≥2:1 at
   13-40. Both critics score the round-4 PNGs at gate V0 before T212, T213 or T216 starts".
8. **:575-587** (D9; replaces round 3 item 13) → "**D9. Árvore stays an icicle; every part shows the week's share of
   new notes; named rolls and "+N".** Design D-V7 and §5.2 (round 4): each drawn part (row, roll, direct-notes box)
   takes the `--viz-cell-0/1/2` step of its own share (none, under 15 %, 15 % or more, from the part's `newThisWeek` in `topics.shape`, F5 D20 as amended 2026-11-20: `topicNewItemsSql`, `topicWindowStartSql`; `topics.history` only for the sparkline) and
   prints its own "+N" ("+N no grupo" on a roll, "+N" where the words would push its only named member out; never
   dropped); no growth bar; outlines only for direct notes (dashed), selection (accent inset) and where you were (accent
   bar, "aqui"); a part whose drawn height is under 16 px joins a roll that lists its members in size order, then "e
   mais N", then "notas diretas N", with no head, and always names a member; a row whose children would all fall into
   one roll names them in its own row (" · N tópicos: …"); areas in serif at one size per frame (17/15/13, the largest
   that fits every area) with "N notas"; topics with their count and " · N subtópicos" when folded; at 300 topics
   subtopics open only in the path's area; the headline names the area with most new notes and its largest grower,
   which is drawn as a row, else the clause drops; over about 300 topics or at compact width the Map opens hoisted at
   the selected area with the zoom-out band. The readout gives the selection's numbers, the warning sentence as one
   run, a Meter "7 · limite 6" whose over-limit part is solid `--warning`, a 90-day sparkline (seq-1 area, seq-4
   line), "Próximo passo" and the table twin; the whole-tree readout counts "notas · tópicos · subtópicos · em 7
   dias". The Home strip shows the area column only; the context panel shows a one-column list-icicle of the topic's
   children with the same fill (8 rows then "e mais N", "Abrir na Árvore ↗"). The columns 25/37.5/37.5 % and the
   left-to-right depth stay (`MAP/shape/map-icicle.ts:15`, map). *Rejected:* growth bars plus fill; four steps; a
   "mais N:" roll head; the `--object-topic` tint. *Revises:* round 1's rejection of growth as a fill (names keep ≥7:1
   on every step)."
9. **:589-594** (D10; round 3 item 14) → round 3's text plus "; "esta nota" inside the phrases in `--text-secondary`
   (the accent only on the selected row's tag, bar and path); "sugerida" on the line above its phrase; the arcs fan out
   (each bulge ≥5 px more than the next nearer one on its side)".
10. **:612-614** (D11; round 3 item 15) → round 3's text, and "a new topic a full `--surface-selected` block with a
    1.5 px accent outline and the word **novo**" → "… and the tag "novo" in `--text-secondary`"; "a leaving topic in a
    4 px hatch (`--text-tertiary`) with a dashed outline"; "a key that draws every form, the "ficam" swatch outlined".
11. **:1693-1695** (3.5; round 3 item 16) → "new `--viz-seq-1..5`, `--viz-loss-1..2`, `--viz-cell-0..2` and the
    aliases `--viz-band-1..2`, `--viz-flow-stay`, `--viz-leader` (values from design §3.3, copied exactly)"; to
    **:1698-1701** add `vizCellNames`, `vizCellSteps` (round 3) and `vizLeaderOnBands` (`--viz-leader` ≥2:1 on
    `--surface-raised`, both `--viz-band-*` and `--surface-selected`).
12. **:2038** (A12; replaces round 3 item 17) → "§5.1 leaders ≤140 px and, at 13-40, ≥2:1 on every band, outer ring
    ≥400 px at ≤12, marks ≥8 px, every mark on its ring, spokes ≥1.5 px, arcs 6 px, no leader crossing a leader or
    passing over a mark; §5.2 no part under 16 px alone and none unnamed, every grown part prints "+N" and is cell-1 or
    cell-2, printed "+N" and notes of a row's parts sum to the row, the areas' "+N" to the kicker, the headline's topic
    is a row, rows plus rolled topics equal the kicker's count, names ≥7:1 on every step, the sheet height filled;
    §5.3 selected note never cut, every arc ends at a row naming its kind, "sugerida" above its phrase, arcs fanned,
    centred on the root, no empty quadrant >25 %; §5.5 as now".
13. **:2134** and **:2137** (T179; round 3 items 18-19) → "… `round2-notes.md`, `round3-notes.md` and
    `round4-notes.md` as annexes"; "the two critics score the round-4 PNGs (`final/png/`; round 3's in
    `png-round3/`)".
14. **:2556** (T197; round 3 item 20) → "add `--viz-seq-*`, `--viz-loss-*`, `--viz-cell-*`, `--viz-band-*`,
    `--viz-flow-stay`, `--viz-leader`".
15. **:2609-2613** (T200; round 3 item 21) → "(design §5.1 round 3)"; "on a round-3 fixture"; add to the build "a
    label's name, count and separators are one text element with runs (no gap before a separator)".
16. **:2874** (T212) "Encoding (round 2)" → "Encoding (round 3)" and "Readout (round 4)"; **:2896** "Round 2's three
    open checks were answered at V0" → "Rounds 2-4's open items were answered at V0 (`round4-notes.md` §5 lists what
    is left)".
17. **:2906** (T213) "rewritten for the ink ranks" → "rewritten for the `--viz-cell-*` steps"; **:2910** "replaced by
    an ink rank" → "replaced by the `--viz-cell-*` step of the part's own share".
18. **:2913-2918** (T213 tests; replaces round 3 item 23) → "Rolls by drawn height (after gaps): a drawn part under
    16 px joins a roll of ≥2 items and ≥16 px; a short direct-notes cell joins as "notas diretas N"; a lone small
    sibling takes the smallest named sibling before it, never the "aqui", selected or path cell; a roll lists members
    in size order, then "e mais N", then "notas diretas N", and names one member (two when it has two lines); a row
    whose children would all roll names them in its row; every part's step from its own share; every grown part
    prints "+N" ("+N no grupo", or "+N" where narrow); printed "+N" and notes sum to the parent; the headline's topic is
    a row or its clause drops; on the 30- and 300-topic fixtures no drawn part is unnamed and none under 16 px stands
    alone (design §5.2 round 4 Acceptance); one area-name size per frame; name fitting steps; the hoist rule at 300
    topics; sparkline data from `topics.history` (two batches and the subtree sum at 300 topics)." ("growth bar width
    cap" goes.)
19. **:2985** (T216 tests) add "'sugerida' above its phrase; arc bulges ≥5 px apart per side".
20. **:3364** (V0) → "the record merged with D-V1..D-V12, the orchestrator's choices and the notes of rounds 2-4; …
    the two critics score the round-4 PNGs (dark first) ≥4 on the five criteria and check `round4-notes.md` §5".
21. **:3502** (risk 10; round 3 item 24) → "round 3 removed badges and non-selected spokes at 13-40 and put every mark
    on its ring; round 4 drew the leaders at ≥2:1 (`--viz-leader`); the critics score it at V0; the first V1 decides
    the fallback with captures".
22. **:3579** and **:3715** (round 3 item 25) → "round 3's geometry binds (round 4 changed the leader colour and copy,
    not geometry)".

#### 6.2 `f6-decisions.md`
1. **:62** (D6; round 3 item 1) → "exampleOf #f4b9ee/#6a3378"; "`--viz-seq-1..5`, `--viz-loss-1..2`,
   `--viz-cell-0..2`, aliases `--viz-band-1..2`, `--viz-flow-stay` and `--viz-leader`".
2. **:63** (D7; round 3 item 2) → round 3's replacements, with "round 3" for the geometry, "suggestions hollow (dashed
   spokes at ≤12), counted apart in the standfirst", "leaders at 13-40 in `--viz-leader`", and "round 2's open checks
   answered at V0" → "rounds 2-4's open items answered at V0".
3. **:65** (D9; replaces round 3 item 3) → "**Árvore: an icicle whose every part shows the week's share of new
   notes** (`--viz-cell-0..2`: none, under 15 %, 15 % or more, from the part's own notes) and its own "+N" (never
   dropped); rolls by drawn height <16 px, one list form with no head; a row whose children would all roll names them;
   fitted names never cut; the headline's topic drawn as a row; hoist over about 300 topics; readout with Meter
   ("7 · limite 6") and 90-day sparkline; Home strip; a topic context-panel list-icicle." Rationale → "Rejected:
   growth bars plus fill; four steps; a "mais N:" head; the topic tint. Round 3 revises round 1's rejection of growth
   as a fill (names keep ≥7:1)."
4. **:66** (D10; round 3 item 4) → round 3's text plus "; the accent only on the selected row's tag".
5. **:180** (V0; round 3 item 5) → "rounds 2-4 recorded … score the round-4 PNGs (dark first) ≥4 and check
   `round4-notes.md` §5".

D11, D17 and D21 stay true.

### 7. Files
- Changed: `gen-shape.mjs`, `gen-relations.mjs`, `gen-branch.mjs`, `gen-diff.mjs`, `gen-atlas.mjs`, `gen-common.mjs`,
  `gen-colours.mjs`, the five `mock-*.html`, `png/*` (round 4), `design.md` (round-4 rules marked "round 4").
- Added: `png-round3/` (round 3's renders), this file.

## Annex E. Round 4 critic: information graphics (from `critic-round4-dataviz.md`)

The information-graphics critic's report for round 4 (2026-11-14), one of gate V0's two scores of record. The
text is unchanged and its headings are one level down.

Critic: senior information-graphics designer. Inputs read: `critic-round3-dataviz.md` (my round 3), `round4-notes.md`,
`design.md` §5.2 (Árvore, round 4), and the ten round-4 renders in `png/`, compared with `png-round3/` where a change
was claimed. The stacked files were cut into 1440×900 frames with `ffmpeg crop` in the session scratchpad (Grafo F1 =
11 neighbours, F2 = 40, F3 = context panel; Árvore F1 = 30 topics, F2 = 300). Every frame was opened at full size, dark
first, then light; small regions were enlarged 2× to 3×. Fills in Árvore F1 dark were sampled as RGB (one pixel each).
Nothing was built or run. Coordinates are frame pixels. I judged what is drawn.

### 1. Scores (dark is the score of record; 5 ships as is, 4 ships after small polish, 3 not AAA)

| Mockup | Useful | Beautiful | Intuitive | Professional | Colour + composition | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| Grafo dial (relations) | 4 | 4 | 4 | 4 | 4 | passes in both themes; dense leaders now read |
| Árvore (shape) | 4 | 4 | 4 | 4 | 4 | passes; fill and numbers agree everywhere |
| Ramo (branch) | 4 | 4 | 4 | 4 | 4 | passes; round-3 polish done |
| Atlas (gated preview) | 3 | 3 | 4 | 4 | 3 | callout fixed; dark lands still shadow; does not block |
| Inbox diff (diff) | 5 | 4 | 4 | 4 | 4 | passes; unchanged quality, two tags quieter |

Four of the four blocking mockups now earn at least 4 on every criterion in dark, and none is lower in light. I have
no MUST FIX left on Grafo, Árvore, Ramo or the diff. The Atlas stays under 4 in dark on three criteria. It is gated
and does not block F6.

#### Where light is worse (or better)

- **Grafo, light: parity (was intuitive 3).** At 40 neighbours the `--viz-leader` lines can be followed at 1× in every
  sector (F2 light: "A economia na reaprendizagem" at x 608-788, y 303 to its alta dot at 570,438). The three bands
  read as steps.
- **Árvore, light: parity.** F1 is clean. F2 light is a field of pale `--viz-cell-1` with a deeper Métodos de pesquisa
  band. The band reads, but the whole chart is one hue, so light F2 looks a little flatter than dark F2.
- **Ramo, light: parity.** **Diff, light: parity.**
- **Atlas, light: better (beautiful 4, colour 4),** as in round 3.

### 2. My round-3 MUST FIX items

A. **Árvore: a roll's fill says "nothing new" under a parent that grew: fixed.** Sampled F1 dark: the Sílabas /
   Intervalos roll (x 668-958, y 338-366) is #193233 (`--viz-cell-1`) and prints "+1 no grupo". The Ajustes /
   Replicações roll (y 298-334) is #193233 and prints "+2". Medida de savings, Modelos and O Alienista are #01555d
   (cell-2). Every zero-growth part is #1d2632 (Linguagem, Crônica, Reprodutibilidade, the Ciência aberta roll,
   Desenho, Dom Casmurro, Fermentação). Every part I summed agrees with its parent in both notes and "+N". F1:
   Modelos 46 = 14+12+11+9 and +11 = 9+2; Procedimentos 38 = 13+11+14 and +1; Machado 74 = 24+19+14+17 and +7 = 5+2;
   Memória +14 = 11+1+2. F2: Memória 820 = 226+120+116+103+(91+82+82) and +30 = 6+9+4+5+6; Métodos 340 = 104+236 and
   +60 = 24+36 (36/236 = 15.3 %, cell-2, which agrees with the fill); História 300 and +20 = 7+13; the eight areas sum
   to 3.000 and +212. The F2 areas whose children would all roll (Fermentação, Filosofia da mente, Música) now name
   them in their own row, so there is no child box left to contradict them.
B. **Árvore F2: two numbers of "tópicos": fixed.** The stat row reads "3.000 notas · 38 tópicos · 254 subtópicos ·
   +212 em 7 dias" (x 1008-1342, y 155-187) and agrees with the kicker (y 151). The legend's "28 tópicos pequenos"
   reconciles: 10 rows + 19 in 5 rolls + 9 named in area rows = 38.
C. **Grafo, 13-40 neighbours: leaders too faint: fixed.** In F2 dark I traced every leader of the top two sectors at
   1× and at 3×. In F2 light I could follow them at 1× (§1). The dots I checked sit on the band their label's table
   row claims: apoiam alta are the four dots at radius about 112 from 544,548, and the readout's six "alta" rows
   (4 apoiam, 1 estendem, 1 depende) match the kind × band table (alta 6, média 19, baixa 15 = 40).

Round-3 polish, checked in the image:
- Done: Grafo kind line as one run (F1 x 1028-1263, y 257); "esta nota depende de 5" (F2 y 601 and table y 316);
  standfirst splits facts and suggestions (F1 y 237, F2 y 245); "11 conexões, 3 delas sugeridas" (F1 y 853); Murre e
  Dros média in F1, F2 and F3 (F3 disc 3 sits on the middle ring at radius 71).
- Done: Árvore one area-name size per frame (serif 15/20 in both); 12/16 type centred in rows under 22 px (F2
  Modelos y 309-325, nothing touches an edge at 3×); key swatches 16×10 with a `--thread` outline ("nenhuma" visible in
  dark, F2 y 839); "onde você estava, e o caminho até lá" (F1 y 851); one-run key lines; "7 · limite 6" (y 346).
- Done: Ramo "sugerida" above its phrase on both suggested rows (y 349 and y 770); "esta nota" in ink-2; arcs fan
  out (x 914-955) instead of running as a cable.
- Done: diff "novo" and "renomeado" in ink-2 at 400 (x 1237, y 466; x 1251, y 680); "ficam" swatch outlined (y 767).
- Done: Atlas "MÚSICA E TEORIA MUSICAL" now sits on two lines in the sea at x 175-307, y 745-762.
- Not done (as the notes say): Grafo "sugerida" first on the meta line; Grafo F2 lower-sector leaders parallel;
  Atlas grey lands. They stay in polish below.

### 3. New defects, most harmful first

#### MUST FIX

None on the four blocking mockups. Every item below is polish, ranked by harm. I recommend doing P1-P3 before V0
anyway, because each one makes the frame say something false or lose something the user needs.

#### POLISH

**P1. Árvore F2: "where you were" disappears at 300 topics** (intuitive; it does not move the score alone). Round 3's F2
named the path's subtopic ("Medida de savings 40 · e mais 3"). Round 4 removed the subtopic column, so the path's
topic row folds: "Modelos da curva do esquecimento 120 · 4 subtópicos" (x 383-668, y 309-325), with about 270 px of
empty row before "+9". Nothing on F2 names Medida de savings or draws the "aqui" pill. Meanwhile the legend (y 859)
promises "subtópicos só em Memória e aprendizagem, onde você estava", and only Prática de recuperação lists any. Fix
(record §5.2 Density): at 300 topics the path's topic row always names the path's subtopic first, with the "aqui"
pill, when it fits on the row: "Modelos da curva do esquecimento 120 · 4 subtópicos: Medida de savings 40 [aqui] · e
mais 3". Add a generator check that the "aqui" pill is drawn in every frame that has a "where you were".

**P2. Grafo F1: the standfirst counts a suggestion as a fact** (professional; copy). "Apoiada por 3 notas e ligada a
2 outros ramos (↗)" (y 237). The two ↗ links are Cartomante (decided) and Dados FAIR (sugerida, list y 628), and
Dados FAIR is counted again in "3 sugestões …: 1 exemplo". The round-4 rule (facts and suggestions apart) makes
this a double count. Fix: the facts clause counts only decided ↗ links. Write "Apoiada por 3 notas e ligada a 1 outro
ramo (↗); 3 sugestões aguardam decisão: 1 apoio, 1 exemplo, 1 contradição." Add a generator check that no
connection is counted in both clauses.

**P3. Árvore F1: a narrow roll's "+2" reads as one member's growth** (intuitive). In the subtopic roll "Ajustes
exponenciais e de potência 12 / Replicações de Ebbinghaus 11 · notas diretas 9" (x 677-950, y 300-332) the "+2"
sits at the end of line 1. It reads as Ajustes's own +2, while "Sílabas … +1 no grupo" one roll lower says what it
is. This is record risk 10 showing up in a frame. Fix: when "+N no grupo" does not fit, centre the short "+N"
vertically on the roll's right edge, between its lines, so it belongs to the box and to no single line. Or set the
roll at 12/16 and write "+2 no grupo" on line 2 when line 2 has the room.

**P4. Árvore: two forms of the direct-notes label.** The dashed boxes say "notas diretas · 27" and "notas diretas ·
14" (F1 y 473, y 377). The rolls and rows say "notas diretas 9" and "notas diretas 12" (y 324, y 792). Use one form,
"notas diretas 27", with no separator inside the phrase. This is the same rule as "depende de 5".

**P5. Árvore F2 key: the path bar is drawn but not keyed.** F2 draws the accent bar on Memória e aprendizagem
(x 176, y 267-412) and on Modelos (x 373, y 309-325). Its key (y 839-859) has only the three swatches. Fix: append
"▍ onde você estava, e o caminho até lá" to key line 1, or reuse F1's line 2.

**P6. Grafo, carried from round 3:** "sugerida" first on the meta line in every label ("Reaprender…" F1 y 590 still
stands alone); the ring word "média" has a red dot 7 px from its end (F2 x 513, y 405), so give ring words a 3 px
`--surface-raised` knock-out halo; the lower-sector leaders (F2 x 560-620 and x 470-520, y 690-810) still run 8-10 px
apart, so spread the label stack by 12 px per label.

**P7. Diff key spacing (D1, carried).** The key line (y 767) sits 13 px above the action-bar divider (y 780). Give it
16 px below the chart and 16 px above the divider, or move the divider down 8 px.

**P8. Árvore dark: "nenhuma" and "menos de 15 %" are a hue shift, not a step** (1.12:1; F1 Linguagem #1d2632 beside
Repetição #193233). I accept this as the price of a loud 15 % boundary, because "+N" carries the difference and the
headline subject now glows alone. Record it as intended in §5.2 "The picture", so that no implementer "fixes" it
back.

**Atlas (gated; none of this blocks F6).** The dark grey-olive lands are unchanged and still read as shadow
(Estatística e métodos x 340-560, y 320-450; Música e teoria musical x 300-450, y 500-850). In light the same two
grey-sage lands form one grey region through "Ritmo e métrica" (x 380-440, y 540-590). The trail discs (1, 2, 3) and
the new-note cells share seq-4 cyan. The Atlas library (2.401 notas; Fermentação 300) is not the Árvore fixture
(3.000; Fermentação 230). All are recorded and deferred. Fix them before any go.

### 4. Per-mockup notes

**Grafo.** F1 is still the strongest frame of the set. All 11 marks sit on the ring their list row names (I measured
the radii again: about 128 / 164 / 199 from 544,541), and the counts agree (4+2+1+2+1+1 = 11; 3 sugeridas). F2 now
holds together at 1×: the leaders are visible without becoming a fan, the dots per sector match the table (13 green,
7 blue, 4 pink, 5 yellow, 8 grey, 3 red), and the five hollow marks agree with "5 sugestões" and "40 conexões, 5
delas sugeridas". F3's numbered discs and chips agree with F1 and with the Árvore F1 tree (Medida 14, Ajustes 12,
Replicações 11). What keeps it from a 5: 19 of 40 titles cut in F2 (honest, and explained), the parallel lower
leaders, and the copy nits in P2 and P6.

**Árvore.** This is the round's real change, and it is right. Every drawn part carries its own fill and its own "+N",
the sums close at every level, and in dark only the parts with 15 % or more new notes glow. In F1 that is Modelos da
curva, Medida de savings and O Alienista. In F2 it is the Métodos de pesquisa band, which the headline names, and
whose topic "Métodos bayesianos +24" is now a row. The type is regular: one area size, centred 12/16 in thin rows.
F2 remains mostly text in thin rows, which is why beauty is a 4 and not a 5. The chart now has one subject and lets
the eye find it. P1 is the item I would fix first: at 300 topics the user loses their own place below the topic
level.

**Ramo.** It reconciles throughout: 11 = 5 à vista + 4 recolhidas + 2 fora; 168 = 46+38+31+26+27; each "+k notas ›"
completes its subtopic. The arcs fan instead of cabling, "esta nota" is quiet, and "sugerida" sits above in both
places. It is a restrained, professional tree. Its ceiling is a 4 because the arcs still start from one knot at the
selected row (x 914-935, y 298-330). That is acceptable at 8 arcs.

**Inbox diff.** Unchanged information design, with the same sums (90 = 90; 23 = 6+3+6+8; 37 = 23+14; Δ −6, +9, +6,
0, +8). The quieter tags help, and the accent is now only on the new block's outline and on Aplicar. Useful 5 stands.

**Atlas (gated).** The callout fix works. The rest is round 3's map, and my round-3 judgement stands. Light is the
better theme, and its use is orientation. Keep it gated.

### 5. Summary for the design record

- Árvore §5.2 Density (300): the path's topic row names the path's subtopic with the "aqui" pill when it fits; add a
  generator check that "aqui" is drawn wherever "where you were" exists (P1).
- Grafo §5.1 headline: the facts clause counts only decided connections, ↗ included; no connection is counted in both
  clauses (P2).
- Árvore §5.2 Rolls: where "+N no grupo" does not fit, the bare "+N" is centred vertically on the roll's right edge,
  not on line 1 (P3); the direct-notes label is "notas diretas N" everywhere (P4); the F2 key keys the path bar (P5);
  record the dark 0→1 hue-only step as intended (P8).
- Carried polish: Grafo "sugerida" first on the meta line, ring-word knock-out, spread of the lower leaders; diff key
  spacing 16 px.

## Annex F. Round 4 critic: product design (from `critic-round4-product.md`)

The product design critic's report for round 4 (2026-11-14), the other score of record. The text is unchanged
and its headings are one level down.

Reviewer: product design lead (one daily, non-technical owner; five-second test without the legend; decision value;
accessibility). Inputs: `round4-notes.md`, `design.md` (round 4, §5.2 read at :478-542 and the token table), my
`critic-round3-product.md`, the ten renders in `png/`. The stacked files were cut into 1440×900 frames (ffmpeg, in the
session scratchpad; nothing built or run) and read one by one at full size, plus 2x crops of the Árvore rows and the
Grafo 40-neighbour sectors and a few sampled fills. Positions are page pixels of each frame, counted from its own top.
Dark is the score of record; light is noted where it differs. Judged on what is drawn, not on the notes.

### 1. Scores (1-5, dark of record)

| Mock | Useful | Beautiful | Intuitive | Professional | Colour + composition | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| Relations (Grafo dial) | 4 | 4 | 4 | 4 | 4 | Passes; copy and leaders improved, nothing blocks |
| Árvore (icicle) | 4 | 4 | 4 | 4 | 4 | Passes; the three round-3 blockers are fixed |
| Ramo | 5 | 4 | 4 | 4 | 4 | Passes; the accent now means "you" again |
| Atlas (gated preview) | 3 | 4 | 3 | 4 | 3 | Unchanged in substance; does not block F6 |
| Inbox diff (alluvial) | 5 | 4 | 5 | 4 | 4 | Passes; still the strongest decision surface |

Where light differs:
- Árvore: on par in F1. Light F2 is a wall of `--viz-cell-1` cyan (every part grew, x 178-958, y 265-815), so the
  sheet is louder than dark; the cell-2 band (Métodos de pesquisa, y 600-658) still separates. Light colour 4.
- Atlas: the pastel quilt is still nicer than dark; colour 4 light, 3 dark.
- Relations, Ramo, Diff: on par. Light Grafo F2 leaders (`--viz-leader` #95a1b2) read as well as dark.

Reconciliation, checked number by number:
- Árvore F1: areas 168+112+64+41+27 = 412; "+N" 14+8+2+1+0 = 25. Every row closes on notes and growth: Memória
  46+38+31+26+27 = 168, 11+1+2 = 14; Modelos 14+(12+11+9) = 46, 9+2 = 11; Procedimentos 13+11+14 = 38, "+1 no grupo";
  Machado 24+19+14+17 = 74, 5+2 = 7; Literatura 74+22+16 = 112, 7+1 = 8; Ciência aberta 18+14+32 = 64, +2; Métodos
  23+18 = 41, +1; Fermentação 15+12 = 27. Topics 4+3+7+2+1 = 17, subtopics 3+2+3 = 8, "30 linhas" = 5+17+8. Inspector
  "+2 (3 %)" = 2/64; "7 · limite 6" = the seven topics of Ciência aberta drawn.
- Árvore F2: areas sum to 3,000 and "+N" to 212; each area's rows close (Memória 226+120+116+103+255 = 820, 6+9+4+5+6
  = 30; Ciência 150+230 = 380, 5+25 = 30; Métodos 104+236 = 340, 24+36 = 60; História 116+184 = 300, 7+13 = 20;
  Literatura 190+125+106+189 = 610, 6+5+8+6 = 25). Topics 7+6+6+6+4+4+3+2 = 38; rolled or area-named 19+9 = 28 = the
  legend. Six ⚠ drawn = "Avisos na árvore · 6". "parte nova" 18/4/8/4/11/7/10/4 % all equal +N ÷ notes.
- Grafo F1: 4+2+1+2+1+1 = 11; 3 hollow = "3 sugestões … 1 apoio, 1 exemplo, 1 contradição"; marks on their rings
  (alta r ≈ 128, média ≈ 164, baixa ≈ 199 from the card centre). Murre e Dros média in the list and on the ring.
- Grafo F2: table 13/7/4/5/8/3 = 40, alta column 6 = the 6 "mais fortes" rows; supports dots 4 at r ≈ 112, 6 at
  ≈ 144, 3 at ≈ 175 as the table says; 5 hollow (2 contradicts, 2 supports, 1 example) = "5 sugestões … 2 apoios,
  1 exemplo, 2 contradições"; 40 + 17 = 57.
- Grafo F3: chips 4/2/1/2/1/1; discs 4, 7, 11 hollow; the topic tree's counts equal the Árvore F1.
- Ramo: 5 + 4 + 2 = 11, every kind equal to the Grafo F1; Medida 1+1+12 = 14, Ajustes 2+10 = 12, Replicações 2+9 = 11,
  Modelos 14+12+11+9 = 46; "4 tópicos e 5 subtópicos" = the Árvore F1.
- Diff: 90 = 90; 6+3+6+8 = 23; 37 = 23 + 14; Δ −6/+9/+6/0/+8. Atlas: 2,401 notes, 88 new; table = headline.

### 2. My round-3 MUST FIX items

1. **N1 rolls and parents disagree: fixed.** Every grown part is cell-1 or cell-2 and prints its "+N". F1: Sílabas
   roll "+1 no grupo" (x 668-958, y 338-368, sampled cell-1); Ajustes roll "+2" (y 297-335); Fermentação is one row
   naming its topic (x 178-958, y 783-808). F2: Fermentação "+25" (y 718-758), Filosofia da mente "+8" (y 762-790) and
   Música "+14" (y 795-815) are single rows that list their topics, so no child box can contradict them; Ciência
   aberta's roll "+25 no grupo" (y 558-596), Métodos "+36 no grupo" (y 620-658). All growth sums close (§1).
2. **N2 dark loud edge on the wrong boundary: fixed.** Sampled dark cell-0 #1d2632, cell-1 #193233, cell-2 #01555d.
   F2: the Métodos de pesquisa band (x 178-958, y 600-658) is the only glowing band and is named by colour before the
   headline is read; F1: Modelos (x 373-664, y 280-335), Medida de savings (y 280-292) and O Alienista (y 497-523).
   The price is that "nenhuma" and "menos de 15 %" are nearly one colour in dark (polish S5).
3. **N3 "tópicos" counts two things: fixed.** F2 inspector "3.000 notas · 38 tópicos · 254 subtópicos · +212 em 7
   dias" (x 1008-1370, y 155-195); F1 footer "Todas as 30 linhas da árvore estão em Só tabela." (y 804).

Round-3 polish: R1 fixed in the dial (F1 y 237, footer y 853; two residues, G1 and G2 below); R2 fixed in another
form (`--viz-leader`; F2 leaders read at 1x, x 560-760, y 300-815), I accept the dataviz form; R3 not (a decided
contradicts dot about 12 px left of "média", F2 x 511, y 407); R4 fixed ("esta nota depende de 2", F1 y 524); R5
fixed (Murre e Dros média in both frames); R6 fixed (strip swatch, F1 x 586-614, y 835); R7 fixed (inspector y 257,
F2 "O título inteiro está na lista abaixo.", y 519). A1 fixed (Métodos bayesianos row, F2 y 600-614, "+24"); A2 fixed
(F2 key y 859); A3 fixed in another form (16-18 px rows with 12/16 type do not touch their edges at 1x, F2 y 330-366;
I accept 16 px); A4 fixed ("7 · limite 6", F1 x 1345-1404, y 347); A5 fixed ("27 notas", "230 notas", …). B1 fixed
(phrases ink-2, accent only on the selected row, Ramo x 836-890, y 312); B2 fixed ("sugerida" above, y 349 and y 770);
B3 not (rejected; the quadrant x 128-260, y 260-620 is still empty; polish, I do not block on it). D1 not (key y 767,
13 px over the action-bar rule y 780); D2 fixed (hatch visible at 1x, x 698-712, y 677-742). T1 not, T2 not (gated);
T3 partly (Música callout now beside its coast with a leader, x 175-308, y 740-768, still in the sea).

### 3. New defects, most harmful first

#### 3.1 MUST FIX

None. No item found in round 4 blocks a 4 on any of the four F6 mockups.

#### 3.2 Polish

Árvore
- S1. Two roll forms side by side make one "+N" read as a member's. F1 Ajustes roll prints "+2" on line 1 right after
  "Ajustes exponenciais e de potência 12" (x 930-948, y 307), so it reads as Ajustes' own growth; the Sílabas roll
  just below says "+1 no grupo" (y 344). Fix: in a two-line roll put "+N no grupo" at the right end of the last line
  when the first line has no room; bare "+N" only on a one-line roll. Record §5.2 *Rolls*: replace "where the words
  would push the only remaining member out, "+N"" with that rule.
- S2. F2 hides where the owner was. The path bar sits on Memória and Modelos (x 176 and x 373, y 265-413), but the F2
  key (y 839-859) has no path swatch, and the path topic is the one folded row ("Modelos … 120 · 4 subtópicos", y 316)
  while Prática names three subtopics. Fix: add the F1 key item (bar + "onde você estava, e o caminho até lá") to the
  F2 key; and, when the path topic's row is under 28 px, print "· 4 subtópicos, entre eles Medida de savings" or let
  the path topic take the second line before any other topic does.
- S3. "notas diretas" in three forms: dashed box "notas diretas · 14" (F1 y 376), roll "notas diretas 9" (y 323), Ramo
  "9 notas diretas no tópico". Fix: the box reads "notas diretas 14", the same run as the roll, no " · ".
- S4. Key wording drift: F1 "cor = parte das notas que chegou em 7 dias:" (y 831), F2 "cor = parte nova em 7 dias:"
  (y 839). One string in both frames (F1's; it fits at 1440).
- S5. Dark "nenhuma" and "menos de 15 %" swatches are one colour at 1x (1.12:1; key x 558-640, y 831). The chart is
  right to keep the loud step at 15 %, and the missing "+N" carries "nothing new"; say so in the key: "nenhuma (sem
  +N)". No token change.

Relations
- G1. F3 context panel still says "11 conexões · 3 sugestões" (x 1136-1283, y 140), which reads as 14; the F1 footer
  says "11 conexões, 3 delas sugeridas". Use the footer string in the panel.
- G2. F1 standfirst "ligada a 2 outros ramos (↗)" counts the suggested Dados FAIR link (y 757 "sugerida · ↗ Ciência
  aberta") as a fact. Count only decided ↗ in the fact clause: "Apoiada por 3 notas e ligada a 1 outro ramo (↗); 3
  sugestões aguardam decisão: …".
- G3. F2 lower sectors: the six extends leaders and the four example leaders run as two parallel harps (x 560-700 and
  x 470-520, y 680-815), so the eye follows the bundle, not one dot to one label. Round-3 dataviz item; keep open for
  the label sweep in T200.
- G4. R3 still open: reserve a knock-out of word width + 8 px each side for the ring words at 12 o'clock.

Ramo
- B3 (kept as polish): the top-left quadrant is still empty. I accept the rejection for F6; revisit if the owner's F7
  tests show the root label is missed.

Inbox diff
- D1 (still open): key row y 767 sits 25 px under the last label and 13 px over the action-bar rule. 16 px both sides.
- D3. Fixture drift across mockups: the Diff's Memória e aprendizagem has Modelos 26, Repetição 14, Linguagem 16 notes;
  the Árvore F1, Ramo and Grafo share Modelos 46, Repetição 31, Linguagem 26. Each frame is internally true; for the
  V0 deck, derive the Diff's "Antes" from the shared fixture so a reader comparing lenses sees one library.

Atlas (gated; does not block)
- T1, T2 unchanged: dark Memória land khaki-brown and Música grey-olive close to the sea (x 320-760, y 560-860); new
  cells, trail discs and the pin share one cyan (x 252, y 492; x 588, y 797; x 663, y 797). The map still answers
  less than its table: the headline's area (Fermentação, x 380-520, y 600-760) does not look like the most-grown area.

### 4. What earns its score

- Árvore: in dark F1 three teal cells and the headline name the week's subject in five seconds; in F2 one glowing band
  is the headline's area. Every "+N" now sums to its parent and every grown part is coloured, so the chart no longer
  says a group got nothing while its parent grew. The inspector's warnings with "Ver as propostas na Caixa de entrada"
  and the per-area "parte nova" bars support a real decision. It stays at 4, not 5: F2 is mostly text in thin rows,
  the "nothing new" step is invisible in dark (S5) and F2 hides the owner's own place (S2).
- Relations: one mark per neighbour on its ring, kind arcs with plural headers, "VOCÊ ESTÁ AQUI" and a standfirst that
  now separates decided connections from suggestions; F2's leaders are visible at 1x and its "Leitura" table carries
  what the drawing cannot. Harps (G3) and two copy residues (G1, G2) keep it from 5.
- Ramo: the accent path to the root and the "esta nota" tag on one row only make "where is this note and what touches
  it" readable at a glance; every count matches the Árvore and the Grafo.
- Diff: six impact numbers, a same-scale alluvial with drawn key, provenance lines and a visible hatch support the
  apply-or-not decision; every number reconciles.
- Atlas: calm and honest, still orientation rather than insight.

## Annex G. Ramo at 40 topics (accepted 2026-11-15)

Round 1 never drew Ramo at 40 or more topics (Annex A, "Ramo at density"). T216's card asked for that frame before
any code, so it was drawn later from this record's `gen-branch.mjs` at 40 topic rows. Two critics scored it in two
rounds with one repair between them. The orchestrator accepted it on 2026-11-15 09:39 -0300:

- **1440:** accepted in pt-BR and en, dark and light.
- **960 compact (pt-BR):** accepted with one rule changed in text. It is judged again on T216's own V1 capture.

The design of record stays in `.cache/f6/design/ramo-40/`, which is not tracked. It holds:

- `notes.md`: the fixture, "Choices where the record gives no rule" (items 1-9) and "Repair";
- `orchestrator-evaluation.md`;
- the critic reports;
- the generators;
- `mock-ramo40.html` and `mock-ramo40-960.html` with their PNGs.

T216 builds to the rules in its card in the F6 spec (`.cache/f6/spec-final.md`) and in spec D10. They come from
items 1-7 and "Repair", the compact phrases and the critics' round-2 polish. Where those rules differ from §5.3, they
bind for Ramo at density. Three differences:

- Beyond depth 4, the root lifts into a sticky crumb line.
- Open parents top-align on their first child, on a 24 px pitch.
- Ports nest: the nearest target takes the outermost port, where §5.3 orders ports by target.
