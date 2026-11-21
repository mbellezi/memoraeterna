# F5 decisions: Unified workspace (2026-11-11)

This file holds the binding decisions for phase F5. The plan holds the F5 task boxes (T106-T176) and the exit line.
This file records:
- how and why F5 is built this way;
- the owner's answers and the defaults taken while the owner was away;
- the gates;
- every bar, with its data, method and owner;
- the slot plan, the budget and the schedule.

All of it is fixed before code. Notation:
- *(cal.)* marks a start value that a named measurement confirms or revises. A value without it is fixed.
- [I] marks an inference that a named card checks.
- X1-X12 are the plan's F5 exit line, made measurable.

The task cards (owned files, tests, proofs, merge order, shared-file chains) are the orchestrator's implementation
spec, `.cache/f5/spec-final.md` (untracked); its section 12 lists the three adversarial reviews' 64 findings and how
each was resolved. Where the spec and this file differ, this file wins. Days are calendar days unless marked agent-days;
times are UTC until 11-12 and -03 from 11-13. Plan decision 34 holds: F5's exit is automated only, and no card waits on the owner.

## Owner answers (2026-11-11, about 04:05)

- **New npm packages are allowed** where needed. STACK.md, exact versions and the license check still apply.
- **Codex has no ceiling**, including the optional final Hybrid soak. This covers no money on paid routes and no use of
  the Decisions API beyond what is already approved.
- **Settings v2:** publish the mockups, build on the orchestrator's proposal, adjust later (F7 at the latest).
- **F4:** run the dedicated E1 contention run; the 125 h of soak coverage is accepted.
- **The Mac is off** from Thu 11-12 00:01 until Sat 11-14. All agents stop by Wed about 23:30, and nothing detached
  runs at 00:01. T102 (Local, 25 h) and E1 (about 24 h) wait until Saturday.
- **UX quality gate** (gate U below). Before large surfaces, design candidates and a judge panel, seeded with four
  directions: A Reading desk, B Instrument, C Atlas, D Today. The element list: a path ribbon on every object; hover
  previews and citation chips; quick-look on Space; a live generation strip; skeletons; teaching empty states; stance
  glyphs; a density toggle; focus mode; Ask with inline citations and a sources rail. Each UI card gets real
  screenshots on a scratch profile, in both themes, in the four states, narrow and wide, reviewed by the orchestrator
  and an Opus UX reviewer with a fix loop; journeys are walked at each wave close. **A UI box is never ticked on tests
  alone.**
- **Agent names** show model and effort, for example "Opus (high)".

The Settings v2 mockups (T107, done 2026-11-11) are rebuilt on the gate D design and published with the workspace
mockup as one private artifact for the owner: <https://claude.ai/artifact/Q6eXBYpZvhuomeBExbnUQK> (static pages,
synthetic content). The design record `docs/design/f5-workspace.md`
(gate D, passed 2026-11-11) binds visuals, layout, copy and states; this file binds behaviour, data and keys, with the
gate D amendments applied below.

## Decisions

### Process, schedule and slots

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D1 | **Automated exit; gate U in two parts.**<ul><li>U1 (merge gate): the card's surfaces captured by `npm run screens` (real components over a fake `window.app`) in 4 states × light and dark × 960 and 1440 px, reviewed by the orchestrator and an Opus (high) UX reviewer, at most two fix rounds *(cal.)*.</li><li>U2 (box gate): the same surfaces live in the built app on a scratch profile, in slot windows.</li><li>Journeys' step screenshots are walked at each wave close from W3.</li><li>A UI box is ticked only with its U1 and U2 records.</li></ul> *Amended 2026-11-16 (owner: the notebook is plugged in only from 20:00 to after 09:00 on working days):* U1 captures (`npm run screens`, an offscreen Electron) and U2 run in the night window (20:00 → 08:30) on working days and by day on weekends [I]; critics read the captures by day. | Decision 34; the owner 11-11. U1 needs no Memora process, so merges do not wait for F4's slot runs; U2 keeps "real screenshots on a scratch profile" per card. |
| D2 | **Four dependencies, exact versions:** `radix-ui@1.8.1` (MIT); `cmdk@1.1.1` (MIT); `@playwright/test@1.64.1` (Apache-2.0, root dev, `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`, Electron only, never `playwright install`); `umap-js@1.4.0` (MIT, root dev, spike only). Installed by the orchestrator at W2's start after a license listing; [I] dates and licenses confirmed from the registry. No cva, clsx, tailwind-merge or axe-core: primitives are hand-vendored on the tokens. W0 and W1 need none. | The owner allowed it. Rejected: a hand-written combobox; a CDP driver over `ws`; a PCA-only Atlas. 1.64.1 is preferred to the 6-day-old 1.65.0 for field time (a preference, not a STACK.md rule). |
| D3 | **F4's close runs from branch `f4-close`** (cut at the last commit before the first F5 merge) in worktree `memoraeterna-f4-close`, with its own `node_modules` clone taken before the deps commit. F4 close commits land there first and are cherry-picked to `refactoring`. E6A2, FRREC and its replays, C3, T104, the E1 pilot and run, SOAK24B, T103 and the T69/T70 arms run there; no F4 run and no `npm run dev` starts from the main checkout after the first F5 merge. F5 cards that touch files of an open F4 card merge after that card's commit (T123 after E6A2; T114 and T122 after the E1 harness if it touches their files). Tag `f4-final` marks `f4-close`'s last commit at T105. | A 24-50 h run must measure a fixed subject, and electron-vite restarts a DEV app on every merge into its checkout. |
| D4 | **Slots.** One DEV-app holder (any Memora Electron) and one local-model holder (`LOCAL_MODEL_BUSY`) at a time. F4's queue first (SOAK24B, E1, T69 arm 6 overnight, T70 only on a free night). While an F4 run holds the slots, F5 work is model-free at background QoS with at most 2 test processes, no full check and no Memora Electron; the screens tool (bare offscreen Electron, temporary userData, network blocked, no Memora process) counts as one test process. Journeys hold both slots. F5's orchestrator proofs run from worktree `memoraeterna-f5-proof`. *Amended 2026-11-15 (owner, about 19:07 -03; Q18):* T69 arm 6 and T70 cancelled by the owner on 2026-11-15; F4's queue ends with E1. *Amended 2026-11-16 (owner, about 02:45 -03, 'Só posso deixar direto na tomada à noite'; by dialog: leaves after 09:00, plugged in from 20:00, every working day; by day light work only):* on working days every slot run, timed run, Electron (screens included), journey, sidecar, local model, gate, `tsc -b`, `check:changed`, full check and build runs in the night window 20:00 → 08:30, ending by 08:30; by day agents write code and text and run at most a narrow vitest of their touched files; weekends are assumed usable all day [I]. `memoraeterna-f5-proof` did not exist on 11-16; it is created at the start of that night. Hour plan: `.cache/f5/calendar-1116.md`. | `rules/ai.md`; F4 D2. |
| D5 | **Calendar.** W0 and W1 on Wed 11-11, model-free, no new dependency; agents stop at a clean commit by 23:00; at 23:30 the orchestrator checks that no Memora, vitest, tsx or postgres process runs; leftovers resume Sat 11-14. | The owner's absence. |
| D6 | **Strangler.** An old view leaves only after its replacement's journey is green twice and its U1 and U2 records exist: T157 after J8; T156 after J3 and the Cmd-K latency run; T158 after J2, J3 and J6; T166 after J7 (T174). Until then a legacy overflow in the rail footer keeps it reachable; a legacy-module test keeps removed files and channels out. | Plan. |
| D7 | **Economical verification and run hygiene.** Per card: its own tests plus `check:changed`. The full check and the electron-vite build at wave closes; journeys at W4, W5 and exit, nightly from W4 when free. A first pass within 10% of its bar gets a same-day second run and both must pass; a fail within 10% may get one diagnostic run, never a pass. `retries: 0`. *Amended 2026-11-15 (adopted calendar; recorded, not silent):* the W4 and W5 closes are one full check on T167's commit (inside T168's proofs), and T156's and T158's replays are one combined replay after T158 (non-regression below). | Owner rule; F4 D3. |

### Workspace

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D8 | **Shell and panel stack.** Rail: Home, Explore, Library, Inbox, Map; Settings in the footer. Each destination has a root surface plus a horizontal panel stack. Click pushes right of the clicked panel (the panels beyond go to a closed list, Cmd-Shift-T); an open address is focused; Option-click replaces. Per-panel history (Cmd-[ / Cmd-]); Back at a panel's start closes it. Cmd-W closes. The top panel keeps at least 568 px *(cal.)*, the reading measure plus padding (552 px at a 960-999 px window); the panel left of it shows in a compact form (216-240 px) when the stack is at least 848 px wide; other panels collapse to 40 px spines, and more than 6 spines merge into one "+N" spine *(amended 2026-11-11, gate D: A1)*. At most 8 panels *(cal.)*, a 9th evicting the leftmost panel that is neither focused nor the root. Navigator per destination (Cmd-\); context panel (Cmd-Shift-\), docked from 1280 px; below that, a 40 px strip that opens as an overlay *(amended 2026-11-11, gate D: A2)*. Cmd-1..5, Cmd-, Cmd-K, Cmd-N. State in `localStorage` `memora.workspace.v1` (with `lastHomeDay` and `lastHomeOpenAt`), Zod-validated in try/catch. | Plan 5. Rejected: tabs; a global history; layout in `settings`. Gate D: a 420 px panel leaves about 45 characters per line, 568 px keeps 60-70; the reading measure needs the width at 1200-1279 px (design record §3, §20.1 rows 6 and 8). |
| D9 | **Home rule.** Home on first run and on the first open of each local day; otherwise the last place. Choosing the first source in onboarding opens Explore with that Source panel pushed, so the navigator shows the tree being born; until then, Home is the first-run surface *(amended 2026-11-11, gate D: A6)*. "New" is computed since `lastHomeOpenAt`, passed by the renderer. | Meets ≤2 clicks at first run. `view_history`'s checks allow only object rows. Gate D: the first source teaches the tree and the path at the moment they appear, and X1's count is unchanged. |
| D10 | **One router, one object grammar.** `object-address.ts` stays the only object parser and gains the anchor `relation`. `normalizeMemoraLink` accepts the canonical form and the real legacy forms: `open/source/<id>`, `open/source/<id>?relation=<rid>` (→ `#relation=`), `open/wiki/<id>` with optional `revision` and `evidence` (retired notice; fields ignored). View addresses live in `R/workspace/route.ts`. External deep links only open objects. The channel becomes `deepLinkOpen`. The projections write the canonical form; the parser keeps the legacy forms. Topic redirects resolve in `objects.get`. | Plan 4.5. Two parsers drift. |
| D11 | **Objects layer as a read repository, no SQL views.** `objects.get` (preview ≤280, status, redirect; an anchored address previews its passage), `objects.resolveMany` (≤200, optional path), `objects.backlinks` (≤50, cursor; `via` = evidence, relation, source_relation, overview_citation, question_citation, mention), `objects.locate` for all five kinds. Relation visibility only through `note-relation-sql.ts` (its guard test stays green), topic scope through `topicScopeSql.ts`, currentness through `noteRetrievalSql.ts`. `objects.neighborhood` stays notes-only. Materialize only if EXPLAIN fails. | A view would duplicate the predicate one module test keeps single. |
| D12 | **`search.omni`.** Quick mode: one SQL statement; trigram `word_similarity` arms on `f_unaccent(title)` (sources, topics, notes), `f_unaccent(text)` (questions), `f_unaccent(canonical_name)` and `f_unaccent(f_jsonb_text_array(aliases))` (entities), each matching its index expression; FTS arms on notes, topics (aliases at weight B) and questions; each arm `LIMIT 20`; RRF k = 60; deterministic tiebreak. Full mode adds chunk FTS and ANN with the P0 query embedding, and degrades explicitly with no embedder. The renderer keeps one request in flight, latest wins, no debounce. It replaces `search.query` and SearchView. If the planner cannot use the entity alias index [I: T117], the alias arm leaves quick mode. *Amended 2026-11-16 (CMDKMIN, `386bca2d`, `3e27bdf3`):* a box whose text after the prefix has fewer than two characters (code points, in every mode) sends no `search.omni`; recents and pins answer it client-side. This is the spec's own sentence (spec 3.4 D12), missing from this record and from the palette until now. | Plan 4.5. A debounce would eat the 100 ms budget. Rejected: ANN in quick mode; a topic-alias trigram index. |
| D13 | **Cmd-K.** cmdk inside a Radix Dialog. Prefixes `>` actions, `?` Ask, `#` topics, `@` entities. The empty query shows recents and pins. Enter pushes, Option-Enter replaces, Shift-Enter opens the full search results panel. *Amended 2026-11-16 (CMDKMIN):* a one-character box shows the recents and pins whose title holds the character, in the empty box's groups and order, or the empty box's whole list when none holds it, plus the ask row; commands are matched from two characters on; it never shows "nothing found", a skeleton, an error or a result count, and Shift-Enter does nothing there, as in the empty box. A one-character `#` or `@` box looks like that mode's empty box [I]; listing that kind's recents there is left to the design track. The foot offers ⇧↵ only where it opens a results panel, the empty box included (accepted [I]). | Plan. |
| D14 | **Ask streams and persists.** The Question row is inserted at start (`memora://question/<id>` valid from the first token). `consultation.delta` carries the complete paragraphs so far (idempotent), from an incremental JSON reader. `consultation.status` stages: retrieving, answering, waitingForProvider, done, failed, canceled; never coalesced. On completion the answer version and its citations are stored, each with its target's hash from one SQL expression per kind (note: title, idea and body; chunk: `content_hash`; source: hash plus summary; topic: overview version). Staleness is computed on read; "Ask again" creates a new version. Default scope: the whole library; topic and source scopes stay. Questions are local (backups yes, Obsidian no), with Clear questions in Privacy. `rules/knowledge.md` changes with the first card that writes a Question (T121): an Ask stores only its own Question. | Plan; F2 Q2. Rejected: token deltas; save on click; a staleness job. |
| D15 | **Hover previews and quick-look.** A Radix HoverCard after 300 ms *(cal.)* of hover or keyboard focus on any object link. A citation chip instead expands its passage in place in the answer's sources list: the Evidence tab, a note's margin, or a passage tray at the panel foot below 1280 px; it never shows a card over the text. Relation rows in the context panel show no card *(amended 2026-11-11, gate D: A3)*. One `resolveMany` per 16 ms batch; a citation click opens the passage highlighted (topic overview and topic Ask citations carry their anchors). Space (outside text fields) or Cmd-Y (anywhere, including Cmd-K) opens quick-look, a centred non-modal sheet; ↑/↓ peek the next row and Esc closes it *(amended 2026-11-11, gate D: A4)*. `memora://` links in Markdown render as object links. | Plan 5: "hover shows the passage, click opens it". Gate D: the passage never covers the text being read; `rules/frontend.md` keeps previews non-modal. |

### Events, settings, maps, import, safety

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D16 | **Bus v2 and 0 pollers.** Per-type coalescing: default 250 ms; `consultation.delta` and `explanation.delta` 50 ms keyed by `requestId`; `consultation.status` and `database.status` 0. Sticky replay for `database.status`, `model.loading` and `gardener.status`. Services publish through `appEventPort` after commit. New types: `object.changed` (refs ≤200 or overflow by kind), `view.changed`, `settings.changed`, `database.status`, `model.loading`, `obsidian.sync`, `obsidian.projection`, `monitoring.changed`, `consultation.delta`, `explanation.delta {requestId, relationId, text}`, `import.progress`. Retired: `topicsChanged`, `relationsChanged`, `viewHistoryChanged`, `aiLocalEmbeddingLoadStatus`, `relationExplanationDelta`, `ingestionFileProgress`; outside the bus only `windowNavigation`, `menuCommand`, `deepLinkOpen`. "0 pollers" = ratchet `rendererSetIntervals` 6 → 0 and a new `rendererPollLoops` 2 → 0, **and** J-idle's runtime proof (an IPC trace shows 0 invocations in 60 s idle per destination not caused by an event or a gesture). The Import clock becomes a start time. | Plan 4.5. A 250 ms delta stutters; a regex alone is gameable. |
| D17 | **Settings v2.** Seven sections: General, AI (presets first), Knowledge, Library, Integrations, Privacy, Advanced (with Diagnostics). Registry v2 per entry: section, group, label and help keys, English keywords, default (value, OS locale, unset or computed), reset adapter, reader `{file, symbol}`. Entries: today's 72 settings less the two T123 removes, one per AI workload-class route (embed, decide, write-fast, write-quality, answer) and per provider credential, plus page entries. The reader test needs a body that reads the key, a file off the deny-list, and reachability from an app entry point. AI › This Mac shows the hardware tier and recommended setup, informative only (decision 25). Diagnostics: the AI call log (read-only, prune with confirm), task history, debug switches with "Clear similarity debug runs", prompts. Kept: `graphWheelZoomSensitivity`, `keepLocalEmbeddingModelsLoaded` (Advanced). Merged: upload copies and their folder; one `contentLanguage` control; the Obsidian layout language stays an Advanced override. F4 E7 (≤6 automation controls outside Advanced) holds. | Decisions 24 and 25; the owner 11-11. The class routes are the settings most changed. Rejected: dropping columns in the UI phase. |
| D18 | **Settings order.** Mockups first (W0, a private artifact), registry in W4, UI in W5. Nothing else depends on it. **T107 is done (2026-11-11):** the mockup was rebuilt on the gate D design and reviewed (`.cache/f5/mockups/settings-v2/index.html`, untracked). Its open points take these defaults (Q31, Q35, Q36): list density, "open in" and "reduce motion" are not settings in F5 (density lives only in the Library header; motion follows macOS); the notes' language (`contentLanguage`) defaults to the macOS language (the registry's `osLocale` default), not "same as the source"; the "changed" marker is a grey dot, and the 2 px bar of a changed row uses the accent. | Plan; the owner may adjust in F7. |
| D19 | **Map › Relations.** `relations.branch` (topic or source scope; ≤400 notes, ≤2000 relations) returns topics, nodes, edges, outside, super-edges and truncated. Colours from `--graph-topic-1..12` (≥3:1 against the surfaces; adjacent ΔE ≥20 *(cal.)*). Louvain inside large topics; topic super-nodes when zoomed out; a table alternative. The per-source graph tab is removed; "Open in Map" scopes to the source. It replaces the old Knowledge Graph screen. | Plan box. Rejected: sigma 4 (F6). |
| D20 | **Map › Shape.** The Shape screen (F2 T25) under Map; depth cap 5 → 7 (`topicReadLimits`); growth from `topics.history` = daily primary-placement arrivals over ≤90 days. Home shows a compact Shape strip. *(amended 2026-11-20, new this week)* An arrival is an item's own arrival in the library (`created_at` of a current note, `currentNoteSql`, or of a source item) on a local day of the window, in the reader's zone (7 days for "new this week": local midnight minus 6 days, computed by PostgreSQL in one place, `topicWindowStartSql`; a zone PostgreSQL does not know reads in UTC, with one warning line). The surfaces that show a weekly count use it: Home's "notas novas esta semana" line and its growth list, and the Map's "7 dias" column and its inspector; the navigator's "+N", new since the last visit, keeps the design's own definition (f5-workspace §5.3). An item counts once, under the topic of its current primary placement, on the day it arrived, whatever engine step placed or moved it (`topicNewItemsSql`). The applied or undone change-sets of the window, of any origin, only propose candidates (a pending or dismissed one never inserted a placement); what is true now decides. The retention pass never prunes a topic change-set younger than `topicChangeSetMinDays` (the history's 90 days and one), whatever `retention.changeSetDays` says, so the count never depends on how it is read. What a person sees: a first import placed by the build is new in full; a new version of a note made this week (a new row) counts as new, while a rerun of the same generation updates its row in place and keeps its `created_at`, so it does not; a note older than 7 days placed or moved only now counts 0; a superseded, rejected or archived note never counts; a parent's "+N" is the sum of its rows plus what it holds directly. *(amended 2026-11-20, new this week: cost)* Cost: in a week when the whole library arrives or its tree is rebuilt (DS-S, 30k notes, 2,500 topics) the whole-tree reads read each placement once: the root's `topics.tree` about 42-50 ms p95, the root's `topics.page` about 96-100 ms (58 before the change) and the whole `topics.shape` about 46-50 ms; a stable week costs about 12, 72 and 13 ms. Accepted: F2 T16's bars are per-endpoint p95 over the benchmark's mix on DS-S (tree 20, page 50, shape 100) and they hold in all three arms of the bench (tree 4.1-4.9, page 20.4-23.1, shape 13.3-49.2); no F5 bar measures a single call, and the root page was already over 50 ms before the change. No cheap cut brings the root call under 20 ms in those weeks (measured: the floor is about 22 ms for 30k placements); per-topic daily counts kept by the writer (a migration) are the cure if a per-call bar is wanted: an F6 option for the owner. | Plan box; plan 6 puts Shape on Map, Home and Inbox. |
| D21 | **Atlas spike, record only, $0.** Data: golden-small vectors (`.cache/topics/vectors/env-g.*`) with an `env-g` clone's placements (generation compared with the store's 15), and an ENV-C clone. Method: kNN purity in 1024-d; UMAP (3 seeds) and PCA; Procrustes disparity; level-1 contiguity. **Go for F6, frozen before the first run:** contiguity ≥0.70 and disparity ≤0.20 on both datasets; a later change is reported as a re-registration. The golden-small result is weak (8 topics, 160 notes). Report: `docs/spikes/atlas-f5.md`. | Plan box; no inference and no model slot needed. |
| D22 | **Parallel calls inside one import.** `mapInOrder` (bounded pool, outputs in index order, derived abort, lowest-index error); `AiService.taskRouteConcurrency` (API keys 4, Codex 2, local 1); the summary map and the graph extraction pooled with fixed 12/12 per-call caps; `remainingGraphLimits` and the settings `knowledgeGraphMax{Entities,Relations}PerSource` removed everywhere; checkpoints reused by key; progress writes serialized; identity resolution after all batches, as today. | Plan box. A cumulative cap makes batch N depend on batches 0..N-1. |
| D23 | Prompts stay identical except for sources whose cumulative entities had reached 250: they now run their remaining batches. T122 counts them in X7-REF and golden-small from the recorded traces. | It explains any calls-per-chapter change before R1. |
| D24 | **Import-time measurement (correction).** $0 permutation tests (20 orders); $0 X7-REF replay with recorded timing on product lanes, serial against c = 2; R1 live X7-REF on Codex c = 2. The paid API-key c = 4 run (R3) is not run without the owner (Q17): the box ticks on R1, the replay and the permutations, with the paid clause open and a forecast. | TP-C200 is S1's source-layer timing, not an import harness; a paid route spends money not approved. |
| D25 | **Startup guard.** A blank or relative `MEMORA_USER_DATA_DIR` is refused (exit 78). An unpackaged build whose userData is the default (compared by realpath, case-folded on macOS) refuses to apply pending migrations (history's max `created_at` older than the journal's last `when`) unless `MEMORA_ALLOW_DEFAULT_PROFILE_UPGRADE` is exactly `1`. A fresh default profile starts. The check runs in `database-service` before `runMigrations`. | Plan box; decision 34. Today a blank variable silently opens the owner's profile. |
| D26 | **Scratch-profile runners.** A new `isScratchProfilePath` (`.cache/profiles/<name>` and `.cache/f<N>/scratch/…`, realpath, no escape) gates the matching pilot and benchmark only; `isMeasurementProfilePath` is unchanged. Artifacts live in `<userData>/matching-{pilot,benchmark}/`; `inspect` writes `preflight.json`; the scripts require `--profile` and never print the connection descriptor. The two matching docs are unfrozen. | Plan box. Widening the old predicate would let the profile reset wipe scratch folders. |
| D27 | **Plan 4.5 index items.** Built: topic `search_tsv` (A/B/C); question `search_tsv`; trigram indexes matching the omni arms (source, topic and question titles; entity names and aliases through the immutable `f_jsonb_text_array`); a GIN on `chunks.search_tsv`; drops of `chunks_content_trgm_idx` and `chunks_content_fts_idx` (unused, in no snapshot). Not built: per-row `ts_config`; wiki-section `search_tsv` (none exist); `root_source_id` and a partial chunk HNSW (levers if an EXPLAIN gate fails). | Plan 4.5; F3 D28. |
| D28 | **P0 spill deferred until after F7.** | A remote embedder is a different vector space; a spill breaks Local privacy; Hybrid's writer is already remote. |
| D29 | **"Verify on this Mac" deferred until after F7.** | Decision 26: benchmarked models are record-only; an in-app benchmark whose results are not shown would be dead UI. |
| D30 | **IPC wiring by area.** Service cards write area files (`S/ipc-<area>.ts`, `M/services/<area>-ipc.ts`, `P/<area>-api.ts`). One wiring card per wave (T170, T171) owns `M/index.ts`, `M/ipc.ts`, `S/ipc.ts` and `P/index.ts` for the wave's new areas; every other edit of those files is a link of a fixed chain and starts only after the previous link merged. | RULES.md section 5: one owner per shared file at a time. |
| D31 | **Context panel tabs:** Connections, Mentions, Evidence, Graph (T143), Activity (the object's change-sets with Undo) and Ask (scoped to the focused object) (T173). The Activity tab is labelled History (pt-BR "Histórico"); "Activity" names only the global pill and drawer. Connections, Evidence and Ask are shown; the other three sit under "More" *(amended 2026-11-11, gate D: A5)*. | Plan 5 names the six tabs. |
| D32 | **ImportView leaves the top level** and stays as an advanced import panel (structure editor, enrichment, manual entry, containers, source editing), reached from the Add menu ("More import options…") and the Source panel, and as the onboarding import step, until F6 rebuilds it. Add's main button (Cmd-N) opens the file picker directly, and a window drop imports at once. The chevron menu offers a link, a note and the import mode. The chosen Source is pushed onto Explore's stack at once, with no "Open" toast *(amended 2026-11-11, gate D: A7)*. | Its flows have no replacement yet; rebuilding them serves no F5 exit bar. Gate D: one gesture fewer and no toast over content. *(amended 2026-11-18, gate J)* The onboarding import step is this panel, so X1 at the first run is 5 gestures from the file choice, held under this decision until F6 (X1's row); a toast over the first source was a defect and is removed (`3c619737`). |

### Inbox (gate D, 2026-11-11)

| # | Decision | Why / alternative rejected |
| --- | --- | --- |
| D33 | **Inbox routing of suggestions** *(new 2026-11-11, gate D: A9; a default the owner may change, Q30)*. A suggested relation whose confidence is below "high" (typed configuration, 0.85 *(cal.)*), or whose stance is contradicts, appears in the Inbox as well as inline, and counts in "needs you". Other suggestions are inline only. A suggestion with no probability (null: written by an uncalibrated or threshold-only decider) is not "high": it routes to the Inbox and its confidence is worded "confiança desconhecida" with no number (Q37). The Inbox read model's arm and the domain predicate `routesToInbox` implement this one rule, so the inline words and the Inbox never disagree. Visibility still comes only from `note-relation-sql.ts`. The read stays bounded to the Inbox page size; an EXPLAIN on an ENV-C clone is its proof. **Amended 2026-11-12 (T176's measurement):** the page is bounded (each relation arm orders on the state predicate and checks the two notes' currentness only on the rows it returns: 8.5-9.4 s before, 0.5-0.6 s after, about 16k buffers against 600k, on a clone seeded with 204,886 relations and 26,635 routed suggestions, loaded machine); the count is not indexed and stays linear in the visible suggestions (about 595k buffers at that volume, seconds), because nine tenths of its cost is the per-relation currentness check and a partial index on the state measured no gain (migration 0068 not built). Accepted for F5: the count runs off the interaction path, and the Inbox service lengthens its recount quiet time (3 s to 60 s) after a slow count. The 20 ms count bar holds only up to about 200 routed suggestions. Open for the owner (Q38): a capped count or a stored currentness flag if a real library holds thousands of routed suggestions. T176 extends the Inbox read model. | Design record §5.6 and §19.9. Risk: volume on a large library; the threshold is typed configuration. Rejected: the F4 kinds alone (a medium-confidence suggestion would never reach the user's queue). |
| D34 | **Inbox keys in F5** *(new 2026-11-11, gate D: A8; replaces F4 D29's key list)*. j/k and ↑/↓ move, and Enter opens. a accepts: apply a structure proposal, or keep a relation. Backspace removes: the `relations.review` remove verdict (status rejected), so the decider never suggests that relation again; it never sets `vetoed_at`, which is the withdrawn state. x only dismisses: the item leaves the Inbox and nothing changes; it is offered only where a dismiss verb exists. e edits names before applying a structure proposal, only where the writer supports it. r retries, u undoes, and ? shows the keys. | Removing and dismissing are different verdicts; the first-time-user critic flagged the merged key as a must-fix (design record §20.1 row 22). |

## Readings and corrections of the plan

- **Read model.** Plan 4.5's views `knowledge_objects`, `knowledge_links`, `current_notes` and `current_relations` are
  read as a read repository over the predicate modules (D11); `rules/data.md`'s "projection views may unify objects"
  line is replaced (T118).
- **A topic's `citedBy`** ("topics whose overview cites a member note", spec 3.3, T119) is read as "a topic outside
  the subtree whose overview cites a member note": a non-leaf topic is not listed as cited by its own descendants,
  and the root's list is empty (W1FU F3).
- **`search_tsv` on wiki sections** is read as topics and questions (D27): wiki sections were dropped in migration 0063.
- **"~17 pollers, 9 `setInterval`s"** is read against the code: 6 `setInterval`s remain (one is a clock), plus the
  boot loop's `await delay(...)`. "0 pollers" = both ratchet metrics at 0 plus J-idle's runtime proof (D16).
- **"Cumulative caps become fixed per-batch caps (12/12)."** The per-call caps were already 12/12; what goes is the
  cumulative budget and its two settings (D22, D23).
- **"Import time (X3's TP-C200 on a paid route)"** is corrected to the replay and Codex run of D24; the paid-route
  clause stays open unless the owner approves R3 (Q17).
- **"`objects.neighborhood` (DOI-ranked, bounded)"** reads DOI as F3 D43's probability-then-depth ranking, on notes.
  F3 D43's "F5 widens it" is replaced by `backlinks` for cross-kind links (D11).
- **"Map › Shape on the icicle F4 builds for the Inbox"**: the icicle is F2's (T25); F4's diff icicle reuses it (D20).
- **"Settings v2 mockups approved by the owner first"** is superseded by the owner's 11-11 answer (D18).
- **"Cmd-K (shadcn Command / cmdk)"** is built on cmdk with hand-vendored token wrappers (D2), without the shadcn CLI.
- **Persisted Ask answers.** `rules/knowledge.md`'s "browsing and asking are read-only; saving is explicit" becomes
  "an Ask stores only its own Question" in the same change that first stores one (D14, T121).
- **Context panel** (plan 5): the six tabs are built (D31).
- **Shape on Home** (plan 6): a compact strip (D20).
- **Hardware profile in Settings v2** (decision 25): AI › This Mac, informative only (D17).
- **"Remove the old top-level views"**: ImportView leaves the top level but stays as a panel until F6 (D32).
- **"Atlas spike on a golden-small clone"**: plus an ENV-C clone, because golden-small has only 8 topics (D21).
- **The `similarity_debug_*` tables** are read by the matching evaluation and golden scripts, so they stay; only the
  Debug dashboard's list view leaves.

### Night of 2026-11-16: first readings, instrument fixes and decisions

Times are -03. Run folders: `.cache/f5/night-1116a/` (03:21-03:37), `.cache/f5/night-1116b/` (05:06-05:55) and
`.cache/f5/x7ref/`. [I] marks the orchestrator's decision.

- **S4, `objects.locate` bench (INSTR, `2bdf04ff`).** The bench's fullest-topic sampling query resolves the active
  tree once (88 s to 4 ms, the same 13 rows), so `--profile` and `--db` runs finish under the pool's 60 s timeout.
- **Locate bench, backlinks plan guard (`c18e9b05`).** A sequential scan of a guarded table is flagged when the table
  holds at least 1,000 rows (`pg_class.reltuples`, read once; an exact count when the table was never analysed); a
  smaller table is left out and listed in the report line. A table with no count is flagged. The node's `Plan Rows`
  is never used: it is the estimate after the node's filter. This exempts empty and tiny tables only
  (`atomic_note_relations` has 0 rows on SEED30K).
- **`bench:branch`, EXPLAIN verdict (`2bdf04ff`, `c18e9b05`).** A node that never ran (`Actual Loops` 0, with its
  children) is skipped, and a sequential scan is flagged only on a table of at least 10,000 rows (`seqScanRowLimit`,
  as `bench:omni`); the plan table prints what was left out as "not executed" or "small table". A large executed scan
  still fails, and so does a guarded table with no count. D27's `root_source_id` lever is not indicated.
- **D11 amended (TOPICSCOPE, `e6d5e270`).** `topicScopeSql.ts` reads a topic's placements per subtree topic and its
  notes per placed note, through their indexes (laterals kept by `OFFSET 0`). Before, an `IN` over the recursive
  `topic_sub`, whose row estimate is fixed, planned sequential scans of `topic_placements` and `atomic_notes` for
  every topic (the locate bench flagged all 40 sampled topics). Rows are identical on SEED30K and ENV-C clones (10
  users, 26 topics, with and without overview citations; Ask's vector read over synthetic chunk embeddings). Every
  Area, leaf and random topic is equal or faster for every user (leaves 2-5×). **Exception, accepted [I]:** the root
  (the whole tree) pays one index probe per note: on SEED30K Ask scope 27 → 52 ms, members 19 → 41 ms, vector
  87 → 112 ms, candidates 164 → 189 ms, omni 180 → 201 ms; on ENV-C's root every user is ≤1.10×. Two other forms
  (`= any(array(...))` and a run-time gate on subtree size) flipped Ask's contexts plan on Areas (15 → about 190 ms)
  and were rejected. No gate instrument is changed.
- **Readings after these fixes (05:10-05:22, `559f0fc3`).** Locate on a SEED30K clone: Overall PASS, p95 0.85 ms
  (bar 50), no sequential scan of `topic_placements`, `atomic_notes` or `chunks`; `resolveMany` 5.03 and 6.83 ms
  (bar 60). `bench:branch`: ENV-C root 73.1 ms and ENV-G 4.2 ms (bar 150), EXPLAIN PASS on both.
- **X3(a), which datasets gate [I].** `bench:omni`'s EXPLAIN gate and p95 bar count on ENV-C and ENV-G. On SEED30K
  the synthetic titles ("Note n") make a two-character prefix match every note, so the planner's sequential scan of
  `atomic_notes` and the 129 ms p95 there are reported, not a failure.
- **D-REKEY (`559f0fc3`).** The journeys harness re-keys the database credential of a profile clone that comes from
  outside the journeys' own BASE-J (today: the `cmdk-latency` ENV-C clone, made by the DEV app) with the journeys
  app's own `safeStorage` key, through a one-shot Electron file run on the run's own clone (`e2e/support/rekey.ts`).
  The bar, the profile and the app are unchanged; no Keychain secret is read. Every journey launch keeps a redacted
  `app.log` under its evidence folder (`<evidence>/<profile folder>/app.log`), and `waitForDatabase` reports
  `status.error`.
- **X3(b), the instrument (`ec2bccf9`, `cafcdcd7`).** The first real readings were red: p95 131.4 and 134.4 ms. The
  journey typed the first two characters of every query as one burst, 6 ms apart, and the second key queued behind
  the first key's request (D12: one request in flight). It now types one keystroke per character (spaces included,
  from the first character) with 80 ms after each, as the bar states. The gate stays p95 ≤100 ms over every measured
  key, except a key that only added whitespace to the box (a space after a word: the palette sends nothing for it),
  which is left out of the gated keys and counted (`idleKeys`, 31 in the 150-query set). Accented characters are
  inserted without a keydown and write no mark, so they are not measured (33 of 942; as before). The report also
  gives, without gating, the first key, the second key and the later keys apart, and the round trip of the first
  key's request. `marks.json` keeps the raw marks (`5f5de9d8`).
- **X3(b), the reading (05:50-05:55, `3aeb1142`, run `20261116T085251Z-x3b`): PASS, p95 73.4 ms** over 878 keys, 0
  unresolved, `idleKeys` 31, queue wait p95 2.6 ms; first key p50 68.2 / p95 88.8, second 33.3 / 70.7, later
  15.2 / 27.5. Not within 10 % of the bar (D7). Three keys waited 2.6-3.1 s while the app took no key (cause open,
  a follow-up).
- **X3(b) after CMDKMIN (06:19-06:21, `3e27bdf3`, run `20261116T091941Z-x3b`): PASS, p95 49.8 ms** over 878 keys, 0
  unresolved, `idleKeys` 31; first key p50 3.0 / p95 7.9 (the client-side list), second 34.1 / 73.3 (the
  two-character request, nothing queued ahead of it), later 13.3 / 25.6. A key that leaves the box under two
  characters has no request: the palette writes `omni:paint {seq, tookMs: null}` on the frame after the list is
  shown, so the first key of a query is timed to the recents list, no longer to a one-character request; such keys
  count in `neverSentShare` (0.165) and not in `service`. Bar, key delay, query set and gated figure are unchanged.
  This is the reading of record for Block A; the exit reads it again. The 2.6-3.1 s stalls are still there (three
  keys).
- **OMNI1 (`2cf5bb20`).** A one-character quick `search.omni` takes about 55 ms on ENV-C (p95 62): the note
  full-text arm's prefix (`c:*`) matches about 18,000 notes, each detoasted, ranked by `ts_rank_cd` and checked by
  `currentNoteSql` before the arm's `LIMIT 20`. No row-identical statement change reaches the longer queries' range
  (the best, rank first and currentness in rank order, gives p50 35 / p95 44), so the statement is unchanged.
  `bench:omni` reports eight one-character queries as `oneCharacterMs`; the row is reported, not gated.
- **X7-REF, how it is run [I]** (`.cache/f5/x7ref-command.md`, checked in `.cache/f5/x7ref-check.md`; script
  `.cache/f5/x7ref/run.sh`). Cassette `f4-x7g2` (758 entries; `golden-x7-f3` predates T87 and T88 and would miss);
  the five X7 sources of `scripts/golden/manifest.json`; `MEMORA_GOLDEN_PIN=off`, as the cassette was recorded; "from
  an empty profile" is the golden reset of a clone of `env-g-m2b`, the base every F4 X7 run used, because the
  cassette key holds the routes and models; the c = 2 arm runs at the commit under test in its own worktree
  `memoraeterna-f5-x7c2` (a DEV replay writes `apps/desktop/out`, so it does not share the proof worktree); the
  serial arm is `4504acf7` plus the two replay-guard commits (`2d0b724a`, `b4040c0d`), which change no request, lane
  or timing; the 40.0 bar is read from an `--operations` file built from the run's summary with the local ranker's
  row flagged, F4's accepted method (36.36 on X7G2), because `golden:calls --summary` counts the local ranker as
  generative. The stored Codex sign-in of the clone is compared by hash before and after each arm.
- **X7-REF, the first pass of the c = 2 arm (05:57-06:03, tag `1116T0557`) was void.** Every scripted check was
  green, but `atomicNoteMatching` and `sourceMatching` ended "skipped", no note relation was written (X7G2: 48) and
  the count read 65 calls = 29.5 per chapter only because that work did not happen. Cause
  (`.cache/f5/x7ref/relations-diagnosis.md`, confirmed by a second agent): `env-g-m2b`'s ranker holds its decide
  validation for the helper build `44d081e0` (F3), the main checkout's helper is `20153469` (T99, since 11-11), and a
  rank call on another build throws `rankerNotValidated` before the cassette is asked; a golden run never re-validates.
  The product behaves as designed (the same at `107edad0`); the fault was the replay's set-up, hidden by a harness
  gap: the golden summary lists a stage skipped for `waiting_for_decider` neither as a failure nor by its reason.
  Golden-small's replays since 11-11 (F4's non-regression S2, `F5N1116b`) made no note relations for the same reason
  (`env-g`'s validation names `54c193c0`); G1's four pinned digests do not include relations, so those readings
  stand, but no replay had exercised note matching at the tip.
- **X7-REF, both arms, tag `1116T0631` (06:32-07:02): the bar holds.** The X7 worktrees link F3's helper build
  `44d081e0` (checked by SHA-256 before each arm) [I]; the local ranker's calls are served by the cassette. The
  reading's checks now include the matching stages' statuses and retries, no failed AI row, the AI rows and the
  note-relation digests against X7G2. c = 2 at `83f474d7`: 20 of 20 checks, 0 misses, 0 live tokens, **80 generative
  calls = 36.36 per chapter (bar ≤40.0)**, every output digest equal to X7G2's (chunks 66, notes 62, note relations
  48, summaries 8, entities 179), wall 456.0 s. Serial at `4504acf7` plus the two guard commits: 20 of 20 checks, the
  same 80 calls and the same digests, wall 591.0 s. **c = 2 takes 0.77 of the serial wall time** with recorded
  timing. Both arms held both command slots with about three text agents beside them, the calendar's idle rule. The pair
  was run again at 07:13-07:32 on a quieter machine (load average 2-4, tag `1116T0713`): 20 of 20 checks on both
  arms, 455.9 s and 591.0 s, within 0.1 s of the first pair. The walls are set by the recorded durations, not by
  load; this is the timing of record for Block A, and the exit reads the c = 2 arm again on its commit.
- **A base for the live R1 and the exit reading [I].** R1 runs the local ranker for real, so it needs a base whose
  ranker is validated on the helper of record: a clone of `env-g-m2b` re-validated by one non-golden DEV start
  (`env-g-m2c`, F3's M2b pattern), made after R6M settles the helper.
- **The repairs' build mode** ran 03:47-06:08 (26 agents). R0 is merged (`ea0bcc4e` … `b7dcfc38`) and its exports ran
  at 06:10 in 20 s (`.cache/f5/repairs/replay-inputs/`: areas 2 requests, judge 110, graph 34, notes 32, the naming
  exposure and the persisted-loss reading). T166-pre's build and one of T158-pre's two critics ended on an infrastructure fault and were started
  again at 06:12.

### Night of 2026-11-17 (N1 and the hours after it): readings, the repairs' replays and gate U2

Times are the Mac's local time (-03). The night script ran 19:33 → 01:54 from the proof worktree at `d85a27a4`;
its readings are in `.cache/f5/night-1117/` (untracked), and the hand-over log holds every line.

- **X3(a) at `b4888f87`** (the Cmd-K latency, read before the night): p95 28.2 ms on ENV-C and 2.6 ms on ENV-G
  against the bar of 100 ms.
- **W3's close:** `firstrun:e2e` twice in one invocation (1,067 calls, 0 cassette misses, the same library digest,
  6:10 and 6:06 against 10:00) and `test:graph-webgl` (p95 13 ms over 120 frames) are green. `topics:e2e`: E6 passed
  (725 calls, 0 misses). J0: the smoke passed and the second-source test is the expected red.
- **R3, the judge's grammar: gate FAIL, not merged.** The gate ran complete (1,200 calls on the gating arms, then
  P2, the 4B arm and G0; 0 strict calls; the remote-schema test 13/13). B1, B4, B5', B6', B7 and the 4B bars pass;
  McNemar fails: re-asks 18.5 % under the grammar against 19.0 % without it over 600 paired prompts (3 prompts
  re-asked only without it, 0 only with it; one-sided p 0.125). The judge's re-asks are domain refusals
  (`same_root` 41-48 and `owner` 3-13 per arm of 300), not shape failures (1-3 per arm), and they sit in prompts
  with three sources (36-39 % re-asked) and four (88-100 %). So `grammar: false` stays for the judge and R2 ships
  alone. The `same_root` refusals on prompts of three or more sources are a card of their own, not F5's.
- **R6, the lost `<`:** Outcome 1 is proven with the old helper (3 of 3 faithful replays of the failed batch break
  at the same character; the controls all parse). The export holds 19 control requests, not the 20 its fact line
  names. The comparison with the new helper waits for the helper's rebuild.
- **R7, the notes' evidence ids:** N1 reads outcome A (the static grammar reproduces the defect on the soak's own
  batches), so N2 runs; the soak's stored counts are written.
- **R5, naming:** stage 1 is complete (A three passes of 28, B 100, C 57 calls; 2,296 pooled topics). First-try
  rejections: `language_mismatch` 92, `description_length` 30, `same_as_parent` 8, `title_length` 3,
  `duplicate_sibling` 2, `language_heuristic` 1. By the stage-1 rule the call grammar ships (N2-shape),
  `language_heuristic` at 0.04 % means N2c is not built and the owner is not asked, and stage 2 runs with
  `bound,parent,shape`. Stage 2 holds A's first pass and B's first 59 items; the rest is owed (see the last item).
- **R1, the Areas call's own grammar.** R1's bars failed on one input: an answer could name a pinned Area twice
  (58 of 63 usable, 6 invalid repair calls). R1b writes each titled pinned Area with room once, first, in alias
  order, then the new Areas counted inside the band, with satisfiable bounds (checked against a brute-force
  feasible range); the one-topic bar counts new Areas only. Its replay: 63 of 63 usable, no failure, no unknown
  alias, no count issue alone, the grammar on every call, one-topic Areas 7.6 %; only `repairCalls` fails
  (42 of 63, all `missing-share`): the model writes Areas of 2-5 topics and reaches the entry maximum before
  it has placed the topics. R1c adds a floor on a new Area's members in the call grammar,
  `min(hardMax, max(1, min(floor(U / most), floor((U − R) / max(least, 1)))))` (5 on the 82-topic inputs, 2 on
  the pinned one), with the prompt, the static contract and the validator untouched; it is built and its Swift and
  TypeScript tests pass; its replay is owed.
- **The capture instrument took screenshots half way through a theme switch.** The renderer moves the root's theme
  class in a React effect after the media query's change event, so the controls' 120 ms colour transitions
  started after the old wait had found nothing running: every "dark" capture of the first run showed light
  controls, while the contrast scan (which settles again) stayed clean. `setTheme` now waits for the drawn theme,
  then for every running finite animation (as before), then for a quiet window of colour-bearing transitions;
  a deadline hit is recorded on the step and shown in the journeys' notes and the live-screens summary, never
  counted as a contrast failure. The scan itself is unchanged. Two reviewers; proven on two live runs of the 29
  screens (0 unsettled, the sampled pixel settled on every capture).
- **Gate U2, first reading** (29 live screens of W2, W3 and Settings, two independent critics per group):
  Settings passes (8/8/9 and 8/8/8, no "fix"); the workspace panels (5.5/7/6 and 5/6/5) and the destinations
  (6.5/7/6.5 and 6/6.5/6) do not, and the two critics name the same defects. Behind the pictures were product
  defects: a source imported in parts kept its notes on the parts while the source page, the Home row and the
  Library peek counted the root alone; the navigator fitted its labels to less width than the column has and let
  three siblings read alike; the tree did not follow the open object; a zero took the singular in pt-BR; the
  context shortcut below 1280 px revealed only the strip; the reader showed raw markdown; the evidence line showed
  character offsets. Seven fix cards are merged (navigator, note, source, Home, the other destinations, the
  cross-cutting leftovers, and the source read's SQL after a second, independent SQL review).
  Defaults taken, which the owner may change in F7 at the latest: a note page's heading is the note's title (the
  words every list shows) with the idea statement as its lead line; a paused Activity pill names its reason; a
  folded destination root's spine reads "Destino · <name>"; one short date form ("3 nov, 18:20") for the note page
  and Home; the source page lists the notes made from the source that are current, and a note of another source
  that cites it is not listed there (a "cited by" list is a follow-up). Kept as the record has it: "Pronta em N
  min". Routed to cards of their own: the context panel's default visibility (D8 reads as shown by default,
  the state starts with it hidden, and the journeys press the shortcut to open it); the Inbox's "Resolvidas hoje"
  and "Ver resolvidas", which the record has and no card built; a notes-only count in the tree's read; Settings'
  20 polish items; the graph labels (F6's design track). The navigator's column no longer keeps a stable
  scrollbar gutter (the record asked for one): with thin scrollbars the gutter was empty space the names needed.
- **The lid was closed at 04:37.** The power log shows a clamshell sleep and dark wakes of a few minutes about
  every quarter of an hour after it. Runs of that period are void: R5's stage 2 after B's item 59, the second
  live capture's last screens, and every agent's `check:changed`. R7's N2, R1c's replay, the rest of R5's stage 2,
  `check:changed` for the last two merges and the third live capture move to the next night. No setting was changed
  to keep the machine awake; the next night's chain is to read the power log before each item and stop on a sleep.

- **The same day, in a window the owner opened (14:40 → 17:10):** everything the closed lid had cost was run:
  the full check of the merged head (9,969 of 9,974 tests; one load-sensitive timeout given its own bound, three
  files formatted), R5's stage 2, R1c's replay and R7's N2 (their decision lines are under "Repairs of SOAK24B";
  R1, R5 and R7 are merged), and gate U2's captures.
- **Gate U2, second and third readings.** Second (after the first fix round): destinations 8/8/8 from one critic
  and 7.5 from the other with two "fix", the panels 7/7.5/7 from both with six. Third (after the second round;
  the Map's tree view captured for the first time): Settings passes again (8/8/9, 8/8/8); the panels 8/8/7.5 from
  both with one or two "fix" (the open topic's numbers disagreed by one because the tree added "also in"
  placements to a row that counts primary ones; relation rows showed a source part's name where the record puts
  the other note's path); the destinations 7/7.5/7 and 7.5/7/7 with four, three of them on the Map's tree (names
  cut inside words, items called notes, suggestions counted as connections) and one regression in the Library.
  A third fix round is merged. The live contrast gate then failed the new risk meter (its unfilled bars read
  1.5:1): redrawn at 3:1 and proven by a test and a clean fifth capture of the 31 screens. The fourth reading of
  the critics waits for the weekly quota's reset (Fri 11-20 13:00). More defaults the gate took, for the owner to
  change in F7 at the latest: connections and suggestions are counted apart everywhere ("N conexões · M
  sugestões"); the pill reads "N decisões" and "Em pausa"; a leaf of the tree takes a second line only to differ
  from a sibling, and the open topic folds its leaves into "N itens no painel"; a part of a work is named
  "<work> › <part>"; the Map says "itens (notas e fontes)"; the Library's comfortable row is 84 px for a
  two-line title; risk is a three-bar meter beside its word.

### Night of 2026-11-17 to 11-18: journeys-f5 recorded, gate J green twice, LIVE-R1

Times are -03. Run ids are UTC and all begin `20261118T`; the hand-over log gives most of them from the time on
(`…005114Z-rep2`), and so does this section. Run folders: `.cache/f5/night-1118b/` (the chains' scripts and
summaries) and `.cache/f5/x7ref/` (untracked; the log holds every line). The owner opened the night at about 20:1x
on Tue ("Pode começar o processamento noturno até amanha. Eu aviso quando for para parar amanhã antes do almoço"),
so the window ran from 20:25 to his word on Wed. At 20:29 he raised the launch stop to 98 % weekly (was 95 %; usage
87 % at 20:25 and 88 % at 22:25). [I] marks the orchestrator's decision.

- **The pre cards merged (`0bce8729`, 20:23).** T158-pre (`2becfb5b`, `76031fd2`) and T166-pre (`bf4b8fa2`,
  `e53749fc`), after U1 on 11-16, had two conflicts with U2's fixes, resolved by the orchestrator (the Source panel's
  title keeps its header-context attribute in the new row with the overflow menu; the model test's imports). One
  product change came with the resolution: the delete confirmation counted only the notes whose `sourceItemId` is the
  source's own, but since `1349290a` the detail lists the current notes made from the source's tree, its parts
  included, and the parts go with the source. The plan now counts every non-knowledge note of the detail and their
  connections; the test case "owned by another source" became "made from one of its parts" (3 notes, was 2). Proof:
  `tsc -b` clean; 506 tests of source, settings and i18n; `check:changed --base 4ad4ab89` passed (20:23:54).
- **Journeys record mode (`fb0a16e2`, the agent's `64f018ec`; `e2e/` only; merged by 20:44).** Until tonight the
  harness only replayed, so `journeys-f5` (R4) could not be recorded; one Opus (high) agent built the recorder.
  `MEMORA_JOURNEYS_CASSETTE` names the source cassette; `MEMORA_JOURNEYS_RECORD=1` with
  `MEMORA_JOURNEYS_CODEX_CREDENTIAL_FILE` records. Every launch records on the run's own clone
  `<run>/cassettes/<name>`; only base, j1 and j2 may launch; AI-bound waits are x4; J1 and J2 carry the import to its
  settle whatever their bars say; `record.json` has a `void` list (failed AI calls, failed or repeated jobs, log
  signals). The credential rule: the file is refused unless it is mode 600, outside every checkout and its expiry is
  more than 24 h away; the real refresh token is never stored (a placeholder, as the first-run harness does). The
  orchestrator exported the credential from `env-g-m2b`'s entry to `~/.memora-jf5/codex.json` (directory 700, file
  600, outside the repository; 12,372 min left), then removed the refresh token from the file (keys kept: access,
  accountId, expires); nothing was printed. The file and the REC run's profiles go to Trash once the take is proven
  (a to-do in the log). No token cap exists for the app's DEV cassette, and none was added. Proof on the merged head:
  e2e `tsc` clean and 269 tests of `e2e/support`; the real app proved the recorder only in tonight's REC.
- **The recorder's review (Opus, high, read-only, 20:45-20:55; fixes `ec7309f0`).** Replay equivalence holds: every
  changed hunk of the old files is a refactor or record-only, `recordTimeout` is the identity in replay, and
  `launchMemora`'s environment has the same keys and values. Secrets hold: no path to a log, report, error, trace or
  screenshot (only `DEBUG=pw:protocol` would print `evaluate` arguments, and DEBUG is unset in the chain). Three
  SHOULD-FIX on the record path; two fixed before the chain's checkout: (1) a record launch ran the catalog-header
  refresh, a library no replay makes, so record launches set `MEMORA_CATALOG_HEADERS=off`; (2) the "AI cassette:
  record" log line is printed before the log sink attaches, so every take would have been void; the control is now
  the launches that left a record (base twice, j1, j2). Not fixed tonight, to be read by hand after REC: queued or
  blocked jobs left in the j1 and j2 profiles make no void reason; `base-j.json` does not name its cassette (a base
  built on another cassette is accepted by BASE_FROM); J0's title names the F4 cassette; the audit's `started_at`
  window. One follow-up card (`w1-followups.md`). Proof: e2e `tsc`, 269 tests, prettier and eslint clean.
- **FR1 and J7 before the record.** FR1 (20:25:38 → 21:06) was one gated replay of `firstrun-hybrid-f4` on
  `0bce8729`, to see whether R1, R5 and R7 moved a remote key: **E6 PASSED** (`.cache/f5/night-1118b/FR1/report.md`):
  1,067 calls served, 0 misses, 0 live tokens; T1 - T0 + D = 5:58 + 0:13 = 6:11 against 10:00 (recorded timing).
  J7 on the borrowed BASE-J, P at `ec7309f0`: 1 passed in each run (21:06-21:08; `20261118T000602Z-j7a`,
  `…000710Z-j7b`). A fresh BASE-J replay (BASEX) was dropped: REC's `record.json` reads the same thing.
- **`journeys-f5` recorded (REC `20261118T000816Z-rec`, 21:08:16 → 21:44:26, 36 min; promoted 21:44:29 to
  `.cache/topics/cassettes/journeys-f5`).** Four launches (base twice, j1, j2); 0 failed AI calls, 0 failed or
  repeated jobs, void list empty. **Live tokens 257,788**, against R4's estimate of 40k and its cap of 80k: J1's first
  source through the Add flow re-derives every chunk's graph (55 knowledge-graph, 14 structured-output, 558
  embeddings, 82 rerankings; J2: 11, 2, 152, 17, 1 atomic-note). The base alone needed 4 embeddings, 1 reranking and 1
  structured-output beyond the F4 cassette (the app follows the harness's order almost exactly). J1 and J2 ended red
  in the record on their own bars (see the defects below). Three later passes over the same cassette: REC2
  `…011111Z-rec2` (22:11 → 22:22; void list empty; 2 embeddings and 3 structured-output new; 7,020 live tokens), REC3
  `…013516Z-rec3` (drain mode; 22:35 → 22:45; void list empty; 14,490 live tokens: 6 structured-output, 21
  embeddings, 1 reranking) and REC4 `…030633Z-rec4` (both drains; void list empty; 14,348 live tokens: 5
  structured-output, 20 embeddings, 3 rerankings). The log's tally at 00:04, before REC4: about 258k (REC) + 7k
  (REC2) + 14k (REC3) + 203k (LIVE-R1) = about 483k Codex tokens tonight.
- **"A miss fails" stays; the fill pass proves nothing [I].** REP `20261118T004430Z-rep` (21:44:30 → 21:47:49), the
  first replay of a fresh base from `journeys-f5`, missed one local reranking call (one pair of notes; the record's
  base had 14 topics and 138 relations, the replay's 15 and 146): the app does not rank the same pairs on every run.
  At 21:52 the orchestrator changed the rule so that a replay runs a local miss live
  (`MEMORA_AI_CASSETTE_LOCAL_MISSES=live`, F3 D41's policy, for the ranker and the embedder: deterministic, on the
  machine, no provider; `449417d8`). That
  decision was withdrawn at 22:13 (`29caf746`): REP2 `…005114Z-rep2`, under it, missed 45 structured-output calls, all
  relation-typing batches (gpt-5.6-luna, about 26k characters each; relations 234), because the single live ranking
  call (the same pair, a topic-gate decision, key `ea76b7ff…`) delayed the light lane, the link jobs coalesced
  differently and every typing batch changed. EXP2 `…010023Z-exp2` added that one pair's entry (copied from REP2's run
  copy) to a fresh base from the cassette: 0 misses, nothing live, 85 notes, 15 topics, 138 relations (the record's
  138); J-idle passed (6.6 min). `journeys-f5` is that filled cassette (1,966 json files then; the first take is in
  Trash as `journeys-f5-pass1-…`). The rule now: a miss fails, and `MEMORA_JOURNEYS_LOCAL_MISSES=live` is a fill pass
  on request that writes the local calls a replay lacks to the run's copy and proves nothing. Chain E used it once
  (FILL `…014533Z-fill`: base 0 misses, the gate pair's reranking ran live, 3 entries gained and added) and the strict
  replay after it (REP4 `…015321Z-rep4`) had 0 misses and nothing live; FILL2 and REP5 followed the same way.
- **The journeys run the app's link jobs in drain mode: `MEMORA_RELATIONS_DRAIN=1` [I] (22:30; product `09ee8bc2`,
  harness `045ccecb`).** Why: of four fresh bases in replay two were exact (REP up to the gate pair, and EXP2) and two
  missed every relation-typing call (REP2 with 45, REP3 `…012244Z-rep3` with 46; relations 234 and 235). The product's
  link runtime is timing-dependent by design (`relations/link-runtime.ts`: the worker's pool and small-source
  coalescing, so the jobs coalesce by arrival time); only DEV tooling drains one job at a time, and the first-run
  harness is reproducible because it holds and releases the jobs itself. The knob is read at start, in an unpackaged
  app only; the jobs run one at a time in admission order with the heavy lane waiting (what the golden runner and the
  first-run harness use, and what E6 was measured in); remote relation calls stay on; one unit test. Every cassette
  launch of the harness sets it. Evidence after it: REC3, FILL and REP4 are three bases in a row with the same
  counts (85 notes, 11 topics, 138 relations) and 0 remote misses; `check:changed --base 29caf746` passed (22:34:56).
  What gate J therefore does not exercise: the product's coalescing of link jobs. Its bars are gestures, toasts,
  contrast, idle reads and T0 → T1.
- **The journeys run topic naming in drain mode: `MEMORA_TOPIC_NAMING_DRAIN=1` [I] (00:05; product `250f9ef9`,
  harness `7f062b87`, merged at `4c28dfc9`).** Why: with the link jobs drained, J2 still missed one topic-naming call
  per replay (REP4 and FILL: the new topic's "size" was 12 in one request and 13 in the other, the same twelve sample
  notes), and `jobs().active` did not reach 0 within the spec's 60 s. The code's timeline: each section's heavy
  ingestion job embeds its notes and enqueues topic-place (light lane, debounce 10 s, cap 60 s), then rebalance (10 s,
  60 s), and on a split topic-name (10 s, 60 s) on the model worker, beside the next section's heavy job, so the
  request describes the topic at that moment. There is no double naming in this import (a re-name needs membership
  drift of at least 0.5, D11; the waste exists only for topics named before half their final size). Options weighed:
  a product wait (the person sees "Tópico sem nome" for the whole import; no clear gain), a longer debounce (later
  names for everyone, the race stays) and dropping "size" (the sample changes too) were rejected. The knob (DEV only):
  while any ingestion job or place, sweep, gate, rebalance, build or audit job of the tree runs or is queued, the
  naming job asks again for itself 15 s later; bound 20 min, then it names and warns; 13 unit tests. The product's
  naming is unchanged. Checks on the merged head: `tsc -b` and e2e `tsc` clean, 290 tests (e2e/support, topic-naming);
  `check:changed --base 045ccecb` passed (00:06:19). What gate J therefore does not exercise: naming mid-import, and
  the link jobs' coalescing; in gate runs a new topic stays "Tópico sem nome" until the import settles.
- **The gate's base is the record run's own base with the stub credential [I] (by hand; `…030633Z-rec4s`).** With both
  drains, FILL2 and REP5 (strict) built bases with 0 misses but 10 topics, and J2 failed on a miss that was the same
  request in all four replays (key `0d9a6948…`, a naming call with size 10 under the parent "Estudo de memória de J.
  Dros"); the record's base had 11 topics. A record-mode build loads the local models for real and a replay treats them
  as loaded, so the placement differs once. `…030633Z-rec4s` is APFS clones of REC4's `profiles/base` and `base-empty`,
  the one entry of each `credentials/ai-secrets.json` replaced by the encrypted DEV stub blob copied from REP5's base
  (the same safe-storage key; nothing decrypted, nothing printed), with `base-j.json` without `recording` and with
  `stubbedFrom`. TRY3 `…035658Z-try3`: J2 passed on it, 0 misses (1.9 min). This step was done by hand tonight and is
  to become a step of the record run's teardown (card). A base built by a replay of `journeys-f5` is not the gate's
  base: it has 10 topics and J2's naming context differs.
- **X1 at the first run, held at 5 under D32 and Q19 [I] (22:30).** The first run's import step is the advanced import
  panel until F6: 5 gestures from the file choice for a paper with sections (choose, Abrir, Continuar, Continuar,
  Importar; 7 from the step's start). In the record J1 read 5 against the bar of 2 (four pointer steps). J1 now holds
  5 (no regression) and annotates the design's 2 as "open until F6"; J2 holds Add to X1 = 2. For F6: the first run's
  step 3 on the `#empty` drop zone (design 7.7, 15) with a new J1 recording (`w1-followups.md`).
- **Three product defects the journeys found, fixed (`3c619737`: `e3c7fa1d`, `267295e5`, `1f9a8509`; e2e
  `a418a31e`; the orchestrator read the product diff; 1,813 renderer tests green).** Seen in REC's red bars and again
  in EXP1 `…005720Z-exp1` (J1 and J2 in replay on REP's base, red on their own bars): J1 X1 = 5, A7 a toast at the
  landing, "the navigator does not show the new tree"; J2 "the located note has no topic path" after 15 s. (a) A7:
  `openFirstSource` pushed the import status as a toast over the Source; removed (design 5.2, 7.7; D32's "no toast").
  (b) The navigator never re-read a root that had no tree when the first tree was born (`touchedBranches` skipped a
  branch without data): `rootAwaitsTree`. (c) A note held only by the tree's root was drawn with an empty path chip
  instead of "Procurando lugar…" or "Sem lugar" (`PathRibbon.isUnsorted`); the journeys now find the row by its note's
  address and poll the chip against `objects.locate` (20 s). Screen changes judged on the next captures: no toast at
  the first source, the tree appears when born, the waiting rows.
- **A fourth product defect, the unnamed topic's chip (`2958b61e`: `03107b28`, `69834ec9`).** On J1's capture 05
  (dark) of the first full gate attempt the orchestrator saw rows of notes placed under an unnamed topic reading "·
  seção …" with a dangling separator and the topic glyph alone on a third line. The Source panel's path chip printed an
  empty title for a topic without a name (`objects.locate` gives ''), and J1's check had passed on "". The chip now
  reads "Tópico sem nome" (italic, the header's key), Cmd-K's place line and the hover card in italic too, and the
  journeys require the words and the chip's visible text to equal `data-path`. Try1's capture 05 (dark): rows read
  "Tópico sem nome · seção Serial position effects".
- **Journey-side fixes of J3 and J5 (`7c223eb6` from `fb0d7d84`, `dbce7567` from `cffa09c4`; journey-only).** J3
  assumed the note stayed drawn after Cmd-W on the topic; the note becomes a forward spine (design 8, rules 5 and 7),
  so the app was right. It also pressed Cmd-[ as a page key, but main takes it in `before-input-event`; the new
  `pressHistoryKey` runs main's own handler. J5's regex `confiança desconhecida[^\n]*\d` matched any ancestor with a
  later digit (the age "há N minutos"); the element that starts with the phrase must now be exactly the phrase.
  Evidence: gate attempt 1, J3 read topic (`[data-surface="note"] header` click timed out, spec line 282) and J5 (spec
  line 253); TRY1 `…023651Z-try1` failed J3 at "back returned within the panel"; TRY2 `…024404Z-try2` (P at
  `dbce7567`, e2e only): both J3 tests passed.
- **Journey-side fix of J2: the bus at rest.** The "1 active job" after the settle is the daily `gardener-retention`
  pass, which queues its next run a day later; the job-activity repository counts queued jobs whatever their
  `run_after`, and `waitForSettled` sets that job aside. J2 now expects the bus's last event to equal the set-aside
  count (`busAtRest`, in `report.json`). Merged on the way to `4c28dfc9`; the log names no commit of its own. The
  pill's glyph follows the Gardener status, which ignores a task due later than 5 min, so the check should draw
  [I: inferred from the code, then seen on ma1's capture, below].
- **Journey-side fix of X2 (`61c20c5e`).** X2 read `entities order by id limit 1`; on the rec4s base that entity is
  mentioned by no placed note (la1 and la2: "objects.locate gives the entity no topic on its primary path"). It now
  reads the first entity by id that `objects.locate` places and annotates how many it passed over. Whether the
  number of entities without a place is right is for the day.
- **Gate J, the attempts before the green.** First full attempt (chain E, 23:01 → 23:29, P at `045ccecb`, base REP4's,
  drain mode): a1 `20261118T020109Z-a1`, a2 `…021508Z-a2` (11.6 min each): J-idle (6.6 min), J1 (1.4 min) and J3 X2
  passed, J2 failed (`jobs().active` 1 after the settle; one naming miss), J3 read topic failed; b1 `…021247Z-b1`, b2
  `…022652Z-b2` (2.3 min each): J4, J6 and J8 passed, J5 failed. Second (chain H, 00:05 → 00:55, P at `4c28dfc9`, both
  drains; ka1 `…033101Z-ka1`, ka2 `…034317Z-ka2` at 10.4 min, kb1 `…034124Z-kb1`, kb2 `…035344Z-kb2` at 1.9 min):
  everything green twice except J2 (the naming request above, in all four replays). Third (chain K, 00:59 → 01:23,
  base rec4s): J2 green twice, J3 X2 red twice (la1 `…035904Z-la1`, la2 `…041122Z-la2`; lb1, lb2 green). The whole
  gate takes about 30 minutes, not the 7.5 h booked.
- **GATE J GREEN TWICE (chain L, 01:24 → 01:49; J7 01:50 → 01:52).** P at `61c20c5e` (the app built at `4c28dfc9`,
  e2e only after it), cassette `journeys-f5` (2,031 json files), base `…030633Z-rec4s` (REC4's base with the stub
  credential: 85 notes, 11 topics, 138 relations), link jobs and naming in drain mode. ma1 `20261118T042440Z-ma1`
  and ma2 `…043707Z-ma2` (10.5 min each): J-idle, J1, J2, J3 read topic and J3 X2, 5 passed, twice. mb1
  `…043514Z-mb1` and mb2 `…044734Z-mb2` (1.9 min each): J4, J5, J6 and J8, 4 passed, twice. J7 `…045034Z-j7c` and
  `…045138Z-j7d` passed twice (J7's two greens for T166). The reports' annotations: J-idle 0 uncaused invocations in the six places; X1 at Add (J2) 0
  gestures from the file choice (bar 2), the Source pushed 146 ms after Cmd-N; X2 five kinds by deep link and by Cmd-K
  (1 of the first 200 entities by id has no place); contrast failures 0 in J4, J5, J6 and J8. Fixes behind this green,
  all on `refactoring` at `61c20c5e`. Product: no toast at the first source, the navigator re-reads a root without a
  tree, root-only notes are unsorted, the chip names an unnamed topic, two DEV knobs. Journeys: record mode, fill
  pass, chip check, J3's spine and Cmd-[, J5's phrase, J2's bus at rest, X2's entity, J1's X1 under D32.
- **Open on gate J's record, none hidden.** (1) X1 at the first run is 5 (design: 2): D32's legacy import step, open
  until F6. (2) J1's T0 → T1 is 1:35 of served calls: not a time reading (E6 stays on `firstrun:e2e`; with recorded
  timing off, 1.7 min in the 23:03 reading). (3) "overview: failed" in J3 and three more remote misses in the
  b runs: topic OVERVIEW requests are not in the cassette (the Topic panel draws "Não foi possível escrever a visão
  geral" with "Tentar de novo": seen on `j3/01-topic-panel-dark.png`); the record run must cover them (card) before the
  exit journeys (T166J). Misses that fail no check: 1 per a run and 3 per b run. (4) J8 annotates "Option-5 did not
  open the Graph tab" (card: key route or product); resolved: the product had no consumer, the shell now reads ⌥1-⌥6 and J8 requires Option-5 (`871a6238`, `b5f472bd`) *(amended 2026-11-20, ALTKEYS)*. (5) The gate runs with two DEV drains (link jobs, naming): it
  does not exercise the product's coalescing nor naming mid-import.
- **Seen by the orchestrator on the captures, for the day and the owner's review.** ma1, dark: J2's import-done notes
  carry their paths; the pill reads "Tudo em dia · 1 tarefa em espera" on a settled library (the daily retention
  job: the product defect the J2 agent inferred from the code, now seen; card: `job.progress` needs a "scheduled"
  count. Fixed by card PILL in `24fae45f` and `d5fd774a`: `job.progress` and the window's first read count a first
  attempt due beyond the Gardener's 5-minute horizon as scheduled, never as waiting, and J2 checks nothing waits at
  rest *(amended 2026-11-20, PILL)*); the Inbox counts 142 "decisões" after two sources (the pill counted 47 to 62 while the first source was
  still importing, on J1's capture, and the first tree is five "Tópico sem nome" at T1); the second source's notes sit
  under the first paper's topic ("Estudo experimental do esquecimento › Memória, linguagem e aprendizagem"): tree
  quality, for the owner's review. J3's topic panel shows the failed-overview state above.
- **LIVE-R1 (R1, live X7-REF at Codex c = 2): good (23:47:22 → 00:03:52; tag `R1-1117T2347`).** The script and the
  runbook (`.cache/f5/x7ref/run-live.sh`, `LIVE-R1.md`) are one Opus (high) agent's; the orchestrator read its actions
  before launching and rebuilt P at `dbce7567` first. Verdict `.cache/f5/x7ref/LIVE-R1-1117T2347-verdict.json`: 20
  checks, none failed. **Wall 981.9 s (16.4 min) live at Codex c = 2 on the product's lanes; 81 generative calls =
  36.82 per chapter (the replay's bar 40.0); live tokens 203,416 of the 300,000 cap; yield 2.50 entities per chunk
  (0.92 of F3's X7); 0 rate-limit lines (R2 is not due); 0 failed AI calls, 0 failed jobs.** Per task: 45
  knowledge-graph calls p50 21.2 s, 7 atomic-note p50 19.6 s, 12 summaries p50 10.2 s, 8 structured-output p50 6.6 s, 9
  Codex rerankings p50 3.1 s; queue waits under 10 ms. Against Monday's replays: 2.15 times the c = 2 replay (455.9 s)
  and 1.66 times the serial one (591.0 s), so today's live calls are slower than the recorded ones and the replay's
  speed-up is no forecast of live time (to say in `docs/kpi-f5.md`). Two deviations from the record, the orchestrator's:
  (1) R1 was planned on `env-g-m2c` re-validated on the helper after R6M; that profile does not exist (R6 waits for
  the Metal Toolchain). It ran on a clone of `env-g-m2b` with helper `44d081e0`, the pairing of X7's replays (the
  script swapped P's helper link for the run and restored it: checked, P links the main checkout's build again; no
  lock left); whether R1 runs again after R6M is decided when R6M lands. (2) The calendar booked 4 h; the run takes 16
  min. Not computed: the statistic M (it needs the finished clone's database: `LIVE-R1.md` after-step A, F4's
  `post-run.sh --probe x7`), by day. A 429 absorbed by a retry is not logged, so the rate-limit count covers logged
  lines only.

## Owner questions

Defaults Q4-Q21 were taken on 2026-11-11 while the owner was away; the owner may change them. Q1-Q3 are answered.
Q22-Q37 are the defaults taken at gate D on 2026-11-11, also while the owner was away: the design record's §19 items
1-13, the Settings v2 mockup's three open points (Q31 covers both §19.10 and the first point) and the null-confidence
routing found by the amendment's review (Q37). The owner may change any of them, at the latest in F7.

| # | Question | Default |
| --- | --- | --- |
| Q1 | The four dependencies of D2 | **Answered yes** (11-11) |
| Q2 | Remote spend | **Answered:** Codex without a ceiling: R1 runs, R2 and R4 if needed. No paid route (Q17) |
| Q3 | Settings v2 approval | **Answered:** publish the mockups, build on the proposal, adjust by F7 |
| Q4 | The guard refuses only pending migrations on the default profile | Yes; a fresh default profile starts |
| Q5 | Scratch roots `.cache/f<N>/scratch/` for the matching runners only | Yes |
| Q6 | Ask answers stored automatically as Questions | Yes (deletable; Clear in Privacy) |
| Q7 | Remove the two cumulative graph-cap settings | Yes |
| Q8 | Remove the Source page's graph tab (Map › Relations scoped to the source replaces it) | Yes |
| Q9 | Diagnostics contents (call log, task history, debug switches with the similarity clear, prompts) | Yes; the Debug list goes; the similarity tables stay |
| Q10 | P0 spill | Deferred until after F7 |
| Q11 | "Verify on this Mac" | Deferred until after F7 |
| Q12 | Obsidian layout language as an Advanced override | Yes |
| Q13 | Atlas data and the frozen go criterion (D21) | Yes |
| Q14 | Home rule (D9) | Yes; the first source's landing amended at gate D (Q34) |
| Q15 | F4's remaining runs on branch `f4-close` in their own worktree (D3) | Yes |
| Q16 | Questions are local (backups yes, Obsidian no) | Yes |
| Q17 | Run R3, the paid API-key import at c = 4 (about 204k tokens at that route's price) | **Not run**; the box's paid clause stays open with R1's forecast |
| Q18 | T69 arm 6 the night of Tue 11-17; T70 only on a free night before Fri 11-20, else its plan's "skip" | Yes. *Amended 2026-11-15 (adopted calendar; owner told 2026-11-15):* T69 arm 6 runs Mon 11-16 22:30 → Tue 11-17 08:30 (both slots, idle, at most two text agents), not on Tuesday night; T70 keeps its rule, and the only night left free before Fri 11-20 is Thu 11-19's, on the aggressive path [I]. *Amended 2026-11-15 (owner, about 19:07 -03, "Cancelar os dois (Recomendado)"):* cancelled by the owner on 2026-11-15: T69's arm 6 and T70 are not run (the Hybrid preset stays); the night of Mon 11-16 22:30 → Tue 11-17 08:30 is free for F5 |
| Q19 | ImportView stays as an advanced import panel until F6 (D32) | Yes |
| Q20 | Gate U in two parts, U1 blocking merges and U2 blocking boxes (D1) | Yes |
| Q21 | F5 closes about Fri 11-27 (bound Tue 12-01); F6 and F7 shift with it | Yes (plan rule). *Amended 2026-11-15 (adopted calendar; owner told 2026-11-15):* F5 closes likely Sat 11-21 (aggressive Thu 11-19 23:00), no later than Mon 11-23; F6's exit (gate X) likely Wed 12-02, no later than Tue 12-08; the scope is unchanged. *Amended 2026-11-16 (night-only Mac on working days; owner told):* F5 closes likely Sun 11-22 (aggressive Sat 11-21 about 20:00), no later than Wed 11-25 [I]; F6's exit likely Sat 12-05 (aggressive Fri 12-04), no later than Thu 12-10 [I]; the scope is unchanged. |
| Q22 | Structure changes: proposed or applied first? (design §19.1) | High-risk structural changes stay proposed and unapplied until decided; low-risk ones are applied with Undo |
| Q23 | Map › Graph colour by topic, beyond the kind, stance and state roles (§19.2) | Topic colours (`--graph-topic-*`) on the graph canvas only, always named in the legend and the edge table |
| Q24 | What a click on Add does (§19.3) | The main part opens the file picker; the chevron offers a link, a note, "More import options…" and the import mode (D32) |
| Q25 | Rail label for Home (§19.4) | "Início" (Home), not "Hoje", because it also hosts the first run |
| Q26 | A hero size above the `--type-display` 24 cap (§19.5) | No; a hero size needs the owner's sign-off |
| Q27 | Theme toggle in the rail (§19.6) | Removed from the rail; Theme is in Settings and in Cmd-K ("> tema") |
| Q28 | A reading-size setting (§19.7) | None; if wanted, two steps inside the scale (16 and 17) |
| Q29 | Topic glyph against the warning colour in dark (ΔE00 2.1; §19.8) | Separated by form (outline glyph against solid triangle) and position; no new dark warning value |
| Q30 | Suggestion routing threshold (§19.9) | Confidence below "high" (0.85 *(cal.)*) or the stance contradicts goes to the Inbox and counts in "needs you" (D33) |
| Q31 | "Open in", density and reduced motion as settings (§19.10; the Settings v2 mockup's first open point) | None is a setting in F5: density is the Library header's toggle, the Home rule is D9's, motion follows macOS (D18) |
| Q32 | A question's place (§19.11) | Read from its citations when the answer is done; questions are not tree leaves in F5 |
| Q33 | "Para relembrar" on Home (§19.12) | Not in F5 (no resurfacing schedule yet); Home's fourth column is recent questions |
| Q34 | Where the first source lands (§19.13) | Explore, with the Source panel on top (D9) |
| Q35 | Default of the notes' language (Settings v2 mockup) | The macOS language (the registry's `osLocale` default), not "same as the source" (D18) |
| Q36 | The "changed from default" marker (Settings v2 mockup) | A grey dot; the 2 px bar of a changed row uses the accent (D18) |
| Q37 | A suggested relation with no probability (an uncalibrated or threshold-only decider) | Not "high": it routes to the Inbox, worded "confiança desconhecida" with no number (D33); while a decider is uncalibrated every suggestion it makes routes, and the Inbox read stays bounded |
| Q38 | The Inbox count with thousands of routed suggestions (D33 as amended, T176) | Accept the linear count for F5 (the page is bounded; the recount is spaced out after a slow count); revisit with a capped count ("500+") or a stored flag if the owner's library shows the volume. Related: keeping a relation match pass leaves each of its below-high relations as its own suggestion item (D33 read literally); the owner may prefer that a kept pass closes them |
| Q39 | The default theme | **Dark** (owner, 2026-11-12: "Pode deixar escuro por padrão. Se a pessoa quiser ela muda depois"). System and Light stay as choices; a stored choice is kept; the first frame is drawn dark when nothing is remembered. Dark is also the primary theme for design and gate U review, since it is the one the owner uses |

## Gates

| Gate | When | Passes if | If it fails |
| --- | --- | --- | --- |
| **D. Design** | End of W0 (T108). **Passed 2026-11-11** | `docs/design/f5-workspace.md`, built from the design workflow's four candidates, three judges and synthesis, names the direction or blend, per-screen layouts, token additions and element placements, with the judges' scores; signed by the orchestrator. Result: D Today as the base (24.5 of 30: intuitive 8.5, beauty 8, access and feasibility 8) in A's visual language (A Reading desk 21.5, C Atlas 18.5, B Instrument 18.5), with grafts from A, C and B; amendments A1-A9 applied to D8, D9, D15, D31, D32 and the new D33 and D34; spec adjustments S1-S13 applied to the cards | Shell and primitive cards wait; non-UI work continues |
| **M. Migration safety** | After T116, T117 and T169 merge: Wed 11-11 21:00 UTC (18:00 -03) if free, else Sat 11-14 06:00 (-03; written as 09:00 UTC) before SOAK24B | Heads recorded on clones of ENV-C, `env-g`, `env-soak24` and SEED30K; `db:questions:verify` and `db:search-indexes:verify` green; **≤15 s per profile**, each migration timed apart; EXPLAIN uses the new indexes; Ask's candidate plan unchanged; F4's gate M tool on clones, paused, no AI; the owner's DEV profile never started | Fix the migration; nothing touches a real profile |
| **U. UX quality** | U1 per UI card before merge; U2 per card in slot windows; journeys walked at each wave close from W3 | No open "fix" finding from the Opus (high) UX reviewer and the orchestrator after at most 2 rounds *(cal.)* | U1: the card stays unmerged; U2: a fix before the wave closes, the box stays open |
| **J. Journeys** | W4, after T154 and T155: Thu 11-19 20:30 → Fri 11-20 04:00 (about 7.5 h), after `journeys-f5` is recorded (Wed 11-18 20:45 → Thu 00:45) and a fresh BASE-J is built (Thu 00:45-01:45); one loop runs it again Sat 11-21 01:55-09:25 [I: weekend]; two loops end about Sun 01:30 *(amended 2026-11-15; was about Sat 11-21)* *(amended 2026-11-16; was Wed 11-18 04:00-11:00)* *(amended 2026-11-18, gate J)* gate J ran Wed 11-18 01:24 → 01:49 (chain L; J7 01:50 → 01:52), about 30 minutes in all, not 7.5 h: the a runs (J-idle, J1, J2, J3 read topic, J3 X2) 10.5 min and the b runs (J4, J5, J6, J8) 1.9 min, each twice, green; on P at `61c20c5e` (app built at `4c28dfc9`), cassette `journeys-f5` recorded from Tue 11-17 21:08 in four passes (REC to REC4), and the base `…030633Z-rec4s`, which is REC4's own base with the stub credential, so the record and fresh-BASE-J windows above were not used; link jobs and naming in drain mode; five items stay open on the record ("Night of 2026-11-17 to 11-18") | J1-J6, J8 and J-idle green twice in a row on the W4 code, `retries: 0` | Removals wait (D6) |
| **X. Exit** | W6 (T168): aggressive Sat 11-21 about 20:00, planned (one gate J loop) Sun 11-22 about 12:30 [I: weekend], two loops Mon 11-23, no later than Wed 11-25 [I] *(amended 2026-11-15, Q21; was about Fri 11-27)* *(amended 2026-11-16)* | X1-X12; the non-regression list; every F5 box ticked with evidence (UI boxes with U1 and U2 records); rule lines ≤900; R1 reported with the paid clause open; Atlas recorded | Stop the line (plan section 8) |

## Measurement

### Datasets and profiles

| Name | Content | Used for |
| --- | --- | --- |
| BASE-J | Journeys base: an empty profile under `.cache/f5/scratch/journeys/<run>/base`, onboarding (Hybrid) in the built app, models seeded from `.cache/models`, the E6 PLOS paper by `firstrun-hybrid-f4` replay, the DEV Codex credential stub, and the fake remote for Ask and explanations. Each spec APFS-clones it. *(amended 2026-11-18, gate J)* Gate J reads REC4's own base with the stub credential (`…030633Z-rec4s`: 85 notes, 11 topics, 138 relations), not a replay-built one (10 topics; J2's naming context differs); that step was by hand and is to become a step of the record run's teardown. | J1-J8, J-idle, U2 |
| FR2 | As F4 (cassette `firstrun-hybrid-f4`) *(amended 2026-11-18, gate J)* J1 and J2 replay `journeys-f5`: the F4 cassette's entries plus tonight's recording | J1, J2 |
| ENV-C | `.cache/profiles/env-c` clone (17,735 notes) | X3, branch p95, gate M, Atlas |
| SEED30K | A persistent scratch cluster at the 0065 head built once by `locate-benchmark.ts --seed --keep` (T169; 30,000 notes, 2,500 topics, 3,000 sources), cloned per use | X3a, `objects.*` p95, gate M |
| GS | golden-small: an `env-g` clone; vectors `.cache/topics/vectors/env-g.*` | X3a, branch p95, Atlas |
| X7-REF | As F3/F4 (cassettes `golden-x7-f3`, `f4-x7g2`), from an empty profile | D24 replay and R1 |
| GALLERY | No profile: screen-module fixtures over a fake `window.app` | Gate U1 |

Every clone starts paused, autonomy Off and remote routes blocked unless the run says otherwise. Cassette misses fail
(`MEMORA_AI_CASSETTE_LOCAL_MISSES` unset). PostgreSQL is started only on clones under `.cache/f<N>/scratch/`.
*(amended 2026-11-18, gate J)* The journeys' rule stands: a miss fails; `MEMORA_JOURNEYS_LOCAL_MISSES=live` is a fill pass
on request and proves nothing. Every cassette launch of the journeys also runs the app's link jobs and topic naming in
DEV drain mode (`MEMORA_RELATIONS_DRAIN`, `MEMORA_TOPIC_NAMING_DRAIN`).
*(amended 2026-11-20, BGWIN, the owner works beside the runs)* Every journeys launch opens its window in the background
(`MEMORA_WINDOW_BACKGROUND=1`, `M/window-background.ts`): the primary display's top-left, one level below normal windows,
shown without activation, no Dock icon, never throttled when covered. `MEMORA_JOURNEYS_WINDOW=front` is the opt-out for
a person who watches; the run's `report.json` names the mode (`config.metadata.journeysWindow`).

### Exit bars X1-X12

Gestures (X1, X10) are counted in the renderer: trusted `pointerdown` events and trusted `keydown` events of
non-printable keys or with Meta or Ctrl; printable characters typed into a field do not count.

| # | Data | Method | Bar | Who |
| --- | --- | --- | --- | --- |
| X1 import to notes and path | BASE-J clone; FR2's second source through Add | J2 counts gestures from the file choice (the stubbed picker returning; with D32's direct picker there is no confirm step) until a note row whose path chip equals `objects.locate(primary)` is visible; the count from Cmd-N is reported; J1 records the first-run case *(amended 2026-11-18, gate J)* At the first run the import step is D32's advanced import panel: 5 gestures from the file choice for a paper with sections (choose, Abrir, Continuar, Continuar, Importar; 7 from the step's start). J1 holds it to 5 (no regression) and annotates the design's 2 as "open until F6"; the bar of 2 holds for J2's Add, which read 0 gestures from the file choice in gate J's green pair, the Source pushed 146 ms after Cmd-N | **≤2** | T154; orchestrator |
| X2 path with 0 clicks | One object of each of the 5 kinds | J3 opens each by deep link and by Cmd-K and, with 0 gestures, compares the ribbon's segment addresses with `objects.locate(primary)` (≥2 segments for a note below level 1); `npm run screens -- --check` asserts the ribbon in every object panel's success state | **5/5, 0 gestures, equal** | T154, T138 |
| X3 Cmd-K | (a) ENV-C, SEED30K, GS clones; (b) ENV-C clone in the built app | (a) `bench:omni`: 200 prefix queries per profile (seed 20261111), 5 warm runs, quick mode, EXPLAIN per arm. (b) A journey types the same prefixes at 80 ms per key; per keystroke, from its keydown to the first paint answering it or a later key; queue wait and the never-sent share reported | (a) reported, ≤60 ms expected *(cal.)*; (b) **p95 ≤100 ms** | T128, T145; orchestrator |
| X4 pollers | (a) renderer sources; (b) the built app | (a) ratchet `rendererSetIntervals` and `rendererPollLoops`; (b) J-idle: 60 s idle per destination and Settings with an IPC trace | **(a) 0 and 0; (b) 0 uncaused invocations** | T126, T154 |
| X5 states | Every surface in `R/workspace/surfaces.ts` | `screens.test.tsx` (coverage) and `npm run screens -- --check` (each surface reaches each of the 4 `data-state`s from its own frame over a fake API, both themes, both widths), plus U1 and U2 records | **100%**, 0 check failures | T138, UI cards |
| X6 i18n | 5 locale files | `parity.test.ts`: same keys, same placeholders, no empty values, no value equal to its key, a value identical to English only on the allowlist | **0 defects** | T110 |
| X7 destinations | Rail | Unit test; J1 counts | **exactly 5** | T135, T154 |
| X8 sections | Registry v2 | Unit test | **≤7** | T159 |
| X9 search finds | Registry × 5 locales; T109's held-out queries, written blind before T175's keywords | (1) each label as the query; (2) each held-out query | **(1) top 5 for 100%; (2) top 5 for ≥90% per locale, and ≥1 held-out hit per entry and locale** | T161 |
| X10 ≤2 clicks | Built app | J7: rail, type the entry's held-out query (its label where X9 recorded a miss, listed), the entry's result, setting visible and focused; non-advanced also rail and section. *Reading 2026-11-15 (orchestrator; owner told):* an entry is visible when search brings it into view and focuses it, and all 72 entries pass in ≤2 gestures by search. The rail-then-section path is measured and recorded: 25 non-advanced entries need a scroll at 1440×900 (AI 14, Knowledge 4, Library 1, Integrations 2, Privacy 4); they are listed for F7 triage and do not gate | **100% in ≤2 gestures** | T174 |
| X11 no unread settings | Registry v2 | AST reader test: body reads the key, file off the deny-list, reachable from an entry point | **0** | T159 |
| X12 AA | Tokens; every journey step | `npm run contrast` plus a computed-style scan of every visible text node and glyph at every step of J1-J8 in both themes; keyboard reachability recorded | **0 failures** | T137, T154, T155, T174 |

### Non-regression (wave closes and exit)

- The full `npm run check`, the electron-vite build and `npm run screens -- --check` at every wave close: rule lines
  ≤900, ratchet and contrast included.
- In slot block A (Mon 11-16) and at exit:
  - `topics:e2e` (`e2e-plos-f4`) replay green;
  - the golden-small non-regression replay;
  - C3 Ask p95 (SOAKDB ≤176 ms, CORP ≤500 ms; F4) after 0067;
  - F3's SEED30K bars (`objects.locate` ≤50 ms, `notes.page` ≤5 ms, neighborhood ≤20/50 ms);
  - X7-REF replay calls per chapter ≤40.0, after T122.
  - *Amended 2026-11-16:* Block A's timing part ran Mon 11-16 03:21-03:37 (`.cache/f5/night-1116a/summary.txt`) and its rest runs the night of Mon 11-16 → Tue 08:30; the golden-small replay ran again after the replay guard and passed (TAG F5N1116b, about 03:50) (no Codex refresh under replay); Block A's X7-REF reading is the c = 2 replay of that night (or of Wed 11-18's night if its command was not ready), and the exit's X7-REF reading is a separate c = 2 replay on the exit commit; the serial arm is a reported value run on a `4504acf7` worktree.
- At W3 and exit: `firstrun:e2e` replay ≤10:00 (F4 E6) and `test:graph-webgl`.
- At W4, W5 and exit: journeys twice. Nightly from W4: journeys plus `topics:e2e`, when the Mac is on and the slots are
  free.
- *Amended 2026-11-15 (adopted calendar; each shortening recorded, not silent):*
  - the W4 close's full check is merged into one W4+W5 close check (the full `npm run check`, the electron-vite build
    and `npm run screens -- --check`) on T167's commit, run inside T168's proofs (Fri 11-20 20:55-22:25, before T166's journeys; *amended 2026-11-16*);
  - the per-card replays of T156 and T158 (`topics:e2e` and `firstrun:e2e`) become one combined removal replay after
    T158 (Fri 11-20 05:55-07:25, both slots, idle, at most three agents, text only, since `firstrun:e2e`'s ≤10:00 bar
    is load-sensitive; *amended 2026-11-16*); on red, bisect starting from T158;
  - W4's journeys are gate J (Thu 11-19 20:30 → Fri 04:00) and W5's are T166's (Fri 11-20 22:25 → Sat 05:55), run on T167's commit so they also serve T168's journeys [I]. Every night before the exit is booked on both paths, so no nightly journeys run. The exit's X7-REF reading (c = 2 on the exit commit) and the serial arm run on Sat 11-21 after T168's proofs [I: weekend]. *Amended 2026-11-16.*

### Reported values (no bar)

- J1 T0→T1; X1's count from Cmd-N. *(amended 2026-11-18, gate J)* In gate J, J1's T0 → T1 is 1:35 of served calls, not a time
  reading; E6's ten minutes stay on `firstrun:e2e`.
- Omni full-mode p95 and its degraded share; X3(b)'s queue wait and never-sent share.
- `relations.branch` p95 (≤150 ms expected *(cal.)*) and the canvas frame time p95 from the `test:graph-webgl` branch
  scene.
- Import parallelism: replay wall time serial against c = 2; R1's time, calls per chapter, yield and merged-entity
  statistic M (F4 C1's method); cap-bound sources (D23); permutation equality 20/20 (a test). *(amended 2026-11-18, LIVE-R1)* R1 read 981.9 s,
  36.82 calls per chapter and 2.50 entities per chunk; the statistic M is not computed yet (it needs the finished clone's database).
- Atlas metrics and the go or no-go.
- The ratchet values at exit; Settings entries per section; X9's held-out hit rate and X6's identical counts per locale.

### Slot plan

*Amended 2026-11-15: the adopted calendar* (`.cache/f6/replan-1115/merged-calendar.md` section 2, with the
orchestrator's decisions in `.cache/f6/RUN.md`, "Replan result and my decisions"). Times in this section, the budget
and the schedule are local -03: the Mac's zone has been -03 since 2026-11-13, so every time these sections gave in UTC
is converted (minus 3 h), and the 2026-11-11 table is kept below as history. D = the DEV-app slot (any Memora
Electron); L = the local-model slot (`LOCAL_MODEL_BUSY`); "both, idle" = a load-sensitive run; "≤3t" = at most three
agents, text only (they write code and run nothing). The hour-by-hour plan, with what each block needs merged, its
proof and what moves if it fails, is `.cache/f5/calendar-1115.md` (untracked).
*Amended 2026-11-16: the night-only calendar.* From Mon 11-16 20:00 the hour plan is `.cache/f5/calendar-1116.md` (untracked); the rows below from Mon 11-16 04:00 are replaced by the rows that follow them.

| When (-03) | Holder | Run (slots; agents) |
| --- | --- | --- |
| Sun 11-15 02:03 → Mon 11-16 about 02:33 (hard stop 03:33) | F4 | E1 run (both, idle; ≤3t) |
| Mon 11-16 02:40-04:00 | F4, F5 | E1's report and verdict; E1 reported to the owner; T73 (the 12B, 35B and 26B test models and the REFRESHP clone to `~/.Trash`, after the verdict; owner 2026-11-15); `docs/kpi-f4.md` and the F4 boxes committed with the "Close" section open (F4 does not exit here); the model-free non-regression gaps on `f4-close` that fit by 03:50; the cmdk-latency `Meta+K` fix (`.cache/f5/cmdk-meta-k.patch`) merged after the e2e `tsc`, before 04:00 |

Was (2026-11-15), the rows from Mon 11-16 04:00, replaced by the rows that follow:

| When (-03) | Holder | Run (slots; agents) |
| --- | --- | --- |
| Mon 11-16 04:00-10:00 | F5 | Block A, timing part (both, idle; ≤3t: R0, R2 and R1 write code): C3, the SEED30K benches, `bench:omni` ×3, `bench:branch`, X3b, `test:graph-webgl`, locate, library 10k, T176's measurement; the X7-REF replays' timed arms (serial against c = 2, D24) when they fit before 10:00 |
| Mon 11-16 10:00-17:00 | F5 | Block A, slot part (D and L; six agents, at most two running commands): `topics:e2e`, the golden-small replay, the X7-REF replays (calls per chapter; a timed arm run here is recorded as "loaded"), T112's pilot proof, J0 ×2, U2 for W2; R0's exports on a scratch PostgreSQL while no Memora Electron runs; F6's W0 frames rendered headless (one test process) |
| Mon 11-16 17:00-18:30 | F5 | the full `npm run check` and the electron-vite build (both slots; at most two agents running commands); after 18:30, F4's close (T105, the plan's phase line and `f4-final`; no slot) when these runs and F4's other non-regression items are green and E1 is PASS and reported, else Tue 11-17 or when the red item is read; nothing in F5 waits for it |
| Mon 11-16 18:30-22:30 | F5 | F5's live R1 (X7-REF on Codex c = 2; both; at most two running commands) |
| Mon 11-16 22:30 → Tue 11-17 08:30 | F5 | free: T69 arm 6 cancelled by the owner on 2026-11-15 (Q18 as amended); the repairs' session S1 may move here if its inputs are ready by 22:00 [I]; an F4 non-regression item on `f4-close` that did not fit by 03:50 runs here, model-free |
| Tue 11-17 08:30-11:30 | F5 | repairs session S1 on L (R1's replay, R6's G2a with the old helper, R7's N1, R5's stage 1); R0, R2, R4, T158-pre and T166-pre merged (U1, two critics), with the orchestrator's one-line J7 commit (U1): in `e2e/j7-settings.spec.ts` the rail-path `sectionProblems` stays an annotation and is no longer asserted (the X10 reading) |
| Tue 11-17 11:30-13:00 | F5 | W3 close: `firstrun:e2e` ×2 (≤10:00) and `test:graph-webgl` (both, idle; ≤3t) |
| Tue 11-17 13:00-16:00 | F5 | S2 on L (R3's gate); R6's helper built in R6's own worktree, which holds a real `native/mlx-helper/.build` directory (not the proof-worktree recipe's link to the main checkout's), outside R3's timed arms [I] |
| Tue 11-17 16:00-18:00 | F5 | S3 on L (R6's G2b and parity with R6's worktree helper, R5's stage 2, R7's N2 on outcome A) |
| Tue 11-17 18:00-21:00 | F5 | U2 batches on D (W3, Settings, T158-pre, T166-pre); R1, R5 (the held parent; its gated parts by the stage-1 rule), R7 or "not shipped", R3 or "to F6" merged; the repairs' cut-off is 21:00 |
| Tue 11-17 21:00-21:15 | F5 | R6 merged and the main checkout's helper rebuilt, with nothing running |
| Tue 11-17 21:15-23:00 | F5 | J7 ×2 (both; at most three agents, text only), after the one-line J7 commit of 08:30 |
| Tue 11-17 23:00 → Wed 11-18 03:00 | F5 | `journeys-f5` recorded (Codex R4; alone; ≤3t) |
| Wed 11-18 03:00-04:00 | F5 | a fresh BASE-J (misses 0; both; ≤3t) |
| Wed 11-18 04:00-11:00 | F5 | gate J (both, idle; ≤3t; the removal cards build only their own files); about 7.5 h if it runs as long as J1-J8 and J-idle twice did, so to about 11:30, and T157 starts at its end [I] |
| Wed 11-18 11:00-19:00 | F5 | T157 → T156 → T158 merged (no slot) |
| Wed 11-18 19:00-20:30 | F5 | the combined removal replay (both, idle; ≤3t) |
| Wed 11-18 20:30 → Thu 11-19 about 00:30 | F5 | T166 (chain go 20:30; merged about 00:30) |
| Thu 11-19 00:30-08:00 | F5 | T166's journeys (J1-J8 and J-idle, twice; both, idle; ≤3t) |
| Thu 11-19 08:00-11:00 | F5 | T167 (docs only; no slot) |
| Thu 11-19 11:00-19:00 | F5 | T168's proofs with the W4+W5 close check on T167's commit (both, idle for the timed parts; ≤3t during them) |
| Thu 11-19 19:00-23:00 | F5 | `docs/kpi-f5.md`; the gate X read (the aggressive E') |
| Wed 11-18 11:00 → Sat 11-21 (planned path) | F5 | one gate J loop: the fix by day Wed, gate J re-run Thu 04:00-11:00, the removals and T166 a day later, T168's proofs Fri 11-20 11:00-19:00 (at most three F6 text agents beside the timed parts after the 13:00 reset), the gate X read Sat 11-21 = E' planned (bound Mon 11-23) |

New slot rows (2026-11-16, the night-only calendar; -03):

| When (-03) | Holder | Run (slots; agents) |
| --- | --- | --- |
| Mon 11-16 03:21-03:37 | F4, F5 | This morning's runbook: S4 (notes.page PASS; locate read on a seeded re-run at 03:39), golden-small (red: the replay asked for a Codex refresh; green on the re-run with the replay guard at about 03:50; F4 closed 03:58), the full check and the build (green), Block A's timing part (C3 PASS; X3b red on its set-up; the rest read); R0, R2, R1 write code (≤3t); the repairs' build mode launched at 03:47 with its limit at 3, stopped by 08:10 and resumed at 20:00 if unfinished; three fix cards merged at about 05:05 (`2bdf04ff`, `c18e9b05` bench instruments; `e6d5e270` topic scope SQL; `559f0fc3` journeys credential re-key) and the S4 locate, X3b and bench:branch re-runs started at 05:06 (`.cache/f5/night-1116b/`) |
| Mon 11-16 20:00 → Tue 08:30 | F5 | R0 merged, the proof worktree created; R0's exports (no Electron), `topics:e2e`, T112, J0 ×2 (≤2c); the X3b re-run (only if not green on the morning's re-run), the W3 close's `firstrun:e2e` ×2 and `test:graph-webgl`, the X7-REF c = 2 replay (idle, ≤3t); U2 for W2, W3 and Settings (≤2c) (calendar-1116 §3.1) |
| Tue 11-17 20:00 → Wed 08:30 | F5 | merges of R2, R4, T158-pre, T166-pre; S1, S2 (R3's gate), R6's helper in its worktree, S3 on L (≤2c); the cut-off merges 05:00-05:30; R6 merged and the helper rebuilt with nothing running; J7 ×2 (≤3t); the serial arm's `4504acf7` worktree *(amended 2026-11-18, gate J)* the pre cards merged 20:23 (`0bce8729`); J7 passed twice at 21:06-21:08 (P at `ec7309f0`) and twice at 01:50-01:52 (P at `61c20c5e`) |
| Wed 11-18 20:00 → Thu 08:30 | F5 | `journeys-f5` recorded (alone, ≤3t), BASE-J, U2 for the pre cards, F5's live R1 (≤2c); or the X7-REF c = 2 replay in place of R1 *(amended 2026-11-18, gate J)* `journeys-f5`, its base and the live R1 ran the night before, Tue 11-17 → Wed 11-18 (REC from 21:08; LIVE-R1 23:47 → 00:03) |
| Thu 11-19 20:00 → Fri 08:30 | F5 | gate J (idle, ≤3t; the removal cards build only their own files), then T157 → T156 → T158 merged, then the combined removal replay (idle, ≤3t) *(amended 2026-11-18, gate J)* gate J itself ran Wed 11-18 01:24 → 01:49 and is green twice (the gate J line); the rest of the row is unchanged here |
| Fri 11-20 20:00 → Sat 11-21 about 20:00 | F5 | T166 and T167 merged; T168's untimed proofs; T166's journeys on T167's commit (idle); T168's timed proofs [I: weekend]; the X7-REF exit reading and serial arm [I: weekend]; F5's live R1 if not run on Wed's night *(amended 2026-11-18, LIVE-R1: R1 ran Tue 11-17 23:47 → Wed 00:03)*; `docs/kpi-f5.md` and the gate X read (aggressive E') |
| Fri 11-20 20:00 → Sun 11-22 about 12:30 (planned path) | F5 | the gate J fix merged, `journeys-f5` again if a key moved, BASE-J, gate J again, the removals and their replay, T166 and T167, T166's journeys, T168's proofs, the X7 replays, the gate X read (E' planned; bound Wed 11-25) *(amended 2026-11-18, gate J)* gate J ran on Wed 11-18 and is green twice |

History: the 2026-11-11 plan, superseded on 2026-11-15 (times converted to -03; the UTC value as written in brackets).

| When (-03) | Holder | Run |
| --- | --- | --- |
| Wed 11-11 until 20:00 (23:00 UTC) | F4 | T69 arm 5, T104, helper align, FRREC and replays, REFRESHP, E1 pilot if ready |
| Wed 11-11 18:00 (21:00 UTC) if free, or Sat 11-14 06:00 (09:00 UTC) | F5 | Gate M (about 1 h, DB only) |
| Sat 11-14 07:00 → Sun 11-15 08:00 (10:00 → 11:00 UTC) | F4 | SOAK24B (T102) |
| Sun 11-15 08:00 → Mon 11-16 08:30 (11:00 → 11:30 UTC) | F4 | E1 run |
| Mon 11-16 09:00 → 23:00 (12:00 → Tue 02:00 UTC) | F5 | Block A: J0 ×2, U2 for W2, `topics:e2e`, golden-small replay, C3, SEED30K benches, X7-REF replays, `bench:omni`, `bench:branch`, T112 pilot proof, full check |
| Tue 11-17 05:00-09:00 (08:00-12:00 UTC) | F5 | R1 |
| Tue 11-17 17:00 → Wed 11-18 03:00 (20:00 → 06:00 UTC) | F4 | T69 arm 6 (idle Mac; F5 ≤2 background agents) |
| Wed 11-18 and Thu 11-19, daytime | F5 | U2 batches, `firstrun:e2e`, `test:graph-webgl`, W3 close |
| Wed 11-18 night (optional) | F4 | T70, only if F4 runs it (Q18) |
| Sat 11-21 | F5 | Gate J (journeys ×2) |
| Wed 11-25 | F5 | J7 ×2, U2 for Settings, W5 close |
| Thu 11-26 → Fri 11-27 | F5 | T168 (gate X) |

## Budget

### Claude (the owner's plan)

- Calibration: about 1.4 weekly points per agent-day; 1 point ≈ US$39-46.

*Amended 2026-11-15: the current week's windows.* The weekly quota is shared by F4's close, F5, the repair cards
R0-R7, F6 and the owner's other projects; it resets on Fridays at 13:00. The reading was 33 % on Sun 11-15 at 04:45.
Overhead [I]: the orchestrator about 1 point a day beyond the 1.4, other projects about 3 points a week.

*Amended again 2026-11-15 12:50 -03: the owner raised the launch stop to 95 %* ("Pode subit para 95% o limite"; it
was 85 %) and added one composer action to F6. F6's sizes are now 112.75 agent-days, 157.85 points (D48's 112.5 and
157.5, plus 0.25 agent-days). F6 answered with a new launch order for window 2: the held set H (7.5 agent-days) and
T194b (2.5) wait for the Fri 11-27 reset. The reading at 17:58 on Sun 11-15 was 44 %.

| Window | Booked | Forecast at its end |
| --- | --- | --- |
| 1: Sun 11-15 04:45 → Fri 11-20 13:00 | 33 % used; F5 9.5 agent-days = 13.3; the repairs 11.5 with reviews = 16.1; F4's close 1; overhead 9.3 [I]; F6 7.0 = 9.8 | **about 82.5 %**. The room up to the 95 % stop is spent only after the Wed 11-18 12:00 reading confirms the calibration [I], in this order: T197 (2.45 points), T194a written as text (2.1), T238 and T196 (1.75). F6's stretch (T200 and T182, 7.35 points) stays out. *Amended 2026-11-16:* 48 % at 02:40 Mon; agent work 21.75 d (repairs 11.5, F5 7.0 in this window, T197 1.75, F6's W0 critics 0.5, the morning's fixes and X7's command 1.0) = 30.45; overhead 8.3: **about 87 % (86.5-89 %)**; after the Wed 11-18 reading T194a as text first; T238 and T196 before R only while the forecast stays ≤90 % at Fri 13:00; the stretch stays out; 57 % at 05:07 Mon. |
| 2: → Fri 11-27 13:00 | F5's tail (Fri 11-20 13:00 → Sun 11-22 on the planned path) 3.5, booked first; the refresh pass at E' 1.5 *(amended 2026-11-16)*; overhead 10 [I]; F6 58.75 = 82.25 | 97.25 % as booked, 95.85 % without T203 part a, so T193 waits for the Fri 11-27 reset (window2-order 6.1 item 2a): **about 92.7 %** (94.1 % with T203 part a). A card that overruns moves to the 11-27 reset |
| 3: → Fri 12-04 13:00 | overhead 10 [I]; F6 47.0 = 65.8 | **about 75.8 %** as booked (80.0 with F6's reserve); about 72.3 % with F6's slide rows 1-3 taken (76.5 with the reserve) |

F5's 9.5 agent-days are all booked in window 1 (the aggressive path), and the planned path's last day (about 3 points)
is booked again, first, in window 2: a conservative double booking, so each window carries the worse path; window 2's
overflow therefore delays only F6's launches [I]. *Amended 2026-11-16:* 7.0 of F5's agent-days fall in window 1 and 2.5 (3.5 points, the planned path's tail) in window 2. Readings: Wed 11-18, Wed 11-25 and Sat 11-28, each at 12:00; the slide
order is F6's (`.cache/f6/spec-final.md` section 9). The sum 7.0 + 58.75 + 47.0 = 112.75 checks.

The same day's first forecast, under the 85 % stop (superseded at 12:50): window 2 about 109 % with F6 at 68.5
agent-days, so about 17 agent-days waited for the 11-27 reset; window 3 about 85.7 % with that overflow.

History: the 2026-11-11 windows, superseded on 2026-11-15 (times converted to -03; UTC as written in brackets).
Starting point: 10% used at 01:30 on 11-11 (04:30 UTC); resets on 11-13 and 11-20 at 13:00 (16:00 UTC).

| Window | Work | Points |
| --- | --- | --- |
| Until 11-13 13:00 (16:00 UTC) | W0 + most of W1 (15.5 agent-days) + reviews + F4 close | about 27 |
| 11-13 → 11-20 | W1 rest + W2 + W3 (43.25, with gate D's +2.75) + reviews | about 68 |
| 11-20 → 11-27 | W4-W6 (20.5) + reviews | about 30 |
| **F5** | **79.25 agent-days of cards + about 6.25 of Opus reviews ≈ 85.5** | **about 120 (US$4.7-5.5k)** |

Rules:
- Launches stop at 95% weekly (the owner, 2026-11-15 12:50 -03; 85% until then). *(amended 2026-11-18, owner, Tue 20:29 -03: "Pode
  marcar para para em 98%")* The stop is 98% weekly from then; the pause under 1% left of any limit below still holds.
- No 5-hour window passes 85% (about 6 concurrent agents *(cal.)*, shared with the F4 close). The owner's answer was
  about the weekly stop, so this rule stands [I].
- Above 90%: at most two agents at once, so a launch cannot pass the stop by more than its own size [I]. The rule of
  2026-11-11 said "one or two Sonnet agents only"; with launches allowed up to 95%, the model follows the card.
- Any limit with less than 1% left pauses everything until the owner resumes.
- Drop order: second U1 rounds, then nightly journeys, then the Atlas spike moves a window. Gates and boxes are never
  dropped; F5 slips instead.

### Codex (`gpt-5.6-luna`; no ceiling, owner 11-11)

| Run | What | Tokens | Cap | Condition |
| --- | --- | --- | --- | --- |
| R1 | Live X7-REF import at Codex c = 2 | about 204k | 300k | After T122 and its replay (the X7-REF c = 2 replay, ≤40.0 calls per chapter: Tue 11-17 01:45-04:15); Thu 11-19 02:45-06:45 (the night of Wed 11-18); Sat 11-21 after T168's proofs and the X7 replays if that replay could not run on Mon 11-16's night, a repairs re-run took Wed's night, or the owner's N2c answer did *(amended 2026-11-16)* *(amended 2026-11-18, LIVE-R1)* Done: Tue 11-17 23:47:22 → Wed 11-18 00:03:52, 16 min (4 h booked), tag `R1-1117T2347`, 20 checks, none failed: wall 981.9 s live at Codex c = 2 on the product's lanes, 81 generative calls = 36.82 per chapter (bar 40.0), 203,416 live tokens of the 300,000 cap, yield 2.50 entities per chunk, 0 rate-limit lines, 0 failed AI calls, 0 failed jobs. Base: a clone of `env-g-m2b` with helper `44d081e0` (pairing of X7's replays), not `env-g-m2c`, which does not exist because R6 waits for the Metal Toolchain; whether R1 runs again after R6M is decided when R6M lands |
| R2 | B5 lane probe | about 60k | 80k | Only if R1 logs 429s *(amended 2026-11-18, LIVE-R1)* Not due: R1 logged 0 rate-limit lines (a 429 absorbed by a retry is not logged) |
| R4 | Cassette `journeys-f5` | about 40k | 80k | Only if T137 finds replay misses; planned Wed 11-18 20:45 → Thu 11-19 00:45 *(amended 2026-11-16)* *(amended 2026-11-18, gate J)* Done from Tue 11-17 21:08, with the recorder built that evening: REC `20261118T000816Z-rec` used 257,788 live tokens (the estimate was 40k, the cap 80k, passed; Q2 gives Codex no ceiling) because J1's first source through the Add flow re-derives every chunk's graph (55 knowledge-graph, 14 structured-output, 558 embeddings, 82 rerankings; J2: 11, 2, 152, 17, 1 atomic-note). Three later record passes used 7,020 (REC2), 14,490 (REC3) and 14,348 (REC4) |

Not run without the owner: **R3**, the paid API-key c = 4 import (about 204k tokens at that route's price-table rate);
default not run (Q17). All other F5 measurement costs $0. Only the orchestrator calls a provider.

## Schedule

| Wave | When (-03) | Cards | Agent-days | Ends with |
| --- | --- | --- | --- | --- |
| W0 | Wed 11-11 | T106-T108 | 1.5 | Gate D; mockups published |
| W1 | Wed 11-11 → 20:00 (23:00 UTC); rest Sat 11-14 | T109-T123, T138, T169, T170 | 18.5 | Gate M |
| — | Thu 11-12, Fri 11-13 | Mac off | — | — |
| W2 | Sat 11-14 → Mon 11-16 | T124-T137, T171 | 17.25 | Deps commit; T135/T136 on U1 by Sun 11-15; slot block A. *(amended 2026-11-16):* W2's U2 the night of Mon 11-16 (Tue 04:15-07:15) |
| W3 | Sun 11-15 → Tue 11-17 *(amended 2026-11-15; was → Thu 11-19)* | T139-T153, T173, T176 | 21.5 | U1 per card; U2 batches (W2, W3 and Settings Tue 11-17 04:15-07:15; the pre cards Thu 11-19 01:45-02:45); R1 (Thu 11-19 02:45-06:45, or Sat 11-21; *amended 2026-11-18, LIVE-R1:* it ran Tue 11-17 23:47 → Wed 11-18 00:03); the W3 close (full check and build green Mon 11-16 03:25-03:28; `firstrun:e2e` ×2 and `test:graph-webgl` Tue 11-17 00:45-01:45) *(amended 2026-11-16)* |
| W4 | Thu 11-19 → Fri 11-20 *(amended 2026-11-16; was Wed 11-18, and before that Fri 11-20 → Mon 11-23)* | T154-T160, T172, T175 | 10.5 | Gate J (Thu 20:30 → Fri 04:00; *amended 2026-11-18, gate J:* it ran Wed 11-18 01:24 → 01:49 and is green twice), then the removals (Fri 04:00-05:45) and their combined replay (05:55-07:25) |
| W5 | Wed 11-18 → Sat 11-21 *(amended 2026-11-16; was Wed 11-18 → Thu 11-19, and before that Mon 11-23 → Wed 11-25)* | T161-T167, T174 | 9.25 | J7 twice (Wed 11-18 05:55-06:40; *amended 2026-11-18, gate J:* passed twice at 01:50 → 01:52, `…045034Z-j7c` and `…045138Z-j7d`), then T166 and T167 merged (Fri 11-20 20:00-20:55); J1-J8 and J-idle twice on T167's commit (Fri 22:25 → Sat 05:55) |
| W6 | Fri 11-20 → Sun 11-22 *(amended 2026-11-16; was Thu 11-19 → Sat 11-21, and before that Thu 11-26 → Fri 11-27)* | T168 | 0.75 | T168's proofs Fri 20:55-22:25 and Sat 05:55-12:25 [I: weekend]; the X7-REF exit reading and serial arm Sat 12:25-17:25; gate X: aggressive Sat 11-21 about 20:00, planned Sun 11-22 about 12:30, no later than Wed 11-25 [I] |

*Superseded 2026-11-15:* There is no slack before gate X; a slip moves it day for day up to Tue 12-01, and F6 and F7
follow one for one (plan).
*Amended 2026-11-15:* gate X is planned on Sat 11-21, one gate J loop later than the aggressive Thu 11-19 23:00, and
its bound is Mon 11-23 (about 2 days of slack). What uses it: two gate J loops, a void `journeys-f5` record, a red
removal replay, a red T166 journey, a lost E1 (a host interruption restarts E1 once and moves F5 by a day; an E1 FAIL
needs a product fix and one 24.5 h rerun on a fresh clone, about 1.5 days or more [I]; either puts T69 arm 6 on a
later night, which amends Q18 again with a new pt-BR message to the owner). F6 follows by its own slip rule
(`.cache/f6/spec-final.md` 6.2). *Amended 2026-11-15 (owner, about 19:07 -03; Q18):* T69 arm 6 was cancelled by the
owner on 2026-11-15, so a lost E1 moves no arm 6 and Q18 is not amended again for it.
*Amended 2026-11-16:* gate X is planned Sun 11-22 (one gate J loop), aggressive Sat 11-21 about 20:00, bound Wed 11-25 [I]: two gate J loops end Mon 11-23 when the weekend days are usable [I: weekend], and each further red (a void record, a red removal replay, a red T166 journey) costs one working night; with night-only weekends E' is Sun 11-22 or Mon 11-23 (aggressive), Tue 11-24 or Wed 11-25 (planned), Thu 11-26 or Fri 11-27 (two loops). F6 follows by its slip rule.
Gate D added 2.75 agent-days (T176 and the growth of T120, T130, T131, T141 and T142); T176 runs beside the W3 chains,
and T142's growth (it also took the Inbox icicle's labels from T176 at the amendment's review) lengthens the chain
T142 → T151 → T152 from 3.5 to 4.0 days.

**Merge order.** Cards that share no chain file may merge in either order.

| Wave | Order |
| --- | --- |
| W0 | T106 → T108 (T107 and T109 are untracked) |
| W1 | T110 → T111 → T112 → T169 → T113 → T116 → T117 → T138 → T114 → T115 → T118 → T119 → T120 → T121 → T122 → T170 → T123 |
| W2 | deps → T125 → T126 → T124 → T127 → T128 → T129 → T130 → T131 → T132 → T133 → T134 → T137 → T171 → T135 → T136 |
| W3 | T176 → T139 → T140 → T141 → T142 → T143 → T144 → T145 → T146 → T147 → T148 → T149 → T150 → T151 → T152 → T153 → T173 |
| W4 | T154 → T155 → (gate J) → T157 → T156 → T158 → T159 → T175 → T160 → T172. *Amended 2026-11-15:* T158-pre and T166-pre (`.cache/f5/corrections-t158-t166.md`) merge before T157, at the night window's start on Tue 11-17 (20:00-20:45), after U1 on Mon night's captures *(amended 2026-11-16)*; T154, T155, T159, T160, T172 and T175 are merged |
| W5 | T161 → T162 → T163 → T164 → T165 → T174 → (J7 twice) → T166 → T167. *Amended 2026-11-15:* T166 also takes T167's final sync of `R/workspace/surfaces.ts` (keeping the live hosted entries, corrections file, correction 3), so T167 is docs only; T161-T165 and T174 are merged |
| W6 | T168 |

**Chains** (one owner at a time; a later link starts its edit after the previous merged; the full table is the spec's
7.3):

| File | Chain |
| --- | --- |
| `M/index.ts` | T111 → T170 → T123 · T125 → T171 · T141 → T150 → T173 · T157 → T156 → T158 → T160 · T166 |
| `M/ipc.ts` | T170 · T125 → T171 · T150 · T157 → T156 → T158 · T166 |
| `S/ipc.ts`, `P/index.ts` | T170 → T123 · T125 → T171 · T141 → T150 → T173 · T157 → T156 → T158 → T160 → T172 · T166 |
| `R/App.tsx` | T125 → T126 → T135 → T136 |
| Schema and migrations | T116 → T117 → T176 (only if its EXPLAIN needs a partial index: migration 0068, timed on gate M's clones before it merges) |
| Rules | `architecture.md` T111 → T120 → T125 → T137 → T167; `knowledge.md` T121 → T127 → T167; `frontend.md` T138 → T136 → T159 → T167; `data.md` T118; `ai.md` T122; `integrations.md` T141 |
| `docs/plan.md` | T106 → gate D amendments (F5AMEND) → T167 → T168 |

F4 close commits land on `f4-close` first and are cherry-picked forward; an F5 card touching a file of an open F4
card merges after it (D3).

## Plan boxes → cards

| F5 box | Cards |
| --- | --- |
| Shell, rail, navigator, panel stack, context panel; `memora://` router with per-panel history and Obsidian deep links | T120, T135, T136, T141, T143, T173 |
| Complete objects layer and `search.omni` | T117, T118, T119, T127, T128, T129, T169 |
| Cmd-K | T124, T145 |
| Ask with streaming and persisted answers | T116, T121, T129, T146 |
| Home; Library table; hover previews | T130, T148; T131, T149; T144 |
| Remaining pollers replaced by events | T113, T114, T115, T125, T126, T170, T171 |
| Playwright-Electron journeys (with Inbox triage stores) | T137, T154, T155, T174 |
| Scratch-profile mode of the matching runners | T112 |
| Startup guard | T111 |
| Settings v2 | T107 (mockups), T109, T159, T175, T160, T161-T166 |
| Remove the old top-level views and duplicate wiki browsers (and Jobs, the legacy Review queue) | T156, T157, T158, T166, T172 |
| Map › Relations | T133, T151, T152 |
| Map › Shape | T134, T142 |
| Atlas spike | T153 |
| Parallel calls inside one import | T122, T123 (R1) |
| Plan 4.5 indexes and read model | T117, T118 (D11, D27) |
| Design candidates and judges (owner 11-11) | T108 (from the design workflow); T176 (gate D's Inbox routing, D33) |
| Screens tool and four-state check (X5) | T138 |
| Record, rules, exit | T106, T167, T168 |

## Not in F5

- The P0 spill (D28) and "Verify on this Mac" (D29): after F7.
- Atlas as a product lens: F6, on the spike's go.
- Per-row `ts_config`; `root_source_id` and a partial chunk HNSW unless an EXPLAIN gate fails; SQL views for the read
  model; widening `objects.neighborhood`.
- To F6: the sigma 4 spike; the raw-palette codemod and the design-system finish; windowed ingestion; dropping
  `privacy_mode` and `fallback_policy`; rebuilding the advanced import editor (D32) and the first run's import step on the `#empty` drop zone (the design's X1 of 2 at the first run); legacy route mapping and claims
  remnants; the Keep and Remove label export (it reads J5's stores).
- Dropping the `similarity_debug_*` tables: not planned (the matching evaluation reads them).
- The paid-route import timing (R3): only if the owner approves (Q17).
- Streaming and veto for source-relation explanations: later.
- Bulk actions in the Library table.
- Adopting any benchmarked model, quantization or runtime: after F7, decision 26.
- Recalibration from real labels: F7.
- Upgrading the owner's DEV profile: never on refactoring code unless the owner asks.

## Repairs of SOAK24B (cards R0-R7)

The owner accepted SOAK24B's repairs line with its causes on 2026-11-15 and asked for each cause to be fixed in a card
of its own (`.cache/f5/repairs/cards.md`, untracked). One line per card, in merge order.

- **R2, an undecided judge pair** *(2026-11-16)*: a source pair the judge cannot decide after its repair no longer
  fails its relation-link job (SOAK24B's 2 failed link jobs). The pair is undecided: nothing is committed for it, its
  run state keeps its two attempts with its key out of `completed`, the coverage counts it (`undecidedPairs`, never
  `budgetExhausted`) and the jobs view warns with its count. One retry, through the daily cap's path (the next local
  day, P3, `retryUndecided`, no regeneration), asks again under its own run key; a job that carries the flag, or a
  queued job the retry merged into, queues none. A judge that stops answering or changes during the run still fails
  the job. `rules/knowledge.md` (Relations) is rewritten to match. No repair count, prompt, contract, pair key or
  cassette key moves; the soak report counts the undecided pairs beside the failed jobs. Proof: the unit and sidecar
  tests (no model replay) and a dark pt-BR capture of the jobs notice (`.cache/f5/repairs/R2-replay/`).
- **R4, topic naming records its rejection kinds** *(2026-11-16)*: every one of SOAK24B's 18 naming re-asks was a
  validator rejection of well-formed JSON and no run kept the kind. A rejection of `same_as_parent` that matched only
  the title the prompt held back (`parentHeldTitle`, the parent is named later in the job) carries `parentHidden`.
  The 15 kinds fall into three buckets (shape: malformed, missing, duplicate_answer, title_empty, title_format,
  description_missing, language_mismatch; bounds: title_length, description_length; quality: same_as_parent,
  same_as_child, duplicate_sibling, title_generic, title_identifier, language_heuristic). Each level's change-set
  summary and each job's result keep counts only (no proposed title; no migration): `rejectedFirst` and
  `rejectedFinal` by kind, `sameAsParentHidden`, `reasksBy` {shape, bounds, quality} and `reasksWithLaterLevel` (the
  job still had a level to name, so a hidden parent was possible). The soak's `job_done` record, the report's repairs
  check (one information line and `naming.*` data keys), `naming-report.ts` and the bench digest read them; the
  repairs bar, the rejection lines of the repair prompt, every prompt, contract and cassette key stay as they were.
  Proof: the unit and sidecar tests; the data comes from R5's stage 1 (no model run of its own).
- **R3, the judge's grammar** *(2026-11-17)*: not merged. Its gate ran complete and failed on McNemar (re-asks
  18.5 % with the grammar against 19.0 % without, 600 paired prompts, one-sided p 0.125): the judge's re-asks are
  domain refusals, which a grammar cannot remove. `grammar: false` stays for the judge; R2 ships alone. Numbers under
  "Night of 2026-11-17".
- **R5, topic naming: the held parent shown, descriptions to 300 (a D11 amendment)** *(2026-11-16)*: a parent this
  job names again after its children was shown to them as `parent: null`, which the template defines as "no name",
  while the validator rejected a child repeating its title (at most 5 of SOAK24B's 18 naming re-asks). The prompt now
  shows that held title as the parent; template, `topic.name` fingerprint, `topic-name-v2`, validator and repair
  lines are unchanged, and `sameAsParentHidden` now counts children that repeat a held parent shown to them. Only
  calls with a held parent move their cassette key (corpus-f2 about 57-64 first calls, which an env-c re-populate
  pays in record mode; a first run has none, so BASE-J is unaffected; `journeys-f5` records after this merge). D11's description bound: the owner on 2026-11-15, "Pode
  aceitar descrições de tópico de até 300 caracteres": the validator accepts a description up to
  `namingDescriptionAcceptMaxChars` (300 characters, or the configured prompt bound if larger) while the prompt still
  asks for `naming.descriptionMaxChars` (200), so no prompt or cassette key moves; `areas.ts` keeps the asked bound.
  The naming call's own grammar (`topicNamingCallContract`: a closed tuple of the asked aliases, `language` the code
  the validator accepts, title and description guarded at the storage limits 120 and 400, never 80 and 200) is on
  (`topicNamingCallGrammar`), by the stage-1 rule below. Proof: unit, sidecar and `swift test` (fixture
  `topic_naming_call`).
- **R5, naming replay** *(2026-11-17)*: stage 1 (the naming before R5; A 3x28, B 100, C 57 calls; 2,296 pooled
  topics) first-try topic rejections `language_mismatch` 92, `description_length` 30, `same_as_parent` 8,
  `title_length` 3, `duplicate_sibling` 2, `language_heuristic` 1: a shape kind other than `malformed` exists, so the
  call states `topicNamingCallContract` on both attempts; `language_heuristic` at 0.04 % of topics, so N2c is not
  built. Stage 2 (`bound,parent,shape`, the same inputs and seeds): no forbidden kind, `malformed` only at the token
  limit, guard-bound strings 0.08 %, at most one length rejection per A pass, `description_length` on B within its
  bar, B's first-try share at most half of stage 1's, title overlap against Codex mean +0.0024 with its lower 95 %
  bound at -0.0016, final validity 99.59 % against 97.10 %. Two bars miss, both on the held parent (C, 64 cases):
  first answers still repeat the held title in 17 (26.6 %, bar 10 %; 100 % in the recording) and one final answer
  does (bar 0; the validator refuses it, so that topic stays unnamed, never a stored title), which is also the one
  final below 100 %. By the card's rule a held-parent miss on the shipped parts comes to the orchestrator and the
  parts stay shipped: the held parent is a defect fix and `journeys-f5` records after it. Follow-up: the re-ask's
  wording for a held parent. Projected soak re-ask rate 8.81 %; R0's exposure: 10 held-parent children in 7 soak jobs
  (information).
- **R1, Areas: the call's own grammar** *(2026-11-17)*: both Areas calls state `topicAreasCallContract`: members an
  enum of the call's unit aliases; each titled fixed Area with room once, first, in alias order, its alias a constant
  and its members 0 to its room; then the new Areas, counted inside the band with satisfiable bounds, each with at
  least `min(hardMax, max(1, min(floor(U / most), floor((U - R) / max(least, 1)))))` members (U units, R the titled
  fixed Areas' room; the floor is a decoding aid the validator does not learn); a grammar too large falls back to the
  static one with one warning; `topicAreasRepairRevision` 2 asks a build whose last result is `invalid` at revision 1
  once more. Three replays of the same seven inputs, nine rounds each (63 answers), against a baseline of 3 usable in
  21 (aliases echoed from the topic rows): R1 58 usable (an answer could name a pinned Area twice), R1b 63 with 42
  repair calls, **R1c 63 of 63 usable** (exact upper bound of failure 5.7 %), no unknown alias, no count issue alone,
  the grammar on every call, one-topic Areas 0.0 %, **repair calls 21 of 63, all `missing-share`** (Wilson 22.9-45.6 %).
  The card's bar for repair calls (at most 3) is missed and recorded as a missed cost target, not waived by a changed
  threshold: every correctness bar passes, and of those 21 second calls 18 reach 90 % placed and 19 improve on the
  first (the model writes Areas of the floor's size and ends short on the 40-topic input). The orchestrator's
  decision; the owner may revisit it. Follow-up: a floor that covers small inputs, or no second call where it cannot
  help. Prompt, `topic-areas-v1`, the contract's name, the remote strict schema and every cassette key are unchanged.
- **R7, atomic notes: the note call enumerates its batch's chunk ids** *(2026-11-16; merged 2026-11-17 on N1's
  outcome A and N2 passed)*: all 5 of SOAK24B's note repairs were partial-path
  re-asks that carried the invalid notes and no chunk text, so a wrong chunk id could not be mended (3 returned
  `{"notes":[]}`). The product note path now states `{ ...atomicNotesStrictOutputContract, callContract }` on the
  first call and on the partial and the whole re-ask, where `callContract` (`atomicNotesCallSchema`) is the
  contract's own shape with `evidenceChunkIds` an array of the batch's ids (`z.enum`, at least one): a runtime that
  constrains decoding can no longer write an id outside the batch; a batch whose enumeration would pass the
  emitter's size falls back to the static grammar, and a batch with no chunk states none. The pinned path, the
  remote runtime's strict terms, the validators, the prompts and every cassette key are unchanged (a cassette key
  does not read the grammar). The notes prompt and output still carry chunk UUIDs, which deviates from
  `rules/ai.md` (model output never supplies canonical IDs; prompts a function of content); the compliant fix,
  aliases `c1..cN`, is a prompt change with re-recorded cassettes, planned after F6's exit runs. Note-yield
  comparisons across this change are marked "grammar narrowed" (KPI). Proof: unit tests and fixture
  `atomic_notes_call` (the Swift grammar tests read it); the replay (N1 from R0's `notes` export, then N2 on 30
  first calls, non-regression only) is `.cache/f5/repairs/R7-replay/`, its line follows at merge. The card
  assumed the soak's note calls ran at temperature 0; R0's export shows the soak rows' effective 0.7 (the profile's
  temperature wins over the note default), so both arms run at the soak's own parameters and N1 reads new samples
  of the same batches, not a reproduction.
- **R7, note replay** *(2026-11-17)*: N1 (the static grammar on the soak's five failed batches, three samples each
  at the soak's parameters): 15 input-faithful calls, 4 invalid items, every one of the chunk-id class: outcome A.
  N2 (the call's own grammar on 30 first calls, 5 of the soak's jobs and 25 random): every call decoded under the
  grammar, no runtime error, no failed job, no partial repair, 0 of 296 kept notes cite an id outside their batch,
  and the notes kept are 296 against the soak's 318 stored for the same batches (0.93, inside the +-15 % bar; no
  batch empty where the soak stored notes). The orchestrator read the grounding sample (10 notes with the start of
  each chunk): 8 are supported by the text shown, 2 make claims the excerpt does not reach, none contradicts its
  chunk.

### Morning of 2026-11-18: gate J at zero misses, gate U2's fifth reading, the removal chain

Times are -03. Run ids are UTC and all begin `20261118T`; as in the night's section, this one gives most of them from
the time on (`…140245Z-ga1`). The hand-over log `.cache/f4/RUN.md` holds every line, from its entry of 01:55 (after
gate J's first green, recorded above) to that of 14:41. The owner was away until about 10:10; the launch stop was 98 %
weekly. [I] marks the orchestrator's decision.

- **The removal chain (workflow `f5-removal-chain`, wf_5e98a4cc-771, launched about 01:53; merged as `78ef2d54` at
  04:50: 218 files, 1,032 insertions, 35,836 deletions).** Eight agents in sequence, T157 → T156 → T158 → T166 (more
  than three, with the reason logged: four cards that depend on each other through the chain files), each a Sonnet
  builder (medium; T166 high) in a worktree reset to the previous card's head (start `61c20c5e`) and an Opus (high)
  reviewer that re-ran the checks and fixed small things; tsc, narrow vitest, check:changed and ratchet through
  `cmd-slot.sh`, no app. 2 h 56 min (01:53 → 04:49), 2.2M subagent tokens; final head `367fdad6`; every reviewer's
  verdict "merge-after-my-fixes" (their fixes are in the chain).
  - T157 (`59293d85`, `26699f02`; review `14fd4fd9`): the Knowledge Graph dashboard, SourceConnectionGraph, both
    channels end to end, the Map's legacy graph host, LibraryView's graph tab, the `knowledgeGraph` namespace (keys
    still read moved to `notePage.graph` and `sourceRelations`); `renderer/legacy-modules.test.ts` created. The
    reviewer found that the test's "no file left" check could never fail for renderer files (glob keys): fixed and
    proven with probes; orphan CSS, a dead event and three dead exports removed; a test for the relation icons added.
    Open: `sourceDetailSchema.graph` has no renderer reader now (main still builds it): card.
  - T156 (to `f58ead92`; review `1cf95c71`): ReviewQueueView, SearchView, `search.query` and SearchService, the dead
    wiki views. Kept with their callers: WikiService (`wiki.search` feeds the evidence scope picker), `searchVector`,
    `reviewNote` (the note page). The DEV harnesses' `searchText` checks moved to the omni repository; the reviewer
    found that the new check in verify-phase2 could pass on a title-only hit (a tie): fixed in both harnesses; five
    deleted modules added to the legacy test; four unused `obsidianWiki` keys removed.
  - T158 (to `8a4e37d9`; review `a9b40748`): LibraryView, RecentObjects, ConsultationDialog, `consultation.ask`,
    `libraryList`/`libraryBrowse`. Kept: `knowledge.deleteSource` (the Source panel), `ingestion.process`,
    `obsidian-deep-link.ts`, ConsultationService. The reviewer removed what the builder left: about 480 lines of
    Source page parts only LibraryView imported, eleven dead exports, an orphan component, 20 consultation keys and 9
    organization keys. Behaviour changes accepted in what stays: the Monitoring and legacy Inbox links opened the
    Library destination and now open the source as a panel; Back and Forward on Home and Library now step the
    workspace. Open (function parity): "add a child source" has no new host (the old header passed a parent to
    ImportView; LibraryView was already unreachable at the base): card, F6's import rebuild.
  - T166 (to `c68c6efb`; review `367fdad6`): SettingsView, AiSettingsView, JobsView, MonitoringDashboard,
    DebugDashboard, TaskHistoryCleanup, the orphan cluster of the corrections file, LegacyMenu and the legacy panel:
    the rail is five destinations and Settings. Kept: `ai.disconnectOpenAiCodex` (Settings > AI), the jobs, monitoring
    and debug calls with live callers (Diagnostics, Activity, Privacy), `monitoring.detail` (F6 T203 gives it a
    caller). Activity's actions now navigate by `memora://settings/<section>#<id>`. The Help menu is an empty submenu
    (its only item was Monitoring). The reviewer removed 40 orphan message keys in five locales (the builder's diff
    counted a key as read when any template of its namespace survived). For F6 (T206, T207): the v1 half of
    `shared/settings-registry.ts` has no caller.
  - The ratchet after the chain: rawPaletteClasses 412 (was 1,491), arbitraryFontSizes 7 (41), windowDialogs 1 (12),
    productLinesOver200 123 (152), ruleLines 802. Reported by the T157 builder, outside the cards: `packages/db`
    `topicTreeWriters.test.ts` fails on the bench fixture `scripts/bench/clone-replay/fixtures/library-0065.ts` (raw
    inserts into topic tables).
- **Housekeeping at 01:55.** The four record runs' `profiles/` (they hold the real access token, encrypted) went to
  `~/.Trash/memora-jf5-record-profiles-…`; the credential file `~/.memora-jf5/codex.json` (600, no refresh token) was
  kept until the topic-overview card records again. Disk: 36 GB free at 01:54 (the night's ~30 journeys runs each
  cloned profiles and a cassette); the guard: no journeys run under 15 GB free. A Sonnet (high) agent drafted the
  night's decision lines in this file and the follow-up entries in `.cache/f5/w1-followups.md`.
- **The full check's two reds, fixed (`72429206`).** FULLCHECK on `78ef2d54` (04:50 → 04:52): 941 files passed, 2
  failed (11,606 tests passed, 2 failed), neither a product fault: the single-writer guard counted the bench fixture
  `scripts/bench/clone-replay/fixtures/library-0065.ts` (R0's, `a27d34bf`; check:changed never ran that test), and the
  motion-token floor asked for 5 tokenised animations where 4 remain after T157. Both fixed in `72429206` (30 tests of
  the two files green). FULLCHECK2 on `72429206`: **green** (943 files, 11,608 tests, 4 skipped; contrast 394 pairs);
  P rebuilt there; `npm run screens -- --check`: 960 captures, 0 failures
  (`memoraeterna-f5-proof/.cache/f5/screens/20261118-090538`).
- **The journeys on the post-removal build (chains R and S, 04:50 → 06:22).** P built at `78ef2d54` (04:53:22), base
  rec4s. ra1 `…075324Z-ra1` and ra2 `…080704Z-ra2`: J-idle, J1, J2 and J3 (2), 5 passed, twice. rb1 `…080355Z-rb1`:
  J5, J6, J7 and J8 passed, J4 failed ("suggestionLow: the note of the suggestion is the top panel",
  j4-relation.spec.ts step 6); rb2 `…081736Z-rb2`: J4, J5, J6, J7 and J8, 5 passed. Chain S ran J4-J8 three more times
  (rb3, rb4, rb5): 5 passed each, so J4 failed once in 11 runs that night. The orchestrator's guess at 05:21, before
  any diagnosis [I]: the seeded suggestion's note was already open in the stack (the diagnosis came at 10:45, below).
- **FR2 and TE.** FR2 (`firstrun:e2e`, one gated replay on `78ef2d54`, 05:22 → 06:02): **E6 PASSED**, 1,067 served, 0
  misses, T1 - T0 + D = 5:59 + 0:13 = 6:12 (`night-1118b/FR2/report.md`). TE (`topics:e2e` on `78ef2d54`) **failed on
  one cassette miss** (709 served, 1 miss): a topic naming call of the local writer (Qwen3.5-9B) that `e2e-plos-f4`
  does not hold. Not the removals: R5 (the naming call's grammar and the held parent, merged Tue 16:55) changed that
  request, and TE last passed on Mon night, before R5. To do: the F3 D41 route (`MEMORA_AI_CASSETTE_LOCAL_MISSES=live`
  with the installed writer) as an intended change of R5, or a re-record of `e2e-plos-f4`; the exit's `topics:e2e`
  needs one of the two. RRP is therefore half read: firstrun green, topics open.
- **Quota and state at the end of the night.** Usage 93 % weekly at 05:21 (Fable 50 %), stop 98 %: the removal
  workflow cost about 5 points. The plan at 05:21 [I]: no agent before the reset (Fri 12:59) except a small one for a
  red that blocks; T167, the topic-overview record card, J4's diagnosis and U2's fourth reading to wait for it. At
  06:23 nothing was running; disk 28 GB free; no Sleep line since 20:13 Tue; `refactoring` at `72429206`, 229 local
  commits above origin, nothing pushed.
- **The owner, back at about 10:10:** "1 - Pode gastar; 2 - Limpei a lixeira; 3 - Pode usar; 4 - Não entendi bem o que
  você quer", then "Pare nos 98% quando puder". So the rest of the quota was spent from 10:13 (94 %; Fable 52 %) with
  the stop at 98 %; the Trash was emptied (167 GB free); Codex use was accepted; point 4 was only a note (he was told
  so).
- **Gate U2, fourth reading (capture U2F `…131409Z-u2f`, 10:14 → 10:19, P at `72429206`, the borrowed 11-12 base, the
  list `night-1118/u2c-screens.json`: 31/31 opened, 0 contrast failures, 187 files; workflow `f5-u2f-critics`,
  wf_fee70acf-e1e, 4 Opus critics, 6.5 min, 781k tokens; raw `.cache/f5/u2/u2f-1118/critics-raw.json`).** Settings was
  left out: it passed twice and T166 took only its "old settings" link. Every finding of the third reading was fixed.
  Workspace: critic A pass, 8.5 / 8 / 8, 0 fix, 7 polish; critic B 8.5 / 8.5 / 7.5, 1 fix: the navigator's Recentes
  row of a source part is clamped at its end ("…Forgetting Curve ›…"; at 960 it reads like its paper). Destinations: 8
  / 7.5 / 7.5 and 8 / 7.5 / 7, each with 1 fix, the same regression: at 1440 the Inbox detail's two note excerpts ran
  past their cards, the second cut mid-word, and the pane scrolled sideways. The fix card (one Opus agent, 10 min;
  `074e8407`, `d95f3f38`, `fd32fbae`; merged as `a73832b9`): the Inbox excerpt box took its width from its own nowrap
  lines (a regression of `b8e3a41d` on 11-17), now `w-full min-w-0 overflow-hidden`, with a DOM test; Recentes fits a
  source part as "<work>… › <part>" (`partLines`); a chip's cut line ends on "…" and the tail stays whole;
  check:changed `--base 72429206` passed. Polish left: the stance legend (a shared key), the Entrada badge offset.
- **Gate U2, fifth reading (capture U2G `…133718Z-u2g`, P built at `a73832b9`: 31/31, 0 contrast failures;
  wf_d1664176-3aa, 4 Opus critics, 6 min, 801k tokens; raw `.cache/f5/u2/u2g-1118/critics-raw.json`).** The
  orchestrator's look before it (dark, 1440): both Inbox excerpts wrap in three lines inside their cards, no sideways
  scroll; Recentes reads "Replication and Analysis… › The forgetting curve". **The workspace group is accepted [I]:**
  pass, 8.5 / 8.5 / 8 and pass, 8.5 / 8 / 8.5, 0 fix (10 and 14 polish); the fourth reading's fixes are judged fixed;
  two independent critics at 8 / 8 / 8 with no product fix. **The destinations group is held** by one finding: one
  critic passed (8.5 / 8 / 8, with the finding marked "data"), the other read 8 / 7.5 / 7.5, "fix, product": the Map
  tree's "7 dias" column shows +1 on "Árvore inteira" and 0 on every topic, and Home says "já gerou 85 notas" beside
  "1 nota nova esta semana". The orchestrator checked it on the real import's base (gate run ma1,
  `j-idle/01-home-dark.png`: "Chegou 1 fonte e já gerou 85 notas" beside "Sua árvore · 85 notas em 10 tópicos · … · 29
  notas novas esta semana"): the product, not the thin base; arrivals are counted only from change sets of some
  origins and stay on the topic of arrival (`topicReadRepository.ts`). Polish recorded, not built: the 960 panel
  header cuts the part's name ("cur..."); Recentes breaks after "The"; Home chips keep one head word; one-line leaves
  end on a function word; the spine's word "Destino"; an entity opens no Recentes row; the stance legend; the Entrada
  badge.
- **The "new this week" count: built and reviewed, not merged.** Builder (Opus, 33 min; branch
  `worktree-agent-ae8d41d477c8a69dd` from `802317ea`: `01e59ebf`, `3eb2af21`, `65b11b9e`): one definition in
  `topicNewItemsSql` (`topicReadRepository.ts`): an item is new if it arrived in the library in the window (a current
  note created, or a source imported) and the active tree holds it now, counted once under its current primary
  placement; the candidates are rank-0 `item.place` events of change sets created in the window, checked by key; read
  only (no migration); the Map table's "Sem lugar" row gets its number; a new sidecar test with the four cases (4 of 6
  fail on the old code); check:changed `--base 802317ea` passed (330 files, 4,365 tests). He proposed amending D20
  (events now only point at candidates). His own caveat: in the week when the first build covers the whole library the
  tree and shape reads cost 70-150 ms at 30k notes (stable library: 1.8 to 8.9 ms), over the 20 ms bar of
  `topics.tree`; and he changed the benchmark's seed to date the build a month back. Two independent Opus (high)
  reviewers, both "merge after fixes": A (correctness) no blocker (Home's 7 × 24 h window against the Map's 7 calendar
  days; D20 to amend); B (cost and plans) two blockers: the count is computed for the whole tree on every read
  (first-import week: tree reads 28-30 ms at 3k notes and about 120 ms at 30k against the 20 ms bar; page area 82-257
  ms against 50), and the edited bench seed hides it; B wrote and measured a replacement SQL (no migration). All of it
  is in `.cache/f5/u2/u2g-1118/new-items-review.md`. Gate U2 therefore stands: workspace accepted, destinations held
  by this one count.
- **The journeys' loose ends (one Opus agent, 18 min; e2e only: `cbdf2c05`, `1c460698`, `f0c34ea7`; merged as
  `802317ea`).** J4's failure was the journey's: `pickRelation` ordered by relation id and once picked a relation the
  test had just seeded (random ids), so step 6 opened a note already on the stack, and the product focused it where it
  stood (design 8, rules 1-2); the pick now excludes the seed and step 6 checks the focused panel. The record run now
  also launches J3's walk, J4 and J8 on clones of its own base (J4's misses were an embedding and a relation
  explanation; J3 and J8 miss the topic overview); its teardown makes `<run>/stub/` (the stub credential written by an
  Electron one-shot, nothing decrypted); `base-j.json` names its cassette; a replay launch fails on any miss it left;
  J3 and J8 require the overview "ready"; the void list sees queued work. To watch: the live-screens Topic screen
  misses its own overview (the critics read an error state there).
- **REC5 `20261118T134435Z-rec5` (chain T, launched 10:44:33, P at `802317ea`; 10:44 → 10:56).** J1, J2, J3 read, J4
  and J8 all passed in the record (J3 with its overview required); 7 launches; 21,927 live tokens; 0 failed calls, 0
  failed or repeated jobs; the teardown made the stub base (`<run>/stub`: 85 notes, 10 topics, 138 relations, cassette
  `journeys-f5`). Recorded per launch: base 9 embeddings, 2 structured-output, 1 reranking; j1 5/1/1; j2 1/1/1; j3 4
  rerankings and the overview; j4 1 text-generation (the relation explanation) and 1 embedding; j8 8 rerankings and
  the overview. Its void list had 7 reasons, all of the new kind: topic-audit, relation-promote, topic-name and
  topic-areas jobs "queued or running when the app was told to quit" on the clones j4 and j8, which run paused with
  autonomy off, so queued work waits by design: harmless. **The take was accepted by hand [I]** (chain T had stopped
  on it); card: the void reason must not count queued jobs of a paused profile.
- **GATE J GREEN TWICE WITH ZERO MISSES (chain U, 10:57:08 → 11:30).** P at `802317ea` (app built at `a73832b9`, the
  post-removal build with U2's fixes; e2e only after it), cassette `journeys-f5` after pass 5 (2,069 json files), base
  `…134435Z-rec5/stub` (made by the record run's teardown: 85 notes, 10 topics, 138 relations), both drains, and the
  rule that a launch fails on any cassette miss. FILL3 `…135710Z-fill3`: 6 passed, 0 entries gained, 0 remote misses:
  on the record's own base no local pair is missing any more. ga1 `…140245Z-ga1` and ga2 `…141623Z-ga2` (10.5 min
  each): **J-idle, J1, J2, J3 read topic (overview required and drawn) and J3 X2, 5 passed, twice, 0 misses.** gb1
  `…141316Z-gb1` and gb2 `…142659Z-gb2` (3 min each): **J4, J5, J6, J7 and J8, 5 passed, twice, 0 misses.** This
  supersedes the 01:49 gate as gate J's record: the overview item and J4's flake are closed. Still open on the gate's
  record: X1 at the first run (5, F6), J1's T0 → T1 not a time reading, the two drains, J8's Option-5 note (not
  re-read), the void reason on paused clones (card).
- **The wind-down (11:41; the owner at 11:3x: "Pode terminar? Vou ter que sair em 20 min").** The exported sign-in
  file and REC5's profiles went to `~/.Trash/memora-jf5-credential-…` (the take is proven: gate J green twice with
  zero misses); `~/.memora-jf5/` is empty. `refactoring` at `802317ea`, 237 local commits above origin, clean, nothing
  pushed; P at `802317ea` (built at `a73832b9`). Usage about 96-97 % (96 % at 11:24, then the two reviewers): at the
  stop for practical purposes. Next, in order (agents after the reset Fri 11-20 12:59 unless the owner says otherwise;
  machine items on a night he opens): (1) the count fix's second round, re-review, merge, capture, the destinations
  read again, then gate U2; (2) T167; (3) TE after R5 (find an installed local writer; the D41 route) and the
  statistic M of LIVE-R1; (4) the exit proofs T168P, X7E, X7S, the exit journeys twice, `kpi-f5`; (5) the cards in
  `w1-followups` (the pill's "1 tarefa em espera", J8's Option-5, the void reason on paused clones, the live-screens
  Topic overview, "add a child source", the Help menu, `sourceDetailSchema.graph`).
- **Disk cleanup on the owner's word (14:41: "Mova para a lixeira o que não precisar mais ser usado").** The Mac's
  storage manager showed about 2 TB of documents on a 1 TB disk: APFS clones of the journeys' profiles are counted at
  full size; real state before: 756 GiB used, 146 GiB free. Moved to `~/.Trash/memora-cleanup-20261118/` (92 folders,
  manifest `.cache/f5/cleanup-1118.txt`): 56 journeys run folders of P (`p-journeys/`), the five `-x3b` runs of 11-16
  in the main checkout (`m-journeys/`) and 31 agent worktree folders whose head is merged into `refactoring` and whose
  tree was clean (`worktrees/`); no `git worktree prune`, no branch deleted: moving a folder back restores it. Kept in
  P's journeys scratch: gate J's four runs (ga1, gb1, ga2, gb2), `…134435Z-rec5` (the gate's stub base) and
  `…133718Z-u2g` (the fifth reading's capture). Not touched (still used or not checked): `.cache/profiles` (the live
  Codex sign-in is in env-g-m2b), `.cache/f4` (gate-m 104G apparent),
  `.cache/f5/scratch/{x7ref,night-1116a,night-1116b,triage-1116,fix-1116*,gate-m}`, `wf_f7dd8a2d-ecd-1` (the 11-12
  base of the live screens), `agent-ae8d41d477c8a69dd` (the unmerged "new this week" fix), the 23 worktrees whose head
  is not an ancestor of `refactoring`, `f4-w1-integration-part1*` and `serene-agnesi-acca0f` (not agent worktrees of
  this session), and the sibling checkouts.

### 2026-11-20: the exit batch

Times are -03. The hand-over log `.cache/f4/RUN.md` holds every line, from its entry of Fri 13:05 to that of 21:40. At
13:05 the owner opened a holiday window until Mon 11-23 about 11:30 ("Cota restabelecida. Estamos num feriado. O
nitebook vai permanecer ligado com amphetamine ativa até segunda por volta das 11:30. Pode continuar", then "Aproveite
esse período para fazer tudo o que puder"): the weekly quota at 0 %, Amphetamine's assertion present, AC power, 208 GiB
free, nothing running, head `802317ea`. [I] marks the orchestrator's decision.

- **The batch: eight direct agents, each in its own worktree from `802317ea` (13:05-13:13).** The "new this week"
  builder resumed for its round 2 (from `.cache/f5/u2/u2g-1118/new-items-review.md`); PILL (a scheduled job is not a
  waiting task); ALTKEYS (Option-1..6); JINSTR (the record summary's void reasons, `base-j.json`'s cassette check, the
  live-screens history keys); T167; TEROUTE; U2POLISH-D and U2POLISH-W (the fifth reading's two polish lists, built
  because one destinations critic of that reading stood below the bar on two axes, so both groups are read again).
  Direct agents rather than a workflow, because single cards must stay resumable by message [I]. Each merged after its
  review, with `check:changed` green on its branch:
  - by 13:50: T167 `bb28d4a0` (its fact-check corrections `8c0c2951`), ALTKEYS `e268161e`, JINSTR `f93a6a46` (a gate
    instrument: two reviewers), PILL `97bb886c` (two reviewers), U2POLISH-D `30997073` (the orchestrator read its
    captures), TEROUTE `33f84669`;
  - 14:05, U2POLISH-W `5269393c`: 12 of 13 findings; the spine's "Destino · Explorar" stays, as this record words it;
    eight of the findings show only on a live capture;
  - 14:38, the "new this week" count `34231eb0`, after the correctness reviewer's re-check of round 3 ("merge": findings
    1-7 fixed, the status filter complete, 3,709 randomized comparisons, 0 differences); head `34231eb0`, 294 local
    commits above origin; every card of the batch merged;
  - 15:13, `64b61f0b`: two guard tests of the full check that `check:changed` never runs, red in the exit chain's
    rehearsal (below). The shim-placement guard matched "import's" in two `topics-e2e` comments (reworded); the
    single-writer guard found the read bench ageing its own seed's change sets (the statement marked, and the guard
    accepts a marked statement in that script); both tests green;
  - 15:57, U2POLISH-W round 2 `eafdbec5`: `99b2e162` (the merge), `a39c0f21` (whole direction sentences per locale:
    "depende da outra nota", "é um exemplo desta nota") and `3ee8a794` (a closed topic row keeps its count on its last
    line), over the round's nine commits (`bb5dd60a` the regression, `513f3e82`, `d178a2a2`, `d8262a00`, `7f7f90ae`,
    `83950ace`, `a49081db` the docked Ask field's focus, whose body was remounted on docking, `2f303f34`, `bbd10921`).
    The round's §5.3 amendment is ratified by the orchestrator [I]; the live check of the Ask field's focus is owed.
- **JINSTR changes the journeys instrument.** The record summary's void reasons, `base-j.json`'s cassette check and the
  live-screens history keys, read by two reviewers because it is a gate instrument. It is the card the morning of
  11-18 named (a void reason must not count the queued jobs of a paused profile) [I].
- **"New this week": the cost accepted, option A [I] (14:05).** Round 2 was reviewed twice with no blocker. The cost
  reviewer's interleaved baseline at 30k notes (p95 ms; the parent / the fix in the all-new week / the rebuild week /
  a stable week): the root's `topics.tree` 5.4 / 48.0 / 42.2 / 12.1; the root's `topics.page` 58.0 / 97.4 / 96.1 /
  72.4 (already over 50 on the parent); `topics.shape` at depth 5 8.4 / 49.5 / 49.6 / 13.3; the per-endpoint p95 of
  the bench, tree 2.2 / 4.9 / 4.7 / 4.1, page 18.7 / 20.4 / 23.1 / 21.6, shape 8.4 / 49.2 / 45.6 / 13.3, under F2
  T16's bars 20 / 50 / 100 in all three arms. No cheap cut brings the root call under 20 ms in those weeks (the floor
  is about 22 ms for 30k placements). The definition and the acceptance are D20's amendments of 2026-11-20; per-topic
  daily counts kept by the writer (a migration) are an F6 option for the owner. The correctness reviewer found the
  two sides equal in 3,529 randomized comparisons and one new test failing by time of day (21:00-24:00 in UTC-3);
  round 3 took the test, a retention floor of `historyDaysMax` + 1 days, a both-sides test, one week-start
  implementation, the time-zone fallback, D20's wording and cost line, the status filter on the window side and the
  narrowed bench exemption.
- **LIVE-R1's statistic M = 64** (after-step A, `.cache/f4/out/LIVER1/`: 237 identity rows, 173 entities). Against
  the per-batch baseline 58: +6 = +10.3 %, a miss of the ±5 % band (`mVerdict` "miss", `mWithinFivePercent` false,
  partition F1 89.2 %, `secondRunDue` true; `c1.json`, `identity-compare.md`). Against X7G2's accepted 64: +0,
  "within" (`vs-x7g2.md`, partition F1 95.9 %); "within" holds only against X7G2, which read the same +6 over the
  per-batch baseline in F4 under the owner's acceptance of M = 64 against 58 (`docs/f4-decisions.md`, "Owner
  decisions of 10-24 (afternoon)"). Both reports warn that the extraction is not identical (245 rows against 237).
  Calls per chapter 36.82 and yield 2.50 as read on 11-18. Log `.cache/f5/night-1120/LIVER1-post.log`.
- **`topics:e2e` moves to the Hybrid route [I].** `e2e-plos-f4` was recorded with the local writer Qwen3.5-9B, which
  was deleted on the owner's word of 11-15, so neither F3 D41's live-miss route nor a re-record as it was is possible
  without installing a model (decision 26). TEROUTE gives `topics:e2e` the Codex record route of `firstrun:e2e`. Chain
  TE (`.cache/f5/night-1120/run-te.sh`, 13:50 → 14:30, rc 0; it held `LOCAL_MODEL_BUSY`; P at `33f84669`; the
  credential exported again from `env-g-m2b` to `~/.memora-jf5/codex.json`, mode 600, refresh token removed, 8,466
  min left, nothing printed): the record read E6 PASSED, 816 calls recorded, 335,986 live tokens of the 1,000,000 cap
  (`night-1120/TE-rec/`); the replay of `e2e-plos-f5` read E6 PASSED, 816 served, 0 misses, 72 notes and 10 topics as
  recorded, 10 topics named in pt-BR, E1 100 % (`night-1120/TE-rep/`). The credential file went to Trash
  (`~/.memora-jf5/` empty) and the lock was released. `e2e-plos-f5` is now the default cassette of `npm run
  topics:e2e` (with `--lane-timeout 45`); `e2e-plos-f4` is history. **What it leaves unproven:** R5's change to the
  local writer's naming request has no replay with a real local model.
- **Gate U2, sixth reading (capture U2H `20261120T173420Z-u2h`, P built at `34231eb0`, the borrowed 11-12 base, the
  same list: 31 screens, 124 PNGs, 0 contrast failures; workflow `f5-u2h-critics`, wf_dc31b183-3ee, 4 Opus critics,
  read-only, 7.2 min, 883k tokens; raw `.cache/f5/u2/u2h-1120/critics-raw.json`).** The capture is rc 1 on one check:
  the Topic screen's launch misses the overview call (the old base's cassette has none, and a launch fails on any miss
  since `f0c34ea7`): the known live-screens card, not fixed for this reading. J3 on the current build
  (`20261120T173706Z-j3h`, the rec5 stub base, `journeys-f5`) passed 2; its Topic panel captures, with a written
  overview, went to the workspace critics as a supplement. The orchestrator's look (dark): Home at 1440 with no
  "novas esta semana" clause (the base is 8 days old: correct) and the strip's names whole; the Map at 960 with names
  whole, no "7 dias" column, "0 itens em 7 dias". Settings was left out again: it passed twice and only a disabled
  toggle's opacity changed in a shared primitive.
  - **Destinations: pass at the bar with both critics** (8.5 / 8 / 8.5 each, no fix; the fifth reading's fix is gone,
    and 17-19 of 21 earlier findings are fixed, the rest partly). Accepted on capture `20261120T173420Z-u2h` at
    `34231eb0` and frozen for F5 [I]; its polish list (the chart's tints muddy in dark, the badge's corner, a dangling
    comma and separator, wording) is in `.cache/f5/w1-followups.md` for F6.
  - **Workspace: 8.5 / 8.5 / 7.5 from both critics, "fix"**: one regression of U2POLISH-W's finding 4 (at 960 the
    open source leaf shows "24" beside a source whose page says 85 notas) and seven polish findings (the open leaf's
    clamp on a function word, stub leaf heads with room to spare, a strip line starting on its separator, "ligadas:
    esclarece", "mais 6" against "mais N no tópico", the docked Ask field's focus still not shown, the body
    suggestions' wording, a lone glyph, 11 notas + 1 fonte against "11 itens"). The round went to the W builder and
    is `eafdbec5` above. Next: capture again (u2i), the workspace group read by two critics (the seventh reading), and
    the destinations files compared byte for byte with u2h (a changed file is looked at; none changed, the pass
    stands).
- **The exit chain, written and verified (15:02; workflow `f5-exit-chain-script`, wf_8795d862-ed3, two Opus agents:
  a draft, then a verification).** `.cache/f5/night-1120/run-exit.sh` and its runbook `EXIT.md`: 20 items, about 2 h
  27 min (BUILD CHECK GOLDEN SCREENS JA1 JB1 JA2 JB2 OMNI TE FR C3 S4A S4B TOPICREAD X3B BRANCH WEBGL X7E X7S;
  `EXIT_ONLY`, `EXIT_SKIP`, `EXIT_DRY`; results `night-1120/exit-results.json`). A rehearsal was launched at 15:02 on
  `34231eb0` (detached; the lid closed, Amphetamine's assertion present). It is not the exit reading: the workspace
  round was still out, and agents load the machine during its timed items; its purpose is to shake the chain out
  (X7E after the removals, X3B under the launch-miss rule, the benches from P). The main checkout stayed frozen (no
  commit, no merge) until GOLDEN's rc line. It found the two guard tests fixed in `64b61f0b`; on its J2 import-done
  capture (dark) the orchestrator saw a navigator row ("Procedimentos experimentais de / aprendizagem") with no count
  among its siblings (also on 11-18) and the pt-BR contraction "exemplo de a outra nota", both sent to the W builder
  (the second answered by `a39c0f21` [I]).
- **Not built in F5 (they stay follow-ups):** the live-screens Topic screen's missing overview (the destinations
  re-reading keeps the fifth reading's base, so only the fix changes), the Help menu, `sourceDetailSchema.graph`.
- **What follows (15:57).** When the rehearsal frees P: build, the u2i capture, the live check of the docked Ask
  field's focus, the destinations files compared with u2h, the workspace group read by two critics (the seventh
  reading); then the exit commit, the exit chain and `docs/kpi-f5.md`, whose first half (a draft with a marker for
  every value the exit run gives, the plan's exit line and the destinations boxes, this section) was launched at
  15:57 as T168's first half.
- **U2 for the cards with no live capture path: a third group, "interactions" [I] (16:12).** T124, T144, T146 and
  T150 have no live capture path (the U2 audit `night-1117/u2a-screens.md` says why). From the seventh reading a
  group "interactions" is read by two critics on the journeys' own captures (J1 and J2 the Add and import path, J6
  Ask and the Question page, J4, J5, J8) and on the offline screens of the primitives sheet, the hover card,
  quick-look, the Add menu and the drop overlay, flagged as offline. X11's named exemptions are accepted as recorded.
  Q17 (the paid clause) stays the owner's. At about 16:50 the owner, back at the Mac since about 16:40, said a weekly
  quota reset is available ("pode avançar nas tarefas pois podemos fazer um reset"): quota is no reason to hold work
  back, and he is told near 98 %.
- **The rehearsal ended (15:02 → 16:57) red only on CHECK and BRANCH; its logs are in `night-1120/rehearsal-1502/`.**
  CHECK's two guard tests were fixed in `64b61f0b`. BRANCH was red on ENV-G: `relations.branch` returned
  `suggested: null` on some edges, which its Zod schema refuses (ENV-C passed; it had passed on 11-16).
- **BRANCHNULL: a real-user defect the rehearsal found (`27a6fc0d`, follow-up `047aeb1d`; merged 17:23 after a
  reviewer's "merge").** `noteRelationStateSql.suggested` was SQL NULL on a legacy relation (pending review with band
  NULL: rows from before migration 0056). Since `567d4156` (11-17) `relations.branch` selects it as each edge's
  `suggested`, and the schema says boolean, so Map › Grafo would fail on any upgraded library (ENV-G: 108 of 108
  relations; ENV-C has none). The fix makes the state total (`r.band is not null and …`), and the guard test demands
  totality of every state; the follow-up proves it over all 18 rows the constraints allow.
- **Gate U2, seventh reading (chain U2I on `eafdbec5`, 16:57 → 17:21: live capture `20261120T195823Z-u2i`, 31
  screens, 124 PNGs, 0 contrast failures, rc 1 only on the Topic screen's known overview miss; journeys a
  `…200035Z-ia` and b `…201101Z-ib`, 5 passed each; offline screens 960 captures, 0 failures,
  `P/.cache/f5/screens/20261120-201351`; workflow `f5-u2i-critics`, wf_2c0cf91b-3c7, 5 Opus critics, 14.9 min, 1.37M
  tokens; raw `.cache/f5/u2/u2i-1120/critics-raw.json`).** The orchestrator's look before it (dark): the open source
  leaf shows no number, the open topic keeps "24" on its last line, and the docked Ask field shows its focus.
  - **Workspace: pass at the bar with both critics** (8.5 / 8.5 / 8.5 each, no fix; the sixth reading's regression is
    gone). Accepted on capture `20261120T195823Z-u2i` at `eafdbec5` and frozen for F5 [I]; its polish list is in
    `.cache/f5/w1-followups.md` for F6.
  - **Destinations: the sixth reading's pass stands** (41 of 52 files byte-identical with u2h; the 11 that differ,
    compared pairwise by a critic: 2 to 85 pixels of antialiasing and the graph lens's force layout; no regression).
  - **Interactions, first reading: 7 / 7.5 / 7 and 7.5 / 8 / 7.5, "fix".** Product fixes: the citation's passage
    landing had no "Aberto pela citação … · Voltar à resposta ⌘[" banner and marked the whole chunk; the drop overlay
    promised notes in modes that make none; the delete dialog's "2 connections" against "1 · 1 suggestion"; "Ligadas
    por exemplo?"; five identical "Tópico sem nome" rows during the first import. The offline screens were English
    only (the next ones run with `--locale pt-BR`). Card U2INT (one Opus agent, own worktree) builds the fixes and the
    group's polish; the destinations, the rail, the pill and what the workspace critics accepted stay frozen except
    the passage landing, the suggestion question and the navigator's unnamed-topic state.
- **U2INT merged (`013e30a9`, then `9ecf7fb7`; 19:08).** The citation's landing banner ("Aberto pela citação N de … ·
  Voltar à resposta ⌘["; no sentence mark, because citations store only the chunk's span), the drop card's after-line
  per mode, the delete dialog's counts apart, whole undirected questions ("Uma é exemplo da outra?"), unnamed sibling
  topics folded into one row "Organizando · N tópicos" and "Lugar em definição" on chips and ribbon, the first run's
  texts ("Tudo pronto"), the Ask error, the quick-look and hover-card placement, danger tokens, the import panel on
  tokens; the journeys it touches adapted (path chips, J1, J3, J4, J6 with hard expectations for the citation's
  landing). On `013e30a9`: offline screens of the interactions surfaces in pt-BR, 240 captures, 0 failures
  (`P/.cache/f5/screens/20261120-214449`); live capture `20261120T214801Z-u2k`; journeys a `…215020Z-la` 5 passed, b
  `…220048Z-lb` 4 passed and J6 failed on a strict-mode locator (two Question tops, one hidden, by design), fixed in
  `9ecf7fb7` (J6 reads the top panel of the destination on screen; J1 captures the fold closed). A first try (chain
  U2J) was refused: another offscreen Electron of the session counts as "another Memora Electron" for the harness.
- **BGWIN: test windows in the background (the owner, 18:50: test windows must open top-left, below every other
  window, without focus; merged as `81283b1c` at 19:30).** The DEV knob `MEMORA_WINDOW_BACKGROUND=1` is the journeys
  harness's default, with the opt-out `MEMORA_JOURNEYS_WINDOW=front` (the Measurement section's amendment of this
  date). Verified on the first launch: the harness logs "window background: bounds 0,30 …, level normal-1, focused
  false, dock hidden, page focus true", and the OS agrees (a CGWindowList probe: the Electron window at level -1, four
  normal windows of other apps in front). The orchestrator added the knob beside `MEMORA_DEV_BACKGROUND=1` in the
  untracked `.cache/f3/gate-r/run-golden.sh` and `.cache/f5/x7ref/run.sh`; X7S's worktree at `5aa8effb` has no such
  knob, so its one replay still opens the old way.
- **Gate U2 passed (eighth reading, 19:44; chain U2L on `81283b1c`, 19:13 → 19:29, background window: live capture
  `20261120T221354Z-u2l`, journeys a `…221604Z-ma` and b `…222626Z-mb`, 5 passed each, with J6's hard expectations
  for the citation, J4's no-overlap rule for the hover card and J1's fold, 0 "window placement" lines; workflow
  `f5-u2l-critics`, wf_e8a05116-d69, 4 Opus critics, 12.3 min, 993k tokens; raw
  `.cache/f5/u2/u2l-1120/critics-raw.json`).** Interactions: 8 / 8 / 8 from both critics, no fix (every fix of its
  first reading judged fixed; 14 polish findings each), on the journeys ma and mb and the pt-BR offline screens of
  `013e30a9`. Workspace: the seventh reading's pass stands (17 changed files compared with u2i: the greeting's hour,
  the interactions fixes; one polish regression, the "·" before "seção …" hugging the topic name on the source's note
  rows). Destinations: the sixth reading's pass stands (11 changed files compared with u2h). Settings passed twice on
  11-17. All polish lists are in `.cache/f5/w1-followups.md`. The four groups are frozen, and **the exit commit is
  `81283b1c` [I].**
- **The official exit run on `81283b1c`: all green (19:43 → 21:39; "red (rc): none; not green (parsed): none; not
  run: none"; `night-1120/exit-results.json`).** BUILD ok; CHECK 957 files and 11,845 tests passed, contrast 394
  pairs; GOLDEN (tag F5X1120b) four pinned digests unchanged, every remote call replayed; SCREENS 960 captures, 0
  failures (`P/.cache/f5/screens/20261120-224945`); the journeys twice with zero misses, xa1 `20261120T225819Z-xa1`,
  xb1 `…230848Z-xb1`, xa2 `…231142Z-xa2`, xb2 `…232218Z-xb2` (5 passed each); OMNI ENV-C p95 25.3 ms (SEED30K 122.1
  reported); `topics:e2e` (TE) 816 served, 0 misses; FR E6 PASSED, 1,067 served, 0 misses, 5:56 + 0:13 = 6:09; C3
  SOAKDB 32.67 ms, CORP 160.36 ms, 68 migrations; S4A 3.44 / 1.77 / 2.49 ms; S4B 0.75 ms; TOPICREAD three arms
  passed; X3B `20261121T001713Z-x3b` p95 51 ms; BRANCH ENV-C root 71.8 ms, ENV-G 4.4 ms, EXPLAIN PASS on both; WEBGL
  p95 12.9 ms; X7E (tag 1120T1943) 36.36 calls per chapter, 724 served, 0 misses, every check green; X7S the same
  counts, outputs equal across arms. The owner was at the Mac during the run; no timed item suffered.
- **X3(b) in the two window modes.** The exit run's X3B ran with the background window and read p95 51 ms; the
  rehearsal's X3B on `34231eb0`, with the window of before (the log's "front-ish" window), read p95 50.2 ms. No
  difference, so no separate front-window run is needed [I]. The readings are in `docs/kpi-f5.md`.
