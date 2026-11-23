// The DOM globals must exist before the panel's modules load: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { ContentsPlanEntry } from "@app/domain";

import { pdfContents } from "./contents-fixtures";
import type { PlanSaveOutcome } from "./plan-save";
import { Planner, PlannerSeedContext, type PlannerSeed } from "./Planner";

/**
 * "Planejar pelo sumário" in a real DOM (T242, D47 frames 5a-5c): the pasted contents open on the
 * preview with Save focused, an unknown line is decided in its place, ⌘↵ saves what the preview
 * shows, Esc leaves without a call, and a refused save keeps the text and offers "Recarregar".
 */

const pt = createTranslator("pt-BR");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
  enableFocus();
});
afterEach(async () => {
  await dom.dispose();
});

const settle = async (rounds = 3) => {
  for (let round = 0; round < rounds; round += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const click = (element: Element) =>
  dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
const text = () => dom.document.body.textContent ?? "";
const q = (selector: string) => dom.document.querySelector(selector)!;

async function plan(
  seed: PlannerSeed | null,
  onSave: (entries: ContentsPlanEntry[]) => Promise<PlanSaveOutcome>,
  options: { plan?: ContentsPlanEntry[]; onReload?: () => Promise<boolean> } = {}
) {
  const onClose = vi.fn();
  const save = vi.fn(onSave);
  const element = (
    <Planner
      t={pt}
      unit="chapters"
      containerType="Book"
      plan={options.plan ?? null}
      written={2}
      onSave={save}
      onReload={options.onReload ?? (async () => true)}
      onClose={onClose}
    />
  );
  await dom.render(
    seed ? (
      <PlannerSeedContext.Provider value={seed}>{element}</PlannerSeedContext.Provider>
    ) : (
      element
    )
  );
  await settle();
  return { onClose, save };
}

describe("the planner", () => {
  it("opens pasted contents on the preview, Save focused, and saves what it shows with ⌘↵", async () => {
    const { save, onClose } = await plan({ text: pdfContents }, async () => ({ status: "saved" }));
    expect(q("[data-planner]").getAttribute("data-planner")).toBe("preview");
    expect(dom.document.activeElement?.hasAttribute("data-plan-save")).toBe(true);
    expect(text()).toContain("7 capítulos reconhecidos");
    expect(text(), "the written parts are said to stay").toContain("2 capítulos");
    // "Prefácio" and "Notas" wait in their place; left undecided they stay out.
    expect(dom.document.querySelectorAll("[data-plan-unknown]")).toHaveLength(2);
    await click(q('[data-plan-keep="8"]'));
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    const entries = save.mock.calls[0]![0];
    expect(entries.map((entry) => entry.number ?? null)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      null
    ]);
    expect(entries[0]).toEqual({
      number: "1",
      title: "Fronteiras da Europa",
      pages: { start: "29", end: "42" }
    });
    expect(entries[7]).toMatchObject({ title: "Notas" });
    expect(onClose).toHaveBeenCalledWith({ count: 8, leftOut: 1 });
  });

  it("hands the focus from the field to Save when a paste opens the preview (the e2e's ⌘↵)", async () => {
    // A focused text field makes React watch it the legacy way here (the test DOM has no `oninput`).
    const proto = Object.getPrototypeOf(dom.document.createElement("textarea")) as Record<
      string,
      unknown
    >;
    proto.attachEvent ??= () => undefined;
    proto.detachEvent ??= () => undefined;
    await plan(null, async () => ({ status: "saved" }));
    const field = q("[data-plan-text]");
    expect(dom.document.activeElement).toBe(field);
    // The field's own handlers, as React gives them (the test DOM has no input or paste events).
    const key = Object.keys(field).find((name) => name.startsWith("__reactProps$")) ?? "";
    const props = (field as unknown as Record<string, Record<string, (event: unknown) => void>>)[
      key
    ]!;
    await dom.act(() => props.onChange!({ target: { value: pdfContents } }));
    await dom.act(() => props.onPaste!({}));
    await settle(4);
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
    expect(q("[data-planner]").getAttribute("data-planner")).toBe("preview");
    expect(dom.document.activeElement?.hasAttribute("data-plan-save")).toBe(true);
  });

  it("leaves with Esc and no call", async () => {
    const { save, onClose } = await plan({ text: pdfContents }, async () => ({ status: "saved" }));
    dom.key(q("[data-planner]"), "Escape");
    await settle();
    expect(save).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledWith(null);
  });

  it("keeps the text when the book changed meanwhile, and reloads on “Recarregar”", async () => {
    const onReload = vi.fn(async () => true);
    const { save, onClose } = await plan(
      { text: pdfContents },
      async () => ({ status: "changed" }),
      { onReload }
    );
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(q("[data-plan-status]").textContent).toMatch(/livro mudou|mudou/u);
    // The preview is still there, with every line.
    expect(dom.document.querySelectorAll("[data-plan-entry]")).toHaveLength(7);
    const reload = [...dom.document.querySelectorAll("[data-plan-status] button")][0]!;
    await click(reload);
    await settle();
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(q("[data-plan-status]").textContent).not.toMatch(/livro mudou/u);
  });

  it("refuses a number shared by two lines, saying which, with no call", async () => {
    const { save } = await plan({ text: "1. Um\n1. Outro\n2. Dois" }, async () => ({
      status: "saved"
    }));
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save).not.toHaveBeenCalled();
    expect(q("[data-plan-save]").getAttribute("aria-disabled")).toBe("true");
    expect(q("[data-plan-status]").textContent).toContain("1");
  });

  it("opens “Editar plano” on the saved plan, its unnumbered rows kept", async () => {
    const saved: ContentsPlanEntry[] = [
      { number: "1", title: "Fronteiras da Europa", pages: { start: "29", end: "42" } },
      { title: "Notas" }
    ];
    const { save } = await plan(null, async () => ({ status: "saved" }), { plan: saved });
    expect(q("[data-planner]").getAttribute("data-planner")).toBe("preview");
    expect(q("[data-plan-unknown]").getAttribute("data-decision")).toBe("keep");
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save.mock.calls[0]![0], "saved again unchanged").toEqual(saved);
  });
});
