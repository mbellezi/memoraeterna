// The DOM globals must exist before React renders: keep this import first.
import { createTestDom, type TestDom } from "../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  clearRecents,
  pruneRecents,
  readRecents,
  recentsOnObjectChanged,
  rememberContainer
} from "../panels/import/composer/recents";
import { currentContinueRows } from "./continue-rows";
import { WorkbenchStatus, workbenchStatus } from "../panels/import/composer/workbench-status";
import { openMostRecentPart } from "./new-part";

const pt = createTranslator("pt-BR");
const bookA = "00000000-0000-4000-8000-0000000000a1";
const bookB = "00000000-0000-4000-8000-0000000000b1";
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
  const local = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => void local.set(key, value),
      removeItem: (key: string) => void local.delete(key)
    }
  });
  clearRecents();
  workbenchStatus.reset();
});
afterEach(async () => {
  await dom.dispose();
  Reflect.deleteProperty(globalThis, "localStorage");
});

/** ⌘⌥N as App.tsx runs it: pruned against `exists`, then the composer or the status line. */
function press(exists: (id: string) => Promise<boolean>) {
  const open = vi.fn();
  const done = openMostRecentPart({
    prune: () => pruneRecents(exists),
    open,
    noRecent: () => workbenchStatus.show(pt("addFlow.continue.noRecent"))
  });
  return { open, done };
}

describe("⌘⌥N (D47)", () => {
  it("with no recent container, leaves the status line and opens nothing", async () => {
    await dom.render(<WorkbenchStatus label={pt("addFlow.continue.statusLabel")} />);
    const { open, done } = press(async () => true);
    await dom.act(() => done);
    expect(open).not.toHaveBeenCalled();
    const line = dom.document.querySelector("[data-workbench-status]");
    expect(line?.textContent).toBe(
      "Nenhum livro recente: abra um livro ou crie um pelo Adicionar."
    );
    expect(line?.getAttribute("role")).toBe("status");
  });

  it("prunes before it opens: a deleted latest book is dropped and the next one opens", async () => {
    rememberContainer({ id: bookB, title: "Livro B", type: "Book" });
    rememberContainer({ id: bookA, title: "Livro A (apagado)", type: "Book" });
    const exists = vi.fn(async (id: string) => id !== bookA);
    const { open, done } = press(exists);
    await done;
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(bookB);
    expect(readRecents().map((item) => item.id)).toEqual([bookB]);
  });

  it("drops a book the app deletes after it was found once: gone from the rows, never opened", async () => {
    rememberContainer({ id: bookB, title: "Livro B", type: "Book" });
    rememberContainer({ id: bookA, title: "Livro A", type: "Book" });
    const exists = vi.fn(async () => true);
    await press(exists).done;
    expect(currentContinueRows().map((row) => row.id)).toEqual([bookA, bookB]);
    // Found once, then deleted: the app's own event takes it out, cache and all.
    recentsOnObjectChanged({
      type: "object.changed",
      refs: [{ kind: "source", id: bookA, change: "deleted" }]
    });
    expect(currentContinueRows().map((row) => row.id)).toEqual([bookB]);
    const { open, done } = press(exists);
    await done;
    expect(open).toHaveBeenCalledWith(bookB);
    expect(open).not.toHaveBeenCalledWith(bookA);
  });

  it("forgets every cached answer on an overflowing batch that names sources", async () => {
    rememberContainer({ id: bookA, title: "Livro A", type: "Book" });
    const exists = vi.fn(async () => true);
    await press(exists).done;
    recentsOnObjectChanged({ type: "object.changed", overflow: true, kinds: ["source"] });
    await press(exists).done;
    expect(exists).toHaveBeenCalledTimes(2);
  });

  it("reads each recent source once: a second press asks nothing again", async () => {
    rememberContainer({ id: bookA, title: "Livro A", type: "Book" });
    const exists = vi.fn(async () => true);
    await press(exists).done;
    await press(exists).done;
    expect(exists).toHaveBeenCalledTimes(1);
  });
});
