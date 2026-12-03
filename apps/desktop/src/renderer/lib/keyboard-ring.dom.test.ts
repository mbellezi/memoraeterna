// The DOM globals must exist before the module installs its listeners: keep this import first.
import "../workspace/test-dom";
import { describe, expect, it } from "vitest";
import { focusedByKeyboard, pointerFocusAttribute } from "./keyboard-ring";

const marked = () => document.documentElement.hasAttribute(pointerFocusAttribute);
const key = (name: string) =>
  document.dispatchEvent(
    Object.assign(new window.Event("keydown", { bubbles: true }), { key: name })
  );
const point = () => document.dispatchEvent(new window.Event("pointerdown", { bubbles: true }));

describe("the app-wide reading of keyboard use (the owner's finding of 2026-12-03)", () => {
  it("starts as the pointer's, and a lone modifier never ends it", () => {
    expect(marked()).toBe(true);
    for (const modifier of ["Shift", "Control", "Alt", "Meta", "CapsLock"]) {
      key(modifier);
      expect(marked(), modifier).toBe(true);
      expect(focusedByKeyboard()).toBe(false);
    }
  });

  it("gives the rings back on Tab, an arrow or any other key, and takes them on the pointer", () => {
    for (const name of ["Tab", "ArrowDown", "a", "Enter", "Escape"]) {
      point();
      expect(marked()).toBe(true);
      key(name);
      expect(marked(), name).toBe(false);
      expect(focusedByKeyboard()).toBe(true);
      // A modifier pressed while the keyboard is in use keeps it in use (Shift+Tab).
      key("Shift");
      expect(marked()).toBe(false);
    }
    point();
    expect(marked()).toBe(true);
  });
});
