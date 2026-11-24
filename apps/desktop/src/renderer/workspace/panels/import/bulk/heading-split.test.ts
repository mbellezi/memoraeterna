import { describe, expect, it } from "vitest";

import { countTextWords, headingsOf, splitByHeadings } from "./heading-split";

describe("countTextWords (T243)", () => {
  it("counts the text under the titles, never a heading's words or marks, at any level", () => {
    expect(countTextWords("# Um título longo\nDuas palavras.")).toBe(2);
    expect(countTextWords("Título\n===\nTrês palavras aqui.\n\n## Sub\nmais")).toBe(4);
    // A heading inside fenced code is the code's text: counted with the fence's lines.
    expect(countTextWords("```\n# código\n```")).toBe(4);
    expect(countTextWords("")).toBe(0);
  });
});

describe("splitByHeadings", () => {
  it("cuts at the shallowest level that makes two parts, keeping each heading with its text", () => {
    const text = "# Um\nTexto um.\n\n## Um ponto um\nMais.\n\n# Dois\nTexto dois.";
    const split = splitByHeadings(text);
    expect(split.levels).toEqual([1, 2]);
    expect(split.level).toBe(1);
    expect(split.parts.map((part) => [part.heading, part.text])).toEqual([
      ["Um", "# Um\nTexto um.\n\n## Um ponto um\nMais."],
      ["Dois", "# Dois\nTexto dois."]
    ]);
    // The words under the titles only (T243): "Texto um." and "Mais.", never "## Um ponto um".
    expect(split.parts[0]?.words).toBe(3);
  });

  it("falls to a deeper level when the shallowest has one heading (a book's title over its chapters)", () => {
    const text = "# O livro\n\n## Capítulo 1\nA.\n\n## Capítulo 2\nB.";
    const split = splitByHeadings(text);
    expect(split.level).toBe(2);
    // The book's title is the text before the first cut: kept apart, never a part.
    // A lead that is only a title is kept (it holds something) with no words of text (T243).
    expect(split.lead).toEqual({ text: "# O livro", words: 0 });
    expect(split.parts.map((part) => part.heading)).toEqual(["Capítulo 1", "Capítulo 2"]);
  });

  it("cuts at a chosen level; a shallower heading opens the part after it, never closes one", () => {
    const text = "# Parte I\n## A\na\n## B\nb\n\n# Parte II\n\n## C\nc";
    const split = splitByHeadings(text, 2);
    expect(split.lead?.text).toBe("# Parte I");
    expect(split.parts.map((part) => [part.heading, part.text])).toEqual([
      ["A", "## A\na"],
      ["B", "## B\nb"],
      ["C", "# Parte II\n\n## C\nc"]
    ]);
    expect(splitByHeadings(text, 1).parts.map((part) => part.heading)).toEqual([
      "Parte I",
      "Parte II"
    ]);
  });

  it("never cuts at a heading inside fenced code", () => {
    const text = "# Um\n```md\n# não é título\n```\n~~~\n# nem este\n~~~\n# Dois\nfim";
    const split = splitByHeadings(text);
    expect(split.parts.map((part) => part.heading)).toEqual(["Um", "Dois"]);
    expect(split.parts[0]?.text).toContain("# não é título");
  });

  it("keeps the text before the first heading apart, with its words", () => {
    const split = splitByHeadings("Uma nota antes.\nOutra linha.\n\n# Um\nA\n# Dois\nB");
    expect(split.lead).toEqual({ text: "Uma nota antes.\nOutra linha.", words: 5 });
    expect(split.parts).toHaveLength(2);
  });

  it("reads Setext headings, and not a list item or a rule after a paragraph", () => {
    const text = "Um\n===\nTexto.\n\nDois\n---\nMais.\n\n- item\n---\n";
    expect(headingsOf(text).map((heading) => [heading.text, heading.level])).toEqual([
      ["Um", 1],
      ["Dois", 2]
    ]);
  });

  it("a text with no heading is all lead and no part", () => {
    const split = splitByHeadings("Só um texto corrido.");
    expect(split.level).toBeNull();
    expect(split.parts).toEqual([]);
    expect(split.lead?.words).toBe(4);
  });

  it("an empty heading mark is no heading", () => {
    expect(headingsOf("#\n# Um\n#   ").map((heading) => heading.text)).toEqual(["Um"]);
  });

  it("the parts' texts and the lead hold every word pasted (nothing lost by the cut)", () => {
    const text = "Antes.\n# Um\nA b c.\n## Sub\nD.\n# Dois\nE f.";
    const split = splitByHeadings(text);
    const joined = [split.lead?.text ?? "", ...split.parts.map((part) => part.text)].join("\n");
    expect(joined.replace(/\s+/gu, " ").trim()).toBe(text.replace(/\s+/gu, " ").trim());
  });
});
