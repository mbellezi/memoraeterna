// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "./test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { destinationRoots } from "./destinations";
import { PanelStack, type PanelModule, type PanelProps } from "./PanelStack";
import { defaultWorkspace, reduce, type WorkspaceAction } from "./state";

// A panel whose object is gone for good (a deleted source) closes itself: the host gives it
// `onClose`, which is the reducer's `close` for the panel's own index, the same as its × control.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const first = `memora://note/${uuid(1)}`;
const second = `memora://topic/${uuid(2)}`;

let dom: TestDom;
const seen = new Map<string, PanelProps>();

beforeEach(() => {
  dom = createTestDom();
  seen.clear();
});
afterEach(async () => {
  await dom.dispose();
});

const registry: readonly PanelModule[] = [
  {
    kind: "any",
    match: (address) =>
      address.startsWith("memora://note/") || address.startsWith("memora://topic/"),
    title: () => "",
    Component: (own) => {
      seen.set(own.address, own);
      return <p data-surface="panel" />;
    }
  },
  { kind: "root", match: () => true, title: () => "", Component: () => <p data-surface="root" /> }
];

describe("a panel's close", () => {
  it("is the close action for the panel's own index, not the focused one", async () => {
    const workspace = defaultWorkspace("2026-11-11");
    workspace.destination = "explore";
    workspace.stacks.explore = {
      root: destinationRoots.explore,
      panels: [
        { id: "p0", history: [first], index: 0 },
        { id: "p1", history: [second], index: 0 }
      ],
      focus: 1,
      closed: []
    };
    const dispatch = vi.fn();
    await dom.render(
      <PanelStack
        t={createTranslator("en")}
        workspace={workspace}
        dispatch={dispatch}
        viewportWidth={1440}
        chrome={{ navigator: true, context: false }}
        registry={registry}
      />
    );
    expect(typeof seen.get(first)?.onClose).toBe("function");
    await dom.act(() => seen.get(first)?.onClose?.());
    const action = dispatch.mock.calls[0]?.[0] as WorkspaceAction;
    expect(action).toEqual({ type: "close", panel: 0 });
    expect(reduce(workspace, action).stacks.explore.panels.map((panel) => panel.id)).toEqual([
      "p1"
    ]);
  });
});
