import { describe, it, expect, vi } from "vitest";
import { createNavigationRouter, isBackKey, type BackKeyEvent } from "./window-navigation";
describe("shared native and mouse navigation", () => {
  it("uses one active top layer, falls through hidden workspaces, and retains forward direction", () => {
    const router = createNavigationRouter(),
      library = vi.fn(),
      hidden = vi.fn(() => false),
      overlay = vi.fn();
    router.subscribe(library);
    router.subscribe(hidden);
    const close = router.subscribe(overlay);
    router.dispatch("back", "native");
    expect(overlay).toHaveBeenCalledOnce();
    expect(library).not.toHaveBeenCalled();
    close();
    router.dispatch("forward", "native");
    expect(hidden).toHaveBeenCalledWith("forward");
    expect(library).toHaveBeenCalledWith("forward");
  });
  it("accepts raw extra buttons only and coalesces the matching driver native event", () => {
    let now = 0;
    const router = createNavigationRouter(() => now),
      action = vi.fn();
    router.subscribe(action);
    expect(router.mouse(3)).toBe("back");
    expect(router.mouse(4)).toBe("forward");
    for (const button of [0, 1, 2, 5]) expect(router.mouse(button)).toBeNull();
    router.dispatch("back", "mouse");
    now = 40;
    router.dispatch("back", "native");
    expect(action).toHaveBeenCalledOnce();
    now = 70;
    router.dispatch("back", "mouse");
    expect(action).toHaveBeenCalledTimes(2);
  });
});

it("coalesces the driver counterpart after the top overlay unmounts", () => {
  let now = 10;
  const router = createNavigationRouter(() => now),
    parent = vi.fn();
  router.subscribe(parent);
  let remove = () => {};
  const overlay = vi.fn(() => {
    remove();
  });
  remove = router.subscribe(overlay, 10);
  router.dispatch("back", "mouse");
  now = 30;
  router.dispatch("back", "native");
  expect(overlay).toHaveBeenCalledOnce();
  expect(parent).not.toHaveBeenCalled();
  now = 300;
  router.dispatch("back", "mouse");
  expect(parent).toHaveBeenCalledOnce();
});

describe("Backspace goes back where it is no one else's (the owner's request of 2026-12-03)", () => {
  const element = (tagName: string, inside: string | null = null, editable = false) => ({
    tagName,
    isContentEditable: editable,
    closest: (selector: string) => (inside && selector.includes(inside) ? {} : null)
  });
  const press = (overrides: Partial<BackKeyEvent> = {}): BackKeyEvent => ({
    key: "Backspace",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    defaultPrevented: false,
    repeat: false,
    target: element("DIV"),
    ...overrides
  });

  it("is a lone Backspace on a page, a panel, a list or a button", () => {
    for (const tag of ["DIV", "SECTION", "BUTTON", "A", "BODY"])
      expect(isBackKey(press({ target: element(tag) })), tag).toBe(true);
  });

  it("is never another key, a chord, a held key or a key already taken", () => {
    expect(isBackKey(press({ key: "Delete" }))).toBe(false);
    expect(isBackKey(press({ key: "ArrowLeft" }))).toBe(false);
    for (const modifier of ["metaKey", "ctrlKey", "altKey", "shiftKey"] as const)
      expect(isBackKey(press({ [modifier]: true })), modifier).toBe(false);
    expect(isBackKey(press({ repeat: true }))).toBe(false);
    // A connection's or an Inbox item's removal took it.
    expect(isBackKey(press({ defaultPrevented: true }))).toBe(false);
  });

  it("never leaves a text field, a select, an editor, a dialog or a menu", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"])
      expect(isBackKey(press({ target: element(tag) })), tag).toBe(false);
    expect(isBackKey(press({ target: element("DIV", null, true) }))).toBe(false);
    expect(isBackKey(press({ target: element("BUTTON", '[role="dialog"]') }))).toBe(false);
    expect(isBackKey(press({ target: element("DIV", '[role="menu"]') }))).toBe(false);
    expect(isBackKey(press({ target: element("DIV", '[role="combobox"]') }))).toBe(false);
  });

  it("goes back through the same router as the mouse's button", () => {
    const router = createNavigationRouter(),
      back = vi.fn();
    router.subscribe(back);
    expect(router.dispatch("back", "keys")).toBe(true);
    expect(back).toHaveBeenCalledWith("back");
  });
});
