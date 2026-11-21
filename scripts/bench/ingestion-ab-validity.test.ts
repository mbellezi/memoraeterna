import { describe, expect, it } from "vitest";

import { armFactsFixture, summaryFixture } from "./ingestion-ab-fixtures.ts";
import {
  ArmInputError,
  classifyArm,
  classifyIncidents,
  cleanDeadlineFailures,
  describeVoid,
  incidentOfError,
  liveCallsByOperation,
  parseGoldenSummary,
  type ArmFacts
} from "./ingestion-ab-validity.ts";

const failedCall = (id: string, error: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  status: "failed",
  error,
  ...extra
});

const kinds = (facts: ArmFacts) => classifyArm(facts).reasons.map((reason) => reason.kind);

describe("a clean arm", () => {
  it("is valid: A1 recording live, and a stripped arm served its note layer", () => {
    const a1 = classifyArm(armFactsFixture("A1"));
    expect(a1).toMatchObject({ valid: true, reasons: [], replayable: true, incidents: [] });
    const b1 = classifyArm(armFactsFixture("B1"));
    expect(b1.valid).toBe(true);
    // The live calls: graph and summary only; the note layer was served.
    expect(Object.keys(b1.live.calls)).toEqual(["graph_source_chunks", "summary"]);
  });

  it("lets A1 call the note layer live: it is the control that records it", () => {
    const a1 = classifyArm(armFactsFixture("A1"));
    expect(a1.live.calls.atomic_note_generation).toBe(28);
    expect(a1.live.calls.note_embedding).toBe(28);
    expect(a1.valid).toBe(true);
  });
});

describe("provider incidents void an arm", () => {
  const withRows = (
    arm: "A1" | "A2" | "B1",
    rows: Array<Record<string, unknown>>,
    extra: Record<string, unknown> = {}
  ) => armFactsFixture(arm, { extraCalls: rows as never, ...extra });

  it("reads a stall, a 429, a 5xx and an open breaker from the failed rows", () => {
    for (const [error, incident] of [
      ["AI provider stream stalled for 20000 ms.", "stall"],
      ["AI provider sent no data within 60000 ms.", "stall"],
      ["AI provider request failed (429).\nrate limit", "http_429"],
      ["AI provider request failed (503).", "http_5xx"],
      ["errors.ai.providerUnavailable", "breaker_open"]
    ] as const) {
      const verdict = classifyArm(
        withRows("A2", [failedCall("x", error)], { skippedStages: undefined })
      );
      expect(verdict.valid, error).toBe(false);
      expect(verdict.reasons).toContainEqual(
        expect.objectContaining({ kind: "provider_incident", incident, count: 1 })
      );
      expect(describeVoid(verdict.reasons[0]!)).toContain(incident);
    }
  });

  it("reads an open breaker from the app log, and a record retry that gave up", () => {
    const logged = classifyArm(
      armFactsFixture("B1", {
        log: "AI lane remote:abc: circuit breaker closed -> open (5 failures)\nAI lane remote:abc: circuit breaker open -> half_open (timer)\n"
      })
    );
    expect(logged.reasons).toEqual([
      { kind: "provider_incident", incident: "breaker_open", count: 1, source: "log" }
    ]);
    const exhausted = classifyArm(
      armFactsFixture("A1", { recordRetries: { calls: 3, retries: 9, recovered: 2, exhausted: 1 } })
    );
    expect(exhausted.reasons).toContainEqual({
      kind: "provider_incident",
      incident: "retry_exhausted",
      count: 1,
      source: "record_retry"
    });
  });

  it("does not void an arm whose transient failures the record's retry answered", () => {
    const verdict = classifyArm(
      armFactsFixture("A1", { recordRetries: { calls: 4, retries: 6, recovered: 4, exhausted: 0 } })
    );
    expect(verdict.valid).toBe(true);
    expect(verdict.recordRetries).toMatchObject({ recovered: 4, exhausted: 0 });
  });

  it("does not take a half-open breaker moving on, or an unrelated error, for an incident", () => {
    expect(
      classifyIncidents({
        calls: [failedCall("a", "schema validation failed"), failedCall("b", null)],
        log: "AI lane remote:x: circuit breaker open -> half_open (timer)\nAI lane x: circuit breaker half_open -> closed (ok)",
        recordRetries: { exhausted: 0 }
      })
    ).toEqual([]);
    // A succeeded row never counts, whatever its error field says.
    expect(
      classifyIncidents({
        calls: [{ status: "succeeded", error: "AI provider request failed (429)." }],
        log: null
      })
    ).toEqual([]);
    expect(incidentOfError("stream stalled for 1 ms")).toBe("stall");
    expect(incidentOfError(null)).toBeNull();
  });
});

describe("a token_limit stop", () => {
  it("voids the arm and is not a provider incident", () => {
    const verdict = classifyArm(armFactsFixture("B1", { status: "token_limit" }));
    expect(verdict.valid).toBe(false);
    expect(verdict.reasons).toEqual([{ kind: "token_limit" }]);
    expect(verdict.incidents).toEqual([]);
  });

  it("is rerun with the cap doubled, and that cap is the only other one accepted", () => {
    const rerun = armFactsFixture("B1", {}, { attempt: 2, cap: 1_800_000, capDoubled: true });
    expect(classifyArm(rerun).valid).toBe(true);
    expect(() => classifyArm({ ...rerun, cap: 1_700_000 })).toThrow(/not the registered 1800000/);
    expect(() => classifyArm({ ...rerun, attempt: 1 })).toThrow(/only a rerun after a token_limit/);
    const a1 = armFactsFixture("A1", {}, { attempt: 2, cap: 2_400_000, capDoubled: true });
    expect(classifyArm(a1).valid).toBe(true);
  });
});

describe("a cap raised while the arm ran (F6 D54)", () => {
  const raised = (start: number, final: number, cassetteCap = final): ArmFacts => {
    const facts = armFactsFixture("B1");
    return {
      ...facts,
      summary: {
        ...facts.summary,
        cassette: { ...facts.summary.cassette, maxLiveTokens: cassetteCap },
        tokenCap: {
          file: "/root/.cache/f6/ab/r/B1/cap",
          start,
          final,
          capRaises: [
            { at: "2026-11-25T22:00:00.000Z", from: start, to: final, liveTokens: 850_000 }
          ]
        }
      }
    };
  };

  it("is valid: a raise is not a token_limit and the run started under the registered cap", () => {
    const verdict = classifyArm(raised(900_000, 1_400_000));
    expect(verdict.valid).toBe(true);
    expect(verdict.reasons).toEqual([]);
  });

  it("still voids a run that stopped at the raised cap, and refuses a start that is not the registered cap", () => {
    const stopped = raised(900_000, 1_400_000);
    expect(
      classifyArm({ ...stopped, summary: { ...stopped.summary, status: "token_limit" } }).reasons
    ).toEqual([{ kind: "token_limit" }]);
    expect(() => classifyArm(raised(1_000_000, 1_400_000))).toThrow(
      /started under a cap of 1000000, not 900000/
    );
    // A cassette snapshot outside start..final is not the run's own cap.
    for (const reported of [800_000, 1_500_000])
      expect(() => classifyArm(raised(900_000, 1_400_000, reported))).toThrow(
        new RegExp(
          `ends under a cap of 1400000 but its cassette reports ${reported}, outside 900000\\.\\.1400000`
        )
      );
  });

  it("accepts a cassette snapshot taken before the last raise (between the start and the final cap)", () => {
    // The runner refreshes the cassette's facts when it files the cap record; an older snapshot is still the run's own.
    expect(classifyArm(raised(900_000, 1_400_000, 1_200_000)).valid).toBe(true);
    expect(classifyArm(raised(900_000, 1_400_000, 900_000)).valid).toBe(true);
  });

  it("calls a run token_limit when the cassette refused a call at the cap, whatever its status after a raise", () => {
    const facts = raised(900_000, 1_400_000);
    const refused: ArmFacts = {
      ...facts,
      summary: {
        ...facts.summary,
        status: "completed",
        cassette: { ...facts.summary.cassette, tokenLimitRefusals: 2 }
      }
    };
    const verdict = classifyArm(refused);
    expect(verdict.valid).toBe(false);
    expect(verdict.reasons).toEqual([{ kind: "token_limit" }]);
    expect(parseGoldenSummary(refused.summary).cassette.tokenLimitRefusals).toBe(2);
    // No refusal and no token_limit status: the raise kept the run going, it is valid.
    expect(classifyArm(facts).valid).toBe(true);
  });

  it("reads a summary with and without the cap record", () => {
    const parsed = parseGoldenSummary(raised(900_000, 1_400_000).summary);
    expect(parsed.tokenCap?.capRaises).toHaveLength(1);
    expect(parseGoldenSummary(summaryFixture("B1")).tokenCap).toBeUndefined();
  });
});

describe("a clean deadline failure", () => {
  const aborted = (id: string, error: string | null, lane = "remote:codex") => ({
    id,
    status: "failed",
    deadlineOutcome: "aborted",
    lane,
    error
  });

  it("does not void the arm, and is counted for the guard", () => {
    const facts = armFactsFixture("B1", {
      extraCalls: [aborted("d1", "errors.ai.deadlineExceeded")] as never
    });
    const verdict = classifyArm(facts);
    expect(verdict.valid).toBe(true);
    expect(verdict.deadlineFailuresWithoutIncident).toBe(1);
  });

  it("is not counted when a provider incident explains it, and a local abort is no remote failure", () => {
    const stalled = armFactsFixture("B1", {
      extraCalls: [aborted("d1", "AI provider stream stalled for 20000 ms.")] as never
    });
    const verdict = classifyArm(stalled);
    expect(verdict.valid).toBe(false);
    expect(verdict.deadlineFailuresWithoutIncident).toBe(0);
    expect(
      cleanDeadlineFailures(
        armFactsFixture("B1", { extraCalls: [aborted("d2", null, "local")] as never }).export.calls
      )
    ).toEqual([]);
  });
});

describe("the note layer must be A1's", () => {
  it("voids a stripped arm on a live note generation, a note repair or a note-layer embedding (D53 R1)", () => {
    for (const [operation, taskType] of [
      ["atomic_note_generation", "atomic-note-generation"],
      ["atomic_note_repair", "atomic-note-generation"],
      ["note_creation_embedding", "embedding"],
      ["note_embedding", "embedding"],
      ["note_matching_embedding", "embedding"]
    ] as const) {
      const verdict = classifyArm(
        armFactsFixture("A2", {
          extraCalls: [{ id: `live-${operation}`, operation, taskType, replayed: false }] as never
        })
      );
      expect(verdict.reasons, operation).toContainEqual(
        expect.objectContaining({ kind: "live_note_layer_call", operation })
      );
      expect(verdict.valid).toBe(false);
    }
  });

  it("expects the live identity and topic-label embeddings of re-asked extraction: valid, counted per operation (R1)", () => {
    const rows = [
      ["entity_identity_resolution", 12],
      ["relation_type_resolution", 7],
      ["topic_label_embedding", 2]
    ] as const;
    const extraCalls = rows.flatMap(([operation, count]) =>
      Array.from({ length: count }, (_, index) => ({
        id: `${operation}-${index}`,
        operation,
        taskType: "embedding",
        lane: "local",
        replayed: false
      }))
    );
    for (const arm of ["A2", "B1", "L2a"] as const) {
      const verdict = classifyArm(armFactsFixture(arm, { extraCalls: extraCalls as never }));
      expect(verdict.valid, arm).toBe(true);
      expect(verdict.liveOtherEmbeddings).toEqual({
        entity_identity_resolution: 12,
        relation_type_resolution: 7,
        topic_label_embedding: 2
      });
      // They are in the live table too, with their timings.
      expect(verdict.live.calls.entity_identity_resolution).toBe(12);
    }
    // And a served note embedding beside them changes nothing.
    expect(classifyArm(armFactsFixture("A1")).liveOtherEmbeddings).toEqual({});
  });

  it("refuses, rather than voids, note or embedding calls with no monitoring row: whether they were served is unknown", () => {
    const facts = armFactsFixture("B1", {
      extraCalls: [
        { id: "u", operation: null, taskType: "embedding", replayed: null, lane: "local" }
      ] as never
    });
    expect(() => classifyArm(facts)).toThrow(/no monitoring row/);
    // A graph call with no monitoring row is only reported.
    const graph = classifyArm(
      armFactsFixture("B1", {
        extraCalls: [{ id: "g", operation: null, replayed: null }] as never
      })
    );
    expect(graph.valid).toBe(true);
    expect(graph.unrecordedCalls).toBe(1);
    expect(graph.live.calls).not.toHaveProperty("knowledge-graph-generation");
  });

  it("refuses an arm that used the paid Decisions route, by its tokens or by a call row", () => {
    const withTokens = armFactsFixture("A2");
    withTokens.summary.cassette.liveDecisionsTokens = 1_200;
    expect(() => classifyArm(withTokens)).toThrow(/paid Decisions route was used \(1200 tokens/);
    expect(() =>
      classifyArm(
        armFactsFixture("A2", {
          extraCalls: [
            { id: "d", provider: "openai-decisions", lane: "remote:openai-decisions" }
          ] as never
        })
      )
    ).toThrow(/paid Decisions route/);
    const none = armFactsFixture("A2");
    none.summary.cassette.liveDecisionsTokens = 0;
    expect(classifyArm(none).valid).toBe(true);
  });

  it("allows live ranker decides and relation typing, counted and reported", () => {
    const verdict = classifyArm(
      armFactsFixture("B1", {
        extraCalls: [
          {
            id: "r1",
            operation: "relation_decide",
            taskType: "reranking",
            ranker: true,
            lane: "local"
          },
          { id: "r2", operation: "relation_typing", taskType: "structured-output" }
        ] as never
      })
    );
    expect(verdict.valid).toBe(true);
    expect(verdict.live.calls).toMatchObject({ relation_decide: 1, relation_typing: 1 });
  });
});

describe("matching skipped, and no note relations", () => {
  it("voids an arm with a matching stage skipped for waiting_for_decider, from the summary or the export", () => {
    const skip = [
      { title: "root-0/c0", stage: "atomicNoteMatching", skipReason: "waiting_for_decider" }
    ];
    expect(kinds(armFactsFixture("B1", { skippedStages: skip }))).toEqual(["matching_skipped"]);
    // The export alone (a summary without the list) says the same.
    const facts = armFactsFixture("B1", { skippedStages: skip });
    const { skippedStages: _list, ...rest } = facts.summary;
    void _list;
    expect(classifyArm({ ...facts, summary: rest as ArmFacts["summary"] }).reasons).toEqual([
      {
        kind: "matching_skipped",
        stage: "atomicNoteMatching",
        skipReason: "waiting_for_decider",
        count: 1
      }
    ]);
    // A decider never available, named by the reason on a matching stage.
    expect(
      kinds(
        armFactsFixture("A2", {
          skippedStages: [
            { title: "x", stage: "sourceMatching", skipReason: "no_decider_available" }
          ]
        })
      )
    ).toEqual(["matching_skipped"]);
  });

  it("does not take another skip, or the same words on a stage that is not matching, for one", () => {
    expect(
      classifyArm(
        armFactsFixture("B1", {
          skippedStages: [
            { title: "x", stage: "obsidianProjection", skipReason: "not_requested" },
            { title: "y", stage: "summarization", skipReason: "decider unavailable" }
          ]
        })
      ).valid
    ).toBe(true);
  });

  it("voids an arm with 0 note relations where A1 has some, and not A1 itself", () => {
    expect(kinds(armFactsFixture("B1", { noteRelations: 0 }))).toEqual(["no_note_relations"]);
    expect(classifyArm(armFactsFixture("A1", { noteRelations: 0 })).valid).toBe(true);
    expect(
      classifyArm(armFactsFixture("B1", { noteRelations: 0 }, { reference: true })).reasons[0]
    ).toMatchObject({ kind: "no_note_relations", reference: 30 });
  });
});

describe("a windowed arm with a failed coverage repair is not replayable (T183's failed_coverage_repairs)", () => {
  it("names the failed repairs: only successful calls are recorded, so a strict replay would miss", () => {
    const b1 = classifyArm(
      armFactsFixture("B1", { failedCoverageRepairs: 2 }, { reference: true })
    );
    expect(b1.valid).toBe(false);
    expect(b1.reasons).toEqual([
      expect.objectContaining({ kind: "not_replayable", failedCoverageRepairs: 2 })
    ]);
    expect(describeVoid(b1.reasons[0]!)).toMatch(
      /2 window coverage repairs failed \(failed_coverage_repairs\).*strict replay would miss/
    );
    // A coverage repair that succeeded is a repair row, not a void.
    expect(classifyArm(armFactsFixture("B1", {}, { reference: true })).valid).toBe(true);
  });
});

describe("the record ran under the golden record's lanes (review S8)", () => {
  it("refuses a summary that names no record lanes: the build lacks the breaker patch", () => {
    const facts = armFactsFixture("A1");
    expect(facts.summary.lanes).toBe("product+record-breaker");
    expect(() => classifyArm(facts)).not.toThrow();
    delete facts.summary.lanes;
    expect(() => classifyArm(facts)).toThrow(/lanes none stated, not product\+record-breaker/);
    facts.summary.lanes = "product";
    expect(() => classifyArm(facts)).toThrow(/lanes product, not product\+record-breaker/);
  });
});

describe("A1 must be replayable", () => {
  it("is void with a failed AI call that no incident names, and a stripped arm with one is not", () => {
    const row = [
      failedCall("f", "schema validation failed", { taskType: "knowledge-graph-generation" })
    ];
    const a1 = classifyArm(armFactsFixture("A1", { extraCalls: row as never }));
    expect(a1.valid).toBe(false);
    expect(a1.replayable).toBe(false);
    expect(a1.reasons).toEqual([
      {
        kind: "not_replayable",
        failedCalls: { "knowledge-graph-generation": 1 },
        failedRows: [{ task: "knowledge-graph-generation", lane: "remote:codex", calls: 1 }]
      }
    ]);
    expect(describeVoid(a1.reasons[0]!)).toBe(
      "not replayable: failed AI calls 1 knowledge-graph-generation (by task and lane: 1 knowledge-graph-generation on remote:codex)"
    );
    const a2 = classifyArm(armFactsFixture("A2", { extraCalls: row as never }));
    expect(a2.valid).toBe(true);
    expect(a2.failedCalls).toEqual({ "knowledge-graph-generation": 1 });
    // D53 R5: a local ranker problem is told from a remote gap by its lane.
    const ranker = classifyArm(
      armFactsFixture("A1", {
        extraCalls: [
          {
            id: "k1",
            status: "failed",
            taskType: "reranking",
            lane: "local",
            error: "ranker not validated"
          },
          {
            id: "k2",
            status: "failed",
            taskType: "reranking",
            lane: "local",
            error: "ranker not validated"
          }
        ] as never
      })
    );
    expect(ranker.failedRows).toEqual([{ task: "reranking", lane: "local", calls: 2 }]);
    expect(describeVoid(ranker.reasons[0]!)).toContain("2 reranking on local");
  });

  it("names the writer route of an arm: the distinct remote providers and models", () => {
    expect(classifyArm(armFactsFixture("A1")).remoteRoutes).toEqual(["openai-codex/gpt-test"]);
  });
});

describe("a record that is not what it claims is refused, not judged", () => {
  it("refuses a failed or diverged run, a replay, a cap that does not match and a missing reference", () => {
    const base = armFactsFixture("B1");
    expect(() => classifyArm(armFactsFixture("B1", { status: "failed" }))).toThrow(
      /the golden run failed/
    );
    expect(() => classifyArm(armFactsFixture("B1", { status: "diverged" }))).toThrow(
      /cannot diverge/
    );
    expect(() =>
      classifyArm({
        ...base,
        summary: { ...base.summary, cassette: { ...base.summary.cassette, mode: "replay" } }
      })
    ).toThrow(/a replay, not a record/);
    expect(() => classifyArm({ ...base, cap: 1_000_000 })).toThrow(/not the registered 900000/);
    expect(() =>
      classifyArm({
        ...base,
        summary: { ...base.summary, cassette: { ...base.summary.cassette, maxLiveTokens: 500_000 } }
      })
    ).toThrow(/ran under a cap of 500000/);
    expect(() => classifyArm({ ...base, reference: undefined })).toThrow(/A1's record is needed/);
  });

  it("refuses a summary without the digests the guards read", () => {
    const summary = summaryFixture("A1");
    expect(() => parseGoldenSummary(summary)).not.toThrow();
    const { outputs: _outputs, ...without } = summary;
    void _outputs;
    expect(() => parseGoldenSummary(without)).toThrow(ArmInputError);
    expect(() => parseGoldenSummary({ ...summary, format: "other" })).toThrow(/golden run summary/);
  });
});

describe("the arm's live calls and timings", () => {
  it("counts live calls by operation with their timings and the wall of the arm", () => {
    const facts = armFactsFixture("A2");
    const table = liveCallsByOperation(facts.export.calls);
    expect(table.calls.graph_source_chunks).toBe(197);
    expect(table.calls.summary).toBe(56);
    expect(table.timings.summary).toMatchObject({
      n: 56,
      totalMs: 56_000,
      p50Ms: 1000,
      maxMs: 1000
    });
    expect(table.wallMs).toBeGreaterThan(0);
    expect(liveCallsByOperation([]).wallMs).toBeNull();
  });
});
