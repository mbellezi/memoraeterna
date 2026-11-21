import Foundation

/// The answer text of one generation, assembled from its sampled token ids alone (F5 R6).
///
/// MLX Swift LM's text path (`generateTask`) runs every decoded piece through its tool-call
/// processor, which drops the text before a `<` that ends a piece (a space, or the quote of `"<`),
/// and its streaming detokenizer counts grapheme clusters, so a combining mark that joins the
/// previous character is never handed out. This keeps that detokenizer's segmentation (a segment
/// restarts after a piece that ends in a newline, keeping the piece's last token, so a step decodes
/// one segment, not the whole answer) but counts each delta in Unicode scalars past what the segment
/// already gave, and holds a piece back while it ends in U+FFFD (a character whose bytes are not all
/// sampled yet). For a byte-level BPE tokenizer the deltas concatenate to `decode(all ids)` exactly.
public struct TextAssembly {
    private let decode: ([Int]) -> String
    private var segmentTokens: [Int] = []
    /// Unicode scalars of the current segment's text already handed out.
    private var segmentScalars = 0
    /// Every delta handed out so far, in order.
    public private(set) var output = ""

    public init(decode: @escaping ([Int]) -> String) {
        self.decode = decode
    }

    /// The text this token adds, or nil when there is none to hand out yet (nothing new, or a piece
    /// held back because it ends in U+FFFD).
    public mutating func append(token: Int) -> String? {
        segmentTokens.append(token)
        return next(final: false)
    }

    /// The text still held back once no token follows ("" when none): a trailing U+FFFD stays one, as
    /// it does in `decode`.
    public mutating func finish() -> String {
        next(final: true) ?? ""
    }

    private mutating func next(final: Bool) -> String? {
        guard !segmentTokens.isEmpty else { return nil }
        let scalars = decode(segmentTokens).unicodeScalars
        let count = scalars.count
        // Only text past what this segment handed out is new. A decoder whose text is not
        // prefix-stable (no byte-level one) could shrink; what was handed out stays.
        guard count > segmentScalars else { return nil }
        let piece = scalars[scalars.index(scalars.startIndex, offsetBy: segmentScalars)...]
        let last = piece[piece.index(before: piece.endIndex)]
        if !final && last == "\u{FFFD}" { return nil }
        let text = String(String.UnicodeScalarView(piece))
        output += text
        if !final && last == "\n" {
            startSegment()
        } else {
            segmentScalars = count
        }
        return text
    }

    /// A new segment holding the last token, as `NaiveStreamingDetokenizer.startNewSegment` keeps it.
    private mutating func startSegment() {
        segmentTokens = [segmentTokens[segmentTokens.count - 1]]
        segmentScalars = decode(segmentTokens).unicodeScalars.count
    }
}

/// Cuts a streamed text at the earliest occurrence of any stop string, compared in Unicode scalars
/// (no canonical equivalence), holding back a tail that could still begin one. No stop strings: the
/// text passes unchanged.
public struct StopStringCutter {
    private let stops: [[Unicode.Scalar]]
    private var pending: [Unicode.Scalar] = []
    /// A stop string was found; everything from it on is dropped.
    public private(set) var stopped = false

    public init(stopStrings: Set<String> = []) {
        stops = stopStrings.filter { !$0.isEmpty }.map { Array($0.unicodeScalars) }
            .sorted { $0.count != $1.count ? $0.count > $1.count : $0.lexicographicallyPrecedes($1) }
    }

    /// The part of the text so far that may be handed out now.
    public mutating func process(_ text: String) -> String {
        if stopped { return "" }
        if stops.isEmpty { return text }
        pending.append(contentsOf: text.unicodeScalars)
        if let cut = earliestStop() {
            let kept = Self.string(pending[..<cut])
            pending.removeAll()
            stopped = true
            return kept
        }
        let ready = pending.count - heldTail()
        let text = Self.string(pending[..<ready])
        pending.removeFirst(ready)
        return text
    }

    /// The tail held back once the text has ended with no stop string ("" after a stop).
    public mutating func finish() -> String {
        if stopped { return "" }
        let rest = Self.string(pending[...])
        pending.removeAll()
        return rest
    }

    private func earliestStop() -> Int? {
        for start in pending.indices {
            for stop in stops where start + stop.count <= pending.count {
                if pending[start..<start + stop.count].elementsEqual(stop) { return start }
            }
        }
        return nil
    }

    /// The longest tail of the pending text that is a proper prefix of a stop string.
    private func heldTail() -> Int {
        var longest = 0
        for stop in stops {
            var length = min(pending.count, stop.count - 1)
            while length > longest {
                if pending[(pending.count - length)...].elementsEqual(stop[..<length]) {
                    longest = length
                    break
                }
                length -= 1
            }
        }
        return longest
    }

    private static func string(_ scalars: ArraySlice<Unicode.Scalar>) -> String {
        String(String.UnicodeScalarView(scalars))
    }
}

/// The answer of one generation from its sampled token ids (F5 R6): `TextAssembly`'s text cut at the
/// model's stop strings, ended by a stop token (which writes no text) or a stop string. Each `accept`
/// and `finish` returns the delta it adds; the deltas concatenate to `output`.
public struct AnswerText {
    private var assembly: TextAssembly
    private var cutter: StopStringCutter
    private let stopTokens: Set<Int>
    /// The deltas handed out so far, concatenated.
    public private(set) var output = ""
    /// A stop token, a stop string or `finish` ended the answer; later tokens add nothing.
    public private(set) var isComplete = false

    public init(decode: @escaping ([Int]) -> String, stopTokens: Set<Int> = [], stopStrings: Set<String> = []) {
        assembly = TextAssembly(decode: decode)
        cutter = StopStringCutter(stopStrings: stopStrings)
        self.stopTokens = stopTokens
    }

    public mutating func accept(token: Int) -> String {
        if isComplete { return "" }
        if stopTokens.contains(token) { return finish() }
        guard let delta = assembly.append(token: token) else { return "" }
        let text = cutter.process(delta)
        output += text
        if cutter.stopped { isComplete = true }
        return text
    }

    /// Ends the answer: the text still held back.
    public mutating func finish() -> String {
        if isComplete { return "" }
        isComplete = true
        let text = cutter.process(assembly.finish()) + cutter.finish()
        output += text
        return text
    }
}
