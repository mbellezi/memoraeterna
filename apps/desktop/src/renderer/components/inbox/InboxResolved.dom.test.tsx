// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";
import type { InboxResolvedItem } from "@app/domain";

import { resolvedToday } from "./inbox-fixtures";
import { focusAfterUndo, ResolvedToday } from "./InboxResolved";
import { keyOf, type InboxItemAction, type InboxResolvedLoad } from "./inbox-state";

const en = createTranslator("en");
const now = Date.UTC(2026, 9, 24, 8, 0, 0);
let dom: TestDom;

beforeEach(() => {
  enableFocus();
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

/** Four decisions: two undoable dismissals among them, so there is a next row to go to. */
const undoable = (n: number, over: Partial<InboxResolvedItem> = {}): InboxResolvedItem => ({
  ...resolvedToday(now).items[2]!,
  id: `00000000-0000-4000-8000-${String(900 + n).padStart(12, "0")}`,
  undoable: true,
  ...over
});
const rows = [undoable(1), undoable(2), undoable(3)];
const ready = (items: readonly InboxResolvedItem[]): InboxResolvedLoad => ({
  status: "ready",
  items: [...items],
  total: items.length,
  omitted: 0
});

const section = (
  resolved: InboxResolvedLoad,
  calls: InboxResolvedItem[],
  actions: Readonly<Record<string, InboxItemAction>> = {}
) => (
  <ResolvedToday
    t={en}
    resolved={resolved}
    open
    now={now}
    actions={actions}
    panelId="resolved-panel"
    onToggle={() => undefined}
    onUndo={(item) => void calls.push(item)}
    onRetry={() => undefined}
  />
);
const undoButton = (item: InboxResolvedItem) =>
  dom.document.querySelector(`[data-resolved-undo="${keyOf(item)}"]`) as HTMLElement | null;

describe("focus after an Undo (W3)", () => {
  it("moves to the next row's action when the row that held it is gone", async () => {
    const calls: InboxResolvedItem[] = [];
    await dom.render(section(ready(rows), calls));
    const first = undoButton(rows[0]!)!;
    dom.focus(first);
    await dom.act(() => first.click());
    expect(calls).toEqual([rows[0]]);
    // The store took the first back: its row leaves the list and the focus would drop to the page.
    await dom.render(section(ready(rows.slice(1)), calls));
    expect(dom.document.activeElement).toBe(undoButton(rows[1]!));
  });

  it("goes to the previous undoable row, else the disclosure, when there is no next one", async () => {
    const calls: InboxResolvedItem[] = [];
    await dom.render(section(ready(rows), calls));
    const last = undoButton(rows[2]!)!;
    dom.focus(last);
    await dom.act(() => last.click());
    await dom.render(section(ready(rows.slice(0, 2)), calls));
    expect(dom.document.activeElement).toBe(undoButton(rows[1]!));
    const only = [rows[0]!];
    await dom.render(section(ready(only), calls));
    const button = undoButton(rows[0]!)!;
    dom.focus(button);
    await dom.act(() => button.click());
    await dom.render(section(ready([]), calls));
    expect(dom.document.activeElement?.hasAttribute("data-resolved-toggle")).toBe(true);
  });

  it("leaves the focus where the person put it meanwhile", async () => {
    const calls: InboxResolvedItem[] = [];
    await dom.render(section(ready(rows), calls));
    const first = undoButton(rows[0]!)!;
    dom.focus(first);
    await dom.act(() => first.click());
    const elsewhere = undoButton(rows[2]!)!;
    dom.focus(elsewhere);
    await dom.render(section(ready(rows.slice(1)), calls));
    expect(dom.document.activeElement).toBe(elsewhere);
  });

  it("names the next row by the rule, apart from the DOM", () => {
    expect(focusAfterUndo(rows, keyOf(rows[0]!))).toEqual({ row: keyOf(rows[1]!) });
    expect(focusAfterUndo(rows, keyOf(rows[2]!))).toEqual({ row: keyOf(rows[1]!) });
    expect(focusAfterUndo([rows[0]!], keyOf(rows[0]!))).toEqual({ row: null });
    // A row with no Undo is never a place to go to.
    const final = { ...rows[1]!, undoable: false };
    expect(focusAfterUndo([rows[0]!, final, rows[2]!], keyOf(rows[0]!))).toEqual({
      row: keyOf(rows[2]!)
    });
  });
});

describe("a busy row (W3)", () => {
  it("cannot fire a second Undo while the first is under way", async () => {
    const calls: InboxResolvedItem[] = [];
    const key = keyOf(rows[0]!);
    await dom.render(section(ready(rows), calls, { [key]: { status: "pending", verb: "undo" } }));
    const button = undoButton(rows[0]!)!;
    expect(button.textContent).toContain("Undoing");
    await dom.act(() => button.click());
    expect(calls).toEqual([]);
  });
});
