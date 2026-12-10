import { describe, expect, it } from "vitest";

import { isHandKey, watchHandKey } from "./hand-key";

/** A window, a document and a canvas container, as far as the watcher reads them. */
function stage(options: { hover?: boolean; width?: number } = {}) {
  const view = new EventTarget();
  const body = { tagName: "BODY" };
  const inside = { tagName: "DIV" };
  const state = { hover: options.hover ?? false, focus: body as object | null };
  const container = {
    clientWidth: options.width ?? 800,
    ownerDocument: {
      defaultView: view,
      body,
      get activeElement() {
        return state.focus;
      }
    },
    matches: (selector: string) => selector === ":hover" && state.hover,
    contains: (node: unknown) => node === inside
  } as unknown as HTMLElement;
  const changes: boolean[] = [];
  const stop = watchHandKey(container, (held) => void changes.push(held));
  const key = (type: "keydown" | "keyup", init: Record<string, unknown> = {}) => {
    const event = new Event(type, { cancelable: true });
    const { target, ...fields } = init;
    Object.assign(event, { code: "Space", key: " ", ...fields });
    if (target) Object.defineProperty(event, "target", { value: target });
    view.dispatchEvent(event);
    return event;
  };
  return { view, state, body, inside, changes, stop, key };
}

describe("the hand of a graph canvas (Space held)", () => {
  it("takes the hand on Space and lets it go on its release, once each, the key kept from the page", () => {
    const { changes, key } = stage();
    const down = key("keydown");
    expect(changes).toEqual([true]);
    expect(down.defaultPrevented).toBe(true);
    // The key repeats while it is held: the hand is told once, and the page still does not scroll.
    expect(key("keydown", { repeat: true }).defaultPrevented).toBe(true);
    expect(changes).toEqual([true]);
    expect(key("keyup").defaultPrevented).toBe(true);
    expect(changes).toEqual([true, false]);
    // A release with no hand held is nobody's.
    expect(key("keyup").defaultPrevented).toBe(false);
  });

  it("leaves Space to a field being typed in, to another key and to a chord", () => {
    const { changes, key } = stage({ hover: true });
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT"])
      expect(key("keydown", { target: { tagName } }).defaultPrevented).toBe(false);
    expect(
      key("keydown", { target: { tagName: "DIV", isContentEditable: true } }).defaultPrevented
    ).toBe(false);
    key("keydown", { code: "KeyA", key: "a" });
    key("keydown", { metaKey: true });
    key("keydown", { ctrlKey: true });
    key("keydown", { altKey: true });
    expect(changes).toEqual([]);
    expect(isHandKey({ code: "Space", key: " " } as KeyboardEvent)).toBe(true);
    expect(isHandKey({ code: "Space", key: " ", shiftKey: true } as KeyboardEvent)).toBe(true);
  });

  it("is the hand with the pointer over the canvas or the focus on it or on nothing; a control in focus elsewhere keeps its Space", () => {
    const button = { tagName: "BUTTON" };
    const away = stage();
    away.state.focus = button;
    expect(away.key("keydown", { target: button }).defaultPrevented).toBe(false);
    expect(away.changes).toEqual([]);
    // The same control in focus, the pointer over the canvas: the hand.
    away.state.hover = true;
    expect(away.key("keydown", { target: button }).defaultPrevented).toBe(true);
    expect(away.changes).toEqual([true]);
    const within = stage();
    within.state.focus = within.inside;
    within.key("keydown");
    expect(within.changes).toEqual([true]);
    const nothing = stage();
    nothing.state.focus = null;
    nothing.key("keydown");
    expect(nothing.changes).toEqual([true]);
    // A hidden canvas (a note opened beside the Map) takes no hand.
    const hidden = stage({ width: 0, hover: true });
    hidden.key("keydown");
    expect(hidden.changes).toEqual([]);
  });

  it("lets the hand go when the window loses the focus and when the watch stops, and hears nothing after", () => {
    const blurred = stage();
    blurred.key("keydown");
    blurred.view.dispatchEvent(new Event("blur"));
    expect(blurred.changes).toEqual([true, false]);
    const stopped = stage();
    stopped.key("keydown");
    stopped.stop();
    expect(stopped.changes).toEqual([true, false]);
    stopped.key("keydown");
    expect(stopped.changes).toEqual([true, false]);
  });
});
