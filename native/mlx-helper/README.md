# Memora MLX helper

This macOS arm64 native helper runs offline inference with MLX models managed by
the desktop. It receives versioned JSONL requests on stdin, emits progress and
results on stdout (one JSON object per line), writes diagnostics to stderr, and
never downloads models itself. Requests are processed one at a time; stdin is
read on its own thread meanwhile, so a `cancel` reaches the running request.

Pinned dependencies:

- MLX Swift `0.31.6`;
- MLX Swift LM `3.31.4` (`MLXLLM`, `MLXVLM`, `MLXEmbedders`, `MLXLMCommon`);
- Swift Transformers `1.3.3`.

Reproducible build:

```bash
npm run mlx:build
```

The build requires full Xcode and the Metal Toolchain component:

```bash
xcodebuild -downloadComponent MetalToolchain
```

The script compiles the executable with SwiftPM, generates shaders through the
official MLX Swift Xcode project, and places these files together:

- `.build/release/memora-mlx-helper`;
- `.build/release/mlx.metallib`.

With no Metal Toolchain (no download; F6 D51, D25 route (b)), and only in a
checkout whose `.build` is its own (not a link to another checkout's):
SwiftPM's native build system compiles no Metal, and the existing
`mlx.metallib`, built from the same pinned MLX Swift checkout, is cloned beside
the executable; it stays valid only while MLX Swift stays at `0.31.6`:

```bash
swift build -c release --build-system native --disable-automatic-resolution \
  --package-path native/mlx-helper
cp -c <the existing mlx.metallib> native/mlx-helper/.build/release/mlx.metallib
```

`.build/release` is a symlink that the last release build re-points:
`npm run mlx:build` (the default build system) points it back at
`out/Products/Release`, and a native build run in a worktree whose `.build`
links to another checkout overwrites that checkout's binary. The executable
keeps its build folder's source paths, so a build in another folder has another
sha256, and the local ranker's validation and the decider cache name the
binary's sha256: after any build and before any ranker step, check
`shasum -a 256 native/mlx-helper/.build/release/memora-mlx-helper` against the
helper of record (`docs/kpi-f6.md`).

Run real inference with an already installed model:

```bash
npm run mlx:smoke
```

The smoke also accepts `MEMORA_MLX_MODEL_PATH` or `--model-path <path>`.
Desktop packaging copies the executable and `mlx.metallib` to
`resources/sidecars/mlx/darwin-arm64`. Python, pip, and the Docling sidecar are
not part of this runtime.

## Protocol (version 1)

Every request carries `protocolVersion: 1`, a UUID `requestId` and a `command`.
Every response line echoes the `requestId` (uppercase UUID text) and has
`kind: "progress"` or `kind: "result"`. Fields that do not apply are omitted.

```jsonc
// progress (any command)
{ "protocolVersion": 1, "requestId": "…", "kind": "progress", "progress": 0.1, "messageKey": "localModels.progress.scoring" }
// failure (any command); details go to stderr
{ "protocolVersion": 1, "requestId": "…", "kind": "result", "ok": false,
  "error": { "code": "HelperError", "messageKey": "errors.localModels.runtimeFailed", "recoverable": true } }
```

`health`, `shutdown` and `generate` keep their shape:

```jsonc
{ "protocolVersion": 1, "requestId": "…", "command": "generate", "modelPath": "/abs/model", "prompt": "…",
  "parameters": { "maxTokens": 1024, "temperature": 0.2, "topP": 0.95, "topK": 20, "presencePenalty": 1.5, "enableThinking": false, "seed": 1 } }
→ { …, "kind": "result", "ok": true, "output": "…", "durationMs": 812, "inputTokens": 12, "outputTokens": 3 }
```

### Capabilities: `cancel`, `ocr`, `schema`, `stream`, `unload`

`health` announces what this build adds to protocol 1; a host treats a helper
that announces nothing as an older build and kills it instead.

```jsonc
{ "protocolVersion": 1, "requestId": "…", "command": "health" }
→ { …, "kind": "result", "ok": true, "output": "ok", "durationMs": 0, "capabilities": ["cancel", "ocr", "schema", "stream", "unload"] }

// Stops the running (or queued) request with this requestId; no answer of its own.
{ "protocolVersion": 1, "requestId": "<the request to stop>", "command": "cancel" }
→ (the stopped request) { …, "kind": "result", "ok": false,
    "error": { "code": "cancelled", "messageKey": "errors.localModels.runtimeFailed", "recoverable": true } }

// Drops one slot's model ("generate", "embed" or "score") and returns its buffers; the others stay.
{ "protocolVersion": 1, "requestId": "…", "command": "unload", "slot": "generate" }
→ { …, "kind": "result", "ok": true, "output": "", "durationMs": 3 }

// `generate` with "stream": true sends the text as it is generated, before its result.
→ { …, "kind": "delta", "delta": "The " }
```

- A generation checks for a cancel at every token, a scoring request before
  every batch (the forward pass in flight finishes), `embed` before it starts.
  A cancel for a request that already answered is ignored.
- A cancelled request keeps the loaded models and the process; a host kills the
  helper only when the cancelled request has not answered within its grace
  period.
- The `delta` pieces concatenate to the result's `output`; the generation is
  the same with or without `stream` (the same chat input, cache and token loop
  as MLX Swift LM's `ChatSession`), so a fixed seed gives the same text.
- The text is assembled from the sampled token ids (`MemoraGrammar`'s
  `TextAssembly`, F5 R6, F6 D51): every Unicode scalar of the tokenizer's
  decode of the ids, a piece held back only while it ends in an incomplete
  character. No tool-call processing (MLX Swift LM's dropped the text before a
  `<` that ended a piece) and only the model configuration's own stop strings
  (none for a model loaded from a directory unless its `generation_config.json`
  lists `stop_strings` or `stop`; none of the installed Qwen models does); the
  stop token writes no text. `outputTokens` is the answer re-encoded. The
  assembly relies on a byte-level tokenizer whose decode applies no clean-up
  (`clean_up_tokenization_spaces: false`, true of the installed Qwen models); a
  catalog model without that key must be checked before it is validated.

### `generate` with a `schema` (JSON-constrained decoding)

```jsonc
{ …, "command": "generate", "modelPath": "/abs/model", "prompt": "…", "parameters": { … },
  "schema": { "type": "object", "properties": { "verdict": { "enum": ["same", "different"] } },
              "required": ["verdict"], "additionalProperties": false } }
→ { …, "kind": "result", "ok": true, "output": "{\"verdict\":\"same\"}", "durationMs": 640,
    "inputTokens": 212, "outputTokens": 6, "schemaMode": "grammar",
    "grammar": { "compileMs": 0.2, "vocabularyMs": 0, "maskMs": 1.1, "steps": 7, "cacheHits": 3,
                 "cacheMisses": 4, "reserveSteps": 0, "deadEnds": 0, "violations": 0 } }
// refused: the answer is generated as without a schema
→ { …, "schemaMode": "none", "grammar": { "refusal": "thinking" | "tokenizer" | "schema" } }
```

- The `MemoraGrammar` library (pure Swift, no MLX) compiles the schema subset
  the host's grammar emitter writes: `type` (one or several), closed objects
  with `properties` and `required`, arrays with `items` (or `false`),
  `prefixItems`, `minItems`, `maxItems`, strings with `minLength`/`maxLength`
  (UTF-16 units, as Zod counts) and an ECMAScript `pattern` subset, numbers and
  integers with inclusive or exclusive bounds, booleans, `null`, `enum`,
  `const`, `anyOf`/`oneOf` and `{}` for any value. Anything else is refused.
- Each step the mask allows exactly the tokens whose bytes the grammar's byte
  automaton accepts (UTF-8 checked inside strings, partial characters kept as
  the range they can still become), found by walking a trie of the vocabulary
  and cached per state for the request only. End of sequence is allowed only
  once the root value is complete, and then nothing else; a closing reserve
  keeps the document completable within `maxTokens`. Insignificant whitespace
  is bounded, pattern strings take no escapes, and surrogate escapes are not
  written (the character is).
- The mask follows the request's penalty processor and uses the same sampler.
  Without a schema the generation is built exactly as before.
- Refusals: `thinking` (`enableThinking` on), `tokenizer` (the model's
  `tokenizer.json` is not a byte-level BPE vocabulary, so only the Qwen
  writers qualify), `schema` (outside the subset). The vocabulary and its
  trie are built by the first request with a schema and kept with the model.

The grammar is tested without a model or the Metal library:

```bash
swift test --package-path native/mlx-helper --filter MemoraGrammarTests
# its cost on a real vocabulary (compile time, mask time per token):
MEMORA_GRAMMAR_TOKENIZER=/abs/model/tokenizer.json \
  swift test --package-path native/mlx-helper --filter RealTokenizerTests
```

### `embed`

```jsonc
{ "protocolVersion": 1, "requestId": "…", "command": "embed", "modelPath": "/abs/Qwen3-Embedding-0.6B",
  "texts": ["…", "…"],
  "normalize": true,     // optional, default true (L2)
  "dimensions": 1024,    // optional prefix truncation (MRL) applied before normalization
  "maxTokens": 8192,     // optional per-text token limit (clamped to the model's position limit)
  "batchSize": 16 }      // optional, 1-512
→ { …, "kind": "result", "ok": true, "durationMs": 717, "inputTokens": 8810,
    "embeddings": [[0.0123, …]], "dimensions": 1024, "normalized": true, "pooling": "last",
    "tokenCounts": [88, …], "truncated": [false, …],
    "timing": { "loadMs": 0, "modelCached": true, "tokenizeMs": 4.1, "inferenceMs": 702.5,
                "perItemMs": 7.0, "totalMs": 716.9,
                "batches": [{ "size": 16, "sequenceLength": 142, "ms": 121.4 }] } }
```

- Loaded with `MLXEmbedders` (`qwen3`, `bert`, `roberta`, `xlm-roberta`,
  `nomic_bert`, `gemma3`, `lfm2`). Texts are tokenized with the tokenizer's
  special tokens (Qwen3-Embedding appends `<|endoftext|>`); truncation keeps
  those special tokens.
- Pooling follows `1_Pooling/config.json` (sentence-transformers) or the
  model's default: last token for Qwen3 (causal attention, right padding), CLS
  as the first token's hidden state, mean and max masked by the attention mask.
- Texts are embedded verbatim. Query instructions (Qwen3-Embedding
  `Instruct: …\nQuery:…`) are the caller's responsibility; documents get none.

### `score`

Qwen3-Reranker relevance, implemented exactly as the model card: the prefix
`<|im_start|>system\nJudge whether the Document meets the requirements based on
the Query and the Instruct provided. Note that the answer can only be "yes" or
"no".<|im_end|>\n<|im_start|>user\n`, the content `<Instruct>: {instruction}\n
<Query>: {query}\n<Document>: {document}` and the suffix `<|im_end|>\n
<|im_start|>assistant\n<think>\n\n</think>\n\n`; score =
`softmax([logit_no, logit_yes])[1]` at the last position.

```jsonc
{ "protocolVersion": 1, "requestId": "…", "command": "score", "modelPath": "/abs/Qwen3-Reranker-0.6B",
  "instruction": "Given a web search query, retrieve relevant passages that answer the query", // optional (this default)
  "query": "…", "documents": ["…", "…"],          // or: "pairs": [{ "query": "…", "document": "…", "instruction": "…"? }]
  "maxTokens": 8192,                              // optional full-sequence limit; the document content is cut at the end
  "batchSize": 16 }                               // optional, 1-512
→ { …, "kind": "result", "ok": true, "durationMs": 61, "inputTokens": 193,
    "scores": [0.99951, 0.0000047], "logOdds": [7.625, -12.277],   // logOdds = logit_yes - logit_no
    "yesTokenId": 9693, "noTokenId": 2152,
    "tokenCounts": [85, 108], "truncated": [false, false],
    "timing": { "loadMs": 0, "modelCached": true, "tokenizeMs": 0.4, "inferenceMs": 59.8,
                "perItemMs": 29.9, "totalMs": 60.6,
                "batches": [{ "size": 2, "sequenceLength": 108, "ms": 59.8 }] } }
```

- The model must load as `MLXLLM` `Qwen3Model` (`Qwen3ForCausalLM`). The
  tokenizer must map `yes`/`no` to 9693/2152 and parse `<|im_start|>`/
  `<|im_end|>` as single tokens; otherwise the request fails.
- Batches are formed longest-first, left-padded and run in one forward pass
  with a causal mask restricted to real tokens. Each row's RoPE positions start
  at 0, so a padded row sees the same positions as an unpadded single pass.
- Scores are computed in the weights' dtype (bf16 for the official Qwen
  weights). Batch shape changes bf16 kernel numerics: `logOdds` can move by up
  to ~0.25 (score by ~0.05) between batch sizes for the same pair.

### `ocr`

The text of one image, read greedily by a vision model (LightOnOCR-3 for display
formulas). The model loads through `MLXVLM` and holds the `generate` slot: the
generation model leaves first, and `unload {slot: "generate"}` drops it. The
image travels as base64 and is decoded in memory; `maxPixels` (3,136 to
16,000,000; 2,000,000 by default) caps what the vision encoder sees, which
bounds memory (about 1.5 GB for a formula crop with the 8-bit model).

```jsonc
{ "protocolVersion": 1, "requestId": "…", "command": "ocr", "modelPath": "/abs/LightOnOCR-3-0.8B/8bit",
  "image": "<PNG or JPEG, base64>",
  "prompt": "",            // optional: the model's own convention (empty for LightOnOCR)
  "maxPixels": 2000000,    // optional
  "maxTokens": 1024 }      // optional, 1-8192
→ { …, "kind": "result", "ok": true, "durationMs": 167, "outputTokens": 46,
    "output": "```latex\n\\Rightarrow \\omega^2 \\epsilon \\mu_0 = …\n```" }
```

- A tokenizer class swift-transformers 1.3.3 does not list is read under the
  class it shares a tokenizer with (`tokenizerClassAliases`: LightOnOCR-3's
  `Qwen3_5Tokenizer` as `Qwen2Tokenizer`), in memory; the model files are never
  rewritten, and any other unknown class is refused.
- The answer is the model's text as it wrote it (LightOnOCR wraps LaTeX in a
  `latex` fence); the desktop normalizes it.

### Model caching

The helper keeps at most one model per command kind loaded (`generate`, which
`ocr` shares, `embed`, `score`) and reuses it while requests name the same
`modelPath`.
A different `modelPath` replaces that kind's model (a generation model leaves
before the next one loads). A failed `generate` or `ocr` drops the generation model;
failed `embed`/`score` requests and cancelled requests keep loaded models.
`unload {slot}` drops one kind's model.
