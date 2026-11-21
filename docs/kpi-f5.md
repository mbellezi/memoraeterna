# F5 measurements

Dated measurements of F5 (Unified workspace): plan box T168 and gate X. Bars, methods and readings:
`docs/f5-decisions.md` (sections "Exit bars X1-X12", "Non-regression", "Reported values", the gates, D20-D24, D32
and the dated sections from "Night of 2026-11-16" to "2026-11-20: the exit batch"), which wins over the spec
`.cache/f5/spec-final.md` (section 5). Run log and raw outputs: the hand-over log `.cache/f4/RUN.md` (F5's entries from
2026-11-11; times GMT until 11-12, -03 from 11-13); the night folders `.cache/f5/night-1116a/`, `night-1116b/`,
`night-1117/`, `night-1118b/` and `night-1120/` (the exit run: runbook `EXIT.md`, script `run-exit.sh`, results
`exit-results.json`, one `<ID>.log` per item, the chain's lines in `summary.txt`); `.cache/f5/x7ref/` (X7-REF and
LIVE-R1); `.cache/f4/out/LIVER1/` (LIVE-R1's statistic M); `.cache/f5/u2/` (gate U2's critics); the journeys' evidence
under the proof worktree `memoraeterna-f5-proof/.cache/f5/journeys/<run>/` (P below). Run ids are UTC; times are -03.

The exit run is the chain of Fri 2026-11-20 19:43 → 21:39 on `81283b1c` (`summary.txt`: "chain EXIT start: exit
commit 81283b1c" … "chain EXIT end; red (rc): none; not green (parsed): none; not run: none"). An earlier run of the
same chain on `34231eb0` (15:02 → 16:57, logs in `night-1120/rehearsal-1502/`) was a rehearsal: it is cited below only
for the two defects it found before the exit and for the X3(b) window-mode comparison, never as a result.

## Exit subject

| Item | Value |
| --- | --- |
| Exit commit | `81283b1c` on `refactoring` (BGWIN's merge), checked out detached in P by BUILD (`npx tsc -b`, `npm run build -w @app/desktop`): rc 0, the sandbox preload line present; the main checkout at the same commit for CHECK and GOLDEN |
| Exit run | `.cache/f5/night-1120/run-exit.sh`, 20 items in order (BUILD CHECK GOLDEN SCREENS JA1 JB1 JA2 JB2 OMNI TE FR C3 S4A S4B TOPICREAD X3B BRANCH WEBGL X7E X7S), 2026-11-20 19:43:24 → 21:39:08; every item rc 0 and every parsed reading green (BRANCH is reported only); the owner was at the Mac during the run |
| Window mode | the journeys and X3B run with the app window in the background (`MEMORA_WINDOW_BACKGROUND`, BGWIN): top-left, one level below normal windows, not focused; each journeys `report.json` names it (`config.metadata.journeysWindow: background`; every spec annotates "level normal-1, focused false") |
| Hybrid preset | unchanged since F4 (decision 26; the owner on 2026-11-15): local GGUF embedder and MLX ranker, Codex gpt-5.6-luna for the writer routes, Decisions off |
| MLX helper | `20153469` (T99) in the main checkout and in P; the X7-REF arms link F3's build `44d081e0`, checked by SHA-256 before each arm (decisions, "Night of 2026-11-16"); R6's rebuild has not happened |
| Journeys | cassette `journeys-f5` after pass 5 (REC5); base `20261118T134435Z-rec5/stub` (85 notes, 10 topics, 138 relations), made by the record run's teardown; link jobs and topic naming in DEV drain mode; a launch fails on any cassette miss (`f0c34ea7`) |
| `topics:e2e` | cassette `e2e-plos-f5`, recorded on 2026-11-20 on the Hybrid route (TEROUTE `33f84669`); `e2e-plos-f4` (local writer) is history |
| `firstrun:e2e` | cassette `firstrun-hybrid-f4` (F4 E6's record), one gated replay |
| X7-REF | cassette `f4-x7g2` (758 entries); a golden reset of an `env-g-m2b` clone; tag `1120T1943`; c = 2 arm at the exit commit in worktree `memoraeterna-f5-x7c2`; serial arm at `5aa8effb` (`4504acf7` plus the two replay-guard commits) in `memoraeterna-f5-x7s`, which has no window knob and opens its window the old way |
| Benches | from P at the exit commit, on APFS clones under `P/.cache/f5/scratch/exit-1120/` of `.cache/f5/scratch/gate-m/{env-c,seed30k,env-g}` and `.cache/f4/gate-m/*-pre-f4` (C3) |

What the rehearsal found before the exit: two guard tests of the full check that `check:changed` never runs (fixed in
`64b61f0b`), and `relations.branch` failing its schema on ENV-G (BRANCHNULL, fixed in `27a6fc0d` with `047aeb1d`: a
relation from before migration 0056, pending review with no band, had a SQL NULL `suggested` state, so Map › Grafo
would have failed on any upgraded library; ENV-G held 108 such relations, ENV-C none).

## Gates D, M, J and U

| Gate | Result | Evidence |
| --- | --- | --- |
| D (T108, 2026-11-11) | passed: D Today as the base (24.5 of 30) in A's visual language, amendments A1-A9 | `docs/design/f5-workspace.md`; decisions, gate D row |
| M (2026-11-11, 10:12-10:17 GMT, at `9e84ef72`) | 0066 and 0067 on clones of `env-c`, `env-g`, `env-soak24` and SEED30K: worst 336 ms on `env-c` (0066 15 ms + 0067 321 ms) against ≤15 s; `db:questions:verify` and `db:search-indexes:verify` exit 0; all 10 omni arms on their index; Ask's plan with no content `to_tsvector(` | `.cache/f5/gate-m.md` (Overall: PASS) |
| J (2026-11-18 10:57 → 11:30) | green twice with zero misses: ga1 `20261118T140245Z-ga1` and ga2 `…141623Z-ga2` (J-idle, J1, J2, J3 read topic, J3 X2: 5 passed each, 10.5 min), gb1 `…141316Z-gb1` and gb2 `…142659Z-gb2` (J4, J5, J6, J7, J8: 5 passed each, 3 min); P at `802317ea`, app built at `a73832b9`; FILL3 gained 0 entries. The exit run passed the same specs twice again on `81283b1c` (non-regression below) | decisions, "Morning of 2026-11-18"; `P/.cache/f5/journeys/<run>/report.json` |
| U1 (per card, before merge) | each UI card merged after an Opus (high) UX reviewer and the orchestrator read its captures (4 states, both themes, 960 and 1440 px) | the merge entries of `.cache/f4/RUN.md` (plan boxes below) |
| U2 (per group, live) | **passed on 2026-11-20**: Settings at readings 1 and 3; destinations at reading 6; workspace at reading 7; interactions at reading 8; each later pass confirmed the earlier ones by file comparison | table below |

Gate U2's readings. Readings 1-8 capture the 31 screens (29 in the first) of `.cache/f5/night-1118/u2c-screens.json`
on the borrowed 11-12 base (`wf_f7dd8a2d-ecd-1`). Two captures missed a screen: reading 2's lost screen 24
(`settings-ai`, an `electron.launch` timeout when the machine slept; Settings, already passed, was not read; RUN.md
2026-11-17, the U2B capture), and from the sixth capture on each live capture logs the Topic screen's known overview
miss (below); two independent Opus (high) critics read each group; scores are
intuitive / beautiful / professional; the bar is 8 on every axis from both critics with no "fix" finding (the owner's
rule of 2026-11-14). Raw records: `.cache/f5/u2/<reading>/critics-raw.json`.

| Reading | Capture, build | Settings (45-58) | Workspace (01-22) | Destinations (23-44, 59-62) | Interactions |
| --- | --- | --- | --- | --- | --- |
| 1 `u2a-1117` | `20261117T045630Z-u2a` (the run the critics read), P `343f2934` (the confirming run `…051913Z-u2a` was at P `5ffaf921`) | **pass** 8/8/9, 8/8/8 | fix 5.5/7/6, 5/6/5 (13 fix each) | fix 6.5/7/6.5, 6/6.5/6 (6 each) | — |
| 2 `u2b-1117` | `20261117T083112Z-u2b`, P `cb89d8a5` | not read | fix 7/7.5/7 twice (6 each) | 8/8/8 pass and 7.5/7.5/7.5 fix (2) | — |
| 3 `u2c-1117` | `20261117T174100Z-u2c`, P `b59dd532` | **pass** 8/8/9, 8/8/8 | fix 8/8/7.5 twice (1 and 2) | fix 7/7.5/7, 7.5/7/7 (4 each) | — |
| 4 `u2f-1118` | `20261118T131409Z-u2f`, P `72429206` | not read | 8.5/8/8 pass and 8.5/8.5/7.5 fix (1) | fix 8/7.5/7.5, 8/7.5/7 (1 each) | — |
| 5 `u2g-1118` | `20261118T133718Z-u2g`, P `a73832b9` | not read | pass 8.5/8.5/8, 8.5/8/8.5 (0 fix) | 8/7.5/7.5 fix (1) and 8.5/8/8 pass (1 fix) | — |
| 6 `u2h-1120` | `20261120T173420Z-u2h`, P `34231eb0`; supplement J3 `20261120T173706Z-j3h` | not read | fix 8.5/8.5/7.5 twice (1 each: a regression) | **pass** 8.5/8/8.5 twice (0 fix) | — |
| 7 `u2i-1120` | `20261120T195823Z-u2i` and journeys `…200035Z-ia`, `…201101Z-ib`, P `eafdbec5`; offline screens `P/.cache/f5/screens/20261120-201351` | not read | **pass** 8.5/8.5/8.5 twice (0 fix) | stands: the 11 changed files compared (antialiasing and the graph's force layout; 8.5/8/8.5) | fix 7/7.5/7 (6 fix), 7.5/8/7.5 (1) |
| 8 `u2l-1120` | `20261120T221354Z-u2l` and journeys `…221604Z-ma`, `…222626Z-mb`, P `81283b1c`; offline pt-BR screens `P/.cache/f5/screens/20261120-214449` at `013e30a9` | not read | stands: 17 changed files compared, one polish regression | stands: 11 changed files compared | **pass** 8/8/8 twice (0 fix) |

Settings was left out from the fourth reading on: it passed twice, and later changes touched only its "old settings"
link (T166) and a disabled toggle's opacity in a shared primitive. The live screens' Topic screen misses its overview
call on the borrowed base (each capture's one rc 1 check from the sixth on); the J3 runs on the gate's base draw it.

**The interactions group** (the orchestrator's decision of 2026-11-20) is the U2 record of the four UI cards that have
no live capture path (`.cache/f5/night-1117/u2a-screens.md`, lines 52, 203, 207-210): T124, T144, T146 and T150. Its
critics read the journeys' own live captures (J1 and J2 for the first run, Add and the import path; J4 for the hover
card and the suggestions; J5; J6 for Ask, the streaming answer, the Question page and the citation's landing; J8) and,
**on offline captures only** (`npm run screens` over a fake `window.app`, not the running app), the 15
surfaces `primitives`, `object-card`, `quick-look`, `add-menu`, `drop-overlay`, `import`, `import-edit`, `ask`,
`question`, `question-live`, `onboarding`, `search`, `source-delete`, `source-passage` and `context-connections`; the
eighth reading's set is in pt-BR, every surface in its four states, both themes, 960 and 1440 px (240 captures, 0
failures; `memoraeterna-f5-proof/.cache/f5/screens/20261120-214449/check.json`). The hover
card was judged both live (J4) and offline (`object-card`); Ask and the Question page both live (J6) and offline. The eighth reading's offline
screens are the pt-BR set of `013e30a9`; the seventh's were English only.

The polish lists of the sixth, seventh and eighth readings are F6's (`.cache/f5/w1-followups.md`, sections "Gate U2,
sixth / seventh / eighth reading"; open items below).

## Gate X: exit bars X1-X12

Every "exit" value below is read from `night-1120/exit-results.json` and, for the journeys' annotations, from
`P/.cache/f5/journeys/<run>/report.json` of xa1 `20261120T225819Z-xa1`, xb1 `20261120T230848Z-xb1`, xa2
`20261120T231142Z-xa2` and xb2 `20261120T232218Z-xb2`.

| Bar | Registered bar | Measured at exit (`81283b1c`) | Verdict | Evidence |
| --- | --- | --- | --- | --- |
| X1 import to notes and path | **≤2** gestures from the file choice at Add (J2); J1 records the first run | J2: 0 gestures from the file choice in xa1 and xa2 (1 from Cmd-N), the Source pushed 143 and 151 ms after Cmd-N; J1: 5 from the file choice in both (the picker's Abrir included) | **met with a recorded exception**: met at Add; the first run holds 5 against the design's 2 under D32 (amended 2026-11-18), open until F6 | J2 and J1 annotations of xa1, xa2 |
| X2 path with 0 clicks | **5/5 kinds, 0 gestures, segments equal** (a note below level 1 shows ≥2) | xa1 and xa2: 5 kinds read by both routes (deep link and Cmd-K), segments equal for source (1), note (2), topic (1), entity (1) and question (2); 0 of the first 200 entities by id without a place before the one read; the ribbon in every object panel's success state by `screens --check` (960 captures, 0 failures) | **met** | J3 X2 annotations; SCREENS.log |
| X3(a) Cmd-K service p95 | reported, ≤60 ms expected *(cal.)*; the EXPLAIN gate counts on ENV-C and ENV-G (decision of 2026-11-16) | ENV-C p50 2.6 / p95 25.3 ms, EXPLAIN passed; ENV-G 1.6 / 2.4 ms, EXPLAIN passed; SEED30K 13.0 / 122.1 ms with its EXPLAIN gate failed on the synthetic "Note n" titles (a sequential scan of `atomic_notes`), reported only | **met with a recorded exception** (SEED30K reported, by the decision of 2026-11-16) | `night-1120/OMNI.log`; the exit's JSON in `night-1120/omni/` (stamps `T23-26`, `T23-27` UTC) |
| X3(b) Cmd-K end-to-end p95 | **≤100 ms** | run `20261121T001713Z-x3b`, background window: p95 51 ms, p50 15.5 ms over 878 keys, 0 unresolved, `idleKeys` 31 | **met** | `P/.cache/f5/journeys/20261121T001713Z-x3b/cmdk-latency/report.json` |
| X4(a) renderer pollers | **0 and 0**, pinned | the ratchet inside CHECK: `rendererSetIntervals` 0, `rendererPollLoops` 0 | **met** | CHECK.log |
| X4(b) J-idle | **0** uncaused invocations in 60 s idle in each of the 5 destinations and Settings | xa1 and xa2: uncaused 0; invocations home 0 (1 bus), explore, library, inbox, map, settings 0 (0 bus) | **met** | J-idle annotations |
| X5 four states | **100 %** of implemented surfaces, 0 check failures; U1 and U2 records | `npm run screens -- --check`: 960 captures, 0 failures (`P/.cache/f5/screens/20261120-224945`); `screens.test.tsx` inside CHECK; U1 for every UI card; U2 for every group (passed 2026-11-20) | **met with a recorded exception**: T124, T144, T146 and T150 are judged on the journeys' live captures and on offline captures (the interactions group) | SCREENS.log; gate U above |
| X6 i18n parity | **0 defects** | `packages/i18n/src/parity.test.ts` passed inside CHECK (957 files, 11,845 tests passed, 4 skipped); identical-to-English values: pt-BR 59, es 48, fr 175, it 63, 0 of them off the allowlist | **met** | CHECK.log; the counts from that test run alone at the exit commit's code (`npx vitest run packages/i18n/src/parity.test.ts`, in T168's worktree on 2026-11-20; CHECK.log does not print them) |
| X7 destinations | **exactly 5** | `destinations.test.ts` ("exactly the five rail destinations, in rail order") inside CHECK; J1 counts the rail's destinations in xa1 and xa2, passed | **met** | CHECK.log; J1 |
| X8 Settings sections | **≤7** | `settings-registry.test.ts` ("at most seven sections") inside CHECK: 7 sections (General, AI, Knowledge, Library, Integrations, Privacy, Advanced) | **met** | CHECK.log |
| X9 search finds | (1) label top 5 for 100 %; (2) held-out top 5 ≥90 % per locale and ≥1 per entry and locale | `settings-search.test.ts` inside CHECK; held-out top 5 since X9-BLIND (`fab48e15`, 2026-11-12, 97 ids): en 97.4 %, pt-BR 99.3 %, es 98.7 %, fr 98.0 %, it 98.0 %, no entry uncovered; live in J7 (xb1, xb2): pt-BR 151 of 152 (99.3 %), no entry without a query | **met** | CHECK.log; J7 annotations; RUN.md 2026-11-12 17:56 GMT |
| X10 ≤2 gestures from the rail | **100 %** in ≤2 gestures | J7 in xb1 and xb2: 72 entries, 72 landed focused in ≤2 gestures, 69 by the first held-out query and 3 by their label (`ai.thisMac`, `knowledge.controls.v1.onlyIdle`, `sourceRelationSettings.minConfidence`); the rail-then-section path is measured, with non-advanced entries below the fold at 1440×900 (25 on 11-12), not gating (the reading of 2026-11-15) | **met** (the rail-then-section path recorded for F7) | J7 annotations |
| X11 no unread settings | **0** | the reader test of `settings-registry.test.ts` (D17) passed inside CHECK, with its named list of two known-unread stores: `activeMatchingPresetId` (Advanced › Matching; read only by the Settings screen and the settings loader) and the persisted state `jobs.history.dismissed-through.v1` (read by a function nothing calls) | **met with a recorded exception**: the named list, accepted as recorded by the orchestrator on 2026-11-20 | the test's `knownUnread`; `docs/settings-inventory.md` lines 461-462; RUN.md 2026-11-12 02:11 GMT and 2026-11-20 16:12 |
| X12 AA both themes | **0 failures** (tokens and every journey step, both themes) | `npm run contrast` inside CHECK: 394 pairs pass; xb1 and xb2: 0 contrast failures in J4, J5, J6, J7 and J8 (J7 scans 18 section screens); xa1 and xa2 passed with their step scans | **met** | CHECK.log; journeys annotations |

X1's first-run value is not a pass of the design's bar: the first run's import step is D32's advanced import panel until
F6 (Q19), 5 gestures from the file choice for a paper with sections (choose, Abrir, Continuar, Continuar, Importar).
J1 holds 5 so it cannot regress; the bar of 2 is read at Add, where J2 measures it.

X3(b)'s window mode: the exit run's X3B ran with the background window (BGWIN) and read p95 51 ms. For comparison only,
the rehearsal's X3B (`20261120T193511Z-x3b`, `34231eb0`) ran with the window of before, which the log calls "front-ish",
and read p95 50.2 ms (`night-1120/rehearsal-1502/X3B.log`; RUN.md 2026-11-20 21:40). The two modes agree, so no
separate front-window run was made.

## Non-regression (spec 5.4, at exit)

Every row is one exit item on `81283b1c`; "last before exit" is the reading of record before it.

| Item | Bar | Last before exit | Exit run | Result |
| --- | --- | --- | --- | --- |
| Full check | exit 0 (typecheck, tests, format, lint, ratchet, contrast; rule lines ≤900) | `72429206`, 11-18: 943 files, 11,608 tests | CHECK, 19:43-19:46: 957 files passed (1 skipped), 11,845 tests passed (4 skipped); contrast 394 pairs; ruleLines 803 | green |
| electron-vite build | exit 0, the sandbox preload line | `78ef2d54`, 11-18 | BUILD, 19:43: rc 0, the preload line | green |
| `npm run screens -- --check` | 0 failures | `72429206`: 960 captures, 0 failures | SCREENS, 19:49-19:57: 960 captures, 0 failures (`P/.cache/f5/screens/20261120-224945`) | green |
| `topics:e2e` replay | E6 PASSED, 0 misses | 11-20 14:28-14:30 at `33f84669`, `e2e-plos-f5`: 816 served, 0 misses | TE, 20:27-20:29: E6 PASSED, 816 served, 0 misses | green |
| Golden-small replay | G1 PASS, the four pinned digests unchanged, every remote call replayed | TAG `F5N1116b` at `b4040c0d`, 11-16 | GOLDEN, TAG `F5X1120b`, 19:47-19:49: G1 PASS, 4 pinned digests unchanged, every remote AI call replayed | green |
| C3 Ask p95 after 0067 | SOAKDB ≤176 ms, CORP ≤500 ms | `b461481d`, 11-16: 34.95 and 160.65 ms | C3, 21:10-21:14: SOAKDB 32.67 ms, CORP 160.36 ms, 68 migrations on both | green |
| `notes.page` and neighborhood on SEED30K | ≤5 ms; depth 1 ≤20, depth 2 ≤50 ms | `b461481d`, 11-16: 3.65; 2.02 / 2.67 ms | S4A: service 3.44 ms, depth 1 1.77 ms, depth 2 2.49 ms, each PASS | green |
| `objects.locate` on SEED30K | ≤50 ms | `559f0fc3`, 11-16: 0.85 ms | S4B: 0.75 ms, Overall PASS | green |
| X7-REF replay, c = 2 | ≤40.0 generative calls per chapter, 0 misses, every check green | tag `1116T0713`, c = 2 arm at `29f17ca7`: 80 calls = 36.36 per chapter | X7E, tag `1120T1943`, 21:20-21:28: 80 calls = 36.36 per chapter, 724 served, 0 misses, no failed check; outputs chunks 66, notes 62, note relations 48, summaries 8, entities 179 (the digests of 11-16); wall 461.0 s | green |
| `firstrun:e2e` replay | T1 - T0 + D ≤10:00, 0 misses | FR2 at `78ef2d54`, 11-18: 6:12 | FR, 20:29-21:09: E6 PASSED, 5:56 + D 0:13 = 6:09, 1,067 served, 0 misses | green |
| Journeys twice | J1-J8 and J-idle green twice, `retries: 0`, 0 misses | gate J (above) | xa1 `20261120T225819Z-xa1`, xb1 `20261120T230848Z-xb1`, xa2 `20261120T231142Z-xa2`, xb2 `20261120T232218Z-xb2`: 5 passed each, 0 misses, background window | green |
| `test:graph-webgl` | passes | 11-17: p95 13 ms | WEBGL: passed; frame p95 12.9 ms, mean 11.8 ms over 120 frames | green |
| Topic reads (D20's bench, added) | F2 T16's per-endpoint p95: tree ≤20, page ≤50, shape ≤100 ms, three arms | the builder's and the cost reviewer's runs of 11-20 (D20) | TOPICREAD (83 s): all-new 4.4 / 20.6 / 49.7 ms; rebuild week 4.0 / 20.8 / 44.3; stable 3.9 / 20.4 / 13.2; each arm passed | green |

The exit run adds X3B (spec 5.2: the orchestrator re-runs X3(b) at X) and BRANCH (a reported value) to the spec's
list. The bench runs (OMNI, S4A, S4B, TOPICREAD, C3, BRANCH) ran from P at the exit commit, not from the main
checkout as on 11-16 (EXIT.md, assumption 3).

## Reported values (spec 5.5; no bar)

| Value | Reading | Evidence |
| --- | --- | --- |
| J1 T0 → T1 | 1:28 and 1:34 of served calls (xa1, xa2): not a time reading; E6's ten minutes stay on `firstrun:e2e` (6:09 above) | J1 annotations |
| X1's count from Cmd-N | 1 (`Meta+N`) in xa1 and xa2 | J2 annotations |
| Omni full mode p95 and degraded share | not measured: `bench:omni` runs quick mode only (`mode` in its JSON); no F5 run reads full mode | the exit's `night-1120/omni/omni-omni-*-2026-11-20T23-26-*.json` and `…T23-27-*.json` (the `T18-*` files are the rehearsal's) |
| X3(b) queue wait and never-sent share | queue wait p50 1.4 / p95 3.7 ms (733 sent keys); service p95 43 ms; never-sent share 0.165 | `cmdk-latency/report.json` of `20261121T001713Z-x3b` |
| `relations.branch` p95 (≤150 ms expected) | ENV-C root 71.8 ms, ENV-G root 4.4 ms, both PASS, EXPLAIN PASS on both | BRANCH.log, `night-1120/branch-<p>.json` |
| Canvas frame time p95 (≤33 ms expected) | 12.9 ms (mean 11.8) over 120 frames, 400 notes and 2,000 relations | WEBGL.log |
| Import parallelism, replay | tag `1120T1943`: c = 2 461.0 s against serial 591.2 s, c = 2 takes 0.78 of the serial wall; the same 80 calls and outputs equal across arms (11-16: 0.77) | `.cache/f5/x7ref/reading-1120T1943.json` |
| Cap-bound sources (D23) | 0 on three libraries (both X7-REF cassettes and golden-small: no source reached 250 entities) | `.cache/f5/t122/cap-bound.json` |
| Permutation equality | 20 of 20 seeds byte-equal for graph extraction and for the summary map; crash then resume 20 of 20 equal to the serial run (T122's tests; a mutation making outputs follow completion order fails 3) | `.cache/f5/w1-followups.md`, `impl:T122` |
| R1, live X7-REF at Codex c = 2 | below | |
| Atlas | below | |
| Ratchet at exit | rawPaletteClasses 391 (1,491 before the removal chain), arbitraryFontSizes 7, windowDialogs 1, rendererSetIntervals 0, rendererPollLoops 0, productLinesOver200 123, ruleLines 803 of 900 | CHECK.log |
| Settings entries per section | 72 entries: General 3, AI 16, Knowledge 7, Library 4, Integrations 8, Privacy 5, Advanced 29 | `settingsRegistryV2` counted at the exit commit's code (a tsx count after `npx tsc -b`, T168's worktree, 2026-11-20) |
| X9 held-out hit rate per locale | en 97.4 %, pt-BR 99.3 %, es 98.7 %, fr 98.0 %, it 98.0 % (`fab48e15`); two blind queries rank 6 (keyword tuning, not done) | RUN.md 2026-11-12 17:56 GMT |
| X6 identical-to-English counts | pt-BR 59, es 48, fr 175, it 63, all on the allowlist | the parity test's `[i18n parity]` lines (X6 row) |

### R1: live X7-REF at Codex c = 2 (D24), and the paid clause (Q17)

R1, R2 and R3 here are D24's and the Codex budget's runs; the repair cards of SOAK24B with the same names are in
the next section.

Run `R1-1117T2347`, Tue 2026-11-17 23:47:22 → Wed 00:03:52, P at `dbce7567`, on a clone of `env-g-m2b` with helper
`44d081e0` (the pairing of X7's replays; `env-g-m2c`, re-validated on the helper of record, does not exist while R6
waits for the helper's rebuild). Verdict `.cache/f5/x7ref/LIVE-R1-1117T2347-verdict.json`: 20 checks, none failed.

| Line | Value |
| --- | --- |
| Wall, live on the product's lanes | 981.9 s (16.4 min) |
| Generative calls | 81 = 36.82 per chapter (the replay's bar 40.0) |
| Yield | 2.50 entities per chunk (0.92 of F3's X7) |
| Live tokens | 203,416 of the 300,000 cap |
| Rate-limit lines, failed AI calls, failed jobs | 0, 0, 0 (a 429 absorbed by a retry is not logged) |
| Per task, p50 | 45 knowledge-graph calls 21.2 s, 7 atomic-note 19.6 s, 12 summaries 10.2 s, 8 structured-output 6.6 s, 9 Codex rerankings 3.1 s; queue waits under 10 ms |
| Statistic M (F4 C1's method) | **64** (237 identity rows, 173 entities), computed 2026-11-20. **Against the per-batch baseline's 58: +6 = +10.3 %, a miss** of the ±5 % band (±2.90 merges): `mVerdict` "miss", `mWithinFivePercent` false, partition F1 89.2 % (precision 82.6 %, recall 97.0 %), `secondRunDue` true (`.cache/f4/out/LIVER1/c1.json`, `identity-compare.md`). **Against X7G2's 64: +0, "within"**, partition F1 95.9 % (`vs-x7g2.md`): "within" holds only against X7G2. X7G2 read the same +6 over the per-batch baseline in F4, under the owner's acceptance of M = 64 against 58 (`docs/f4-decisions.md`, "Owner decisions of 10-24 (afternoon)": "C1 is accepted: … M = 64 against 58, the extra merges being correct cross-batch duplicates"; `docs/kpi-f4.md`, C1 and T87). Both reports warn that the extraction is not identical (245 rows against 237), so M is compared across different extractions; F5 sets no bar on M (a reported value) |

Live time is no forecast from the replay: R1's wall is 2.15 times the c = 2 replay of 11-16 (455.9 s) and 1.66 times
the serial one (591.0 s); the live calls are slower than the recorded ones. **The paid clause stays open (Q17):** R3
of D24 (the paid API-key import at c = 4, about 204k tokens at that route's price; not the repair card R3) was not
run; no money was spent on a paid route. No forecast of the paid route's time was written: the one candidate, the
replay's speed-up, does not forecast live time. R2 of the Codex budget (the lane probe; not the repair card R2) was
not due: R1 logged no rate-limit line.

### Atlas (T153, D21)

**No-go on the frozen criterion** (registered in `bdf58900` before any run; result `b9ff8f78`): level-1 contiguity
passes on both datasets (golden-small 0.761, ENV-C 0.958; bar ≥0.70), seed-to-seed Procrustes disparity fails on both
(0.476 and 0.910; bar ≤0.20). Golden-small is weak (7 level-1 branches, 160 notes). No re-registration was made.
Report: `docs/spikes/atlas-f5.md`. F6's Atlas box stays unbuilt unless a re-registration is reported as one.

## The repairs of SOAK24B (R0-R7)

F4's C4 accepted SOAK24B's 3.84 % repairs with their causes fixed in F5 (`docs/kpi-f4.md`, C4); each card's line is
in `docs/f5-decisions.md` ("Repairs of SOAK24B").

| Card | State | Evidence |
| --- | --- | --- |
| R0 | merged (`ea0bcc4e` … `b7dcfc38`), exports run 11-16 | `.cache/f5/repairs/replay-inputs/` |
| R1 | merged; R1c replay 63 of 63 usable, repair calls 21 of 63 against a bar of 3 (a missed cost target, recorded) | decisions, R1 line |
| R2 | merged (an undecided judge pair no longer fails its job) | decisions, R2 line |
| R3 (repair: the judge's grammar) | **not merged**: its gate failed on McNemar (re-asks 18.5 % against 19.0 %, p 0.125); R3b goes to F6 W1 | decisions, R3 line; `w1-followups.md`, R3b |
| R4 | merged (naming records its rejection kinds) | decisions, R4 line |
| R5 | merged; stage 2 passed every bar but two on the held parent (17 of 64 first answers repeat it, bar 10 %; 1 final, bar 0) | decisions, R5 lines |
| R6 | **waits for the helper's rebuild**: outcome 1 proven with the old helper; the comparison with the new helper is owed | decisions, "Night of 2026-11-17" |
| R7 | merged on N1's outcome A and N2 (0 of 296 notes cite an id outside their batch) | decisions, R7 lines |

No 25 h re-run was made (C4's decision). R5 moved the local writer's naming request, so `topics:e2e` missed one call
on its F4 cassette on 11-18 (`e2e-plos-f4`); that miss led to the Hybrid route of 2026-11-20 (open items below).
`journeys-f5` was recorded after R5's merge; a first run has no held parent, so `firstrun:e2e` is unaffected.

## Plan boxes: UI cards and their gate U records

U1: the merge entry in `.cache/f4/RUN.md` (GMT). U2: the group reading that covers the card's screens.

| Box | Landed | U1 | U2 |
| --- | --- | --- | --- |
| T124 primitives | `e8be6bf4` | 11-11 14:45 (round 2, 8/8/8) | interactions `u2l-1120`: the primitives sheet on offline captures only; its parts show in every live capture |
| T135 shell chrome | `646b45ad` | 11-11 21:33 | workspace `u2i-1120` (shell, rail); destinations `u2h-1120` |
| T136 panel stack, path ribbon | `488e20d7` | 11-11 21:33 | workspace `u2i-1120` |
| T140 Source panel | `1aa9f5e4` | 11-12 01:53 | workspace `u2i-1120` |
| T141 Note and Topic panels, Explore | `d76a02a8` | 11-12 03:54 | workspace `u2i-1120` (note, topic); destinations `u2h-1120` (Explore) |
| T142 Inbox and Map hosting, Shape | `0db1c5f5` | 11-12 03:01 | destinations `u2h-1120` |
| T143 context panel | `0a8df8d9` | 11-12 02:56 | workspace `u2i-1120` |
| T144 hover previews, quick-look | `12b4ac48` | 11-12 01:53 | interactions `u2l-1120`: the hover card live (J4) and offline; quick-look on offline captures only |
| T145 Cmd-K, results panel | `8f7cd8d4` | 11-12 02:34 | destinations `u2h-1120` (the palette); the search results panel offline in `u2l-1120` |
| T146 Ask panel, Question page | `3cc5dc53` | 11-12 03:23 | interactions `u2l-1120`: J6 live (the streaming answer, the Question page, the citation's landing) and offline (the Question page's stored and live forms) |
| T147 Entity panel | `251dbd45` | 11-12 00:56 | workspace `u2i-1120` |
| T148 Home | `c84fc71a` | 11-12 01:35 | destinations `u2h-1120` |
| T149 Library | `3ad73f96` | 11-12 02:34 | destinations `u2h-1120` |
| T150 Add flow, import panel | `a1e00c5a` | 11-12 04:10 | interactions `u2l-1120`: J1 and J2 live (the first run's import step, Add through Cmd-N); the Add menu, the drop overlay and the import panel's two modes on offline captures only |
| T151 Map › Relations canvas | `721a5e9b` | 11-12 03:21 | destinations `u2h-1120` |
| T152 Map › Relations table | `7db97937` | 11-12 04:10 | destinations `u2h-1120` |
| T161-T165 Settings v2 | `ccb93e99`, `c4591543`, `0ca6d81a`, `4afe686f`, `0a29f809` | 11-12 04:41-05:56 | Settings `u2a-1117`, `u2c-1117` |
| T173 context Activity and Ask | `87ca6f6a` | 11-12 04:10 | workspace `u2i-1120` |
| T176 Inbox suggestions | `e0efc345` | 11-12 01:06 | destinations `u2h-1120` |

Every F5 box is ticked in `docs/plan.md` with its evidence, T167 (`bb28d4a0`, `8c0c2951`) and T168 (this record)
included.

## What F5 leaves open

| Item | Where it goes | Owner card or decision |
| --- | --- | --- |
| X1 at the first run: 5 gestures against the design's 2 (D32's import panel as onboarding's step) | F6: the first run's step 3 on the `#empty` drop zone and a new J1 recording | D32 (amended 2026-11-18), Q19; `w1-followups.md` ("Follow-ups from the night of 2026-11-17 to 11-18") |
| The journeys run two DEV drains: they exercise neither the product's coalescing of link jobs nor topic naming mid-import (in gate runs a new topic stays "Tópico sem nome" until the import settles) | F6: why two runs of one import rank different pairs and coalesce differently; deferring naming while notes are placed was named an F6 W1 candidate | decisions, "Night of 2026-11-17 to 11-18"; `w1-followups.md` |
| Gate U2's polish lists: destinations (sixth reading), workspace (seventh, with the eighth's one polish regression: the "·" before "seção …" on the source's note rows), interactions (eighth, 14 findings from each critic) | F6's design tracks | `w1-followups.md`, "Gate U2, sixth / seventh / eighth reading" |
| T124, T144, T146 and T150 were read partly on offline captures (no live capture path) | a live capture path for these surfaces: no card named | the interactions decision of 2026-11-20 |
| R3b (the judge's same-root refusals) | F6 W1 (owner, 2026-11-17: "Pode deixá-lo entrar na F6") | `w1-followups.md`, R3b |
| R6 (the lost `<`): the comparison with the rebuilt helper; the live X7-REF run R1 again on a re-validated base, decided when R6M lands; ranker parity after the rebuild | waits for the helper's rebuild (Metal Toolchain); F6's provisioning | decisions, "Night of 2026-11-17"; `w1-followups.md` |
| "New this week": in a week when the whole library arrives or the tree is rebuilt, the root's `topics.tree` 42-50 ms, `topics.page` 96-100 ms, `topics.shape` 46-50 ms per call; accepted (F2 T16's per-endpoint bars hold, TOPICREAD above) | per-topic daily counts kept by the writer (a migration): an F6 option for the owner | D20 (amended 2026-11-20, cost) |
| The live-screens Topic screen misses its overview on the borrowed 11-12 base (rc 1 on that one check from the sixth capture on); J3 on the gate's base draws it | not built in F5 | RUN.md 2026-11-20 13:05; `w1-followups.md` |
| The local writer's naming request (R5) has no replay on a real local model: `topics:e2e` moved to the Hybrid route on 2026-11-20 because the recording's local writer (Qwen3.5-9B) was deleted on the owner's word | a replay needs an installed local writer: a model change needs the owner (decision 26) | decisions, "2026-11-20: the exit batch" |
| R5's held parent: first answers still repeat it (26.6 %, bar 10 %); the repair card R1's second Areas calls (21 of 63) | follow-ups: the re-ask's wording for a held parent; a floor that covers small inputs | decisions, R1 and R5 lines |
| R7: the notes prompt still carries chunk UUIDs (deviates from `rules/ai.md`) | aliases `c1..cN` with re-recorded cassettes, after F6's exit runs | decisions, R7 line |
| Routed at U2's first reading: the context panel's default visibility, the Inbox's "Resolvidas hoje" and "Ver resolvidas", a notes-only count in the tree's read, Settings' 20 polish items, the graph labels | cards of their own (graph labels: F6's design track); the log records no merge of the first four | decisions, "Night of 2026-11-17" |
| The Help menu is an empty submenu; `sourceDetailSchema.graph` has no renderer reader; "add a child source" has no host; the v1 half of `shared/settings-registry.ts` has no caller; `monitoring.detail` | not built in F5; F6 (import rebuild; T206, T207; T203) | decisions, "Morning of 2026-11-18"; RUN.md 2026-11-20 13:05 |
| X11's named list (`activeMatchingPresetId`, `jobs.history.dismissed-through.v1`) | accepted as recorded (orchestrator, 2026-11-20); a reader or a removal when the matching presets or the task history are next touched | `settings-registry.test.ts` `knownUnread` |
| Cmd-K stalls of 2.6-3.1 s (three keys per X3(b) run on 11-16; cause open); accented characters are not measured by X3(b) | follow-ups | `w1-followups.md`, night of 2026-11-16 |
| Omni full mode is not measured | no card | this record |
| The golden runner hides a stage skipped for `waiting_for_decider`; `decideRouteStatus` does not compare the runtime build; bases whose ranker validation names an old helper | follow-ups | `w1-followups.md`, night of 2026-11-16 |
| E1's finding: an open Topic page patches a stale overview at P0 under Off with no user act | decide and record | `w1-followups.md`, night of 2026-11-16 |
| The pg deprecation warning on the start path | follow-up | `w1-followups.md` |
| Tree quality and Inbox volume seen on the captures (142 "decisões" after two sources; the second source under the first paper's topic); entities without a place | the owner's review after F6; a reading by day | `w1-followups.md` |
| X10: non-advanced entries below the fold at 1440×900 on the rail-then-section path | F7 triage | decisions, X10 row |
| The X7 serial arm's worktree (`5aa8effb`) has no window knob and opens its window the old way | none needed while it stays a reported arm | RUN.md 2026-11-20 19:30 |
| The paid-route import time (R3 of D24, Q17; not the repair card R3) | only if the owner approves | Q17 |
| Q38 (the Inbox count with thousands of routed suggestions) and the gate D defaults Q22-Q37 | the owner, in F7 at the latest | decisions, owner questions |

## Spend

Codex (gpt-5.6-luna, the owner's subscription; no ceiling, owner 2026-11-11), live tokens of F5's record and live runs
as the log gives them: `journeys-f5` REC 257,788, REC2 7,020, REC3 14,490, REC4 14,348, REC5 21,927; LIVE-R1
203,416; `e2e-plos-f5` 335,986 (2026-11-20). Sum 854,975. The exit run only replayed: 0 misses in every replay item
(X7E and X7S 724 served each, TE 816, FR 1,067, the four journeys runs, GOLDEN with every remote call replayed). On
2026-11-16 the golden replay's 30 refresh requests with a stale token failed before any answer. No paid route was
used (Q17).

## Close (T168, Fri 2026-11-20)

**Gate X holds at `81283b1c`.** The official exit run of 19:43 → 21:39 is green in every item; X1-X12 are met, four of
them with a recorded exception; the non-regression list is green; gate U2 passed in its four groups on 2026-11-20;
rule lines are 803 of 900; R1 is reported with the paid clause open (Q17); Atlas is recorded (no-go). Every F5 box is
ticked with its evidence. The closing commit is this record's merge on `refactoring`; no tag is made.

Recorded exceptions, none hidden:

1. **X1 at the first run:** 5 gestures from the file choice against the design's 2, because onboarding's import step
   is D32's advanced import panel until F6 (Q19); the bar of 2 is met at Add (J2: 0).
2. **X3(a) on SEED30K:** p95 122.1 ms with its EXPLAIN gate failed on the synthetic titles, reported only by the
   decision of 2026-11-16; ENV-C and ENV-G gate and pass.
3. **X5 and gate U2 for T124, T144, T146 and T150:** judged on the journeys' live captures and on offline captures (the
   interactions group), because these surfaces have no live capture path.
4. **X11:** two named known-unread stores, accepted as recorded.

Beside them stand the open items above: the two DEV drains of the journeys, R3b, R6, the "new this week" per-call cost
accepted in D20, the live-screens Topic overview on the borrowed base, the local writer's naming request without a
real-model replay, the paid clause (Q17) and the polish lists that go to F6.
