// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { PanelFrame } from "../../../PanelFrame";
import { focusPartRow } from "./workbench-status";

/**
 * Where the focus lands after ⌘↵ (D47): the part composer's panel is replaced by its book, so the
 * book's panel frame takes the focus (PanelFrame focuses itself on a new address when the focus is
 * not inside it); then `focusPartRow` moves it to the new part's row once the book's page draws it.
 * That row (`data-part-row`) is T240's list: until it exists the focus stays on the frame, and the
 * assertion on the row itself belongs to T240.
 */

const book = "00000000-0000-4000-8000-0000000000b1";
const saved = "00000000-0000-4000-8000-0000000002aa";
const noop = () => undefined;
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
  enableFocus();
  for (const proto of [dom.window.HTMLElement.prototype, dom.window.Element.prototype])
    Object.assign(proto, { attachEvent: () => undefined, detachEvent: () => undefined });
});
afterEach(async () => {
  await dom.dispose();
});

const wait = (ms: number) =>
  dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));

function frame(address: string, children: React.ReactNode) {
  return (
    <PanelFrame
      t={createTranslator("pt-BR")}
      surface={address.includes("import") ? "import" : "source"}
      address={address}
      kind={address.includes("import") ? null : "source"}
      kindLabel="Livro"
      title="Uma breve história do tempo"
      mode="full"
      top
      active
      state="success"
      canBack={false}
      canForward={false}
      onBack={noop}
      onForward={noop}
      onClose={noop}
      onOpen={noop}
    >
      {children}
    </PanelFrame>
  );
}

describe("after ⌘↵, the focus lands on the book (D47)", () => {
  it("is on the book's panel frame while its page has no row for the part, then on the row", async () => {
    await dom.render(
      frame(`memora://import?parent=${book}`, <textarea data-field="compose-text" />)
    );
    dom.document.querySelector<HTMLElement>("textarea")!.focus();
    // The composer's panel becomes the book (`replace`), and the composer's text leaves the page.
    await dom.render(frame(`memora://source/${book}`, <h1>Uma breve história do tempo</h1>));
    focusPartRow(saved, 500);
    await wait(80);
    expect(dom.document.activeElement?.tagName).toBe("SECTION");
    expect(dom.document.activeElement?.getAttribute("aria-label")).toContain("Uma breve");

    // T240's list draws the new row: the focus follows it.
    await dom.render(
      frame(
        `memora://source/${book}`,
        <ol>
          <li tabIndex={-1} data-part-row={saved}>
            Capítulo 8
          </li>
        </ol>
      )
    );
    await wait(120);
    expect(dom.document.activeElement?.getAttribute("data-part-row")).toBe(saved);
  });

  it("leaves the focus in a menu the person opened before the row was drawn", async () => {
    await dom.render(
      frame(`memora://import?parent=${book}`, <textarea data-field="compose-text" />)
    );
    dom.document.querySelector<HTMLElement>("textarea")!.focus();
    await dom.render(
      frame(
        `memora://source/${book}`,
        <>
          <div role="menu" aria-label="Adicionar">
            <button type="button" role="menuitem" data-menu-entry="">
              Continuar
            </button>
          </div>
          <ol />
        </>
      )
    );
    focusPartRow(saved, 500);
    dom.document.querySelector<HTMLElement>("[data-menu-entry]")!.focus();
    // The list draws the new row while the menu is open: the focus stays in the menu.
    await dom.render(
      frame(
        `memora://source/${book}`,
        <>
          <div role="menu" aria-label="Adicionar">
            <button type="button" role="menuitem" data-menu-entry="">
              Continuar
            </button>
          </div>
          <ol>
            <li tabIndex={-1} data-part-row={saved}>
              Capítulo 8
            </li>
          </ol>
        </>
      )
    );
    await wait(120);
    expect(dom.document.activeElement?.hasAttribute("data-menu-entry")).toBe(true);

    // The menu closes within the window: the next attempt puts the focus on the row.
    await dom.render(
      frame(
        `memora://source/${book}`,
        <>
          <div />
          <ol>
            <li tabIndex={-1} data-part-row={saved}>
              Capítulo 8
            </li>
          </ol>
        </>
      )
    );
    await wait(120);
    expect(dom.document.activeElement?.getAttribute("data-part-row")).toBe(saved);
  });

  it("never takes the focus from a field the person types in", async () => {
    await dom.render(
      frame(
        `memora://source/${book}`,
        <>
          <textarea data-field="compose-text" />
          <ol>
            <li tabIndex={-1} data-part-row={saved}>
              Capítulo 8
            </li>
          </ol>
        </>
      )
    );
    dom.document.querySelector<HTMLElement>("textarea")!.focus();
    focusPartRow(saved, 300);
    await wait(120);
    expect(dom.document.activeElement?.tagName).toBe("TEXTAREA");
  });
});
