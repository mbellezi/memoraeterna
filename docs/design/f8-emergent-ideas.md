# F8 design review — emerging ideas

2026-12-12 · Reviewed against `e071d731`. [F7](../plan.md#f7-owner-trial-and-fixes-after-f6) remains
active. This review supplements the [December 8 proposal](../ideias-emergentes-proposta.md),
[six passes](../ideias-emergentes-passadas.md) and [chat sketch](../chat-biblioteca-ideias.md).
It records one new owner decision. The design, experiments and thresholds below are proposals.
No F8 feature has shipped.

**Recommendation.** Test whether seeing two passages together helps the owner form a question,
explanation or experiment that neither passage offers alone. Test model writing separately. A useful
lead can survive a weak writer, and an attractive paragraph can hide an empty connection.

Keep the owner's seed, the dedicated *Ideias* destination, notes, relations and the entity graph,
*Tensão* even at zero, and explicit marking of material from outside the library. The first trial
needs neither a chat agent nor a web connection.

| Next decision | Recommendation |
| --- | --- |
| [Correct a kept arrow](#correcting-an-arrow) | Approved by the owner. Keep this useful independently of the outcome of the ideas pilot. |
| [Which leads to count](#which-leads-can-we-actually-show) | Recount the 35 cross-source candidates with current evidence. Retain neutral paths when a direction is missing. |
| [What to build first](#proposed-pilot-after-f7) | Test leads against the same passage selection without a lead. Compare the two writing methods only on fresh seeds. |

## What counts as an emerging idea?

**Try removing each source in turn.** If the same specific proposal survives either removal
unchanged, classify it as a reminder or a restatement. Ask what each source contributed and what
would make the proposed connection fail. A person can do this check without extra generation.
This adapts the [disconnected reasoning test](https://aclanthology.org/2020.emnlp-main.712/)
from question answering. Its value for personal ideation still needs testing.

### Worked example — when should a dismissed lead return?

This is a hand-built example using two synthetic works from the repository. It illustrates the
desired result. There is no claim that the current graph retrieves this pair.

| Origin | Content |
| --- | --- |
| *Da biblioteca* · [Q3](../../scripts/fixtures/matching-benchmark.json#L227) | A delivery was repeated after its receipt expired while retries were still possible. |
| *Da biblioteca* · [R2](../../scripts/fixtures/matching-benchmark.json#L569) | A work can keep its identity as individual versions receive distinct identifiers. |
| *Fora da biblioteca* · proposed idea | Give a lead a stable identity and a separate record of the evidence seen when it was dismissed. Keep the dismissal through reprocessing. Offer a separate way to inspect material changes. |
| *Fora da biblioteca* · test | Rebuild unchanged notes, then change a cited premise. The first run stays quiet. The second shows what changed only when the owner asks to revisit dismissed leads. |

Q3 supplies the risk of forgetting a previous action. R2 supplies the distinction between an object
and a version. “Keep track of old leads” would lose both the failure mode and the test.

### Three changes worth trying before adding more types

1. **Look for the missing comparison.** [P01](../../scripts/fixtures/matching-benchmark.json#L6)
   describes recall with correction. [P03](../../scripts/fixtures/matching-benchmark.json#L43)
   combines public pressure with no correction. Ask “Would the result change under pressure **with**
   correction?” The missing combination is a useful experiment even if every pair is already linked.
   Keep it distinct from *Tensão*. Use a fixed question when the conditions must be identified by
   the reader. Never infer a contradiction just because two outcomes differ.
2. **Let the owner replace one premise.** Keep the seed and one passage fixed. Ask for a different
   work on the other side. Show exactly which premise changed. This tests whether the idea depends
   on that source, helps escape repeated suggestions and gives a useful next move after “I knew that”.
3. **Ask for a limit before offering prose.** Alongside the blank draft offer “Em que situação isso
   deixaria de valer?” Make it optional. Keep the draft intact if the owner requests a model version.
   Record authorship separately from the two evidence labels. An owner's own conjecture is outside
   the cited material even when no model has been used.

Two studies make timing worth testing. [Qin et al.](https://arxiv.org/abs/2502.06197) found fewer
original ideas with early model use in a writing study of 60 people. In a different task with 247
participants, [Creative Momentum Transfer](https://ijcai.org/proceedings/2025/1142) found that
early suggestions could help creativity while also increasing anchoring. Keep writing available on
request and test the effect of showing the question first.

[Quologue](https://hcirxiv.org/2026.chi.388/) followed ten readers for eight weeks as they revisited
their own e-book highlights with an LLM. This is relevant evidence for reflection on a personal
collection. It leaves open whether graph-selected passages produce better ideas than search.
[Napkin](https://support.napkin.one/en/articles/16730476-how-napkin-works) already describes
associative exploration of saved ideas. The useful product test here is whether the owner can trace
a surprising claim to its premises, change one, and still find a reason to act.

## Correcting an arrow

**Owner decision, December 12.** Let the owner correct the direction of a relation they already
kept. Keeping the connection and deciding which way it reads are separate decisions. This does
not authorize automatic changes to human choices.

### What works today

The [note card](../../apps/desktop/src/renderer/components/note-page/RelationEvidenceCard.tsx)
offers both readings and *Sem direção* when reviewing an eligible suggestion. *Manter* saves the
choice. [The tests](../../apps/desktop/src/renderer/components/note-page/relation-evidence-card.test.tsx)
also cover the absence of the picker on kept and applied rows.
The whole-library [Setas control](../../apps/desktop/src/renderer/workspace/destinations/map/library/library-filters.tsx)
changes the drawing. It cannot establish the subject of a sentence.

The [visibility module](../../packages/db/src/repositories/note-relation-sql.ts) resolves which
directions may be stated. A new directed relation may show the owner's choice or a clear Decisions
verdict. The typer's guess stays in the audit. Legacy rows retain their existing reading. The two
stored endpoints are sorted by ID, so their order says nothing about meaning.

### Proposed interaction and write

1. Start on the note's evidence card with *Corrigir direção*. The graph and a lead can open this same
   card. Show both note titles and original passages. Offer complete sentences, for example
   “A depende de B”, “B depende de A” and “Sem direção”. Preselect the current reading. Explain that
   the arrow runs from the subject to the object. A prerequisite can sit at the **tip** of the arrow.
2. Initially allow corrections on current, kept, non-legacy pairs with a [directed type](../../packages/domain/src/knowledge.ts)
   (`supports`, `extends`, `depends_on`, `example_of`, `clarifies`). For `contradicts` and `same_as`
   both readings mean the same thing. Leave them without an arrow. Keep review for suggestions.
   Extending correction to automatic, unreviewed applications would also need to protect that choice
   from the next match. Leave that scope open.
3. Provide a separate owner command. A second [review](../../apps/desktop/src/main/services/relation-review-writer.ts)
   deliberately leaves an existing verdict untouched. Validate the relation, expected revision and
   subject (one endpoint or none) at the boundary. Lock and recheck the pair, type, evidence and
   version. A stale card reloads before the owner can retry. An unchanged choice writes nothing.
4. Save only direction, its owner attribution and revision. Preserve pair ID, type, band, scores,
   evidence and verdict. Record before and after in the [relation history](../../packages/db/src/repositories/relationEventRepository.ts)
   in the same transaction and enqueue recomputation for affected source roots. A distinct correction
   event would require extending the database's event-kind constraint. Offer undo against the same
   revision guard, including restoration of the earlier attribution.
5. After commit refresh both notes, graph, dependent explanations and leads. Discard stale in-flight
   explanations. Mark a saved idea's changed premise without rewriting the idea. Opening a lead or
   saving a correction must not itself request model prose.

**Acceptance case.** Start with “A depends on B”. Reverse it from B's card. Both cards must now say
“B depends on A”, and the graph must show B → A. Clear the direction, rematch, reopen and verify a
plain line with the same kept pair. Undo restores the last reading. A second stale editor cannot
override it. A removed pair cannot be revived. Test both UUID orders, a symmetric type, a lost
passage and a failed transaction.

### What the arrows can reveal

For the same three notes, each shape asks a different question. These examples use `depends_on`
on both edges. Every suggestion keeps its badge. Never turn two hops into a new stored relation.

| Shape | Reading | Question to try |
| --- | --- | --- |
| A → B → C | A requires B and B requires C. | Could a different way of achieving B remove the need for C? |
| A → B ← C | A and C share a prerequisite. | What would fail together if B disappeared? |
| A ← B → C | B needs both A and C. | What would happen with only one prerequisite in place? |
| A — B → C | Only the second direction is known. | What role does B play in A? Show both passages and allow the owner to leave this open. |

For mixed types, read each edge with its own verb. “A exemplifies B” and “B supports C” do not
establish that A supports C. Where direction is unknown, a neutral path is still a useful lead.
Offer correction in context when it would change the question. There is no need to review a backlog.

### Can automatic directions improve?

The [F3 experiment](../spikes/f3-bakeoff.md#gate-f-reads) found 56.7% direction accuracy and
41.7% agreement under reversed input order for typer revision 2. Even when both orders agreed,
accuracy across the two revisions was only 73–76%. The clear Decisions subset reached about 78%
on 37 of 60 pairs. These are historical measurements on different subsets. They explain
[decision 31b](../plan.md#2-owner-decisions-binding) and do not establish reliability on this library.

Try a separate **offline** test of role identification with the type fixed. For `example_of`, ask
which passage gives the instance and which states the general rule. For `depends_on`, identify
what needs what. Require evidence on both sides and allow “insufficient context”. Compare this to
the current method on the same labelled public or synthetic pairs. Repeat with input order reversed.
Extend the [existing order test](../../apps/desktop/src/main/services/relations/relation-typing-check.ts)
with per-type accuracy among answered pairs, coverage, reversed arrows, abstentions and cost.
Keep the original all-pair metrics and the historical 85% accuracy and 90% order-consistency bars
visible. Always abstaining cannot pass. Freeze choices before evaluating on new works.

[Lyu et al.](https://arxiv.org/abs/2105.09045) measured direction separately from relation
classification. [Liu et al.](https://aclanthology.org/2026.groundlm-1.61/) tested order effects in
pairwise judging. Their tasks differ from note matching. Agreement alone cannot validate a direction.
Keep the experiment out of the live graph pending a separate decision on 31b.

## Which leads can we actually show?

The [December counts](../ideias-emergentes-passadas.md#o-que-conferi-no-banco) imply the table
below by subtraction. These are the original 113 reported candidates. The overlap is 27. No owner
profile was opened for this review.

| Reported endpoints | Reported as judged and left out | No judgment reported | Total |
| --- | ---: | ---: | ---: |
| Different sources | 27 | 35 | 62 |
| Same source | 35 | 16 | 51 |
| Total | 62 | 51 | 113 |

**35 is a starting pool.** Recount distinct unordered endpoint pairs, paths through B, and root-work
pairs separately. Multiple intermediaries can explain one lead. Five of the 80 historical relation
rows involved replaced notes. The 50 reported chains need a new count with **both** directions
displayable and aligned. A stored decision alone cannot tell how close a pair was to passing.
Decider identity, input hashes, scale and calibration matter, as the
[decision repository](../../packages/db/src/repositories/relationDecisionRepository.ts) illustrates.

| Original draft | Recommended reading for the pilot |
| --- | --- |
| “A and C have no relation” | “A and C both connect to B. No direct link is shown in this scope.” Check the full permitted pair before claiming absence. For entity-only leads name the shared entities and show their passages. |
| “A and B contradict each other” | Show the status of the recorded `contradicts` edge. For a suggestion, ask whether both authors address the same question under the same conditions. Keep the count visible even at zero. |
| *Ponte* | Use *Ponte possível* for weakly connected branches. The [Map](../../apps/desktop/src/renderer/workspace/destinations/map/library/library-model.ts) already calls existing cross-branch connections bridges. Compare branches at the same depth using primary placement, show the actual counts and require a citable example from each side. |
| “No AI” | Browsing by item and lexical search can use zero calls. [Full search](../../apps/desktop/src/main/services/search-omni-service.ts) uses the routed embedding model. For offline leads allow only an available local route, otherwise explicitly use text alone. Never send a seed just to show leads. |
| Two sources | Require different root works at the endpoints. Chapters from one book count once. Collapse repeated passages and flag known duplicates. Different works can still quote a common source. |

**Eligibility comes before ranking.** Apply scope, exclusions and current evidence before expansion,
counts, ordering and any provider request. Use canonical repository reads. The Map can
[truncate its result](../../packages/db/src/repositories/relationLibraryRepository.ts), so an absent
line on screen cannot establish a gap. Say when matching or graph data is incomplete. Do not infer
zero connections from a failed read.

Use shown edges only. For a missing link exclude a direct relation in **any** state, including
withdrawals and removals. For the pilot also exclude endpoint pairs with a recorded decision or
uncertain decision history. Report excluded counts only. Keep below-pass examples inside the
[calibration flow](../../packages/db/src/repositories/calibrationSampleRepository.ts).
If a direct link exists, a comparison of its stated conditions can still be useful on that link.

**Order for variety.** Within a seed, preserve the weakest edge's review status (kept, applied,
suggested). Compare a plain count of shared neighbours with the sum of `1 / degree(B)` for
distinct shared B nodes in scope. The latter discounts hubs, following
[Zhou et al.](https://arxiv.org/pdf/0901.0553#page=8). It predicts links, so evaluate usefulness
separately. Interleave different pairs of works before repeating one. Test whether the two passages
use the shared term in a compatible context. [Kim and Song](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0215313)
found that context helped filter paths in two domain-specific examples. Their effect size cannot be
assumed here.

## Proposed pilot after F7

**A check run for this review.** In the [synthetic tuning fixture](../../scripts/fixtures/matching-benchmark.json#L739),
take only `expectedRootPairs` with `partition = tuning` as undirected edges. The 40 tuning works
have 26 expected edges. Enumerating unordered neighbour pairs at each centre gives 24 two-hop
paths, all closed, in eight triangles. Hide one edge at a time and 24 of 26 have a common neighbour.
That result follows from the labels' structure. Use it for regression checks only. It measures
neither ranking nor discovery on the owner's note graph. Add open paths, wrong-way arrows,
homonyms, same-work chapters, duplicated passages, excluded intermediaries and removed pairs
to a separate synthetic check before any owner trial.

### 1. Does the lead help the owner think?

Freeze a snapshot and seed list before inspecting the results. Use half chosen by the owner and half
sampled by a recorded rule across topics with multiple works. Keep zero-result seeds in coverage.
Record why they were empty. Count distinct root pairs and repeated endpoints. A small library with
several independent comparisons can support a pilot. A large one with a single recurring pair cannot.

Start with 12 seeds, balanced across the two origins. Randomly assign half in each group to a
short lead with passages and half to the same presentation of passages alone. Select passages
identically, hide model drafts, allow equal time and show each seed only once. This comparison
is visibly different. Ask the owner to **write one sentence** or pass. Count a useful result when
it adds a specific question, test or application to the seed, depends on two works and matters to
the owner. Record prior knowledge separately. Score every assigned seed, including empty ones.

Proposed screening rule for this small personal trial — seek at least three useful results in six
lead slots and two more than passages alone. With fewer than four non-empty slots in either arm,
report inadequate coverage. If passages work equally well, simplify the prompt or drop it. If neither
helps despite coverage, revisit passage selection before building the destination. Treat a narrow
miss as inconclusive. Confirm a promising result on fresh seeds before expanding.

### 2. Does structural selection help the writer?

Freeze 20 fresh seeds. Compare the highest-ranked lead against the existing search plus one hop of visible
neighbours. Feed both the same evidence format, scope, number of works, context allowance, writer,
prompt, output length and support check. Hide the method and randomize the two positions.
Rate each card for usefulness by the rule above before revealing its partner. Count a win when
only the structural card qualifies, a loss when only search qualifies, and a tie when both or
neither qualify. Record missing or rejected outputs and costs for all attempts, including seeds
only search can serve. Report coverage across all seeds alongside preference on complete pairs.

Suggested decision rule — require 16 complete pairs out of 20, at least four more wins than
losses on complete pairs and more useful cards across all 20 seeds. Missing cards count as zero
in that last measure. Recheck five random pairs after a week, still blinded. Record which actually
changed a draft, search, experiment or decision. If none of the preferred structural cards saw use,
repeat before committing to a dedicated writer. If the writer ties or loses, keep useful leads and
leave prose to an optional chat request. With too few complete pairs or a narrow win, report an
inconclusive pilot. These margins are proposed product choices for one owner.
[Si et al.](https://arxiv.org/abs/2506.20803) found that early assessments changed after research
ideas were executed, which motivates checking subsequent use.

### Evidence, cost and retention

- Allow no displayed invalid reference or unsupported library premise. Check the aliases against
  the actual evidence sent, then review whether each **whole** premise follows from its passages.
  Check irrelevant citations separately, as in [ALCE](https://aclanthology.org/2023.emnlp-main.398/).
  Inspect every displayed premise manually in the pilot. Reject failures, preserve the lead and
  report rejections. A retrieval miss only means no close match was found in scope.
- Budget one write and one check. A rewrite needs a fresh check. With both methods producing one
  card on 20 seeds that is 80 logical calls, up to 160 if all need the extra round, before transport
  retries, format repairs or embeddings. Show the route estimate first and audit actual usage.
  No paid or remote trial is implied. Pin the snapshot and recheck evidence before saving.
- Save ideas separately by explicit action. Keep them out of Ask evidence, matching and automatic
  note creation. Reuse [citation hashes](../../packages/db/src/repositories/questionCitationHashSql.ts)
  alongside exact revision, chunk and span references. Warn on changed or missing evidence. Preview
  affected ideas on deletion, remove source-owned derivatives and preserve protected writing with
  unavailable links. A hypothesis can itself contain copied text. Explain that consequence and
  offer separate deletion of saved writing. Never silently substitute a similar passage.
- Keep a stable lead ID plus a fingerprint of its evidence. Carry a dismissal through an unambiguous
  reprocessing match, including reordered endpoints. Keep changed premises available for manual
  inspection. Do not merge ambiguous matches by title or embedding. Let Privacy clear local lead
  history separately from saved ideas. Keep export, passive suggestions and web lookup out of v1.
