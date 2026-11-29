// The DOM globals must exist before React loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { setDraftOpener } from "../../panels/import/composer/draft-opener";
import {
  manualDraftParam,
  newManualDraftKey,
  removeAllDrafts,
  writeDraft
} from "../../panels/import/composer/draft-store";
import { LibraryDrafts } from "./LibraryDrafts";

/** F7 (the owner's request of 11-29): the Library lists the kept manual drafts above its sources. */

const pt = createTranslator("pt-BR");
let dom: TestDom;
const storage = new Map<string, string>();

beforeEach(() => {
  dom = createTestDom();
  storage.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, String(value)),
      removeItem: (key: string) => void storage.delete(key)
    }
  });
});
afterEach(async () => {
  await dom.dispose();
  removeAllDrafts();
});

const rows = () => [...dom.document.querySelectorAll<HTMLButtonElement>("[data-manual-draft]")];
const keep = (title: string, savedAt: string) => {
  const key = newManualDraftKey();
  writeDraft({ kind: "Book", title, titleEdited: true, text: "texto", fields: {}, savedAt }, key);
  return key;
};

describe("the Library's drafts (F7)", () => {
  it("lists the drafts while every source shows, narrows them by the filter, and opens the chosen one", async () => {
    const seth = keep("Seth Speaks", "2026-11-29T10:00:00.000Z");
    keep("O mundo de Sofia", "2026-11-28T10:00:00.000Z");
    const opened: string[] = [];
    const remove = setDraftOpener((param) => opened.push(param));
    const onOpen = vi.fn();
    await dom.render(<LibraryDrafts t={pt} text={undefined} shown onOpen={onOpen} />);
    expect(dom.document.querySelector("[data-manual-drafts] h2")?.textContent).toBe(
      "Rascunhos · 2"
    );
    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining("Seth Speaks"),
      expect.stringContaining("O mundo de Sofia")
    ]);
    expect(rows()[0]!.textContent).toContain("Livro · guardado");

    await dom.render(<LibraryDrafts t={pt} text="sofia" shown onOpen={onOpen} />);
    expect(rows()).toHaveLength(1);
    await dom.render(<LibraryDrafts t={pt} text="nada assim" shown onOpen={onOpen} />);
    expect(dom.document.querySelector("[data-library-drafts]")).toBeNull();
    // A state chip or an area chosen: the list is about sources only.
    await dom.render(<LibraryDrafts t={pt} text={undefined} shown={false} onOpen={onOpen} />);
    expect(dom.document.querySelector("[data-library-drafts]")).toBeNull();

    await dom.render(<LibraryDrafts t={pt} text={undefined} shown onOpen={onOpen} />);
    await dom.act(
      () => void rows()[0]!.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    expect(opened).toEqual([manualDraftParam(seth)]);
    remove();
    // With no opener (a screen), the Library opens the draft's address itself.
    await dom.act(
      () => void rows()[0]!.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    expect(onOpen).toHaveBeenCalledWith(`memora://import?draft=${manualDraftParam(seth)}`);
  });

  it("follows the drafts as they are written and removed", async () => {
    await dom.render(<LibraryDrafts t={pt} text={undefined} shown onOpen={vi.fn()} />);
    expect(rows()).toHaveLength(0);
    await dom.act(() => void keep("Novo", "2026-11-29T11:00:00.000Z"));
    expect(rows()).toHaveLength(1);
    await dom.act(() => removeAllDrafts());
    expect(rows()).toHaveLength(0);
  });
});
