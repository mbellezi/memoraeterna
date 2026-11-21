# F6 decisions: Lenses, lean ingestion, consolidation

Frozen 2026-11-14 after three verification rounds; amended 2026-11-15 on the owner's decision to replace the seven
nights with two exit runs (D48), and re-dated the same day to the adopted calendar (absolute dates; the text before it
in `.cache/f6/reviews/before-calendar-1115/`, the edit in `.cache/f6/reviews/calendar-1115.md`), then amended again
that day for the owner's 95 % launch stop and "Repetir da anterior" (window 2's H-first order, the accepted import,
manual-entry and Ramo-at-40 designs; `.cache/f6/reviews/batch-edit-applied.md`, the text before it in
`.cache/f6/reviews/before-batch-edit/`); the refresh pass of 2026-11-20 re-read every path:line against the code
before F5's close, and the delta pass after F5's close (Fri 11-20 22:01) re-read them at `b050823d`, before W0.

This file holds the binding decisions for phase F6 (final 2026-11-14; T177 committed it from the orchestrator's
working copy `.cache/f6/f6-decisions.md`, untracked). The plan holds the F6 task boxes and the exit line, amended word
for word by `.cache/f6/plan-f6-boxes.md` (untracked). This file records:
- how and why F6 is built this way;
- the owner's answers that bind (all nineteen questions were answered on 2026-11-14; the exit runs decided on
  2026-11-15, and the launch stop and "Repetir da anterior" that afternoon) and what F6 supersedes;
- the gates;
- every bar, with its data, method and owner;
- the slot plan, the budget, the schedule, the merge order and the chains.

All of it is fixed before code. Notation:
- *(cal.)* marks a start value that a named measurement confirms or revises. A value without it is fixed.
- [I] marks an inference that a named card checks.
- E' is F5's exit day (F5's gate X): **Fri 2026-11-20 22:01 -03** (exit commit `81283b1c`, T168 merged as
  `b050823d`, `docs/kpi-f5.md`; the calendar had it likely Sat 11-21, bound Wed 11-25, planned bound Tue 11-24; its
  2026-11-15 text read "likely Sat 2026-11-21 (aggressive Thu 11-19 23:00), no later than Mon 11-23"). R is the Fri
  11-20 13:00 quota reset; no F6 card launched then, so F6's worktree launches start at R', the landing of the delta
  pass that followed F5's close, the night of Fri 11-20 [I] (Schedule, "Delta after F5's close"). Dates are absolute (the calendar adopted on
  2026-11-15, spec 6.2); E+n remains only in history notes, read with E = Fri 11-27 (the calendar of 2026-11-14).
- E1-E9 are the plan's F6 exit line, made measurable. "Counted paths" are the main-process paths D24 lists; since
  D48 the term is descriptive (nothing resets; a counted merge after O-REC re-runs the flag-on request snapshots).
- "exit-runs.md" is `.cache/f6/exit-runs.md`, the one model of the measurement runs (informational and exit runs, the
  verdict, the run log, timing and the orchestrator's duties, D48); T178 commits its sections 0-9 as the section
  "Exit runs" of `docs/kpi-f6.md`. This file and the spec cite it for those rules. `.cache/f6/nightly-rules.md`, the
  seven-night model, was retired on 2026-11-15 and is kept only as a record.
- Paths under `.cache/` are the orchestrator's working files: untracked and not in the repository.
- Paths: `R/` = `apps/desktop/src/renderer`, `M/` = `apps/desktop/src/main`, `S/` = `apps/desktop/src/shared`,
  `P/` = `apps/desktop/src/preload`, `D/` = `packages/domain/src`, `DB/` = `packages/db/src`, `W/` = `R/workspace`,
  `G/` = `R/components/graph`, `MAP/` = `W/destinations/map`, `V/` = `R/components/viz` (new),
  `KP` = `M/services/knowledge-processing.ts`, `KS` = `M/services/knowledge-service.ts`,
  `KGB` = `D/knowledge-graph-batching.ts`, `CPC` = `scripts/golden/calls-per-chapter.ts`.
- The visualization design record is cited as "design §n" and its decisions as D-V1..D-V12
  (`.cache/f6/design/final/design.md`, moved to `docs/design/f6-visualizations.md` by T179); the six maps as
  "map <name> §n" (`.cache/f6/maps/<name>.md`).

The task cards T177-T250 (76 cards since the 3D map spike of 2026-11-20, D49, with T248 withdrawn by its check repairs; 73 after that day's refresh, 69 before; owned files, tests, proofs) are the orchestrator's implementation spec,
`.cache/f6/spec-final.md` (untracked; its section 13 lists the three reviews' 95 findings and what was done). Where
the spec and this file differ, this file wins (round 3's resolutions: `.cache/f6/reviews/verify3-fixes.md`). Days
are local calendar days on the Mac (-03 since 2026-11-13) unless
marked agent-days. Plan decision 34 holds: F6's exit is automated only, and no card waits on the owner.

## Owner answers that bind (2026-11-11, 2026-11-12, 2026-11-14, 2026-11-15, 2026-11-20)

- **New npm packages are allowed** where needed. One is planned on `refactoring`: `turndown` 7.2.4 by O-DEP (D46).
  deck.gl 9.4.1 (MIT) is installed only in T249's throwaway worktree (D49; O-DEP2 withdrawn by the spike's check
  repairs), and sigma 4 only in T229's.
- **No new model, quantization or runtime** in any phase until the owner decides (decision 26; owner memory).
- **Codex has no ceiling**, including the optional final soak; caps are harness safety stops only; no money on paid
  routes; no Decisions API use beyond what is approved.
- **No stability window** before legacy removal; a restore-verified backup and the tag `f6-pre-legacy-removal` just
  before removal, kept until F7 closes (`docs/plan.md:957-960`).
- **UX is judged on screenshots**, with design candidates and a fix loop; no UI box is ticked on tests alone.
- **Visualizations AAA** (11-12): useful, beautiful, intuitive, professional; colour and composition explicit criteria.
- **Dark first** (11-12): design, capture and judge dark before light.
- **The owner tests only after F6**, including the legacy removal (decision 34). Nothing irreversible is done on a
  default: no feature deleted, no spend. A plan bar's meaning changes only with the record and an owner question,
  except a detail the plan leaves to `docs/kpi-f6.md` (what counts as inconclusive, the counted paths), which is
  recorded and told.

On 2026-11-14 (afternoon, local time -03) the owner answered three questions of the page:
- **Manual entry stays and becomes a first-class path** (Q14): "sim, mantenha a entrada manual de fontes e facilite
  ao máximo deixando a interface muito produtiva para esse modo", and "Faça uma análise você da forma que é feita hoje
  a importação manual para fazer melhorias se precisar". Container sources stay on the default. D46, T236.
- **The relation colours are re-pointed, on a condition** (Q3): "pode trocar mas desde que fique bonito e visualmente
  coerente (principalmente no modo dark)". Two critics, dark then light, ≥4 on "beautiful" and "colour and
  composition"; else F5's values stay and the owner chooses. D6, T197.
- **The night window is confirmed** (Q12): "sim pode considerar das 00:30 às 09:30". D3. (Since 2026-11-15 the
  window holds for the informational runs; the evening mode is gone with the nights, D48.) **Superseded 2026-11-16 and
  2026-11-17:** on working days the notebook is plugged in from about 20:00 and leaves after 09:00, so every run before
  a working day ends by 08:30 (I-01 the night of Fri 11-27; exit runs one per night, each started by 23:30); a night's
  runs start only on the owner's go ("Só quando eu disser"); the lid stays closed with Amphetamine on ("Fica fechada
  mas deixo ligado o amphetamine para ele não dormir"); F7's hour defaults to 23:00 → 08:00, confirmed at F7's start.

Later the same evening (2026-11-14) the owner answered pages 4-19 of the page: "4 a 11: o padrão sugerido / 12 - Por
enquanto colorir ainda / 16 Por enquanto não / 17 Pode limpar / 18 e 19 o padrão sugerido", then "13, 14 e 15: o
padrão sugerido". The page numbers map to the questions as follows:

| Page | Q | Answer | Decisions and cards touched |
| --- | --- | --- | --- |
| 4 | Q2 | keep the per-call detail in Diagnostics (the default) | D30; T203 part b, T207 |
| 5 | Q1 | R30, X7N beside it; **signed** | D14, D42; T177 |
| 6 | Q1b | knowledge quality with notes held fixed; **signed** | D16, D42; T177 |
| 7 | Q5 | Ramo is the Map's third lens (the default) | D10; T216 |
| 8 | Q18 | the detached loop, no LaunchAgent (the default; since D48: one detached process per run, and F7's nightly runner one detached process, no scheduler) | D25, D48 |
| 9 | Q20 | drop the `claims` tables; **signed** (decision 14) | D31, D42, D45; T210 |
| 10 | Q1c | re-base E2 by the registered rule, exit not held; **signed** | D16, D42; T177 |
| 11 | Q11 | the F6 record downloads the two models live (the default) | D36; T211 (no seed option) |
| 12 | Q4 | **no, for now** ("Por enquanto colorir ainda"): topics stay coloured on Grafo's branch scope | D6, D8, D25, D42, D45; T197, T214, T230, T232 |
| 13 | Q7 | chart headlines from templates, no AI (the default) | D17 (headline templates), A9 |
| 14 | Q6 | the Atlas prototype runs as a record-only gate (the default) | D12; T228 |
| 15 | Q15 | the needsData items to F7 triage (the default) | D39; T231 |
| 16 | Q10 | the optional soak is not run ("Por enquanto não"; the default) | D37; T235 stays out |
| 17 | Q13 | **no: clean the agent worktrees and branches** ("Pode limpar") | D41 (orchestrator step O-HK) |
| 18 | Q16 | keep the linear Inbox count (the default) | D39 |
| 19 | Q19 | OQ1's sample library not in F6 (the default) | D43 |

The four signature items are signed, so T177 applies them with no inline note (D42). Q4's "no" reaches D6 and D8 and
their cards; because of Q3's condition, the one canvas that draws both colour systems, Grafo's branch scope, is
accepted only when two critics, dark first, score ≥4 on "beautiful" and "colour and composition" for both systems
together (D6). "Por enquanto" is recorded: a later yes would come back as an F7 card
(removing the tokens also removes the contrast's `graph-topic` rule and the topic test entries, which he asked to keep
"por enquanto"). Q13's "no" is made safe by D41's order (only agent worktrees and
`worktree-*` branches are removable; open, unmerged and in-use work is kept; each removed worktree's ignored `.cache/`
is archived and every branch bundled first; nothing on the remote).

The same evening the owner asked for books and articles by hand and for source editing: "Para a entrada manual de
livros e artigos, repense a interface também para deixá-la bastante produtiva, com bastante automação, possibilidade
de inserir capítulos um por vez ao longo do tempo, etc."; "Se você ainda não refez no refactoring a interface de
edição das fontes, repense isso também para estar harmonizada com o resto da aplicação."; "Avalie o resultado deles
você para sugerir ajustes no plano final deles." D47, T237-T243.

On 2026-11-15 (02:33 -03), after the seven nights were explained to him, the owner wrote: "Nesse caso, faça testes
curtos e depois durante o uso real acredito que seja possível acompanhar o que aconteceu na F7, não?" The orchestrator
confirmed it is possible, that the date barely moves, what is gained (no reset risk, no counted freeze, less harness)
and lost (an intermittent failure may reach his use), and that he may still choose one run or keep the seven nights.
**Two consecutive green exit runs on the final build replace the seven nights; informational runs inform during the
build; the runner runs every night beside his use in F7; T231's guide says how he passes on what happened** (D48). His
words sign the plan's exit sentence, the F6 box's runner bullet, the risk bullet and decision 23's example
(`.cache/f6/plan-f6-boxes.md` changes 3, 9, 17 and 18).

Later that night (2026-11-15, 02:37 and 02:39 -03) the owner asked for a shorter timeline: "Dá para reduzir esse prazo?
Mais um mês até poder usar acho exagerado"; offered first use at F5's exit while F6 continues, he declined: "Prefiro
começar depois da F6 pois vou importar muita coisa manual. Deixe como está então". **The scope stays and his rule of
2026-11-11 stands (real use after F6); the calendar is re-dated** to the orchestrator's adopted calendar
(`.cache/f6/RUN.md`, 03:09; spec 6.2): F5's exit likely Sat 11-21 (no later than Mon 11-23), F6's exit (gate X) likely
Wed 12-02 (no later than Tue 12-08). Because his first use leans on manual entry, the manual-entry cards slide last
(D47's fallback re-ordered, spec section 9). He was told the same night, with F4's T69 arm 6 moved from the night of Tue
11-17 to Mon 11-16 22:30 → Tue 08:30 (his F5 Q18 answer named Tuesday night; amended in `docs/f5-decisions.md:157` and
in its slot plan's row at `:279`). (Re-dated 2026-11-20 for the night-only machine of 2026-11-16 and F5's exit on Sat
11-21 or Sun 11-22: E' bound Wed 11-25 [I] (F5's record; Tue 11-24 planned); gate X aggressive Fri 12-04, likely Sat 12-05, no later than Sat 12-12 [I] (Thu 12-10 with E' by Tue 11-24); re-dated again on 2026-11-20 evening for the 3D map spike's one night (D49): aggressive Sat 12-05, likely Sun 12-06, no later than Sun 12-13 [I] (Sat 12-12 with E' by Tue 11-24),
spec 6.2; F5 then closed on Fri 11-20 22:01, so the bound became Fri 12-11 [I], the dates otherwise unchanged (delta of
2026-11-20 night). F4's T69 arm 6 and T70 were cancelled by the owner on 2026-11-15 ("Cancelar os dois") and never ran.)

On 2026-11-15 (12:50 -03), answering question 20 of his page (window 2's launch stop, offered as facts at 85, 90, 95
and 98 %; `.cache/f6/owner-questions.md`) and the import design's open question 8 (carry a series' "Detalhes" from
the last saved source, shown on his design page as the orchestrator's proposal), the owner wrote: "Pode subit para
95% o limite e incluir o "Repetir da anterior"" (quoted as written). **The launch stop between quota readings is 95 %
(85 % until then); the pause below 1 % left is unchanged.** Window 2 launches in the H-first order
(`.cache/f6/replan-1115/window2-order.md`): the held set H and T194b wait for the Fri 11-27 reset, I-01 runs alone on
the night of Sun 11-29, the final build is about Tue 12-01 10:30 and gate X Wed 12-02 afternoon-evening at F5's fast
pace [I]; rows 1-3 of the slide order are told to him (Budget). **"Repetir da anterior" enters T236** (D46; 2.0 →
2.25 d). (On 2026-11-17 20:30 he raised the stop to 98 %: "Pode marcar para para em 98%. Assim ainda há um pouco mais
de espaço para processar." On 2026-11-20 16:50: "EU tenho um reset disponível da cota semanal, então pode avançar nas
tarefas pois podemos fazer um reset"; the H-first wait for the Fri 11-27 reset is lifted, H and T194b launch as their
prerequisites allow, and I-01 moves to the night of Fri 11-27; spec section 9. Open since 2026-11-20 with its
default, page 28: F6's night steps start each night only on his go, asked each working evening in pt-BR with the
night's list; a night without a go moves that night's steps, and every later chained row, one night.)

On 2026-11-20 (about 19:25 -03) the owner answered page 29. That afternoon he had asked for research on 3D knowledge
maps (`.cache/research/reports/Mapas 3D de conhecimento.md`) and a mockup of its two recommended options (private
Artifact "Atlas e Cidade do Mapa", `.cache/f6/mockups/map3d/mapa-3d.html`). He wrote "Gostei das visualizações Atlas e
Cidade". He was offered:
- A: a time-boxed spike in F6, criteria frozen before the first run, no delivery promise, F6's dates moving by the
  spike's size;
- B: a deliverable of F6;
- C: after F7.

He answered: **"Pode ser A"**. He did not say one view or both.

**The orchestrator's reading [I].** The spike's subject is the Atlas: territories from the topic tree on a stable
plane, notes placed inside their territory by their embeddings, and the same map raised into a 2.5D relief. It is built
on a base that the Cidade (the treemap of the same tree, extruded) can share. The Cidade is a second, smaller stage that
runs only if the Atlas passes its stability gate. Page 30 asked whether he wants the Cidade at all; he answered yes on 2026-11-20 (as
stage 2). See D49, T249-T250 (T248 withdrawn by the spike's check repairs) and the frozen gate
`.cache/f6/map3d/spike-criteria.md` (repaired before any run, `.cache/f6/reviews/map3d-spike-1120.md`). The final build moves one
night later [I]. The check repairs added pages 31 (T228 only if the spike's Atlas misses its geometry milestone M1;
default yes) and 32 (on a GO, where a lasting layout is saved, decided in the F7-or-later card; default yes).

**Later on 2026-11-20 the owner answered pages 30, 31 and 32.** 30 and 32: "30 e 32 - OK", so both defaults
stand (the Cidade is stage 2, launched only if the Atlas passes its stability and determinism criteria; where the
positions persist is decided in the task that would take the Atlas into the app after F7). 31: **no to the default.**
He wrote "21 - Deixe o protótipo antigo também. O Atlas novo é uma variante 3D para visualização. Depois, se precisar,
escolhemos apenas um.", then "21 não, 32", then "Quero dizer, 31" (the 21 was a slip for 31). T228 (D12's flat
prototype, approved 2026-11-14) therefore runs unconditionally, as before the spike; T249 is the 3D variant for
visualization. A later choice of one of the two is his, put to him with both results side by side once both exist
(not a question asked now). No total and no date moved: T228's 2.0 d were booked all along.

## Decisions

### Process and slots

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D1 | **Automated exit; gate U carried; gate V added; captures in the main checkout.** U1 (merge, screens captures, 4 states × both themes × 960/1440) and U2 (live, by day) as F5. Gate V (D7-D13 and design §5.6's meters and sparklines) adds T201's named density fixtures, greyscale and deutan/protan captures, reduced motion, the A-bars and two critics scoring ≥4 on useful, beautiful, intuitive, professional, colour-and-composition on dark 1440 and dark 960; two fix rounds, then one new design candidate (Opus xhigh, 0.5 d, scored before code) and one implementation round (≤1 d); then the card merges on A1-A9 and T233 owns the gap; E4 needs T233's V2 ≥4, else F6 slips; reserve up to 3 agent-days. Dark first. Every capture in `.cache/f6/screens/` of the main checkout; F5's viz captures copied out of worktrees before any clean-up. | Tests prove behaviour, not quality; captures in worktrees are lost. |
| D2 | **The counted work and the removal land in W1 and W2, before O-REC** (amended by D48): the re-records must hold every change able to alter an AI request (D18), and the informational runs measure the post-removal build. Renderer, scripts, e2e, locale and docs work lands to the final build; a counted fix found later lands with its test and the flag-on request snapshots; nothing resets. Since the re-date of 2026-11-15 the burst's T188 (R6) and T204's helper, if any, land after O-REC with the snapshots. *Refresh 2026-11-20:* the burst's T188 is "Settings R6, the per-field fallback"; SOAK24B's cards are T244 (R3b) and T245 (R6), counted W1. | The cassettes, not a count, set the order; the exit runs measure the final commit. Rejected: finishing the design track first (+1-2 weeks). |
| D3 | **Slots.** One DEV-app holder and one local-model holder at a time. A measurement run holds both (`exit-runs.md` 5): an informational run from 00:30 to its end, at the latest the hard end 09:30 (the window the owner confirmed for the nights, Q12, 2026-11-14), and the two exit runs back to back from the end of the exit proof, each to its start + 9 h at the latest; the registered length (about 7-8 h *(cal.)*) calibrated on the informational runs in `scripts/nightly/plan.json`; no evening mode (D48). The quiet time is `exit-runs.md` 5.3's. Load-sensitive runs (the A/B arms and their reserves, O-REC, O-L8b, any first-run replay, the TP-G re-match, gate M, the exit proof, the measurement runs, T228's timing bar, T204's proof) run with ≤2 other agents running any command, neither running a sidecar; during O-REC no agent runs a command. *Refresh 2026-11-20:* on working days measured steps run only in the night window (20:00 → 08:30) on the owner's go, lid closed with Amphetamine on; a run before a working day starts by 23:30 and ends by 08:30 (Q12's 00:30-09:30 superseded); the exit runs one per night (back to back only before a weekend day); by day on working days text and code with at most one narrow vitest; weekends and windows he opens usable day and night (spec D3). | One machine; the runs' timing KPIs are load-sensitive. |
| D4 | **Economical verification.** Own tests plus `check:changed` per card; full check and `npm run build -w @app/desktop` at wave closes, gate R and exit; a near-bar pass gets a same-day second run; a measurement run is never re-run for its verdict (an inconclusive exit run is followed by a new run, `exit-runs.md` 6). | `RULES.md:53-56`; F4 D3; F5 D7. |
| D5 | **IPC by area, one wiring card per wave, chains** (F5 D30). Barrels, `W/surfaces.ts`, root `package.json` scripts and locales append-only; a card that deletes a screen deletes its `surfaces.ts` entry. | One owner per shared file (`RULES.md:73-76`). |

### Lenses

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D6 | **One visual family; hue = the six relation kinds on lines, kind glyphs and kind words (on Grafo's branch scope, note dots and legend swatches also carry the topic hue, Q4); no runtime opacity.** Kicker, finding headline, "Como ler", list twin, readout. `--stance-*` re-pointed in all three theme blocks of `R/tokens.css` (supports #4fd0a0/#117950, contradicts #ff8c72/#9a1f29, extends #6aa3f5/#2b5ac3, dependsOn #ebcd68/#945e02, exampleOf #f4b9ee/#6a3378, related unchanged); `--viz-seq-1..5`, `--viz-loss-1..2`, `--viz-cell-0..2` (round 4 dark `--viz-cell-1` #193233), aliases `--viz-band-1..2`, `--viz-flow-stay` and `--viz-leader` (design §3.3); topics named, and on Grafo's branch scope also coloured for now (owner, Q4, "Por enquanto colorir ainda", 2026-11-14): its note dots and legend swatches keep `--graph-topic-1..12` and their `graph-topic` contrast rule (T230 deletes none); topic hue only on dot fills and legend swatches, relation hue only on lines (on emphasis), kind glyphs and words, names in ink; `kindCvd` exempts the topic tokens; **coexistence acceptance**: two critics, dark first, ≥4 on "beautiful" and "colour and composition" for both systems on that canvas, bound at T214's V1 and T233's V2 (T197's read on F5's branch drawing is informational and spends no round), with no new gate or date (a miss attributed to the hues re-opens T197's rounds). Receding marks step down ink ranks; ten runtime-opacity uses (six sigma constants tracked by name, `G/interaction.ts:232`, `G/labels.ts:172-176`, `MAP/shape/MapChart.tsx:72` (was `:41`; F5's `2ded374f` per-topic tint, refresh repairs 2026-11-20), `G/ego-graph-sigma.ts:86`) sit in an allowlist that T212 (four), T213 (one) and T214 (five) empty; Atlas lands `--viz-land-1..6` (round 3 hues) only with an Atlas go. Text: names ≥7:1, coloured words and meta ≥4.5:1, marks ≥3:1; never colour alone. `rules/frontend.md:21` rewritten by T197 (colour carries meaning: object type, relation kind, state, ordered quantities and, on the branch graph's note dots, topic, always named). OWNER Q4 (answered 2026-11-14: no, for now). **Q3 answered 2026-11-14: yes, on a condition** (beautiful and coherent, mainly in dark): two independent critics, dark first then light, score ≥4 on "beautiful" and "colour and composition" on every surface that draws the relation colours (at T197: the Note page's relations, the context panel's connections, the Inbox relation item, Grafo's branch scope; then the V1 of T212 with its small dial, T214, T216 and T218's U1); V0's round-4 scores stand for the mockups; hues iterated inside D21's minima for up to three rounds, F5's values meanwhile; rounds 2-3 from the reserve (counted in the quota readings; late window 2 or the burst's first hours) land before T214's link (the Fri 11-27 reset since the H order of 2026-11-15) and before the rehearsal I-01 reads `scripts/contrast/*` (D48), on T197's files only (`R/tokens.css`, `G/graph-tokens.ts`'s fallbacks, `scripts/contrast/contrast.ts` and `contrast.test.ts`), and a passing round's values replace the hexes above here and in the spec; a later read made before the passing round is repeated; a later miss the critics attribute to the hues re-opens the rounds within the same three (the card still merges, the gap is not T233's; a round after T214's link changes only `R/tokens.css` and `G/graph-tokens.ts`, inside the minima); a third miss keeps F5's values (CVD rule reported, set back in the same commit so the next run's static step stays green) and the owner chooses among the best candidates; gate X needs the palette passed everywhere or F5's values with the owner's page sent. | Twelve topic pastels fail colour vision and clash with stance (kept by the owner on dots only, apart from every relation mark, and always named); F5 stance equals state colours (deutan ΔE 1.1). Rejected: 8 + "outros" palette; higher alphas; F5 values. |
| D7 | **Grafo › "Centro: uma nota": a deterministic SVG dial**, also in the context panel (small dial 52/72/92 with bands, numbered discs 1-12) and on the Note page. Geometry, rings and density from design §5.1 round 3 (round 4 changed the leader colour and copy; the spec repeats none); sectors by kind, a sector header using the plural phrase when its edges share a direction, else the kind noun; one mark per neighbour, exactly on its ring, rings alta/média/baixa from `confidenceBand(probability)`: at ≤12 a disc in the kind hue with its glyph knocked out and a spoke, at 13-40 a plain 8 px dot with no spoke; leaders `--thread` at ≤12 and `--viz-leader` at 13-40 (≥2:1 on every band); `unknown` marked as T212's first V1 chooses (a hollow square on the baixa ring, or a thin fourth ring "sem dado"), recorded in T232's as-built notes; kind words follow each edge's `direction` (incoming "apoia esta nota", outgoing "esta nota apoia", `symmetric`/`unknown` the kind noun with "sem direção dada"; an addition to D-V12); headline = the note's title, standfirst from T212's template (decided supports and contradicts as facts, suggestions apart by kind), suggestions counted apart from decided connections; suggestions hollow (dashed spokes at ≤12; no spokes at 13-40 except the selected one); all named to 40 (`objectNeighborhoodLimits.nodes` 40 → 41 in T185, so the dial gets 40 neighbours), beyond 40 "As 40 conexões mais fortes de N" with "Ver as 40 em Conexões" (design §4.5, §5.1); the dial opens with the first neighbour selected at ≤12 and none at 13-40; round 2's open checks answered by rounds 3-4 and scored at V0, round 4 §5's items owed in T212's polish. Depth 1 drawn; depth 2 by re-centring (plan §6 amended; owner told Q5b). Ego sigma code deleted by T212 with the tests that read it; the d3-force layout (`G/layout.ts`, `layout-worker.ts`, `layout-contract.ts`, `physics.ts`) stays for the branch canvas. EGOLBL not merged; its tests ported. | Labels need known geometry. Rejected: a fifth lens "Vizinhança"; a force layout with numbered overflow; a drawn depth-2 ring. |
| D8 | **Grafo › "Ramo: …" restyled on sigma 3.0.3.** Note dots keep their topic colour (Q4, for now), `--border-strong` lines, kind hue on emphasis, LabelBoard topic labels in ink, the legend's topic swatches apart from the kind key, a topic column in the table, ND17 direction; a receding dot steps down to an ink rank (no runtime opacity); super-node numbers as the code (`branch-sigma.ts:35-49`); limits and `colourIndex` (the dots' colour) unchanged. | Settles the clash by mark without a rewrite. Rejected: SVG rewrite (400 notes, 2,000 relations); sigma 4 in F6. |
| D9 | **Árvore: an icicle whose every part shows the week's share of new notes** (`--viz-cell-0..2`: none, under 15 %, 15 % or more *(cal.: T213's V1 on `topics-1975`)*, from the part's own notes; the dark step none → under 15 % quiet on purpose) and its own "+N" at its right end ("+N no grupo" on a roll; never dropped); no growth bar on the chart (the whole-tree readout keeps one seq-4 bar per area); rolls by drawn height <16 px, one list form with no head (members in size order, "e mais N", "notas diretas N"); a row whose children would all roll names them; fitted names never cut; areas in serif at one size per frame; "tópico" counts topics only; at 300 nodes (areas, topics and subtopics together) subtopics open only in the path's area; the headline by the spec's D9 rule (the deepest part below the top area holding at least half *(cal.)* of its new notes and drawn as a row, else the area and its largest-growing topic, whose clause drops when that topic is not a row); hoist over about 300 nodes; readout with Meter ("7 · limite 6") and 90-day sparkline; Home strip; a topic context-panel list-icicle (design §5.2 round 4); the dashed direct-notes outline is a mark at ≥3:1 on every cell step in both themes (A1, no exception; T213 draws light cell-1's, 2.81:1 in the design, in a token that reaches it). *Refresh 2026-11-20:* "+N" and the share read the part's `newThisWeek` in `topics.shape` (F5 D20 as amended 2026-11-20: `topicNewItemsSql`, `topicWindowStartSql`); `topics.history` stays for the 90-day sparkline. | Rejected: growth bars plus fill; four steps; a "mais N:" head; the topic tint. Round 3 revises round 1's rejection of growth as a fill (names keep ≥7:1). |
| D10 | **Ramo = the plan's branch mind map: a third Map lens**, a one-sided tidy tree (columns ↑ Árvore inteira · Tópicos · Subtópicos · Notas · Conexões), the selected note's path as an accent elbow and its connections as margin arcs that fan out, with kind phrases about "esta nota" beside the arc gutter ("sugerida" above the phrase); the accent only on the selected row's tag, bar and path. No new IPC; `mapLenses` gains `branch`. OWNER Q5 (answered 2026-11-14: yes). | Shows what the other lenses do not. Rejected: radial or two-sided mind maps; a Topic-panel view. |
| D11 | **Inbox structure item: an alluvial on one scale**; moved notes as seq-3 ribbons; new and leaving topics marked in words; Δ inside right labels; provenance lines; ≤8 blocks a side; the "O que muda" table below. `changes.diff` gains `flows`, `itemsBefore`, `itemsAfter`, the unchanged siblings as `context` nodes and `pathChanged` per node; "0 conexões perdidas" is a fixed fact. Plan §5 amended. | Moves are invisible today. |
| D12 | **Atlas: a 2-day record-only Gosper prototype** (T228, W3) against five bars frozen in `docs/spikes/atlas-f6.md` before the run (byte identity; ≥95 % within 3 cells after +5 % with ≤1 edition per 4 weeks; locality ≥0.5 and ≥2× random; every area named, judged on rendered PNGs; ≤10 s layout for every ENV-C note and ≤16 ms frames, timed with ≤2 other agents) on golden-small and ENV-C. **No Atlas lens in F6** (a go needs a counted read); a go goes to the owner after F7. Plan box and `STACK.md:137-139` reworded; `umap-js` stays (lockfile). OWNER Q6 (answered 2026-11-14: yes). **Amended 2026-11-20 (D49):** the 3D map spike (T249-T250; T248 withdrawn) is the one exception to "no Atlas lens in F6": a DEV-only lens behind `MEMORA_DEV_MAP3D` in T249's throwaway worktree, never merged, record only, against its own frozen gate (`.cache/f6/map3d/spike-criteria.md`). **The owner keeps both (his answer to page 31, 2026-11-20):** T228 is the flat prototype of D12 and runs unconditionally, 2.0 d, as he approved it on 2026-11-14; T249 is the 3D variant for visualization; a choice between them, if needed, is his, later, with both results side by side. The two share what they can (the same reference library and captures) and neither waits for the other; their files are disjoint. D12's five bars and plan box 1's Atlas clause are unchanged. | Honest test of the plan's condition. Rejected: UMAP with stored positions; re-registering D21; dropping untested. |
| D13 | **sigma 4: record-only spike** on a throwaway worktree after T214; go = a hack deleted and captures equal within a pre-registered tolerance. Adoption after F7 (lockfile, counted). Owner told (Q17). | The plan asks a spike, not a migration. |
| D49 | **The 3D map spike: a time-boxed Atlas, then a Cidade, behind a DEV knob in a throwaway worktree** (OWNER, 2026-11-20 about 19:25 -03: "Pode ser A", after "Gostei das visualizações Atlas e Cidade"; option A offered as a time-boxed spike in F6 with frozen criteria, no delivery promise, the dates moving by its size; one view or both not said; repaired the same evening after two checks, `.cache/f6/reviews/map3d-spike-1120.md`). The orchestrator's reading [I]: the subject is the Atlas (territories from the topic tree on a stable plane, notes placed in their territory by their embeddings, the same map raised into a 2.5D relief of within-topic semantic density), on a base the Cidade (the treemap, extruded) shares. The Cidade is stage 2 and runs only if the Atlas meets (a) and (b) at M1; page 30, answered yes on 2026-11-20 ("30 e 32 - OK"), makes it stage 2. **The gate**, `.cache/f6/map3d/spike-criteria.md`, frozen 2026-11-20 and repaired before any run, in the form of `docs/spikes/atlas-f5.md`: (a) stability, with U defined for every tree operation and the statistics over the touched topics: (a1) 5 % notes, a construction check (median ≤0.005 D, p95 ≤0.02 D, disparity ≤0.01, 0 level-1 and ≤2 % topic neighbour changes); (a2) 5 % new leaf topics (≤0.01, ≤0.03, ≤0.02, 0, ≤10 %); both with each touched topic's local displacement (median ≤0.25 r_eq, p95 ≤0.6) and rank agreement (median ≥0.9, p5 ≥0.6); (a3) a full re-layout reported; (a4) ENV-C grown from about 10 % in about 24 batches with a registered operation mix (a 200-note leaf split, a merge, an Area change, a dissolve, a push-down; a replay of the clone's history reported if feasible): per batch (a2)'s bars, at the end (c)'s bars, area drift p95 ≤0.25 and note spacing ≥0.5 × a fresh layout's; (b) byte-identical layouts, ≤1e-9 D under row shuffles, U deterministic; (c) level-1 contiguity ≥0.958 (F5's UMAP baseline), one island per area, ≥95 % of topics in one island, ≥90 % of depth ≤2 territories with thinness ≥0.45, on the full and the U-grown layouts; (d) under a load rule: layout ≤1 s at 3k and ≤10 s at 30k, insertion p95 ≤16 ms, new topic ≤100 ms, frame p95 ≤16.7 ms on flat and relief paths with the transition and fly-tos (1440 × 900, ratio 2), renderer `private` ≤+100 MB after a forced collection against the Árvore baseline of the same session (the GPU process reported), 0 network requests; (e) measured on pixels at 0°/30°/45° (60° reported): 0 overlaps, every level-1 area named, ≥0.75 level-2 coverage, glyphs ≥8 px, every label ≥0.80 visible, contrast ≥4.5:1, reduced motion; (f) two critics on the dark 1440 set, each critic's minimum per axis ≥8, "uau" ≥8 on the relief captures, one fix round. The verdicts are GO, NO-GO FOR 2.5D (FLAT ATLAS FEASIBLE: told to the owner as "o relevo não se sustentou") and NO-GO. **Cards and time boxes:** stage 1 is T249 (W3, Opus high, 6.25 d) in milestones M1 2.75 (the layout, U, the instrument; a miss stops the stage before any lens work; T228 runs either way), M2 2.0 (the flat worktree lens), M3 1.5 (the relief, the critics, the verdict), with a registered cut order; stage 2 is T250 (W3, Sonnet high, 2.0 d, conditional); the critics +0.5 d in the reviews line [I]. T248 (a counted DEV read) and O-DEP2 (deck.gl on `refactoring`) are withdrawn: only `scripts/spikes/map3d/**` and `docs/spikes/map3d-f6.md` merge; the lens, knob, file mode, request log and deck.gl live in T249's throwaway worktree (T229's model), never merged, so no packaged build, lockfile, STACK.md row or product IPC changes. A box that runs out stops its stage at its milestone; there is no extension without the owner. On a go, the F7-or-later card also owns a persisted layout (table and migration, or a `userData` file: page 32, answered "OK" on 2026-11-20: decided in that card), its writer in main and its invalidation rules (about 2.5-4 d [I]). **T228 runs unconditionally beside T249** (D12's amendment; page 31 answered 2026-11-20). The blocks run on the owner's go: M1 the Thu 11-26 night after O-L8b (Tue 11-24 after gate M if ready; Sat 11-28 by day at the latest; M1's verdict by Sat 11-28 18:00), the app block the Sat 11-28 or Sun 11-29 night before the informational run's quiet time, the fix round's re-capture the next night slot; stage 1's verdict by Tue 12-01 12:00 [I]. The final build is booked one night later [I]. | The owner chose A; stability first (the report; F5's spike failed there). Rejected: B (a delivery promise on an unmeasured layout); the free 3D galaxy; three.js (no label collision or LOD, CDN fonts); the Cidade first or alone; the counted route (a product IPC surface and a lockfile change for a spike with no delivery promise, as D13 refused for sigma 4; a runtime knob does not keep the lazy chunk out of the packaged renderer). |

### Lean ingestion

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D14 | **"Reference chapter" = R30**: the generative calls one 30-chunk source costs, from a per-source fit calls = a + b·chunks on golden-small read at 30, per-root calls amortized over a root's chapters by chunk share, checked on Transinformação (32 chunks) × 30/32; calls counted from `ai_task_runs` joined to `monitoring_operations`: chapter calls on their chapter; root calls split over the roots, then by chunk share; an empty-`sources` row through its job (spec 4.3). Bar ≤15 *(cal.)*. X7N reported, expected about 26. OWNER Q1 (plan text; signed 2026-11-14). | F3 D2 defines the chapter as 30 chunks (`docs/f3-decisions.md:33`); X7N is unreachable by construction. |
| D15 | **Levers on remote writers only:** L1 summaries in one call by `summaryBudgetFor`; L2b windows of 10,500 characters, caps 36/36, a per-passage coverage contract with one repair, new prompt ids `graph.source_window` (+ `.repair`), operation name kept; values as a `remoteWindowed` branch of `knowledgeGraphBatchingSchema`; identity regroup (KGB:59, 24 → 48) only if O1 forecasts >14.5; L4, S2, C held back. Local, pinned and every existing replay byte-identical with the flag off. | About 13-14 on R30 with notes untouched. Rejected: L2a alone (85.3 % yield in F3); revising `graph.source_chunks` in place. |
| D16 | **A/B on golden-small with a control-vs-control floor, notes fixed.** A1 live into CA1 (valid only if replayable; T182 implements the check and ports the first-run record retry); A2 and B1 on stripped copies of CA1 in record mode: typing and ranker calls served when the request recurs and live otherwise; a live notes or embedding call, a per-arm token-cap stop or a provider incident voids an arm (one re-run); A1 void twice → the no-control rule (the automatic resolution). Quality = knowledge quality with notes fixed (OWNER Q1b, signed): rec(B1\|A1) ≥ rec(A2\|A1) − 0.05; three blind Opus 5.5 judges (a 1-1-1 split = same), B1 "worse" ≤ A2 + 5 points by the paired rule (per-summary d_i = w_i(B1) − w_i(A2), mean m, hw = 1.96·sd/√n; pass m ≤ 0.05, fail m − hw > 0.05); guards: notes digest, 0 failed graph stages, repair + salvage ≤ A1 + 2 points, 0 deadline failures without an incident, entities per source in [0.8, 1.25] × A2, precision ≥ A2's − 0.05. Inconclusive (floor below 0.85 or O1's pre-estimate − 0.05, the pre-estimate taken on two replayed databases, a cassette-only figure reported only; recall within 1 point; panel m > 0.05 ≥ m − hw) → B2/A3 once. Losing → L2a (inconclusive counts as losing) → L1 alone if a panel passed → none; B1 failing only on R30 skips L2a. **Automatic resolution** (OWNER Q1c, signed): still inconclusive or above 15 → E2 "not met at 15, re-based" at the best E3-holding step's R30 (measured by its arm; for L1 alone computed from A2 and B1, spec 4.3); owner told; exit not held. *Refresh 2026-11-20:* the subject's `env-g` clone is re-validated on the helper of record before A1 and its Codex entry synced from `env-g-m2b`; an arm with a matching stage skipped for `waiting_for_decider`, or 0 note relations where A1 has some, is void. | Two live extractions differ more than a lever (F4 T72). Rejected: B1 vs A1 alone; X7-REF-only A/B; waiting on the owner. |
| D17 | **Primitives, one Meter, viz primitives, capture harness.** `ui/` select, checkbox, radio-group, textarea, disclosure, confirm-dialog, number-field, slider, text-field, table, meter; switch, button, toast, tag-input re-tokened. `V/`: label-board (a `measure(text, font)` port: canvas in the renderer, in tests a committed metrics table generated from the bundled WOFF2 files by a generator ported from `gen-lib.mjs`, drift ≤2 px logged by T201), readout, how-to-read, scales, chart-frame, focus-ring, motion, headline templates, sparkline. Screens: named fixture variants (`neighbours-5\|11\|24\|40`, `panel-8\|20`, `topics-30\|300\|1975`, `ramo-19\|40topics\|300rows`, `diff-6\|12`; density 10/100/1,000 for the branch graph), states, vision filters, reduced motion, contact sheets. | One primitive per need. |
| D18 | **Default switch and re-records on Wed 11-25, before every measurement run:** T211, built during the A/B, sets the default the day gate AB settles (at the latest Wed 11-25 noon, with the step the record holds) and merges only after T210; `firstrun-hybrid-f6` and `journeys-f6` are recorded live that day (O-REC, on a commit holding T208-T211 and every counted card: T182, T183, T185-T192, T195, T205a if it changed code, T207, T184 if run, T238 (launched at R'), a late F5 repair card; these are the cassette rule's real deadlines; T211 is the last change to any AI request); **the cassette rule:** a counted card or fix merged after O-REC re-runs the flag-on request snapshots, and a changed snapshot means a new O-REC before the next measurement run; a renderer or journey merge after O-REC that changes J1's or J2's import request takes a `journeys-f6` re-record by the orchestrator (alone, about 40k tokens, replays with 0 misses) before the next run; every re-record or new O-REC re-provisions the runner worktree (`exit-runs.md` 7, duty 1); no journey or replay runs between T211 and the re-records; `descriptorFromFile` byte-equal. `rules/knowledge.md:50,60-61` checked, edited only if false. *Refresh 2026-11-20:* T211 merges the night of Wed 11-25 (about 23:45) and O-REC runs Thu 11-26 00:00 → 07:00, before the Codex token's expiry (Thu about 10:55); the journeys harness's record mode records `journeys-f6` (about 260-320k tokens), whose stub base becomes BASE-J and the live U2 profile; `topics:e2e` now replays `e2e-plos-f5` and O-REC records `e2e-plos-f6` (about 0.34M); records take a credential file (journeys ≥24 h of token life: page 25); T244 merges before O-REC, T245 moves no key. | A miss fails a replay, and an exit run with a miss is red. Rejected: recording at the rehearsal (journeys would have no cassette for two days). |

### Design system

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D19 | **`rawPaletteClasses` stays the plan bar's metric** (expected 0); **`rawColourClassesAll`** (widened pattern) added with F6's own target 0 outside an allowlist; `arbitraryFontSizes` widened → 0; `windowDialogs` → 0; a codemod with a pair table plus manual cases; end state `--color-*: initial` and the slate ramp deleted. *Refresh 2026-11-20:* `rawPaletteClasses` is 412 at `eafdbec5`, 278 of them in the ImportView family, so T208's deletion leaves 134 ≤200 [I]. | "From 1,854" pins the old regex; the second metric keeps the bar honest. |
| D20 | **Import rebuilt by one card (T202, candidates scored Tue 11-17, code from R) and swapped (T208):** step 3 = choose a file → import starts (2 gestures), "Mais opções" behind it; manual entry and containers kept (owner, Q14 answered 2026-11-14), manual entry made a first-class path by D46 (T236 after T208; T202's candidates draw the whole composer, so it is designed once, its frames scored by two critics on Tue 11-17 in window 1's reviews line; T202 builds only its list: text before the properties, the type as a chip, the title beside it, the other properties in a collapsed "Detalhes", the confirmation step kept, and gate U on T202 judges that list; T202's size and date do not move); no landing toast; J1 X1 and A7 hard; J2 gains the structure-editor step and a source-edit step written by the names "Editar fonte", "Título", "Salvar alterações" and the `h1` only, with no route or panel-title assertion (D47); source editing is one mountable screen from one field registry, with no step 4 (D47); T208 leaves `source-header.tsx`, which nothing renders (F5's T158 or T206 deletes it). *Refresh 2026-11-20:* the landing toast is already gone (F5 `3c619737`); T208 sets J1's `x1Bar` 5 → 2 and makes X1 and A7 hard; step 3 is F5's `#empty` (§7.7), built by T202 as a mountable screen (+0.25 d); `S/settings-registry.ts:446` falls with T207's v1 half. | F5 D32's promise; J1 counted 5 gestures. |
| D21 | **AA on every surface:** tightened token contract (stance words 4.5:1 on four grounds, `--border-strong`, accent on soft states, danger pair, kind CVD normal ≥12 and deutan/protan/tritan ≥8 *(cal.)*, viz seq marks ≥3:1, names ≥7:1 on every `--viz-cell-*` with adjacent steps CIEDE2000 ≥5, `--viz-leader` ≥2:1 on the dial's grounds); screens `--check --contrast` over every surface; boundary and focus samplers; unverifiable never passes. *As built (T197, 2026-11-21):* the "danger pair" is the danger button's label on its fill (`--text-on-solid` on `--state-danger`, 4.5:1), already a pair of `text-on-solid`, so it has no rule of its own; the 2:1 leader bar is the **one registered exception**, below the 3:1 of WCAG 1.4.11, accepted because label adjacency, the kind word, the list twin (A4) and the focus readout carry the same dot-label tie; `npm run contrast` enforces it and prints it as "Registered exception (not AA)" apart from the AA summary, and F6's exit sentence reads "AA in both themes, except the dial's 13-40 leaders at 2:1 (D21, A1)". The alluvial's moved ribbon (`--viz-seq-3`) stays apart from the stay ribbon (`--viz-flow-stay`) by CIEDE2000 ≥15 under every vision *(cal.)* (`vizFlowMovedStay`) and by lightness ≥2:1 for the greyscale read (A3; `vizMovedOverStay`, a step between two marks, not a WCAG bar). | Journeys sample only their steps. |
| D22 | **pt-BR accents, es/fr/it and NFC:** T205a (counted, never slid) an NFC test at the import boundary and the fix before O-REC if it fails; T205b (copy, may slide) the accent test over all namespaces, about 12 values and 5 Chrome messages, es/fr/it word-list tests, L7 and L8. | No F7 box holds a locale pass. |

### KPI runner and exit runs

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D23 | **Profiles:** ENV-G (= golden-small), ENV-F (matching fixture), ENV-C (corpus), a soak-style 2 h profile from base `env-g-local-m2b` [I: O-TAG confirms]; FR2 and BASE-J built empty. Plan amended. Owner told (Q9). *Refresh 2026-11-20:* BASE-J is a per-run clone of O-REC's journeys stub base (provisioned once), not built empty; the soak-style step's local writer is the copy inside `env-g-local-m2b/local-models/mlx-qwen3.5-9b-4bit`, read only (page 23). | The plan lists one base twice and misses the only base for 27/28 and 0/35. |
| D24 | **Counted paths (descriptive since D48):** `apps/desktop/src/{main,preload,shared}/**`, `native/**`, `packages/**`, `package-lock.json`, `apps/desktop/{electron.vite.config.ts, tsconfig.main.json, tsconfig.preload.json, package.json, tsconfig.json}`, `tsconfig.base.json`; not counted: locale JSON, `parity-allowlist.json`, test-only files (`*.test.ts(x)`, `*.sidecar.test.ts`, `__snapshots__`, `__fixtures__`, `test-fixtures`, `test-clock.ts`, `native/**/Tests`, `native/**/*.md`; a `fixtures/` folder only when no non-test module imports it), and everything else. DEV harness under `M/` is counted. **What the list does:** nothing resets, freezes or waits on it and no digest is computed; it names what the cassette rule watches (D18), each card's "Counted" line and the F7 items touching the main process (D43). Owner told (Q8). | The code that runs ingestion, data and IPC is what can change a request or a measured number. Rejected: the literal rule; deleting the list (the cassette rule needs it). |
| D25 | **Runner:** each run (the exit runs one per night on working days, back to back only on a night before a weekend day) a detached process started in a new session as the soaks ran (`python3 -c 'import os,sys; os.setsid(); os.execvp(sys.argv[1], sys.argv[1:])' caffeinate -i -s`; macOS has no `setsid` binary; `exit-runs.md` 7, duty 2), from worktree `memoraeterna-f6-nightly`, which duty 2 checks out clean at the run's commit before the launch (`run.ts` refuses when its HEAD at load is another, C7): an informational run builds the newest `refactoring` commit, an exit run the final commit, each with that commit's own `plan.json`, `e2e/` and `scripts/`; no supervisor, no promotion, no pinned harness, no ledger (D48); journeys named by spec file, `cmdk-latency.spec.ts` reported; every W3 card keeps J1, J2, J5 and J-idle passing; a journey edit is made by the journey file's current link (spec section 8: its card chain, then the orchestrator's journeys link, which applies other cards' patches in merge order), and the post-merge journeys check (`exit-runs.md` 7, duty 6) runs them; a **delegated hold** (`nightly:<run-id> pid <pid>` lock written and removed by the runner only; `MEMORA_SLOT_HOLDER` honoured by the journeys slot, which then neither rewrites nor removes the lock; the soak takes no lock in a fake-remote plan; stale = a pid that is not live, or a pid-less non-`nightly:` lock at the lock instant, moved to `.cache/f6/nightly/<run-id>/stale-lock.txt`; a `nightly:` line whose run has no log line is never stale, and no run starts until `recover` writes that line); run bases prepared by `provision.ts` the night of Fri 11-27 (re-dated 2026-11-20; was Sun 11-29 at the 95 % stop, Thu 11-26 in case B) (copied, migrated, verified, digested) inside the worktree's `.cache/f6/scratch/nightly-bases/`, cloned per run under its `.cache/f6/scratch/nightly/<run-id>/` (the soak-style base under `<run-id>/soak/profiles/` with a corpus clone, `MEMORA_SOAK_DATA_ROOT=<run-id>/soak`, `runFolder: "f6"`, refusing to start when either corpus file is missing); the worktree provisioned the night of Fri 11-27 and again after a C8 refusal, a lockfile or `native/` change, a macOS or Node update, or a new O-REC or cassette re-record (`node_modules`, the cassettes, `.cache/golden`, `.cache/f3/m0/digests.json`, the three `corpus-notitle` files under `.cache/spikes/topic-tree/vectors/` (never `owner.*`), the corpus, `.cache/models`, `vendor/sidecars`, and the MLX helper built in the worktree from its own `native/**`), digests in the provisioning record and checked within each run (C8; `node_modules` hashed by its sorted package list plus the files newer than the provisioning and the hidden lockfile's hash, `.vite/` and `.cache/` skipped; the helper by its binary and the digest of the source lines it was built from); steps about 5.9-7.3 h (6-7.5 h with the build), each journey spec its own step on a clone of BASE-J; timing steps early (only prepare, static, the replay and S0 precede them); a run past its registered end runs on to its hard end (start + 9 h *(cal.)*); informational runs I-01 (the rehearsal, the night of Fri 11-27, start about 00:30 Sat 11-28, read Sat 11-28 by day), I-02 and I-03 the nights of Sat 11-28 and Sun 11-29 (re-dated 2026-11-20: the case A1/case B split is retired); `.metadata_never_index`; no gating step ever dropped; record `memora-nightly/v1` and the run log `runs.jsonl` in the main checkout. No LaunchAgent (OWNER Q18, answered 2026-11-14). *Refresh 2026-11-20:* the helper is built by the owner's route (page 22; default (b), the native build with the 2026-10-13 `mlx.metallib`, while the Metal Toolchain is uninstalled); provisioning re-validates each base's ranker on the provisioned helper (no app start [I]) and C8 refuses a mismatch; duty 2 checks Amphetamine and `pmset -g log` before a launch. | Must survive the orchestrator, never touch the owner's profiles, and measure the commit that ships. |
| D26 | **Verdicts** are `exit-runs.md` section 3: an ordered unit table (pass, fail, unfinished) and a run table (red on a failed build, on a leftover of the runner's own processes or on any tally above 0 or unmeasured, inconclusive when refused at start for a host cause, red on a failure before the first host event, inconclusive after one, else green; the host events are a sleep, a switch to battery, a foreign process or lock and the hard end); the tally (misses, live local misses, live remote tokens, real remote rows that reached a provider, dollars) covers every started step, collected by T194b; green only when every gating unit passed and the tally is 0; the verdict is written once, as the run's line in the append-only run log, and is final: a red caused by a harness defect, a runner exception, a crash or reboot of the Mac or an unread tally stays red; a run that dies after its first step is red; a timing failure is red at any load; a reported step never changes the verdict except through the tally. No second run for a verdict; a close local miss is red (D44). **"Two consecutive"** = two green exit runs on the final commit with no red between them; an inconclusive run neither counts nor breaks (D48; Q8b's neutral rule kept). Registered before the rehearsal I-01. Shape, Unsorted and churn (at the median seed) gate on the seeded weekly replay (F2's gate C command on `corpus-notitle`, six seeds, a deterministic regression check). Pollers = `rendererSetIntervals` + `rendererPollLoops`. | A host event must not count against the code; a frozen tree's shape cannot move. |
| D27 | **Main gates:** relations-rematch, corpus-runner and explain-probe use `isScratchProfilePath`; the profile reset keeps `isMeasurementProfilePath` (F5 D26); soak family `f6`; journeys root by phase. | Clones live under `.cache/f6/scratch/`. |
| D28 | **Labels:** export from `relation_events`, `relation_decisions`, the `change_sets` view (`applied` → applied, `dismissed` → declined, `undone` → reverted; `pending_review` not exported), `gardener_findings` (with `divergence`), the quarantining job's `payload.inboxDismissedAt` (non-durable) and the two obsidian tables (`memora-labels/v1`; one section per F4 D29 kind; ids, scores, hashes) through J5's readers or read-only SQL in `scripts/calibration/`; a separate read-back spec after J5 (J5 unchanged); label writer through `reviewNoteRelation` on clones; dry run reported only, with a `memora-f3-bakeoff-proposal` per clone. T225-T227 edit no `packages/**` or `M/**` (their scope is scripts and e2e). | 0063 moved verdicts; decision 29 makes F6's run reported. |
| D48 | **Two exit runs on the final build replace the seven nights** (OWNER, 2026-11-15 02:33 -03: "Nesse caso, faça testes curtos e depois durante o uso real acredito que seja possível acompanhar o que aconteceu na F7, não?"). The bar: KPIs green on two consecutive measurement runs on the final build, on scratch profiles: two green exit runs on the final commit with no red between them; an inconclusive run neither counts nor breaks; a red needs a fix with a test, a new final build (the exit proof again) and two new exit runs. Same KPIs, bars, profiles, fresh APFS clones, cassettes with misses failing, $0 and verdict function; the verdict written once to an append-only run log, no chain, fold or streak (`exit-runs.md`). `docs/kpi-f6.md` registers everything before the rehearsal I-01 (the night of Fri 11-27) and the bars and gating flags never change after it. Informational runs (I-01, I-02 and I-03 on the nights of Fri 11-27 to Sun 11-29) inform only. The exit runs follow the exit proof one per night (the exit proof from the final build at a night window's start, aggressive Wed 12-02 about 21:00, likely Thu 12-03 about 21:00, 13-15 h booked [I]; X-01 the next night, X-02 the night after, back to back on the likely path's Fri 12-04 night), so T234 and gate X fall on Sat 12-05 (likely Sun 12-06), no later than Sun 12-13 [I] (Sat 12-12 with E' by Tue 11-24; repairs of 2026-11-20, F5's E' bound Wed 11-25; one night later for the 3D map spike, D49: Tue 12-01 / Wed 12-02, Fri 12-04 / Sat 12-05 and Sat 12-12 / Thu 12-10 before it) *(re-dated 2026-11-20: night-only machine on working days, owner 2026-11-16; Wed 12-02 / Tue 12-08 on 2026-11-15; E+17, E+18 and E+21 before)*. In F7 the runner runs every night on the build under his test (T234 hands over the command) and T231's guide says how he passes on what happened; F7's exit bar is unchanged. Retired: the streak, the ledger's kinds, chain and fold, R, H and K, the harness branch, tags and worktree, promotions, the counted and promotion freezes, counted-set resets, gate N0, O-FREEZE, O-L8b's promotion, R1-R3, the supervisor and evening mode, the LaunchAgent question, the fifteen runbook duties, frozen controls, pinned journeys; worktrees left: `memoraeterna-f6-proof`, `memoraeterna-f6-nightly`. Resizes T178 1.25, T194a 1.25, T194b 2.5 (−2.0); the repair pass of the same day sets T194a to 1.5 for `gateX` (+0.25) and closes the two-run gate's holes in `exit-runs.md` (a failed build and the runner's own leftover read red; a dead run blocks the next until `recover`; duty 2 checks the commit out before the launch; gate X checks the log lines, one provisioning, no red of any kind, the registered part of `plan.json` (gating step ids and flags, profiles, KPI ids, bars, fatal jobs, the overrun factor) against I-01's commit's (a step's command, argv, environment and timeout may change after I-01, each with a `docs/kpi-f6.md` row), the exit proof's commit and nothing after it but T234's docs (and T232's, if T232 lands in the exit tail with `npm run check` green on its commit: the adopted calendar, `exit-runs.md` 6); a red informational run's defect holds the final build; an F7 run stops when the owner's Memora appears; after a second pass, F7's runner holds `caffeinate` only from a run's lock to its log line, so the Mac sleeps between runs and a night it sleeps through is not measured). He may still choose one run or keep the seven nights. | Two runs on the commit that ships measure what he receives, and real use in F7 with the runner beside it repeats on the real build. Rejected: keeping the seven nights (his choice; a late reset moves the exit by days); one exit run (an intermittent failure passes more easily). |
| D50 | **Import determinism (T246): route (b), the two DEV drains stay harness-only.** The product keeps its arrival-time order: a link job types the runs parked when it is claimed and coalesces small sources (`relation-link.ts:719-721, 854-859`), the topic jobs run on wall-clock debounces (10 s, cap 60 s) beside the heavy lane, and a topic is named while notes arrive. The gate's descriptors carry topic names and current members (`topic-gate.ts:551-563, 671-686`), so the tree itself depends on timing, and a live import cannot repeat in any case (the remote writer's answers vary and names feed the gate). The journeys keep `MEMORA_RELATIONS_DRAIN` and `MEMORA_TOPIC_NAMING_DRAIN` on every cassette launch, and each journeys row of gate J and the exit runs records the gap: the product's link coalescing and pool, naming mid-import and the gate over named topics are not exercised (D18). No F6 product change, no cassette moves; page 21 keeps its default and needs no answer (only a whole-import naming wait, rejected in F5, would need its yes). F7 candidates: per-run link units with no cross-root coalescing (cassette-neutral, nothing visible; its cost in calls read first) and a product-mode import smoke with both drains off on fake remotes; an import-step barrier is not proposed. | F5's night of 2026-11-17/18: REP2 45 and REP3 46 typing misses, REP's one gate pair (14 against 15 topics), J2's naming size 12 against 13, 10 against 11 topics (REC5, a record, made 10 like the replays). Weighed in `.cache/f6/t246-import-determinism.md`: per-run link units (1.25 d, nothing visible, F7), a stable claim order (0.5 d, order only), provisional names first (1.5 d, visible), an import-step barrier (4 d, slower imports, E6 at risk, three cassettes re-recorded); the whole-import naming wait, a longer debounce and dropping "size" stay rejected (F5). |

### Legacy removal, config, proofs

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D29 | **Scope list** `scripts/legacy/legacy-scope.ts` (modules, channels, preload entries, i18n keys and prefixes (never `library.` or `import.`, which kept files read), tables, columns, env names, kept-not-legacy; mode flips once in T210) checked by a vitest test and a reachability test expanded by `import.meta.glob` and workers, with a screen-only second graph; frozen at the tag, then it may grow with a reason, never shrink. New script folders typechecked. `knowledge.browseLibrary` is kept, not legacy (in `keptNotLegacy`, D47). *Refresh 2026-11-20:* `knowledge.browseLibrary` was deleted by F5's T158 (`8a4e37d9`); T181 records no entry for it. | ESLint misses dynamic imports, channels and i18n. |
| D30 | **Legacy-only features:** delete-a-source and Codex disconnect re-hosted on F5 surfaces (asked of F5; else T203 part a); the per-call detail **kept** in Diagnostics over `monitoring.detail` (T203 part b; OWNER Q2, answered 2026-11-14: keep); `ai.listModels` and `getParameterCapabilities` removed as dead IPC. *Refresh 2026-11-20:* F5's T158-pre and T166-pre (`0bce8729`) placed the Source panel's delete and `CodexDisconnect.tsx`; T203 part a is not run except a journey step. | No feature deleted on a default. |
| D31 | **0068 (relational only):** `atomic_note_source_links.claim_id` first, then `claim_entity_links`, `claims` (OWNER Q20, signed 2026-11-14: drop), `ai_profile_sets.privacy_mode`, `ai_profile_tasks.fallback_policy`; the AGE `Claim` nodes leave in code (graph `memora_knowledge`; an idempotent `removeLegacyClaimNodes` called from `initializeAge`, `verify-f6-drop` and `provision.ts`'s base preparation); readers and writers first (T210 commit 1, incl. `privacyMode` call sites, the 24 test files that pass it, verify scripts and `canonicalFingerprint`'s `claims` entry in `matchingEvaluationRepository.ts`); drizzle-kit output edited (no CASCADE, column before tables); `npm run db:f6-drop:verify -w @app/db`; next free number; no baseline squash. (The "keep" variant is not built.) | Nothing reads claims after T210; the reference backups keep their rows, and the DEV profile is migrated only on the owner's later confirmation, after a verified backup (F4 Q9's cold copy keeps its rows too). Rejected: a `cypher()` migration; CASCADE. |
| D32 | **Backups and tag:** T181's `scripts/legacy/backup-references.ts` (O-TAG runs it; exit 0 for all four bases or no tag): APFS clones of the stopped bases, dumps from the clones, restored under the restore tool's root `.cache/f0/scratch-f6-backup-<name>/` and verified on `backupKeyTables` plus the claims, links, relations, events, placements, change-set and AGE counts, then `runMigrations` on the restored copy; cold copies; the tag on the commit just before the first deleting commit (after T180, T181); kept until F7 closes; rollback recipe recorded (revert T206 … T210, restore the backups, re-provision the run bases; the runs resume, D48). | PostgreSQL never starts on `.cache/profiles`. |
| D33 | **Deletion order:** T206 → T207 → (T208) → T209 → T210; callers first; every commit compiles. | F5 chain discipline. |
| D34 | **Typed numeric defaults** in four groups (lifecycle, database budgets included; import and conversion; network and enrichment; knowledge and Obsidian; the library page default is a repository input default, reported); domain modules hold schema and defaults only, env overrides in `M/config/*`; one chunk constant; ratchet `untypedTunables` (T196 before T190); E9's enumeration test. | `RULES.md:11-12`; `rules/architecture.md:44`. |
| D35 | **Full check and e2e** = `npm run check`, the build, journeys twice (`retries: 0`), `firstrun:e2e --replays 2`, `topics:e2e`, screens `--check --contrast`, `db:seed:verify`, `db:f6-drop:verify`, the read-back spec twice; split at gate R into O-L8a (its static half the morning T210 merges, before O-REC; its screens on Thu 11-26) and O-L8b (after the re-records); again at exit on the final build, followed by the two exit runs on the same commit (D48). *Refresh 2026-11-20:* `topics:e2e -- --lane-timeout 45`; O-L8a's static half replays `e2e-plos-f5`; the exit proof runs by `.cache/f6/exit/run-proof.sh` with F5's non-regression benches as reported rows, every app start in the background window (BGWIN), and is rehearsed once end to end the night before the final build's night (delta 2026-11-20 night; F5's rehearsal found two full-check-only guard tests and BRANCHNULL). | The plan box and F7's entry. |
| D36 | **First run on the final build:** cassette name an option (default `firstrun-hybrid-f6`), recorded live the day T211 merges with the real 1,842,171,959 B download (OWNER Q11, answered 2026-11-14: yes; no seed option is built); two takes budgeted; each replay T1 − T0 + D ≤ 10:00. | New prompts miss F4's cassette. |
| D37 | **Optional 72 h soak** only on the owner's yes to the run (OWNER Q10, answered 2026-11-14: "Por enquanto não", so it does not run in F6 and T235 stays out); the owner's 11-11 answer approved its tokens, not the run or its 3.5 days, so gate T needs it only on a yes to Q10; after the two exit runs, F4's bars. | The run and its 3.5 days are the decision. |
| D38 | **Trial guide** `docs/f7-guia-do-teste.pt-BR.md`; the command proven unchanged except `MEMORA_USER_DATA_DIR` set to a fresh `mktemp -d` folder outside the repository (moved to `~/.Trash` after), by T231 and again by the exit proof on the final build; T234 writes the final commit's sha into the line the guide reserves; T231 rewrites `RULES.md:20` (the owner's guide follows his language); since D48 the guide also says, in pt-BR and from the code as it is, how he passes on what happened (what he did and when, a screenshot, Ajustes › "Avançado e diagnóstico": "Registro de chamadas de IA" and "Histórico de trabalhos", the two debug switches; records read only with his yes from a stopped clone) and that the runner measures each night on scratch profiles. | The plan asks it in pt-BR; `RULES.md:15`. |
| D39 | **Carry-overs:** R4-R8 (T188), seams (T208, T224), R3's controls at the first-run landing (T208's J1; a main-side cause a counted fix, D18), quiet defects (T189), L7 and L8 (T205b), ND1/ND4/ND11 (T187), ND5/ND14/ND17 (T186, T218), polish (T222, T223; L10 T213, L37-L38 T214, L20-L21 T223), flaky suites (T204); ND2, ND3, ND6-ND10, ND12, ND13, ND15, ND16, R11, R12, OQ1 to F7 (OWNER Q15, answered: defer), and OQ16's stored "Bloqueada" status (F5's default stays); Q38 count kept linear, measured (OWNER Q16, answered: keep). | Counted items before O-REC (D18); polish after the primitives. |
| D40 | **Rules land with their code** (`RULES.md:13-14`): T197 `rules/frontend.md:21` (+1 to +3), T210 `rules/knowledge.md:61` and `rules/data.md:57-59` (0 or +1), T211 check only, T194a `rules/architecture.md:112` (+1), T177 `STACK.md:137-139`, T180 `:58`, O-DEP the `turndown` row, T216 `:62` (found by its text, since O-DEP's row may shift it), T236 `rules/frontend.md:40-44` (Cmd-Y and Cmd-Shift-N named as keymap keys until F7 adds their menu rows; 0 or +1), T239 the same clause names Cmd-Option-N (0; D47), T231 `RULES.md:20` (0, one 119-character line), T230 `rules/frontend.md:17-19` (controls, dialogs, meters and confirmations from `components/ui`, with its static test; 0 or +1). Expected net +2 to +7 against 802 (budget 900; `STACK.md` is not counted); recorded; if positive, F7's exit cuts 2 + N (T234). | No rule edit waits for a docs card. |
| D41 | **Housekeeping: cleaned** (OWNER Q13, answered 2026-11-14: "Pode limpar"), by the orchestrator step O-HK, not a card, by day at a calm moment outside every measurement window, in this order: (1) the F5 captures copied from the four run folders in the three worktrees of map visualizations §0.11 to `.cache/f6/screens/f5-evidence/`; (2) every local branch tip (name, sha) written to `.cache/f6/housekeeping/<date>/branch-tips.txt` and a git bundle of all local branches beside it, verified; (3) removable: only agent worktrees and `worktree-*` branches (the 176 Q13 asked about); kept: every other local branch (`main`, `refactoring`, `f4-*`, `codex/*`, `claude/*` and the owner's own), every worktree and branch of an open or unmerged F5 or F6 card, every worktree a running session or process uses, the `memoraeterna-f4-*` worktrees while an F4 close run uses them, what Appendix A protects (the two f6 worktrees `memoraeterna-f6-proof` and `memoraeterna-f6-nightly`; no harness branch since D48), and the EGOLBL branch `worktree-wf_b0200ab0-052-4` until T200 merges; a worktree is removed only when its branch is merged or its card closed; (4) each removed worktree's ignored `.cache/` archived first as one tar under `.cache/f6/housekeeping/<date>/worktree-cache/`, with every path the records cite checked present (F5 records cite worktree-only files); a worktree with uncommitted changes inspected (`git status --porcelain --ignored`, diff and untracked list saved), removed only when nothing in it is unique; links archived and removed as links, never followed (`memoraeterna-f4-close/.cache` links to the main checkout's `.cache/`); (5) nothing pushed or deleted on the remote. Record in `.cache/f6/proofs/o-hk/<date>/`; one pt-BR line to the owner. *Refresh 2026-11-20:* the kept set adds R3's branch `-16` until T244, R6's `-4` until T245, `wf_f7dd8a2d-ecd-1` until T224, `worktree-agent-ab05ccd216afb8593` until merged, and `memoraeterna-f5-proof`, `-x7c2`, `-x7s`, `-repairs`; cited paths are copied, never tarred (owner, 2026-11-16, "Não arquive .cache"). | `RULES.md:86-87`; the bundle makes every removed branch restorable and the archive keeps the evidence that lives only in worktrees. |
| D42 | **Plan amendments (T177)** word for word from `.cache/f6/plan-f6-boxes.md`: the Atlas box; Ramo; profiles; counted paths; sigma 4 record-only; the read-back spec; the claims sentence; the exit sentence (R30, knowledge quality, the re-base clause, the metric's first record, and since 2026-11-15 two consecutive measurement runs on the final build, then the nightly KPI runner through F7 beside the owner's use); decision 14; plan §5 (the Inbox sentence and the visual-language bullet), §6 and §8; F7's gate T sentence (the same runs clause); the risk bullet and decision 23's example (D48). The Q1, Q1b, Q1c and Q20 changes were signed by the owner on 2026-11-14, and the exit runs changes by his words of 2026-11-15 (D48), and T177 applies them as signed, with no inline note; §6's Relations row keeps "coloured by topic", with the relation-kind hue on emphasis only, and §5's bullet names topic colour only on the branch graph's note dots (Q4, no, for now). No bar's number changes, except that the re-base clause (Q1c, signed) lets F6 exit on the R30 of the best quality-holding step (measured by its arm, or computed for L1 alone, spec 4.3) if the A/B loses or stays inconclusive. | Recorded, not silent. |
| D43 | **Not in F6:** see the last section (repairs 2026-11-20; amended the same evening). A 3D knowledge map as a product lens is not in F6. The one exception is D49's time-boxed, DEV-only spike (T249-T250, its lens only in a throwaway worktree; T248 withdrawn), on the owner's "Pode ser A" (page 29, answered). | — |
| D44 | **Decision 32 for F6:** the local bars are TP-G ≤4.0 min (MLX, F3 X3, F4 C2) and the S0 fixture; "close" = within 10 %; the remote last check needs a paid route and F6's remote spend is $0, so a close local miss is red (in any run, an exit run included). Owner told (Q21). | Decision 32's last check is a paid route. |
| D45 | **Superseded:** the F5 record's stance token row (`docs/design/f5-workspace.md:303`) → D6 (F5 D19's colour clause and the `--graph-topic-*` row `:307` stay in force: the owner kept the topic colours, Q4); F5 D26's runner clause → D27; F4 D30's icicle diff in the Inbox → D11; plan decision 14's read-only `claims` → D31 (Q20, signed); the plan's F6 wording → D42. | Agents read F5's record with these exceptions. |

### Manual entry (owner answer of 2026-11-14)

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D46 | **Manual entry is a first-class path** (owner, Q14), built by T236 (W3, Opus high, 2.25 d since "Repetir da anterior", owner 2026-11-15) on T202's panels after the swap T208; it merges before T220 pass 2, which depends on it (if T236 is late, pass 2 goes first and T236 rebases, so no exit date moves). **Direct entry:** Add › "Escrever uma nota", ⌘⇧N (free in the keymap, the application menu and Cmd-K; handled in the renderer as Cmd-Y is; the File menu row is counted and goes to F7, and `rules/frontend.md:40-44` names both keys as keymap keys until then) and a Cmd-K command open the composer on PersonalNote with the focus in the text; "Colar link" opens it on WebArticle with the focus in the link field (Enter fetches only with the metadata lookup on; a YouTube link switches the chip to Video; a note that is one lone link offers "Buscar esta página"); the import address gains an optional `kind` (`W/route.ts`, after T187 in merge order). **One composer:** any import panel without a source id in any destination's stack; an entry focuses it (an empty one takes the entry's kind, one with text keeps it); the kind chip does not rewrite the address; "Mais opções"' manual origin becomes the composer in place; part composers (D47) follow it per container, one composer per draft key. **One screen:** text first; the title follows the first non-empty line until edited; the kind a chip without the kinds that need a parent; saving needs text plus the kind's required fields (DailyNote's date defaults to today, PeriodicalIssue's publication title shows beside the chip); other fields in a collapsed "Detalhes"; no confirmation step: Add's current mode as a footer chip with the same three choices; the duplicate looked up on save (by content or, failing that, by kind and title; the candidate carries no reason, so a repeated first line also meets it, and a match reason is a counted F7 item) and, when found, an inline strip with "Salvar como nova fonte" (`version`) preselected, "Atualizar existente" and "Manter existente (este texto não é salvo)"; `ignore` never sent unasked. **Keyboard:** ⌘↵ from any field saves once and lands on the source (not behind a dialog or during a save); ⌘⇧↵ "Salvar e escrever outra" keeps kind and mode, clears text, title, link and details by a state reset, returns the focus to the text and names the outcome in a polite live region (not offered on a hierarchical kind); ⌘B, ⌘I, ⌘K (⌘⇧K if the palette's menu accelerator wins, settled by T236's e2e spec before merge); list, checklist, numbered and quote continuation; no Tab capture; every programmatic edit through one helper that keeps the native undo; no key during an IME composition. **Repetir da anterior** (owner, 2026-11-15): a quiet action "Repetir da anterior" / "Repeat from previous" copies, from the last source saved from this composer in this session, the series fields T202's registry marks `carry` (authorship, tags, language, context, the publisher or site name; never title, subtitle, description, date, link, identifiers or pages) into empty fields only (D47's catalogue rule; a field the kind lacks skipped); one door per view: on the meta line after the "Detalhes" disclosure (when the line is full it wraps to its own row under the chips, left-aligned with the kind chip; nothing else gives way, the word count stays), hidden there while the sheet or drawer is open, where it sits at the top with the hint "Copia <campos> de “<título>”. O que você já preencheu fica." / "Copies <fields> from “<title>”. What you filled in stays."; absent (not disabled) when there is nothing to repeat, its row collapsing in 120 ms (no motion under reduced motion) *(cal.)*; accessible name "Repetir da anterior: “<título>”" (the visible label first, WCAG 2.5.3); tooltip "Copia <campos> de “<título>”" listing only the fields it would fill; no key, by design (Tab reaches it); focus after it back to the text (meta line) or on the first field still empty (sheet); the polite status row says "Detalhes repetidos de “<título>”: <campos>." / "Details repeated from “<title>”: <fields>." with "Desfazer" / "Undo" (accessible name "Desfazer a repetição dos detalhes" / "Undo the repeated details"; no ⌘Z, which belongs to the focused field), which empties exactly those fields; field names are the registry's labels in lower case (en "creators", not "authors"); the "Detalhes" summary, set-wide (T236; T202 where its hosts show it): empty, the field-name hint in the secondary tone ending in "…" ("autoria, tags…"); once any field holds a value, typed, from the catalogue or repeated, "{n} preenchidos" / "{n} filled" ("1 preenchido" / "1 filled") in the primary tone, no "…" (page 05's frames of a filled sheet with the hint are superseded, no re-render); session memory only, nothing stored or sent; ⌘⇧↵ still clears "Detalhes"; strings and rules of record `.cache/f6/design/import/repeat/notes.md` (its "Repair (round 1)" wins); design `.cache/f6/design/import/repeat/` (mock-11-repeat, frames 11a-11d, pt-BR and en, dark and light, 1440 and 960; drawn 2026-11-15). **Edit:** a source edit keeps T202's layout, the title not live, the chip disabled, ⌘↵ through `editSource`, no ⌘⇧↵, no draft, the leave guard as today (on the page, T241's own); from T241 the same form is mounted in place on the Source page and `import?source=` opens the page with it (D47). **Paste:** `text/html` converted to Markdown (headings, paragraphs, emphasis, links, nested lists, quotes, code, rules, simple tables; images and scripts dropped; parsed inertly by `DOMParser`; Word and Google Docs rules); above 512 KB of HTML *(cal.)* plain text with "Converter formatação"; ⌘⇧V plain; 1 MB of plain text inserted in ≤500 ms *(cal.)*, per-keystroke work memoised. **Preview:** `MarkdownPreview` gains nested lists, task items and pipe tables, so the Source panel and the Note body show the converted structure. **Library:** `turndown` 7.2.4 (MIT), already in the lockfile as `defuddle`'s optional dependency, made a direct exact dependency with its STACK.md row by the orchestrator (O-DEP, before T236 launches on Mon 11-23; E+3 before D48 and E+5 in D48's passes; manifest and lockfile are counted); it ships no types, so T236 writes `R/types/turndown.d.ts` (no `@types` package); no GFM plugin (tables and strikethrough as two rules started from `defuddle`'s MIT rules; `defuddle`'s own conversion is not reused: it is not an `@app/desktop` dependency, its markdown module is not exported, and it extracts a page's main article); if O-DEP's check fails, an in-house converter over `DOMParser` (+0.25 d). **Draft:** text, title, kind, link, details (and parts) as one window-storage draft per profile (`memora.import.draft.v1`, as the Add mode and the layout are kept; the profile's userData holds it), debounced and written on close, restored whatever the entry with "Rascunho recuperado", cleared on save, on a confirmed "Descartar" (`rules/security-privacy.md:68-70`) and on the Privacy reset (`:74-80`); closing the composer keeps the draft without asking, and the leave guard stays for the source edit and the file wizard; from T239 one draft per key (the no-parent composer's, and one per container), none dropped unasked (D47, spec 3.13). **Containers:** chapter by chapter as today, through the kind chip, until D47's cards take over (a part written from its book, the workbench, "Texto do livro inteiro" and the plan). **Bars:** Add to a saved note in ≤3 gestures besides typing, 2 with ⌘⇧N (no duplicate found; a found one adds one ⌘↵); a link in ≤4 besides the paste with the lookup on; the composer designed once in T202's two seeded candidates, its frames scored by two critics on Tue 11-17; T236's captures dark first, pt-BR and en, accepted at two critics ≥4 on the five criteria. | One note costs three screens and about six clicks today, the editor has no keys, rich paste loses its structure, the preview flattens it, and nothing keeps the text. Rejected: growing T202 (it must merge by Tue 11-24 20:00; O-REC would move night for night); wiring Add's entries in F7; a main-side draft file (a counted IPC channel late in W3, and no rule asks for it); a File menu row or a duplicate match reason before O-REC (counted edits that would fall on T208, on O-REC's path); `@types/turndown`; a rich-text editor; capturing Tab. |

### Books and articles by hand, and source editing (owner, 2026-11-14)

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D47 | **The book's page is the workbench, parts are added one at a time, and a source is edited where it is shown** (owner, 2026-11-14, the two sentences above; the binding plan `.cache/f6/design/manual-entry/final-plan.md`: the living-book spine, the smart-capture editing trio with the living book's conflict recovery, A1-A10; spec D47 as repaired on 2026-11-14). **Model:** one part = one source under its container, created when it has text; the container's page lists its parts and grows; editing happens on the page that shows the source; D46's composer stays the one editor; the only data change is the optional `tableOfContents` on the Book, PeriodicalIssue and AcademicPaper descriptors (T238, counted, launched at R' and merged before O-REC, so before T240's chain go on Thu 11-26 (D18; by E+6 until D48), kept out of the catalog run text so no AI request changes; fallback: a local plan with "Plano guardado só neste Mac" and an F7 card). `knowledge.browseLibrary` is kept, not legacy. **Cards:** T237 design mock pages in W0 (scored Tue 11-17) beside T202's candidates (Opus high, 1.0, two critics, on T179's owner page); T238 (Sonnet high, 0.5, W1 #29); T239 the repeated act: route `parent`, the composer prefilled from the book (kind; the number by value, roman included, a lower plan slot first, none for an article; planned title; pages; authors, date and language in "Herdado do livro"; the title from a heading or a short first line, else the number's label; the local language guess), the sibling pre-check, ⌘⇧↵ "Salvar e escrever o próximo", Add's "Continuar" group, Cmd-K, ⌘⌥N, recents `memora.workbench.recent.v1`, drafts `memora.import.draft.v2` keyed `none` or by parent with none dropped unasked, one composer per draft key, the Privacy reset clearing them and the fallback plan key (Opus high, 1.75, W3 #19); T240 the workbench: "Capítulos" with planned rows derived on read, order by number value (articles by first page), "Ordenar" and "Salvar ordem", "Escrever capítulo N" and N¹, a part's neighbours, the stale line split by cause, A2 as a code reading (a roll-up action or an honest line) (Opus high, 1.5, W3 #20); T241 editing in place: the rename in the `h1`, T202's registry form in "Detalhes", D46's editor in "Conteúdo", the run guard from the job bus (no polling), the Source page's leave guard, a re-read after each save, the conflict's recovery field by field, the catalogue change list, the after-save strip with its description and a persistent line, E¹, A5 (`import?source=` opens the page) and A9; new keys under `sourcePage.inPlaceEdit.*`, `sourcePage.edit` kept (Opus high, 2.0 since the repair pass, W3 #21); T242 the plan, "Colar vários capítulos" on T202's structure editor, "Texto do livro inteiro", the container entry "Título, ISBN, DOI ou link" with a kind chip, `publicationTitle` for an "Edição de periódico" and the lookup 900 ms after a typed title or at once for an identifier, A4 as a code trace (Opus high, 1.5, W3 #22); T243 the UX loop, two critics ≥4 (Opus high, 0.75, W3 #23). **Design** (T237's mock pages, accepted 2026-11-15, `.cache/f6/design/manual-entry/mocks/`): keys printed ⌘ first (⌘⇧↵, ⌘⇧N, ⌘⌥N; `aria-keyshortcuts` values unchanged); N¹ has one target on the container's page and its parts' pages, the lowest plan slot without a part, read "Continuar capítulo {number}" when that slot holds a draft; the Source page's leave guard reuses `import.leave` ("Sair sem salvar?", "Continuar aqui", "Descartar e sair") with one new description; the conflict's status line "Escolha como continuar: recarregar ou descartar." (form) or "…: recarregar, copiar ou descartar." (text; T236's import 9c too); "Na versão mais nova: {value}" replaces "Mudou também"; one catalogue record for a recognised ISBN or DOI fills the empty fields on arrival ("Preenchido pelo catálogo", "Desfazer") and ⌘↵ creates (3 gestures; a title search keeps "Usar estes dados", 4); one name per kind ("Edição de periódico" on the chip and the meta line, "Criar edição", "Herdado da edição", one locked chip "Artigo" for an issue's article); one name per field, the registry's ("Tags": `sourcePage.fields.tags` re-pointed by T241; T202 accents `import.metadataFields.publicationTitle`); short fields sized to content (T202's registry width class); the frames' new strings as proposals in spec D47's copy. **Keys:** N¹ and E¹ under F5 §12, listed on their visible controls (no `?` sheet exists in the renderer); ⌘⌥N in the renderer keymap (T236's `rules/frontend.md:40-44` clause names it); no ⌥-Arrow. **Bars** (non-gating e2e specs, not run by the measurement runs, and green in the exit proof's journeys, E6): chapter N ≤3 from Add, ≤2 from the page or ⌘⌥N; a new book ≤3; contents to planned rows ≤3; a title typo 2; J2 unchanged on the in-place form. **Calendar** (re-dated 2026-11-15): no date moves; T237 in window 1 (W0, scored Tue 11-17), T238 launched at R' and merged before O-REC, T239 and T240 in window 2, T241-T243 in window 3, and 0.25 of U1 reads in the reviews line; the cards merge after T236 and T222 (launched ahead of them) and before T232, in any order relative to T220 pass 2, T230 and T233; the chain has about 0 float to the final build (the night of Wed 12-02 aggressive, Thu 12-03 likely, since the 3D map spike, D49; Tue 12-01 and Wed 12-02 from the refresh of 2026-11-20; Tue 12-01 at the 95 % stop under the H order; spec 6.2's day rows; the merged calendar's "about 1 day" corrected in the repair pass of 2026-11-15); fallback (re-ordered 2026-11-15): no D47 card is in rows 1-12 of the slide order (Budget); only after them, and only with the owner, T242's "Texto do livro inteiro" cut, then T243's second fix round, then T242 to F7; T239-T241 never slide; T232 never waits (a card still unmerged at its chain go goes to the owner with the options). **Known limits told to the owner:** a chapter does not move to another book; no cover upload or removal; order by number, not by drag; a citation into an earlier text is not re-anchored; the summary roll-up depends on A2. T241 deletes T202's edit panel host and `import-edit`, updating any journey that reads them (no pinned harness since D48). *Refresh 2026-11-20:* the part read is T247's `library.parts` (`knowledge.browseLibrary` deleted by F5's T158; risk 26 happened); T240's tests add a chapter months later to an existing book. | Only the living book treats a book as a thing that grows; the in-place trio is the app's own pattern; both judges chose them apart. Rejected: the live outline as the chapter model; a split preview apart from the structure editor; a plan kept only on this Mac as the design; cutting N and E; a second edit surface after T241. |

### SOAK24B repairs carried into F6 (F5's record is closed; rows in merge order)

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D51 | **The MLX helper assembles the answer text from the sampled tokens (T245)** *(SOAK24B repair R6, built 2026-11-16 as `44c9ede1`; carried into F6 as T245, 2026-11-20)*. `Generator.respond` takes the token ids from MLX Swift LM's raw token loop (`generateTokenTask`: the same chat input, KV cache, token iterator, grammar mask, sampler and stop tokens, so the sampled tokens do not change) and builds the text itself (`MemoraGrammar`'s `TextAssembly`: the newline segmentation of `NaiveStreamingDetokenizer`, each delta counted in Unicode scalars, a piece held back while it ends in U+FFFD). No tool-call or stop-string processing except the model configuration's own stop strings (cut at the earliest match, the token loop cancelled; none for a model loaded from a directory unless its `generation_config.json` lists `stop_strings` or `stop`, and none of the installed Qwen models does); the stop token writes no text; `outputTokens` stays the answer re-encoded. With thinking off, `stripThinkingOutput` and the stream (`mlxAnswerStream`) follow one rule: the answer is the whole output unless it starts with `<think>` (the text after the first `</think>`) or with a stray `</think>` (dropped by both paths), so a `</think>` inside a JSON string stays; with thinking on, the text after the first `</think>`, as before. This qualifies F4 D24's "without a schema the output is byte-identical": F4-era local answers with a `<` that ended a decoded piece (the text before it was dropped: a space, or the quote of `"<`), a Qwen3.5 tool-call block (swallowed) or a decomposed accent (the combining mark was dropped) differ from new ones, and persisted F4-era local text may carry those lost characters. Two more differences: a length stop inside a multi-byte character now ends the answer with U+FFFD, as decode gives it (the old path dropped those bytes); and with thinking off, reasoning written without an opening `<think>` (`Thinking Process: … </think> answer`) is no longer cut from the stored answer (the stream already showed it). No prompt, contract, version or cassette key moves. **Build:** D25's route (b) while the Metal Toolchain is uninstalled (`swift build -c release --build-system native --disable-automatic-resolution`, the 2026-10-13 `mlx.metallib` `b17a6b40…eae14` cloned beside the executable, valid while MLX Swift stays at 0.31.6). The binary keeps its build folder's source paths, so a build in another folder has another sha256, and the ranker's decide validation names that sha256. After R6M (the main checkout's rebuild) every base's ranker is re-validated at its next start that is neither a golden nor a cassette run (`local-model-service.ts` `revalidateRankers`: the smoke and the 64 parity pairs; within 0.125 log-odds the calibration is kept); decide callers wait as `waiting_for_decider` meanwhile, and a golden or cassette run on a base validated on another build skips matching the same way. The validated build is part of the decider cache key (`relation-decider-cache-key-v2`), so the new sha256 re-keys the cache: no stored direction score is reused under the new key, and the MATCH backlog posts one Inbox offer (`decider_changed`) counting the notes matched before; no note matched before is matched again unless the person accepts it (F4 D9, D16; a MATCH job that runs anyway scores its pairs afresh). Shipped only if G2b and the parity pass (`.cache/f6/t245-runbook.md`); otherwise the helper stays `20153469` and T245 goes to F7 "not shipped". | The upstream text handler always runs the tool-call processor (format `.xmlFunction` for `qwen3_5`), which loses the text before a `<` that ends a piece; SOAK24B's one graph repair and its failed job are its trace (G2a, 2026-11-16: the old helper broke the failed batch 3 of 3 at the quote dropped before `<`; G0 records the mechanism, `.cache/f5/repairs/g0.md`). Rejected: stop strings to hide it (off for directory loads, `Downloader.swift:110`); a patched upstream (the stack is pinned, decision 26); teaching `scripts/build-mlx-helper.mjs` the native fallback (an owner-visible packaging change, not asked). |
| D53 | **The ingestion A/B's registration corrected before A1: nine rulings** (orchestrator, 2026-11-21, before A1, after T182's review `.cache/f6/reviews/t182-review.md`; the registration may be corrected before the first measurement run, with a recorded reason). **R1** the validity rule "a live call of `atomic_note_generation`, `atomic_note_repair` or an embedding voids the arm" means a NOTE-LAYER embedding: live rows whose operation is `note_creation_embedding`, `note_embedding` or `note_matching_embedding` (the three operations that embed a note's text, `knowledge-service.ts`, `ai-task-parameters.ts`) or one of the two note operations void the arm; every other live embedding (entity and relation-type identity, `entity-identity-resolution.ts`, `relation-type-resolution.ts`; topic labels) is expected, counted per operation in the arm report, and the notes digest guard protects the note layer (the list lives in `scripts/bench/ingestion-ab-registration.ts`). **R2** the "0 failed graph stages" and "0 remote deadline failures without a provider incident" guards read the lever arm's own counts for a fail; a count above 0 in A1 or in a control makes that comparison inconclusive (reserves) with a reason naming the arm. **R3** the panel: a summary present in one arm of a pair and missing in the other, in either direction, makes the panel inconclusive and is listed; otherwise the registered rule. **R4** a transient failure the record's retry answers is not a provider incident in any arm; `recordRetries` is printed in each arm report and as a column of the final table; a lever whose recovered retries on `graph_source_chunks` exceed its control's is flagged (information, no gate). **R5** A1's replayable rule stays (any failed row voids) and the arm report lists failed rows by task and lane beside the void reason; the failed local reranking rows of recent golden replays come from a stale ranker validation, which the base's re-validation removes before A1. **R6** (answers N5) R30 counts calls on remote generative lanes; rows on a local lane (local reranking, embeddings) are not in R30, as in X7 and in today's figure of about 27; "counted in R30 like any call" applies to a decide or `relation_typing` call when it ran on the remote lane; the arm report keeps listing the local rows per task. **R7** (answers N9) `mixedRows` is printed by O1 and by every arm report; O1's reading must show 0 on the reference run, otherwise the orchestrator decides the attribution before A1. **R8** a row on the paid Decisions route (an export row on provider `openai-decisions`, a summary or a cassette that counts Decisions tokens) is a HARD STOP of the whole A/B, never a rerun: the arm report files `<run>/paid-route.json` (arm, attempt, rows, tokens; no key), every arm of the run refuses with exit code 6 while that file exists or any filed attempt shows the spend, no flag clears it, and the orchestrator moves the file aside by hand only after looking at how the route was switched on. **R9** (O1's reading, 2026-11-21: `mixedRows` 44 of 1,774 calls on the reference run, so R7's condition applies) a row that names chapters together with a single-document root stays attributed to the chapters only, as `scripts/golden/r30.ts` counts today: the registered figures (the 14.5 and 15 bars, X7N, the no-lever R30 of 41.04 that O1 read on GOLDN2) were all produced by that rule, every arm is counted by it alike, and it errs against the lever (the chapters carry the whole call). `mixedRows` stays printed per arm, and the orchestrator compares it between a lever arm and its control when reading the report (information, no gate). | Read literally, R1 voids A2, B1, B2, A3 and L2a by construction and leaves E2 re-based for a reason that has nothing to do with the note layer; R2 and R3 stop a fault of the reference or the control (or one-sided panel gaps) from deciding the lever's verdict; R4 and R5 make what the registration already allowed visible. |

## Readings and corrections of the plan

| # | The plan says | The code or record shows | Decision |
| --- | --- | --- | --- |
| 1 | "Atlas only if F5's spike shows contiguous branches" | F5's UMAP spike is a no-go on D21's frozen rule (`docs/spikes/atlas-f5.md:7-12`) | D12 |
| 2 | "branch mind map" | No definition; Árvore, the navigator and Grafo already cover sizes, outline, relations | D10 |
| 3 | Local neighbourhood lens, depth 1-2 | The ego graph culls labels and uses runtime opacity; depth 2 cannot keep names readable | D7 |
| 4 | Lens data | The neighbourhood has no confidence or place; change-sets have no flows; the evidence card lacks writer and direction | D7, D11, spec 3.3 |
| 5 | Colour by topic and stance | Topic and stance share one hue space; F5 stance tokens collapse under deuteranopia | D6 |
| 6 | ≤15 calls per reference chapter | X7N ≥19.1 with zero extraction calls; F3 D2 defines the chapter as 30 chunks | D14 |
| 7 | Note quality within 5 % | The levers do not touch notes; noise between two live runs exceeds a lever | D16 |
| 8 | Restart on any change under `main` or `packages/` | Preload, shared, native, build inputs and the lockfile run measured code; copy and tests do not; tree ids move on copy | D24 |
| 9 | KPI runner exists in part | `scripts/kpi/kpi.ts` reports, never fails; `wiki()` and `automation()` read dropped tables | D25, D26 |
| 10 | Profile list (golden-small, ENV-C, soak-style, ENV-G) | golden-small = ENV-G; ENV-F missing | D23 |
| 11 | Scratch-path guards | Three runners accept only `.cache/profiles`; PostgreSQL starts only under the running checkout's scratch | D25, D27 |
| 12 | Label export "from the D29 stores and `relation_decisions`" | 0063 moved verdicts to `relation_events` and the `change_sets` view | D28 |
| 13 | "Remove remaining legacy code" | F5 removals pending; an orphan cluster; three features only in old screens; ImportView live | D20, D29, D30, D33 |
| 14 | Raw palette ≤200 from 1,854 | 1,491 today on the old regex; the regex misses about 2,416 classes of other families | D19 |
| 15 | Legacy tables dropped; `claims` read-only (decision 14) | `claim_id` references `claims`; the AGE graph is created at runtime; `claims` has a live reader | D31 |
| 16 | Rule budget | 802 of 900 lines; the removed screens left no rule text to cut | D40 |
| 17 | Super-node threshold "below 0.6" | The code switches at camera ratio ≥2.2 (≥1.6 above 150 notes, never under 12) | D8 |

## Owner questions

All nineteen were answered on 2026-11-14: Q14, Q3 and Q12 in the afternoon, the other sixteen in the evening (the
2026-11-14 blocks of "Owner answers that bind"); the default was taken everywhere except Q4 and Q13, and the four
signature items are signed. Ordered by when the answer was needed; the "Answer by" column keeps the E+n of the
calendar of 2026-11-14 (E = Fri 11-27) as the record and was not re-dated on 2026-11-15. The one-page pt-BR
version is `.cache/f6/owner-questions.md`. Every message, page or note to the owner (this page, T179's mockup page,
each "owner told" item, a held step, the exit notice) is in Brazilian Portuguese; the records stay in English.

| # | Question | Default | Answer by |
| --- | --- | --- | --- |
| Q14 | Keep manual entry and container sources in the rebuilt import | answered 2026-11-14: keep, and make manual entry highly productive (D46, T236) | E+0 (answered 11-14) |
| Q3 | Re-point the relation colours app-wide for colour-vision safety | answered 2026-11-14: yes, if beautiful and coherent, mainly in dark (D6's critics condition; else F5's values and the owner chooses) | E+1 (answered 11-14) |
| Q12 | Seven nights: Mac on AC, lid open, macOS updates deferred, travel told; a window from 00:30 local of about 7-8 h, ending by 09:30 at the latest | answered 2026-11-14: as stated, 00:30-09:30 confirmed (D3); **update 2026-11-15:** the nights are replaced by exit runs (D48); the conditions hold for the informational runs' nights and the exit runs (since the re-date of 2026-11-15, from the exit proof's end, about Tue 12-01 23:30 to Wed 12-02 01:30); no evening mode. *Superseded 2026-11-16/17 (CAL-29):* the night window is 20:00 → 08:30 (owner 2026-11-16, `mac-night-only`), the lid stays closed with Amphetamine on (owner 2026-11-17); exit runs one per night window after the exit proof (final build Tue 12-01 or Wed 12-02 night [I], gate X Fri 12-04 or Sat 12-05, bound Thu 12-10) | E+1 (answered 11-14) |
| Q2 | Keep the old dashboard's per-call detail, in Diagnostics | answered 2026-11-14: yes (the default; D30) | E+2 (answered 11-14) |
| Q1 | Measure "reference chapter" as R30, X7N beside it (signature) | signed 2026-11-14: R30 (D14) | E+4 (answered 11-14) |
| Q1b | "Note quality" = knowledge quality with notes held fixed (signature) | signed 2026-11-14: yes (D16) | E+4 (answered 11-14) |
| Q5 | Ramo as the Map's third lens | answered 2026-11-14: yes (the default; D10) | E+4 (answered 11-14) |
| Q18 | Nightly scheduler: a detached loop, not a LaunchAgent | answered 2026-11-14: the detached loop (the default; D25); **update 2026-11-15:** each run is a detached process, and F7's nightly runner one detached process with no scheduler (D48) | E+4 (answered 11-14) |
| Q20 | Drop the `claims` tables (only databases without owner data are migrated in F6; the owner's DEV profile only when he later opens it in a new build and confirms the upgrade, after a verified backup; F4 Q9's `dev-database-pre-f4` cold copy keeps its rows) | signed 2026-11-14: drop (D31) | E+5 (answered 11-14) |
| Q1c | Re-base E2 automatically if the A/B loses or stays inconclusive; exit not held (signature) | signed 2026-11-14: yes (D16) | E+6 (answered 11-14) |
| Q11 | Re-confirm F4 Q5: the F6 first-run record downloads the two models (1,842,171,959 B) | answered 2026-11-14: yes (the default; D36) | E+6 (answered 11-14) |
| Q4 | Stop colouring topics on the graph; name them | answered 2026-11-14: **no, for now** ("Por enquanto colorir ainda"): topics stay coloured on Grafo's branch scope, kept apart from the relation hues by mark; coexistence acceptance at two critics ≥4, dark first (D6, D8) | E+9 (answered 11-14) |
| Q7 | Chart headlines from templates, no AI | answered 2026-11-14: yes (the default) | E+9 (answered 11-14) |
| Q6 | Run the Atlas prototype as a record-only gate; a lens only after F7 | answered 2026-11-14: yes (the default; D12) | E+9 (answered 11-14) |
| Q15 | Defer the needsData items of D39 to F7 triage | answered 2026-11-14: defer (the default; D39) | E+12 (answered 11-14) |
| Q10 | Optional 72 h final Hybrid soak (tokens approved 11-11, about 1.4M Codex; the question is the 3.5 days) | answered 2026-11-14: not run ("Por enquanto não"; D37); **updated 2026-11-15:** if it ever runs, it runs after the two exit runs, not after the seventh night (D48) | E+14 (answered 11-14) |
| Q13 | Keep about 90 worktrees and 176 branches until F7 closes | answered 2026-11-14: **no, clean them** ("Pode limpar"; D41, O-HK) | any time (answered 11-14) |
| Q16 | Inbox count (F5 Q38): keep linear, measured on ENV-C in every run | answered 2026-11-14: keep (the default; D39); **updated 2026-11-15:** measured in each F6 measurement run (there are no consecutive nights) and every night in F7 (D48) | any time (answered 11-14) |
| Q19 | OQ1's sample library not in F6 | answered 2026-11-14: not in F6 (the default; D43) | any time (answered 11-14) |

Question 20 of the page (asked 2026-11-15: window 2's launch stop at 85, 90, 95 or 98 %, as facts with no
recommendation; no Q number here, since Q20 is the `claims` question) was answered the same day at 12:50 -03: 95 %
(Budget; the owner's words in "Owner answers that bind"); on 2026-11-17 he raised it to 98 %, and on 2026-11-20 he
said one extra weekly reset is available.

**Open since the refresh pass of 2026-11-20** (pages 21-30 of `.cache/f6/owner-questions.md`, spec section 11; 29 was added by its repairs and answered the same evening, and 30 was added by the 3D map spike), each
with the default F6 proceeds on: 21 a T246 decision that changes what he sees during an import (default: as today);
22 the Metal Toolchain download vs the native helper build (default: route (b); if it fails, T245 to F7, helper
`20153469`); 23 whether "Pode apagá-los" covered Qwen3.5-9B (default: the profile copies stay, read only); 24
per-topic daily counts (default: no); 25 a Codex sign-in before Wed 11-25 (default: asked Tue 11-24; else the
journeys record waits for the renewal); 26 a helper or answer-shape change for T244 (default: local-only per-pair,
else "not shipped" to F7); 27 became information in the repairs (his words of 2026-11-20 16:50 say "near 98 %"; the
90 % notice is told as information); 28 one go for all planned nights (default: asked each evening; no answer, nothing
runs); 29 a 3D knowledge map in F6, **answered 2026-11-20 about 19:25: "Pode ser A"** (a time-boxed spike, D49; D12 and D43
name it as the one exception); 30 (new) whether the Cidade runs as the spike's stage 2, **answered 2026-11-20: yes** ("30 e 32 - OK"; only if the
Atlas meets (a) and (b) at M1); 31 (the spike's check repairs) T228 only if the spike's Atlas misses M1, **answered
2026-11-20: no to the default; he keeps both** (T228 unconditional; T249 the 3D variant for visualization; a later choice
of one is his); 32 (the same) on a GO, the lasting layout's storage decided in the F7-or-later card, **answered
2026-11-20: yes** ("30 e 32 - OK"). Page 22 is asked only
if route (b) fails (R6's HB was built by it); page 25's renewal is a live start of `env-g-m2b` and an entry sync, and
the owner's DEV copy goes stale until he signs in again. **Delta 2026-11-20 night (F5 closed four days early):** 22
and 26 fall due this weekend (T245's G2b and T244's step 1 can run from Sat 11-21), 23 by T244's gate (Sun 11-22 at
the earliest [I]) and 24's yes fits only by Mon 11-23 morning; 25 is neither moot nor more urgent (O-REC keeps the
night of Wed 11-25 and the token its Thu 11-26 10:55 end; the weekend's steps need no Codex record); 21 and 28 are
unchanged. Every default holds.

Told, not asked: Q8 counted paths (D24); Q8b "consecutive" = two green exit runs on the final commit, an inconclusive run neutral (D48); Q9 ENV-F; Q5b depth 1 and the alluvial;
Q17 sigma 4 after F7; Q21 a close local miss is red; TP-G at 4.0 min; the "Kept, not legacy" list.

## Gates

| Gate | When | Passes if | If it fails |
| --- | --- | --- | --- |
| **V0. Design record** | at T179's merge (W0, from R': the night of Fri 11-20 or Sat 11-21) | D-V1..D-V12, the choices and rounds 2-4 recorded; mockups rendered dark and light, published privately; the two critics score the round-4 PNGs (dark first) ≥4 and check `.cache/f6/design/final/round4-notes.md` §5. **Mockup input met 2026-11-14:** in round 4 both critics score Grafo, Árvore, Ramo and the Inbox diff ≥4 on every criterion in dark and light; the Atlas is a gated preview, not built as a lens in F6, and does not block. At T179 the orchestrator confirms the moved record and PNGs are round 4's, and renders the moved `mock-*.html` (07:22, newer than the 07:17 PNGs) to confirm they match the PNGs, else the changed-mock rule applies. V0 does not replace V1: every built surface needs two critics ≥4 again | Fix the record; a changed mock or a score under 4 goes back to the design lead once (≤1 d) before T212, T213 or T216 starts |
| **U1/V1. Per card** | Before each UI merge | Four states × both themes × pt-BR/en × 960/1440; for charts the A-bars and two critics ≥4 on dark 1440 and dark 960; where the relation colours are drawn (T212, T214, T216, T218) the critics also read light for "beautiful" and "colour and composition" (Q3); on T214 they also judge D6's coexistence acceptance (topic and relation colours on one canvas, dark first; Q4); T236 two critics ≥4 on its captures (D46); T239-T242 judged by T243's two critics ≥4 (D47); a read made before Q3's passing round landed is repeated | Two fix rounds, then one new candidate (0.5 d) and one implementation round (≤1 d); then merge on A1-A9 with T233 owning the gap (D1), except a miss the critics attribute to the relation hues, which re-opens T197's palette rounds within the same three (D6) |
| **U2/V2. Live** | After merge, in the night window on working days or by day on weekends; V2 at T233 | The same surfaces live on a scratch profile; V2 with D6's coexistence acceptance on Grafo's branch scope (Q4); a surface with no live capture path is read as F5's interactions group read T124, T144, T146 and T150: the journeys' live captures that reach it plus offline captures with `--locale pt-BR` (then en), four states, both themes, 960 and 1440, named in each UI card's capture line and recorded as an exception at gate X (delta 2026-11-20) | Fix in the card or T233 |
| **AB. Ingestion** | O-AB the night of Mon 11-23 (reserves the night of Tue 11-24); settled by Wed 11-25 noon | The A/B verdict green | Ladder; then the automatic resolution (D16) |
| **M. Migration 0068** | the night of Tue 11-24 (on T210's branch, before T210 merges) | On clones of ENV-G, ENV-F, ENV-C, soak-style: migrate, `db:f6-drop:verify` exit 0, kept counts equal, timed | Fix readers or order; no CASCADE |
| **R. Removal** | After T210 | Scope test post-removal and reachability green; `tsc -b`; `typecheck:scripts`; build; O-L8a and O-L8b green | The failing card reopens |
| **I. Informational runs** (not a gate, D48) | I-01 the night of Fri 11-27 (start about 00:30 Sat 11-28), I-02 and I-03 the nights of Sat 11-28 and Sun 11-29 | Information only: each verdict by `exit-runs.md` 3, each defect to its card with a test and merged before the final build, the calibrated values written after I-01. Before I-01: `docs/kpi-f6.md` registered (bars and gating flags fixed from then on), the re-records with 0 misses, O-L8a/b green, T191, T194a, T194b and T195 merged, provisioning and the two real-run controls done | Nothing waits on a green informational run; a red one's defect goes to its card and holds the final build until merged |
| **Map3D** (the 3D map spike; not a gate, D49) | M1 by Sat 11-28 18:00; stage 1 by Tue 12-01 12:00 [I]; stage 2 by the final build's last-merge cut | The frozen rule of `.cache/f6/map3d/spike-criteria.md`: GO, NO-GO FOR 2.5D (FLAT ATLAS FEASIBLE) or NO-GO, with the milestone reached (stage 2 GO, NO-GO or NOT RUN) | Recorded; a miss at M1 stops stage 1; T228 is unaffected; nothing else waits on it; no exit item reads it |
| **X. Exit** | aggressive Sat 12-05, likely Sun 12-06, by day [I]; no later than Fri 12-11 [I] (delta 2026-11-20 night; Sun 12-13 with E' Wed 11-25 and Sat 12-12 with E' by Tue 11-24 before it; Fri 12-04 / Sat 12-05 / Sat 12-12 / Thu 12-10 before the 3D map spike, D49) | E1-E9 (E1: two green exit runs on the final commit with no red between them, read by `run.ts gate-x` and the checklist of `exit-runs.md` 6: each exit run folder has its line, one provisioning record for the two greens, no red of any kind on the commit, the registered part of `plan.json` (gating step ids and flags, profiles, KPI ids, bars, fatal jobs, `hardEndOverrunFactor`) equal to I-01's commit's, a step's command, argv, environment and timeout free to change with a `docs/kpi-f6.md` row, each red informational run's fix merged before, the exit proof on the final commit, nothing but T234's docs after it, and T232's if T232 landed in the exit tail with `npm run check` green on its commit, `exit-runs.md` 6); every F6 box ticked with evidence; Q3's condition (D6) | F6 slips |

## Measurement

### Datasets and profiles

| Name | What | Used by |
| --- | --- | --- |
| golden-small = ENV-G | 10 roots, 197 chunks, 30 sources, 160 pinned notes (`docs/f2-decisions.md:128`) | A/B; TP-G in every run; label writer |
| X7-REF | 5 roots inside golden-small; X7N = calls × 30/66 | reported beside R30 |
| Transinformação | one 32-chunk document in golden-small | R30 check |
| ENV-F | matching fixture, 60 roots, 138 pinned notes (`docs/f2-decisions.md:129`) | S0 in every run; label writer |
| ENV-C | corpus, 17,735 notes (18,632 vectors in the F5 spike) | reachability; reported shape; benches; Q38; Atlas gate; label writer |
| Seeded weekly replay | F2's gate C command (`topics:replay -- weekly --engine real --audit --dataset corpus-notitle --seeds evaluation --role evaluation --arrival chronological`), 18,632 Wikipedia pseudo-notes, six seeds, about 3 min | churn at the median seed (`aggregateWeekly`); gating shape and Unsorted (median of the six end trees) |
| Soak-style | 2 h compressed Local day, two fake remotes, seeded faults | undo drill, E1, stuck, quarantine |
| FR2 | built empty in each run | first run |
| BASE-J | a per-run APFS clone of O-REC's journeys record run's stub base, provisioned once (refresh 2026-11-20) | journeys J1, J2, J5, J-idle |
| Decision-21 panel | 460 labels (375 note, 85 source), `scripts/fixtures/f3-relation-labels.json` | dry-run recalibration |

### Exit bars E1-E9

| # | Bar | Method and data | Pass |
| --- | --- | --- | --- |
| E1 | Two consecutive green measurement runs on the final build, scratch profiles (owner, 2026-11-15, D48) | D25-D26; the run log (`exit-runs.md` 3, 4, 6) | two green exit runs on the final commit with no red between them (`exitPassed`), read at gate X with each verdict recomputed from its record and both runs having built the final commit; a red exit run ends that attempt (a fix with its test, a new final build, the exit proof, two new runs); an inconclusive one neither counts nor breaks |
| E2 | ≤15 generative calls per reference chapter *(cal.)* | R30 fit on golden-small (B1 or the ladder step) | R30 ≤15.0 with E3 holding; else "not met at 15, re-based" by D16 (measured, or computed for L1 alone) |
| E3 | Note quality within 5 % (knowledge quality, notes fixed) | recall vs the control floor; precision and count guards; panel; guards | all hold |
| E4 | Lenses with their design | V1 per card, V2 at T233 | A-bars A1-A12 met; critics ≥4 (a card merged after a failed escalation meets E4 only through T233's V2, D1) |
| E5 | Legacy removed | scope test post-removal; reachability; `db:f6-drop:verify` | all green |
| E6 | Full check and e2e on post-removal and final builds; first run | D35, D36 | every command exit 0; journeys twice; each replay ≤10:00 |
| E7 | Raw palette ≤200; AA both themes; pt-BR accents | ratchet; contrast; screens `--contrast`; accent tests | `rawPaletteClasses` ≤200 (expected 0); `rawColourClassesAll` 0 outside the allowlist; `arbitraryFontSizes` 0; `windowDialogs` 0; accent tests green in all namespaces; 0 contrast failures |
| E8 | Label export and dry run | read-back spec; recal report | green twice and written (reported) |
| E9 | Typed config; trial guide | T190's enumeration test; guide proof | every listed constant read from config; empty pt-BR first run |

### Run KPIs (gating unless marked)

| KPI | Bar | Profile |
| --- | --- | --- |
| First run, each of two replays | ≤10:00 | FR2 |
| Reachability | 100 % | every profile with a tree |
| Unsorted (from 50 items); shape (F2 bars) | ≤2 %; `docs/plan.md:1028-1029` (F2's bars, `docs/kpi-f2.md:178`) | the seeded replay's end tree (others reported) |
| Weekly churn | ≤3 % at the median seed | the seeded replay |
| Exact-undo drill | pass (rate reported) | soak-style |
| Matching fixture | 27/28 held-out, 0/35 forbidden | ENV-F |
| 200 notes related (TP-G, MLX) | ≤4.0 min | ENV-G |
| Tasks blocked by another | 0 (exposure reported) | soak-style |
| Import to notes and path | ≤2 gestures | BASE-J (J1, J2) |
| J5 decisions; J-idle uncaused invocations | pass; 0 | BASE-J |
| Raw palette; pollers (`rendererSetIntervals` + `rendererPollLoops`, by value) | ≤200 (T220 pass 1 merged after T208 and before I-01, the night of Fri 11-27; 134 left once T208 merges, refresh 2026-11-20; its real deadline the final build); 0 | the tree |
| Misses (remote and local); live remote tokens; real remote rows; dollars (the tally, `exit-runs.md` 3.1) | 0; 0; 0; $0, and measured | every started step, gating or reported (collector T194b) |
| Stuck jobs; quarantine | 0; ≤1 % | soak-style end |
| Gating units (exit code, state, fatal jobs, KPIs measured) | pass (`exit-runs.md` 3.2) | every gating step |
| Reported only | undo rate, rename drift, Ask/locate/Cmd-K p95, Q38 cost, frozen-ENV-C shape | per step |

Informational runs never pass or fail F6 (D48): I-01, the rehearsal, the night of Fri 11-27 (start about 00:30 Sat
11-28) on the provisioned runner worktree with the F6 cassettes and the delegated lock, and I-02 and I-03 the nights of
Sat 11-28 and Sun 11-29, each on the newest `refactoring` commit (re-dated 2026-11-20). They set the calibrated values
(`exit-runs.md` 5.1) and find defects early. The exit runs X-01 and X-02 run one per night on the final commit after the
exit proof (back to back only on a night before a weekend day).

### A/B registration (E2, E3)

| Item | Registered |
| --- | --- |
| Subject | golden-small on a fresh scratch clone of `env-g`, migrated; golden runner flags as the spec; one build commit holding T183 (and T184) |
| Before A1 | O1 ($0, at T182's merge, `npm run ab:ingestion -- --o1`): the R30 forecast and the floor pre-estimate on two replayed databases (a cassette-only figure reported, never used); T178 writes the floor threshold, validity rule, amortization, per-arm caps and panel prompt |
| Arms | A1 live → CA1 (valid only if `replayable`); A2, B1 on stripped copies in record mode (B1 `MEMORA_GRAPH_WINDOW=10500`); typing and ranker calls may run live; a live notes or embedding call, a token-cap stop (per-arm `MEMORA_GOLDEN_MAX_TOKENS`) or an incident voids an arm; R30 from `ai_task_runs` joined to `monitoring_operations`; B2/A3 Tue 11-24 morning, L2a Wed 11-25 morning |
| Pass | R30(B1), or the B1/B2 mean after the reserves, ≤15; recall, panel and guards hold; "no lever" = A2's R30 (the A2/A3 mean after the reserves), or A1's when no A2 or A3 arm is valid |
| Inconclusive | floor, recall-margin or paired panel rule (m > 0.05 ≥ m − hw) → B2/A3 once → automatic resolution; A1 void twice → "no valid control" at the no-lever R30 |
| Fail | ladder L2a (inconclusive counts as losing) → L1 alone if a panel passed → none; B1 failing only on R30 skips L2a; automatic resolution if above 15 |
| Spend | 1.4-1.8M Codex expected, 2.5-3.4M with contingencies; per-arm caps and a 3.5M safety stop, raised by the orchestrator |

### Visual acceptance bars (gate V1)

A1 names ≥7:1, coloured words ≥4.5:1, marks ≥3:1 (the dial's 13-40 leaders ≥2:1 on every band, D21, A12; the
Árvore's dashed direct-notes outline has no exception, D9); A2 zero
overlaps; A3 kind and band (and the alluvial's moved vs stay ribbons) read in greyscale and deutan/protan by three
blind Opus 5.5 judges; A4 a list twin; A5 one tab stop, focus ring ≥3:1; A6 no transition under reduced motion; A7
byte-identical renders; A8 first paint ≤100 ms *(cal.)*; A9 true template headlines in 5 locales; A10 two critics ≥4;
A11 composition per design §4.2 (layout-output test plus
capture); A12 the card's design §5.x Acceptance list, item by item.

## Slot plan

| Window | DEV-app | Local model | Load |
| --- | --- | --- | --- |
| Sun 11-15 → Fri 11-20 13:00 | F5's per `.cache/f5/calendar-1116.md` (E1 to Mon 02:33; F4's T69 arm 6 cancelled by the owner on 2026-11-15) | F5's | F6's text and design agents only; W0's frames rendered headless |
| Fri 11-20 13:00 → Mon 11-23 11:30 (holiday window) | F5's exit chain and gate U2's seventh and eighth readings (done by Fri 21:39; E' 22:01); then W0's and W1's captures (offline screens with `--locale pt-BR`; never beside a journeys run); O-TAG (sidecars, no slot) | F5's exit chain; T245's G2b, parity and R6M; T244's gate if ready [I] | ≤6 agents (F5's timed items ended Fri 21:39) |
| Mon 11-23 night | T208's J1 and J2; O-AB (after its base's re-validation) | O-AB | ≤2 other agents |
| Tue 11-24 night | gate M on T210's branch (DB only); B2/A3 and L2a if called | B2/A3, L2a; T244's gate if not run before [I] | gate M timed with ≤2 others |
| Wed 11-25 night | O-L8a's static half; then O-REC and its replays, alone (Thu about 00:00 → 07:00) | O-REC | no other step or sidecar during O-REC; ≤2 agents, none running a command |
| Thu 11-26 night | screens `--check --contrast`; O-L8b | O-L8b | load-sensitive |
| Fri 11-27 night | provisioning (with the ranker re-validation) and the two real-run controls, then I-01 | the controls' replay; the runner | quiet time from 15 minutes before I-01's start |
| Informational runs: I-01 the night of Fri 11-27 (about 00:30 Sat), I-02 the night of Sat 11-28 (about 00:30 Sun), I-03 the night of Sun 11-29 (by 23:30, ended by 08:30 Mon) | runner | runner | `exit-runs.md` 5.3's quiet time |
| Sat 11-28 → Wed 12-02 (weekend days by day; the Mon, Tue and, on the likely path, Wed nights; one night more for the 3D map spike, D49) | the walks; screens; T224, T225 journeys; the specs of T236 and T239-T242; post-merge journeys checks; U2 captures; T231's proof; the 3D map spike's app blocks in T249's worktree (the Sat 11-28 night to 00:15 or the Sun 11-29 night to 23:15, the fix round's re-capture the next night slot; T250's the Mon 11-30 or Tue 12-01 night; its M1 block, DB and CPU only, the Thu 11-26 night after O-L8b or the Tue 11-24 night after gate M), each on the owner's go | — | ≤6 agents; never in a quiet time |
| Exit proof (the final build's night: Wed 12-02 aggressive, Thu 12-03 likely, from about 21:00; Tue 12-01 / Wed 12-02 before the 3D map spike) | exit proof | first-run replays | ≤2 other agents |
| Exit runs (X-01 the next night, X-02 the night after; back to back only before a weekend day) | runner | runner | quiet time; T234's text work only |
| Gate X (Sat 12-05 aggressive, Sun 12-06 likely, by day; Fri 12-04 / Sat 12-05 before the 3D map spike) | — (reads the run log and records) | — | ≤6 agents |

I-01 is not on the night of Wed 11-25 as the merged calendar had it: provisioning follows O-L8b (D25) and gate I needs
O-L8a and O-L8b green, and O-L8b (about 4-8 h [I]) neither runs inside O-REC nor fits between O-REC's end (about 20:00)
and 00:15 (spec 6.3, checked 2026-11-15). If L2a held Wednesday morning, O-L8a's static half runs first on Thursday from
07:45, and provisioning with the controls ends about 21:00-22:00 [I], still before 00:15; a Thursday that cannot end
them by 00:15 moves I-01 one night (I-02 and I-03 follow). Since the H order and the 95 % stop this Thursday holds
only in case B; in case A1 provisioning, the controls and I-01 fall on Sun 11-29 and its night, after T194b merges.
*Amended 2026-11-20:* with weekday measurement only at night, O-REC holds the night of Wed 11-25 and O-L8b the night
of Thu 11-26; with T194b no longer waiting for the Fri 11-27 reset, provisioning and I-01 take the night of Fri 11-27
and I-02 and I-03 the two weekend nights; the case A1/case B split is retired.

## Budget

### Claude (shared weekly quota, resetting Fridays 16:00 UTC, 13:00 local; about 1.4 points per agent-day)

Recomputed 2026-11-15 for the adopted calendar (spec 6.2 and 9), card by card, from the weekly reading of Sun 11-15
04:45 (33 %; the week resets Fri 11-20 13:00), with D48's sizes (T178 1.25, T194a 1.5, T194b 2.5; reviews 8.75) and, the
same day, T236's 2.25 d and the H-first order at the owner's 95 % stop: cards 104.0, 112.75 agent-days, 157.85 points
(US$6,156-7,261). **Overhead** besides F6's cards and reviews [I]: the orchestrator about 1 point a day beyond the 1.4
all-in (5.3 in window 1 from Sun 04:45, 7 in each later window); the owner's other projects about 3 a week; in window 1
also the re-date pass and its checks, about 1.

**Recomputed 2026-11-20 (the refresh pass at E)** from the reading of Fri 11-20 16:55 (11 %), the 98 % stop
(2026-11-17) and the owner's extra reset (2026-11-20): H and T194b return to window 2, T197 moves to window 2, T203
part a is not run except its journey step, T234 falls after the Fri 12-04 reset; the refresh adds T244-T247 (4.5 d)
and resizes sixteen cards (+7.0 − 1.5 d, with its repairs' T222 +0.75 for the seventh U2 reading): cards 104.0 + 10.0 =
114.0, total 122.75 agent-days, × 1.4 = 171.85 points (157.85 before the refresh, 170.8 before its repairs), × US$39-46
= US$6,702-7,905. The 2026-11-15 rows below the new table are history.

**Recomputed 2026-11-20 evening (the 3D map spike, D49; again after its check repairs).** As repaired, the spike adds
T249 6.25 d (M1 2.75 in window 2, launched Mon 11-23; M2 and M3 3.5 in window 3) and T250 2.0 d (window 3), +8.25, and
the critics about 0.5 d in the reviews line [I] (window 3); T248 (0.75) and O-DEP2 are withdrawn. Window 2's "Booked
besides F6" gains about 6 points [I] for the 3D research, the mockup workflow and the spike's passes, all after the
16:55 reading (reading 2 corrects it). Before the repairs: cards 121.75, total 130.5, 182.7 points, window 2 at
136.95 %, window 3 at 73.35 %.

| Measure | Arithmetic | Result |
| --- | --- | --- |
| Cards | 114.0 + 6.25 + 2.0 | 122.25 agent-days |
| Total | 122.25 + 9.25 | 131.5 agent-days |
| Points | 131.5 × 1.4 = 171.85 + 12.25 | 184.1 points |
| US$ | 184.1 × 39-46 | US$7,180-8,469 |
| Window 2 | 78.5 + 2.75 = 81.25 d, 113.75 points | about 145.75 % (11 + 3 + 2 + 10 + 6 + 113.75); up to about 148.55 % if M2's 2.0 d start before the reset; 135.9 % before the spike; **re-read the night of Fri 11-20 (delta): about 149.75 % (25 [I] + 9.5 + 1.5 + 113.75), up to about 156.5 % if about 4.8 d of window 3 start before the reset** |
| Window 3 | 38.25 + 3.5 + 2.0 + 0.5 = 44.25 d, 61.95 points | about 71.95 % (10 + 61.95; 76.15 % with the reserve; 69.15 % without T250 or with M2 in window 2; 63.55 % and 67.75 % before the spike); about 65.2 % if 4.8 d move to window 2 (delta 2026-11-20 night) |

Sums: 5.25 + 81.25 + 44.25 + 0.75 = 131.5 agent-days; 7.35 + 113.75 + 61.95 + 1.05 = 184.1 points. Window 2's excess
over the 98 % stop, about 47.75-50.55 points, is still inside the owner's one extra reset (after it the week ends about
48-51 % [I]); re-read after F5's close (Fri 11-20 night, about 25 % [I]): about 51.75 points (up to about 58.5), the
week ending about 52-59 % after the reset [I]; the sum stays 184.1 points (spec section 9, "Recomputed 2026-11-20
night"). The table below carries these values; the values before the spike are in
`.cache/f6/reviews/map3d-spike-1120-before/`, before its repairs in `.cache/f6/reviews/map3d-spike-1120-before-repairs/`.

| Window | Booked besides F6 (points) | F6 work | Agent-days | Points | Forecast at the window's end |
| --- | --- | --- | --- | --- | --- |
| 1 (Sun 11-15 04:45 → Fri 11-20 13:00) | closed: about 97 % at its end | W0 3.5 (T177-T179 drafted 2.5, T237 1.0), T216's frame 0.5, reviews 1.25; T197 not run (to window 2) | 5.25 | 7.35 | closed |
| 2 (Fri 11-20 13:00 → Fri 11-27 13:00) | 11 read at 16:55; F5's rest about 3 [I]; the refresh pass's rest about 2 [I]; overhead 10; the 3D research, mockup and spike passes about 6 [I] | W1 48.0 (40.0 + T244-T247 4.5 + resizes 3.5); W2 8.0; W3's T212, T216, T222's parts, T236, T239, T240, T214, T219 19.0 (T222's L-items 2.25 since the repairs) + T249's M1 2.75 (the 3D map spike, D49); reviews 3.5 | 81.25 | 113.75 | **about 145.75 % as booked** (up to 148.55 % with M2 before the reset; 136.95 % before the spike's repairs, 135.9 % before the spike), covered by the owner's extra reset (after it about 48-51 % [I]) |
| 3 (Fri 11-27 13:00 → Fri 12-04 13:00) | overhead 10 | the burst 25.25 (with the refresh's T213 +0.25, T223 +0.75, T224 +0.75, T203's journey step 0.25), T229, T241-T243, T220 pass 2, T230, T233, T232 9.0; T249's M2 and M3 3.5 and T250 2.0 (the 3D map spike's time boxes, D49); reviews 4.5 (with the spike's critics 0.5) | 44.25 | 61.95 | **about 71.95 %** (76.15 with the reserve; 73.35 and 77.55 before the spike's repairs; 63.55 and 67.75 before the spike) |
| 4 (from Fri 12-04 13:00) | overhead about 1-2 [I] | T234 | 0.75 | 1.05 | — |
| Total | | cards 122.25 (104.0 + 4.5 new + 7.0 resizes − 1.5 T203 and T206 = 114.0; + 8.25 T249 and T250, D49, T248 withdrawn); reviews 9.25 | 131.5 (130.5 before the spike's repairs, 122.75 before the spike) | 184.1 (US$7,180-8,469; 182.7 before the repairs, 171.85 before the spike) | |
| Reserve | | up to 3 (4.2 points), windows 2-3; fits either way | | | |

*2026-11-15 rows (history):*

| Window | Booked besides F6 (points) | F6 work | Agent-days | Points | Forecast at the window's end |
| --- | --- | --- | --- | --- | --- |
| 1 (Sun 11-15 04:45 → Fri 11-20 13:00) | 33 % read; F5 13.3; repairs R0-R7 16.1; F4's close 1; overhead 9.3 | W0 3.5 (T177 0.75, T178 1.25, T179 0.5, T237 1.0); T216's 40-topic frame 0.5; T197 1.75; reviews 1.25 | 7.0 | 9.8 | about 82.5 %; the room up to 95 % is spent only after the Wed 11-18 12:00 reading confirms the calibration, in this order: T197 (2.45 points), T194a as text (2.1; case B), T238 and T196 as code (1.75); the stretch T200 and T182 (5.25 d, 7.35 points) stays out |
| 2 (Fri 11-20 13:00 → Fri 11-27 13:00) | F5's tail 3 (its planned path's last day, also inside window 1's 13.3: each window books the worse path); overhead 10 | W1 less T197, T189, T194b and the burst's four 35.75 (T184 and T203 part a, 2.0, conditional and booked); W2 less T220 pass 1 7.25; W3's T212 3.5, T216 3.5, T222's Source page part 0.25, T236 2.25, T239 1.75, T240 1.5 (12.75); reviews 3.0 | 58.75 | 82.25 | **about 95.25 % as booked; about 93.9 % without T203 part a (the likely case A1 [I]), 1.1 points under the 95 % stop** |
| 3 (Fri 11-27 13:00 → Fri 12-04 13:00) | overhead 10 | the burst 23.25 (T213, T215, T217, T218, T221, T223-T228, T231, T204, T205b, T188, T203 part b); T229 1.5; T241 2.0, T242 1.5, T243 0.75; T220 pass 2 0.75, T230 0.5, T233 1.5, T232 0.5, T234 0.75; reviews 4.0; H 7.5 (T214 2.0, T219 1.5, T222's L-items 1.25, T220 pass 1 1.25, T189 1.0, reviews 0.5); T194b 2.5 | 47.0 | 65.8 | about 75.8 % as booked (80.0 with the reserve); about 72.3 % with slide rows 1-3 taken (76.5 with the reserve) |
| Total | | cards 5.75 + 55.75 + 42.5 = 104.0; reviews 1.25 + 3.0 + 4.5 = 8.75 (V0's critics, T236's critics and composer frames, Q3's first round and the U1 reads of T239-T242 included; T237 and T243 carry their own critics) | 112.75 | 157.85 (US$6.2-7.3k: 157.85 × 39-46) | |
| Reserve | | V1 escalations (D1), spent only on a second failed round, mostly on the burst's V1 cards in window 3; Q3's palette rounds 2-3 and the re-reads they cause (D6), about 0.35 points per round, before T214's link (late window 2 or the burst's first hours [I]) | up to 3 | up to 4.2 | fits in window 3 at the 95 % stop: 80.0 % as booked, 76.5 % with rows 1-3 |

*(2026-11-15, history; since 2026-11-20 window 2 books about 135.9 % (with the repairs' T222 +0.75; 136.95 % with the 3D map spike's T248, about 145.75-148.55 % after the spike's check repairs, D49) and the owner's extra reset covers it; the
orchestrator tells him at about 90 % and before 98 %, page 27.)* **Window 2 does not fit as booked** (about 109 %: 68.5
agent-days, 95.9 points). The held set H (7.5 d: T214, T219,
T222's L-items, T220 pass 1, T189 and their reviews) waits for the Fri 11-27 reset off every gate path and both
zero-float chains; at the owner's 95 % stop (question 20 of his page, 2026-11-15) T194b waits too, so window 2 reads
about 93.9 % (T203 part a not run; 95.25 % if it runs). Final build about Tue 12-01 10:30 with rows 1-3, I-01 alone on
the night of Sun 11-29, gate X Wed 12-02 afternoon-evening (Thu 12-03 evening or Fri 12-04 morning at a slower pace)
[I: F5's fast pace, quiet nights at half capacity]; if the Wed 11-18 reading lets T194a be written in window 1 (case
B), T194b need not wait and I-02 and I-03 also run before the build. **Stated, not offered** (recorded before question
20, which offered 85, 90, 95 and 98 % and which he answered 95 %):
raising window 2's stop from 85 % to 100 % costs no cash (points up to 100 % are already paid for); the cost is the
other projects' headroom that week and the <1 % pause rule, which may stop everything; even at 100 % about 8.9 points
(about 6.4 d) would still wait; paid usage beyond 100 %, only if the plan sells it, is money and needs the owner (D44;
price unknown [I]; disabled on the account, 2026-11-15). Cards closing under their sizes lower window 2.

**Readings** (2026-11-20): Wed 11-25 (window 2: the week's percent and whether the owner's reset is used or needed),
Sat 11-28 (window 3: the slide order's rows only if a date is at risk); between readings no launch above 98 %.
*Before (2026-11-15):* **Readings** (each at 12:00): Wed 11-18 (window 1: the calibration confirmed, then T197, T194a as text, T238 and T196
as code up to 95 %; the stretch stays out), Wed 11-25 (window 2: at the 95 % stop, whether T194b launches before the
reset, case B, or waits, case A1; H waits in every case; rows 1-3 told to the owner for the burst), Sat 11-28 (window
3: the rows taken, each told to the owner in pt-BR, a "box" row only on his word). Between readings no launch is made
above 95 %.

At most six agents at once; agent-days are effort and quota units. No launch above 98 % of the weekly quota (owner,
2026-11-17; 95 % from 2026-11-15, 85 % before; quota no longer holds work back while the extra reset stands, 2026-11-20); pause below 1 % until the owner asks. **Slide order** (spec section 9, the merged
calendar's section 4 adopted in full on 2026-11-15; it replaces the drop order and the E+3 rule of 2026-11-14): rows
1-12 (T205b's es/fr/it part, T203b, T188, T228 box, T250 and T249 box (rows 4a and 4b, the 3D map spike, D49), T229 box, T227 → T226 → T225 box, T223, UX rounds beyond the two
owed, T218 → T217 → T215 → T213 box, T214 box, T204, T222), then, only with the owner, T242's "Texto do livro inteiro"
cut → T243's second fix round → T242 (D47); never T202, T208, T236-T241, T212 or T216. Rows 1, 2, 3 and 11 are W1 cards
launched as slots free since 2026-11-20 (built unless a date is at risk at the Sat 11-28 reading); no other W1 or W2 card is in the order. Gates and counted work other than T188 (row 3, slid whole with
the owner told) are never dropped; F6 slips instead. T199 never slides (T202, T217, T219, T222 and T223 build on it).

History of the sizes (windows A, B and C of the E+n calendar, E = Fri 11-27, Fri 11-27 → Fri 12-18; kept as recorded
before the re-date): D47 (2026-11-14, with its repair pass: T241 1.75 → 2.0 and the U1 reads of T239-T242, 0.25, in the reviews
line): cards 96.5 + 9.0 = 105.5, + 8.75 = 114.25 agent-days, × 1.4 = 159.95 points, × US$39-46 = US$6,238-7,358;
window A on the expected path 58.5 × 1.4 = 81.9 (82.6 with Q3's rounds 2-3), about 3 points under the stop (about 5
before); window B 51.25 × 1.4 = 71.75 on the expected path (75.95 with the reserve), with T243 booked in C (C 4.5 ×
1.4 = 6.3; if T243 closes before the reset, B 52.0 and C 3.75); early path B 49.0 × 1.4 = 68.6; early path 64.0 + 49.0
+ 1.25 and expected 58.5 + 51.25 + 4.5 both sum to 114.25. D48 (2026-11-15): T178 1.5 → 1.25, T194a 2.5 → 1.25, T194b
3.0 → 2.5, all in window A, −2.0: cards 105.5 − 2.0 = 103.5, + 8.75 = 112.25 agent-days, × 1.4 = 157.15 points, ×
US$39-46 = US$6,129-7,229; window A 62.0 × 1.4 = 86.8 (early) and 56.5 × 1.4 = 79.1 (expected; 79.8 with Q3's rounds
2-3), about 5.9 points under the stop; B and C unchanged; early 62.0 + 49.0 + 1.25 and expected 56.5 + 51.25 + 4.5 both
sum to 112.25. D48's repair pass (2026-11-15): T194a 1.25 → 1.5 for `gateX`, +0.25 in window A: cards 103.75, + 8.75 =
112.5 agent-days, × 1.4 = 157.5 points, × US$39-46 = US$6,142.5-7,245; window A 62.25 × 1.4 = 87.15 (early, 2.15 above
the stop) and 56.75 × 1.4 = 79.45 (expected; 80.15 with Q3's rounds 2-3), about 5.55 points under the stop; W1 45.25;
early 62.25 + 49.0 + 1.25 and expected 56.75 + 51.25 + 4.5 both sum to 112.5. The H order and the owner's answers
(2026-11-15, windows 1-3): T236 2.0 → 2.25 d, +0.25 in window 2: cards 104.0, + 8.75 = 112.75 agent-days, × 1.4 =
157.85 points, × US$39-46 = US$6,156-7,261; H (7.5) and T194b (2.5) move to window 3: window 2 68.5 − 7.5 − 2.5 +
0.25 = 58.75 (82.25 points), window 3 37.0 + 7.5 + 2.5 = 47.0 (65.8 points); 7.0 + 58.75 + 47.0 = 112.75. The refresh
pass (2026-11-20, `.cache/f6/reviews/refresh-1120.md`): T244-T247 +4.5; resizes +6.25 (T182, T187, T189, T191, T193, T194b, T195,
T202, T207, T213, T219, T222, T223, T224); T203 and T206 −1.5; its repairs T222 +0.75 (resizes +7.0): cards 114.0 (W0 3.5 +
W1 52.5 + W2 8.0 + W3 49.25 + W4 0.75), + 8.75 = 122.75 agent-days, × 1.4 = 171.85 points; windows 5.25 + 78.5 + 38.25 +
0.75 = 122.75. The 3D map spike (2026-11-20 evening, D49): T248 0.75 (window 2), T249 5.0 and T250 2.0 (window 3), +7.75:
cards 121.75 (W1 53.25, W3 56.25), + 8.75 = 130.5 agent-days, × 1.4 = 182.7 points; windows 5.25 + 79.25 + 45.25 + 0.75 =
130.5. Its check repairs (same evening): T248 withdrawn, T249 6.25 (M1 2.75 in window 2), T250 2.0, the critics +0.5 in
the reviews line: cards 122.25 (W0 3.5 + W1 52.5 + W2 8.0 + W3 57.5 + W4 0.75), + 9.25 = 131.5 agent-days, × 1.4 = 184.1
points; windows 5.25 + 81.25 + 44.25 + 0.75 = 131.5.

### Codex (no ceiling; no money)

| Use | Expected | Safety stop |
| --- | --- | --- |
| O-AB | 1.4-1.8M (2.5-3.4M with B2, A3 and one ladder arm) | 3.5M, per-arm caps |
| `firstrun-hybrid-f6` | 0.35-0.56M per take, two takes budgeted | about 1.8M for the records (1.1M before 2026-11-20) |
| `journeys-f6`; `e2e-plos-f6`; re-match re-records only on a miss | about 260-320k; about 0.34M; 50-100k each [I] | (records) |
| `journeys-f6` re-record after O-REC, only if a merge changes J1's or J2's import request (D18) | about 260k each [I]; a pass about 20k | (records) |
| Total | 2.4-3.0M; 2.8-3.6M with the second take (refresh 2026-11-20) | — |
| Optional soak (not run, Q10) | 0 (about 1.4M had it run) | — |

## Schedule

Absolute dates, adopted 2026-11-15 and re-dated 2026-11-20 (spec 6.2; the E+n table of 2026-11-14 is in
`.cache/f6/reviews/before-calendar-1115/`, the 2026-11-15 rows in `.cache/f6/reviews/refresh-1120-before/`). E' is F5's exit: **Fri 11-20
22:01** (`docs/kpi-f5.md`; it had been likely Sat 11-21, Sun 11-22 at the latest inside the holiday window, no later
than Wed 11-25 [I] by F5's Gates table, `docs/f5-decisions.md:587`, with Tue 11-24 as F6's planned bound); R was the
Fri 11-20 13:00 reset and W1 launches at R', the delta pass's landing the night of Fri 11-20 [I] (the refresh pass
landed at 18:33, before E'). Nominal agent-days are effort, not
wall-clock days; the binding limits are six agents, the books chain and the night-only machine on working days.
**Amended 2026-11-20 evening (the 3D map spike, D49; again after its check repairs).** The rows from Mon 11-23 on gain
the spike's steps. The exit tail moves one night [I] (spec 6.2's arithmetic). The rows before this amendment are in
`.cache/f6/reviews/map3d-spike-1120-before/`, before its repairs in `.cache/f6/reviews/map3d-spike-1120-before-repairs/`.

| Day | By day | Night window (20:00 → 08:30 on working days, on the owner's go) |
| --- | --- | --- |
| Sun 11-15 | F4's E1 holds the Mac (text only): W0 begins (T237's pages; T202's candidates with T236's composer frames; T177 and T178 drafts) | E1 to Mon 02:33 |
| Mon 11-16 | F5's day (E1's report, Block A, repairs R0-R7); W0's frames rendered headless; T216's 40-topic frame | F4's T69 arm 6, 22:30 → Tue 08:30 (F5 Q18 moved; owner told) (cancelled by the owner on 2026-11-15; never ran) |
| Tue 11-17 | T237's pages and T202's candidates with T236's composer frames scored by two critics each, dark first (D20, D47); repairs cut-off 21:00 | F5's `journeys-f5` record |
| Wed 11-18 | F5's gate J; **12:00 quota reading 1** | — |
| Thu 11-19 | F5's T166-T168; 19:00-23:00 F5's gate X read = aggressive E' | F5's T166 journeys on its planned path (00:30-08:00 Fri 11-20) |
| Fri 11-20 | R, 13:00 (weekly 0 %; 11 % at 16:55); the holiday window opens (to Mon 11-23 about 11:30); F5's tail holds the agents; no W1 card launched; the refresh pass launched 16:48 | (holiday window) gate U2's seventh and eighth readings pass; F5's exit chain on `81283b1c` 19:43 → 21:39, all green; **E' 22:01**; the delta pass; **R'** at its landing: W0's merges and W1's first launches begin [I] |
| Sat 11-21 | (R' the night before) W1 launches as slots free (T180, T181's config commit first, T198, T202, T238, T244, T245, T246, T247, T183, T182, T197, T200, T185, T186, T196, T201, T191, T195, T187, T193, T194a; T219 and T189 as their prerequisites allow); W0 merged if not done overnight (T177 re-derived on `b050823d`, gate V0); O-DEP's license check; T245's G2b and parity once built; O-TAG by day if T180 and T181 are in [I] | (holiday window) T180, T181 merged; O-TAG if both are in [I] |
| Sun 11-22 | O-TAG if not run Saturday night → T206; T198 → T199; T182 → O1; T194a → T194b; W1 merges with captures; O-DEP's commit | (holiday window) merges and captures; T245's R6M if green; T244's gate if ready [I] |
| Mon 11-23 | to about 11:30: merges and captures; then light work; T236 launches once T208 and O-DEP are merged [I]; T212's chain go; T222's Source page part; T249 launches as a slot frees (its M1: the layout, U, the instrument and its freeze commit; D49) [I] | merges (T206/T207, T208, T205a, O-DEP); T208's J1 and J2; **O-AB** about 21:30 → 00:30 after its base's re-validation |
| Tue 11-24 | light work; T202's bound for O-REC 20:00; the Codex sign-in asked (page 25) | merges (T207, T209, T212, T238, T247) and captures; **gate M** about 22:00-23:00; B2/A3 and L2a if called; the spike's M1 block after them, only if M1 is ready [I] |
| Wed 11-25 | light work; **12:00 quota reading 2**; gate AB by noon | T210, T236, T222's Source part, T244 merged; O-L8a's static half; T211 → **O-REC** (Thu about 00:00 → 07:00, before the token's expiry Thu about 10:55) |
| Thu 11-26 | light work | merges (T239, T216, T194b); screens `--check --contrast`; `docs/kpi-f6.md` registered; **O-L8b**; the spike's **M1 block** after it (planned; about 2 h) [I] |
| Fri 11-27 | light work; 13:00 reset (a reading, no launch trigger); T240's chain go; the spike's M1 verdict read: a pass starts M2 in T249's worktree, a miss stops stage 1 (T228 is unaffected) [I] | T240 merged; T245 at the latest; the W1/W2 walk; provisioning and the real-run controls (about 20:45 → 00:15) → **I-01** (about 00:30 Sat) |
| Sat 11-28 | (weekend) I-01 read, calibration commit, defects to their cards; merges with captures; the e2e specs of T236 and T239-T242; **12:00 quota reading 3**; the spike's M1 block if not run (M1's verdict by 18:00) [I] | the spike's **app block** if M2 and M3 are ready (to 00:15) [I]; **I-02** (about 00:30 Sun) |
| Sun 11-29 | (weekend) T241, T242 → T243; T226 → T227; T220 pass 2 → T230; the W3 walk before T233; the spike's critics if its block ran Saturday [I] | the spike's app block if not run Saturday (to 23:15), or its fix round's re-capture [I]; **I-03** (by 23:30, ended by 08:30 Mon) |
| Mon 11-30 | light work; the spike's critics [I] | merges and captures; I-02's and I-03's defects; the spike's fix-round re-capture if its block ran Sunday; T250's blocks if ready [I] |
| Tue 12-01 | light work; the spike's stage-1 verdict by 12:00 [I]; T250's critics [I]; T250 launched no later than today, only on M1's (a) and (b) | merges (T249's scripts and record) and captures; T250's blocks if not run Monday (the aggressive final build's night before the 3D map spike) |
| Wed 12-02 | light work (not plugged in by day); every W3 card merged or slid by 21:15 on the aggressive path | aggressive: **final build** about 21:00 → **exit proof** |
| Thu 12-03 | light work (not plugged in by day) | aggressive: **X-01**; likely: final build about 21:00 → exit proof |
| Fri 12-04 | light work; 13:00 reset | aggressive: **X-02** and the check on T232's commit; likely: **X-01** and **X-02** back to back into Saturday [I] |
| Sat 12-05 | aggressive: T234 → **gate X** [I]; likely: gate X that evening if the pair ended by about 15:00 [I] | — |
| Sun 12-06 | likely: T234 → **gate X** [I]; gate T inputs | — |

**Key dates** (re-dated 2026-11-20; the delta of that night): E' **Fri 11-20 22:01** (had been likely Sat 11-21, no
later than Wed 11-25 [I], Tue 11-24 planned); O-REC the night of Wed 11-25 (Thu 00:00-07:00; no later than the night of Fri 11-27); I-01 the
night of Fri 11-27, I-02 and I-03 the nights of Sat 11-28 and Sun 11-29; final build aggressive Wed 12-02 about 21:00,
likely Thu 12-03 about 21:00 [I], no later than about Fri 12-04 night [I] (about Sun 12-06 night with E' Wed 11-25 and Sat 12-05 night with E' Tue 11-24
before the delta); **F6's exit (gate X) aggressive Sat 12-05, likely Sun 12-06 [I] (Sat 12-05 evening possible), no
later than Fri 12-11 [I] (Sun 12-13 with E' Wed 11-25 and Sat 12-12 with E' by Tue 11-24 before the delta)**: the
bound is the likely path with one lost night before the final build, one red exit run and one inconclusive night
(spec 6.2, "Old → new for the real E'"). A red exit run or exit-proof step costs about 3-4 working nights
(about 1.5 days on a weekend); an inconclusive run one night; a T202 merge after Tue 11-24 20:00 delays O-REC night
for night; two void first-run takes move O-L8b, provisioning and I-01 one night; O-REC after Thu 11-26 10:55 needs a
Codex renewal first; a night without the owner's go moves that night's steps one night; the soak is not run (Q10). The
2026-11-15 dates (gate X Wed 12-02, bound Tue 12-08) are in `.cache/f6/reviews/refresh-1120-before/`. The refresh's dates, before
the 3D map spike added its night (D49), are in `.cache/f6/reviews/map3d-spike-1120-before/`:
- final build Tue 12-01 (aggressive) and Wed 12-02 (likely);
- gate X Fri 12-04 (aggressive) and Sat 12-05 (likely);
- bound Sat 12-12, or Thu 12-10 with E' by Tue 11-24.

**Slip rule** (re-dated 2026-11-20; **void since F5 closed on Fri 11-20 22:01**, kept as history): if E' slips (to Tue 11-24, or to F5's own bound Wed 11-25 [I]), the resets (Fri 11-27 and 12-04, 13:00) and
the readings (Wed 11-25 and Sat 11-28, 12:00) do not move; W0's merges, every W1 and W2 merge, O-TAG, O1, O-AB and its
reserves, gate M, O-REC, O-L8a, O-L8b, provisioning and I-01 move night for night with E' (I-02 and I-03 on the next
nights whose hard end stays clear of the final build); with E' on Tue 11-24 the final build is about Sat 12-05 night
and gate X about Tue 12-08 [I] (Fri 12-04 night and Sun 12-06 before the 3D map spike); with E' on Wed 11-25, O-REC takes the night of Fri 11-27 (after the Codex
renewal, page 25), O-L8b Sat 11-28's night, provisioning and I-01 Sun 11-29's night, the final build about Sun 12-06
night and gate X about Wed 12-09, bound Sun 12-13 [I] (Sat 12-05, Tue 12-08 and Sat 12-12 before the 3D map spike; spec 6.2). A slip after the final build moves gate X night for night.

**D47's books chain** [I: a card merged within a day or two of its chain go]: T236 launches Mon 11-23 (after T208 and
O-DEP) or Tue 11-24 and merges the night of Wed 11-25 (no later than Fri 11-27), first on `PrivacyRows.tsx`; T239
the night of Thu 11-26; T240 the night of Fri 11-27 (after T239 and T222's Source page part, which merges Wed 11-25);
T222's L-items launch as slots allow; T241 and T242 Sun
11-29 (no later than Tue 12-01 [I]); T243 Mon 11-30, before the final build; T232 follows. About 0 float to the final
build in the day rows (the merged calendar's "about 1 day", with the `W/route.ts` merge-order rule and T181 built before
E', is not in its own rows; corrected 2026-11-15). The label chain T225 → T226 → T227 (5.5 d, launched as slots free from
about Mon 11-23) has about 2-3 days of float [I]; it is slide row 6 (a box). When a date is at risk the slide order applies (Budget; no D47
card in its rows 1-12); only after it, and only with the owner, T242's "Texto do livro inteiro" cut → T243's second fix
round → T242 to F7; T239-T241 never slide; T232 never waits, and no date moves without the owner.

**Delta after F5's close (2026-11-20 night; `.cache/f6/reviews/delta-1120.md`).** F5 closed on Fri 11-20 22:01 (gate X on
`81283b1c`, all 20 exit items green; `docs/kpi-f5.md`). The likely and aggressive dates do not move (they already
assumed E' on Sat 11-21); the slip paths are void and the bounds come from the real E' (above). This weekend, inside
the holiday window (to Mon 11-23 about 11:30, day and night): W0's merges; W1's launches in section 5's order; O-DEP's
licence check and commit; O-TAG once T180 and T181 are in; T245's G2b, parity and R6M once T245 is built (route (b),
page 22 only if it fails); T244's gate once built (page 23's default); the no-app ranker re-validation check by
Mon 11-23 11:30, else the night of Mon 11-23 before O-AB on the owner's go (D25); O1 at T182's merge; O-HK's owed
pass on a weekend day. None needs a Codex record; the first live
Codex step is O-AB the night of Mon 11-23 on the sign-in synced from `env-g-m2b` (valid to Thu 11-26 about 10:55).
F6 takes from F5's last evening: gate U2's interactions group as the way F6 reads a surface with no live capture path
(Gates, U2); BRANCHNULL's total relation states (a card reading relation states keeps them total and the guard
green); BGWIN's background window for every app start (`MEMORA_WINDOW_BACKGROUND=1`, the journeys harness's default);
F5's exit chain (`.cache/f5/night-1120/run-exit.sh`, `EXIT.md`, `exit-results.json`) as the model of the exit proof,
with a booked rehearsal the night before the final build's night; the polish lists of gate U2's sixth, seventh and
eighth readings routed to T199, T202, T205b, T213, T214, T222 and T223 (spec section 5), no card added and no size moved.

## Merge order

| Wave | Order |
| --- | --- |
| W0 | T177, T178 (A/B and exit-runs sections first), T179; T237 makes no merge (its pages stay in `.cache/f6/` until T232 copies them; D47) |
| W1 | T180, T181's config commit (#1b: the vitest globs and `scripts/tsconfig.json` includes; it may precede T180), T191, T194a, T198, T181, T182, T196, T197, T185, T183, (T184), T190, T205a, T193, T200, T201, T186, T187, T195, T188, T189, T192, T194b (after T210, for its one-line `removeLegacyClaimNodes` call: launched as its prerequisites allow (no reset wait, 2026-11-20), merged after T210 the night of Wed 11-25 or Thu 11-26, before provisioning the night of Fri 11-27; T199 and later cards never wait for it, no common file), T199, T202, T204, T205b, T238 (#29: launched at R', merged before O-REC, so before T240's chain go on Thu 11-26; else its fallback; D47); T203 part a merges after T208 (W2 #3), part b in W1 order; O-DEP (orchestrator, any time after T180 in a calm by-day slot, planned Sat 11-21 or Sun 11-22, before T236 launches on Mon 11-23, or not at all; D46). The adopted calendar launches T188 (after T210), T203 part b, T204 and T205b as slots free (re-dated 2026-11-20; was the Fri 11-27 burst). The #n are names: each card waits only for its dependencies and chain go (T202 merges by Tue 11-24 20:00 and T238 before O-REC; spec 6.2). Then (refresh 2026-11-20) T244 (#30, before O-REC), T245 (#31, before O-AB's re-validation if ready, at the latest before provisioning), T246 (#32), T247 (#33, after T187, before O-REC). (The 3D map spike's T248, #34, and O-DEP2 were withdrawn by its check repairs, D49: nothing of the spike merges in W1.) |
| W2 | O-TAG, T206, T207, T208, T220 pass 1 (any time after T208, before I-01; the held set H lifted 2026-11-20; launched as slots free; its real deadline the final build; it never holds T209-T211), T209, T210 (after gate M, run on its branch on Tue 11-24), O-L8a (static half), T211 (after T210, once gate AB settles) → O-REC (Wed 11-25), O-L8b (Thu 11-26), provisioning and I-01 (the night of Fri 11-27, after T194b merges; I-01 read Sat 11-28); beside them O1 → O-AB → gate AB |
| W3 | T212, T216, T213, T215, T214 (it may merge before T213 and T215, which launch as slots free (re-dated 2026-11-20; once the Fri 11-27 burst); no chained file in common), T218, T217, T219, T221, T222 (launched Mon 11-23, ahead of T239 and T240, D47), T223, T224, T225, T226, T227, T228, T236 (#18; launched Mon 11-23, after T208 and O-DEP; merges about Wed 11-25, and before T220 pass 2, which depends on it; if T236 is late, pass 2 goes first and T236 rebases), T229, T231, T220 (pass 2), T230, T233, and D47's T239 (#19), T240 (#20), T241 (#21) and T242 (#22; either order after T240), T243 (#23) (after T236 and T222 and before T232, in any order relative to T220 pass 2, T230 and T233, which never wait for them), T249 (#24: only `scripts/spikes/map3d/**` and its record) and T250 (#25, only on T249's M1 (a) and (b); the 3D map spike, D49: before T232, never holding the final build; T228 unconditionally, beside T249), T232. The #n are names: the adopted calendar merges T212, T236, T222's Source page part, T216, T239 and T240 before the Fri 11-27 burst (spec 6.2); T214, T219 and T222's L-items launch in it (H), and each card waits only for its dependencies and chain go |
| W4 | T234 (T235 not run, Q10) |

## Chains

| File | Chain |
| --- | --- |
| `M/index.ts` | T190 → T192 → T207 |
| `M/ipc.ts`, `P/index.ts` | T192 → T207 → T189 (its bridge lines, if any; H) (T248's lines withdrawn, D49) |
| `S/ipc.ts` | T192 → T207 → T210 → T189 (if any) (T248's lines withdrawn, D49) |
| `W/route.ts` | T187 first; then T212, T216, T236, T239 (`parent`, D47) in merge order (T249's `atlas3d` link withdrawn: its DEV tab is in its throwaway worktree, D49), the later one rebases (adopted 2026-11-15; T239 still after T236) |
| `W/panels/import.panel.tsx`, `W/panels/import-scroller.tsx`, rebuilt `W/panels/import/*`, the import screen | T202 → T208 → T236 (with W3T L30; T223 does not take it) → T239 → T241 and T242 in merge order (D47) |
| `W/add/AddFailureNotice.tsx`, `W/add/add-menu.screen.tsx` | T236 (W3T L28; T223 does not take it) → T239 and T242 (`add-menu.screen.tsx`) in merge order |
| `W/keymap.ts` | T236 (⌘⇧N) → T239 (⌘⌥N) |
| `packages/domain/src/source-descriptor.ts`, `M/services/hierarchical-ingestion-service.ts` | T238 only (counted; launched at R', merged before O-REC) |
| `W/panels/source/parts/*` (new) | T240 → T242 (planner) |
| `R/components/reading/MarkdownEditor.tsx` | T180 → T236 |
| `W/add/add-model.ts`, `W/add/add-navigation.ts` | T202 → T236 → T239 → T242 |
| `W/palette/commands.ts` | T236 → T239 → T223 (if it lists it; it launches as slots free, after both; re-dated 2026-11-20) |
| `R/settings/sections/privacy/PrivacyRows.tsx` | T236 → T239 (recents, drafts v2 and the fallback plan key) → T219 (the confirm dialog swap; last link, H order 2026-11-15) |
| `R/components/topic-page/TopicPageView.tsx` [I: the path] | T189 → T222's L-items (both launched as slots allow; H lifted 2026-11-20) |
| `R/components/activity/ActivitySections.tsx` | T217 → T222's L-items |
| `R/components/inbox/InboxList.tsx` | T223 → T222's L-items |
| `apps/desktop/package.json` dependencies and devDependencies, `package-lock.json` | O-DEP (before T236 launches, Mon 11-23) (O-DEP2 withdrawn: deck.gl only in T249's throwaway worktree, D49) |
| `MAP/MapRoot.tsx` (and `MAP/shape/ViewSwitch.tsx` [I]) | T212 → T216 (T249's DEV tab only in its throwaway worktree, D49) |
| `MAP/relations/lens-controls.tsx`, `RelationsCanvas.tsx`, `RelationsLens.tsx` | T212 → T214 |
| `G/graph-tokens.ts` | T197 (with Q3's rounds 2-3, before T214's link at the Fri 11-27 reset, H) → T214 → a later palette round, if any (D6) |
| `R/tokens.css` | T197 (with Q3's rounds 2-3, before T214's link at the Fri 11-27 reset, H) → a later palette round, if any (D6; T230 no longer edits it: Q4) |
| `scripts/contrast/contrast.ts`, `scripts/contrast/contrast.test.ts` | T197 (with Q3's rounds 2-3, before T214's link at the Fri 11-27 reset, H) → T230 (`kindCvd` enforced and its case, only if a later round passed; the `graph-topic` rule and its cases stay, Q4) |
| `scripts/contrast/tokens.test.ts` | T197 → T212 → T214 (the topic-token entries stay, Q4) |
| `scripts/contrast/map-blocks.test.ts` (was `shape-blocks.test.ts`, deleted by F5 in `b6f1e0b4`) | T213 |
| `scripts/screens/*` | T201 → T221 (T200's new `fixtures/gen-font-metrics.ts` before T201) |
| Runtime-opacity allowlist `scripts/contrast/runtime-opacity-allowlist.json` | T197 (seed of ten) → T212 (four), T213 (one), T214 (five) |
| `R/App.tsx` | T206 → T208 → T236 → T239 |
| The Source page (`SourcePanelView.tsx`, `source-panel-model.ts`, `source-tab-bodies.tsx`, `source-parts.tsx`, `source-controller.ts`) | T202 (`source-controller.ts` import lines) → T203 (a) (only if F5's T158-pre did not land) → T222 (Source page part) → T240 → T241; `source-header.tsx` in no chain (nothing renders it; F5's T158 or T206 deletes it); a dropped T222 passes its link to T240 |
| `R/settings/sections/ai/ai-controller.ts` | T203 (a) → T188 (re-ordered 2026-11-15; T188 launches after T210, as slots free, re-dated 2026-11-20) |
| `R/settings/sections/ai/ai-fixtures.ts` | T203 (a) |
| `onboarding-controller.ts` and its test | T210 → T188 (re-ordered 2026-11-15: T188 launches after T210 merged, the night of Wed 11-25; re-dated 2026-11-20) |
| `e2e/j1-first-run.spec.ts` | T208 → T211 → T224 (link 3) → the journeys link (the orchestrator, once the card links merged: other cards' journey patches applied with their merges, in merge order; D48) |
| `e2e/global-setup.ts` | T210 (`:169`) → T211 (`:16,304`) |
| `e2e/j2-import.spec.ts` | T208 → T211 → the journeys link (T241's edit step and any other card's change as patches) |
| `e2e/j5-inbox.spec.ts`; `e2e/j-idle.spec.ts` | T224 → the journeys link; the journeys link only |
| `scripts/nightly/provision.ts` | T194b only (its one-line `removeLegacyClaimNodes` call after T210 merges; T194b launches after T194a and merges after T210, the night of Wed 11-25 or Thu 11-26, before provisioning the night of Fri 11-27; re-dated 2026-11-20) |
| `scripts/nightly/plan.json` | T194b → the orchestrator's calibration commits after each informational run (calibrated values only, `exit-runs.md` 5.1) and a defect card's step fix after a red one (command, argv, environment; with its test and a `docs/kpi-f6.md` row), in merge order → fixed at the final commit |
| `scripts/nightly/negative-controls/` | T194a → T194b (new files only; plain tests, not frozen) |
| `packages/i18n/src/pt-br-accents.test.ts` | T209 → T205b |
| topic context panel file [I] | T213 → T215 |
| KGB, KP, KS | T183 → T184 |
| `ingestion-service.ts` | T190 → T205a |
| `MEMORA_LEGACY_WIPE` conflict lists | T191, T195 → T207 |
| `docs/kpi-f6.md` | T178 → T181 → O-TAG → T194b → the calibrated values after I-01 (orchestrator) → T227 → T234, with the orchestrator's rows after each informational run (calibrated values, red-run fix rows, step-change rows; outside T227's section) in merge order (the registered bars and gating flags are not edited after I-01, D48) |
| `docs/plan.md` | T177 → T232 → T234 |
| `STACK.md` | T177 → T180 → O-DEP and T216 in merge order (O-DEP2's row withdrawn, D49) (different lines; O-DEP before T236 launches, D46) → T232 |
| `rules/frontend.md`; `rules/data.md`; `rules/architecture.md`; `RULES.md` | T197 → T236 (`:40-44`) → T239 (`:40-44`) and T230 (`:17-19`) in merge order; T210; T194a; T231 |
| `rules/knowledge.md` | T210 → T211 (check) |
| `docs/index.md` | T177 → T232 |
| `vitest.config.ts`, `scripts/tsconfig.json` | T181 only (commit 1, W1 #1b; the `scripts/spikes/map3d` glob included, D49); `typecheck:scripts`'s atlas-f6 entry is T228's patch, its map3d entry T249's |
| `scripts/spikes/map3d/**` (with `layout/`), `docs/spikes/map3d-f6.md` | T249 → T250 (D49; `MAP/atlas3d/**` and `e2e/spikes/map3d/**` only in T249's throwaway worktree, never merged) |
| `quality-ratchet.json` | orchestrator `--update` only |

## Plan boxes → cards

| F6 box | Cards |
| --- | --- |
| Atlas prototype; the 3D map spike (box 1 as amended on 2026-11-20, D49); Ramo (branch mind map) | T228 (unconditional; the owner keeps both); T249, T250 (T248 and O-DEP2 withdrawn); T216 |
| Lenses (plan §6, amended) | T185, T186, T197, T200, T201, T212-T215, T217, T218, T233 |
| Windowed ingestion under A/B | T178, T182, T183, T184, O1, O-AB, T211 |
| Design system; sigma 4 spike | T196-T199, T202, T205a, T205b, T219-T221, T230; T229 |
| Nightly KPI runner and `docs/kpi-f6.md` | T178, T191, T193, T194a, T194b, T195, T234 (the F7 command) |
| Label export, read-back, dry run | T225, T226, T227 |
| Remove legacy; typed config | T180, T181, T202, T203, T206-T210; T190 |
| Full check and e2e on post-removal code | O-L8a, O-L8b (D35) |
| First run on the final build | T211, O-REC, exit proof |
| Optional final soak | T235 not run (Q10) |
| Trial guide | T231 |
| Carry-overs | T187-T189, T204, T222-T224, T232 |
| Manual entry as a first-class path (owner answer to Q14, 2026-11-14; not a plan box) | T202, T236, O-DEP |
| Books and articles by hand, and source editing (owner, 2026-11-14; not a plan box) | T237-T243 (T242, with T238 if unlaunched, to F7 on D47's fallback) |

## Not in F6

- Any Atlas lens; any sigma 4 adoption (to the owner after F7); any 3D knowledge map as a product lens. His decision A
  of 2026-11-20 (page 29) brings in only D49's time-boxed, DEV-only spike (T249-T250, its lens only in a throwaway worktree); a product lens from it comes
  after F7, on his call.
- Removing the topic colours from Grafo's branch scope (the owner kept them "por enquanto", Q4; a later yes is an
  F7 card, since the registered bars are not edited after I-01, D48). The optional 72 h final soak (Q10, "Por enquanto não").
- ND2, ND3, ND6-ND10, ND12, ND13, ND15, ND16; R11, R12; OQ1's sample library; `LibraryPeek` apart from `QuickLook`.
- A baseline squash; dropping `similarity_debug_*`; the `productLinesOver200` reflow; removing `umap-js`.
- The P0 spill and "Verify on this Mac" (after F7, F5 D28-D29).
- Any model, quantization or runtime change (decision 26); any Decisions API use or paid route without the owner.
- Owner use, tests or ratings (decision 34); any change to the owner's DEV profile.
- OQ16's stored "Bloqueada" status (F5's default stays: `failed` reads "Bloqueada"; a column would be a counted
  migration).
- `FittedLabel` in the Library and Inbox rows (design-system map §7 item 8): those titles are the person's own text,
  which may end in "…" with the full text on hover; to F7 triage.
- The File menu row for D46's ⌘⇧N (`M/application-menu.ts`, `S/app-menu.ts`: counted); the shortcut works in F6 from
  the renderer, as Cmd-Y does, and `rules/frontend.md` names both as keymap keys until then (T236, D40). A match reason
  (content or descriptor) on the duplicate candidate, so that the composer could ask only on a content match (`S/`,
  `M/`: counted). (Add's "Colar link" and "Escrever uma nota" opening the rebuilt import on a kind moved
  into F6 on 2026-11-14: T236, D46.)
- From D47: moving a chapter to another book; cover upload and removal; drag reorder of parts; BibTeX, RIS, ABNT and
  APA parsing; the multi-recogniser bar over the note text; the book summary roll-up if A2's check fails; a one-click
  "Ligar a busca" inside the composer; "Remover capa"; ⌘S as "save this part"; ⌥↵ as an accept key; any AI call for
  metadata; "Trocar capa" if A9's check fails; a citation re-anchored in a newer text; a global `?` shortcut sheet;
  on D47's fallback, T242 with T238's field as the first cards of F7 (T202's edit panel host is deleted in T241 since
  D48). The known limits (a chapter does not move to another book; no cover upload or removal; order by number,
  not drag; a citation into an earlier text not re-anchored; the summary roll-up on A2's check) are told to the owner.
- Deleting the orphan root scripts (`scripts/verify-source-workspace.ts`, `scripts/smoke-local-rankers.ts`,
  `scripts/verify-desktop-artifacts.mjs`, the F0 `sidecar:spike`): no npm script, doc or importer reaches them; listed
  for F7's exit clean-up.

State (T232 and T234 fill it): rule-line net +N; E2 result or re-base; Atlas, 3D map spike and sigma 4 results; the exit runs' verdicts.
