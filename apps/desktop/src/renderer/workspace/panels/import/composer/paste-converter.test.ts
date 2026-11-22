import { DOMParser } from "linkedom";
import { describe, expect, it } from "vitest";

import { composerConfig } from "./composer-config";
import { htmlToMarkdown, pasteOrigin, pastePlan } from "./paste-converter";

// The fixtures are read from the disk (the renderer's types know no Node module by name).
const { readFileSync } = (
  globalThis as unknown as {
    process: {
      getBuiltinModule(id: "node:fs"): { readFileSync(path: URL, encoding: "utf8"): string };
    };
  }
).process.getBuiltinModule("node:fs");
const fixture = (name: string) =>
  readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");
const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html") as unknown as Document;
const convert = (name: string) => htmlToMarkdown(fixture(name), parse)!;

describe("the paste converter", () => {
  it("tells where a clipboard came from", () => {
    expect(pasteOrigin(fixture("word.html"))).toBe("word");
    expect(pasteOrigin(fixture("google-docs.html"))).toBe("googleDocs");
    expect(pasteOrigin(fixture("web-page.html"))).toBe("web");
  });

  it("converts a web page: headings, emphasis, links, nested lists, quote, code, rule, table, tasks", () => {
    const { markdown, origin } = convert("web-page.html");
    expect(origin).toBe("web");
    expect(markdown).toContain("# Memória de trabalho e atenção");
    expect(markdown).toContain("## O modelo de Baddeley e Hitch (1974)");
    expect(markdown).toContain(
      "A **memória de trabalho** mantém e manipula, por _alguns segundos_"
    );
    expect(markdown).toContain("[modelo de Baddeley](https://example.org/baddeley)");
    // A script link keeps its words, never its address.
    expect(markdown).toContain("e este link perigoso.");
    expect(markdown).not.toContain("javascript:");
    expect(markdown).toContain(
      "- **Executivo central**: dirige a atenção.\n  - não tem capacidade própria de armazenar\n  - coordena os outros componentes"
    );
    expect(markdown).toContain("- ~~Memória icônica~~ (não faz parte do modelo)");
    expect(markdown).toContain("1. Ler o capítulo 3\n2. Resumir os experimentos");
    expect(markdown).toContain("> Sete, mais ou menos dois.");
    expect(markdown).toContain("```\nspan = len(sequência_lembrada)\n```");
    expect(markdown).toContain("---");
    expect(markdown).toContain(
      "| Medida | Valor típico | Fonte |\n| --- | --- | --- |\n| Itens | 7 ± 2 | Miller, 1956 |\n| Blocos | 4 ± 1 | Cowan, 2001 |"
    );
    expect(markdown).toContain("- [x] revisar as notas\n- [ ] marcar a prova");
  });

  it("drops images, scripts, styles and frames, so nothing is fetched or run", () => {
    for (const name of ["web-page.html", "word.html", "google-docs.html"]) {
      const { markdown } = convert(name);
      expect(markdown, name).not.toMatch(
        /!\[|<img|pixel\.gif|clip_image|googleusercontent|<script|cookie|evil\.example|ads\.example|font:16px|MsoNormal/u
      );
    }
  });

  it("converts Word's list paragraphs into nested lists and keeps its table and emphasis", () => {
    const { markdown, origin } = convert("word.html");
    expect(origin).toBe("word");
    expect(markdown).toContain("# Aula 7 — Memória de trabalho");
    expect(markdown).toContain(
      "Prof.ª Helena Duarte · **Psicologia Cognitiva II** · _12 de novembro_"
    );
    expect(markdown).toContain(
      "- **Alça fonológica**: sons\n  - repetição subvocal\n- Executivo central"
    );
    expect(markdown).toContain(
      "1. Ler o capítulo 3\n2. Trazer [os exercícios](https://example.org/exercicios)"
    );
    expect(markdown).toContain("| **Medida** | **Valor** |\n| --- | --- |\n| Itens | 7 ± 2 |");
    // Word's bullet glyphs never reach the text.
    expect(markdown).not.toMatch(/^[-\s]*[·o§]\s/mu);
  });

  it("converts a Google Docs copy without making it all bold, with its nested list and checklist", () => {
    const { markdown, origin } = convert("google-docs.html");
    expect(origin).toBe("googleDocs");
    expect(markdown.startsWith("# Aula 7 — Memória de trabalho e atenção")).toBe(true);
    expect(markdown).toContain(
      "A memória de trabalho é o sistema que **mantém e manipula**_, por alguns segundos_."
    );
    expect(markdown).toContain(
      "- **Executivo central**: dirige a atenção.\n  - não tem capacidade própria de armazenar"
    );
    expect(markdown).toContain("- [x] ~~revisar as notas~~\n- [ ] marcar a prova");
    expect(markdown).toContain("[Cowan, 2001](https://example.org/cowan)");
    expect(markdown).toContain(
      "| **Medida** | **Valor típico** |\n| --- | --- |\n| Blocos | 4 ± 1 |"
    );
  });

  it("pastes plain text above the HTML size it converts while typing", () => {
    expect(pastePlan("")).toEqual({ kind: "plain" });
    expect(pastePlan("<p>a</p>")).toEqual({ kind: "convert" });
    expect(pastePlan(`<p>${"a".repeat(composerConfig.plainPasteHtmlBytes)}</p>`)).toEqual({
      kind: "large"
    });
  });

  it("stores what was pasted without a backslash the source did not have", () => {
    const html = [
      "<p>snake_case [1] e 2 * 3 = 6, __init__ e *ênfase literal*</p>",
      "<p># não é um título</p>",
      "<p>- não é um item</p>",
      "<p>&gt; não é uma citação</p>",
      "<p>1. não é uma lista</p>",
      "<p>Como mostra Cowan [1], o limite é 4 ± 1 (ver [2]).</p>",
      "<p>caminho C:\\pasta\\arquivo</p>"
    ].join("");
    const { markdown } = htmlToMarkdown(html, parse)!;
    expect(markdown).toContain("snake_case [1] e 2 * 3 = 6, __init__ e *ênfase literal*");
    for (const line of [
      "# não é um título",
      "- não é um item",
      "> não é uma citação",
      "1. não é uma lista",
      "Como mostra Cowan [1], o limite é 4 ± 1 (ver [2]).",
      "caminho C:\\pasta\\arquivo"
    ])
      expect(markdown).toContain(line);
    // The only backslashes are the two the source wrote.
    expect(markdown.match(/\\/gu)).toHaveLength(2);
    for (const name of ["web-page.html", "word.html", "google-docs.html"])
      expect(convert(name).markdown, name).not.toContain("\\");
  });

  it("keeps only the links the preview opens: an e-mail address keeps its words", () => {
    const { markdown } = htmlToMarkdown(
      '<p><a href="mailto:helena@example.org">Helena</a>, <a href="https://example.org/a">a</a>, <a href="ftp://example.org/b">b</a> e <a href="file:///etc/passwd">c</a>.</p>',
      parse
    )!;
    expect(markdown).toBe("Helena, [a](https://example.org/a), b e c.");
  });

  it("flattens a table nested in a cell to its text, in time linear in its depth", () => {
    const nested = (depth: number): string =>
      depth === 0
        ? "<table><tr><td>folha</td><td>x</td></tr></table>"
        : `<table><tr><td>nível ${depth}</td><td>${nested(depth - 1)}</td></tr></table>`;
    const { markdown } = htmlToMarkdown(nested(6), parse)!;
    expect(markdown).toBe(
      "| nível 6 | nível 5 nível 4 nível 3 nível 2 nível 1 folha x |\n| --- | --- |"
    );
    // Twice the depth costs about twice the time; the old per-cell conversion cost 2^6 = 64 times
    // more. A ratio, not a clock, and each depth's best of several rounds, so a loaded machine's
    // pauses do not count; the bound (16) sits far from both the fixed cost and the old 64.
    const best = (depth: number) => {
      const html = nested(depth);
      let fastest = Number.POSITIVE_INFINITY;
      for (let round = 0; round < 12; round += 1) {
        const start = performance.now();
        for (let repeat = 0; repeat < 5; repeat += 1) htmlToMarkdown(html, parse);
        fastest = Math.min(fastest, performance.now() - start);
      }
      return fastest;
    };
    best(6);
    const ratio = best(12) / Math.max(best(6), 0.001);
    expect(ratio).toBeLessThan(16);
  });

  it("hands a 1 MB clipboard to plain paste, and converts a large one on request", () => {
    const lecture = fixture("lecture.txt");
    const paragraphs = lecture
      .split("\n")
      .map((line: string) => `<p>${line}</p>`)
      .join("");
    let big = "";
    while (big.length < 1024 * 1024) big += paragraphs;
    expect(pastePlan(big)).toEqual({ kind: "large" });
    // "Converter formatação" converts what plain paste left (a quarter of it keeps the test quick).
    const converted = htmlToMarkdown(big.slice(0, big.length / 4), parse);
    expect(converted?.markdown).toContain("## O modelo de Baddeley e Hitch (1974)");
  });
});
