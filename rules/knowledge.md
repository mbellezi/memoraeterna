# Knowledge pipeline

Load for ingestion, conversion, chunks and SourceSpans, summaries, atomic notes,
relations, the graph, the topic tree, search, Ask or maintenance (Gardener).

## Sources and ingestion

- `SourceItem` types are canonical; every ingestion uses a complete typed
  descriptor validated with Zod at preload and main-process boundaries.
- Metadata values record `manual`, `extracted` or `enriched` provenance.
  Automation never overwrites a manual value; enrichment is applied explicitly.
- Duplicates are detected (URI/hash, then type-specific IDs); the user chooses
  keep, update or new version; imports never silently discard or overwrite.
- Catalog containers (book, periodical issue, paper) may exist without a
  document. Parent/child links use IDs, never titles.
- Native structure (EPUB nav/NCX, PDF outline and page labels) is authoritative when it is structure (export debris
  such as word-processor bookmarks is not). Detected structure is a draft reviewed before materialization, which is
  transactional and idempotent by division ID; what detection derives from the text is marked as a proposal. Units
  (processable divisions) never overlap and never leave body text outside every unit: detection falls back or
  proposes nothing instead. A division is a navigation unit; a chunk is a search/AI unit; never swap them.
- Importing stays useful without AI. The processing plan DAG has one owner in
  `@app/domain`; UI and integrations never keep a second copy.
- Interactive imports and processing a stored source default to full knowledge when a writer route is ready,
  otherwise to searchable processing (chunks and embeddings, no generative AI); integrations use
  searchable processing. Import-only stays an explicit choice. A finished import opens its source.
- A quick add (a picked or dropped file) of a long text in which the detector finds chapters stops at the
  structure review before anything is created. There each unit's notes are asked for now or kept for later: a
  unit kept for later is materialized and gets searchable processing, and no writing model reads it (no atomic
  notes, no relations) until the person asks for its notes. Generating notes on a container that has parts
  processes its parts, never the container's own text over them.
- Saving source content or metadata creates revisions and never starts generative AI work.
  Reviewed or human-edited artifacts are never silently overwritten or deleted by reprocessing.
  A reingestion under `preserve_reviewed_archive_pending` archives the notes it replaces only in
  the transaction that makes the new ones current; a failed, cancelled or interrupted run takes
  nothing away. A `library_action` request for a source with a live run is refused. A text
  update never moves, archives or deletes approved or edited notes: they stay on the previous
  text, and the Source page lists them as its notes ("Notas do texto anterior").

## Conversion

- Web pages and HTML files (rendered fragments without `html`/`body` included) use Defuddle, with
  the page text as the fallback; PDF, Office, EPUB, OpenDocument and OCR images use the packaged
  Docling sidecar; other textual formats use native converters; YouTube uses `youtubei.js`.
  Archives are extracted with byte, entry, depth, compression and path-traversal limits.
- Converters and structure detection never fetch remote resources a document references; EPUB/HTML
  hrefs and fragments resolve safely inside the archive.
- A page read by its address keeps its pictures after conversion, never inside a converter: the web
  image keeper fetches the remote pictures its Markdown links, keeps the ones of a kept format and
  size as crops linked as `![alt](memora-asset:<id>)` (with figure notes for the ones the writer
  can read), and leaves every other link remote, which the reader shows as its alt text only.
  A captured page uses the pictures the extension sent first, fetches the rest, describes none
  (a capture runs no generative AI) and fetches nothing for a page already in the Library.
- Every textual source becomes normalized Markdown with engine, version, options,
  hashes and warnings recorded. Never report success for empty, corrupt or
  low-coverage output, and never circumvent passwords or DRM.
- A source without text is never stored: file imports, captures and note imports
  refuse an empty conversion with `errors.conversion.emptyResult`, and the hash
  of empty content never identifies a duplicate.
- Docling runs offline over Zod-validated JSONL on stdin/stdout, exposes no
  port, never uses system Python, and cleans its temporary files.
- A PDF or page-image conversion keeps crops of its pictures, tables and display formulas as files
  of the source (asset role `crop`) under the id its Markdown links: `![](memora-asset:<id>)` where a
  picture is, `![](memora-asset:<id> "original")` after a table or formula. Pictures Docling's
  bundled figure classifier calls decoration, or below the size floor, are not kept. Apart from the
  links and the figure notes the text is exactly the conversion without crops; the sidecar's crop
  folders are removed after the conversion, and a crop no stored source links is removed after its
  lifetime.
- A kept picture's link is followed by its figure note, an Obsidian callout titled in the content
  language: `> [!figure-description]`, an AI description written by a remote writer that reads
  images (`figure_description` on `class:write-quality`), else `> [!figure-text]`, the text Docling
  read inside the picture. A local writer never describes, a failed description leaves the read
  text, and a note never carries a link. The crop records which one its note is, with the model
  that wrote a description.
- Converting a source's stored original again reuses each crop of that same source (never another's)
  its current text links whose bytes (for a picture, also class and caption) are equal: same id and
  row, same description or formula read, no AI call. A first import reuses nothing.
- Display formulas are read through the OCR route only when it has a model; an unread formula stays
  exactly as Docling's plain conversion gives it, followed by its crop.
- A model that reads text only (embeddings) reads a chunk without its crop links.
- Chunks are always produced from the current normalized document, never from a
  summary; reprocessing is idempotent.

## Derived knowledge

- Summaries are versioned and traceable to source revision, model, prompt and input hashes; long
  sources use map-reduce over chunks, combined in batches when past the active writer's window.
- A hierarchy root's catalog header chunk carries the root's AI summary whatever order its jobs ran
  in: a later summary rebuilds the chunk, vector and graph, and the root composite follows.
- Atomic notes use validated structured output and link to their source, chunks and SourceSpans.
  They are active at birth with an AI-provenance badge (review is optional) and are embedded when
  created, so matching never meets a note without a vector. Human edits protect a note and
  invalidate its embedding and dependents; one embedding job rebuilds it (never generative AI), then MATCH
  decides its relations again. Approval invalidates no embedding, decision, explanation or evidence.
- Repeated derivations of the same passage are not independent corroboration.
- Entities and semantic relations are canonical in SQL with evidence. Names are retrieval signals, never identity;
  identity reuse needs conservative confirmation and ambiguity creates a new entity. Graph extraction runs once per
  source over its chunks, for entities and relations.
- Human accept or reject of a relation survives reruns, in both directions.

## Relations

- Deciders of note and source relations write no prose; explanations are written on open or by the bounded backfill
  (below), and cached. Filters after retrieval are lossless (they drop only candidates no decider score could accept);
  retrieval limits are calibrated to lose no tuning recall. A required decider that fails or decides nothing fails
  visibly, before its checkpoint; a generative pair it cannot decide after its repair stays undecided and counted, is
  never checkpointed as decided, and is asked again by a later run. A current note left with no match state in the
  active tree's space (a failed or skipped matching) is queued again by an idle sweep, never while its import runs or
  no decider can decide, and a bounded number of times per version of the note.
- Decisions keep each direction's raw score, AI run and time apart from calibration, keyed by the exact decider input
  of both notes and the decider; calibration maps raw scores to bands without deciding again. A decided direction is
  reused only by the decider that decided it. A ranker scores both directions; a generative decider judges each
  unordered pair once (pairs may share a call, never a key), and its verdict answers the reverse direction (the type
  stays with the judged direction) with no row written for the reuse.
- Relation types use one fixed vocabulary shared by notes and sources; type and explanation are
  assigned only to accepted pairs. Shared topics, names, dates or homonyms alone never create a
  relation; it needs evidence from both endpoints and is shown only while both are current. A note
  relation stores its pair once; the band stays apart from the human review status. An automatic
  relation has no direction but the owner's choice on Keep or a clear decider's (the Decisions decider
  for notes, the source judge for sources). A decider applies only in its frozen apply band, else suggests;
  below the pass only the opt-in calibration sample reaches the Inbox, stored only by the owner's verdict.
- Source relations come from typed shown note relations (applied, kept or suggested) plus
  decider-confirmed discovery pairs, never same-root pairs; each is a suggestion until the owner
  keeps it or a note relation supporting it is applied. Matching runs per source as its notes exist, no batch barrier; a failed graph stage never stops it (the run ends "graph incomplete" with that stage retryable).
- A relation's explanation is written when the owner opens it, or by a bounded background backfill
  for recently opened notes under autonomy and the budget, and cached for its inputs (ideas or titles,
  passages, type, direction, language, prompt, model). One that finds the notes unrelated withdraws a
  relation nobody decided, which the owner keeps or removes; a human verdict stays final.

## Topic tree

- The Topic Tree Engine owns AI-managed structure and is the single writer of AI topic parents. Placement is
  deterministic on embeddings; a decider is consulted only for ambiguous cases; LLMs name topics and write prose.
- Every current note and root source is reachable from the root with one primary
  parent and a few secondary placements, and no cycles. Shape targets (fan-out,
  leaf size, depth) live in typed config and are enforced by rebalancing.
- Every structural operation is recorded in a change-set, reversible within its retention window. Hysteresis,
  cooldown and a churn budget prevent thrashing. Human-created, pinned and protected nodes never move automatically.
- A topic and its index are one node. Its page is a deterministic map of content; prose overviews
  are written on open with citations and a support check, then patched additively by REFRESH.
- A name covers the whole topic, differs from its parent's and children's, and is in the content language.
  Without a decider, an ambiguous note becomes a new-topic candidate; it never waits at the root.
  Leaving Unsorted is never churn, and the audit hands Unsorted to REBALANCE once it holds a leaf's worth.

## Search and Ask

- One retriever (full-text, trigram, vector; RRF) serves every search surface.
  Text search needs no AI; missing embeddings degrade explicitly.
- Results carry their evidence (chunk ID, SourceSpan, breadcrumbs); IDs are never fabricated. Scope and privacy
  filters apply before retrieval and before any provider call. Browsing is read-only; an Ask stores only its own
  Question (deletable, cleared in Privacy); nothing else is saved without the user.

## Background maintenance (Gardener)

- Maintenance runs as event- and threshold-driven tasks on the jobs table, one running task per scope, never as
  calendar routines. One failed, rejected or waiting item never blocks others; a waiting task names its blocker,
  and a failing input is quarantined until it changes or the owner retries it.
- Freshness depends only on content fingerprints (an unchanged input is skipped); saving settings or changing a model never invalidates coverage.
- Every applied change is a change-set with undo. Placement, hard repairs and deterministic lints run in every
  autonomy mode; Off starts no generative or remote background work, Suggest proposes what Auto would apply, and
  no control holds work the user starts. Changes to human, pinned or protected content go to the Inbox for approval.
