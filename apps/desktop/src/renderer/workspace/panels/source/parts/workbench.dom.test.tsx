// The DOM globals must exist before the panel's modules load: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { renderToString } from "react-dom/server";
import { useEffect, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { SourceDetail } from "../../../../../shared/ipc";
import type { LibraryPart } from "../../../../../shared/ipc-library";
import { markContainerLanding } from "../../../add/container-landing";
import { formatView } from "../../../route";
import { focusPartRow, workbenchStatus } from "../../import/composer/workbench-status";
import type { SourceSnapshot } from "../source-controller";
import { doneProgress } from "../source-panel-fixtures";
import {
  bookDetail,
  bookParts,
  chapterDetail,
  chapterSixDraft,
  issueDetail,
  issueParts,
  workbenchBookAddress,
  workbenchBookId,
  workbenchLastAddress,
  workbenchPartAddress
} from "../source-workbench-fixtures";
import { SourcePanelView, staleWithParts } from "../SourcePanelView";
import { isPartKey, usePartKey } from "./part-key";
import type { OrderEdit } from "./parts-model";
import { OrderSeedContext, PartsTab } from "./PartsTab";
import { deriveWorkbench, useWorkbench, type Workbench } from "./use-workbench";
import { PlanLine } from "./WorkbenchMargin";
import { containerOf, subjectOf, type WorkbenchRead } from "./workbench-controller";

const pt = createTranslator("pt-BR");
const now = new Date(2026, 10, 22, 10, 0).getTime();

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

function workbenchOf(
  detail: SourceDetail,
  parts: LibraryPart[],
  write = vi.fn(),
  draft: Parameters<typeof deriveWorkbench>[1] = null
): Workbench {
  const container = containerOf(detail)!;
  const read: WorkbenchRead = { status: "ready", container, parts, truncated: false };
  return {
    subject: subjectOf(detail),
    read,
    ...deriveWorkbench(read, draft),
    write,
    ordering: false,
    retry: vi.fn(),
    saveOrder: vi.fn(async () => ({ saved: [], stopped: null })),
    attachOrderEditor: () => () => undefined,
    panel: null,
    openPanel: vi.fn(),
    closePanel: vi.fn(),
    savePlan: vi.fn(async () => ({ status: "saved" as const })),
    planBase: null,
    reloadContainer: vi.fn(async () => ({ ok: true, planChanged: false }))
  };
}

/** One Source panel's frame, as the stack draws it: N¹ is listened for on the window. */
function Panel({ name, onPress }: { name: string; onPress: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  usePartKey(root, true, onPress);
  return (
    <section data-surface={name}>
      <div ref={root}>
        <button type="button" data-in={name}>
          a control
        </button>
        <input data-field={name} aria-label="field" />
        <div data-editable={name} />
        <div role="dialog" aria-label="dialog">
          <button type="button" data-dialog={name}>
            in a dialog
          </button>
        </div>
        <div data-full-window="">
          <button type="button" data-layer={name}>
            in a layer
          </button>
        </div>
      </div>
    </section>
  );
}

describe("N¹", () => {
  it("fires on the panel that holds the focus, and only there", async () => {
    const book = vi.fn();
    const part = vi.fn();
    await dom.render(
      <>
        <Panel name="book" onPress={book} />
        <Panel name="part" onPress={part} />
      </>
    );
    const inPart = dom.host.querySelector('[data-in="part"]')!;
    expect(dom.key(inPart, "n")).toBe(false);
    expect(part).toHaveBeenCalledTimes(1);
    expect(book).not.toHaveBeenCalled();
    dom.key(dom.host.querySelector('[data-in="book"]')!, "N");
    expect(book).toHaveBeenCalledTimes(1);
  });

  it("never fires in a field, a contenteditable, a dialog or a full-window layer", async () => {
    const press = vi.fn();
    await dom.render(<Panel name="book" onPress={press} />);
    // linkedom keeps React's "contentEditable" spelling; a browser's HTML document lowercases it.
    dom.host.querySelector("[data-editable]")!.setAttribute("contenteditable", "true");
    for (const selector of ["[data-field]", "[data-editable]", "[data-dialog]", "[data-layer]"])
      expect(dom.key(dom.host.querySelector(selector)!, "n"), selector).toBe(true);
    expect(press).not.toHaveBeenCalled();
  });

  it("never fires during a composition, on a repeat, with a modifier, or for another key", async () => {
    const press = vi.fn();
    await dom.render(<Panel name="book" onPress={press} />);
    const control = dom.host.querySelector("[data-in]")!;
    dom.key(control, "n", { isComposing: true });
    dom.key(control, "n", { repeat: true });
    dom.key(control, "n", { metaKey: true });
    dom.key(control, "n", { shiftKey: true });
    dom.key(control, "m");
    expect(press).not.toHaveBeenCalled();
  });

  it("reads a target outside the panel as not its own", () => {
    const panel = dom.document.createElement("section");
    const outside = dom.document.createElement("button");
    dom.document.body.append(panel, outside);
    const event = {
      key: "n",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      defaultPrevented: false
    };
    expect(isPartKey({ ...event, target: outside }, panel)).toBe(false);
    expect(isPartKey({ ...event, target: panel }, panel)).toBe(true);
    expect(isPartKey({ ...event, target: panel, defaultPrevented: true }, panel)).toBe(false);
  });
});

describe("the parts tab", () => {
  it("names every row in full, marks it for the composer's focus, and keys its write button", async () => {
    const workbench = workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now));
    await dom.render(<PartsTab t={pt} workbench={workbench} unit="chapters" onOpen={vi.fn()} />);
    const list = dom.host.querySelector("ul")!;
    expect(list.getAttribute("aria-label")).toBe("Capítulos");
    const rows = [...dom.host.querySelectorAll("[data-part-row]")];
    expect(rows).toHaveLength(7);
    expect(rows.map((row) => row.getAttribute("aria-label"))).toContain(
      "Capítulo 9, A seta do tempo, gerando notas"
    );
    // The planned rows are named for a screen reader too, though they are not buttons.
    const planned = dom.host.querySelector('[data-planned-row="plan-7"]')!;
    expect(planned.textContent).toContain(
      "Capítulo 8, A origem e o destino do universo, a escrever"
    );
    const write = dom.host.querySelector("[data-part-write]")!;
    expect(write.getAttribute("aria-keyshortcuts")).toBe("N");
    expect(write.textContent).toContain("Escrever capítulo 6");
    expect(dom.host.querySelector('[data-workbench-state="success"]')).not.toBeNull();
  });

  it("lands the entry's mark on one visible panel's write button, quietly, never over the person's focus", async () => {
    enableFocus();
    const detail = bookDetail("pt-BR", now);
    // A hidden panel (behind another tab) never claims it.
    markContainerLanding(detail.id);
    await dom.render(
      <div hidden>
        <PartsTab
          t={pt}
          workbench={workbenchOf(detail, bookParts("pt-BR", now))}
          unit="chapters"
          onOpen={vi.fn()}
        />
      </div>
    );
    expect(dom.document.activeElement?.hasAttribute("data-part-write")).toBe(false);
    // The visible one takes it: the focus with no tip (G7).
    await dom.render(
      <PartsTab
        t={pt}
        workbench={workbenchOf(detail, bookParts("pt-BR", now))}
        unit="chapters"
        onOpen={vi.fn()}
      />
    );
    const write = dom.host.querySelector<HTMLElement>("[data-part-write]")!;
    expect(dom.document.activeElement).toBe(write);
    expect(write.hasAttribute("data-quiet-focus")).toBe(true);
    expect(dom.document.querySelector('[role="tooltip"]')).toBeNull();
    // Taken once: a later render leaves the focus where the person put it.
    await dom.dispose();
    dom = createTestDom();
    enableFocus();
    markContainerLanding(detail.id);
    const field = dom.document.createElement("input");
    dom.document.body.append(field);
    field.focus();
    await dom.render(
      <PartsTab
        t={pt}
        workbench={workbenchOf(detail, bookParts("pt-BR", now))}
        unit="chapters"
        onOpen={vi.fn()}
      />
    );
    expect(dom.document.activeElement, "a field the person types in keeps the focus").toBe(field);
  });

  it("names an issue's tab and rows as articles, with no Ordenar", async () => {
    const workbench = workbenchOf(issueDetail("pt-BR", now), issueParts("pt-BR", now));
    await dom.render(<PartsTab t={pt} workbench={workbench} unit="articles" onOpen={vi.fn()} />);
    expect(dom.host.querySelector("ul")!.getAttribute("aria-label")).toBe("Artigos");
    expect(dom.host.querySelector("[data-part-row]")!.getAttribute("aria-label")).toMatch(
      /^Artigo, /u
    );
    expect(dom.host.querySelector("[data-parts-order]")).toBeNull();
  });

  it("lands the focus on the new part's row once the list shows it (after ⌘↵)", async () => {
    enableFocus();
    vi.useFakeTimers();
    try {
      const parts = bookParts("pt-BR", now);
      const fresh = parts.at(-1)!;
      const before = workbenchOf(
        bookDetail("pt-BR", now),
        parts.filter((part) => part.id !== fresh.id)
      );
      await dom.render(<PartsTab t={pt} workbench={before} unit="chapters" onOpen={vi.fn()} />);
      focusPartRow(fresh.id, 2000);
      await dom.act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(dom.document.activeElement?.getAttribute("data-part-row")).toBeFalsy();
      // The bus's re-read brings the new part: the row appears and the focus lands on it.
      const after = workbenchOf(bookDetail("pt-BR", now), parts);
      await dom.render(<PartsTab t={pt} workbench={after} unit="chapters" onOpen={vi.fn()} />);
      await dom.act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(dom.document.activeElement?.getAttribute("data-part-row")).toBe(fresh.id);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives every planned row its own “Escrever”, which opens the composer on that slot", async () => {
    const write = vi.fn();
    const workbench = workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now), write);
    await dom.render(<PartsTab t={pt} workbench={workbench} unit="chapters" onOpen={vi.fn()} />);
    // The next row (6) keeps its visible action, on the page's target.
    const next = dom.host.querySelector('[data-planned-row="plan-5"] [data-planned-action]');
    expect(next?.textContent).toBe("Escrever");
    // Chapter 8 (the plan's eighth row, index 7): its own "Escrever", named with its slot.
    const eight = dom.host.querySelector<HTMLButtonElement>(
      '[data-planned-row="plan-7"] [data-planned-write]'
    )!;
    expect(eight.getAttribute("aria-label")).toBe(
      "Escrever capítulo 8: A origem e o destino do universo"
    );
    await dom.act(() => {
      eight.click();
    });
    expect(write).toHaveBeenCalledWith(7);
    expect(dom.host.querySelectorAll("[data-planned-write]")).toHaveLength(4);
  });

  it("says why the other planned rows wait while the book holds a draft", async () => {
    const draft = { number: "6", title: "Buracos negros", savedAt: new Date(now).toISOString() };
    const workbench = workbenchOf(
      bookDetail("pt-BR", now),
      bookParts("pt-BR", now),
      vi.fn(),
      draft
    );
    await dom.render(<PartsTab t={pt} workbench={workbench} unit="chapters" onOpen={vi.fn()} />);
    expect(dom.host.querySelector("[data-planned-write]")).toBeNull();
    expect(dom.host.querySelector('[data-planned-row="plan-7"]')!.textContent).toContain(
      "Termine ou descarte o rascunho do capítulo 6 primeiro: o compositor abre nele."
    );
    expect(chapterSixDraft("pt-BR", now).fields.chapterNumber).toBe("6");
  });

  it("opens Ordenar with one field per written row, named by its title", async () => {
    const workbench = workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now));
    await dom.render(<PartsTab t={pt} workbench={workbench} unit="chapters" onOpen={vi.fn()} />);
    await dom.act(() => {
      (dom.host.querySelector("[data-parts-order]") as HTMLElement).click();
    });
    const fields = [...dom.host.querySelectorAll("[data-order-field]")];
    expect(fields).toHaveLength(7);
    expect(fields[0]!.getAttribute("aria-label")).toBe("Número de “Nossa imagem do universo”");
    expect(dom.host.querySelector("[data-order-save]")!.getAttribute("aria-keyshortcuts")).toBe(
      "Meta+Enter"
    );
  });
});

describe("the stale line of a source with parts (A2)", () => {
  const snapshot = { parts: new Map(), summaryRefresh: undefined } as unknown as SourceSnapshot;
  const stale = (detail: SourceDetail, parts: LibraryPart[]) =>
    staleWithParts(detail, snapshot, workbenchOf(detail, parts), pt, vi.fn());

  it("offers the roll-up where the container has its own text", () => {
    const detail = issueDetail("pt-BR", now);
    const html = renderToString(<>{stale(detail, issueParts("pt-BR", now))}</>);
    expect(html).toContain("data-parts-stale");
    expect(html).toContain("O resumo da edição é anterior aos artigos mais recentes.");
    expect(html).toContain("data-refresh-summary");
  });

  it("says it without the action where the container has no text of its own", () => {
    const detail = {
      ...bookDetail("pt-BR", now),
      metadata: { ...bookDetail("pt-BR", now).metadata, summaryStale: true }
    };
    const html = renderToString(<>{stale(detail, bookParts("pt-BR", now))}</>);
    expect(html).toContain("data-parts-stale");
    expect(html).not.toContain("data-refresh-summary");
  });

  it("is absent on a source without parts, which keeps the plain stale line", () => {
    const detail = issueDetail("pt-BR", now);
    expect(stale(detail, [])).toBeNull();
  });
});

describe("N¹ on a part's page", () => {
  it("writes the book's next chapter from one of its chapters", async () => {
    const detail = chapterDetail("pt-BR", now);
    const app = {
      knowledge: {
        getSourceDetail: vi.fn(async (id: string) =>
          id === workbenchBookId ? bookDetail("pt-BR", now) : null
        )
      },
      library: { parts: vi.fn(async () => ({ parts: bookParts("pt-BR", now) })) },
      onAppEvent: () => () => undefined
    };
    Object.defineProperty(dom.window, "app", { configurable: true, value: app });
    const onOpen = vi.fn();
    const snapshot = {
      load: { status: "ready", detail },
      strip: { status: "ready", progress: doneProgress(now) },
      paths: new Map(),
      parts: new Map(),
      cost: { status: "ready", estimate: { billing: "local" } },
      action: { status: "idle" },
      firstSource: false,
      readAt: now,
      relationsEpoch: 0
    } as unknown as SourceSnapshot;
    await dom.render(
      <section data-surface="source">
        <SourcePanelView
          t={pt}
          address={workbenchPartAddress}
          mode="full"
          detail={detail}
          snapshot={snapshot}
          handlers={{ onOpen, onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
        />
      </section>
    );
    await dom.act(() =>
      vi.waitFor(() => expect(dom.host.querySelector("[data-part-write]")).not.toBeNull())
    );
    const write = dom.host.querySelector("[data-part-write]")!;
    expect(write.getAttribute("aria-keyshortcuts")).toBe("N");
    expect(dom.host.querySelector("[data-part-neighbour]")).not.toBeNull();
    dom.key(dom.host.querySelector("h1")!, "n");
    expect(onOpen).toHaveBeenCalledWith(formatView({ view: "import", parentId: workbenchBookId }));
  });
});

function snapshotOf(detail: SourceDetail): SourceSnapshot {
  return {
    load: { status: "ready", detail },
    strip: { status: "ready", progress: doneProgress(now) },
    paths: new Map(),
    parts: new Map(),
    cost: { status: "ready", estimate: { billing: "local" } },
    action: { status: "idle" },
    firstSource: false,
    readAt: now,
    relationsEpoch: 0
  } as unknown as SourceSnapshot;
}

function bookApp() {
  return {
    knowledge: {
      getSourceDetail: vi.fn(async (id: string) =>
        id === workbenchBookId ? bookDetail("pt-BR", now) : null
      )
    },
    library: { parts: vi.fn(async () => ({ parts: bookParts("pt-BR", now) })) },
    onAppEvent: () => () => undefined
  };
}

describe("N¹ and the order editor", () => {
  it("is off while the editor is open, whatever holds the focus", async () => {
    enableFocus();
    Object.defineProperty(dom.window, "app", { configurable: true, value: bookApp() });
    const onOpen = vi.fn();
    const detail = bookDetail("pt-BR", now);
    await dom.render(
      <section data-surface="source">
        <SourcePanelView
          t={pt}
          address={workbenchBookAddress}
          mode="full"
          detail={detail}
          snapshot={snapshotOf(detail)}
          handlers={{ onOpen, onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
        />
      </section>
    );
    await dom.act(() =>
      vi.waitFor(() => expect(dom.host.querySelector("[data-parts-order]")).not.toBeNull())
    );
    await dom.act(() => {
      (dom.host.querySelector("[data-parts-order]") as HTMLElement).click();
    });
    const cancel = [...dom.host.querySelectorAll("[data-parts-ordering] button")].find((button) =>
      button.textContent?.startsWith("Cancelar")
    ) as HTMLButtonElement;
    cancel.focus();
    dom.key(cancel, "n");
    expect(onOpen).not.toHaveBeenCalled();
    // Cancelar closes it: N is back on the list.
    await dom.act(() => {
      cancel.click();
    });
    dom.key(dom.host.querySelector("[data-part-row]")!, "n");
    expect(onOpen).toHaveBeenCalledWith(formatView({ view: "import", parentId: workbenchBookId }));
  });
});

describe("a part's neighbours at the end of the book", () => {
  it("draws the missing one as the kit's unavailable button, with the reason on hover, on focus and as its description", async () => {
    Object.defineProperty(dom.window, "app", { configurable: true, value: bookApp() });
    const detail = chapterDetail("pt-BR", now, 9);
    await dom.render(
      <section data-surface="source">
        <SourcePanelView
          t={pt}
          address={workbenchLastAddress}
          mode="full"
          detail={detail}
          snapshot={snapshotOf(detail)}
          handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
        />
      </section>
    );
    await dom.act(() =>
      vi.waitFor(() => expect(dom.host.querySelector("[data-part-neighbour]")).not.toBeNull())
    );
    const next = dom.host.querySelector('[data-part-neighbour="next"]')!;
    expect(next.getAttribute("aria-disabled")).toBe("true");
    // The form primitives' one disabled language, as "Salvar ordem" on the book's page.
    expect(next.className).toContain("border-dashed");
    expect(next.className).toContain("cursor-not-allowed");
    const reason = dom.document.getElementById(next.getAttribute("aria-describedby")!);
    expect(reason?.textContent).toBe("O capítulo 10 ainda não foi escrito");
    expect(
      dom.host.querySelector('[data-part-neighbour="previous"]')!.getAttribute("aria-disabled")
    ).toBeNull();
  });
});

describe("the focus after ⌘↵, with the book in two panels", () => {
  const partId = "00000000-0000-4000-8000-000000000417";
  const twoPanels = (hiddenFirst = false) => (
    <>
      <div data-panel-id="p1" hidden={hiddenFirst}>
        <button type="button" data-part-row={partId}>
          Capítulo 7
        </button>
      </div>
      <div data-panel-id="p2">
        <button type="button" data-part-row={partId}>
          Capítulo 7
        </button>
      </div>
    </>
  );

  it("lands on the row of the composer's own panel, not the first one in the page", async () => {
    enableFocus();
    await dom.render(twoPanels());
    focusPartRow(partId, 500, undefined, "p2");
    await dom.act(() => new Promise((done) => setTimeout(done, 60)));
    const active = dom.document.activeElement as HTMLElement | null;
    expect(active?.closest("[data-panel-id]")?.getAttribute("data-panel-id")).toBe("p2");
  });

  it("never takes a row in a hidden panel, and finds the book open elsewhere late", async () => {
    enableFocus();
    await dom.render(twoPanels(true));
    // The composer's panel ("p3") no longer shows the book: the stack focused "p2", where it was.
    focusPartRow(partId, 200, undefined, "p3");
    await dom.act(() => new Promise((done) => setTimeout(done, 40)));
    expect(dom.document.activeElement?.getAttribute("data-part-row")).toBeFalsy();
    await dom.act(() => new Promise((done) => setTimeout(done, 160)));
    const active = dom.document.activeElement as HTMLElement | null;
    expect(active?.closest("[data-panel-id]")?.getAttribute("data-panel-id")).toBe("p2");
  });
});

describe("Ordenar: what can be saved, and what is said", () => {
  // The seed is what the person typed, given around this page only (as a screen gives it).
  const page = (bench: Workbench, fields: Record<string, string>) => (
    <OrderSeedContext.Provider value={fields}>
      <PartsTab t={pt} workbench={bench} unit="chapters" onOpen={vi.fn()} />
    </OrderSeedContext.Provider>
  );
  async function openOrder(fields: Record<string, string>, workbench?: Workbench) {
    const bench = workbench ?? workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now));
    await dom.render(page(bench, fields));
    await dom.act(() => {
      (dom.host.querySelector("[data-parts-order]") as HTMLElement).click();
    });
    return bench;
  }
  const numbered = (renumber: Record<number, string>) =>
    bookParts("pt-BR", now).map((part) => {
      const n = Number(part.id.slice(-3)) - 410;
      return renumber[n] === undefined ? part : { ...part, number: renumber[n] };
    });
  const field = (n: number) =>
    dom.host.querySelector<HTMLInputElement>(`[data-order-field="${ch(n)}"]`)!;
  const ch = (n: number) => `00000000-0000-4000-8000-${String(410 + n).padStart(12, "0")}`;
  const save = () => dom.host.querySelector("[data-order-save]") as HTMLButtonElement;
  const status = () => dom.host.querySelector("[data-order-status]")?.textContent ?? "";
  // The field's own change handler, as React gives it (the test DOM has no input events).
  const type = (input: Element, value: string) => {
    const key = Object.keys(input).find((name) => name.startsWith("__reactProps$")) ?? "";
    const props = (input as unknown as Record<string, { onChange?: (event: unknown) => void }>)[
      key
    ];
    return dom.act(() => props?.onChange?.({ target: { value }, currentTarget: { value } }));
  };

  it("keeps the save off for a number that is not one, and says which row", async () => {
    await openOrder({ [ch(7)]: "sete" });
    expect(save().disabled).toBe(true);
    expect(status()).toContain("“sete” não é um número válido");
    expect(
      dom.host.querySelector(`[data-order-field="${ch(7)}"]`)?.getAttribute("aria-invalid")
    ).toBe("true");
  });

  it("keeps the save off when two rows would share a number", async () => {
    await openOrder({ [ch(7)]: "9" });
    expect(save().disabled).toBe(true);
    expect(status()).toContain("O número 9 se repete");
  });

  it("says which rows were renumbered and which was refused", async () => {
    const bench = workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now));
    bench.saveOrder = vi.fn(async (changes) => ({
      saved: [changes[0]!],
      stopped: { edit: changes[1]!, reason: "processing" as const }
    }));
    await openOrder({ [ch(7)]: "8", [ch(9)]: "10" }, bench);
    expect(save().disabled).toBe(false);
    await dom.act(async () => {
      save().click();
    });
    expect(status()).toContain("esta parte está gerando notas");
    expect(status()).toContain("Já renumerado: 7 → 8.");
  });

  it("never saves back a change made elsewhere: a re-read with nothing typed is no change", async () => {
    await openOrder({});
    expect(field(1).value).toBe("1");
    // Elsewhere, 1 and 2 were swapped; the list reads again while the editor is open.
    const swapped = workbenchOf(bookDetail("pt-BR", now), numbered({ 1: "2", 2: "1" }));
    await dom.render(page(swapped, {}));
    expect(field(1).value).toBe("2");
    expect(field(2).value).toBe("1");
    expect(save().disabled).toBe(true);
    expect(dom.host.querySelector("[data-order-pending]")?.textContent).toBe(
      "Mude um número para salvar."
    );
  });

  it("saves only the typed row when a re-read moves another one", async () => {
    await openOrder({ [ch(7)]: "8" });
    const moved = workbenchOf(bookDetail("pt-BR", now), numbered({ 1: "13" }));
    await dom.render(page(moved, { [ch(7)]: "8" }));
    expect(field(1).value).toBe("13");
    expect(save().disabled).toBe(false);
    expect(dom.host.querySelector("[data-order-pending]")?.textContent).toBe(
      "1 número a salvar: o 8"
    );
  });

  it("forgets a field typed back to its number: a later move elsewhere is never undone", async () => {
    await openOrder({});
    // 3, typed 5, typed 3 again: nothing to save.
    await type(field(3), "6");
    expect(save().disabled).toBe(false);
    await type(field(3), "3");
    expect(save().disabled).toBe(true);
    // Another panel moves chapter 3 to 13: the field shows 13, and there is still nothing to save.
    await dom.render(page(workbenchOf(bookDetail("pt-BR", now), numbered({ 3: "13" })), {}));
    expect(field(3).value).toBe("13");
    expect(save().disabled).toBe(true);
  });

  it("forgets a field a re-read brings its row to", async () => {
    await openOrder({ [ch(3)]: "13" });
    expect(save().disabled).toBe(false);
    // Elsewhere, chapter 3 became 13: the typed number is the read one now.
    await dom.render(page(workbenchOf(bookDetail("pt-BR", now), numbered({ 3: "13" })), {}));
    expect(save().disabled).toBe(true);
    // Then it moves again, to 14: the field follows the read, nothing is saved back.
    await dom.render(page(workbenchOf(bookDetail("pt-BR", now), numbered({ 3: "14" })), {}));
    expect(field(3).value).toBe("14");
    expect(save().disabled).toBe(true);
  });

  it("names the two chapters a stopped 3-cycle leaves on one number, and outlines them", async () => {
    const bench = workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now));
    // 1 → 2, 2 → 3, 3 → 1 saves as 1 → 2, 3 → 1, 2 → 3; the second write is refused.
    bench.saveOrder = vi.fn(async (changes: readonly OrderEdit[]) => ({
      saved: [changes.find((edit) => edit.id === ch(1))!],
      stopped: { edit: changes.find((edit) => edit.id === ch(3))!, reason: "changed" as const }
    }));
    const typed = { [ch(1)]: "2", [ch(2)]: "3", [ch(3)]: "1" };
    await openOrder(typed, bench);
    await dom.act(async () => {
      save().click();
    });
    // The list reads again: 1 is now 2, beside the 2 that has not moved.
    const after = { ...workbenchOf(bookDetail("pt-BR", now), numbered({ 1: "2" })) };
    after.saveOrder = bench.saveOrder;
    await dom.render(page(after, typed));
    expect(status()).toContain("A ordem parou em “O universo em expansão”: esta parte mudou.");
    expect(status()).toContain(
      "Agora há dois capítulos 2: “Nossa imagem do universo” e “Espaço e tempo”."
    );
    const outlined = [...dom.host.querySelectorAll("[data-order-shared]")].map((row) =>
      row.getAttribute("data-order-row")
    );
    expect(outlined).toEqual([ch(1), ch(2)]);
    // "Recarregar linha" says what it does.
    expect(dom.host.querySelector("[data-order-reload]")).not.toBeNull();
  });

  it("holds the save for a row stopped as changed until it is reloaded or typed again", async () => {
    const bench = workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now));
    bench.saveOrder = vi.fn(async (changes: readonly OrderEdit[]) => ({
      saved: [changes.find((edit) => edit.id === ch(1))!],
      stopped: { edit: changes.find((edit) => edit.id === ch(3))!, reason: "changed" as const }
    }));
    const typed = { [ch(1)]: "2", [ch(2)]: "3", [ch(3)]: "1" };
    await openOrder(typed, bench);
    await dom.act(async () => {
      save().click();
    });
    const after = { ...workbenchOf(bookDetail("pt-BR", now), numbered({ 1: "2" })) };
    after.saveOrder = bench.saveOrder;
    await dom.render(page(after, typed));
    // 2 → 3 and 3 → 1 are still typed and unique, but 3's own change was refused: Save waits.
    expect(save().disabled).toBe(true);
    expect(status()).toContain(
      "Para salvar, recarregue a linha ou digite de novo o número de “O universo em expansão”."
    );
    // Typing in that row again is the answer: the save comes back.
    await type(field(3), "1");
    expect(save().disabled).toBe(false);
    expect(status()).not.toContain("Para salvar");
  });

  it("names as new only a number the stopped save made shared; one a re-read brings stands", async () => {
    const bench = workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now));
    // 7 → 8 is saved, 9 → 10 stops while generating.
    bench.saveOrder = vi.fn(async (changes: readonly OrderEdit[]) => ({
      saved: [changes.find((edit) => edit.id === ch(7))!],
      stopped: { edit: changes.find((edit) => edit.id === ch(9))!, reason: "processing" as const }
    }));
    await openOrder({ [ch(7)]: "8", [ch(9)]: "10" }, bench);
    await dom.act(async () => {
      save().click();
    });
    // The re-read: 7 is 8 now, and meanwhile another panel made chapter 5 a second 2.
    const after = workbenchOf(bookDetail("pt-BR", now), numbered({ 5: "2", 7: "8" }));
    await dom.render(page(after, {}));
    expect(status()).toContain("esta parte está gerando notas");
    // This save made no number shared: no "Agora há".
    expect(status()).not.toContain("Agora há");
    // The 2 the re-read brought is named while the stop shows: Save is never off without a reason.
    expect(status()).toContain("Dois capítulos com o número 2");
    expect(save().disabled).toBe(true);
  });

  it("opens on two chapters that already share a number, named, with the save held", async () => {
    await openOrder({}, workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now, true)));
    expect(status()).toBe(
      "Dois capítulos com o número 3: “O universo em expansão” e “O princípio da incerteza”. Mude um deles."
    );
    expect(save().disabled).toBe(true);
    expect(
      [...dom.host.querySelectorAll("[data-order-shared]")].map((row) =>
        row.getAttribute("data-order-row")
      )
    ).toEqual([ch(3), ch(4)]);
    expect(field(3).getAttribute("aria-invalid")).toBe("true");
  });
});

describe("a save that ends after the editor left", () => {
  it("is announced on the workspace's status line", async () => {
    workbenchStatus.reset();
    let finish: (value: unknown) => void = () => undefined;
    const api = {
      knowledge: {
        getSourceDetail: vi.fn(async (id: string) =>
          id === workbenchBookId ? bookDetail("pt-BR", now) : chapterDetail("pt-BR", now)
        )
      },
      library: { parts: vi.fn(async () => ({ parts: bookParts("pt-BR", now) })) },
      ingestion: {
        editSource: vi.fn(
          () =>
            new Promise((_, reject) => {
              finish = () => reject(new Error("sourceWorkspace.processing"));
            })
        )
      },
      onAppEvent: () => () => undefined
    };
    const seen: { bench: Workbench | null } = { bench: null };
    function Probe({ onBench }: { onBench: (bench: Workbench) => void }) {
      const [detail] = useState(() => bookDetail("pt-BR", now));
      const workbench = useWorkbench({
        t: pt,
        detail,
        active: true,
        onOpen: vi.fn(),
        api: () => api as never
      });
      useEffect(() => {
        onBench(workbench);
      });
      return null;
    }
    Object.defineProperty(dom.window, "app", { configurable: true, value: api });
    await dom.render(
      <Probe
        onBench={(bench) => {
          seen.bench = bench;
        }}
      />
    );
    await dom.act(() => vi.waitFor(() => expect(seen.bench?.read.status).toBe("ready")));
    const bench = seen.bench!;
    const row = bench.rows.find((item) => item.kind === "part")!;
    const pending = bench.saveOrder([
      {
        id: (row as { id: string }).id,
        title: "Nossa imagem do universo",
        before: "1",
        after: "13",
        updatedAt: (row as { updatedAt: string }).updatedAt
      }
    ]);
    // No editor is on screen (the person left the tab): the refusal still reaches them.
    await dom.act(() => vi.waitFor(() => expect(api.ingestion.editSource).toHaveBeenCalled()));
    await dom.act(async () => {
      finish(null);
      await pending;
    });
    expect(workbenchStatus.get().line?.text).toBe(
      "A ordem parou em “Nossa imagem do universo”: esta parte está gerando notas."
    );
  });
});

describe("the plan line's door while the planner is open (T242 K2)", () => {
  it("is the kit's unavailable link, and never opens the planner again", () => {
    const container = containerOf(bookDetail("pt-BR", Date.now()))!;
    const onPlan = vi.fn();
    const open = renderToString(
      <PlanLine t={pt} container={container} unit="chapters" onPlan={onPlan} planOpen />
    );
    expect(open).toContain('aria-disabled="true"');
    expect(open).toContain("data-plan-open");
    const closed = renderToString(
      <PlanLine t={pt} container={container} unit="chapters" onPlan={onPlan} />
    );
    expect(closed).not.toContain('aria-disabled="true"');
  });
});

describe("the planner of a container that shows no workbench (T242 round 9)", () => {
  it("is in the page's “…” menu, and opens in the parts tab", async () => {
    enableFocus();
    // The planner focuses its text field: React watches it the legacy way here (no `oninput`).
    for (const tag of ["textarea", "input"]) {
      const proto = Object.getPrototypeOf(dom.document.createElement(tag)) as Record<
        string,
        unknown
      >;
      proto.attachEvent ??= () => undefined;
      proto.detachEvent ??= () => undefined;
    }
    // A book with its own text, no plan and no part: no workbench (T241's predicate).
    const book = bookDetail("pt-BR", now);
    const descriptor = { ...(book.metadata.descriptor as Record<string, unknown>) };
    delete descriptor.tableOfContents;
    const detail = {
      ...book,
      metadata: { ...book.metadata, descriptor },
      documents: [
        {
          id: "00000000-0000-4000-8000-000000000f02",
          title: book.title,
          canonicalMarkdown: `# ${book.title}\n\nO texto do próprio livro.\n`,
          language: "pt-BR",
          chunks: [],
          assets: []
        }
      ]
    } as SourceDetail;
    const app = {
      knowledge: { getSourceDetail: vi.fn(async () => detail) },
      library: { parts: vi.fn(async () => ({ parts: [] })) },
      onAppEvent: () => () => undefined
    };
    Object.defineProperty(dom.window, "app", { configurable: true, value: app });
    await dom.render(
      <section data-surface="source">
        <SourcePanelView
          t={pt}
          address={workbenchBookAddress}
          mode="full"
          detail={detail}
          snapshot={snapshotOf(detail)}
          handlers={{
            onOpen: vi.fn(),
            onRetryStrip: vi.fn(),
            onRun: vi.fn(),
            want: vi.fn(),
            onDelete: vi.fn()
          }}
        />
      </section>
    );
    const tabOf = (id: string) =>
      dom.host.querySelector<HTMLElement>(`[role="tab"][data-tab="${id}"]`);
    await dom.act(() => vi.waitFor(() => expect(app.library.parts).toHaveBeenCalled()));
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(tabOf("parts")).toBeNull();
    dom.key(dom.document.querySelector("[data-source-menu]") as HTMLElement, "Enter");
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    const item = dom.document.querySelector<HTMLElement>("[data-plan-parts]");
    expect(item?.textContent).toBe("Planejar pelo sumário");
    dom.key(item!, "Enter");
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    await dom.act(() =>
      vi.waitFor(() => expect(dom.document.querySelector("[data-planner]")).not.toBeNull())
    );
    expect(tabOf("parts")?.getAttribute("aria-selected")).toBe("true");
  });
});

describe("the parts tab gone while shown (T241 N4)", () => {
  it("falls back to the overview and moves the focus with it", async () => {
    enableFocus();
    // A book with its own text and no plan: its tab is there only while it holds a part.
    const book = bookDetail("pt-BR", now);
    const descriptor = { ...(book.metadata.descriptor as Record<string, unknown>) };
    delete descriptor.tableOfContents;
    const detail = {
      ...book,
      metadata: { ...book.metadata, descriptor },
      documents: [
        {
          id: "00000000-0000-4000-8000-000000000f01",
          title: book.title,
          canonicalMarkdown: `# ${book.title}\n\nO texto do próprio livro.\n`,
          language: "pt-BR",
          chunks: [],
          assets: []
        }
      ]
    } as SourceDetail;
    let parts = bookParts("pt-BR", now).slice(0, 1);
    const listeners: Array<(event: unknown) => void> = [];
    const app = {
      knowledge: { getSourceDetail: vi.fn(async () => null) },
      library: { parts: vi.fn(async () => ({ parts })) },
      onAppEvent: (type: string, listener: (event: unknown) => void) => {
        if (type === "object.changed") listeners.push(listener);
        return () => undefined;
      }
    };
    Object.defineProperty(dom.window, "app", { configurable: true, value: app });
    await dom.render(
      <section data-surface="source">
        <SourcePanelView
          t={pt}
          address={workbenchBookAddress}
          mode="full"
          detail={detail}
          snapshot={snapshotOf(detail)}
          handlers={{ onOpen: vi.fn(), onRetryStrip: vi.fn(), onRun: vi.fn(), want: vi.fn() }}
        />
      </section>
    );
    const tabOf = (id: string) =>
      dom.host.querySelector<HTMLElement>(`[role="tab"][data-tab="${id}"]`);
    await dom.act(() => vi.waitFor(() => expect(tabOf("parts")).not.toBeNull()));
    await dom.act(() => {
      tabOf("parts")!.click();
      tabOf("parts")!.focus();
    });
    expect(tabOf("parts")?.getAttribute("aria-selected")).toBe("true");
    // Its last part is deleted elsewhere.
    parts = [];
    await dom.act(() => {
      for (const listener of listeners)
        listener({
          type: "object.changed",
          refs: [{ kind: "source", id: workbenchBookId, change: "updated" }]
        });
    });
    // The parts read again after its debounce.
    for (let turn = 0; turn < 40 && tabOf("parts"); turn += 1)
      await dom.act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(app.library.parts.mock.calls.length, "the parts were read again").toBeGreaterThan(1);
    expect(tabOf("parts")).toBeNull();
    expect(tabOf("overview")?.getAttribute("aria-selected")).toBe("true");
    expect(dom.document.activeElement).toBe(tabOf("overview"));
  });
});
