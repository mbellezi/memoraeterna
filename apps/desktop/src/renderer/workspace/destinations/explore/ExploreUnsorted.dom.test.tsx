// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { id } from "../../../components/topics/topic-fixtures";
import { Areas, type UnplacedNote } from "./ExploreRoot";

// "Sem lugar · N notas" on Explore's root lists the notes with no place (T233 round 3): the number
// is Home's and the Map's (current notes on the tree's root), and the list under it is those notes.
let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const topics = [{ id: id(2), title: "Memória", items: 4, children: 0, health: "good" as const }];

const mount = (
  unsortedNotes: number,
  unplaced: readonly UnplacedNote[] | null,
  onOpen = vi.fn(),
  unsorted = unsortedNotes
) =>
  dom.render(
    <Areas
      t={createTranslator("pt-BR")}
      tree={{ topics, total: 4 + unsortedNotes, unsorted, unsortedNotes, rootId: id(1) }}
      unplaced={unplaced}
      onOpen={onOpen}
    />
  );

const notes = (n: number): UnplacedNote[] =>
  Array.from({ length: n }, (_, at) => ({ id: id(40 + at), title: `Nota ${at + 1}` }));

describe("Explore's Sem lugar list", () => {
  it("names the notes with no place, Home's number, and opens each one", async () => {
    const onOpen = vi.fn();
    // Five items wait on the root (a source and a superseded note among them): three notes.
    await mount(3, notes(3), onOpen, 5);
    const section = dom.host.querySelector("[data-explore-unplaced]")!;
    expect(section.querySelector("h3")?.textContent).toBe("Sem lugar · 3 notas");
    expect(dom.host.textContent).not.toContain("itens");
    const buttons = [...section.querySelectorAll("button")];
    expect(buttons.map((button) => button.textContent)).toEqual(["Nota 1", "Nota 2", "Nota 3"]);
    await dom.act(() => {
      buttons[1]!.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    expect(onOpen).toHaveBeenCalledWith(`memora://note/${id(41)}`);
    expect(dom.host.textContent).not.toContain("e mais");
  });

  it("counts what the first page leaves out, and says one note in the singular", async () => {
    await mount(10, notes(8));
    expect(dom.host.textContent).toContain("e mais 2 notas");
    await mount(9, notes(8));
    expect(dom.host.textContent).toContain("e mais 1 nota");
    await mount(1, notes(1));
    expect(dom.host.textContent).toContain("Sem lugar · 1 nota");
    expect(dom.host.textContent).not.toContain("1 notas");
  });

  it("keeps the count while the names load, and is absent when no note waits for a place", async () => {
    await mount(3, null);
    expect(dom.host.textContent).toContain("Sem lugar · 3 notas");
    expect(dom.host.querySelectorAll("[data-explore-unplaced] button")).toHaveLength(0);
    // Items wait on the root but none is a current note: nothing says "Sem lugar".
    await mount(0, [], vi.fn(), 2);
    expect(dom.host.textContent).not.toContain("Sem lugar");
  });
});
