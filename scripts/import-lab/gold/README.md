# Gold conventions

A gold file says how a careful reader would divide one document of the corpus. It is written from
the document's evidence sheet (`.cache/import-lab/out/<id>/digest.md`), never from the detector's
output (`structure.json`, `comparison.md`), so it stays independent of the code under test.

File: `<id>.json`, `{ "id", "basis", "divisions": [{ "title", "level", "kind"?, "processable"? }],
"notes"? }`. `basis` names the evidence used; start it with `low-confidence:` when the evidence did
not settle the structure (those files are reported but should not drive a heuristic change).

## Evidence, strongest first

1. The native navigation (EPUB nav or NCX, PDF outline) when it is real structure. Word bookmarks
   and export debris (`_GoBack`, `_Ref123`, `MTBlankEqn`, `Blank Page`, file names) are not.
2. The printed contents page.
3. The Markdown heading lines.
4. Heading-like plain lines the converter did not mark as headings.
5. The curators' hints (`expectedTopLevel`, read from a publisher's HTML page, unverified).

## What a division is

- List the divisions the document's own table of contents would list, in document order. `level`
  starts at 1. At most three levels; deeper headings are left out.
- `title` is the text as printed, without Markdown marks, with its numbering ("2.1 Controles
  democráticos", "CAPITULO II"). A chapter printed as a number line followed by a title line is one
  division: "CAPITULO I De uma idéa mirifica". Prefer the navigation's wording when it exists.
- A cover or title page is a division only when it is a page of its own with content (a title page
  reproduced from the original edition, a cover the navigation names "Capa"); a navigation entry
  that is just the book's title line is not.
- `kind` follows what the item is, not where it stands: a contents list printed at the end is
  `frontmatter`-like navigation and takes kind `backmatter` only because it closes the book; an
  "about the author" at the front is `frontmatter`.
- Pages the EPUB tool generated (a page list, a second machine-made table of contents) are left out
  when the book prints its own contents; a generated contents page that is the only one is listed
  as `frontmatter`, `processable: false`.
- Never a division: the document's own title, author and publisher lines, "FIM"/"THE END", running
  heads, page furniture, keywords, correspondence and affiliation blocks, figure, table and box
  captions, list items, the labels inside a structured abstract, and a distributor's header.

## Books

- **Units** (`processable: true`, kind `chapter`): the chapters, or what stands for them: the
  stories of a collection, the acts of a play, the essays, lessons, sermons or letters of a volume,
  the poems of a collection. An appendix is a unit (kind `appendix`).
- A part, book or section that only groups chapters: kind `part`, `processable: false`. A part with
  its own text and no chapters under it is the unit.
- Inside a unit (numbered subdivisions of a story, the scenes of an act): kind `subsection`,
  `processable: false`.
- Front matter (title page or cover when the navigation lists it, dedication, epigraph, contents,
  preface, foreword, editor's or publisher's note): kind `frontmatter`, `processable: false`. An
  introduction, preface or prologue of more than about 3,000 characters keeps kind `frontmatter`
  and is listed without the flag (either way).
- Back matter (notes, bibliography, glossary, index, colophon, about the author, advertisements, a
  distributor's licence such as Project Gutenberg's): kind `backmatter`, `processable: false`. An
  epilogue or afterword that belongs to the work keeps kind `backmatter` and is listed without the
  flag, unless it is plainly a chapter of the narrative (then kind `chapter`, `processable: true`).
- When the unit-level divisions number more than 80 and are short (a book of 200 poems, a diary of
  dated entries), list them and leave the flag off all of them (either way), and say so in `notes`.

## Papers

- Level 1: the main sections as the author structured them, from the first body section to the
  last, with the references, acknowledgements and appendices. Levels 2 and 3: their subsections.
- **Units** (`processable: true`, kind `section`): the level-1 body sections; an appendix (kind
  `appendix`). Subsections: kind `subsection`, `processable: false`.
- Abstract, resumo, resumen, author summary (kind `frontmatter`) and references, notes,
  acknowledgements, funding, author contributions, supporting information (kind `backmatter`) are
  listed without the flag (either way).
- A paper with no internal headings has `divisions: []` apart from whatever of the above it prints;
  say so in `notes`. When the body starts without a heading (no "Introduction" title), list what is
  printed and say so in `notes`.
