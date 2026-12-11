import { describe, expect, it } from "vitest";

import {
  sertoesAiReading,
  sertoesAiReadingOf,
  sertoesAiReadingSeveral,
  sertoesStructure
} from "./screen-fixtures";
import { blockingProblems, isImported, rename, setSkipped, type Division } from "./structure-model";
import {
  readByAi,
  readingDifferences,
  readingTakeEvidence,
  type DifferenceKind,
  type ReadingKey
} from "./structure-reading";
import {
  settledTakes,
  takeOffer,
  takePoint,
  takesIn,
  unitText,
  type TakeVerb
} from "./structure-take";

const auto = sertoesStructure.divisions;
const named = (list: readonly Division[], title: string) =>
  list.find((item) => item.title === title)!;
let counter = 0;
const newId = () => `00000000-0000-4000-8000-${String(900_000 + (counter += 1)).padStart(12, "0")}`;

/** The three-chapter join: the AI makes one unit of "Preliminares", "Capítulo II" and "III". */
function joinThree(list: readonly Division[]): Division[] {
  const [first, second, third] = ["Preliminares", "Capítulo II", "Capítulo III"].map((title) =>
    named(list, title)
  );
  return list
    .filter((item) => item !== second && item !== third)
    .map((item) =>
      item === first
        ? {
            ...item,
            title: "Preliminares a III",
            endPage: third!.endPage,
            markdownEnd: third!.markdownEnd
          }
        : item
    )
    .map((item, position) => ({ ...item, position }));
}

/**
 * Takes the other reading's version at the one point of `kind` in tab `key`, and checks what
 * every take keeps: the other tab untouched, the open one not mutated, ids unique, no new problem,
 * and the point gone.
 */
function take(
  readings: Record<ReadingKey, readonly Division[]>,
  key: ReadingKey,
  kind: DifferenceKind,
  verb: TakeVerb
) {
  const theirsKey: ReadingKey = key === "auto" ? "ai" : "auto";
  const before = readingDifferences(readings.auto, readings.ai);
  const point = before.points.find((item) => item.kind === kind)!;
  expect(point, `a ${kind} point`).toBeTruthy();
  expect(takeOffer(point, key, readings[theirsKey])?.verb).toBe(verb);
  const snapshot = JSON.stringify(readings);
  const result = takePoint({
    open: readings[key],
    theirs: readings[theirsKey],
    point,
    key,
    newId,
    takeId: `take-${kind}`
  });
  expect(JSON.stringify(readings), "a take changed a reading in place").toBe(snapshot);
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  const after = result.divisions;
  const ids = after.map((item) => item.id);
  expect(new Set(ids).size).toBe(ids.length);
  // A skip or an include is the row's own "Pular" / "Incluir": the list keeps its numbering.
  if (verb !== "skip" && verb !== "include")
    expect(after.map((item) => item.position)).toEqual(after.map((_, index) => index));
  for (const division of after)
    if (division.parentId) expect(ids, `${division.title}'s part`).toContain(division.parentId);
  expect(blockingProblems(after)).toEqual(blockingProblems(readings[key]));
  const now = { ...readings, [key]: after };
  const differences = readingDifferences(now.auto, now.ai);
  expect(differences.points.length).toBe(before.points.length - 1);
  expect(differences.points.some((item) => item.kind === kind)).toBe(false);
  return { after, rows: result.rows, before: readings[key] };
}

const aiOf = (kind: Parameters<typeof sertoesAiReadingOf>[0]) => sertoesAiReadingOf(kind).divisions;

describe("taking the other reading's version at one point", () => {
  it("splits like the AI, and joins like the automatic one, the text tiled the same", () => {
    const ai = sertoesAiReading().divisions;
    const first = take({ auto, ai }, "auto", "split", "divide");
    expect(first.rows.map((id) => first.after.find((item) => item.id === id)!.title)).toEqual([
      "Capítulo IV",
      "Capítulo V — A seca"
    ]);
    expect(unitText(first.after)).toEqual(unitText(auto));
    // What came from the AI says so, in its own evidence and in the take's.
    const fourth = named(first.after, "Capítulo IV");
    expect(fourth.evidence.map((item) => item.kind)).toEqual(["ai-proposal", readingTakeEvidence]);
    expect(fourth.metadata?.derivedFrom).toBe("ai-proposal");
    expect(fourth.parentId).toBe(named(auto, "A terra").id);
    expect(takesIn(first.after)).toMatchObject({ ai: 1, first: 0 });
    // A tab with one point of the AI's is still the automatic reading.
    expect(readByAi(first.after)).toBe(false);

    const back = take({ auto, ai }, "ai", "split", "join");
    const pair = named(back.after, "Capítulos IV e V");
    // The detector's own evidence, never the AI's, and the take's.
    expect(pair.evidence.some((item) => item.kind === "ai-proposal")).toBe(false);
    expect(pair.evidence.at(-1)).toMatchObject({ kind: readingTakeEvidence, source: "first" });
    expect(pair.parentId).toBe(named(ai, "A terra").id);
    expect(unitText(back.after)).toEqual(unitText(ai));
    expect(takesIn(back.after)).toMatchObject({ ai: 0, first: 1 });
    expect(readByAi(back.after)).toBe(true);
  });

  it("joins two like the AI, and splits them back like the automatic one", () => {
    const ai = aiOf("merge");
    const joined = take({ auto, ai }, "auto", "join", "join");
    expect(named(joined.after, "O sertanejo e o Conselheiro").parentId).toBe(
      named(auto, "O homem").id
    );
    expect(unitText(joined.after)).toEqual(unitText(auto));
    const split = take({ auto, ai }, "ai", "join", "divide");
    expect(split.rows).toHaveLength(2);
    expect(unitText(split.after)).toEqual(unitText(ai));
  });

  it("joins three or more like the AI, and splits them back", () => {
    const ai = joinThree(
      sertoesAiReadingOf("retitle").divisions.map((item) =>
        item.title === "Capítulo I — Preliminares" ? { ...item, title: "Preliminares" } : item
      )
    );
    const joined = take({ auto, ai }, "auto", "join", "join");
    expect(joined.after.filter(isImported)).toHaveLength(auto.filter(isImported).length - 2);
    expect(unitText(joined.after)).toEqual(unitText(auto));
    const split = take({ auto, ai }, "ai", "join", "divide");
    expect(split.rows).toHaveLength(3);
    expect(unitText(split.after)).toEqual(unitText(ai));
  });

  it("uses the other title, either way", () => {
    const ai = aiOf("retitle");
    const titled = take({ auto, ai }, "auto", "retitled", "retitle");
    expect(titled.after.some((item) => item.title === "Capítulo I — Preliminares")).toBe(true);
    expect(unitText(titled.after)).toEqual(unitText(auto));
    const back = take({ auto, ai }, "ai", "retitled", "retitle");
    expect(back.after.some((item) => item.title === "Preliminares")).toBe(true);
  });

  it("starts a unit where the other reading does, the unit before following its start", () => {
    const ai = aiOf("otherStart");
    const offer = takeOffer(readingDifferences(auto, ai).points[0]!, "auto", ai);
    expect(offer).toEqual({ verb: "start", kind: "otherStart", from: "ai", page: 44 });
    const started = take({ auto, ai }, "auto", "otherStart", "start");
    const third = named(started.after, "Capítulo III");
    expect(third.startPage).toBe(44);
    // "Capítulo II" now ends where "Capítulo III" starts: no text lost, none counted twice.
    expect(named(started.after, "Capítulo II").markdownEnd).toBe(third.markdownStart);
    expect(named(started.after, "Capítulo II").endPage).toBe(43);
    expect(unitText(started.after)).toEqual(unitText(auto));
    take({ auto, ai }, "ai", "otherStart", "start");
  });

  it("skips like the AI, and includes like the automatic one", () => {
    const ai = aiOf("skip");
    const skipped = take({ auto, ai }, "auto", "aiSkips", "skip");
    expect(isImported(named(skipped.after, "Nota preliminar"))).toBe(false);
    const included = take({ auto, ai }, "ai", "aiSkips", "include");
    expect(isImported(named(included.after, "Nota preliminar"))).toBe(true);
    expect(unitText(included.after)).toEqual(unitText(auto));
    // Mirrored: the first reading skips what the AI includes.
    const reversed = { auto: ai, ai: auto };
    take(reversed, "auto", "aiIncludes", "include");
    take(reversed, "ai", "aiIncludes", "skip");
  });

  it("leaves a unit out like the AI, and adds the missing one like the automatic one", () => {
    const ai = sertoesAiReadingSeveral().divisions;
    const out = take({ auto, ai }, "auto", "left", "skip");
    expect(isImported(named(out.after, "Nota preliminar"))).toBe(false);
    const added = take({ auto, ai }, "ai", "left", "add");
    const note = named(added.after, "Nota preliminar");
    expect(isImported(note)).toBe(true);
    expect(note.parentId).toBeNull();
    expect(added.after.indexOf(note)).toBe(0);
    // An addition the first reading lacks, both ways.
    const reversed = { auto: ai, ai: auto };
    take(reversed, "auto", "added", "add");
    take(reversed, "ai", "added", "skip");
  });

  it("groups units under the other reading's part, making the part when the tab has none", () => {
    const ai = aiOf("parts");
    const grouped = take({ auto, ai }, "auto", "moved", "regroup");
    const terra = named(auto, "A terra").id;
    expect(named(grouped.after, "O sertanejo").parentId).toBe(terra);
    expect(named(grouped.after, "Antônio Conselheiro").parentId).toBe(terra);
    // "O homem", emptied and not in the AI's reading, goes; no text was its own.
    expect(grouped.after.some((item) => item.title === "O homem")).toBe(false);
    expect(unitText(grouped.after)).toEqual(unitText(auto));
    // The tree's order follows: the moved chapters come right after the other chapters of "A terra".
    const order = grouped.after.map((item) => item.title);
    expect(order.indexOf("O sertanejo")).toBe(order.indexOf("Capítulos IV e V") + 1);

    const back = take({ auto, ai }, "ai", "moved", "regroup");
    const homem = named(back.after, "O homem");
    expect(homem.evidence.at(-1)?.kind).toBe(readingTakeEvidence);
    expect(named(back.after, "O sertanejo").parentId).toBe(homem.id);
    expect(back.after.indexOf(homem)).toBe(
      back.after.indexOf(named(back.after, "O sertanejo")) - 1
    );
  });

  it("brings the other tab's current state, its edits included", () => {
    const ai = rename(
      [...sertoesAiReading().divisions],
      named(sertoesAiReading().divisions, "Capítulo IV").id,
      "Capítulo IV — o clima"
    );
    const result = take({ auto, ai }, "auto", "split", "divide");
    expect(result.after.some((item) => item.title === "Capítulo IV — o clima")).toBe(true);
  });

  it("offers nothing at a point that mixes changes, and refuses what would break the tree", () => {
    const ai = sertoesAiReadingOf("partsSplit").divisions;
    const points = readingDifferences(auto, ai).points;
    for (const point of points) expect(takeOffer(point, "auto", ai)).not.toBeNull();
    const mixed = { ...points[0]!, kind: "mixed" as const };
    expect(takeOffer(mixed, "auto", ai)).toBeNull();
    expect(
      takePoint({ open: auto, theirs: ai, point: mixed, key: "auto", newId, takeId: "x" })
    ).toEqual({ ok: false, reason: "gone" });

    // A point whose rows an edit removed is no longer there to take.
    const split = readingDifferences(auto, sertoesAiReading().divisions).points[0]!;
    const edited = auto.filter((item) => item.title !== "Capítulos IV e V");
    expect(
      takePoint({
        open: edited,
        theirs: sertoesAiReading().divisions,
        point: split,
        key: "auto",
        newId,
        takeId: "x"
      })
    ).toEqual({ ok: false, reason: "gone" });

    // A unit whose text another unit of the tab holds: refused, nothing changes.
    const intruder: Division = {
      ...named(sertoesAiReading().divisions, "Capítulo IV"),
      id: newId(),
      title: "Intrusa",
      markdownStart: named(auto, "Capítulo II").markdownStart! + 5
    };
    const added = {
      kind: "added" as const,
      auto: null,
      ai: intruder.id,
      rows: { auto: [], ai: [intruder.id] },
      at: intruder.markdownStart!,
      said: null
    };
    expect(
      takePoint({
        open: auto,
        theirs: [...sertoesAiReading().divisions, intruder],
        point: added,
        key: "auto",
        newId,
        takeId: "x"
      })
    ).toEqual({ ok: false, reason: "overlap", unit: "Intrusa", title: "Capítulo II" });
  });

  it("includes exactly as the row's own “Incluir” does, never refused for the text it holds", () => {
    // "Nota preliminar" under "Preliminares", which holds its text: like the row's own "Incluir",
    // it is accepted but stays out of the import (no overlap is made), with the take's evidence.
    const nested = auto.map((item) =>
      item.title === "Nota preliminar"
        ? { ...item, parentId: named(auto, "Preliminares").id, isProcessable: false }
        : item
    );
    const skipped = aiOf("skip");
    const note = named(nested, "Nota preliminar");
    const include = {
      kind: "aiIncludes" as const,
      auto: note.id,
      ai: named(skipped, "Nota preliminar").id,
      rows: { auto: [note.id], ai: [named(skipped, "Nota preliminar").id] },
      at: note.markdownStart!,
      said: null
    };
    const result = takePoint({
      open: nested,
      theirs: skipped,
      point: include,
      key: "auto",
      newId,
      takeId: "x"
    });
    if (!result.ok) throw new Error(`refused: ${result.reason}`);
    const own = setSkipped(nested, note.id, false);
    const after = named(result.divisions, "Nota preliminar");
    expect({ ...after, evidence: [] }).toEqual({ ...named(own, "Nota preliminar"), evidence: [] });
    expect(after.evidence.at(-1)).toMatchObject({ kind: readingTakeEvidence, source: "ai" });
  });

  it("refuses an addition whose part this tab lacks, naming the unit and the part", () => {
    // The AI puts "Nota preliminar" under a part of its own, "Abertura"; this tab has neither.
    const open = auto.filter((item) => item.title !== "Nota preliminar");
    const note = named(auto, "Nota preliminar");
    const opening: Division = {
      ...note,
      id: newId(),
      title: "Abertura",
      kind: "part",
      isProcessable: false,
      evidence: []
    };
    const ai = [opening, { ...note, parentId: opening.id, level: note.level + 1 }, ...open];
    const point = readingDifferences(open, ai).points.find((item) => item.kind === "added")!;
    expect(point).toBeTruthy();
    expect(takeOffer(point, "auto", ai)?.verb).toBe("add");
    expect(takePoint({ open, theirs: ai, point, key: "auto", newId, takeId: "x" })).toEqual({
      ok: false,
      reason: "parent",
      unit: "Nota preliminar",
      title: "Abertura"
    });
  });
});

describe("what a take leaves behind", () => {
  it("moves only the start: the unit's own title and what is under it stay as edited", () => {
    // "Fig. 3" sits under "Capítulo III" in both readings. The person renamed the chapter in both
    // tabs (renamed in one only, the point would mix two changes and offer no take) and the
    // figure in the open one.
    const under = (list: readonly Division[]) => {
      const third = named(list, "Capítulo III");
      return rename(
        list.map((item) =>
          item.title.startsWith("Fig. 3")
            ? { ...item, parentId: third.id, level: item.level + 1 }
            : item
        ),
        third.id,
        "Capítulo III — o clima"
      );
    };
    const ai = under(aiOf("otherStart"));
    let open = under(auto);
    const figure = open.find((item) => item.title.startsWith("Fig. 3"))!;
    open = rename(open, figure.id, "Fig. 3 — o mapa");
    const point = readingDifferences(open, ai).points.find((item) => item.kind === "otherStart")!;
    const result = takePoint({ open, theirs: ai, point, key: "auto", newId, takeId: "start" });
    if (!result.ok) throw new Error(`refused: ${result.reason}`);
    const third = named(result.divisions, "Capítulo III — o clima");
    expect(third.id).toBe(named(open, "Capítulo III — o clima").id);
    expect(third.startPage).toBe(44);
    expect(third.evidence.at(-1)).toMatchObject({ kind: readingTakeEvidence, source: "ai" });
    expect(named(result.divisions, "Fig. 3 — o mapa").parentId).toBe(third.id);
    expect(named(result.divisions, "Capítulo II").markdownEnd).toBe(third.markdownStart);
    expect(unitText(result.divisions)).toEqual(unitText(open));
    expect(result.divisions).toHaveLength(open.length);
  });

  it("moves a division that started with the unit along with it, and names one left behind", () => {
    // A heading inside "Capítulo III" that starts where the chapter does (its first child).
    const third = named(auto, "Capítulo III");
    const child: Division = {
      ...third,
      id: newId(),
      title: "O clima",
      kind: "section",
      parentId: third.id,
      level: third.level + 1,
      isProcessable: false,
      markdownEnd: third.markdownStart! + 200,
      evidence: []
    };
    const open = [
      ...auto.slice(0, auto.indexOf(third) + 1),
      child,
      ...auto.slice(auto.indexOf(third) + 1)
    ];
    const ai = aiOf("otherStart");
    const point = readingDifferences(open, ai).points.find((item) => item.kind === "otherStart")!;
    const result = takePoint({ open, theirs: ai, point, key: "auto", newId, takeId: "start" });
    if (!result.ok) throw new Error(`refused: ${result.reason} ${result.title ?? ""}`);
    const moved = named(result.divisions, "Capítulo III");
    expect(named(result.divisions, "O clima").markdownStart).toBe(moved.markdownStart);
    expect(named(result.divisions, "O clima").startPage).toBe(44);
    expect(unitText(result.divisions)).toEqual(unitText(open));
    // A heading that ends before the new start would fall outside the chapter: said so, by name.
    const short = open.map((item) =>
      item.id === child.id ? { ...item, markdownEnd: third.markdownStart! + 10 } : item
    );
    expect(takePoint({ open: short, theirs: ai, point, key: "auto", newId, takeId: "s" })).toEqual({
      ok: false,
      reason: "outside",
      unit: "Capítulo III",
      title: "O clima"
    });
    // One that begins between the old start and the new one and ends after it does not move:
    // it would begin before its chapter, and is named so (never "order").
    const late = open.map((item) =>
      item.id === child.id ? { ...item, markdownStart: third.markdownStart! + 20 } : item
    );
    expect(takePoint({ open: late, theirs: ai, point, key: "auto", newId, takeId: "l" })).toEqual({
      ok: false,
      reason: "outside",
      unit: "Capítulo III",
      title: "O clima"
    });
  });

  it("never copies the other tab's own takes along with its divisions", () => {
    // The AI tab's "Capítulo IV" came from the first reading (an earlier take there).
    const ai = sertoesAiReading().divisions.map((item) =>
      item.title === "Capítulo IV"
        ? {
            ...item,
            evidence: [
              ...item.evidence,
              { kind: readingTakeEvidence, source: "first", score: 1, metadata: { take: "t0" } }
            ]
          }
        : item
    );
    const split = take({ auto, ai }, "auto", "split", "divide");
    const fourth = named(split.after, "Capítulo IV");
    expect(fourth.evidence.filter((item) => item.kind === readingTakeEvidence)).toEqual([
      expect.objectContaining({ source: "ai" })
    ]);
    expect(takesIn(split.after)).toMatchObject({ ai: 1, first: 0 });
  });

  it("counts a take only while its rows agree with the other reading, and drops it when saved", () => {
    const ai = aiOf("skip");
    const skipped = take({ auto, ai }, "auto", "aiSkips", "skip").after;
    const note = named(skipped, "Nota preliminar").id;
    const differingIn = (open: readonly Division[]) =>
      new Set(readingDifferences(open, ai).points.flatMap((point) => point.rows.auto));
    expect(takesIn(skipped, differingIn(skipped))).toMatchObject({ ai: 1, first: 0 });
    expect(takesIn(skipped, differingIn(skipped)).rows.get(note)).toBe("ai");
    // Included again: the automatic version, the point differs again, the take no longer holds.
    const back = skipped.map((item) =>
      item.id === note ? { ...item, isProcessable: true, reviewStatus: "accepted" as const } : item
    );
    const differing = differingIn(back);
    expect(differing.has(note)).toBe(true);
    expect(takesIn(back, differing)).toMatchObject({ ai: 0, first: 0 });
    const saved = settledTakes(back, differing);
    expect(saved.some((item) => item.evidence.some((e) => e.kind === readingTakeEvidence))).toBe(
      false
    );
    // Without the other reading to compare, the evidence stands as it is.
    expect(settledTakes(back, null)).toBe(back);
  });
});
