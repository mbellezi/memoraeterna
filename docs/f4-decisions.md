# F4 decisions: Gardener, Inbox, Activity and first run (2026-10-23)

Binding decisions for phase F4. The plan holds the F4 task boxes (T67-T105) by wave and the exit line; this file
records how and why F4 is built that way, the owner's answers, the gates, every bar with its data, method and owner,
the 7-day soak plan and the budget, all fixed before code (D3). Values marked *(cal.)* are start values that a named
measurement confirms or revises; [I] marks an inference a named card measures; (unverified) an assumption nobody has
checked. E1-E7 are the plan's F4 exit line; C1-C4 are bars carried from F3 (`docs/kpi-f3.md`). The task cards (owned
files, tests, proofs, merge order) are the orchestrator's implementation spec (`.cache/f4/spec-final.md`, untracked);
where it and this file differ, this file wins. Days are UTC calendar days unless marked agent-days.

## Owner answers (2026-10-23)

- **Go:** F4 started on 2026-10-23 ("Pode começar"), after the weekly Claude reset at 16:00 UTC; wave 0 (T67 before
  the reset) folded into wave 1's start.
- **Q1-Q13:** every default accepted except **Q4** (the matching controls go to Advanced › Matching, not to typed
  config; section "Advanced › Matching") and **Q12** (the US$0.50 Decisions ledger probe runs). Table under Owner
  questions.
- **Decision 32** (plan section 2): local models first, a remote run as the last check; F4's "close" and remote spend
  are pre-registered in section "Decision 32 in F4".
- **Moved to F5:** parallel calls inside one import on remote routes (plan F5 box).
- **2026-10-24:** wave 3 (and T99 if its proofs pass first) merges before gate S and the soak; a Gemma 4 12B arm
  joins the record-only benchmark. Both are in section "Amendments after the start".
- **2026-11-11 (plan decision 34):** the owner tests only the complete app, after F6 and legacy removal, in the new
  stage F7 Owner trial and fixes; F4's exit is automated only. Answers: the trial starts on a new empty profile with
  the owner's own sources, so the owner's DEV profile (only the golden library) is not upgraded for the trial
  (**Q11 superseded**) and its library is not re-matched (**Q8 dropped**); any later upgrade only on a new owner
  request; legacy code goes in F6 with no stability window, behind a restore-verified backup and the rollback tag
  `f6-pre-legacy-removal` (approved, kept until F7 closes). **Q9** is re-timed with plan decision 34 (default: keep
  until F7 closes; the owner decides at F7's exit), not an owner answer. The optional final Hybrid soak on the F6
  build (about 1.4M Codex tokens for 72 h) was answered later that day (next item).
- **2026-11-11, about 04:05-04:15 UTC (F4's close).** (1) **E1:** the dedicated E1 contention run is to be run (D38b).
  (2) **Coverage:** the 7-day soak's 125.47 h of 168 h plan time (three segments, D38a) is accepted; the five windows
  it never reached (pause-6, w132 only idle, w140 only on AC, w146 money, pause-7) stand on gate S r3
  (`soak7-gate-20261025T2111`, each once at 10-30 min, class right; the money window's cap transitions within one
  attempt's estimate). (3) **Codex has no ceiling**, the optional final Hybrid soak on the F6 build included
  (orchestrator: D4's "stop and ask before crossing the pre-soak cap" and every F4-cap condition below no longer gate
  a run; each live run keeps its own harness cap, `F4_CAP` or the soak's reservation cap, as a safety stop; spend
  still reported).
  (4) **New npm packages** may be used where needed (`STACK.md` and its license check still apply). (5) **The Mac is
  off** from Thu 11-12 00:01 to Sat 11-14 (London): nothing detached runs at 00:01, so T102 (SOAK24B, 25 h) and the
  E1 run (24.5 h) start on Saturday (section "Close plan (2026-11-11)").

## Amendments after the start (2026-10-23 to 11-16)

Recorded in the orchestrator's run log as they happened. Each amends the decision, bar or line it names and wins
over the text below where they differ.

- **Wave 3 and T99 before the soak (owner, 10-24 about 04:45 UTC).** Gate S and the 7-day soak wait for wave 3
  (T93-T98), so the soak runs the code with W3 merged and D1 needs no soak-subject proof for W3's main-process parts;
  W3 closes before gate S with its own full check (no longer at W4's close), and T100 follows it. T99 (the
  MLX mask) joins before the soak if its proofs pass first: the release helper build, ranker parity on every
  profile and C4's replay bars, since the soak's MLX ranker runs on that helper (a new helper hash in D1's
  record); otherwise it merges after the soak with D1's behaviour-neutral proof.
- **A Gemma 4 12B arm (owner, 10-24; D25).** `mlx-community/gemma-4-12B-it-4bit` @ `73bcf090` (6,773,372,848 B,
  sha256 verified), in `.cache/models/gemma-4-12b-it-4bit-mlx`, is a fifth arm of the record-only benchmark
  (decision 26: no catalog entry, preset, default or merge). It runs after the critical-path proofs and before the
  soak only if the slots leave a gap before gate S; otherwise after the soak, since no local inference runs during it.
- **T72's proof bar (orchestrator, pre-registered 10-23 before any run).** The card's "typing agreement ≥95%
  against the recorded M2 answers" measures the typer's own noise, not the schema change: F3's S0 and S2, two live
  runs of one typer, agree on type and direction on 59.8% of 97 pairs from byte-identical prompts (61.6% of the 263
  common pairs, 64.6% on type alone). The bar is instead: every write-fast structured row `strict`; agreement with
  S0 on type and direction at least the S0-vs-S2 floor minus 5 points, type-only beside it; 0 schema failures and 0
  repairs on the typing rows. T72PJ (the 43 typing calls live, 98,648 Codex tokens against the 67k budgeted) passed:
  `strict` 43/43, 62.7% (165/263) against the floor's 61.6%, 0 failed, 0 repairs. The quit proof passed on X7B's
  exit (disposed in 54 ms, every step under its bound; the MLX writer was not loaded, only the ranker).
- **Identity twins (T87, D20).** Grouped per source, a later row listed an earlier row's provisional identity as a
  candidate whose text is that row's own, so a call showed the earlier row its "twin". Codex matched the twin for 8
  of 19 such rows over the recordings (no other invalid identity answer in 1,411 rows), and the one repair asked
  the pending rows together, so in FRREC the PLOS source's knowledge-graph stage failed with
  `errors.entityIdentity.invalidOutput` (extraction kept). Fix 1 (649d0b94): the repair splits the undecided rows
  wherever a call would show a row its twin; correct, but every twin repaired is a call (C1 would land at 40.0-41.6
  per chapter on X7-REF, about one repair per source on golden-small, near the soak's 2% repair bar). Fix 2 (11b4dfe1):
  unpinned, an earlier row's identity is named by its row key and a call lists no candidate that is one of its own
  rows' lines, so no identity call shows a twin. The pinned path, the identity templates and the stored
  `entity_identity_keys` are unchanged; grouped prompts differ, so the cassettes recorded with grouping miss. Both
  fixes are in `refactoring` (11b4dfe1).
- **Re-records (E6REC, FRREC).** After T87 the `e2e-plos-f3` replay missed one call (bisected to T87's per-source
  identity), and after fix 2 the cassettes recorded before it miss at the new prompts. The E6 replay is recorded
  again as `e2e-plos-f4` (label E6REC), which gate S and section "Non-regression" read in place of `e2e-plos-f3`.
  FRREC, T90's live clean-install record `firstrun-hybrid-f4` (10-24 06:05-06:16 UTC, real Codex), failed on the
  twin defect: both downloads succeeded (D = 0:18 on the critical path; the status explained 36 of 36 waits), then
  it stopped at its 150k live-token cap after about 10 min (471 calls) with no topic tree yet. It is recorded again
  after W3 merges (T96 extends its setup sequence).
- **Codex use runs above the F3-based estimates (C2, E6).** C2's first microbenchmark run (C2MB, 10-24) is void: its
  live judge (C2G) reached its 18k cap at 21k with 13 of 14 pairs judged. A complete FRREC needs about 370k tokens
  (the PLOS source alone about 280k) against the 100k budgeted. So every live label runs under its own cap
  (`F4_CAP`, 2 to 2.5 times its estimate) and a capped run resumes on its cassette copy (recorded calls are served
  at no cost); the microbenchmark runs first, and S1 and X3 at two neighbours only if it passes (D21; about 0.6M
  saved otherwise); FRREC's cap and sources go to the owner before it runs again. Codex spent so far: 284,549
  tokens after C2MB (pre-soak cap 1.5M, Q1).
- **T74's open items (orchestrator, 10-23; D8, D9).** A null fingerprint never adds up toward quarantine; an
  invalid model answer (`invalid`, `invalid_output`) is retried with backoff (spec 3.1b); a recovered job keeps its
  dedupe key.
- **Gate M's largest profile.** ENV-C, not `env-soak24`, is the largest profile in every table (gate M, 10-24), so
  runbook step 5's bound for chunks is ENV-C as well.
- **Wave closes bundle the app (orchestrator, 10-24).** The full check never bundles: after wave 1 electron-vite
  placed its CommonJS shims inside a comment of the worker bundle and the app did not start (fixed in 7c7d9f79, with
  a static test). Every wave close also runs `npx electron-vite build` in `apps/desktop` (section "Non-regression").
- **C2 missed; one neighbour, the judge per pair (D21, 10-24).** C2's microbenchmark (C2G + C2C, both usable)
  accepted 10 of LIB2's 27 panel-positive pairs (bar ≥12) with 2 panel-negatives (≤5): the batched judge (perRoot, v6)
  typed 3 positives `similar_to` (a weak type the product drops) and left 2 under the importance/confidence floors.
  `discovery.neighbours` stays 1, the two-neighbour S1/X3 runs are not run, and the source judge returns to `perPair`
  (F3's v5 judge byte for byte, the configuration F3's S1 bars measured: 1.60 / 1.44 judge calls per source); `perRoot`
  stays available by configuration.
- **C1 (X7-REF, 10-24).** 35.9 generative calls per chapter (bar ≤40, met), yield 1.000 of F3's X7, but M = 64 merged
  entities against the per-batch baseline's 58 (+10.3%, bar ±5%). Every one of the 8 extra merges joins a same-name,
  same-type, same-story duplicate across batches that the per-batch code missed (same-name duplicates left: baseline 8,
  X7B 9, X7G 2); the 2 lost merges came from a defect (three earlier same-name rows crowded the stored candidate out of
  a later row's places), fixed in the tolerant reader (c4653240; prompts unchanged). The ±5% band reads better recall as
  a miss: C1's M goes to the owner (recommendation: accept), and C1 runs again on the merged code (perPair judge).
- **Proof pass-rule fixes (10-24).** GOLDN2's check compared the judge mode with a value the product never writes and
  the harness's neighbours default overrode the caller's (fixed; GOLDN2 passes as a two-neighbour run: golden pairs 3/3).
  MATCHP's script required "unknown" for a `same_as` relation, which correctly shows `symmetric` (fixed; both rounds
  pass). REFRESHP's backfill pass is never queued while an AI cassette is installed, its token check added local tokens
  and its move plan starved two topics (proof fixed; it runs again).
- **Gate M with 0065 (10-24).** Wave 3 added `0065_divergence_findings` (T94's Divergences in the Inbox, D17); gate M
  steps 4-6 and the smoke ran again and passed (F4 set 0060-0065: 195 ms DEV, 1.5 s soak24, 4.7 s ENV-C).
- **Owner decisions of 10-24 (afternoon).** (1) C1 is accepted: 35.9 generative calls per chapter and M = 64 against
  58, the extra merges being correct cross-batch duplicates. (2) FRREC, the live first-run record, runs before gate S
  with a cap of 560k Codex tokens (it needs about 370k: the PLOS paper alone about 280k); the pre-soak cap stays 1.5M.
  (3) The soak's Codex cap rises to 6.0M (F4's measured use runs about 1.7x the F3-based estimates, which would put the
  7-day soak near 5.4M against the old 4.7M); gate S still re-freezes the expected spend; the F4 cap becomes 7.6M.
  (4) Gate S (about 0.77M at the measured rate) is paid by raising the pre-soak cap from 1.5M to 2.2M; the F4 cap
  becomes 8.3M. (5) Q13's pre-approved restart covers one restart at the same profile up to the 6.0M soak cap, the gate S
  run D38 requires included; a second restart needs the owner. The re-freeze reads the band's top as the measured
  projection (band 1.0, orchestrator), so the soak runs at full intensity within 6.0M.
  (6) Later on 10-24, after the first gate S recorded no sample (a harness schema bug, fixed) and spent 391k in 2 h
  (about 2.3x the gate plan's unit costs), the owner raised the pre-soak cap to 2.7M for a full gate S rerun and let the
  soak cap rise up to 8.0M if the re-freeze confirms the measured rate (full intensity); the F4 cap becomes about 10.8M.
- **Q12's probe (10-24).** 20 synthetic requests, provider-reported US$0.0019 equal to the ledger's figure: T76 done.
- **Strict output for the callers gate S saw repairing (owner, 10-25; amends D23).** Gate S's six real Codex repairs
  (the Ask 3 of 11 calls, notes, the source judge and naming one each) were all on contracts sent at schema none
  (strict rows 0/28, none 6/95). Their contracts cannot be strict as written (optional members, the Ask's refinement,
  the judge's tuple), so each caller now states the same answer in strict terms beside its contract
  (`AiOutputContract.strictContract`) and remote runtimes are sent that strict schema: every member required, the
  Ask's `change` and a note's `language` nullable (their parsers read null as absent), a name's `aliases` a required
  list (absent reads as empty), the Ask's distinct citations left to its parser, and a judge item (perPair v5 and
  perRoot v6 alike) a list of exactly seven aliases, scores 0-100 or chunk lists. A local runtime keeps what it was
  sent: naming and notes their contract's own grammar (T99, per-call grammars unchanged), the Ask and the judge none
  (`grammar: false`); the extraction pin still asks notes without a schema. Prompts, the parsers as final validators,
  decider and cassette keys (which never read a request's schema) are unchanged. Before gate S runs again, STRICTP
  (`.cache/f4/scripts/run.sh STRICTP`, about 60k Codex tokens, cap 80k) asks a few of each live on an ENV-G clone
  through the product's builders and requires `strict` on every row and 0 repairs.
- **The Ask drops a context link it cannot cover (orchestrator, 10-25; D35).** In STRICTP both the Ask's answer and
  its repair linked a summary to a paragraph that cites only one of the summary's two passages, so the Ask failed;
  such a link, one that names no context or relation of the question, or one that is no id at all (a later STRICTP
  answer put passage handles there) is now dropped from its paragraph and the answer kept, the count going to the structured log line `consultation_context_links_dropped`. Every other check
  still rejects the answer (schema, citations, `[eN]` markers, the investigation rule); prompts and cassette keys are
  unchanged.
- **A lane's problem holds only the work on that lane (orchestrator, 10-25; D27, spec 3.8).** In gate S
  (`soak7-gate-20261025T0815`, E5 v5 FAIL 131/133) a random injected 401 hit the Codex lane at 12:25:19 while the money
  window had routed the only remote work, six explanation backfills held by `cap.money_80`, to the priced fake's lane;
  the Codex lane ran and queued nothing, yet the status said `no_model.signin_required` (attention) from 12:25:30 to
  12:29:30: its lane holds counted every remote Gardener task on every lane. A lane's rate limit, outage, unreachable
  network or refused sign-in now holds only while the lane runs or queues calls, or remote work (held or not) whose
  calls take it: the status service reads every route a kind's calls resolve (operation, class, then task route) and
  the lane the scheduler names for each (`remote:<provider configuration>`), for the kinds whose calls are all known:
  topic names, Areas, overviews and label embeddings on their operation's route, the re-typing sweep on the typing and
  typing-repair routes, the explanation backfill on the explanation's, and MATCH on its decider's as the matcher
  resolves it (the local ranker's lane, a generative decider's decide and repair routes, the Decisions API's own lane
  beside its fallback's) with the embedding of a note that has no vector yet. A kind on several lanes is work on each;
  work routed to a local model or with no route takes no remote lane; any other kind (a link job, a catalog header,
  whose embedding and graph calls are not on its class route, an import), MATCH while it waits for a decider, or a
  route that cannot be read still counts on every remote lane. Precedence, reasons and copy are unchanged. E5 v6
  (`f4-lane-agree`) reads the lanes from the run's audit rows instead: a task is on the lane of its kind's latest
  remote call (the real writer's before the first), on the local lane when every call of its kind was local, an import
  with its inline stages' calls; only a kind with no call at all takes the real writer's lane. Replayed on gate S, the
  two disagree only in the 10 samples where MATCH waited for its decider (`g170-ranker-invalid`), when no Codex-lane
  problem was active. E5 v7 (same branch, after review) reads the other side too: where no active truth affects work, a
  sentence of the class an active truth expects for its kind of condition (a provider problem, a model check, a missing
  model or decider) is an over-hold, a class mismatch, unless a reading the status may take finds work it affects (a
  retrying task at any time ahead, a kind whose lanes the status does not read, MATCH while a decider is missing) or a
  lane fault of that class is in its settle; replayed on gate S it flags 08:59:21 and 10:59:27, where the recorded
  status, before the MATCH fix, named `g030-usage-limit`'s and `g155-unauthorized`'s class for a MATCH on the local
  ranker. Since v6 left those two windows with no compared sample, every provider window of both plans now brings
  Codex work of its own to the stretch E5 compares it in: 3 backfills at the start for `g030`, `g105` and `w078` (a
  usage limit requeues them at its reset, the window's end; an unknown host sets them aside), 3 due at minute 100 of
  `w030`'s 120 (the reset is clamped at 60 minutes, so they too come back at its end), and for `g155` and `w102` 3 due 4
  minutes apart (`backfillEveryMinutes`, new: a refused sign-in fails the call that meets it, so only a backfill still
  due is work it affects). About 6,100 more Codex tokens in each run (the backfills that met a 401 forward nothing).
- **Pre-soak cap 3.1M (owner, 10-25).** Gate S `soak7-gate-20261025T0815` on `f4-soak-start-r2` spent 626,321 Codex
  tokens and failed E5 on the lane-hold defect above, leaving the ledger file at 2,362,969 of 2.7M (2,786,043 with the
  two aborted gate S runs it omitted: "Codex ledger correction", 2026-11-11); D38 needs gate S again
  on a new tag (`f4-soak-start-r3`), about 630k, so the owner raised the pre-soak cap to 3.1M. The soak cap (up to
  8.0M) is unchanged. The same gate also moves its typing-fault import to minute 20, where no window meets it (both
  earlier gates started it in the second `g190-embedder-verifying` opened).
- **The dedicated E1 run (owner, 2026-11-11; amends bar E1 and D38a's reading of the join).** The soak's three
  segments recorded 0 E1 events at an exposure of 3, 4, 0, 1, 1 lane-minutes a day against the floor of 120 (its
  bursts drained in minutes), so E1 read "not exercised" and the registered 168 h bar is not met by the soak. The
  owner chose one dedicated 24 h contention day: D38b registers it, its pilot and the cadence rule before either runs,
  and the reading E1 then takes (the orchestrator's, read by the owner at gate X).
- **C4's "mode `none`" line and the source judge (orchestrator reading, pre-registered 2026-11-11; amends bar C4 and
  the row "The re-run's other lines" of section "Decision 32 in F4").** Since the owner's strict-output decision of
  10-25 (above) a local runtime is sent the source judge with `grammar: false` on purpose, so its rows on the local
  writer record schema mode `none` by design (F3's soak24 run holds 133 such rows, class `decide`, 0 repairs; the judge
  is not one of the replay's five contracts). The line "0 local-writer structured rows in mode `none`" therefore counts
  every local-writer structured row except the source judge's; the judge's rows are reported apart, by model, and
  still count in the repair rate. Fixed before SOAK24B runs; implemented by card C4REPORT (`scripts/soak/report.ts`
  and its test, being built), which merges before SOAK24B starts. The owner may strike this reading: the line then
  fails by construction and, as decision 32's row says for any mode-`none` row, the miss is a defect, fixed and re-run
  (here: a local grammar for the judge, a product change, then SOAK24B again; T102 plan, verifier finding 1).
- **E6's harness method: a2 release and drain mode (orchestrator, decided 10-24; to be built as card E6A2, in progress
  11-11, on its card branch as `54e18ee1` and `2ad15789`, not yet merged; FRREC runs only after it merges, and the
  merged hash is added here then; amends E6's method, not its bar, T0, T1 or D).** FRREC (10-24) read T1 − T0 + D =
  22:09 because the first-run harness held every topic job until both imports' heavy work ended, which the product never
  does ([I] the product's own T1 about 4 min), and its replays missed 4 relation-typing calls because the link runtime
  was not in drain mode. With E6A2 merged, the harness releases topic work at the first division boundary where the
  first source has at least 12 notes and then per source (a2), and record and replays run the relation-link runtime in
  drain mode (`goldenLinkRuntime("live")`, as `topics-e2e` and the golden runner do). This clock is the harness's, not
  the product's: drain mode also holds the heavy lane for link jobs, which the product never does. The live record is
  taken again on final code (the 10-24 cassette is stale; about 350k Codex tokens, cap 560k; the Q5 downloads again into
  a scratch profile), and the gate stays "each of two replays + D ≤ 10:00" (T103).
- **E6's harness method: record retries (card FRMISS, 11-11; amends E6's method, not its bar, T0, T1 or D).** FRREC
  of 11-11 (7:17) is void: 17 knowledge-graph jobs failed on Codex stalls and breaker refusals, ran again later in the
  record, and one division's graph never got an answer; a cassette keeps only answers, so its replays ran the divisions
  in import order and missed 2 calls (entity-identity candidates and note-judge pairs built from other notes). From
  FRMISS on, a live record tries a transient remote failure again inside the harness, under the cassette and above the
  provider adapter (10, 30, 60 and 120 s; the recorded duration covers the failed tries and the waits, and the call
  keeps its lane slot through them, so a replay with recorded timing holds the slot as long; the product's own backoff
  releases it, so this clock is the harness's). Record and replays run the remote lanes with a breaker threshold of
  1,000 (`firstRunLaneRuntime`), so a retried call cannot open the breaker and refuse waiting entries; the replays have
  no failures, so it is inert there. A record that still holds a failed AI call fails its `replayable` check and is
  taken again; each retry line logs the harness's longest event-loop block since the last one, to tell a provider
  stall from a harness too busy to read the stream.
- **Codex pre-answer watchdog (card CODEXSTALLFIX, 11-11; amends `rules/ai.md`'s stream deadlines and F3 D31's
  answer-start value for one class; not E6's bar, T0, T1 or D).** What changed (`packages/ai`, product code, both
  branches): (1) before the first answer text, a new reasoning step the stream reports is progress: on the Codex
  (Responses) stream a `response.output_item.added` or `.done` whose item type is `reasoning`, each start and each end
  once (by item id); keep-alive comments, `created`, `in_progress`, message items, content and summary parts still are
  not; (2) the answer-start bound becomes per class: `answerStartClassMs` (typed, `defaultAiRuntimeConfig`) gives
  `write-quality` 90 s and replaces the general `answerStartMs` (30 s, unchanged) for that class on every remote
  streaming adapter, whatever reasoning the stream shows. Unchanged: the 20 s stall (before the answer, re-armed only by
  progress, and after it), first-byte and connect bounds, totals, retries, breaker, decide calls (30 s silence and
  bound, 45 s total), Ask and write-fast (30 s bound), high reasoning (120 s, no bound), local runtimes, the request
  body and so every cassette key; R6's injected stall comes after the answer started and keeps its meaning. Why: since a
  day between 10-30 and 11-09 Codex serves 2.9x slower (18.1-18.4 ms per output token against 6.4), so a graph batch's
  hidden reasoning (no reasoning level, so no summary and no reasoning text) lasts up to 48 s; the 20 s stall counted
  none of it and cut every sample that reasoned more than about 1,050 tokens, and FRREC's graph stages failed
  (CODEXSTALL, `.cache/f4/close/codex-stall-diagnosis.md`). Evidence (the orchestrator's live probe, 11-11 16:36-16:50
  UTC, 13 runs of 3 recorded graph requests, f9e5b4e638 x5, 723856d4eb x5, c93d2b8cf3 x3, watchdog raised to 180 s,
  `.cache/f4/close/codex-stall-probe/`; kinds and times kept as the test fixture
  `packages/ai/src/test-fixtures/codex-reasoning-probe-2026-11-11.json`): all 13 answered; reasoning 236-2,617 tokens
  (the same request varied 236-2,368), first answer text 4.7-47.5 s after the first chunk, about 18.2 ms per reasoning
  token; the stream is not silent before the answer: a keep-alive comment after every 5 s without an event, and a
  reasoning item every 9.3 s (about 517 tokens; the first `added` comes 9.3-10.1 s after the first chunk, 4.6 s on the
  one run that reasoned a single step, then a `done`/`added` pair per step); answer deltas every 0.2-0.4 s, longest gap
  after the answer 2.6 s. The old rule cut 8 of 13 (at 20.7-23.3 s), the 30 s bound alone with steps counted 4 of 13,
  the new rule 0 of 13 (replayed through the adapter with fake timers; without either part the tests fail). Arithmetic:
  the stall window over the longest gap between progress signals, 20 / 10.08 s = 1.98x (Codex up to about 36 ms per
  token, 5.6x 10-24's speed); the bound over the longest pre-answer phase, 90 / 47.5 s = 1.89x (2.07x over 10-24's
  longest reasoner, 2,381 tokens; at today's speed up to about 4,900 reasoning tokens), so both start cutting at about
  the same slowdown, and a longer bound would not help a stream of this shape; three attempts of 90 s plus first chunk
  (up to 3.3 s) and backoff (1.5 s) take at most 281 s, inside the 300 s total. Rejected: 60 s (the diagnosis's; 1.26x
  over 47.5 s), 120 s (three attempts no longer fit), counting keep-alives or every lifecycle event (a pinging stream
  would live until the total), a longer silent window for requests without reasoning text (a dead stream would hold a
  slot 30-90 s), asking for a reasoning summary or a lower effort (request and cassette-key changes, decision 26), the
  bound only for requests without reasoning text (a medium-effort route with summaries would get 30 s where the same
  route at the default gets 90 s), a per-class object in place of the scalar `answerStartMs` (breaks every harness that
  sets the scalar, the probe included). Cost, per attempt on the Codex lane (2 slots) and on API-key lanes (4): a dead
  pre-answer stream (only keep-alives and lifecycle events) still fails at first chunk + 20 s, about 21 s, a call (3
  attempts) at about 64 s, and with both Codex slots dead the breaker (5 consecutive failures) opens at about 63 s, as
  today; a stream whose steps stop fails 20 s after its last step, at most at the class bound; a model that reasons
  without end now holds its slot until the bound: write-quality about 91 s per attempt and 274 s per call (today 21 s
  and 64 s), up to about 13.7 min per job over its 3 attempts (today 3.1 min), so the breaker opens after about 274 s
  instead of 63 s, and on a first-run record (harness tries 5) up to about 26 min per call (today 9 min); the other
  classes 31 s per attempt (today 21 s; decide unchanged). API-key lanes have no step events (their reasoning shows as
  text or not at all), so only a write-quality stream that sends reasoning text and never answers costs more there (91 s
  per attempt instead of 31 s). FRREC is recorded again on code with this change (both branches): a take recorded before
  it measured the old watchdog (its durations hold stalled attempts).
- **Codex ledger correction (T101's audit, 2026-11-11; amends the pre-soak figures above and section "Budget"; a
  correction, not a new approval).** The ledger file `queue-ledger.tsv`, whose running total RUN.md and the 10-25 cap
  decision quoted, omitted two gate S runs of 10-24 that never reached `gate-s.sh finish`: #1 (window closed, 31,664
  audited-row tokens) and #2 (no samples, 391,410). Both were known to the owner when they happened (owner decision (6)
  of 10-24 cites #2's 391k); only the file did not count them. Corrected pre-soak total **3,461,670** (file 3,038,596)
  against the 3.1M cap the owner had set, a floor (a gate's harness spend runs 5-13% above its audited rows): so the
  pre-soak spend passed the 2.7M cap after gate S r2 (2,786,043) and the 3.1M cap by 361,670 (111.7%); the owner's 10-25
  raise was decided on the file's figure ("room after 2,362,969"), a total 423,074 short. Reported to the owner, no new
  approval implied. Soak: harness spend 2,530,638 (r1 1,938,106, tail 127,739, tail2 464,793), plus 11,247 on the
  aborted first start (`soak7-20261026T0238`), of the 7,973,422 cap. F4 total about **6.0M** (6,003,555).
- **Close fixes merged 2026-11-11 (D1).** KGPROV `bfa8f664`: `recordTaskRun` writes `ai_task_run_sources` only for
  listed sources that still exist (a key-share lock in the same statement), and source deletion strips deleted ids
  from the `sourceItemIds` of `relation_types` and `relation_type_aliases`; it is the fix D38a names for the KG
  provenance FK failure (soak jobs 1499439c, 44e3ea32); proof: a sidecar test that reproduces the 23503 on the old
  statement and shows the same effect as before when every source is live. ROUTEDVERIFY `6af2a6dd`: a job call whose
  routed local model is installed but still downloading or verifying waits as `download.model_downloading` /
  `download.model_verifying` (D7) instead of failing as no model (gate S 10-25, job 34826f96); proof: unit tests (AI
  service, job failure, scheduling, blockers) and a sidecar test, with ready, unrouted and not-arriving models, calls
  outside a job and ranker calls unchanged. PLANFREEZE `954609ca`: `scripts/soak/plan.json` records soak7 at gate S's
  freeze (expected 5,394,281, cap 7,973,422) and the plan test pins it; no product file. The soak-subject diff
  (`git diff --stat f4-soak-start-r3..refactoring -- apps/desktop/src/main packages native`, less tests and
  `services/dev`, the soak harness with E1's) now consists of exactly these product changes: 8 files, +148/−24
  (KGPROV `source-deletion-service.ts`, `relationTypeRepository.ts`; ROUTEDVERIFY `index.ts`, `ai-service.ts`,
  `job-failure.ts`, `job-supervisor.ts`, `blockers.ts`; both `aiConfigRepository.ts`; `native` unchanged). Each fixes
  a defect, so beside their tests D1's proof is the runs on the final code: SOAK24B (the Local re-run) and the E1 run
  both run with them.
- *Amended 2026-11-16 (close; the owner's answers of 2026-11-15 and the orchestrator's decisions of 2026-11-15 18:42
  -03, amended 19:26, `.cache/f4/close/t105-draft/OWNER-ANSWERS-1115.md` and `ORCHESTRATOR-DECISIONS.md` O1-O4 and
  O9-O11; recorded with the commit of `docs/kpi-f4.md`):*
  - **C4's repairs line (owner, 2026-11-15 00:44 -03; amends bar C4 and C4's owner path).** SOAK24B
    (`soak24b-20261114T0148`, code `87064711`, MLX Qwen3.5-9B 4-bit under the mask) counted 58 repairs in 1,511
    non-injected structured calls, 3.84 % against 2 %: not close (decision 32), so no remote check. To the three options
    sent on 11-14 at 22:51 -03 the owner answered "Opção 1, pode seguir": the line is recorded as not met at 2 %,
    accepted with its causes, with no 25 h re-run. The causes go to the F5 repair cards R0-R7
    (`.cache/f5/repairs/cards.md`; R0 is their shared replay tooling), each proven by a replay on recorded inputs.
    The cards all stay (owner, 2026-11-15 about 19:07 -03: "Manter todas (Recomendado)").
  - **The models (owner, 2026-11-15 about 19:03 -03; amends plan decision 26's open adoption and the reading of plan
    box T73).** Asked about the 12B, 35B and 26B test models kept on 10-26, the owner answered: "Pode apagá-los.
    Vamos conservar o modelo híbrido de embeding local e Codex Luna como LLM". Recorded at plan decision 26: the owner
    keeps the Hybrid preset as it is (local embedding and ranker, Codex gpt-5.6-luna as the LLM); no benchmarked local
    writer is adopted; the benchmark ends at five arms, T70 is not run, the test models are deleted. A model,
    quantization or runtime change still needs the owner. [I] The orchestrator reads the kept repair cards (owner,
    about 19:07, "Manter todas (Recomendado)") as the Local preset staying a product mode. T73 moves
    `.cache/models/gemma-4-12b-it-4bit-mlx` (with its side files), `qwen3.6-35b-a3b-4bit-mlx`,
    `gemma-4-26b-a4b-it-4bit-mlx` and the REFRESHP clone `.cache/f4/scratch/runs/REFRESHP` to `~/.Trash` on Mon
    11-16 after E1's verdict, and ticks then.
  - **T69's arm 6 and T70 cancelled (owner, 2026-11-15 about 19:07 -03; amends plan boxes T69 and T70, the row
    "Sat 11-14 onward" of "Close plan (2026-11-11)" and `docs/f5-decisions.md` Q18).** Asked whether, with Hybrid
    kept, he still wanted the sixth local model (Gemma 31B, an 18 GB download and 10 h on Monday night) and the
    runtime-upgrade test, the owner answered "Cancelar os dois (Recomendado)". Nothing is downloaded; T69 ticks with
    five arms at 562 items each and T70 ticks as not run, both on Monday; the benchmark record's "Pending" section
    says so; the night of Mon 11-16 22:30 → Tue 08:30 is free.
  - **D38b's build as run (orchestrator, 2026-11-14 22:57 and 11-15 01:45 -03; amends D38b's "Build and base" and the
    soak-subject diff of "Close fixes merged 2026-11-11").** The tag `f4-e1-start` was set on `f4-close`'s last product
    commit `87064711` (CODEXSTALLFIX, after KGPROV, ROUTEDVERIFY, PLANFREEZE and the E1 harness), not on `refactoring`
    at `6af2a6dd`. The pilot ran on it; the main run `soak7-e1-20261115T0503` ran at `1ef00552`, which is `87064711`
    plus the plan the pilot froze (`scripts/soak/plan.json` only), passed to the launcher by `--commit`; the tag did
    not move. The soak-subject diff from `f4-soak-start-r3` to `1ef00552` (`apps/desktop/src/main`, `packages` and
    `native`, less tests, test fixtures, `services/dev` and `services/firstrun-e2e`) is 10 files, +228/−45: the 8
    above plus CODEXSTALLFIX's `openai-codex.ts` and `remote-execution.ts`. D1's proof is unchanged: SOAK24B and the
    E1 run both ran on `87064711`.
  - **The non-regression list at gate X (orchestrator's reading [I]; amends gate X's "the non-regression list green"
    and section "Non-regression and reported values").** F4's product code ships only as part of `refactoring`
    (every close fix is cherry-picked there, `docs/f5-decisions.md` D3); `f4-close` keeps the soak subject free of F5
    merges, which matters to SOAK24B and E1. An item is green for gate X when it ran green on `refactoring` at or
    after `669ad263` (the first head with every close fix and a green full check; `1ef00552` changes no product file)
    or on `f4-close` at `87064711` or later; the record names, per item, the run, its head, its date and its file. An
    item no such run covers is mapped to an F5 run that covers it (name and slot), or run model-free on `f4-close` on
    Mon 2026-11-16 02:40-03:50 -03 (shortest first, at most 60 minutes in all; what would pass 03:50 moves to Mon
    22:30 → Tue 11-17 08:30), or recorded "not re-run" with the reason and the last green run; a tool that F5 removed
    or replaced is said so. An item red on `refactoring` is a finding for F5's line and holds F4's exit only if
    `git log` shows the cause in an F4 commit. The 200-link page (≤2 IPC calls per cycle) is void: the surface and
    its test were removed in F3 (`66133a40`); last green F1a (`docs/kpi-f1a.md` line 89); no new test is written for
    F4.
  - **T105 and gate X re-dated (orchestrator; amends gate X's "registered as about 11-06" and the row "After the
    runs" of "Close plan (2026-11-11)").** F4 does not exit in the sitting of Mon 2026-11-16 02:40-04:00 -03, which
    keeps E1's report and verdict and T73; its commit holds `docs/kpi-f4.md` with its "Close" section open and every
    F4 box but T101 and T103 (ticked by E1's verdict) and T105. Gate X then needs the non-regression reading above,
    whose last run is F5's full check and build (Mon 11-16 17:00-18:30 -03), and E1 reported to the owner. E1's
    result goes to the owner on Monday in pt-BR with D38b's sentence: on a PASS the record says it was reported and
    adds his words if he answers before the close, which does not wait for them (decision 34); on "not exercised" or
    FAIL it is a question to him and F4's exit waits (D38b). T105, the plan's phase line and the tag `f4-final`: Mon
    2026-11-16 after 18:30 when those runs are green and E1 is PASS and reported; else Tue 2026-11-17, or when the
    red item is read. Nothing in F5 or F6 waits for it.
  - **E1's dedicated day as run (owner, 2026-11-16 02:54 -03; amends the reading of D38's host-interruption sentence
    for D38b's run).** `soak7-e1-20261115T0503` reached its duration with 0 events, scoped exposure 269 lane-minutes
    and 1,435 of 1,440 samples. Three facts stand beside it (`docs/kpi-f4.md`, the E1 block's notes): the Mac slept
    for 180 s inside the plan day (clamshell sleep on battery, 2026-11-15 18:36:28 -03); someone used the run's window
    for about 4 minutes (five interactive Codex requests, 18:06-18:10 -03); the watchdog read no stop check after
    19:09 -03, because the report reader overflowed (fixed after the run in `04ed4c61`). D38 says a host interruption
    (sleep, power, OS update) restarts a soak; D38b names it only for a run that ended early and gives the day its
    own rule (at least 1,426 of 1,440 samples). The orchestrator read D38b as this run's rule [I] and asked the
    owner, with a 24.5 h rerun on a weekend and "inconclusive" as the other options; he answered "Aceitar como
    aprovado (Recomendado)". E1 reads PASS by D38b with these facts recorded. For later runs: a measured run records
    `pmset -g log`'s sleep lines in its report, a status reading that fails is a line in the watch log, and the run's
    window is not used [I: three harness points for an F5 card].
  - **F4 closed (T105, 2026-11-16 03:58 -03; amends the re-dating above).** The close did not wait for Monday 18:30: the
    owner's Mac is on and plugged in continuously only at night on working days (his words of 2026-11-16 about 02:45
    -03: "Só posso deixar direto na tomada à noite"), so the full check, the build, the SEED30K timings and the
    golden replay ran from 03:21 -03 and gate X was read when they were green (`docs/kpi-f4.md`, "Close"). The golden
    replay's first run was red by its instrument (a replay asked for a live Codex sign-in refresh; fixed in
    `2d0b724a`, F5-line code) and green on the rerun. Tag `f4-final` is on `f4-close`'s last commit `04ed4c61`.

## Decisions

### Process, schedule and slots

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D1 | **The 7-day soak is the calendar spine and runs frozen code.** Everything it tests merges before gate S: task state, policy, budget, change-sets, MATCH, REFRESH, AUDIT, status, the migrations, the event bus, D23, T87 and T88 (its imports run identity and the source judge). It runs from a worktree beside the checkout, `memoraeterna-f4-soak` (never under `.claude/worktrees/`, which agents prune), on branch `f4-soak` at tag `f4-soak-start`, with its own `node_modules` clone and helper 44d081e0; its data root is absolute (`MEMORA_SOAK_DATA_ROOT` = the main checkout's `.cache`: profiles, corpus, run folder `.cache/f4/soak/<run>`, and that checkout's `LOCAL_MODEL_BUSY`, held 169 h). A soak fix lands on `f4-soak` and is cherry-picked to `refactoring`. At the close T101 lists the soak-subject diff since the tag over `apps/desktop/src/main/**` and `packages/**` except renderer, i18n and tests; such a change merges before the close only with a behaviour-neutral proof (a test, ranker parity, the Local re-run), else it waits for F5, so no Hybrid re-soak can be needed. | Decision 23; electron-vite's watcher would restart a soak in the main checkout; the harness resolved every path under the checkout's ignored `.cache`. |
| D2 | **Slots, local inference and load.** One DEV-app holder and one local-model holder (F3 D45); the soak holds both 169 h. Before it: the record-only benchmark and runtime spike in W1's idle slot window from a worktree pinned before 0060; X7, S1/X3, MATCH and REFRESH proofs, the e2e record and gate S, critical-path proofs first. After it: the decoder's model proof, the Local 24 h re-run, the e2e gate, DEV screenshots (the DEV app on a scratch clone, data root overridden, autonomy Off; plan decision 34). During the soak only model-free work runs, at background QoS (`taskpolicy -b` / `nice -n 19`), at most 2 test processes, no full check, no e2e, no Swift release build; a per-minute load ledger (load average, memory pressure, top non-soak processes) attributes a STOP. | One local inference per machine (`rules/ai.md`); agent load would trip the lag, P0-wait and pageout checks. |
| D3 | **Pre-registration and run hygiene** (F3 D3, D7): every bar here is fixed before code; every run is reported; a passing result within 10% of its bar gets one same-day second run and both must pass; a failing result within 10% may get one diagnostic run, reported, never a pass; no second run for the 24 h and 7-day soaks; injected faults go to a ledger and are set aside. | A second run must not cherry-pick. |
| D4 | **Quota gates.** Codex: the caps and drop orders of Budget; the line stops and asks before crossing the pre-soak cap or before a restart outside Q13 (answered 2026-11-11: Codex has no ceiling; orchestrator: each live run keeps its own harness cap as a safety stop, spend still reported). Claude: in the week from 10-23 launches stop at 85% of the weekly limit and parallel agents are capped so no 5-hour window passes 85%; above 90% one or two Sonnet agents; above 99% on any window pause until the owner resumes; usage read before every launch. | Owner rules 2026-10-17/18. |

### Gardener core

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D5 | **Task state without an enum change.** `jobs` gains `scope_key`, `subject_key`, `outcome` (`done`, `no_change`, `skipped`), `blocked_class`, `blocked_reason`, `blocked_at`, `quarantined_at`, `input_fingerprint`. The Gardener state is derived: queued (unblocked), blocked, running, done / no change / skipped (succeeded + outcome), failed (retry pending), quarantined, canceled; a pre-0060 succeeded row reads `legacy` (E3 counts it apart). The free-text `result.status` stays for its readers; T74 maps each literal to an outcome, a blocker or a failure (`deferred` and `space_changed` re-requests inherit the first creation's clock), with a static test that fails on an unmapped literal. Readers of queued and running (`topics.status` `building`, Jobs) skip blocked rows. The stale domain `JobStatusSchema` is deleted. | `ALTER TYPE ADD VALUE` cannot run in the migrator's one transaction; an enum touches claim, retry, recovery and UI (F3 D25). |
| D6 | **Scope keys and claim-time exclusion, on claimable kinds only:** `root:<rootId>` for ingestion, link, promote and MATCH; `topic:<id>` for REFRESH; `tree:<id>:structure` for place, sweep, rebalance, build and audit lints; `tree:<id>:gate` for `topic-gate` (its apply relies on the engine's tree lock and generation check); `tree:<id>:names` for naming, Areas and label vectors; the singletons `catalog-header`, `relation-composite`, `retention`; **null for inline ingestion stage rows** (they run beside their scoped parent) and cache-only work; a static test fails on a job type without a kind row. A partial unique index on `scope_key` where `status = 'running'` makes two running tasks of one scope impossible (no plain `scope_key` index: source deletion filters on the payload); `claimNext` skips scopes with a running row and retries without that scope on `23505`. Link and promote payloads gain `sourceItemId`; a dedupe merge raises the queued job's priority. Light work waits only for a running task of its own scope (`rules/architecture.md`, T74). | Plan 4.3 per-source exclusion; an advisory-lock filter inside `SKIP LOCKED LIMIT 1` is planner-dependent; a stage row with its parent's scope would hit `23505` on every import. |
| D7 | **Blockers set work aside without burning attempts.** Classes in precedence order paused > no_model > cap > download > waiting > offline (reasons below). Global gates (pause, autonomy, only idle, only AC, an exhausted budget class, a missing route) act in the claim SQL: gated kinds leave `allowedTypes`, so their rows are never claimed (attempts and `dedupe_key` untouched) and the blocker service stamps class and reason for status. Per-task blocks found after claim (a refused reservation, a download of that model, a long provider wait) return the row to `queued` with `attempts − 1`, its `dedupe_key` restored (merged into a queued duplicate on conflict), class and reason stamped, and `run_after` at the clear time when known. Clearing events (resume, model validated, day or month rollover, download done, reset time, network back) clear exactly the rows of their reason; at startup every blocked row is re-gated before workers start. A running task that meets its blocker at admission ends blocked, not failed. | Plan 4.3 "no policy-wide latch"; `claimNext` adds an attempt and nulls the dedupe key today. |
| D8 | **Failure and quarantine.** Transient errors back off as today; a bare `AbortError` with a live job signal is transient (`job-failure.ts`). `gardener_outcomes(kind, subject_key)` (subject = the dedupe key's subject `note:`, `topic:`, `relation:`, `root:`, `tree:`; apart from the scope) counts consecutive failed jobs per (kind, subject, fingerprint); the second failed job (six attempts) quarantines: no automatic re-enqueue until the fingerprint changes or the user retries; an Inbox item with the error class, Retry and Dismiss. Light jobs get a manual retry. | A deterministic failure repeats on every trigger today; keyed by scope, unrelated inputs would add up. |
| D9 | **Fingerprints and the outcome cache.** Each task computes a content-only input fingerprint and ends `skipped` when it equals the last successful one for its (kind, subject). Model, prompt and settings are provenance: they never enqueue work; a model or prompt change offers an optional backlog. Reuse guards keep their keys (typing, decisions, explanations, ingestion stage prompt fingerprints, the source judge's identity): T88's new judge prompt makes a re-imported root's pairs judged once again and enqueues nothing. Overviews go stale on members only; a language or prompt change shows an "Update" offer. | Plan 4.3 freshness by content; re-keying the typing cache would re-ask every pair once. |
| D10 | **Change-sets: one view over three stores:** `topic_change_sets`, `relation_match_runs` (+ title key and params, risk, review status, `undone_at`) and new `topic_overview_versions`, unioned by the SQL view `change_sets`, which excludes human relation runs (`review`, `veto`); each store keeps its exact undo (`undoChangeSet`, `revertRun`, version restore) behind one IPC (`changes.list/undo/review/diff`). Embeddings, composites, catalog headers and the Obsidian projection are derived, not change-sets. A daily retention job prunes applied or undone change-sets older than 90 days *(cal.)* with their events, never pending reviews; an undo pair goes only when both are past the window; pruning runs inside the single writers. Succeeded and canceled `jobs` rows go after 30 days *(cal.)* (failed and quarantined kept until resolved; `local-model-download` never). Undo lasts the retention window (T100 edits `RULES.md` and `rules/knowledge.md`). | Plan 4.3 "retained ~90 days"; one physical envelope table would duplicate writes in two engines. |
| D11 | **Risk levels** (`changeSetRisk` extended in place): high = always reviewed (human, pinned or protected content; Area level; merges over 30 items *(cal.)*; rebuilds moving over 20% *(cal.)*; a Divergence that would rewrite prose; a tree-shape rebuild); medium = moved share ≥5% *(cal.)*, an overview patch with a Divergence, a rename of a topic opened in the last 7 days; low = the rest. | Plan 4.3's always-reviewed set; risk comes only from moved share today. |
| D12 | **Autonomy** (matrix below). Off: no generative or remote background work; PLACE, local deciding (suggestions), hard-invariant repairs and deterministic lints run; names stay provisional; typing waits (untyped fallback). Suggest: what Auto would apply becomes `pending_review`, except PLACE, deciding and hard repairs. Auto (default): applied with undo; D11's always-reviewed set stays reviewed. Local deciders only suggest in every mode (decision 29); the Decisions decider applies only in its band when opted in (decisions 30, 31c). | Plan 4.3; decision 2. |
| D13 | **Controls store:** one Zod-defaulted setting `knowledge.controls.v1` {autonomy, monthlyCapUsd, paused, treeShape, onlyIdle, onlyOnAc}, cached in main behind a generation counter and published as `gardener.status` on change. A tree-shape change creates a rebuild proposal through `topicTreeConfigForPreset` (always reviewed; the presets had no product caller). | Main reads settings per call today; a shape change moves many items. |
| D14 | **RemoteBudget.** Every background remote **attempt** reserves before it starts (a `beforeAttempt` hook in the retry loop; a refused retry ends as a budget blocker). (a) Money meter on priced lanes: estimate = `estimateAiPlanningTokens` (input + instruction bytes + `maxOutputTokens`, an over-count) × a versioned price table, monthly window; an unknown model is priced at 1.5× the table's highest price *(cal.)*, never zero; at 80% remote background pauses with an Activity "needs you" item to continue; at 100% background goes local-only (Hybrid without a local writer: generative background waits, placement and deciding continue). (b) Call meter on subscription lanes (Codex OAuth, price entry `subscription`): a daily background call cap, 800 *(cal.)*, in typed config, with a DEV runtime override for the soak only. One in-process admission mutex covers reservation and the in-memory ledger; a reservation is released only after its audit row commits; NULL usage keeps the estimate as spend, billed failed attempts count, and priced P2/P3 rows written before 0061 (null class) count once. P0 is never refused; user-started work (`budget_class = user`) is counted, never refused. The relation (500), topic (270, remote calls only) and header (50 roots) daily caps stay as sub-caps; the Decisions decider keeps its daily US$ cap and counts in the ledger. An attempt is admitted only if spent + reserved + its estimate ≤ cap, so no cap is passed by more than one attempt's estimation error. | Plan 4.3 money cap; up to 3 billed attempts per call, and the audit row is written after the lane is released. |
| D15 | **Duty cycle, only idle, only on AC** from Electron `powerMonitor` in a main `PowerSignals` service: local calls with `budget_class = background` keep a 50% duty cycle while the user is active (idle < 60 s), 100% when idle *(cal.)*; "only idle" holds Gardener tasks until 5 min idle *(cal.)*; "only on AC" holds them on battery. All three key on the budget class, never on priority (P2 also carries user imports). A DEV override (soak knob only) injects activity and battery windows. | Plan 4.3; no `powerMonitor` use exists. |

**Blocker reasons** (each an i18n key `gardener.status.<class>.<reason>` with parameters, never variable key parts, and
one Activity action):

| Class | Reasons |
| --- | --- |
| paused | `user_pause`, `autonomy_off`, `only_idle_user_active`, `only_ac_on_battery` |
| no_model | `no_route` {routeClass}, `model_missing`, `no_decider`, `signin_required`, `space_changed` |
| cap | `money_80`, `money_100`, `subscription_daily`, `provider_quota`, `feature_daily` |
| download | `model_downloading`, `model_verifying`, `model_loading` |
| waiting | `queue`, `same_scope`, `provider_rate_limit`, `provider_unavailable`, `local_memory`, `waiting_for_embeddings`, `retry_backoff` |
| offline | `network_unreachable` |

**Autonomy matrix (D12):**

| Work | Off | Suggest | Auto (default) |
| --- | --- | --- | --- |
| PLACE, gate, hard-invariant repairs, deterministic lints; local deciding (suggestions) | runs | runs | runs |
| Soft REBALANCE operations | provisional names, ops proposed | proposed | applied with undo |
| Naming, Areas | provisional TF-IDF names | proposed | applied (Area level reviewed) |
| REFRESH patches; explanation backfill | none | proposed; runs (vetoes to the Inbox) | applied with undo; runs |
| MATCH remote typing and discovery | waits (untyped) | runs (suggestions) | runs (suggestions) |
| D11's always-reviewed set | reviewed | reviewed | reviewed |

### Gardener tasks

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D16 | **MATCH**: a `relation-match:<noteId>` light job (relations worker, scope `root:`) after a human edit is re-embedded or a note is accepted (debounced 60 s, dedupe per note); it skips when the note's rendered-input hash (new `note_match_state.input_hash`, 0060) and space key are unchanged, else decides the note (local ranker) and enqueues its root's link job (types, promotes, discovers; deduped). Ingestion-time matching dedupes by `note_match_state`. Results stay suggestions (decision 29) with no automatic direction (31b), as a `relation_match_runs` change-set. A decider or model change posts a `backlog` finding; accepting enqueues the affected notes at P3; the owner's DEV library is not re-matched (Q8; dropped 2026-11-11: the F7 trial uses a new profile that matches as it imports). | Plan 4.3; F3 did not build it. |
| D17 | **REFRESH**: a `topic-overview` job (model worker, P3 with aging, scope `topic:`) only for placed topics (non-root, ≥3 placed notes *(cal.)*) that have an overview or were opened in the last 30 days *(cal.)*; priority = dirtiness (new member evidence share) × views (decayed `open_count`) × recency. **Additive patch** (`topic.overview.patch`, strict schema): stored paragraphs as citations E1..En, only uncited evidence En+1.. within the 8,000-token budget; it returns ≤12 − existing new paragraphs and optional Divergences; code appends, so old text is byte-identical; numbering continues; zero new paragraphs → `no_change`. A P0 open of a stale overview joins a running write or runs the same patch at P0 (a first overview is a full write); the queued REFRESH then skips. Every write (P0 or P3) stores the previous version in `topic_overview_versions` (undo); a Suggest proposal records its base `version` and is re-proposed if a write moved it. The support check scores only new sentences, after the save, **at the job's priority** (no REFRESH run records a P0 row). A Divergence never rewrites prose: stored side by side, Inbox, high risk; a full topic (12 paragraphs) gets a rewrite proposal, never an automatic rewrite. | Plan 4.3; the write and support check hard-code P0 today; `rules/knowledge.md` changes with T84. |
| D18 | **Explanation backfill**: shown relations of notes opened in the last 7 days *(cal.)* without a cached explanation, at P3, ≤20 a day *(cal.)*, through the RemoteBudget; a `NOT_RELATED` withdraws the relation as on open and adds an Inbox item. | Plan 4.2 step 5 waited for F4 (F3 D22). |
| D19 | **AUDIT extensions** (compute worker, deterministic): (1) duplicate notes, on write and incrementally (cosine ≥0.97 *(cal.)* among the 3 nearest, or equal normalized titles) → `gardener_findings`; (2) broken `memora://` links and redirect chains (compressed through the engine as a change-set); (3) stale embeddings (content hash or space mismatch) → re-embed job; (4) rolling re-placement of 1% of placed notes a day *(cal.)* → re-parent candidates for REBALANCE's rule; (5) theme-drift renames (decision 20): label vector against the topic centroid below 0.55 *(cal.)* → a naming request, inside `runOnTree` (centroids live only in the tree cache); human names never change. Every tree write goes through the engine. | Plan 4.3, 4.4; decision 20. |

### Carried from F3

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D20 | **Entity identity grouped per source.** Extraction checkpoints every raw batch first; identity then resolves the source's rows in groups sized by locality in typed config: **24 rows and 24,000 characters per call on remote writers, 12 and 12,000 on local ones** (Q4's reading below: the stored values size local groups, never above 12 / 12,000); keys namespaced `b<batch>:<key>` while the fingerprint keeps the original key and the identity templates stay byte-identical (stored `entity_identity_keys` stay valid, version unchanged); relation-type resolution grouped the same way; a failed identity group no longer discards its batch's extraction; a retried stage resumes at the grouping phase; `MEMORA_GOLDEN_PIN=extraction` stays per batch; rows ordered by batch, then entity position. C1 records the effective group sizes and which cap bound. | F3 closed X7 at ≤45 calls per chapter (each identity call covers one 3,500-character batch); grouping projects about 38, needing identity 26 → ≤15 calls on X7-REF; the local writer's identity repairs argue against bigger local groups before C4. |
| D21 | **Two neighbours behind one judge call per root**: the new root against its ≤2 nearest roots plus its reverse partners in one `sources.decide` prompt (roots aliased in content order); items split per pair to `commitDecision`; the pair key excludes the batch composition; a malformed item re-asks only the missing pairs once; the daily relation cap reserves one call per root. Adoption (pre-registered): the LIB2 microbenchmark accepts ≥12 of 27 panel-positive pairs with ≤5 panel-negatives, then S1 and X3 (C2) all pass → `discovery.neighbours = 2`; any miss → one neighbour, recorded. Judged source relations keep the judge's direction. | On LIB2 one neighbour accepts 6 of the 27 panel-positive pairs, two accept 13, but per-pair N2 cost 2.96 calls and 5.09 s per source (bars 2 and 5.0); the 1.8 s fixed latency per call dominates. |
| D22 | **Ask retrieval and cancel.** Stored generated `chunks.search_tsv` and `atomic_notes.ask_tsv` as `to_tsvector('simple', f_unaccent(...))`, a btree on `atomic_notes(evidence_chunk_id)`, entity and title signals in per-statement CTEs; the statement ranks identically (the `unaccent()` → `f_unaccent` substitution is a tested claim: ranks equal to 1e-9). The GIN only with the prefilter (Readings). Cancel: each Ask statement carries `/* ask:<requestId> */`; on abort a control client runs `pg_cancel_backend` on the matching active backend; `budgetedQueries` checks `signal.aborted` before mapping SQLSTATE 57014, so a cancel stays `canceled` and a timeout stays `StatementBudgetError`. A long `Retry-After` follows Q2. | The signals rank every chunk in scope at about 0.07 ms per chunk (about 2 s near 25-30k chunks); indexes serve their queries (`rules/data.md`); an Ask reserves no client, so the in-flight statement's backend is the target. |
| D23 | **F3 follow-ups before the soak:** every catalog caller (typing, naming, identity, graph, notes, overview) states its output contract (Zod contract and name) in the log context, typing moving it out of `limits`; the service derives `strict` via `toStrictJsonSchema` for remote adapters (typing and overview qualify; identity's tuple never reaches Codex) and `grammar` via D24's emitter for runtimes advertising `schema`; the MLX host sends `{command:"shutdown"}` with a 2 s grace before signals and logs each dispose step's time; GGUF dispose is bounded. | No product caller sent a schema (`schema_mode` none); T64r follow-ups. |
| D24 | **JSON-constrained decoding in the MLX helper (31a).** (1) A grammar emitter in `structured-output.ts` (Zod → JSON Schema with `prefixItems`, `pattern`, lengths, optional members not required), sent with `strict: false` only to runtimes advertising `schema`; every catalog contract emits (test). (2) A pure-Swift library `MemoraGrammar` (no MLX import): subset compiler (objects, required, enum/const, strings with length and pattern, number ranges, booleans, null unions, arrays with `items`, `prefixItems`, min/max items) into a byte automaton with UTF-8 states, a token trie and bitset masks in a bounded per-call cache; tested by `swift test` on a synthetic vocabulary. (3) A thin `JSONSchemaMask: LogitProcessor` in the helper target, composed with the penalty processor; EOS only after the root closes; a closing reserve against `maxTokens`. `Package.swift` changes targets only. Byte-level BPE tokenizers only (the Qwen writers); another tokenizer, or thinking on, sends no schema (`none`). Protocol: optional `schema` on `generate`, capability `schema` in `health`, result `schemaMode: "grammar"`; without a schema the output is byte-identical. A new helper hash re-validates ranker parity on every profile (F3 D13). | Decision 31a; the pinned stack has the hook and no grammar; Qwen3.5's cache is not trimmable, so only mask-before-sample works. |
| D25 | **Benchmark and runtime spike, record only (decision 26):** golden-small-f2's generative prompts replayed on M4B, M9B4, Qwen3.6-35B-A3B-4bit and Gemma 4 26B-A4B 4-bit; the spike (Q6) builds mlx-swift-lm 3.32.3 and node-llama-cpp 3.22.2 in a throwaway worktree and measures M9B4 and the two downloads with and without guided decoding. Results in `docs/spikes/local-writer-benchmark.md`; no catalog entry, preset, default or merge; then the test models and transients are deleted. | Decisions 25, 26; the slots are idle before the soak. |

### Surfaces

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D26 | **Event bus**: a typed in-process `AppEventBus` (publish after commit, coalesced per type and key in 250 ms windows), one preload channel `appEvents` with a Zod discriminated union (`job.progress` counts per lane and state with ≤50 changed ids, `inbox.changed`, `gardener.status`, `model.download`); `topicsChanged` and `relationsChanged` are bridged and keep their channels until F5. The `JobsView` 5 s, `RelationLabelsCard` 2 s and `LocalModelsView` 1 s polls go (ratchet 9 → 6). | Plan 4.5; onboarding shows downloads and must not poll. |
| D27 | **Status sentence**: `GardenerStatusService` composes jobs, blockers, lane snapshots, downloads and the budget into {class, reason, params, coverage, eta, action}; a pure `statusSentence()` renders `gardener.status.<class>.<reason>` with every variable part as a parameter; an exhaustive test covers every (class, reason) in 5 locales. Coverage = placed, matched and fresh-overview shares; ETA = per-kind p50 of the last 50 tasks × queue ahead ÷ workers, or the blocker's clear time; never call counts. | Plan 4.3 "Status". |
| D28 | **Activity**: a header pill and a non-modal drawer (now, waiting with reasons, needs you, done with Undo, budget: month spend vs cap; Codex "subscription, not metered in money" with the share of today's background allowance). The blocking `LocalEmbeddingLoadDialog` becomes a `download` blocker. | Plan 5; never block the reading surface. |
| D29 | **Inbox**: a read model over the stores (`backlog` and `budget` are `gardener_findings` kinds so dismissals persist): `review` (pending change-sets of the three stores), `quarantined`, `contradiction` (Divergences, suggested `contradicts`), `withdrawn` (NOT_RELATED vetoes), `duplicate`, `obsidian_conflict`, `budget`, `backlog`; ≤50 per page, ordered by risk then age; verbs through the existing writers; each verdict persists in its store (the label F7 reads; before F7 the only labels are synthetic or the panel's, written through the same writers on scratch profiles; plan decision 34). Keys `j`/`k`, `Enter`, `a`, `x`, `r`, `u`, `?`; single keys never fire in inputs or dialogs. | Plan 4.3, 5. |
| D30 | **Icicle diff**: a component on `buildIcicle` drawing a change-set's affected subtree before and after (≤200 nodes *(cal.)* from a bounded diff read, deeper levels summarized), with the table alternative and keyboard focus; F5's Map › Shape reuses it. | Plan 5 ("never raw UUIDs"); `ChangeCompare` is textual and capped at 50/50. |
| D31 | **Onboarding**: three steps in a full-window first-run view while the library is empty and `onboarding.v1` is unset: (1) interface and content languages; (2) AI mode with the hardware tier card (Local only on macOS arm64; Hybrid signs in to the writer first, then `applyPreset` and the class tests one by one; model progress from `model.download`; a failure never blocks: "relations wait for the ranker"); (3) the first source with the default plan and its estimate (T76); finishing opens the source. Pure controllers over existing IPC plus two reads. | Plan 5 "First run"; no router or Home before F5. |
| D32 | **Hardware probe and tier table**: platform, arch and Rosetta, CPU, RAM, Apple GPU cores and working-set limit (once, cached), free disk; Windows via PowerShell CIM behind fixture-only tests; profile in `userData/hardware/profile-v1.json` (allowlisted fields). A pure tier table recommends a preset and **only today's models** (decision 26), each row with a price and an informative monthly estimate; benchmark results are not shown. | Decision 25 under decision 26. |
| D33 | **Settings inventory and cut.** `docs/settings-inventory.md` lists every setting with reader, default and fate (keep, merge, move to Advanced, drop), the F3/F4 additions (workload classes and presets, Knowledge, automation) placed (T68); it feeds T98 and F5's Settings v2. E7's counting rule: a persisted value with its own control on a Settings screen outside an Advanced disclosure that changes what the app does by itself in the background; AI setup (preset, five classes, judge, Decisions opt-in) and integrations are setup, not automation. Cut: Settings › Knowledge holds the six controls; **the 17 matching controls and the two matching-preset lists → Advanced › Matching** (owner, Q4) at today's recommended values; summary minimum words, graph limits, keep-embedders-loaded and decider mode → Advanced; online lookup 2 → 1; Obsidian enabled + paused → one tri-state; `wikiTreeWidth` and every setting T68 marks dead dropped, with a static test that no stored key lacks a reader. A `settingsRegistry` feeds the static E7 test. | Decision 24; plan 4.3 "saving settings never invalidates coverage" (section "Advanced › Matching"). |

### Data, configuration, soak

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D34 | **Five F4 migrations (six from a 0058 head), one gate M.** In order, each taking the next free number when generated, one owner at a time; a late card never lets a later one take its number: **0060 jobs state (T74), 0061 budget (T76), 0062 change-sets (T77), 0063 legacy drop (T78), 0064 Ask text (T79)**; 0059 applies to any profile still at 0058. Gate M passes before any real or measurement profile starts with them (Gates). Fallbacks if a profile misses gate M's time bar: an index is built after start by a job running `CREATE INDEX CONCURRENTLY IF NOT EXISTS` with the definition `schema.ts` declares (the baseline keeps it, its verify script checks it); a column rewrite becomes a plain column filled by a trigger and a batched post-start backfill, the statement reading `coalesce(stored, computed)`. | F3 D44; migrations run inside a 30 s startup bound and the renderer gives up at 60 s. |
| D35 | **Legacy drop**: the 30 tables of `legacyWipeTables`, `legacy_insert_fence()`, `relation_decisions.accepted` and `.relation_type`, the orphan `atomic_note_evolution.run_id`; the guards in `jobRepository`, `source-deletion-service` and `backup-verifier` (its key list counts `wiki_pages`); the wipe machinery and detector; fixtures and verify scripts that insert legacy rows. A profile restored from a pre-wipe backup loses its legacy rows (F2 D37). | Plan F4 box; every backup verification would fail after the drop otherwise. |
| D36 | **Numbers in typed config** (`gardener-config.ts`, `price-table.ts`, `relations-config.ts`, `runtime-config.ts`), each with Zod and tests; rules hold only invariants and every rule line added is paid for in the same file (800/800). | `RULES.md` section 1. |
| D37 | **The 7-day soak** (section "The 7-day soak"): Hybrid on a clone of ENV-G, real Codex for every writer class and the judge, Decisions off; reduced intensity plus twice-daily near-zero-Codex contention bursts; zero-token fault injection in front of the real Codex adapter; control and blocker windows with ground truth; a product mid-run cap and a harness token cap, both by reservation; one money window on a priced loopback fake; expected spend and cap re-frozen in `plan.json` from gate S. | Owner 2026-10-19; plan F4 exit. |
| D38 | **Soak failure policy.** A stop check writes STOP; the orchestrator launches nothing new, lets running cards reach a safe point unmerged, diagnoses (Opus) with the load ledger to tell agent contention from a product defect, lands the fix on `f4-soak` (cherry-picked to `refactoring`), retags (helper 44d081e0 kept), re-runs gate S and restarts from hour 0 on a fresh clone with the same plan; spend so far is reported; a restart is paid only from Q13's allowance, otherwise the owner decides. A host interruption (sleep, power, OS update) restarts without counting as a product failure; a product crash is a failure. No resume code. | Decision 23; resume would be new risk in the measured code. |
| D38a | **Complement after a harness STOP (owner 2026-10-30).** When a 7-day run stops on a stop check that a D38 diagnosis (two diagnoses and two challengers, none refuted) attributes to a harness predicate and not to the product, and the soak-subject diff since gate S is empty (D1), the owner may approve a complement instead of a restart from hour 0. The hours already run stay valid. The predicate is fixed under `scripts/soak/**` with its test; gate S is not repeated, because the measured code is unchanged. The rest of the same plan runs as profile `soak7-tail` on a fresh APFS clone of the stopped run's profile (`env-soak7-tail`, the data at the stop), from the stopped run's last executed plan minute T0. Tail minute = plan minute − T0 + warm-up. Every cadence offset and window after T0 is shifted by that amount, nothing at or before T0 runs again, and a window open at the stop is not resumed. A new seed keeps the corpus order and the seeded picks from repeating; the local faults keep their period, phase-shifted. The tail's Codex cap is the registered rule (1.1 × band × the tail's projection at gate S's unit costs) and never above the registered cap less the stopped run's harness spend. The final report joins the segments (`scripts/soak/report.ts <r1> --join <tail> [--join <tail2>]`; each segment counts plan time from its T0 to the next segment's T0, a join that leaves a plan gap or keeps a segment with no plan action is refused, and windows after the covered end read as not exercised in E4 (c) and E5) and covers ≥168 h of plan time. Its per-check rules: per segment for swap, jobs and helper restarts; E1 per plan day; E3 per segment window; E2, E4 and E5 over the union; tokens summed against the registered cap. Applied once, to soak7-r1-20261026T0254 (STOP at 95.07 h on the swap and E4(b) harness predicates): r1 0–95.08 h, T0 = plan minute 5705, plus soak7-tail 73.5 h (w102–w146 and pause-5..7). The KG provenance FK failure seen 10-29 (job 1499439c) is not fixed in the soak code; it is fixed at the close with its test under D1 (KGPROV `bfa8f664`, 2026-11-11). Applied a second time (owner 11-10) when soak7-tail-20261109T1621 ended at 10.22 h by an operator quit from the menu bar (clean shutdown, 0 FAIL): soak7-tail2 from the tail's last action at plan minute 6280 (tail2 minute = plan minute − 6250), stopped by the owner at 21.3 h on 11-11 02:00 GMT; the three-segment join covers 125.47 h of 168 h and reads REVIEW; the owner accepted that coverage on 2026-11-11 (Owner answers), E1 read with D38b. This is not resume code: only the harness plan and report change. | The run's 95 h were sound; a 7-day restart would repeat them for a predicate defect. |
| D38b | **The dedicated E1 contention run (owner decision 2026-11-11; registered before its pilot and run).** **Reading:** the soak's three segments (125.47 h of 168 h) recorded 0 E1 events with exposure 3, 4, 0, 1, 1 lane-minutes a day (scoped 2, 3, 0, 0, 0) against the floor of 120, so the registered 168 h bar is not met by the soak. At gate X E1 reads "0 events in the soak's 125.47 h, plus one dedicated 24 h day at or above the exposure floor with 0 events": the reading registered for the owner's choice of 2026-11-11 to run one dedicated day (orchestrator; the owner's words choose the run, not this reading as E1's outcome), and the owner reads it at gate X; nothing presents E1 as the original bar passed. **Build and base:** F4's final product code (`refactoring` at `6af2a6dd`: the soak's code plus KGPROV, ROUTEDVERIFY and PLANFREEZE, under D1) plus the E1 harness (`10e761eb`, `b11c6fac`: `scripts/soak` and `services/dev` only), tagged `f4-e1-start` in a pinned worktree with no F5 merge (`docs/f5-decisions.md` D3), helper `20153469` with metallib `b17a6b40` (T99's release, as r1 and the tails); the combined reading therefore spans two builds. Profile `soak7-e1` on a fresh APFS clone of `env-soak7-tail2`'s end state (`env-soak7-e1`), Hybrid routes, Decisions off, both slots held; the launcher's probe refuses fewer than 250 current notes. **Mechanism:** autonomy Off is written into the clone's stored Knowledge controls by the launcher before the app first opens it (scratch PostgreSQL, value read back and recorded), so nothing is claimed under Auto; the driver refuses a start that does not read Off and never lifts it, and pins the power reading idle (the soak's power port). After a 30 min warm-up an edit wave every c minutes (provisional 14.382, frozen by the pilot) edits every current note once through `KnowledgeService.reviewNote` with an `[e1 r<wave>]` marker at the head of the body, so each note's rendered input changes, the note is re-embedded, MATCH decides it again on the validated local ranker (relations pool, scope `root:<rootId>`) and its root's link job runs again (its typing and discovery refused at admission under Off, or stopped by the D26 daily cap with no call). Waves alternate root-ordered and interleaved; one 30 min ranker-invalid window; four MLX helper kills 2.0 min into waves (in their ranker phase); GGUF aborts every 700 min; no import, Ask, explanation, topic open or burst. Codex is 0 by construction, with a harness cap of 50,000 tokens per run by reservation as a safety stop; the D12 line counts completed Codex exchanges and remote rows with tokens > 0 (expected 0; refusals listed apart by error key); reaching the cap ends the run inconclusive and is a D12 finding. **Left untested:** D15's active duty cycle (power pinned idle), the background Codex kinds (typing, discovery, REFRESH, backfill, naming writes, Areas, headers) under contention with their provider waits, and P0 or user work beside a saturated local lane; the soak's 125.47 h covered those waits without contention. **Method:** E1's predicate unchanged (`computeE1`: 15 consecutive minutes, 3 idle samples, `pg_locks`) on one-minute samples of every running job and up to 2,000 queued ones; the floor is read on scoped exposure (lane-minutes with ≥2 due tasks of distinct non-null scope keys), stricter than the registered reading, which is reported beside it with the exposure left without link rows. **Day:** [warm-up end, +24 h) (plan minutes 30-1470; the start-origin reading printed beside); it counts only when it holds ≥1,426 of its 1,440 samples and the run ended at or after its end; events count over the whole run; a truncated sample adds no exposure and still feeds the events. **Stop lines:** the tracked watchdog's (calls past deadline, jobs, swap, P0 wait, breaker, helper restarts, remote deadlines, E1 blocked, tokens), `remote-deadlines` reading n/a under Off with 0 Codex exchanges (REVIEW with any, never FAIL); free disk under 5 GB; hard stop at 25.5 h. **Pass:** the run reaches its duration with 0 blocked and 0 lock events, scoped exposure ≥120 lane-minutes in the full day and no STOP. **Fail:** ≥1 event that a D38 diagnosis (two diagnoses, two challengers, none refuted) does not attribute to a harness predicate: the product fix lands with its test, then one rerun on a fresh clone, a second needs the owner; an event attributed to the harness fixes the predicate under `scripts/soak/**` with its test and reads the same samples again. **Inconclusive** ("not exercised"): exposure under 120, the day not full, more than 1% of its samples truncated, or the run ended early (a host interruption restarts once from hour 0 on a fresh clone; `token_cap`; a STOP on another X6 line fails as its own finding). **Pilot:** `soak7-e1-pilot`, at most 2.5 h on its own clone under the same conditions, never a result, never beside other local inference: 8 waves, a 15 min window over wave 3, kills in waves 1 and 5, the abort in wave 6, unaffected waves U = 0, 2, 4, 7. **Calibration rule (fixed before the pilot):** U keeps only waves whose samples all read the power pinned idle (else the line stops); U_post = the waves of U after the D26 counter read capped; E_cal = the mean scoped exposure over U_post when it holds ≥2 waves, else the minimum over U; E_min = the minimum over U; B = the largest busy time over the 8 waves in whole minutes, rounded up; grid c = n + 0.382 for n = 23 down to the smallest n with c ≥ max(10, B + 4); W(c) = #{k ≥ 0 : 31.4 + k c ≤ 1470 − B}; P(c) = (W(c) − 1) × E_cal; Q(c) = (W(c) − 1) × E_min; c\* = the largest grid c with P ≥ 240 and Q ≥ 168, else the smallest grid c with P ≥ 180 and Q ≥ 132, else no main run. The window starts at 31.4 + k_w c + B + 1 (k_w the largest k keeping it ≤ 740); the kills at 31.4 + k_T c + 2.0 (k_T = ceil((T − 31.4) / c) for T = 360, 600, 960, 1320, moved to the next wave when that wave is in the window or an abort's). **Invariant rule (orchestrator, 2026-11-11, a gap the harness review found):** the window formula does not keep its own invariant ("the ranker-invalid window covers 1-2 waves and settles before the next wave") at some grid cadences (e.g. 18.382). The rule applies only when the calibration rule gives a c\*; with no c\* there is no main run. The frozen cadence is the largest grid cadence not above c\* at which the invariant holds with P ≥240 and Q ≥168; if none does, the fastest grid cadence at which it holds with P ≥180 and Q ≥132; else no main run, and the best achievable figure is reported. The pilot changes only the cadence and the figures these formulas derive from it. No main run either on a pilot event, a D12 line > 0, a FAIL on `--status`, a truncated sample, a wave draining past the next one, ranker-decided MATCH under 90% of edited notes, conflicts over 5%, a set-aside other than `paused.autonomy_off` older than 45 min, projected DB growth over 15 GB a day, projected link payload over 8 MB, pageouts over 50 MB or helper restarts ≠ kills. **Runs:** one main run, no second (D3): a result near the floor stands as it is. | The soak's plan could not reach the floor by design; the only local, scoped work long enough to queue is a MATCH that decides on the ranker, and MATCH decides again only when a note's rendered input changes. |

**Migrations and verify scripts** (`rules/data.md` process: edit `schema.ts`, `db:generate`, hand SQL where Drizzle
cannot, `db:seed:sync`, `db:seed:verify`, apply and verify on a real PostgreSQL, journal `when` strictly increasing):

| No. | Card | Content | Verify |
| --- | --- | --- | --- |
| 0060 | T74 | `jobs` task columns with CHECKs, `jobs_running_scope_uidx`, `(type, status)`; `gardener_outcomes`; `note_match_state.input_hash` (null = match again); backfill of queued and running rows' scope and subject (never inline stage rows) and of `sourceItemId` into queued link and promote payloads | `db:gardener:verify` |
| 0061 | T76 | `ai_task_runs.budget_class` (null on old rows = unknown), `job_id` (no FK), partial index for the monthly ledger | `db:budget:verify` |
| 0062 | T77 | `relation_match_runs` titles, risk, review status, `undone_at`; `topic_overview_versions`; `topic_overviews.divergences`, `.version`; `gardener_findings` (incl. `duplicate`, `broken_link`, `backlog`, `budget`); view `change_sets` | `db:changes:verify` |
| 0063 | T78 | the legacy drop (D35) | `db:legacy-drop:verify` |
| 0064 | T79 | `chunks.search_tsv`, `atomic_notes.ask_tsv`, `atomic_notes(evidence_chunk_id)`; a GIN only with the prefilter; `maintenance_work_mem` set locally | `db:ask-text:verify` (ranks equal to 1e-9) |

Settings without SQL: `knowledge.controls.v1`, `onboarding.v1`, the Codex daily background counter; `app.preferences`
loses `wikiTreeWidth` and the dead fields from its update schema (the read schema strips unknown keys).

## Readings and corrections of the plan

- **4.3 states (D5):** queued, running, done, no change, failed, quarantined, blocked and skipped are derived from
  `jobs` columns without an enum change; blocked sets a task aside without burning an attempt.
- **4.4's P0 spill → F5:** a P0 call never spills to a remote lane in F4 either (F3 D33); it needs alternate routes
  and a privacy gate, and no F4 exit needs it.
- **C4's Local 24 h re-run is decision 31a's soak.** The F4 box says the soak's repair bar counts the local writer
  again; the 7-day soak is Hybrid and never calls the local writer, so the Local re-run on SOAK24B (T102, set-aside
  off) is that soak, and the 7-day soak's repair line covers the remote writer.
- **The Ask box's "GIN index" (D22):** the statement has no `@@`, so a GIN alone would serve no query; it is built only
  with a prefilter, taken only if C3 fails, with the scope counted separately so `total` and `coverage.limited` hold.
- **E6's clock** starts at app launch on an empty `userData` (app start and migrations included) and adds the live
  clean-install record's download time on the critical path (D); the plan's "+ model" is that term.
- **E7's "from 37+"** reads 35 controls by the strict rule, 17 of them matching (T68 verifies); "Settings › Knowledge
  with the three controls and tree shape" is its six controls (autonomy, monthly cap, pause, tree shape, only idle, only
  on AC). "~17 IPC pollers" (4.5) are 9 renderer `setInterval`s, 8 polling: F4 removes 3, F5 the rest.
- **Codex and the cap:** plan 4.3 keeps Codex outside the money cap; the price table's `subscription` entry and the
  daily background call cap (Q3) are the cap "respected within one call" for Codex (E4(b)); the money cap is exercised
  on a priced loopback fake; `rules/security-privacy.md` loses its *(target F4)* tag (T76).
- **Undo "retained ~90 days"** is D10's retention window; `RULES.md` drops "(target F2-F4)" (T100).
- **Gate M covers 0059:** it was committed after F3's gate M record, so a profile still at 0058 applies six migrations,
  0059's backfill included.
- **"Start by week 17":** the plan's weeks are nominal (program start 10-14); the soak starts 10-28, at the latest 11-02.
- **"Injected writer rejections, timeouts and a mid-run cap":** faults in front of the real Codex adapter at zero tokens
  (the stall excepted), bodies built as synthetic shapes and labelled so; the mid-run cap is the product's Codex daily
  background cap lowered at run time (DEV override).

## Advanced › Matching (Q4)

The 17 matching controls and the two matching-preset lists move, at today's recommended values, into a "Matching
settings" group inside Settings' Advanced disclosure (T98); E7's rule is unchanged (Advanced is outside the count).
T68 verifies the 17, the pair-key fields and each control's reader. Plan 4.3 ("saving settings never invalidates
coverage") holds this way:

- **A changed value applies to new decisions only.** It is read by the next decision that uses it (an import's stages,
  a MATCH task, a link job); saving enqueues nothing and rewrites no stored decision, relation, typing entry, identity
  key or `note_match_state` row (settings are provenance, D9). Coverage (D27's matched share) counts every stored
  decision whatever values it was made under; a key made under other values never marks a note or pair unmatched.
- **Re-matching is an optional backlog.** A saved change posts one `backlog` finding (T98, through T83's offer) with
  the count of notes and pairs decided under other values; accepting enqueues them at P3 under autonomy and the
  budget, dismissing keeps every stored decision (the backlog of D16). The owner's DEV library is not re-matched in F4
  (Q8), nor later (Q8 dropped on 2026-11-11).
- **Pair keys as D33 tests them.** The six request-shaping source-judge values stay in the source pair key (a stored
  decision names the request it answered). At today's values the keys are byte-equal before and after the move (T98's
  equality test on a fixture); a changed value keys only pairs judged after it, and a stored pair is judged again only
  when content brings it up (a new or re-imported root) or the user accepts the backlog. T98 also tests that saving a
  changed value enqueues no job and changes no stored decision or key.
- **A value away from the frozen calibration is shown.** The calibrated set is the recommended configuration
  (`recommendedMatchingConfiguration`, preset `recommended-v2`) under which F3's bars were measured. When any
  value differs, the group shows a notice ("These values differ from the calibrated set; relations found with them were
  not measured") with a "Restore calibrated values" action, each differing control shows the calibrated value beside
  its own in text (not colour alone), and the preset selector reads "Custom". Measurement runs keep pinning the
  calibrated set and record the settings hash. F5's generic "changed from default" markers are not built in F4.
- **Group sizes (reading of Q4 with D20, T67):** identity and relation-type groups are sized by locality in typed
  config (remote 24 / 24,000 for C1); the stored `confirmationBatchSize` and `confirmationMaxCharacters` (schema
  maxima 12 rows and 24,000 characters, defaults 12 / 12,000; both read today by `entity-identity-resolution.ts` and
  `relation-type-resolution.ts`) stay in Advanced › Matching and size the **local** groups only, never above D20's
  local 12 / 12,000 (a stored 24,000 characters still gives local groups of 12,000), so they keep a reader, their
  defaults equal D20's local values, and a stored 12 still leaves remote groups at 24 (T87's test). This replaces the
  spec's "the stored setting no longer sizes groups" (T87); the owner may change this reading before T87 merges.

## Decision 32 in F4: "close" and the remote check (pre-registered)

F4 first does all it can for the local bars within decision 26: D24's mask on all five contracts, D23's routing, local
identity groups of 12 (D20), F3's item-level repair. Decision 32 applies only where a miss is the local model's; a bar
that measures our code or the product's default path has no remote substitute and fails as any bar does.

| Bar | Decision 32 | "Close" |
| --- | --- | --- |
| **C4 soak repairs** ≤2% of non-injected structured calls, every local-writer row counted (the Local 24 h re-run, SOAK24B, MLX Qwen3.5-9B 4-bit under the mask) | applies: the remote check below | rate in (2.0%, 3.0%] **and** 0 local-writer structured rows in mode `none` (the source judge's rows apart, amendment of 2026-11-11), 0 parse failures on `grammar` rows (every repair over the bar is semantic: valid JSON failing the contract's refinements, graph salvage included), every other line of the re-run passed |
| The re-run's other lines: 0 rows in mode `none` (local-writer structured rows other than the source judge's, which are reported apart and count in the repair rate; amendment of 2026-11-11); every X6 line (0 past deadline, stuck jobs, swap, P0 wait, breaker, helper restarts, remote deadlines) | does not apply: our code and runtime | none: a miss is a defect, fixed and re-run (25 h, $0 Codex; the close moves), the judge's rows too if the owner strikes the reading |
| C4 replay: all five contracts in `grammar`, compile ≤100 ms p95, decode ≥0.85× the unconstrained tok/s | does not apply: it measures our mask, which a remote writer never runs | none: C4's owner path (report the split, the line stops until answered) |
| E6 first run ≤10:00 | does not apply: the writer is already remote; the default Hybrid path has no remote embedder, the Decisions decider is opt-in and still filters with the local ranker (decision 30), and the download has no substitute | none: gate X |
| E1-E5 and the 7-day soak's X6 lines; T102's ranker parity | does not apply: Gardener and runtime lines; parity of our helper | none: D38; F3 D13 |

C1, C2, C3, E7 and T72's probe carry no local model (a remote writer or judge, SQL, settings). "Close" is at most
1.5× the bar: the mask removes syntax failures (without it F3's local writer failed 8-19% of structured calls), so a
residue up to 3% made only of semantic repairs is the model's limit, not our code's.

**C4's remote check (the orchestrator runs it).** The same 24 h test with the remote models: a fresh clone of
SOAK24B's base after gate M, its plan, seed, fault schedule, windows, driver and report on final code, for 25 h;
`write-fast`, `write-quality` and the generative-decide `op:` routes on the Codex profile (T89's knob; its token
checked with one call first, as for SOAK7; that the base holds one is (unverified); faults on that lane injected at
zero tokens), the Decisions API decider opted in (its frozen band and daily cap), embedder and MLX ranker local, Ask
and explanations on their F3 fakes as in soak24; `report.ts` with the set-aside off. **Import cadence** (imports,
re-imports and typing-fault sources together) **at one third of soak24's** (≈27 a day, T67 reading): at soak24's own
cadence the run would cost ≈3.0M Codex (82 imports × 37.1k), more than the F4 cap leaves; the repair bar is a rate per
structured call and the X6 lines are per call or per 24 h, so the scaled cadence keeps them, and it is recorded beside
the result. Passes when repairs ≤2% of non-injected structured calls and every X6 line holds: C4 is met for F4 under
decision 32, and `docs/kpi-f4.md` records the local rate, its gap to 2% and the Local preset's limit; fails: the owner
decides. One run, no second (D3). It needs both slots for 25 h after T102 (the close moves about one day) and T89's
knob to admit the Decisions configuration for this run only (built dormant in T89 before the tag, or after the soak
with D1's behaviour-neutral proof, since it sits under `apps/desktop/src/main/**`). Public text only (golden library
and Wikipedia); `OPENAPI_KEY` read at run time, never logged. The key's standing owner rule allows the synthetic
fixture and the public pools the owner named in F3; sending these soak texts to the Decisions API reads decision 32 as
the owner's approval, which the orchestrator confirms with the owner before the run.

**Spend:** Codex expected ≈1.0-1.2M (≈27 imports a day × 37.1k on soak24's measured call mix, up to 40.8k with
complete graphs as on X7-REF, plus F4's own background on Codex, ≈50k a day [I]), harness cap **1.3M** by reservation
(1.1 × the range's top, as the soak's cap), from the F4 cap's unspent part: the run starts only if 6.3M − spent ≥
1.4M (its cap plus W4's reserve), otherwise the owner decides; Q13's restart allowance never pays for it. Decisions
API ≤ **US$1.00** (the product's daily cap of US$0.50 on each of two days; the run starts early enough in a day that
its 25 h touch only two). Above either, the owner decides. A rate over 3.0% is not close: C4's owner path. Since
2026-11-11 Codex has no ceiling (Owner answers), so the F4-cap condition no longer gates the run; its 1.3M harness cap,
the Decisions API's US$1.00 and the owner's confirmation for sending the soak texts to that API stand.

## Owner questions (answered 2026-10-23)

| # | Question | Answer |
| --- | --- | --- |
| Q1 | Codex for F4 | Default: the full soak profile; pre-soak 1.23M planned, cap 1.5M; soak expected 3.2M (range 2.6-4.3M), cap ≤4.7M re-frozen from gate S; W4 reserve 0.1M; **F4 cap 6.3M**. Raised by the owner on 10-24 and 10-25 (amendments); **superseded by the owner (2026-11-11): no Codex ceiling**; F4 total about 6.0M at the close's start (ledger correction) |
| Q2 | Ask and a long `Retry-After` | Default yes: wait and retry once within the Ask budget when the wait is ≤30 s and leaves ≥15 s, showing "Waiting for the provider" |
| Q3 | Control defaults | Default: autonomy Auto; monthly remote cap US$5 on priced routes; Codex not metered, daily background call cap 800 *(cal.)*; pause, only idle and only on AC off; tree shape Balanced |
| Q4 | E7's rule and the cut (D33) | **Owner: the 17 matching controls and the two matching-preset lists go to Advanced › Matching** (the default was typed config); the rest of D33 as stated |
| Q5 | E6's live record downloads the two first-run models into a scratch profile (deleted after) | Default yes: `Qwen3-Embedding-0.6B-Q8_0.gguf` (639,150,592 B, `Qwen/Qwen3-Embedding-0.6B-GGUF` rev `370f27d7`) and `Qwen/Qwen3-Reranker-0.6B` rev `e61197ed` (`model.safetensors` 1,191,588,280 B, `tokenizer.json` 11,422,654 B, `tokenizer_config.json` 9,706 B, `config.json` 727 B: 1,203,021,367 B); 1,842,171,959 B in all |
| Q6 | The runtime spike downloads mlx-swift-lm 3.32.3 (SwiftPM) and node-llama-cpp 3.22.2 (npm) into a throwaway worktree | Default yes; record only, deleted after |
| Q7 | A second Mac for the soak | Default no; D2's schedule |
| Q8 | Re-match the owner's DEV library in F4 | Default no; a backlog offer the owner starts after F5. **Dropped by the owner (2026-11-11):** the F7 trial runs on a new empty profile that matches as it imports; the DEV library is not re-matched |
| Q9 | Keep the `*-m2b` clones and F3's gate M cold copies | Default keep; decided at the close. **Re-timed with plan decision 34 (2026-11-11; default: keep until F7 closes; the owner decides at F7 exit)**, with `dev-database-pre-f4` and `env-*-pre-f4`; since DEV is not upgraded, `dev-database-pre-f4` is no longer an upgrade rollback base (it stays the rollback if DEV is opened by mistake) |
| Q10 | Soak week (10-27 → 11-04) | Default yes, with a notice 24 h before the start: no other Memora profile signs in to Codex; the owner's ChatGPT/Codex use shares the plan's limits; no macOS update; the Mac on AC and otherwise idle; Memora not used on this Mac |
| Q11 | The owner's DEV profile and F4 | Default: upgraded after the close on the owner's yes, with a fresh restore-verified backup, autonomy Suggest the first week and a Codex background cap of 200 calls a day that week; nobody starts DEV on F4 code before. **Superseded by the owner (2026-11-11):** the DEV profile is not upgraded for the F7 trial (a new empty profile is used) and stays as it is; any later upgrade only on a new owner request; no agent starts it on refactoring code; the first-week safeguards (Suggest, 200 background Codex calls a day) carry to the F7 trial profile as defaults the owner may change (plan F7) |
| Q12 | The US$0.50 Decisions ledger probe | **Owner: run it** (the default was drop): T76, 20 requests on the synthetic fixture, `OPENAPI_KEY` read at run time only, never logged; a `credit_balance_exhausted` or other refusal is recorded and reported once, never retried |
| Q13 | A soak restart | Default: one restart with the same profile pre-approved, up to the soak cap again (≤4.7M more; F4 worst case ≈11M); a second needs the owner |

## Gates

| Gate | When | Passes if | If it fails |
| --- | --- | --- | --- |
| **M. Migration safety** | T82, after T74, T76-T79 merge (about 10-25) | The runbook below: heads recorded; backups restore with equal counts; every verify script passes on the DEV clone (paused, remote blocked), ENV-C and `env-soak24` clones; each profile migrates from its head (0059 where due, then 0060-0064) in **≤15 s**, rewrites and indexes timed apart | Fix the migration or D34's fallbacks; nothing changes on a real profile |
| **S. Pre-soak** | T91, about 10-27 | The soak's gate S (section "The 7-day soak"); C1 and C2 measured with T87 and T88 merged (the soak runs their code); the `e2e-plos-f4` (E6REC) and golden non-regression replays green | Fix and re-run gate S; the soak never starts on a failing pre-soak; if C1 or C2 is not ready the start waits (latest 11-02) |
| **X. Exit** | T105, after the close runs (section "Close plan (2026-11-11)"; registered as about 11-06) | E1-E7 and C1-C4 (Measurement), E1 read with D38b, C4 possibly under decision 32; every F4 box ticked; the soak-subject diff proven (D1); the non-regression list green | Stop the line (plan section 8); a soak failure follows D38 |

**Gate M runbook (T82, the orchestrator).** Steps 2-3 run first, before any F4 migration reaches a profile (the cold
copies sit under `.cache/f4/gate-m/` since 10-23; step 2's restore-verified dump is recorded in the gate M record).
(1) Record each profile's migration head (DEV, `env-{g,f,c,soak24,g-local-m2b}`, the `golden-x7-f3` copy, the FIX,
GOLD and LIB2 profiles); a head at 0058 also applies 0059 and its backfill. (2) Stop DEV; APFS cold copy
`dev-database-pre-f4` of its `database/` and a restore-verified `pg_dump` of that copy in a scratch cluster with equal
key-table counts. (3) APFS cold copies `env-*-pre-f4` of every measurement profile F4 starts. (4) Rehearse on an APFS
clone of `dev-database-pre-f4`, headless, with `knowledge.controls.v1.paused = true` and every remote route blocked
(nothing of the owner's library leaves the Mac, no token spent): every verify script, the migration time, rollback by
restoring the dump. (5) Time from each head on clones of ENV-C (largest notes) and `env-soak24` (largest chunks), each
table rewrite and index apart: ≤15 s per profile, else D34's fallbacks before any real profile starts. (6) Confirm the
set applied from each head is exactly 0059 (where due) plus 0060-0064. (7) Only then may measurement profiles start;
the owner's DEV profile is not started on F4 code in F4 (Q11), nor on any later refactoring code unless the owner
asks (Q11 superseded, 2026-11-11). Record: `.cache/f4/gate-m.md`.

## Measurement

### Datasets and profiles

| Name | Content | Used for |
| --- | --- | --- |
| SOAK7 | `env-soak7` = `cp -cR env-g` after gate M (10 golden roots, Codex profile present; T89 checks the token with one call) plus Wikipedia articles from `.cache/corpus/wikipedia/{en,pt}.jsonl` (800 articles, 411 within the driver's 2,500-40,000-character filter; about 40 needed; seed 20261028) | E1-E5, X6 lines |
| SOAK24B | a fresh clone of `env-g-local-m2b` after gate M, F3's `soak24` plan unchanged (Local preset, fakes) | C4 |
| SOAKDB | clones of `env-soak24` before and after 0064 | C3 |
| CORP | ENV-C clones (17,735 notes; chunks unverified, 25-30k expected) | C3 scale, gate M timing, TP-C200 |
| FIX, GOLD, X7-REF | as F3 (`docs/f3-decisions.md` Datasets) | C1, C2 |
| LIB2 | the second library's labelled nearest and second-nearest pairs (27 panel-positive) | C2 microbenchmark |
| FR2 | empty `userData` (clean install, no models) + two public sources (the E6 PLOS paper, one golden-small source), cassette `firstrun-hybrid-f4` | E6 |
| REPLAY | golden-small-f2's recorded generative prompts (~335 per arm) | D25 benchmark, C4 replay |

### Exit criteria E1-E7

| # | Data | Method | Bar | Who |
| --- | --- | --- | --- | --- |
| E1 blocked by another | SOAK7 per-minute samples of every non-terminal job (type, lane, scope, status, blocker, `run_after`, `locked_at`) and of each worker's state (executing / waiting in retry, AIMD pause, backoff or a lane permit / idle) | A task is blocked by another when, for ≥15 consecutive minutes, it is due, unblocked and no running task shares its scope, while every worker of its lane is idle (≥3 idle samples) or held by a non-executing task of another scope, or `pg_locks` shows it waiting on another scope's task. Contention exposure = lane-minutes with ≥2 due tasks of different scopes, raised by twice-daily bursts | **0** over 168 h with exposure **≥120 lane-minutes a day**; below the floor E1 reads "not exercised", not passed; same-scope and queue waits p50/p95 per lane reported apart. Not met by the soak (125.47 h, exposure 0-4 a day): read with D38b's dedicated day (owner, 2026-11-11) | T92, T101, D38b's run |
| E2 quarantine | SOAK7 jobs, `gardener_outcomes`, injection ledger | quarantined (kind, subject, fingerprint) inputs ÷ distinct inputs with ≥1 non-skipped attempt; inputs whose failures were all injected excluded from both | **≤1%** | T101 |
| E3 within 24 h | SOAK7 non-skipped jobs created in [warm-up end, end − 24 h] | completed = done or no change (a `pending_review` change-set included), or canceled by supersession (dedupe or source deletion), within 24 h; a deferred chain measured from its first creation; quarantined = not completed; skipped and legacy rows reported apart | **≥95%**, per kind and per blocker window reported | T101 |
| E4 cap within one call | (a) harness token cap; (b) the product's mid-run Codex cap; (c) the money window on a priced loopback fake and T76's sidecar test | (a) gate S's 20 min window lowers the harness cap to spent + 1.5 calls' estimate: max(cumulative) − cap; (b) background Codex admissions in each crossing segment: from a crossing (`<window>#crossed` start) to its end. A budget-day rollover closes the crossing and the cap is set again from the new day's count, which may cross again; otherwise the segment ends with the window or the run. Each segment is reported, and the new day's allowance between segments is not an admission past the cap. A run without crossing records splits by budget day (the call counter's reset); (c) spend − cap, the `cap.money_80` item, continue, then `cap.money_100` local-only | (a) ≤ the largest single call's tokens (in the soak reported; reaching it ends the run inconclusive); (b) **≤1** call in each crossing segment; (c) ≤ one attempt's estimation error, both transitions shown | T91, T92, T101, T76 |
| E5 status coverage | SOAK7 per-minute `gardener.status` + the driver's ground-truth timeline | (i) samples with ≥1 non-running task whose sentence is a fallback; (ii) after a 2 min settle following every ground-truth transition, sentence class = the highest-precedence active ground truth | (i) **0**; (ii) **100%**; plus the exhaustive unit test of every (class, reason) in 5 locales | T86, T101 |
| E6 first run | FR2: T90's live clean-install record (real download, Q5), then `npm run firstrun:e2e` replays with recorded timing, models seeded from `MEMORA_LOCAL_MODEL_SEED_DIR` with real install checks and ranker validation; once card E6A2 merges (in progress 11-11) the harness releases topic work by a2 and runs link jobs in drain mode (amendment "E6's harness method"), a harness clock; FRREC runs only after it merges | T0 = app launch on an empty `userData`; T1 = a note of the first source in a named topic with ≥1 shown relation (applied or suggested); D = the live record's download time on the critical path | live record T1 − T0 reported; gate: **each of two replays on final code + D ≤ 10:00** | T90, T103 |
| E7 settings | `settingsRegistry` + DEV screenshots of every Settings scope (DEV app on a scratch clone, autonomy Off; the owner checks nothing) | static count of category `automation` outside Advanced; manual count by D33's rule | **≤6** (the six Knowledge controls); setup, integration and Advanced counts reported | T98, T104 |

**X6 lines kept in SOAK7** (stop checks): 0 calls past deadline; repairs ≤2% of non-injected structured calls (all
remote in Hybrid); 0 jobs past twice their class deadline and 0 stuck over 1 h (a job does not wait while the app is
closed: stuck and inactivity are measured from the later of its last write, its due time and the run's start); pageouts
≤50 MB in any 24 h after warm-up (rolling; the run's total reported for information; per segment in a joined run); P0
wait ≤ one bounded call; the breaker opens in the outage and closes ≤60 s after it; helper restarts equal injected
kills; remote deadline faults end at their bounds. Note (D38, 10-30): the harness had applied F3's 24 h-soak wording
("over the run after warm-up") to the 168 h run; r1's worst 24 h was 29.5 MB, and its 95 h total, 52.7 MB, is
information.

### Carried bars C1-C4

| # | Data | Method | Bar | Who |
| --- | --- | --- | --- | --- |
| C1 X7 | X7-REF: record-resume on a fresh copy of `golden-x7-f3` (extraction, summaries, notes served; new identity and relation-type prompts live), unpinned, Hybrid, serial lanes, after T88's judge decision (judge calls counted) | `calls-per-chapter.ts` ×30/66 by operation; merged-entity statistic M = rows of `entity_identity_keys` for the five roots − distinct `entity_id` among them, against T71's per-batch replay ($0); noise reference = one live per-batch identity run vs that replay; partition agreement and effective group sizes reported | **≤40.0** per chapter and **M within ±5%** (absolute value beside it); a miss smaller than the noise reference goes to the owner, never passes by itself; yield 2.712/chunk unchanged; a first run in [36, 40] gets D3's second run, both must pass | T87 (orchestrator runs) |
| C2 S1 two neighbours | LIB2, FIX S0 and S1 orders, GOLD M2 run, X3 shapes | the microbenchmark first; only if it passes, S1 time and quality (judge-only live, typing and ranking served, as S0N2) and X3 (recorded once live, then replayed with recorded timing), `discovery.neighbours = 2`, batched judge | LIB2 ≥12/27 accepted, ≤5 panel-negatives; **≤5.0 AI-call s and ≤2 calls per source**, 0 replayed; source layer ≥27/28 held-out, 0/35; tuning ≥25/26 at 0/25; golden pairs 3/3; order replay 0 forbidden and ≥27/28 in ≥95% of 2,000 orders; TP-F, TP-G, TP-C200 **≤4.0 min** | T88 (orchestrator runs) |
| C3 Ask p95 | SOAKDB and CORP clones before and after 0064; the 250 + 1,020 question/scope combinations rebuilt | 5 warm runs each, candidates statement only, EXPLAIN captured; ranked rows and signals equal to 1e-9 | SOAKDB **p95 ≤176 ms**, CORP **p95 ≤500 ms**, results identical, no content `to_tsvector(` in the plans | T79 |
| C4 repairs, local writer | REPLAY with and without the schema, then SOAK24B for 25 h on final code | replay: schema mode per contract, first-pass validity, repairs, failed items, tok/s, compile time; soak: `report.ts` with the set-aside **off** (`--count-local-writer`) | the replay gates the re-run: **all five contracts (identity, typing, notes, extraction, topic naming) in `grammar`**, compile ≤100 ms p95 per call, decode ≥0.85× the unconstrained tok/s per contract; soak **repairs ≤2%** of non-injected structured calls including every local-writer row, **0** local-writer structured rows in mode `none` (the source judge's rows, `grammar: false` by design, reported apart and counted in the rate: amendment of 2026-11-11), every X6 line as registered | T102 (orchestrator runs the soak) |

**C4's owner path:** if a contract cannot be expressed in the subset, or the replay misses a speed bar, or the
re-run's repair rate is not close (decision 32), the orchestrator reports the split and asks the owner, as F3 did;
the line stops until answered. A close miss takes decision 32's remote check.

### Non-regression and reported values

At the W1, W2, W3 and W4 closes the orchestrator runs the full `npm run check`, `npx electron-vite build` in
`apps/desktop`, `phase4:e2e`, `topics:e2e --synthetic`, `db:seed:verify` and the stage verifiers (per change only
`check:changed`); W3 closes before gate S (owner, 10-24). Before gate S also: the `e2e-plos-f4` replay (0 misses), the
`golden-small-f2` non-regression replay (G1 digests unchanged), `db:topics:verify`, `notes.page`/`objects.locate` p95
on SEED30K (≤5/≤50 ms), Ask during an import (0 timeouts), the 200-link page (≤2 IPC calls per cycle), an
explanation's second open (0 calls), the topic tree untouched by the cut (0 roots moved), ranker parity on every
profile after any helper rebuild. **Reported, not gating:** queue waits per lane, blocker minutes per class, overview
patch acceptance in Suggest windows, backfill vetoes, identity catalog retries, the benchmark record, the Windows
probe's fixture coverage. Gate X ticks a box only with its measurement's file under `.cache/f4/` and its line in
`docs/kpi-f4.md`.

## The 7-day soak (T89 harness, T91 gate S, T92 run, T101 report)

**Profile and routes.** SOAK7 with `applyPreset("hybrid")`: GGUF embedder and MLX ranker local; `write-fast`,
`write-quality`, `answer` and the generative-decide `op:` routes on the Codex profile (gpt-5.6-luna); Decisions off;
autonomy Auto at start. Public text only (golden-small, Wikipedia): every article goes to OpenAI by design. Wed 10-28
00:00 → Wed 11-04 00:30 (168 h + 30 min warm-up); `caffeinate -dimsu`; hourly watchdog `scripts/soak/watch-soak.sh`
(hard stop at 169 h).

**Harness (T89).** `MEMORA_SOAK_REAL_WRITER=<codex providerConfigId>` beside `MEMORA_SOAK`, honoured only unpackaged and
under the data root's `profiles/`, relaxes the three refusals for exactly that id and refuses every other real provider;
`MEMORA_SOAK_DATA_ROOT` (D1); token columns and `budget_class` in the records; a composed adapter decorator enforcing
the harness token cap by reservation, with a DEV command that lowers it; a DEV runtime override of the Codex daily
background cap; a DEV `fetch` wrapper on `OpenAiCodexAdapter` for zero-token injection (only the stall forwards; the
report asserts 0 bytes forwarded for every other injected exchange, each tagged `soak-injected`); a route rewrite that
sends explanation backfill to a priced loopback fake in the money window; driver actions for controls, windows, bursts
and topic opens; per-minute samples; the F4 report lines and `--count-local-writer`; a `soak7` profile in
`scripts/soak/plan.json` with `codex.expected` and `codex.cap`, without which the driver refuses to run.

**Cadence and expected Codex tokens per day** (unit costs: import 40.8k = X7-REF's 203,789 tokens over 5 roots,
cross-check 37.1k from soak24's call mix; explanation ≈1.0k; the rest [I]):

| Action | Cadence | Per day | Tokens each | Per day |
| --- | --- | ---: | ---: | ---: |
| Article import (real ingestion, user-started) | every 6 h; odd days one re-import, even days one typing-fault source | 4 | 40.8k | 163k |
| Ask (P0, real Codex `answer`) | every 3 h | 8 | 6.6k [I: range 3.5-12.5k] | 53k |
| Explanation open (P0) | every 1 h + a burst of 5 every 12 h | 34 | 1.0k | 34k |
| Topic open (P0 overview when stale; view history for REFRESH) | every 2 h, about 1 in 3 writes [I] | 4 writes | 9.5k [I] | 38k |
| REFRESH patches (P3) | as triggered [I] | 6 | 6.0k [I] | 36k |
| Explanation backfill (P3, cap 20/day) | as triggered | 20 | 1.0k | 20k |
| Human note edit → MATCH | every 3 h | 8 | 3.5k [I] | 28k |
| Gardener background on Codex (naming, Areas, drift renames, retype sweep, catalog headers) | as triggered; bounded by the 800-call cap | ≈15 [I] | 3.3k | 50k |
| Contention bursts at h 6 + 12k: AUDIT lints, 20 re-embeds, a re-placement batch, 6 edits across 6 roots in 10 min | 2 a day | 12 edits | 1.75k [I] | 21k |
| Token-burning stalls and retried partial calls | 2% [I] | | | 9k |
| **Total** | | | | **452k** |

452k × 7.02 days ≈ **3.2M expected, provisional** (range 2.6-4.3M); **cap 4.7M provisional** (1.1 × the range's top,
harness, by reservation). Gate S re-projects with its measured per-import, per-Ask, per-open and naming tokens and
freezes `codex.expected` and `codex.cap` (1.1 × the re-projected top, at most Q1's ceiling) in `plan.json`; if the
re-projected top exceeds Q1's ceiling, drop steps apply from hour 0 until it fits.

**Day-1 checkpoint and drop order:** the projection uses the plan's window-aware hourly profile scaled by measured ÷
planned over the last 24 h outside window hours; whenever spent + projection > cap at an hourly check, the next step
applies, never reverted: (1) explanation bursts off and opens every 2 h; (2) Ask every 6 h; (3) backfill cap 20 → 10
(never off); (4) topic opens every 4 h; (5) imports every 12 h. Never dropped: note edits, contention bursts, every
fault and window, the mid-run cap, the money window, ≥2 imports and ≥4 Asks a day. Past step 5 the orchestrator asks
the owner while the run continues at that floor; reaching the hard cap ends the remote leg and the run reads
inconclusive.

**Faults on the real Codex lane** (seed 20261028; zero tokens except the stall; bodies are synthetic shapes from our
parser's patterns, labelled so):

| Fault | Rate | Expected behaviour |
| --- | --- | --- |
| 429 with `Retry-After` 1-10 s | 2% | inline retry ≤5 s; longer → job backoff (Ask: Q2) |
| 503 | 1% | backoff and retry |
| First byte at 35 s (delay before the Response) | 0.5% | aborted at the 30 s bound, retried |
| 25 s stall after real deltas | 0.2% | aborted at the 20 s stall bound (tokens billed, counted) |
| Malformed SSE | 0.3% | parse failure → repair path; injected, set aside |
| 401 on one call | 0.1% | permanent, not retried; set aside |
| 400 context overflow | 0.1% | permanent; set aside |
| Local: MLX helper SIGKILL (ranker) every 6 h ± 30 min; GGUF abort in an embedding batch every 12 h | | restart, transient retry |

**Windows with ground truth** (hour from start; none overlap; a daily pause at h 10 + 24k for 30 min):

| Hour | Window | Expected class.reason |
| --- | --- | --- |
| 30 (2 h) | 429 `usage_limit_reached` on every Codex call, `resets_in_seconds` = remaining seconds capped at 3,600 | waiting.provider_rate_limit with the reset time |
| 44 (2 h) | autonomy Off | paused.autonomy_off (generative kinds); PLACE runs |
| 54 (15 min) | Codex connection refused | waiting.provider_unavailable (breaker opens, closes ≤60 s after) |
| 66 (6 h) | autonomy Suggest | proposals `pending_review`; nothing generative applied |
| 78 (20 min) | every remote request fails ENOTFOUND | offline.network_unreachable |
| 84 (12 h) | mid-run cap: the Codex background daily cap set to calls so far today + 10 | cap.subscription_daily; P0 Ask and user imports continue |
| 102 (10 min) | 401 on every Codex call | no_model.signin_required; recovers by the 5 min probe |
| 114 (30 min) | ranker validation invalidated (DEV hook) | no_model.no_decider; placement takes decision 19's path |
| 120 (10 min) | embedder marked verifying (DEV hook) | download.model_verifying |
| 132 (4 h) | only idle on; power override alternates 10 min active, 10 min idle | paused.only_idle_user_active in active blocks |
| 140 (1 h) | only on AC on, on battery | paused.only_ac_on_battery |
| 146 (6 h) | money window: backfill on a priced loopback fake, monthly cap = spend + 8 attempts' estimate, a 10-relation backfill pass, "continue" pressed 10 min after the 80% item | cap.money_80, then cap.money_100 (generative background waits; placement and deciding continue) |

**Collected every minute** into `.cache/f4/soak/<run>/`: `ai_task_runs` with tokens, lane, class, priority, budget class
and outcome; job samples and worker states; the status snapshot; ground truth; scheduler snapshots; helper RSS;
`vm_stat` pageouts; event-loop lag; pool waits; cumulative Codex tokens and reservations; the injection ledger; the
load ledger.

**Stop checks** (hourly; STOP, then D38): calls past deadline; jobs stuck or past twice their deadline; any E1 event;
swap; P0 wait; the breaker not closed 60 s after a window; helper restarts ≠ kills; remote deadline faults off their
bounds; projected tokens over the cap after drop step 5; the app gone. **Review within 4 h** (continue unless confirmed
a defect): an E2 or E3 daily projection off its bar; E1 exposure below its daily floor; any E5 mismatch; repairs above
2%.

**Gate S (T91, 5 h pre-soak, real Codex, calibration):** the same profile with every fault kind and every window once at
short durations (10-20 min; the mid-run cap and the money window 30 min each), one contention burst, the harness-cap
window (20 min, E4(a)), and a calibration set (≥2 imports, 2 Asks, 2 stale topic opens and the naming that follows,
each with its tokens). Passes when every stop check passes, each window's class is right after the settle, each
injected kind ends as expected, E4(a) holds and injected exchanges forward 0 bytes; its figures re-freeze the expected
spend and cap. Then T91 tags `f4-soak-start`, creates `f4-soak`, the outside worktree and the clone.

**Roles:** the orchestrator (Opus) prepares the worktree and clone, runs gate S, starts the soak, holds both slots and
reads the hourly watchdog and a daily digest (tokens vs plan, drop steps, E1-E5 projections, exposure, load ledger); a
Sonnet agent writes the report and a classified audit of 50 failures (T101).

## Budget

### Codex (gpt-5.6-luna, the owner's subscription)

Pre-soak lines are priced from F3's measured `costs.json`; the batched judge is assumed to save a third of judge
tokens [I, T88 measures it].

| Phase | Item | Formula | Tokens |
| --- | --- | --- | ---: |
| W1 | T72 strict typing probe | 20 calls × 3,332 | 67k |
| W2 | T83 MATCH proof | 10 edits × 3.5k | 35k |
| W2 | T84 REFRESH and backfill proof | 15 patches × 6.0k + 10 explanations × 1.0k | 100k |
| W2 | T87 C1 | grouped run 26 × 1,538 ≈ 40k; D3 second run 40k; live per-batch noise run 40k | 120k |
| W2 | T88 microbenchmark | ≈30 judge calls × 1,970 | 60k |
| W2 | T88 S1 judge-only at two neighbours (only if the microbenchmark passes) | S0 147k + S1 135k + GOLD 84k | 366k |
| W2 | T88 X3 recorded once live, then replayed | TP-G 50k + TP-C200 136k + TP-F 50k [I] | 236k |
| W2 | T90 first-run live record | 2 sources × 40.8k + naming and explanations ≈ 18k | 100k |
| W2 | T91 gate S | 2 imports 82k + 2 Asks 13k + 2 opens 19k + the rest ≈ 36k | 150k |
| | **Pre-soak planned** / reserve (a gate S re-run, D3 second runs) / **cap** (stop and ask before crossing) | | **1.23M** / 0.27M / **1.5M** |
| Soak | T92 expected, provisional, re-frozen at gate S / **cap** (harness, by reservation) | 452k × 7.02 | 3.2M / **4.7M** |
| W4 | reserve (a fix probe; replays and the Local re-run are $0) | | 0.1M |
| | **F4 cap** (without Q13's restart allowance) | | **6.3M** |

- **Pre-soak drop order at its cap:** (1) C1's live noise run (partition agreement stays the noise reference); (2) C1's
  second run unless the first lies in [36, 40]; (3) the MATCH proof (unit and sidecar tests stand). Never dropped: C2's
  microbenchmark, S1's and X3's first live runs, gate S, the first-run record. If the microbenchmark fails, S1 and X3
  are not run (−0.6M) and one neighbour stays.
- **Soak:** drop order and calibration above; a restart only from Q13's allowance; no Hybrid re-soak exists (D1).
- **Decision 32's remote check** (only if C4 is close): ≤1.3M from the F4 cap's unspent part (section "Decision 32 in
  F4").
- **Decisions API:** T76's ledger probe ≤US$0.50 on the synthetic fixture (Q12); decision 32's remote check ≤US$1.00;
  nothing else.
- Local inference (benchmark, replays, the Local re-run, rankers) costs no quota. Every run reports its live tokens;
  the orchestrator reports running totals at every wave close and daily during the soak.
- **As spent (2026-11-11):** the caps above were raised by the owner (pre-soak 1.5M → 3.1M, soak up to 8.0M, frozen at
  7,973,422) and lifted on 11-11 (no ceiling); spend: pre-soak 3,461,670 corrected (the ledger file read 3,038,596),
  soak harness 2,530,638 plus 11,247, F4 about 6.0M (amendment "Codex ledger correction"). Close runs: FRREC again
  (about 350k, cap 560k), REFRESHP (last 76,121, cap 250k), the E1 pilot and run (0 expected, cap 50,000 each).

### Claude (the owner's plan)

- **Units (calibrated 2026-10-20, `.cache/f4/usage/*.py`).** An agent-day is a nominal size point (a card's relative
  size as its author judged it), neither calendar time nor cost. Cost is measured in **points** (1% of the weekly
  limit): about **1.4 points per nominal agent-day all-in** (0.7 inside the card itself; per-card spread 0.1-2.2, live
  proofs and fix loops the costliest), and one point ≈ **US$39-46 of tokens weighted at API list prices** (three
  windows agreed). The weekly limit is shared with the owner's other projects, so the orchestrator reads the real
  total before every launch and re-measures each card's points from the transcripts at every wave close, re-planning
  the next wave with them.
- **Effort:** 39 cards, 65.5 agent-days of task work (Opus 26.5, Sonnet 38.25, Haiku 0.75) plus 3.5 Opus days of
  reviews (0.5 spent on the spec review): 69.0 nominal agent-days, **≈96 points still to spend (≈US$3.7-4.4k
  weighted)**. Opus only for the design-heavy cards; single Opus reviewers; T67 has no review agent; the soak's hourly
  checks are a shell watchdog, not an agent.

| Window | Work | Agent-days | Points |
| --- | --- | ---: | --- |
| Week A: 10-23 16:00 → 10-30 16:00 | T67, T72, W0 spill (T68-T71, T73), W1, T87, T88, T99, W2, reviews, T92 | ≈50.25 | ≈70 |
| Week A, after the soak starts | W3's T97, T93, T95, launched only while usage ≤78%; launches stop at 85%; parallel agents capped so no 5-hour window passes 85% | +5.5 | ≈77-79; ≥11 held for fix loops, a gate S re-run and soak diagnosis |
| Week B: 10-30 16:00 → 11-06 16:00 | rest of W3 with reviews (9.5), W4 (2.5), W5 (0.5), T92 (0.25), soak-failure diagnosis reserve (≈2.0) | 12.75-14.75 | ≈18-21 |
| Week C: from 11-06 16:00, only if F4 runs late | a soak restart (diagnosis, gate S, W4 again), a late start, or decision 32's remote check | 2-5.5 | ≈3-8 |

- **Pacing (owner rule):** ≤90% weekly use → several parallel agents; above 90% → one or two agents, single reviewers,
  no optional work, Sonnet preferred; above 99% on any window → pause at a safe point, report, resume only on the
  owner's request (even after a reset).

## Schedule

| Wave | When (UTC) | Cards | Ends with |
| --- | --- | --- | --- |
| 0 | folded into W1's start (10-23) | T67, T72 | this record |
| 1 | Fri 10-23 → Sun 10-25 | T68-T71, T73 (W0 spill), T74-T82; T87, T88, T99 start | **gate M** (T82); the benchmark if the slots allowed |
| 2 | Sat 10-24 → Tue 10-27 | T83-T91 | C1, C2 measured; **gate S** (T91); tag `f4-soak-start` |
| Soak | Wed 10-28 00:00 → Wed 11-04 00:30 | T92 | soak ends |
| 3 | before gate S (owner, 10-24) | T93-T98, T100; T99 if its proofs pass first, else after the soak | UI merged before the soak |
| 4 | Wed 11-04 → Fri 11-06 | T101-T104; W3's full check | C4 and E6 measured |
| 5 | Fri 11-06 | T105 | **gate X**, phase close |

**Merge order** (one owner per shared file; cards that share no file may merge in either order): W1 T72 → T74 → T81
→ T76 → T77 → T75 → T78 → T79 → T80; W2 T83 → T84 → T88 → T87, with T85, T86 → T89 and T90 outside that chain; W3
T93 → T95 → T94 → T97 → T96 → T98, then T99 and T100. `docs/plan.md` is owned T67 → T100 → T105.

Slack: the soak may start as late as Mon 11-02 (close about 11-10); a soak failure on day 6 moves the close to about
11-13 (Q13); decision 32's remote check adds about one day. If F4 runs past weeks 16-18, F5, F6 and F7 slip one
for one; real use starts in F7, after F6's legacy removal (owner, 2026-11-11; until then "F5 and the owner's real use
at its end slip one for one"); F5 design work may overlap the soak only after W3 merges and while week B keeps ≥10
points.

**Plan boxes → cards.** MATCH, REFRESH, AUDIT, fingerprints, outcome cache: T83, T84, T85, T74. Money cap, duty cycle,
autonomy, risk, change-sets with undo: T76, T75, T77 (+ T84 overview versions, T83 relation runs). Overview writer on
placed topics: T84. Event bus; Activity and status: T81; T86, T93. Inbox, icicle diffs, onboarding, Settings ›
Knowledge: T94, T95, T96 (+ T90, T103), T98. Hardware and setups: T97 (+ T69). Settings inventory: T68, T98. Legacy
drop: T78, T82. MLX constrained decoding: T72, T99, T102. Benchmark and runtime spike: T69, T70, T73. Two neighbours:
T71, T88. The 7-day soak: T89, T91, T92, T101. Identity grouping: T71, T87. Ask stored vectors: T79, T82. Ask cancel:
T80. T64r follow-ups: T87, T72, T80.

## Close plan (2026-11-11)

Replaces the dates of waves 4 and 5 and of gate X above. Runs that hold a slot go one at a time (D2: one local model
on the machine), each registered above before it runs (D3); model-free close cards (C4REPORT, E6A2, C3's re-measure,
T101's audit) run beside them.

| When (London) | Runs, in order |
| --- | --- |
| Wed 11-11, ending by about 23:30 | T69 arm 5 (Gemma 4 12B, record only); T104 (DEV screenshots and the E7 count on a scratch clone); the helper aligned to T99's `20153469` in the checkout the runs use; FRREC (the live record, after E6A2) and its two replays; REFRESHP again; the E1 pilot if its harness is ready to start by about 19:00. Nothing detached runs at Thu 00:01 (the Mac is off until Saturday). |
| Sat 11-14 onward | SOAK24B (T102, 25 h; after C4REPORT merges), then the E1 run (24.5 h; its pilot and freeze first if it did not run on Wednesday); then T69 arm 6 (Gemma 4 31B QAT, download approved 10-25) and T70 in free slots, T70 dropped if no night is free. |
| After the runs | T103's replays on the final commit (FRREC's own two replays count when the record is F4's last change), C4's remote check only if SOAK24B is close (decision 32), T101's report, T105 and gate X. |

F5 runs beside the close (`docs/f5-decisions.md` D3): F4's remaining runs measure a fixed subject with no F5 code.
Today's runs, before the first F5 merge, use the main checkout (`refactoring`). After that merge they run from branch
`f4-close` (cut at the last commit before the first F5 merge) and its worktree; F4 close commits land there first and
are cherry-picked to `refactoring`. Two exceptions pin their own worktree at a commit with no F5 code: the E1 pilot and
run use tag `f4-e1-start` in `memoraeterna-f4-e1` (branch `f4-e1`, D38b), and SOAK24B uses
`memoraeterna-f4-local` (branch `f4-local-rerun`) at the commit named at its launch (its launcher).

## Not in F4

The shell, rail, router, panel stack, Home, Cmd-K, `search.omni` and the complete objects layer; Settings v2 with
"changed from default" markers and search; Map › Shape (reuses T95) and Map › Relations with the Atlas spike (F5;
Atlas F6); Playwright-Electron journeys; the remaining 6 pollers and `object.changed`; a P0 spill to a remote lane;
per-row `ts_config`, `root_source_id`, `search_tsv` on wiki sections; removing the Jobs screen and the legacy Review
queue; an in-app "Verify on this Mac" benchmark (F5 or later). Adopting any benchmarked model, quantization or runtime
(after F7, decision 26); the MLX embedding adapter (F3 D40); the recalibration tooling, run on panel labels (F6);
recalibration from real Keep and Remove and the X2 revisit (F7; until 2026-11-11 both F6); windowed ingestion, the
design-system finish and the sigma 4 spike (F6); re-matching the owner's library (Q8, dropped 2026-11-11); upgrading
the owner's DEV profile (Q11, superseded 2026-11-11: not upgraded for the F7 trial); parallel calls inside one import
(F5, owner).
