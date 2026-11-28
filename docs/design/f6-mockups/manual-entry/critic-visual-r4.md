# T237 mocks: visual critic, round 4 (final)

Lens: visual design, colour and composition. I judged from the PNGs at full size: dark first, then light, pt-BR then en, 1440 then 960. Frames were cropped into the scratchpad folder t237f-visual. I did not render anything, edit any page, or read the other critics' reports.

## Scores (1-5)

| Frame | Useful | Beautiful | Intuitive | Professional | Colour & composition | Notes |
|---|---|---|---|---|---|---|
| 9g | 5 | 4 | 4 | 4 | 4 | Páginas and Tags now carry the amber ring, so the line "Confira os 2 campos marcados" points at two visible fields. This holds in all 8 renders. The ring is #e8b05a (dark) or #8a4b00 (light) and passes 3:1 against the surface in both themes. "Mudou também" is 12 px text at about 9:1 (dark) and about 7:1 (light). The header shows the new value (p. 117–133), the field keeps the user's value and the help line shows the other side, which tells the story clearly. The teal unsaved-change dot plus the amber review ring is consistent with 8b and 8g. The bottom note matches the neutral warning row of 9e, with an amber icon and no amber band, which is right because nothing is blocked. At 960 the 160 px Páginas field and the full-width Tags field sit on the same label column as 1440. Small flaws: the help line makes the Páginas to Autoria gap about 20 px taller than the other rows, and no field has focus after the reload. |
| 5c | 4 | 4 | 4 | 4 | 4 | "Ordenar capítulos" is gone and "Colar vários capítulos" stays, as D9 requires. The quiet button keeps the same inset as the row below the list in 1a and 1c. The seven "a escrever" rows have even 40 px heights, italic serif titles like the to-write rows in 1a and 1c, and clean columns for the page, state and action (pt and en, 1440 and 960). No title wraps; the longest, "The Sower and the Tile Layer", fits at 960. One accent with intent: the primary button with its focus ring, plus the "Escrever" of row 1. The side column moves from "Sem plano ainda" (5a/5b) to "Plano: 7 capítulos · 2 linhas ficaram de fora · Editar plano". The cover colour differs by language (#b5492c pt, #41594a en) on purpose, because each language shows a different edition. Small flaws: the lone "Colar vários capítulos" reads as plain text with no icon, while 1b shows the same action with an icon. At 960 the inline plan line drops "2 linhas do sumário ficaram de fora". |

## Regression scan (dark pt-BR, 1440, all other frames, 45 in total)

I found no regression or inconsistency with the changed frames:

- 1a and 1c still show both actions under the list ("Ordenar capítulos", "Colar vários capítulos"), and 1f shows "Colar vários artigos" alone.
- 8b, 8e, 8g, 9f and 9g agree on the pages value (117–131), the unsaved-change line ("2 alterações não salvas: páginas e tags") and the button set.
- The `.props .v.rev` rule has no side effect elsewhere: no other frame shows an amber ring by mistake. The focus ring (teal) stays only on the focused Tags field in 8b, 8e and 9f.

None of these frames needed a score.

## mustFix

None.

## polish (would lift 4 to 5)

1. 5c, 1a, 1c: give the quiet actions under the list the same leading icons as the empty state in 1b (paste icon for "Colar vários capítulos", order icon for "Ordenar capítulos"). The lone action in 5c then reads as a control, not as a caption.
2. 5c at 960: keep "2 linhas do sumário ficaram de fora" in the inline plan line, for example "Plano: 7 capítulos · 2 linhas de fora · Editar plano", so 960 does not lose information that 1440 shows.
3. 9g: put the "Mudou também" help line in a fixed 16 px slot under the field, or move it inline to the right of the 160 px Páginas field, so the form keeps its 40 px row rhythm.
4. 9g: after "Recarregar e manter", put focus on the first ringed field (Páginas), and show the focus ring inside the amber ring, so keyboard users start where the review starts.
5. 9g light: #8a4b00 on white reads brown more than warning. Consider a slightly warmer warning border token for light (still at least 3:1) so the ring matches the amber warning icon in the bottom row.
6. 5c: the row-level "Escrever" link of row 1 repeats the primary button. Consider showing it only on hover or focus for row 1, so the screen has a single accent call to action.
