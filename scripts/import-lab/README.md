# Import lab

A test battery for the **first stage of import only**: a PDF or EPUB becomes the normalized
Markdown of the source plus its detected divisions (sections of a paper, parts and chapters of a
book). No notes, no relations, no AI. It runs over a public corpus fetched from the internet, and
every byte of that corpus is fetched and parsed only inside a locked-down Docker container.

The code under test is the working tree's own: `ConversionRouter` with a `DoclingClient` (no crop
keeper, formula reader or figure describer, so the Markdown is the plain conversion) and
`detectDocumentStructure`, called exactly as `IngestionService.preparedStructure` calls it (a
PDF's bytes are not passed, an EPUB's are; `documentKind` comes from the manifest entry). Docling
conversions are cached by file hash, so after a change to `structure-detection.ts` a re-run is
`bundle` + `run` + `score` and takes seconds.

## Rebuilding from nothing

The repository keeps only what cannot be regenerated: these scripts, the `Dockerfile`, the manifest
(one link and one sha256 per document) and the gold files. The Docker image, the downloaded
documents and every output are disposable, and were removed from this machine on 2026-12-11. To
have the battery again:

```bash
node scripts/import-lab/lab.mjs build-image   # the image, ~4 min, ~2 GB downloaded
node scripts/import-lab/lab.mjs selftest      # proves the lockdown and the pipeline on generated files
node scripts/import-lab/lab.mjs fetch         # the 114 documents, from the manifest's links, inside the container
node scripts/import-lab/lab.mjs run           # converts each one (Docling; hours for the whole corpus) and detects
node scripts/import-lab/lab.mjs score         # against the gold
```

`fetch` refuses a download whose sha256 differs from the manifest's, so a document that changed at
its source shows as a refusal, not as a silent change of the battery. A link that died is replaced
or dropped in the manifest by hand. The model-assisted steps (`propose`, `apply`, `ceiling`) start
from `run`'s outputs and need the app's writer for live answers (see their section).

## Layout

| Path | What |
| --- | --- |
| `scripts/import-lab/lab.mjs` | Host entry point (every command below). |
| `scripts/import-lab/Dockerfile` | The image: the sidecar's Python runtime, models and JS dependencies. |
| `scripts/import-lab/manifest.json` | The corpus: one entry per document (schema below). |
| `scripts/import-lab/RESULTS.md` | The statistics of the last full measurement. |
| `scripts/import-lab/gold/<id>.json` | The true divisions of a document, when curated. |
| `scripts/import-lab/src/` | Runner, scorer and fetcher (bundled), with their tests. |
| `.cache/import-lab/` (gitignored) | Bundle, corpus, conversion cache, outputs, self-test: all disposable. |

Outputs, in `.cache/import-lab/out/`: per document `<id>/source.md`, `<id>/structure.json` (the
regression runner's snapshot plus, per division, every id-independent field, its parent's title,
confidence, evidence and the first 120 characters of its text), `<id>/meta.json`,
`<id>/native-nav.json` (the navigation as authored in the file), `<id>/blocks.json` (the
conversion's block types and pages by Markdown offset), `<id>/digest.md` (the evidence sheet for
writing gold), `<id>/comparison.md` (the detected tree marked against the gold) and, after
`propose`, `<id>/proposal-prompt.json` and `<id>/proposal-evidence.json`; then `run-report.json`,
`score-report.json`, `score-report.md`, `fetch-report.json`, `propose-report.json`,
`ceiling-report.json` and `hybrid-report.{json,md}`. `apply` writes into a folder of its own
(`.cache/import-lab/out-<name>/`).

## Commands

Run from the repository root. Docker Desktop must be running.

```bash
node scripts/import-lab/lab.mjs build-image   # once, ~4 min, downloads ~2 GB (network only here)
node scripts/import-lab/lab.mjs bundle        # after every code change (run does it if missing)
node scripts/import-lab/lab.mjs fetch [--only id,id] [--max-mib 40] [--timeout-sec 180]
node scripts/import-lab/lab.mjs pin           # copy sha256/bytes from fetch-report.json into the manifest
node scripts/import-lab/lab.mjs run [--only id,id | --filter text] [--max-pages 150] [--timeout-min 15]
node scripts/import-lab/lab.mjs digest [--only id,id | --filter text]   # evidence sheets for gold
node scripts/import-lab/lab.mjs score [--min-f1 0.9] [--structures out-<name>]
node scripts/import-lab/lab.mjs propose [--only id,id | --filter text]   # model prompts + trigger
node scripts/import-lab/lab.mjs apply --answers answers-<name> [--output out-<name>] [--model label]
node scripts/import-lab/lab.mjs score --compare out out-<name> [--min-f1 0.9]   # hybrid report
node scripts/import-lab/lab.mjs ceiling       # gold-mapped answers: apply + score (sheet quality)
node scripts/import-lab/lab.mjs shell [-- command args...]   # same lockdown as run
node scripts/import-lab/lab.mjs selftest      # generated fixtures: bundle, run twice, digest, score
node scripts/import-lab/lab.mjs parity        # self-test PDF via the darwin sidecar vs the container
```

`run`, `digest`, `score` and `shell` take `--selftest` to use `.cache/import-lab/selftest/` (generated
fixtures, manifest and gold) instead of the real corpus.

The tuning loop: edit `packages/conversion/src/structure-detection.ts`, then
`lab.mjs bundle && lab.mjs run && lab.mjs score`. `score` exits 1 when a gold document is below the
F1 threshold or has an invariant issue.

Docker Desktop sometimes reports `bind source path does not exist` for a folder that was just
deleted and created again on the host; running the command again a moment later works.

The unit tests run with the repository's suite (`npx vitest run scripts/import-lab`); type-check
with `npx tsc -p scripts/import-lab/tsconfig.json`.

`IMPORT_LAB_BUNDLE=bundle-<name>` makes every command use `.cache/import-lab/bundle-<name>` instead
of the default bundle folder, so a second bundle (a baseline, another branch of work) can be built
and used while a long run still mounts the first one. `run` rewrites the output folder of each
document it re-detects, which removes its `digest.md`: run `digest` again when the evidence sheets
are needed.

### run

Each selected document runs in its own child process (a crash, hang or out-of-memory never stops
the run). Statuses: `ok`, `invalid` (detection broke an invariant of `validateDetection`), `empty`
(the app would refuse it), `missing`, `hash-mismatch` (corpus file differs from its pin),
`refused-format` (first bytes are not `%PDF-` / `PK`), `refused-pages` (PDF over `--max-pages`,
default 150: out of scope, never batched), `timeout` (Docling has `--timeout-min`, default 15;
the child is killed two minutes later) and `error`. Docling's own limits are the app's defaults
(`defaultImportConfig.docling`: 500 pages, 256 MiB output, 4 threads).

The conversion cache (`.cache/import-lab/cache/conversions/`) is keyed by the file's sha256, the
sidecar script's hash, the image's `pip freeze` hash and the Docling options; any of them changing
converts again.

`<id>/native-nav.json` is written for every file that passes the format check, cached or not (it
needs no Docling), by `src/native-nav.ts`, which never calls `detectDocumentStructure`: it stays
valid evidence when the detector changes. EPUB: what the OPF declares (`declared.nav`, the
manifest item with `properties="nav"`; `declared.ncx`, the spine's `toc` or else the item of NCX
media type), the EPUB 3 nav document's `toc` entries and the NCX `navPoint`s when present (each
`{ title, level, href }`, level 1 at the top, href an archive path with its `#fragment`; an
external target is kept as `external:...`, one that leaves the archive as `unsafe:...`), and the
spine order. PDF: the outline through pdf.js (`{ title, level, page }`, `page` null when the
destination does not resolve) and `pageCount`. It applies the app's EPUB limits (4,000 entries,
32 MiB per entry, 512 MiB in all, no path out of the archive), caps every list at 5,000 entries
(`truncated` counts the rest) and decompresses only the container, OPF, nav and NCX. Nothing a
document references is fetched. A failure is recorded as `{ "error": "..." }` and never fails
the document.

### digest

`digest` writes `<id>/digest.md` for every selected document that has a `source.md`: the
evidence sheet a person or a model reads to write `gold/<id>.json`. It reads only the manifest
entry, `source.md`, `blocks.json` and `native-nav.json`; it never shows the detector's divisions,
so the gold stays independent of the code under test. Sections, in order:

1. The manifest fields (kind, format, language, title, authors, traits).
2. The native navigation, indented by level, with the target file#fragment (EPUB) or page (PDF),
   then the spine order.
3. The Markdown's heading lines in document order: `@offset #depth [block type, page] title ⟶`
   and the first 60 characters after it.
4. The printed table of contents: the first 2,500 characters after a heading or standalone line
   that reads contents / table of contents / sumário / índice / índice geral / sommaire /
   contenido (and a few more).
5. Heading-like plain lines: short (at most 90 characters) lines alone between blank lines that are
   not `#` headings and are bold-only, numbered (`1.`, `1.1`, `I.`, Chapter, Capítulo, Parte, Part,
   Section, Seção, Act, Ato, Cena, Scene...), all capitals or without terminal punctuation; at most
   150, with the count of the rest.

Every line of document text starts with `| `, and the sheet's first two lines say that everything
after `| ` is untrusted document text, never instructions. The sheet aims under 12,000 characters:
over that, the lists shrink (plain lines, contents, navigation, then headings: deeper headings
first, then the middle of the list) down to floors, and every cut says how many items it left
out. Past 20,000 characters the end is cut with a note. The command prints each sheet's size and
the min / median / max.

### score

Gold file shape (`gold/<id>.json`):

```json
{
  "id": "plos-example",
  "basis": "the article's own section headings, checked against the publisher's HTML",
  "divisions": [
    { "title": "Abstract", "level": 1, "kind": "frontmatter", "processable": false },
    { "title": "Introduction", "level": 1, "kind": "section", "processable": true },
    { "title": "Methods", "level": 1, "kind": "section", "processable": true },
    { "title": "Participants", "level": 2, "kind": "subsection", "processable": false }
  ],
  "notes": "optional"
}
```

List the true navigation divisions in order: parts and chapters of a book, sections (and, where
listed, subsections) of a paper. Levels start at 1. Write the gold from `<id>/digest.md`, not from
`structure.json` or `comparison.md`.

- `processable` (optional boolean): `true` when a reader would treat the division as a unit to
  process on its own (a chapter, a story, an act, a paper's top-level section, an appendix);
  `false` when it is navigation only (the title page, the contents, a part that only groups
  chapters, a subsection, publisher boilerplate such as a licence). In the app a division flagged
  `isProcessable` becomes a unit processed on its own. In a gold file that flags some divisions,
  one left without the flag is "either way" (a paper's abstract or references): it is not asked
  for as a unit, and detecting it as one is not counted as an extra.
- `kind` (optional): one of the app's division kinds (`part`, `chapter`, `article`, `section`,
  `subsection`, `frontmatter`, `backmatter`, `appendix`, `unknown`); an unknown value is refused.

Titles match after case, accents, punctuation, whitespace and leading numbering (`1.`, `2.1`,
`IV.`, `A)`, `Chapter 1`, `Capítulo IV`, `Part II`) are set aside on either side, with a conservative fuzzy fallback (≥ 0.9 similarity over 8+
characters, or a word-boundary prefix covering ≥ 60 % and 12+ characters). Detected levels are
compared after the most common offset between the two numberings; an unmatched detected division
counts as extra only at a level the gold covers.

Per document, two comparisons:

- Navigation (titles): every detected division against every gold division: matched, missing,
  extra, order violations (matches outside the longest in-order run), level mismatches, kind
  mismatches (matched pairs whose gold gives a `kind` the detection does not; reported, not part of
  pass/fail), precision, recall, F1. Recall is asked of the divisions that shape the document
  (every gold division whose kind is not `subsection`): a subsection the detection leaves out is
  listed as missing but does not lower the score.
- Units: the detected divisions with `processable: true` against the gold divisions with
  `processable: true`, same title matcher, any level: matched, missing, extra, precision, recall,
  F1. Only when the gold flags units; otherwise `units` is null and shown as `–`. A gold whose
  unit-level divisions are all left "either way" (a book of 200 poems) asks for no unit: its units
  score is the share of detected units that fall on the divisions it lists.

A detected division marked `metadata.derivedFrom: "untitled-lead"` (the unit the detector derives
for body text printed under no heading, such as an introduction with no title) is left out of both
comparisons: no gold can name it. It still counts in the coverage signal.

A gold document passes when the navigation F1 and (when the gold flags units) the units F1 reach
`--min-f1` and there is no invariant issue. Structural signals need no gold (divisions, share of
the Markdown covered by processable divisions, share held by the largest one, processable
divisions under 200 characters, duplicate titles, invariant issues). Aggregates (documents, mean
navigation P/R/F1 over gold documents, gold documents with units and their mean units P/R/F1,
count below threshold, count with invariant issues) by `language` (plus a combined `pt (all)`
style row when several tags share a primary language, as `pt`, `pt-BR` and `pt-PT`), by
`kind/format`, by `area` and by each `traits` value.

Reading the reports:

- `score-report.md`: one row per document, worst first (by the lower of the two F1 values). `U
  gold` is the gold's unit count, `U det` the detected processable count, then the units matched,
  P, R, F1, missing and extra; `kind` is the kind-mismatch count. `Details` lists the missing and
  extra titles of both comparisons and the kind mismatches.
- `<id>/comparison.md` (every document that ran): the detected divisions as a tree, one line each:
  a navigation mark (`=` matched, `~` fuzzy match, `+` extra, `.` below the gold's depth, not
  judged), a units mark (`=` processable and matched to a gold unit, `+` processable but not a gold
  unit), the detected level (0 at the top), the kind, `P` when processable, the size in characters
  (`1.2k`, `140k`) and the title cut at 70 characters. After the tree: the gold divisions the
  detection lacks, the gold units it did not make processable, and the kind mismatches. Titles in
  it are untrusted document text.

### Model-assisted proposals: propose, apply, compare, ceiling

When the heuristics cannot read a document's structure, the app may ask a ready-made model to
choose its divisions among numbered candidate lines (`packages/conversion/src/structure/proposal*.ts`:
`buildStructureEvidence`, `renderStructurePrompt`, `structureProposalSchema`,
`applyStructureProposal`, `assessStructure`). The model never sees the document and never writes a
title or an offset; code places, levels, ranges and validates what it chose. These steps measure
that approach on the corpus; none of them calls a model.

`propose` writes, for every document that has run, `<id>/proposal-prompt.json`:
`{ id, instructions, sheet, schema, meta, evidenceLines, sheetCharacters, candidates, cuts,
navigation, trigger }`. `instructions` is the fixed English task text (no document text);
`sheet` is the evidence sheet: a header (kind, format, language, length, title, candidate counts,
cuts, line format), then the numbered lines under Navigation, Printed contents and Document lines,
each on one line as `<n> <source> [#depth | L<level>] [p<page>] @<offset or ?> "<text>" [->
"<what follows>"] [x<repeats>] [(in contents)] [(run in)] [+<other source>]`, its text quoted
with control characters and double quotes removed; `schema` is the strict JSON schema of the
answer; `trigger` is `{ weak, reasons }` from the detector's `structure.json`. The native entries
come from `native-nav.json` (the EPUB nav, else the NCX; the PDF outline); each takes the offset
of the detector's division that came from the same entry (evidence kind `native-navigation` or
`native-outline`, same title, in order), and `buildStructureEvidence` places the rest at a heading
or heading-like line of the same title on the entry's page, else after the previous placed entry.
`<id>/proposal-evidence.json` holds the numbered lines and the anchors `apply` reads. The command
prints each sheet's size and the min / median / max characters and lines, how many sheets the caps
thinned and how many documents the trigger calls weak (also in `propose-report.json`).

`apply --answers answers-<name>` reads `.cache/import-lab/answers-<name>/<id>.json`, one file per
document: the model's raw answer text, a fenced JSON block, or the JSON object itself, of the
shape `{ "divisions": [{ "line": 12, "level": 1, "kind": "chapter", "unit": true }],
"confidence": "medium", "note": "..." }` (kinds: part, chapter, section, subsection,
frontmatter, backmatter, appendix; at most 200 characters of note). A parse or schema failure is
recorded and gives an empty structure; it never stops the step. It writes
`.cache/import-lab/out-<name>/<id>/structure.json` (default `out-proposals`) in the snapshot shape
`score` reads and `apply-report.json` (per document: valid, error, repairs, confidence, note, the
lines rejected and the units demoted with their reasons, warnings, divisions, units, invariant
issues). `--model` sets the label recorded as the divisions' evidence source.

`score --structures out-<name>` scores that folder against the same gold (the run's `meta.json`
gives status and length) and writes `score-report.{json,md}` and `<id>/comparison.md` there.
`score --compare out out-<name>` writes `out/hybrid-report.{json,md}`: per gold document the
heuristics' result, the proposal's, and the hybrid's (the proposal where `proposal-prompt.json`'s
trigger says weak and the proposal holds at least one unit, the heuristics elsewhere), each as
pass/fail with navigation F1 and units F1; then groups (all, kind/format, language, born-digital
versus scan by the traits `scan-with-text-layer` and `internet-archive-autogenerated`, weak versus
not weak) with the pass counts and mean F1 of the three. Rows are weak documents first.

The app's structure reading (Settings › Structure reading) sends these same instructions, but asks
for the note in the person's content language: the output-language instruction AiService puts
before every prompt names that language instead of English. The measurements here were all taken
with English.

One sentence was added to the instructions after the measurement (revision 2 of the catalog prompt
`structure.propose`): the note is written in the language the request asks for, English when it
names none; it does not touch the choice of lines. The measured text stays the catalog's candidate
`candidate-shipped-1` (`STRUCTURE_PROMPT_MEASURED_INSTRUCTIONS`).

The pages on the sheets measured here (`p<page>`) were read at the converter's block offsets,
which drift (the Docling sidecar places a block it cannot find at its cursor): most were wrong.
`buildStructureEvidence` now reads them where each block's text is found in the Markdown
(`page-alignment.ts`), so a new `propose` run gives other sheets.

`ceiling` is the test of the evidence sheet: it maps every gold division to the sheet line of the
same title (the lab's title matcher; a placed line after the previous one, not one printed inside
the contents, not a label run into a paragraph when a line of its own matches), marks units as the
gold flags them ("either way" ones by kind: chapters, sections and appendices are units), writes
those answers to `answers-ceiling/`, applies them into `out-ceiling/` and scores that folder. It is
what a perfect chooser would score with this sheet and this deterministic mapping.
`out/ceiling-report.json` says why each gold division without a line has none: `thinned` (a
candidate the caps left out), `not-a-candidate` (printed in the text, but not as a candidate line)
or `not-in-text` (garbled by OCR, lost by the converter, or never printed). `score --compare out
out-ceiling` gives the hybrid's ceiling.

#### Review mode

`propose --mode review` makes the model the reviewer of the heuristics: the sheet marks the lines
the detector's divisions start at (`... [auto: unit L1 chapter]`, `[auto: nav L2 subsection]`), and
its header says how many lines the automatic reading chose and the detector's warning codes (codes
only). A division is marked on the line of its own title (the same once canonical) at its offset,
else the nearest such line within `detectedMatchWindowChars`; else it becomes a line of source
`detected` with the detector's title (cut on the sheet at a word, whole in the evidence for
`apply`); body text under no heading is a `detected` line marked `(no heading)`, applied back as
an untitled lead. Divisions deeper than level 3 that are not units, and unplaced ones, are left
unmarked (counted in the header). Marked lines are kept first under the caps. The instructions
(`STRUCTURE_REVIEW_INSTRUCTIONS`) keep the propose conventions and answer format (the complete
list, not a diff) and add how to treat the automatic reading and its usual errors.

Every `propose` writes both modes, `<id>/proposal-{prompt,evidence}.{propose,review}.json`, and
copies the chosen mode's pair to `proposal-{prompt,evidence}.json` (what a model call and a plain
`apply` read). Apply answers to the sheet they were written from: `apply --mode propose|review`
reads that mode's evidence. `ceiling --mode review` maps the gold onto the review sheets
(`answers-ceiling-review`, `out-ceiling-review`, `out/ceiling-report.review.json`);
`ceiling --from auto` writes the no-model baseline, the automatic reading returned unchanged
(`answers-auto`, `out-auto`, `out/auto-report.json`), which proves the review round trip loses
nothing.

## Corpus

114 public documents chosen for variety of structure, in Portuguese and in English (plus a few in
Spanish and one in French), because the splitting may vary with the language: 53 scholarly articles
in PDF (exact sciences, life sciences, humanities; one per journal or venue wherever possible),
30 books in PDF and 31 books in EPUB of at most about 150 pages. Twelve books are in the corpus in
both formats. Each entry's `traits` name what it is there to exercise: numbered, unnumbered and
roman-numbered sections, two columns, theorem environments, appendices, working papers, law
reviews, book reviews with no sections; books with and without a native table of contents, parts
and chapters, collections of stories, poetry, plays, lessons, edited volumes, scans with an OCR
text layer, machine-made EPUBs with no usable navigation.

The repository holds only this manifest (address, licence, hash) and the gold files (titles of
divisions); the documents themselves are fetched into `.cache/import-lab/corpus/` and never
committed. Licences, by the owner's ruling for a test-only corpus: books are public domain,
Creative Commons, or a free edition distributed by its own publisher or institution; articles are
any PDF that is legally free to download from its publisher or repository. Nothing paywalled,
nothing from a shadow library. Hosts that refuse an automated client (Standard Ebooks serves an
HTML page; some publishers answer 403 or 405) are not worked around: such documents are left out.
Entries exported on demand (Wikisource) may differ in bytes on a later fetch; their pin then
refuses the download and the entry is re-pinned on purpose.

## Results and known limits

With the detector as first measured (HEAD `e94c07fa`), 14 of the 114 documents met the gold (EPUB
books 9 of 31, PDF books 2 of 30, papers 3 of 53) and 12 had overlapping units. After the December
2026 rewrite of the detector (`packages/conversion/src/structure/`): 89 of 114 (EPUB books 24, PDF
books 20: 18 of the 23 born-digital and 2 of the 7 scans, papers 45), none with an invariant issue.

The model-assisted proposal, measured without a model (December 2026): the trigger calls 10
documents weak (9 of the 25 failing, 1 passing: a letter with no sections). The evidence sheets
hold 6 to 201 lines (median 68) and 1,138 to 13,347 characters (median about 8,000); the caps
thinned 38. Their ceiling (`lab.mjs ceiling`) is 100 of 114 (EPUB books 27, PDF books 20, papers
53): the sheet names almost every division where the text prints it; what it cannot name is
garbled by OCR, run into a paragraph, or a book of more poems than the caps hold. The hybrid's
ceiling (`score --compare out out-ceiling`) is 90 of 114: most failing documents are not called
weak.

Review mode, measured without a model (December 2026): the review sheets hold 1,460 to 22,790
characters (median about 9,500); the marks add a median of about 540 characters (at most about
3,100; two sheets near the cap shorten their following text instead). The automatic reading
returned unchanged scores what the heuristics score (89 of 114, the same documents); the six
documents whose F1 moves do so by the mapping's own rules (a unit holding only its heading
becomes navigation; a part and a chapter of the same title at one offset become one; a division
with no position cannot be applied). The review ceiling (`ceiling --mode review`) is 104 of 114.

What still fails, and why (these are the cases a model-assisted proposal is meant for):

- The source text is unreadable or carries no structure a rule can read: scans with a poor OCR
  layer, a PDF whose text layer is in a broken font encoding, EPUBs generated from scans with no
  navigation and no headings. The detector proposes nothing there, with a warning.
- The converter lost a heading, or the document prints it as an ordinary line: a story title, a
  chapter of a report, sections printed in italics inside one navigation entry, an annex or an
  abstract run into a paragraph.
- The units are right but the document's own navigation does not list something the gold does
  (references, a bibliography, sub-lists).
- Units finer than the gold: subsections of a section that has long text of its own come out as
  units, because nothing in the converted text says they are subordinate.

Defects that independent verification left open, none of which loses text: an EPUB title page made
of 500 or more letters of plain contents lines, or a long copyright page before an unprinted entry,
can become a unit; in a PDF, a chapter whose heading the converter lost, right after a page holding
only a part title, comes out with the right text under the part's name; the last chapter with a
lost heading is placed at the next heading the outline does not list (as before the rewrite).

Measured with a model (December 2026; the owner's writer, `gpt-5.6-luna` through the Codex sign-in,
low reasoning, strict schema; every one of the 114 answers valid at the first attempt; a median of
about 4,000 input and 900 output tokens and 15 seconds per document). Documents meeting the gold:

| Reading | All 114 | Papers | EPUB books | PDF books |
| --- | --- | --- | --- | --- |
| Heuristics | 89 | 45 | 24 | 20 |
| Model alone, first instructions | 62 | 29 | 19 | 14 |
| Model alone, instructions listing front and back matter, larger sheet | 85 | 43 | 27 | 15 |
| Model reviewing the heuristics' reading | 89 | 46 | 26 | 17 |
| Model only where the heuristics are weak | 89 | 45 | 24 | 20 |

The two readers are complementary rather than ranked: the model alone and the heuristics both pass
75 documents, the heuristics alone 14, the model alone 10. As a reviewer the model gains 7 documents
(subsections of a paper made units; references and contents a navigation does not list; an annex
printed as an ordinary line) and loses 7 (five of them by listing navigation lines the gold does not,
with the units still right). No reading measured so far beats the heuristics on this criterion, so
the model's reading is never applied by itself: since 2026-12-11 the app offers it on demand in the
structure review, beside the heuristics' reading, and the person chooses.

The statistics of the last full measurement (by kind, language, area and trait, the failing
documents by cause, the model's runs and their flaw) are in `RESULTS.md`.

## Manifest

`manifest.json` is `{ "entries": [ ... ] }`, validated with Zod (`src/manifest.ts`) on the host and
in the container; unknown fields are refused.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | `^[a-z0-9][a-z0-9-]{0,79}$`, unique; the corpus file is `<id>.<format>` |
| `kind` | `"paper"` \| `"book"` | passed to detection as `documentKind` |
| `format` | `"pdf"` \| `"epub"` | |
| `area` | string | field of knowledge |
| `language` | string | BCP 47 (`en`, `pt-BR`, `de`) |
| `title` | string | |
| `authors` | string[] | |
| `year` | integer \| null | |
| `license` | string | SPDX id or a short statement |
| `licenseEvidenceUrl` | https URL | where the license is stated |
| `landingUrl` | https URL | the human page of the document |
| `url` | https URL | the file itself |
| `sha256` | hex string, optional | written by `pin`; a download that differs is refused |
| `bytes` | integer, optional | written by `pin` |
| `pages` | integer \| null, optional | PDF page count as curated |
| `traits` | string[] | free tags (`two-column`, `scanned`, `no-outline`...), aggregated by `score` |
| `notes` | string, optional | |

## Threat model

The corpus is untrusted: a PDF or EPUB may be crafted to exploit a parser (pdfium, docling-parse,
pdf.js, the zip reader, lxml, onnxruntime, Pillow...) or to exhaust resources.

What the lockdown does:

- Every container runs `--read-only`, `--cap-drop ALL`, `--security-opt no-new-privileges`, as
  user `10001:10001`, with `--pids-limit 512`, `--memory 6g` (no extra swap), `--cpus 6`, a 2 GiB
  `noexec` tmpfs on `/tmp`, Docker's default seccomp profile, and no host environment variables.
- `run`, `score` and `shell` run with `--network none`. Their only mounts: corpus (read-only),
  bundle (read-only), `docling_sidecar.py` (read-only), manifest and gold (read-only), output
  folder and conversion cache (read-write). Never the repository, the home folder, `.env`,
  `node_modules`, `samples/` or the Docker socket.
- `fetch` is the only container with a network, and it parses nothing beyond the first five bytes.
  It mounts the bundle and manifest (read-only), the corpus and the output folder (read-write). It
  sends a generic User-Agent (`memora-import-lab/1.0`), only HTTPS on every hop, at most five
  redirects, refuses hosts that resolve to loopback, private, link-local or reserved addresses,
  caps each file (40 MiB) and each entry's time (180 s), and waits 2–3 s between requests to the
  same host. It never writes the manifest; `pin` does that on the host from the report.
- The image holds no repository code and no secrets; the network is used only while building it.

What it does not protect against:

- A kernel or Docker Desktop VM escape: the container shares the Linux VM's kernel. The VM itself
  is the outer boundary between the corpus and macOS.
- Writes to the read-write mounts: a compromised run can write anything into `out/` and `cache/`
  (and `corpus/` during fetch). Treat those folders as untrusted output: read the reports as data,
  never execute or open them with tools that interpret active content.
- Poisoned cache: a compromised conversion could leave a cache entry that later runs reuse. Delete
  `.cache/import-lab/cache/` when in doubt.
- DNS rebinding during `fetch` (the address is checked before the request, not pinned) and the
  usual exposure of fetching from the internet: the fetch container can reach any public host.
- Denial of service beyond the limits above (a slow document still costs its time budget).

The `parity` command converts only the generated self-test PDF on the host (it checks the file's
hash against the self-test manifest), never a corpus file.

## Image versus the darwin sidecar

The image reproduces `packages/conversion/sidecar/runtime-manifest.json` for linux/arm64:

- Python 3.13.13 from the same python-build-standalone release (20260408), linux aarch64 build.
- The packages of `requirements-darwin-arm64.lock` at the same versions (`build-image` prints every
  difference from `pip freeze`). Deviations:
  - `torch==2.13.0+cpu` and `torchvision==0.28.0+cpu` from PyTorch's CPU index (the PyPI linux
    wheels pull in CUDA). Same release, CPU-only build; the darwin build may use MPS.
  - `antlr4-python3-runtime` and `pylatexenc` are built from their pure-Python sources (PyPI has
    no wheels; the darwin build does the same).
- The four Docling model repositories at the pinned revisions and the RapidOCR model set, laid out
  under `/opt/docling/artifacts` as `scripts/build-docling-sidecar.mjs` lays them out; `build-image`
  compares their file counts, sizes and content hashes with the darwin runtime's manifest.
- System libraries the darwin runtime gets from macOS: `libgl1` and `libglib2.0-0` (opencv) and
  `media-types` (`/etc/mime.types`). Without the latter, docling-core rejects every EPUB
  (`'application/epub+zip' is not a valid MIME type`): Python's `mimetypes` reads the system table,
  which macOS ships as `/etc/apache2/mime.types`. The sidecar now registers the EPUB type itself
  when the system's table lacks it (`_register_mime_types` in `docling_sidecar.py`), so an EPUB
  converts without that file, byte for byte as with it; the package stays in the image only until
  its next rebuild.
- Node 24.24.0 (the host's) and `pdfjs-dist`, `fflate`, `linkedom`, `zod`, `defuddle` with their
  dependencies, installed by `npm ci` from the subset of the repository's `package-lock.json`
  (same versions and integrity hashes).
