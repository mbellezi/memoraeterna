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
import { RamoLens, ramoKeyLines, ramoTail, type RamoLensProps } from "./RamoLens";
import { fixtures as screenFixtures, render as renderScreen } from "./ramo.screen";
import { ramoFirstViewListed } from "./ramo-model";
import { fixtures as topicScreenFixtures, render as renderTopicScreen } from "./ramo-topic.screen";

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
    expect(text).toContain(pt("map.ramo.readout.listed"));
    expect(text).toContain(pt("map.ramo.readout.collapsed"));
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

describe("Ramo keeps the valid picture when a pick fails (round 3 item B)", () => {
  it("keeps the last note drawn and selected, with an error and a retry on the crumb line", async () => {
    enableFocus();
    let first = true;
    let failures = 0;
    (dom.window as unknown as { app: unknown }).app = {
      topics: {
        shape: () => Promise.resolve(reads.shape),
        notes: (input: { id: string; limit?: number }) =>
          Promise.resolve(ramoNotesPage(reads, input))
      },
      objects: {
        neighborhood: (input: { objectId: string }) => {
          if (first) {
            first = false;
            return Promise.resolve(ramoNeighbourhood(reads, input));
          }
          failures += 1;
          return Promise.reject(new Error("read failed"));
        }
      },
      onAppEvent: () => () => undefined
    };
    await dom.render(lens());
    await settle();
    const drawn = tree();
    (current() as SVGGElement).focus();
    await key("ArrowDown");
    await key(" ");
    await settle();
    expect(failures).toBeGreaterThan(0);
    expect(tree()).toBe(drawn);
    expect(dom.document.querySelector("[data-surface]")?.getAttribute("data-state")).toBe(
      "success"
    );
    // The last note stays selected; the error and its retry stand on the crumb line.
    expect(tree()!.querySelector('[aria-selected="true"]')?.getAttribute("aria-label")).toMatch(
      /^A medida de savings/u
    );
    const error = dom.document.querySelector("[data-ramo-error]");
    expect(error?.textContent).toContain(pt("map.ramo.states.pickFailed"));
    expect(error?.querySelector("button")?.textContent).toBe(pt("ui.retry"));
    expect(dom.document.activeElement?.getAttribute("aria-label")).toMatch(/^Ebbinghaus/u);
  });
});

describe("a topic's page that fails to load (round 4 item 8)", () => {
  it('says so on the crumb line and keeps "carregar"; the retry reads it again', async () => {
    enableFocus();
    let fail = false;
    let failures = 0;
    (dom.window as unknown as { app: unknown }).app = {
      topics: {
        shape: () => Promise.resolve(reads.shape),
        notes: (input: { id: string; limit?: number }) => {
          if (fail) {
            failures += 1;
            return Promise.reject(new Error("read failed"));
          }
          return Promise.resolve(ramoNotesPage(reads, input));
        }
      },
      objects: {
        neighborhood: (input: { objectId: string }) =>
          Promise.resolve(ramoNeighbourhood(reads, input))
      },
      onAppEvent: () => () => undefined
    };
    await dom.render(lens());
    await settle();
    fail = true;
    item("Savings no reaprendizado motor")!.focus();
    await dom.act(() => Promise.resolve());
    await key("ArrowRight");
    await settle();
    expect(failures).toBeGreaterThan(0);
    const error = dom.document.querySelector("[data-ramo-error]");
    expect(error?.textContent).toContain(pt("map.ramo.states.loadFailed"));
    // The topic's rest row still offers "carregar".
    const loads = [...dom.document.querySelectorAll('[role="treeitem"]')].filter((node) =>
      node.getAttribute("aria-label")?.includes(pt("map.ramo.rows.load"))
    );
    expect(loads.length).toBeGreaterThan(0);
    fail = false;
    await dom.act(() => (error!.querySelector("button") as HTMLButtonElement).click());
    await settle();
    expect(dom.document.querySelector("[data-ramo-error]")).toBeNull();
  });
});

describe("the key's lines (round 4 item 3)", () => {
  const items = (locale: "pt-BR" | "en" | "es" | "fr" | "it") => {
    const t = createTranslator(locale);
    return [
      ["chevrons", "openCollapsed"],
      ["direct", "direct"],
      ["path", "path"],
      ["connection", "connection"],
      ["suggested", "suggested"],
      ["merged", "merged"],
      ["mixed", "mixed"]
    ].map(([id, word]) => ({ id: id!, text: t(`map.ramo.key.${word!}` as never) }));
  };
  it("draws every mark on one line at 1440 in pt-BR and en; a wrapped key never ends alone", () => {
    const lines: Record<string, number> = {};
    for (const locale of ["pt-BR", "en", "es", "fr", "it"] as const) {
      const t = createTranslator(locale);
      // 893 px: the figure's width at 1440, "Como ler" before the items.
      const wide = ramoKeyLines(t, items(locale), 893);
      lines[locale] = wide.length;
      expect(wide.flat()).toEqual(items(locale).map((item) => item.id));
      // 530 px at 960, behind the disclosure (no lead word).
      for (const each of [wide, ramoKeyLines(t, items(locale), 530, false)])
        if (each.length > 1) expect(each.at(-1)!.length).toBeGreaterThanOrEqual(2);
    }
    expect(lines["pt-BR"]).toBe(1);
    expect(lines.en).toBe(1);
  });

  it("keeps the truncation sentence's lines under the drawing", () => {
    expect(ramoTail(1)).toBe(54 + 28);
    expect(ramoTail(1, 2)).toBe(54 + 28 + 8 + 36);
  });
});

describe("Ramo re-reads a changed tree in place (round 3 item A)", () => {
  it("coalesces a burst of changes into one re-read a second later, keeping pages and focus", async () => {
    enableFocus();
    const calls: string[] = [];
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    (dom.window as unknown as { app: unknown }).app = {
      topics: {
        shape: () => {
          calls.push("shape");
          return Promise.resolve(reads.shape);
        },
        notes: (input: { id: string; limit?: number }) => {
          calls.push("notes");
          return Promise.resolve(ramoNotesPage(reads, input));
        }
      },
      objects: {
        neighborhood: (input: { objectId: string }) =>
          Promise.resolve(ramoNeighbourhood(reads, input))
      },
      onAppEvent: (type: string, listener: (event: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
        return () => listeners.get(type)!.delete(listener);
      }
    };
    const fire = (type: string, event: unknown) => {
      for (const listener of listeners.get(type) ?? []) listener(event);
    };
    await dom.render(lens());
    await settle();
    const drawn = tree();
    const items = dom.document.querySelectorAll('[role="treeitem"]').length;
    const row = item("Ebbinghaus reaprendeu")!;
    row.focus();
    await dom.act(() => Promise.resolve());
    calls.length = 0;
    const change = {
      type: "object.changed",
      refs: [{ kind: "topic", id: reads.areaId, change: "updated" }]
    };
    for (let k = 0; k < 5; k += 1) await dom.act(() => fire("object.changed", change));
    await dom.act(() => fire("tree.changed", { type: "tree.changed", generation: 99 }));
    await settle();
    // Nothing yet: the burst waits its second; the picture and the focus stay.
    expect(calls).toEqual([]);
    expect(tree()).toBe(drawn);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 1_100)));
    await settle();
    expect(calls.filter((call) => call === "shape")).toHaveLength(1);
    expect(tree()).toBe(drawn);
    expect(dom.document.querySelectorAll('[role="treeitem"]').length).toBe(items);
    expect(dom.document.activeElement?.getAttribute("aria-label")).toMatch(/^Ebbinghaus/u);
  });
});

describe("Esc in the outline (design §4.3)", () => {
  it("goes to the parent row, and from the first level back to the tree, keeping the note", async () => {
    let backToTree = 0;
    const scopes: unknown[] = [];
    await dom.render(
      lens({
        onShowTree: () => void (backToTree += 1),
        onScopeChange: (scope) => void scopes.push(scope)
      })
    );
    await settle();
    expect(current()?.getAttribute("aria-label")).toMatch(/^A medida de savings/u);
    await key("Escape");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Savings em listas de sílabas/u);
    await key("Escape");
    await key("Escape");
    expect(current()?.getAttribute("aria-label")).toMatch(/^Modelos da curva/u);
    expect(backToTree).toBe(0);
    await key("Escape");
    // Back to the tree, never a new scope: the selected note stays (round 3 D).
    expect(backToTree).toBe(1);
    expect(scopes).toEqual([]);
  });
});

describe("Ramo never outgrows its host (round 3b)", () => {
  const tokens = (node: Element | null | undefined) =>
    new Set((node?.getAttribute("class") ?? "").split(/\s+/u).filter(Boolean));

  it("bounds the lens in the screen's page: the sheet and the readout scroll inside, the page never", async () => {
    // The harness's answers, as the screens tool gives them.
    const success = screenFixtures.success!;
    const answer = (name: string) => (input: unknown) =>
      Promise.resolve((success[name] as (input: unknown) => unknown)(input));
    (dom.window as unknown as { app: unknown }).app = {
      topics: { shape: answer("topics.shape"), notes: answer("topics.notes") },
      objects: { neighborhood: answer("objects.neighborhood") },
      onAppEvent: () => () => undefined
    };
    await dom.render(renderScreen());
    await settle();
    const section = dom.document.querySelector('[data-surface="map-ramo"]');
    expect(section?.getAttribute("data-state")).toBe("success");
    // The page box: as tall as its stand, a column the lens fills. The lens's own root (the full
    // window's focus fallback, which outlives a new scope) is one more link of the same chain.
    const root = section!.closest("[data-ramo-root]");
    for (const name of ["flex", "flex-1", "min-h-0", "flex-col"])
      expect(tokens(root)).toContain(name);
    const page = root!.parentElement;
    for (const name of ["flex", "h-full", "min-h-0", "flex-col"])
      expect(tokens(page)).toContain(name);
    // The lens: a flex child that may shrink below its content.
    for (const name of ["flex", "flex-1", "min-h-0", "flex-col"])
      expect(tokens(section)).toContain(name);
    // One row as tall as the host, beside the readout.
    const host = section!.querySelector("[data-ramo-host]");
    for (const name of ["grid", "flex-1", "min-h-0", "@3xl:grid-rows-[minmax(0,1fr)]"])
      expect(tokens(host)).toContain(name);
    // The card hugs its drawing; the drawing scrolls in its own sheet.
    const card = host!.firstElementChild;
    for (const name of ["@3xl:self-start", "@3xl:max-h-full"]) expect(tokens(card)).toContain(name);
    expect(tokens(card?.querySelector("[data-ramo-scroll]"))).toContain("overflow-y-auto");
    // The readout fills the row; its heading, title, path and actions stay, its lists scroll.
    const aside = host!.querySelector("aside");
    expect(tokens(aside)).toContain("min-h-0");
    const readout = aside!.querySelector("[data-viz-readout]");
    for (const name of ["flex", "flex-1", "min-h-0", "flex-col"])
      expect(tokens(readout)).toContain(name);
    const scroller = readout!.querySelector("[data-readout-scroll]");
    // Positioned, so the rows' screen-reader words (absolute) scroll with it, never past the page.
    for (const name of ["overflow-y-auto", "relative", "h-full"])
      expect(tokens(scroller)).toContain(name);
    expect(tokens(scroller?.parentElement)).toContain("min-h-0");
    expect(tokens(scroller?.parentElement)).toContain("flex-1");
    expect(scroller!.querySelector("[data-ramo-connections]")).toBeTruthy();
    // Named, so a keyboard that lands on it hears what it holds (round 4 item 8).
    expect(scroller!.getAttribute("role")).toBe("group");
    expect(createTranslator("en")("map.ramo.readout.lists")).toBe(
      scroller!.getAttribute("aria-label")
    );
    expect(scroller!.contains(readout!.querySelector("h2"))).toBe(false);
    const actions = [...readout!.querySelectorAll("button")].filter(
      (button) => !scroller!.contains(button)
    );
    expect(actions.length).toBeGreaterThanOrEqual(1);
    // The test DOM lays nothing out (no scroll sizes): the captures prove that the page never
    // scrolls; this pins the chain of bounds that makes it so.
  });
});

describe("the first view before a pick (T233 V2 round 3)", () => {
  it("says where the person is, what fills the empty column and offers notes to start with", async () => {
    await dom.render(lens({ scope: { kind: "topic", id: reads.areaId } }));
    await settle();
    expect(dom.document.querySelector("[data-ramo-here]")?.textContent).toBe(
      pt("map.ramo.crumb.here")
    );
    expect(dom.document.querySelector("[data-ramo-hint]")?.textContent).toBe(
      pt("map.ramo.columns.connectionsPick")
    );
    // This frame's open topics list no note of their own yet: the largest closed topics are offered.
    expect(dom.document.querySelector("[data-ramo-starts]")?.getAttribute("data-ramo-starts")).toBe(
      "topics"
    );
    expect(dom.document.querySelectorAll("[data-ramo-starts] button")).toHaveLength(3);
    const topicStart = dom.document.querySelector("[data-ramo-starts] button") as HTMLButtonElement;
    const topicName = topicStart.textContent ?? "";
    await dom.act(() => topicStart.click());
    await settle();
    expect(
      [...dom.document.querySelectorAll('[role="treeitem"]')]
        .find((node) =>
          topicName.startsWith(node.getAttribute("aria-label")?.split(",")[0] ?? "\u0000")
        )
        ?.getAttribute("aria-expanded")
    ).toBe("true");
    // The table draws no column that is empty in every row: no connection before a pick.
    const tableToggle = [...dom.document.querySelectorAll("button")].find((each) =>
      (each.textContent ?? "").includes(pt("map.display.table"))
    ) as HTMLElement;
    await dom.act(() => tableToggle.click());
    const heads = [...dom.document.querySelectorAll("table thead th")].map((th) => th.textContent);
    expect(heads).not.toContain(pt("map.ramo.table.connection"));
    expect(heads).toContain(pt("map.ramo.table.notes"));
  });

  it("opens the largest leaf subtopic with a card's worth of notes and picks a note from the readout", async () => {
    // The harness's answers for a topic whose subtopics are leaves; the pick's read is held.
    const success = topicScreenFixtures.success!;
    const answer = (name: string) => (input: unknown) =>
      Promise.resolve((success[name] as (input: unknown) => unknown)(input));
    const asked: string[] = [];
    (dom.window as unknown as { app: unknown }).app = {
      topics: { shape: answer("topics.shape"), notes: answer("topics.notes") },
      objects: {
        neighborhood: (input: { objectId: string }) => {
          asked.push(input.objectId);
          return new Promise(() => undefined);
        }
      },
      onAppEvent: () => () => undefined
    };
    await dom.render(renderTopicScreen());
    await settle();
    const notes = dom.document.querySelectorAll('[role="treeitem"][aria-level="2"]');
    // Six notes, then "+14 notas ›" (20 notes in the topic, the headline's count); the three other
    // subtopics stay closed under it.
    expect(notes.length).toBe(ramoFirstViewListed + 1);
    expect(notes[ramoFirstViewListed]!.getAttribute("aria-label")).toMatch(/^\+14\s/u);
    expect(dom.document.querySelectorAll('[role="treeitem"][aria-expanded="false"]')).toHaveLength(
      3
    );
    const starts = dom.document.querySelector("[data-ramo-starts]");
    expect(starts?.getAttribute("data-ramo-starts")).toBe("notes");
    const first = starts!.querySelector("button") as HTMLButtonElement;
    expect(first.textContent).toBe(notes[0]!.getAttribute("aria-label")?.split(", ")[0]);
    await dom.act(() => first.click());
    await settle();
    expect(asked).toHaveLength(1);
  });
});

describe("Ramo on a library with nothing imported yet (T233 round 3b item 3)", () => {
  const setShape = (shape: () => Promise<unknown>) => {
    (dom.window as unknown as { app: { topics: { shape: unknown } } }).app.topics.shape = shape;
  };
  const state = () => dom.document.querySelector("[data-surface]")?.getAttribute("data-state");
  for (const [name, shape] of [
    ["no tree (the read answers null)", () => Promise.resolve(null)],
    [
      "a tree with no area",
      () =>
        Promise.resolve({
          ...reads.shape,
          nodes: reads.shape.nodes.filter((node) => node.depth === 0)
        })
    ]
  ] as const)
    it(`says what the Ramo is and what to do first, never an error: ${name}`, async () => {
      setShape(shape);
      await dom.render(lens({ scope: null }));
      await settle();
      const text = dom.document.body.textContent ?? "";
      expect(state()).toBe("empty");
      expect(text).toContain(pt("map.ramo.states.noTopics"));
      expect(text).toContain(pt("map.states.emptyAdd"));
      expect(text).not.toContain(pt("map.states.error"));
    });

  it("keeps the error state for a read that fails", async () => {
    setShape(() => Promise.reject(new Error("down")));
    await dom.render(lens({ scope: null }));
    await settle();
    expect(state()).toBe("error");
  });
});

describe("a pick moves no row (F7 finding 7)", () => {
  it("keeps the notes listed, in their order, and the picked row where it was on the screen", async () => {
    const success = topicScreenFixtures.success!;
    const answer = (name: string) => (input: unknown) =>
      Promise.resolve((success[name] as (input: unknown) => unknown)(input));
    (dom.window as unknown as { app: unknown }).app = {
      topics: { shape: answer("topics.shape"), notes: answer("topics.notes") },
      objects: { neighborhood: answer("objects.neighborhood") },
      onAppEvent: () => () => undefined
    };
    await dom.render(renderTopicScreen());
    await settle();
    const rows = () =>
      [...dom.document.querySelectorAll('[data-row][role="treeitem"]')].map((node) =>
        node.getAttribute("data-row")!
      );
    const scroller = () => dom.document.querySelector("[data-ramo-scroll]") as HTMLElement;
    // Where a row is on the screen: its drawn top less the scroll (the scroller's own top is 0 here).
    const onScreen = (key: string) =>
      Number(dom.document.querySelector(`[data-row="${key}"] rect`)!.getAttribute("y")) -
      scroller().scrollTop;
    const before = rows();
    const notes = before.filter((key) => key.startsWith("note:"));
    expect(notes.length).toBe(ramoFirstViewListed);
    const picked = notes[2]!;
    const at = onScreen(picked);
    const row = dom.document.querySelector(`[data-row="${picked}"]`) as SVGGElement;
    await dom.act(() => {
      row.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    await settle();
    await settle();
    expect(
      dom.document.querySelector(`[data-row="${picked}"]`)?.hasAttribute("data-selected")
    ).toBe(true);
    // The same rows, in the same order: no connected note pushed in above, none of the six dropped.
    expect(rows()).toEqual(before);
    expect(onScreen(picked)).toBe(at);
  });
});
