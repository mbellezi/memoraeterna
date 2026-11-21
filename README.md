# Memora Eterna

Memora Eterna is a local-first desktop application for organizing sources,
documents, notes, evidence, and long-term knowledge. The Electron desktop owns
the embedded PostgreSQL database, ingestion/indexing pipeline, AI runtimes, and
the local integrations used by Chrome and Obsidian.

## Current capabilities

- **Source intake and editing:** import files, paste or compose Markdown, and
  preview supported web and YouTube URLs before import. Typed descriptors,
  duplicate review, provenance-aware metadata, and document revision history
  preserve the identity and evidence of every source.
- **Catalogs and hierarchy:** enrich books through Open Library or Google Books
  and academic papers through Crossref. Books, periodical issues, and papers can
  be organized into processable chapters, articles, or sections with canonical
  breadcrumbs and independently editable children.
- **Auditable AI processing:** choose only the stages needed for a source or
  batch—chunking, embeddings, summaries, atomic notes, matching, and knowledge
  graph extraction. Runs are checkpointed, resumable, and trace their model,
  profile, parameters, evidence, token usage, and estimated cost when available.
- **Local and remote models:** configure task-specific profiles for Gemini,
  OpenAI-compatible APIs, ChatGPT/Codex OAuth, GGUF models, and MLX models on
  Apple Silicon. Local embedding models can remain loaded between jobs to make
  repeated semantic searches faster.
- **A workspace of five destinations:** Home, Explore, Library, Inbox and Map,
  with Settings in the rail. Sources, notes, topics, entities and Questions open
  as stacked panels by their `memora://` address, each with its path in the topic
  tree; a context panel beside them shows Connections, Mentions, Evidence, Graph,
  History and Ask for the object in focus.
- **Search and Ask:** Cmd-K searches every kind of object in one request
  (`search.omni`: title trigrams, full text, passages and vectors fused), with
  prefixes for actions (`>`), Ask (`?`), topics (`#`) and entities (`@`). Ask
  streams an answer with citation chips that open the exact passage, and keeps
  it as a Question.
- **Topic tree:** the Topic Tree Engine places every note and source in one
  tree, names topics in the content language and rebalances it with reversible
  change sets. Explore shows the tree with counts; a topic panel shows its map of
  content and an overview written on open with verified citations.
- **Graphs and maps:** the context panel's Graph tab draws an object's local
  neighbourhood; the Map destination shows the tree's size and growth (Tree)
  and a branch's relations as a graph with a synchronized table (Graph).
- **Inbox and integrations:** the Inbox gathers what needs the person's
  judgment (low-confidence suggested relations, contradictions, duplicates,
  changes to protected content, Obsidian conflicts, budget stops) with keyboard
  triage. Chrome capture, YouTube metadata and transcripts, and bidirectional
  Obsidian synchronization connect through the local integration gateway.
- **Operational safety:** credentials use the desktop encrypted store, remote
  processing uses the routed or explicitly selected model, and background work
  shows in the Activity pill and drawer (now, waiting, needs you, done, budget).
  Finished, failed or canceled tasks can be cleared from the task history in
  Settings › Diagnostics without touching imported sources or Library artifacts.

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
npm run typecheck
npm test
npm run build
npm run format:check
```

Run the desktop in development:

```bash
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

In **Settings > AI**, each model defines defaults. Profiles bind one model and
task-specific parameter overrides. Task routes select which profile executes
embeddings, summarization, note generation, graph generation, reranking and
structured output. Generated content follows the global content-language setting.
The model itself determines local or remote execution; there is no separate
“Allow remote models” or “Local models only” permission.

Organization, cited consultation, weekly/monthly maintenance, cleanup and their
instruction samples all use **Structured output** (`structured-output`). Configure
that route once in the AI task router. Hybrid consultation additionally uses the
independent **Embedding** route for query vectors.

Outside AI configuration, operations use the router by default. Enable **Force
another model** to reveal the selector with **Default model** and compatible
profiles. Selecting **Default model**, or turning the switch off, uses the task
route again. An explicit override takes priority over the task route; the global
default profile is used only when there is no route. An incompatible or unavailable
selection reports an error instead of silently switching models. An organization
override in a processing batch does not change other stages' routes.

An admitted harness run retains its model and parameters after router changes.
New runs use the updated route. Model-enabled maintenance can use the router
without a profile override; diagnostic-only maintenance needs no model.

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

AI coding agents read only:

1. `RULES.md`;
2. `STACK.md`;
3. `rules/index.md`;
4. the domain rules selected by that index for the task.

Durable behavior is specified in the routed rule hierarchy. The refactoring
roadmap and current phase live in `docs/plan.md`; operational runbooks remain in
`docs/`, and earlier plans and reports are archived in `docs/archive/`.

Do not commit `.env`, `apps/*/.env`, `.cache/`, generated build directories, or
`vendor/sidecars/`.
