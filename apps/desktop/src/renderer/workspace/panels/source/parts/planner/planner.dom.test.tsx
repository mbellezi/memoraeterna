// The DOM globals must exist before the panel's modules load: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { ContentsPlanEntry } from "@app/domain";

import { pdfContents } from "./contents-fixtures";
import { lossKey, type StoredLoss } from "../../edit/edit-model";
import { dropPastes, unsavedPaste } from "../paste-sessions";
import type { PlanSaveOutcome } from "./plan-save";
import { Planner, PlannerSeedContext, type PlannerSeed } from "./Planner";

/**
 * "Planejar pelo sumário" in a real DOM (T242, D47 frames 5a-5c): the pasted contents open on the
 * preview with Save focused, a doubtful line is decided in its place (the segmented choice starts on
 * "Deixar de fora"), ⌘↵ saves what the preview shows, ⌘↵ in the text only opens the preview, Esc
 * leaves a pristine planner and asks before dropping a choice, a refused save keeps the text and
 * offers "Recarregar", and "Editar plano" saved unchanged sends the stored plan exactly.
 */

const pt = createTranslator("pt-BR");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
  enableFocus();
  // A focused text field makes React watch it the legacy way here (the test DOM has no `oninput`).
  for (const tag of ["textarea", "input"]) {
    const proto = Object.getPrototypeOf(dom.document.createElement(tag)) as Record<string, unknown>;
    proto.attachEvent ??= () => undefined;
    proto.detachEvent ??= () => undefined;
  }
  // React keeps the selection across a commit that moves the focus out of a field.
  const view = dom.window as unknown as Record<string, unknown>;
  view.getSelection ??= () => ({
    rangeCount: 0,
    removeAllRanges: () => undefined,
    addRange: () => undefined
  });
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
/** A field's own handlers, as React gives them (the test DOM has no input or paste events). */
const handlers = (element: Element) => {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$")) ?? "";
  return (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[key]!;
};

let containerSerial = 0;

async function plan(
  seed: PlannerSeed | null,
  onSave: (entries: ContentsPlanEntry[], accepted?: string) => Promise<PlanSaveOutcome>,
  options: {
    plan?: ContentsPlanEntry[];
    onReload?: () => Promise<{ ok: boolean; planChanged: boolean }>;
    containerId?: string;
  } = {}
) {
  const onClose = vi.fn();
  const save = vi.fn(onSave);
  // Each planner its own container: a session one test leaves never opens in the next (L2).
  containerSerial += 1;
  const element = (
    <Planner
      t={pt}
      containerId={options.containerId ?? `book-${containerSerial}`}
      unit="chapters"
      containerType="Book"
      plan={options.plan ?? null}
      written={2}
      onSave={save}
      onReload={options.onReload ?? (async () => ({ ok: true, planChanged: false }))}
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
    // F1: the first line still waiting takes the focus (its number field), not "Guardar plano".
    expect(dom.document.activeElement?.hasAttribute("data-plan-number")).toBe(true);
    // H1: every pasted line is accounted for once (9 pasted: 7 + 2).
    expect(q("[data-plan-count]").textContent).toBe(
      "7 capítulos planejados · 2 linhas para conferir"
    );
    expect(text(), "the written parts are said to stay").toContain("2 capítulos");
    // G3: the header and the footer count the same lines.
    expect(q("[data-plan-count]").textContent).toContain("2 linhas para conferir");
    expect(q("[data-plan-status]").textContent).toContain("2 linhas para conferir");
    // G4: what saving does, where it is pressed.
    expect(q("[data-plan-consequence]").textContent).toContain("não cria capítulos nem gera notas");
    // "Prefácio" and "Notas" wait in their place, "Deixar de fora" chosen from the start.
    expect(dom.document.querySelectorAll("[data-plan-unknown]")).toHaveLength(2);
    expect(q('[data-plan-out="0"]').getAttribute("data-state")).toBe("on");
    expect(text()).toContain("Sem número reconhecido");
    // T243: the reason is a phrase; the default state after it is its own sentence.
    expect(text()).toContain("Sem número reconhecido. Por enquanto, fica fora do plano.");
    // H2: the choice says what it does.
    expect(q('[data-plan-keep="8"]').textContent).toBe("Manter sem número");
    expect(q('[data-plan-number="8"]').getAttribute("placeholder")).toBe("nº");
    await click(q('[data-plan-keep="8"]'));
    // M3: the decision shows as a state, as a kept part looks, with "Mudar"; the header says it alike.
    expect(q('[data-plan-unknown="8"]').textContent).toContain("mantida sem número");
    expect(dom.document.activeElement?.getAttribute("data-plan-change")).toBe("8");
    expect(dom.document.querySelector('[data-plan-number="8"]')).toBeNull();
    expect(q("[data-plan-count]").textContent).toBe(
      "7 capítulos planejados · 1 mantida sem número · 1 linha para conferir"
    );
    // H4: the pencil is named and labelled on hover.
    expect(q("[data-plan-fix]").getAttribute("aria-label")).toMatch(/^Corrigir “/);
    expect(q("[data-plan-status]").textContent).toContain("1 linha para conferir");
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
    expect(entries[7]).toEqual({ title: "Notas", pages: { start: "187" } });
    // G2: the notice counts honestly and names the line left out.
    expect(onClose).toHaveBeenCalledWith(
      "Plano guardado: 7 capítulos e 1 parte sem número. 1 linha ficou de fora: “Prefácio — Antonio Candido”."
    );
  });

  it("hands the focus from the field to Save when a paste opens the preview (the e2e's ⌘↵)", async () => {
    await plan(null, async () => ({ status: "saved" }));
    const field = q("[data-plan-text]");
    expect(dom.document.activeElement).toBe(field);
    await dom.act(() => handlers(field).onChange!({ target: { value: pdfContents } }));
    await dom.act(() => handlers(field).onPaste!({}));
    await settle(4);
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
    expect(q("[data-planner]").getAttribute("data-planner")).toBe("preview");
    // F1: the first line still waiting takes the focus (its number field), not "Guardar plano".
    expect(dom.document.activeElement?.hasAttribute("data-plan-number")).toBe(true);
  });

  it("⌘↵ in the text opens the preview and saves nothing (C10)", async () => {
    const { save } = await plan(null, async () => ({ status: "saved" }));
    const field = q("[data-plan-text]");
    await dom.act(() => handlers(field).onChange!({ target: { value: pdfContents } }));
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save).not.toHaveBeenCalled();
    expect(q("[data-planner]").getAttribute("data-planner")).toBe("preview");
    // F1: the first line still waiting takes the focus (its number field), not "Guardar plano".
    expect(dom.document.activeElement?.hasAttribute("data-plan-number")).toBe(true);
  });

  it("leaves a pristine planner with Esc; with a choice made, asks first (C11)", async () => {
    const pristine = await plan({ text: pdfContents }, async () => ({ status: "saved" }));
    dom.key(q("[data-planner]"), "Escape");
    await settle();
    expect(pristine.onClose).toHaveBeenCalledWith(null);
    await dom.dispose();

    dom = createTestDom();
    const chosen = await plan({ text: pdfContents }, async () => ({ status: "saved" }));
    await click(q('[data-plan-keep="0"]'));
    dom.key(q("[data-planner]"), "Escape");
    await settle();
    expect(chosen.onClose).not.toHaveBeenCalled();
    const dialog = q('[role="alertdialog"]');
    expect(dialog.textContent).toContain("Descartar o sumário?");
    const discard = [...dialog.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Descartar")
    )!;
    await click(discard);
    await settle();
    expect(chosen.onClose).toHaveBeenCalledWith(null);
    expect(chosen.save).not.toHaveBeenCalled();
  });

  it("keeps the paste and every decision across a tab switch; the page asks before dropping it (L2)", async () => {
    const containerId = "book-session";
    await plan(null, async () => ({ status: "saved" }), { containerId });
    const field = q("[data-plan-text]");
    await dom.act(() => handlers(field).onChange!({ target: { value: pdfContents } }));
    await dom.act(() => handlers(field).onPaste!({}));
    await settle(4);
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))));
    await click(q('[data-plan-keep="8"]'));
    expect(unsavedPaste(containerId)).not.toBeNull();
    // The tab switch unmounts the planner; coming back shows the paste and the choice.
    await dom.dispose();
    dom = createTestDom();
    enableFocus();
    await plan(null, async () => ({ status: "saved" }), { containerId });
    expect(q("[data-planner]").getAttribute("data-planner")).toBe("preview");
    expect(q('[data-plan-unknown="8"]').getAttribute("data-decision")).toBe("keep");
    expect(q("[data-plan-count]").textContent).toContain("1 mantida sem número");
    // The page's guard asks with the planner's own question; discarding forgets the session.
    expect(unsavedPaste(containerId)?.copy.title).toBe("sourcePage.plan.leave.title");
    dropPastes(containerId);
    expect(unsavedPaste(containerId)).toBeNull();
  });

  it("keeps the text when the book changed meanwhile, and reloads on “Recarregar”", async () => {
    const onReload = vi.fn(async () => ({ ok: true, planChanged: true }));
    const { save, onClose } = await plan(
      { text: pdfContents },
      async () => ({ status: "changed" }),
      { onReload }
    );
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(q("[data-plan-status]").textContent).toMatch(/livro mudou/u);
    // The preview is still there, with every line.
    expect(dom.document.querySelectorAll("[data-plan-entry]")).toHaveLength(7);
    const reload = [...dom.document.querySelectorAll("[data-plan-status] button")][0]!;
    await click(reload);
    await settle();
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(q("[data-plan-status]").textContent, "says the stored plan changed").toContain(
      "o plano salvo mudou"
    );
  });

  it("names “Número” once over the doubtful lines; after a failed save the button says it retries (T243 r3)", async () => {
    await plan({ text: pdfContents }, async () => ({ status: "failed" }));
    const heads = dom.document.querySelectorAll("[data-plan-number-head]");
    expect(heads).toHaveLength(1);
    expect(heads[0]!.textContent).toBe("Número");
    expect(dom.document.querySelectorAll("label")).toHaveLength(0);
    const field = q('[data-plan-number="8"]');
    expect(field.getAttribute("aria-labelledby")).toContain(heads[0]!.id);
    const button = () => q("[data-plan-save]").textContent ?? "";
    expect(button()).toContain("Guardar plano");
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(button()).toContain("Tentar de novo");
  });

  it("refuses a stored descriptor in an older form, saying so, with the text kept (C5)", async () => {
    await plan({ text: pdfContents }, async () => ({ status: "legacy" }));
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(q("[data-plan-status]").textContent).toContain("formato antigo");
    expect(q("[data-planner]").getAttribute("data-planner")).toBe("preview");
  });

  it("asks for an older form's losses as the container's saves do; only the accept saves (T241)", async () => {
    const losses = [
      { field: "legacyField", key: "legacyField", reason: "unknown", value: "x" }
    ] as StoredLoss[];
    const { save, onClose } = await plan(
      { text: pdfContents },
      async (_entries: ContentsPlanEntry[], accepted?: string): Promise<PlanSaveOutcome> =>
        accepted === lossKey(losses) ? { status: "saved" } : { status: "losses", losses }
    );
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    expect(q("[data-loss-line]").textContent).toContain(
      "Este salvamento remove 1 valor antigo.Esta fonte os guarda num formato que o app não aceita mais"
    );
    // The list holds the focus: a second ⌘↵ saves nothing, and the accept waits for its guard.
    expect(dom.document.activeElement).toBe(q("[data-loss-line]"));
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    const accept = q("[data-plan-save-anyway]");
    expect(accept.textContent).toBe("Salvar mesmo assim");
    // X5: the accept stands in the save's place; no live "Guardar plano" that does nothing.
    expect(dom.document.querySelector("[data-plan-save]")).toBeNull();
    expect(accept.closest("[data-loss-line]")).toBeNull();
    await click(accept);
    await settle();
    expect(save).toHaveBeenCalledTimes(1);
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 650)));
    await click(q("[data-plan-save-anyway]"));
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[1]).toBe(lossKey(losses));
    expect(onClose).toHaveBeenCalled();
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

  it("corrects a recognised row in place before saving (C8)", async () => {
    const { save } = await plan({ text: "1. Fahrenheit\n2. Apollo" }, async () => ({
      status: "saved"
    }));
    await click(q("[data-plan-fix]"));
    const title = q('[id$="-fix-title"]');
    await dom.act(() => handlers(title).onChange!({ target: { value: "Fahrenheit 451" } }));
    await click([...dom.document.querySelectorAll("[data-plan-fixing] button")].at(-1)!);
    await settle();
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save.mock.calls[0]![0][0]).toEqual({ number: "1", title: "Fahrenheit 451" });
  });

  it("a number typed keeps the line as that chapter, and the choice says so (H2)", async () => {
    const { save } = await plan({ text: pdfContents }, async () => ({ status: "saved" }));
    const field = q('[data-plan-number="8"]');
    await dom.act(() => handlers(field).onChange!({ target: { value: "8" } }));
    expect(q('[data-plan-keep="8"]').textContent).toBe("Manter como capítulo 8");
    expect(q('[data-plan-keep="8"]').getAttribute("data-state")).toBe("on");
    expect(q("[data-plan-count]").textContent).toBe(
      "8 capítulos planejados · 1 linha para conferir"
    );
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save.mock.calls[0]![0].at(-1)).toEqual({
      number: "8",
      title: "Notas",
      pages: { start: "187" }
    });
  });

  it("an edited saved line the parser doubts opens kept, saying it was in the plan (K3)", async () => {
    const saved: ContentsPlanEntry[] = [
      { number: "1", title: "Um" },
      { title: "Notas" },
      { number: "2", title: "Dois" }
    ];
    const { save } = await plan(
      { text: "1. Um\nNotas finais\n2. Dois" },
      async () => ({ status: "saved" }),
      { plan: saved }
    );
    expect(q("[data-plan-unknown]").getAttribute("data-decision")).toBe("keep");
    // M3: kept as a state, saying it was in the plan; "Mudar" opens the choice on "Manter".
    expect(q("[data-plan-unknown]").textContent).toContain("mantida sem número");
    expect(q("[data-plan-unknown]").textContent).toContain("já estava no plano");
    expect(q("[data-plan-count]").textContent).toBe(
      "2 capítulos planejados · 1 mantida sem número"
    );
    await click(q("[data-plan-change]"));
    expect(text()).toContain("Já estava no plano: continua nele.");
    expect(q("[data-plan-keep]").getAttribute("data-state")).toBe("on");
    expect(dom.document.activeElement?.hasAttribute("data-plan-keep")).toBe(true);
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(save.mock.calls[0]![0]).toEqual([
      { number: "1", title: "Um" },
      { title: "Notas finais" },
      { number: "2", title: "Dois" }
    ]);
  });

  it("opens “Editar plano” on the saved plan and, saved unchanged, sends it exactly (C3)", async () => {
    const saved: ContentsPlanEntry[] = [
      { number: "1", title: "Fahrenheit 451" },
      { number: "A", title: "Apêndice" },
      { number: "3", title: "Os 300", pages: { start: "29" } },
      { title: "300 de Esparta" },
      { number: "4", title: "Fim", pages: { start: "s/n" } },
      { number: "5", title: "E então..." }
    ];
    const { save } = await plan(null, async () => ({ status: "saved" }), { plan: saved });
    expect(q("[data-planner]").getAttribute("data-planner")).toBe("preview");
    expect(dom.document.querySelectorAll("[data-plan-unknown]")).toHaveLength(0);
    dom.key(q("[data-planner]"), "Enter", { metaKey: true });
    await settle();
    expect(JSON.stringify(save.mock.calls[0]![0]), "saved again unchanged").toBe(
      JSON.stringify(saved)
    );
  });
});
