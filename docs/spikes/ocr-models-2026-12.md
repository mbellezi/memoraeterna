# Local OCR models for article import: a bench on Portuguese and English pages (record only, 2026-12-10)

Asked by the owner on 2026-12-10 ("instale as outras sugestões de modelo e faça as comparações tanto em português
quanto inglês"). This is a record of measurements. It adopts nothing: no catalog entry, default or sidecar change
follows from it without the owner's decision (plan decision 26). The same day's fix to the bundled OCR (commit
`8009a7fd`, RapidOCR on onnxruntime with PP-OCRv6) is the "docling" arm below.

Everything lives in the git-ignored `.cache/ocr-bench/`: `code/` (corpus builder, runners, scorer), `corpus/` (page
images, single-page PDFs, text references, `manifest.json`), `runs/<engine>/` (Markdown per page and `timings.json`),
`results/` (`scores.json`, `summary.md`), `models/REVISIONS.txt` (repository revisions and licenses).

## What was measured

**Corpus.** Fourteen pages of open-access articles (CC BY), seven in Portuguese and seven in English, one per kind:
front page with abstract, prose, tables, table and chart, chart, diagram, display formulas. Sources: the golden
library's PLOS ONE paper (Murre and Dros 2015) and Transinformação paper (2025), and articles of the Revista
Brasileira de Ensino de Física, vol. 47 (2025), downloaded from SciELO into `.cache/ocr-bench/sources/`. The
Portuguese chart is a bar chart with 64 labelled bars; the English one has three scatter plots and a table; both
diagrams are box-and-arrow figures.

**Scans.** Each born-digital page is rendered at 200 dpi in grey with a skew of up to 0.6 degrees, light noise and
blur, and JPEG quality 78 (`code/make_corpus.py`, seeded per page). Every engine reads the same PNG. The
"docling-pdf" arm reads the born-digital page instead, as a reference for what a PDF with a text layer gives today.

**Reference and scores.** The page's text layer (`pdftotext -raw`), without its first two and last three lines
(running heads and footers, which Docling and the layout pipelines drop by design). Scores per page
(`code/score.py`): word coverage and precision over the multiset of words of two or more letters (NFKC, lowercase,
HTML/OTSL tags and common LaTeX commands removed), coverage of words with diacritics, coverage of numbers. These
scores are blind to order and structure, so tables, formulas, charts and diagrams were also judged by hand against
the page images (section "Structure, judged by hand").

**Machine and runtimes.** Apple M4 Max, 64 GB, macOS 27.2, on AC power, by day, one engine at a time with the MLX
buffer cache capped at 2 GB. Python arms: mlx 0.32.5, mlx-vlm 0.8.4, transformers 5.27.0, docling-core 2.110.0, in a
throwaway venv. Docling arms: the bundled sidecar (Docling 2.111.0). Greedy decoding everywhere. Timings are per page
after the model is loaded; peak MLX memory is `mx.get_peak_memory()` per page.

## Engines

| Arm | What runs | Model and revision | License |
| --- | --- | --- | --- |
| docling-pdf | Bundled Docling on the born-digital page (text layer, no OCR) | sidecar | MIT |
| docling | Bundled Docling on the scan: layout, TableFormer, RapidOCR PP-OCRv6 on onnxruntime | sidecar after `8009a7fd` | MIT / Apache-2.0 |
| docling-formula | Same, with Docling's own formula model (CodeFormulaV2, bundled, off by default) | sidecar | Apache-2.0 |
| lighton | LightOnOCR-3-0.8B, whole page to Markdown, 8-bit | `prithivMLmods/LightOnOCR-3-0.8B-MLX` @ `8b51c20e`, folder `8bit` | Apache-2.0 |
| granite | Granite Docling V2 500M, whole page to DocLang, then docling-core to Markdown, bf16 | `ibm-granite/granite-docling-v2-500m-mlx` @ `b0962ae8` | Apache-2.0 |
| glm-page | GLM-OCR alone on the whole page ("Text Recognition:"), 8-bit | `mlx-community/GLM-OCR-8bit` @ `350a346b` | MIT |
| glm | PP-DocLayoutV3 regions, then GLM-OCR per region (text, table, formula prompts) | as above, plus `HashNuke/pp-doclayout-v3-mlx` @ `cd50996a` | MIT, Apache-2.0 |
| paddle | PP-DocLayoutV3 regions, then PaddleOCR-VL-1.8 per region (text, table, formula, chart prompts), 8-bit | `mlx-community/PaddleOCR-VL-1.8-8bit` @ `4c7db27f`, plus the layout model | Apache-2.0 |

The two layout pipelines follow the vendors' recipe (layout model, then region prompts) in a few lines of
`code/run_vlm.py`; they are not the vendors' SDKs. Images and diagrams are skipped by both, as the vendors do; only
PaddleOCR-VL has a chart prompt.

## Scores

Means over the seven pages of each language. "Accented" is not meaningful in English (a handful of reference words).

| Arm | Lang | Words, coverage % | Words, precision % | Accented % | Numbers % | s/page | Peak memory GB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| docling-pdf | pt | 92.9 | 84.9 | 92.7 | 91.3 | 0.7 | 1.9 (process) |
| docling-pdf | en | 90.2 | 91.7 | — | 84.4 | 0.7 | |
| docling | pt | 93.4 | 84.7 | 93.0 | 89.4 | 3.0 | 4.3 (process) |
| docling | en | 90.3 | 91.6 | — | 84.4 | 2.9 | |
| docling-formula | pt | 93.9 | 80.3 | 93.0 | 93.0 | 64.9 | 4.9 (process) |
| docling-formula | en | 95.5 | 86.9 | — | 95.3 | 100.1 | |
| lighton | pt | 94.7 | 79.2 | 92.4 | 99.2 | 5.4 | 2.46 (MLX) |
| lighton | en | 96.1 | 84.3 | — | 98.0 | 5.5 | 2.46 |
| granite | pt | 94.2 | 82.7 | 91.7 | 99.0 | 4.5 | 2.58 |
| granite | en | 95.6 | 86.5 | — | 97.6 | 4.8 | 2.58 |
| glm-page | pt | 87.5 | 85.1 | 88.0 | 78.0 | 11.2 | 3.03 |
| glm-page | en | 90.4 | 88.4 | — | 82.7 | 10.7 | 3.03 |
| glm | pt | 92.7 | 81.5 | 91.1 | 94.9 | 4.9 | 2.89 |
| glm | en | 95.2 | 87.1 | — | 95.7 | 4.8 | 2.85 |
| paddle | pt | 94.1 | 79.3 | 92.3 | 95.3 | 4.9 | 2.46 |
| paddle | en | 95.3 | 80.7 | — | 96.0 | 4.9 | 2.37 |

Per page (word coverage %):

| Page | docling | lighton | granite | glm | paddle |
| --- | --- | --- | --- | --- | --- |
| en-front | 95.4 | 97.8 | 95.2 | 95.6 | 95.6 |
| en-prose | 97.8 | 97.8 | 97.6 | 97.8 | 97.8 |
| en-tables | 97.2 | 97.6 | 97.8 | 97.3 | 97.6 |
| en-table-chart | 100.0 | 96.4 | 95.4 | 100.0 | 100.0 |
| en-chart | 99.2 | 99.5 | 99.5 | 99.5 | 99.5 |
| en-diagram | 95.0 | 94.0 | 94.0 | 94.0 | 94.0 |
| en-formulas | 47.3 | 89.9 | 89.9 | 82.0 | 82.9 |
| pt-front | 93.1 | 93.4 | 93.1 | 93.1 | 93.7 |
| pt-prose | 92.2 | 92.9 | 92.2 | 91.9 | 92.9 |
| pt-tables | 98.7 | 97.5 | 96.9 | 96.6 | 98.4 |
| pt-tables-text | 97.2 | 97.0 | 96.0 | 95.8 | 95.8 |
| pt-chart | 95.1 | 95.5 | 94.9 | 95.1 | 95.5 |
| pt-diagram | 96.4 | 97.3 | 97.0 | 97.0 | 97.6 |
| pt-formulas | 80.8 | 89.2 | 89.4 | 79.6 | 84.5 |

## Structure, judged by hand

- **Prose and accents.** After `8009a7fd` every arm reads Portuguese prose and its accents alike (92-95 % of words,
  91-93 % of accented words); the remaining gap is mostly hyphenation and reference-layer noise. Portuguese is not a
  discriminating factor among these engines any more.
- **Tables.** Every arm except glm-page rebuilt every table of the four table pages with the right rows, columns and
  values (the English page's stacked table included; LightOnOCR splits it into four sub-tables). Formats differ:
  Docling and Granite give Markdown tables, LightOnOCR and GLM-OCR HTML with `rowspan`, PaddleOCR-VL OTSL tokens
  (`<fcel>`, `<nl>`), which need a small converter. GLM-OCR on the whole page lost the tables.
- **Formulas.** Docling writes `<!-- formula-not-decoded -->` for every display formula. The four models write
  correct LaTeX for the sampled equations; LightOnOCR and Granite keep the equation numbers (`\tag{25}`), the layout
  pipelines drop them (the number is a separate region). Docling's own formula model is not an option: 667 s and
  419 s on the two formula pages, and its LaTeX falls into loops (`\intertext{ a s a t h a p s }` repeated for
  thousands of characters).
- **Charts.** Only PaddleOCR-VL's chart prompt extracts data. On the Portuguese bar chart it returned all 64 bars with
  every value right and four misspelt country names. On the English scatter plots it invented data: wrong axis scale
  (0.000006 Hz for 6 000 Hz) and points on a regular grid that is not in the figure. The other arms keep a chart as an
  image (LightOnOCR writes `![image](image_1.png)`, Granite labels it, Docling keeps axis numbers only).
- **Diagrams.** No arm transcribes the text of a box-and-arrow figure. Granite labels the Portuguese one `flow_chart`
  but gives no content; the layout model calls both `image`.
- **Layout pipeline defect.** The MLX PP-DocLayoutV3 conversion names two label ids `formula` (display and inline),
  so inline formulas and units inside table headers become separate "formula" regions: duplicated text and inflated
  formula counts in glm and paddle (lower precision in the scores).

## The Swift helper's runtime (mlx-swift-lm 3.31.4)

A throwaway Swift package with the helper's exact pins (`.cache/ocr-bench/swift-check/`, built with
`--build-system native` and the helper's `mlx.metallib`) ran the same model folders:

- **LightOnOCR-3-0.8B** does not load as published: swift-transformers 1.3.3 rejects the tokenizer class
  `Qwen3_5Tokenizer`. With `tokenizer_class` set to `Qwen2Tokenizer` in a copy of `tokenizer_config.json` it runs
  and matches the Python output (word coverage 97.5 / 89.2 / 97.8 % on pt-tables, pt-formulas and en-prose, the same
  as Python). Memory is the catch: 13.2 GB peak at the scan's full size, 6.4 GB with `max_pixels` 2,000,000 added to a
  copy of `preprocessor_config.json` (same coverage, 4-7 s per page), against 2.5 GB in Python.
- **GLM-OCR** loads and runs (architecture `glm_ocr` is in 3.31.4), but the Swift tokenizer decodes its output wrongly:
  spaces disappear ("fenômenosnosprocessosmemorialísticos") and `>` is lost in table tags (`<table border="1<tr<td>`).
  Formulas come out right. On a whole page it also loops. Not usable in the helper as it stands.
- **Granite Docling V2** and **PaddleOCR-VL** have no architecture in mlx-swift-lm 3.31.4 (nor in 3.33.0); they run
  only in Python mlx-vlm.

## Reading of the results (mine, for the owner's decision)

- For born-digital PDFs, which is most of what is imported, today's Docling path already reads text and tables well;
  what it lacks is formulas (none) and any content from charts and diagrams.
- For scans, the fixed RapidOCR is on par with the models for prose and tables; the models add formulas as LaTeX and
  about 6-10 points of number coverage.
- LightOnOCR-3-0.8B is the only model here that runs in the existing Swift helper with quality equal to Python and
  needs no layout stage, at the price of two config overrides and about 6 GB of memory per page at 2 MP.
- Granite Docling V2 500M is equal in quality and fits Docling's own document model (DocLang to DoclingDocument),
  but needs Python MLX (mlx-vlm), which `STACK.md` does not allow today.
- PaddleOCR-VL-1.8 is the only one that reads bar charts into data, and also invents data on scatter plots.
- Diagrams stay unread by all of them.

## Limits

- Fourteen pages, one per kind and language; a single run per arm; no repeated timings.
- The scans are synthetic (rendered and degraded), not paper scans.
- The text reference is the PDF's text layer, whose formulas and ligatures are themselves noisy; scores on formula
  pages are approximate.
- The Swift check covered three pages for LightOnOCR and five region crops for GLM-OCR, not the whole corpus.

## Adoption (2026-12-10)

The owner adopted LightOnOCR-3-0.8B for display formulas only: Docling keeps reading everything else, and each
formula it locates is cropped and read through the `ocr` route (the local model, else in Hybrid and Cloud the remote
writer; nothing in Local without the model). In the helper the two overrides became none on disk: the tokenizer class
is aliased in memory and the encoder's pixel cap is a per-request option (1,000,000 for a crop). Real chain on the two
formula pages (Docling crops, helper `ocr`, LaTeX put back into the Markdown): 19 of 19 and 29 of 29 formulas read,
about 0.17 s per formula after a 1 s load, peak footprint 1.5 GB.

## Remote reader: gpt-5.6-luna (2026-12-10)

The same 48 crops sent to gpt-5.6-luna through the Codex Responses adapter (the owner's ChatGPT sign-in), with the
`ocr.formula` prompt, beside LightOnOCR in the helper. Both read all 48. Ignoring spaces and `\left`/`\right`, 23 of 48
answers are identical; most other differences are an equation number one model keeps and the other drops, or a
trailing comma. Real errors: LightOnOCR put a spurious `\int` before three English equations, read sigma as `s`,
epsilon squared as `e^2`, and `q_{k\ell}` as `q_\ell`; Luna added `】【。` after one formula (now stripped by
`normalizeFormulaLatex`). Luna took 1.0 to 10.8 s a formula (median 2.7 s; its reasoning reached 516 tokens) against
about 0.17 s locally.

Token calibration: Luna's input tokens were 50.7 + 1.197 per 32x32-pixel patch of the image, within 0.4 token for all 48
crops and the 252x84 test fixture (text-only prompt: about 50 tokens). Output tokens: median 94, 90th percentile 219,
largest 558. `packages/ai/src/image-tokens.ts` plans a Codex image at 1.25 a patch plus 16; the 48 crops took 5,069
input and 5,312 output tokens in all.
