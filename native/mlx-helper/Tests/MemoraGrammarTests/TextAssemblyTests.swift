import Foundation
import XCTest

import MemoraGrammar

/// The helper's answer text built from the sampled token ids (F5 R6): every character of
/// `decode(all ids)` reaches the answer, in Unicode scalars (no canonical equivalence), including the
/// text before a `<`, a `<tool_call>` block, a `</think>` inside a string, decomposed accents and the
/// LF of a CR LF, which MLX Swift LM's text handler loses. The cases run on a synthetic byte-level
/// vocabulary always, and on a real one when `MEMORA_GRAMMAR_TOKENIZER` names a byte-level
/// `tokenizer.json` (the Qwen writer's); ids are looked up by their token's bytes, never hard-coded.
final class TextAssemblyTests: XCTestCase {
    func testSyntheticVocabularyKeepsEveryCharacter() throws {
        let tokenizer = TestTokenizer.synthetic()
        for testCase in try cases(tokenizer) { check(testCase, tokenizer) }
    }

    func testRealTokenizerKeepsEveryCharacter() throws {
        guard let path = ProcessInfo.processInfo.environment["MEMORA_GRAMMAR_TOKENIZER"] else {
            throw XCTSkip("Set MEMORA_GRAMMAR_TOKENIZER to a byte-level tokenizer.json.")
        }
        let tokenizer = try TestTokenizer.real(tokenizerJSON: try Data(contentsOf: URL(fileURLWithPath: path)))
        // The tokens that end in `<` after other text, the ones the upstream processor cut.
        XCTAssertNotNil(tokenizer.single(" \"<"))
        XCTAssertNotNil(tokenizer.single(" <"))
        for testCase in try cases(tokenizer) { check(testCase, tokenizer) }
    }

    func testAPieceHeldBackWhileACharacterIsIncomplete() throws {
        let tokenizer = TestTokenizer.synthetic()
        var assembly = TextAssembly(decode: tokenizer.decode)
        let ids = Array("a中".utf8).map { tokenizer.byte($0) }
        XCTAssertEqual(assembly.append(token: ids[0]), "a")
        XCTAssertNil(assembly.append(token: ids[1]))
        XCTAssertNil(assembly.append(token: ids[2]))
        XCTAssertEqual(assembly.append(token: ids[3]), "中")
        XCTAssertEqual(assembly.finish(), "")
        XCTAssertEqual(assembly.output, "a中")
    }

    func testEachStepDecodesOneSegmentNotTheWholeAnswer() throws {
        let tokenizer = TestTokenizer.synthetic()
        let longest = Longest()
        var assembly = TextAssembly(decode: { ids in
            longest.count = max(longest.count, ids.count)
            return tokenizer.decode(ids)
        })
        let ids = tokenizer.greedy(String(repeating: "word word\n", count: 20))
        for id in ids { _ = assembly.append(token: id) }
        _ = assembly.finish()
        XCTAssertEqual(scalars(assembly.output), scalars(String(repeating: "word word\n", count: 20)))
        XCTAssertLessThan(longest.count, ids.count / 10, "a segment restarts after each newline")
    }

    func testTheStopTokenWritesNoText() throws {
        let tokenizer = TestTokenizer.synthetic()
        let stop = try XCTUnwrap(tokenizer.added("<|im_end|>"))
        var answer = AnswerText(decode: tokenizer.decode, stopTokens: [stop])
        var deltas: [String] = []
        for id in tokenizer.greedy("abc") + [stop] + tokenizer.greedy("def") {
            deltas.append(answer.accept(token: id))
        }
        deltas.append(answer.finish())
        XCTAssertTrue(answer.isComplete)
        XCTAssertEqual(answer.output, "abc")
        XCTAssertEqual(deltas.joined(), answer.output)
    }

    func testAStopStringCutsAtItsEarliestMatch() throws {
        let tokenizer = TestTokenizer.synthetic()
        let stops: Set<String> = ["<|im_end|>", "STOP"]
        var answer = AnswerText(decode: tokenizer.decode, stopStrings: stops)
        var deltas: [String] = []
        var acceptedAfterStop = 0
        for id in tokenizer.greedy("x <|im") + tokenizer.greedy("_end|> ySTOP tail") {
            if answer.isComplete { acceptedAfterStop += 1 }
            deltas.append(answer.accept(token: id))
        }
        XCTAssertTrue(answer.isComplete, "the stop string ends the answer before finish")
        deltas.append(answer.finish())
        XCTAssertEqual(answer.output, "x ")
        XCTAssertEqual(deltas.joined(), answer.output)
        XCTAssertGreaterThan(acceptedAfterStop, 0)
        XCTAssertFalse(deltas.contains { $0.contains("<") }, "a possible stop string is held back")
    }

    func testATailThatOnlyBeginsAStopStringIsReleased() throws {
        let tokenizer = TestTokenizer.synthetic()
        var answer = AnswerText(decode: tokenizer.decode, stopStrings: ["<|im_end|>"])
        var deltas = tokenizer.greedy("a <|im x <|i").map { answer.accept(token: $0) }
        XCTAssertFalse(answer.isComplete)
        XCTAssertEqual(deltas.joined(), "a <|im x ", "the tail `<|i` waits")
        deltas.append(answer.finish())
        XCTAssertEqual(answer.output, "a <|im x <|i")
        XCTAssertEqual(deltas.joined(), answer.output)
    }

    func testStopStringsCompareScalarsNotCanonicalEquivalence() throws {
        var cutter = StopStringCutter(stopStrings: ["\u{E9}"])
        XCTAssertEqual(cutter.process("cafe\u{301} ok"), "cafe\u{301} ok")
        XCTAssertFalse(cutter.stopped)
        XCTAssertEqual(cutter.process(" caf\u{E9}!"), " caf")
        XCTAssertTrue(cutter.stopped)
        XCTAssertEqual(cutter.finish(), "")
    }

    func testNoStopStringsPassTheTextUnchanged() throws {
        var cutter = StopStringCutter()
        XCTAssertEqual(cutter.process("<|im_end|> <"), "<|im_end|> <")
        XCTAssertEqual(cutter.finish(), "")
        XCTAssertFalse(cutter.stopped)
    }

    // MARK: Cases

    private struct Case {
        let name: String
        let ids: [Int]
        /// The text the tokens spell, when it is not just `decode(ids)` (an incomplete character).
        let expected: String
    }

    private func cases(_ tokenizer: TestTokenizer) throws -> [Case] {
        func tokens(_ pieces: [String]) -> [Int] {
            pieces.flatMap { tokenizer.single($0).map { [$0] } ?? tokenizer.greedy($0) }
        }
        let quoteBeforeLess = try XCTUnwrap(tokenizer.single(" \"<"))
        let spaceBeforeLess = try XCTUnwrap(tokenizer.single(" <"))
        let toolCall = try XCTUnwrap(tokenizer.added("<tool_call>"))
        let toolCallEnd = try XCTUnwrap(tokenizer.added("</tool_call>"))
        let thinkEnd = try XCTUnwrap(tokenizer.added("</think>"))
        /// The token that writes exactly these bytes, else one token per byte.
        func bytes(_ values: [UInt8]) -> [Int] {
            tokenizer.token(bytes: values).map { [$0] } ?? values.map { tokenizer.byte($0) }
        }
        let decomposed = "Ac\u{327}a\u{303}o e\u{301} o\u{301}tima: presse\u{301}o"
        let multiByte = "中文 😀 ✓ ñ 🇧🇷"
        let json = "{\"aliases\": [\"< >\"], \"d\": \"PAS < 60 mmHg\", \"x\": \"(<a>)\", \"z\": \"<tool_call> literal\"}"
        return [
            Case(
                name: "the quote of a token `\"<` after `\":`",
                ids: tokens(["\":"]) + [quoteBeforeLess] + tokens([" >\""]), expected: "\": \"< >\""),
            Case(name: "the space of a token ` <`", ids: [spaceBeforeLess] + tokens([" 60"]), expected: " < 60"),
            Case(name: "a `<` that ends the answer", ids: tokens(["x"]) + [spaceBeforeLess], expected: "x <"),
            Case(
                name: "a tool call in added tokens",
                ids: [toolCall] + tokenizer.greedy("\n{\"name\": \"f\"}\n") + [toolCallEnd],
                expected: "<tool_call>\n{\"name\": \"f\"}\n</tool_call>"),
            Case(
                name: "a tool call in plain bytes", ids: tokenizer.greedy("say <tool_call>x</tool_call> now"),
                expected: "say <tool_call>x</tool_call> now"),
            Case(
                name: "a `</think>` token inside a string",
                ids: tokenizer.greedy("{\"a\":\"") + [thinkEnd] + tokenizer.greedy("\"}"),
                expected: "{\"a\":\"</think>\"}"),
            Case(
                name: "a `</think>` in plain bytes inside a string", ids: tokenizer.greedy("{\"y\":\"</think>\"}"),
                expected: "{\"y\":\"</think>\"}"),
            Case(name: "JSON with spaced `<`", ids: tokenizer.greedy(json), expected: json),
            Case(
                name: "composed accents", ids: tokenizer.greedy("Ação é ótima: pressão < 60 mmHg"),
                expected: "Ação é ótima: pressão < 60 mmHg"),
            Case(name: "decomposed accents", ids: tokenizer.greedy(decomposed), expected: decomposed),
            Case(
                name: "a combining mark in a token of its own",
                ids: tokenizer.greedy("cafe") + tokenizer.greedy("\u{301}") + tokenizer.greedy(" e") + tokenizer.greedy("\u{301}"),
                expected: "cafe\u{301} e\u{301}"),
            Case(name: "multi-byte text", ids: tokenizer.greedy(multiByte), expected: multiByte),
            Case(
                name: "multi-byte text, one byte per token", ids: Array(multiByte.utf8).map { tokenizer.byte($0) },
                expected: multiByte),
            Case(
                name: "an incomplete character at the end", ids: [tokenizer.byte(0xE4), tokenizer.byte(0xB8)],
                expected: "\u{FFFD}"),
            Case(
                name: "an invalid byte before text", ids: [tokenizer.byte(0xE4)] + tokenizer.greedy("a"),
                expected: "\u{FFFD}a"),
            Case(
                name: "newlines", ids: tokenizer.greedy("first line\nsecond line\n\nthird\n"),
                expected: "first line\nsecond line\n\nthird\n"),
            // CR and LF form one Character: counted in Characters, the LF added nothing.
            Case(
                name: "CR LF across tokens", ids: tokenizer.greedy("a\r") + [tokenizer.byte(0x0A)] + tokenizer.greedy("b"),
                expected: "a\r\nb"),
            Case(
                name: "a CR LF token ends a segment",
                ids: tokenizer.greedy("x") + tokens(["\r\n"]) + tokenizer.greedy("y\r") + [tokenizer.byte(0x0A)],
                expected: "x\r\ny\r\n"),
            // The token kept by the restart decodes alone as U+FFFD then LF, not as what it added in
            // context ("中" then LF): the next delta must start right after it.
            Case(
                name: "a restart on a token that completes a character",
                ids: bytes([0xE4, 0xB8]) + bytes([0xAD, 0x0A]) + tokenizer.greedy("x\n"), expected: "中\nx\n"),
            Case(
                name: "a stop-like text is plain text here", ids: tokenizer.greedy("a<|im_end|>b"),
                expected: "a<|im_end|>b"),
        ]
    }

    /// Feeds the ids one by one: the output is `decode(ids)` and the expected text, scalar for scalar;
    /// the deltas concatenate to it; no delta but the last ends in U+FFFD.
    private func check(_ testCase: Case, _ tokenizer: TestTokenizer, line: UInt = #line) {
        var assembly = TextAssembly(decode: tokenizer.decode)
        var deltas: [String] = []
        for id in testCase.ids {
            guard let delta = assembly.append(token: id) else { continue }
            XCTAssertNotEqual(delta.unicodeScalars.last, "\u{FFFD}", "\(testCase.name): held back", line: line)
            deltas.append(delta)
        }
        deltas.append(assembly.finish())
        XCTAssertEqual(scalars(assembly.output), scalars(tokenizer.decode(testCase.ids)), testCase.name, line: line)
        XCTAssertEqual(scalars(assembly.output), scalars(testCase.expected), testCase.name, line: line)
        XCTAssertEqual(scalars(deltas.joined()), scalars(assembly.output), "\(testCase.name): deltas", line: line)
    }
}

private final class Longest {
    var count = 0
}

private func scalars(_ text: String) -> [UInt32] {
    text.unicodeScalars.map(\.value)
}

/// A byte-level tokenizer for the assembly: each token writes bytes, an added token its text whole,
/// and `decode` reads them as a byte-level BPE decoder does (consecutive token bytes read as UTF-8
/// together, an added token's text kept as it is).
private struct TestTokenizer {
    let bytesById: [Int: [UInt8]]
    let addedById: [Int: String]
    let idByBytes: [[UInt8]: Int]
    let idByAdded: [String: Int]
    let maxTokenBytes: Int

    init(tokens: [Int: [UInt8]], added: [Int: String]) {
        bytesById = tokens
        addedById = added
        var byBytes: [[UInt8]: Int] = [:]
        for (id, bytes) in tokens.sorted(by: { $0.key < $1.key }) where byBytes[bytes] == nil { byBytes[bytes] = id }
        idByBytes = byBytes
        idByAdded = Dictionary(added.map { ($0.value, $0.key) }, uniquingKeysWith: { Swift.min($0, $1) })
        maxTokenBytes = tokens.values.map(\.count).max() ?? 1
    }

    /// Every byte, then pieces that end in `<` after other text, partial and combining characters,
    /// newline tokens, and added tokens past them.
    static func synthetic() -> TestTokenizer {
        let texts = [
            "\":", " \"<", "\"<", " <", " >", ">\"", " 6", "0", "{\"", "\"}", "\":\"", "cafe", "\u{301}", "e\u{301}",
            "é", "ção", "Ação", " ótima", "中", "文", "😀", "\n", "\n\n", "line", " line", "word", " word", "<tool",
            "_call", ">", "</", "think", "<|", "im", "_end", "|>", "STOP", " y", "PAS", "\r\n",
        ]
        var tokens: [Int: [UInt8]] = [:]
        for byte in 0..<256 { tokens[byte] = [UInt8(byte)] }
        for (offset, text) in texts.enumerated() { tokens[256 + offset] = Array(text.utf8) }
        tokens[256 + texts.count] = [0xE4, 0xB8]
        tokens[257 + texts.count] = [0xAD]
        // Ends a segment (a trailing LF) and completes the character [E4 B8] began.
        tokens[258 + texts.count] = [0xAD, 0x0A]
        let added = ["<tool_call>", "</tool_call>", "<think>", "</think>", "<|im_end|>"]
        let first = 1_000
        return TestTokenizer(
            tokens: tokens,
            added: Dictionary(uniqueKeysWithValues: added.enumerated().map { (first + $0.offset, $0.element) }))
    }

    /// A Hugging Face byte-level `tokenizer.json`: the vocabulary's bytes and the added tokens' text.
    static func real(tokenizerJSON data: Data) throws -> TestTokenizer {
        let vocabulary = try TokenVocabulary.byteLevel(tokenizerJSON: data)
        var tokens: [Int: [UInt8]] = [:]
        for id in 0..<vocabulary.size {
            if let bytes = vocabulary.bytes(of: id) { tokens[id] = Array(bytes) }
        }
        var added: [Int: String] = [:]
        let root = try JSONSerialization.jsonObject(with: data) as? NSDictionary
        for case let token as NSDictionary in root?["added_tokens"] as? NSArray ?? [] {
            guard let id = (token["id"] as? NSNumber)?.intValue, let content = token["content"] as? String else {
                continue
            }
            added[id] = content
        }
        return TestTokenizer(tokens: tokens, added: added)
    }

    func decode(_ ids: [Int]) -> String {
        var text = ""
        var pending: [UInt8] = []
        for id in ids {
            if let content = addedById[id] {
                text += String(decoding: pending, as: UTF8.self)
                pending.removeAll()
                text += content
            } else if let bytes = bytesById[id] {
                pending.append(contentsOf: bytes)
            }
        }
        return text + String(decoding: pending, as: UTF8.self)
    }

    /// The token that writes exactly this text, if there is one.
    func single(_ text: String) -> Int? {
        idByBytes[Array(text.utf8)]
    }

    /// The token that writes exactly these bytes (a piece of a character included), if there is one.
    func token(bytes: [UInt8]) -> Int? {
        idByBytes[bytes]
    }

    func added(_ text: String) -> Int? {
        idByAdded[text]
    }

    func byte(_ value: UInt8) -> Int {
        idByBytes[[value]]!
    }

    /// Tokens that write the text: at each offset the longest token that continues it (every byte has
    /// a token in a byte-level vocabulary).
    func greedy(_ text: String) -> [Int] {
        let bytes = Array(text.utf8)
        var ids: [Int] = []
        var offset = 0
        while offset < bytes.count {
            var length = min(maxTokenBytes, bytes.count - offset)
            while length > 1, idByBytes[Array(bytes[offset..<offset + length])] == nil { length -= 1 }
            ids.append(idByBytes[Array(bytes[offset..<offset + length])]!)
            offset += length
        }
        return ids
    }
}
