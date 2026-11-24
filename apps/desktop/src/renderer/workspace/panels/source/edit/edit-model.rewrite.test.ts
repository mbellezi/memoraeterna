// T243 (the final re-pass's probe, kept as a test): the `rewrite` loss reason names no canonical
// rewrite (case, dots, a soft hyphen) and still names a dropped qualifier.
import { describe, expect, it } from "vitest";
import type { SourceDetail } from "../../../../../shared/ipc";
import { bookDetail } from "../source-workbench-fixtures";
import { lossesFor } from "./edit-model";

const book = bookDetail("pt-BR", Date.parse("2026-11-20T12:00:00.000Z"));
const bookWith = (extra: Record<string, unknown>) =>
  ({
    ...book,
    metadata: {
      ...book.metadata,
      descriptor: { ...(book.metadata.descriptor as Record<string, unknown>), ...extra }
    }
  }) as SourceDetail;
const rewrites = (extra: Record<string, unknown>) =>
  lossesFor(bookWith(extra), ["title"])
    .filter((loss) => loss.reason !== "unknown" || loss.key in extra)
    .map((loss) => `${loss.reason}:${loss.value}->${loss.to ?? ""}`);

describe("rewrite", () => {
  it("not named: an ISBN-10 stored with a lowercase check digit x (canonical case only)", () => {
    expect(rewrites({ isbn10: "080442957x" })).toEqual([]);
  });
  it("not named: an ISBN-13 stored with dots as separators", () => {
    expect(rewrites({ isbn13: "978.0.306.40615.7" })).toEqual([]);
  });
  it("not named: an ISBN-13 with a soft hyphen (invisible)", () => {
    expect(rewrites({ isbn13: "978-0-306-­40615-7" })).toEqual([]);
  });
  it("control: a qualifier dropped is named", () => {
    expect(rewrites({ isbn13: "978-0-306-40615-7 (pbk.)" })).toHaveLength(1);
  });
});
