# Memora Eterna

Memora Eterna is a local-first desktop app for building a personal knowledge
base. Import a book, turn selected chapters into notes, and follow a connection
or a cited answer back to the passage it came from. The Electron app manages
the embedded PostgreSQL database, document conversion, AI jobs and integrations.

**Branch status.** `refactoring` contains Memora Eterna 2.0 in the F7 owner
trial and fixes phase. See the [trial record](docs/kpi-f7.md) for the builds
under test and the [documentation index](docs/index.md) for the roadmap and
runbooks.

## From a first source to a cited answer

1. **Set up a workspace.** On first launch, choose the interface and content
   languages separately, configure AI and add a source. You can skip setup and
   use import and text search without a model.
2. **Add a source.** Press ⌘N, drop a file, paste Markdown or preview a web
   page or YouTube URL. Review duplicates before importing. Books, periodicals
   and papers can have independently editable chapters, articles or sections.
3. **Review chapters.** When quick add detects chapters in a long document,
   it opens a structure review before creating anything. Compare proposed
   divisions, accept individual differences and undo them. When generating
   notes, choose which chapters to process now. Deferred chapters are indexed
   for search. The writing model reads them only when you request notes later.
   The estimate covers the work requested now.
4. **Review connections.** Open a suggested connection in Inbox to read both
   notes in full and see why the model linked them. Accept or reject the
   connection. That decision survives reprocessing.
5. **Ask a question.** Press ⌘K and type `?` followed by your question.
   Open a citation in the streamed answer to see the highlighted passage in
   the source reader. Ask saves the exchange as a Question you can revisit.

## Workspace and processing

- **Source evidence.** Conversion produces normalized Markdown. PDF and page
  image imports can retain figures, tables and formulas alongside the text.
  Metadata records where each value came from. Source edits create revisions
  without starting generative AI work.
- **Processing choices.** Interactive imports default to full processing when
  a writing model is ready. Otherwise they prepare the source for search.
  Import only is also available. Jobs resume from checkpoints and record the
  model, parameters, token usage and cost when available.
- **Local and remote models:** configure task-specific profiles for Gemini,
  OpenAI-compatible APIs, ChatGPT/Codex OAuth, GGUF models, and MLX models on
  Apple Silicon. Local embedding models can remain loaded between jobs to make
  repeated semantic searches faster.
- **A workspace of five destinations:** Home, Explore, Library, Inbox and Map,
  with Settings in the rail. Sources, notes, topics, entities and Questions open
  as stacked panels by their `memora://` address, each with its path in the topic
  tree; a context panel beside them shows Connections, Mentions, Evidence, Graph,
  History and Ask for the object in focus.
- **Search.** ⌘K combines title, full-text, passage and vector matches.
  Use `>` for actions, `#` for topics and `@` for entities. Text search
  remains available without embeddings.
- **Topic tree:** the Topic Tree Engine places every note and source in one
  tree, names topics in the content language and rebalances it with reversible
  change sets. Explore shows the tree with counts; a topic panel shows its map of
  content and an overview written on open with verified citations.
- **Graphs and maps:** the context panel's Graph tab draws an object's local
  neighbourhood; the Map destination shows the tree's size and growth (Tree)
  and a branch's relations as a graph with a synchronized table (Graph).
- **Background maintenance.** The Gardener responds to changes in the library
  and workload thresholds. Off prevents generative and remote background work.
  Suggest sends proposals for review. Auto applies eligible changes with undo
  available during the retention window. Changes to human-created, pinned or
  protected content require approval in Inbox.
- **Integrations.** Capture pages and YouTube transcripts from Chrome or sync
  with an Obsidian vault. Inbox surfaces sync conflicts for review.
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
