// The DOM globals must exist before the page helpers read `document`: keep this import first.
import { createTestDom, type TestDom } from "../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { newNoteKeyDown, type NewNoteKeyDown } from "./new-note-key";

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const press = (overrides: Partial<NewNoteKeyDown> = {}) => {
  const preventDefault = vi.fn();
  const event = {
    key: "N",
    code: "KeyN",
    metaKey: true,
    ctrlKey: false,
    shiftKey: true,
    altKey: false,
    isComposing: false,
    target: dom.document.body,
    defaultPrevented: false,
    repeat: false,
    preventDefault,
    ...overrides
  } as NewNoteKeyDown;
  const open = vi.fn();
  return { took: newNoteKeyDown(event, open), open, preventDefault };
};

describe("⌘⇧N, read in the renderer (D46, D43)", () => {
  it("opens the composer once per press, from a text field too", () => {
    const plain = press();
    expect(plain.took).toBe(true);
    expect(plain.open).toHaveBeenCalledTimes(1);
    expect(plain.preventDefault).toHaveBeenCalled();
    const field = dom.document.createElement("textarea");
    dom.document.body.append(field);
    expect(press({ target: field }).open).toHaveBeenCalledTimes(1);
  });

  it("leaves ⌘N, a held key, a taken key and an IME composition alone", () => {
    expect(press({ shiftKey: false }).open).not.toHaveBeenCalled();
    expect(press({ repeat: true }).open).not.toHaveBeenCalled();
    expect(press({ defaultPrevented: true }).open).not.toHaveBeenCalled();
    expect(press({ isComposing: true }).open).not.toHaveBeenCalled();
  });

  it("does nothing behind a dialog or an open menu, or inside a full-window layer", () => {
    dom.document.body.innerHTML = '<div role="dialog"></div>';
    expect(press().open).not.toHaveBeenCalled();
    dom.document.body.innerHTML = '<div data-full-window=""><button id="in"></button></div>';
    expect(press({ target: dom.document.getElementById("in")! }).open).not.toHaveBeenCalled();
  });
});
