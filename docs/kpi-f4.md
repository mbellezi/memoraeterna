# F4 measurements

Dated measurements of F4 (Gardener, Inbox, Activity and first run): plan box T105 and gate X. Bars, methods and
readings: `docs/f4-decisions.md` (sections "Measurement", "The 7-day soak", "Decision 32 in F4", "Close plan
(2026-11-11)", D38a, D38b and the amendments). Run log and raw outputs: `.cache/f4/` (log `.cache/f4/RUN.md`; runs
`.cache/f4/soak/`, `.cache/f4/out/`; close notes `.cache/f4/close/`). One measurement file is outside `.cache/f4/`:
SOAK24B's, under `.cache/f3/soak/` (F3's `soak24` harness writes there); T104's note also cites F5's captures of the
surfaces F4 did not capture (`.cache/f5/`). Times are UTC (Z) up to 2026-11-12 and local -03 from 2026-11-13, as the
log gives them.

## Frozen configuration

| Item | Value |
| --- | --- |
| F4's final product code | `f4-close`'s last product commit `87064711` (the Codex stall fix, CODEXSTALLFIX; cherry-picked to `refactoring` as `1615c0ba`), tags `f4-e1-start` and `f4-e6-record-1111d`; the E1 run at `1ef00552` = `87064711` plus the frozen `scripts/soak/plan.json` (plan only, no product file); the branch tip `04ed4c61` adds the report reader's fix made after the run (`scripts/soak/report-e1.ts` and its test, note 2 of the E1 block) |
| Soak subject (D1) | gate S r3 and the 7-day soak ran tag `f4-soak-start-r3` (`ee3f1b17`); the tails changed only `scripts/soak` and docs. `git diff f4-soak-start-r3 1ef00552 -- apps/desktop/src/main packages native`, less tests, test fixtures, `services/dev` and `services/firstrun-e2e`: 10 files, +228/−45, all close fixes with their tests: KGPROV `bfa8f664`, ROUTEDVERIFY `6af2a6dd`, CODEXSTALLFIX `87064711`; SOAK24B and the E1 run ran on them |
| Hybrid preset (the soak, gate S, E1, E6) | GGUF embedder Qwen3-Embedding-0.6B Q8_0, MLX ranker Qwen3-Reranker-0.6B, both local; `write-fast`, `write-quality`, `answer` and the generative-decide `op:` routes on the Codex profile (gpt-5.6-luna); Decisions off |
| Local preset (SOAK24B, C4) | MLX Qwen3.5-9B 4-bit writer under D24's mask (per-call grammar), MLX ranker, GGUF embedder; Ask and explanations on F3's loopback fakes (F3's `soak24` plan unchanged) |
| MLX helper | T99's release `20153469`, metallib `b17a6b40`; ranker parity 522/522 identical, max delta 0; revalidation on 10 profiles, max delta 0 |
| Relations | `discovery.neighbours = 1` (D21's fallback after C2), source judge `perPair` (F3's v5, `dbd196c1`), note decider the ranker |
| Codex stream bounds | stall 20 s, re-armed by Codex reasoning steps before the answer; answer start 90 s for `write-quality`, the others unchanged (30 s; decide calls 30 s silence and bound, 45 s total; high reasoning 120 s, no bound) (CODEXSTALLFIX) |
| Models (decision 26) | no new model, preset or default; T69's benchmark is record only (`docs/spikes/local-writer-benchmark.md`, `b2c6762c`, five arms; arm 6 cancelled by the owner on 2026-11-15, with T70). The owner's decision of 2026-11-15 (`docs/plan.md` decision 26): the owner keeps the Hybrid preset as it is (local embedding and ranker, Codex gpt-5.6-luna as the LLM); no benchmarked local writer is adopted; the benchmark ends at five arms, T70 is not run, the test models are deleted. A model, quantization or runtime change still needs the owner |

Measurements on other heads: C1 at `107edad0`; C2, MATCHP and LINTS at `11b4dfe1`; C3 SOAKDB and T104 at `6af2a6dd`;
C3 CORP (normal QoS), REFRESHP and FRREC on `f4-close` `87064711`.

## Gate M and gate S

| Gate | Result | Verdict |
| --- | --- | --- |
| M (T82, 2026-10-24) | 0060-0064 from every head (0055, 0058, 0059) in ≤3.2 s on ENV-C, the largest profile; re-run with 0065 at `bb49f687`: 0060-0065 in ≤4.7 s; content hashes identical, schema equal to a fresh install (`.cache/f4/gate-m.md`) | passed (bar ≤15 s) |
| S (T91, r3 `soak7-gate-20261025T2111`, 5.4 h, `f4-soak-start-r3`) | repairs 1 of 144 = 0.69 %; E4 a, b, c pass; E5 141 of 141 with 0 windows not exercised; every injected kind as expected; 675,627 harness tokens; four earlier gate runs failed or were void (RUN.md) | REVIEW, 0 FAIL, accepted 2026-10-26 02:37Z (`.cache/f4/soak/gate-s-passed.json`); T91's gap: the golden-small G1 replay and the other pre-gate-S checks have no file; read at gate X's non-regression list (Close) |

## The 7-day soak (T92, T101)

Hybrid, real Codex writer under a harness cap, seeded faults and windows (`docs/f4-decisions.md` "The 7-day soak"). One
plan in three segments under D38a; joined report `.cache/f4/soak/soak7-tail2-20261110T0442/report-joined.{md,json}`,
verdict REVIEW, 0 FAIL.

| Segment | Run | Plan minutes | Started → ended | Ended by | Hours |
| --- | --- | --- | --- | --- | ---: |
| r1 | `soak7-r1-20261026T0254` | 0-5705 | 2026-10-26 02:54Z → 10-30 01:59Z | STOP on two harness predicates (D38) | 95.08 |
| tail | `soak7-tail-20261109T1621` | 5705-6280 | 2026-11-09 16:21Z → 11-10 02:35Z | operator quit (signal) | 10.22 |
| tail2 | `soak7-tail2-20261110T0442` | 6280-7528.15 | 2026-11-10 04:42Z → 11-11 02:01Z | the owner's STOP | 21.30 |

Plan time covered: 125.47 h of 168 h. The five windows after it (pause-6, w132 only idle, w140 only on AC, w146 money,
pause-7) did not run. On 2026-11-11 about 04:05-04:15Z the owner accepted the 125.47 h, with those five windows standing
on gate S r3 (each once at 10-30 min, class right), and chose the dedicated E1 run (D38b). The failure audit
(`.cache/f4/close/t101-audit.md`) found one latent product defect (the knowledge-graph provenance FK, jobs `1499439c`
and `44e3ea32`), fixed by KGPROV `bfa8f664` with its test, and no other product defect.

| X6 line | Result | Bar |
| --- | --- | --- |
| Calls past deadline | 0 of 4,382 | 0 |
| Repairs (D35) | 3 of 536 = 0.56 % | ≤2 % |
| Jobs past twice their deadline, stuck over 1 h | 0, 0 | 0 |
| Swap | worst rolling 24 h 29.5 MB (r1) | ≤50 MB |
| P0 wait | 9 lane/class groups, 0 over the bound | ≤ one bounded call |
| Breaker | report n/a; the records: opened in w030, w054, w078, closed 9, 34 and 25 s after each (T101) | ≤60 s |
| Helper restarts | 19 for 19 kills (r1 15, tail 1, tail2 3) | equal |
| Remote deadlines | first byte 2/2 at 30 s, stall 2/2 at 20 s | at the bounds |
| Injection ledger | 219 injected of 1,092 Codex exchanges, 0 forwarded but the stalls, 0 untagged | — |
| Tokens | 2,417,674 audited; harness 1,938,106 + 127,739 + 464,793 = 2,530,638 of the 7,973,422 cap; 0 drop steps | under the cap |

## Gate X: exit bars E1-E7

| Bar | Registered bar | Measured | Verdict | Date | Evidence |
| --- | --- | --- | --- | --- | --- |
| E1 blocked by another | **0** over 168 h with exposure **≥120 lane-minutes a day**; below the floor "not exercised"; read with D38b's dedicated day | soak: 0 events, exposure 3, 4, 0, 1, 1 lane-minutes a day (not exercised); dedicated day: 0 events, scoped exposure 269 lane-minutes in 1,435 of 1,440 samples | met by D38b's reading (0 events in the soak's 125.47 h plus the dedicated day at or above the floor with 0 events; the owner accepted it on 2026-11-16 knowing the 180 s host sleep); the registered 168 h bar is not met by the soak (the E1 block below) | soak 10-26 to 11-11; day 2026-11-15/16 | `report-joined.md`; `.cache/f4/soak/soak7-e1-20261115T0503/report.md` |
| E2 quarantine | **≤1 %** | 0 of 557 inputs = 0.00 % (3 injected-only left out) | met | 2026-10-26 to 11-11 | `report-joined.md` |
| E3 within 24 h | **≥95 %** | 867 of 872 = 99.43 % (r1's window); the 5 misses: 4 daily self-scheduled jobs claimed 0.1-0.5 s after 24 h (predicate artifact), 1 the KG FK job | met | 2026-10-26 to 10-29 | `report-joined.md`; `t101-audit.md` (T101DB) |
| E4 cap within one call | (a) ≤ the largest call's tokens; (b) **≤1** background call in each crossing segment; (c) ≤ one attempt's estimation error, both transitions shown | (a) gate S: cap lowered to 675,032, peak 675,627, 595 over, largest call 28,458; (b) soak r1: 0 admitted in each of 2 crossing segments (8 and 2 refused); gate S 0; (c) gate S: `cap.money_80`, continue, `cap.money_100`, US$0.0901 against US$0.0977, largest attempt estimate US$0.0138 | met; (a) on gate S by the method; (c) on gate S r3, as the owner accepted on 2026-11-11 | 2026-10-25/26, 10-29/30 | `soak7-gate-20261025T2111/report.md`; `report-joined.md` |
| E5 status coverage | (i) **0**; (ii) **100 %**; the unit test of every (class, reason) in 5 locales | (i) 0 fallback samples of 703; (ii) 729 of 729 = 100.00 %; the five unreached windows on gate S r3 (141 of 141, 0 not exercised); the locale test `packages/domain/src/gardener/status-sentence.test.ts` (T86, `e7182354`) | met; the five windows on gate S r3, as the owner accepted on 2026-11-11 | 2026-10-26 to 11-11 | `report-joined.md`; `soak7-gate-20261025T2111/report.md` |
| E6 first run | each of two replays on final code + D **≤10:00**; the live record reported | live record (FRREC take 4, `87064711`): T1 7:32 + D 0:13 = 7:45, 354,639 Codex tokens; replays 1 and 2: 7:20 + 0:13 = 7:33 each, 0 misses, 1,067 served, one digest | met | 2026-11-11 19:56Z | `.cache/f4/out/FRREC/{verdict.json,report.md}`; cassette `firstrun-hybrid-f4` |
| E7 settings | **≤6** automation settings outside Advanced | 6 by the registry and 6 by the manual count (the six Knowledge controls); setup 3, integration 7 outside Advanced and 1 inside, Advanced 28 rows | met | 2026-11-11 | `.cache/f4/out/T104/count.md` (32 screenshots) |

E6's clock is the harness's (a2 release, drain mode, record retries: amendments "E6's harness method"), measured while
Codex served about 2.9 times slower per token than on 10-24 (CODEXSTALLFIX amendment). T103 takes FRREC's own two
replays: the record is on F4's last product commit (close plan). E7 findings left to F5's Settings: the Hugging Face
token is placed `advanced` in the registry but shown outside Advanced; a literal reading of D33's rule would count 9.

### E1: the dedicated contention day (D38b)

Run `soak7-e1-20261115T0503`, profile `soak7-e1` (APFS clone of `env-soak7-tail2`'s end state), worktree
`memoraeterna-f4-e1` at `1ef00552`, helper `20153469`, seed 20261114; autonomy Off written into the clone at
2026-11-15 02:03:06 -03, power pinned idle, Hybrid routes, Decisions off, Codex harness cap 50,000. 100 edit waves
every 14.382 min (frozen by the pilot, D38b's fallback rule), the ranker-invalid window at plan minute 731.736 for
30 min, helper kills at 364.186, 608.68, 968.23 and 1327.78, GGUF aborts in waves 48 and 97. Started 2026-11-15
02:03:12 -03; plan day [02:33:12 -03, 2026-11-16 02:33:12 -03).

| Line | Result | Bar |
| --- | --- | --- |
| Run end | 2026-11-16 02:33:12 -03, ended by duration, 24.5 h | its duration (24.5 h), no STOP |
| Plan day samples | 1,435 of 1,440, truncated 0; one gap of 204 s, a host sleep (note 3) | ≥1,426; ≤1 % truncated |
| Events over the run | 0 (blocked 0, lock waits 0) | **0** |
| Scoped exposure, plan day | 269 lane-minutes (relations 226, model 43; without link rows 268) | **≥120** |
| Registered exposure; start-origin reading | 333; scoped 262, registered 325 | reported |
| Same-scope and queue waits | same-scope waits: relations p50 1.0 / p95 2.0 min (4,249); compute p50 1.0 / p95 1.0 min (1); queue waits: compute p50 1.0 / p95 1.0 min (9); heavy p50 1.0 / p95 1.0 min (11,735); relations p50 1.0 / p95 2.0 min (26,014); model p50 1.0 / p95 1.0 min (388) | reported |
| Edit waves | 100 waves, 0 not ok; busy p50 3 / max 12.9 min (the cadence is 14.382 min); scoped exposure 269 lane-minutes in the waves | every wave ok and drained before the next |
| Calls past deadline | 0 of 77,256 | 0 |
| Jobs past twice their deadline, stuck over 1 h | 0, 0 | 0 |
| Swap | worst 24 h 0.0 MB | ≤50 MB |
| Helper restarts | 4 for 4 kills | equal (4 planned) |
| Codex under Off (D12) | **REVIEW:** 2 completed exchanges, 2 remote rows with tokens (8,715 of the 50,000 cap; 38,608 by reservation), 3 canceled after being forwarded (the report reads "refused"); all five are interactive calls of 18:06-18:10 -03 on 11-15 (note 1) | 0 |
| Run conditions | 1,466 samples of 1,471 expected since the start (5 missed), mean spacing 60.205 s; collector p50 58.5 / p95 86.7 / max 112.6 ms; largest payload 123 KB; database 2.21 GB, growth 2.02 GB a day | Off and the pin in every sample, growth ≤15 GB a day |
| Set-aside age | `paused.autonomy_off` 1,454.5 min (relation-explain-backfill); `no_model.no_decider` 10.2 min (relation-match, the ranker-invalid window; about 24 min by the samples, note 4) | no set-aside other than `paused.autonomy_off` over 45 min |
| Idle slot beside due work | heavy 1 sample, longest 1; model 50 samples, longest 2; compute 7 samples, longest 1; relations 2 samples, longest 1 | reported; idle-with-due runs of ≥3 samples are a review item |
| Remote deadlines | REVIEW: 2 completed Codex exchanges under autonomy Off (the D12 line's two); first byte 0/0, stall 0/0 (no fault injected); Codex-wire calls 2 (5 audited; five requests were forwarded, note 1); remote totals 5/5 | n/a under Off with 0 Codex exchanges (REVIEW with any, never FAIL) |
| Watchdog | 0 FAIL lines in `soak7-e1-20261115T0503.watch.log`; STOP absent; its hourly readings stop at 19:09 -03 on 11-15 (note 2) | none |
| Report | REVIEW overall (Failure handling, Remote deadlines, the D12 line, and E3 and E4 with nothing to measure); the `e1-blocked` line reads PASS (`report.md`, `report.json`) | — |

**PASS.** E1 reads, with D38b: 0 events in the soak's 125.47 h, plus one dedicated 24 h day at or above the exposure
floor with 0 events (scoped exposure 269 lane-minutes against 120, 1,435 of 1,440 samples, no STOP). Three facts of the
run stand beside that sentence: someone used the run's window for about 4 minutes (note 1), the watchdog read no stop
check in the run's last 7.4 h (note 2), and the Mac slept for 180 s inside the plan day (note 3). None is part of the
pass rule and none produced an event; an independent recomputation from the raw samples gives the same figures (note
4). The registered 168 h bar is not met by the soak; this is the reading registered for the owner's choice of
2026-11-11, which the owner reads at gate X; it does not present E1 as the original bar passed. Reported to the owner
on 2026-11-16 at 02:40 -03, and the sleep of note 3 as a question at about 02:53 -03. His answer by dialog, 02:54 -03:
"Aceitar como aprovado (Recomendado)", against a 24.5 h rerun on a weekend and against "inconclusive".

Notes:

1. **The D12 line.** Five Codex requests left the machine under autonomy Off, all P0 interactive calls through the
   renderer (`app:topics:overview` and `app:relations:explain`; budget class interactive, no job), between 18:06:10
   and 18:10:18 -03 on 2026-11-15. Two topic overviews completed (8,715 provider-counted tokens): a first write when
   a topic was opened, and a P0 patch of the then-stale overview after edit wave 65 changed its members, which the
   open page may have asked for with no new act. Three relation explanations were opened and canceled within
   0.01-0.69 s: they were forwarded, carry no usage count, and the harness cap charged them 29,893 tokens by estimate
   (cap spent 38,608 of 50,000); the report labels them "refused", and they are the Failure-handling line's 3
   non-injected failed calls. Ten P0 support calls ran on the local ranker in the same minutes. So someone used the
   run's window, which the driver never does, and D38b's condition "no explanation, topic open" was broken for about
   4 minutes; who is not confirmed. No background job made a Codex call: the overview refresh and the explanation
   backfill stayed held (`paused.autonomy_off`) for the whole run. D12 stops background work under Off, not
   interactive calls (D17; `e1-design-v2.md` section 3), so this is not background spend, and the bar of 0 is still
   not met: the line stays REVIEW with this cause (`.cache/f4/close/e1-d12-digest.md`, with its correction).
2. **The reader.** At `1ef00552` the report spread one payload size per job row per sample into one call
   (`scripts/soak/report-e1.ts`), and overflowed the stack once the run held about 120,000 of them (115,658 at the last
   good reading, 122,374 at the first failed one): the watchdog's hourly status reading failed from 20:09 -03 on 11-15
   to the run's end (7 readings; `status-hourly.log`), in silence, so no stop check was read after 19:09 -03, the run's
   last 7.4 h. The fix is `04ed4c61` on `f4-close` (the reader and its test only, made after the run; the run's build
   stays `1ef00552`), and this block is read from the report that commit made over the full records, where no stop line
   reads FAIL; a replay of each stop check at the hourly cut-offs finds none that could have read FAIL in that window
   (`.cache/f4/close/e1-report-overflow-digest.md`).
3. **Host sleeps.** `pmset -g log`: the Mac entered clamshell sleep on battery at 18:36:28 -03 on 11-15 for 180 s (it
   woke when power was plugged in), and for 7 s at 06:51:13 and 3 s at 08:00:32. The samples show one spacing over
   61 s, 204.3 s at 18:36:03-18:39:28 -03; the pinned power reading hid the battery state. D38's soak policy says a
   host interruption (sleep, power, OS update) restarts the run; D38b and `e1-design-v2.md` section 9 name a host
   interruption only for a run that ended early, and give the day its own rule, at least 1,426 of 1,440 samples, which
   this day meets with 1,435. A sleep can add an apparent wait and cannot hide one (streaks count samples), and the
   longest due wait of any task in the run is 3 samples. The orchestrator read D38b as the rule of this run [I] and put
   the question to the owner, whose answer is above.
4. **The independent reading** (`.cache/f4/close/verify/e1-verdict-1116.md`): its own script over the samples gives
   1,435 samples, 0 truncated, 0 blocked and 0 lock events, scoped 269 (relations 226, model 43), 268 without link
   rows, registered 333. Of the 269, the model worker's 43 are topic-overview rows that Off holds and that are due for
   single samples at wave times without ever running; relation-match scopes alone give 225, above the floor. The
   set-aside line's 10.2 min for `no_model.no_decider` is a re-stamped age: wave 49's rows were seen set aside for
   about 24 min, the window's length, under the 45 min bar. Wave 50 made no MATCH row because its edits merged into
   wave 49's held rows (38,115 MATCH jobs done = 99 x 385). The 4 failed reranking and 2 failed embedding calls match
   the 4 helper kills and 2 GGUF aborts to the second.

Pilot (`soak7-e1-pilot-20261115T0202`, 2026-11-14 23:02 → 2026-11-15 01:32 -03, never a result): 0 of 6,219 calls past
deadline, 8 waves all ok (busy p50 3.2, max 8.6 min), 0 events, 0 Codex exchanges, 2 restarts for 2 kills; freeze exit
0: U = waves 0, 2, 4, 7, E_cal = E_min = 2.0, B = 9 min, calibration c\* 13.382 failed the window invariant, so the
cadence froze at 14.382 min by the fallback rule (P 198, Q 198 against 180/132; under the 240/168 target)
(`.cache/f4/soak/e1-pilot-passed.json`; plan commit `1ef00552`).

## Gate X: carried bars C1-C4

| Bar | Registered bar | Measured | Verdict | Date | Evidence |
| --- | --- | --- | --- | --- | --- |
| C1 X7 (X7-REF, Hybrid, perPair judge) | **≤40.0** generative calls per chapter, **M within ±5 %** (a miss smaller than the noise reference goes to the owner, never passes by itself), yield 2.712/chunk unchanged; a first run in [36, 40] gets D3's second run, both must pass | X7G 36.82 and X7G2 36.36 calls per chapter; yield 0.994 and 1.000 of F3's X7 (2.697 and 2.712 entities a chunk); M 66 and 64 against the per-batch baseline's 58 (+13.8 %, +10.3 %); noise run X7B M 57 | calls met on both runs (D3); M not met: the owner accepted M = 64 against 58 on 2026-10-24 (the 35.9 take; the extra merges are correct same-name, same-type cross-batch duplicates); the orchestrator read X7G's 66 and X7G2's 64 under it (RUN.md 2026-10-24 16:32) and does not ask the owner again: X7G2, the second run D3 asks for, reads the accepted 64, and X7G's 66 is the same cause two merges further [I] (orchestrator, 2026-11-15 18:42 -03); yield 0.994 on X7G, 1.000 on X7G2 | 2026-10-24 | `.cache/f4/out/{X7G,X7G2,X7B}/c1.json`; `.cache/f4/c1/x7-baseline-report.md` |
| C2 S1 two neighbours | LIB2 microbenchmark ≥12 of 27 accepted, ≤5 panel-negatives; then S1 and X3 at two neighbours | LIB2: 10 of 27 accepted, 2 panel-negatives (C2G and C2C both usable); S1 and X3 at two neighbours not run | not met; D21's registered fallback applies: one neighbour, source judge `perPair` (`dbd196c1`); F3's one-neighbour S1 and X3 figures (`docs/kpi-f3.md`) are not re-measured on F4 code, and F3's "S1 second library" stays not met | 2026-10-24 | `.cache/f4/out/C2MB/report.md`, `C2G/`, `C2C/`; plan box T88 |
| C3 Ask p95 | SOAKDB **≤176 ms**, CORP **≤500 ms**, results identical, no content `to_tsvector(` | SOAKDB 154.9 ms (background QoS); CORP 158.1 ms (normal QoS, calm machine); 1,270 of 1,270 combinations identical on both, largest signal difference 0; 0 content `to_tsvector(` calls in the stored plans | met | 2026-11-11 (CORP 21:39Z) | `.cache/f4/out/C3/summary.md`; migration 0064 `3803ab38` |
| C4 replay (T99's helper) | all five contracts in `grammar`, compile ≤100 ms p95, decode ≥0.85× unconstrained | m9b4: notes 28, graph 242, confirmation 274, topic names 33 (and overview 8) in `grammar`, typing 43 in `grammar`; compile p95 ≤0.11 ms; decode 0.88-0.99× | met | 2026-10-24 | `.cache/f4/t99/replay-report.md`, `replay-typing-report.md` |
| C4 soak repairs, local writer counted (SOAK24B, `soak24b-20261114T0148`, code 87064711, 25 h, MLX Qwen3.5-9B 4-bit under the mask) | ≤2 % of non-injected structured calls | **58 of 1,511 = 3.84 %** | **not met; accepted by the owner on 2026-11-15** ("Opção 1"); causes fixed in F5 by cards R1-R7 (`.cache/f5/repairs/cards.md`), each proven by a replay on recorded inputs, no 25 h re-run | 2026-11-13 22:48 → 11-14 22:49 -03; decision 2026-11-15 00:44 -03 | `.cache/f3/soak/soak24b-20261114T0148/report-counted.md` |

> Split (first calls → repairs, points of the rate): source judge 130 → 25 (1.65; 18 malformed item, 3 no envelope,
> 4 with no decision row; decoded with no grammar by the 10-25 decision); topic naming 91 → 18 (1.19; validator
> rejections of well-formed answers, kinds not stored); topic areas 6 → 6 (0.40; both jobs failed 3 of 3: alias
> entries with no pinned Area, admitted by the static grammar); atomic notes 82 → 5 (0.33); relation typing 93 → 2
> (0.13); knowledge graph 678 → 1 (0.07; a valid grammar document broken after sampling); topic overview 31 → 1
> (0.07). Every other SOAK24B line passed; the 5 non-injected failed jobs were the 2 Areas jobs, 2 relation-link jobs
> (a judge pair failing twice) and 1 graph job. Fixes: R1 Areas per-call grammar; R2 an undecided judge pair no longer
> fails its job (no repair count changes; the 2 failed jobs become completed with a warning); R3 a local judge grammar,
> merged only if it decides as today; R4 naming rejection kinds recorded; R5 naming grammar shape, the held parent
> shown, bounds tuned only on R4's data; R6 the MLX helper builds the answer text from the sampled tokens; R7 note chunk
> ids enumerated (only if its first run shows the id class). Not changed: typing, overview, the note repair's
> empty answer, the judge's semantic refusals, naming's quality kinds (quality gates working as designed).

SOAK24B's other lines (`report-counted.md`): 0 of 12,824 calls past deadline; 0 jobs past twice their deadline, 0
stuck; swap 0; 7 restarts for 7 kills; remote deadlines 6/6 and 5/5; 0 local-writer structured rows in mode `none`
besides the source judge's 155 (counted in the rate). The rate is over 3 %, so not "close" under decision 32: C4's owner
path, no remote check. Each repair card's replay adds one line here when it closes (form: `.cache/f5/repairs/cards.md`
section 4). Information, never a verdict: a rough projection of the same soak after the fixes is about 0.5-1.3 % if R3
merges and removes most judge re-asks, about 3 % if R3 does not merge.

## Plan boxes

| Box | State | Evidence |
| --- | --- | --- |
| T69 | done, with a note | five arms at 562 items each (`.cache/f4/bench/`; `docs/spikes/local-writer-benchmark.md`, `b2c6762c`); arm 6 cancelled by the owner on 2026-11-15, the Hybrid preset kept (decision 26) |
| T70 | done: not run | cancelled by the owner on 2026-11-15 with T69's arm 6; no worktree, build or record was made |
| T73 | done | the 12B, 35B and 26B test models and the REFRESHP clone moved to `~/.Trash` on 2026-11-16, after E1's verdict (the owner released the models on 2026-11-15: "Pode apagá-los"); no 31B was downloaded (`.cache/f4/close/t105-draft/T73-LIST.md`) |
| T76 | done | Q12 probe 20 of 20, US$0.0019 equal to the ledger (`.cache/f4/t76-decisions-probe/`); E4 (c) on gate S r3 |
| T83 | done | MATCHP PASS, both rounds (`.cache/f4/out/MATCHP/`, 2026-10-24) |
| T84 | done | REFRESHP round 3 REVIEW, every must line passed: 14 patches over 8 topics, 6 Divergences, 20 backfill explanations (`.cache/f4/out/REFRESHP/verdict.json`, 2026-11-13 22:34 -03) |
| T85 | done | LINTS PASS on ENV-G and ENV-C (`.cache/f4/out/LINTS/`, 2026-10-24) |
| T87 | done | C1 above: accepted by the owner (2026-10-24, M = 64 against 58), X7G's 66 read under it by the orchestrator |
| T88 | done by D21's fallback | C2 above; the box text records it (`docs/plan.md`) |
| T90 | done | E6 above (FRREC take 4 on `87064711`) |
| T91 | done, its gap stated | gate S r3; the gate S row above (the pre-gate-S checks with no file are read at gate X's non-regression list) |
| T92 | done | the soak above, accepted by the owner on 2026-11-11; the owner chose the dedicated E1 run (D38b), read with D38b's reading at gate X |
| T99 | done | helper `20153469`, parity, replay (`.cache/f4/t99/`) |
| T101 | done (E1 reads PASS, the E1 block above) | joined report; `.cache/f4/close/t101-audit.md` with T101DB; the E1 block above |
| T102 | done, bar not met and accepted | C4 above; the causes go to the F5 repair cards R1-R7 |
| T103 | done (E1 reads PASS) | E6 above (FRREC's own two replays on `87064711`; the later F4 commits change no product code: `scripts/soak`, `scripts/bench` and docs) |
| T104 | done, with a note | E7 above; Activity, Inbox, the Map icicle and onboarding were not captured in F4: rebuilt in F5 and captured there: F5's U1 captures (`.cache/f5/screens/20261112-043609/`: Activity, Inbox, the Map icicle) and J1's onboarding walk (`.cache/f4/out/T104/j1-20261112T174356Z-j1a6c/`, cloned from J1's agent worktree) |
| T105 | done | this record and the close below |

Gate X asks for every F4 box ticked (`docs/f4-decisions.md` gate row X). The owner cancelled T69's arm 6 and T70 on
2026-11-15 and released the test models, so every F4 box but T105 was ticked in commit `b461481d` (T101 and
T103 with E1's PASS), and T105 with the close below (`.cache/f4/close/t105-draft/OWNER-ANSWERS-1115.md`;
`docs/f4-decisions.md`, amendment of 2026-11-16).

## What F4 leaves open

| Item | Where it goes | Owner card or decision |
| --- | --- | --- |
| C4's causes: repair cards R0-R7 | each merged or recorded "to F6" by the cut-off Tue 11-17 21:00 -03 (bound Wed 11-18 11:00); R3, R5's gated parts and R7 may slide to F6 W1 (merged before O-REC, Wed 11-25); a slid R6 before F6's provisioning (Thu 11-26) | `.cache/f5/repairs/cards.md`; `.cache/f5/repairs/orchestrator-decisions.md` |
| Close-fix follow-ups (log dropped provenance ids; `strict-probe.ts` passes topic ids; retry the route after a "ready" read; a real-database test of the graph stage hold; route-first callers report `download.*`; pin soak7-gate's frozen figures) | F5 cards (none named yet) | `.cache/f4/close/followups.md` |
| What the E1 day does not test: D15's active duty cycle, the background Codex kinds under contention, P0 or user work beside a saturated local lane | no card named | D38b "Left untested" |
| REFRESHP: the overview support check did not run (`rankerNotValidated` on the 10-24 base); one contradiction became a paragraph, not a Divergence | no card named; the F7 trial profile validates its ranker at first run | `.cache/f4/RUN.md` 2026-11-13 |
| E3 measured from the due time (harness only; would read 871 of 872); the breaker and GGUF-abort lines read from the records | no card named | `.cache/f4/close/t101-audit.md` |
| The F7 trial profile's first-week safeguards (Suggest, 200 background Codex calls a day) | F7 | Q11 as superseded 2026-11-11 |
| Cold copies `dev-database-pre-f4`, `env-*-pre-f4`, the `*-m2b` clones | kept until F7 closes; the owner decides at F7's exit | Q9, plan decision 34 |
| The optional final Hybrid soak on the F6 build | F6 | owner answers 2026-11-11 (no Codex ceiling) |
| Adopting a benchmarked model, quantization or runtime | none adopted: on 2026-11-15 the owner kept the Hybrid preset as it is and adopted no benchmarked local writer; any later model, quantization or runtime change needs the owner | decision 26, with the owner's decision of 2026-11-15 (`docs/plan.md`) |

## Spend

Codex (gpt-5.6-luna, the owner's subscription; no ceiling since 2026-11-11): pre-soak 3,461,670 (the ledger file read
3,038,596; two aborted gate S runs, 423,074, were missing: amendment "Codex ledger correction"); soak harness 2,530,638
plus 11,247 on the aborted first start; close runs: FRREC 317,368 (void) + 221,461 (void, stopped) + 354,639 (PASS),
REFRESHP 103,475 + 25,780; queue ledger 4,061,319 after REFRESHP's round 3. Sum: 7,026,278, plus about 35.5k output
tokens of the three stall probes outside the ledger. E1 pilot 0; E1 run 8,715 counted (interactive, note 1 of the E1
block; three canceled requests without a count); SOAK24B 0 (Local preset).
Decisions API: the Q12 probe, US$0.0019.

## Close (T105, Mon 2026-11-16 03:58 -03)

Gate X holds at this commit: E1-E7 and C1-C4 as recorded above (C2 by D21's registered fallback, C4's repairs line
not met and accepted by the owner), every F4 box ticked, the soak-subject diff proven, the non-regression list green
(one item void), and E1 read and accepted by the owner. The close came on the night of 2026-11-16, not after 18:30:
the owner's Mac is plugged in and continuous only at night on working days (his words of about 02:45 -03), so the
runs this record waited for (the full check, the build, the two SEED30K timings and the golden replay) ran from
03:21 -03 instead of by day.

| Check | Result |
| --- | --- |
| Soak-subject diff (D1) | 10 product files since `f4-soak-start-r3` (configuration above), each a defect fix with its test; D1's proof is SOAK24B and the E1 run on `87064711` |
| The owner's reading of E1 at gate X (D38b) | E1's result sent to the owner in pt-BR with D38b's sentence on 2026-11-16 at 02:40 -03 (the E1 block above). The 180 s host sleep inside the day was put to him as a question at about 02:53 -03; his words by dialog, 02:54 -03: "Aceitar como aprovado (Recomendado)" |
| Boxes | every F4 box is ticked in `docs/plan.md`: T69-T104 in commit `b461481d`, T105 and the phase line in this commit |
| Closing commit and tag | this commit on `refactoring`, where the record and the plan live; tag `f4-final` on `f4-close`'s last commit `04ed4c61` (`87064711`, F4's last product commit, plus the frozen E1 plan and the report reader's fix; both cherry-picked to `refactoring` as `4ff6660d` and `e2974445`; `docs/f5-decisions.md` D3). A new tag; no tag moved |

Non-regression list (`docs/f4-decisions.md` "Non-regression and reported values", read by the amendment of
2026-11-16: green on `refactoring` at or after `669ad263`, or on `f4-close` at or after `87064711`). Every run below
is of 2026-11-16, -03; the map with each item's history is `.cache/f4/close/t105-draft/NONREG.md`.

| Item | Bar | Run, head and file | Result |
| --- | --- | --- | --- |
| Full check | exit 0 | `npm run check` on `refactoring` `b461481d`, 03:25-03:28 (`.cache/f5/night-1116a/W1.log`): 936 test files, 11,420 tests, typecheck, format, lint, ratchet, contrast | green (also green on `669ad263`, 2026-11-11) |
| Build | exit 0 | `npm run build` on `b461481d`, 03:28, the desktop's electron-vite build and the sandbox-preload check included (`W2.log`) | green |
| `phase4:e2e` | passes | `f4-close` `04ed4c61`, 02:37-02:38 (`.cache/f4/out/NONREG/phase4-e2e.log`) | green; its first reading on F4 code |
| `topics:e2e --synthetic` | passes | `f4-close`, 02:36-02:37 (`topics-e2e-synthetic.log`) | green |
| `db:seed:verify` and the six stage verifiers | exit 0 each | `f4-close`, 02:40 (`db-*-verify.log`): the baseline seed with 66 migrations; gardener, budget, changes, legacy-drop, ask-text, divergence-findings | green |
| `db:topics:verify` | passes | `f4-close`, 02:36 (`db-topics-verify.log`) | green |
| The first-run replay: 0 misses | E6 PASSED | FRREC's two replays on `87064711` (E6 above); the literal `e2e-plos-f4` replay on `f4-close`, 02:38-02:40: 725 calls served, 0 misses, 72 notes and 14 topics as recorded, digest `a57ace868e605dd0` (E6REC's) | green |
| The golden-small replay: G1 digests unchanged | the four pinned digests | `refactoring` `b4040c0d`, 03:54-03:56, `run-golden.sh` TAG `F5N1116b` (`.cache/f5/night-1116a/S2b.log`): G1 PASS; chunks 197, notes 160, summaries 26, entities 484, each digest equal to the baseline's; 0 misses, 0 live tokens | green, after an instrument fix (note below) |
| `notes.page` and `objects.locate` p95 on SEED30K | ≤5 ms; ≤50 ms | `f4-close` `04ed4c61`, 03:40-03:42, fresh seeds (`.cache/f4/out/NONREG/s4-note-page-f4close.log`, `s4-locate-f4close.log`): 3.81 ms and 0.79 ms; on `refactoring` `b461481d`: 3.65 ms and 0.79 ms | green |
| Ask during an import: 0 timeouts | the priority and deadline tests | in the full check above | green |
| An explanation's second open: 0 calls | the explanation service tests | in the full check above | green |
| The topic tree untouched by the cut | 0 roots moved | read from the two replays above (same notes, topics and digests as recorded) | green |
| Ranker parity after any helper rebuild | parity on every profile | no helper rebuild since `20153469` (T99's 522 of 522, 2026-10-24) | stands |
| The 200-link page: ≤2 IPC calls per cycle | — | the surface and its test were removed in F3 (`66133a40`); last green F1a (`docs/kpi-f1a.md` line 89) | void |

Notes on these runs:

1. **The golden replay's first run was red by its instrument** (03:23, TAG `F5N1116`): a DEV cassette replay asked
   for a live Codex OAuth refresh before the cassette could answer, the golden profile's stored sign-in (saved
   2026-10-14) was refused, and all 30 remote calls failed before the lookup; the chunks digest differed only because
   the root headers were built without the failed summaries. The order of that code is unchanged since F3 and before
   (a diagnosis and an adversarial check, `.cache/f5/night-1116a/s2-diagnosis.md`); no F4 commit caused it. The fix,
   `2d0b724a` on `refactoring` (a replay outside a packaged build never refreshes the sign-in; record mode, runs
   without a cassette and packaged builds are unchanged; reviewed), is F5-line code; the rerun on it is the reading
   above. Its warnings are F3's own pattern on this profile: the ranker is not validated there, so note matching
   waited for a decider and was not exercised (52 local reranking calls failed), which G1's bars do not include.
2. **`objects.locate` on `refactoring`:** the timing is the bar and passes. The bench's own verdict reads FAIL at
   `b461481d` on a plan check of the topic kind that F5's `861afa7b` added, and its `--profile` form timed out in its
   own sampling query: both are F5 findings with cards launched on 2026-11-16
   (`.cache/f5/night-1116a/triage.md`), not part of this bar. On `f4-close` the bench reads PASS with no sequential
   scan in the sampled plans.
