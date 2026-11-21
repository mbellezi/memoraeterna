// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  ramoFrame40,
  ramoNeighbourhood,
  ramoNotesPage,
  toRamoReads
} from "./__fixtures__/ramo-fixtures";
import { RamoLens, type RamoLensProps } from "./RamoLens";

// Ramo in a real DOM: one tab stop (`role="tree"`, design §4.3), rows as tree items with their
// open state, the arrows of a tree, Enter and Space, and the readout's connections.
const pt = createTranslator("pt-BR");
const reads = toRamoReads(ramoFrame40("pt-BR"), "pt-BR");
let dom: TestDom;
const opened: string[] = [];
const topicsOpened: string[] = [];

beforeEach(() => {
  opened.length = 0;
  topicsOpened.length = 0;
  dom = createTestDom();
  Object.assign(dom.window, { innerWidth: 1440, innerHeight: 900 });
  for (const proto of [dom.window.HTMLElement.prototype, dom.window.Element.prototype])
    Object.defineProperty(proto, "getBoundingClientRect", {
      value: () => ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 893,
        bottom: 600,
        width: 893,
        height: 600
      }),
      configurable: true,
      writable: true
    });
  (dom.window as unknown as { app: unknown }).app = {
    topics: {
      shape: () => Promise.resolve(reads.shape),
      notes: (input: { id: string; limit?: number }) => Promise.resolve(ramoNotesPage(reads, input))
    },
    objects: {
      neighborhood: (input: { objectId: string }) =>
        Promise.resolve(ramoNeighbourhood(reads, input))
    },
    onAppEvent: () => () => undefined
  };
});

afterEach(async () => {
  await dom.dispose();
});

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 40)));
const lens = (overrides: Partial<RamoLensProps> = {}) => (
  <RamoLens
    t={pt}
    active
    scope={{ kind: "note", id: reads.selectedId }}
    onOpenNote={(id) => void opened.push(id)}
    onOpenTopic={(id) => void topicsOpened.push(id)}
    onShowTree={() => undefined}
    {...overrides}
  />
);
const tree = () => dom.document.querySelector('svg[role="tree"]') as SVGSVGElement | null;
const item = (title: string) =>
  [...dom.document.querySelectorAll('[role="treeitem"]')].find((node) =>
    node.getAttribute("aria-label")?.startsWith(title)
  ) as SVGGElement | undefined;
const current = () => tree()?.querySelector('[role="treeitem"][tabindex="0"]');
const key = async (name: string) => {
  dom.key(current() ?? tree()!, name);
  await dom.act(() => Promise.resolve());
};

describe("Ramo's outline is one tree", () => {
  it("draws the branch as tree items: topics say whether they are open, the selected note is current", async () => {
    await dom.render(lens());
    await settle();
    expect(tree()).toBeTruthy();
    expect(tree()!.getAttribute("aria-label")).toBeTruthy();
    const items = dom.document.querySelectorAll('[role="treeitem"]');
    expect(items.length).toBeGreaterThan(40);
    expect(item("Modelos da curva do esquecimento")?.getAttribute("aria-expanded")).toBe("true");
    expect(item("Ajustes exponenciais e de potência")?.getAttribute("aria-expanded")).toBe("false");
    expect(item("Modelos da curva do esquecimento")?.getAttribute("aria-level")).toBe("1");
    expect(item("Medida de savings")?.getAttribute("aria-level")).toBe("2");
    // One tab stop: the selected note.
    expect(dom.document.querySelectorAll('svg[role="tree"] [tabindex="0"]')).toHaveLength(1);
    expect(current()?.getAttribute("aria-selected")).toBe("true");
    expect(current()?.getAttribute("aria-label")).toMatch(/^A medida de savings/u);
  });

  it("moves with the arrows, opens with → and closes with ←", async () => {
    await dom.render(lens());
    await settle();
    await key("ArrowDown");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Ebbinghaus reaprendeu/u);
    await key("Home");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Modelos da curva/u);
    // → on an open topic goes to its first child; ← closes an open one, then goes to the parent.
    await key("ArrowRight");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Medida de savings/u);
    await key("ArrowLeft");
    await settle();
    expect(item("Medida de savings")?.getAttribute("aria-expanded")).toBe("false");
    await key("ArrowLeft");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Modelos da curva/u);
    // ← on an open topic closes it; → opens it again.
    await key("ArrowLeft");
    await settle();
    expect(item("Modelos da curva do esquecimento")?.getAttribute("aria-expanded")).toBe("false");
    await key("ArrowRight");
    await settle();
    expect(item("Modelos da curva do esquecimento")?.getAttribute("aria-expanded")).toBe("true");
    await key("End");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Diários e cadernos/u);
  });

  it("opens a note with Enter and selects another with Space; Enter on a topic opens its page", async () => {
    await dom.render(lens());
    await settle();
    await key("ArrowDown");
    await key("Enter");
    expect(opened).toHaveLength(1);
    await key(" ");
    await settle();
    expect(current()?.getAttribute("aria-selected")).toBe("true");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Ebbinghaus reaprendeu/u);
    await key("Home");
    await key("Enter");
    expect(topicsOpened).toHaveLength(1);
  });

  it("lists the connections in this branch and outside it in the readout", async () => {
    await dom.render(lens());
    await settle();
    const text = dom.document.body.textContent ?? "";
    expect(text).toContain(pt("map.ramo.readout.inBranch"));
    expect(text).toContain("Machado de Assis");
    expect(text).toContain("sugerida");
  });
});

describe("Ramo keeps its picture through re-reads (round 2 item C)", () => {
  /** The app with the second neighbourhood read and the page reads held until released. */
  const hold = (what: { hood?: boolean; notes?: boolean }) => {
    const held: (() => void)[] = [];
    const calls: string[] = [];
    let first = true;
    (dom.window as unknown as { app: unknown }).app = {
      topics: {
        shape: () => {
          calls.push("shape");
          return Promise.resolve(reads.shape);
        },
        notes: (input: { id: string; limit?: number }) => {
          calls.push("notes");
          const value = ramoNotesPage(reads, input);
          return what.notes && !first
            ? new Promise((resolve) => held.push(() => resolve(value)))
            : Promise.resolve(value);
        }
      },
      objects: {
        neighborhood: (input: { objectId: string }) => {
          calls.push("hood");
          const value = ramoNeighbourhood(reads, input);
          if (what.hood && !first) return new Promise((resolve) => held.push(() => resolve(value)));
          return Promise.resolve(value);
        }
      },
      onAppEvent: () => () => undefined
    };
    return {
      held,
      calls,
      ready: () => {
        first = false;
      }
    };
  };
  const label = () => dom.document.activeElement?.getAttribute("aria-label") ?? "BODY";

  it("picks a note with Space without unmounting the tree; the focus stays on the row", async () => {
    enableFocus();
    const app = hold({ hood: true });
    await dom.render(lens());
    await settle();
    app.ready();
    const drawn = tree();
    (current() as SVGGElement).focus();
    await key("ArrowDown");
    expect(label()).toMatch(/^Ebbinghaus reaprendeu/u);
    await key(" ");
    // While the new neighbourhood is read, the old picture stays, marked busy.
    expect(tree()).toBe(drawn);
    expect(dom.document.querySelector("[data-ramo-busy]")).toBeTruthy();
    expect(label()).toMatch(/^Ebbinghaus reaprendeu/u);
    for (const release of app.held.splice(0)) release();
    await settle();
    expect(tree()).toBe(drawn);
    expect(dom.document.querySelector("[data-ramo-busy]")).toBeNull();
    expect(label()).toMatch(/^Ebbinghaus reaprendeu/u);
    expect(current()?.getAttribute("aria-selected")).toBe("true");
  });

  it("opens a topic that needs its page without unmounting the tree", async () => {
    enableFocus();
    const app = hold({ notes: true });
    await dom.render(lens());
    await settle();
    app.ready();
    const drawn = tree();
    const motor = item("Savings no reaprendizado motor")!;
    motor.focus();
    await dom.act(() => Promise.resolve());
    await key("ArrowRight");
    await settle();
    expect(label()).toMatch(/^Savings no reaprendizado motor/u);
    // Its page is asked and held: the tree stays, the row keeps the focus.
    expect(app.held.length).toBeGreaterThan(0);
    expect(tree()).toBe(drawn);
    expect(label()).toMatch(/^Savings no reaprendizado motor/u);
    for (const release of app.held.splice(0)) release();
    await settle();
    expect(tree()).toBe(drawn);
    expect(item("Savings no reaprendizado motor")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("reads the whole tree once per mount", async () => {
    const app = hold({});
    await dom.render(lens());
    await settle();
    expect(app.calls.filter((call) => call === "shape")).toHaveLength(1);
  });
});

describe("Esc in the outline (design §4.3)", () => {
  it("goes to the parent row, and from the first level back to the tree", async () => {
    let backToTree = 0;
    await dom.render(lens({ onShowTree: () => void (backToTree += 1) }));
    await settle();
    expect(current()?.getAttribute("aria-label")).toMatch(/^A medida de savings/u);
    await key("Escape");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Savings em listas de sílabas/u);
    await key("Escape");
    await key("Escape");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Modelos da curva/u);
    expect(backToTree).toBe(0);
    await key("Escape");
    expect(backToTree).toBe(1);
  });
});
