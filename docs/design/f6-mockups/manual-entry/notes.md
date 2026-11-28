# T237 (D47) manual entry: the workbench, the part composer and editing in place

Generator: `node gen-manual.mjs` here (shell `gen-shell.mjs`, copied from the import set and extended; helpers copied
from the import set's `gen-pagina.mjs`, kept here as a reference copy that refuses to run). It writes
`mock-<nn>-<frame>.<pt|en>.html` into this folder only. The renderer caps one capture at 6000 px, so a page holds at most
6 frames and the rest go to `mock-<nn>-<frame>-2.<pt|en>.html` (01, 03, 07, 08 and 09 have a `-2` page).
`DEBUG_OVERFLOW=1` adds an overflow checker (clipped text in red, a count in the caption band). Frames are 932 px (a
32 px caption band over a 900 px frame); dark as written, light by `html[data-theme="light"]`.

Final round renders (4 of 4): 1 = 1440 debug, 2 = 960 debug, 3 = 1440 final, 4 = 960 final; the generator and all 28
HTML pages are older than all 112 PNGs, none missing, none orphan (checked by script). See "Final round" at the end.
Repair after critics r3: 2 more renders (1440, 960) after the last change; again no PNG older than the generator or
any HTML page (checked by script).

Fix round renders (4 of the 4 allowed): 1 = 1440 debug, 2 = 960 debug, 3 = 1440 final, 4 = 960 final. No HTML or
generator change after renders 3-4: all 112 PNGs in `png/` are newer than their HTML, none is missing and none is an
orphan (checked by script). Looked at full size from ffmpeg crops: every caption band stacked (pt and en, both widths,
checker on: one overflow at 1440 in 6a, fixed; none at 960), every changed frame in dark pt (1440, panel crop), and
960 / light / en samples (2a, 3g, 5b, 7g, 8c, 9g en; 1a and 5b light).

## Direction

Everything stands on the import set: the Source page's anatomy (place line, serif `h1`, meta line, strip slot, the
F5 tab row `SourceTabRow`), the object pages' grid (600 text, the margin at 1440, hidden at 960), the two-row footer
(status over actions) whenever something is being edited, the raised sheet over the right gutter at 1440 and the
bottom drawer at 960, the warning strip, the confirm dialog, the catalogue rows, the D46 editor, and the edit form of
import 9a (label-left rows, the h1 itself as the "Título" field). The accent marks selection, the primary action, the
one row that is next, links and focus only. New pieces: the progress line (a 12-segment bar: written solid in the
source colour, generating striped and outlined, planned outlined), the parts list (one 40 px row grid on hairlines;
planned rows italic with an italic tertiary number, a dashed bottom rule, "a escrever" and a quiet "Escrever"; the
next row says "a seguir" with "Escrever" in accent), the margin's book card on a part's page (cover, "7 de 12
escritos · 1 gerando", the bar, "Continuar capítulo 6 N", "A seguir: 6 · Buracos negros · rascunho de ontem"), the after-save strip (info tone) and its quiet line, the Details tab in
reading and in editing on the same label-left grid.

Content: a Brazilian reader's library. Workbench and edits on "Uma breve história do tempo" (Hawking, 12 chapters:
1-5, 7 and 9 written, 6, 8, 10-12 planned, chapter 9 generating notes, so the top bar says "Gerando notas de 1 fonte"
wherever the book is in view); a new book "Raízes do Brasil" (catalogue, then plan from its contents); "Vidas secas"
made by hand with no language; the paper "The Power of Testing Memory" by its DOI; the issue "Quatro Cinco Um, nº 88"
(6 planned articles, 3 written; titles invented, no author named). en uses the English editions where one exists.

## Frames (45; pt and en; dark and light; 1440 and 960)

| id | decisions | D47 line served |
|---|---|---|
| 1a | Book page opens on "Capítulos 7": "7 de 12 escritos · 1 gerando" + bar, primary "Continuar capítulo 6 N" (6 = the lowest plan slot without a part, holding yesterday's draft, D1); rows in number order with pages (72 px column), state, notes; planned rows on the same grid; row 6 says "rascunho" and carries the only accent action, "Continuar" (a slot without a draft keeps "Escrever"); ch. 5 wraps (no truncation); "Ordenar capítulos", "Colar vários capítulos" below; margin: cover, record, "Plano: 12 capítulos · Editar plano"; at 960 the plan line sits above the list | The workbench (T240); "{written} de {planned} escritos", "a escrever", "rascunho", "pronta", "gerando notas", "só guardada", "precisa de você", "Plano: {count} capítulos", "Editar plano" |
| 1b | New book, no part (after 7c): "Este livro ainda não tem capítulos", focus on "Escrever capítulo 1 N"; the two other starts as quiet buttons on one line below; margin "Sem plano ainda" (no duplicate link) | A8; empty-state copy |
| 1c | Back after ⌘↵ (its own true state): row 6 focused (ring inset, on the list's edges), "gerando notas", "8 de 12 escritos · 2 gerando", 8 is "a seguir" with "Escrever capítulo 8"; top bar "2 fontes"; the live-region text is in the caption | "⌘↵ saves and returns to the book with the new row focused", "Capítulo {number} salvo. Gerando notas." |
| 1d | "Ordenar capítulos": count ("· 1 gerando") and bar kept; numbers become fields; the state column holds only "salvo"/"mudou" (76 px) and the titles take the rest, on one line (M2); two fixed numbers (7 was 8, 9 was 10) with the changed dot and "era n"; the batch saved 7 ("salvo") and stopped at 9 (changed by its notes run): row in warning (the 2 px bar at full strength in both themes) with "Recarregar linha" on its "era 10" sub-line; status "A ordem parou em “A seta do tempo”: esta parte mudou." + "O 7 já foi salvo."; left "1 número a salvar: o 9" | Order by number fields, one `editSource` per row, "Salvar ordem", the stop line |
| 1e | "Visão geral": summary, then "O resumo do livro é anterior aos capítulos mais recentes." with "Atualizar resumo do livro" | The stale line split by cause; A2 drawn for "both yes" |
| 1f | The issue's workbench: "Artigos 3", "3 de 6 escritos", "Escrever artigo N", rows with no number (a document glyph) in first-page order, planned from the issue's plan, "Colar vários artigos" | "Artigos", "Escrever artigo", articles ordered by first page, planned rows by title |
| 1g | The list could not be read: one warning line in its place with "Tentar de novo" | "Não foi possível ler os capítulos." |
| 2a | Part page: "Capítulo 7 de <book link>", "Anterior"/"Próximo" (tooltip: "Capítulo 9 · A seta do tempo", "o 8 ainda não foi escrito"); margin book card at 1440 (cover, "7 de 12 escritos · 1 gerando", bar, "Continuar capítulo 6 N", "A seguir: 6 · Buracos negros · rascunho de ontem"); at 960 the count and button on a line under the meta line (M1, D1: the same target as the book's page; 8a-8h and 9a-9g carry the same card and line) | "Capítulo {number} de {book}", "Anterior", "Próximo"; N on a part's page with its visible control |
| 3a | Part composer from N: "Capítulo 6 de …"; title "Buracos negros" with "do plano" beside it; locked kind chip, "Capítulo 6" (named "Número do capítulo, 6"), "Páginas 93– sugerido"; "Detalhes · Herdado do livro: Stephen Hawking, 2015, português" + "Alterar"; keys only on the buttons (the footer hint that repeated them is gone, 3a-3g); 3a is the first N on chapter 6, before the draft existed (the day after, N restores it: 3f) | The repeated act (T239): prefill, number rule, planned title, "sugerido", "Herdado do livro", "Alterar", ⌘⇧↵ |
| 3b | Text written; "Detalhes" sheet (drawer at 960) opened by "Alterar": "Herdado do livro" (Autoria, Ano, Idioma: "Ano", never "Data", D7) in bordered editable fields with a book glyph at the right and one legend in the header (import 4b / 7c pattern, fields at the accepted x); "Deste capítulo": Páginas, Tags, Contexto; Ano and Páginas sized to content (160 px); provenance line | "Herdado do livro", "do livro"; extracted vs manual provenance |
| 3c | Sibling warning before saving: the warning names chapter 7, offers "Abrir" (on the button's baseline) and "Usar o título do plano" | "Já existe um capítulo com este título neste livro: “{title}”" |
| 3d | After ⌘⇧↵: chapter 8 open, title and first page ready; status "Capítulo 6 salvo · Abrir", right "8 de 12 escritos"; top bar "2 fontes" | ⌘⇧↵, "Capítulo {number} salvo · Abrir" |
| 3e | Book with "und" language: "Idioma Português detectado", status "Usar português para o livro também?" + "Usar" | Language rule, "detectado", "Usar {language} para o livro também?" |
| 3f | Draft restored on reopen: "Rascunho do capítulo 6 de … recuperado · de ontem, 22:14" with "Descartar" | Drafts per container |
| 3g | Article composer ("Escrever artigo" from 1f): "Artigo de Quatro Cinco Um, nº 88", title "do plano"; chip row: one locked chip "Artigo" (`article`, D8; no number), "Páginas 6–11" from the plan, then "Autoria" shown and focused (not inherited, M3); "Detalhes · Herdado da edição: outubro de 2026, português" in full | Articles take no number ("the chip reads Artigo"); an issue's articles inherit date and language, not authors; "Artigo de {book}" |
| 4a | Add menu with a "Continuar" group heading: three recent containers with their next part (the book's: "capítulo 6 · Buracos negros · rascunho de ontem"); ⌘⌥N on the first | "Novo capítulo/Nova seção/Novo artigo em {title}", ⌘⌥N |
| 4b | ⌘K "capítulo": only the matching "Continuar" command (the book), then sources | A Cmd-K command per recent container |
| 4c | ⌘⌥N with no recent book: the status line at the panel's foot, nothing opens | "Nenhum livro recente: abra um livro ou crie um pelo Adicionar." |
| 5a | "Planejar pelo sumário": the empty, focused "Cole o sumário" field in the list's place, with an example; "Guardar plano" off | "Cole o sumário" |
| 5b | Preview: "7 capítulos reconhecidos · 2 linhas para conferir"; the seven checks in the tertiary tone; each unknown line in place, in a soft neutral row (no amber fill), with an empty number field, "Manter como parte sem número" and "Deixar de fora", tagged "Linha não reconhecida"; status says unchosen lines stay out | "{count} capítulos reconhecidos", "{count} linhas para conferir", "Linha não reconhecida", "Guardar plano"; non-numeric parts are legal |
| 5c | After "Guardar plano": 0 of 7 written, seven rows "a escrever" on the list grid, 1 "a seguir", focus on "Escrever capítulo 1"; margin says 2 lines were left out | A1: the plan in the book |
| 6a | "Colar vários capítulos": count ("· 1 gerando") and bar kept; text split at # headings in the structure editor's preview rows; the leading text not a chapter, with "Juntar ao capítulo 10" (en "Add to chapter 10"); 10-12 "do plano"; "Serão criados 3 capítulos: 10, 11 e 12"; mode chip + "Criar 3 capítulos ⌘↵" | A3, "Texto antes do primeiro título", "Serão criados {count} capítulos: {list}", "Criar {count} capítulos" |
| 6b | Partial failure: kicker "2 de 3 capítulos salvos · falta o 12", count "9 de 12 escritos · 3 gerando"; 10, 11 saved (bar striped as generating, top bar "3 fontes"), 12 not "porque o disco estava cheio"; "Tentar de novo ⌘↵" | "{saved} de {total} capítulos salvos", "Tentar de novo" |
| 7a | Entry "Título, ISBN, DOI ou link", kind chip "Livro", "Texto do livro inteiro" folded; "Será enviado ao catálogo: Raízes do Brasil" before any request; Recentes no longer list the book being created | A8; "Será enviado ao catálogo: {query}" |
| 7b | Catalogue rows (import 4a); "Usar estes dados ↵" on the chosen row | "Usar estes dados" |
| 7c | Record applied (import 4b), "Edição: edição crítica" from the record (en: the record has none, the field stays empty); Ano 160 px, ISBN 240 px; "Criar livro ⌘↵" | "Criar livro" |
| 7d | DOI pasted, Crossref answers with one record: it fills the empty fields on arrival (D5): "DOI reconhecido · o tipo foi para Artigo acadêmico" above the record's title, chip "Artigo acadêmico", "Detalhes" sheet (drawer at 960) with globe marks (Autoria, Veículo, Ano, Volume, Páginas, Idioma), the typed DOI with no globe; status "Preenchido pelo catálogo: o único registro deste DOI, do Crossref." + "Desfazer"; "Criar artigo acadêmico ⌘↵" live | "DOI reconhecido", "Preenchido pelo catálogo", "Criar artigo acadêmico" |
| 7e | Lookup off: the line links to Ajustes › Integrações; footer hint in the same "› Próximo:" style as 7a | the lookup-off line |
| 7f | ISBN typed: "ISBN reconhecido · o tipo é Livro", sent at once; its one record fills the empty fields on arrival (7c's page and sheet, cover included; the typed ISBN with no globe); status "Preenchido pelo catálogo: o único registro deste ISBN, da Open Library." + "Desfazer"; "Criar livro ⌘↵" live (a title search, 7b-7c, keeps the choice) | "ISBN reconhecido"; identifiers asked at once; D5 |
| 7g | "Edição de periódico" (the type label, D8) set by hand: "Nome da publicação *" beside the chip, "Texto da edição" on the line below; no catalogue record; "Criar edição ⌘↵" | the kind with its required `publicationTitle` beside the chip, "Criar edição" |
| 8a | "Renomear" beside the h1: the title becomes a field inside the h1, "↵ salva · Esc cancela" | Rename in the `h1` (T241) |
| 8b | "Editar fonte E": the h1 becomes the "TÍTULO" field, "Renomear" hides; Details becomes import 9a's label-left rows (Número do capítulo 96 px, Páginas • 117–131 160 px, Autoria, Idioma 240 px, Tags •, Contexto; short fields sized to content, D6); the meta line keeps the stored p. 117–132; footer "Ao salvar, nada é gerado…", "2 alterações não salvas: páginas e tags" | The form in place; "Editar fonte", "Título", "Salvar alterações"; E |
| 8c | The book's form (same anatomy; Ano 160, ISBN 240, Número de páginas 96, Idioma and Edição 240) + "Buscar no catálogo": sheet (drawer at 960) lists changes per field; "S. Hawking" (typed; also in the meta line) starts unticked; one "Aplicar 2 campos", the sheet closes by × (en "Unchanged: …") | "Buscar no catálogo", "Aplicar {count} campos" |
| 8d | Chapter 9 generating: "Editar fonte" in the disabled tone and "Renomear" boxless and tertiary (a disabled quiet button), both described by "Aguarde o fim do processamento para editar."; run line in the strip slot; read view on the same label-left grid | The run guard |
| 8e | Leave guard over the dirty form: the import panel's copy (D3) on its confirm dialog, focus on "Continuar aqui" | "Sair sem salvar?", "Você mudou esta fonte e não salvou. Continue para terminar, ou descarte as mudanças e siga em frente.", "Continuar aqui", "Descartar e sair" |
| 8f | After a metadata save: Details reading on the same grid with p. 117–131, meta line too; "Salvo" | "Salvo" for 3 s |
| 8g | Esc on the dirty form: nothing closes; one line, "Há mudanças não salvas: páginas e tags." (the count line beside the buttons goes) | Esc on a dirty form |
| 8h | Chapter 9 on "Conteúdo": "Editar texto" disabled with the same reason; "Renomear" boxless as in 8d | Both controls disabled while a run is active |
| 9a | "Editar texto": D46's editor in place ("Renomear" hides while it is open, as in 9d and 9e; 12 px bottom inset); the fixed typo highlighted; "1 alteração não salva: texto" | "Editar texto" (T241) |
| 9b | After the text save: info strip with an info icon, "Atualizar notas com o texto novo", "Agora não", the description always visible; the preview's h2 one step under the page h1 | The after-save strip |
| 9c | After "Agora não": the quiet line in the same slot, its action a small button as in 1e | The quiet line |
| 9d | Text conflict: the warning strip with three exits; status "Escolha como continuar: recarregar, copiar ou descartar." | The conflict on the text |
| 9e | After "Recarregar e manter" on the text: "Ao salvar, seu texto substitui a versão mais nova." | the reload-and-keep line |
| 9f | Form conflict: the same strip with the form's two exits (no "Copiar meu texto"); status "Escolha como continuar: recarregar ou descartar."; meta still p. 117–132 | The conflict on the form |
| 9g | After "Recarregar e manter" on the form: meta shows the newer p. 117–133; Páginas (117–131) and Tags ringed for review, "Mudou também: 117–133" under Páginas; status "Recarregado. Confira os 2 campos marcados antes de salvar." (en: 103–116 stored, 103–115 typed, 103–117 the other side) | "Mudou também: {value}" |

## Gesture counts (typing and pasting aside)

- Write the next chapter of a book in progress: from the book's page N, ⌘↵ = 2; from a chapter's page "Continuar
  capítulo 6" (N; the same target as the book's page), ⌘↵ = 2; from anywhere ⌘⌥N, ⌘↵ = 2; from Add chevron, "Novo
  capítulo em …", ⌘↵ = 3; by ⌘K: ⌘K, ↵, ⌘↵ = 3. Each further chapter in the same sitting: ⌘⇧↵ = 1.
- Plan a book from its table of contents: "Planejar pelo sumário", (paste), "Guardar plano ⌘↵" = 2; an unknown line
  costs 1 more only if the person wants it kept ("Manter como parte sem número", or a number typed); left alone it
  stays out.
- Fix a typo in a source's text and update its notes: "Conteúdo", "Editar texto", ⌘↵, "Atualizar notas com o texto
  novo" = 4 (3 when already on Conteúdo). A title typo: "Renomear", ↵ = 2.
- New book, journal issue or paper (D5): by an ISBN or a DOI with one catalogue record: chevron, "Novo livro, revista
  ou artigo…", (paste), ⌘↵ = 3 (7f, 7d: the record fills the empty fields on arrival); by a title search: chevron,
  row, ↵ on the chosen record, ⌘↵ = 4 (7b, 7c: the pick is a real decision); without the lookup (off, or no record):
  chevron, row, ⌘↵ = 3 (7e, 7g).

## Not drawn, and why

- Sections ("Seções", "Escrever seção {n}", "Seção {n} de {book}", "Colar várias seções"): the chapter frames with
  the copy swapped (numbered like chapters); the article variant, the one that differs, is drawn (1f, 3g).
- "Plano guardado só neste Mac": T238's fallback only. "Trocar capa": A9 not decided. Both conditional.
- "Texto do livro inteiro" open: the import set's 8b and 3a draw it.
- The part-draft discard question (D46's, import 6b) and the leave guard over the text editor (8e's dialog): the same
  components.
- "Atualizar resumo" for papers and issues, "Corrigir este trecho", "Publicado em" (A10).
- Catalogue no result / lookup error: the import set's 4d/4e; a link in the entry goes to D46's "Colar link".
- A global `?` shortcut sheet (F7); keys show on their controls (N, E, ⌘⌥N).

## Open questions for the orchestrator

Questions 1-10 of the fix round are answered by the evaluation's D1-D11 and removed. Left:

1. "Desfazer" after a catalogue fill (7c, 7d, 7f) is the accent link of import 4b's status row, not a quiet button:
   one component in both sets. Confirm, or change both in T202.
2. Registry labels in 1f's margin: "Publicação", "Número", "Data" are shorter than the registry's "Nome da
   publicação", "Número da edição", "Data de publicação" (D7). Not changed here (1f is at the bar, and three two-line
   labels in the 72 px label column would weigh more than the gain); T240 should use the registry's labels, with a
   wider label column if the margin needs it. The book margin's "Número de páginas" (D7) already wraps onto two lines.

## Fix round (critics r1: `critic-product-r1.md`, `critic-visual-r1.md`)

Must-fix:
- product 1a: FIXED. The pill reads "Gerando notas de 1 fonte" wherever chapter 9 generates (all book and part
  frames; "2 fontes" in 1c/3d, "3 fontes" in 6b). Cover ring moved up and shrunk; it clears the author's name.
- product 1d: FIXED. Two fields changed (7, 9) with the dot and "era 8/10"; 7 shows "salvo"; the stopped row has
  "Recarregar linha"; status right "O 7 já foi salvo."; count and bar stay visible.
- product 2a (+8*, 9*): FIXED. "Escrever capítulo 8 N" and "7 de 12 escritos" in the margin book card at 1440 and on a
  line under the part line at 960, on every part page.
- product 3a/3d (+3c/3e/3f): FIXED. Summary "Herdado do livro: Stephen Hawking, 2015, português"; body key hints
  removed (footer and button keycaps remain); "do plano" / "título segue a 1ª linha" beside the title.
- product 5a (now 5b): FIXED. Number field, "Manter como parte sem número", "Deixar de fora" per line, in a soft
  neutral row with a question glyph; no amber fill.
- product 8b (+3b/8c/8e/9f): FIXED. "Tags"/"Contexto" in both sets' forms and in the read view; Páginas changed to
  117–131 (en 103–115) against the stored 117–132 (en 103–116), and the en header agrees. Key alignment: question 2.
- product 8c: FIXED. The meta line says "S. Hawking" (the sheet covers the margin there; it is not shown).
- product 9f (now 9g): FIXED. Status "Recarregado. Confira os 2 campos marcados antes de salvar."; values stored
  117–132, other side 117–133 (shown in the meta line after the reload), typed 117–131; en coherent.
- visual 1a/1c/5b(now 5c): FIXED. One 40 px grid and hairlines; planned rows italic, italic tertiary number, dashed
  bottom rule, "a escrever"; "Escrever" a quiet tertiary text button, accent only on the next row. Bar: planned
  segments outlined, not dashed.
- visual 1b: FIXED. Primary alone, the two others as quiet text buttons on one line below; margin link dropped.
- visual 1c: FIXED. "próximo" removed from the title cell (state column says "a seguir"); focus ring inset.
- visual 3b: FIXED. Bordered fields, book glyph at the right, one legend in the header, default label column (fields
  at the accepted x), no badges, no fill; "Alterar" moved to the composer's Detalhes row (it opens this sheet).
- visual 8b/8c/9f(now 9g): FIXED. The h1 is the "TÍTULO" field while editing, "Renomear" hides, no boxed title;
  label-left rows (import 9a's `.props`); the read view (8d, 8f) uses the same grid.
- visual 8d: FIXED. "Renomear" in the disabled button tone (`.b.dis`), `aria-disabled`, described by the same reason.

Contract gaps:
- N control on a part's page: FIXED (2a and every part page).
- Form conflict strip before reloading: DRAWN, new 9f (old 9f is 9g).
- "Editar texto" disabled while processing: DRAWN, new 8h.
- Esc on a dirty form "Há mudanças não salvas": DRAWN, new 8g.
- "Cole o sumário" paste step: DRAWN, new 5a (old 5a/5b are 5b/5c).
- Sections and articles: articles DRAWN (1f workbench, 3g composer with "Artigo", "Artigo de {book}", authors not
  inherited); sections not drawn (same as chapters, see "Not drawn").
- "Revista" with its required publication title, "ISBN reconhecido": DRAWN, new 7g and 7f.
- "Não foi possível ler os capítulos.": DRAWN, new 1g.
- "rascunho" row state: DRAWN on row 6 in 1a (the draft 3f restores).
- "Plano guardado só neste Mac", "Trocar capa": REJECTED as conditional (D47: the fallback applies "If T238 has not
  merged…"; A9 "if an applied catalogue cover… the form offers Trocar capa; else it waits for F7"). Both critics
  accepted leaving them out.
- visual: leave-guard copy, edit-form anatomy, 7c mode select: orchestrator decisions; questions 3, 2/the Direction
  (9a's rows adopted here: D47's "same two-column grid" is read as label column + field column) and 10.

Polish taken: 1d/6a count kept; 1b one line; "próximo" tag renamed "a seguir"; 3b "Alterar" resolved and one form
layout; 3c "Usar o título do plano"; 3e lowercase "português"; 4b filter (only matching commands); 4c in the status
row at the panel's foot; 6a "Juntar ao capítulo 10"; 6b says why (disk full); 7a Recentes without the new book; 7e
"› Próximo:" hint; 8d disabled Renomear, "Editar texto" disabled (8h); 9d "Escolha como continuar…"; en "8 hasn't
been written yet" (the "with the new row focused" hint was removed with the body hints); title-origin tag beside the
title; part pages' margin book card; 7d DOI/ISBN in the sans with tabular figures and no empty cover slot; progress
bar generating segment striped and outlined; 8c one Cancel (the sheet closes by ×); 9b info icon, preview h2 at 19 px.
Polish not taken: one number column x for every list (1a's workbench row vs the import set's structure-editor row
`.srow` in 5b/6a are two accepted components; aligning them changes an accepted one); the "›" chevron in footers (it
is the import set's `next()` component, kept as is); 6a editing rows in place (the structure editor's preview mode
is T202's; not redrawn here).
Known limit: at 960 the hover tooltip in 2a covers part of "Renomear" (it is a hover state).

## Final round (brief: `orchestrator-evaluation.md`, M1-M3, D1-D11, polish)

Renders: 4 of 4 (1440 debug, 960 debug, 1440 final, 960 final). Looked at full size: every changed frame in dark pt at
1440 (1a, 1d, 2a, 3c, 3g, 7d, 7f, 7g, 8b, 8d, 8e, 9c), then en (1a light, 1d 960, 3g, 8g), light (1a en, 1d, 9d) and
960 (1a light, 1d en, 2a, 7d, 8b en); every caption band stacked with the overflow checker on (pt and en, both widths).
Debug round 1 found two things, fixed before the final renders: 7d's Autoria and Veículo were cut with an ellipsis in
the sheet (now two-line fields), and 7g's longer chip pushed "Texto da edição" past the column edge (the text
disclosure now sits on the line below the chip row, as the composer's second row does). Two small fixes from looking:
row 6's "rascunho" lost its pencil glyph so "Continuar" keeps its gap in the 140 px state column, and the card's
"rascunho de ontem" never breaks (no orphan word).

Changed per frame:
- M1/D1, one target for N: 1a primary "Continuar capítulo 6 N" and row 6 "rascunho" + "Continuar" (accent); 2a, 8a-8h,
  9a-9g book card "Continuar capítulo 6 N" and "A seguir: 6 · Buracos negros · rascunho de ontem", and the same button
  on the 960 line; 4a/4b the book's row "capítulo 6 · Buracos negros · rascunho de ontem". 1c and 3d keep their own
  state (after the save, the next is 8 and says "Escrever"). 5c, 1b, 1f keep "Escrever" (no draft).
- M2, 1d: state column 76 px holds "salvo"/"mudou" only; "Recarregar linha" moved to the stopped row's "era 10"
  sub-line; titles on one line at both widths, pt and en.
- M3/D8, 3g: one locked chip "Artigo"; "Autoria" in the chip row after "Páginas"; "Detalhes · Herdado da edição:
  outubro de 2026, português" printed in full.
- D2: ⌘ first on every keycap and caption (⌘⇧↵, ⌘⇧N, ⌘⌥N), and in this file.
- D3, 8e: "Sair sem salvar?", the new description for a source edit, "Descartar e sair", "Continuar aqui" (focused).
- D5: 7d and 7f redrawn (the record fills on arrival, globe marks, typed identifier unmarked, "Preenchido pelo
  catálogo: o único registro deste DOI/ISBN, do Crossref/da Open Library." + "Desfazer", primary live); 7b/7c keep the
  choice. Gesture counts rewritten (3 by identifier, 4 by title search, 3 without the lookup).
- D6: short fields sized to content in every form: 8b/8e/8g/9f/9g (number 96, pages 160, language 240), 8c (year 160,
  ISBN 240, page count 96, language and edition 240), the sheets of 3b (year, pages 160), 7c/7f (year 160, ISBN,
  language, edition 240) and 7d (year, pages 160, volume 96, language 240). Label column and field x unchanged.
- D7: 3b "Data" → "Ano"; the book margin's page count "Páginas" → "Número de páginas" (en "Page count"), as 8c's form.
- D8: 7g chip "Edição de periódico" (en "Periodical issue", `sourcePage.types.PeriodicalIssue`), "Criar edição", the
  hint and the footer say "edição"; 3g as above; the Add menu door keeps "Novo livro, revista ou artigo…".
- Polish: footer key hint gone (3a-3g); 6b kicker "2 de 3 capítulos salvos · falta o 12"; 8g one line ("Há mudanças
  não salvas: páginas e tags.", the left count dropped); 7c "Edição" filled from the record in pt (en record has none);
  7d no cover gutter (the card is gone); page column 72 px (1a, 1c, 1d, 1f, 5c); 960 book line under the meta line on
  every part page; 3c "Abrir" on the button baseline; 5b checks tertiary; 8d/8h disabled "Renomear" boxless and
  tertiary; 9a/9d/9e "Renomear" hidden while the text editor is open and a 12 px bottom inset under the editor; 1d's
  2 px warning bar at full strength in light too; "· n gerando" after the count wherever the bar shows a striped
  segment (1a, 1c, 1d, 6a, 6b and the part card); 9c's action a small button as in 1e; en "Add to chapter 10" (and the
  hint), "Draft saved 15:12", "Unchanged: …".
- D4, D9-D11: nothing to change (confirmed as drawn).

Rejected: none of the evaluation's items. Kept on purpose (not asked): 3a still shows the first N on chapter 6 with an
empty text (the day before the draft); 2a's hover tooltip at 960 now covers "Renomear" fully (a hover state, as noted
before); 1f's margin labels (open question 2).

### Final round, repair after critics r3 (must-fix only)

- 9g (pt/en, dark/light, 1440/960): the review ring now shows on Páginas and Tags. The rule `.fgrid .v.rev` never
  matched the D6 label-left form (it renders in `.props.fw`); widened to `.fgrid .v.rev,.props .v.rev` (warning
  border plus 1 px warning shadow), so "Confira os 2 campos marcados" points at two ringed fields, as the caption says.
- 5c (pt/en, dark/light, 1440/960): "Ordenar capítulos" is gone under the list at 0 of 7 written (D9: hidden while no
  chapter is written); `wbBelow(plan, order)` gained the `order` flag, 5c passes `false`; "Colar vários capítulos" stays.
- No other frame changed (`wbBelow()` defaults keep 1a and 1c as they were). Frame table, gesture counts and open
  questions unchanged by this repair. Rejected: none.

