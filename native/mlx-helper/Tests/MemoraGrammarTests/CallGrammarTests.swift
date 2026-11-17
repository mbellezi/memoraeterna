import Foundation
import XCTest

import MemoraGrammar

/// The grammars of one call (F4 D24, after T99's replay): the confirmation and typing contracts
/// narrowed to a call's own rows or pairs (`relationMatchCallSchema`, `relationTypingCallSchema`),
/// from the fixture the desktop's catalog test keeps equal to the emitter. Each row is written once,
/// in the order asked, under its own key, with one of its own candidates or null.
final class CallGrammarTests: XCTestCase {
    private func cases() throws -> [(name: String, schema: JSONValue, valid: [JSONValue], invalid: [JSONValue])] {
        try callSchemas().sorted { $0.key < $1.key }.map { name, entry in
            guard let schema = entry["schema"], case .array(let valid) = entry["valid"] ?? .null,
                case .array(let invalid) = entry["invalid"] ?? .null
            else { throw GrammarError.unsupported("fixture entry \(name)") }
            return (name, schema, valid, invalid)
        }
    }

    private func encoded(_ value: JSONValue, pretty: Bool) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = pretty ? [.prettyPrinted, .withoutEscapingSlashes] : [.withoutEscapingSlashes]
        return String(decoding: try encoder.encode(value), as: UTF8.self)
    }

    private func schema(_ name: String) throws -> String {
        guard let entry = try cases().first(where: { $0.name == name }) else {
            throw GrammarError.unsupported("no fixture \(name)")
        }
        return text(entry.schema)
    }

    func testEveryCallSchemaCompiles() throws {
        let all = try cases()
        XCTAssertEqual(all.map(\.name), [
            "atomic_notes_call", "entity_identity_call", "relation_identity_call_largest",
            "relation_typing_call", "topic_areas_call", "topic_areas_call_pinned", "topic_naming_call",
        ])
        for entry in all {
            let grammar = try Grammar.compile(entry.schema)
            XCTAssertGreaterThan(grammar.minimumDocumentBytes, 2, entry.name)
        }
    }

    func testValidAnswersAreWritableCompactIndentedAndTokenByToken() throws {
        let tokens = try SyntheticVocabulary()
        for entry in try cases() {
            let schema = text(entry.schema)
            for answer in entry.valid {
                for pretty in [false, true] {
                    let document = try encoded(answer, pretty: pretty)
                    XCTAssertTrue(try accepts(schema, document), "\(entry.name): \(document)")
                }
                let compact = try encoded(answer, pretty: false)
                guard case .complete = try tokens.write(compact, schema: schema) else {
                    return XCTFail("\(entry.name): \(compact)")
                }
            }
        }
    }

    func testAnswersOfTheWrongShapeAreNot() throws {
        for entry in try cases() {
            for answer in entry.invalid {
                let document = try encoded(answer, pretty: false)
                XCTAssertFalse(try accepts(text(entry.schema), document), "\(entry.name): \(document)")
            }
        }
    }

    /// Cached and shortcut masks against the plain definition, along every valid answer.
    func testMasksMatchTheDefinitionAlongEveryAnswer() throws {
        let tokens = try SyntheticVocabulary()
        for entry in try cases() {
            let schema = text(entry.schema)
            let grammar = try Grammar.compile(entry.schema)
            for answer in entry.valid {
                let document = Array(try encoded(answer, pretty: true).utf8)
                let masker = try tokens.masker(schema)
                var state = GrammarCursor(grammar: grammar)
                var offset = 0
                while offset < document.count {
                    let mask = masker.nextMask()
                    for id in 0..<tokens.stopToken {
                        var probe = state
                        let allowed = probe.step(bytes: tokens.vocabulary.bytes(of: id)!)
                        if mask.allows(id) != allowed {
                            return XCTFail("\(entry.name) at \(offset): token \(id) \(allowed)")
                        }
                    }
                    let next = tokens.byBytes.first { candidate in
                        mask.allows(candidate.id) && offset + candidate.bytes.count <= document.count
                            && Array(document[offset..<offset + candidate.bytes.count]) == candidate.bytes
                    }!
                    masker.accept(next.id)
                    XCTAssertTrue(state.step(bytes: next.bytes))
                    state.commit()
                    offset += next.bytes.count
                }
            }
        }
    }

    /// The row's key is the only one that can come next, and its candidate is one of its own or null.
    func testEachRowTakesItsOwnKeyAndCandidatesOnly() throws {
        let schema = try schema("entity_identity_call")
        let tokens = try SyntheticVocabulary()
        XCTAssertEqual(
            try tokens.write(#"{"matches":[["r1","c2"],["r2",null],["r3","r1"],["r4",null]]}"#, schema: schema),
            .complete(tokens: 29))
        // r1's candidates are c1 and c2: c3 is r2's.
        XCTAssertEqual(try tokens.write(#"{"matches":[["r1","c3"#, schema: schema), .refused(at: 20))
        // After r1 the next row is r2, and none may be skipped or closed early.
        XCTAssertEqual(try tokens.write(#"{"matches":[["r1",null],["r3""#, schema: schema), .refused(at: 27))
        XCTAssertEqual(try tokens.write(#"{"matches":[["r1",null]]"#, schema: schema), .refused(at: 23))
        // A row with no candidate answers null.
        XCTAssertEqual(
            try tokens.write(#"{"matches":[["r1",null],["r2",null],["r3",null],["r4","c1""#, schema: schema),
            .refused(at: 54))
        // An earlier row's key is a candidate where the row lists it.
        XCTAssertTrue(try accepts(schema, #"{"matches":[["r1",null],["r2",null],["r3","r1"],["r4",null]]}"#))
        XCTAssertFalse(try accepts(schema, #"{"matches":[["r1",null],["r2","r1"],["r3",null],["r4",null]]}"#))
    }

    /// The typing call: each asked pair once, in order, under its own id.
    func testTypingTakesTheAskedPairsInOrder() throws {
        let schema = try schema("relation_typing_call")
        XCTAssertTrue(try accepts(
            schema,
            #"{"pairs":[{"p":"p3","t":"none","d":"none"},{"p":"p7","t":"none","d":"none"},{"p":"p12","t":"none","d":"none"}]}"#))
        XCTAssertFalse(try accepts(
            schema,
            #"{"pairs":[{"p":"p3","t":"none","d":"none"},{"p":"p12","t":"none","d":"none"}]}"#))
        XCTAssertFalse(try accepts(schema, #"{"pairs":[{"p":"p7","t":"none","d":"none"}"#))
    }

    /// The Areas call (SOAK24B repairs R1, R1b): with no pinned Area an item is a new Area only; with
    /// pinned Areas the list is a tuple, each pinned Area with room once, first, in alias order, with
    /// at most its room in members, then the new Areas. Members and Area aliases are the call's own.
    func testAreasTakeOnlyTheCallsOwnAliases() throws {
        let free = try schema("topic_areas_call")
        let tokens = try SyntheticVocabulary()
        XCTAssertNoThrow(try Grammar.compile(try cases().first { $0.name == "topic_areas_call_pinned" }!.schema))
        // The soak's answers began with an alias entry: refused at the key.
        guard case .refused = try tokens.write(#"{"areas":[{"alias""#, schema: free) else {
            return XCTFail("an alias entry with no pinned Area was written")
        }
        let newArea = #"{"areas":[{"new":{"title":"A","description":"B"},"members":["#
        XCTAssertEqual(try tokens.write(newArea + #""T39""#, schema: free), .incomplete)
        guard case .refused = try tokens.write(newArea + #""T40""#, schema: free) else {
            return XCTFail("a member that is no topic of the call was written")
        }
        // A1 (room 1) first, then A2 (room 13), then new Areas only.
        let pinned = try schema("topic_areas_call_pinned")
        let first = #"{"areas":[{"alias":"A1","members":["T1"]},"#
        XCTAssertEqual(try tokens.write(first + #"{"alias":"A2""#, schema: pinned), .incomplete)
        let both = first + #"{"alias":"A2","members":[]},"#
        XCTAssertEqual(try tokens.write(both + #"{"new""#, schema: pinned), .incomplete)
        for (written, why) in [
            (#"{"areas":[{"alias":"A2""#, "A2 before A1"),
            (#"{"areas":[{"alias":"A3""#, "a pinned Area the call does not have"),
            (#"{"areas":[{"new""#, "a new Area before the pinned entries"),
            (#"{"areas":[{"alias":"A1","members":["T1","#, "more topics than A1's room"),
            (first + #"{"alias":"A1""#, "A1 twice"),
            (both + #"{"alias""#, "a pinned entry after the pinned ones"),
        ] {
            guard case .refused = try tokens.write(written, schema: pinned) else {
                return XCTFail("\(why) was written")
            }
        }
    }

    /// The naming call (SOAK24B repair R5, N2-shape): each asked alias once, in order, and the one
    /// language code the validator accepts; title and description stop at the storage limits only.
    func testNamingTakesTheAskedAliasesInOrderAndTheContentLanguage() throws {
        let schema = try schema("topic_naming_call")
        let tokens = try SyntheticVocabulary()
        XCTAssertEqual(try tokens.write(#"{"topics":[{"alias":"T1""#, schema: schema), .incomplete)
        guard case .refused = try tokens.write(#"{"topics":[{"alias":"T2""#, schema: schema) else {
            return XCTFail("an alias out of order was written")
        }
        let first = #"{"topics":[{"alias":"T1","title":"A","description":"B","language":""#
        XCTAssertEqual(try tokens.write(first + #"pt-BR""#, schema: schema), .incomplete)
        guard case .refused = try tokens.write(first + #"en""#, schema: schema) else {
            return XCTFail("a language the validator rejects was written")
        }
        let item = { (alias: String) in
            #"{"alias":"\#(alias)","title":"A","description":"B","language":"pt-BR"}"#
        }
        XCTAssertTrue(try accepts(schema, #"{"topics":[\#(item("T1")),\#(item("T2")),\#(item("T3"))]}"#))
        XCTAssertFalse(try accepts(schema, #"{"topics":[\#(item("T1")),\#(item("T2"))]}"#))
        // A title is cut at the storage guard (120), never at the prompt's 80.
        let long = String(repeating: "a", count: 120)
        XCTAssertTrue(try accepts(
            schema,
            #"{"topics":[{"alias":"T1","title":"\#(long)","description":"B","language":"pt-BR"},\#(item("T2")),\#(item("T3"))]}"#))
        XCTAssertFalse(try accepts(
            schema,
            #"{"topics":[{"alias":"T1","title":"\#(long)a","description":"B","language":"pt-BR"},\#(item("T2")),\#(item("T3"))]}"#))
    }

    /// The note call (SOAK24B repair R7): a note cites chunks of its own batch only; an id-shaped
    /// string that is not one of them is refused (a note with no chunk is in the fixture's invalid answers).
    func testNotesCiteOnlyTheBatchsChunks() throws {
        let schema = try schema("atomic_notes_call")
        let tokens = try SyntheticVocabulary()
        let head = #"{"notes":[{"title":"A","bodyMarkdown":"B","ideaStatement":"C","evidenceChunkIds":["#
        XCTAssertEqual(try tokens.write(head + #""3f2a9c1e-0000-4000-8000-000000000003""#, schema: schema), .incomplete)
        guard case .refused = try tokens.write(head + #""3f2a9c1e-0000-4000-8000-000000000009""#, schema: schema) else {
            return XCTFail("a chunk id that is not the batch's was written")
        }
    }

    /// The largest call (the row cap, each row with the settings' largest candidate list) compiles
    /// with no blow-up. A guard only: `RealTokenizerTests` measures the cost against the replay's bar.
    func testTheLargestCallCompilesWithoutBlowUp() throws {
        let entry = try cases().first { $0.name == "relation_identity_call_largest" }!
        let started = Date()
        for _ in 0..<10 { _ = try Grammar.compile(entry.schema) }
        let seconds = Date().timeIntervalSince(started) / 10
        print(String(format: "largest call grammar: compile %.2f ms", seconds * 1_000))
        XCTAssertLessThan(seconds, 1)
    }
}
