// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { closeTopDialog, openDialogs } from "../../lib/close-panel";
import { ConfirmDialog, ConfirmDialogStage, type ConfirmDialogProps } from "./confirm-dialog";
import { RadioGroup } from "./radio-group";

const t = createTranslator("pt-BR");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
  // Radix's radio asks whether it sits in a form; this DOM has no form constructor of its own.
  Object.defineProperty(globalThis, "HTMLFormElement", {
    value: (dom.window as unknown as { HTMLFormElement?: unknown }).HTMLFormElement ?? class {},
    configurable: true,
    writable: true
  });
  // Radix moves focus with `element.focus()`: route it to the page's focus, as a browser would.
  Object.defineProperty(dom.window.HTMLElement.prototype, "focus", {
    value(this: HTMLElement) {
      dom.focus(this);
    },
    configurable: true,
    writable: true
  });
});
afterEach(async () => {
  await dom.dispose();
});

/** A promise and the hands that settle it, so a test holds the action half-way. */
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function dialog(props: Partial<ConfirmDialogProps> = {}) {
  return (
    <ConfirmDialog
      t={t}
      open
      onOpenChange={() => undefined}
      title="Apagar 12 registros?"
      description="Os registros somem para sempre. As fontes e as notas ficam."
      confirmLabel="Apagar registros"
      onConfirm={() => null}
      portal={false}
      {...props}
    />
  );
}

const buttons = () => [...dom.host.querySelectorAll("button")] as HTMLButtonElement[];
const button = (name: string) => buttons().find((entry) => entry.textContent === name);
const action = () => button("Apagar registros")!;
const cancel = () => button("Cancelar")!;
const alertText = () => dom.host.querySelector('[role="alert"]')?.textContent ?? null;
const statusText = () => dom.host.querySelector('[role="status"]')?.textContent ?? null;

async function press(target: HTMLButtonElement | undefined) {
  await dom.act(() => {
    target?.click();
  });
}

async function settle<T>(work: ReturnType<typeof pending<T>>, value: T) {
  await dom.act(async () => {
    work.resolve(value);
    await work.promise;
  });
}

describe("the confirm dialog", () => {
  it("is a dialog named by its question, Cancel first and the action last, named by what it does", async () => {
    await dom.render(dialog());
    const root = dom.host.querySelector('[role="dialog"]');
    expect(root).not.toBeNull();
    expect(root?.querySelector("h2")?.textContent).toBe("Apagar 12 registros?");
    const names = buttons().map((entry) => entry.textContent);
    expect(names.indexOf("Cancelar")).toBeLessThan(names.indexOf("Apagar registros"));
    expect(action().className).toContain("bg-accent");
    // The status line is there before anything runs, empty, so its words are announced on arrival.
    expect(statusText()).toBe("");
  });

  it("colours a destructive action with the danger tokens and gives Cancel the first focus", async () => {
    await dom.render(dialog({ danger: true }));
    expect(action().className).toContain("bg-danger");
    expect(action().className).not.toMatch(/\b(?:red|rose)-\d/u);
    expect(dom.document.activeElement).toBe(cancel());
  });

  it("gives a destructive form's first focus to its first field, never to the action", async () => {
    await dom.render(
      dialog({
        danger: true,
        children: (
          <>
            <input aria-label="Dias" disabled />
            <input aria-label="Quantidade" />
          </>
        )
      })
    );
    expect(dom.document.activeElement?.getAttribute("aria-label")).toBe("Quantidade");
  });

  it("skips a field a disabled fieldset turns off, which carries no disabled attribute of its own", async () => {
    await dom.render(
      dialog({
        danger: true,
        children: (
          <>
            <fieldset disabled>
              <input aria-label="A" />
            </fieldset>
            <input aria-label="B" />
          </>
        )
      })
    );
    expect(dom.document.activeElement?.getAttribute("aria-label")).toBe("B");
  });

  it("gives a radio group's first focus to its chosen radio, the group's tab stop", async () => {
    await dom.render(
      dialog({
        danger: true,
        children: (
          <RadioGroup
            label="O que apagar"
            value="attachments"
            onValueChange={() => undefined}
            options={[
              { value: "all", label: "Tudo" },
              { value: "attachments", label: "Só os anexos" }
            ]}
          />
        )
      })
    );
    const focused = dom.document.activeElement;
    expect(focused?.getAttribute("role")).toBe("radio");
    expect(focused?.getAttribute("aria-checked")).toBe("true");
    expect(dom.document.querySelector(`label[for="${focused?.id}"]`)?.textContent).toBe(
      "Só os anexos"
    );
  });

  it("runs an async action: the ring and the working words in the status line, then closes on null", async () => {
    const work = pending<string | null>();
    const onOpenChange = vi.fn();
    await dom.render(
      dialog({ onConfirm: () => work.promise, onOpenChange, busyLabel: "Apagando…" })
    );
    await press(action());
    expect(statusText()).toBe("Apagando…");
    expect(dom.host.querySelector('[role="status"] [aria-hidden="true"]')).not.toBeNull();
    // The action keeps its name, its strength and its focusability; both buttons only say they wait.
    expect(action().hasAttribute("disabled")).toBe(false);
    expect(action().getAttribute("aria-disabled")).toBe("true");
    expect(cancel().hasAttribute("disabled")).toBe(false);
    expect(cancel().getAttribute("aria-disabled")).toBe("true");
    // Flagged for Cmd-W with a data attribute: `aria-busy` could hold back the status line's words.
    const root = dom.host.querySelector('[role="dialog"]');
    expect(root?.getAttribute("data-busy")).toBe("true");
    expect(root?.hasAttribute("aria-busy")).toBe(false);
    expect(dom.host.querySelector(`[aria-label="${t("ui.close")}"]`)).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    await settle(work, null);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does nothing on a second press, Cancel or Esc while the action runs", async () => {
    const work = pending<string | null>();
    const onConfirm = vi.fn(() => work.promise);
    const onOpenChange = vi.fn();
    await dom.render(dialog({ onConfirm, onOpenChange }));
    await press(action());
    await press(action());
    await press(cancel());
    dom.key(dom.document.activeElement ?? dom.host, "Escape");
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalled();
    await settle(work, "Não deu certo.");
  });

  it("swallows Cmd-W while the action runs, and answers it again once idle", async () => {
    const work = pending<string | null>();
    const onOpenChange = vi.fn();
    await dom.render(dialog({ onConfirm: () => work.promise, onOpenChange }));
    // The Escape that Cmd-W sends to a custom dialog, built in this page's DOM.
    const escape = () =>
      Object.assign(new dom.window.Event("keydown", { bubbles: true, cancelable: true }), {
        key: "Escape"
      });
    await press(action());
    expect(closeTopDialog(openDialogs(dom.host), escape)).toBe(true);
    expect(onOpenChange).not.toHaveBeenCalled();
    await settle(work, "Não deu certo.");
    expect(dom.host.querySelector('[role="dialog"]')?.hasAttribute("data-busy")).toBe(false);
    await dom.act(() => {
      closeTopDialog(openDialogs(dom.host), escape);
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("gives the status line a row of its own, so long words wrap there and the buttons stay put", async () => {
    const work = pending<string | null>();
    await dom.render(
      dialog({
        onConfirm: () => work.promise,
        confirmLabel: "Apagar tudo e recomeçar",
        busyLabel: "Apagando os registros antigos e as notas…"
      })
    );
    const row = () => button("Apagar tudo e recomeçar")!.parentElement!;
    const status = () => dom.host.querySelector('[role="status"]')!;
    const before = row().outerHTML.replace(/ data-state="[^"]*"/gu, "");
    await press(button("Apagar tudo e recomeçar"));
    expect(statusText()).toBe("Apagando os registros antigos e as notas…");
    // Both buttons share their own wrapping row; the status line is outside it, a sibling above it.
    expect(row().contains(cancel())).toBe(true);
    expect(row().contains(status())).toBe(false);
    expect(status().nextElementSibling).toBe(row());
    // The line keeps its height while empty and lets the words wrap; the footer itself never wraps.
    expect(status().className).toContain("min-h-5");
    expect(status().parentElement?.className).not.toContain("flex-wrap");
    expect(status().querySelector("span:not([aria-hidden])")?.className).toContain("min-w-0");
    // Working changes no size or place: only the busy flags and the wait cursor come and go.
    const settled = (html: string) =>
      html
        .replace(/ (?:data-state|aria-disabled|data-busy)="[^"]*"/gu, "")
        .replaceAll(" cursor-wait", "");
    expect(settled(row().outerHTML)).toBe(settled(before));
    await settle(work, null);
  });

  it("keeps a failure in place as a sentence, with focus still on the action to try again", async () => {
    const onConfirm = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce("O disco está cheio. Libere espaço e tente de novo.")
      .mockResolvedValueOnce(null);
    const onOpenChange = vi.fn();
    await dom.render(dialog({ onConfirm, onOpenChange }));
    dom.focus(action());
    await press(action());
    expect(alertText()).toBe("O disco está cheio. Libere espaço e tente de novo.");
    expect(dom.document.activeElement).toBe(action());
    expect(statusText()).toBe("");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(action().hasAttribute("aria-disabled")).toBe(false);
    await press(action());
    expect(alertText()).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says that it did not work when the action rejects or throws", async () => {
    await dom.render(dialog({ onConfirm: () => Promise.reject(new Error("EACCES")) }));
    await press(action());
    expect(alertText()).toBe(t("ui.confirm.failed"));
    expect(alertText()).not.toContain("EACCES");
    await dom.render(
      dialog({
        onConfirm: () => {
          throw new Error("EPERM");
        }
      })
    );
    await press(action());
    expect(alertText()).toBe(t("ui.confirm.failed"));
  });

  it("leaves the open state to a caller whose synchronous action answers nothing", async () => {
    const onOpenChange = vi.fn();
    await dom.render(dialog({ onConfirm: () => undefined, onOpenChange }));
    await press(action());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(alertText()).toBeNull();
  });

  it("refuses, at compile time, an async action that answers nothing", () => {
    // @ts-expect-error An async `onConfirm` must answer `null` or a sentence.
    const silent: ConfirmDialogProps["onConfirm"] = async () => {};
    const answered: ConfirmDialogProps["onConfirm"] = async () => null;
    expect([silent, answered]).toHaveLength(2);
  });

  it("holds while the caller is busy, then keeps focus on the action when its work fails", async () => {
    const onOpenChange = vi.fn();
    await dom.render(dialog({ busy: true, onOpenChange }));
    dom.focus(action());
    expect(statusText()).toBe(t("ui.confirm.working"));
    expect(action().getAttribute("aria-disabled")).toBe("true");
    expect(cancel().getAttribute("aria-disabled")).toBe("true");
    expect(dom.host.querySelector(`[aria-label="${t("ui.close")}"]`)).toBeNull();
    dom.key(dom.document.activeElement ?? dom.host, "Escape");
    await press(cancel());
    expect(onOpenChange).not.toHaveBeenCalled();
    await dom.render(dialog({ busy: false, error: "A limpeza falhou.", onOpenChange }));
    expect(alertText()).toBe("A limpeza falhou.");
    expect(dom.document.activeElement).toBe(action());
  });

  it("closes with Esc and with Cancel when idle", async () => {
    const onOpenChange = vi.fn();
    await dom.render(dialog({ onOpenChange }));
    await press(cancel());
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    onOpenChange.mockClear();
    dom.key(dom.document.activeElement ?? dom.host, "Escape");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("rests the action in the disabled look until the form allows it, still focusable and doing nothing", async () => {
    const onConfirm = vi.fn();
    await dom.render(dialog({ error: "A contagem falhou.", canConfirm: false, onConfirm }));
    expect(alertText()).toBe("A contagem falhou.");
    // `aria-disabled`, never `disabled`: a natively disabled button that holds the focus loses it.
    expect(action().disabled).toBe(false);
    expect(action().getAttribute("aria-disabled")).toBe("true");
    expect(action().className).toContain("border-dashed");
    expect(action().className).toContain("bg-soft");
    expect(action().className).not.toContain("opacity");
    expect(action().hasAttribute("data-busy")).toBe(false);
    expect(cancel().disabled).toBe(false);
    expect(cancel().hasAttribute("aria-disabled")).toBe(false);
    expect(statusText()).toBe("");
    await press(action());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("keeps the focused action focused when a run ends with the form no longer allowing it (R2-11)", async () => {
    const work = pending<string | null>();
    await dom.render(dialog({ onConfirm: () => work.promise }));
    dom.focus(action());
    await press(action());
    expect(dom.document.activeElement).toBe(action());
    await dom.render(dialog({ onConfirm: () => work.promise, canConfirm: false }));
    expect(action().disabled).toBe(false);
    expect(action().getAttribute("aria-disabled")).toBe("true");
    expect(dom.document.activeElement).toBe(action());
    await settle(work, "Falhou.");
  });

  it("says what the caller is still preparing on the status line, closable, the action waiting", async () => {
    const onOpenChange = vi.fn();
    await dom.render(
      dialog({ pending: "Contando os registros…", canConfirm: false, onOpenChange })
    );
    expect(statusText()).toBe("Contando os registros…");
    expect(dom.host.querySelector('[role="status"] [aria-hidden="true"]')).not.toBeNull();
    expect(dom.host.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(action().getAttribute("aria-disabled")).toBe("true");
    expect(cancel().hasAttribute("aria-disabled")).toBe(false);
    expect(dom.host.querySelector('[role="dialog"]')?.hasAttribute("data-busy")).toBe(false);
    // × hides only while working, so it stays while preparing.
    expect(dom.host.querySelector(`[aria-label="${t("ui.close")}"]`)).not.toBeNull();
    await press(cancel());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    // While the action runs, its working words win over the preparing ones.
    await dom.render(dialog({ pending: "Contando os registros…", busy: true }));
    expect(statusText()).toBe(t("ui.confirm.working"));
  });

  it("puts a failure in the status line's row, so the buttons keep their offset", async () => {
    await dom.render(dialog({ error: "A contagem falhou." }));
    const alert = dom.host.querySelector('[role="alert"]')!;
    const status = dom.host.querySelector('[role="status"]')!;
    // One footer: the failure, then the status line (still mounted, without its reserved height).
    expect(alert.parentElement).toBe(status.parentElement);
    expect(alert.nextElementSibling).toBe(status);
    expect(status.className).not.toContain("min-h-5");
    // The empty line gives back the row gap, so the failure stands exactly where the line stood.
    expect(status.className).toContain("-mt-2");
    await dom.render(dialog());
    expect(dom.host.querySelector('[role="status"]')?.className).toContain("min-h-5");
  });

  it("forgets a failure once it closes", async () => {
    await dom.render(dialog({ onConfirm: () => "Não deu certo." }));
    await press(action());
    expect(alertText()).toBe("Não deu certo.");
    await dom.render(dialog({ open: false, onConfirm: () => "Não deu certo." }));
    await dom.render(dialog({ onConfirm: () => "Não deu certo." }));
    expect(alertText()).toBeNull();
  });

  it("ignores a run that settles after its dialog closed and opened again", async () => {
    for (const late of [null, "Não deu certo."] as const) {
      const work = pending<string | null>();
      const onOpenChange = vi.fn();
      const props = { onConfirm: () => work.promise, onOpenChange };
      await dom.render(dialog(props));
      await press(action());
      await dom.render(dialog({ ...props, open: false }));
      await dom.render(dialog(props));
      expect(statusText()).toBe("");
      expect(action().hasAttribute("aria-disabled")).toBe(false);
      await settle(work, late);
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(alertText()).toBeNull();
      await dom.render(dialog({ ...props, open: false }));
    }
  });

  it("starts clean when a run settles in the same update that closes it", async () => {
    for (const late of [null, "Não deu certo."] as const) {
      const work = pending<string | null>();
      const props = { onConfirm: () => work.promise };
      await dom.render(dialog(props));
      await press(action());
      // Settle and close without awaiting in between, then open again.
      await dom.act(async () => {
        work.resolve(late);
        void dom.render(dialog({ ...props, open: false }));
        await work.promise;
      });
      await dom.render(dialog(props));
      expect(alertText()).toBeNull();
      expect(statusText()).toBe("");
      expect(action().hasAttribute("aria-disabled")).toBe(false);
      await dom.render(dialog({ ...props, open: false }));
    }
  });

  it("renders what the person reads or fills in before the buttons", async () => {
    await dom.render(dialog({ children: <label htmlFor="days">Mais antigos que</label> }));
    const label = dom.host.querySelector("label");
    expect(label?.textContent).toBe("Mais antigos que");
    const order = [...dom.host.querySelectorAll("label, button")];
    expect(order.indexOf(label!)).toBeLessThan(order.indexOf(cancel()));
  });

  it("stands open without a trap only through the screens-only stage", async () => {
    await dom.render(
      <ConfirmDialogStage
        t={t}
        open
        onOpenChange={() => undefined}
        title="Apagar 12 registros?"
        confirmLabel="Apagar registros"
        onConfirm={() => null}
        danger
        portal={false}
      />
    );
    expect(dom.host.querySelector('[role="dialog"]')).not.toBeNull();
    // Several stages stand on one page: none takes the first focus (nor scrolls the page to it).
    expect(dom.host.querySelector('[role="dialog"]')?.contains(dom.document.activeElement)).toBe(
      false
    );
    // The modal confirmation draws its scrim; the stage does not.
    expect(dom.host.innerHTML).not.toContain("var(--scrim)");
    await dom.render(dialog());
    expect(dom.host.innerHTML).toContain("var(--scrim)");
  });
});

describe("the screens-only stage", () => {
  const sources = import.meta.glob<string>(["../../**/*.ts", "../../**/*.tsx"], {
    query: "?raw",
    import: "default",
    eager: true
  });

  it("is imported by the forms gallery alone", () => {
    const importers = Object.entries(sources)
      .filter(([path]) => !/\.test\.tsx?$/u.test(path) && !path.endsWith("/confirm-dialog.tsx"))
      .filter(([, source]) => /\bConfirmDialogStage\b/u.test(source))
      .map(([path]) => path);
    expect(importers).toEqual(["./primitives-forms.tsx"]);
  });
});
