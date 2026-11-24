// T243 (the final re-pass's walk, kept as a test): three copies + library duplicate + one more row, every order of acts to
// depth 6 (dedup by state); oracles: (a) sentences true of what is sent, (b) sent == header numbers,
// (c) no "Não criar" on an anchor that will not exist; plus freedNumbers never names a held/sent
// number and names every row not sent below a sent number.
import { describe, expect, it, vi } from "vitest";

import type { PartContainer } from "../composer/part-context";
import {
  answerRow,
  bulkRows,
  bulkTally,
  chooseNumbers,
  duplicateOf,
  freedNumbers,
  isSkipped,
  noChoices,
  releasedBy,
  saveBulk,
  type BulkRow,
  type DuplicateFindings,
  type FrozenAnswer,
  type PasteChoices
} from "./bulk-model";
import { splitByHeadings } from "./heading-split";

const container = {
  id: "00000000-0000-4000-8000-000000000001",
  title: "Livro",
  type: "Book",
  language: "pt-BR",
  updatedAt: "2026-11-22T20:00:00.000Z",
  descriptor: {
    type: "Book",
    title: "Livro",
    language: "pt-BR",
    creators: [],
    tags: [],
    provenance: {}
  },
  plan: null
} as unknown as PartContainer;
const parts = Array.from({ length: 3 }, (_, at) => ({
  id: `w${at}`,
  title: `E${at}`,
  number: String(at + 1),
  firstPage: null
}));
const text = "# Notas\n\nX igual.\n\n# Notas\n\nX igual.\n\n# Notas\n\nX igual.\n\n# Fim\n\nY.";
const split = splitByHeadings(text);
const base = { split, joinLead: false, kind: "BookChapter" as const, plan: null, parts };
const chosen = chooseNumbers(base);
const acts = [0, 1, 2, 3].flatMap((row) =>
  (["skipDup", "createDup", "out", "back"] as const).map((act) => ({ row, act }))
);
const skippedOf = (c: PasteChoices) =>
  new Set(Object.entries(c.answers).flatMap(([k, e]) => (e.answer === "skip" ? [k] : [])));
const rowsOf = (c: PasteChoices) => bulkRows({ ...base, chosen, skipped: skippedOf(c) });

describe("walk", () => {
  for (const library of [false, true])
    it(`library=${library}`, async () => {
      const problems = new Map<string, string>();
      const seen = new Map<string, { c: PasteChoices; path: string[] }>();
      const found = (rows: BulkRow[]): DuplicateFindings =>
        library ? { [rows[0]!.textKey]: { id: "lib", title: "Notas", parentTitle: null } } : {};
      let steps = 0;
      const walk = (c: PasteChoices, path: string[], depth: number) => {
        steps++;
        const key = JSON.stringify(c);
        if (!seen.has(key)) seen.set(key, { c, path });
        if (depth === 0) return;
        const rows = rowsOf(c);
        const f = found(rows);
        for (const { row: at, act } of acts) {
          const row = rows[at]!;
          const dup = duplicateOf(row, f, c.answers);
          const ans = c.answers[row.key];
          let next: FrozenAnswer | null;
          if (act === "skipDup") {
            if (!dup || ans?.answer === "skip") continue;
            next = { answer: "skip", of: dup };
          } else if (act === "createDup") {
            if (!dup || ans?.answer !== "skip" || ans.of === null) continue;
            next = { answer: "create", of: dup };
          } else if (act === "out") {
            if (ans?.answer === "skip") continue;
            next = { answer: "skip", of: null };
          } else {
            if (ans?.answer !== "skip" || ans.of !== null) continue;
            next = null;
          }
          walk(answerRow(c, row, next).choices, [...path, `${act}(${at})`], depth - 1);
        }
      };
      walk(noChoices, [], 6);
      for (const { c, path } of seen.values()) {
        const p = path.join(" → ");
        const rows = rowsOf(c);
        const sk = skippedOf(c);
        const createManual = vi.fn(async () => ({ sourceItemId: "s", duplicate: false }));
        await saveBulk({ ingestion: { createManual, process: vi.fn(async () => ({})) } } as never, {
          container,
          parts,
          rows,
          mode: "storeOnly",
          statuses: {},
          answers: c.answers
        });
        const sent = createManual.mock.calls.map(
          (call) =>
            (call as unknown as [{ descriptor: { chapterNumber?: string } }])[0].descriptor
              .chapterNumber ?? null
        );
        const tally = bulkTally(rows, {}, found(rows), c.answers);
        const header = tally.missing.map((r) => r.number);
        if (JSON.stringify(sent) !== JSON.stringify(header))
          problems.set(`(b) sent ${sent} header ${header}`, p);
        const sentRow = (r: BulkRow) => !isSkipped(r, c.answers);
        if (rows.filter(sentRow).length !== sent.length)
          problems.set("(a) count of not-skipped != sent", p);
        for (const r of rows) {
          const a = c.answers[r.key];
          const of = a?.of;
          if (a?.answer === "skip" && of?.kind === "repeat") {
            const anchor = rows.find((e) => e.key === of.anchor);
            if (!anchor || !sentRow(anchor))
              problems.set(`(c) Não criar on row ${r.index} anchored to a row not created`, p);
          }
          const line = releasedBy(c, rows, r);
          if (line && sentRow(line))
            problems.set(`(a) released line names created row ${line.index}`, p);
          if (line && !sentRow(r))
            problems.set(`(a) released line on a row not sent ${r.index}`, p);
        }
        const freed = freedNumbers({ ...base, skipped: sk }, rows);
        for (const [k, n] of freed) {
          if (sent.includes(n) || parts.some((w) => w.number === n))
            problems.set(`freed ${n} is held`, p);
          if (sentRow(rows.find((r) => r.key === k)!)) problems.set(`freed on a sent row`, p);
        }
        for (const r of rows)
          if (
            !sentRow(r) &&
            r.number &&
            sent.some((s) => Number(s) > Number(r.number)) &&
            !freed.has(r.key)
          )
            problems.set(
              `row ${r.index} (${r.number}) not sent below a sent number, not named free`,
              p
            );
      }
      expect(steps).toBeGreaterThan(10_000);
      expect([...problems.keys()]).toEqual([]);
    }, 300000);
});
