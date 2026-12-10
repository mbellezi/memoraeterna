import CoreImage
import Foundation
import Hub
import MLX
import MLXHuggingFace
import MLXLLM
import MLXLMCommon
import MLXVLM
import MemoraGrammar
import Tokenizers

/// Tokenizer loader shared by every command (swift-transformers `AutoTokenizer`).
func makeTokenizerLoader() -> any TokenizerLoader {
    #huggingFaceTokenizerLoader()
}

/// Tokenizer classes swift-transformers 1.3.3 does not list, read as the class they share a tokenizer
/// with. LightOnOCR-3 declares `Qwen3_5Tokenizer`, a byte-level BPE tokenizer like Qwen2's.
let tokenizerClassAliases = ["Qwen3_5Tokenizer": "Qwen2Tokenizer"]

/// Tokenizer loader of `ocr`: the model folder's tokenizer as `AutoTokenizer.from(modelFolder:)`
/// reads it (the chat template merged in), with an aliased class swapped in memory. The model's
/// files are read as downloaded; nothing is rewritten, and an unknown class is still refused.
struct AliasingTokenizerLoader: TokenizerLoader {
    func load(from directory: URL) async throws -> any MLXLMCommon.Tokenizer {
        let configuration = LanguageModelConfigurationFromHub(modelFolder: directory)
        guard var tokenizerConfig = try await configuration.tokenizerConfig else {
            throw HelperError.invalidRequest("tokenizer_config.json missing")
        }
        if var entries = tokenizerConfig.dictionary(),
            let declared = entries["tokenizer_class"]?.string(),
            let alias = tokenizerClassAliases[declared]
        {
            entries["tokenizer_class"] = .init(alias)
            tokenizerConfig = Config(entries)
        }
        let upstream = try PreTrainedTokenizer(
            tokenizerConfig: tokenizerConfig,
            tokenizerData: try await configuration.tokenizerData,
            strict: true)
        return #adaptHuggingFaceTokenizer(upstream)
    }
}

/// Model used by `generate`; kept across requests and dropped after a failed generation or an
/// `unload {slot: "generate"}`. Its byte-level vocabulary (or why it has none) is built by the first
/// request with a schema and kept with the model.
final class GenerationCache {
    var modelPath: String?
    var model: ModelContainer?
    var vocabulary: Result<TokenVocabulary, Error>?

    func reset() {
        modelPath = nil
        model = nil
        vocabulary = nil
    }
}

/// Bounds MLX's reusable GPU buffer cache, which otherwise grows without limit during
/// long batched scoring or embedding runs and pushes the host into swap.
/// `MEMORA_MLX_CACHE_LIMIT_MB` (default 1024) caps the cache; `MEMORA_MLX_MEMORY_LIMIT_MB`
/// optionally sets a relaxed overall limit.
func configureMemoryLimits(_ environment: [String: String] = ProcessInfo.processInfo.environment) {
    let megabyte = 1_024 * 1_024
    let cacheMegabytes = environment["MEMORA_MLX_CACHE_LIMIT_MB"].flatMap(Int.init) ?? 1_024
    Memory.cacheLimit = max(0, cacheMegabytes) * megabyte
    if let memoryMegabytes = environment["MEMORA_MLX_MEMORY_LIMIT_MB"].flatMap(Int.init),
        memoryMegabytes > 0
    {
        Memory.memoryLimit = memoryMegabytes * megabyte
    }
}

/// Hands a `cancel` line to the registry and reports `true`; any other line is registered as
/// received (so a cancel that follows it at once is honoured) and reports `false`.
func routeCancel(_ line: String, to cancellation: CancellationRegistry) -> Bool {
    guard let data = line.data(using: .utf8),
        let envelope = try? JSONDecoder().decode(RequestEnvelope.self, from: data),
        let requestId = envelope.requestId
    else { return false }
    if envelope.command == "cancel", envelope.protocolVersion == protocolVersion {
        cancellation.cancel(requestId)
        return true
    }
    cancellation.received(requestId)
    return false
}

@main
private struct MemoraMlxHelper {
    static func main() async {
        configureMemoryLimits()
        let cancellation = CancellationRegistry()
        let (lines, continuation) = AsyncStream<String>.makeStream()
        // stdin is read on its own thread, concurrently with the request the worker runs, so a
        // `cancel` reaches the token loop or the scoring loop while they run (requests themselves
        // still run one at a time, in order).
        let reader = Thread {
            while let line = readLine() {
                if routeCancel(line, to: cancellation) { continue }
                continuation.yield(line)
            }
            continuation.finish()
        }
        reader.name = "memora-mlx-helper-stdin"
        reader.start()
        let worker = Worker(cancellation: cancellation)
        for await line in lines {
            if await worker.handle(line) == .stop { return }
        }
    }
}

/// Runs the requests one at a time and owns the loaded models.
private final class Worker {
    enum Disposition { case next, stop }

    private let cancellation: CancellationRegistry
    private let decoder = JSONDecoder()
    private let generation = GenerationCache()
    private var embedders = EmbedderCache()
    private var scorers = ScorerCache()

    init(cancellation: CancellationRegistry) {
        self.cancellation = cancellation
    }

    func handle(_ line: String) async -> Disposition {
        guard let data = line.data(using: .utf8) else { return .next }
        var command: String?
        var requestId: UUID?
        defer {
            if let requestId { cancellation.finished(requestId) }
            // Return transient buffers to the system between requests; loaded weights stay.
            Memory.clearCache()
        }
        do {
            let request = try decoder.decode(Request.self, from: data)
            command = request.command
            requestId = request.requestId
            guard request.protocolVersion == protocolVersion else {
                throw HelperError.unsupportedProtocol
            }
            // A request the host cancelled before it started never runs.
            try cancellation.throwIfCancelled(request.requestId)
            switch request.command {
            case "health":
                Output.emit(Message(
                    protocolVersion: protocolVersion, requestId: request.requestId,
                    kind: "result", ok: true, output: "ok", durationMs: 0,
                    capabilities: helperCapabilities
                ))
            case "shutdown":
                Output.emit(Message(
                    protocolVersion: protocolVersion, requestId: request.requestId,
                    kind: "result", ok: true, output: "", durationMs: 0
                ))
                return .stop
            case "generate":
                try await generate(request)
            case "embed":
                try await Embedder.embed(request, cache: embedders)
            case "score":
                try await Scorer.score(request, cache: scorers, cancellation: cancellation)
            case "ocr":
                try await ocr(request)
            case "unload":
                try unload(request)
            default:
                throw HelperError.unsupportedCommand
            }
        } catch {
            let failedId =
                requestId ?? (try? decoder.decode(RequestEnvelope.self, from: data).requestId)
                ?? UUID()
            Output.failure(failedId, error)
            // A cancelled generation keeps its model; any other failure drops it.
            let cancelled = (error as? HelperError)?.isCancellation ?? false
            if !cancelled && (command == nil || command == "generate" || command == "ocr") {
                generation.reset()
            }
        }
        return .next
    }

    /// `unload {slot}`: drops the slot's model and returns its buffers to the system. The other
    /// slots keep theirs.
    private func unload(_ request: Request) throws {
        let started = ContinuousClock.now
        switch request.slot {
        case "generate": generation.reset()
        case "embed": embedders = EmbedderCache()
        case "score": scorers = ScorerCache()
        default:
            throw HelperError.invalidRequest("unload requires slot generate, embed or score")
        }
        Memory.clearCache()
        Output.emit(Message(
            protocolVersion: protocolVersion, requestId: request.requestId,
            kind: "result", ok: true, output: "",
            durationMs: max(0, Int(elapsedMs(since: started).rounded()))
        ))
    }

    private func generate(_ request: Request) async throws {
        guard let modelPath = request.modelPath, let prompt = request.prompt else {
            throw HelperError.invalidRequest("generate requires modelPath and prompt")
        }
        let parameters = request.parameters ?? GenerationParameters(
            maxTokens: 1_024, temperature: 0.2, topP: nil, topK: nil,
            presencePenalty: nil, enableThinking: false, seed: nil
        )
        let requestId = request.requestId
        let startedAt = ContinuousClock.now
        Output.progress(requestId, 0.05, "localModels.progress.loading")
        if generation.model == nil || generation.modelPath != modelPath {
            // The previous model leaves before the next one loads: never two generative models.
            generation.reset()
            Memory.clearCache()
            generation.model = try await loadModelContainer(
                from: URL(filePath: modelPath),
                using: makeTokenizerLoader()
            )
            generation.modelPath = modelPath
        }
        guard let model = generation.model else { throw HelperError.invalidRequest("model not loaded") }
        try cancellation.throwIfCancelled(requestId)
        let tokenizer = await model.tokenizer
        let inputTokenCount = tokenizer.encode(text: prompt).count
        Output.progress(requestId, 0.65, "localModels.progress.generating")
        let generateParameters = GenerateParameters(
            maxTokens: parameters.maxTokens,
            temperature: parameters.temperature,
            topP: parameters.topP ?? 1.0,
            topK: parameters.topK ?? 0,
            presencePenalty: parameters.presencePenalty,
            seed: parameters.seed
        )
        let enableThinking = parameters.enableThinking ?? false
        var grammar: GrammarSession?
        var report: GrammarReport?
        if let schema = request.schema {
            (grammar, report) = grammarSession(
                schema: schema, modelPath: modelPath, maxTokens: parameters.maxTokens,
                enableThinking: enableThinking)
        }
        let output = try await Generator.respond(
            model: model, prompt: prompt, parameters: generateParameters,
            enableThinking: enableThinking, grammar: grammar,
            stream: request.stream ?? false, requestId: requestId, cancellation: cancellation
        )
        if let grammar, let statistics = grammar.statistics {
            report?.maskMs = Double(statistics.maskNanoseconds) / 1e6
            report?.steps = statistics.steps
            report?.cacheHits = statistics.cacheHits
            report?.cacheMisses = statistics.cacheMisses
            report?.reserveSteps = statistics.reserveSteps
            report?.deadEnds = statistics.deadEnds
            report?.violations = statistics.violations
        }
        let outputTokenCount = tokenizer.encode(text: output, addSpecialTokens: false).count
        let duration = startedAt.duration(to: .now)
        let milliseconds = Int(duration.components.seconds * 1_000)
            + Int(duration.components.attoseconds / 1_000_000_000_000_000)
        Output.progress(requestId, 1, "localModels.progress.completed")
        Output.emit(Message(
            protocolVersion: protocolVersion, requestId: requestId,
            kind: "result", ok: true,
            output: output, durationMs: max(0, milliseconds),
            inputTokens: inputTokenCount, outputTokens: outputTokenCount,
            schemaMode: request.schema == nil ? nil : (grammar == nil ? "none" : "grammar"),
            grammar: report
        ))
    }

    /// `ocr`: the text of one image, read by a vision model that holds the `generate` slot (the slot's
    /// previous model leaves first: never two generative models). The image is decoded in memory; the
    /// vision encoder sees at most `maxPixels` pixels (2,000,000 by default), which bounds memory.
    /// Decoding is greedy. The prompt is the model's own convention (empty for LightOnOCR).
    private func ocr(_ request: Request) async throws {
        guard let modelPath = request.modelPath, let encoded = request.image else {
            throw HelperError.invalidRequest("ocr requires modelPath and image")
        }
        guard let data = Data(base64Encoded: encoded), CIImage(data: data) != nil else {
            throw HelperError.invalidRequest("ocr image is not a PNG or JPEG")
        }
        let maxPixels = request.maxPixels ?? 2_000_000
        guard maxPixels >= 3_136 && maxPixels <= 16_000_000 else {
            throw HelperError.invalidRequest("ocr maxPixels out of range")
        }
        let maxTokens = request.maxTokens ?? 1_024
        guard maxTokens >= 1 && maxTokens <= 8_192 else {
            throw HelperError.invalidRequest("ocr maxTokens out of range")
        }
        let requestId = request.requestId
        let startedAt = ContinuousClock.now
        Output.progress(requestId, 0.05, "localModels.progress.loading")
        if generation.model == nil || generation.modelPath != modelPath {
            generation.reset()
            Memory.clearCache()
            generation.model = try await VLMModelFactory.shared.loadContainer(
                from: URL(filePath: modelPath), using: AliasingTokenizerLoader())
            generation.modelPath = modelPath
        }
        guard let model = generation.model else { throw HelperError.invalidRequest("model not loaded") }
        try cancellation.throwIfCancelled(requestId)
        Output.progress(requestId, 0.65, "localModels.progress.generating")
        let output = try await Generator.respond(
            model: model, prompt: request.prompt ?? "",
            parameters: GenerateParameters(maxTokens: maxTokens, temperature: 0),
            enableThinking: false, grammar: nil, stream: request.stream ?? false,
            requestId: requestId, cancellation: cancellation,
            imageData: data,
            processing: .init(resize: nil, maxPixels: maxPixels)
        )
        let tokenizer = await model.tokenizer
        let outputTokenCount = tokenizer.encode(text: output, addSpecialTokens: false).count
        Output.progress(requestId, 1, "localModels.progress.completed")
        Output.emit(Message(
            protocolVersion: protocolVersion, requestId: requestId,
            kind: "result", ok: true,
            output: output, durationMs: max(0, Int(elapsedMs(since: startedAt).rounded())),
            outputTokens: outputTokenCount
        ))
    }

    /// The grammar of a request's schema, or why there is none: thinking on (the reasoning before the
    /// answer is free text), a tokenizer that is not byte-level BPE, or a schema outside the subset.
    /// A refused schema leaves the generation exactly as it is without one.
    private func grammarSession(
        schema: MemoraGrammar.JSONValue, modelPath: String, maxTokens: Int, enableThinking: Bool
    ) -> (GrammarSession?, GrammarReport) {
        if enableThinking { return (nil, GrammarReport(refusal: "thinking")) }
        var vocabularyMs = 0.0
        if generation.vocabulary == nil {
            let started = ContinuousClock.now
            generation.vocabulary = Result { try loadGrammarVocabulary(modelPath: modelPath) }
            vocabularyMs = elapsedMs(since: started)
        }
        guard case .success(let vocabulary) = generation.vocabulary else {
            if case .failure(let error) = generation.vocabulary {
                Output.log("no grammar for \(modelPath): \(error)")
            }
            return (nil, GrammarReport(refusal: "tokenizer", vocabularyMs: vocabularyMs))
        }
        let started = ContinuousClock.now
        do {
            let compiled = try Grammar.compile(schema)
            let session = GrammarSession(grammar: compiled, vocabulary: vocabulary, maxTokens: maxTokens)
            return (session, GrammarReport(compileMs: elapsedMs(since: started), vocabularyMs: vocabularyMs))
        } catch {
            Output.log("schema refused: \(error)")
            return (nil, GrammarReport(refusal: "schema", vocabularyMs: vocabularyMs))
        }
    }
}

enum Generator {
    /// The answer to one user prompt. The tokens are sampled as `ChatSession.respond(to:)` of MLX
    /// Swift LM 3.31.4 samples them (one user message, the same media processing, chat template
    /// context, KV cache and token iterator), with the generation task in hand: a `cancel` stops it
    /// at the next token. The text is assembled here from the sampled token ids (`AnswerText`, F5 R6),
    /// not by MLX Swift LM's text handler, whose tool-call processor drops the text before a `<` that
    /// ends a decoded piece and whose streaming detokenizer drops a combining mark that joins the
    /// previous character. No tool-call processing; only the model configuration's own stop strings
    /// cut the text (none for a model loaded from a directory). The stop token writes no text. With
    /// `stream` every piece of text is sent as a `delta` line; the pieces concatenate to the returned
    /// text.
    ///
    /// With a grammar the iterator takes the request's penalty processor followed by the grammar's
    /// mask, and the same sampler (F4 D24); without one it is built exactly as before.
    static func respond(
        model: ModelContainer, prompt: String, parameters: GenerateParameters,
        enableThinking: Bool, grammar: GrammarSession?, stream: Bool, requestId: UUID,
        cancellation: CancellationRegistry, imageData: Data? = nil,
        processing: UserInput.Processing = .init(resize: CGSize(width: 512, height: 512))
    ) async throws -> String {
        let additionalContext: [String: any Sendable] = ["enable_thinking": enableThinking]
        let output = try await model.perform { context in
            // The image is decoded here: `UserInput.Image` does not cross into the model's context.
            let images: [UserInput.Image] =
                imageData.flatMap { CIImage(data: $0) }.map { [.ciImage($0)] } ?? []
            let input = try await context.processor.prepare(
                input: UserInput(
                    chat: [Chat.Message(role: .user, content: prompt, images: images)],
                    processing: processing,
                    tools: nil,
                    additionalContext: additionalContext
                ))
            let iterator: TokenIterator
            if let grammar {
                grammar.prepare(stopTokens: stopTokenIds(context))
                iterator = try TokenIterator(
                    input: input, model: context.model,
                    cache: context.model.newCache(parameters: parameters),
                    processor: JSONSchemaMask(penalty: parameters.processor(), session: grammar),
                    sampler: parameters.sampler(), prefillStepSize: parameters.prefillStepSize,
                    maxTokens: parameters.maxTokens)
            } else {
                iterator = try TokenIterator(
                    input: input, model: context.model,
                    cache: context.model.newCache(parameters: parameters), parameters: parameters)
            }
            // The raw token loop: the same stop tokens as `generateTask`, the stop token not yielded.
            let (tokens, task) = generateTokenTask(
                promptTokenCount: input.text.tokens.size,
                modelConfiguration: context.configuration,
                tokenizer: context.tokenizer,
                iterator: iterator
            )
            cancellation.onCancel(requestId) { task.cancel() }
            let tokenizer = context.tokenizer
            var answer = AnswerText(
                decode: { tokenizer.decode(tokenIds: $0) },
                stopTokens: stopTokenIds(context),
                stopStrings: context.configuration.effectiveStopStrings
            )
            for await generation in tokens {
                guard let token = generation.token else { continue }
                let piece = answer.accept(token: token)
                if stream { Output.delta(requestId, piece) }
                if answer.isComplete {
                    // A stop string: the text ends here, and so does the token loop.
                    task.cancel()
                    break
                }
            }
            let tail = answer.finish()
            if stream { Output.delta(requestId, tail) }
            // The token loop has stopped (finished, or cancelled at its next token) before the
            // worker takes the next request.
            await task.value
            return answer.output
        }
        try cancellation.throwIfCancelled(requestId)
        return output
    }
}
