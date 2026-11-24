import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { noteIds, sourceFixture, sourcePart } from "./source-panel-fixtures";
import {
  addedAt,
  addedWords,
  connectionsTabCount,
  creatorsText,
  deleteAvailability,
  deletePlan,
  goesLines,
  metaItems,
  noteParts,
  noteRows,
  notesUpdateCounts,
  nothingMade,
  passageOf,
  relationCounts,
  sectionWords,
  sourceListName,
  splitSentence,
  staysLines,
  tabForAnchor,
  workTitleOf
} from "./source-panel-model";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const now = new Date(2026, 10, 12, 9, 30).getTime();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("the connections a source counts", () => {
  it("splits the listed relations into applied (a kept one too) and suggested", () => {
    const [applied, suggested] = sourceFixture(now).relations;
    const kept = { ...applied!, id: uuid(9), state: "kept" as const };
    expect(relationCounts([applied!, suggested!, kept])).toEqual({ applied: 2, suggested: 1 });
    expect(relationCounts([])).toEqual({ applied: 0, suggested: 0 });
  });

  it("gives the tab the kept count and the suggestions in the app's one wording", () => {
    const [applied, suggested] = sourceFixture(now).relations;
    const nbsp = (text: string | undefined) => text?.replace(/\u00a0/gu, " ");
    const tab = connectionsTabCount(pt, [applied!, suggested!]);
    expect(tab.count).toBe("1");
    expect(nbsp(tab.aside)).toBe("1 sugestão");
    expect(connectionsTabCount(en, [applied!])).toEqual({ count: "1" });
  });
});

describe("the name of a part of a source", () => {
  // Gate U2, 11-17 (findings 22, 58): landed on a passage of a part, the header and Recentes said
  // "The forgetting curve" while the tree marked the paper.
  const paper = { id: uuid(1), title: "Replication and Analysis of Ebbinghaus' Forgetting Curve" };
  const part = {
    title: "The forgetting curve",
    parentSourceItemId: paper.id,
    breadcrumbs: [paper, { id: uuid(2), title: "The forgetting curve" }]
  };

  it("names a part with its work, the source the tree marks", () => {
    expect(workTitleOf(part)).toBe(paper.title);
    expect(sourceListName(part)).toBe(`${paper.title} › The forgetting curve`);
  });

  it("names a whole work by its own title", () => {
    const whole = { title: paper.title, parentSourceItemId: null, breadcrumbs: [paper] };
    expect(workTitleOf(whole)).toBeNull();
    expect(sourceListName(whole)).toBe(paper.title);
    // A part whose ancestors were not read keeps its own name.
    expect(sourceListName({ ...part, breadcrumbs: part.breadcrumbs.slice(1) })).toBe(part.title);
  });
});

describe("the tab an address opens", () => {
  it("opens Connections for a relation, Content for a passage or a span, the Overview otherwise", () => {
    expect(tabForAnchor({ relation: uuid(1) })).toBe("connections");
    expect(tabForAnchor({ passage: uuid(2) })).toBe("content");
    expect(tabForAnchor({ span: uuid(3) })).toBe("content");
    expect(tabForAnchor({ passage: uuid(2), relation: uuid(1) })).toBe("connections");
    expect(tabForAnchor(undefined)).toBe("overview");
  });

  it("asks for a passage by its chunk, its span, or both", () => {
    expect(passageOf(undefined)).toBeNull();
    expect(passageOf({ relation: uuid(1) })).toBeNull();
    expect(passageOf({ passage: uuid(2) })).toEqual({
      chunkId: uuid(2),
      sourceSpanId: null,
      documentId: null
    });
    expect(passageOf({ span: uuid(3) })).toEqual({
      chunkId: null,
      sourceSpanId: uuid(3),
      documentId: null
    });
    expect(passageOf({ passage: uuid(2), span: uuid(3) })).toEqual({
      chunkId: uuid(2),
      sourceSpanId: uuid(3),
      documentId: null
    });
  });
});

describe("the note rows", () => {
  const detail = sourceFixture(now);

  it("list the newest note first and mark only a recent one, only while the source is made", () => {
    const rows = noteRows(detail, now, true);
    expect(rows.map((row) => row.id)).toEqual(noteIds);
    expect(rows[0]?.fresh).toBe(true);
    expect(rows[1]?.fresh).toBe(false);
    expect(noteRows(detail, now, false).some((row) => row.fresh)).toBe(false);
  });

  it("mark the newest row alone, even when several arrived in the last minutes", () => {
    const recent = {
      ...detail,
      atomicNotes: detail.atomicNotes.map((note, index) => ({
        ...note,
        createdAt: new Date(now - 10_000 - index * 5_000).toISOString()
      }))
    };
    const rows = noteRows(recent, now, true);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map((row) => row.fresh)).toEqual(rows.map((_, index) => index === 0));
  });

  it("address each note as an object", () => {
    expect(noteRows(detail, now, false)[0]?.address).toBe(`memora://note/${noteIds[0]}`);
  });

  // Main chooses the notes (the current notes made from the tree, the strip's count): the page
  // restates no part of that rule, so the list is as long as the detail's notes.
  it("list every note the detail holds, one row each", () => {
    expect(noteRows(detail, now, false)).toHaveLength(detail.atomicNotes.length);
  });

  it("fall back to the page or the passage when the text has fewer than two sections", () => {
    const [document] = detail.documents;
    const plain = {
      ...detail,
      documents: [
        { ...document!, canonicalMarkdown: "# Title\n\nBody.\n", chunks: document!.chunks }
      ]
    };
    const sections = noteRows(plain, now, false).map((row) => row.section);
    expect(sections).toContainEqual({ kind: "page", page: 9 });
    expect(sections).toContainEqual({ kind: "passage", index: 1 });
    expect(sections.some((section) => section?.kind === "heading")).toBe(false);
  });

  it("list the notes of the source's parts as its own, the part named as their section", () => {
    const rows = noteRows(detail, now, false, new Map([[sourcePart.id, sourcePart.title]]));
    expect(rows.map((row) => row.id)).toEqual(noteIds);
    expect(rows.slice(5).map((row) => row.section)).toEqual([
      { kind: "heading", title: sourcePart.title },
      { kind: "heading", title: sourcePart.title }
    ]);
    // A part whose title is not read yet gives no section, never a guess.
    expect(noteRows(detail, now, false)[5]?.section).toBeNull();
    expect(noteParts(detail)).toEqual([sourcePart.id]);
  });

  it("say where a note rests: its section first, in words", () => {
    const sections = noteRows(detail, now, false).map((row) => row.section);
    expect(sections).toContainEqual({ kind: "heading", title: "Introduction" });
    expect(sections).toContainEqual({ kind: "heading", title: "Medellín" });
    expect(sectionWords({ kind: "heading", title: "Medellín" }, pt)).toBe("seção Medellín");
    expect(sectionWords({ kind: "heading", title: "Medellín" }, en)).toBe("section Medellín");
    expect(sectionWords({ kind: "page", page: 9 }, pt)).toBe("p.\u00a09");
    expect(sectionWords({ kind: "passage", index: 3 }, pt)).toBe("trecho 3");
    expect(sectionWords({ kind: "passage", index: 3 }, en)).toBe("passage 3");
  });
});

describe("the meta line", () => {
  const detail = sourceFixture(now);

  it("lists the type, the authors with the year, the venue, the length and when it was added", () => {
    expect(metaItems(detail, now, en)).toEqual([
      "Academic paper",
      "R. Andrade and L. Quispe (2023)",
      "Journal of Urban Studies, vol. 12",
      "24 pages",
      expect.stringMatching(/^added (today|yesterday), /u)
    ]);
  });

  it("speaks pt-BR with no English word in it", () => {
    const items = metaItems(detail, now, pt);
    expect(items[0]).toBe("Artigo acadêmico");
    expect(items[1]).toContain(" e ");
    expect(items[2]).toContain("v. 12");
    expect(items[3]).toBe("24 páginas");
    expect(items.join(" ")).not.toMatch(/\bpages\b|\band\b|added/u);
    expect(items[4]).toMatch(/^adicionada (hoje|ontem), /u);
  });

  it("leaves out what the descriptor does not say, never a placeholder", () => {
    const bare = { ...detail, metadata: {}, history: [] };
    expect(metaItems(bare, now, en)).toEqual(["Academic paper"]);
  });

  it("finds when the source was added in its oldest stored version", () => {
    const older = {
      ...detail,
      history: [
        { id: uuid(1), title: "x", createdAt: "2026-11-10T08:00:00.000Z", isCurrent: false },
        { id: uuid(2), title: "x", createdAt: "2026-11-12T08:00:00.000Z", isCurrent: true }
      ]
    };
    expect(addedAt(older)).toBe("2026-11-10T08:00:00.000Z");
    expect(addedAt({ ...detail, history: [] })).toBeNull();
  });

  it("words the day: today, yesterday, or the date", () => {
    const at = (day: number) => new Date(2026, 10, day, 9, 12).toISOString();
    expect(addedWords(at(12), now, "pt-BR", pt)).toMatch(/^adicionada hoje, 09:12$/u);
    expect(addedWords(at(11), now, "pt-BR", pt)).toMatch(/^adicionada ontem, 09:12$/u);
    // The app's one date, as the note and the topic write it (gate U2, 11-17: "12 de nov.").
    expect(addedWords(at(3), now, "pt-BR", pt)).toMatch(/^adicionada em 3\snov$/u);
    expect(addedWords(new Date(2025, 10, 3, 9, 12).toISOString(), now, "pt-BR", pt)).toMatch(
      /^adicionada em 3\snov\s2025$/u
    );
  });

  it("names authors with a list and 'et al.' from the fourth", () => {
    expect(creatorsText([], "en", en)).toBe("");
    expect(creatorsText(["A"], "en", en)).toBe("A");
    expect(creatorsText(["A", "B", "C"], "pt-BR", pt)).toBe("A, B e C");
    expect(creatorsText(["A", "B", "C", "D"], "en", en)).toBe("A et al.");
  });
});

describe("a sentence around a token", () => {
  it("splits at the token and says nothing when it is missing", () => {
    expect(splitSentence("one {key} two", "{key}")).toEqual(["one ", " two"]);
    expect(splitSentence("none", "{key}")).toBeNull();
  });
});

describe("deleting the source: what the confirmation counts", () => {
  const detail = sourceFixture(now);
  const note = (over: Record<string, unknown>) => ({ ...detail.atomicNotes[0]!, ...over });

  it("counts the notes the Notes tab lists, the passages of the text and the connections", () => {
    const plan = deletePlan(detail, false);
    // The connections and the suggestions apart, as the Conexões tab behind the dialog counts them
    // ("Conexões 1 · 1 sugestão"; gate U2, the interactions' first reading: the dialog said "2").
    expect(plan).toEqual({
      title: detail.title,
      notes: 7,
      editedNotes: 0,
      keptNotes: 0,
      passages: 4,
      connections: 1,
      suggestions: 1,
      generating: false
    });
  });

  it("counts the current notes the source owns and leaves out what the deletion keeps or never lists", () => {
    const plan = deletePlan(
      {
        ...detail,
        atomicNotes: [
          note({ id: uuid(901) }),
          note({ id: uuid(902), status: "rejected" }),
          // An earlier version goes too, but the page never lists it: it is not a note to name.
          note({ id: uuid(903), supersessionStatus: "superseded" }),
          note({ id: uuid(904), ownership: "knowledge" }),
          note({ id: uuid(905), humanProtected: true }),
          // Made from one of its parts (main lists the tree's notes): the part goes with the source.
          note({ id: uuid(906), sourceItemId: uuid(777) })
        ]
      },
      true
    );
    expect(plan).toMatchObject({ notes: 3, editedNotes: 1, keptNotes: 1, generating: true });
  });

  it("counts only the connections of the notes that go, not the ones of question notes that stay", () => {
    const owned = note({ id: uuid(911) });
    const asked = note({ id: uuid(912), ownership: "knowledge" });
    const other = uuid(913);
    const relation = (id: number, from: string, to: string) => ({
      ...detail.relations[0]!,
      id: uuid(id),
      sourceAtomicNoteId: from,
      targetAtomicNoteId: to
    });
    const plan = deletePlan(
      {
        ...detail,
        atomicNotes: [owned, asked],
        relations: [
          relation(921, owned.id, other),
          relation(922, other, owned.id),
          relation(923, asked.id, other),
          relation(924, other, asked.id),
          relation(925, asked.id, other)
        ]
      },
      false
    );
    expect(plan).toMatchObject({ notes: 1, keptNotes: 1, connections: 2, suggestions: 0 });
  });

  it("names no connection when the source owns no note, only a question note with relations", () => {
    const asked = note({ id: uuid(931), ownership: "knowledge" });
    const other = uuid(932);
    const plan = deletePlan(
      {
        ...detail,
        atomicNotes: [asked],
        relations: [1, 2, 3].map((n) => ({
          ...detail.relations[0]!,
          id: uuid(940 + n),
          sourceAtomicNoteId: asked.id,
          targetAtomicNoteId: other
        }))
      },
      false
    );
    expect(plan).toMatchObject({ notes: 0, connections: 0, suggestions: 0, keptNotes: 1 });
    expect(nothingMade(plan, { status: "ready", children: 0 })).toBe(true);
  });

  it("is available, or waits for a deletion or a request in flight, with its reason", () => {
    expect(deleteAvailability({ deleting: false, starting: false })).toEqual({ enabled: true });
    expect(deleteAvailability({ deleting: true, starting: false })).toEqual({
      enabled: false,
      reason: "busy"
    });
    expect(deleteAvailability({ deleting: false, starting: true })).toEqual({
      enabled: false,
      reason: "busy"
    });
  });

  it("lists what goes, in words, with the one form for a count of one", () => {
    const plan = {
      ...deletePlan(detail, false),
      editedNotes: 3,
      passages: 1,
      connections: 1,
      suggestions: 0
    };
    const lines = goesLines(plan, { status: "ready", children: 3 }, en);
    expect(lines.map((line) => line.id)).toEqual([
      "notes",
      "edited",
      "passages",
      "connections",
      "parts",
      "files"
    ]);
    expect(lines.map((line) => line.text)).toEqual([
      "7 notes made from it",
      "3 of them you edited",
      "1 passage of its text",
      "1\u00a0connection between its notes and other notes",
      "3 parts inside it, with their notes and passages",
      "Its summary, its search index and the copies the app stored for it; if an Obsidian vault is connected, also the files the app wrote there for it and its notes"
    ]);
    const one = goesLines(
      { ...plan, notes: 1, editedNotes: 1 },
      { status: "ready", children: 1 },
      en
    );
    expect(one[0]?.text).toBe("1 note made from it");
    // Connections and suggestions in the app's one wording, a part that is 0 left out.
    const links = (connections: number, suggestions: number) =>
      goesLines({ ...plan, connections, suggestions }, { status: "ready", children: 0 }, pt).find(
        (line) => line.id === "connections"
      )?.text;
    expect(links(1, 1)).toBe("1\u00a0conexão · 1\u00a0sugestão entre as notas dela e outras notas");
    expect(links(0, 2)).toBe("2\u00a0sugestões entre as notas dela e outras notas");
    expect(links(3, 0)).toBe("3\u00a0conexões entre as notas dela e outras notas");
    expect(links(0, 0)).toBeUndefined();
    expect(one[1]?.text).toBe("1 of them you edited");
    expect(one.find((line) => line.id === "parts")?.text).toBe(
      "1 part inside it, with its notes and passages"
    );
  });

  it("says nothing was made when there is no note, no connection and no part", () => {
    const plan = {
      ...deletePlan(detail, false),
      notes: 0,
      editedNotes: 0,
      connections: 0,
      suggestions: 0
    };
    expect(nothingMade(plan, { status: "ready", children: 0 })).toBe(true);
    expect(nothingMade({ ...plan, suggestions: 1 }, { status: "ready", children: 0 })).toBe(false);
    expect(nothingMade(plan, { status: "ready", children: 2 })).toBe(false);
    expect(nothingMade(plan, { status: "loading" })).toBe(false);
    expect(nothingMade(plan, { status: "error" })).toBe(false);
    const lines = goesLines(plan, { status: "ready", children: 0 }, en);
    expect(lines.map((line) => line.id)).toEqual(["none", "passages", "files"]);
  });

  it("marks the parts line while they are counted, and words it generally when they cannot be", () => {
    const plan = deletePlan(detail, false);
    const counting = goesLines(plan, { status: "loading" }, en).find((line) => line.id === "parts");
    expect(counting).toEqual({
      id: "parts",
      text: "Counting the parts inside it",
      counting: true
    });
    const unknown = goesLines(plan, { status: "error" }, en).find((line) => line.id === "parts");
    expect(unknown?.text).toBe("Any parts inside it, with their notes and passages");
    expect(unknown?.counting).toBeUndefined();
  });

  it("adds the line that says a run in progress stops", () => {
    const plan = deletePlan(detail, true);
    expect(goesLines(plan, { status: "ready", children: 0 }, en).at(-1)).toEqual({
      id: "running",
      text: "Notes still being made stop now"
    });
  });

  it("says what stays, with the question notes first when there are any", () => {
    // T243 V10: the topics and the original file, saying only what main guarantees.
    // - Topics: the deletion's transaction deletes no topic; the placements of the deleted notes
    //   go by cascade and `topicHooks.itemsRemoved` marks their topics for repair
    //   (apps/desktop/src/main/services/source-deletion-service.ts:312-314). The repair enqueues the
    //   sweep that restores the statistics and a rebalance (main/services/topic-tree/
    //   topic-triggers.ts:104-122). The rebalance MAY merge a leaf below `leaf.min`, an empty one
    //   included, into a sibling or its parent, retiring it with a redirect
    //   (`topics.retired_at`; packages/domain/src/topic-tree/repair.ts:309-312 and
    //   operations.ts:218-222): a soft candidate, under the acceptance test, budgets and the
    //   protection of the person's topics, so nothing promises it happens ("pode"). An EMPTY leaf
    //   is not joined to anything: it merges into its parent with no item to move, an operation
    //   of kind "dissolve" (operations.ts:205-222, 247), so the line says it is dissolved.
    // - Files: `removeFiles` deletes the app's own copies (its assets folder, the upload copies)
    //   and, when an Obsidian vault is set, the files the app manages there for this source, its
    //   documents and its notes (source-deletion-service.ts:382-395, `obsidian_sync_files`, read
    //   at :128-136). The page does not read the settings, so the vault is said as a condition.
    //   What goes is under "Vai junto" (T243 r3, c1): "Fica" holds only what stays.
    const rest = [
      "Your other sources and notes",
      "The topics: none is deleted now; later, the automatic reorganization may dissolve one left empty and merge one left with few notes into another",
      "The original file on your computer"
    ];
    expect(staysLines(deletePlan(detail, false), en)).toEqual(rest);
    expect(staysLines({ ...deletePlan(detail, false), keptNotes: 2 }, en)).toEqual([
      "2 notes written from your questions, with their evidence",
      ...rest
    ]);
    expect(staysLines({ ...deletePlan(detail, false), keptNotes: 1 }, pt)[0]).toBe(
      "1 nota escrita a partir das suas perguntas, com a evidência dela"
    );
    // The removals are under "Vai junto": the app's stored copies and its own files in a vault.
    const files = goesLines(deletePlan(detail, false), { status: "ready", children: 0 }, pt).find(
      (line) => line.id === "files"
    );
    expect(files?.text).toBe(
      "O resumo, o índice de busca e as cópias que o app guardou desta fonte; se um cofre do Obsidian estiver ligado, também os arquivos que o app escreveu lá para ela e as notas dela"
    );
    for (const language of ["en", "pt-BR", "es", "fr", "it"])
      expect(
        staysLines(deletePlan(detail, false), createTranslator(language)).join(" "),
        `${language}: nothing removed under "Fica"`
      ).not.toMatch(/Obsidian/u);
  });

  it("is worded in every locale the app ships", () => {
    for (const language of ["en", "pt-BR", "es", "fr", "it"]) {
      const translate = createTranslator(language);
      const lines = goesLines(
        { ...deletePlan(detail, true), editedNotes: 1, keptNotes: 1 },
        { status: "ready", children: 2 },
        translate
      );
      for (const line of lines)
        expect(line.text, `${language} ${line.id}`).not.toMatch(/sourcePage\./u);
    }
  });
});

describe("what an update of the notes does, counted as main does it (T243)", () => {
  it("archives this source's own generated notes and keeps the approved and edited ones", () => {
    const detail = sourceFixture(now);
    // Seven notes: five made from the source itself, two from its part (left alone by the update).
    expect(notesUpdateCounts(detail)).toEqual({ archived: 5, kept: 0, others: 2 });
    const notes = detail.atomicNotes.map((note, index) =>
      index === 0
        ? { ...note, status: "approved" as const }
        : index === 1
          ? { ...note, humanProtected: true }
          : index === 2
            ? { ...note, ownership: "knowledge" as const }
            : index === 3
              ? { ...note, status: "pending_review" as const }
              : index === 5
                ? { ...note, status: "approved" as const }
                : note
    );
    // Kept: the approved and the edited one; archived: the pending and the plain active ones; the
    // knowledge-owned note is neither; the part's approved note is not this update's.
    expect(notesUpdateCounts({ ...detail, atomicNotes: notes })).toEqual({
      archived: 2,
      kept: 2,
      others: 3
    });
  });
});
