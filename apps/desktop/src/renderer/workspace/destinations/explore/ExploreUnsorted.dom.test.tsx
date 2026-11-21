// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { id } from "../../../components/topics/topic-fixtures";
import { parseViewAddress } from "../../route";
import { Areas } from "./ExploreRoot";

// "Sem lugar · N" in Explore is a link to the sources with no place (ND4, `topic=none`).
let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const topics = [{ id: id(2), title: "Memória", items: 4, children: 0, health: "good" as const }];

const mount = (unsorted: number, onOpen = vi.fn()) =>
  dom.render(
    <Areas
      t={createTranslator("pt-BR")}
      tree={{ topics, total: 4 + unsorted, unsorted }}
      onOpen={onOpen}
    />
  );

describe("Explore's Sem lugar line", () => {
  it("is a button with the same words and opens the Library on the unplaced sources", async () => {
    const onOpen = vi.fn();
    await mount(3, onOpen);
    const button = [...dom.host.querySelectorAll("button")].find((candidate) =>
      candidate.textContent?.startsWith("Sem lugar")
    )!;
    // The visible words are the ones the line always had; the accessible name starts with them and
    // says where the button goes (WCAG 2.5.3, label in name).
    expect(button.textContent).toBe("Sem lugar · 3 itens");
    const name = button.getAttribute("aria-label")!;
    expect(name).toBe("Sem lugar · 3 itens: abrir as fontes sem lugar na Biblioteca");
    expect(name.startsWith(button.textContent!)).toBe(true);
    await dom.act(() => {
      button.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    expect(onOpen).toHaveBeenCalledTimes(1);
    const address = onOpen.mock.calls[0]![0] as string;
    expect(address).toBe("memora://library?topic=none");
    expect(parseViewAddress(address)).toEqual({ view: "library", query: { topic: "none" } });
  });

  it("says one item in the singular, and is absent when nothing waits for a place", async () => {
    await mount(1);
    expect(dom.host.textContent).toContain("Sem lugar · 1 item");
    expect(dom.host.textContent).not.toContain("Sem lugar · 1 itens");
    await mount(0);
    expect(dom.host.textContent).not.toContain("Sem lugar");
  });
});
