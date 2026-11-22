// The DOM globals must exist before the panel's modules load: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { renderToString } from "react-dom/server";
import { useEffect, useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { SourceDetail } from "../../../../../shared/ipc";
import type { LibraryPart } from "../../../../../shared/ipc-library";
import { formatView } from "../../../route";
import { focusPartRow, workbenchStatus } from "../../import/composer/workbench-status";
import type { SourceSnapshot } from "../source-controller";
import { doneProgress } from "../source-panel-fixtures";
import {
  bookDetail,
  bookParts,
  chapterDetail,
  issueDetail,
  issueParts,
  workbenchBookId,
  workbenchPartAddress
} from "../source-workbench-fixtures";
import { SourcePanelView, staleWithParts } from "../SourcePanelView";
import { isPartKey, usePartKey } from "./part-key";
import { orderEditorSeed, PartsTab } from "./PartsTab";
import { deriveWorkbench, useWorkbench, type Workbench } from "./use-workbench";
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

function workbenchOf(detail: SourceDetail, parts: LibraryPart[], write = vi.fn()): Workbench {
  const container = containerOf(detail)!;
  const read: WorkbenchRead = { status: "ready", container, parts, truncated: false };
  return {
    subject: subjectOf(detail),
    read,
    ...deriveWorkbench(read, null),
    write,
    retry: vi.fn(),
    saveOrder: vi.fn(async () => ({ saved: [], stopped: null })),
    attachOrderEditor: () => () => undefined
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
  afterEach(() => {
    orderEditorSeed.fields = null;
  });

  async function openOrder(fields: Record<string, string>, workbench?: Workbench) {
    orderEditorSeed.fields = fields;
    const bench = workbench ?? workbenchOf(bookDetail("pt-BR", now), bookParts("pt-BR", now));
    await dom.render(<PartsTab t={pt} workbench={bench} unit="chapters" onOpen={vi.fn()} />);
    await dom.act(() => {
      (dom.host.querySelector("[data-parts-order]") as HTMLElement).click();
    });
    return bench;
  }
  const ch = (n: number) => `00000000-0000-4000-8000-${String(410 + n).padStart(12, "0")}`;
  const save = () => dom.host.querySelector("[data-order-save]") as HTMLButtonElement;
  const status = () => dom.host.querySelector("[data-order-status]")?.textContent ?? "";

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
