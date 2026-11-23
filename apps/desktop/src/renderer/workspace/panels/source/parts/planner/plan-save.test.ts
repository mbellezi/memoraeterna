import { describe, expect, it, vi } from "vitest";

import { lossKey, type StoredLoss } from "../../edit/edit-model";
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
    expect(outcome).toMatchObject({ status: "saved" });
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
    ).toMatchObject({ status: "saved" });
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
    // G3: a known reason travels with the failure; an unknown one is left out.
    expect(await refuse("errors.common.timeout")).toEqual({
      status: "failed",
      reason: "errors.common.timeout"
    });
    expect(await refuse("errors.common.unknown")).toEqual({ status: "failed" });
    // Q6: an `errors.*` text the catalogue does not have is never shown as a key.
    expect(await refuse("errors.plan.notInTheCatalogue")).toEqual({ status: "failed" });
  });

  it("sends the descriptor as stored, never the schema's defaults; an older form asks as its saves do (C5, T241)", async () => {
    const updatedAt = "2026-11-22T20:00:00.123Z";
    const run = async (descriptor: Record<string, unknown>, accepted?: string, type = "Book") => {
      const fake = {
        knowledge: {
          getSourceDetail: vi.fn(async () => ({
            type,
            title: "Livro",
            updatedAt,
            metadata: { descriptor }
          }))
        },
        ingestion: { editSource: vi.fn(async () => ({})) }
      };
      const outcome = await savePlan(fake as never, {
        containerId: workbenchBookId,
        seenUpdatedAt: updatedAt,
        entries: [{ number: "1", title: "Um" }],
        ...(accepted === undefined ? {} : { accepted })
      });
      const call = fake.ingestion.editSource.mock.calls[0] as unknown as
        [{ descriptor: Record<string, unknown> }] | undefined;
      return { outcome, sent: call?.[0].descriptor ?? null };
    };
    // No language stored: none is sent (the parse would write "und").
    const bare = await run({ type: "Book", title: "Livro", creators: [] });
    expect(bare.outcome).toMatchObject({ status: "saved" });
    expect(bare.sent).toEqual({
      type: "Book",
      title: "Livro",
      creators: [],
      tableOfContents: [{ number: "1", title: "Um" }]
    });
    // Hyphenated as stored: sent as stored; the title is the source's own (its column, X4), which
    // differs from the stored one only by spaces here: nothing to ask.
    const kept = await run({
      type: "Book",
      title: "  Livro  ",
      language: "pt-BR",
      tags: ["Rio, RJ"]
    });
    expect(kept.outcome).toMatchObject({ status: "saved" });
    expect(kept.sent).toMatchObject({ title: "Livro", tags: ["Rio, RJ"] });
    // X4: a stored title that differs from the column is never written back (main would rename the
    // source): the save asks as T241's saves do ("Título guardado … passa a …"), then sends the column's.
    const renamed = { type: "Book", title: "Livro antigo", creators: [] };
    const titleAsked = await run(renamed);
    expect(titleAsked.sent).toBeNull();
    expect(titleAsked.outcome).toMatchObject({
      status: "losses",
      losses: [{ field: "title", reason: "title", value: "Livro antigo", to: "Livro" }]
    });
    const titleLosses = (titleAsked.outcome as { losses: StoredLoss[] }).losses;
    const titleSaved = await run(renamed, lossKey(titleLosses));
    expect(titleSaved.outcome).toMatchObject({ status: "saved" });
    expect(titleSaved.sent).toMatchObject({ title: "Livro" });
    // A key the schema no longer knows: T241's cleaning names what it drops, and nothing is written
    // until the person accepts exactly those losses.
    const older = { type: "Book", title: "Livro", creators: [], legacyField: "x" };
    const asked = await run(older);
    expect(asked.sent).toBeNull();
    expect(asked.outcome).toMatchObject({
      status: "losses",
      losses: [{ field: "legacyField", reason: "unknown" }]
    });
    const losses = (asked.outcome as { losses: StoredLoss[] }).losses;
    expect((await run(older, "another list")).sent).toBeNull();
    const accepted = await run(older, lossKey(losses));
    expect(accepted.outcome).toMatchObject({ status: "saved" });
    expect(accepted.sent).toEqual({
      type: "Book",
      title: "Livro",
      creators: [],
      tableOfContents: [{ number: "1", title: "Um" }]
    });
    // A kind the cleaning cannot read: nothing is written, and the planner says why.
    const legacy = await run(
      { type: "Weird", title: "Livro", legacyField: "x" },
      undefined,
      "Weird"
    );
    expect(legacy.outcome).toEqual({ status: "legacy" });
    expect(legacy.sent).toBeNull();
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
