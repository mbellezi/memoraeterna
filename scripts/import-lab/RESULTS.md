# Import lab: results

The statistics of the battery as measured on 2026-12-11 (detector of commit `6901d4ec`, scorer of
`2e6ccf8b`), kept here because the documents, the conversions and every output were removed from
the machine that day. `README.md` says how to have them again and what the numbers mean: a
document passes when its navigation F1 and its units F1 are both at least 0.90 and it has no
invariant issue. Regenerate this file by hand from `score-report.json` after a new full run.

## Corpus

114 public documents, all with a gold file: 53 papers (PDF), 30 books in PDF, 31 books in EPUB.

## Heuristics: documents meeting the gold

| | Before the rewrite (`e94c07fa`) | After (`6901d4ec`) |
| --- | --- | --- |
| All 114 | 14 | 89 |
| Papers (PDF), 53 | 3 | 45 |
| Books (EPUB), 31 | 9 | 24 |
| Books (PDF), 30 | 2 | 20 |
| Documents with overlapping units | 12 | 0 |

PDF books after the rewrite: 18 of the 23 born-digital ones and 2 of the 7 scans (the owner's
ruling: born-digital PDF books are the bar, scans are best effort).

## By kind and format

| | Documents | Passing | Navigation F1 (mean) | Units F1 (mean) |
| --- | --- | --- | --- | --- |
| book/epub | 31 | 24 | 0.84 | 0.88 |
| book/pdf | 30 | 20 | 0.74 | 0.76 |
| paper/pdf | 53 | 45 | 0.97 | 0.95 |

## By language

| | Documents | Passing | Navigation F1 (mean) | Units F1 (mean) |
| --- | --- | --- | --- | --- |
| en | 55 | 45 | 0.89 | 0.88 |
| pt (all) | 53 | 41 | 0.87 | 0.89 |
| pt-BR | 32 | 26 | 0.95 | 0.94 |
| pt | 18 | 15 | 0.84 | 0.89 |
| es | 5 | 2 | 0.70 | 0.80 |
| pt-PT | 3 | 0 | 0.17 | 0.32 |
| fr | 1 | 1 | 1.00 | 1.00 |

`pt (all)` adds `pt`, `pt-BR` and `pt-PT`. The three `pt-PT` documents are EPUBs generated from
scans, with no navigation and no headings.

## By area

| | Documents | Passing | Navigation F1 (mean) | Units F1 (mean) |
| --- | --- | --- | --- | --- |
| humanas | 28 | 22 | 0.90 | 0.92 |
| literatura | 28 | 23 | 0.82 | 0.84 |
| exatas | 22 | 20 | 0.96 | 0.96 |
| biologicas | 17 | 11 | 0.93 | 0.88 |
| filosofia | 7 | 6 | 0.93 | 1.00 |
| ciencias-sociais | 4 | 2 | 0.66 | 0.74 |
| computacao | 2 | 2 | 0.99 | 0.97 |
| direito | 2 | 2 | 0.96 | 1.00 |
| religiao | 2 | 0 | 0.13 | 0.00 |
| divulgacao | 1 | 1 | 0.97 | 1.00 |
| politica | 1 | 0 | 0.75 | 0.25 |

## By trait (traits of at least four documents)

| | Documents | Passing | Navigation F1 (mean) | Units F1 (mean) |
| --- | --- | --- | --- | --- |
| front-matter | 28 | 19 | 0.77 | 0.78 |
| back-matter | 18 | 10 | 0.65 | 0.61 |
| born-digital | 18 | 13 | 0.84 | 0.87 |
| numbered-sections | 15 | 15 | 0.98 | 0.98 |
| chapters-numbered-arabic | 14 | 11 | 0.86 | 0.91 |
| deep-subsections | 14 | 11 | 0.97 | 0.91 |
| unnumbered-sections | 14 | 11 | 0.99 | 0.91 |
| bilingual-abstract | 13 | 10 | 0.98 | 0.94 |
| gutenberg-epub3 | 8 | 8 | 0.97 | 1.00 |
| epub-sibling | 7 | 5 | 0.74 | 0.71 |
| essays | 7 | 4 | 0.85 | 0.89 |
| short-stories | 7 | 5 | 0.79 | 0.83 |
| two-column | 7 | 7 | 0.99 | 0.99 |
| chapters-titled-only | 6 | 4 | 0.90 | 0.89 |
| long-references | 6 | 6 | 1.00 | 0.98 |
| structured-abstract | 6 | 4 | 0.99 | 0.90 |
| block-quotes | 5 | 5 | 0.99 | 0.98 |
| chapters-roman | 5 | 5 | 0.96 | 0.97 |
| essays-by-different-authors | 5 | 4 | 0.94 | 1.00 |
| footnotes-or-endnotes | 5 | 4 | 0.93 | 0.85 |
| many-tables | 5 | 4 | 1.00 | 0.96 |
| parts-and-chapters | 5 | 5 | 0.97 | 0.99 |
| play-acts-scenes | 5 | 3 | 0.57 | 0.60 |
| scan-with-text-layer | 5 | 2 | 0.41 | 0.43 |
| tables-and-statistics | 5 | 3 | 0.95 | 0.94 |
| textbook-lessons | 5 | 5 | 0.97 | 1.00 |
| appendices | 4 | 4 | 0.99 | 0.96 |
| many-equations | 4 | 4 | 0.94 | 0.96 |
| poetry | 4 | 4 | 0.96 | 0.97 |
| roman-sections | 4 | 4 | 0.99 | 1.00 |
| theorem-proof | 4 | 4 | 0.95 | 1.00 |
| wikisource-export | 4 | 3 | 0.92 | 0.81 |

A document carries several traits, so the rows overlap.

## The 25 documents that do not meet the gold

By cause: the text is unreadable or carries no structure a rule can read (8); the converter lost
a heading or the document prints it as an ordinary line (7); the units are right but the
document's own navigation does not list something the gold does (6); units finer than the gold (4).

| Kind | Format | Language | Documents |
| --- | --- | --- | --- |
| paper | pdf | en | 4 |
| book | epub | en | 3 |
| book | pdf | en | 3 |
| book | pdf | pt-PT | 3 |
| paper | pdf | pt-BR | 3 |
| book | epub | pt | 2 |
| book | pdf | pt-BR | 2 |
| book | epub | es | 1 |
| book | epub | pt-BR | 1 |
| book | pdf | es | 1 |
| book | pdf | pt | 1 |
| paper | pdf | es | 1 |

## The model's reading (measured once, with a known flaw)

The owner's writer, `gpt-5.6-luna` through the Codex sign-in, low reasoning, strict schema. Every
one of the 114 answers of each run was valid at the first attempt; a median of about 4,000 input
and 900 output tokens and 15 seconds per document; about 2.3 million tokens for the three runs.
Documents meeting the gold:

| Reading | All 114 | Papers | EPUB books | PDF books |
| --- | --- | --- | --- | --- |
| Heuristics | 89 | 45 | 24 | 20 |
| Model alone, first instructions | 62 | 29 | 19 | 14 |
| Model alone, instructions listing front and back matter, larger sheet | 85 | 43 | 27 | 15 |
| Model reviewing the heuristics' reading | 89 | 46 | 26 | 17 |
| Model only where the heuristics are called weak | 89 | 45 | 24 | 20 |

- The two readers fail on different documents: with the second instructions, both pass 75, the
  heuristics alone 14, the model alone 10; at least one passes 99.
- As a reviewer the model gains 7 documents and loses 7.
- Ceilings of the evidence sheet (answers mapped from the gold, no model): 103 of 114 when it
  proposes, 104 when it reviews. The automatic reading returned unchanged scores 89, the same
  documents as the heuristics.
- The weak-structure trigger calls 10 documents weak: 9 of the 25 failing and 1 passing.
- **The flaw**: the sheets of these runs read each line's page at the sidecar's block offsets, which
  are not positions in the Markdown, so most `p<page>` marks were wrong (430 of 2,510 heading lines
  carried the right page; 2,491 after the fix of 2026-12-11, `7458fa03`). The heuristics' numbers
  do not depend on those pages. The model's numbers were not measured again with the right pages,
  nor with the sentence about the note's language added to the instructions the same day.

In the app the model's reading is offered on demand in the structure review, never applied by
itself (2026-12-11). Its first live run, on a Portuguese paper outside this corpus: the heuristics
proposed 11 sections with front matter among the units, the model the 6 body sections.
