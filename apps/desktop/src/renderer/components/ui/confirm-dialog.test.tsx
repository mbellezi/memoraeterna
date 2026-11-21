// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { ConfirmDialog, type ConfirmDialogProps } from "./confirm-dialog";

const t = createTranslator("pt-BR");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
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
const alertText = () => dom.host.querySelector('[role="alert"]')?.textContent ?? null;

async function press(name: string) {
  await dom.act(() => {
    button(name)?.click();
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
    expect(button("Apagar registros")?.className).toContain("bg-accent");
  });

  it("colours a destructive action with the danger tokens and gives Cancel the first focus", async () => {
    // Without the danger rule the first focus lands on the field (in this DOM, on the dialog box).
    await dom.render(dialog({ danger: true, children: <input aria-label="Dias" /> }));
    expect(button("Apagar registros")?.className).toContain("bg-danger");
    expect(button("Apagar registros")?.className).not.toMatch(/\b(?:red|rose)-\d/u);
    expect(dom.document.activeElement?.textContent).toBe("Cancelar");
  });

  it("runs an async action: working words, both buttons off, then closes on null", async () => {
    const work = pending<string | null>();
    const onOpenChange = vi.fn();
    await dom.render(
      dialog({ onConfirm: () => work.promise, onOpenChange, busyLabel: "Apagando…" })
    );
    await press("Apagar registros");
    expect(button("Apagando…")?.disabled).toBe(true);
    expect(button("Cancelar")?.disabled).toBe(true);
    expect(dom.host.querySelector('[role="dialog"]')?.getAttribute("aria-busy")).toBe("true");
    expect(onOpenChange).not.toHaveBeenCalled();
    await dom.act(async () => {
      work.resolve(null);
      await work.promise;
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("keeps a failure in place as a sentence and lets the person try again", async () => {
    const onConfirm = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce("O disco está cheio. Libere espaço e tente de novo.")
      .mockResolvedValueOnce(null);
    const onOpenChange = vi.fn();
    await dom.render(dialog({ onConfirm, onOpenChange }));
    await press("Apagar registros");
    expect(alertText()).toBe("O disco está cheio. Libere espaço e tente de novo.");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(button("Apagar registros")?.disabled).toBe(false);
    expect(button("Cancelar")?.disabled).toBe(false);
    await press("Apagar registros");
    expect(alertText()).toBeNull();
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("says that it did not work when the action throws", async () => {
    await dom.render(dialog({ onConfirm: () => Promise.reject(new Error("EACCES")) }));
    await press("Apagar registros");
    expect(alertText()).toBe(t("ui.confirm.failed"));
    expect(alertText()).not.toContain("EACCES");
  });

  it("leaves the open state to a caller whose action answers nothing", async () => {
    const onOpenChange = vi.fn();
    await dom.render(dialog({ onConfirm: () => undefined, onOpenChange }));
    await press("Apagar registros");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(alertText()).toBeNull();
  });

  it("holds while the caller is busy: buttons off, the default working words, no ×, Esc waits", async () => {
    const onOpenChange = vi.fn();
    await dom.render(dialog({ busy: true, onOpenChange }));
    expect(button(t("ui.confirm.working"))?.disabled).toBe(true);
    expect(button("Cancelar")?.disabled).toBe(true);
    expect(dom.host.querySelector(`[aria-label="${t("ui.close")}"]`)).toBeNull();
    dom.key(dom.document.activeElement ?? dom.host, "Escape");
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("closes with Esc and with Cancel when idle", async () => {
    const onOpenChange = vi.fn();
    await dom.render(dialog({ onOpenChange }));
    await press("Cancelar");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    onOpenChange.mockClear();
    dom.key(dom.document.activeElement ?? dom.host, "Escape");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the caller's failure, and keeps the action off until the form allows it", async () => {
    await dom.render(dialog({ error: "A contagem falhou.", canConfirm: false }));
    expect(alertText()).toBe("A contagem falhou.");
    expect(button("Apagar registros")?.disabled).toBe(true);
    expect(button("Cancelar")?.disabled).toBe(false);
  });

  it("forgets a failure once it closes", async () => {
    await dom.render(dialog({ onConfirm: () => "Não deu certo." }));
    await press("Apagar registros");
    expect(alertText()).toBe("Não deu certo.");
    await dom.render(dialog({ open: false, onConfirm: () => "Não deu certo." }));
    await dom.render(dialog({ onConfirm: () => "Não deu certo." }));
    expect(alertText()).toBeNull();
  });

  it("renders what the person reads or fills in before the buttons", async () => {
    await dom.render(dialog({ children: <label htmlFor="days">Mais antigos que</label> }));
    const label = dom.host.querySelector("label");
    expect(label?.textContent).toBe("Mais antigos que");
    // 4: DOCUMENT_POSITION_FOLLOWING.
    expect(label?.compareDocumentPosition(button("Cancelar")!)).toBe(4);
  });
});
