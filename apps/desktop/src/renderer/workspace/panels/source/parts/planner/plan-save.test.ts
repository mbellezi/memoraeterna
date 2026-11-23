import { describe, expect, it, vi } from "vitest";

import { bookDetail, workbenchBookId } from "../../source-workbench-fixtures";
import { savePlan } from "./plan-save";

const now = Date.parse("2026-11-22T20:00:00.000Z");
const entries = [
  { number: "1", title: "Fronteiras da Europa", pages: { start: "29", end: "42" } },
  { title: "Notas" }
];

function api(detail = bookDetail("pt-BR", now), edit: () => unknown = () => ({})) {
  return {
    knowledge: { getSourceDetail: vi.fn(async () => detail) },
    ingestion: { editSource: vi.fn(async () => edit()) }
  };
}

describe("savePlan", () => {
  it("writes the stored descriptor with only its plan replaced, guarded by the updatedAt seen", async () => {
    const fake = api();
    const detail = bookDetail("pt-BR", now);
    const outcome = await savePlan(fake as never, {
      containerId: workbenchBookId,
      seenUpdatedAt: detail.updatedAt,
      entries
    });
    expect(outcome).toEqual({ status: "saved" });
    expect(fake.ingestion.editSource).toHaveBeenCalledTimes(1);
    const call = fake.ingestion.editSource.mock.calls[0] as unknown as [
      { descriptor: Record<string, unknown>; expectedUpdatedAt: string; sourceItemId: string }
    ];
    const sent = call[0];
    expect(sent.sourceItemId).toBe(workbenchBookId);
    expect(sent.expectedUpdatedAt).toBe(detail.updatedAt);
    expect(sent.descriptor.tableOfContents).toEqual(entries);
    // Everything else as stored: the authors, the ISBN, the publisher.
    expect(sent.descriptor).toMatchObject({
      type: "Book",
      creators: [{ name: "Stephen Hawking", role: "author" }],
      isbn13: "9788580576450",
      publisher: "Intrínseca"
    });
    // No content: a plan never touches the container's text, and no part is edited.
    expect(sent).not.toHaveProperty("content");
  });

  it("compares to the millisecond: a microsecond read of the same instant is the same", async () => {
    const fake = api();
    const seen = bookDetail("pt-BR", now).updatedAt.replace(/Z$/u, "417Z");
    expect(
      await savePlan(fake as never, { containerId: workbenchBookId, seenUpdatedAt: seen, entries })
    ).toEqual({ status: "saved" });
    const call = fake.ingestion.editSource.mock.calls[0] as unknown as [
      { expectedUpdatedAt: string }
    ];
    expect(call[0].expectedUpdatedAt).toMatch(/\.\d{3}Z$/u);
  });

  it("never writes over a plan saved from another panel: the container moved, nothing is sent", async () => {
    const fake = api(bookDetail("pt-BR", now + 60_000));
    const outcome = await savePlan(fake as never, {
      containerId: workbenchBookId,
      seenUpdatedAt: bookDetail("pt-BR", now).updatedAt,
      entries
    });
    expect(outcome).toEqual({ status: "changed" });
    expect(fake.ingestion.editSource).not.toHaveBeenCalled();
  });

  it("says why main refused: changed meanwhile, being processed, or another failure", async () => {
    const seenUpdatedAt = bookDetail("pt-BR", now).updatedAt;
    const refuse = (message: string) =>
      savePlan(
        api(undefined, () => {
          throw new Error(message);
        }) as never,
        { containerId: workbenchBookId, seenUpdatedAt, entries }
      );
    expect(await refuse("sourceWorkspace.conflict")).toEqual({ status: "changed" });
    expect(await refuse("sourceWorkspace.processing")).toEqual({ status: "processing" });
    expect(await refuse("disk full")).toEqual({ status: "failed" });
  });

  it("a gone container says so", async () => {
    const fake = {
      knowledge: { getSourceDetail: vi.fn(async () => null) },
      ingestion: { editSource: vi.fn() }
    };
    expect(
      await savePlan(fake as never, {
        containerId: workbenchBookId,
        seenUpdatedAt: new Date(now).toISOString(),
        entries
      })
    ).toEqual({ status: "gone" });
    expect(fake.ingestion.editSource).not.toHaveBeenCalled();
  });
});
