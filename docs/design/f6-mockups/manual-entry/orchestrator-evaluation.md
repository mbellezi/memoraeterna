# T237 mock pages: the orchestrator's evaluation (Sun 2026-11-15 08:54 -0300)

Workflow wf_30c94089-383: designer, two critics, one fix round, two critics again. Round 2 is not at the bar: three
frames under 4 (2a, 1d, 3g), three must-fix. I read both round-2 reports and looked myself, dark pt-BR at full size,
at 1a, 1d, 2a, 3a, 3b, 3g, 5b, 8b, 8c and 9a, and at the import set's 9a beside them. The set is close: the workbench
(1a), the part composer (3a, 3b), the plan preview (5b) and the catalogue diff (8c) are at the level of the accepted
import set. One last fix round, then two critics on the changed frames.

## Must-fix (all three critics' findings stand)

M1. **One target for N.** The spec's Keys paragraph says N on a part's page writes "the next part of that container";
    that is D47's number rule (the lowest plan slot without a part), the same chapter the book's page offers. In this
    book state it is chapter 6, which holds yesterday's draft. Every frame with the book card or the 960 under-line
    (2a, 8a-8h, 9a-9g) says what 1a, 4a and 4b say.
M2. **1d's grid.** The state column takes its content's width; titles get the rest and sit on one line as in 1a.
M3. **3g.** "Autoria" sits in the chip row after "Páginas" (as 7g places the publication title); the "Detalhes" line
    prints its full summary.

## My decisions on the open questions (the designer applies them; the spec follows in the batched edit)

D1. **A slot with a draft says "Continuar".** The primary ("Continuar capítulo 6" N), the row's action and the book
    card on part pages; "A seguir: 6 · Buracos negros · rascunho de ontem". New strings, accepted.
D2. **Modifier order: the app's literal order, ⌘ first** (⌘⇧↵, ⌘⇧N, ⌘⌥N), as `palette/commands.ts:128-142` writes
    today and as the accepted import set prints. D47's ⌥⌘N and ⇧⌘↵ are re-printed in the batched spec edit.
D3. **Leave guard: today's strings of the import panel** (`import.leave`: "Sair sem salvar?", "Continuar aqui",
    "Descartar e sair"; they exist in five locales), with one new description for a source edit ("Você mudou esta
    fonte e não salvou. Continue para terminar, ou descarte as mudanças e siga em frente."). D47's "Descartar
    mudanças e sair?" line is replaced.
D4. **Conflict status: this set's copy** ("Escolha como continuar: recarregar, copiar ou descartar." / "… recarregar
    ou descartar."). T236 carries it back to import 9c (text only, no render). The before-save hint is D47's ("Ao
    salvar, nada é gerado. Depois você escolhe se atualiza as notas.") in both hosts.
D5. **Catalogue by identifier costs 3.** When the entry holds an ISBN or a DOI and the catalogue answers with one
    record, the record fills the empty fields on arrival (globe marks; status "Preenchido pelo catálogo" with
    "Desfazer"), and ⌘↵ creates: chevron, row, ⌘↵. A title search keeps the choice (↵ on a row, then ⌘↵ = 4): there
    the pick is a real decision. Typed values are never replaced. T239 and T202 (the same component, import 4a/4b)
    take the rule.
D6. **The form is one component in two hosts** (spec A5): import 9a is T202's panel host, deleted at T241; 8b is the
    page host. Label-left rows are D47's "same two-column grid" (label, value). Short fields are sized to their
    content (a number about 96 px, pages and year about 160 px, an ISBN about 240 px), not 448 px everywhere.
D7. **One name per field: the registry's label**, in the read view and in the form ("Páginas" for a part's range,
    the registry's word for a book's page count, "Ano" for a book's year, never "Data"). **"Tags"** in both sets;
    T241 re-points `sourcePage.fields.tags` (today "Etiquetas"); T202 fixes the accent of
    `import.metadataFields.publicationTitle` ("Nome da publicação").
D8. **One name per kind.** Where a kind is named as a kind (the chip, the meta line) the type label is used:
    "Edição de periódico" (so "Criar edição" ⌘↵ and "Herdado da edição: …"); the Add menu's door keeps its common
    words ("Novo livro, revista ou artigo…"). An article inside an issue shows one locked chip "Artigo"
    (`article`), not "Artigo avulso" plus a second "Artigo".
D9. Confirmed as drawn: the after-save strip and its quiet line live in the page's strip slot on every tab; the
    language offer lives in the composer's status row; "Ordenar capítulos" lists written parts only (hidden while
    none is written); 7c has no "Ao salvar" select (a container without text runs nothing); 1e assumes A2 passes.
D10. New strings of open question 9: accepted as proposals for T239-T241, with D1's.
D11. Not drawn, accepted: sections (the chapter frames with the copy swapped), the part-draft discard question (D46's
    component), "Plano guardado só neste Mac" and "Trocar capa" (conditional).

## Polish taken in the same round (cheap; a regression costs more than the gain, so no layout change beyond these)

The footer hint that repeats the buttons' keycaps goes (3a-3g); 6b's kicker says "2 de 3 capítulos salvos · falta o
12"; 8g says one line ("Há mudanças não salvas: páginas e tags."); 7c fills "Edição" from the record or drops it from
the record line; 7d has no blank cover gutter; the page column is 72 px (no touch with the dot or spinner, 960
included); at 960 the book row sits under the meta line, not above the h1; 3c's "Abrir" on the button baseline; 5b's
seven checks in the tertiary tone; a disabled quiet button stays boxless (8d, 8h); "Renomear" hides while the text
editor is open (9a); 9d's editor has a 12 px bottom inset; 1d's warning bar at full strength in light; the count
line says "· 1 gerando" beside the striped segment; 1e and 9c carry their action the same way (a button); the en
fixes ("Add to chapter 10", "Draft saved 15:12", "Unchanged: …").

## Acceptance (2026-11-15 09:24 -0300)

Workflow wf_ec8d3c35-445 (6 agents, 0.97M tokens): the evaluation applied; round 3 found two must-fix (9g's review
ring not rendered, 5c's "Ordenar capítulos" with nothing written), both repaired; round 4 at the bar for both critics
(no frame under 4, no must-fix). I looked at 1d, 2a, 3g, 7f, 7g and 9g in dark pt-BR at full size, 1a in light and 2a
at 960: accepted. `mocks/` (45 frames on 28 pages, pt-BR and en, dark and light, 1440 and 960) is the design
T239-T243 build to; `mocks/notes.md` holds the decisions per frame and its "Final round" section.

Carried to the cards (no further render round), from rounds 3 and 4's polish lists (`critic-*-r3.md`, `-r4.md`):
- T240: the read view's label column fits "Número de páginas" on one line; a long title (row 5) truncates with a
  tooltip to keep the 40 px rhythm; "Escrever" on planned rows only on the next row and on hover or focus; the
  book's note count equals its rows'; quiet actions under the list carry 1b's leading icons; at 960 the plan line
  keeps "· 2 linhas de fora".
- T239: Add's "Continuar" rows and the Cmd-K command say "Continuar capítulo 6 em …" for a slot with a draft (D1);
  the header follows the kind ("Nova edição de periódico"); an empty composer shows "Salvar" as the disabled
  primary; once the container exists the side rail stops naming the entry form.
- T241: 9g, "Na versão mais nova: {value}" under a field the other side changed (replaces "Mudou também"), the
  ring only on such a field and the plain dot on the others, focus on the first ringed field after the reload; the
  editor's scroll area ends on a whole line (9d); a disabled "Renomear" in the disabled text token; one focus ring
  at a time (9f).
- en: "Create academic paper"; "chapter 12 is missing"; the en fixture's note pages inside the chapter's range.
