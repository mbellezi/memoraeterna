import { describe, expect, it } from "vitest";

import { analyzeKeyPositions, cmdkKeystrokes, typedAsKey, withoutIdleKeys } from "./cmdk-typing.js";
import type { MarkEntry } from "./perf.js";

const key = (at: number, seq: number, query: string): MarkEntry => ({
  name: "omni:key",
  startTime: at,
  detail: { seq, query }
});
const send = (at: number, seq: number): MarkEntry => ({
  name: "omni:send",
  startTime: at,
  detail: { seq, requestId: `r${seq}` }
});
const paint = (at: number, seq: number): MarkEntry => ({
  name: "omni:paint",
  startTime: at,
  detail: { seq, tookMs: 5 }
});

describe("cmdkKeystrokes", () => {
  it("types every character of a two-character query, the first one included", () => {
    expect(cmdkKeystrokes("Bu")).toEqual(["B", "u"]);
  });

  it("types a space as its own key", () => {
    expect(cmdkKeystrokes("Teoria d")).toEqual(["T", "e", "o", "r", "i", "a", " ", "d"]);
    expect(cmdkKeystrokes("a b c")).toHaveLength(5);
  });

  it("goes by code point: a character outside the BMP is one key and a combining mark is its own", () => {
    expect(cmdkKeystrokes("𝒜𝒷d")).toEqual(["𝒜", "𝒷", "d"]);
    expect(cmdkKeystrokes("éa")).toEqual(["e", "́", "a"]);
    expect(cmdkKeystrokes("😀 ok").join("")).toBe("😀 ok");
    expect(cmdkKeystrokes("😀 ok")).toHaveLength(4);
  });

  it("gives no key for no query and joins back to the query", () => {
    expect(cmdkKeystrokes("")).toEqual([]);
    expect(cmdkKeystrokes("Número compl").join("")).toBe("Número compl");
  });
});

describe("typedAsKey", () => {
  it("is true for the printable ASCII of Playwright's US layout, spaces and punctuation included", () => {
    for (const keystroke of ["a", "Z", "0", " ", "-", "~", "'"])
      expect(typedAsKey(keystroke), keystroke).toBe(true);
  });

  it("is false for what Playwright types as inserted text, with no keydown: accents, marks, symbols, astral", () => {
    for (const keystroke of ["é", "ã", "ç", "\u0301", "—", "😀", "\u007f", "", "ab"])
      expect(typedAsKey(keystroke), JSON.stringify(keystroke)).toBe(false);
    // Every key of a pt-BR query is one or the other, never lost: the two sets split the keystrokes.
    const keystrokes = cmdkKeystrokes("Número compl é");
    expect(keystrokes.filter((k) => !typedAsKey(k))).toEqual(["ú", "é"]);
    expect(keystrokes.filter(typedAsKey).join("")).toBe("Nmero compl ");
  });
});

describe("withoutIdleKeys", () => {
  it("drops a space typed after a word, which leaves the search as it was", () => {
    // Typing "ab c": the third key is the space (the box held "ab" before it and "ab " after), and it
    // sends nothing; the fourth key, "c", finds the box as "ab ".
    const marks = [
      key(0, 1, ""),
      send(2, 1),
      key(80, 2, "a"),
      send(82, 2),
      key(160, 3, "ab"),
      key(240, 4, "ab "),
      send(242, 4)
    ];
    const { marks: kept, idleKeys } = withoutIdleKeys(marks);
    expect(idleKeys).toBe(1);
    expect(
      kept.filter((m) => m.name === "omni:key").map((m) => (m.detail as { seq: number }).seq)
    ).toEqual([1, 2, 4]);
    expect(kept.filter((m) => m.name !== "omni:key")).toHaveLength(3);
  });

  it("keeps the last key of a query and the first key of the next one", () => {
    const marks = [key(0, 1, ""), key(80, 2, "a"), key(1000, 3, ""), key(1080, 4, "b")];
    expect(withoutIdleKeys(marks)).toEqual({ marks, idleKeys: 0 });
  });

  it("keeps a key after which the box is unchanged (the box lost the key)", () => {
    const marks = [key(0, 1, ""), key(80, 2, "a"), key(160, 3, "a")];
    expect(withoutIdleKeys(marks)).toEqual({ marks, idleKeys: 0 });
  });

  it("keeps the key of a one-character query followed by the next query's empty box", () => {
    const marks = [key(0, 1, ""), key(1000, 2, "")];
    expect(withoutIdleKeys(marks)).toEqual({ marks, idleKeys: 0 });
  });

  it("keeps a key that changed the search, a backspace included", () => {
    const marks = [key(0, 1, "ab"), key(80, 2, "a")];
    expect(withoutIdleKeys(marks).idleKeys).toBe(0);
  });
});

describe("analyzeKeyPositions", () => {
  it("splits the latency by the box's length before the key and times the first request", () => {
    // Query 1 ("Bud"): the one-character request takes 55 ms, so the second key waits for it.
    // Query 2 ("Ol"): the first key is answered at once, the second a little later.
    const marks = [
      key(100, 1, ""),
      send(104, 1),
      key(110, 2, "B"),
      send(160, 2),
      paint(180, 2),
      key(190, 3, "Bu"),
      send(192, 3),
      paint(200, 3),
      key(1000, 4, ""),
      send(1003, 4),
      paint(1020, 4),
      key(1080, 5, "O"),
      send(1082, 5),
      paint(1090, 5)
    ];
    const report = analyzeKeyPositions(marks);
    expect(report.first).toEqual({ count: 2, p50: 20, p95: 80, max: 80 });
    expect(report.second).toEqual({ count: 2, p50: 10, p95: 70, max: 70 });
    expect(report.later).toEqual({ count: 1, p50: 10, p95: 10, max: 10 });
    expect(report.firstRequestRoundTrip).toEqual({ count: 2, p50: 17, p95: 56, max: 56 });
  });

  it("is empty for no marks and skips keys that were never painted", () => {
    const none = { count: 0, p50: null, p95: null, max: null };
    expect(analyzeKeyPositions([])).toEqual({
      first: none,
      second: none,
      later: none,
      firstRequestRoundTrip: none
    });
    const open = analyzeKeyPositions([key(0, 1, ""), send(2, 1)]);
    expect(open.first).toEqual(none);
    expect(open.firstRequestRoundTrip).toEqual(none);
  });

  it("does not take the next query's marks as the answer to a first request", () => {
    const report = analyzeKeyPositions([key(0, 1, ""), send(2, 1), key(500, 2, ""), send(503, 2)]);
    expect(report.firstRequestRoundTrip).toEqual({ count: 0, p50: null, p95: null, max: null });
  });

  it("times a first key answered by the palette's own list, with no request and no round trip", () => {
    // Spec 3.4 D12: one character asks nothing; the recents list is painted for that key (no
    // `tookMs`), and the second key's request is the query's first.
    const local = (at: number, seq: number): MarkEntry => ({
      name: "omni:paint",
      startTime: at,
      detail: { seq, tookMs: null }
    });
    const report = analyzeKeyPositions([
      key(100, 1, ""),
      local(108, 1),
      key(180, 2, "B"),
      send(182, 2),
      paint(210, 2),
      key(260, 3, "Bu"),
      send(262, 3),
      paint(275, 3)
    ]);
    expect(report.first).toEqual({ count: 1, p50: 8, p95: 8, max: 8 });
    expect(report.second).toEqual({ count: 1, p50: 30, p95: 30, max: 30 });
    expect(report.later).toEqual({ count: 1, p50: 15, p95: 15, max: 15 });
    expect(report.firstRequestRoundTrip).toEqual({ count: 0, p50: null, p95: null, max: null });
  });

  it("counts positions in code points and rounds to a tenth of a millisecond", () => {
    const report = analyzeKeyPositions([
      key(0, 1, "𝒜"),
      paint(12.34, 1),
      key(100, 2, ""),
      paint(133.349, 2)
    ]);
    expect(report.second.p50).toBe(12.3);
    expect(report.first.p50).toBe(33.3);
  });
});
