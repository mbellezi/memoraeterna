import { describe, expect, it } from "vitest";

import {
  normalizeFormulaLatex,
  resolveFormulaTokens,
  undecodedFormulaMarkdown
} from "./formula-ocr.js";
import { ConversionRouter } from "./conversion-router.js";
import type { DoclingClient } from "./docling-client.js";
import { sha256 } from "./markdown-normalizer.js";
import type { MarkdownConversionResult } from "./types.js";

describe("normalizeFormulaLatex", () => {
  it("removes the wrappings models put around the LaTeX", () => {
    expect(normalizeFormulaLatex("```latex\nh'(M) = \\frac{a}{b}\n```")).toBe(
      "h'(M) = \\frac{a}{b}"
    );
    expect(normalizeFormulaLatex("$$x^2 + y^2$$")).toBe("x^2 + y^2");
    expect(normalizeFormulaLatex("\\[ E = mc^2 \\]")).toBe("E = mc^2");
    expect(normalizeFormulaLatex("$\\alpha$")).toBe("\\alpha");
    expect(normalizeFormulaLatex("  a = b \\tag{34}  ")).toBe("a = b \\tag{34}");
    expect(normalizeFormulaLatex("\\vec{E}_0e^{-i\\omega t}】【。")).toBe(
      "\\vec{E}_0e^{-i\\omega t}"
    );
  });

  it("keeps two inline pieces as they are", () => {
    expect(normalizeFormulaLatex("$a$ + $b$")).toBe("$a$ + $b$");
  });

  it("refuses an empty answer, a runaway and a decoding loop", () => {
    expect(normalizeFormulaLatex("   ")).toBeNull();
    expect(normalizeFormulaLatex("```latex\n```")).toBeNull();
    expect(normalizeFormulaLatex("x".repeat(4_001))).toBeNull();
    expect(normalizeFormulaLatex(`f = ${"\\intertext{ a s a t h a p s } ".repeat(20)}`)).toBeNull();
  });
});

function result(
  markdown: string,
  extra: Partial<MarkdownConversionResult> = {}
): MarkdownConversionResult {
  return {
    status: "converted",
    markdown,
    contentHash: sha256(markdown),
    blocks: [],
    assets: [],
    engine: "docling",
    engineVersion: "2.111.0",
    profile: "standard",
    options: { maxPages: 5, formulaImages: { directory: "/tmp/x", limit: 10 } },
    warnings: [],
    quality: {},
    metadata: {},
    ...extra
  };
}

describe("resolveFormulaTokens", () => {
  const markdown =
    "Before\n\n$$MEMORA-FORMULA-00000$$\n\nMiddle\n\n$$MEMORA-FORMULA-00001$$\n\nAfter";
  const blockAt = (text: string, id: string) => {
    const start = markdown.indexOf(text);
    return { id, type: "text", text, markdownStart: start, markdownEnd: start + text.length };
  };
  const source = result(markdown, {
    blocks: [
      blockAt("Before", "a"),
      blockAt("MEMORA-FORMULA-00000", "f0"),
      blockAt("Middle", "b"),
      blockAt("MEMORA-FORMULA-00001", "f1"),
      blockAt("After", "c")
    ],
    rawStructuredResult: {
      texts: [
        { label: "formula", text: "MEMORA-FORMULA-00000", orig: "h ′ ( M ) = 1" },
        { label: "formula", text: "MEMORA-FORMULA-00001", orig: "x = 1" }
      ]
    },
    formulaImages: {
      images: [
        {
          index: 0,
          token: "MEMORA-FORMULA-00000",
          originalText: "h ′ ( M ) = 1",
          pageNumber: 1,
          imagePath: "/tmp/x/formula-00000.png",
          width: 10,
          height: 10
        }
      ],
      skipped: 0
    }
  });

  it("puts each reading in place and keeps every block on its own text", () => {
    const resolved = resolveFormulaTokens(
      source,
      new Map([
        ["MEMORA-FORMULA-00000", "\\frac{a}{b}"],
        ["MEMORA-FORMULA-00001", "x = 1"]
      ])
    );
    expect(resolved.markdown).toBe("Before\n\n$$\\frac{a}{b}$$\n\nMiddle\n\n$$x = 1$$\n\nAfter");
    expect(resolved.contentHash).toBe(sha256(resolved.markdown));
    for (const block of resolved.blocks)
      expect(resolved.markdown.slice(block.markdownStart, block.markdownEnd)).toBe(block.text);
    expect(resolved.blocks.map((block) => block.text)).toEqual([
      "Before",
      "\\frac{a}{b}",
      "Middle",
      "x = 1",
      "After"
    ]);
    expect(JSON.stringify(resolved.rawStructuredResult)).not.toContain("MEMORA-FORMULA");
    expect(resolved.formulaImages).toBeUndefined();
    expect(resolved.options).toEqual({ maxPages: 5 });
  });

  it("gives a formula without a reading Docling's undecoded comment back, and its own text", () => {
    const resolved = resolveFormulaTokens(source, new Map([["MEMORA-FORMULA-00001", "x = 1"]]));
    expect(resolved.markdown).toBe(
      `Before\n\n${undecodedFormulaMarkdown}\n\nMiddle\n\n$$x = 1$$\n\nAfter`
    );
    expect(resolved.blocks.map((block) => [block.id, block.text])).toEqual([
      ["a", "Before"],
      ["f0", "h ′ ( M ) = 1"],
      ["b", "Middle"],
      ["f1", "x = 1"],
      ["c", "After"]
    ]);
    const unread = resolved.blocks[1]!;
    expect(resolved.markdown.slice(unread.markdownStart, unread.markdownEnd)).toBe(
      undecodedFormulaMarkdown
    );
    for (const block of resolved.blocks.filter((block) => block.id !== "f0"))
      expect(resolved.markdown.slice(block.markdownStart, block.markdownEnd)).toBe(block.text);
    expect(resolved.rawStructuredResult).toEqual({
      texts: [
        { label: "formula", text: "", orig: "h ′ ( M ) = 1" },
        { label: "formula", text: "x = 1", orig: "x = 1" }
      ]
    });
  });

  it("drops the block of an unread formula that has no text of its own", () => {
    const resolved = resolveFormulaTokens(source, new Map());
    expect(resolved.blocks.map((block) => block.id)).toEqual(["a", "f0", "b", "c"]);
  });

  it("leaves a result without formulas as it was, apart from the crop list", () => {
    const plain = result("Just text");
    const resolved = resolveFormulaTokens(plain, new Map());
    expect(resolved.markdown).toBe("Just text");
    expect(resolved.contentHash).toBe(plain.contentHash);
  });
});

describe("ConversionRouter with a formula reader", () => {
  const crops = {
    images: [
      {
        index: 0,
        token: "MEMORA-FORMULA-00000",
        originalText: "a 2",
        pageNumber: 1,
        imagePath: "/private/formulas/formula-00000.png",
        width: 40,
        height: 12
      }
    ],
    skipped: 1
  };

  function docling(seen: Record<string, unknown>[]) {
    return {
      convert: async (
        _path: string,
        _profile: string,
        _signal?: AbortSignal,
        _progress?: unknown,
        extra: Record<string, unknown> = {}
      ) => {
        seen.push(extra);
        const markdown = "See\n\n$$MEMORA-FORMULA-00000$$\n\nend";
        return result(markdown, extra.formulaImages ? { formulaImages: crops } : {});
      }
    } as unknown as DoclingClient;
  }

  const materializeForDocling = async () => ({ path: "/tmp/in.pdf", cleanup: async () => {} });

  it("asks for the crops, reads them and records what it read", async () => {
    const seen: Record<string, unknown>[] = [];
    const cleaned: string[] = [];
    const router = new ConversionRouter({
      doclingClient: docling(seen),
      materializeForDocling,
      formulaReader: {
        begin: async () => ({
          directory: "/private/formulas",
          limit: 7,
          cleanup: async () => void cleaned.push("formulas")
        }),
        read: async (given) => {
          expect(given).toEqual(crops);
          return new Map([["MEMORA-FORMULA-00000", "a^2"]]);
        }
      }
    });
    const converted = await router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" });
    expect(seen).toEqual([{ formulaImages: { directory: "/private/formulas", limit: 7 } }]);
    expect(converted.markdown).toBe("See\n\n$$a^2$$\n\nend");
    expect(converted.metadata.formulaOcr).toEqual({ found: 2, read: 1 });
    expect(converted.formulaImages).toBeUndefined();
    expect(cleaned).toEqual(["formulas"]);
  });

  it("asks for no crops when the reader says the route is empty", async () => {
    const seen: Record<string, unknown>[] = [];
    const router = new ConversionRouter({
      doclingClient: docling(seen),
      materializeForDocling,
      formulaReader: { begin: async () => null, read: async () => new Map() }
    });
    await router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" });
    expect(seen).toEqual([{}]);
  });

  it("removes the crops when reading fails", async () => {
    const cleaned: string[] = [];
    const router = new ConversionRouter({
      doclingClient: docling([]),
      materializeForDocling,
      formulaReader: {
        begin: async () => ({
          directory: "/private/formulas",
          limit: 7,
          cleanup: async () => void cleaned.push("formulas")
        }),
        read: async () => {
          throw new Error("canceled");
        }
      }
    });
    await expect(router.convert({ data: new Uint8Array([1]), fileName: "a.pdf" })).rejects.toThrow(
      "canceled"
    );
    expect(cleaned).toEqual(["formulas"]);
  });
});
