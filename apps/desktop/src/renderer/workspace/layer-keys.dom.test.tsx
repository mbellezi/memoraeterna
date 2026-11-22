// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "./test-dom";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { ActivityHost } from "../components/activity/ActivityHost";
import { pinNotice } from "../components/topics/ops/topic-ops";
import { TopicNoticeCenter } from "../components/topics/ops/topic-notice-center";
import { holdPage } from "../lib/page-layers";
import { destinationRoots } from "./destinations";
import { PanelStack, type PanelModule } from "./PanelStack";
import { usePins } from "./pin-object";
import { QuickLookHost } from "./QuickLook";
import { createQuickLookStore } from "./QuickLookModel";
import { shellKeyDown } from "./Shell";
import { defaultWorkspace } from "./state";

/**
 * What the page's own keyboard handlers do while a full-window layer is open (FULLW, V2): nothing.
 * The page beneath is inert, so its region keys, its pin shortcut, its peek, its undo key and the
 * panel stack's Esc stay quiet, and Esc is the layer's alone. Each is tried with a layer held and
 * again once it is released, so a handler that never runs would not pass either.
 */
const en = createTranslator("en");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const note = (n: number) => `memora://note/${uuid(n)}`;
let dom: TestDom;
let release: (() => void) | null = null;

/** A layer is open: the registry holds the page, as `FullWindow` does on opening. */
function openLayer() {
  const layer = dom.document.createElement("div");
  layer.setAttribute("data-full-window", "");
  dom.document.body.appendChild(layer);
  release = holdPage(layer as unknown as HTMLElement);
}

beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  release?.();
  release = null;
  await dom.dispose();
});

describe("the page's keys under a full-window layer", () => {
  it("the shell's region keys do nothing", () => {
    const cycle = vi.fn();
    const key = () => {
      const event = new dom.window.Event("keydown", { cancelable: true });
      Object.assign(event, { key: "F6", code: "F6", shiftKey: false, repeat: false });
      shellKeyDown(event as unknown as KeyboardEvent, {
        onWorkspaceKey: vi.fn(),
        cycleRegion: cycle
      });
    };
    openLayer();
    key();
    expect(cycle).not.toHaveBeenCalled();
    release?.();
    release = null;
    key();
    expect(cycle).toHaveBeenCalledOnce();
  });

  it("the quick-look peek does not open (Cmd-Y), and opens again once the layer is closed", async () => {
    const store = createQuickLookStore();
    (dom.window as unknown as { app: unknown }).app = {
      objects: { resolveMany: () => Promise.resolve({ items: {}, missing: [] }) },
      onAppEvent: () => () => undefined
    };
    const row = dom.document.createElement("button");
    row.setAttribute("data-quick-look", note(1));
    dom.document.body.append(row);
    await dom.render(createElement(QuickLookHost, { t: en, store }));
    dom.focus(row);
    openLayer();
    dom.key(row, "y", { metaKey: true, code: "KeyY" });
    expect(store.get()).toBeNull();
    release?.();
    release = null;
    dom.key(row, "y", { metaKey: true, code: "KeyY" });
    expect(store.get()).toBe(note(1));
  });

  it("the pin shortcut (Cmd-D) does not pin the top object", async () => {
    const setPinned = vi.fn(() => Promise.resolve({ address: note(1), pinned: true }));
    (dom.window as unknown as { app: unknown }).app = {
      viewHistory: {
        list: () => Promise.resolve([]),
        setPinned,
        record: () => Promise.resolve(null)
      },
      objects: { resolveMany: () => Promise.resolve({ items: {}, missing: [] }) }
    };
    const workspace = defaultWorkspace("2026-11-11");
    workspace.destination = "explore";
    workspace.stacks.explore = {
      root: destinationRoots.explore,
      panels: [{ id: "p0", history: [note(1)], index: 0 }],
      focus: 0,
      closed: []
    };
    function Pins() {
      usePins(workspace, true, () => undefined);
      return null;
    }
    await dom.render(createElement(Pins));
    const press = () =>
      dom.key(dom.document.body as unknown as Element, "d", { metaKey: true, code: "KeyD" });
    openLayer();
    press();
    await dom.act(() => Promise.resolve());
    expect(setPinned).not.toHaveBeenCalled();
    release?.();
    release = null;
    press();
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));
    expect(setPinned).toHaveBeenCalled();
  });

  it("the activity pill's undo key (U) waits", async () => {
    const undo = vi.fn(async () => ({ status: "undone", changeSetId: "cs", generation: 1 }));
    const center = new TopicNoticeCenter(() => ({ undo }) as never);
    center.show(pinNotice(true, "Memory"), "cs", "idle");
    const never = () => new Promise<never>(() => undefined);
    (dom.window as unknown as { app: unknown }).app = {
      gardener: { status: never },
      knowledgeControls: { update: never },
      budget: { snapshot: never, continue: never },
      changes: { list: never, undo: never },
      inbox: { counts: never },
      jobs: { list: never },
      onAppEvent: () => () => undefined
    };
    await dom.render(createElement(ActivityHost, { t: en, onNavigate: vi.fn(), notices: center }));
    const press = () => dom.key(dom.document.body as unknown as Element, "u");
    openLayer();
    press();
    await dom.act(() => Promise.resolve());
    expect(undo).not.toHaveBeenCalled();
    release?.();
    release = null;
    press();
    await dom.act(() => Promise.resolve());
    expect(undo).toHaveBeenCalled();
  });

  it("the panel stack's Esc does not leave focus mode, so the layer gets Esc whole", async () => {
    const leave = vi.fn();
    const registry: readonly PanelModule[] = [
      { kind: "root", match: () => true, title: () => "", Component: () => createElement("p") }
    ];
    const workspace = defaultWorkspace("2026-11-11");
    workspace.destination = "explore";
    await dom.render(
      createElement(PanelStack, {
        t: en,
        workspace,
        dispatch: vi.fn(),
        viewportWidth: 1440,
        chrome: { navigator: true, context: false },
        registry,
        focusMode: true,
        onToggleFocusMode: leave
      })
    );
    const press = () => dom.key(dom.document.body as unknown as Element, "Escape");
    openLayer();
    press();
    expect(leave).not.toHaveBeenCalled();
    release?.();
    release = null;
    press();
    expect(leave).toHaveBeenCalledOnce();
  });
});
