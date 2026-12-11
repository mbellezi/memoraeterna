# F7 measurements

F7 is the owner's trial of the complete app and the fixes that come out of it (`docs/plan.md`, "F7 Owner trial and
fixes"; decision 34). This file records gate T, F7's entry, and then what F7 measures: the nightly runs on the build
under trial, the update points, the recalibration from real verdicts and the exit. Records: the nightly runs in
`.cache/f7/nightly/` (`runs.jsonl`, `<run-id>/run.json`, `skipped.txt`), gate T's files in `.cache/f7/gate-t/`.

## Gate T (Sat 2026-11-28, passed)

Run by the orchestrator on the owner's word of that evening ("Pode"), after F6 closed at gate X (D89). The commit
gate T tests is F6's final build, `7e3dcc86e9e06f2d017cf073dd86ad4fb1d5de37`; the trial worktree and the nightly
runner are pinned to it.

| Entry condition (`docs/plan.md`) | Reading | Evidence |
| --- | --- | --- |
| F6's exit met and legacy code removed | met as written in F6's exit section: E1 and E5-E9 met, E3 met at the shipped step, E2 re-based by D16 (the owner confirms 23.01 or restores 15 in F7), E4 not met at V2 and written by the owner's rulings (D86, D88) | `docs/kpi-f6.md`, "Exit section (T234)"; `docs/f6-decisions.md` D89 |
| KPIs green on two consecutive measurement runs on the final build | X-01 and X-02 green (rule 5) on the final build; gate X passed, lines (a) to (g) | `.cache/f6/nightly/runs.jsonl`; the exit section's "Gate X's reading" |
| Full check and e2e green | the exit proof on the final build: `npm run check` exit 0 (17,262 tests), journeys twice, `topics:e2e`, the five screens items | `.cache/f6/exit/20261128T143347Z-proof` |
| The clean-install first run green on the final build | `firstrun:e2e --replays 2`: 6:05 and 6:06 against 10:00; both exit runs' first-run KPIs (6.47 / 6.13 and 6.11 / 6.10 min) | the same proof, item FR; `X-01/run.json`, `X-02/run.json` |
| A restore-verified backup of the reference profiles | the four bases of O-TAG (2026-11-21), each restored and compared with 0 differences, still in place: `clone/`, `dump/`, `cold/` and `result.json` under `.cache/f6/scratch/backup/<name>/`; the tag `f6-pre-legacy-removal` on `7b45c9bb` (local) | `docs/kpi-f6.md`, "Backups and the tag (D32)" |
| The trial guide ready, its start command proven on a scratch path | proven again from the trial worktree itself (below) | `.cache/f7/gate-t/GUIDE.app.log` |
| The optional final soak | not run (owner, 2026-11-14: "Por enquanto não"), so it gates nothing | `docs/plan.md` |

### The trial worktree

`/Users/marcosbellezi/Projetos/memoraeterna-teste`, cut detached at the final build (`git worktree add --detach`). Its
untracked inputs are APFS clones of the main checkout's, which the exit proof ran on: `node_modules` (the lockfile is
the same at both commits), `vendor/sidecars` and the MLX helper build (`memora-mlx-helper` sha256 `7c390032d09e…`, the
build the runner's bases are validated on). `npx tsc -b` ran clean in it. No `.env` was copied: the trial never sees
the test key.

**The guide's command from that folder** (23:02 -03; `MEMORA_USER_DATA_DIR` a fresh folder under `/private/tmp`,
`MEMORA_WINDOW_BACKGROUND=1`, the clean environment of the exit proof's GUIDE item): the window was seen in 10.0 s, the
profile was created under the fresh folder (`database/`), the app's log has no download line, and after SIGINT to its
group the app ended with the database stopped ("Shutdown: services down in 241 ms"). One line differs from the exit
proof's reading: `pg_ctl stop` found no pid file and the app fell back to its process signal, because the group signal
reached PostgreSQL before the app's own stop; a window closed by the owner does not send that signal. The fresh
folder went to the Trash. The owner's profile folder `~/Memora-teste` does not exist yet: the owner creates it by
opening the app (F6 spec 1.2).

The guide (`docs/f7-guia-do-teste.pt-BR.md`) carries the commit and this folder, and names the launcher the owner
asked for that evening: an application on his Desktop that runs the guide's two commands (kept outside the
repository; its text is in `.cache/f7/gate-t/launcher/`).

### The nightly runner in F7

Started at 23:05 -03 from the runner worktree, detached, without `caffeinate` (`exit-runs.md` 9):

```sh
npx tsx scripts/nightly/run.ts --kind f7 --nightly --at 23:00 \
  --commit 7e3dcc86e9e06f2d017cf073dd86ad4fb1d5de37 \
  --log-dir /Users/marcosbellezi/Projetos/memoraeterna/.cache/f7/nightly
```

Its pid is in `.cache/f7/nightly/runner.pid`. `provision.ts --check` read "ok" before the start (the provisioning of
2026-11-28 14:38 at the final build). Started after 23:00, it waits for the next 23:00: the first F7 night is Sun
2026-11-29. A night the Mac sleeps through, or one with the owner's Memora open at 23:00, is skipped or refused and
neither counts nor breaks the three consecutive green nights of F7's exit.

**Paused on the owner's word (Sun 2026-11-29, 01:16 -03).** Asked whether each fix voids the earlier nights (it does
for the exit: the three green runs are read on the last fixed build), the owner ruled: "Deixe as rodadas noturnas por
enquanto desprogramadas. Quando estabilizarem as correções que estou pedindo peço para você começar a fazer." The
runner was stopped at 01:16 (SIGTERM, "the runner ends on SIGTERM") before any F7 night ran; nothing is scheduled.
While it is paused there is no quiet time at 23:00, and an update point moves only the trial worktree (the runner
worktree is checked out and the runner started again on his word, with the command above at the build then under
trial). Each fix keeps its own proof (its test, `check:changed`, the journeys of the changed surface); what the
pause gives up is the nightly regression reading between fixes. The exit's three runs and the first run stay owed on
the final fixed build.

### The fast fix loop (the owner's word, Sun 2026-11-29 01:50 -03; this stage of F7)

The owner found the loop of update points 1 and 2 too slow (a report, rounds of checks, a build, journeys, then a
stop of his app, a backup and a restart) and asked for hot reload in the trial copy, "pelo menos nessa etapa da F7";
he does the visual checking himself and asks when he wants mine. The trial already runs `electron-vite dev` with the
packages aliased to their sources, so the renderer reloads on a file change; what was slow was the procedure. Until
he says the fixes have settled:

- **A fix:** one line back to him saying what will change; the edit in the main checkout; types and the narrow test
  of the fix; a commit and a push. No `check:changed`, no journeys, no screen captures, no build per fix.
- **Delivery with his app open:** the trial worktree moves to the commit (`git checkout --detach`) while his Memora
  runs. A renderer or locale change shows in his window in seconds; a change in the main process or the preload
  takes effect when he closes and opens the app by the icon (the start rebuilds them). This sets aside, for this
  stage, the plan's line that fixes never reach the running trial through the watcher.
- **Backup:** not per fix. A fix that carries a migration or changes how data is written keeps the full update
  point (his app closed, the restore-verified backup, gate M's rehearsal on a clone for a migration).
- **Owed in one batch when he says the fixes have settled:** `check:changed` over the whole batch, the journeys of
  the changed surfaces on a build, the findings table, then the nightly runner on that build.

### Housekeeping before the trial (D41; the owner's word of the same evening)

The owner asked for the disk space that gate T and F7 do not need. Moved to `~/.Trash/memora-limpeza-20261128/`
(nothing deleted; the list of every move, source and destination, is `.cache/f6/housekeeping/trash-manifest-20261128.json`):
the profile clones of ended runs (the runner's six run folders and its journeys clones, the exit proofs' and
rehearsals' clones, the journeys clones of the main checkout and of the F5 and F6 proof worktrees, F4's and F5's
scratch runs), eight history profiles no script reads (four `env-g-nonreg-*`, `env-c-m2b`, `env-c-gguf-m2b`,
`env-f-m2b`, `env-f-gguf-m2b`) and 52 clean agent worktrees (27 merged branches deleted, 25 unmerged branches kept).
Kept: the runner worktree with its bases and provisioning record, every run record and proof log, the D32 backups,
the pre-F4 cold copies (`.cache/f4/gate-m`), F5's gate-M bases and `seed30k` (the reported benches read them),
`t227`'s seeds, the A/B arms' profiles (`memoraeterna-f6-proof`, for E2's candidate measurement), the reference and
soak profiles, BASE-J and the cassettes. The space returns when the owner empties the Trash.

### The owner's choices before the first open (Sat 2026-11-28, about 23:25 -03)

The plan's trial defaults (the guide, "Dois cuidados para o começo do teste") were put to the owner:

- **Autonomy:** he starts in "Sugerir" and changes it himself later ("Começar como Sugerir e eu altero depois"). A
  fresh profile opens in "Automática", so he sets it in Settings › Knowledge right after onboarding.
- **The daily cap of background Codex calls:** the app's own 800 stays ("Pode deixar 800"), not the plan's 200 for the
  first week. Nothing is changed in his profile. The cap meters only the Gardener's background calls on a
  subscription route; work he starts (an import, a question) is never refused by it.
- **The nightly run's hour:** 23:00 stays ("está bom").

## Findings and update points

Each finding of the trial, its severity (the plan's scale: 1 data loss, crash or a blocked journey; 2 a main journey
wrong with no workaround; 3 a workaround exists; 4 cosmetic), its fix and the update point that carried it to the
trial.

| # | Found | Finding (the owner's words) | Severity | Cause | Fix | Proof |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Sun 2026-11-29 | "Na Caixa de entrada, quando faço scrolling da lista ele pula de volta para o início da lista" | 2 (he could not triage a long list with the mouse; the arrow keys still worked) | the whole-rows snap offered only rest positions that keep the selected row in view, so 120 ms after a wheel scroll away from the selected first item the list returned to it; and the Inbox brought the selected row into view at every refresh of its items | `a87fb290`: a settle reads whether the selected row was scrolled out and the list stays released until the selection is wholly in view again, across refits and refreshes; the Inbox scrolls to the selection only when the selection moves. The Palette and "Resolvidas hoje" use the same hook | four tests of the settle and its memory; a DOM test that a refresh does not scroll (red with the old dependency list); J5 and `cmdk-latency` green on the built app, 0 misses. Not driven by a real wheel in a real window before the update: the owner's use confirms it |
| 2 | Sun 2026-11-29 | in Explore, over the topics and subtopics of the tree the cursor "continua com o de edição de texto" | 4 | the tree row is a `div` that a click opens and named no cursor, so the name's text gave the I-beam | `7b8d6c35`: `cursor-pointer` on a row that opens something, the default arrow on a status line | a class test on the row; a sweep of the renderer for other clickable non-button elements without a cursor class found none |
| 4 | Sun 2026-11-29 | on a Source's related sources: "deixar um link para expandir somente a explicação" (then: discreet, at the end where the text is cut with "...", "um ícone de + com bolinha"); and "Quando aceito ou rejeito a tela está indo de volta para o começo da tela" | 3 (the decision worked; he had to scroll back each time) and a request | the re-read after a decision put the loading line in the list's place, so the page lost its height and its scroll position; a row's two-line excerpt could be read whole only by opening all the evidence | `871b5089`: the read after a decision happens in place; a circled plus at the end of a text that is really cut shows the whole of it in the row, a circled minus puts the two lines back. My first reading built a link asking the model for an explanation; his next messages corrected it and it was removed before any commit | a DOM test file for the list (the plus only on a cut text, one row at a time; the rows stay while the re-read is on its way); dark 960 captures read closed and open, 0 contrast failures |
| 5 | Sun 2026-11-29 | "No explorar, se clico em um tópico, não esconda as notas daquele tópico na árvore" | a request against a recorded design (design record 5.3: the open topic folded its leaves into "N itens no painel") | by design since gate U2 | `261f95fd`: the fold is removed, the open topic lists its leaves like any open branch; the row's rendering, action and two locale keys go with it; the design record is amended | the open topic's rows equal the same branch's when it is not the open one; J0, J3 (both), the source deletion, J4 and J8 green on the built app, 0 misses |
| 6 | Sun 2026-11-29 | "Na jenal de Grafo há um deslocamento do grafo quando passo o mouse sobre uma conexão (estilo muda). Deveria ficar no mesm lugar." | 3 (the graph moved under the pointer; a hover was hard to aim) | the key under the canvas changes its lines with the emphasis (the bands' sentence goes, the emphasis sentence and the glyphs come), so it changed height; the canvas took the rest of the card, its resize observer fitted the picture again | the key lays both of its states in one cell, the other one unseen, unread and out of the tab order, so its height is the taller state's and a hover never resizes the canvas | a key test that both states hold their room and the state's own part comes first; the Grafo's 28 test files green; a dark 1440 capture at rest and with a table choice: the canvas frame and every dot in place (`.cache/f6/screens/f7-fix6`); J0, J3 read topic and J8 green on the built app (run `20261129T043641Z-f7fix3b`) |
| 7 | Sun 2026-11-29 | "Na janela de Ramo ao clicar na nota, não deveria mudar de posição, apenas mostrar as conexões com as notas ficando no mesmo lugar" | 3 | a pick rebuilt the outline: its connected notes were listed first in their topics, the first view's six notes fell to the floor of two, the columns stepped in for the arcs (at some widths the layout went from wide to compact), and the drawing rested on whole rows | after his choice ("Mesmas linhas"): a pick keeps the open topics, each one's listed notes in their order and the drawn root; a connection to a note not listed ends on the topic's "+k notas" row; the columns keep their x; the kinds' line above the drawing keeps its room; the picked row is held at its screen position while the read lands (design record amended) | model tests (same rows and order, every connection still drawn, the fill), a layout sweep 560 to 1440 px that every row keeps its x (red on the old layout: wide to compact), a DOM test that the rows and the picked row's screen position are unchanged (red on the old code: 14 rows against 11); a dark 960 capture before and after a click on a note: the six notes in their order, the picked row at the same height (`.cache/f6/screens/f7-fix7`); J0, J3 read topic and J8 green (run `20261129T043641Z-f7fix3b`) |
| 8 | Sun 2026-11-29 | "Em Mapa, tanto em Ramo quanto em Grafo, está resetando o Töpico ou Ramo para o primeiro da lista e não o que estava selecionado da Aba da Árvore" | 3 (opening the Map from the topic worked) | the lens switch carried only the Map's address scope, which a choice in the Árvore never changes; without one, Ramo and Grafo open the largest area | the Árvore tells the root the topic chosen in it (the selected part, else the branch opened alone or zoomed into; never the library's root or "Sem lugar"); a switch to Ramo or Grafo carries it, and the Árvore gets its own scope back, so its "aqui" stays where the person came from | unit tests of the rule; a DOM test of the switch Árvore → Ramo → Grafo → Árvore (red on the old code); J0, J3 read topic and J8 green (run `20261129T043641Z-f7fix3b`). Not driven in a real window from the Árvore: the owner's use confirms it |
| 9 | Sun 2026-11-29 | "Quando faço hover numa referência muito à direita o overlay abre para fora do viewport"; then "Está encostado demais com a borda do card" | 4 | a citation's hover card was placed at the marker and never moved back inside the panel that shows it | `05e2eb45`, `edf422eb`: the card is measured before paint against the nearest clipping ancestor's inside edge (its scroll bar left out) and moved left to keep 16 px from it | unit tests of the shift (inside, past the edge, wider than the area); the owner's check by hot reload |
| 10 | Sun 2026-11-29 | "No explorar, quando troco de nota ou elemento que já está aberto, a Árvore não deveria ser redesenhada novamente … e não deveria piscar"; then "ainda faz um flick como um redesenho que encolhe e expande" | 3 | a switch of the open note cut the topic's window anew around it ("Abrir tópico - mais x itens" again); and a row's name was fitted to 0 px until the size observer's first report, after the paint, so a row drew one line tall and grew | `0b50fad5`: the window stays while the new object is one of its leaves, only the mark moves; `a6e50eef`: the name is fitted to its box's width before the first paint (design record 5.3 amended) | store tests of the kept window; a DOM test that a label reports its two lines from the start; the owner's check by hot reload |
| 11 | Sun 2026-11-29 | "Gostaria que fosse possível fazer drag dessas linhas para aumentar ou diminuir as áreas laterais. Deixe o tamanho atual como mínimo … um valor mínimo razoável para a área central"; "Memorize os tamanhos que o usuário escolher" | a request | the sides had the tier's fixed widths | `ab8b144f`: the navigator's and the docked context panel's borders are drag handles (cursor, accent line, double click or Home resets, arrows ±16); the tier's width is each side's least, the top panel keeps 568, the context panel gives room back first; the widths are kept on this device (design record, the widths table, amended) | unit tests of the widths (least, floor, the joint give-back, storage); driven in the built app by `e2e/f7-side-drag.spec.ts` |
| 12 | Sun 2026-11-29 | after a topic change in Explore, dragging the navigator's border: "de repente fico com a tela toda em branco. Tenho que fechar e abrir a aplicação" | 1 (a crash of the window; the data were safe) | a leaf whose fit is not monotonic in width (two whole lines at the narrower width, one cut line at the wider) dropped its count, read the new state against the width measured before, took the count back, and so on in one synchronous chain until React gave up (error 185); `a6e50eef` had made the chain synchronous, the drag swept the widths that hit it | `12a94b8b` (a first pass that did not end it: a label reports its lines only once fitted) and `f040d77d`: the count's room is subtracted by the state the box was measured with; a row's line report keeps one callback | reproduced on a BASE-J clone by `e2e/f7-side-drag.spec.ts` (failed at the first topic on the old code, passes after); a DOM test that a label's first report is its count |
| 13 | Sun 2026-11-29 | "Agora que a parte direita pode aumentar, você pode mostrar mais tabs se couberem"; then "Agora está comendo. Faça testes reais" | a request, then 4 | three tabs at most; then the row's content was a flex item shrunk to the panel's width, so the fit always read "fits" and the last tab was cut | `efd9ff5b`: the row fills its width, one tab at a time into "Mais"; `ab48e9ab`: the row is not shrunk and the fit compares with the box's content width (design record 5.6 amended) | in the built app on a BASE-J clone, the context panel dragged through 12 widths from 320 to 620 px: three tabs + Mais at 320-340, four at 360-400, all six from 420, the last item inside the row at every width (`.cache/f7/scratch-tabs`) |
| 14 | Sun 2026-11-29 | "Deixe a ordem dessas tabs (e os atalhos) nessa ordem: Conexões, Evidência, Menções, Grafo, Perguntas e Histórico" | a request | the order was amendment A5's (Perguntar third) | `e11eca4e`: the one table behind the row, "Mais", the View menu and ⌥1-⌥6 is reordered; the row fills its slots in that order (design record 5.6 amended); the label stays "Perguntar" | key map, shell and tab row tests in the new order; J8 picks Grafo with ⌥4 |
| 15 | Sun 2026-11-29 | "Durante a busca e importação dos metadados de Livros quando estou criando um livro manualmente, mostrar um spinner para indicar quando está buscando dados." | a request | the catalogue lookup and a chosen record's import (its cover downloading) showed no sign of work | `2bbc758c`: the lookup's line turns a glyph (motion-safe) in place of the globe; a record being applied says "Importando os dados do registro…" with it | container entry and import tests; the owner's check by hot reload |
| 16 | Sun 2026-11-29 | a new book's composer: the notice under the text box ran into the box's focus ring (reported in the trial's other session) | 4 | the line under the editor started 2 px under the box, the ring reaches 4 px out; the boxed notice sat 10 px inside the ring's edges | `8693ca5e`: the line starts 12 px under the box, and the boxed notice bleeds as the text box does | measured in a scratch built app (12 px under, the box's x); import panel tests |
| 17 | Sun 2026-11-29 | "EU gostaria de poder ter várias fontes manuais em draft … coloque o botão para salvar draft ao lado do criar fonte … na janela de nova fonte manual, mostrar as fontes em draft … na lista de fontes de eu poder ver as que estão em draft e também abrir para continuar a edição" | a request against a recorded design (spec 3.13: one no-parent draft) | one draft key (`none`) for every no-parent composer, restored by any new entry | `34b5fa8d`: a draft per new manual source (`manual:<uuid>`; `none` kept as one of them); "Salvar rascunho" beside the primary; a new entry starts empty; the kept drafts listed under "Novo livro" and above the Library's sources, `memora://import?draft=<uuid>` continues one; "Descartar e sair" removes it (spec 3.13 amended) | composer and Library DOM tests; a scratch built app (two drafts, listed in both places, continued in place and from the Library); the composer journey's draft step rewritten for it |
| 18 | Sun 2026-11-29 | "EU adicionei um vídeo do youtube como nota com URL mas o app não baixou as legentas … preferencialmente na minha lingua, depois inglês e por úlimo na lingua que existir" | 2 (every video was stored without its transcript, from "Colar link" and the extension alike) | the transcript panel youtubei.js asks for answers 400 | `10e2ce84`: the transcript is read from a listed caption track (timedtext, json3) in the order content language, interface language, English, the spoken language, any; a person's captions before automatic ones; a failed track gives way to the next | youtube service tests; one live 200 read before YouTube refused this Mac (429); a live read through the app is still owed |
| 19 | Sun 2026-11-29 | "Quando for importar um vídeo e der esse problema do youtube bloquear temporariamente, avise ao usuário na aplicação com um popup e sugira salvar como rascunho e tentar baixar a legende mais tarde (providenciar um botão)" | a request | a 429 (YouTube refusing the address for a while) was silent: the video saved without captions | `42360ff2`: the read stops at the first 429 and says so; the composer opens a dialog offering "Salvar rascunho" or "Continuar sem legenda"; a video with no "## Transcript" gets "Baixar legenda", which reads again | import and youtube tests; a scratch built app against live YouTube while it refused this Mac: the dialog, the draft kept and continued, "Baixar legenda" asked again |
| 20 | Sun 2026-11-29 | "Na extensão pedi para capturar a página do vídeo youtube que estava aberta e ele não capturou a transcrição … Não seria melhor capturar a transcrição na página?" | 2 | the desktop read the captions itself and YouTube refused this Mac, while its own page still showed the transcript | `1cc436c3`: the extension presses the description's "Show transcript", reads only the lines drawn after the press, closes the panel it opened, and sends them as an optional `transcript`; the desktop uses a page transcript as it is (`transcriptOrigin youtube_page`) | extension tests (an injected reader on page fixtures: stale lines never read); live YouTube pages in a browser: 83 pt-BR lines in 0.8 s, the right video after a move in the tab; a capture through his Chrome is still owed |
| 21 | Sun 2026-11-29 | "Nas notas de vídeo, onde há a transcrição … os textos vem sem pontuação nenhuma e os parágrafos quebrados. Coloque um botão … para ajustar a transcrição (use o modelo de escrita) … Tudo isso sem mudar o conteúdo do texto" | a request | a transcript read from captions or a page has no punctuation and breaks at the captions' lines | `d20253fd`: "Ajustar transcrição" beside "Editar texto" on a video with a transcript; passages of whole paragraphs go to the writing model (catalog prompt `transcripts.tidy`); each passage is rebuilt from its spoken words, taking from the answer only a kept word's case and the punctuation and breaks after it (under 90 % kept leaves it as it was); saved through the text editor's save (versions, conflicts, the notes' update offer) | the rebuild and service tests; source-edit DOM tests; a scratch built app: the button in place, a real call reached the writing model and its stale sign-in's 401 was named. A tidy by a live model is still owed |
| 22 | Sun 2026-11-29 | "É normal ficar em 90%?" ("Conexões verificadas", with "Sua biblioteca está em dia" and nothing running) | 3 (a wrong "up to date" while an import's notes waited) | a read-only query on his profile (his word): all 74 notes were matched; the 90 % was an import's new notes waiting about six minutes behind the knowledge graph for their connection check, while the Activity panel counted only the Gardener's kinds | `6c4f7bb3`: while an import's stages before the check run and notes wait, the status is running and says "Importação em andamento: N notas novas aguardam a verificação de conexões"; the shares are read again when an import starts or ends. `8b7aa1de` (the gap found on the way): a current note left with no connection check is queued again by an idle sweep (design record 5.8 amended) | status, sentence and service tests; the sweep's repository, service and trigger tests; J-idle and J2 on the built app |
| 23 | Sun 2026-11-29 | "Na tela de Mapa, no grafo, o painel direito ficou sem função. Poderia ser escondido, não?" | a request | the Map's lenses put no object in focus (a dot's details show in the Map's own readout), so the context panel only said "Nada em foco" | `09fd4fc3`: the context panel is left out while the Map shows only its own surface; a note opened from the Map brings it back; its keys do nothing meanwhile (design record 5.6 amended) | context-model tests; a scratch built app (Árvore and Grafo full width; the panel back with a note, gone again after it closed); `f7-grafo-keep` |
| 24 | Sun 2026-11-29 | "Quando no grafo e eu clico para abrir uma nota, se cancelo para voltar o grafo ele faz reset e se redesenha novamente … para não ficar piscando nem mexendo nem mudando de zoom ou posição" | 3 | a note opened from the Grafo folds the Map to its compact list, which unmounted the Grafo: closing the note read the branch again, laid it out anew and fitted the camera | `6a88dbf3`: the Grafo stays mounted and hidden under the compact list; its canvas ignores the hidden frame (no fit, no respacing) and, shown again at the size it had, is only drawn again (design record 5.1 amended) | a DOM test that the lens is the same element across the fold; a scratch built app (zoom and pan, a note opened and closed: the same element, the same picture; a blank canvas found on the first check, fixed); `f7-grafo-keep` (run `20261130T030507Z-f7batch2e`, pass; its first runs found the chosen note's name moved to the other side, because the hidden canvas planned its names for an empty frame and the plan was remembered: fixed in the batch commit, names are not planned while hidden) |
| 25 | Sun 2026-11-29 | "quando clico ou faço hover numa nota, gostaria que fosse possível com o mouse … abrir a nota … centrar na nota … se centro na nota, quando clico o botão back do mouse ou o ESC deveria voltar ao grafo … sem perder o contexto do grafo"; his choice: "Fica como está mas se clico com o botão direito na nota ele centra na nota." | a request | centring sat in the "Escopo" menu; it replaced the Map's address with no way back, and the branch's lens was unmounted | `c93535b8`: a right click on a note centres the Grafo on it; Back (the mouse's button, the shortcut) and Esc (when nothing in the dial takes it) step back along the Map's centring trail; the branch stays mounted beneath, so it returns with its layout, zoom, position and chosen note (design record 5.1 amended) | a DOM test of centre, Esc, centre, Back (the choice kept); a scratch built app over CDP (right click, Esc, the mouse's back button: the same picture); `f7-grafo-keep` (run `20261130T030507Z-f7batch2e`, pass: the canvas's pixels equal across the note, Esc and Back) |

### Update point 1 (Sun 2026-11-29, 00:08 to 00:11 -03): `7e3dcc86` → `7b8d6c35`

On the owner's word ("pode atualizar"), with his Memora closed (no process of the trial worktree, no
`postmaster.pid` in the profile):

- **Backup of the trial profile, restore-verified:** `scripts/legacy/backup-references.ts --base memora-teste
  --profiles-root /Users/marcosbellezi` (the volume is case-insensitive; the tool takes lowercase names): an APFS
  clone, a dump (`database.dump`, 3,655,885 bytes, sha256 `dfda6abefe4b…`), the dump restored into a scratch cluster
  and compared (0 differences, 0 problems; 5 sources, 37 chunks, 57 notes), `pg_control` fingerprints equal before
  and after (`304c500f6c97…`), a cold copy, `runMigrations` on the restore 69 → 69. Files under
  `.cache/f6/scratch/backup/memora-teste/` and `.cache/f0/scratch-f6-backup-memora-teste/` (left stopped). No remote
  call is made by the tool.
- **No migration** between the two commits (six renderer files), so no gate M rehearsal.
- **The trial worktree** moved to `7b8d6c355bfcd9e8373108fb94caed3fb3e85d9b` (`git checkout --detach`, `npx tsc -b`
  clean). A start through the launcher on a scratch profile showed the window and stopped cleanly.
- **The nightly runner** was stopped (SIGTERM, "the runner ends on SIGTERM"), its worktree checked out at the same
  commit, `provision.ts --check` "ok" (no lockfile, `native/` or cassette change: no re-provisioning), and started
  again at 00:11 with `--commit 7b8d6c35…`. No night had run on `7e3dcc86` in F7; the first F7 night, Sun 11-29
  23:00, measures `7b8d6c35`.
- The owner opened the app on the fixed build at 00:11.

`check:changed` on the batch of findings 4 and 5 ran every test related to the locale files beside the owner's open
Memora and read one red, `changeSetFlowsCost.sidecar.test.ts` (the load-dependent ratio of D89, 60.7 against 40); run
alone it passed 3 of 3. No file of the batch is on that test's path.

### Update point 2 (Sun 2026-11-29, 00:57 to 01:01 -03): `7b8d6c35` → `261f95fd`

On the owner's word ("pode atualizar"), his Memora closed:

- **Backup of the trial profile, restore-verified** (the same tool; update point 1's backup moved to the Trash
  first, the tool refuses existing targets): dump 3,742,009 bytes, sha256 `711b5398e3e1…`, 0 differences, 0
  problems, fingerprints equal (`9db929dc458f…`), `runMigrations` 69 → 69.
- **No migration** between the two commits (the renderer, five locale files, a design record).
- **The trial worktree** at `261f95fd6da60064a261f25f5e5c21a371c74996` (`tsc -b` clean); a start through the
  launcher on a scratch profile showed the window and stopped cleanly.
- **The nightly runner** stopped, its worktree at the same commit, `provision.ts --check` "ok", started again at
  01:00 with `--commit 261f95fd…`. The first F7 night, Sun 11-29 23:00, measures `261f95fd`.


### Update point 3 (Sun 2026-11-29, 01:38 to 01:42 -03): `261f95fd` → `6422d9b7`

On the owner's word ("Pode atualizar"), his Memora closed (no process of the trial worktree, no `postmaster.pid`):

- **Backup of the trial profile, restore-verified** (the previous one moved to the Trash first): dump 3,781,206 bytes,
  sha256 `aefc91534156…`, restored and compared (37 chunks, 57 notes on both sides), `pg_control` fingerprints equal
  before, during and after (`71c473abb2e6…`), `runMigrations` on the restore 69 → 69.
- **No migration** between the two commits (renderer and docs).
- **The trial worktree** moved to `6422d9b7577dc714bf08493d2cece519254f1e6d`, `npx tsc -b` clean; a start through the launcher on a scratch
  profile reached "Database status: ready" with its window and was stopped. The nightly runner stays paused.

Also that night, outside the product: the owner chose the logo "Livro-árvore" (candidate 4 of five SVG candidates in
`.cache/f7/logo/`), with "Laço" kept as the alternative; the launcher on his Desktop carries it. The app's own icon
is not changed yet.

### Update point 4 (Thu 2026-12-10, 17:05 to 17:15 -03): `b6331b3b` → `cf68bf2d`

On the owner's word ("Atualize a cópia de testes"), his Memora closed (no process of the trial worktree). It carries
the formula OCR (`eb94e2d9`, migration 0069) and the source figures (`cf68bf2d`: crops of pictures, tables and
formulas kept with the source, the reader's images and KaTeX, "Modo leitura"):

- **Backup of the trial profile, restore-verified** (the previous one and its record moved to the Trash first): dump
  12,320,516 bytes, sha256 `cc99ae3cf8e2…`, 0 differences, 0 problems, `pg_control` fingerprints equal
  (`f0dcf895dbe3…`); 7 sources, 173 chunks, 88 notes.
- **Migration 0069 rehearsed on the restore:** `runMigrations` 69 → 70, no error. His next open applies it.
- **The trial worktree** at `cf68bf2d4309df08418b65f5dde604c70281c96d`, `npx tsc -b` clean, i18n rebuilt; `katex`
  0.19.1 cloned into its `node_modules` (the lockfile changed); the MLX helper swapped to `d8a670d8…` (the `ocr`
  command; the old `7c390032…` kept in `.cache/f6/t245/`), so his next open re-validates the ranker.
- A start through the launcher on a scratch profile reached "Database status: ready" with its window and was
  stopped. The nightly runner stays paused.
- **17:25, then to `ab3f607a`** ("Reconverter do original" on the Source page, so his PDFs imported before the
  crops can be converted again): no migration, no dependency, no native change; the trial checked out at `ab3f607a1c4a1f7b1dead75340b3f736840c9cff`,
  `npx tsc -b` clean, i18n rebuilt; the 17:05 backup still holds (his app stayed closed).
- **18:35, then to `75790cd6`** (figure notes: a kept picture described by the writer, else its read text):
  no migration, no dependency, no native change; the trial checked out at `75790cd6c3ada278dd5036f685991091bb7803bc`, `npx tsc -b` clean, a
  start through the launcher on a scratch profile reached "Database status: ready" with its window; the 17:05
  backup still holds.
- **18:55, then to `09230cdd`** (a page read by its address keeps its pictures): no migration, no dependency,
  no native change; the trial checked out at `09230cdda8806d75098a68d2eb5cd1ee4d04770a`, `npx tsc -b` clean, the launcher start on a scratch
  profile reached "Database status: ready" with its window; the 17:05 backup still holds.
- **then to `507a0933`** (the onboarding waits for the ranker's announcement; check:changed runs the timed
  tests alone; a captured page keeps its pictures, its own site's read by the extension with the browser's
  session): no migration, no dependency, no native change; the trial checked out at `507a0933da4ed7a8f83c3c99463ac927ccc4ccbc`, `npx tsc -b`
  clean, the launcher start on a scratch profile reached "Database status: ready" with its window; the 17:05
  backup still holds. The Chrome extension he uses must be rebuilt and reloaded to send pictures.

### The Atlas lens (the owner's request, Mon 2026-11-30, 00:07 -03)

The owner, with the F6 design page's flat Atlas preview and the 3D mockup's relief beside each other: "Vamos voltar a
implementação do Atlas, na versão terreno com a versão 3D de relevo. Não implemente a cidade. Não acho problemático
por enquanto que ele fique mudando muito como você justificou." So the Map has a fourth lens, **Atlas**, in the build
under trial. What it is and what it is not:

- **The layout is the 3D map spike's** (`map3d-atlas/v1`, `docs/spikes/map3d-f6.md` §2.2): territories from the topic
  tree (a weighted Voronoi treemap), each note inside its own topic's territory by its embedding. Its nine modules
  moved from `scripts/spikes/map3d/layout/` to `apps/desktop/src/main/services/atlas/layout/` (the spike's files
  re-export them, its tests still run on them). **The spike's NO-GO on stability stands and is not solved:** the
  product computes a full layout on every opening and stores none, so the map is the same for the same tree and
  changes when the tree does. No update path (`U`), no stored layout, no Cidade.
- **The read** `topics.atlas` (`app:topics:atlas`, `shared/ipc-topics-atlas.ts`): read only, no AI, no migration.
  Main reads the live topics, their hues, the current notes at their primary placement and their stored vectors
  (`packages/db/src/repositories/topicAtlasRepository.ts`), lays them out in a worker thread (`atlas-layout`, the
  vectors transferred) and answers polygons, note positions, each note's density and a 256 × 256 height field.
- **The lens** (`workspace/destinations/map/atlas/`, `three` `0.187.0`, the one new dependency, MIT): the land as a
  lit height mesh painted with the territories, contour lines, borders draped on it, one dot per note (a new one
  larger, in the accent colour), names placed without overlap, "Plano" and "Relevo" as one geography (the relief
  rises and the camera tilts), a panel that says the library in words (areas with their counts, the territory under
  the pointer, "Abrir o tópico"), the full-window layer, the arrows, + and - on the keyboard. A click on a territory
  chooses it and flies to it, a double click opens its topic, a click on a note opens the note.
- **The relief in the lens is the spike's variable shown at two scales** (my choice, not the spike's registered
  drawing): the read's broad field stretched between its 10th and 95th centile, plus a hill per note as high as the
  note's density, on a low base inside the coast, 0.15 of the map's side at most (the spike registered 0.08).
- **Proof:** the layout's own tests (26) through the re-exports; the read and its assembly on a synthetic tree
  (`topics-atlas-ipc.test.ts`); the lens's arithmetic and states (`atlas-model.test.ts`, `AtlasLens.dom.test.tsx`);
  the screens tool's `map-atlas` at 960 and 1440, dark, with the layer check; and the journey `e2e/f7-atlas.spec.ts`
  on a BASE-J clone in the built app (run `20261130T033455Z-f7atlas`: the read through the worker, the WebGL
  drawing, flat and back, an area chosen, its topic opened). That journey found one defect before delivery: a
  theme change rebuilt the scene on a canvas whose context had been given up; each scene now has its own canvas.
- **Not done, owed with the settle batch:** `check:changed` over the batch, the light theme judged on captures, a
  critic's pass on the design (the owner judges it in use first), the 30,000-note cost in the app (the spike measured
  2.9 s for the layout alone), a design record entry beside §7.5 of `docs/design/f5-workspace.md`. The nightly
  runner's worktree needs `npm ci` before its next start: `package-lock.json` changed.

**The Atlas after the owner's first look (Mon 2026-11-30, about 01:00 -03).** Two findings against the two
references he approved: "A versão 2D não está como nessa tela" (the F6 design page's cell map, design record §5.4)
and "A versão 3D também está diferente, não mostrando as conexões quando seleciono uma nota" (the 3D mockup).

- **A choice on the map** (`1c515624`): a click chooses, a double click opens the page. A chosen note shows its
  relations (`objects.neighborhood`) as arcs in each kind's colour to the related notes that are on the map, their
  titles pinned beside them, and as rows in the panel with the kinds counted; a chosen topic shows its size, its
  largest topics (or its central notes), its neighbours (`topics.page`) as arcs and bars. A topic search is in the
  Map's header row. My first build opened the note on a click and drew no relation: I had built from the still
  image and not read the mockup's behaviour.
- **"Plano" is the cell map** (`atlas-cells.ts`, `AtlasCells.tsx`): one hexagonal cell per note on a 2D canvas, the
  areas' and topics' borders, a coast with its halo, the scale's four steps (each names one level more; + and −
  change it), the key, the areas as a table with their notes and the week's arrivals, the headline naming the area
  that grew most. **The cells are laid on the relief's geography, not on the preview's Gosper curve:** each note
  takes the free cell nearest to its own place, topic by topic, and gaps the land closes in are filled from its
  shore, so an area sits where it sits in "Relevo" and the two views are one map. A note new this week is a smaller
  accent cell inside its own (the preview filled the whole cell): a library that is all new, as the owner's is in
  its first week, would otherwise be one colour. Not built: the session's numbered trail, the notes near "you are
  here" at step 4 (the pin itself is drawn when a topic is open beside the Map).
- **Proof:** `atlas-cells.test.ts` (one cell per note, deterministic, no gap, borders, the scale's steps),
  `atlas-selection.test.ts`, `AtlasLens.dom.test.tsx` (the flat panel's words), screens `map-atlas`,
  `map-atlas-note`, `map-atlas-topic` dark at 960 and 1440 in both modes, and the journey on a BASE-J clone in the
  built app (run `20261130T042513Z-f7atlas`: flat with its scale and table, an area chosen, a central note chosen
  with its relations, the topic opened). The journey found the lens's colours not following a theme change (fixed).

**The Atlas, two findings of Mon 2026-11-30, 19:15 -03.** (1) "No mapa 3D, algumas notas são difíceis de clicar,
você passa o mouse sobre elas mas não acha a hit box." The pointer read a note by the land under it: a ray settled
on the land by a few level-plane steps (not always its first meeting with a slope), then the nearest note within a
reach measured at the camera's target, so a note on a slope, near the camera or in a turned view was missed. A note
is now read on the screen, where its dot is drawn (`AtlasScene.noteAt`: every dot projected, its own drawn radius
plus 6 px of grace), and the land under the pointer by a real march along the ray. The journey points at every
accent dot it finds on the canvas's picture in three views (whole, near, turned): on the old code 20 of 138 were
not read as notes (all in the near and turned views), on the new one none (run `20261130T222045Z-f7atlas`).
(2) The arcs of a chosen note or topic are drawn out from the chosen end, all together, in 650 ms (the mockup's
motion; none under reduced motion), on the relief and on the flat map.

**The Grafo's and the Atlas's names (the owner, Mon 2026-11-30, 19:26 -03).** "Em repouso, deixe as 20% com mais
conexões. Se segurar a tecla shift, mostra o nome de todas as notas visíveis na tela (coloque lembrete da tecla,
assim como o clique com botão direito que centra a nota). No mapa (Atlas) 3D e 2D, faça o shift também mostrar. Se
clico shift no grafo, ele cria uma borda azul em volta do grafo. Dá para desligar esse comportamento no grafo e no
mapa?"

- **At rest the Grafo names a fifth of the notes on screen**, the most connected first (`branchConfig.restShare`
  0.2; it was the three most connected, `restLabels`), each title still whole or not drawn (T233 round 3c stands).
- **Shift held asks a name of every note on screen** (`BranchLabelFrame.all`; the Atlas's relief and cells the
  same): as many as find a place without covering a dot or another name, a title cut where it must be. On the Atlas
  a note's name may stand on any of the four sides of its dot (`placeLabels`, `beside`). It is "every note that
  fits", not every note: 13 of 17 on the journey's branch.
- **The reminders:** the Grafo's key says "Shift pressionado: o nome de todas as notas" and "clique direito:
  centra na nota"; the Atlas's panels say the Shift line under their hint.
- **The blue edge was the focus ring:** `:focus-visible` turns on with any key pressed on a clicked chart, a lone
  Shift included. The Grafo's canvas and the Atlas's two drawings now draw their ring by `data-keyboard`
  (`lib/keyboard-ring.ts`, `focus-ring-keys`, `focus-ring-keys-inset`): set when the focus arrives by the keyboard
  or a key that is not a lone modifier is pressed on the chart, cleared by the pointer. Tab and the arrows still
  show the ring (the journey reads both).
- **Proof:** `branch-labels.test.ts` (the fifth at rest; Shift names at least as many, under the same no-overlap
  rules, on the density fixtures), `atlas-model.test.ts` (a name takes another side), journeys
  `e2e/f7-grafo-names.spec.ts` and `e2e/f7-atlas.spec.ts` on a BASE-J clone in the built app (run
  `20261130T223501Z-f7atlas`). Found on the way: `screens.test.tsx` had been red since `1c515624` (the two Atlas
  selection screens named an implementation they did not import); I had run the workspace folder's tests and not
  the renderer's. Fixed here.

**The Grafo's key says each thing once (the owner, Mon 2026-11-30, 19:41 -03: "Tem legenda duplicada.
reorganize").** With "Como ler" open, the kinds and the dashed line stood twice (in "Como ler" and in "Tipos de
conexão"), and so did the colour clause beside the choice's line. Now: "Como ler" holds the picture's marks only
(the line, the arrow, the dot's size, the tiny dot, and at rest the clause that says what a choice does); the kinds
with their glyphs and the dashed suggestion are in "Tipos de conexão" alone; with a choice made, only the line in
view above the topics says what the canvas shows; Shift and the right click are a titled group of their own,
"Atalhos", in view on the notes view (they had been two more items of "Como ler"). `KeyShows.glyphs` is gone (the
kinds group lists every kind of the branch). Also: the charts' keyboard mark is now the app's own reading of the
last input (`focusedByKeyboard`: a key that is not a lone modifier, until the pointer is used), so a canvas focused
by a click, or by the app after one, while Shift is held shows neither the ring nor the keyboard hint. Proof:
`branch-key.test.tsx` (each thing once), the renderer's tests (6,235), the screens capture of `map-relations` dark
at 1440; the journey could not run (the owner's Memora was open).

### Findings of Thu 2026-12-03 (00:00 to 01:20 -03)

| Found | Finding (the owner's words) | Severity | Cause | Fix | Proof |
| --- | --- | --- | --- | --- | --- |
| 00:05 | "Eventualmente os itens da árvore que estão "Sem lugar" vão parar em uma categoria ou vão ficar indefinidamente ali" (12 notes in Unsorted on his trial) | 3 (the notes were readable, never placed) | leaving Unsorted was charged as churn once its items were older than a day, so no move paid; and the audit never sent the root to REBALANCE | `0bbbcf64`: leaving Unsorted is never churn; the audit flags the root once it holds `directItemsSplitAt` (8) movable items (rules/knowledge.md) | `repair.test.ts`, `topic-audit.sidecar.test.ts`; a read-only in-memory probe on his tree: +21.7, one new leaf for the 12 notes. Takes effect when the app is reopened (main process) |
| 00:30 | the Grafo's key: "A linha Tópicos não deveria aparecer quando só existe um tópico … ela e os tipos de conexão deveriam estar dentro de Como ler … atalhos deveriam usar símbolos das teclas" | 4 | the key's groups as built on 11-30 | `78d64822`: no topics group for one topic; topics and kinds inside "Como ler"; ⇧ and the right click as keycaps | `branch-key.test.tsx` |
| 00:40 | "A tecla shift no app fica mostrando linhas azuis em volta de áreas da interface"; then "Não quero esses contornos em áreas. Apenas quando é foco em campo para digitação" (he chose: areas only, controls keep the Tab ring) | 4 | Chromium's `:focus-visible` counts a lone modifier and the arrows on a clicked area as keyboard use | `771a7523`: a lone Shift lights no ring (`data-pointer-focus` on the root); `8cd07e5f`: areas (panels, charts) draw no ring at all, controls keep the keyboard's (rules/frontend.md) | `keyboard-ring.dom.test.ts`; the owner's check by hot reload |
| 00:50 | "o botão back do mouse … a tecla backspace do teclado não está tendo o mesmo comportamento" | a request | Backspace was not bound | `9112c759`: a Backspace nothing else took goes back (never in a field, a dialog or a menu; the Inbox keeps its remove) | `window-navigation.test.ts`, `inbox-keys.test.ts` |
| 00:55 | a chosen note in the Grafo: "essa informação da tabela não faz muito sentido. Pode remover … coloque o resumo e o texto da nota … mais alguma informação sobre a conexão"; "Quando não há nenhuma nota selecionada … a tabela pode aparecer" | a request | the readout had only the branch's own data | `4f91d00b`: with a note chosen, no table; the note's summary and folded text (`notes.page`) on top; each connection says its state (suggested with confidence, kept) and its explanation in two lines | `note-details.dom.test.tsx` (10) |
| 01:11 | "Estão aparecendo alguns códigos" (`<note-ref>` in a connection's explanation) | 4 | the explanation was shown raw | `db53375f`: the tags read as the Note page reads them ("esta nota", the other's quoted title) | `note-details.dom.test.tsx` |
| 01:13 | "No Atlas, algumas conexões não chegam no destino" | 3 | three.js caches an instanced geometry's instance count at its first draw: a later selection with more arcs than the first drew only the first count; the topic outline the same | `84180c87`: each selection gets a new geometry (the old one disposed) | the arithmetic; the WebGL drawing is owed to the Atlas journey |
| 01:17 | "Coloque essa explicação da altura no Como ler do Atlas (de forma resumida e colapsável)" | a request | the relief's height was explained nowhere | `5e2bff32`: a folded "O que é a altura" in the panel's "Como ler" | `atlas-panel.test.tsx` |
| (batch) | `check:changed` red on `scripts/nightly/runlog.test.ts` N1 | 4 (a test only) | a date bomb: the fixture's progress file kept the real mtime, and recover takes the later of heartbeat and mtime; from 2026-12-03 02:30Z the real clock passed the fixture's | the fixture sets the file's time to its last heartbeat, as the sibling `recover` fixture does | runlog tests (83) |
| (batch) | `check:changed` red on `cjs-shim-safety.test.ts` | 4 (a guard only; the bundles still built, a real import being the last match in each chunk) | three comments of `8b7aa1de` and `6c4f7bb3` (11-29) said "the import's …", which electron-vite's import expression takes for an import statement | the comments reworded ("of an import") | the guard test |

**The batch's journeys did not run (Thu 2026-12-03, 01:36 -03, run `20261203T043553Z-batch1203`).** The global
setup built BASE-J and stopped: the base missed 10 cassette calls (8 embeddings of topic label words such as
"curva, replicação, esquecimento", 2 structured outputs). These are the topic tree's naming of new topics: with
`0bbbcf64` the audit now hands BASE-J's Unsorted to REBALANCE, which makes topics the recorded take never saw. The
behaviour change is meant; the cassette `journeys-f6` must be recorded again (R4: a record run through the real
Codex sign-in, the owner's word needed). Until then no journey on BASE-J can run; the batch rests on
`check:changed` (17,420 tests green after the two fixes above).

**The cassette recorded again and the journeys run (Thu 2026-12-03, 01:44 to 02:47 -03, the owner's word: "faça
login no codex, grave o cassete e rode as jornadas agora").** A new Codex sign-in through the app's own connect on a
clone of `env-g-m2b` (14,400 min, to Sun 12-13 about 01:45 -03); the record credential exported (mode 600, outside
the repository). Record `20261203T044511Z-rec1203`: J1, J2, J3, J4 and J0's second source passed, 9,270 live
tokens (Codex only, no paid route, no secret in the take), promoted (1,804 entries). J8 failed there on its own
step 3 (it read the table for a chosen note, which today's `4f91d00b` replaces by the note's reading); the journey
now reads the note's summary and its connections in the readout and the table back for a relation; its record
pass (`-rec1203b`) passed with 0 live tokens. BASE-J builds in two forms from run to run (a deep tree, or a flat
one, 2 of 7 builds today); the flat one asked a local reranking call no take held, recorded by `-recflat1`
(2 entries, 0 remote tokens) and promoted (1,806 entries).

Replay `20261203T053920Z-batch1203f`: smoke, F7 Atlas, F7 context tabs, F7 side drag, F7 Grafo names, J5 inbox,
J5 readback and J8 passed. Two did not:
- **F7 Grafo keep:** its dot finder aimed at a topic's area (the areas wear their topic's hue, darker); it now looks
  for bright filled discs and finds the note. On that note, the most connected of the branch, already chosen, the
  double click chose one of its connections instead of opening it: the emphasised lines are drawn over their
  note's dot. Not yet ruled whether the product or the journey is to change.
- **J0 second source:** 2 cassette misses (1 embedding, 1 structured output) on a 10-topic BASE-J: the second
  source's topic naming differs with the base's form. Needs a record pass on that form.
`f7-grafo-names` was updated to the keycap key and to areas drawing no ring for the keyboard either (the owner's
choice); `j8-map-relations` to the note's reading.

**Both closed (Thu 2026-12-03, 03:00 to 03:37 -03, the owner: "Sim, corrija").** The Grafo's double click was not
taken by the lines: a probe showed the picture still easing into place while the journey read its dots (the same
note at x 520, 550 and 536 in three reads), so the click fell where the dot had been. Sigma already picks a dot
before a line; the canvas change I first made (a dot-first hit test) fixed nothing real and was not kept. The
journey now lets the picture settle (`stableShot`) before it aims. J0's second source: four record passes
(`-recj01` to `-recj04`) built the 11-topic base each time and served everything; the 10-topic form did not come
back. Replay `20261203T062927Z-batch1203g`: **10 of 10 green** (smoke, J0 second source, F7 Atlas, context tabs,
Grafo keep, Grafo names, side drag, J5 inbox and readback, J8). The new Codex sign-in was copied into the six bases
that held the previous one (the owner's word; backups `ai-secrets.json.pre-sync-1203`); the sign-in clone went to
the Trash.

### The living graph (the owner's request, Thu 2026-12-10, 00:45 to 07:00 -03)

The owner: "Deixe os gráficos mais 'físicos', possibilitando puxar nós com o mouse e reposicionar (com efeito
elástico e físico, com inércia, elasticidade etc). O grafo deve se estabilizar em novas posições que eu deixo";
"Crie uma versão que mostra todos os ramos, com cores para separar, fazendo LOD e alpha blending"; "Crie também uma
versão 3D globular com clusters e que dê para navegar com a câmera"; in every version a click keeps a note, its
connections and neighbours and fades the rest. During the night he added: the level-of-detail changes must be
smooth; the globe is the whole spherical volume, not a surface, and has no outline; the turn must keep the ball
centred; smart filters "como existe no Obsidian"; a search bar on the app's own search engine whose results stay
lit while the rest fades exactly like a selection.

What was built (commits `e54c4555`, `c3f79718`, `85bd3ece` and the closing one):

- **The Grafo has three scopes** (`workspace/route.ts`: `relations`, `web`, `globe`; the "Ver" switch in the Map
  header, the last one used kept per device): "Um ramo" (the Sigma canvas), "Todos os ramos" and "Globo 3D" (one
  lens, `map/library/`, one scene: switching between the two morphs, nothing is rebuilt).
- **The read** `relations.library` (`app:relations:library`, `shared/ipc-relations-library.ts`): read only, no
  AI, no migration. Live topics below the root with their hue and area, current notes (topic, degree, creation
  instant, own source) and the shown relations among them with the branch read's own visibility and order;
  6,000 notes and 24,000 relations by default, 20,000 and 60,000 at most, the cut said in words. 10,012 notes and
  32,016 relations answer in about 105 ms.
- **The layout** (`components/graph/living/`: `physics.ts`, `seeds.ts`, `worker.ts`, `client.ts`): a renderer Web
  Worker, `d3-force-3d` 3.0.8 for the integration, links and position forces, a first-party typed-array
  Barnes-Hut for repulsion and collisions. A pulled note trails the pointer on a spring, its neighbours swing, a
  dropped note lands exactly under the pointer and is pinned there (a flick carries it at most 48 px); pins are
  presentation state in browser storage. In the plane the ramos settle as separate bodies; in the globe they are
  packed into one round filled ball (60 directions within ±7 % at 74 notes, ±2 % at 5,000). 5,000 notes and
  15,000 relations tick in 6 ms (2D) and 10.5 ms (3D).
- **The scene** (`scene.ts`, `gpu.ts`, `shaders.ts`, three.js): notes as instanced discs from one positions
  texture; in the plane each ramo is a contoured territory in a colour of its own (`area-colours.ts`: variants
  inside the six hue families, ΔE2000 ≥ 12, ≥ 3:1), one bundled arc per linked pair of ramos at the overview that
  cross-fades into the single relations with the zoom, names by a budget that grows with the zoom and the frame;
  in the globe volumetric clouds per ramo, depth by size and fog, a first-show turn, an orbit that turns the ball
  about its own centre, a flight through the volume with edge waypoints. A chosen note, a focused ramo and a
  spotlight (a search's results, a preset) keep their set whole and recede the rest; relation kinds wear their
  glyph as well as their hue. 5,000 notes draw in 8 ms (plane) and 11 ms (globe) per frame at 1440×900 @2x.
- **The panel**: the search on `search.omni` (full mode; results listed, lit in the picture, "Só os resultados"
  as a filter), presets (bridges between ramos, most connected, no connection, with suggestions, new), kinds of
  connection, minimum connections, an eye per ramo, a focused ramo's links with the others, display and
  arrangement groups, the chosen note's readout with a neighbourhood of one or two steps.
- **The branch canvas** (`map/relations/`) takes the same hand: its designed picture is an elastic net
  (`branch-elastic.ts`, the living physics with rest lengths and anchors), nothing moves until a note is pulled,
  the pulled note stays, "Soltar notas fixadas" brings everything home. Its pick-only edge program no longer
  raises a GL error on every draw.
- **Rules changed** (`rules/frontend.md`): the living graph blends by alpha and recedes by fading (the opacity
  guard exempts exactly `components/graph/living/` and `map/library/`); the Grafo opens on one branch and its
  whole-library views are bounded by the read's limits and by level of detail; pins are presentation state.

How it was judged: two pairs of independent critics on captures (an information designer and a product design
lead each time, bar 4 of 5). First pair: 2 to 3.5. Second pair, on the reworked build: "Todos os ramos" 4, 4, 4,
3.5 (useful, beautiful, intuitive, professional), the globe 3 to 3.5, verdict "ship after the MUSTs"; their
MUSTs (light theme colours, fit, framing a selection, the globe's depth cues and orientation, one control
language in the panel) were then built and seen by the orchestrator, not scored again by a third pair.

Proof: 4,035 renderer, i18n, contrast and screens tests; the screens check of the lens's surfaces in both themes
and widths; the journey `e2e/f7-grafo-vivo.spec.ts` on a BASE-J clone in the built app (run
`20261210T093327Z-vivo5`: the real read in 5 to 8 ms, the real worker under the CSP, pins kept across a restart,
the morph, the orbit, the branch drag, zero console and GL errors, frames at 8.4 ms mean), with `f7-grafo-keep`,
`f7-grafo-names` and `j8-map-relations` green beside it. The journey's search runs in quick mode (no cassette
holds a query embedding).

Open: `f7-atlas` is red on a borrowed base whose notes are older than a week (its dot finder looks for "new"
notes); BASE-J cannot be rebuilt without a record run (12 cassette misses), the owner's word needed. `npm run
ratchet` fails on `rendererPollLoops` in `components/onboarding/onboarding-controller.ts` (the first-run change
of 12-07, not this work). The globe with a library of about 70 notes is sparse; the wheel's step is the branch
Grafo's and takes the eye from the whole ball to its inside in one mouse notch. Not built: saved views, a path
between two notes, a time axis, undo of a drag by keyboard.

Later the same day (the owner, 11:30 -03): the Grafo is the Map's first tab and the lens a new workspace
opens on, with the whole library as a globe (`mapDefaultLens`, `defaultGraphScope`; the tree of design record
§7.5 `#map` is now the second tab); "Exibição" starts at names as the scene's, notes at 70 % and lines at 200 %
(`libraryDisplayDefaults`); and what the person leaves is what opens next: the lens with the stored workspace
(the root's address, as before), the Grafo's scope under `memora.map.graph.scope`, and "Exibição" under
`memora.map.library.display.v1` (`library-display.ts`, presentation state like the pins). `rules/frontend.md`
says so in place of "the Grafo opens on one branch". A workspace stored before this keeps the lens it was left
on. Filters, the eyes of the ramos and "Arranjo" still start fresh at each opening.

The hand (the owner, 12:30 -03): while Space is held on a graph canvas the cursor is a hand and every press
moves the view (a pan in the plane and in the branch Grafo, a turn of the globe) without hovering, choosing,
dragging or opening what lies under it, for dense pictures (`components/graph/hand-key.ts`, the scene's
`setHand`, the branch canvas's own gate). A field being typed in keeps its spaces; a control in focus elsewhere
keeps its Space unless the pointer is over the canvas. "Como ler" says it in both views. Seen with real input in
the lab's hidden window: in the plane the pressed hub and another note travelled together (-124, -81) with no
pin and no event, where the same drag without Space moved only the hub and pinned it; on the globe the ball
turned, no pin, no event. Not walked in the built app.

### The import structure battery (the owner's request, Thu 2026-12-10, 20:00 to Fri 2026-12-11, 05:00 -03)

The owner asked for a battery that tests the first stage of import (a PDF or EPUB becomes the
source's Markdown and its divisions: sections of a paper, chapters of a book) on public documents
with varied structures, in Portuguese and English, treated as hostile and run in a container, and
for the heuristics to be tuned against it.

- **The lab** (`scripts/import-lab/`, its README is the reference): 114 public documents (53 papers,
  30 PDF books, 31 EPUB books; 12 books in both formats), fetched and parsed only inside a
  locked-down Docker container, converted with the app's router and Docling at the sidecar's pinned
  versions, scored against gold files written from each document's evidence sheet. The repository
  holds the manifest and the gold; the documents stay in `.cache/import-lab/corpus/`.
- **The detector** (`packages/conversion/src/structure/`, commit `6901d4ec`): rewritten for EPUB
  books, PDF books and papers and split into modules. Documents meeting the gold: 14 before, 89
  after (papers 3 to 45, EPUB books 9 to 24, PDF books 2 to 20: 18 of the 23 born-digital and 2 of
  the 7 scans; the owner's ruling: born-digital PDF books are the bar, scans are best effort);
  documents with overlapping units: 12 before, none after. Each path went through an adversarial
  review and independent verification against generated documents; what they left open is listed in
  the lab's README. The owner's 29 private samples lost no text from units.
- **A behaviour change the owner has yet to confirm**: a paper's level-1 sections are the units and
  contain their subsections (before: every heading on the Markdown path, only leaves on the outline
  path). One constant holds the choice (`PAPER_UNIT_POLICY` in `structure/paper.ts`).
- **The model-assisted reading** (the owner's order: measure a ready-made model, his writer
  `gpt-5.6-luna`, then build a hybrid): built up to the model call (`structure/proposal*.ts`,
  `apps/desktop/src/main/services/structure-proposal-*`) and measured live in three designs. None
  beats the heuristics (model alone 85 of 114, model reviewing the heuristics 89, heuristics 89);
  the two readers are complementary (at least one is right on 99). It is NOT wired into the import
  flow. The name the owner chose for its route in Settings, when it is built: "Leitura de
  estrutura".
- **Found on the way**: Docling refuses every EPUB when the system has no MIME types file (macOS
  ships one; a Linux or Windows build of the app would fail to import EPUBs).
- **Checks**: `npm run check` green on `23354fdb` (18,551 tests). The trial worktree is still at
  `507a0933`: the new detector reaches the trial at an update point, on the owner's word (no
  migration; documents already imported keep their divisions until they are detected again).

### The journeys cassette recorded again (Fri 2026-12-11, 04:30 to 06:05 -03)

The owner's order of the night: after the commit and push, the checks, the docs, then the cassettes
re-recorded so the journeys run. It also carried the record owed since 12-10 (`journeys-f6`, so that
BASE-J builds again: 22 misses since the source figures).

- **Replay before** (`20261211T073538Z-pre`, on the base of `-batch1203g`, 15.5 min): 20 of 26.
  - Cassette misses: J1 (document-ocr 1, reranking 1), J3 read topic (structured-output 1),
    J4 (embedding 1) and f7-source-figures (text-generation 2).
  - f7-atlas: red for the old base's notes.
  - J-idle: the Map's pin.
- **Record** (cap 700,000 by start value and cap file, no raise; credential: the 12-03 export,
  about 45 h left).
  - `-rec1211`: BASE-J recorded with 154,775 live tokens (the PLOS import's summaries, notes,
    graph and figure descriptions written afresh). The writer is `gpt-5.6-luna` on the Codex
    sign-in and no AI call failed.
  - The pass was then interrupted in J1. Its PLOS first source gave 11 notes. The topic build
    waits for 12 (`waiting_for_items`, 11 clusterable), so no topic forms and no note gets a path
    chip. The journey would have waited out its two hours.
  - The cause is not the detector (corrected the same morning; the first reading blamed the paper
    unit policy). J1's first-run import is one source with no divisions (`document_divisions` 0)
    and one note-writing call over the whole paper, as on 12-03. Since the source figures of 12-10
    that call's text carries the crop links and the AI-written figure descriptions (85,208 to
    91,236 characters, nothing else differs), so the old answer no longer matches, and the writer
    asked again gave 11 notes where the 12-03 record held 13. The journey always stood one note
    above the tree's minimum.
  - `-rec1211b`: J2, J3's walk, J4, J8 and J0's second source, all green, on a staging cassette
    `journeys-f6-r1211` (tonight's take). 14,433 live tokens; total recorded: 169,208, plus J1's
    unrecorded launch.
  - Its one reason to void is J1's missing launch, so the take is **not promoted**:
    `journeys-f6` is unchanged and the staging cassette is kept beside it.
- **Replay after** (`20261211T083758Z-post`, `MEMORA_JOURNEYS_CASSETTE=journeys-f6-r1211` on
  `-rec1211b/stub/profiles/base`, 18.7 min): 23 of 26.
  - Green: books ×3, f7-atlas, context tabs, Grafo keep, names and vivo, side drag, the composer,
    J2, J3 (both), the source deletion, J4, J5 (both), J6, J7, J8, J0 (both) and the title edit.
  - **J-idle**: the Map's pin is now 0 drawings. Since 12-10 a new workspace's Map opens on the
    Grafo's globe, which has no tagged chart. The pin was changed deliberately and J-idle passes
    (`20261211T085653Z-idle`).
  - **J1**: red at R3 (the Activity pill already idle), for the cause above. A ruling is owed on
    how the journey stops depending on one answer's note count (a first source that gives well
    over 12 notes, or a journey that also accepts the waiting tree).
  - **f7-source-figures**: 3 misses (document-ocr 1, text-generation 2) on its own profile, which a
    record run does not launch. Changing the harness is the owner's decision.
- **Side drag**: the journey now starts each drag on the border where it is, and fails on a text
  selection or a border that did not move.
  - Border x 343 → 551 → 343 → 523 on every topic walked.
  - The context panel's rows: 3+Mais at 320, 4+Mais at 360 to 400, all six from 440.
- **Seen on the way, not fixed**: in J1's first run the OCR model's install settled before the
  ranker was validated. `adoptInstalledOcr` logged "Routing the installed OCR model failed"
  (`rankerNotValidated`), and the route keeps what it had.

### The owner's rulings of Fri 2026-12-11 morning: fixes, the early tree, the AI's structure reading (08:05 to 13:00 -03)

After the night's report the owner ruled: fix the two findings (EPUB without a MIME file, the OCR
route), record the figures journey, offer the model's reading as an alternative in the structure
review, keep the measurement profile, update the trial when the changes end. On J1 he first said
"Troque a fonte"; the code showed no source can help, and he chose "Saída A" (the tree is born with
the first source). He allowed the runs by day.

- **EPUB without a MIME types file** (`29046072`): docling-core checks an EPUB's origin type against
  Python's `mimetypes`, which knows EPUB only from a system file. The sidecar registers the type
  when the table lacks it. Verified in the lab's container with the file hidden (same output byte
  for byte); macOS unchanged; Windows not run (its table comes from the registry, the same guard
  covers it).
- **The OCR route** (`5f7ac1f0`): not an ordering problem. Since the formula OCR (`eb94e2d9`) the
  profile gate written for unvalidated rankers refused every local model that serves no
  configurable task, so the installed formula reader never got a profile: Hybrid and Cloud kept
  reading formulas with the remote writer, Local left them unread, and re-applying a setup with the
  reader installed failed. The gate admits a model that declares `document-ocr`; a setup's route is
  healed at startup, never a Custom one. Three DB-backed cases go through the real gate (they fail
  without the fix).
- **J1 and the first tree** (`790bd2a6`, `0bc7044f`): the first-run import is always one generic
  source written by one note-writing call that answers 8 to 13 notes whatever the text's size, and
  the tree waited for 12, so a first import got a tree or not by one note (13 on 12-03, 11 on
  12-11). T29b measured nothing below 12 (every such subset was "wait" by definition), and at 12
  the small-library rule already made one topic in 10 of 10 subsets. Now a library without topics
  builds from `earlyBootstrap.minItems` (3) notes once no job that writes or embeds notes is
  running or queued; the end of such a job asks for the build; from 12 up nothing changes; the
  doubling trigger rebuilds an early tree at max(2b, 12) notes. An adversarial review found a lost
  trigger (the supervisor reported only an import's end) and thin tests; both fixed. J1 keeps its
  PLOS paper and passes with 11 notes.
- **BASE-J's topic count is a race, older than this change**: 11 topics on 12-11 at 05:30, 9 at
  11:49, 8 at 12:42, same notes and vectors. The startup sweep set aside on the first launch is
  released by the import's first note with its debounce cap still anchored to its own `created_at`,
  so the first build runs 60 s after the first launch started: after the whole import (71 notes) or
  during it (61, the rest placed one by one, a duplicate sibling merged). Proven on clones of both
  bases; none of the new conditions is reached at that size. Not fixed (the cap's anchor in
  `enqueueDeduped` is the owner's call); journeys must not pin BASE-J's topic count.
- **The AI's structure reading** (`5b6cb9e9`, `e6681509`, `0e6b5d45`, `d459e11c`, `45dd177b`,
  `7458fa03`): in the structure review the person asks for the model's reading, sees who reads,
  what leaves the Mac (the document's title and the lines that look like titles, each with up to 60
  characters of what follows; never the whole text) and the cost before anything is sent, keeps
  reviewing, and then chooses between two tabs that each keep their own edits and undo.
  Differences are tagged by what happened (split, merge, other title, other start, skipped, moved
  to another part) and walked with Cmd-G; the footer names the reading that will be imported;
  Cmd-Enter always imports and never sends; nothing is persisted until the person saves. Settings
  has the route "Leitura de estrutura" (`op:structure_proposal`, follows Quick writing until
  pointed elsewhere; no new workload class, no migration); the prompt is `structure.propose` in the
  catalog. Not automatic: the heuristics stay the default reading. Periodicals are not offered it.
  - **Design review**: three rounds, each judged by a fresh pair of critics on screenshots and
    code (bar: 4 of 5 on useful, beautiful, intuitive, professional, colour and composition).
    Scores: 3/4/3/3/4 and 4/4/3/3/4; then 4/4/3/4/4 and 4/4/3/3/4; then 4/4/3/4/4 twice. The last
    pair's four correctness findings (a part regrouping hidden behind another difference, an AI
    tab silently replaced by a reading equal to the automatic one, a typed rename lost on arrival,
    a dialog that discarded a reading on Escape) and their small ones were fixed in a final pass
    that no pair judged. "Intuitive" was never scored 4: the open design question is arbitration
    per difference ("use the AI's here"), which is not built.
  - **First live run** (journey `e2e/f7-structure-reading.spec.ts`, a recorded profile): on the
    Portuguese test paper the heuristics proposed 11 sections (an untitled lead and "Conflito de
    interesses" among them) and the model 6 body sections with abstract and references listed as
    skipped. It showed two defects no test had: the note came in English (the prompt, revision 2,
    now asks for it in the response language) and the pages were wrong.
  - **Block offsets are not Markdown positions**: the sidecar places a block it cannot find
    verbatim at a cursor (`docling_sidecar.py`, `_block_payload`), so any page read at a block's
    offset drifts. The evidence sheet read pages that way: on the lab's conversions 430 of 2,510
    heading lines carried the right page. The reading now finds blocks again in the Markdown by
    their text before reading pages (2,491 of 2,510), and the model's divisions get start and end
    pages. Consequences left open: the night's model measurement was taken on sheets with mostly
    wrong pages (the heuristics' 89 of 114 does not depend on them; the model's 85 may move) and
    was not repeated; `chunking.ts` reads a chunk's page from the same offsets, so pages shown as
    evidence across the library are probably wrong in part; the cure is in the sidecar and needs
    re-conversion.
- **The built app did not open** (`85e4a4fc`, `6154b780`): electron-vite appends its CommonJS shims
  after what a regular expression takes for the last static import, and a comment ("an import's
  notes ... the job's row") matched, so `__dirname` was undefined and the app died before its first
  window with every unit test green. The comments are reworded and the desktop build now fails
  unless only static imports stand above the shims (`scripts/verify-main-shim.mjs`).
- **Cassette** (`5cd9ef05`, `d28c97dc`, `ba872885`): the record now launches the figures journey
  and the structure-reading journey. Two passes on the staging cassette: `-rec1211c` (7 of 8, the
  figures journey red on its reconversion check; 147,290 live tokens, 131,262 of them the
  structure journey's import) and, after the page and note fixes, `-rec1211d` (8 of 8, 19,298 live
  tokens, no reason to void). The take is promoted to `journeys-f6` (3,011 entries); its stub base
  is `.cache/f6/scratch/journeys/20261211T154138Z-rec1211d/stub/profiles/base` (its `base-j.json`
  was relabelled to `journeys-f6`, since the record ran under the staging name and a borrowed base
  must name the run's cassette).
- **Replay after the promotion** (`20261211T155820Z-post2`, every spec, 19.4 min): 27 passed,
  among them J1 (the tree born from 11 notes), J-idle, the figures journey and the structure
  reading; `cmdk-latency` failed at once for want of its own ENV-C profile (`MEMORA_CMDK_PROFILE`:
  not a BASE-J journey), 1 skipped.
- **Seen on the way, not fixed**: "Reconverter do original" asks the AI again for the same
  pictures and formula, and a live writer words them differently, so an unchanged file is saved as
  a new revision (the figures journey accepts both ends); the import does not take a PDF's own
  title (the source is named after the file) and sends no document language to the reading; the
  test paper's detector reading starts with "Conflito de interesses" as a unit.

### Update point 5 (Fri 2026-12-11, 13:24 to 13:35 -03)

On the owner's word of the morning ("atualizar o app de teste ao finalizar as mudanças"), with his
Memora closed (no process of the trial worktree, no `postmaster.pid` in the profile), after the full
check (`npm run check` on `0a040d99`: 18,701 tests passed, 21 skipped; the screens check of the two
touched surfaces: 0 failures in 32 captures) and the push (`413555a3..0a040d99`, fast-forward, the
outgoing diff scanned).

- **Backup of the trial profile, restore-verified** (the previous one and its record moved to the
  Trash first): dump 12,419,737 bytes, sha256 `32717264e3a0…`, restore verification ok; 7 sources,
  173 chunks, 88 notes on the clone and on the restore; migrations ok.
- **`507a0933` to `0a040d99`**: no migration, no dependency, no native change. A data-write change
  (the early first tree; a structure draft's stored page runs), hence the full update point.
- **The trial worktree** at `0a040d99ffea384b984de3b8e235785c8e61c04f`, `npx tsc -b` clean, the i18n and
  domain packages rebuilt. A start through the launcher on a scratch profile, window in the
  background, reached "Database status: ready" and its window, and stopped cleanly; the scratch
  profile is removed.
- **What his next open does**: the installed formula reader takes the OCR route by itself when his
  setup is a preset (never under Custom); a library without topics would get its tree at the
  startup sweep (his has topics already); the review of a book or paper offers "Pedir leitura da
  IA"; Settings shows the route "Leitura de estrutura". The nightly runner stays paused.

### The owner's decisions of Fri 2026-12-11 afternoon: seven points, five changes (14:45 -03 on)

Asked one by one, with options: chunk pages ("Só novas importações"), the per-difference choice in
the structure review ("Construir agora"), the first-tree race ("Corrigir agora"), "Reconverter do
original" ("Reaproveitar descrições"), the paper's units ("Seções de nível 1": stays), measuring
Luna again ("Não agora"), a PDF with no title of its own ("Pedir à IA"). His standing word of the
same hour: a cassette that becomes obsolete is deleted without asking.

- **The first-tree race** (`ca644c26`). The startup sweep set aside at a first launch was released
  by the first notes with its debounce cap still counted from its own `created_at`, so a new
  library's first build ran 60 s after the launch, wherever the import was. `enqueueDeduped` takes
  `restartDebounceOnRelease` (only the topic sweep asks for it): the release time goes into the
  payload envelope (`debounceFrom`), the cap counts from it, every claim removes it. No column, no
  migration. Two database tests reproduce BASE-J's order and a long import; with the flag off the
  first one builds from 25 of 30 notes, as BASE-J did.
- **"Reconverter do original" reuses what it finds again** (`3ac23853`, rule in
  `rules/knowledge.md`). A crop of the new conversion with the same kind and bytes (a picture: also
  class and caption) as one the source's current text links keeps that crop's id, row, description
  and formula read: no AI call, no new row. Measured before trusting it: two conversions of three
  bench PDFs in separate sidecar processes gave 33 of 33 crops byte-identical. An unchanged file
  comes back as the same text; the figures journey requires it again (`c64f1ad6`: same text, no
  revision, no crop row, no AI call).
- **Chunk pages, new imports only** (`37163627`). A chunk takes its page, block and box from the
  block that holds its first non-blank character, the blocks placed where their text is found
  (`placeBlocksInMarkdown`). Stored spans are not repaired. Chunk text and offsets are unchanged.
  Left as it was: `pdf-book.ts` `pageAt`, and the sidecar's own offsets (the root cause).
- **A PDF that names no title** (`5d9ee639`, `09330e66`). When the plan uses a writer and one is
  routed, one call on the Quick writing class (operation `first_page_metadata`, catalog prompt
  `metadata.first_page`, strict answer) reads the first page's text only, at most 4,000 characters.
  Code keeps a title only when that page prints it, an author when it prints the surname, a year
  when it prints it; an apostrophe the conversion left between two spaces goes back on its word.
  Saved before the processing is queued, marked `extracted` / `ai-first-page`; never over a title
  the file or the person gave; a failure, or 30 s, leaves the file name. The privacy table's Quick
  writing row names it. Not done: no line in the Source panel says the title was read by AI; the
  duplicate check by title runs before the rename; EPUBs are not read this way.
- **One difference at a time in the structure review** (`2a4e3fb0`, `e7832dd3`). At a point where
  the readings differ, the open tab offers the other reading's version of that point (⌘J), as an
  edit in that tab's own history. A unit one reading leaves out is skipped, never deleted.
  Three pairs of fresh critics, a fix round after each (`e7832dd3`, `21014156`, `e4085562`):
  4/3/3/3/3 twice; then 4/4/3/4/4 and 4/3/3/3/4; then 4/4/3/4/3 and 4/4/3/3/4 (useful,
  beautiful, intuitive, professional, colour and composition; the bar is 4 on each). **Not at the
  bar: "intuitive" stayed at 3 in every pair.** The last pair's three defects with concrete inputs
  (a take that causes a problem lost its report and undo; the footer's Desfazer dropped the focus;
  ⌘J at a point with no take gave a false hint) are fixed in `e4085562`, which no pair judged.
- **Cassette** (`af76dc9d` adds the take to the structure journey). Two record passes under the
  final name, both 8 of 8 with no reason to void: `-rec1211e` (166,340 live tokens; J1 15.5 min,
  its graph written again because the requests now name the paper's real title) and, after the
  apostrophe fix, `-rec1211f` (170,162 live tokens). BASE-J came out with 71 notes and 11 topics in
  both, where three earlier runs gave 11, 9 and 8. In both, the structure journey took one point
  from the AI's reading live ("Pular como a IA", 5 to 4 points) and undid it, and the figures
  journey's reconversion made no AI call. `journeys-f6` is the second take (4,076 entries: each
  take held every entry of the cassette before it, so it was copied over, nothing deleted); its
  stub base is `.cache/f6/scratch/journeys/20261211T184729Z-rec1211f/stub/profiles/base`.
- **Replay after the promotion** (`20261211T191750Z-post3`, every spec, the app built on
  `e4085562`, 19.2 min): 27 passed; `cmdk-latency` failed at once for want of its own ENV-C
  profile (not a BASE-J journey), 1 skipped. The screen's captures of the last pass are
  `.cache/f6/screens/structure-reading-r8-<state>`.
- **Full check** (`npm run check` on `e4085562`): exit 0, 18,767 tests passed, 23 skipped. Two of
  the skipped are new and are this day's cleanup, not this batch: `scripts/golden/identity-merges.test.ts`
  reads the F3 cassette `golden-x7-f3` (X7-REF's recorded identity calls: 69 rows over 26 calls),
  which was among the 77 old cassettes deleted in the afternoon on the owner's word; I had said
  the inputs of the scripts were kept and missed this one. It cannot be recorded again as it was
  (today's prompts differ from F3's), so those two checks of a closed phase's baseline now skip;
  the numbers stay in `docs/f3-decisions.md`.
- **Obsolete takes deleted** (his standing word): the first pass's take, the stub base of the
  morning's cassette, the replay's clones, the record passes' profiles and staging copies, and the
  small records of the morning's attempts. Kept: `journeys-f6` and its stub base.
- **Delivered at update point 6** (below): `0a040d99` to this head changes what an import writes
  (the first-page title, chunk pages, the reconversion's crops), hence a full update point.

### Update point 6 (Fri 2026-12-11, 18:02 to 18:05 -03): `0a040d99` → `fb047884`

On the owner's word ("Sim atualize e remova backups antigos"), with his Memora closed (no process of
the trial worktree, no `postmaster.pid` in the profile), after the full check on `e4085562` (18,767
tests passed, 23 skipped) and the push (`bfb9c0d7..fb047884`, fast-forward, the outgoing diff scanned).

- **Backup of the trial profile, restore-verified**: dump 12,419,737 bytes, sha256 `035c09a285c1…`,
  no problem and no difference; 7 sources, 173 chunks, 88 notes on the clone and on the restore (the
  profile did not change since update point 5); migrations ok (70 before and after).
- **Old backups removed** (his word): update point 5's backup was set aside for the new run and
  deleted once the new one verified (not moved to the Trash this time). Kept, because they are not
  backups of the trial but the inputs of measurements that scripts and tests read:
  `.cache/f0/backups` (59 folders, 1.7 GB) and `.cache/matching-benchmark/memora-backup-*`.
- **`0a040d99` to `fb047884`**: no migration, no dependency, no native change.
- **The trial worktree** at `fb04788402b56c6cc142183e9809fc4eda0ecdf3`, `npx tsc -b` clean (node
  v24.18.0), the i18n and domain packages rebuilt. A start through the launcher on a scratch profile,
  window in the background, reached "Database status: ready" and its window with no error line, and
  stopped cleanly ("services down in 137 ms"); the scratch profile is removed.
- **What his next imports do**: a PDF with no title of its own gets title, authors and year from its
  first page when the import may use AI; chunks carry the page of their first character; "Reconverter
  do original" keeps the descriptions of identical crops; the structure review offers the other
  reading's version of one difference (⌘J). What is already imported is not rewritten.
