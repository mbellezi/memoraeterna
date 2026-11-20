# F5 measurements

Dated measurements of F5 (Unified workspace): plan box T168 and gate X. Bars, methods and readings:
`docs/f5-decisions.md` (sections "Exit bars X1-X12", "Non-regression", "Reported values", the gates, D20-D24, D32
and the dated sections from "Night of 2026-11-16" to "2026-11-20: the exit batch"), which wins over the spec
`.cache/f5/spec-final.md` (section 5). Run log and raw outputs: the hand-over log `.cache/f4/RUN.md` (F5's entries from
2026-11-11; times GMT until 11-12, -03 from 11-13); the night folders `.cache/f5/night-1116a/`, `night-1116b/`,
`night-1117/`, `night-1118b/` and `night-1120/` (the exit run: runbook `EXIT.md`, script `run-exit.sh`, results
`exit-results.json`, one `<ID>.log` per item); `.cache/f5/x7ref/` (X7-REF and LIVE-R1); `.cache/f4/out/LIVER1/`
(LIVE-R1's statistic M); `.cache/f5/u2/` (gate U2's critics); the journeys' evidence under the proof worktree
`memoraeterna-f5-proof/.cache/f5/journeys/<run>/` (P below). Run ids are UTC; times are -03.

Draft of 2026-11-20 (T168, first half). Every value the exit run gives is written `[[EXIT:<ITEM>:<what>]]`; the
comment at the end of this file's source names the field or log line that fills each one. Nothing below is read from
the rehearsal of the exit chain on `34231eb0` (2026-11-20 from 15:02): it shook the chain out and is not a result.

## Exit subject

| Item | Value |
| --- | --- |
| Exit commit | `refactoring` at [[EXIT:BUILD:commit]], checked out detached in P by BUILD (`npx tsc -b`, `npm run build -w @app/desktop`): [[EXIT:BUILD:result]] |
| Exit run | `.cache/f5/night-1120/run-exit.sh`, 20 items in order (BUILD CHECK GOLDEN SCREENS JA1 JB1 JA2 JB2 OMNI TE FR C3 S4A S4B TOPICREAD X3B BRANCH WEBGL X7E X7S), [[EXIT:BUILD:start]] → [[EXIT:X7S:end]]; the timed part is OMNI to X7S, with at most three text agents beside it |
| Hybrid preset | unchanged since F4 (decision 26; the owner on 2026-11-15): local GGUF embedder and MLX ranker, Codex gpt-5.6-luna for the writer routes, Decisions off |
| MLX helper | `20153469` (T99) in the main checkout and in P; the X7-REF arms link F3's build `44d081e0`, checked by SHA-256 before each arm (decisions, "Night of 2026-11-16"); R6's rebuild has not happened |
| Journeys | cassette `journeys-f5` after pass 5 (REC5); base `20261118T134435Z-rec5/stub` (85 notes, 10 topics, 138 relations), made by the record run's teardown; link jobs and topic naming in DEV drain mode; a launch fails on any cassette miss (`f0c34ea7`) |
| `topics:e2e` | cassette `e2e-plos-f5`, recorded on 2026-11-20 on the Hybrid route (TEROUTE `33f84669`); `e2e-plos-f4` (local writer) is history |
| `firstrun:e2e` | cassette `firstrun-hybrid-f4` (F4 E6's record), one gated replay |
| X7-REF | cassette `f4-x7g2` (758 entries); a golden reset of an `env-g-m2b` clone; c = 2 arm at the exit commit in worktree `memoraeterna-f5-x7c2`; serial arm at `5aa8effb` (`4504acf7` plus the two replay-guard commits) in `memoraeterna-f5-x7s` |
| Benches | from P at the exit commit, on APFS clones under `P/.cache/f5/scratch/exit-1120/` of `.cache/f5/scratch/gate-m/{env-c,seed30k,env-g}` and `.cache/f4/gate-m/*-pre-f4` (C3) |

## Gates D, M, J and U

| Gate | Result | Evidence |
| --- | --- | --- |
| D (T108, 2026-11-11) | passed: D Today as the base (24.5 of 30) in A's visual language, amendments A1-A9 | `docs/design/f5-workspace.md`; decisions, gate D row |
| M (2026-11-11, 10:12-10:17 GMT, at `9e84ef72`) | 0066 and 0067 on clones of `env-c`, `env-g`, `env-soak24` and SEED30K: worst 336 ms on `env-c` (0066 15 ms + 0067 321 ms) against ≤15 s; `db:questions:verify` and `db:search-indexes:verify` exit 0; all 10 omni arms on their index; Ask's plan with no content `to_tsvector(` | `.cache/f5/gate-m.md` (Overall: PASS) |
| J (2026-11-18 10:57 → 11:30) | green twice with zero misses: ga1 `20261118T140245Z-ga1` and ga2 `…141623Z-ga2` (J-idle, J1, J2, J3 read topic, J3 X2: 5 passed each, 10.5 min), gb1 `…141316Z-gb1` and gb2 `…142659Z-gb2` (J4, J5, J6, J7, J8: 5 passed each, 3 min); P at `802317ea`, app built at `a73832b9`; FILL3 gained 0 entries | decisions, "Morning of 2026-11-18"; `P/.cache/f5/journeys/<run>/report.json`. It supersedes the 01:49 green of the same day (chain L, `61c20c5e`) |
| U1 (per card, before merge) | each UI card merged after an Opus (high) UX reviewer and the orchestrator read its captures (4 states, both themes, 960 and 1440 px) | the merge entries of `.cache/f4/RUN.md` (plan boxes below) |
| U2 (per group, live) | Settings passed at readings 1 and 3; destinations passed at reading 6; workspace passed at reading 5, held at reading 6 by one regression (fixed in `eafdbec5`), seventh reading: [[EXIT:U2W:seventh reading]] | table below |

Gate U2's readings. Each is a live capture of the 31 screens (29 in the first) of `.cache/f5/night-1118/u2c-screens.json`
on the borrowed 11-12 base (`wf_f7dd8a2d-ecd-1`), read by two independent Opus (high) critics per group; scores are
intuitive / beautiful / professional; the bar is 8 on every axis from both critics with no "fix" finding (the owner's
rule of 2026-11-14). Raw records: `.cache/f5/u2/<reading>/critics-raw.json`.

| Reading | Capture, build | Settings (45-58) | Workspace (01-22) | Destinations (23-44, 59-62) |
| --- | --- | --- | --- | --- |
| 1 `u2a-1117` | `20261117T045630Z-u2a`, P `5ffaf921` | **pass** 8/8/9, 8/8/8 | fix 5.5/7/6, 5/6/5 (13 fix each) | fix 6.5/7/6.5, 6/6.5/6 (6 each) |
| 2 `u2b-1117` | `20261117T083112Z-u2b`, P `cb89d8a5` | not read | fix 7/7.5/7 twice (6 each) | 8/8/8 pass and 7.5/7.5/7.5 fix (2) |
| 3 `u2c-1117` | `20261117T174100Z-u2c`, P `b59dd532` | **pass** 8/8/9, 8/8/8 | fix 8/8/7.5 twice (1 and 2) | fix 7/7.5/7, 7.5/7/7 (4 each) |
| 4 `u2f-1118` | `20261118T131409Z-u2f`, P `72429206` | not read | 8.5/8/8 pass and 8.5/8.5/7.5 fix (1) | fix 8/7.5/7.5, 8/7.5/7 (1 each) |
| 5 `u2g-1118` | `20261118T133718Z-u2g`, P `a73832b9` | not read | **pass** 8.5/8.5/8, 8.5/8/8.5 (0 fix) | 8/7.5/7.5 fix (1) and 8.5/8/8 pass |
| 6 `u2h-1120` | `20261120T173420Z-u2h`, P `34231eb0`; supplement J3 `20261120T173706Z-j3h` | not read | fix 8.5/8.5/7.5 twice (1 each: a regression) | **pass** 8.5/8/8.5 twice (0 fix) |
| 7 | [[EXIT:U2W:seventh reading]] | not read | [[EXIT:U2W:seventh reading]] | not read (the u2h files compared byte for byte) |

Settings was left out from the fourth reading on: it passed twice, and later changes touched only its "old settings"
link (T166) and a disabled toggle's opacity in a shared primitive. The destinations group is accepted on capture
`20261120T173420Z-u2h` at `34231eb0` and frozen for F5; its polish list is in `.cache/f5/w1-followups.md` ("Gate U2,
sixth reading"), for F6's design tracks. The sixth reading's capture was rc 1 on one check: the Topic screen's launch
misses the overview call on the borrowed base (open items below); the J3 run on the gate's base supplements it.

## Gate X: exit bars X1-X12

| Bar | Registered bar | Measured | Verdict | Evidence |
| --- | --- | --- | --- | --- |
| X1 import to notes and path | **≤2** gestures from the file choice at Add (J2); J1 records the first run | gate J: J2 0 gestures from the file choice (ga1, ga2), the Source pushed 148 and 149 ms after Cmd-N, 1 gesture from Cmd-N; J1 5 (D32's import panel). Exit: J2 [[EXIT:JA1:X1 gestures from the file choice]] and [[EXIT:JA2:X1 gestures from the file choice]]; J1 [[EXIT:JA1:X1 first run]] and [[EXIT:JA2:X1 first run]] | met at Add on gate J; the first run holds 5 under D32 (amended 2026-11-18), the design's 2 open until F6; exit: [[EXIT:JA2:X1 verdict]] | J2 and J1 annotations in `P/.cache/f5/journeys/<JA run>/report.json` |
| X2 path with 0 clicks | **5/5 kinds, 0 gestures, segments equal** (a note below level 1 shows ≥2) | gate J: 5 kinds by deep link and by Cmd-K, segments equal (the note 2 and 2), 0 of the first 200 entities by id without a place before the one read; exit: [[EXIT:JA1:X2 annotation]], [[EXIT:JA2:X2 annotation]]; the ribbon in every object panel's success state by `screens --check` ([[EXIT:SCREENS:captures and failures]]) | met on gate J; exit: [[EXIT:JA2:X2 verdict]] | J3 X2 test; SCREENS.log |
| X3(a) Cmd-K service p95 | reported, ≤60 ms expected *(cal.)*; the EXPLAIN gate counts on ENV-C and ENV-G (decision of 2026-11-16) | 11-16 at `b4888f87`: ENV-C 28.2 ms, ENV-G 2.6 ms; SEED30K 129 ms reported (the synthetic "Note n" titles). Exit: ENV-C [[EXIT:OMNI:env-c p50, p95, EXPLAIN]], ENV-G [[EXIT:OMNI:env-g p50, p95, EXPLAIN]], SEED30K [[EXIT:OMNI:seed30k p50, p95]] | reported; [[EXIT:OMNI:verdict]] | `night-1120/OMNI.log`, `night-1120/omni/` |
| X3(b) Cmd-K end-to-end p95 | **≤100 ms** | 11-16 at `3e27bdf3` (run `20261116T091941Z-x3b`): 49.8 ms over 878 keys, 0 unresolved, `idleKeys` 31; exit: [[EXIT:X3B:run id, p95, keys, unresolved]] | 11-16 met; exit: [[EXIT:X3B:verdict]] | `P/.cache/f5/journeys/<X3B run>/cmdk-latency/report.json` |
| X4(a) renderer pollers | **0 and 0**, pinned | `rendererSetIntervals` and `rendererPollLoops` at 0 since T126 (`dc75dd54`); exit: [[EXIT:CHECK:ratchet values]] | [[EXIT:CHECK:X4a verdict]] | ratchet inside CHECK |
| X4(b) J-idle | **0** uncaused invocations in 60 s idle in each of the 5 destinations and Settings | gate J: 0 in all six places (ga1, ga2); exit: [[EXIT:JA1:J-idle uncaused]], [[EXIT:JA2:J-idle uncaused]] | met on gate J; exit: [[EXIT:JA2:J-idle verdict]] | J-idle annotations |
| X5 four states | **100 %** of implemented surfaces, 0 check failures; U1 and U2 records | `npm run screens -- --check` on `72429206`: 960 captures, 0 failures (`memoraeterna-f5-proof/.cache/f5/screens/20261118-090538`); exit: [[EXIT:SCREENS:captures and failures]]; `screens.test.tsx` inside CHECK; U1 for every UI card, U2 for every live group, none for the surfaces that cannot be captured live (plan boxes below) | the check: [[EXIT:SCREENS:verdict]]; the records: open for T124, T144, T146 and T150, and for the workspace group until [[EXIT:U2W:seventh reading]] | SCREENS.log; `.cache/f5/night-1117/u2a-screens.md` lines 52, 203, 207-210 |
| X6 i18n parity | **0 defects** | `packages/i18n/src/parity.test.ts` (T110, `41b846e7`) inside every full check; exit: [[EXIT:CHECK:test files and tests]]; identical-to-English counts per locale: [[EXIT:CHECK:X6 identical counts per locale]] | [[EXIT:CHECK:verdict]] | CHECK.log |
| X7 destinations | **exactly 5** | `destinations.test.ts` ("exactly the five rail destinations, in rail order"); J1 counts the rail in every gate J run | met (unit test in CHECK, J1 green on gate J); exit: [[EXIT:JA2:tally]] | CHECK.log; J1 |
| X8 Settings sections | **≤7** | `settings-registry.test.ts` ("at most seven sections"): 7 | met; exit: [[EXIT:CHECK:verdict]] | CHECK.log |
| X9 search finds | (1) label top 5 for 100 %; (2) held-out top 5 ≥90 % per locale and ≥1 per entry and locale | `settings-search.test.ts`: after X9-BLIND (`fab48e15`, 2026-11-12) 97 ids, held-out top 5 en 97.4 %, pt-BR 99.3 %, es 98.7 %, fr 98.0 %, it 98.0 %, no entry uncovered; live in J7: pt-BR 151 of 152 (99.3 %) | met; exit: [[EXIT:CHECK:verdict]], J7 [[EXIT:JB1:X9 live pt-BR]] | RUN.md 2026-11-12 17:56 GMT; J7 annotations |
| X10 ≤2 gestures from the rail | **100 %** in ≤2 gestures | J7 in gate J: 72 entries, 72 landed focused in ≤2 gestures, 69 by the first held-out query and 3 by their label (`ai.thisMac`, `knowledge.controls.v1.onlyIdle`, and one `sourceRelationSettings` entry); the rail-then-section path measured, 25 non-advanced entries below the fold at 1440×900, not gating (the reading of 2026-11-15); exit: [[EXIT:JB1:X10 search]], [[EXIT:JB2:X10 search]] | met on gate J; exit: [[EXIT:JB2:X10 verdict]] | J7 annotations (gb1, gb2) |
| X11 no unread settings | **0** | the reader test of `settings-registry.test.ts` (D17) passes with a named list of two known-unread stores: `activeMatchingPresetId` (Advanced › Matching; read only by the Settings screen and the settings loader) and the persisted state `jobs.history.dismissed-through.v1` (read by a function nothing calls) | met with the named list (the registry entry is the open question below); exit: [[EXIT:CHECK:verdict]] | the test's `knownUnread`; `docs/settings-inventory.md` lines 461-462; RUN.md 2026-11-12 02:11 GMT |
| X12 AA both themes | **0 failures** (tokens and every journey step, both themes) | `npm run contrast` inside the full check (394 pairs on `72429206`); gate J: 0 contrast failures in J4, J5, J6, J7 and J8 (gb1, gb2), J7 4,230 samples over 19 section screens on 11-12; U2's captures 0 contrast failures from the fifth capture on; exit: [[EXIT:CHECK:contrast]], [[EXIT:JB1:contrast failures]], [[EXIT:JB2:contrast failures]] | met on gate J; exit: [[EXIT:JB2:X12 verdict]] | CHECK.log; journeys annotations |

X1's first-run value is not a pass of the design's bar: the first run's import step is D32's advanced import panel until
F6 (Q19), 5 gestures from the file choice for a paper with sections (choose, Abrir, Continuar, Continuar, Importar).
J1 holds 5 so it cannot regress; the bar of 2 is read at Add, where J2 measures it.

## Non-regression (spec 5.4, at exit)

Every row is one exit item; "last before exit" is the reading of record before the exit run.

| Item | Bar | Last before exit | Exit run | Result |
| --- | --- | --- | --- | --- |
| Full check | exit 0 (typecheck, tests, format, lint, ratchet, contrast; rule lines ≤900) | `72429206`, 11-18: 943 files, 11,608 tests, 4 skipped; contrast 394 pairs; ruleLines 802 | CHECK in the main checkout at the exit commit: [[EXIT:CHECK:test files and tests]], ratchet [[EXIT:CHECK:ratchet values]] | [[EXIT:CHECK:verdict]] |
| electron-vite build | exit 0, the sandbox preload line | `78ef2d54`, 11-18 | BUILD | [[EXIT:BUILD:result]] |
| `npm run screens -- --check` | 0 failures | `72429206`: 960 captures, 0 failures | SCREENS | [[EXIT:SCREENS:captures and failures]] |
| `topics:e2e` replay | E6 PASSED, 0 misses | 11-20 14:28-14:30, `e2e-plos-f5` at `33f84669`: E6 PASSED, 816 served, 0 misses, 72 notes and 10 topics, every topic named in pt-BR (`night-1120/TE-rep/`) | TE | [[EXIT:TE:E6, served, misses]] |
| Golden-small replay | G1 PASS, the four pinned digests unchanged, every remote call replayed | TAG `F5N1116b` at `b4040c0d`, 11-16 (F4's close) | GOLDEN, TAG [[EXIT:GOLDEN:tag and result]] | [[EXIT:GOLDEN:verdict]] |
| C3 Ask p95 after 0067 | SOAKDB ≤176 ms, CORP ≤500 ms | `b461481d`, 11-16: 34.95 ms and 160.65 ms, migrations 68 | C3: SOAKDB [[EXIT:C3:SOAKDB p95]], CORP [[EXIT:C3:CORP p95]], migrations [[EXIT:C3:migrations after]] | [[EXIT:C3:verdict]] |
| `notes.page` and neighborhood on SEED30K | ≤5 ms; depth 1 ≤20, depth 2 ≤50 ms | `b461481d`, 11-16: 3.65 ms; 2.02 / 2.67 ms | S4A: [[EXIT:S4A:service, depth 1, depth 2 p95]] | [[EXIT:S4A:verdict]] |
| `objects.locate` on SEED30K | ≤50 ms | `559f0fc3`, 11-16: 0.85 ms, Overall PASS | S4B: [[EXIT:S4B:locate p95 and Overall]] | [[EXIT:S4B:verdict]] |
| X7-REF replay, c = 2 | ≤40.0 generative calls per chapter, 0 misses, every check green | tag `1116T0713`, c = 2 arm at `29f17ca7`: 80 calls = 36.36 per chapter, 20 of 20 checks, digests equal to X7G2's | X7E, tag [[EXIT:X7E:tag]]: [[EXIT:X7E:calls per chapter]], [[EXIT:X7E:misses and checks]] | [[EXIT:X7E:verdict]] |
| `firstrun:e2e` replay | T1 - T0 + D ≤10:00, 0 misses | FR2 at `78ef2d54`, 11-18: 5:59 + 0:13 = 6:12, 1,067 served | FR: [[EXIT:FR:T1-T0+D]], [[EXIT:FR:served and misses]] | [[EXIT:FR:verdict]] |
| Journeys twice | J1-J8 and J-idle green twice, `retries: 0`, 0 misses | gate J (above) | JA1 [[EXIT:JA1:run id and tally]], JB1 [[EXIT:JB1:run id and tally]], JA2 [[EXIT:JA2:run id and tally]], JB2 [[EXIT:JB2:run id and tally]] | [[EXIT:JA2:journeys verdict]] |
| `test:graph-webgl` | passes | 11-17 (W3's close): p95 13 ms over 120 frames | WEBGL: [[EXIT:WEBGL:result]] | [[EXIT:WEBGL:verdict]] |
| Topic reads (D20's bench, added) | F2 T16's per-endpoint p95: tree ≤20, page ≤50, shape ≤100 ms, three arms | the builder's and the cost reviewer's runs of 11-20 (D20) | TOPICREAD: [[EXIT:TOPICREAD:arms]] | [[EXIT:TOPICREAD:verdict]] |

The exit run adds X3B (spec 5.2: the orchestrator re-runs X3(b) at X) and BRANCH (a reported value) to the spec's
list. The bench runs (OMNI, S4A, S4B, TOPICREAD, C3, BRANCH) run from P at the exit commit, not from the main
checkout as on 11-16 (EXIT.md, assumption 3).

## Reported values (spec 5.5; no bar)

| Value | Reading | Evidence |
| --- | --- | --- |
| J1 T0 → T1 | gate J: 1:31 and 1:34 of served calls (ga1, ga2): not a time reading; E6's ten minutes stay on `firstrun:e2e` (FR above). Exit: [[EXIT:JA1:T0 to T1]], [[EXIT:JA2:T0 to T1]] | J1 annotations |
| X1's count from Cmd-N | gate J: 1 (`Meta+N`) | J2 annotations |
| Omni full mode p95 and degraded share | not measured: `bench:omni` runs quick mode only (`mode` in its JSON); no F5 run reads full mode | `.cache/f5/night-1116a/omni/*.json` |
| X3(b) queue wait and never-sent share | 11-16: queue wait p95 2.6 ms (`3aeb1142`); never-sent share 0.165 after CMDKMIN (`3e27bdf3`). Exit: [[EXIT:X3B:neverSentShare and queue wait]] | `cmdk-latency/report.json` |
| `relations.branch` p95 (≤150 ms expected) | `559f0fc3`, 11-16: ENV-C root 73.1 ms, ENV-G 4.2 ms, EXPLAIN PASS on both. Exit: [[EXIT:BRANCH:env-c and env-g slowest p95 and EXPLAIN]] | `night-1120/branch-<p>.json` |
| Canvas frame time p95 (≤33 ms expected) | 11-16 13.8 ms, 11-17 13 ms over 120 frames. Exit: [[EXIT:WEBGL:frame p95]] | WEBGL.log |
| Import parallelism, replay | serial against c = 2 with recorded timing, tag `1116T0713`: 591.0 s against 455.9 s (c = 2 takes 0.77 of the serial wall), the same 80 calls and output digests (chunks 66, notes 62, note relations 48, summaries 8, entities 179). Exit: [[EXIT:X7S:wall c2/serial]], outputs equal [[EXIT:X7S:outputs equal]] | `.cache/f5/x7ref/reading-1116T0713.json` |
| Cap-bound sources (D23) | 0 on three libraries (both X7-REF cassettes and golden-small: no source reached 250 entities) | `.cache/f5/t122/cap-bound.json` |
| Permutation equality | 20 of 20 seeds byte-equal for graph extraction and for the summary map; crash then resume 20 of 20 equal to the serial run (T122's tests; a mutation making outputs follow completion order fails 3) | `.cache/f5/w1-followups.md`, `impl:T122` |
| R1, live X7-REF at Codex c = 2 | below | |
| Atlas | below | |
| Ratchet at exit | after the removal chain (11-18): rawPaletteClasses 412 (was 1,491), arbitraryFontSizes 7 (41), windowDialogs 1 (12), productLinesOver200 123 (152), ruleLines 802. Exit: [[EXIT:CHECK:ratchet values]] | CHECK.log |
| Settings entries per section | 72 entries in registry v2 (T159); per section: [[EXIT:REG:entries per section]] | `settingsRegistryV2` |
| X9 held-out hit rate per locale | en 97.4 %, pt-BR 99.3 %, es 98.7 %, fr 98.0 %, it 98.0 % (`fab48e15`); two blind queries rank 6 (keyword tuning, not done) | RUN.md 2026-11-12 17:56 GMT |
| X6 identical-to-English counts | [[EXIT:CHECK:X6 identical counts per locale]] | the `[i18n parity]` lines of CHECK.log |

### R1: live X7-REF at Codex c = 2 (D24), and the paid clause (Q17)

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
| Statistic M (F4 C1's method) | **64** (237 identity rows, 173 entities): +6 against the per-batch baseline's 58, +0 against X7G2's accepted 64 ("within" ±5 %); canonical partition F1 95.9 % (`.cache/f4/out/LIVER1/vs-x7g2.md`, computed 2026-11-20). The same report warns that the extraction is not identical (245 rows against 237), so M is compared across different extractions |

Live time is no forecast from the replay: R1's wall is 2.15 times the c = 2 replay (455.9 s) and 1.66 times the serial
one (591.0 s); the live calls are slower than the recorded ones. **The paid clause stays open (Q17):** R3, the API-key
import at c = 4 (about 204k tokens at that route's price), was not run; no money was spent on a paid route. No forecast
of the paid route's time was written: the one candidate, the replay's speed-up, does not forecast live time. R2 (the
lane probe) was not due: R1 logged no rate-limit line.

### Atlas (T153, D21)

**No-go on the frozen criterion** (registered in `d6058f49` before any run; result `b9ff8f78`): level-1 contiguity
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
| R3 | **not merged**: its gate failed on McNemar (re-asks 18.5 % against 19.0 %, p 0.125); R3b goes to F6 W1 | decisions, R3 line; `w1-followups.md`, R3b |
| R4 | merged (naming records its rejection kinds) | decisions, R4 line |
| R5 | merged; stage 2 passed every bar but two on the held parent (17 of 64 first answers repeat it, bar 10 %; 1 final, bar 0) | decisions, R5 lines |
| R6 | **waits for the helper's rebuild**: outcome 1 proven with the old helper; the comparison with the new helper is owed | decisions, "Night of 2026-11-17" |
| R7 | merged on N1's outcome A and N2 (0 of 296 notes cite an id outside their batch) | decisions, R7 lines |

No 25 h re-run was made (C4's decision). R5 moved the local writer's naming request, so `topics:e2e` missed one call
on its F4 cassette on 11-18 (`e2e-plos-f4`); that miss led to the Hybrid route of 2026-11-20 (open items below).
`journeys-f5` was recorded after R5's merge; a first run has no held parent, so `firstrun:e2e` is unaffected.

## Plan boxes: UI cards and their gate U records

U1: the merge entry in `.cache/f4/RUN.md` (GMT). U2: the group reading that covers the card's live screens.

| Box | Landed | U1 | U2 | State |
| --- | --- | --- | --- | --- |
| T124 primitives | `e8be6bf4` | 11-11 14:45 (round 2, 8/8/8) | none: no route in the app; its parts show in every captured surface | open |
| T135 shell chrome | `646b45ad` | 11-11 21:33 | workspace `u2g-1118` (shell, rail); destinations `u2h-1120` | ticked in this draft |
| T136 panel stack, path ribbon | `488e20d7` | 11-11 21:33 | workspace `u2g-1118` | ticked (T167) |
| T140 Source panel | `1aa9f5e4` | 11-12 01:53 | workspace `u2g-1118` | ticked (T167) |
| T141 Note and Topic panels, Explore | `d76a02a8` | 11-12 03:54 | workspace `u2g-1118` (note, topic); destinations `u2h-1120` (Explore) | ticked in this draft |
| T142 Inbox and Map hosting, Shape | `0db1c5f5` | 11-12 03:01 | destinations `u2h-1120` | ticked in this draft |
| T143 context panel | `0a8df8d9` | 11-12 02:56 | workspace `u2g-1118` | ticked (T167) |
| T144 hover previews, quick-look | `12b4ac48` | 11-12 01:53 | none: a hover and Space on a row are not a view the capture tool can open | open |
| T145 Cmd-K, results panel | `8f7cd8d4` | 11-12 02:34 | destinations `u2h-1120` (the palette) | ticked in this draft |
| T146 Ask panel, Question page | `3cc5dc53` | 11-12 03:23 | none: the live capture runs with no fake remote, so an Ask would call the provider; the stored Question page was optional and is not in the list | open |
| T147 Entity panel | `251dbd45` | 11-12 00:56 | workspace `u2g-1118` | ticked (T167) |
| T148 Home | `c84fc71a` | 11-12 01:35 | destinations `u2h-1120` | ticked in this draft |
| T149 Library | `3ad73f96` | 11-12 02:34 | destinations `u2h-1120` | ticked in this draft |
| T150 Add flow, import panel | `a1e00c5a` | 11-12 04:10 | none: Cmd-N opens a native picker, the menu needs a chevron click and a drop is an OS drag | open |
| T151 Map › Relations canvas | `721a5e9b` | 11-12 03:21 | destinations `u2h-1120` | ticked in this draft |
| T152 Map › Relations table | `7db97937` | 11-12 04:10 | destinations `u2h-1120` | ticked in this draft |
| T161-T165 Settings v2 | `ccb93e99`, `c4591543`, `0ca6d81a`, `4afe686f`, `0a29f809` | 11-12 04:41-05:56 | Settings `u2a-1117`, `u2c-1117` | ticked (T167) |
| T173 context Activity and Ask | `87ca6f6a` | 11-12 04:10 | workspace `u2g-1118` | ticked (T167) |
| T176 Inbox suggestions | `e0efc345` | 11-12 01:06 | destinations `u2h-1120` | ticked in this draft |

The reasons for "none" are the U2 audit's (`.cache/f5/night-1117/u2a-screens.md`, lines 52, 203, 207-210). The
workspace boxes rest on the fifth reading; the sixth held that group on one regression of U2POLISH-W, fixed in
`eafdbec5`, and its seventh reading is [[EXIT:U2W:seventh reading]]. Gate X asks every F5 box ticked with evidence:
T124, T144, T146, T150, T167 (merged as `bb28d4a0` and `8c0c2951`, unticked) and T168 are not.

## What F5 leaves open

| Item | Where it goes | Owner card or decision |
| --- | --- | --- |
| X1 at the first run: 5 gestures against the design's 2 (D32's import panel as onboarding's step) | F6: the first run's step 3 on the `#empty` drop zone and a new J1 recording | D32 (amended 2026-11-18), Q19; `w1-followups.md` ("Follow-ups from the night of 2026-11-17 to 11-18") |
| The journeys run two DEV drains: gate J exercises neither the product's coalescing of link jobs nor topic naming mid-import (in gate runs a new topic stays "Tópico sem nome" until the import settles) | F6: why two runs of one import rank different pairs and coalesce differently; deferring naming while notes are placed was named an F6 W1 candidate | decisions, "Night of 2026-11-17 to 11-18"; `w1-followups.md` |
| R3b (the judge's same-root refusals) | F6 W1 (owner, 2026-11-17: "Pode deixá-lo entrar na F6") | `w1-followups.md`, R3b |
| R6 (the lost `<`): the comparison with the rebuilt helper; R1 again on a re-validated base, decided when R6M lands; ranker parity after the rebuild | waits for the helper's rebuild (Metal Toolchain); F6's provisioning | decisions, "Night of 2026-11-17"; `w1-followups.md` |
| "New this week": in a week when the whole library arrives or the tree is rebuilt, the root's `topics.tree` 42-50 ms, `topics.page` 96-100 ms, `topics.shape` 46-50 ms per call; accepted (F2 T16's per-endpoint bars hold) | per-topic daily counts kept by the writer (a migration): an F6 option for the owner | D20 (amended 2026-11-20, cost) |
| The live-screens Topic screen misses its overview on the borrowed 11-12 base (the sixth capture's rc 1); J3 on the gate's base draws it | not built in F5 (the destinations re-reading keeps the fifth reading's base so only the fix changes) | RUN.md 2026-11-20 13:05; `w1-followups.md` |
| The local writer's naming request (R5) has no replay on a real local model: `topics:e2e` moved to the Hybrid route on 2026-11-20 because the recording's local writer (Qwen3.5-9B) was deleted on the owner's word | a replay needs an installed local writer: a model change needs the owner (decision 26) | decisions, "2026-11-20: the exit batch" |
| R5's held parent: first answers still repeat it (26.6 %, bar 10 %); R1's second Areas calls (21 of 63) | follow-ups: the re-ask's wording for a held parent; a floor that covers small inputs | decisions, R1 and R5 lines |
| R7: the notes prompt still carries chunk UUIDs (deviates from `rules/ai.md`) | aliases `c1..cN` with re-recorded cassettes, after F6's exit runs | decisions, R7 line |
| T124, T144, T146 and T150 have no U2 record (not capturable live as the tool stands) | no card named; their boxes stay open | `.cache/f5/night-1117/u2a-screens.md` |
| The destinations' and the workspace's polish lists | F6's design tracks | `w1-followups.md` ("Gate U2, sixth reading"); RUN.md 2026-11-18 |
| Routed at U2's first reading: the context panel's default visibility, the Inbox's "Resolvidas hoje" and "Ver resolvidas", a notes-only count in the tree's read, Settings' 20 polish items, the graph labels | cards of their own (graph labels: F6's design track); the log records no merge of the first four | decisions, "Night of 2026-11-17" |
| The Help menu is an empty submenu; `sourceDetailSchema.graph` has no renderer reader; "add a child source" has no host; the v1 half of `shared/settings-registry.ts` has no caller; `monitoring.detail` | not built in F5; F6 (import rebuild; T206, T207; T203) | decisions, "Morning of 2026-11-18" |
| X11's named list: `activeMatchingPresetId` is read only by the Settings screen and the settings loader | the orchestrator's question below | `settings-registry.test.ts` `knownUnread` |
| Cmd-K stalls of 2.6-3.1 s (three keys per X3(b) run; cause open); accented characters are not measured by X3(b) | follow-ups | `w1-followups.md`, night of 2026-11-16 |
| Omni full mode is not measured | no card | this record |
| The golden runner hides a stage skipped for `waiting_for_decider`; `decideRouteStatus` does not compare the runtime build; bases whose ranker validation names an old helper | follow-ups | `w1-followups.md`, night of 2026-11-16 |
| E1's finding: an open Topic page patches a stale overview at P0 under Off with no user act | decide and record | `w1-followups.md`, night of 2026-11-16 |
| The pg deprecation warning on the start path | follow-up | `w1-followups.md` |
| Tree quality and Inbox volume seen on the captures (142 "decisões" after two sources; the second source under the first paper's topic); entities without a place | the owner's review after F6; a reading by day | `w1-followups.md` |
| X10: 25 non-advanced entries below the fold at 1440×900 | F7 triage | decisions, X10 row |
| The paid-route import time (R3) | only if the owner approves | Q17 |
| Q38 (the Inbox count with thousands of routed suggestions) and the gate D defaults Q22-Q37 | the owner, in F7 at the latest | decisions, owner questions |

## Spend

Codex (gpt-5.6-luna, the owner's subscription; no ceiling, owner 2026-11-11), live tokens of F5's record and live runs
as the log gives them: `journeys-f5` REC 257,788, REC2 7,020, REC3 14,490, REC4 14,348, REC5 21,927; LIVE-R1
203,416; `e2e-plos-f5` 335,986 (2026-11-20). Sum 854,975. The exit run replays only: [[EXIT:X7E:misses and checks]]
(a stray request would reach the provider, EXIT.md assumption 14). On 2026-11-16 the golden replay's 30 refresh
requests with a stale token failed before any answer. No paid route was used (Q17).

## Close (T168)

[[EXIT:CLOSE:verdict]] Gate X reads X1-X12 and the non-regression list as recorded above, every F5 box ticked with
evidence (UI boxes with their U1 and U2 records), rule lines ≤900, R1 reported with the paid clause open, and Atlas
recorded. Closing commit and date: [[EXIT:CLOSE:date]].

<!--
Markers for the second pass. Source: .cache/f5/night-1120/exit-results.json, `items[]` (one row per item: item,
launch, rc, start, end, commit, status, reason, numbers, green), unless a line says otherwise. "<ITEM>.numbers.x" means
the row whose `item` is <ITEM>. Journeys annotations: P/.cache/f5/journeys/<run>/report.json, suites[].specs[].tests[]
.annotations[] (type: description), where <run> = <ITEM>.numbers.run.

[[EXIT:BUILD:commit]]            BUILD.commit (short form, 8 characters)
[[EXIT:BUILD:result]]            BUILD.rc and BUILD.numbers.preloadLine ("rc 0, the sandbox preload line")
[[EXIT:BUILD:start]]             BUILD.start
[[EXIT:X7S:end]]                 X7S.end (or the last item's end; summary.txt "chain EXIT end" line)
[[EXIT:CHECK:test files and tests]]  CHECK.numbers.testFiles and CHECK.numbers.tests
[[EXIT:CHECK:contrast]]          CHECK.numbers.contrastPassed and the "Contrast check passed (<n> pairs)" line of CHECK.log
[[EXIT:CHECK:ratchet values]]    CHECK.log, the ratchet's printed metrics (rendererSetIntervals, rendererPollLoops,
                                 rawPaletteClasses, arbitraryFontSizes, windowDialogs, productLinesOver200, ruleLines)
[[EXIT:CHECK:X4a verdict]]       met when both renderer metrics read 0 in that output and CHECK.green is true
[[EXIT:CHECK:X6 identical counts per locale]]  CHECK.log lines "[i18n parity] <locale>: N values identical to en,
                                 M not allowlisted" (5 locales; M must be 0)
[[EXIT:CHECK:verdict]]           CHECK.green (true: "met")
[[EXIT:GOLDEN:tag and result]]   GOLDEN.numbers.tag, .G1, .pinnedDigestsUnchanged (4), .everyRemoteReplayed
[[EXIT:GOLDEN:verdict]]          GOLDEN.green
[[EXIT:SCREENS:captures and failures]]  SCREENS.numbers.captures and .failures
[[EXIT:SCREENS:verdict]]         SCREENS.green
[[EXIT:JA1:run id and tally]]    JA1.numbers.run, .tally, .misses (same for JA2, JB1, JB2)
[[EXIT:JA2:run id and tally]]    JA2.numbers.run, .tally, .misses
[[EXIT:JB1:run id and tally]]    JB1.numbers.run, .tally, .misses
[[EXIT:JB2:run id and tally]]    JB2.numbers.run, .tally, .misses
[[EXIT:JA2:tally]]               JA2.numbers.tally (J1 among the passed)
[[EXIT:JA2:journeys verdict]]    JA1, JB1, JA2 and JB2 .green all true
[[EXIT:JA1:X1 gestures from the file choice]]  JA1 report.json, j2-import.spec.ts annotation "X1"
[[EXIT:JA2:X1 gestures from the file choice]]  JA2 report.json, j2-import.spec.ts annotation "X1"
[[EXIT:JA1:X1 first run]]        JA1 report.json, j1-first-run.spec.ts annotation "X1 first run"
[[EXIT:JA2:X1 first run]]        JA2 report.json, j1-first-run.spec.ts annotation "X1 first run"
[[EXIT:JA2:X1 verdict]]          met at Add when both J2 "X1" annotations are <= 2 and JA1, JA2 are green
[[EXIT:JA1:X2 annotation]]       JA1 report.json, j3-read-topic.spec.ts annotations "X2" and "X2 entity"
[[EXIT:JA2:X2 annotation]]       JA2 report.json, the same annotations
[[EXIT:JA2:X2 verdict]]          met when J3 X2 passed in JA1 and JA2 (tally) and SCREENS.green
[[EXIT:JA1:J-idle uncaused]]     JA1 report.json, j-idle.spec.ts annotation "uncaused" (and "invocations")
[[EXIT:JA2:J-idle uncaused]]     JA2 report.json, the same
[[EXIT:JA2:J-idle verdict]]      met when both "uncaused" read 0
[[EXIT:JA1:T0 to T1]]            JA1 report.json, j1-first-run.spec.ts annotation "T0 to T1"
[[EXIT:JA2:T0 to T1]]            JA2 report.json, the same
[[EXIT:JB1:X9 live pt-BR]]       JB1 report.json, j7-settings.spec.ts annotation "X9 live pt-BR"
[[EXIT:JB1:X10 search]]          JB1 report.json, j7-settings.spec.ts annotation "X10 search" (and "X10 held-out misses")
[[EXIT:JB2:X10 search]]          JB2 report.json, the same
[[EXIT:JB2:X10 verdict]]         met when both read "72 entries; 72 landed focused in at most 2 gestures"
[[EXIT:JB1:contrast failures]]   JB1 report.json, every "contrast failures" annotation (J4, J5, J6, J7, J8)
[[EXIT:JB2:contrast failures]]   JB2 report.json, the same
[[EXIT:JB2:X12 verdict]]         met when every contrast annotation reads 0, CHECK.numbers.contrastPassed is true and
                                 JA1/JA2/JB1/JB2 are green (their step scans fail the spec on a contrast failure)
[[EXIT:OMNI:env-c p50, p95, EXPLAIN]]  OMNI.numbers.profiles["env-c"].p50, .p95, .explain
[[EXIT:OMNI:env-g p50, p95, EXPLAIN]]  OMNI.numbers.profiles["env-g"].p50, .p95, .explain
[[EXIT:OMNI:seed30k p50, p95]]   OMNI.numbers.profiles["seed30k"].p50, .p95 (reported only)
[[EXIT:OMNI:verdict]]            OMNI.green (env-c and env-g rc 0 and EXPLAIN passed)
[[EXIT:TE:E6, served, misses]]   TE.numbers.E6, .served, .misses (night-1120/TE/report.md)
[[EXIT:FR:T1-T0+D]]              FR.numbers.replays[0].t1t0d and .t1t0dVerdict
[[EXIT:FR:served and misses]]    FR.numbers.replays[0].served and .servedVerdict
[[EXIT:FR:verdict]]              FR.green
[[EXIT:C3:SOAKDB p95]]           C3.numbers.datasets.soakdb.runsMsAllP95 (bar 176)
[[EXIT:C3:CORP p95]]             C3.numbers.datasets.corp.runsMsAllP95 (bar 500)
[[EXIT:C3:migrations after]]     C3.numbers.datasets.<both>.migrationsAfter (68 expected)
[[EXIT:C3:verdict]]              C3.green
[[EXIT:S4A:service, depth 1, depth 2 p95]]  S4A.numbers.service.p95, .depth1.p95, .depth2.p95 with their verdicts
[[EXIT:S4A:verdict]]             S4A.green
[[EXIT:S4B:locate p95 and Overall]]  S4B.numbers.locate.p95 and .verdict, S4B.numbers.overall
[[EXIT:S4B:verdict]]             S4B.green (the locate line decides; read Overall apart)
[[EXIT:TOPICREAD:arms]]          TOPICREAD.numbers.arms[] (arm, passed, endpoints p95 against bar), .wallSeconds
[[EXIT:TOPICREAD:verdict]]       TOPICREAD.green
[[EXIT:X3B:run id, p95, keys, unresolved]]  X3B.numbers.run, .p95, .p50, .keys, .unresolved
[[EXIT:X3B:neverSentShare and queue wait]]  X3B.numbers.neverSentShare; the queue wait from
                                 P/.cache/f5/journeys/<X3B run>/cmdk-latency/report.json (not parsed into the JSON)
[[EXIT:X3B:verdict]]             X3B.green; if rc 1 on a launch miss (EXIT.md assumption 13) read numbers.p95 apart
[[EXIT:BRANCH:env-c and env-g slowest p95 and EXPLAIN]]  BRANCH.numbers.profiles[p].slowestKind, .slowestP95,
                                 .verdict, .explain for p in env-c, env-g
[[EXIT:WEBGL:result]]            WEBGL.numbers.passedTrue and .passedFalse (0 expected)
[[EXIT:WEBGL:frame p95]]         WEBGL.numbers.frameP95 (and .frameMean)
[[EXIT:WEBGL:verdict]]           WEBGL.green
[[EXIT:X7E:tag]]                 X7E.numbers.tag
[[EXIT:X7E:calls per chapter]]   X7E.numbers.arm.perChapter and .calls
[[EXIT:X7E:misses and checks]]   X7E.numbers.misses, .served, .failedChecks ([] expected)
[[EXIT:X7E:verdict]]             X7E.numbers.bar (true: met)
[[EXIT:X7S:wall c2/serial]]      X7S.numbers.wallC2OverSerial, .wallMsC2 and X7S.numbers.arm.wallMs
[[EXIT:X7S:outputs equal]]       X7S.numbers.outputsEqualAcrossArms
[[EXIT:U2W:seventh reading]]     not in exit-results.json: the workspace group's seventh reading of gate U2 (capture
                                 u2i on P built at eafdbec5 or later, two critics, .cache/f5/u2/<u2i folder>/
                                 critics-raw.json: scores, fix count, verdict) and the destinations files compared
                                 byte for byte with u2h; RUN.md's entry for it
[[EXIT:REG:entries per section]] not in the exit run: count settingsRegistryV2 by `section` at the exit commit (after
                                 BUILD's tsc -b in P, a one-line tsx over apps/desktop/src/shared/settings-registry.ts)
[[EXIT:CLOSE:verdict]]           the orchestrator's gate X reading (summary.txt "chain EXIT end; red (rc): ...; not
                                 green (parsed): ..." plus the U2W reading)
[[EXIT:CLOSE:date]]              the closing commit's id and date (-03), written at the close
-->
