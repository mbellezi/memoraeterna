// The DOM globals must exist before the page helpers read `document`: keep this import first.
import { createTestDom, type TestDom } from "../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { newNoteKeyDown, newPartKeyDown, type NewNoteKeyDown } from "./new-note-key";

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

describe("⌘⌥N, a new part of the most recent container (D47)", () => {
  const partEvent = (overrides: Partial<NewNoteKeyDown> = {}) => {
    const preventDefault = vi.fn();
    const event = {
      key: "Dead",
      code: "KeyN",
      metaKey: true,
      ctrlKey: false,
      shiftKey: false,
      altKey: true,
      isComposing: false,
      target: dom.document.body,
      defaultPrevented: false,
      repeat: false,
      preventDefault,
      ...overrides
    } as NewNoteKeyDown;
    const open = vi.fn();
    return { took: newPartKeyDown(event, open), open, preventDefault };
  };

  it("takes the key once per press, and only ⌘⌥N", () => {
    const pressed = partEvent();
    expect(pressed.took).toBe(true);
    expect(pressed.open).toHaveBeenCalledTimes(1);
    expect(pressed.preventDefault).toHaveBeenCalled();
    expect(partEvent({ repeat: true }).open).not.toHaveBeenCalled();
    expect(partEvent({ altKey: false, key: "n" }).open).not.toHaveBeenCalled();
    expect(partEvent({ shiftKey: true }).open).not.toHaveBeenCalled();
    // ⌘⇧N stays the note's, ⌘⌥N never opens a note.
    expect(press({ altKey: true, shiftKey: false, key: "Dead" }).open).not.toHaveBeenCalled();
  });

  it("does nothing behind a dialog", () => {
    dom.document.body.innerHTML = '<div role="dialog"></div>';
    expect(partEvent().open).not.toHaveBeenCalled();
  });
});
