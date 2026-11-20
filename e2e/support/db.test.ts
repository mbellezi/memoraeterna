import { defaultGardenerStatusConfig } from "@app/domain";
import { describe, expect, it } from "vitest";

import {
  busCountAtRest,
  dueSoonSeconds,
  isPendingWork,
  newestSourceSummary,
  waitForSettled,
  type ProfileDb,
  type UnfinishedJob
} from "./db.js";

const job = (type: string, extra: Partial<UnfinishedJob> = {}): UnfinishedJob => ({
  type,
  status: "queued",
  dedupeKey: null,
  blockedClass: null,
  ...extra
});

/** A database whose unfinished jobs are `polls[n]` at the n-th poll (the last one repeats). */
function fakeDb(polls: UnfinishedJob[][]) {
  let poll = 0;
  const db: ProfileDb = {
    async query<Row extends Record<string, unknown>>() {
      const rows = polls[Math.min(poll, polls.length - 1)]!;
      poll += 1;
      return rows as unknown as Row[];
    },
    close: async () => undefined
  };
  return { db, polls: () => poll };
}

const instant = { pollMs: 1, quietPolls: 3, sleep: async () => undefined };

describe("waitForSettled", () => {
  it("never settles while a debounced knowledge job is still queued for later", async () => {
    // A relation match and a topic overview wait out their debounce (run_after in the future):
    // nothing runs and the queue does not change, but the work is not done.
    const { db } = fakeDb([[job("relation-match"), job("topic-overview")]]);
    await expect(waitForSettled(db, { ...instant, timeoutMs: 50 })).rejects.toThrow(
      /relation-match 1, topic-overview 1/u
    );
  });

  it("settles once the debounced jobs have run and the queue stays empty", async () => {
    const pending = [job("relation-match")];
    const { db, polls } = fakeDb([
      pending,
      pending,
      pending,
      pending,
      [job("x", { status: "running" })],
      []
    ]);
    await waitForSettled(db, { ...instant, timeoutMs: 60_000 });
    expect(polls()).toBe(8);
  });

  it("does not wait for the periodic passes, a set-aside job or a model download", async () => {
    const { db, polls } = fakeDb([
      [
        job("gardener-retention", { dedupeKey: "gardener-retention" }),
        job("relation-explain-backfill", { dedupeKey: "relation-explain-backfill:pass" }),
        job("relation-explain", { blockedClass: "answer" }),
        job("local-model-download")
      ]
    ]);
    const settled = await waitForSettled(db, { ...instant, timeoutMs: 60_000 });
    expect(polls()).toBe(3);
    // The bus still counts the download; the periodic passes are `scheduled`, the blocked one `blocked`.
    expect(settled.busAtRest).toBe(1);
  });

  it("waits for a per-relation explanation the backfill queued", async () => {
    const { db } = fakeDb([
      [job("relation-explain-backfill", { dedupeKey: "relation-explain-backfill:r1" })]
    ]);
    await expect(waitForSettled(db, { ...instant, timeoutMs: 50 })).rejects.toThrow(
      /relation-explain-backfill 1/u
    );
  });
});

describe("isPendingWork", () => {
  const retention = (dueSoon: boolean) =>
    job("gardener-retention", { dedupeKey: "gardener-retention", dueSoon });

  it("waits for a periodic pass due within the horizon, so it runs and queues itself for tomorrow", () => {
    // Due in 2 min: the bus already counts it queued and the Gardener status as work.
    expect(isPendingWork(retention(true))).toBe(true);
    expect(
      isPendingWork(
        job("relation-explain-backfill", {
          dedupeKey: "relation-explain-backfill:pass",
          dueSoon: true
        })
      )
    ).toBe(true);
  });

  it("sets aside a periodic pass due tomorrow", () => {
    expect(isPendingWork(retention(false))).toBe(false);
  });

  it("leaves other jobs as they were, whatever their time", () => {
    expect(isPendingWork(job("relation-match", { dueSoon: false }))).toBe(true);
    expect(isPendingWork(job("relation-match", { dueSoon: true }))).toBe(true);
    expect(isPendingWork(job("relation-explain", { blockedClass: "answer", dueSoon: true }))).toBe(
      false
    );
    expect(isPendingWork(job("local-model-download", { dueSoon: true }))).toBe(false);
  });

  it("asks the database which jobs are due within the horizon and a poll", async () => {
    const seen: unknown[][] = [];
    const db: ProfileDb = {
      async query<Row extends Record<string, unknown>>(_sql: string, params: unknown[] = []) {
        seen.push(params);
        return [] as Row[];
      },
      close: async () => undefined
    };
    await waitForSettled(db, { ...instant, timeoutMs: 60_000 });
    expect(seen[0]).toEqual([dueSoonSeconds]);
    expect(dueSoonSeconds).toBe(defaultGardenerStatusConfig.scheduledWithinMs / 1_000 + 60);
  });
});

describe("busCountAtRest", () => {
  it("counts the set-aside jobs the bus still reports as running or queued", () => {
    expect(
      busCountAtRest([
        // Waits for its next day: the bus counts it as scheduled, never as waiting.
        job("gardener-retention", { dedupeKey: "gardener-retention" }),
        job("local-model-download", { status: "running" }),
        job("relation-explain", { blockedClass: "answer" })
      ])
    ).toBe(1);
  });

  it("leaves pending work out: the settle wait returns only once there is none", () => {
    expect(busCountAtRest([job("topic-name"), job("x", { status: "running" })])).toBe(0);
  });
});

describe("newestSourceSummary", () => {
  const dbWith = (rows: Record<string, unknown>[]): ProfileDb => ({
    query: async <Row extends Record<string, unknown>>() => rows as Row[],
    close: async () => undefined
  });

  it("names the newest source's type, language and title", async () => {
    const summary = await newestSourceSummary(
      dbWith([{ type: "GenericDocument", language: "und", title: "memory-and-language" }])
    );
    expect(summary).toBe('GenericDocument / und / "memory-and-language"');
  });

  it("says so when the library holds no source", async () => {
    expect(await newestSourceSummary(dbWith([]))).toBe("no source");
  });
});
