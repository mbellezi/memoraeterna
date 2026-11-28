# T237 manual entry mocks: product and use critic, round 4 (final)

Lens: a reader who types a 12-chapter book over three weeks and fixes sources by hand.
Scope: the two frames changed in the repair round (9g, 5c), in full, in pt and en, dark and light, at 1440 and 960.
The other 41 frames were scanned once in dark pt-BR at 1440 for regressions and inconsistencies. I did not read the earlier critics' reports before scoring.

## Scores (1-5)

| Frame | Useful | Beautiful | Intuitive | Professional | Colour and composition | Notes |
|---|---|---|---|---|---|---|
| 9g | 5 | 4 | 4 | 4 | 4 | The fix holds in all 8 renders. Páginas and Tags both carry the amber ring (a darker brown-amber in light that still reads), so "Confira os 2 campos marcados" / "Check the 2 marked fields" points at two visible rings, and the strip line says "páginas e tags" / "pages and tags". The header shows the newer version (p. 117–133 / 103–117), and "Mudou também" / "Also changed" sits under the one field that really collided. The rail is the same as on every other frame of this book state: 7 of 12, 1 generating, "Continuar capítulo 6" N, "A seguir: 6 · Buracos negros". At 960 the inline count and button match. The ⌘↵ and Esc keycaps are right. One small doubt: Tags is ringed, but nothing shows what the other version had, so the reader can't tell "re-check yours" apart from "collided". |
| 5c | 5 | 4 | 4 | 4 | 4 | D9 is followed: under the 0-of-7 list only "Colar vários capítulos" / "Paste several chapters" remains, and there is no "Ordenar capítulos". The frame matches 5b ("2 linhas ... ficam de fora" leads to "2 linhas do sumário ficaram de fora") and 7f/1b (Companhia das Letras 2016, the same ISBN). There is one next chapter (1 "a seguir" / "up next"), and the focus ring on "Escrever capítulo 1" N matches the caption. No title wraps or clips at 960 ("O semeador e o ladrilhador" / "The Sower and the Tile Layer" fit). The lower half of the pane is empty, which is fine for a new book. The side rail still reads "Novo livro, revista ou artigo" after the plan is saved. |

Regression scan (dark pt 1440, 41 frames): no regression and no inconsistency with the changed frames.
- 1a, 1d, 2a, 3a-3f, 6a, 8a-8h and 9a-9f agree on the book state: 7 of 12 written, chapter 9 generating, chapter 6 a draft, the next chapter 6.
- 1c says 8 of 12 with the next chapter 8. That is right, because chapter 6 has just been saved.
- 9f leads into 9g: the same fields (7, 117–131, the two tags), the same three-way choice reduced to the form's two exits, and the header moving from p. 117–132 to 117–133.
- 1a and 1c still show "Ordenar capítulos", because chapters are written there, as D9 says.

## mustFix

None. Every scored frame reaches 4 or more on all five criteria.

## Polish (would lift 4 to 5)

1. **9g, Tags row.** Tell "check again" apart from "collided". Either put a quiet "Igual na outra versão" / "Same in the other version" under Tags, or ring only the field that collided and keep a plain dot on Tags. In that case change the strip copy to "Confira páginas: a outra versão também mudou." and the caption to match.
2. **9g, the label under Páginas.** "Mudou também: 117–133" reads a little telegraphic. "Na versão mais nova: 117–133" / "In the newer version: 103–117" says which side the value comes from without needing the caption.
3. **9g at 1440.** The ~150 px of empty space between Contexto and the warning strip leaves the two-strip footer (warning plus unsaved line) heavy at the bottom. Folding the warning into the unsaved line ("2 alterações não salvas: páginas e tags · recarregado, confira") would give one strip, as 9e does.
4. **5c, the side rail.** It still says "Novo livro, revista ou artigo" / "New book, journal or article" after the book exists, in 1b and in 5a-5c. Once the source page replaces the form, the rail should name the place you came from ("Biblioteca · Livros") or drop the form pane, so "back" doesn't lead to a form that was already submitted.
5. **5c at 960.** The plan line keeps "Plano: 7 capítulos · Editar plano" but drops "2 linhas do sumário ficaram de fora". Keep that fact as a short tail ("· 2 de fora") so the narrow layout tells the same story as 5b.
6. **5c.** "Colar vários capítulos" sits alone under the list, about 11 px right of the list's left edge (the button's padding). Align its text with the row numbers, or put it on the count row's right next to the primary, so it doesn't look like a stray link.
7. **5c, the row action.** The seven identical "Escrever" links make a column of noise. Show the link only on row 1 (the next one) and on hover or focus for the others. This matches 1a, where written rows carry a chevron rather than a word.
