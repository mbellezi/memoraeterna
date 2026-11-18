import { describe, expect, it } from "vitest";

import type { JobRecord } from "../../../shared/ipc";
import { jobRecordSchema } from "../../../shared/ipc";
import { groupJobs } from "./job-groups";

describe("the job cards of a run", () => {
  it.each(["queued", "running", "succeeded", "failed", "canceled"] as const)(
    "leaves %s automation dispatchers to the canonical task view",
    (status) => {
      const dispatchers = ["maintenance", "organization"].map(
        (type, index) => ({ id: "dispatcher-" + index, type, status }) as JobRecord
      );
      expect(groupJobs(dispatchers)).toEqual([]);
    }
  );
  it.each(["atomicNoteMatching", "sourceMatching"])(
    "keeps %s cards independent after ingestion jobs finish",
    (stage) => {
      const jobs = ["completed", "running", "waiting_for_batch", "failed", "canceled"].map(
        (status, index) =>
          jobRecordSchema.parse({
            id: `00000000-0000-4000-8000-00000000000${index}`,
            type: "ingestion",
            status: "succeeded",
            progress: 1,
            attempts: 1,
            maxAttempts: 3,
            canCancel: false,
            canRetry: true,
            error: null,
            errorHistory: [],
            aiExecution: null,
            createdAt: "2026-07-18T20:12:52.308Z",
            updatedAt: "2026-07-18T20:12:52.560Z",
            ingestionRun: {
              id: `00000000-0000-4000-8000-00000000001${index}`,
              status: "succeeded",
              currentStage: stage,
              effectiveStages: [stage],
              stagesCheckpoint: {
                [stage]: { status, progress: 0.5, metadata: { completed: index, total: 8 } }
              }
            }
          })
      );
      const cards = groupJobs(jobs);
      expect(cards.map((card) => card.status)).toEqual([
        "succeeded",
        "running",
        "queued",
        "failed",
        "canceled"
      ]);
      expect(cards[0]?.progress).toBe(1);
      expect(cards[1]!.progress).toBeLessThan(1);
      expect(cards[2]!.progress).toBeLessThan(cards[1]!.progress);
    }
  );
  it("shows a run whose source stage waits for its link job as running (F3 D24)", () => {
    const [card] = groupJobs([
      jobRecordSchema.parse({
        id: "00000000-0000-4000-8000-000000000101",
        type: "ingestion",
        status: "succeeded",
        progress: 1,
        attempts: 1,
        maxAttempts: 3,
        canCancel: false,
        canRetry: false,
        error: null,
        errorHistory: [],
        aiExecution: null,
        createdAt: "2026-10-17T20:12:52.308Z",
        updatedAt: "2026-10-17T20:12:52.560Z",
        ingestionRun: {
          id: "00000000-0000-4000-8000-000000000102",
          status: "running",
          currentStage: "sourceMatching",
          effectiveStages: ["atomicNoteMatching", "sourceMatching"],
          stagesCheckpoint: {
            atomicNoteMatching: { status: "completed" },
            sourceMatching: { status: "linking", metadata: { rootId: "root" } }
          }
        }
      })
    ]);
    expect(card).toMatchObject({ status: "running", currentStage: "sourceMatching" });
    expect(card!.progress).toBeLessThan(1);
  });
  describe("a run stored with the retired organization stage (F2 D14)", () => {
    const storedRun = (
      currentStage: string,
      organizeKnowledge: Record<string, unknown>,
      sourceMatching: Record<string, unknown> = { status: "completed" }
    ) =>
      jobRecordSchema.parse({
        id: "00000000-0000-4000-8000-000000000001",
        type: "ingestion",
        status: "succeeded",
        progress: 1,
        attempts: 1,
        maxAttempts: 3,
        canCancel: false,
        canRetry: false,
        error: null,
        errorHistory: [],
        aiExecution: null,
        createdAt: "2026-09-09T18:00:00Z",
        updatedAt: "2026-09-09T18:00:00Z",
        ingestionRun: {
          id: "00000000-0000-4000-8000-000000000002",
          status: "succeeded",
          currentStage,
          effectiveStages: ["chunking", "sourceMatching", "organizeKnowledge"],
          stagesCheckpoint: { chunking: { status: "completed" }, sourceMatching, organizeKnowledge }
        }
      });

    it.each([
      { status: "failed", error: "organization.errors.context" },
      { status: "waiting_for_batch" },
      { status: "running", progress: 0.5 },
      { status: "pending" }
    ])("reads its $status checkpoint as skipped (retired), never as the card's state", (state) => {
      for (const currentStage of ["completed", "organizeKnowledge"])
        expect(groupJobs([storedRun(currentStage, state)])[0]).toMatchObject({
          status: "succeeded",
          currentStage: "completed",
          stageError: null
        });
      // A finished matching stage completes the card even though the retired stage never ran.
      expect(groupJobs([storedRun("sourceMatching", state)])[0]).toMatchObject({
        status: "succeeded",
        progress: 1,
        currentStage: "sourceMatching"
      });
    });

    it("still shows a pending matching stage of the same run", () => {
      expect(
        groupJobs([
          storedRun("completed", { status: "waiting_for_batch" }, { status: "waiting_for_batch" })
        ])[0]
      ).toMatchObject({ status: "queued", currentStage: "sourceMatching" });
    });
  });
});

describe("a run that ended with its graph incomplete (F3 D25)", () => {
  const graphRun = (
    run: { status: string; graph: Record<string, unknown> },
    job: { status: string } = { status: "succeeded" }
  ) =>
    jobRecordSchema.parse({
      id: "00000000-0000-4000-8000-000000000301",
      type: "ingestion",
      status: job.status,
      progress: 1,
      attempts: 1,
      maxAttempts: 3,
      canCancel: false,
      canRetry: true,
      error: null,
      errorHistory: [],
      aiExecution: null,
      createdAt: "2026-10-18T10:00:00.000Z",
      updatedAt: "2026-10-18T10:00:01.000Z",
      ingestionRun: {
        id: "00000000-0000-4000-8000-000000000302",
        status: run.status,
        currentStage: "completed",
        effectiveStages: ["knowledgeGraph", "atomicNoteMatching", "sourceMatching"],
        stagesCheckpoint: {
          knowledgeGraph: run.graph,
          atomicNoteMatching: { status: "completed" },
          sourceMatching: { status: "completed" }
        }
      }
    });

  it("is its own status, derived from the failed graph stage of a succeeded run", () => {
    const [card] = groupJobs([
      graphRun({ status: "succeeded", graph: { status: "failed", error: "bad_graph" } })
    ]);
    expect(card).toMatchObject({ status: "graphIncomplete", progress: 1 });
    // Not a failure: the card has no stage error, and it asks for attention without being "failed".
    expect(card!.stageError).toBeNull();
  });

  it("is a completed card once the graph completed, and a running one while it is retried", () => {
    const [completed] = groupJobs([
      graphRun({ status: "succeeded", graph: { status: "completed" } })
    ]);
    expect(completed!.status).toBe("succeeded");
    const [retrying] = groupJobs([
      graphRun(
        { status: "pending", graph: { metadata: { completedBatches: [] } } },
        { status: "queued" }
      )
    ]);
    expect(retrying!.status).toBe("queued");
  });
});
