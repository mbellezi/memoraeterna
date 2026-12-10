# F6 measurements

Pre-registration of F6's measurement (Lenses, lean ingestion, consolidation), written before the code that could
move it (card T178). Its sources are section 4 of the F6 spec (`.cache/f6/spec-final.md`, signed 2026-11-15) with
the decisions D12-D16, D23-D26, D29, D31, D32 and D48 (`docs/f6-decisions.md` holds them with their reasons and
wins where the two differ), and `.cache/f6/exit-runs.md`, whose sections 0-9 are section 3's "Exit runs".
Records: the measurement runs in `.cache/f6/nightly/` (`<run-id>/run.json`, `run.md` and the run log
`runs.jsonl`), the A/B arms in `.cache/f6/ab/<run>/<arm>/`, each orchestrator step's record in
`.cache/f6/proofs/<step>/<date>/` (spec 6.1).

Every bar here is pre-registered in `docs/kpi-f6.md` by T178 before the first run that reads it; the A/B section
(including the per-root amortization, the floor threshold from O1, the arm validity rule and the panel prompt) before
O-AB's first arm, the exit-runs section before the rehearsal run I-01 (the night of Fri 11-27), the Atlas and sigma 4 gates before their
spikes. A
run's verdict is green (pass), red (fail) or inconclusive, by the rule written before it. "Close" = within 10 % of the
bar (D4, D44).

Edits after this registration are chain links (spec section 8): T178 → T181 → O-TAG → T194b (step table) → the
calibrated values after I-01 (orchestrator) → T227 (link 6, outside the registered sections) → T234, with the
orchestrator's rows after each informational run (calibrated values, red-run fix rows, step-change rows; outside
T227's section) in merge order; the registered bars and gating flags are not edited after I-01 (D48).

How to read this file:
- *(cal.)* marks a start value that a named measurement confirms or revises; a value without it is fixed. [I] marks
  an inference that a named card checks.
- Text quoted from the spec keeps its references: "section n", "design §n", "map <name> §n" and "Appendix A" there
  are the spec's, D1-D48 are the decisions of `docs/f6-decisions.md`, "decision n" is `docs/plan.md`'s, and
  `exit-runs.md` n is subsection n of "Exit runs" (section 3). Spec 4.1 is section 8 here, 4.2 is section 3's "Run
  KPIs", 4.3 is section 4, 4.4 is section 5 and 4.5 is section 9.
- Square brackets other than [I] mark a clause added to a quote, with its source.
- Path:line references were read at `c07c402f`; the refresh pass of 2026-11-20 re-read them, and the delta pass after
  F5's close (E' Fri 2026-11-20 22:01) re-read the journeys harness lines of section 3's "Exit runs" at `b050823d`.
- Dates are those of the calendar adopted on 2026-11-15 (spec 6.2); times are the Mac's local time (-03).
- A placeholder is a line that starts with *To fill:* and names who fills it and when.

## 1. Profiles (D23)

Registered at `9207f945`.

- ENV-G = golden-small (10 roots, 197 chunks, 160 pinned notes; `docs/f2-decisions.md:128`); ENV-F = the matching
  fixture (60 roots, 138 pinned notes; `:129`); ENV-C = the corpus clone (17,735 notes at F4/F5,
  `docs/f4-decisions.md:561`; 18,632 vectors in the F5 spike, `docs/spikes/atlas-f5.md:12`); the soak-style profile =
  a 2 h compressed day on the Local preset with two fake remotes and seeded faults, started from the base folder
  `env-g-local-m2b` (the Local preset base; map kpi-runner §2 names it or a fresh `env-g` clone) [I: O-TAG confirms
  the folder by name before it backs it up; T195's plan starts from it]; FR2 = the first-run harness's own empty
  profile; BASE-J = per run an APFS clone of O-REC's journeys record run's stub base (refresh 2026-11-20, RX-12),
  provisioned once (duty 1, digested) and passed as `MEMORA_JOURNEYS_BASE_FROM=<clone>/stub/profiles/base` (absolute,
  realpath, its `base-empty` twin beside it); its `base-j.json` must name `journeys-f6` or global setup refuses
  (`e2e/global-setup.ts:413-416`); the BASE-J step builds nothing (a base built in a replay differs from the recorded
  one and later requests miss: F5 saw 14 vs 15 topics, then 10 vs 11). The soak-style step's local writer is the
  copy inside `.cache/profiles/env-g-local-m2b/local-models/mlx-qwen3.5-9b-4bit` (5.6 GB; also in `env-soak24`,
  `env-soak24b`, `env-soak7`; FU-17): `.cache/models` no longer holds it, so provisioning does not expect it from
  `MEMORA_LOCAL_MODEL_SEED_DIR`, and O-TAG's backup and D41's housekeeping keep that folder (section 11 page 23).

| Profile | Base folder | Content | Disk size (map) |
| --- | --- | --- | --- |
| ENV-G (= golden-small) | `env-g` | 10 roots, 197 chunks, 30 sources, 160 pinned notes | 9.7 GB |
| ENV-F (the matching fixture) | `env-f` | 60 roots, 138 pinned notes | 9.7 GB |
| ENV-C (the corpus clone) | `env-c` | 17,735 notes at F4/F5 (18,632 vectors in the F5 spike) | 11 GB |
| Soak-style | `env-g-local-m2b` [I: O-TAG confirms the folder by name before it backs it up; T195's plan starts from it] | a 2 h compressed day on the Local preset with two fake remotes and seeded faults | as its base |
| FR2 | none: the first-run harness's own empty profile, built in each run | — | — |
| BASE-J | the stub base of the journeys record pass of 2026-11-26 (D82; `.cache/f6/orec/basej/20261126T020050Z-orec10/profiles/base`, its `base-j.json` names `journeys-f6` and `notesBelowLevelOne: 0`: a flat tree, six topics under the root), cloned per run (provisioned once) | the stub base J1-J8 replay on | 3.6 GB |

The bases live under the main checkout's `.cache/profiles/` (`docs/f5-decisions.md:198`), where PostgreSQL never
starts (D32). Folder names: `docs/f3-decisions.md:469-471` (`env-f`, `env-g`, `env-c`) and
`docs/f4-decisions.md:559` (`env-g-local-m2b`). Disk sizes: map kpi-runner §2, taken from documents, not
measured. What each run measures on each profile: section 3, "Run KPIs" (its Profile column).

**Base preparation (provisioning).**
- D25: "At provisioning (the night of Fri 11-27 before I-01; after the removal, 0068,
  O-L8b, T194b and T245; `exit-runs.md` 7, duty 1), `provision.ts` copies each stopped source base (APFS `cp -cR`) into
  `<runner worktree>/.cache/f6/scratch/nightly-bases/<name>/`, starts it, migrates it with the product's
  `runMigrations`, runs the verify scripts, stops it and records its digest."
- D31: the AGE `Claim` nodes leave in code; `cleanupLegacyClaimNodes(pool)` (as built by T210: the `Claim` vertices and the `Entity` vertices whose row is gone, batched, never throwing) is called "by
  `scripts/nightly/provision.ts`'s base preparation after `runMigrations` (T194b's one-line call, added after T210
  merges)".
- Every run APFS-clones the provisioned bases into `<runner worktree>/.cache/f6/scratch/nightly/<run-id>/<name>/`,
  except the soak-style base, which goes to `.../nightly/<run-id>/soak/profiles/<base>/` with an APFS clone of the
  provisioned `.cache/corpus/wikipedia/` at `.../soak/corpus/wikipedia/` (D25, quoted in section 3).
- When (`exit-runs.md` 7, duty 1): "in the night window after O-L8b and T194b's merge, before I-01 (the night of Fri
  11-27, 5.2); again after a C8 refusal, a lockfile or `native/` change, a macOS or Node update, or a new O-REC or cassette
  re-record".

## 2. Counted paths (D24; descriptive)

Registered at `9207f945`.

Descriptive since D48: nothing resets, freezes or waits on this list, and no digest is computed (no restart rule).

**Include** (the main-process paths):
- `apps/desktop/src/main/**`
- `apps/desktop/src/preload/**`
- `apps/desktop/src/shared/**`
- `native/**`
- `packages/**`
- `package-lock.json`
- `apps/desktop/electron.vite.config.ts`
- `apps/desktop/tsconfig.main.json`
- `apps/desktop/tsconfig.preload.json`
- `apps/desktop/package.json`
- `apps/desktop/tsconfig.json`
- `tsconfig.base.json`

**Exclude** (inside the included trees):
- `packages/i18n/src/locales/*.json`
- `packages/i18n/src/parity-allowlist.json`
- `**/*.test.ts`
- `**/*.test.tsx`
- `**/*.sidecar.test.ts`
- `**/__snapshots__/**`
- `**/__fixtures__/**`
- `**/test-fixtures/**`
- `**/test-clock.ts`
- `native/**/Tests/**`
- `native/**/*.md`
- a `fixtures/` folder only when no non-test module imports it (`packages/domain/src/topic-tree/fixtures/synthetic.ts`
  stays counted)

Everything else is not counted. D24 as signed:

- **Counted** (the main-process paths): `apps/desktop/src/main/**`, `apps/desktop/src/preload/**`,
  `apps/desktop/src/shared/**`, `native/**`, `packages/**`, `package-lock.json`, and the main-process build inputs
  `apps/desktop/electron.vite.config.ts`, `apps/desktop/tsconfig.main.json`, `apps/desktop/tsconfig.preload.json`,
  `apps/desktop/package.json`, and the configs they extend, `apps/desktop/tsconfig.json` and `tsconfig.base.json` (they
  shape the measured bundle; `ls apps/desktop` and the `extends` chain, verified).
  `apps/desktop/build-resources/` is not listed: it is untracked (`.gitignore:10`) and generated from
  `packages/db/drizzle` by `scripts/prepare-desktop-resources.mjs`, which `packages/**` already counts.
- DEV harness code under `M/services/dev/` and `M/services/firstrun-e2e/` is counted: it runs in the measured process
  and moves the measured numbers. The informational runs (section 4.2) exist to find its defects before the exit runs.
- **Not counted**, even inside those trees: `packages/i18n/src/locales/*.json` (copy; guarded in every run by the
  parity test and by J1, J2, J5 and J-idle on the built app), `packages/i18n/src/parity-allowlist.json` (read only by
  `parity.test.ts`, verified), and test-only files under every counted root (`**/*.test.ts`, `**/*.test.tsx`,
  `**/*.sidecar.test.ts`, `**/__snapshots__/**`, `**/__fixtures__/**`, `**/test-fixtures/**`, `**/test-clock.ts`,
  `native/**/Tests/**`, `native/**/*.md`; a `fixtures/` folder only when no non-test module imports it:
  `packages/domain/src/topic-tree/fixtures/synthetic.ts` is exported by `topic-tree/index.ts:38` and stays counted,
  verified). Screen fixtures live under `R/**/__fixtures__/` or `scripts/screens/fixtures/`, never under `packages/`.
- **Not counted** elsewhere: `apps/desktop/src/renderer/**`, `scripts/**`, `e2e/**`, `docs/**`, `rules/**`, `RULES.md`,
  `STACK.md`, `.cache/**`, the root `package.json` scripts block.
- **What the list does now (D48).** Nothing resets, freezes or waits on it, and no digest is computed (the counted
  digest, the reference digest and the restart rule of the seven nights are retired with them). It names the changes
  the cassette rule watches (a counted merge after O-REC re-runs the flag-on request snapshots, D18), each card's
  "Counted" line and the W tables' column, and the F7 items that touch the main process (D43).

## 3. Run procedure (D25, D26, D48)

Registered at `9207f945`. Deadline: at W0's merge (from the night of Fri 11-20, after F5's close) as planned, at the
latest before the rehearsal I-01
(the night of Fri 11-27, start about 00:30 Sat 11-28); the step
table follows with T194b's merge, before provisioning.

### The decision (D48)

- **The owner's words**, after the seven nights were explained to him: "Nesse caso, faça testes curtos e depois durante
  o uso real acredito que seja possível acompanhar o que aconteceu na F7, não?" (`.cache/f6/RUN.md`, 2026-11-15). The
  orchestrator confirmed it is possible, that the date barely moves (the nights overlapped W3), what is gained (no reset
  risk, no counted freeze, less harness) and what is lost (an intermittent failure may reach his use), and that he may
  still choose one run or keep the seven nights.
- **The bar:** F6's KPIs green on two consecutive measurement runs on the final build, on scratch profiles: two green
  exit runs on the final commit with no red between them; an inconclusive run neither counts nor breaks; a red needs a
  fix with a test, a new final build (the exit proof again) and two new exit runs (`exit-runs.md` 0, 6). The KPIs,
  bars, profiles, fresh APFS clones, cassette replay with misses failing, $0 and the verdict function stay; the verdict
  is written once to an append-only run log, with no chain, fold or streak.
- **Before the runs:** `docs/kpi-f6.md` registers everything before the rehearsal I-01 (the night of Fri 11-27), and
  the bars and gating flags never change after it. Informational runs (I-01, I-02 and I-03 on the nights of Fri 11-27
  to Sun 11-29) are information only.
- **When:** the exit runs go one per night window after the exit proof (the exit proof from the final build at a night
  window's start, aggressive Wed 12-02 about 21:00, likely Thu 12-03 about 21:00, 13-15 h booked [I]; X-01 the next
  night, started by 23:30, X-02 the night after; back to back only on a night before a weekend day), so T234 and gate
  X fall on Sat 12-05 (aggressive) or Sun 12-06 (likely), no later than Fri 12-11 [I] (F5 closed on Fri 11-20 22:01; Sun 12-13 and
  Sat 12-12 with F5's exit on Wed 11-25 or Tue 11-24 before that; section 6.2; re-dated
  2026-11-20 for the night-only machine and, that evening, one night later for the 3D map spike (D49); Tue 12-01 /
  Wed 12-02, Fri 12-04 / Sat 12-05 and Sat 12-12 / Thu 12-10 before the spike; Wed 12-02 / Tue 12-08 on 2026-11-15;
  E+17, E+18 and the bound E+21 before).
- **F7:** the runner runs every night on the build under the owner's test, on scratch profiles; T234 hands over the
  command (`exit-runs.md` 9) and T231's guide says in pt-BR how he passes on what happened. F7's exit bar is unchanged.

### Launch and the delegated lock (D25)

- **Launch:** the orchestrator starts each run (the two exit runs one per night window, back to back only on a night
  before a weekend day), detached in a new session as the
  soaks ran (owner memory "detach long runs"; macOS has no `setsid` binary): `exit-runs.md` 7, duty 2 prefixes `run.ts`
  with `python3 -c 'import os,sys; os.setsid(); os.execvp(sys.argv[1], sys.argv[1:])' caffeinate -i -s`, so a Claude
  Code exit cannot kill it; `caffeinate` does not stop clamshell sleep (2026-11-17 04:37, "Clamshell Sleep"), so duty 2
  checks `pgrep -fli amphetamine` and `pmset -g assertions` before a launch and tells the owner instead of launching
  when Amphetamine is not holding (RX-25). It runs from the runner worktree `memoraeterna-f6-nightly`, which duty 2 checks out at
  the run's commit (detached HEAD, clean) before the launch, so the runner code that judges a run is that commit's own
  (`run.ts` refuses, C7, when its HEAD at load is another); `--at <hh:mm>` makes an informational run sleep to its start (by 23:30 on a night before a working day; about 00:30
  is allowed on a night before a weekend day), and F7's `--nightly` repeats one run each night (start 23:00, hard end
  08:00: the owner's default of 2026-11-16, to be confirmed at F7's start; `exit-runs.md` 9), launched without `caffeinate` since each run holds its own from its lock to its log line (`exit-runs.md` 9). No LaunchAgent and no supervisor (OWNER Q18, answered 2026-11-14: a detached process, no
  permanent scheduler). Run ids `I-01` … and `X-01` … with the local date beside them.
- **What a run builds and runs** is `exit-runs.md` 2: the commit named on the command line (an informational run the
  newest `refactoring` commit, an exit run the final commit) with that commit's own `plan.json`, `e2e/` and
  `scripts/`, so a run measures exactly what its commit holds. The run names its journeys by spec file
  (`e2e/j1-first-run.spec.ts`, `j2-import.spec.ts`, `j5-inbox.spec.ts`, `j-idle.spec.ts`, and the reported
  `cmdk-latency.spec.ts`), never by grep. The harness is never copied to another folder: it resolves the repository
  and the scratch root from its own location (`e2e/support/profile.ts:20`, `scripts/topics/datasets.ts:17`,
  `scripts/lib/profile-server.ts:37-57`, verified).
- **Lock (a delegated hold).** At the lock instant the runner refuses, never waits, on `exit-runs.md` 2's C1 (a live
  holder other than its own line, a Memora Electron that is not the run's, or a leftover process in the runner
  worktree). It writes `nightly:<run-id> pid <pid> run <run-id>` once and passes the holder to every step as
  `MEMORA_SLOT_HOLDER=nightly:<run-id>`; the journeys slot (`e2e/support/slots.ts`) and the first-run CLI if it
  takes a lock [I: `rg` finds no lock acquisition under `M/services/firstrun-e2e/`; T191 confirms] accept a lock
  whose owner equals that variable (logged as delegated) and resolve the lock through the main checkout
  (`mainCheckoutRoot()`, `slots.ts:44-51`), never `<workspaceRoot>/.cache/f2/`. Under a delegated hold the harness
  neither rewrites nor removes the lock: it reads it, checks the owner equals `MEMORA_SLOT_HOLDER`, and its release is
  a no-op; only the runner writes and removes `nightly:<run-id>` (today `acquireJourneySlots` writes its own line over
  a lock it accepts and removes it at teardown, `slots.ts:108-138`, verified). The soak takes no lock in a fake-remote
  plan (`soak-startup.ts:276-283`, verified), so the soak-style step needs no delegation. T194a owns the helper; T191
  lands the journeys edit and, if needed, the first-run edit (counted) before I-01. A lock whose pid is not live (C1:
  live means a process with that pid started after the last boot and before the lock's mtime) is stale: logged, moved
  to `.cache/f6/nightly/<run-id>/stale-lock.txt`, and the run proceeds (the lock line carries the pid,
  `slots.ts:64-67`); a `nightly:<id>` line whose run has no log line is never stale, and no run starts until
  `run.ts recover <id>` writes that line (`exit-runs.md` 2, 3.4). Agents write their lock with a pid (Appendix A); a non-`nightly:` lock without a pid found at the
  lock instant is stale too, since no agent may hold a slot in a run's quiet time (D3). The run removes its line after
  its log line; `run.ts recover` removes a dead run's (`exit-runs.md` 3.4, 5.3). `scripts/relations/local-model-lock.ts`
  (which waits forever) is not used.

### Paths inside the runner worktree (D25)

- **Bases and paths (inside the runner worktree).** At provisioning (the night of Fri 11-27 before I-01; after the removal, 0068,
  O-L8b, T194b and T245; `exit-runs.md` 7, duty 1), `provision.ts` copies each
  stopped source base (APFS `cp -cR`) into `<runner worktree>/.cache/f6/scratch/nightly-bases/<name>/`, starts it,
  migrates it with the product's `runMigrations`, runs the verify scripts, stops it and records its digest. Every run
  APFS-clones those bases into `<runner worktree>/.cache/f6/scratch/nightly/<run-id>/<name>/`, except the soak-style
  base, which goes to `.../nightly/<run-id>/soak/profiles/<base>/` with an APFS clone of the provisioned
  `.cache/corpus/wikipedia/` at `.../soak/corpus/wikipedia/`; the soak step runs with `MEMORA_SOAK_DATA_ROOT=<runner
  worktree>/.cache/f6/scratch/nightly/<run-id>/soak` (the journeys' pattern, `e2e/support/app.ts:242-245`), so
  `readSoakKnob`'s profile guard (`M/services/dev/soak-plan.ts:352-357`, verified) accepts it and the run folder is
  `<that>/f6/soak/<run>` (`runFolder: "f6"`, T195); an absent corpus file is skipped (`soak-ports.ts:78-80`; an empty
  corpus already refuses, `:183-187`, verified) [the record's D25 and T195: the soak-style plan refuses to start when
  either corpus file is missing], so the provisioning digest covers `en.jsonl` and `pt.jsonl` each. All
  of these lie inside the roots `profile-server.ts` and `isScratchProfilePath` accept for a process started from that
  worktree (section 0.27). Provisioning also clones into the worktree, because every step resolves its inputs from its
  own checkout and all of them are untracked: APFS clones of `node_modules` (each workspace's too),
  `.cache/topics/cassettes/<the cassettes the steps name>`, `.cache/golden/{cassettes,sources,matching-fixture}`
  (`M/services/golden-runner.ts:198-205`; the re-match's mapping, `dev/relations-rematch.ts:164-165,365-369`),
  `.cache/f3/m0/digests.json` (the re-match refuses without it, `:316-324`), `.cache/f3/freeze/frozen.json` (F3's
  freeze record: without it `evaluate-matching.ts` keeps the held-out partition sealed and `matching.heldOutFound` has
  no reading; the first real run found it missing), the replay's dataset `corpus-notitle` (F2's
  gate C dataset, 18,632 Wikipedia pseudo-notes; only its three files `corpus-notitle.{f32,index.jsonl,meta.json}`,
  cloned into the worktree's `.cache/spikes/topic-tree/vectors/`, never that folder's `owner.*`;
  `scripts/topics/datasets.ts:23-29`, `replay.ts:942`, verified), `.cache/corpus/wikipedia` and `.cache/models` (for
  `MEMORA_LOCAL_MODEL_SEED_DIR`); a symlink `vendor/sidecars` (`packages/db/src/sidecar/paths.ts:43`); and
  `native/mlx-helper/.build` built in the worktree from its own `native/**` by the owner's route (section 11 page 22;
  `npm run mlx:build` cannot run while Xcode's Metal Toolchain is uninstalled, read 2026-11-20 16:52 -03: (a) after
  the owner installs it, `npm run mlx:build`; (b) without a download, the default, `swift build -c release
  --build-system native --disable-automatic-resolution --package-path native/mlx-helper` with the 2026-10-13
  `mlx.metallib`, sha256 `b17a6b40…eae14`, cloned beside the binary, valid only while mlx-swift stays at 0.31.6 and
  with the metallib's sha256 in the provisioning record; `scripts/build-mlx-helper.mjs` is not changed without the
  owner), never linked
  (`M/services/ai-service.ts:3805-3815`; the first run refuses without it, `firstrun-e2e/run.ts:362-372`; all verified).
  Their digests, the helper binary's sha256 with the digest of the counted lines under `native/mlx-helper/` it was built
  from, and the sidecar version go into the provisioning record and each run's record; a run compares them at its start
  and after its tally (C8), never against another run. *Ranker re-validation (refresh 2026-11-20; repairs FU-06,
  RX-17, repairs FU-08):* the local ranker's decide validation is bound to the helper binary's sha256
  (`packages/ai/src/local-ranker-adapters.ts:179-181`), and so is the decider cache key (`relation-matcher.ts:115-116`,
  `relation-decider-cache-key-v2`); golden and cassette runs never re-validate (`apps/desktop/src/main/index.ts:562-568`),
  so a rank on another build throws `rankerNotValidated` (`M/services/ai-service.ts:1035,2746-2748,2864`) and the
  matching stage is skipped for `waiting_for_decider` with no failure listed (X7c2's void first pass on 11-16,
  `docs/f5-decisions.md:205-215`; the F5N1116b golden-small replays made 0 note relations). Each base names its build
  (`env-g-m2b` 44d081e0, `env-g` 54c193c0, the main checkout 20153469 until T245's R6M on 2026-11-20, then
  `7c390032`, section 9). The runner builds its own helper, so
  `provision.ts` re-validates each provisioned base's installed ranker, and O-AB's base, on the provisioned helper by
  the LocalModelService path (smoke plus the 64-pair parity) on the base's own database with no app start, so that no
  topic job and no live Codex call runs [I: T194b confirms the service runs outside Electron as `verify-ai-ranker.ts`
  does; if not, one DEV start per base under the base's own preset with the fake remotes, F3's M2b pattern]; it
  records per base `decideValidation.runtimeBuild` and the parity state, and an "uncalibrated" or failed outcome fails
  provisioning. C8 refuses a run whose base validation names another build; the tally fails a unit with a
  `waiting_for_decider` skip or a `rankerNotValidated` row. Since `topicAreasRepairRevision` 2, a non-golden start asks
  Areas once when the last result is `invalid` or `invalid_output` below revision 2 (`topic-areas.ts:309-340`,
  `topic-tree/index.ts:500-501`, `topic-ai.ts:25`); golden steps never ask, and the soak-style step would ask at its
  first start in every run, since per-run clones never keep the answer; so if `env-g-local-m2b` qualifies,
  provisioning asks once on the provisioned soak base (one non-golden start under its Local preset with the fake
  remotes [I]), which also re-validates the ranker on that base's helper build (D51: the decider cache is re-keyed and
  nothing is re-decided by itself); otherwise the step records the job as expected (the
  owner wants the ask, F6 `RUN.md` 338-346). The `node_modules` digest is the sha256 of the sorted list of
  (relative path, `name@version`) of every `package.json` under the cloned `node_modules` trees, not following symbolic
  links and skipping `.vite/` and `.cache/`, plus the newer-file list and the hidden lockfile's hash (checked against
  the built commit's `package-lock.json`); the other items hash file contents. A macOS or Node update between runs is
  taken by re-provisioning (duty 1); each run records the macOS build and its `node`. Only the records and the run log
  are written to the main checkout's `.cache/f6/nightly/`. No step sets `MEMORA_WORKSPACE_ROOT` to a folder other than
  the runner worktree (the journeys set it to their own checkout, `e2e/support/app.ts:230`, which is the worktree;
  another root would make the app read the main checkout's migrations and cassettes). `.cache/profiles/*` is never
  written or started. The runner writes `.metadata_never_index` into the worktree's `.cache/f6/scratch/` (a file, not a
  setting) so Spotlight does not index 10-11 GB clones during a timing step.
- **Record:** `.cache/f6/nightly/<run-id>/run.json` (`memora-nightly/v1`, section 3.8), `run.md`, and the run log
  `.cache/f6/nightly/runs.jsonl` (`exit-runs.md` 4); the exit runs' table goes into `docs/kpi-f6.md` at exit.

### Step table

The steps of `scripts/nightly/plan.json` (T194b), in run order. `scripts/nightly/plan.test.ts` renders this table from
the file (`stepTableMarkdown`) and asserts that the lines between the markers equal it; edit the file, then the table.
Templates: `{worktree}` the runner worktree, `{run}` the run's scratch folder
(`.cache/f6/scratch/nightly/<run-id>`), `{step}` the step's folder in it, `{clone:<alias>}` the run's APFS clone of a
provisioned base, `{cassette:<name>}` the run's clone of a cassette, `{connection}` a read-only sidecar's 0600
connection file, `{journeysRun}` the step's journeys run id. Every step also gets `PATH` (the provisioned node first),
`HOME`, `TMPDIR` (the run's own short folder, `.cache/f6/tmp/<run-id>`: a Unix socket path must fit under it), `LANG` and `MEMORA_SLOT_HOLDER=nightly:<run-id>`, and nothing else. The prepare step
clones every base and cassette the plan names; the gating KPI read runs after the last gating step (`jidle`), the
reported steps after it.

Fatal jobs (registered before I-01; T194b round 2): `s0` and `tpg` declare any failed job (`any`): the app run is the
step, and nothing else judges a job it leaves failed. `firstrun` declares its failed `topic-name`, `topic-areas`,
`topic-label-embed`, `relation-match`, `relation-link`, `relation-promote`, `relation-retype`, `relation-composite`,
`relation-labels`, `relation-rematch` and `relation-explain-backfill` jobs (topic naming and every relation job type of
the kind table; T194b round 3). Every other step declares none: its own report or assertions judge its
failed work (the replay's audit, the matching evaluation, the soak report, a journeys spec's assertions, the ratchet,
contrast and parity exits), so a failed job there is that report's failure, not a second count. Only the ratchet's exit
code is reported (`ratchet.exitCode`, it fails on any metric's growth); every other gating step's non-zero exit fails
its unit, `soak-report` included (every gating step exits 0). The run's hard end is the earlier of start + 9 h and
08:30 local (F7: 08:00; `--hard-end hh:mm` replaces the wall-clock end), checked in every phase. Without `--hard-end`,
a start between that wall-clock end and `nightStart` (20:00 local) is refused before its folder (exit 3): a working
day's run never starts. After the hard end one budget, `postHardEndMinutes` (45), counts the runner's awake time from
its instant (a sleep the heartbeat detects counts nothing, so a run that wakes long after the hard end still has 45
minutes and its recorded sleep makes it inconclusive; T194b round 4) across everything the runner still does (the
step's end, KPI reads, the tally's database reads, the observation after the tally, the record); when it runs out, a
read in flight is aborted (a read stopped at its own timeout is aborted too),
what was not read is unmeasured with the reason "past the hard end's budget", and the record and the line are written.
Such an unmeasured read reads as the verdict rules below already say: an unmeasured tally is red (rule 1; the
observation after the tally not read leaves every started step's tally unmeasured), an unmeasured KPI is red (rule 3).

<!-- plan-step-table:start -->
| Step | Kind | Command (argv) | Environment (an empty base plus) | Timeout (min) | Fatal jobs | Cassettes | Bases (clones) | KPI lines |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| prepare | prepare | prepare | - | 5 | - | - | - | - |
| ratchet | gating, exit code reported | `node scripts/quality-ratchet.mjs` | - | 5 | none | - | - | rawPaletteClasses@tree, pollers@tree, ratchet.exitCode@tree |
| contrast | gating | `npx tsx scripts/contrast/check-contrast.ts` | - | 5 | none | - | - | - |
| parity | gating | `npx vitest run --config scripts/nightly/vitest.parity.config.ts` | - | 5 | none | - | - | - |
| replay | gating | `npx tsx scripts/topics/replay.ts weekly --engine real --audit --dataset corpus-notitle --seeds evaluation --role evaluation --arrival chronological --out {step}/reports` | - | 5 | none | - | - | unsorted.replay@replay, shape.replay.meanDepth@replay, shape.replay.fanOutInTarget@replay, shape.replay.fanOutLowestSeed@replay, shape.replay.singleChildChains@replay, churn.replay@replay, reachability.replay@replay |
| firstrun | gating, timing | `npm run firstrun:e2e -- --replays 2 --cassette-dir {cassette:firstrun-hybrid-f6} --seed-dir {worktree}/.cache/models --work-dir {step}/work --keep --report {step}/report` | - | 160 | topic-name, topic-areas, topic-label-embed, relation-match, relation-link, relation-promote, relation-retype, relation-composite, relation-labels, relation-rematch, relation-explain-backfill | firstrun-hybrid-f6 | - | firstrun.replay1.minutes@fr2, firstrun.replay2.minutes@fr2 |
| s0 | gating | `npm run dev -w @app/desktop` | MEMORA_USER_DATA_DIR, MEMORA_WORKSPACE_ROOT, MEMORA_DEV_BACKGROUND, MEMORA_WINDOW_BACKGROUND, MEMORA_AI_CASSETTE, MEMORA_AI_CASSETTE_DIR, MEMORA_RELATIONS_REMATCH, MEMORA_RELATIONS_REMATCH_OUT, MEMORA_RELATIONS_REMATCH_DRAIN_MS | 5 | any | m2-s0n2 | env-f | reachability.tree@env-f, topicsOnPath.tree@env-f |
| s0-evaluate | gating | `npx tsx scripts/golden/evaluate-matching.ts --db {connection} --label env-f --json {step}/matching.json` | - | 5 | none | - | env-f | matching.heldOutFound@env-f, matching.forbiddenFound@env-f |
| tpg | gating, timing | `npm run dev -w @app/desktop` | MEMORA_USER_DATA_DIR, MEMORA_WORKSPACE_ROOT, MEMORA_DEV_BACKGROUND, MEMORA_WINDOW_BACKGROUND, MEMORA_AI_CASSETTE, MEMORA_AI_CASSETTE_DIR, MEMORA_AI_CASSETTE_TIMING, MEMORA_AI_LANES, MEMORA_RELATIONS_REMATCH, MEMORA_RELATIONS_REMATCH_LINK, MEMORA_RELATIONS_REMATCH_OUT, MEMORA_RELATIONS_REMATCH_DRAIN_MS | 10 | any | m2-tpg1 | env-g | tpg.minutes@env-g, reachability.tree@env-g, topicsOnPath.tree@env-g |
| envc | gating | read | - | 5 | none | - | env-c | reachability.tree@env-c, topicsOnPath.tree@env-c, unsorted.tree@env-c, shape.tree.meanDepth@env-c, inbox.countMs@env-c, jobs.stuck.db@env-c |
| soak | gating | `npm run dev -w @app/desktop` | MEMORA_USER_DATA_DIR, MEMORA_WORKSPACE_ROOT, MEMORA_DEV_BACKGROUND, MEMORA_WINDOW_BACKGROUND, MEMORA_FAKE_REMOTE, MEMORA_SOAK, MEMORA_SOAK_PROFILE, MEMORA_SOAK_DATA_ROOT, MEMORA_SOAK_RUN | 245 | none | - | env-g-local-m2b | reachability.tree@soak-style, topicsOnPath.tree@soak-style |
| soak-report | gating | `npx tsx scripts/soak/report.ts {run}/soak/f6/soak/{runId} --power-record --json {step}/soak-report.json --out {step}/soak-report.md` | - | 5 | none | - | - | undoDrill@soak-style, e1.blocked@soak-style, jobs.stuck@soak-style, quarantine.share@soak-style, unsorted.soak@soak-style, shape.soak.meanDepth@soak-style, shape.soak.fanOutInTarget@soak-style, shape.soak.singleChildChains@soak-style, e1.exposure@soak-style, undoDrill.exactShare@soak-style, soakStyle.hostSleeps@soak-style |
| j1 | gating | `npx playwright test -c e2e/playwright.config.ts e2e/j1-first-run.spec.ts` | MEMORA_JOURNEYS_RUN, MEMORA_JOURNEYS_BUILD, MEMORA_JOURNEYS_CASSETTE, MEMORA_JOURNEYS_BASE_FROM | 5 | none | journeys-f6 (journeys) | base-j | - |
| j2 | gating | `npx playwright test -c e2e/playwright.config.ts e2e/j2-import.spec.ts` | MEMORA_JOURNEYS_RUN, MEMORA_JOURNEYS_BUILD, MEMORA_JOURNEYS_CASSETTE, MEMORA_JOURNEYS_BASE_FROM | 5 | none | journeys-f6 (journeys) | base-j | import.gestures@base-j |
| j5 | gating | `npx playwright test -c e2e/playwright.config.ts e2e/j5-inbox.spec.ts` | MEMORA_JOURNEYS_RUN, MEMORA_JOURNEYS_BUILD, MEMORA_JOURNEYS_CASSETTE, MEMORA_JOURNEYS_BASE_FROM | 5 | none | journeys-f6 (journeys) | base-j | j5.verdict@base-j |
| jidle | gating | `npx playwright test -c e2e/playwright.config.ts e2e/j-idle.spec.ts` | MEMORA_JOURNEYS_RUN, MEMORA_JOURNEYS_BUILD, MEMORA_JOURNEYS_CASSETTE, MEMORA_JOURNEYS_BASE_FROM | 15 | none | journeys-f6 (journeys) | base-j | jidle.uncaused@base-j |
| replay-undo | reported | `npx tsx scripts/topics/replay.ts weekly --engine real --audit --dataset corpus-notitle --seeds evaluation --role evaluation --arrival chronological --undo-check --naming --out {step}/reports` | - | 10 | none | - | - | undo.replay.exactShare@replay, renameDrift.replay@replay |
| omni | reported | `npm run bench:omni -- --profile {clone:env-c} --out-dir {step}/omni` | - | 5 | none | - | env-c | omni.question.p95@env-c, omni.search.worstKind.p95@env-c |
| cmdk | reported | `npx playwright test -c e2e/playwright.config.ts e2e/cmdk-latency.spec.ts` | MEMORA_JOURNEYS_RUN, MEMORA_JOURNEYS_BUILD, MEMORA_JOURNEYS_CASSETTE, MEMORA_JOURNEYS_BASE_FROM, MEMORA_CMDK_PROFILE | 5 | none | journeys-f6 (journeys) | base-j, env-c-cmdk=env-c | cmdk.p95@base-j, cmdk.longestInterKeyWait@base-j, cmdk.keysWaitedOver1s@base-j |
<!-- plan-step-table:end -->

What the file holds (spec 3.8):

- `scripts/nightly/plan.json`: the ordered steps with profile, command, argv, environment (an empty base plus the
  listed variables), timeout, gating and timing flags, fatal-job declaration (registered before I-01), the cassette
  copies each step replays, the journeys run folder it leaves and the KPI ids it produces (reported KPIs included, each
  with the step that reads it), and per gating KPI the files that compute it (`computes`, documentation)
  (`exit-runs.md` 2, 3.1); `docs/kpi-f6.md` quotes it; a drift-guard test asserts the doc's table equals the file. It
  also holds the calibrated values of `exit-runs.md` 5.1 (`registeredLengthMinutes`, `startLoadThreshold`,
  `minFreeDiskGiB`, `soakStyleShapeGating`, `hardEndOverrunFactor`, the step timeouts), written by the orchestrator
  after I-01 and revised only from a later informational run's record (a scripts-only commit), fixed at the final
  commit; quoted in `docs/kpi-f6.md` (D3, D25, D26). The bars and gating flags never change after I-01: gate X compares
  the final commit's registered part (the gating step ids with their gating and timing flags, profiles and KPI ids; the
  bars; the fatal-job declarations; `hardEndOverrunFactor`) with I-01's commit's, and `soakStyleShapeGating` with what
  I-01's record gives (`gateX`, `exit-runs.md` 6), since the drift-guard test alone passes when the doc and the file
  are edited together. A step's command, argv, environment and timeout may change after I-01 (a defect fix with its
  test, or a calibration), each change with a `docs/kpi-f6.md` row (card, commit, reason).

The registered steps, their order and their start durations until then (D25):

- **Steps, serial, one local model at a time** (durations *(cal.)*, measured on the informational runs; map kpi-runner
  §3.2): prepare and clone (5-10 min); static (ratchet values, contrast, parity; 5 min); churn and shape replay (about
  10 min); `firstrun:e2e --replays 2` (about 80 min: one gated replay took 40:17-40:21 wall on 11-20); ENV-F S0 re-match (20-40 min); ENV-G TP-G timing (15-20 min);
  ENV-C DB reads and audit (20-40 min); soak-style 2 h day (about 2 h 30 min); the BASE-J step (a clone of the
  provisioned stub base, nothing built), then J1, J2, J5 and J-idle each as its own step on a clone of BASE-J (about
  15-30 min: F5's J-idle+J1+J2+J3 took 10.5 min a pass, J4-J8 3 min); KPI reads, the tally read and the record (10-15
  min). About 5.3-6.4 h of steps, 5.5-6.7 h with the run's build (refresh 2026-11-20, RX-19; *(cal.)* still). **No gating step is ever dropped**: the timing steps run early (only prepare, static, the replay and S0 precede them); the gating KPI read runs right
  after the last gating step, the reported steps after it (the ENV-C benches last), the tally read over every started
  step last; a run past its registered end keeps the lock and runs on to its hard end (its start + 9 h *(cal.)*;
  agents read the holder; `exit-runs.md` 5); load is checked at the lock only, and a timing failure is red at any load.
- **Disk:** refuse to start under 40 GB free *(cal.)*; keep each run's clones until the orchestrator's read removes all
  but the two latest runs' (`exit-runs.md` 7, duty 3; free today 166 GiB, map kpi-runner §3.2).

### Run KPIs (spec 4.2, registered for E1)

| KPI | Bar | Profile | Gating | Source |
| --- | --- | --- | --- | --- |
| First run, each of two replays, T1 − T0 + D | ≤10:00 | FR2 | yes | `firstrun-e2e/config.ts:41`; F4 E6 (`docs/f4-decisions.md:576`) |
| Reachability (every placed item reachable from a root; every topic on a path) | 100 % | every profile with a tree | yes | plan §8 (`docs/plan.md:1025-1033`) |
| Unsorted share (from 50 items) | ≤2 % | the seeded weekly replay's end trees (median over the six evaluation seeds) | yes; ENV-C frozen, soak-style end and the small trees reported | plan §8; D26 |
| Shape: mean depth, internal nodes at 4-9 children, single-child chains | ≤4.5; ≥80 %; 0 (`docs/plan.md:1028-1029`; F2's bars `docs/kpi-f2.md:178`) | the seeded weekly replay's end trees (median over the six seeds; 0 chains on every seed) | yes; ENV-C frozen, soak-style end and the small trees reported | plan §8; D26 |
| Weekly churn (seeded replay, real engine) | ≤3 % at the median seed (`aggregateWeekly`) | the replay (`npx tsx scripts/topics/replay.ts weekly --engine real --audit --dataset corpus-notitle --seeds evaluation --role evaluation --arrival chronological`, F2's gate C arguments, invoked directly, `exit-runs.md` 2) | yes | plan §8; F2 E3 |
| Exact-undo drill (apply, undo, compare digests) | pass | soak-style | yes; the rate reported | plan §8 |
| Matching fixture: held-out found, forbidden found | 27/28 and 0/35 | ENV-F | yes | F5 S0; plan §8 |
| 200 notes related (TP-G, MLX ranker, recorded timing) | ≤4.0 min | ENV-G | yes | plan §8; F3 X3, F4 C2 |
| Tasks blocked by another task | 0 | soak-style | yes; exposure reported | F4 E1 |
| Import to notes, path gestures | ≤2 | BASE-J (J1 first run, J2 Add) | yes | plan §8; J1 X1 |
| J5 verdict journey (without the read-back) | pass | BASE-J | yes | F5 journeys |
| Idle invocations without a cause (J-idle) | 0 | BASE-J | yes | F5 T154 |
| `rawPaletteClasses`; pollers = `rendererSetIntervals` + `rendererPollLoops` (by value; the ratchet's exit code reported) | ≤200; 0 | the tree | yes | ratchet (`scripts/quality-ratchet.mjs:59,83-99`) |
| Cassette misses (remote and local); live remote tokens; real remote rows; dollars (the tally) | 0; 0; 0; $0, and measured | every started step, gating or reported (`exit-runs.md` 3.1; "no cassette" steps by their route table) | yes | F4 rules |
| Stuck jobs; quarantine share | 0; ≤1 % | soak-style end | yes | F4 soak bars |
| Every gating unit's outcome (exit code, state, fatal jobs, its KPIs measured) | pass (`exit-runs.md` 3.2) | every gating step | yes | D26 |
| Undo rate (a second, reported replay with `--undo-check`, `replay.ts:803`; the gating command stays F2's), rename drift (the replay report), Ask and locate p95 (`scripts/bench/omni-bench.ts` on the ENV-C clone), Cmd-K service p95 (`e2e/cmdk-latency.spec.ts` in the BASE-J step), Inbox count cost (Q38), the ratchet's exit code, shape and Unsorted where not gating | — | per step (`plan.json` names each) | reported | D26 |

- **The collector's table (T193).** The rows above are held in code as `kpiTable` (`scripts/kpi/lines.ts`), one line
  per id with its bar, unit and gating flag; a test pins the gating ids and bars against a literal copy of this table,
  and a line file whose bar or flag differs from it is refused. A gating line is `measured` only when its input was
  read, identified as this run's (profile, `notBefore`, and for the replay the engine, gate, seed role and config
  hash of all six seeds) and decided; everything else is `missing`, never a default. `gatingProblems(lines, expected,
  shapeGating)` is the one reading of "is this run green on its gating lines" (absent, missing, out of bar,
  unexpected, unregistered). Registered with the table (orchestrator, 2026-11-21): the fan-out gate is the median of
  the six seeds ≥80 % **and no seed under 75 %** (F2's floor, `docs/kpi-f2.md:178`; id
  `shape.replay.fanOutLowestSeed`); `jobs.stuck` gates from the soak-style check alone (60 minutes; the database
  count is `jobs.stuck.db`, reported); the soak-style lines read the producer's `styleReportSchema`
  (`scripts/soak/report-style.ts`) and only a `pass` or `fail` check decides; the second, reported replay
  (`--undo-check --naming`) writes to its own `--out`; the matching evaluation runs with `--label <profile>`; the
  first-run, gesture, journey and tally rows are emitted by the runner through `measuredLine`/`missingLine`.
- **Informational runs** never pass or fail F6 (D48). I-01, the rehearsal, runs the night of Fri 11-27 (start about
  00:30 Sat 11-28, hard end start + 9 h) on the provisioned runner worktree, the newest `refactoring` commit, the F6
  cassettes and the delegated lock; I-02 and I-03 the nights of Sat 11-28 and Sun 11-29 (Sunday's started by 23:30),
  more when the orchestrator wants a reading after a merge. They set the *(cal.)* values (the step timeouts, the
  registered length, the thresholds) and the soak-style shape flag's value (I-01 alone, by a rule registered before
  it), and every defect they find goes to its card with a test (`exit-runs.md` 5.1, 5.2).
- **The exit runs** (X-01, X-02 …) run one per night window on the final commit after the exit proof (X-01 the night
  after the proof's night, started by 23:30; X-02 the next night; back to back only on a night before a weekend day);
  gate X reads them by day on Sat 12-05 (aggressive) or Sun 12-06 (likely) [I] (E1 above; `exit-runs.md` 6).

### Gating and verdict (D26)

- **Gating in every run:** first run ≤10:00 per replay (FR2); reachability 100 % (every profile with a tree); Unsorted
  ≤2 % from 50 items and the shape bars (`docs/plan.md:1028-1029`: depth ≤4.5, ≥80 % of internal nodes at 4-9, 0
  single-child chains; F2's bars `docs/kpi-f2.md:178`) on the **end trees of the seeded weekly replay**
  (F2's `topics:replay -- weekly --engine real --audit --dataset corpus-notitle --seeds evaluation --role evaluation
  --arrival chronological`, which the run invokes directly, `exit-runs.md` 2: F2's gate C command on its
  dataset, `docs/kpi-f2.md:173-179` and
  `.cache/topics/reports/t29c-final/weekly-chrono.log`; the product topic engine at the run's commit, $0, about 3
  min for six seeds), read as the median over the six seeds' final trees with 0 single-child chains on every seed
  [I: T193 confirms the replay's end tree yields the shape figures and Unsorted; if not, it adds the audit of the end
  tree to the replay's report, a `scripts/` change]; weekly churn ≤3 % at the median seed (`aggregateWeekly`,
  `scripts/topics/replay.ts:360-364`, F2 E3; the same replay). The replay is deterministic for a fixed commit: it is
  a regression check that a counted or provisioning change would move, not repeated samples. Also gating: the
  exact-undo drill passes (soak-style); fixture 27/28 held-out and 0/35 forbidden on ENV-F (S0, drain); 200 notes
  related **≤4.0 min** on ENV-G (TP-G, MLX ranker, product lanes, recorded timing; F3 X3 and F4 C2's bar,
  `docs/f3-decisions.md:384,393`; F3 read 2.72 min); 0 tasks blocked by another in the soak-style day (exposure
  reported); import to notes and path ≤2 gestures (J1 first run, J2 Add); `rawPaletteClasses` ≤200 and pollers
  (`rendererSetIntervals` + `rendererPollLoops`, `scripts/quality-ratchet.mjs:83-99`) 0 by value (the ratchet's exit
  code is reported: it fails on any metric's growth, `scripts/quality-ratchet.mjs:218-221`) plus J-idle's 0 uncaused
  invocations; 0 cassette misses, 0 remote live tokens, $0 (collected per step, below); stuck jobs 0 and quarantine
  ≤1 % at the soak-style end; every gating step exits 0.
- **Misses, tokens and dollars (the tally, `exit-runs.md` 3.1).** Summed over every started step, gating or
  reported: cassette misses (the reports' stats; journeys: the files under each run's `cassettes/*/misses/`,
  `e2e/support/app.ts:171-202`), live local misses, live remote tokens, real remote rows and dollars, read from each
  step's kept databases; every step runs with `MEMORA_AI_CASSETTE_LOCAL_MISSES` unset (`fail`). A step
  without a cassette (static, soak-style) reports "no cassette"; its AI routes name only fakes or local runtimes (read
  from the step's route table; fakes report tokens, `dev/fake-remote-core.ts:204-205`, verified). The fakes speak the
  real wires on loopback (`dev/fake-remote-core.ts:12-19`), so the base URL, not `provider`, separates them, and the
  soak records each config's base URL (`dev/soak-startup.ts:540-552`; verified). T194b owns the collector.
- **Reported, never gating:** the undo rate (proxy; real in F7), rename drift (7.4 %/week, F2 "not met, reported"),
  shape and Unsorted on the frozen ENV-C tree (it cannot move: section 0.30), on ENV-G, ENV-F, BASE-J and FR2 (small
  trees; BASE-J is one level deep, J9) and on the soak-style end state (gating there only if the rehearsal I-01 ended
  the soak-style step with it in bar with a 10 % margin: the rule is registered before I-01 and I-01 alone sets its
  value, `exit-runs.md` 5.1), E1 exposure, C3 Ask p95,
  `objects.locate` and Cmd-K service p95, the Inbox count's cost on ENV-C (Q38). The label read-back is not a run KPI
  (it is E8's, by day; T225).
- **The verdict** is `exit-runs.md` section 3 (T194a): each gating unit's observation maps to pass, fail or
  unfinished by one ordered table (3.2); the run is red on a failed build, on a leftover of the runner's own processes
  and on any tally above 0 or unmeasured, inconclusive when it refused at start for another cause, red on a failure that ended before the first host event (a sleep, a switch to battery, a foreign
  process or lock, the hard end), inconclusive after one, and otherwise green (3.3). Green is reached only when every
  gating unit passed and the tally is 0. The verdict is written once, as the run's line in the run log, and is final
  (`exit-runs.md` 3.4, 4): a red caused by a harness defect, a runner exception, a crash or reboot of the Mac, or an
  unread tally stays red, and the fix lands with its test (on the final commit: a new final build, the exit proof and
  two new exit runs, `exit-runs.md` 6); a run whose process died after its first step is read red by the recovery
  without a tally. A reported step never changes the verdict except through the tally; it is listed in `reasons`.
- **No second run for a verdict** (a near-bar value is reported, and the second exit run must hold it again; F4 D3).
  A close local miss is red: decision 32's remote last check needs the Decisions API, a paid route, and F6 has $0
  (D44; owner told, Q21).
- **"Two consecutive" = two green exit runs on the final commit with no red between them**; an inconclusive run
  neither counts nor breaks (the owner's decision of 2026-11-15, D48; Q8b's neutral rule kept for inconclusive runs).

### The soak-style shape rule (registered before I-01)

- `soakStyleShapeGating` (`exit-runs.md` 5.1): "gating iff I-01 ended the soak-style step with its shape and
  Unsorted in bar with a 10 % margin"; the rule is registered here, before I-01, and "its value from I-01 alone,
  once". The bars are the run KPIs' shape and Unsorted bars above (depth ≤4.5, ≥80 % of internal nodes at 4-9
  children, 0 single-child chains; Unsorted ≤2 % from 50 items).
- The 10 % margin is spec 4's "close" (within 10 % of the bar, D4, D44; this file's opening): in bar and not close,
  the margin being 10 % of each bar's value. On I-01's soak-style end state: mean depth ≤4.05 (bar ≤4.5); internal
  nodes at 4-9 children ≥88 % (bar ≥80 %); single-child chains 0 (bar 0, which has no margin); Unsorted ≤1.8 % (bar
  ≤2 %). `soakStyleShapeGating` is true iff all four hold in I-01's record, and false otherwise; gate X compares the
  final commit's flag with that value (`exit-runs.md` 6 (g)).
- Until that value is written (section 10), shape and Unsorted on the soak-style end state are reported, never
  gating (D26: "gating there only if the rehearsal I-01 ended the soak-style step with it in bar with a 10 % margin:
  the rule is registered before I-01 and I-01 alone sets its value").

### Exit runs

`.cache/f6/exit-runs.md` sections 0-9 as they stand (written 2026-11-15 on the owner's decision of that day, D48,
repaired the same day, re-dated by the refresh pass of 2026-11-20 and amended by the delta pass of 2026-11-20 night), copied unchanged except that their headings sit two levels lower. Section numbers
inside are its own, and "spec" there is `.cache/f6/spec-final.md`.

#### 0. The model in six points

1. A **run** builds one commit in the runner worktree, runs every step of `plan.json` on fresh APFS clones of the
   reference bases, replays the F6 cassettes with misses failing, spends $0 and gets one verdict (section 3):
   inconclusive only for a host cause; a run that dies after its first step is red.
2. The verdict is written once, as one line of the append-only run log (section 4); no chain, fold or streak.
3. **Informational runs** (the rehearsal I-01 the night of Fri 11-27, I-02 and I-03 the nights of Sat 11-28 and Sun
   11-29, more when the calendar allows, section 5.2) inform; they never pass
   or fail F6, but a red one's defect is merged with its test before the final build (section 6).
4. **Exit runs** follow the exit proof on the final commit, one per night window on working days (back to back only
   on a night before a weekend day): E1 passes on two greens with no red between (an
   inconclusive one neither counts nor breaks); a red needs a fix with a test, a new final build and two new runs.
5. `docs/kpi-f6.md` registers the KPIs, bars, gating flags and this file before I-01; none of them changes after.
6. In F7 the same runner runs every night on the build under the owner's test, on scratch profiles (section 9).

#### 1. Vocabulary

- **Worktrees**: the runner's `memoraeterna-f6-nightly` (detached, provisioned) and the proof `memoraeterna-f6-proof`;
  nothing else measures. **Run ids**: `I-01` … (informational, `I-01` the rehearsal), `X-01` … (exit), `F7-01` … (F7).
  **Final commit**: the last commit before T234's exit proof (spec 1.2); gate X reads it. **Exit commit**: the final
  commit, or T232's when T232 (rules, `STACK.md`, docs; no code) merges after it, in the exit tail, with the same code;
  T234 records both shas. **Gating unit**: a gating step of `plan.json` or a part with its own result (each first-run
  replay, each journeys spec). **Reported step**: changes a verdict only through the tally. **Timing steps**: the first
  run and TP-G, early (only prepare, static, the replay and S0 precede).

#### 2. What a run is

- **Steps** (serial, one local model at a time; durations *(cal.)*): prepare and clone (5-10 min); static (ratchet,
  contrast, parity; 5 min); churn and shape replay (10 min); `firstrun:e2e --replays 2` (about 80 min: one gated replay
  took 40:17-40:21 wall on 11-20); ENV-F S0 re-match (20-40 min); ENV-G TP-G (15-20 min); ENV-C reads and audit (20-40
  min); soak-style 2 h day (about 2.5 h); BASE-J (a clone of the provisioned stub base, nothing built), then J1, J2, J5
  and J-idle each on a clone (about 15-30 min: F5's J-idle+J1+J2+J3 took 10.5 min a pass, J4-J8 3 min); KPI reads, tally
  and record (10-15 min). 5.3-6.4 h of steps, 5.5-6.7 h with the build (refresh 2026-11-20, RX-19). No gating step is dropped; the gating KPI read, then the reported steps, the tally last.
- **Profiles** (D23): fresh APFS clones under `<runner worktree>/.cache/f6/scratch/nightly/<run-id>/` of ENV-G, ENV-F,
  ENV-C and the soak-style base as provisioned (copied, migrated, verified, digested), FR2 built empty, and BASE-J an
  APFS clone of O-REC's journeys record run's stub base (provisioned once by duty 1, digested; passed as
  `MEMORA_JOURNEYS_BASE_FROM=<clone>/stub/profiles/base`, absolute, its `base-empty` twin beside it; its `base-j.json`
  names `journeys-f6` or global setup refuses before it takes the slots, judged on the base's real path,
  `e2e/global-setup.ts:413-416` and `readBaseFrom` in `e2e/support/base-record.ts`, since JINSTR `f93a6a46`). The soak-style step's local writer is the
  copy inside the soak base's `local-models/mlx-qwen3.5-9b-4bit`, read only.
- **Commands** (spec 3.8): direct invocations with argv, an empty base environment plus their variables, timeout,
  flags, fatal jobs, cassette copies and KPI ids; journeys by spec file with BASE-J reused; the first run, S0 and TP-G
  on the run's cassette clone; `MEMORA_AI_CASSETTE_LOCAL_MISSES` always unset. Every cassette launch of the journeys
  harness sets `MEMORA_RELATIONS_DRAIN=1` and `MEMORA_TOPIC_NAMING_DRAIN=1` itself (`e2e/support/app.ts:229,235` at `b050823d`; read
  at start in an unpackaged app, `M/services/relations/link-runtime.ts:75`, `topic-tree/topic-naming.ts:151`); the
  runner neither adds nor unsets them, and `docs/kpi-f6.md`'s J1/J2/J5/J-idle rows say that link coalescing and
  naming mid-import are drained (gate J's open item 5; T246). J3 and J8 require the Topic overview "ready". **Windows** (BGWIN, `81283b1c`; the owner's standing instruction of
  2026-11-20): every window a step opens goes top-left, below every other window, without focus. The journeys harness
  sets `MEMORA_WINDOW_BACKGROUND=1` on every launch by default (`e2e/support/window-mode.ts`; each `report.json` names
  `config.metadata.journeysWindow: background`), and the runner never sets the opt-out `MEMORA_JOURNEYS_WINDOW=front`;
  any other app start of a step sets `MEMORA_WINDOW_BACKGROUND=1` itself; `firstrun:e2e` and `topics:e2e` open no
  window (an Electron stub), and `npm run screens` and `test:graph-webgl` are offscreen.
- **Cassettes**: `firstrun-hybrid-f6`, `journeys-f6` and `e2e-plos-f6` (O-REC, recorded 2026-11-25, D79; `journeys-f6`
  gained J0's second source in the record pass of 2026-11-26, D82; BASE-J is
  `.cache/f6/orec/basej/20261126T020050Z-orec10/profiles/base` of the main checkout; TP-G, S0 on a
  miss), never written; a
  request-changing merge after O-REC needs a new O-REC, and one that changes J1's or J2's import request a `journeys-f6`
  re-record (spec D18), each before the next run and followed by duty 1. A record take is promoted only with an empty
  void list: since JINSTR (`f93a6a46`) the record summary voids a take on a failed AI call, a job that ran again, or
  work left running, queued or blocked at quit, and exempts only a periodic pass, a job due more than an hour later, a
  model download, the queued jobs of a queue paused before the launch and never touched by it
  (`e2e/support/record-summary.ts`, `classifyLeftoverJobs`) and, since T224 (D79's second deviation), a job left
  blocked `no_model` by a launch whose profile has a later launch in the same run that ended with no job of that type
  pending, blocked or retrying (the base's sign-in launch on an empty profile; `record.json` lists it under
  `setAside` with the launch that cleared it). The journeys record's launches are `base` (twice), `j1`, `j2`, `j3`,
  `j4`, `j8` and `j0-second-source` (J0's second test, FR2's second source on a BASE-J clone; `recordGrep`).
- **Start conditions** (any one refuses the run; no step runs; C5-C8 at the run's start, C1-C4 at the lock instant): C1
  a live `LOCAL_MODEL_BUSY` holder other than the run's line, a Memora Electron not the run's (any Electron of the
  repository, offscreen ones included: on 2026-11-20 F5's journeys refused their slot while the map mockup's offscreen
  capture ran), or a leftover process
  naming the runner worktree (live: started after the last boot and before the lock's mtime; a stale lock goes to `<run
  folder>/stale-lock.txt`; a `nightly:<id>` line whose run has no log line is never stale); C2 load above
  `startLoadThreshold`; C3 free disk under `minFreeDiskGiB`; C4 not on AC; C5 the build failed (red, 3.3 row 1, not a
  refusal); C6 another commit built; C7 HEAD at load not that commit, or `git status --porcelain --untracked-files=all`
  not empty; C8 a newer-file scan of `node_modules` or the sidecar trees not empty, the hidden lockfile's hash or the
  MLX helper's source digest not the commit's, or any digest of the provisioning record (`.cache/models` included) not
  equal, or any run base's ranker validation naming another build than the provisioned helper (refresh 2026-11-20). A
  run that started no step for another reason is refused `no-step-started`. After the tally the run repeats C7
  and C8 (within the run); a difference makes every started tally unmeasured.

#### 3. The verdict function

`verdict(observations, hardEndOverrunFactor) → {verdict, rule, reasons}`, pure and total (T194a).

##### 3.1 Inputs

- **Per gating unit**: state (done, failed, crashed, timeout, interrupted, not-started), exit code, fatal jobs, each
  gating KPI's value (or null) and whether it is in bar, start and end, monotonic running time, its longest
  informational duration (none: U1 does not apply). Crashed: a signal the runner did not send, an app crash, an OS kill;
  interrupted: stopped at the hard end. A step exiting ≠ 0 with every unit report passed observes its last unit with
  that code. 30 s after a step's main process exits, a Memora Electron of the worktree still alive is a **survivor**
  (its last unit fails); then SIGTERM, SIGKILL after 30 s and `pg_ctl stop -m immediate`, recorded.
- **Tally** (every started step, gating or reported): misses (the `misses/*.json` files of the step's own cassette
  copy, or the report's count if larger; a named copy absent → unmeasured), live local misses, live remote tokens,
  real remote rows (`ai_task_runs` on a `remote:<id>` lane, non-loopback base URL, not `cassette-replay`, no
  `cassette.replayed` mark, and succeeded or with tokens or `cost_estimate` above 0) and dollars (their `cost_estimate`
  + `budget_estimate_usd`), read by one read-only sidecar per kept data folder, three tries over 10 minutes; a
  folder still unreadable, or a started journeys step's run folder absent, makes that step's tally unmeasured. The
  journeys' cassette copy is the harness's own per-run APFS clone at
  `<worktree>/.cache/f5/scratch/journeys/<run>/cassettes/<name>/misses/` (`app.ts:256-276` at `b050823d`, `profile.ts:28`) until
  T191's phase parameter; a replay launch fails on any miss it leaves (`launchMissFailure`, `app.ts:368,541` at `b050823d`), so a
  miss is a failed unit, not only a tally miss. A unit with a `waiting_for_decider` skip or a `rankerNotValidated` row
  fails (refresh 2026-11-20, RX-17).
- **Host events** (instant, evidence): sleep (a 30 s heartbeat's wall-clock interval over its monotonic one by 60 s),
  battery, a lost slot, a slot conflict (a foreign Memora Electron with a readable command line), the hard end. Not
  host events: any boot, an OS kill, a foreign signal, a stall, a survivor, a stop by anyone else.

##### 3.2 The unit outcome (first matching row wins)

| Row | A gating unit's observation | Outcome |
| --- | --- | --- |
| U1 | interrupted after running longer than `hardEndOverrunFactor` × its longest informational duration; tEnd := that instant | fail |
| U2 | interrupted (other than U1) or not-started, with no fatal job and no gating KPI out of bar observed before it stopped | unfinished |
| U3 | crashed | fail |
| U4 | fatal jobs above 0 | fail |
| U5 | a gating KPI measured out of its bar | fail |
| U6 | done, exit 0, every gating KPI measured and in bar | pass |
| U7 | anything else (exit ≠ 0 or none, failed, timeout, a gating KPI unmeasured, no readable report) | fail |

h\* = the first host event at which a gating unit had not ended (∞ if none); tEnd(u) = its end (U1: the overrun; an
interrupted U4/U5 unit: the first such observation; never started: its step's end or the hard end); valid(u) = u
fails, or is unfinished with tEnd(u) < h\*. T194a enumerates state × exit × KPI status × fatal jobs × time.

##### 3.3 The run table (first matching row wins)

| Row | Condition | Verdict |
| --- | --- | --- |
| 1 | the build failed (C5), C1 found a leftover process of the runner worktree, or the tally of any started step is above 0 or unmeasured | red |
| 2 | the run refused (C1's foreign holder or Electron, C2-C4, C6-C8, `no-step-started`) | inconclusive |
| 3 | some gating unit u has valid(u) and tEnd(u) < h\* | red |
| 4 | h\* < ∞ | inconclusive |
| 5 | otherwise | green |

Green only when every gating unit passed and the tally is 0; a failure before a host event is red, after one inconclusive.

**3.4 Progress and recovery.** `<run folder>/progress.json` is written by rename (no step; `locked`; each step's id
before it starts). No run starts while a run folder lacks its log line. `run.ts recover <run-id>` (no log line, no live
process) kills C1's leftovers, removes the lock line and appends the line with `recovered: true`: red (rule 1) if a step
started, else inconclusive `no-step-started`; it reads no tally.

##### 3.5 Table-driven cases (T194a, beside one case per row)

Red 1: a miss (hard end during J5; in a reported step); a database unreadable after three tries; a named cassette copy
or journeys run folder missing; a file written into `.cache/models` or the worktree during the run; a recovered run that
started a step (reboot, panic, throw, a hang); a failed build; the runner's own leftover. Red 3: the S0 app a survivor;
the first run exiting 1 with both replays passed; exit 0 with no report; TP-G at 4.4 min under agent load; a replay at
its timeout; J2's test timeout; J-idle past the factor at the hard end; J2's partial report with 3 gestures; a stall
then a J1 failure; a `SlotRefusal` naming an unreadable pid; a KPI unmeasured. Inconclusive 2: load 9; a foreign
Electron at the lock; a dirty worktree; a recovered run with no step. Inconclusive 4: a canceled replayed call at the
hard end with J5 unfinished within the factor; J-idle within the factor at the hard end; a 2 h sleep (a Sleep line in
`pmset -g log`; a closed lid alone is not a host event); a sleep, or
battery, then a J1 failure; a foreign Electron then J5 refused. Green 5: only replayed remote rows; a database read on
its second try; a reported step failed.

#### 4. The run log

- `runs.jsonl` in `run.ts`'s default `--log-dir`, `<main checkout>/.cache/f6/nightly/` (`mainCheckoutRoot`,
  `e2e/support/slots.ts:45-51`): one line per run, written once at its end (or by `recover`) with `O_APPEND` and fsync:
  `{id, kind, commit, startedAt, endedAt, verdict, rule, reasons, recovered, record, recordSha256}`; never edited; a
  torn last line goes to `runs.torn` and the run is recovered. `run.json` (`memora-nightly/v1`, spec 3.8) holds the
  observations, so `verdict()` recomputes each line. `exitPassed(lines, commit)`: two greens, no red on `commit`.

#### 5. Timing, lock and quiet time

##### 5.1 Calibration

| Value | Rule | Written |
| --- | --- | --- |
| step durations, timeouts | longest informational run; timeout twice that, rounded up to 5 min, a timing step never below its bar-implied time | after I-01, revised only from a later informational run's record (one may run on a fix commit); fixed at the final commit |
| registered length L | base + 60 min (base: the longest completed informational run's sum of step durations) | same; published for planning, never a verdict |
| `startLoadThreshold`, `minFreeDiskGiB` | 8; 40 GiB raised to peak use + 10 % *(cal.)* | same |
| `hardEndOverrunFactor` | 1.5 | registered before I-01 |
| `soakStyleShapeGating` | gating iff I-01 ended the soak-style step with its shape and Unsorted in bar with a 10 % margin (in bar and not close, spec 4: mean depth ≤4.05, ≥88 % of internal nodes at 4-9 children, 0 single-child chains, Unsorted ≤1.8 %) | the rule before I-01; its value from I-01 alone, once |

If L passes 9 h the orchestrator speeds steps up before the exit runs; no gating step is dropped or renamed.

##### 5.2 Dates (re-dated 2026-11-20; spec 6.2; night-only machine on working days, owner 2026-11-16 and 2026-11-17)

| Run | Day | Start | Hard end |
| --- | --- | --- | --- |
| I-01 (rehearsal) | the night of Fri 11-27 (after O-L8b, T194b's merge and provisioning from about 20:45) | about 00:30 Sat 11-28 | start + 9 h |
| I-02, I-03 | the nights of Sat 11-28 and Sun 11-29 | about 00:30 Sun 11-29; by 23:30 Sun 11-29 | start + 9 h; I-03 by 08:30 Mon 11-30 |
| exit proof (13-15 h booked [I]; likely 2-4 h at F5's durations [I]) | the final build's night: Wed 12-02 aggressive, Thu 12-03 likely (one night later for the 3D map spike, D49) | about 21:00 | split over two nights if it would pass 08:30 |
| exit-proof rehearsal (never a result; sized on F5's chain, about 2 h [I]) | the night before the final build's night: Tue 12-01 aggressive (after T250's blocks, or with them on the Monday night), Wed 12-02 likely | about 21:00, after that night's merges | it stops at 08:30; items it did not reach run with `EXIT_ONLY` the next night only if the final build's night is unaffected, else the proof is their first run; its defects fixed with tests before the final build |
| X-01, X-02 | one per night after the proof's night (X-01 the proof's own night if the proof ended by 23:15); back to back only on a night before a weekend day | by 23:30 before a working day | each run's start + 9 h, never past 08:30 before a working day |

Provisioning and the real-run controls: the night of Fri 11-27, after O-L8b (the night of Thu 11-26) and T194b's
merge. Gate X and T234: by day on Sat 12-05 (aggressive) or Sun 12-06 (likely; Sat 12-05 evening if the likely path's back-to-back pair of the Fri 12-04 night ends by about 15:00) [I]. Every run starts only on the
owner's go for that night, lid closed with Amphetamine on; a Sleep line in `pmset -g log` makes it inconclusive.
Informational runs build the newest `refactoring` commit. The exit-proof rehearsal runs the proof's script once end to
end on the newest commit (F5's rehearsal of 2026-11-20 found two full-check-only guard tests and BRANCHNULL, which no
per-card check reaches). An inconclusive exit run costs one more night; a red exit
run or exit-proof step about 3-4 working nights (fix, new final build, exit proof, two runs), about 1.5 days on a
weekend [I].

##### 5.3 Lock and quiet time

The run writes `nightly:<run-id> pid <pid> run <run-id>` to the main checkout's `.cache/f2/LOCAL_MODEL_BUSY` at its lock
instant, passes `MEMORA_SLOT_HOLDER=nightly:<run-id>` to every step (T191: the journeys accept it and neither rewrite
nor remove it) and removes the line after its log line. **Quiet time**: from 15 minutes before a run's start until no
`nightly:` holder remains, no agent runs or starts beforehand a test, build, screens, journeys, sidecar or provisioning
that may run then, and nobody edits the runner worktree.

#### 6. The rerun rule and gate X

- A red exit run ends the attempt on that commit: a fix with a test (a runner defect too) makes a new final commit, its
  exit proof, then two new exit runs (`--runs 2` starts no X-02 after a red X-01). An inconclusive one neither counts
  nor breaks: `--runs 2` goes on at once; the orchestrator removes a lasting host cause and launches what is missing.
  On working days the two exit runs are two invocations on consecutive nights, `run.ts --kind exit --runs 1 --commit
  <final>` each; "no red between" is read across them from the run log (gate X's (e) and (f) already read every line
  of the commit), and a red X-01 means no X-02 is launched. `--runs 2` (back to back) is used only on a night before
  a weekend day.
- The final build waits until every red informational run's defect is merged with its test (`docs/kpi-f6.md` lists
  each such run, its card and fix commit). A re-provisioning between exit runs restarts the pair (not a red).
- Gate X: `run.ts gate-x --commit <final>` (T194a's `gateX`): (a) `exitPassed`, (b) each verdict recomputed from its
  record, (c) both greens built it and (d) share one provisioning (`provisioned`, `bases`, `cassettes`), (e) every exit
  run folder of the commit has its line, (f) no line of any kind is red on it, (g) the registered part of its
  `plan.json` (gating step ids and flags, profiles, KPI ids, bars, fatal jobs, `hardEndOverrunFactor`) equals I-01's
  commit's, `soakStyleShapeGating` what I-01's record gives (5.1); a step's command, argv, environment or timeout may
  change, each with a `docs/kpi-f6.md` row (card, commit, reason). The orchestrator checks each red informational run's
  fix is an ancestor, the exit proof's records (E2-E9) name the commit, and `git diff --name-only <final> refactoring`
  shows only T234's docs and, when T232 merged after the final commit, T232's (`rules/*.md`, `STACK.md`,
  `docs/plan.md`, `docs/index.md`, `docs/design/**`, `docs/f6-decisions.md`'s state line), with `npm run check` green
  on T232's commit.

#### 7. Orchestrator duties (commands from the runner worktree; `<f>.ts` = `npx tsx scripts/nightly/<f>.ts`)

| # | Duty | When | Command or checklist |
| --- | --- | --- | --- |
| 1 | Provision | in the night window after O-L8b and T194b's merge, before I-01 (the night of Fri 11-27, 5.2); again after a C8 refusal, a lockfile or `native/` change, a macOS or Node update, or a new O-REC or cassette re-record | `provision.ts` (inputs, run bases, digests in the provisioning record); `provision.ts --check`. It refuses while a nightly run holds the machine (a `nightly:` line in `LOCAL_MODEL_BUSY`, a live or unrecovered run folder, a held run-log lock). The helper comes by route (c), the default since the first real provisioning (2026-11-26; T194c): the main checkout's `native/mlx-helper/.build` cloned, nothing built, accepted only when the main checkout's `native/` has no change (`git status --porcelain native/` empty), the cloned helper is byte for byte the main checkout's, its resource bundles (`*.bundle` beside it, `swift-transformers_Hub.bundle` required) are the main checkout's, the metallib is the 2026-10-13 one and the helper's tracked sources are the same in both working trees (a comparison of the two trees, not a proof of what the binary was built from); the record keeps the helper's sha256, sources, metallib and bundles digests and the main checkout's HEAD. Routes (a) `npm run mlx:build` and (b) `swift build …` stay behind `--helper-route` only (a build's sha256 depends on its folder: a helper built in the worktree is one no base was validated on). Every run base with `rankerRevalidation` is judged as stored: a ranker validated on the provisioned helper carries; one validated on another helper build is re-validated without the app by the product's own model test (`AiService.testLocalModel`: artifact, smoke, 64-pair parity against the install's stored baseline) on the provisioned helper with the worktree's `.cache/models`, under the machine lock, and stored as the app stores it; a failed, cancelled or uncalibrated outcome leaves the base's row as it was and refuses the base; a validation bound to the GGUF runtime refuses (its build is not checked); the record keeps per base the build before and after (`memora-mlx-helper@sha256:<hex>`), whether it ran, its parity (`passed`, `baseline` = no earlier baseline applied, `unchecked`), pairs and duration. O-AB's base is not a plan base and is not provisioned here. BASE-J is provisioned from O-REC's journeys stub base; the soak base's Areas ask is not wired [I] (refresh 2026-11-20). |
| 2 | Launch | a run's start (by 23:30 before a working day; on the owner's go for that night) | check Amphetamine (`pgrep -fli amphetamine`, `pmset -g assertions`) and the last lines of `pmset -g log`, and tell the owner instead of launching when Amphetamine is not holding (`caffeinate` does not stop clamshell sleep, 2026-11-17 04:37); `git checkout --detach <sha>` in the runner worktree, `git status --porcelain --untracked-files=all` empty; then detached: `env PATH=<provisioned node dir>:/usr/bin:/bin python3 -c 'import os,sys; os.setsid(); os.execvp(sys.argv[1], sys.argv[1:])' caffeinate -i -s npx tsx scripts/nightly/run.ts --kind <informational\|exit> --commit <sha> [--runs 1\|2] [--at <hh:mm>]` |
| 3 | Read | after each run ends | `run.md` and the log line; red or inconclusive: diagnose from the kept clones and logs; route a defect to its card (a fix with a test); remove clones of all but the two latest runs |
| 4 | Recover | a run with no log line and no live process | `run.ts recover <run-id>`, then duty 3 |
| 5 | Real-run controls | after provisioning, before I-01 (the night of Fri 11-27, 5.2); in the exit proof if `e2e/**` or the first-run step's files changed since | J1 on a cassette copy missing one entry; one first-run replay on a clone missing one; misses ≥ 1 each (about 30 min) |
| 6 | Post-merge journeys | in the night window after a batch of W3 merges (by day on weekends), at most once a night | J1, J2, J5 and J-idle on the merged commit in the proof worktree; a failure goes back to its card; a miss from an intended import-request change takes a `journeys-f6` re-record (D18) |
| 7 | Exit runs and gate X | the nights after the exit proof (5.2); the proof itself by `.cache/f6/exit/run-proof.sh` (spec D35), written on F5's `.cache/f5/night-1120/run-exit.sh`, `EXIT.md` and `exit-results.json` (`EXIT_DRY`, `EXIT_ONLY`, `EXIT_SKIP`; a Sleep line stops it between items), rehearsed once the night before the final build's night | duty 2 with `--kind exit --runs 1 --commit <final>` on each of two nights (or `--runs 2` before a weekend day); `npm run check` on T232's commit if it merged after the final commit (about 1 h, X-02's night); then `run.ts gate-x --commit <final>` by day and section 6's checklist |

#### 8. Negative controls as tests

`scripts/nightly/negative-controls/`: one fixture and test per control, run by `npx vitest run --config
scripts/nightly/vitest.nightly.config.ts` (independent of the root config) in T194a, T194b, any card touching
`scripts/nightly/` and the exit proof; plain tests, changed in review. T194a: out of bar → fail; dead run → red, rule 1;
stall → no h\*; a token under its contrast minimum → exit 1; 201 raw classes → 201; a parity key removed → a failed
test. T194b, through `run.ts`'s `runOne`: a journeys and a first-run miss → misses ≥ 1; an absent copy, an unreadable
database → unmeasured; a remote row → realRemoteRows ≥ 1; a file changed after the lock → every tally unmeasured; a
missing report, exit 1 with passing replays, a SIGKILL, a survivor → fail.

#### 9. F7: the runner beside the owner's use

- T234 hands over the command (runner worktree; duty 2's prefix less `caffeinate`): `npx tsx scripts/nightly/run.ts
  --kind f7 --nightly --at 23:00 --commit <trial sha> --log-dir <main checkout>/.cache/f7/nightly`. Each night at
  23:00 (wall clock polled each minute; the owner's default hour of 2026-11-16, re-confirmed at F7's start) it runs
  one run on scratch clones, never his library (hard end 08:00), and appends its line, on that commit until restarted
  on a new trial build (after duty 1 if its triggers apply). A run holds `caffeinate -i -s -w <its pid>` from its lock
  to its log line (T194b): the Mac, on AC, stays awake only then; the loop holds none: a Mac asleep at 23:00 skips the
  night (`skipped.txt` if woken after 23:30). He may keep Amphetamine (his way to keep the Mac awake, his words) or
  macOS's "Impedir repouso automático" on, on AC (his choice, done by him; nothing installed, owner Q8); a skipped
  night neither counts nor breaks F7's three consecutive green nights. His Memora open at 23:00 refuses the run (C1,
  inconclusive); opened during a run, its first sighting stops it as at the hard end (D3). Duty 3 reads each line; a
  red goes to F7's triage.

## 4. Ingestion A/B (spec 4.3; D14, D15, D16)

Registered at `9207f945`. Deadline: before O-AB's first arm (the night of Mon 11-23).

### Protocol (spec 4.3)

- **Subject and setup:** D16. One build commit for every arm: the merge that holds T183 and, if O1 called for it,
  T184; the commit, cassette ids and the env lines written into the report before the first arm. Each arm on its own
  fresh scratch clone of `env-g` migrated, under `.cache/f6/scratch/ab/<run>/<arm>/` of the proof worktree.
- **Before A1 (O1, at T182's merge, $0):** the R30 forecast on recorded per-call sizes (T184's condition) and the
  floor pre-estimate (two existing live, unpinned golden-small recordings with equal graph prompt fingerprints
  replayed into scratch databases in replay mode, rec between them by the arms' rule below, or "none"; a cassette-only
  figure is reported, never used); T178 writes the floor threshold, the arm validity rule, the per-root amortization,
  the per-arm caps and the panel prompt.
- **Arms and order:** A1 (live, `MEMORA_AI_CASSETTE=record` into an empty CA1; valid only if CA1 passes the
  `replayable` check) → strip CA1 by the extraction family (`npm run golden:cassette-nonreg` extended mode, onto fresh
  copies) → A2 (stripped copy, `MEMORA_AI_CASSETTE=record`, flag off) → B1 (another stripped copy, record mode, flag
  on, `MEMORA_GRAPH_WINDOW=10500`). Contingency: B2 (second B1 on a fresh stripped copy), A3 (second A2), L2a
  (`MEMORA_GRAPH_WINDOW=7000` + coverage). B2/A3 hold the night of Tue 11-24 (after gate M, about 23:00-01:00), L2a the same night
  after them (about 01:00-02:30) (both slots, at most two other agents).
- **Helper and credential** (refresh 2026-11-20; FU-20, repairs FU-07, RX-16): before A1, O1 and O-AB re-validate each
  `env-g` clone's ranker on the helper of record (before T245's R6M the main checkout's `20153469`, after it R6's;
  `env-g`'s validation names `54c193c0`), by D25's re-validation, and sync the Codex entry from `env-g-m2b` (D18's
  Codex-credential bullet); the arm report names the helper's sha256. An arm with any matching stage skipped for
  `waiting_for_decider`, a decider never available, or 0 note relations where A1 has some, is void and runs again
  once, like any void arm (X7c2's void pass read 29.5 calls per chapter against 36.36); X7N comes from these runs, so
  the same rule covers it.
- **Validity:** each arm's report lists live calls by operation. A live call of `atomic_note_generation`,
  `atomic_note_repair` or a note-layer embedding (operation `note_creation_embedding`, `note_embedding` or
  `note_matching_embedding`) voids the arm (the note layer must be A1's); *Amended 2026-11-21 before A1 (D53, R1): the
  words said "or an embedding", which voids every stripped arm by construction, because re-asked extraction names
  entities and predicates differently and their identity embeddings miss the cassette; other live embeddings are
  expected, counted per operation in the arm report, and the notes digest guard protects the note layer.* Live ranker decide and
  `relation_typing` calls are allowed (timing moves the matching neighbours: in deterministic mode a run decides its
  own notes as they arrive, `golden-runner.ts:72-77`, verified), counted in R30 like any call and reported per arm;
  the notes digest guard stays. A provider incident (stall, open breaker, 429/5xx, retry exhaustion) or a
  `token_limit` stop voids the arm, which runs again once (after a `token_limit`, with the cap doubled; not a provider
  incident); a second void makes the comparison inconclusive. *Amended 2026-11-21 before A1 (D53, R4): a transient
  failure that the record's retry answers is not a provider incident in any arm; each arm report prints
  `recordRetries` (calls, recovered, exhausted, by task) and the final table has a column for it; a lever whose recovered
  retries on `graph_source_chunks` exceed its control's is flagged (information, no gate). D53, R5: A1's replayable rule
  stays (any failed row voids) and the arm report lists failed rows by task and lane beside the void reason.* A1 records with the first-run record retry ported to the
  golden runner (T182), so a transient remote failure is retried in the record, not left as a gap in CA1.
  *Amended 2026-11-21 before A1 (D53, R8): a row on the paid Decisions route (an export row on provider
  `openai-decisions`, a summary or a cassette that counts Decisions tokens) is a hard stop of the whole A/B, never a
  rerun: the report files `paid-route.json` (arm, attempt, rows, tokens; no key), every arm refuses with exit code 6
  while it exists or any filed attempt shows the spend, and no flag clears it; the orchestrator looks at how the route
  was switched on and moves the file aside by hand.*
- **Per-arm cap:** the golden runner refuses a record without `MEMORA_GOLDEN_MAX_TOKENS` and stops at it with
  `token_limit` (`golden-runner.ts:544-546,1593-1596`, verified): 1,200,000 for A1 and 900,000 for A2, B1, B2, A3 and
  L2a (about 1.5× each arm's forecast), written in the report before the arm. The cumulative stop (3.5M) is checked by
  the arm runner before each arm starts.
- **Counting calls:** `ai_task_runs` rows joined to `monitoring_operations` on `ai_task_run_id` (operation,
  `sources`; `DB/schema.ts:1465-1527,1573-1590`, verified), generative operations only (CPC's `classify`: embedding
  and ranker rows excluded, as F3's X7), every row counted (repairs, retries and failed attempts included: each is a
  call). `sources` lists source items (`monitoringRepository.ts:50-54` builds it from `source_items`; an item has a
  parent, `DB/schema.ts:178`; verified). A row naming chapter items (golden-small's 30 sources) is split equally over
  those chapters. A row naming only root items (the link job's typing and source judge, the hierarchy summary, the
  catalog header) is split equally over those roots (a pair call counts ½ to each), then over each root's chapters
  by chunk share (D14). A row with an empty `sources` list is attributed through `ai_task_runs.job_id` to its job's
  source item [I: T182 checks that every generative row resolves], else it is reported and kept out of the fit. R30
  by the per-source fit (D14). Check: |fit(30) −
  direct(Transinformação) × 30/32| ≤ 2.0 calls; outside it, E2 reads the larger of the two and the report says why.
  X7N by today's normalization. R30 of L1 alone, which no arm runs, is computed per source as A2's calls
  outside the summary operations plus B1's summary-operation calls, through the same fit [I: T182 checks that B1's
  summary calls do not depend on the window flag]; the summary operations are `summary`, `summary_map`,
  `summary_reduce` and `hierarchy_summary` (`KP:254,289,331`, `KS:899`, verified); the re-base record names it
  "computed (L1 alone)". After B2/A3, R30 is the mean of B1's and B2's (and recall the mean of the two arms). "No
  lever" is A2's R30 (the A2/A3 mean after the reserves), or A1's when no A2 or A3 arm is valid.
- **Mention recall and precision:** for each source, the entity mentions of A1 (normalized name + type, aliases folded
  through the resolved identity) are the reference; rec(X|A1) = |mentions(X) ∩ mentions(A1)| / |mentions(A1)| and
  prec(X|A1) = |mentions(X) ∩ mentions(A1)| / |mentions(X)|, pooled over sources; the matching rule is written in
  T182's code and test before the first arm. Per-source values reported; relation recall reported the same way.
- **Summary panel:** for each source and hierarchy summary in B1 and A2, three blind Opus 5.5 (high) judges (decision
  21), each seeing only the pair against A1's summary, on "worse / same / better" (order randomized, arm names hidden;
  text only, no AI provider of the product); the judging prompt is frozen in `docs/kpi-f6.md` with the arms. Rule
  (paired): for each summary i judged in both arms, d_i = w_i(B1) − w_i(A2), where w = 1 when the majority of the three
  judges says "worse" and 0 otherwise (a 1-1-1 split counts as "same"); m is the mean of d_i and hw = 1.96 × sd(d) /
  √n. Panel pass: m ≤ 0.05. Panel fail: m − hw > 0.05. Panel inconclusive: m > 0.05 and m − hw ≤ 0.05. After B2/A3 the
  same rule on the pooled d_i. *Amended 2026-11-21 before A1 (D53, R3): a summary present in one arm of a pair and
  missing in the other, in either direction, makes the panel inconclusive and is listed; otherwise the rule above
  (m and its half-width only).*
- **Guards:** notes digest (sorted note texts' hash) equal across A1, A2, B1; 0 failed graph stages (*Amended 2026-11-21
  before A1 (D53, R2): this and the deadline guard below read the lever arm's own counts for a fail; a count above 0 in
  A1 or in a control makes that comparison inconclusive, with a reason naming the arm*); repair + salvage
  share = (repair calls + first answers kept only by salvage) / first extraction calls, per arm, from the arm's
  cassette entries and `ai_task_runs.is_repair`, B1's ≤ A1's + 2 points (`scripts/golden/graph-salvage-share.ts`, which
  T182 reworks: today it selects answers by the old prompt text and reports kept-over-rejected, `:2-4,47,62-64`); 0
  remote deadline failures without a provider incident; B1's entities per source within [0.8, 1.25] × A2's;
  prec(B1|A1) ≥ prec(A2|A1) − 0.05.
- **Verdict:** pass = R30(B1) ≤15 (the B1/B2 mean after the reserves) and recall, panel and guards hold; fail = any
  fails → ladder (L2a once; then L1 alone
  if a panel passed; else no lever); inconclusive = rec(A2|A1) under the floor threshold, or rec(B1|A1) within 1 point
  of rec(A2|A1) − 0.05, or the panel inconclusive → B2 and A3 once, decided on the means (recall) and the pooled pairs
  (panel). Still inconclusive, or a ladder ending above 15 → the automatic resolution of D16 (E2 re-based, owner told,
  exit not held). (a) If A1 is void twice, E2 is recorded "not met at 15, re-based (D16): no valid control" at the
  no-lever R30 that T182's $0 dry run computes on F4's recorded golden-small run (GOLDN2's `ai_task_runs` and
  `monitoring_operations` export, pinned extraction, named as such); the owner is told. (b) An inconclusive L2a counts
  as not holding E3. (c) "A panel held" means a panel pass; panel-inconclusive does not hold. (d) If B1 holds E3 and
  fails only on R30, L2a is skipped and the automatic resolution reads B1's R30. Gate AB settles by Wed 11-25 noon; T211 then
  ships the step the record holds.
- **Spend:** expected 1.4-1.8M Codex tokens (A1 0.6-0.8M, A2 0.4-0.6M, B1 0.35-0.5M; the six stripped operations are
  about 71-73 % of the tokens of F4's GOLDN2 and X7G2 runs, X7-REF 203,789 tokens over 66 chunks,
  `docs/f4-decisions.md:632`), about 2.5-3.4M with B2, A3 and one ladder arm. The 3.5M figure is a harness safety stop:
  a run that reaches it stops at the next arm boundary, and the orchestrator raises the stop and resumes without the
  owner (no ceiling, owner 11-11; `docs/f4-decisions.md:35-38` keeps caps as safety stops only).

### Subject and scope (D16, D15)

E2's bar is a Hybrid bar: the levers act on remote writers only, and the Local preset keeps today's requests (D15).

- **Subject:** golden-small (10 roots, 197 chunks, 30 sources, 160 notes) on a fresh scratch profile cloned from the
  `env-g` base and migrated (gate M rule), golden runner with `MEMORA_GOLDEN_RESET=1`, `MEMORA_GOLDEN_PIN=off`,
  `MEMORA_GOLDEN_TOPICS=deterministic`, `MEMORA_GOLDEN_RELATIONS=live`, `MEMORA_AI_LANES=product`, manifest order, one
  build commit for every arm (map ingestion §3.2). X7-REF's five roots are inside golden-small, so X7N comes from the
  same runs.
- **Scope:** remote writers only. The Local preset keeps 3,500 characters with 12/12 caps (`KGB:28-32`, verified),
  12,000-character summary maps and today's requests: no grammar change, no C4 re-run. The pinned path
  (`MEMORA_GOLDEN_PIN=extraction`, `KGB` `pinnedKnowledgeGraphBatch`) is unchanged, so every golden and E6
  non-regression replay keeps its keys. The exit bar is a Hybrid bar; `docs/kpi-f6.md` says so.

### R30 and the per-root amortization (D14)

- **R30:** the generative calls one 30-chunk source costs. For each golden-small source, calls(source) is counted from
  `ai_task_runs` rows joined to `monitoring_operations` (operation, `sources`; `ai_task_runs` holds neither,
  `DB/schema.ts:1465-1527,1573-1590`, verified), every row a call; a row naming chapter items stays on those chapters,
  a row naming only roots is split equally among them and then by chunk share (section 4.3); a line
  calls = a + b × chunks is fitted over the 30 sources and read at
  30; Transinformação (`transinformacao-esquecimento-destruicao-2025`, one document of 32 chunks, map ingestion §0.7) is
  measured directly and scaled by 30/32 as the check. Per-root calls (typing and the source judge in the root's link
  job; the hierarchy summary and the catalog header) are amortized over the root's chapters by chunk share (a
  chapter of k chunks in a root of K carries k/K of them); T178 registers this rule before O-AB and T182 implements
  it (the choice moves about 42 calls, section 0.8, so it is fixed before any arm). The bar reads "≤15 generative
  calls on R30 *(cal.)*".

### Mention matching

The rule is 4.3's "Mention recall and precision" (above). Its exact normalization and alias folding are written in
T182's `scripts/golden/mention-recall.ts` and its test before the first arm (spec 4.3, T182).

### Arm validity (D16)

- **Arm validity** (registered before A1): an arm is void when a provider incident occurs (a stall, an open breaker, a
  429 or 5xx, retry exhaustion), classified from the call log, or when it stops on its per-arm token cap (4.3); a void
  arm runs again once, then the comparison is inconclusive (A1 void twice: 4.3's no-control rule). Only a deadline
  failure without a provider incident counts against the guard (on 2026-11-11 three of
  four first-run records were void on Codex stalls and breaker refusals, `.cache/f4/RUN.md:894-895`).

### The floor threshold (D16)

- **Inconclusive:** rec(A2|A1) under the registered floor threshold, or rec(B1|A1) within 1 point of the recall bar,
  or a panel whose mean excess of "worse" over 5 points its paired 95 % bound cannot exclude (section 4.3) → B2 and A3
  once, decided on the means (recall; R30 the B1/B2 mean) and the pooled pairs (panel). The floor threshold is 0.85
  unless O1 can replay
  two existing live, unpinned golden-small recordings whose graph prompt fingerprints are equal into scratch databases
  ($0, replay mode; T182 picks the pair or reports none) and compute rec between them with the arms' rule (4.3) below
  0.85; then it is that value − 0.05. A cassette-only estimate (no identity folding) is reported, never used. T178
  writes the value before A1.

*To fill:* O1's floor pre-estimate (rec between the two replayed databases, with the pair named) or "none", and the
floor threshold in force (0.85, or the pre-estimate − 0.05 when the pre-estimate is below 0.85) — the orchestrator,
as T178's registration, from O1's output (`npm run ab:ingestion -- --o1`, at T182's merge, holiday window or the night
of Mon 11-23 [I]), before A1 (O-AB, the night of Mon 11-23). "None" keeps 0.85 (spec 6.1, O1). A cassette-only figure is reported here, never used.

### The panel prompt (frozen)

Written by T178 from 4.3's "Summary panel", which fixes its elements but not its words:
- Items: each source summary and each hierarchy summary judged in both B1 and A2. A pair is A1's summary of the
  item (the reference) and the item's summary from B1 or from A2 (the candidate).
- Judges: three Opus 5.5 judges at high effort (decision 21), each blind and independent: each sees only its pages,
  one pair per page, text only, with no arm, run, model or file name; no AI provider of the product takes part.
- Order: B1's and A2's pairs are mixed in one random order seeded by the arms' build commit sha, which the report
  holds before the first arm (4.3), so the order is fixed before any arm runs and is never re-drawn. "Order
  randomized" (4.3) is read as the order of the pairs: within a pair the reference is always shown first and
  labelled, since the answer is relative to it.
- Answer: one word per pair. The pair's verdict is the majority of the three; a 1-1-1 split counts as "same" (4.3).

The prompt, word for word (the two lines in angle brackets are replaced by the pair's texts):

```text
You are one of three independent judges. Below are two summaries of the same text: a reference summary and a
candidate summary. You do not see the original text, where either summary came from, or the other judges'
answers.

Is the candidate a worse summary than the reference, about the same, or a better one? Answer with exactly one
word: worse, same or better.

Reference summary:
<A1's summary of the item>

Candidate summary:
<the item's summary from B1 or from A2>
```

### Ladder and automatic resolution (D16)

- **Ladder if B1 loses:** an L2a arm (7,000 characters with the coverage contract) once; if it loses or is
  inconclusive, L1 alone, which ships only if B1's (or L2a's) summary panel passed (4.3's panel rule; a
  panel-inconclusive reading does not hold) (L1 changes summaries, which the panel measures); else neither lever
  ships. If B1 holds E3 and fails only on R30, L2a is skipped (smaller windows cannot lower R30) and the automatic
  resolution reads B1's R30.
- **Automatic resolution (OWNER Q1c, signed 2026-11-14; the exit is never held):** if the ladder ends above
  15, or the A/B stays inconclusive after B2/A3, E2 is recorded "not met at 15, re-based (D16)" at the R30 of the best
  step that holds E3 (L2b, L2a, L1 or none: today's about 27; measured by its arm, or for L1 alone computed from A2
  and B1, section 4.3), and that value is F6's exit reading; if A1 is void twice, E2 is recorded "not met at 15,
  re-based (D16): no valid control" at the no-lever R30 of section 4.3. The owner
  is told at once and may restore 15 in F7, as F3 re-based X7 to 45 with the owner (`docs/f3-decisions.md:288-291`,
  "quality first"). Gate X reads that record.

### Result: run OAB-1121 (Sat 2026-11-21, holiday window)

Build commit `c4c1430a`; helper `7c390032…`; writer route openai-codex/gpt-5.6-luna; golden-small, 30 sources; records
under `<proof worktree>/.cache/f6/ab/OAB-1121/` (the proof worktree `memoraeterna-f6-proof`, detached at the build
commit). Every arm ran once, exited 0, with 0 record retries, 0 failed calls and an equal notes digest (`fb3a32e1…`).

| Arm | Window | Valid | R30 | X7N | Live tokens | Entities | Repair and salvage share | Report |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| A1 (records CA1) | off | yes | 25.83 | 37.1 | 625,712 | 581 | 0.3861 | `A1/report.md` |
| A2 (control) | off | yes | 26.63 | 37.7 | 445,203 | 588 | 0.3861 | `A2/report.md` |
| B1 | 10,500 | yes (exported again, D53 R10) | 10.78 | 25.2 | 376,693 | 565 | 0.0000 | `B1/report.md` (`report.void-1.md` kept) |
| L2a | 7,000 | yes | 13.76 | 27.5 | 395,985 | 635 | 0.0364 | `L2a/report.md` |

Cumulative live tokens 1,843,593 of the 3,500,000 stop; no paid route; B2 and A3 not run (no inconclusive reading).

| Comparison | Floor rec(A2\|A1) | Recall against the bar 0.6058 | Precision against 0.5980 | Entities per source | Panel (26 items, 3 blind judges) | R30 against 15 | Reading |
| --- | ---: | ---: | ---: | ---: | --- | ---: | --- |
| B1 against A2 | 0.6558 (LOW against 0.85) | 0.5112 (fails) | 0.5257 (fails) | 0.961 × | pass (4 worse for B1, 4 for A2) | 10.78 (holds) | fail: E3 |
| L2a against A2 | 0.6558 (LOW) | 0.5749 (fails) | 0.5260 (fails) | 1.080 × | pass (6 worse for L2a, 5 for A2) | 13.76 (holds) | fail: E3 |

**Verdict (the tool's, by the registered ladder): red.** Neither window size holds E3: both cut the calls under E2's
bar with summaries the panel reads as equal to the control's and with full coverage (42 and 55 windows, 0 coverage
repairs, 0 unaccounted passages), but the entities they extract agree with the reference's less than a second
no-lever run does. The best step that holds E3 is **L1 alone** (one-call summaries on the remote route; computed R30
**23.01**, fit against the direct check 21.41 scaled, within 2; premise "B1's summary calls do not depend on the
window" checked against L2a). **E2: not met at 15, re-based (D16) at R30 23.01** (the automatic resolution the owner
signed on 2026-11-14; the exit is not held). T211 ships L1 alone as the default; the windowed extraction and the
identity regroup stay off behind the DEV knob.

What the reading does not say: the floor is low (two no-lever runs agree on 66 % of entities, where the registration
expected 85 %), so the recall and precision bars sit on a noisy base; they measure agreement with the per-chunk
reference, not whether the windowed entities are worse. A direct judgment of entity quality was not registered and
is a candidate for F7, with the windowed lever's saving (R30 10.78, 40 % fewer live tokens) as its prize.

Deviations, all recorded in `docs/f6-decisions.md` D53: the arms ran from a proof worktree with one validated master
clone seeding every arm clone; the master's ranker was re-validated by one ordinary DEV start; B1's export was read
again by the corrected instrument (R10: the coverage proof reads the window receipts; B1's void report is kept);
L2a's export and both panels were read by that same corrected tool (commit `349a9b7f` and later) from the main
checkout with `--root`; three launches of B1 were refused before anything was written (an app window of a capture
run was open) and relaunched on fresh clones.

## 5. Visual acceptance bars (spec 4.4)

Registered at `9207f945`.

Gate V1; design §4.2-§4.5 and each §5.x "Acceptance"; map visualizations §5.2. The design record is
`docs/design/f6-visualizations.md` (T179).

| Id | Bar | How |
| --- | --- | --- |
| A1 | Names ≥7:1; coloured words and meta ≥4.5:1 on their worst ground; marks ≥3:1, except the dial's 13-40 leaders, whose bar is ≥2:1 on every band (D21, A12); the Árvore's dashed direct-notes outline is a mark with no exception (≥3:1 on every cell step in both themes, T213) | token rules (T197); the contrast sampler on the captures (T221) judges a chart's tagged marks (`data-contrast-mark` inside a `data-contrast-drawing` root) against what they are painted on; a chart's root and its key swatches (`data-contrast-key`, each with a label of its own) are counted, not judged, and held to the exact record of `scripts/screens/contrast-ceilings.json` (the journeys count the same per place, `e2e/j-idle.ceilings.ts`); the Árvore's dashed outline and path bar also by `scripts/contrast/map-blocks.test.ts`; the Dial's, SmallDial's and branch graph's own marks are not read by the sampler yet (D69; amended 2026-11-22 before I-01, D48) |
| A2 | Zero label overlaps; no cut name except the stated "…" cases | LabelBoard debug output on the density fixtures |
| A3 | Kind and band readable in greyscale and deutan/protan; moved vs stay ribbons in the alluvial | three blind Opus 5.5 judges (decision 21) each name kind and band of three sampled dots per capture (and moved vs stay for three sampled ribbons); pass = the majority correct on every capture |
| A4 | Every chart has a list/table twin with the same numbers | test plus capture |
| A5 | One tab stop per chart; arrows by structure; drawn focus ring ≥3:1 | `--focus` captures; the T221 focus sampler |
| A6 | Reduced motion: no transition | the reduced-motion capture run |
| A7 | Deterministic: two renders byte-identical (dial, Ramo, Árvore, alluvial) | unit test on the SVG string |
| A8 | Dial first paint ≤100 ms at 40; Ramo ≤100 ms at 300 rows; Árvore hoist ≤100 ms at ENV-C | screens timing log *(cal.)* |
| A9 | The headline is true for the data (template filled by the chart's own numbers) | unit test per template, 5 locales |
| A10 | Two critics ≥4 on useful, beautiful, intuitive, professional, colour and composition | the critics' notes in the capture folder |
| A11 | Composition (design §4.2-§4.3): the chart ≥70 % of the figure on its tighter axis, no empty band >25 %, headline ≤2 lines, "Como ler" one line at 1440 and two at 960, inspector 320 at compact; hit areas ≥24 px, Esc and Space as §4.3, the live region on focus and selection only | a layout-output unit test plus the captures |
| A12 | The card's design §5.x "Acceptance" list, item by item (§5.1 leaders ≤140 px and, at 13-40, ≥2:1 on every band, outer ring ≥400 px at ≤12, marks ≥8 px, every mark on its ring, spokes ≥1.5 px, arcs 6 px, no leader crossing a leader or passing over a mark; §5.2 no part under 16 px alone and none unnamed, every grown part prints "+N" and is cell-1 or cell-2, printed "+N" and notes of a row's parts sum to the row, the areas' "+N" to the kicker, the headline's topic is a row, rows plus rolled topics equal the kicker's count, names ≥7:1 on every step, the sheet height filled, in the dark capture a reviewer names the headline's area by colour alone; §5.3 selected note never cut, every arc ends at a row naming its kind, "sugerida" above its phrase, arcs fanned (bulges ≥5 px apart per side), centred on the root, no empty quadrant >25 %; §5.5 no label under a ribbon or bar, the kind word reserves its width, "Nada muda até você aplicar…" beside Aplicar) | a unit test on the layout output where measurable, a capture otherwise; the V1 notes tick each item |

## 6. Atlas gate (D12)

Registered at `9207f945`.

- The Atlas gate is frozen in `docs/spikes/atlas-f6.md`, written by T228 in its own commit before any run (D12; the
  gate design §5.4 pre-registers). No Atlas lens in F6 either way (D12).
- The sigma 4 spike's go rule (D13: a hack deleted and captures equal within a pre-registered tolerance) and its
  tolerance are registered by T229 in `docs/spikes/sigma4-f6.md` before its run.

## 7. Removal scope and "Kept, not legacy" (D29)

Registered at `9207f945`.

- **Pre-registration:** `docs/kpi-f6.md` gets a "Removal scope" section generated from the same list with sizes, the
  commit at which it was frozen, and the rule "until the tag the list may grow; after the tag entries may be added with
  a reason line, never removed; `mode` flips once, in T210"; and a "Kept, not legacy" section (section 1.1). A
  drift-guard test asserts the doc's tables equal the module.

### Removal scope

Rule (D29): until the tag the list may grow; after the tag entries may be added with a reason line, never removed;
`mode` flips once, in T210.

Filled by T181 (chain link 2). The tables between the markers are generated from `scripts/legacy/legacy-scope.ts`
(`npx tsx scripts/legacy/legacy-scope.ts --write-doc`, or `--markdown` to print them) and `scripts/legacy/doc-sync.test.ts`
fails when they differ from the module; edit the module, never the tables. `knowledge.browseLibrary` has no entry: F5's
T158 deleted it (`8a4e37d9`, D29's refresh of 2026-11-20). `npx vitest run scripts/legacy` runs the scope check (today's
importers in pre-removal mode, every finding a failure in post-removal mode), the reachability test and this guard.
The list was written at `56716b46`; the frozen commit (the list's `frozenAt`, the tag's commit) is written by the
orchestrator at O-TAG.

<!-- legacy-scope:removal-scope:start -->

Mode: `post-removal`. Frozen at: `7b45c9bb5a69bf1c2a9878e1f1507008be2e00cf`.

**Modules** (13 files, 5170 lines):

| Path | Lines | Removed by | Reason |
| --- | --- | --- | --- |
| `apps/desktop/src/renderer/components/ImportView.tsx` | 2470 | T208 | the old import screen (F5 D32), replaced by T202's rebuild |
| `apps/desktop/src/renderer/components/StructureReview.tsx` | 796 | T208 | ImportView's structure step |
| `apps/desktop/src/renderer/components/ProcessingPlanPicker.tsx` | 305 | T208 | ImportView's plan picker; `defaultProcessingPlan` is re-pointed for `add-model.ts` and `source-controller.ts` |
| `apps/desktop/src/renderer/components/ManualContentComposer.tsx` | 278 | T208 | ImportView's manual text composer |
| `apps/desktop/src/renderer/components/SourceMetadataPreview.tsx` | 127 | T208 | ImportView's and StructureReview's metadata preview |
| `apps/desktop/src/renderer/components/CreatorFields.tsx` | 126 | T208 | ImportView's and StructureReview's creator fields |
| `apps/desktop/src/renderer/components/ManualContentComposer.test.tsx` | 74 | T208 | the own test of a deleted module |
| `apps/desktop/src/renderer/components/StructureReview.test.tsx` | 85 | T208 | the own test of a deleted module |
| `apps/desktop/src/renderer/components/inbox/use-inbox-total.ts` | 14 | T206 | dead: no importer (reachability) |
| `apps/desktop/src/renderer/components/inbox/inbox-badge.ts` | 60 | T206 | dead: imported only by `use-inbox-total.ts` and its own test (reachability) |
| `apps/desktop/src/renderer/components/inbox/inbox-badge.test.ts` | 94 | T206 | the own test of a deleted module |
| `packages/db/src/repositories/knowledgeGraphDashboardRepository.ts` | 461 | T207 | the old Knowledge Graph's read; no product reader since T157 (two DB verify scripts and a sidecar test call it) |
| `packages/db/src/repositories/knowledgeGraphDashboardRepository.test.ts` | 280 | T207 | the own test of a deleted module |

**IPC channels** (2):

| Key | Channel | Removed by | Reason |
| --- | --- | --- | --- |
| `changesPendingCounts` | `app:changes:pending-counts` | T207 | no renderer caller (handler `changes-ipc.ts:27`) |
| `aiTaskRouteSet` | `app:ai:task-routes:set` | T207 | no renderer caller (handler `M/ipc.ts:478`) |

**Preload entries** (2):

| Name | Removed by | Reason |
| --- | --- | --- |
| `changes.pendingCounts` | T207 | no renderer caller (`P/index.ts:429`) |
| `ai.setTaskRoute` | T207 | no renderer caller (`P/index.ts:994`, `S/ipc.ts:1989`) |

**Identifiers** (6):

| Name | Removed by | Reason |
| --- | --- | --- |
| `createKnowledgeGraphDashboardRepository` | T207 | the repository above, reached through the `@app/db` barrel |
| `aiParameterCapabilitiesInputSchema` | T207 | its channel and preload member left with T166 (`S/ipc.ts:1229`) |
| `AiParameterCapabilitiesInput` | T207 | the type of the schema above (`S/ipc.ts:1622`) |
| `_legacyPrivacy` | T207 | unused parameters (`ai-service.ts:1470,1521`) |
| `isVisibleAutomation` | T207 | the v1 half of `S/settings-registry.ts`: no caller outside the file |
| `visibleAutomationSettings` | T207 | the v1 half of `S/settings-registry.ts`: no caller |

**Schema fields** (1):

| Name | Removed by | Reason |
| --- | --- | --- |
| `sourceDetailSchema.graph` | T207 | no renderer reads it since F5's T157 (`S/ipc.ts:1074`) |

**i18n keys** (90, listed key by key in `scripts/legacy/legacy-scope.ts`; removed by T209), by namespace:

| Namespace | Keys |
| --- | --- |
| `intake.*` | 50 |
| `processing.*` | 9 |
| `shell.*` | 1 |
| `structure.*` | 30 |

sha256 of the sorted keys, one per line: `b53139f1b301187d8306302307445cba19be42c2223c9d1f46be84b01299ba9a`.

**i18n prefixes:** none.

**Tables** (2):

| Name | Removed by | Reason |
| --- | --- | --- |
| `claims` | T210 | Q20 signed 2026-11-14 (D31): dropped by 0068 after its readers |
| `claim_entity_links` | T210 | Q20 (D31): dropped with `claims` |

**Columns** (3):

| Name | Removed by | Reason |
| --- | --- | --- |
| `atomic_note_source_links.claim_id` | T210 | the link to `claims` (`DB/schema.ts:1760`) |
| `ai_profile_sets.privacy_mode` | T210 | writes stopped by T172 (`DB/schema.ts:1382`) |
| `ai_profile_tasks.fallback_policy` | T210 | writes stopped by T172 (`DB/schema.ts:1410`) |

**Environment names** (1):

| Name | Removed by | Reason |
| --- | --- | --- |
| `MEMORA_LEGACY_WIPE` | T207 | read by nothing; listed only in DEV conflict lists |

**Reachability allowlist** (30; renderer modules that `R/main.tsx` does not reach and that are not legacy):

| Pattern | Reached by | Reason |
| --- | --- | --- |
| `apps/desktop/src/renderer/**/*.screen.tsx` | screens | screen modules (the screens tool's entries) |
| `apps/desktop/src/renderer/**/{*-,}screen-{frame,parts,copy,fixtures}.{ts,tsx}` | screens | the frames, parts, copy and fake data that screen modules share |
| `apps/desktop/src/renderer/workspace/screen-locale.ts` | screens | the screens' locale (`screenTranslator`) |
| `apps/desktop/src/renderer/workspace/panel-body-stand.tsx` | screens | the screens' panel stand (`PanelBodyStand`, OVF-3): a page that lives in a panel is mounted by its `*.screen.tsx` in the bounded body chain PanelFrame gives it, so a capture never outgrows its page |
| `apps/desktop/src/renderer/workspace/screen-variant.ts` | screens | the screens' fixture variant (`screenVariant`, T201): a surface's `*.screen.tsx` reads the capture harness's variant through it (T212's dial and small dial first) |
| `apps/desktop/src/renderer/settings/sections/general/section-screen.tsx` | screens | the Settings sections' screen frame |
| `apps/desktop/src/renderer/**/*-fixtures.{ts,tsx}` | screens | the fake data of screen modules |
| `apps/desktop/src/renderer/workspace/surfaces.ts` | screens | the surface registry the screens tool reads |
| `apps/desktop/src/renderer/components/ui/primitives-sheet.tsx` | screens | the primitives sheet that `primitives.screen.tsx` draws |
| `apps/desktop/src/renderer/components/ui/context-menu.tsx` | screens | a vendored primitive (F5 D2) drawn on the primitives sheet; no product surface uses it yet |
| `apps/desktop/src/renderer/components/ui/primitives-forms.tsx` | screens | the forms gallery that `primitives-forms.screen.tsx` draws (T198) |
| `apps/desktop/src/renderer/workspace/panels/import/screen-variant.ts` | screens | the import screens' fixture variant (T202): only `*.screen.tsx` modules read it |
| `apps/desktop/src/renderer/components/viz/{viz-primitives-sheet,announcer,backdrop,chart-frame,focus-ring,how-to-read,readout,sparkline}.tsx` | screens | T200's visualization primitives and their gallery sheet, drawn by `viz-primitives.screen.tsx`; the app reaches the primitives when the dial, tree and diff cards land (T212, T213, T216) |
| `apps/desktop/src/renderer/components/viz/{font-metrics,headline,label-board,scales}.ts` | screens | the measure, wording, label placement and scales the sheet lays out with (T200) |
| `apps/desktop/src/renderer/components/viz/__fixtures__/round3-dial.ts` | screens | the sheet's sample data, the design record's round-3 dial (T200) |
| `apps/desktop/src/renderer/components/viz/{chart-cursor,motion}.ts` | tests | viz primitives no surface uses yet: the keyboard cursor and the motion helpers (T200); the chart cards wire them |
| `apps/desktop/src/renderer/components/viz/__fixtures__/dangling-words.ts` | tests | test data for the label wrap's function-word rule (T200) |
| `apps/desktop/src/renderer/workspace/destinations/map/relations/__fixtures__/canvas-marks.ts` | tests | the notes view's marks as the canvas would draw them, shared by the names and collisions property tests (T214, FULLW) |
| `apps/desktop/src/renderer/workspace/destinations/map/relations/__fixtures__/fake-sigma.ts` | tests | a Sigma stand-in for the branch canvas's elastic-drag DOM tests (F7, the owner's request of 2026-12-10) |
| `apps/desktop/src/renderer/workspace/panels/import/composer/__fixtures__/textarea-dom.ts` | tests | a test DOM's text field that keys and pastes reach as in the app, shared by the composer's and the Markdown editor's tests (T236) |
| `apps/desktop/src/renderer/components/viz/index.ts` | nothing | the viz primitives' public index, written for the chart cards; nothing imports it until T212, T213 or T216 does (the entry then goes) |
| `apps/desktop/src/renderer/components/ui/{primitives-controls,primitives-settings,primitives-feedback}.tsx` | screens | the controls, settings and feedback galleries their `*.screen.tsx` draw (T199) |
| `apps/desktop/src/renderer/components/ui/{gallery-format,primitives-controls-copy,primitives-sheet-copy,use-gallery-load}.ts` | screens | what the primitives galleries share: sample copy per language, formatters and the load helper (T199) |
| `apps/desktop/src/renderer/components/ui/{meter,number-field,slider,table,text-field,toggle-switch}.tsx` | screens | T199's primitives, drawn on the galleries; the app reaches them when T219 moves the Settings kits and the chart and import cards land (the entry then matches nothing and goes) |
| `apps/desktop/src/renderer/workspace/test-dom.ts` | tests | the DOM of renderer tests that press keys or wait on timers (STACK.md, linkedom) |
| `apps/desktop/src/renderer/lib/fake-app-events.ts` | tests | the test double of the app event bus |
| `apps/desktop/src/renderer/settings/sections/general/test-kit.tsx` | tests | the shared kit of the Settings section tests |
| `apps/desktop/src/renderer/workspace/test-panels/*.panel.tsx` | tests | the panel the panel-stack tests register; not a surface of the app |
| `apps/desktop/src/renderer/**/*-fixture{,s}.ts` | tests | test fixtures |
| `apps/desktop/src/renderer/workspace/palette/omni-latency.ts` | tests | the Cmd-K latency probe of `e2e/cmdk-latency.spec.ts` (reported in each run, D26) |

**Watch list** (1; reported only, never removed by the list: the reachability check names each if it ends up orphaned):

| Path | Reason |
| --- | --- |
| `apps/desktop/src/renderer/lib/cover-cache.ts` | reached only through ImportView at writing; the rebuilt composer reads it (`W/panels/import/Composer.tsx`), so it stays |

<!-- legacy-scope:removal-scope:end -->

### Kept, not legacy

Each kept shim or decision with its file and reason (spec section 1.1; D30 for the IPC entries), from `keptNotLegacy`.

<!-- legacy-scope:kept:start -->

| Kept | File | Reason |
| --- | --- | --- |
| AI route mapping | `apps/desktop/src/main/services/ai-route-mapping.ts` | it changes routing for profiles whose class routes are unset (spec 1.1) |
| Prompt legacy fingerprints | `apps/desktop/src/main/services/prompt-runtime.ts` | data compatibility of `prompt_revisions.legacy`/`legacy_key` |
| Matching settings migration | `packages/domain/src/matching-settings-migration.ts` | reads settings saved before matching settings v2 (settings, benchmark tools) |
| Obsidian layout migration | `apps/desktop/src/main/services/obsidian-layout-migration.ts` | a live feature: Settings v2 drives it |
| Obsidian wiki retire report | `apps/desktop/src/main/services/obsidian-wiki-retire.ts` | Settings › Integrations shows its report (`ObsidianRetiredReport`) |
| Obsidian review helpers in the flat folder | `apps/desktop/src/renderer/components/ObsidianWikiCard.tsx` | only `DeliveryProgress`, `ObsidianFailedFiles`, `ProjectionDiff` and `isFailedFile` are left, read by the live `ObsidianReview`; the card part is gone (F5), so a move is a rename, not a removal |
| `similarity_debug_*` tables | `packages/db/src/schema.ts` | written in debug mode, read by `matchingEvaluationRepository` (F5 PR12) |
| Route tables `ai_task_profile_routes`, `ai_profile_tasks` | `packages/db/src/schema.ts` | the route fallback reads them (spec 1.1) |
| `processing_batches` table | `packages/db/src/schema.ts` | ingestion writes it; only its `ingestion.listBatches` reader died (F5's T166) |
| `atomic_note_status` values `pending_review`, `approved` | `packages/db/src/schema.ts` | still read; PostgreSQL drops an enum value only by recreating the type |
| `aiTaskRouteSchema` | `apps/desktop/src/shared/ipc.ts` | `ai.listTaskRoutes` and `lib/writer-route.ts` read it after `ai.setTaskRoute` goes |
| `monitoring.detail` | `apps/desktop/src/preload/index.ts` | the owner's answer to Q2 (D30): kept, gains a Diagnostics caller (T203 part b) |
| `knowledge.deleteSource` | `apps/desktop/src/preload/index.ts` | D30: the Source panel's delete action calls it (F5) |
| `ai.disconnectOpenAiCodex` | `apps/desktop/src/preload/index.ts` | D30: Settings › AI's provider row calls it (F5) |
| The empty Help menu | `apps/desktop/src/main/application-menu.ts` | role `help` with no items is macOS's menu-search menu; `application-menu.test.ts` pins it (T207) |

<!-- legacy-scope:kept:end -->

## 8. Exit registrations E1-E9 (spec 4.1)

Registered at `9207f945`.

| Id | Exit bar (`docs/plan.md:970-973`) | Method | Data | Command | Pass / fail / inconclusive |
| --- | --- | --- | --- | --- | --- |
| E1 | Two consecutive green measurement runs on the final build, scratch profiles (owner, 2026-11-15, D48) | D25-D26; `exit-runs.md` 3, 4, 6 | ENV-G, ENV-F, ENV-C, soak-style, FR2 fresh clones of the run bases; BASE-J a fresh clone of O-REC's journeys stub base; the seeded replay | `npx tsx scripts/nightly/run.ts --kind exit --runs 1 --commit <final>` on each of two nights (`--runs 2` only before a weekend day), detached (`exit-runs.md` 7, duty 2; refresh 2026-11-20, EXR-03) | Pass: `exitPassed` on the final commit (two green exit runs, no red between them), read at gate X with each exit run's verdict recomputed from its record and both runs having built the final commit (`exit-runs.md` 6). Fail: a red exit run ends that attempt: a fix with its test, a new final build, the exit proof and two new exit runs. Inconclusive: an exit run that neither counts nor breaks; the next runs at once. |
| E2 | ≤15 generative calls per reference chapter | D14 R30 fit (per-root calls amortized by chunk share); X7N reported | golden-small A/B arms (B1 or the ladder step) | `npm run ab:ingestion -- --report` | Pass: R30 ≤15.0 *(cal.)* with E3 holding. If the ladder ends above 15 or the A/B stays inconclusive after B2/A3: "not met at 15, re-based (D16)" at the best E3-holding step's R30 (measured, or computed for L1 alone, 4.3; "no valid control" at the no-lever R30 if A1 is void twice), which gate X reads; the owner is told (Q1c) and the exit is not held. |
| E3 | Note quality within 5 % (knowledge quality with notes fixed, D16, Q1b) | rec(B1\|A1) vs rec(A2\|A1); precision and entity-count guards; three-judge summary panel; guards | same arms | same | Pass: recall, panel and guards hold. Fail: any holds not → ladder. Inconclusive: 4.3's rule → B2/A3 once. |
| E4 | Lenses ship with their design | gate V1 per card, V2 at T233 | T201's named fixtures, live U2 profile (the stub base of O-REC's `journeys-f6` record run, overviews recorded, with a list file `.cache/f6/u2/<card>-screens.json` from F5's `night-1118/u2c-screens.json`, 31 screens; `MEMORA_LIVE_SCREENS=<absolute list file>`; refresh 2026-11-20) | `npm run screens -- --check --contrast`, live-screens | Pass: V1 scores ≥4 (or T233's V2 ≥4 for a card merged after the escalation, D1), A-bars of 4.4 met, 0 contrast failures. Fail: T233's V2 below 4 after the escalation; F6 slips (gate X). |
| E5 | Legacy removed | scope test in post-removal mode, reachability test (with its screen-only graph), 0068 verify | the tree at the exit commit; sidecar | `npx vitest run scripts/legacy`; `npm run db:f6-drop:verify -w @app/db` | Pass: both tests green, verify exit 0, `tsc -b` and `typecheck:scripts` clean. Fail: any listed module, channel, entry, key, table or column present. |
| E6 | Full check and e2e on the post-removal and final build | D35 | built app, F6 journeys cassette | `npm run check`; `npm run journeys` ×2; `firstrun:e2e --replays 2`; `topics:e2e -- --lane-timeout 45` (`e2e-plos-f6`); screens `--check --contrast`; `db:seed:verify`; `npm run db:f6-drop:verify -w @app/db`; the read-back spec twice | Pass: every command exit 0, journeys green twice with `retries: 0`. |
| E7 | Design system: raw palette, pt-BR, AA | ratchet; accent tests; contrast | the tree | `npm run ratchet`; `npx vitest run packages/i18n`; `npm run contrast` | Pass: `rawPaletteClasses` ≤200 (expected 0), `rawColourClassesAll` 0 outside the allowlist, `arbitraryFontSizes` 0, `windowDialogs` 0, accent tests green in all namespaces, 0 contrast failures. |
| E8 | Calibration: label export and dry run | T225 read-back spec; T227 report | J5 clone; scratch clones of ENV-F, ENV-G, ENV-C | `npm run journeys -- --grep readback` twice [I: T225 confirms the harness selector]; `npm run labels:export`; `npm run recal:dry-run` | Pass: the read-back spec green twice by day and in the exit proof, each F4 D29 kind exported, the report written (reported, decision 29). |
| E9 | Typed config and the trial guide | T190's enumeration test; guide proof | the tree; a fresh folder outside the repository | `npx vitest run <T190's config tests>`; the guide's command (T231's proof, again in the exit proof on the final build) | Pass: every constant of D34's four groups is read from its config module (`untypedTunables` reported); the guide's command opens an empty pt-BR first run on the final build. |

## 9. Reported values (spec 4.5)

Registered at `9207f945`.

X7N (expected about 26); per-source recall; the summary panel's "better" share; the windowed p50/p99 latencies; the
Atlas gate numbers (record); the sigma 4 spike's diff and hack deletions (record); the recalibration proposal; the
`rawColourClassesAll` series; `productLinesOver200`; the undo rate proxy; rename drift; Ask, locate and Cmd-K p95; the
Inbox count cost; each run's durations per step. From the soak-style day's `scripts/soak/report.ts` (refresh
2026-11-20; repairs FU-09, FU-17): R4's naming line (re-asks of first calls by bucket shape/bounds/quality, first-try
rejections by kind, `rejectedFirst`/`rejectedFinal`, `sameAsParentHidden`, `reasksBy`); R2's `coverage.undecidedPairs`
beside the failed jobs; the Areas jobs' outcome and repair calls. The soak-style day is the first live run of the
local writer with R1's, R5's and R7's call grammars; R5's change to the local naming request has had no replay on a
real local model since `topics:e2e` moved to the Hybrid route (2026-11-20); I-01 reads these lines first. The Cmd-K
longest wait (FU-19, T193). **Comparison marks** (refresh repairs 2026-11-20): any note-yield, Areas or naming value
of a Local-preset run compared with a reference measured before F5's R7 (the note call states `callContract`,
`atomicNotesCallSchema`), R1c (`topicAreasCallContract`) or R5 (`topicNamingCallContract`) is marked "grammar
narrowed" (R7) or "call grammar" (R1c, R5) beside the value, as `docs/f5-decisions.md:979` requires for R7 (R5 at
`:938`, R1 at `:952`, R7 at `:967`); the F4 and E1 references predate all three, and F5's soak rows ran at an
effective temperature of 0.7. A Local-preset value compared with a reference measured before T245's R6M (2026-11-20)
is also marked "text assembly (R6)" (D51): invalid_json and repair rates drop partly because the helper no longer
loses characters.

**SOAK24B R3b (T244), recorded 2026-11-21: not shipped (D52).** Gate `.cache/f6/t244/gate/report.md` (code head
`695b8470` on `worktree-t244-build`, helper `memora-mlx-helper@sha256:7c390032…`, 01:17 to 03:51 -03, no sleep, no
errored call, 0 Codex tokens). Failed: Codex-3+ (S 72.0 % against U 80.8 % on 125 prompts, bar −7 points) and B5'
(forbidden judged related S 17 against U 13 of 80, bar U + 2; expected judged related S 84 against U 58 of 124).
Passed: G-SR 0 same_root refusals over 1,617 S calls; McNemar-3+ re-asks 5 against 104 of 250 (p 1.58e-30); R-3+ both
seeds; B1' call wall S/U 1.192 (3+-source) and 1.106 (all 300); B4' 71.3 % against 73.3 %; m4b 94 against 63 of 125;
P3-agree 59 of 63; B7. Reported: undecided 3+-source pairs S 0 and 1 against U 42 and 45; first-pass clean 98.4 % and
97.6 % against 60.0 % and 56.8 %; P3 Codex U1 1, S1 4; S1 = U1 on 175 of 175 one-plus-one prompts. The local judge
keeps today's shape; the F7 triage entry is D52's last paragraph.

**SOAK24B C4 / R6 (T245), recorded 2026-11-20.** Graph: on the soak's failed job the old helper (`20153469`) gave
invalid_json 3 of 3 with the quote dropped before `<`; the new helper 0 of 3 (G2b on the build `f242c618` of the same
sources: 3 of 3 parse and need no repair at 1,020 input tokens; the two `<` sources 14 of 14 and 2 of 2; a mechanism
proof, not a rate). The 19 controls at temperature 0 are byte-identical between the two helpers. **Helper of record
after R6M: `memora-mlx-helper@sha256:7c390032d09e420fdfbff1749ed1bc95483b6c41b0e615294a8d05100c814fe1`** (the main
checkout, built by D25's route (b) with no download; metallib `b17a6b40…eae14` of 2026-10-13); 64-pair ranker parity
max |delta| 0 against the baseline build `54c193c0`; cancel p95 18.2 ms (bar 200 ms). A build's sha256 depends on its
folder, so each checkout's build has its own; before any step that ranks, the binary's sha256 is compared with the
helper that step's base was validated on. The closed records `docs/kpi-f5.md` (R6 "waits for the helper's rebuild")
and `docs/kpi-f4.md` (C4) stay as written; D51 and this paragraph carry the outcome.

## 10. Placeholders filled later

Registered at `9207f945`.

### Backups and the tag (D32)

- **Backups (orchestrator, O-TAG), from clones:** for each reference base (ENV-G, ENV-F, ENV-C, the soak-style base
  `env-g-local-m2b` [I: O-TAG confirms the folder]): the base stopped; an APFS clone into
  `.cache/f6/scratch/backup/<name>/` (PostgreSQL may never start on `.cache/profiles/*`, Appendix A); a `pg_dump` in the
  desktop backup format taken from the clone; restored into the restore tool's scratch cluster
  (`.cache/f0/scratch-f6-backup-<name>/`, the only root `scripts/db/scratch-cluster.ts:134-150` accepts, verified) by
  T181's `scripts/legacy/backup-references.ts` and compared:
  `backupKeyTables` (`M/services/backup-verifier.ts:19-29`: sources, documents, chunks, notes, three embedding tables,
  settings, profile sets) plus the row counts of `claims`, `claim_entity_links`, `atomic_note_source_links`,
  `atomic_note_relations`, `relation_events`, `topic_placements`, `change_sets` and the AGE vertex and edge counts per
  label (the verifier's list covers none of what 0068 destroys); then `runMigrations` on the restored copy to the F6
  head proves the dump upgrades. The cold copy is `cp -c` of the stopped base. Paths, counts and hashes go into
  `docs/kpi-f6.md`. Kept until F7 closes. O-TAG also reads, on each restored copy, the latest `topic-areas` job's
  `status` and `repairRevision` and the ranker's `decideValidation.runtimeBuild`, and writes them into `docs/kpi-f6.md`
  (refresh 2026-11-20, repairs FU-08; D25's Areas note); the soak-style base's backup keeps its
  `local-models/mlx-qwen3.5-9b-4bit` folder (FU-17).
- **The tag** `f6-pre-legacy-removal` on the commit just before F6's first deleting commit: after T180 (keeper moves)
  and T181 (scope list) merge and before T206; kept until F7 closes; pushed only on the owner's request
  (`RULES.md:86-87`; the owner approved the tag, `docs/plan.md:184-186`).

**O-TAG, done Sat 2026-11-21 (the backups 00:21 to 00:26 -03, the tag 04:20 -03).** The four bases were backed up
with `npx tsx scripts/legacy/backup-references.ts --all` (a clone, a dump, a cold copy, a restore of the dump into a
scratch cluster, `runMigrations` on the restore, counts and fingerprints compared); every base reads `ok`, 0 problems.
Each base's files are under `.cache/f6/scratch/backup/<name>/` (`clone/`, `dump/memora-backup-<time>/database.dump`,
`cold/`, `result.json`), the restores under `.cache/f0/scratch-f6-backup-<name>/` (left stopped), the logs under
`.cache/f6/otag/`.

| Base | Sources / chunks / notes (clone = restore) | Differences | Fingerprints (source before, clone, source after, cold) | `runMigrations` on the restore | Areas job | Dump sha256 |
| --- | --- | --- | --- | --- | --- | --- |
| ENV-G (`env-g`) | 30 / 197 / 160 | 0 | equal (`b5af509136b5…`) | 56 → 68 (ok) | succeeded, not_due, repair revision 1 | `c35415025c53…` (11,914,672 bytes) |
| ENV-F (`env-f`) | 82 / 82 / 138 | 0 | equal (`3670910d6419…`) | 56 → 68 (ok) | succeeded, not_due, repair revision 1 | `ff0ae48d3e7a…` (15,013,747 bytes) |
| ENV-C (`env-c`) | 800 / 18,632 / 18,632 | 0 | equal (`ae4f8bcfe338…`) | 56 → 68 (ok) | succeeded, rejected, repair revision 1 | `3fe28249eb28…` (556,493,851 bytes) |
| soak-style base (`env-g-local-m2b`) | 30 / 197 / 160 | 0 | equal (`333572262225…`) | 60 → 68 (ok) | succeeded, not_due, repair revision 1 | `c87598671f35…` (12,024,290 bytes) |

The tag `f6-pre-legacy-removal` is on `7b45c9bb5a69bf1c2a9878e1f1507008be2e00cf` (the merge of T202, the commit before
this record; local only, pushed only on the owner's request). The removal scope is frozen at that commit
(`scripts/legacy/frozen-scope.json`).

### Rollback recipe (D32)

- **Rollback recipe** (recorded in `docs/kpi-f6.md`): revert the range T206 … T210 on `refactoring` (0068 has no down
  step); restore the four backups into `.cache/f6/scratch/`; re-provision the run bases (`exit-runs.md` 7, duty 1);
  the informational runs resume on the reverted build, and the exit runs run on the new final commit. The trial guide
  says that this build refuses to open the DEV profile while a migration is pending (F5 D25,
  `M/services/dev/default-profile-guard.ts:10-18`); upgrading it needs the owner's explicit
  `MEMORA_ALLOW_DEFAULT_PROFILE_UPGRADE=1` (`rules/architecture.md:114-115`), follows a verified backup
  (`rules/data.md:55-56`) and drops `claims` there; its rollback is that backup or F4 Q9's `dev-database-pre-f4` cold
  copy (`docs/plan.md:993-995`).

The tag's commit is `7b45c9bb5a69bf1c2a9878e1f1507008be2e00cf`; the four backups are
`.cache/f6/scratch/backup/{env-g,env-f,env-c,env-g-local-m2b}/` (the table above). The range stays named by its cards,
T206 … T210 (D32).

### Calibrated values after I-01 (`exit-runs.md` 5.1)

| Value | Start value | Calibrated value |
| --- | --- | --- |
| Step durations and timeouts | D25's durations *(cal.)* (section 3) | each unit's longest duration over I-02 and I-03 (`longestInformationalMs` in `plan.json`; the two runs differ by under 4 s per step) and a timeout of twice that, rounded up to 5 min: 5 min for prepare, ratchet, contrast, parity, replay (147 s), s0 (28 s), s0-evaluate, envc, soak-report, j1 (107 s), j2 (114 s), j5 (12 s), omni, cmdk (97 s); 10 min for tpg (156 s) and replay-undo (153 s); 15 min for jidle (397 s); 160 min for firstrun (78.2 min, both replays); 245 min for the soak (120.1 min) |
| Registered length L | — | 279 min (base 218.7 min, I-02's sum of step durations, the longer of the two completed runs by 10 s; + 60) |
| `startLoadThreshold` | 8, written after I-01 (`exit-runs.md` 5.1) | 8 (the three starts read 3.0 to 3.9) |
| `minFreeDiskGiB` | 40 GiB *(cal.)* | 40 GiB: a run's clones took about 7 GiB (free at start 138.4 GiB before I-02, 131.5 before I-03, a provisioning between them), so peak use + 10 % stays under the start value |
| `hardEndOverrunFactor` | 1.5 | fixed: registered before I-01 |
| `soakStyleShapeGating` | the rule of section 3 | **false** (reported, never gating): decided by I-03, the first informational run whose record decides it (`decideSoakStyleShapeGating`; I-01 was recovered and I-02 read the soak-style lines missing): 60 % of 5 internal nodes at 4-9 children against the rule's ≥88 %; mean depth 1.75, 0 single-child chains (I-02's own end state, read by hand from its report: 100 % of 5, mean depth 2.31, Unsorted 1.52 %: five internal nodes do not hold a share steady) |

Filled Fri 2026-11-27 (D85) from I-02 and I-03, both run in the night of Thu 11-26, in one scripts-only commit with
`scripts/nightly/plan.json`; revised only from a later informational run's record; fixed at the final commit
(`exit-runs.md` 5.1; spec 3.8). I-03 (`3289b457`) read green (rule 5): every gating unit passed, the tally 0, no host
event, in 3 h 41 min.

### Red informational runs and their fixes (`exit-runs.md` 6)

| Run | Card | Fix commit |
| --- | --- | --- |
| I-01 (`85a6cb4c`; recovered, stopped by the orchestrator during the soak) | T194b (the runner): every step through `tsx` died at `listen EINVAL`, the steps' `TMPDIR` under the run folder making a Unix socket path of 107 bytes (macOS allows 103); the launch before it died at `spawnSync sysctl ENOENT` (the runbook's PATH) | `e2fa207e` (a short `TMPDIR` per run and a start refusal when a socket would not fit; the host readers' PATH), with tests |
| I-02 (`e2fa207e`; all 19 steps ran) | T194b (the runner and its plan): `s0-evaluate` could not read the connection file and the worktree lacked F3's freeze record; the soak report read INCONCLUSIVE for want of a power record and its lines were compared with the wrong profile name | `2b9d9535` (`connectionFileText`; the input `f3-freeze`) and `3289b457` (`report.ts --power-record`; the read's `soakProfile`; the Cmd-K read's profile), with tests; `s0-evaluate` and the soak report proven by hand on I-02's kept data before I-03 |

One row per red informational run, written by the orchestrator after each, before the final build.

### Step changes after I-01 (`exit-runs.md` 6; spec 3.8)

| Card | Commit | Reason |
| --- | --- | --- |
| T194b | `e2fa207e` | every step's `TMPDIR` is `<worktree>/.cache/f6/tmp/<run-id>` instead of `{run}/tmp` (a socket path must fit under it) |
| T194b | `2b9d9535` | the plan's inputs gain `f3-freeze` (`.cache/f3/freeze/frozen.json`, read by `s0-evaluate`); no command changes |
| T194b | `3289b457` | `soak-report`'s argv gains `--power-record`; its read names `soakProfile` `nightly2h`; `cmdk`'s read names the clone `env-c-cmdk` |
| calibration | D85 (the commit that writes this row) | every step's timeout is twice its longest informational duration, rounded up to 5 min (the table above), and each unit's `longestInformationalMs` is written |

One row per change of a step's command, argv, environment or timeout after I-01, written by the orchestrator with each
such change (a defect card's step fix with its test, or a calibration).

### Ingestion A/B rulings added before A1 (D53, section 4)

- *Amended 2026-11-21 before A1 (D53, R6):* R30 counts calls on remote generative lanes. Rows on a local lane (local
  reranking, embeddings) are not in R30, as in X7 and in today's figure of about 27. "Counted in R30 like any call"
  applies to a decide or `relation_typing` call when it ran on the remote lane. The arm report keeps listing the local
  rows per task.
- *Amended 2026-11-21 before A1 (D53, R7):* `mixedRows` (rows that name chapters together with a single-document root,
  attributed to the chapters) is printed by O1 and by every arm report. O1's reading must show 0 on the reference run;
  otherwise the orchestrator decides the attribution before A1.
- *Amended 2026-11-21 before A1 (D53, R9):* O1 read `mixedRows` 44 of 1,774 calls on the reference run. The
  attribution stays as `scripts/golden/r30.ts` counts it: such a row goes to the chapters only. Every registered figure
  was produced by that rule, every arm is counted by it alike, and it errs against the lever. `mixedRows` stays printed
  per arm and is compared between a lever arm and its control when the report is read (information, no gate).

### O1's reading (2026-11-21, $0; `.cache/f6/ab/o1/o1.md`, `o1.json`, `o1.log`)

- Reference: F4's GOLDN2 (golden-small, pin extraction, started 2026-10-24T09:21:43Z), exported read-only from a
  scratch clone of its database: 30 source items, 28 holding chunks, 195 chunks, 1,774 calls, 511 entities.
- No-lever dry run on that recorded run: R30 41.04 (E2 would read 41.04, fit), X7N 51.4, unresolved rows 0, mixed
  rows 44.
- **R30 forecast of L1 + L2b: 21.93 per 30-chunk chapter, above 14.5, so T184 runs** (windows of 10,500 characters at
  chunk boundaries over the recorded chunk sizes; the recorded coverage-repair rate 0.4158; one summary call per
  chapter within the product's 24,371-character budget, else map and reduce; every other recorded call kept; model
  check at 3,500 characters: 98 modelled first graph calls against 101 recorded).
- Floor pre-estimate: **none** (one live, unpinned golden-small recording with a database exists, LIVE-R1 of
  2026-11-18; a pair needs two), so the floor threshold in force is **0.85**.

### Exit section (T234)

**F6 closed on Sat 2026-11-28 at gate X (D89).** Final commit: `7e3dcc86e9e06f2d017cf073dd86ad4fb1d5de37` (the last
commit before the exit proof; on `origin/refactoring`). Exit commit: the commit that writes this section, documents
only after the final commit (`exit-runs.md` 1). Everything below was measured on the final commit unless a row names
another.

#### The runs (E1)

Every run of the runner, from `.cache/f6/nightly/runs.jsonl`; the two exit runs are the last two lines. Each built its
commit in the runner worktree and ran the 19 steps of `scripts/nightly/plan.json` on fresh clones with the F6
cassettes.

| Run | Kind | Commit | Start → end (-03) | Length | Verdict | Reasons | Record sha256 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| I-01 | informational | `85a6cb4c` | Thu 11-26 20:13 → 11-26 20:29 | 0 h 15 min | red (rule 1) (recovered) | recovered: the run died after step soak started | `031d9d66c67f…` |
| I-02 | informational | `e2fa207e` | Thu 11-26 20:34 → 11-27 00:16 | 3 h 41 min | red (rule 3) | s0-evaluate: U7 fail at 2026-11-27T00:57:25.983Z; soak-report: U7 fail at 2026-11-27T03:00:12.602Z | `134f64281c33…` |
| I-03 | informational | `3289b457` | Fri 11-27 00:28 → 11-27 04:10 | 3 h 41 min | green (rule 5) | every gating unit passed, the tally is 0, no host event | `a60f521ad1c4…` |
| I-04 | informational | `32786d47` | Fri 11-27 04:19 → 11-27 08:01 | 3 h 41 min | green (rule 5) | every gating unit passed, the tally is 0, no host event | `bccfeeaa4bb3…` |
| **X-01** | exit | `7e3dcc86` | Sat 11-28 14:43 → 11-28 18:25 | 3 h 41 min | **green** (rule 5) | every gating unit passed, the tally is 0, no host event | `a9a7706e85d0…` |
| **X-02** | exit | `7e3dcc86` | Sat 11-28 18:25 → 11-28 22:07 | 3 h 41 min | **green** (rule 5) | every gating unit passed, the tally is 0, no host event | `174ebc34213f…` |

The two exit runs ran back to back by day on a Saturday, started at 14:43 -03 with `--runs 2 --hard-end 23:30`, on the
owner's word of that day that the Mac stayed idle all weekend (D89; `exit-runs.md` 5.2 plans night windows for working
days). In both: 19 steps started and ended, every gating unit passed, the tally is 0 (no cassette miss, no live local
call, no remote token, no real remote row, no dollar; nothing unmeasured), no host event, no stall, on mains power, 3
h 41 min. The two share one provisioning. No test, build or measured run of the orchestrator ran beside them. macOS's
Time Machine backup copied through both runs and through the exit proof (phase "Copying" from 10:44 -03, about one
core; read with `tmutil status` at 19:37 and 22:07): the runner does not count it as a host event, the load at each
run's start read 4.7 against `startLoadThreshold` 8, and every timed KPI of X-01 and X-02 sits beside I-03's and
I-04's below.

The gating KPIs of the green runs (each value against its registered bar; an exit run is green only when all of them
are within):

| KPI | Profile (step) | Bar | I-03 | I-04 | X-01 | X-02 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| `reachability.tree` | env-c (envc) | =100% | 100 | 100 | 100 | 100 |
| `topicsOnPath.tree` | env-c (envc) | =0 | 0 | 0 | 0 | 0 |
| `pollers` | tree (ratchet) | =0 | 0 | 0 | 0 | 0 |
| `rawPaletteClasses` | tree (ratchet) | <=200 | 0 | 0 | 0 | 0 |
| `unsorted.replay` | replay (replay) | <=2% | 0.03 | 0.03 | 0.03 | 0.03 |
| `shape.replay.meanDepth` | replay (replay) | <=4.5 | 3.54 | 3.54 | 3.54 | 3.54 |
| `shape.replay.fanOutInTarget` | replay (replay) | >=80% | 85.64 | 85.64 | 85.64 | 85.64 |
| `shape.replay.fanOutLowestSeed` | replay (replay) | >=75% | 78.72 | 78.72 | 78.72 | 78.72 |
| `shape.replay.singleChildChains` | replay (replay) | =0 | 0 | 0 | 0 | 0 |
| `churn.replay` | replay (replay) | <=3% | 2.55 | 2.55 | 2.55 | 2.55 |
| `firstrun.replay1.minutes` | fr2 (firstrun) | <=10 | 6.39 | 6.47 | 6.47 | 6.11 |
| `firstrun.replay2.minutes` | fr2 (firstrun) | <=10 | 6.06 | 6.12 | 6.13 | 6.1 |
| `reachability.tree` | env-f (s0) | =100% | 100 | 100 | 100 | 100 |
| `topicsOnPath.tree` | env-f (s0) | =0 | 0 | 0 | 0 | 0 |
| `matching.heldOutFound` | env-f (s0-evaluate) | >=27 | 27 | 27 | 27 | 27 |
| `matching.forbiddenFound` | env-f (s0-evaluate) | =0 | 0 | 0 | 0 | 0 |
| `tpg.minutes` | env-g (tpg) | <=4 | 2.75 | 2.76 | 2.76 | 2.76 |
| `reachability.tree` | env-g (tpg) | =100% | 100 | 100 | 100 | 100 |
| `topicsOnPath.tree` | env-g (tpg) | =0 | 0 | 0 | 0 | 0 |
| `reachability.tree` | soak-style (soak) | =100% | 100 | 100 | 100 | 100 |
| `topicsOnPath.tree` | soak-style (soak) | =0 | 0 | 0 | 0 | 0 |
| `undoDrill` | soak-style (soak-report) | pass | pass | pass | pass | pass |
| `e1.blocked` | soak-style (soak-report) | =0 | 0 | 0 | 0 | 0 |
| `jobs.stuck` | soak-style (soak-report) | =0 | 0 | 0 | 0 | 0 |
| `quarantine.share` | soak-style (soak-report) | <=1% | 0 | 0 | 0 | 0 |
| `import.gestures` | base-j (j2) | <=2 | 2 | 2 | 2 | 2 |
| `j5.verdict` | base-j (j5) | pass | pass | pass | pass | pass |
| `jidle.uncaused` | base-j (jidle) | =0 | 0 | 0 | 0 | 0 |

The reported KPIs of the same runs:

| KPI | Profile (step) | Bar | I-03 | I-04 | X-01 | X-02 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| `unsorted.tree` | env-c (envc) | <=2% | 0.06 | 0.06 | 0.06 | 0.06 |
| `shape.tree.meanDepth` | env-c (envc) | <=4.5 | 3.68 | 3.68 | 3.68 | 3.68 |
| `jobs.stuck.db` | env-c (envc) | =0 | 0 | 0 | 0 | 0 |
| `inbox.countMs` | env-c (envc) | reported ms | 0.78 | 0.72 | 0.76 | 0.71 |
| `ratchet.exitCode` | tree (ratchet) | reported | 0 | 0 | 0 | 0 |
| `reachability.replay` | replay (replay) | =100% | 100 | 100 | 100 | 100 |
| `undoDrill.exactShare` | soak-style (soak-report) | reported % | 100 | 100 | 100 | 100 |
| `e1.exposure` | soak-style (soak-report) | reported | 105 | 109 | 108 | 107 |
| `unsorted.soak` | soak-style (soak-report) | <=2% | 0.53 | 0 | 1.6 | 1.18 |
| `shape.soak.meanDepth` | soak-style (soak-report) | <=4.5 | 1.75 | 2.18 | 1.81 | 1.78 |
| `shape.soak.fanOutInTarget` | soak-style (soak-report) | >=80% | 60 | 80 | 100 | 60 |
| `shape.soak.singleChildChains` | soak-style (soak-report) | =0 | 0 | 0 | 0 | 0 |
| `soakStyle.hostSleeps` | soak-style (soak-report) | reported | 0 | 0 | 0 | 0 |
| `undo.replay.exactShare` | replay (replay-undo) | reported % | 100 | 100 | 100 | 100 |
| `renameDrift.replay` | replay (replay-undo) | reported % | 3.56 | 3.56 | 3.56 | 3.56 |
| `omni.question.p95` | env-c (omni) | reported ms | missing | missing | missing | missing |
| `omni.search.worstKind.p95` | env-c (omni) | reported ms | 34.4 | 34.3 | 34.28 | 33.99 |
| `cmdk.p95` | base-j (cmdk) | reported ms | 54.1 | 52.4 | 54.8 | 55.1 |
| `cmdk.longestInterKeyWait` | base-j (cmdk) | reported ms | 399.7 | 390.8 | 333.5 | 415.4 |
| `cmdk.keysWaitedOver1s` | base-j (cmdk) | reported | 0 | 0 | 0 | 0 |

The reported KPIs carry no bar that gates (`soakStyleShapeGating` is false since I-03, the table of calibrated values
above): the soak-style tree of five internal nodes read 60 %, 80 %, 100 % and 60 % of them at 4-9 children in the four
green runs of the same plan. `omni.question.p95` reads "missing" in every run by construction (the bench has no
question queries; its reason line says so); the search line beside it is the reading.

#### Gate X's reading (`exit-runs.md` 6)

`npx tsx scripts/nightly/run.ts gate-x --commit 7e3dcc86e9e06f2d017cf073dd86ad4fb1d5de37`, from the runner worktree,
on Sat 2026-11-28 at 22:07:53 -03, after X-02's line was in the run log and the runner had ended:

```text
(a) ok   greens X-01, X-02
(b) ok
(c) ok
(d) ok   one provisioning: X-01, X-02
(e) ok
(f) ok
(g) ok
gate X: passed
```

Exit code 0. (a) both exit runs passed; (b) each verdict recomputed from its record; (c) both greens built the final
commit and (d) share one provisioning; (e) every exit run folder of the commit has its line; (f) no line of any kind
is red on it; (g) the registered part of `plan.json` equals I-01's commit's.

The orchestrator's part of the checklist:

- Each red informational run's fix is an ancestor of the final commit: `e2fa207e` (I-01), `2b9d9535` and `3289b457`
  (I-02), by `git merge-base --is-ancestor`.
- The exit proof's records name the final commit: `.cache/f6/exit/20261128T143347Z-proof/EXIT.md` ("commit:
  7e3dcc86…; tree clean at the start"; its TREE and GUIDE items print the same hash).
- `git diff --name-only 7e3dcc86 refactoring` lists only T234's documents (`docs/kpi-f6.md`, `docs/plan.md`,
  `docs/f6-decisions.md`, `docs/index.md` and `docs/f7-guia-do-teste.pt-BR.md`). T232 merged before the final commit
  (`85ef69fb`, D87), so no `npm run check` on a later commit of its own is owed.
- The registered part of `scripts/nightly/plan.json` equals that of I-01's commit `85a6cb4c` (gate X's line (g)); the
  step changes after I-01 are the four rows of "Step changes after I-01" above.
- The two exit runs share one provisioning record (`provisionedAt` 2026-11-28T17:40:53.581Z, the provisioning of
  14:38-14:43 -03 at the final commit); nothing was provisioned between them.

#### E1-E9 at the exit

Every "proof" reading is an item of the exit proof `.cache/f6/exit/20261128T143347Z-proof` (Sat 11-28, 11:33:47 to
14:37:00 -03 on the final commit, clean tree, 39 items, none skipped, its heartbeat with no gap, HEAD unmoved;
`EXIT.md`, `exit-results.json` and one log per item). Its last lines: "red among the E-bar items: none; red among the
reported rows (D35): TOPICREAD".

| Id | Result | Reading at the exit | Evidence |
| --- | --- | --- | --- |
| E1 two green exit runs | **met** | X-01 and X-02 green (rule 5) on the final commit, no red between them, one provisioning; gate X's lines above. The runner's negative controls: 471 tests passed, 6 skipped (`tally-sql` and `ranker-revalidation-real`, the two files that need their gated real data); the two real-run controls read red as a control must (J1 on a cassette copy missing one entry: 1 miss, the spec failed; one first-run replay on such a copy: exit 1, 1 miss) | `.cache/f6/nightly/runs.jsonl`, `X-01/run.json`, `X-02/run.json`; proof items NEGCTL, CTLJ1, CTLFR |
| E2 ≤15 generative calls per chapter | **not met at 15, re-based (D16) at R30 23.01** | run OAB-1121 (section 4): both window sizes hold the calls bar (R30 10.78 and 13.76) and fail E3; the best step that holds E3 is L1 alone, computed R30 23.01, which T211 ships as the default. By the automatic resolution the owner signed on 2026-11-14 the exit is not held; his confirmation (keep 23.01 or restore 15) is an F7 item | section 4, "Result: run OAB-1121"; D55 |
| E3 quality within 5 % | **met at the shipped step** (L1 alone) | the summary panel passes for both windowed arms against the control (26 items, three blind judges); the windowed extraction fails recall (0.5112 and 0.5749 against 0.6058) and precision on a low floor (0.6558 against the registered 0.85) and stays off behind the DEV knob | the same |
| E4 lenses ship with their design | **not met at V2; written as it reads by the owner's ruling** | gate V2 after the escalation, on palette B's last scored pass (a craft critic and a first-time reader, lowest axis of each): the dial 4 / 4 and Explore 4 / 4; Árvore, Ramo, the Grafo's branch scope, the side panel and the coexistence of topic and relation colours 3 / 3; Home's strip 3 / 3, then rebuilt and not scored again. Both critics: "V2 at the bar: no". The A-bars that are numbers hold: 0 contrast failures on the five screens items (468 captures each, 0 failures) and on the live captures of the two real libraries (48 of 48 and 51 of 51). The registered consequence ("F6 slips") is set aside by the owner's words of 2026-11-27, "Se ainda não passar anota e continuamos", and by his choice of palette B on 2026-11-28; what is left is D88's list, for the review after his tests | D84, D86, D87, D88; proof items SCRPD960, SCRPD1440, SCRPL960, SCRPL1440, SCRED960 |
| E5 legacy removed | **met** | `npx vitest run scripts/legacy`: 54 passed, 4 skipped (the four cases that exist only before the scope is frozen); `db:f6-drop:verify`: ok on a sidecar and on an ENV-G clone, 69 migrations; `npx tsc -b` and `typecheck:scripts` clean | proof items LEGACY, F6DROP, F6DROPP, TSC, TSCSCRIPTS |
| E6 full check and e2e | **met** | `npm run check` exit 0: 1,223 test files and 17,262 tests passed in the parallel suite (3 files, 17 tests skipped), the timed file 3 of 3 alone after it, contrast passed; the build with the sandbox preload line; journeys twice: 20 passed, 1 skipped (`live-screens`, which runs only with a list file), 0 unexpected, 0 flaky, `retries: 0`, 0 misses each, Cmd-K p95 from key to paint 54.6 and 55.6 ms against 100; `firstrun:e2e --replays 2`: E6 PASSED twice, 5:40 + D 0:25 = 6:05 and 5:41 + D 0:25 = 6:06 against 10:00, 0 misses; `topics:e2e`: E6 PASSED, 843 served, 0 misses; the five screens items; `db:seed:verify`: 69 migrations; the read-back spec twice (E8) | proof items CHECK, BUILD, TSCE2E, JOURNEYS1, JOURNEYS2, FR, TE, SEEDVERIFY |
| E7 design system | **met** (after `7e3dcc86`) | the ratchet: `rawPaletteClasses` 0 (bar ≤200; 1,854 at the metric's first record), `rawColourClassesAll` 0, `arbitraryFontSizes` 0, `windowDialogs` 0; `packages/i18n`: 78 of 78, identical-to-English values pt-BR 77, es 63, fr 221, it 87, none off the allowlist; `npm run contrast`: 500 AA pairs (250 per theme) plus 8 registered exceptions, tightest margin 7.05:1, 0 runtime-opacity uses left. The first proof of the day read this bar green with `arbitraryFontSizes` at 4 and is void (D89) | proof items RATCHET, I18N, CONTRAST |
| E8 calibration | **met** | the read-back spec green twice, each on its own journeys run's J5 clone, and inside both journeys runs; `labels:export` wrote the three exports (ENV-G 21,218 bytes, ENV-F 70,554, ENV-C 76,177); `recal:dry-run` wrote its report (`memora-recal/v2`, no proposal: reported, decision 29) | proof items READBACK1, READBACK2, LABELS, RECAL; section 11 |
| E9 typed config and the guide | **met** | the config tests: 114 of 114 (`untypedTunables` 26, reported); the guide's command on the final commit with a fresh folder outside the repository: the window seen in 6.0 s, the profile created under that folder, no download line in the app's log | proof items CONFIG, GUIDE |

E4 is the one bar F6 leaves unmet with nothing put in its place. E2's re-base is the registered resolution. Both go
to F7 as items (below).

The ratchet at the exit, for the record: `rawPaletteClasses` 0, `rawColourClassesAll` 0, `arbitraryFontSizes` 0,
`windowDialogs` 0, `rendererSetIntervals` 0, `rendererPollLoops` 0, `productLinesOver200` 118, `untypedTunables` 26,
`ruleLines` 847 of 900.

#### F5's benches as reported rows (D35)

No E-bar reads these. Each is the exit proof's reading beside F5's exit (`docs/kpi-f5.md`, `81283b1c`).

| Bench | F5's bar | F5's exit | F6's exit (proof of 11-28) | Reads |
| --- | --- | --- | --- | --- |
| OMNI, Cmd-K service p95 | ≤60 ms on ENV-C and ENV-G | 25.3 and 2.4 ms; SEED30K 122.1 ms with its EXPLAIN gate failed, reported only | 25.2 and 2.3 ms, EXPLAIN passed on both; SEED30K 121.5 ms, EXPLAIN failed, reported only (F5's decision of 2026-11-16) | as F5 |
| C3, Ask candidates p95 | SOAKDB ≤176 ms, CORP ≤500 ms | 32.67 and 160.36 ms | 32.77 and 157.11 ms, 69 migrations on both | within |
| S4A, `notes.page` and neighbourhood on SEED30K | ≤5 ms; depth 1 ≤20, depth 2 ≤50 ms | 3.44; 1.77 / 2.49 ms | 3.55; 1.85 / 2.58 ms | within |
| S4B, `objects.locate` on SEED30K | ≤50 ms | 0.75 ms | 0.71 ms | within |
| BRANCH, `relations.branch` p95 | ≤150 ms expected | root 71.8 ms ENV-C, 4.4 ms ENV-G | root 70.2 and 4.0 ms, EXPLAIN passed on both | within |
| WEBGL, canvas frame p95 | ≤33 ms expected | 12.9 ms | 11.8 ms over 120 frames | within |
| TOPICREAD, topic reads on the 30,000-note seed | tree ≤20, page ≤50, shape ≤100 ms, three arms | tree 4.4 / 4.0 / 3.9; page 20.6 / 20.8 / 20.4; shape 49.7 / 44.3 / 13.2 ms | tree 6.03 / 5.97 / 5.49; page 22.55 / 23.79 / 23.30; **shape 97.92 / 102.5 / 71.85 ms** (all-new / rebuild week / stable) | **over on one arm of the shape read** (below) |

**`topics.shape` since the Map counts notes.** The shape read's p95 was read four times on 11-28, on four commits
that do not differ in this read:

| Reading | Commit | all-new | rebuild week | stable |
| --- | --- | ---: | ---: | ---: |
| F5's exit (2026-11-20) | `81283b1c` | 49.73 | 44.26 | 13.19 |
| rehearsal 2 | `71b330df` | 98.42 | 101.05 | 70.44 |
| rehearsal piece | `57f27632` | 97.05 | 101.11 | 73.06 |
| proof 1 (void for E7's miss, D89) | `efa0a332` | 100.34 | 115.44 | 74.01 |
| proof 2 (the exit proof) | `7e3dcc86` | 97.92 | 102.5 | 71.85 |

The cause is `b2f893cc` (merged `0a9f231f`, 2026-11-26, D84): `topics.shape` counts notes under the predicate Home and
the Grafo use, not placed items, which costs one more set-based statement per shape read; the cost was registered
then. The bench makes 21 shape calls per arm, so this p95 sits next to the slowest call (proof 2's rebuild week: p50
29.5 ms, max 102.7 ms). `topics.tree` and `topics.page` keep their bars in every reading (at most 6.1 ms against 20
and 23.8 ms against 50), and the bench's check "no sequential scan of topic_placements, atomic_notes or
atomic_note_relations" passes in every arm of every reading. A cheaper plan needs an index on `supersession_status`,
which is a migration: a new migration at the exit would have cost BASE-J, the cassettes' bases and the runner's
provisioning, so none was made. **The owner on 2026-11-28, shown proof 1's and proof 2's numbers: "102 contra 100 pode
passar".** The row is reported as it reads, the 115 included; the index is a candidate for the review stage after his
tests.

#### What F6 hands to F7 (gate T inputs, spec 1.2)

| Gate T needs | From F6 |
| --- | --- |
| F6's exit met and legacy removed | this section: E1 and E5-E9 met, E3 met at the shipped step, E2 re-based by D16, E4 not met at V2 and written by the owner's ruling |
| Two consecutive green exit runs on the final build | X-01 and X-02 on `7e3dcc86e9e06f2d017cf073dd86ad4fb1d5de37` |
| Full check and e2e green | E6 above |
| The clean-install first run green on the final build | the proof's two replays (6:05 and 6:06 against 10:00) and both exit runs' `firstrun.replay1.minutes` and `firstrun.replay2.minutes` |
| A restore-verified backup of the reference profiles | "Backups and the tag (D32)" above: the four bases under `.cache/f6/scratch/backup/`, each restored and compared; the tag `f6-pre-legacy-removal` on `7b45c9bb` (local, kept until F7 closes) |
| The trial guide, its start command proven on a scratch path | `docs/f7-guia-do-teste.pt-BR.md` with the final commit's hash written in; E9's proof on the final commit. Its second reserved line, the trial worktree's folder, is gate T's to fill when it cuts that worktree. The exit commit carries the same code as the final commit, so the worktree may be cut at either |
| The optional final soak | not run (owner, 2026-11-14: "Por enquanto não") |
| The rule-line net (D40) | `ruleLines` 847 against 802, net +45: "F7 exit: cut 2 + 45 = 47 rule lines" |
| E2 re-based | the owner confirms R30 23.01 or restores 15 (D16); the windowed lever's direct entity-quality judgment is the candidate measurement (section 4) |
| E4 below the bar | D88's "left, as facts" list, for the review after his tests |
| Reported rows | the `supersession_status` index for `topics.shape` (a migration), for the same review |

#### The runner in F7 (`exit-runs.md` 9)

From the runner worktree `/Users/marcosbellezi/Projetos/memoraeterna-f6-nightly`, detached as in `exit-runs.md` 7
duty 2 but without `caffeinate` (each run holds its own from its lock to its log line; the Mac sleeps between runs):

```sh
npx tsx scripts/nightly/run.ts --kind f7 --nightly --at 23:00 --commit <trial sha> \
  --log-dir /Users/marcosbellezi/Projetos/memoraeterna/.cache/f7/nightly
```

`<trial sha>` is the trial worktree's commit. One run each night at 23:00 on scratch clones, never the owner's
library, hard end 08:00 (his default hour of 2026-11-16, confirmed again at F7's start). The orchestrator starts it
on F7's first night and restarts it at each update point, after a provisioning when `exit-runs.md` 7 duty 1's
triggers apply. The owner's Memora open at 23:00 refuses that night's run (inconclusive); a skipped night neither
counts nor breaks F7's three consecutive green nights.

## 11. Recalibration (reported)

Written by T227 (chain link 6), outside the registered sections. E8's dry run (section 8): **reported, never gating**
(decision 29, D28). Nothing in the product changes and no threshold moves; recalibration from the owner's real Keep and
Remove is F7's (decision 34).

**Caveats (read these first).** The numbers come from panel and synthetic labels written into scratch clones (and
J5's verdicts), not from the owner's verdicts, and say nothing about his behaviour. An export given without its
clone's seed document is unattributed: counted, never fitted or routed. Folds are grouped by shared notes (connected
components of note ids), not by F3's root pairs. A proposal file exists only when D18's accept level decides the edge
and the unit holds at least 5 synthetic vetoes, 10 related and 10 unrelated fit labels, with a runtime given; every
other edge is a diagnostic in the report. Nothing pools across clones unless `--pool` is passed, and a pooled
proposal names its clones. The edge rule is D18's level, not decision 29's rule, while the frozen entry came from
decision 29: "proposed vs frozen" compares two rules. Nothing here gates or changes the product.

**What runs.** `npm run recal:dry-run` (`scripts/calibration/dry-run.ts`) reads label FILES only, T226's
`memora-labels-seed/v1` and T225's `memora-labels/v1`, one of each per clone, and opens no database. It writes
`.cache/f6/recal/<run>/report.json` (`memora-recal/v2` since RECAL-HYBRID round 2, which renamed fields; the
`r1`, `r1-pooled`, `r2`, `h1` and `h1-pooled` reports below stay `memora-recal/v1`) and, per clone whose evidence suffices,
`proposal-<profile>.json` (`memora-f3-bakeoff-proposal`), each read back through `reconcile.ts`'s own
`readCalibration` before the run ends. It refuses to overwrite an existing report or proposal without `--force`, and
two profiles whose file names collide.

**How labels are kept apart.**
- Classes, each fitted alone: `panel` (the decision-21 labels), `synthetic` (the fixture's forbidden tuning root
  pairs, all "not related"; only the band rule's veto and the routing counts) and `owner` (an exported verdict no seed
  record claims, in a clone whose seed is given, or one named by `--assume-owner`, which the report and the proposal
  record as `fitClassAttested`). Rows of an export with no seed are `unattributed`; `--fit-class owner` refuses them.
- A held-out fixture pair is never fitted or evaluated, also when an export brings it back; a held-out record the
  writer did not exclude refuses the run. The same pair of one class in two clones refuses the run (a clone and its
  sibling, two names for one base). A seed record standing on a verdict claims its relation and its pair, so its export
  row is not counted twice; the two verdicts must agree.
- Panel roles as F3 (spec 5.2): the `fit` split is fitted; the `eval` split and the R_v9 sample are evaluated only.
  Source and root pairs carry no decider score.

**Fit, band rule and routing.** Per decider key and score scale, per clone (or pooled with `--pool`): the pair score is
the decider's rule over both stored directions (`mean`); F3's `fitIsotonic` (blocks of at least 15, (k+1)/(n+2),
weights 1); F3's folds (seed 20261022, 5) over note groups for out-of-fold probabilities (none when the groups cannot
fill the folds); D18's levels on them (`chooseBands`: suggest at weighted precision 0.80, apply at 0.95 with Wilson
0.85), the synthetic scores vetoing any level they reach. Decision 29 keeps no apply band, so a proposal carries D18's
accept level as its suggest edge. When D18 gives no level, the report shows `lowest-positive-above-veto` (the lowest
related fit score above every veto score) as a diagnostic only: it is NOT decision 29's rule, which takes the edge
finding the most expected fixture-tuning root pairs at 0 forbidden over every decided tuning score and needs the
tuning candidates and expected root pairs that label files do not carry. Each edge states the vetoes and the related
labels that decided it. `rawScoreAuc` is in sample; `cv` holds the out-of-fold ECE, Brier and AUC. Routing (applied,
Inbox, hidden; shown precision and recall) is counted per class and role under the current bands (a frozen entry, or
the generative decider's uncalibrated pass) and, for a proposal or a routed probability-scale edge, the candidate edge;
the evaluation role leads, and the fit role's candidate side is in sample. Typer precision is on
Keeps by the relation's tier before the verdict; Removes are counted apart. The exports' own gaps and exclusions are
copied in. The duplicate and topic-gate thresholds of the spec's wish list are not produced here.

**Clone runs (the orchestrator's, by day; DB slot).** Per base B in ENV-F, ENV-G, ENV-C: two APFS clones of the
STOPPED base, `.cache/f6/scratch/t227/B-seeded` and `B-sibling` (a seeded clone's relations are final, so reconcile
runs on the unseeded sibling), each started as for T226's runs (connection file with the live port, `postgres-data`
beside it). A decider key's runtime is read on its clone, read-only:
`select decider_key, matching_model, count(*) from atomic_note_relations group by 1, 2`. With
`S=.cache/f6/scratch/t227` and `R=.cache/f6/recal`:

```
npx tsx scripts/calibration/seed-labels.ts --db $S/env-f-seeded/connection.json --profile env-f \
  --panel scripts/fixtures/f3-relation-labels.json --library fixture \
  --fixture-mapping .cache/golden/matching-fixture/mapping.json --out $S/env-f.seed.json
npm run labels:export -- --db $S/env-f-seeded/connection.json --profile env-f --out $S/env-f.labels.json
# ENV-G and ENV-C alike, with --library golden / corpus and no --fixture-mapping
npm run recal:dry-run -- --seed $S/env-f.seed.json --seed $S/env-g.seed.json --seed $S/env-c.seed.json \
  --labels $S/env-f.labels.json --labels $S/env-g.labels.json --labels $S/env-c.labels.json \
  --decider <deciderKey>=<mlx|gguf> [--decider ...] --out-dir $R/r1
# the same with --pool --out-dir $R/r1-pooled reports one pooled fit per key instead of one per clone
# for each proposal-<B>.json written, once per runtime it names:
for rt in $(node -p 'require("./.cache/f6/recal/r1/proposal-env-f.json").deciders.map(d => d.runtime).join(" ")'); do
  npx tsx scripts/relations/reconcile.ts --db $S/env-f-sibling/connection.json --dry-run --runtime $rt \
    --proposal $R/r1/proposal-env-f.json --json $S/env-f.$rt.reconcile.json --out $S/env-f.$rt.reconcile.md
done
# then r1's command again with --reconcile env-f=$S/env-f.<rt>.reconcile.json (each file) --out-dir $R/r2
```

Only ENV-F carries synthetic vetoes, so per clone only ENV-F can reach a proposal; ENV-G and ENV-C report diagnostics.
r2's proposals equal r1's apart from the timestamp, and the run refuses a reconcile output made with another proposal.

**Result of the clone runs (Sun 2026-11-22, 01:42 -03 / 04:42 UTC; code head `d970f9d4`).** Reported only; no number
here gates anything or describes the owner's behaviour. Outputs: `.cache/f6/recal/r1/report.json` (per clone),
`.cache/f6/recal/r1-pooled/report.json` (`--pool`), `.cache/f6/recal/r2/report.json` (the r1 command again); seeds,
exports and clones under `.cache/f6/scratch/t227/`. **The fit did not happen: no pair of any base has a score, so no
decider is fitted, no edge is read and no proposal exists.** That is the data's answer, not a failed run. The dry run as built at `d970f9d4` could not fit the product's own
decider (probability scale, one direction). RECAL-HYBRID added the one-direction rule, and it now fits that decider
(block "Hybrid decider" below). Only applying a probability edge remains F7's.

**Clones.** Source: the stopped, already migrated clones of the same three bases that gate M left in
`memoraeterna-f6-proof/.cache/f6/scratch/gatem/env-{f,g,c}` (PostgreSQL 18, 69 migrations applied, the last
`0068_f6_legacy_drop`, `when` 1795290165102). The bases themselves (`.cache/profiles/env-{f,g,c}`, 56 migrations) were
only COPIED, into throwaway probe clones, to confirm that the gate-M clones hold the bases' data: 137 / 108 / 0
`atomic_note_relations` rows in ENV-F / ENV-G / ENV-C on both. Per base, two APFS clones `<base>-seeded` and
`<base>-sibling`; only the seeded ones were started (loopback, own port, connection file inside the clone folder); the
siblings were never started, because no proposal exists to reconcile. Every server started is stopped.

**Decider keys and runtimes.** One decider key in all three bases: `e78e23d9263b083944a65c80bc192f7002a3e0b0c791a26505e647141474ea42`
(ENV-F 574 and ENV-G 1195 rows in `relation_decisions`; ENV-C 0), `score_scale` `probability`. The query of the
procedure gives `decider_key` NULL on every relation (ENV-F 137, ENV-G 108: the rows carry no key in this column) and
`matching_model` `gpt-5.6-luna`: the Hybrid decider (local embedding, Codex Luna), not a local runtime. So the key
belongs to neither `mlx` nor `gguf`, and no `--decider` was given. At `d970f9d4`, a run with `--decider <key>=mlx`
refused (exit 1) before reading anything else, with "that decider stores probabilities; reconcile reads log-odds only",
and wrote nothing. Since RECAL-HYBRID the flag is ignored for a probability-only key. The run warns, and the report
lists the flag under `settings.ignoredDeciderRuntimes`, not under `settings.deciderRuntimes`.

**Seeds and exports** (the seed logs; `report.json` `inputs`, `labels`, `excluded`):

| Clone | Panel labels (of 460) | Verdicts written | Joined offline (with a stored decision) | Excluded in the seed | Export records |
| ----- | --------------------- | ---------------- | --------------------------------------- | -------------------- | -------------- |
| ENV-F | 460, `--library fixture` | 55 applied (1 removed what the engine had applied) | 102 (60) | 303: 250 other library, 37 no clone, 16 held-out | 55 |
| ENV-G | 460, `--library golden` | 14 applied | 93 (52) | 353: 316 other library, 37 no clone | 14 |
| ENV-C | 460, `--library corpus` | 0 | 143 (0) | 317: 280 other library, 37 no clone | 0 |

ENV-F also carries 119 synthetic labels: 56 joined offline (5 with a stored decision), 63 excluded as held-out
(`holdout_partition`). The panel's type differed from the stored one on 40 Keeps in ENV-F and 7 in ENV-G, its direction
from the shown one on 28 and 10 (the stored relation is never changed). ENV-C has no relation and no decision, so
nothing of the panel reaches a score there. The seeds queued 29 and 8 `relation-promote` jobs in ENV-F and ENV-G; they
wait in the scratch clones and nothing ran them.

**What the dry run counted** (`r1/report.json`, `labels`): ENV-F panel `fit` 50 labels (43 related), panel `evaluation`
65 (58 related), synthetic `veto` 5 (0 related); ENV-G panel `fit` 42 (26 related), panel `evaluation` 24 (12 related);
ENV-C none. These are the labels that carry a stored decision (ENV-F 120 with the vetoes, ENV-G 66).

**Why nothing is fitted.** Every stored decision holds ONE direction: `scoreLoHi` set and `scoreHiLo` null for 72 of the
ENV-F and 33 of the ENV-G decisions, the reverse for 48 and 33. The pair score is the decider's `mean` rule over both
directions. At `d970f9d4` a pair with one direction was not scored, so all 186 decisions were counted under the v1
field `oneDirectionMissing` (`r1-pooled/report.json`, `deciders[0]`). That field no longer exists: v2 counts
`scoredFrom` and `noStoredDirection` (only pairs with neither direction). Consequently, in these v1 runs:

- `r1` (one fit per clone): `deciders` is empty; no unit has a scored row, so there are no blocks, note groups,
  out-of-fold AUC or ECE, no D18 levels, no candidate edge (neither `d18-accept-level` nor
  `lowest-positive-above-veto`), and no routing: the Inbox share and shown precision on the evaluation role under the
  frozen and the proposed edge are not produced. The frozen edge is therefore not compared.
- `r1-pooled` (`--pool`): one decider entry, `runtime` null, `rule` `mean`, v1 `oneDirectionMissing` 186; panel,
  synthetic and owner classes all "not fitted, `too_few_labels`, 0 labels"; `noProposal`: "the panel class is not
  fitted (too_few_labels)".
- Proposals: none for ENV-F, ENV-G or ENV-C ("no unit of this clone meets the proposal conditions"). Even with scores,
  ENV-F would still lack a runtime (the key stores probabilities) and the other two have no synthetic vetoes. Reconcile's
  dry run on the siblings was therefore not run, and `r2` (the r1 command again, no `--reconcile`) wrote the same
  report as `r1` apart from `generatedAt`; its `reconcile` list is empty.

**Typer precision on Keeps by tier** (`r1/report.json`, `typer`; it needs no score): tier `applied` only, as the seeded
Keeps are applied relations. All clones: 68 Keeps, the panel's type agrees on 21 (precision 0.3088235294117647),
direction agrees on 29 of 67 with a panel direction, 1 Remove. ENV-F: 54 Keeps, 14 agree (0.25925925925925924), direction
26 of 54, 1 Remove. ENV-G: 14 Keeps, 7 agree (0.5), direction 3 of 13, 0 Removes. These compare the typer with the
panel's majority type, not with an owner.

**Exclusions by reason** (`r1/report.json`, `excluded`; the same in `r1-pooled` and `r2`):

| Clone | Class | `no_decision` | `source_pair` | `holdout_partition` | `root_pair` | `seed:library_other` | `seed:library_without_clone` |
| ----- | ----- | ------------- | ------------- | ------------------- | ----------- | -------------------- | ---------------------------- |
| ENV-F | panel | 27 | 15 | 16 | 0 | 250 | 37 |
| ENV-F | synthetic | 0 | 0 | 63 | 51 | 0 | 0 |
| ENV-G | panel | 24 | 17 | 0 | 0 | 316 | 37 |
| ENV-C | panel | 90 | 53 | 0 | 0 | 280 | 37 |

`exportNotes` shows no gap and no excluded row for any of the three exports; the ENV-C export has 0 records.

**Caveats the runs showed.**
- The scripts derive "this repository" from their own location and accept only clones under that checkout's
  `.cache/f<N>/scratch/`. They were run by absolute path from the main checkout's `scripts/` (the worktree's copy of
  `scripts/`, `packages/db/src`, `packages/domain/src` and `relation-review-writer.ts` is byte-identical to it), with
  `npx tsx`, which is what `npm run labels:export` and `npm run recal:dry-run` call.
- The seeded ENV-F and ENV-G clones now hold the panel's Keep and Remove verdicts as relation reviews; they are scratch
  clones and not the bases.
- To get a fit, the dry run as built for these runs needed both directions of each pair. The Hybrid decider stores
  one, so a recalibration of this decider on these bases needed either a decider run that scores both directions or a
  rule that reads one; neither was in this dry run, and none was forced (`--force`, `--assume-owner` and
  `--fit-class owner` were not used). RECAL-HYBRID added the one-direction rule (block "Hybrid decider" below). The
  `-m2b` profiles were probed afterwards (next block).

**Local-decider profiles (the fit path on real scores).** Probed Sun 2026-11-22, 01:45 -03, code head `d970f9d4`, on
read-only probe clones of the stopped profiles `env-f-m2b`, `env-g-m2b`, `env-c-m2b`, `env-f-gguf-m2b`,
`env-c-gguf-m2b` and `env-g-local-m2b` (copied, never started in place; 60 migrations each, so the schema was not at
0068 and was not migrated). **None of them holds a local-ranker decision, so this block has no fit, no D18 levels, no
candidate edge, no routing and no reconcile counts.**

| Profile | Relations | `relation_decisions` | Decider keys | `score_scale` | Both directions stored | `matching_model` |
| ------- | --------- | -------------------- | ------------ | ------------- | ---------------------- | ---------------- |
| `env-f-m2b`, `env-f-gguf-m2b` | 137 | 574 each | 1, `e78e23d9…ea42` | `probability` | 0 of 574 (264 lo-to-hi, 310 hi-to-lo) | `gpt-5.6-luna` |
| `env-g-m2b`, `env-g-local-m2b` | 108 | 1195 each | 1, `e78e23d9…ea42` | `probability` | 0 of 1195 (603, 592) | `gpt-5.6-luna` |
| `env-c-m2b`, `env-c-gguf-m2b` | 0 | 0 | none | none | none | none |

These profiles carry the same Hybrid key and the same decisions as the gate-M clones of the first block. The runtime a
key belongs to is read from `matching_model` and `score_scale` on the clone; here that is the Codex Luna Hybrid route,
never `mlx` or `gguf`. The local rankers' log-odds scores are not stored in these databases (files named for them,
such as `.cache/f3/scores/env-f-mlx-mechanism.json`, exist; they were not opened). Because no profile can be scored,
no seeded or sibling clone was made, no migration was run, and no `m2b-r1`, `m2b-r1-pooled` or `m2b-r2` run exists:
the dry run's fit path has still not met real log-odds data. The `-m2b` profiles are the local-ranker route's profiles,
which is not the product's route today: the product decides with the Hybrid route. Since RECAL-HYBRID the dry run fits
that route's one-direction probability decisions (next block); it still writes no proposal for them, because reconcile
reads log-odds only.

**Hybrid decider (the product's route), fit on the panel labels** (RECAL-HYBRID, Sun 2026-11-22). The numbers below
come from two runs at code `d207effa`, `memora-recal/v2`:
- `.cache/f6/recal/h2/report.json`, one fit per clone;
- `.cache/f6/recal/h2-pooled/report.json`, with `--pool`.

The earlier `h1` and `h1-pooled` runs (code `009295b5`, v1) give every number in this block unchanged. The v2 reports
differ only in the schema id, the commit, the timestamp, the new `attributedByPairOnly` (0) and the split status name.
The read-only audit of the route is `.cache/f6/recal/hybrid-audit.md`.

Inputs: the first run's seed and label files of `.cache/f6/scratch/t227/` as they were. Nothing was re-exported, and no
server was started.

- **Pair score.** The generative (Hybrid) decider asks one direction (the note being matched → the candidate) and the
  product reuses that verdict for the reverse direction without writing it (`relation-matcher.ts:1585-1590`,
  `:1718`). The dry run now reads a pair's score as its one stored direction, and as the `mean` of both when both are
  stored. Every labelled Hybrid decision was scored from ONE direction: ENV-F 120, ENV-G 66, pooled 186. None had two
  directions, and none had no stored direction. The score is the model's 0-100 relatedness score divided by 100, not a
  calibrated probability. The product suggests a pair at or above the uncalibrated pass of **0.65** and never applies
  one (`relations-config.ts:113`). That pass is the "current" band here: **no frozen entry applies to this decider**.
- **Status.** No proposal file for any clone. The status reads "no proposal: reconcile reads log-odds only; applying a
  probability edge is F7's". For the per-clone fits it adds the evidence still missing: ENV-F has 7 unrelated fit labels
  (10 needed), and ENV-G has 0 synthetic vetoes (5 needed). Those two edges are `probability-scale-diagnostic` and are
  not routed. The pooled edge is `probability-scale-routed`: routed beside the current pass, and still no proposal.
- **Attribution.** Every labelled verdict here comes from a seed record: a panel label of the pair, joined by pair.
  No exported owner verdict was fitted, so `attributedByPairOnly` is 0 and nothing was excluded as
  `decision_of_other_decider`. K3's rule therefore moved no number.

| Unit | Fit labels (related) | Blocks (from score: P) | Note groups (largest) | Out-of-fold AUC / ECE / Brier | Raw-score AUC | D18 p_suggest / p_apply | Candidate edge (status; evidence) | Current edge |
| ---- | -------------------- | ---------------------- | --------------------- | ----------------------------- | ------------- | ----------------------- | --------------------------------- | ------------ |
| ENV-F | 50 (43) | 0: 0.5789; 0.50: 0.9412; 0.75: 0.95 | 15 (16) | 0.7741 / 0.1434 / 0.1068 | 0.9502 | 0.5882 (precision 0.86, Wilson 0.7381, 50 labels) / 0.9444 (precision 1, Wilson 0.8668, 25 labels) | 0.50 (probability-scale-diagnostic; 5 vetoes, ceiling 0.35, 33 of 43 related at or above) | 0.65 |
| ENV-G | 42 (26) | 0: 0.4074; 0.70: 0.8947 | 13 (12) | 0.5565 / 0.2123 / 0.2479 | 0.8582 | 0.8889 (precision 1, Wilson 0.2065, 1 label) / none | 0.70 (probability-scale-diagnostic; 0 vetoes, 16 of 26 related at or above) | 0.65 |
| Pooled (ENV-F + ENV-G) | 92 (69) | 0: 0.2857; 0.35: 0.6667; 0.50: 0.8148; 0.72: 0.9444; 0.88: 0.9444 | 28 (16) | 0.7817 / 0.0766 / 0.1388 | 0.8844 | 0.7097 (precision 0.8841, Wilson 0.7875, 69 labels) / none | 0.50 (probability-scale-routed; 5 vetoes, ceiling 0.35, 53 of 69 related at or above) | 0.65 |

The candidate edge is a diagnostic of this run, not a proposal: nothing here recommends moving the 0.65 pass.

**Why the 0.50 edge is fragile.**
- **ENV-F.** Its 0.50 comes from D18's level 0.5882 against the lowest block's probability 0.5789, a margin of
  0.009. Below that margin the edge would be "suggest everything": the fit's base rate, 43 of 50 = 0.86, already
  meets the 0.80 precision bar.
- **Pooled.** Its 0.50 is driven by ENV-F's 33 positives at or above 0.50. ENV-F has no unrelated fit label between
  0.50 and 0.75; its 7 unrelated ones sit at 0, 0, 0.25, 0.30, 0.35, 0.35 and 0.40.
- **ENV-G alone** says 0.70. It has 4 unrelated fit labels in that range: 0.55, 0.55, 0.65 and 0.70.
- **Different libraries.** ENV-F (fixture library) and ENV-G (golden library) are pooled here.

**Why out-of-fold AUC sits far below in-sample AUC** (0.77 against 0.95 for ENV-F, 0.56 against 0.86 for ENV-G).
- The folds group 13 to 28 note groups. Each per-clone training fold holds about 34 to 40 rows, and blocks need 15
  labels, so a fold's isotonic map has at most two blocks.
- The out-of-fold probability is therefore a coarse step map with large ties, and the AUC of a step map is low by
  construction.
- So ENV-G's 0.56 is not evidence that the score fails to discriminate: its raw-score AUC is 0.86 on the same rows.

**Evaluation role** (the eval split and the R_v9 sample, never fitted). Inbox share and shown precision, current pass →
candidate edge:

| Unit | Evaluation labels (related) | Current 0.65: Inbox share, shown precision, recall | Candidate edge: Inbox share, shown precision, recall | Moves |
| ---- | --------------------------- | -------------------------------------------------- | ---------------------------------------------------- | ----- |
| ENV-F | 65 (58) | 0.8462 (55), 0.9455, 0.8966 | not routed (evidence short: 7 unrelated fit labels) | — |
| ENV-G | 24 (12) | 0.375 (9), 0.8889, 0.6667 | not routed (evidence short: 0 vetoes) | — |
| Pooled | 89 (70) | 0.7191 (64), 0.9375, 0.8571 | 0.8202 (73), 0.9315, 0.9714 at 0.50 | none→none 16, none→suggest 9, suggest→suggest 64 |

Typer precision on Keeps and the exclusions are unchanged from the first run (they need no score). ENV-C still holds no
decision.

**Caveats.**
- These are the decision-21 panel's labels (and 5 synthetic vetoes) written into scratch clones, not the owner's
  verdicts, and they say nothing about his behaviour.
- The panel's eval and R_v9 items are mostly related, so shown precision is high under either edge. The R_v9 items are
  all related by construction.
- The ENV-F fit holds only 7 unrelated labels.
- ENV-G's D18 suggest level rests on one label (Wilson 0.2065).
- The pooled unit mixes ENV-F's vetoes into ENV-G's labels.
- No proposal exists, nothing is applied, and nothing here gates or changes the product.

**What the owner's verdicts can and cannot support** (audit section 6, checked in the code):
1. He judges only what the app shows: note page, connections tab, Inbox. All of these show Hybrid relations at or
   above 0.65, and there is no manual-link path. His verdicts can therefore support raising the edge, never lowering it
   or measuring recall.
2. Before he sees a pair, retrieval K (10), the top-10-per-note cap and the typer's veto have already selected it, and
   lists are ordered by score.
3. A Remove may mean wrong type or direction, not unrelated, and a Keep on a withdrawn pair overrides the typer. The dry
   run does not separate these cases.
4. An owner-only fit has no vetoes (they come only from synthetic seed rows), so it can never route a probability edge
   as built.
5. A changed decider key is handled by K3 (join by the relation's key). The DEV rematch deletes relations and decisions
   but, with a root scope, keeps the verdict events. No check ties a decision to the notes' current text.
