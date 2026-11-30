import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PgPool } from "@app/db";

import { JobSupervisor } from "./job-supervisor.js";
import type { KnowledgeService } from "./knowledge-service.js";
import { resetRelationLinkRuntime, setRelationLinkRuntime } from "./relations/link-runtime.js";

const mocks = vi.hoisted(() => ({
  runs: { listSkippedMatching: vi.fn() },
  untyped: vi.fn()
}));
vi.mock("@app/db", async (original) => ({
  ...(await original<typeof import("@app/db")>()),
  createIngestionRunRepository: () => mocks.runs
}));
vi.mock("./relations/relation-link.js", async (original) => ({
  ...(await original<typeof import("./relations/relation-link.js")>()),
  hasUntypedRelations: mocks.untyped
}));

// The trigger of the unmatched sweep (F7): the idle heavy lane's relation maintenance offers it
// after the waiting runs' retry, and a golden or re-match run (drain mode) does not.
const knowledge = { noteDeciderAvailable: async () => true } as unknown as KnowledgeService;
const maintain = (supervisor: JobSupervisor) =>
  (supervisor as unknown as { relationMaintenance: () => Promise<void> }).relationMaintenance();

beforeEach(() => {
  vi.resetAllMocks();
  mocks.runs.listSkippedMatching.mockResolvedValue([]);
  mocks.untyped.mockResolvedValue(false);
});
afterEach(() => resetRelationLinkRuntime());

describe("the unmatched sweep in the relation maintenance", () => {
  it("is offered by the maintenance of an idle heavy lane", async () => {
    const sweep = { maybeSweep: vi.fn(async () => ({ status: "swept", queued: 0 })) };
    const supervisor = new JobSupervisor({
      getPool: () => ({}) as PgPool,
      knowledgeService: knowledge,
      unmatchedMatchSweep: sweep
    });
    await maintain(supervisor);
    expect(mocks.runs.listSkippedMatching).toHaveBeenCalled();
    expect(sweep.maybeSweep).toHaveBeenCalledTimes(1);
  });

  it("is not offered in drain mode", async () => {
    setRelationLinkRuntime({ drain: true });
    const sweep = { maybeSweep: vi.fn(async () => ({ status: "swept", queued: 0 })) };
    const supervisor = new JobSupervisor({
      getPool: () => ({}) as PgPool,
      knowledgeService: knowledge,
      unmatchedMatchSweep: sweep
    });
    await maintain(supervisor);
    expect(sweep.maybeSweep).not.toHaveBeenCalled();
  });
});
