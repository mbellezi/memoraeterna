# Memora Eterna stack and dependency specification

Always read before implementation. The tables are executable policy: new work
uses these exact versions. Manifests and lockfiles are the record; when an
approved version changes, update this file in the same change.

## Dependency policy

- npm workspaces with exact versions for direct dependencies. Node.js `24.18.0`
  and npm `11.16.0` (engines: Node `>=24.18.0 <25`, npm `>=11.16.0 <12`).
- Prefer the dependency that already owns a capability. A competing framework,
  runtime, ORM, validator, icon set or package manager needs an explicit decision
  recorded here.
- Compatibility beats novelty. Native runtime upgrades need build, packaging and
  smoke validation; PostgreSQL major upgrades need a data migration strategy.
- Python only inside the packaged Docling sidecar; MLX inference uses the Swift
  helper; all application and domain logic is TypeScript.
- Check licenses before adding a dependency or model artifact
  (`rules/security-privacy.md`).

## Runtime and tooling

| Component | Required version | Use |
| --- | --- | --- |
| Node.js | `24.18.0` | Repository runtime and Electron-aligned baseline |
| npm | `11.16.0` | Package manager |
| `typescript` | `6.0.3` | Type checking and package builds |
| `@types/node` | `24.13.2` | Node type baseline |
| `tsx` | `4.23.0` | Scripts requiring full TypeScript execution |
| `vitest` | `4.1.9` | Unit and integration tests |
| `prettier` | `3.9.9` | Code formatting (`npm run format`) |
| `eslint` / `@eslint/js` | `10.11.0` / `10.0.1` | Linting with bulk suppressions (`npm run lint`) |
| `typescript-eslint` | `8.71.0` | TypeScript lint rules; supports TypeScript `>=4.8.4 <6.1.0` |
| `eslint-plugin-react-hooks` | `7.1.1` | Hooks rules for renderer code |
| `globals` | `17.12.0` | Environment globals for the ESLint config |
| `@playwright/test` | `1.64.1` | Electron journeys and live screens in `e2e/`, and the Chrome extension suite in `e2e/extension` (CHX-3: the cached Chrome for Testing through `executablePath`, headless, no download); nowhere else (F5 D2, Apache-2.0); install with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`, never `playwright install` |
| `umap-js` | `1.4.0` | Dev only: the Atlas spike's runner in `scripts/spikes/atlas/` (F5 D2, MIT) |
| CPython | `3.13.13` | Isolated Docling sidecar only |

Directly executed `.ts` files must stay within Node's erasable TypeScript syntax
unless they run through `tsx`. Use explicit type imports and file extensions;
avoid enums, decorators, parameter properties, TSX, and tsconfig path aliases in
files executed directly by Node.

## Desktop and user interface

| Component | Required version or choice |
| --- | --- |
| Electron | `43.0.0` |
| `electron-vite` | `5.0.0` |
| Vite | `7.3.6` |
| `@vitejs/plugin-react` | `5.2.0` |
| `@swc/core` | `1.15.43` |
| `react` / `react-dom` | `19.2.7` |
| `@types/react` / `@types/react-dom` | `19.2.17` / `19.2.3` |
| Tailwind CSS / `@tailwindcss/vite` | `4.3.2` |
| Primitives | `radix-ui` `1.8.1` and `cmdk` `1.1.1` (MIT): hand-vendored Radix and cmdk wrappers in `apps/desktop/src/renderer/components/ui/` on the tokens (no shadcn CLI; F5 D2) |
| Icons | `lucide-react` `1.23.0` for interface icons; object-kind and relation-stance glyphs are first-party inline SVG (`apps/desktop/src/renderer/components/ui/glyphs.tsx`) |
| Fonts (OFL-1.1, bundled offline) | `@fontsource-variable/inter` `5.3.0` (interface) and `@fontsource-variable/source-serif-4` `5.3.0` (reading), imported through `wght.css` only |
| Interactive graph rendering | `sigma` `3.0.3` with `graphology` `0.26.0` |
| Graph communities and layout | `graphology-communities-louvain` `2.0.2`; `d3-force` `3.0.0` in a renderer Web Worker; `@types/d3-force` `3.0.10` |
| Living graph layout | `d3-force-3d` `3.0.8` (MIT; ships its own types): the Map › Grafo's whole-library and globe lenses (F7, the owner's request of 2026-12-10), 2D or 3D in a renderer Web Worker; its simulation, links and position forces only, with a first-party typed-array Barnes–Hut for repulsion and collisions (`components/graph/living/physics.ts`) |
| Shape icicle layout | `d3-hierarchy` `3.1.2` (ISC) with `@types/d3-hierarchy` `3.1.7` (MIT); the layout only, rendered as DOM controls; also orders Ramo's outline, drawn with its SVG elbows (F6 T216) |
| Atlas relief map | `three` `0.187.0` (MIT; no dependencies) with `@types/three` `0.187.0` (MIT, dev): the Map's Atlas lens (F7, the owner's request of 2026-11-30) and the Grafo's living graph (`components/graph/living/`, the owner's request of 2026-12-10), the renderer core plus `MapControls` and the fat lines from `three/addons`; no react-three-fiber, drei or troika; the layout is first-party (`apps/desktop/src/main/services/atlas/layout/`), computed in a worker thread of the main process |
| Display formulas | `katex` `0.19.1` (MIT; fonts OFL-1.1; ships its own types; its one dependency, `commander`, belongs to its CLI and is not bundled): the Source reading draws a `$$…$$` block with `renderToString` (`displayMode`, `trust: false`, bounded `maxSize` and `maxExpand`) and imports `katex/dist/katex.min.css` once in `main.tsx`, so its fonts are served from the app (`components/reading/MarkdownAssets.tsx`; the owner's request of 2026-12-10); inline `$…$` is not drawn |
| Desktop packaging | `electron-builder` `26.15.3` |

The product is an Electron desktop application. Do not introduce Next.js or a
separate web application unless explicitly requested and specified.

## Contracts, storage, and graph

| Component | Required version or choice |
| --- | --- |
| `zod` | `4.4.3` |
| PostgreSQL sidecar | `18.4` |
| `pg` / `@types/pg` | `8.22.0` / `8.20.0` |
| `drizzle-orm` / `drizzle-kit` | `0.45.2` / `0.31.10` |
| pgvector | `0.8.4` |
| Apache AGE | `PG18/v1.7.0-rc0` |

Use Drizzle over `node-postgres`. Relational tables remain canonical; pgvector
and AGE are query and projection layers.

## Conversion and integrations

| Capability | Required implementation |
| --- | --- |
| Web article extraction | `defuddle` `0.19.1` |
| HTML to Markdown for pasted text in the renderer (the manual-entry composer and the source editor, F6 D46) | `turndown` `7.2.4` (MIT; with its `@mixmark-io/domino` `2.2.0`, BSD-2-Clause), a direct dependency of the desktop app; already installed through `defuddle` |
| Complex documents and OCR | Docling `2.111.0` in the CPython sidecar; OCR is RapidOCR `3.9.1` on `onnxruntime` `1.32.0` (MIT; with `flatbuffers` `25.12.19`, Apache-2.0, and `protobuf` `7.37.0`, BSD-3-Clause) running the bundled PP-OCRv6 detector and recognizer, which read Portuguese accents that the PyTorch PP-OCRv4 Chinese set dropped |
| PDF outline and page labels | `pdfjs-dist` `6.1.200` |
| Textual formats | Native TypeScript converters in `@app/conversion` |
| ZIP handling | `fflate` `0.8.3` with bounded extraction |
| XML/HTML parsing; the DOM of renderer tests that press keys or wait on timers (`workspace/test-dom.ts`) | `linkedom` `0.18.13` where already used |
| YouTube metadata/transcripts | `youtubei.js` `17.2.0` |
| Gateway events; the Chrome extension proof's DevTools client (`e2e/extension/support/cdp.ts`, a root dev dependency at the same version) | `ws` `8.21.0` |
| Gateway WebSocket types (also the root dev dependency for `e2e/extension`) | `@types/ws` `8.18.1` |
| Chrome extension types | `@types/chrome` `0.2.2` |
| Obsidian plugin API | `obsidian` `1.13.1` |

## Local AI runtimes

| Runtime | Required version | Boundary |
| --- | --- | --- |
| `node-llama-cpp` | `3.19.0` | GGUF fallback; main process or controlled workers only |
| MLX Swift | `0.31.6` | Packaged macOS arm64 helper |
| MLX Swift LM | `3.31.4` | Packaged macOS arm64 helper (MLXLLM, MLXEmbedders) |
| Swift Transformers | `1.3.3` | Packaged macOS arm64 helper |

Local models are MLX-first; GGUF through `node-llama-cpp` is the fallback
(`rules/ai.md`). Local model artifacts use immutable revisions, declared files,
sizes, licenses, and SHA-256 checksums. A capability is exposed only after the
actual adapter and runtime have been validated for it.

Dedicated rankers (Apache-2.0, `reranking` exposed only after the install is
validated for decide; `packages/ai/src/local-model-catalog.ts` is authoritative
for files, sizes and checksums):

| Model | Runtime | Pin |
| --- | --- | --- |
| Qwen3-Reranker-0.6B | MLX, bf16 safetensors on the MLX Swift LM helper | `Qwen/Qwen3-Reranker-0.6B` @ `e61197ed45024b0ed8a2d74b80b4d909f1255473`; `model.safetensors` 1,191,588,280 B, sha256 `27cd75a4…5e65b` |
| Qwen3-Reranker-0.6B Q8_0 | GGUF through `node-llama-cpp` (fallback) | `ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF` @ `a02f48bb4f057028298c21fa033da2b30d7742d5`; 639,153,184 B, sha256 `22c9979c…23429a48` |

Document OCR (Apache-2.0, optional download, the display formulas of imports;
bench in `docs/spikes/ocr-models-2026-12.md`):

| Model | Runtime | Pin |
| --- | --- | --- |
| LightOnOCR-3-0.8B 8-bit | MLX safetensors on the MLX Swift LM helper (`ocr`, MLXVLM `qwen3_5`) | `prithivMLmods/LightOnOCR-3-0.8B-MLX` folder `8bit` @ `8b51c20e64c1dec96c34b6c09cadf191c9bbb510`; `model.safetensors` 1,001,176,434 B, sha256 `d686fa26…b28a7a` |

The opt-in remote relation decider, the OpenAI Decisions API (plan decision 30),
is a `fetch` adapter (`packages/ai/src/decisions/adapter.ts`) and adds no
dependency.

## Planned additions (pending their phase)

Add exact versions here when the owning phase adopts them (see `docs/plan.md`).

- MLX weights for Qwen3-Embedding-0.6B (Apache-2.0; Qwen safetensors or
  mlx-community conversions), pinned revision plus SHA-256, run on MLXEmbedders
  (F0 spike). The adapter left F3 (F3 D40) for the phase that records an
  MLX-space E6 and re-calibrates topic placement in that space; plan decision 26
  keeps today's models and runtimes until the program ends.
- bge-reranker-v2-m3 Q8_0 GGUF (gpustack), pinned by SHA-256 (F0 spike): Spike A
  rejected it for matching and F3 retired it as decision 3's second fallback
  (Q18; a bake-off control only), so it is not in the catalog.
- The Atlas lens entered in F7 on the owner's request (2026-11-30, `docs/kpi-f7.md`): the layout
  of the 3D map's stage 1 (`docs/spikes/map3d-f6.md`), laid out whole on each opening, drawn with
  `three`. The spike's stability verdict stands (the map changes when the tree does; the owner
  accepted that for now), and the Cidade is not built. `umap-js` `1.4.0` stays a dev dependency of
  the F5 spike until after F7 (removing it changes `package-lock.json`).
  Stay on `sigma` `3.0.3`: the sigma 4 spike (`docs/spikes/sigma4-f6.md`) passed its
  rule with named costs, and adopting `sigma` 4 is the owner's call after F7.

Avoid `@cosmograph/*` while it is licensed CC-BY-NC-4.0; use `@cosmos.gl/graph`
(MIT) instead if a GPU force layout is ever needed.
