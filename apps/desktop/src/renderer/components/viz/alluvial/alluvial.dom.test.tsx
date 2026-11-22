// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../workspace/test-dom";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { toTopicDiff } from "../__fixtures__/diff-fixtures";
import { defaultDiffInput } from "./__fixtures__/alluvial-screen-fixtures";
import { AlluvialFigure, type AlluvialLoad } from "./AlluvialFigure";
import { alluvialModel } from "./alluvial-model";

// The alluvial in a real DOM (F6 T215): the four states, the keyboard through the blocks, one
// selection shared by the drawing, the readout and the table, Esc, and the full-window corner.

const pt = createTranslator("pt-BR");
let dom: TestDom;
const opened: string[] = [];

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  dom = createTestDom();
  enableFocus();
  opened.length = 0;
  // linkedom lays nothing out: the card reads the Inbox detail's width.
  Object.defineProperty(dom.window.HTMLElement.prototype, "clientWidth", {
    get: () => 896,
    configurable: true
  });
});

afterEach(async () => {
  await dom.dispose();
  delete (dom.window.HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth;
});

const diff = () => toTopicDiff(defaultDiffInput("pt-BR"));
const view = (load: AlluvialLoad) => (
  <StrictMode>
    <AlluvialFigure t={pt} load={load} onOpenTopic={(id) => void opened.push(id)} />
  </StrictMode>
);
const q = (selector: string) => dom.document.querySelector(selector);
const blocks = () => [...dom.document.querySelectorAll("svg [data-block]")] as HTMLElement[];
const stop = () => q('svg [data-block][tabindex="0"]') as HTMLElement;
const pressed = () =>
  blocks()
    .filter((block) => block.getAttribute("aria-pressed") === "true")
    .map((block) => block.getAttribute("aria-label"));
const line = () => q("[data-alluvial-readout-line]")?.textContent ?? "";
const selectedRows = () => dom.document.querySelectorAll("tbody tr[data-selected]").length;

describe("the alluvial's states", () => {
  it("draws the full form with its headline, impact numbers, key and table", async () => {
    await dom.render(view({ status: "ready", diff: diff() }));
    await settle();
    expect(q("figure")?.getAttribute("data-viz-state")).toBe("ready");
    expect(q("svg[data-alluvial]")?.getAttribute("data-alluvial")).toBe("full");
    // The headline keeps its short words to the next one (non-breaking spaces).
    expect(q("h2")?.textContent?.replace(/\s/gu, " ")).toBe(
      "33 das 168 notas trocam de tópico, e 6 tópicos viram 5"
    );
    const impact = (q("[data-alluvial-impact]")?.textContent ?? "").replace(/\s/gu, " ");
    expect(impact).toContain("64 notas ganham caminho novo: 33 trocam de tópico");
    expect(impact).toContain("0 conexões perdidas");
    const model = alluvialModel(diff(), { unnamed: pt("topics.page.unnamed") });
    expect(dom.document.querySelectorAll("tbody tr").length).toBe(model.rows.length);
    expect(blocks().length).toBe(model.before.length + model.after.length);
    expect(q("[data-full-window-toggle]")).toBeTruthy();
  });

  it("shows loading, a retry on failure, a gone change, and the empty drawing with its table", async () => {
    await dom.render(view({ status: "loading" }));
    expect(q("figure")?.getAttribute("data-viz-state")).toBe("loading");
    const onRetry = vi.fn();
    await dom.render(view({ status: "error", onRetry }));
    const retry = [...dom.document.querySelectorAll("button")].find(
      (button) => button.textContent === pt("shell.actions.retry")
    );
    expect(q("figure")?.getAttribute("data-viz-state")).toBe("error");
    expect(retry).toBeTruthy();
    await dom.act(() => retry?.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    await dom.render(view({ status: "missing" }));
    expect(dom.document.body.textContent).toContain(pt("inbox.diff.missing"));
    const still = diff();
    const renamesOnly = {
      ...still,
      flows: [],
      flowsHidden: 0,
      nodes: still.nodes.map((node) => ({
        ...node,
        itemsBefore: 0,
        itemsAfter: 0,
        itemsIn: 0,
        itemsOut: 0,
        pathChanged: 0
      }))
    };
    await dom.render(view({ status: "ready", diff: renamesOnly }));
    await settle();
    expect(q("figure")?.getAttribute("data-viz-state")).toBe("empty");
    expect(dom.document.body.textContent).toContain(pt("inbox.structure.empty.headline"));
    expect(q("table")).toBeTruthy();
  });
});

describe("one selection across the drawing, the readout and the table", () => {
  it("walks the blocks with the arrows, selects with Enter and clears with Esc", async () => {
    await dom.render(view({ status: "ready", diff: diff() }));
    await settle();
    const rest = line();
    expect(rest).toContain("Caminho novo");
    const first = stop();
    dom.focus(first);
    expect(line()).toContain("Modelos da curva do esquecimento");
    dom.key(first, "ArrowDown");
    const second = stop();
    expect(second).not.toBe(first);
    expect(line()).toContain("Procedimentos experimentais de memória");
    dom.key(second, "Enter");
    expect(pressed()).toEqual([second.getAttribute("aria-label")]);
    expect(selectedRows()).toBe(1);
    expect(q("[data-selection]")).toBeTruthy();
    dom.key(second, "Escape");
    expect(pressed()).toEqual([]);
    expect(selectedRows()).toBe(0);
  });

  it("selects from the table and opens a topic that stays from the readout", async () => {
    await dom.render(view({ status: "ready", diff: diff() }));
    await settle();
    const row = [...dom.document.querySelectorAll("tbody th button")].find(
      (button) => button.textContent === "Espaçamento e revisão"
    ) as HTMLButtonElement;
    await dom.act(() => row.click());
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(pressed().length).toBe(1);
    expect(line()).toContain("Espaçamento e revisão");
    const open = [...dom.document.querySelectorAll("button")].find(
      (button) => button.textContent === pt("inbox.structure.readout.open")
    ) as HTMLButtonElement;
    await dom.act(() => open.click());
    const model = alluvialModel(diff(), { unnamed: pt("topics.page.unnamed") });
    const esp = model.after.find((block) => block.name === "Espaçamento e revisão");
    expect(opened).toEqual([esp?.topicId]);
  });
});
