import { describe, expect, it } from "vitest";

import { initialValues } from "../descriptor-values";
import { detailFields } from "../field-registry";
import {
  carryPlan,
  carrySourceOf,
  composerKinds,
  filledDetails,
  fieldList,
  isSaveAnotherKey,
  isYouTubeUrl,
  liveTitle,
  loneLink,
  saveGate,
  undoCarry
} from "./composer-model";
import { composerSession } from "./composer-session";

describe("the live title", () => {
  it("follows the first non-empty line and drops a heading's marks", () => {
    expect(liveTitle("")).toBe("");
    expect(liveTitle("\n\n  \nSábado, chuva o dia todo.\n\nDepois")).toBe(
      "Sábado, chuva o dia todo."
    );
    expect(liveTitle("# Aula 7 — Memória de trabalho #\ntexto")).toBe(
      "Aula 7 — Memória de trabalho"
    );
    expect(liveTitle("### Seção")).toBe("Seção");
  });

  it("is capped at a word boundary and reads only the first line of a long text", () => {
    const long = `${"palavra ".repeat(40)}\n${"x".repeat(1024 * 1024)}`;
    const title = liveTitle(long);
    expect(title.length).toBeLessThanOrEqual(160);
    expect(title.endsWith("palavra")).toBe(true);
  });
});

describe("save gating", () => {
  const today = initialValues("DailyNote", new Date("2026-11-22T12:00:00Z"));
  it.each([
    ["PersonalNote", {}, "", false, "text"],
    ["PersonalNote", { title: "Nota" }, "Nota", true, null],
    ["WebArticle", { title: "Página" }, "Página", true, null],
    ["Video", { title: "Vídeo" }, "Vídeo", true, null],
    ["StandaloneArticle", { title: "Artigo" }, "Artigo", true, null],
    ["GenericDocument", { title: "Texto" }, "Texto", true, null],
    ["DailyNote", { ...today, title: "Hoje" }, "Hoje", true, null],
    ["DailyNote", { title: "Hoje", noteDate: "" }, "Hoje", false, "fields"],
    ["PeriodicalIssue", { title: "Nº 12", publicationTitle: "" }, "", false, "fields"],
    ["PeriodicalIssue", { title: "Nº 12", publicationTitle: "Piauí" }, "", true, null],
    // A container may be saved with its record alone.
    ["Book", { title: "O Alienista" }, "", true, null]
  ] as const)("%s %j with %j: ready %s", (kind, values, text, ready, reason) => {
    const gate = saveGate({ kind, values, text });
    expect(gate.ready).toBe(ready);
    expect(gate.reason).toBe(reason);
  });

  it("defaults a daily note's date to today", () => {
    expect(today.noteDate).toBe("2026-11-22");
  });

  it("waits for every part when a container is written part by part", () => {
    expect(
      saveGate({
        kind: "Book",
        values: { title: "Livro" },
        text: "",
        partsMode: true,
        partsReady: false
      }).reason
    ).toBe("parts");
  });

  it("never offers a kind that needs a parent", () => {
    expect(composerKinds).not.toContain("BookChapter");
    expect(composerKinds).not.toContain("DocumentSection");
  });
});

describe("links", () => {
  it("knows a lone link and a YouTube link", () => {
    expect(loneLink("  https://example.org/a?b=1  ")).toBe("https://example.org/a?b=1");
    expect(loneLink("veja https://example.org")).toBeNull();
    expect(isYouTubeUrl("https://www.youtube.com/watch?v=abc")).toBe(true);
    expect(isYouTubeUrl("https://youtu.be/abc")).toBe(true);
    expect(isYouTubeUrl("https://vimeo.com/1")).toBe(false);
    expect(isYouTubeUrl("not a link")).toBe(false);
  });
});

describe("the Detalhes summary", () => {
  it("counts the fields that hold a value, never the language nobody chose", () => {
    const fields = detailFields("PersonalNote");
    const baseline = initialValues("PersonalNote");
    expect(filledDetails(fields, baseline, baseline)).toBe(0);
    expect(filledDetails(fields, { ...baseline, tags: "memória" }, baseline)).toBe(1);
    expect(
      filledDetails(fields, { ...baseline, tags: "memória", language: "pt-BR" }, baseline)
    ).toBe(2);
  });
});

describe("Repetir da anterior: the carry rule", () => {
  const previous = carrySourceOf("Aula 6 — Codificação e recuperação", {
    title: "Aula 6 — Codificação e recuperação",
    creators: "author: Helena Duarte",
    tags: "psicologia, memória",
    language: "pt-BR",
    context: "Anotações da aula.",
    description: "Uma descrição que não se repete",
    url: "https://example.org"
  });

  it("keeps only the carry fields of a saved source", () => {
    expect(previous?.values).toEqual({
      creators: "author: Helena Duarte",
      tags: "psicologia, memória",
      language: "pt-BR",
      context: "Anotações da aula."
    });
    expect(carrySourceOf("Sem detalhes", { title: "Sem detalhes", language: "und" })).toBeNull();
  });

  it.each([
    [
      "fills every empty carry field",
      "PersonalNote",
      { language: "und" },
      ["creators", "language", "tags", "context"]
    ],
    [
      "keeps a typed value",
      "PersonalNote",
      { language: "und", tags: "atenção" },
      ["creators", "language", "context"]
    ],
    [
      "skips a field the kind lacks (context belongs to a personal note)",
      "WebArticle",
      { language: "und" },
      ["creators", "language", "tags"]
    ],
    [
      "is absent when no carry field is empty",
      "PersonalNote",
      { creators: "x", language: "en", tags: "y", context: "z" },
      null
    ]
  ] as const)("%s", (_name, kind, values, fields) => {
    const plan = carryPlan(kind, values, previous);
    expect(plan?.fields ?? null).toEqual(fields);
  });

  it("is absent with no saved source holding a carry value", () => {
    expect(carryPlan("PersonalNote", { language: "und" }, null)).toBeNull();
  });

  it("Desfazer empties exactly the filled fields", () => {
    const values = { language: "und", tags: "atenção" };
    const plan = carryPlan("PersonalNote", values, previous)!;
    const filled = { ...values, ...plan.values };
    expect(undoCarry(filled, plan)).toEqual({
      ...values,
      creators: "",
      language: "und",
      context: ""
    });
  });

  it("names the fields as one list in the person's language", () => {
    expect(fieldList("pt-BR", ["autoria", "tags", "idioma", "contexto"])).toBe(
      "autoria, tags, idioma e contexto"
    );
    expect(fieldList("en", ["creators", "tags"])).toBe("creators and tags");
  });

  it("remembers the last source saved in the session, nothing stored", () => {
    composerSession.reset();
    composerSession.saved({
      id: "s1",
      title: "Aula 6",
      values: { creators: "author: Helena Duarte", language: "pt-BR" }
    });
    expect(composerSession.get()).toMatchObject({
      count: 1,
      last: { id: "s1", title: "Aula 6" },
      carry: { title: "Aula 6" }
    });
    composerSession.reset();
  });
});

describe("keys", () => {
  const key = { key: "Enter", metaKey: true, ctrlKey: false, altKey: false };
  it("tells ⌘⇧↵ from ⌘↵ and stays silent in an IME composition", () => {
    expect(isSaveAnotherKey({ ...key, shiftKey: true })).toBe(true);
    expect(isSaveAnotherKey({ ...key, shiftKey: false })).toBe(false);
    expect(isSaveAnotherKey({ ...key, shiftKey: true, isComposing: true })).toBe(false);
  });
});
