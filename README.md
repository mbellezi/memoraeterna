# Memora Eterna

**A local-first second brain for what you read, watch and write.**

Memora Eterna is a desktop app for building a personal knowledge base from
books, papers, web pages, video transcripts and your own writing. It combines
**Zettelkasten-style notes** for individual ideas with a **living wiki** for
the bigger picture. You can follow a connection across sources, ask a question
about your library and open the exact passage behind an answer.

[Explore the screenshots](#screenshots) · [Supported sources](#what-you-can-bring-in) · [AI and privacy](#where-your-data-goes) · [Developer setup](#prerequisites)

[![The Atlas in Relief mode showing 566 notes across 12 areas in the dark desktop workspace](docs/screenshots/atlas-workspace.webp)](docs/screenshots/atlas-workspace.webp)

*The Atlas of a sample library. Each color marks an area of knowledge. Higher
ground groups notes that are closer in meaning. Rings mark this week’s additions.*

## From a reading list to a second brain

Suppose you are studying why we forget. You have a paper about the forgetting
curve, lecture notes on spaced repetition and a video on how sleep affects
memory. Months later, you remember a result but have forgotten where you saw it.

- **Find the idea.** Search for “memory a day after studying” across
  titles, passages, notes, topics and entities. With a local embedding model,
  you can find related ideas even when the author used different words.
- **Follow the argument.** Open a note about recall after 24 hours. See the
  original passage, follow a link to a replication and check whether the two
  studies measured the same thing.
- **Ask across sources.** Ask “Which studies measured recall, and which
  measured how much faster people relearned the material?” Open a numbered
  citation to inspect the highlighted passage. The answer stays in **Questions**,
  where you can ask again if a source changes.
- **Come back through a topic.** Open *Memory and learning* to find its
  overview, subtopics, central notes and related sources. You can pick up the
  thread without remembering a filename or how you originally phrased the question.

| An atomic note with its evidence | Comparing two notes in the Inbox |
| --- | --- |
| [![An atomic note with its evidence](docs/screenshots/note-page.webp)](docs/screenshots/note-page.webp) | [![Comparing two notes in the Inbox](docs/screenshots/destination-inbox.webp)](docs/screenshots/destination-inbox.webp) |

## How the library organizes itself

### Zettelkasten-style notes

A summary tells you what a source covers. An **atomic note** gives one idea a
page of its own. For example, “A person can relearn a list faster even when
they cannot recall it unaided” can connect a paper on memory to your notes
on study design. The same note can appear under both topics without becoming
two copies.

Generated notes carry an AI label and links to the passages behind them.
They are searchable immediately. You can edit a note in your own words, mark
it as reviewed or change its place in the tree. Memora protects human edits
and keeps reviewed notes tied to the version of the source they came from.

Connections say how two ideas relate. One can **support**, **extend** or
**contradict** another, depend on it, give an example or simply be related.
In **Inbox**, read both notes side by side, inspect the explanation and keep
or remove the link. Your decision survives reprocessing. Repeated notes from
one passage still count as a single piece of evidence.

### A living topic wiki

Memora uses an **LLM Wiki** approach. Instead of asking the same question
each time you return to a subject, you can open a persistent topic page.
It brings together sources, central notes, subtopics and links to neighboring
topics. On first open, a large language model can write an overview with
citations. Memora checks the supporting passages and can extend the overview
as new material arrives.

For example, a few notes about sleep might start out under *Memory and
learning*. As you add studies on sleep, they can form a subtopic of their own
while keeping their links to notes on recall. The topic tree uses similarity
to place material and rebalances crowded branches. The **Gardener** handles
background upkeep. Choose **Suggest** to review proposed changes or **Auto**
to let it apply eligible changes. **Off** stops generative and remote background
work while local placement and structural checks continue.

Compare a reorganization before and after, see which notes moved and undo
recorded changes within their retention window. Changes to your own work,
pinned material and protected content require your approval.

| A topic page for the forgetting curve | How a reorganization moves notes |
| --- | --- |
| [![A topic page for the forgetting curve](docs/screenshots/topic-page.webp)](docs/screenshots/topic-page.webp) | [![How a reorganization moves notes](docs/screenshots/shape-history.webp)](docs/screenshots/shape-history.webp) |

## What you can bring in

| Material | Supported inputs and workflows |
| --- | --- |
| Books, journals and papers | PDF, EPUB, chapters, journal issues, articles and sections. Look up bibliographic details through Open Library, Google Books or Crossref. |
| Documents and presentations | Word, PowerPoint and Excel files (DOCX, PPTX, XLSX), plus OpenDocument text, presentations and spreadsheets (ODT, ODP, ODS). |
| Personal writing | Compose or paste Markdown, add plain text and keep personal or daily notes. |
| Web and video | Import HTML, preview a URL, capture a page or selection from Chrome, or bring in a YouTube video with its available transcript and metadata. |
| Scans and illustrations | OCR for PNG, JPEG, TIFF and WebP images. PDF and page-image conversion can retain figures, tables and displayed formulas beside the text. |
| Structured material | CSV, JSON, XML, RSS and Atom files, Jupyter notebooks and ZIP archives of supported files. |
| Obsidian | Sync selected material as managed Markdown files. With permission, edits from the vault become protected revisions. Conflicts go to review. |

### Choose how much to process

Press **⌘N** or drop a file into the window. Review potential duplicates, then
choose how much work to do. You can change the processing stages for an import.

| Import mode | What you get |
| --- | --- |
| **Just keep it** | Store the source in the Library without AI. |
| **Searchable and organized** | Index passages and place the source in the tree without generating notes. |
| **Second brain** | Generate summaries and atomic notes, find connections and organize the results. |

For a long book with detected chapters, review the proposed boundaries before
anything is created. Compare the detected structure with an AI reading, accept
individual differences, split or merge chapters, and choose **Notes later** for
parts you want to defer. Those chapters remain searchable. The writing model
reads them only when you request their notes.

Memora converts documents into Markdown and keeps a history of source revisions.
Editing a source does not start a new writing job. If you update its notes,
you can still inspect protected notes on the earlier text. Interrupted jobs
resume from checkpoints.

## Five ways into your library

| Destination | What you can do |
| --- | --- |
| **Home** | Resume a reading session, see what arrived and review changes since your last visit. |
| **Explore** | Browse the topic tree. Open sources, notes, topics, entities and questions in stacked panels. Keep evidence, mentions, history or a local graph beside the page. |
| **Library** | Filter sources by topic and processing state, edit metadata or text, manage chapters and revisit saved questions. |
| **Inbox** | Decide on proposed connections, contradictions, duplicates, reorganizations and sync conflicts. |
| **Map** | Follow links in **Graph**, compare topic sizes and growth in **Tree**, trace a path in **Branch** or explore the whole collection in **Atlas**. |

Press **⌘K** anywhere to search. Use `?` to ask, `#` for topics, `@` for
entities and `>` for commands. Each object has a stable `memora://` link.
The keyboard, table views and text descriptions provide other ways to explore
the visualizations.

## Where your data goes

Your library lives in an embedded PostgreSQL database on your computer.
You can import and search text without an AI provider. When you want AI,
choose **Local**, **Hybrid** or **Cloud**. The Hybrid preset uses local
models for semantic search and connection checks and your provider for
writing and answers. Remote tasks send the relevant content to the selected provider.
**Settings → Privacy and data** shows what leaves your computer for each job.

- Run GGUF models locally or use MLX on Apple Silicon. Remote options include
  Gemini, OpenAI-compatible endpoints and ChatGPT sign-in for writing and answers.
  Choose models by task, customize prompts and inspect usage and cost when known.
- Set a monthly limit for automated cloud spending. Work you start shows an
  estimate separately. Track progress, pauses and retries in **Activity**.
- Create dated backups of the database and managed files. Connect Chrome and
  Obsidian through a paired local gateway and revoke access from Settings.
- Choose the interface and generated-content languages independently. English,
  Brazilian Portuguese, Italian, French and Spanish are available, with Dark,
  Light and System appearance options.

## Screenshots

These dark-mode screenshots use the English desktop interface and fictional
sample libraries. They show both the workspace and individual panels.
Click an image to see it at full size or a section title to collapse it.

**Atlas → Flat** gives each note a cell. **Graph → 3D globe** shows notes as
points and connections as lines. Select a note to see which ideas it links
to across branches.

| Atlas · Flat view | Graph · 3D globe |
| --- | --- |
| [![Atlas · Flat view](docs/screenshots/map-atlas-flat.webp)](docs/screenshots/map-atlas-flat.webp) | [![Graph · 3D globe](docs/screenshots/globe-overview.webp)](docs/screenshots/globe-overview.webp) |

<details open>
<summary><strong>Atlas and whole-library graphs</strong> · 10 views</summary>

| Spaced repetition and its neighbors | Topic boundaries on the flat map |
| --- | --- |
| [![Spaced repetition and its neighbors](docs/screenshots/map-atlas-topic.webp)](docs/screenshots/map-atlas-topic.webp) | [![Topic boundaries on the flat map](docs/screenshots/map-atlas-topic-flat.webp)](docs/screenshots/map-atlas-topic-flat.webp) |

| Connections from a selected note | The same note on the flat map |
| --- | --- |
| [![Connections from a selected note](docs/screenshots/map-atlas-note.webp)](docs/screenshots/map-atlas-note.webp) | [![The same note on the flat map](docs/screenshots/map-atlas-note-flat.webp)](docs/screenshots/map-atlas-note-flat.webp) |

| All branches in the plane | 3D globe with branch filters |
| --- | --- |
| [![All branches in the plane](docs/screenshots/destination-map-library.webp)](docs/screenshots/destination-map-library.webp) | [![3D globe with branch filters](docs/screenshots/map-globe.webp)](docs/screenshots/map-globe.webp) |

| A selected note in the plane | The same neighborhood in 3D |
| --- | --- |
| [![A selected note in the plane](docs/screenshots/map-library-selected.webp)](docs/screenshots/map-library-selected.webp) | [![The same neighborhood in 3D](docs/screenshots/globe-selected.webp)](docs/screenshots/globe-selected.webp) |

| Search results in the plane | The same search on the globe |
| --- | --- |
| [![Search results in the plane](docs/screenshots/map-library-search.webp)](docs/screenshots/map-library-search.webp) | [![The same search on the globe](docs/screenshots/globe-search.webp)](docs/screenshots/globe-search.webp) |

</details>

<details open>
<summary><strong>Connections, trees and branches</strong> · 14 views</summary>

| Connections within one branch | Connections in a table |
| --- | --- |
| [![Connections within one branch](docs/screenshots/map-relations.webp)](docs/screenshots/map-relations.webp) | [![Connections in a table](docs/screenshots/map-relations-table.webp)](docs/screenshots/map-relations-table.webp) |

| Suggested connections across topics | A note with many neighbors |
| --- | --- |
| [![Suggested connections across topics](docs/screenshots/map-relations-dense.webp)](docs/screenshots/map-relations-dense.webp) | [![A note with many neighbors](docs/screenshots/map-dial-dense.webp)](docs/screenshots/map-dial-dense.webp) |

| Connections around one note | A small library with two pinned notes |
| --- | --- |
| [![Connections around one note](docs/screenshots/map-dial.webp)](docs/screenshots/map-dial.webp) | [![A small library with two pinned notes](docs/screenshots/map-library-tiny.webp)](docs/screenshots/map-library-tiny.webp) |

| Growth across the topic tree | Topic sizes and recent growth |
| --- | --- |
| [![Growth across the topic tree](docs/screenshots/destination-map.webp)](docs/screenshots/destination-map.webp) | [![Topic sizes and recent growth](docs/screenshots/shape.webp)](docs/screenshots/shape.webp) |

| The tree after the first import | A tree with one level |
| --- | --- |
| [![The tree after the first import](docs/screenshots/destination-map-first-import.webp)](docs/screenshots/destination-map-first-import.webp) | [![A tree with one level](docs/screenshots/destination-map-one-level.webp)](docs/screenshots/destination-map-one-level.webp) |

| From a branch to one note | Subtopics in a branch |
| --- | --- |
| [![From a branch to one note](docs/screenshots/map-ramo.webp)](docs/screenshots/map-ramo.webp) | [![Subtopics in a branch](docs/screenshots/map-ramo-topic.webp)](docs/screenshots/map-ramo-topic.webp) |

| A branch with no subtopics | Whole-library graph with filters |
| --- | --- |
| [![A branch with no subtopics](docs/screenshots/map-ramo-leaf.webp)](docs/screenshots/map-ramo-leaf.webp) | [![Whole-library graph with filters](docs/screenshots/map-library.webp)](docs/screenshots/map-library.webp) |

</details>

<details open>
<summary><strong>Getting started and navigating</strong> · 10 views</summary>

| Interface and content languages | Local, Hybrid and Cloud setup |
| --- | --- |
| [![Interface and content languages](docs/screenshots/languages.webp)](docs/screenshots/languages.webp) | [![Local, Hybrid and Cloud setup](docs/screenshots/onboarding.webp)](docs/screenshots/onboarding.webp) |

| First source | Recent changes and work to resume |
| --- | --- |
| [![First source](docs/screenshots/first-import-step.webp)](docs/screenshots/first-import-step.webp) | [![Recent changes and work to resume](docs/screenshots/destination-home.webp)](docs/screenshots/destination-home.webp) |

| Notes waiting for a topic | Pinned items and topic browsing |
| --- | --- |
| [![Notes waiting for a topic](docs/screenshots/destination-home-unsorted.webp)](docs/screenshots/destination-home-unsorted.webp) | [![Pinned items and topic browsing](docs/screenshots/destination-explore.webp)](docs/screenshots/destination-explore.webp) |

| Sources by topic and status | Compact source table |
| --- | --- |
| [![Sources by topic and status](docs/screenshots/destination-library.webp)](docs/screenshots/destination-library.webp) | [![Compact source table](docs/screenshots/library-dense.webp)](docs/screenshots/library-dense.webp) |

| Source preview in the library | Linked object previews |
| --- | --- |
| [![Source preview in the library](docs/screenshots/library-peek.webp)](docs/screenshots/library-peek.webp) | [![Linked object previews](docs/screenshots/object-card.webp)](docs/screenshots/object-card.webp) |

</details>

<details open>
<summary><strong>Search, Ask and saved questions</strong> · 8 views</summary>

| Command palette and search prefixes | Results across object types |
| --- | --- |
| [![Command palette and search prefixes](docs/screenshots/palette.webp)](docs/screenshots/palette.webp) | [![Results across object types](docs/screenshots/search.webp)](docs/screenshots/search.webp) |

| Ask the library | Answer in progress |
| --- | --- |
| [![Ask the library](docs/screenshots/ask.webp)](docs/screenshots/ask.webp) | [![Answer in progress](docs/screenshots/question-live.webp)](docs/screenshots/question-live.webp) |

| Saved answer with citations | Questions and answer history |
| --- | --- |
| [![Saved answer with citations](docs/screenshots/question.webp)](docs/screenshots/question.webp) | [![Questions and answer history](docs/screenshots/library-questions.webp)](docs/screenshots/library-questions.webp) |

| A question in a compact panel | Keyboard preview |
| --- | --- |
| [![A question in a compact panel](docs/screenshots/question-compact.webp)](docs/screenshots/question-compact.webp) | [![Keyboard preview](docs/screenshots/quick-look.webp)](docs/screenshots/quick-look.webp) |

</details>

<details open>
<summary><strong>Import and structure review</strong> · 10 views</summary>

| Files, links and text | Processing and review options |
| --- | --- |
| [![Files, links and text](docs/screenshots/import.webp)](docs/screenshots/import.webp) | [![Processing and review options](docs/screenshots/import-options-next.webp)](docs/screenshots/import-options-next.webp) |

| Local document conversion | Chapter boundaries and notes for later |
| --- | --- |
| [![Local document conversion](docs/screenshots/import-reading-next.webp)](docs/screenshots/import-reading-next.webp) | [![Chapter boundaries and notes for later](docs/screenshots/import-structure-next.webp)](docs/screenshots/import-structure-next.webp) |

| Writing a Markdown note | Catalogue lookup |
| --- | --- |
| [![Writing a Markdown note](docs/screenshots/import-compose-next.webp)](docs/screenshots/import-compose-next.webp) | [![Catalogue lookup](docs/screenshots/import-container.webp)](docs/screenshots/import-container.webp) |

| Book details and cover | Adding a journal issue |
| --- | --- |
| [![Book details and cover](docs/screenshots/import-catalogue-next.webp)](docs/screenshots/import-catalogue-next.webp) | [![Adding a journal issue](docs/screenshots/import-container-issue.webp)](docs/screenshots/import-container-issue.webp) |

| Writing an individual chapter | Drop files into the workspace |
| --- | --- |
| [![Writing an individual chapter](docs/screenshots/import-part.webp)](docs/screenshots/import-part.webp) | [![Drop files into the workspace](docs/screenshots/drop-overlay.webp)](docs/screenshots/drop-overlay.webp) |

</details>

<details open>
<summary><strong>Books, articles and chapter plans</strong> · 10 views</summary>

| Chapter progress | Book and chapter side by side |
| --- | --- |
| [![Chapter progress](docs/screenshots/source-workbench.webp)](docs/screenshots/source-workbench.webp) | [![Book and chapter side by side](docs/screenshots/source-workbench-pair.webp)](docs/screenshots/source-workbench-pair.webp) |

| Reading a chapter | Articles in a journal issue |
| --- | --- |
| [![Reading a chapter](docs/screenshots/source-workbench-part.webp)](docs/screenshots/source-workbench-part.webp) | [![Articles in a journal issue](docs/screenshots/source-workbench-issue.webp)](docs/screenshots/source-workbench-issue.webp) |

| A plan from the table of contents | Entries that need review |
| --- | --- |
| [![A plan from the table of contents](docs/screenshots/source-plan.webp)](docs/screenshots/source-plan.webp) | [![Entries that need review](docs/screenshots/source-plan-problems.webp)](docs/screenshots/source-plan-problems.webp) |

| Chapter order | Pasting several chapters |
| --- | --- |
| [![Chapter order](docs/screenshots/source-workbench-order.webp)](docs/screenshots/source-workbench-order.webp) | [![Pasting several chapters](docs/screenshots/source-bulk.webp)](docs/screenshots/source-bulk.webp) |

| Resolving ambiguous headings | Resuming a partial import |
| --- | --- |
| [![Resolving ambiguous headings](docs/screenshots/source-bulk-flags.webp)](docs/screenshots/source-bulk-flags.webp) | [![Resuming a partial import](docs/screenshots/source-bulk-resume.webp)](docs/screenshots/source-bulk-resume.webp) |

</details>

<details open>
<summary><strong>Reading sources, notes, topics and entities</strong> · 10 views</summary>

| Source overview and processing | Sections and their notes |
| --- | --- |
| [![Source overview and processing](docs/screenshots/source.webp)](docs/screenshots/source.webp) | [![Sections and their notes](docs/screenshots/source-sections.webp)](docs/screenshots/source-sections.webp) |

| A citation in the reader | Multiple passages in context |
| --- | --- |
| [![A citation in the reader](docs/screenshots/source-passage.webp)](docs/screenshots/source-passage.webp) | [![Multiple passages in context](docs/screenshots/source-passages.webp)](docs/screenshots/source-passages.webp) |

| Connections between sources | Evidence for each connection |
| --- | --- |
| [![Connections between sources](docs/screenshots/source-connections.webp)](docs/screenshots/source-connections.webp) | [![Evidence for each connection](docs/screenshots/source-relations.webp)](docs/screenshots/source-relations.webp) |

| A note in its topic | Topic overview |
| --- | --- |
| [![A note in its topic](docs/screenshots/note.webp)](docs/screenshots/note.webp) | [![Topic overview](docs/screenshots/topic.webp)](docs/screenshots/topic.webp) |

| Entity and its mentions | Context for a selected note |
| --- | --- |
| [![Entity and its mentions](docs/screenshots/entity.webp)](docs/screenshots/entity.webp) | [![Context for a selected note](docs/screenshots/context-panel.webp)](docs/screenshots/context-panel.webp) |

</details>

<details open>
<summary><strong>Source edits and revision history</strong> · 14 views</summary>

| Bibliographic details | Renaming a source |
| --- | --- |
| [![Bibliographic details](docs/screenshots/source-edit.webp)](docs/screenshots/source-edit.webp) | [![Renaming a source](docs/screenshots/source-edit-rename.webp)](docs/screenshots/source-edit-rename.webp) |

| Changing an author’s name | Conflicting metadata edits |
| --- | --- |
| [![Changing an author’s name](docs/screenshots/source-edit-carried.webp)](docs/screenshots/source-edit-carried.webp) | [![Conflicting metadata edits](docs/screenshots/source-edit-conflict.webp)](docs/screenshots/source-edit-conflict.webp) |

| Editing the source text | Conflicting text edits |
| --- | --- |
| [![Editing the source text](docs/screenshots/source-edit-text.webp)](docs/screenshots/source-edit-text.webp) | [![Conflicting text edits](docs/screenshots/source-edit-text-conflict.webp)](docs/screenshots/source-edit-text-conflict.webp) |

| Editing during processing | A paused job |
| --- | --- |
| [![Editing during processing](docs/screenshots/source-edit-locked.webp)](docs/screenshots/source-edit-locked.webp) | [![A paused job](docs/screenshots/source-edit-paused.webp)](docs/screenshots/source-edit-paused.webp) |

| Changes awaiting reprocessing | Notes on a previous revision |
| --- | --- |
| [![Changes awaiting reprocessing](docs/screenshots/source-edit-stale.webp)](docs/screenshots/source-edit-stale.webp) | [![Notes on a previous revision](docs/screenshots/source-previous-notes.webp)](docs/screenshots/source-previous-notes.webp) |

| Editing an older record | Renaming an older record |
| --- | --- |
| [![Editing an older record](docs/screenshots/source-edit-legacy.webp)](docs/screenshots/source-edit-legacy.webp) | [![Renaming an older record](docs/screenshots/source-edit-legacy-rename.webp)](docs/screenshots/source-edit-legacy-rename.webp) |

| Reviewing what deletion removes | Stacked panels |
| --- | --- |
| [![Reviewing what deletion removes](docs/screenshots/source-delete.webp)](docs/screenshots/source-delete.webp) | [![Stacked panels](docs/screenshots/panel-stack.webp)](docs/screenshots/panel-stack.webp) |

</details>

<details open>
<summary><strong>Inbox and topic review</strong> · 2 views</summary>

| Changes to a topic overview | Reviewing a proposed reorganization |
| --- | --- |
| [![Changes to a topic overview](docs/screenshots/inbox.webp)](docs/screenshots/inbox.webp) | [![Reviewing a proposed reorganization](docs/screenshots/inbox-structure.webp)](docs/screenshots/inbox-structure.webp) |

</details>

<details open>
<summary><strong>Quick actions and activity</strong> · 2 views</summary>

| Ways to add a source | Background activity |
| --- | --- |
| [![Ways to add a source](docs/screenshots/add-menu.webp)](docs/screenshots/add-menu.webp) | [![Background activity](docs/screenshots/activity.webp)](docs/screenshots/activity.webp) |

</details>

<details open>
<summary><strong>Context panels</strong> · 8 views</summary>

| Connections | Local graph | Evidence | Mentions |
| --- | --- | --- | --- |
| [![Connections](docs/screenshots/context-connections.webp)](docs/screenshots/context-connections.webp) | [![Local graph](docs/screenshots/context-graph.webp)](docs/screenshots/context-graph.webp) | [![Evidence](docs/screenshots/context-evidence.webp)](docs/screenshots/context-evidence.webp) | [![Mentions](docs/screenshots/context-mentions.webp)](docs/screenshots/context-mentions.webp) |

| History | Ask one source | Topic distribution | Pending reorganization |
| --- | --- | --- | --- |
| [![History](docs/screenshots/context-history.webp)](docs/screenshots/context-history.webp) | [![Ask one source](docs/screenshots/context-ask.webp)](docs/screenshots/context-ask.webp) | [![Topic distribution](docs/screenshots/context-topic-shape.webp)](docs/screenshots/context-topic-shape.webp) | [![Pending reorganization](docs/screenshots/context-topic-pending.webp)](docs/screenshots/context-topic-pending.webp) |

</details>

<details open>
<summary><strong>Compact navigation</strong> · 4 views</summary>

| Explore navigator | Library navigator | Inbox navigator | Map navigator |
| --- | --- | --- | --- |
| [![Explore navigator](docs/screenshots/destination-explore-window.webp)](docs/screenshots/destination-explore-window.webp) | [![Library navigator](docs/screenshots/library-compact.webp)](docs/screenshots/library-compact.webp) | [![Inbox navigator](docs/screenshots/destination-inbox-compact.webp)](docs/screenshots/destination-inbox-compact.webp) | [![Map navigator](docs/screenshots/destination-map-compact.webp)](docs/screenshots/destination-map-compact.webp) |

</details>

<details open>
<summary><strong>Settings, integrations and diagnostics</strong> · 14 views</summary>

| General and appearance | Language preferences |
| --- | --- |
| [![General and appearance](docs/screenshots/settings-general.webp)](docs/screenshots/settings-general.webp) | [![Language preferences](docs/screenshots/settings.webp)](docs/screenshots/settings.webp) |

| AI setup and models | Disconnecting a provider |
| --- | --- |
| [![AI setup and models](docs/screenshots/settings-ai.webp)](docs/screenshots/settings-ai.webp) | [![Disconnecting a provider](docs/screenshots/settings-ai-disconnect.webp)](docs/screenshots/settings-ai-disconnect.webp) |

| Knowledge and background maintenance | Prompt revisions |
| --- | --- |
| [![Knowledge and background maintenance](docs/screenshots/settings-knowledge.webp)](docs/screenshots/settings-knowledge.webp) | [![Prompt revisions](docs/screenshots/settings-prompts.webp)](docs/screenshots/settings-prompts.webp) |

| Library storage and backups | Privacy and data sharing |
| --- | --- |
| [![Library storage and backups](docs/screenshots/settings-library.webp)](docs/screenshots/settings-library.webp) | [![Privacy and data sharing](docs/screenshots/settings-privacy.webp)](docs/screenshots/settings-privacy.webp) |

| Selecting a vault | Obsidian and vault changes |
| --- | --- |
| [![Selecting a vault](docs/screenshots/settings-integrations-no-vault.webp)](docs/screenshots/settings-integrations-no-vault.webp) | [![Obsidian and vault changes](docs/screenshots/settings-integrations.webp)](docs/screenshots/settings-integrations.webp) |

| Connecting Chrome and Obsidian | Diagnostics and job history |
| --- | --- |
| [![Connecting Chrome and Obsidian](docs/screenshots/local-connection.webp)](docs/screenshots/local-connection.webp) | [![Diagnostics and job history](docs/screenshots/settings-diagnostics.webp)](docs/screenshots/settings-diagnostics.webp) |

| Matching thresholds | Calibrated presets |
| --- | --- |
| [![Matching thresholds](docs/screenshots/settings-advanced.webp)](docs/screenshots/settings-advanced.webp) | [![Calibrated presets](docs/screenshots/settings-advanced-locked.webp)](docs/screenshots/settings-advanced-locked.webp) |

</details>

## Development status

The `refactoring` branch contains Memora Eterna 2.0 in the F7 owner trial and
fixes phase. The current desktop distribution target is macOS on Apple Silicon.
See the [trial record](docs/kpi-f7.md) and [documentation index](docs/index.md)
for the builds under test, roadmap and developer guides.

## Repository

```txt
apps/
  desktop/             Electron app, React renderer, preload, and local backend
  chrome-extension/    Isolated Chrome Manifest V3 capture client
  obsidian-plugin/     Isolated Obsidian desktop plugin
packages/
  ai/                  AI contracts, adapters, registry, and local models
  conversion/          Conversion, structure detection, and normalization
  db/                  Drizzle schema, migrations, repositories, and sidecar
  domain/              Canonical types and Zod schemas
  i18n/                Product messages and translation helpers
  integration-contracts/  Versioned external-client protocol
native/
  mlx-helper/          Swift MLX helper for macOS arm64
rules/                 Hierarchical engineering specifications
docs/                  Operational developer runbooks
```

## Prerequisites

- Node.js `24.18.0`.
- npm `11.16.0`.
- macOS and Xcode Command Line Tools for the currently materialized native
  development artifacts.

```bash
xcode-select --install
```

Approved technologies and exact versions are in `STACK.md`.

## Initial development setup

Install workspace dependencies:

```bash
npm install
```

Create development environment files and install the PostgreSQL sidecar:

```bash
npm run setup:dev
```

This runs `scripts/setup-dev-env.mjs` and
`scripts/install-postgres-sidecar.mjs`. Local credentials are generated only
when missing. To intentionally regenerate development credentials:

```bash
npm run setup:env -- --force
```

To install only PostgreSQL while preserving existing environment files:

```bash
npm run sidecar:install:postgres
```

Build and validate the isolated Docling runtime:

```bash
npm run docling:build
npm run docling:verify
npm run docling:smoke
```

See `docs/postgres-sidecar.md` and `docs/docling-sidecar.md` for native runtime
details.

## Development commands

```bash
npm run check:changed  # Incremental checks for the current change
npm run check          # Full verification for milestones or cross-cutting changes
npm run build
```

Run the desktop from the repository root with a dedicated development profile.
Keep the export in effect for subsequent launches in the same shell.

```bash
export MEMORA_USER_DATA_DIR="$HOME/Memora-dev"
npm run dev -w @app/desktop
```

For visual verification without taking focus from another application, launch
with `MEMORA_DEV_BACKGROUND=1 npm run dev -w @app/desktop`. This development-only
option shows the window inactive at its normal opening size (1600 × 1200).
Automated runs (journeys, golden runs, profile starts) use `MEMORA_WINDOW_BACKGROUND=1`
instead: the window opens at the top-left of the primary display, below every
other window, without activating the app or showing it in the Dock, and keeps
rendering at full speed while covered.

Validate the installed PostgreSQL sidecar and its extensions:

```bash
npm run sidecar:spike
```

## PostgreSQL and migrations

The desktop embeds PostgreSQL `18.4`, pgvector `0.8.4`, and Apache AGE
`PG18/v1.7.0-rc0`. Development binaries live under
`vendor/sidecars/postgres/darwin-{arch}/postgresql-18.4/` and are ignored by
Git.

At runtime, the main process creates per-installation credentials in Electron
`safeStorage`, stores data under Electron `userData`, starts PostgreSQL on
loopback, runs the empty-database baseline or pending migrations as appropriate,
and releases the UI only after the database is ready. Development CLI `.env`
credentials are separate from packaged runtime credentials.

After a Drizzle schema change:

```bash
npm run db:generate
```

Update `packages/db/seed/baseline.sql` and
`packages/db/seed/manifest.json` in the same change, then run:

```bash
npm run db:seed:verify
npm run db:migrate
npm run db:verify
```

Additional real-database verification commands are available for existing
feature groups:

```bash
npm run db:phase2:verify
npm run db:phase3:verify
npm run db:phase4:verify
npm run db:phase5:verify
npm run db:source-ingestion:verify
npm run phase4:e2e
```

The baseline applies only to a completely empty database. Existing databases
run pending migrations only.

## Local models

On Apple Silicon, build the native MLX helper:

```bash
npm run mlx:build
```

Use **Settings > Local models** to filter the audited catalog, accept required
licenses, configure an optional Hugging Face token, download/resume/verify
models, import GGUF files, test installations, and remove unused models.
Platforms without MLX explicitly mark MLX models as incompatible; supported
GGUF and remote adapters remain available.

First-run setup offers three presets. The choice determines which work can
send content to a remote provider.

| Preset | Connection checks | Writing and answers |
| --- | --- | --- |
| Local | On device | On device |
| Hybrid | On device | Remote |
| Cloud | On device when available, otherwise remote | Remote |

In **Settings > AI**, profiles combine a model with parameter overrides.
An explicit operation override takes priority, followed by the workload class
route and then the task route. If the selected model is unavailable or
incompatible, the app reports the problem. Jobs already admitted keep their
model and parameters when you change routes.

Formula OCR has its own route. Without it, the original formula image stays
available and import continues. The Local preset keeps OCR on device. Figure
descriptions require a remote writing model that accepts images. Otherwise
the figure note uses text extracted by Docling.

See `docs/local-models-and-packaging.md` for catalog, storage, and helper details.

## Chrome and Obsidian integrations

The desktop exposes an HTTP/WebSocket gateway on `127.0.0.1`. The default port
is `47831`; when it is taken the app tries `47832` to `47840` in order, then a
free port (Settings shows the actual address). `MEMORA_INTEGRATION_GATEWAY_PORT`
requests another port. The gateway answers only requests addressed to its own
loopback address from a non-web origin (none, a browser extension, the Obsidian
app), never a web page.

Build both clients:

```bash
npm run build -w @app/chrome-extension
npm run build -w @app/obsidian-plugin
```

For Chrome, open `chrome://extensions`, enable developer mode, and load
`apps/chrome-extension/dist` as an unpacked extension.

For Obsidian, copy `apps/obsidian-plugin/dist` into:

```txt
<vault>/.obsidian/plugins/memora-eterna/
```

Enable the plugin under Community plugins.

Pair either client from **Settings > Integrations > Local connection**:

1. choose the client type and create a pairing;
2. for the Chrome extension, copy the connection code, which is shown only once
   (the endpoint, client ID and token stay available one by one under
   **Advanced**), and paste it in the extension;
3. for the Obsidian plugin, copy the gateway address, client ID and pairing
   token, shown only once, into the plugin's fields of the same names.

The token stays valid until the pairing is revoked; the database stores only
its hash. Revocation ends the client's sessions and blocks future handshakes.
Obsidian reconciliation reports version/hash conflicts instead of silently
overwriting either side.

## License

Memora Eterna is licensed under the GNU General Public License version 3 or
later. See [`LICENSE`](LICENSE).

The Obsidian plugin is separately dual-licensed under your choice of the MIT
License or Apache License 2.0. Its license texts are in
[`apps/obsidian-plugin`](apps/obsidian-plugin/). The shared i18n and integration
contract packages are offered under the same permissive alternatives so the
plugin and its distributed bundle can use them under compatible terms.

## Backup and desktop package

Settings can create a dated backup containing a custom-format `pg_dump` and the
configured managed folders.

Create and smoke-test an unpacked desktop package:

```bash
npm run package:desktop:dir
npm run package:desktop:smoke
```

Create macOS DMG/ZIP artifacts:

```bash
npm run package:desktop:mac
```

Staging writes a runtime manifest and SPDX SBOM and fails when a required target
artifact is absent. The current materialized distribution target is macOS
arm64. Signing, notarization, and clean-install validation are required before
publication; credentials are external to the repository.

## Engineering specifications

Start with [RULES.md](RULES.md), then use the [rule index](rules/index.md)
to select the relevant domain rules. Consult [STACK.md](STACK.md) for
dependency or version changes. The [plan](docs/plan.md) describes the target
architecture and roadmap.

Do not commit `.env`, `apps/*/.env`, `.cache/`, generated build directories, or
`vendor/sidecars/`.
