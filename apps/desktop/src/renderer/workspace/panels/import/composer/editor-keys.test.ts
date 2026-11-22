import { describe, expect, it } from "vitest";

import {
  blockEdit,
  continuationEdit,
  editorKeyOf,
  linkEdit,
  prefixEdit,
  wrapEdit,
  type TextEdit
} from "./editor-keys";

const applyEdit = (value: string, edit: TextEdit) =>
  `${value.slice(0, edit.start)}${edit.text}${value.slice(edit.end)}`;

/** Presses Enter with the caret at `|` and returns the text with the caret where it lands. */
function enter(text: string): string | null {
  const caret = text.indexOf("|");
  const value = text.replace("|", "");
  const edit = continuationEdit(value, caret, caret);
  if (!edit) return null;
  const next = applyEdit(value, edit);
  const at = edit.selectStart ?? edit.start + edit.text.length;
  return `${next.slice(0, at)}|${next.slice(at)}`;
}

describe("the editor's keys", () => {
  const press = (key: string, extra: Partial<Parameters<typeof editorKeyOf>[0]> = {}) =>
    editorKeyOf({ key, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, ...extra });

  it("maps ⌘B, ⌘I, ⌘⇧K and ⌘⇧V, and nothing else", () => {
    expect(press("b")).toBe("bold");
    expect(press("i")).toBe("italic");
    expect(press("K", { shiftKey: true })).toBe("link");
    expect(press("V", { shiftKey: true })).toBe("plainPaste");
    // ⌘K belongs to the palette's menu accelerator, ⌘V to the browser's own paste.
    expect(press("k")).toBeNull();
    expect(press("v")).toBeNull();
    expect(press("b", { altKey: true })).toBeNull();
    expect(press("b", { isComposing: true })).toBeNull();
    expect(press("Tab")).toBeNull();
    // A layout that types no Latin letter still has its keys by position.
    expect(press("и", { code: "KeyB" })).toBe("bold");
  });
});

describe("list continuation", () => {
  it.each([
    ["- um|", "- um\n- |"],
    ["* um|", "* um\n* |"],
    ["- [x] feito|", "- [x] feito\n- [ ] |"],
    ["- [ ] a fazer|", "- [ ] a fazer\n- [ ] |"],
    ["9. nove|", "9. nove\n10. |"],
    ["1) um|", "1) um\n2) |"],
    ["> citação|", "> citação\n> |"],
    ["  - aninhado|", "  - aninhado\n  - |"],
    ["- meio| do item", "- meio\n- | do item"]
  ])("continues %j", (before, after) => {
    expect(enter(before)).toBe(after);
  });

  it.each([
    ["- um\n- |", "- um\n|"],
    ["1. um\n2. |", "1. um\n|"],
    ["> |", "|"],
    ["- [ ] |", "|"],
    // A nested empty item steps out one level first.
    ["- um\n  - |", "- um\n- |"]
  ])("ends the list on an empty item: %j", (before, after) => {
    expect(enter(before)).toBe(after);
  });

  it("leaves a plain line, a selection and the marker itself alone", () => {
    expect(enter("texto|")).toBeNull();
    expect(enter("-|")).toBeNull();
    expect(enter("|- um")).toBeNull();
    expect(continuationEdit("- um", 2, 4)).toBeNull();
  });
});

describe("toolbar edits", () => {
  it("wraps a selection or a selected placeholder", () => {
    expect(wrapEdit("a b c", 2, 3, "**", "**", "texto")).toEqual({
      start: 2,
      end: 3,
      text: "**b**",
      selectStart: 4,
      selectEnd: 5
    });
    const empty = wrapEdit("", 0, 0, "_", "_", "texto");
    expect(applyEdit("", empty)).toBe("_texto_");
    expect([empty.selectStart, empty.selectEnd]).toEqual([1, 6]);
  });

  it("puts a link around the selection with the caret in its address", () => {
    const edit = linkEdit("ver isto", 4, 8, "link");
    expect(applyEdit("ver isto", edit)).toBe("ver [isto](https://)");
    expect(edit.selectStart).toBe("ver [isto](https://".length);
  });

  it("prefixes each selected line and places a block on lines of its own", () => {
    expect(applyEdit("a\nb", prefixEdit("a\nb", 0, 3, "- ", "item"))).toBe("- a\n- b");
    expect(applyEdit("ab", blockEdit("ab", 1, 1, "---"))).toBe("a\n\n---\n\nb");
  });
});
