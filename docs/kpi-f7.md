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
