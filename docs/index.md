# Developer documentation

Normative rules live in `RULES.md`, `STACK.md` and `rules/`. If a document here
conflicts with a rule, follow the rule and fix the document.

## Plan

- [plan.md](plan.md) — the Memora Eterna 2.0 refactoring roadmap: target
  architecture, phases F0-F7 with exit criteria, and the current phase.

## After F7

- [F8 design review](design/f8-emergent-ideas.md) — emerging ideas, the owner's decision on
  correcting relation directions, a worked example and a proposed pilot. Read with the
  [original proposal](ideias-emergentes-proposta.md) and its [six reviews](ideias-emergentes-passadas.md).

## Operational runbooks

- [postgres-sidecar.md](postgres-sidecar.md) — install and validate PostgreSQL,
  pgvector and AGE.
- [docling-sidecar.md](docling-sidecar.md) — build, verify and smoke-test the
  packaged Docling runtime.
- [local-models-and-packaging.md](local-models-and-packaging.md) — local AI
  runtimes, model storage, backups and desktop packaging.
- [matching-benchmark.md](matching-benchmark.md) and
  [matching-calibration.md](matching-calibration.md) — run the DEV matching
  benchmark and pilot. `matching-benchmark-settings.json` and
  `matching-pilot-settings.json` are read by tests; keep them in place.

## Measurements and decision records

Evidence gathered in phases F0-F5 that the plan's decisions rest on, and the
binding decision records of F2 to F5. The measurements are dated, not rules.

- [kpi-baseline.md](kpi-baseline.md) — the baseline of `npm run kpi` on restored
  library backups; the numbers the refactoring must beat.
- [spikes/spike-a-reranker.md](spikes/spike-a-reranker.md) — a local reranker as
  the relation decider (MLX first).
- [spikes/spike-a2-decisions.md](spikes/spike-a2-decisions.md) — the OpenAI
  Decisions API as an optional remote relation decider, on the same data.
- [spikes/spike-b-topic-tree.md](spikes/spike-b-topic-tree.md) — a deterministic
  topic tree built on real embeddings.
- [spikes/hardware-tiers-and-models.md](spikes/hardware-tiers-and-models.md) — hardware tiers (Apple Silicon and Windows), recommended local
  and cheap cloud models per tier, the detection design and the benchmark plan (decision 25; research of 2026-10-18).
- [spikes/local-writer-benchmark.md](spikes/local-writer-benchmark.md) — F4 T69, record only (decision 26): five
  local writers replayed on the recorded golden prompts; validity, repairs, speed, memory and yield, with the caveats;
  a sixth arm was cancelled by the owner on 2026-11-15, and nothing is pending.
- [spikes/f1a-matching-latency.md](spikes/f1a-matching-latency.md) — where note-matching time goes on
  the golden library and the ranked fixes behind decision 16.
- [spikes/source-relations-plan.md](spikes/source-relations-plan.md) — source matching cost, what the
  source layer adds to quality, and the options behind decision 17.
- [kpi-golden.md](kpi-golden.md) — the golden library baseline: pipeline time, AI calls, first v6
  matching measurement and replay determinism.
- [kpi-f1a.md](kpi-f1a.md) — F1a measurements: matching fixture on pinned notes, why the note layer reads
  22-24/28, and the evidence for the other F1a exit criteria.
- [kpi-f1b.md](kpi-f1b.md) — F1b measurements: decide-only matching v9 on the golden library and the
  fixture, locate and Note page latency.
- [f2-decisions.md](f2-decisions.md) — the binding F2 decisions (D1-D40), owner-question defaults, gates and
  measurement datasets for the Topic Tree Engine.
- [kpi-f2.md](kpi-f2.md) — F2 measurements, starting with gate W (the legacy wiki wipe).
- [kpi-f3.md](kpi-f3.md) — F3 measurements: gate X (M2), the 24 h soak and the close.
- [f3-decisions.md](f3-decisions.md) — the binding F3 decisions (D1-D48), owner-question answers Q1-Q20, gates,
  measurement rules and the budget for Relations v2 and the AI runtime lanes.
- [spikes/f3-m0.md](spikes/f3-m0.md) — F3 M0: the offline re-score of the pinned matching runs, the retrieval
  diagnosis and B4 behind gate 0.
- [spikes/f3-bakeoff.md](spikes/f3-bakeoff.md) — the F3 bake-off: the deciders' selection, the freezes and gate F
  (plan decisions 29 and 30).
- [topic-placement-calibration.md](topic-placement-calibration.md) — F2 T29a: the registered rules
  and the evidence for the placement and gate parameters of the Topic Tree Engine.
- [golden-library.md](golden-library.md) — the public reference library, DEV-only AI cassettes (record/replay),
  the golden runner, the F3 and F4 soaks, relation re-match, Decisions and probe runs, and the F4 writer benchmark.
- [f4-decisions.md](f4-decisions.md) — the binding F4 decisions (D1-D38), owner answers Q1-Q13 and the later owner
  decisions, gates M, S and X, the exit and carried bars (E1-E7, C1-C4), the 7-day soak plan and the budget.
- [kpi-f4.md](kpi-f4.md) — F4 measurements: gate X (E1-E7, C1-C4), the 7-day soak, the E1 day, the Local
  24 h re-run and the close.
- [f5-decisions.md](f5-decisions.md) — the binding F5 decisions (D1-D34), the owner answers of 2026-11-11, the gates
  D, M, U, J and X, the exit bars X1-X12, the slot plan and the budget; the dated records of the nights and mornings of
  11-16 to 11-18 (gate J, LIVE-R1, the removal chain, gate U2's readings), the SOAK24B repairs R0-R7 and the exit
  batch of 11-20 (gate U2 passed, BRANCHNULL, BGWIN, the official exit run on 81283b1c).
- [kpi-f5.md](kpi-f5.md) — F5 measurements: gate X (X1-X12), gates D/M/J/U, the non-regression list, R1, Atlas and the close.
- [f6-decisions.md](f6-decisions.md) — the binding F6 decisions (D1-D89), the owner answers of 2026-11-14,
  2026-11-15 (two exit runs replace the seven nights) and 2026-11-20 (the 3D map spike), the
  gates, the exit bars E1-E9, the slot plan, the budget and the dated records of T233's rounds and the nightly
  runner's first real runs.
- [design/f6-visualizations.md](design/f6-visualizations.md) — the binding F6 visualization design record (gate V0):
  decisions D-V1..D-V12, colour system, shared chart system and the five visualizations, then "As built (2026-11-27)"
  (what T233's third round changed and what is not at the bar). Its annexes hold the orchestrator's choices, the notes
  of rounds 2-4 and the two round-4 critic reports, and one points to the accepted Ramo frame at 40 topics. Mockups,
  renders and generators are in `design/f6-mockups/`.
- [design/f6-mockups/manual-entry/](design/f6-mockups/manual-entry/notes.md) — T237's accepted design of the book
  workbench, the part composer and editing in place (D47): 28 pages (pt-BR and en, dark and light, 1440 and 960)
  with their generator, the frame-by-frame notes, the orchestrator's evaluation and the last critic round; the
  pt-BR 1440 renders are kept beside the pages.
- [kpi-f6.md](kpi-f6.md) — F6 measurements: the pre-registration (profiles, counted paths, the run procedure and
  "Exit runs", the ingestion A/B, the visual bars, E1-E9) and, at exit, the exit runs.
- [kpi-f7.md](kpi-f7.md) — F7 measurements: gate T (the trial worktree, the guide's command proven from it, the
  nightly runner's start) and, as F7 goes, the nightly runs, the update points and the exit.
- [spikes/atlas-f6.md](spikes/atlas-f6.md) — F6 T228, record only: whether a Gosper-curve map of the topic tree is
  the same on every draw, stays put as the library grows and names its areas; no-go on the frozen gate (D12).
- [spikes/map3d-f6.md](spikes/map3d-f6.md) — F6 T249, record only: the 3D map spike's frozen gate and its stage 1
  (a weighted Voronoi Atlas of the topic tree: repeatable and fast, no-go on stability; stage 2 not run).
- [spikes/sigma4-f6.md](spikes/sigma4-f6.md) — F6 T229, record only: whether sigma 4 draws the branch graph as sigma 3
  does and drops its two workarounds; go by the registered rule with named costs, adoption after F7.
- [spikes/atlas-f5.md](spikes/atlas-f5.md) — F5 T153, record only: whether a 2-D UMAP map of the topic tree keeps its
  branches together and stable across seeds; no-go on the frozen criterion (contiguity met, seed disparity not).
- [design/f5-workspace.md](design/f5-workspace.md) — the binding F5 workspace design (gate D): layout, tokens,
  components, pages, keys, pt-BR copy and the per-screen checklist, reconciled with the F5 decisions; mockup in
  `design/f5-workspace/mockup.html`.
- [settings-inventory.md](settings-inventory.md) — F4 T68: every persisted setting with its reader, default, screen,
  fate and E7 category; the 35/43 counts and the 17 matching controls verified; the dead settings; the pair-key fields.
- [f7-guia-do-teste.pt-BR.md](f7-guia-do-teste.pt-BR.md) — the owner's trial guide for F7, in Portuguese (pt-BR): the
  start command, what to try and how to report a finding.

## Archive

`archive/` keeps earlier implementation plans, milestone reports, rollout notes
and benchmark/pilot reports unchanged for historical reference. They are not
normative and may describe behavior that the plan replaces. Links inside
archived files may point to rules that no longer exist.
