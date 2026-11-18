// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../test-dom";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { resetOmniMarks } from "../../lib/omni-marks";
import { quickLookTarget } from "../QuickLookModel";
import { createPreviewBatcher } from "../preview-batcher";
import { defaultWorkspace } from "../state";
import { Palette, PlaceLine } from "./Palette";
import { omniFixture, recentFixture, resolveManyFixture } from "./palette-fixtures";
import type { PaletteEffect } from "./palette-model";

const t = createTranslator("pt-BR");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
  // What cmdk and the focus code call and a small DOM does not have.
  const proto = (dom.window as unknown as { HTMLElement: { prototype: object } }).HTMLElement
    .prototype as Record<string, unknown>;
  proto.scrollIntoView = () => undefined;
  proto.setSelectionRange = () => undefined;
  (dom.window as unknown as { app: unknown }).app = {
    search: { omni: (input: never) => Promise.resolve(omniFixture(false)(input)) },
    objects: { resolveMany: (input: never) => Promise.resolve(resolveManyFixture()(input)) },
    viewHistory: { list: () => Promise.resolve(recentFixture(false)()) },
    onAppEvent: () => () => undefined
  };
});

afterEach(async () => {
  await dom.dispose();
});

/**
 * Lets the work in flight commit (an answer that resolved, its render), then waits for the frame the
 * code asks for after that commit (`omni:paint` is written in it). The test DOM's frame is a 16 ms
 * timer, and one asked for later fires later, so the frame this asks for, after the commit, runs
 * after the code's: a loaded machine slows both and changes nothing. A fixed sleep did not hold
 * there: a render that took longer than the sleep's slack asked for its frame too late.
 */
const settle = async () => {
  await dom.act(() => new Promise<void>((done) => setTimeout(done, 0)));
  await dom.act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
};

async function open(initialQuery: string) {
  const effects: PaletteEffect[] = [];
  const onClose = vi.fn();
  const batcher = createPreviewBatcher({
    resolveMany: (input) => Promise.resolve(resolveManyFixture()(input))
  });
  await dom.render(
    createElement(Palette, {
      t,
      state: defaultWorkspace("2026-11-11"),
      initialQuery,
      onEffect: (effect: PaletteEffect) => effects.push(effect),
      onClose,
      portal: false,
      batcher
    })
  );
  await settle();
  return { effects, onClose };
}

/** The address of the row cmdk marks selected (the one Enter opens). */
function highlightedAddress(): string | null {
  const row = dom.document.querySelector("[data-palette-row][aria-selected=true]");
  return row?.getAttribute("data-quick-look") ?? null;
}

const root = () => dom.document.querySelector("[cmdk-root]") as HTMLElement;
const groupIds = () =>
  [...dom.document.querySelectorAll("[data-palette-group]")].map((group) =>
    group.getAttribute("data-palette-group")
  );
const paletteState = () =>
  dom.document.querySelector("[data-surface=palette]")?.getAttribute("data-state");

/** A new page whose `search.omni` records what it was asked (and finds nothing). */
async function fresh(): Promise<string[]> {
  await dom.dispose();
  dom = createTestDom();
  const asked: string[] = [];
  (dom.window as unknown as { app: unknown }).app = {
    search: {
      omni: (input: { query: string }) => {
        asked.push(input.query);
        return Promise.resolve(omniFixture(true)(input as never));
      }
    },
    objects: { resolveMany: (input: never) => Promise.resolve(resolveManyFixture()(input)) },
    viewHistory: { list: () => Promise.resolve(recentFixture(false)()) },
    onAppEvent: () => () => undefined
  };
  return asked;
}

/**
 * One key in the box the way React hears it: its keydown (which writes `omni:key`) and the box's new
 * value. The DOM here (`linkedom`) has no input events React's change plugin accepts, so both go
 * through the handlers React holds for the input.
 */
async function typeKey(key: string, value: string) {
  const input = dom.document.querySelector("[cmdk-input]") as HTMLElement;
  const name = Object.keys(input).find((candidate) => candidate.startsWith("__reactProps$"))!;
  const props = (input as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    name
  ]!;
  await dom.act(() => {
    props.onKeyDown?.({
      key,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      nativeEvent: { timeStamp: performance.now(), isComposing: false },
      preventDefault: () => undefined
    });
    props.onChange?.({ target: { value } });
  });
}

describe("Cmd-K", () => {
  it("lists the groups with 'mostrar mais' and the foot of the design record", async () => {
    await open("ferment");
    const groups = [...dom.document.querySelectorAll("[data-palette-group]")].map((group) =>
      group.getAttribute("data-palette-group")
    );
    expect(groups).toEqual(["best", "topic", "note", "sourceEntity", "question", "do"]);
    const text = dom.document.body.textContent ?? "";
    expect(text).toContain("mostrar mais (2)");
    expect(text).toContain("abrir neste painel");
    expect(text).toContain("todos os resultados");
    expect(text).toContain("espiar");
    expect(dom.document.querySelector("[aria-label=Atalhos]")?.textContent).toContain(
      "abrir ao lado"
    );
    expect(text).not.toContain("primeiro");
    expect(dom.document.querySelector("[data-surface=palette]")?.getAttribute("data-state")).toBe(
      "success"
    );
  });

  it("marks each row for quick-look with its address", async () => {
    await open("ferment");
    const rows = [...dom.document.querySelectorAll("[data-palette-row=result]")];
    expect(rows.length).toBeGreaterThan(3);
    for (const row of rows) expect(row.getAttribute("data-quick-look")).toMatch(/^memora:\/\//);
  });

  it("Enter opens the highlighted row beside, and closes", async () => {
    const { effects, onClose } = await open("ferment");
    const highlighted = highlightedAddress();
    expect(highlighted).toMatch(/^memora:\/\/topic\//);
    dom.key(root(), "Enter");
    expect(effects).toEqual([{ type: "open", replace: false, address: highlighted }]);
    expect(onClose).toHaveBeenCalled();
  });

  it("Enter opens the row the arrows moved to, not the first", async () => {
    const { effects } = await open("ferment");
    const first = highlightedAddress();
    dom.key(root(), "ArrowDown");
    await settle();
    const second = highlightedAddress();
    expect(second).not.toBe(first);
    dom.key(root(), "Enter");
    expect(effects).toEqual([{ type: "open", replace: false, address: second }]);
  });

  it("Cmd-Y peeks at the highlighted row, and at the next one after ArrowDown", async () => {
    await open("ferment");
    const first = highlightedAddress();
    expect(quickLookTarget(dom.document)).toBe(first);
    dom.key(root(), "ArrowDown");
    await settle();
    const second = highlightedAddress();
    expect(second).not.toBe(first);
    expect(quickLookTarget(dom.document)).toBe(second);
  });

  it("Option-Enter opens it in this panel and Shift-Enter opens the results panel", async () => {
    const first = await open("ferment");
    dom.key(root(), "Enter", { altKey: true });
    expect(first.effects[0]).toMatchObject({ type: "open", replace: true });
    await dom.dispose();
    dom = createTestDom();
    (dom.window as unknown as { app: unknown }).app = {
      search: { omni: (input: never) => Promise.resolve(omniFixture(false)(input)) },
      objects: { resolveMany: (input: never) => Promise.resolve(resolveManyFixture()(input)) },
      viewHistory: { list: () => Promise.resolve([]) },
      onAppEvent: () => () => undefined
    };
    const second = await open("ferment");
    dom.key(root(), "Enter", { shiftKey: true });
    expect(second.effects).toEqual([
      { type: "open", address: "memora://search?q=ferment", replace: false }
    ]);
  });

  it("'mostrar mais' opens the results panel filtered to the group's kind", async () => {
    const { effects } = await open("ferment");
    const more = [...dom.document.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("mostrar mais")
    ) as HTMLButtonElement;
    await dom.act(() => void more.click());
    expect(effects[0]).toMatchObject({
      type: "open",
      address: expect.stringMatching(/^memora:\/\/search\?q=ferment&kinds=/)
    });
  });

  it("shows nothing found with the ways forward, and the empty box with recents", async () => {
    (dom.window as unknown as { app: { search: { omni: unknown } } }).app.search.omni = (
      input: never
    ) => Promise.resolve(omniFixture(true)(input));
    await open("zzz");
    expect(dom.document.querySelector("[data-surface=palette]")?.getAttribute("data-state")).toBe(
      "empty"
    );
    expect(dom.document.body.textContent).toContain("Nada com “zzz”.");
    // Only the ask row is there: the foot says Enter asks, and offers no keys that do nothing.
    const foot = dom.document.querySelector("[aria-label=Atalhos]")?.textContent ?? "";
    expect(foot).toContain("perguntar");
    expect(foot).not.toContain("todos os resultados");
    expect(foot).not.toContain("espiar");
    expect(foot).not.toContain("abrir ao lado");
    await dom.dispose();
    dom = createTestDom();
    (dom.window as unknown as { app: unknown }).app = {
      search: { omni: () => Promise.reject(new Error("no")) },
      objects: { resolveMany: (input: never) => Promise.resolve(resolveManyFixture()(input)) },
      viewHistory: { list: () => Promise.resolve(recentFixture(false)()) },
      onAppEvent: () => () => undefined
    };
    await open("");
    const groups = [...dom.document.querySelectorAll("[data-palette-group]")].map((group) =>
      group.getAttribute("data-palette-group")
    );
    expect(groups).toEqual(["recent", "pinned", "do"]);
  });

  it("never leaves the preview column blank: it says what to do, and what an ask row does", async () => {
    const pane = () => dom.document.querySelector("[data-palette-preview]")?.textContent ?? "";
    (dom.window as unknown as { app: { search: { omni: unknown } } }).app.search.omni = (
      input: never
    ) => Promise.resolve(omniFixture(true)(input));
    await open("zzz");
    // Nothing found: the ask row is the one highlighted, and the column says what asking does.
    expect(pane().trim()).not.toBe("");
    expect(pane()).toContain("Uma pergunta abre um painel que responde com as suas fontes.");
    await dom.dispose();
    dom = createTestDom();
    (dom.window as unknown as { app: unknown }).app = {
      search: { omni: () => Promise.reject(new Error("no")) },
      objects: { resolveMany: (input: never) => Promise.resolve(resolveManyFixture()(input)) },
      viewHistory: { list: () => Promise.resolve([]) },
      onAppEvent: () => () => undefined
    };
    await open("ferment");
    expect(pane().trim()).not.toBe("");
  });

  it("answers a one-character box from the recents and pins, and asks search.omni nothing", async () => {
    // "z" is in no title: the empty box's whole list stays; "f" narrows it; `#` lists nothing.
    const cases: Array<[string, string[]]> = [
      ["z", ["recent", "pinned", "do"]],
      ["f", ["recent", "pinned", "do"]],
      ["# z", []],
      ["😀", ["recent", "pinned", "do"]]
    ];
    for (const [query, groups] of cases) {
      const asked = await fresh();
      const { effects } = await open(query);
      expect(asked, query).toEqual([]);
      expect(groupIds(), query).toEqual(groups);
      expect(paletteState(), query).toBe("success");
      expect(dom.document.querySelector("[data-palette-skeleton]"), query).toBeNull();
      expect(dom.document.querySelector("[role=alert]"), query).toBeNull();
      expect(dom.document.body.textContent, query).not.toContain("Nada com");
      const foot = dom.document.querySelector("[aria-label=Atalhos]")?.textContent ?? "";
      expect(foot, query).not.toMatch(/resultados? ·/u);
      // Shift-Enter has no results panel to open for one character (as for the empty box), so the
      // foot does not offer it, and the key does nothing.
      expect(foot, query).not.toContain("todos os resultados");
      dom.key(root(), "Enter", { shiftKey: true });
      expect(effects, query).toEqual([]);
    }
    // "f" holds only some titles: the list is narrowed to them.
    await fresh();
    await open("f");
    const titles = [...dom.document.querySelectorAll("[data-palette-row=recent]")].map(
      (row) => row.querySelector("[title]")?.getAttribute("title") ?? ""
    );
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.every((title) => /f/iu.test(title))).toBe(true);
    await fresh();
    await open("z");
    expect(dom.document.querySelectorAll("[data-palette-row=recent]").length).toBeGreaterThan(
      titles.length
    );
  });

  it("shows a one-character # or @ box exactly as that mode's empty box, and still searches from two", async () => {
    // What a test can see of the box's shape: the list region's height rule, the preview column,
    // the groups and texts in the list, the data state, and the foot.
    const shape = () => {
      const rule = dom.document.querySelector("[cmdk-list]")?.parentElement?.className ?? "";
      return {
        heightRule:
          !rule.includes(" h-[min(34rem") && rule.includes("max-h-[min(34rem")
            ? "fits"
            : rule.includes(" h-[min(34rem")
              ? "fixed"
              : "?",
        pane: dom.document.querySelector("[data-palette-preview]") !== null,
        groups: groupIds(),
        state: paletteState(),
        list: dom.document.querySelector("[cmdk-list]")?.textContent ?? "",
        skeleton: dom.document.querySelector("[data-palette-skeleton]") !== null,
        alert: dom.document.querySelector("[role=alert]") !== null,
        nothingFound: dom.document.body.textContent?.includes("Nada com") ?? false,
        foot: dom.document.querySelector("[aria-label=Atalhos]")?.textContent ?? ""
      };
    };
    for (const prefix of ["#", "@"]) {
      let asked = await fresh();
      await open(prefix);
      const empty = shape();
      expect(empty.heightRule, prefix).toBe("fits");
      expect(empty.pane, prefix).toBe(false);
      expect(asked, prefix).toEqual([]);
      for (const query of [`${prefix} c`, `${prefix}c`, `${prefix} 😀`]) {
        asked = await fresh();
        await open(query);
        expect(shape(), query).toEqual(empty);
        expect(asked, query).toEqual([]);
      }
      // From two characters the box searches, and takes the searching box's fixed height and pane.
      asked = await fresh();
      await open(`${prefix} ca`);
      expect(asked, prefix).toEqual(["ca"]);
      expect(shape().heightRule, prefix).toBe("fixed");
      expect(shape().pane, prefix).toBe(true);
    }
    // The everything box keeps the fixed height and the pane for one character: it lists recents.
    await fresh();
    await open("c");
    expect(shape().heightRule).toBe("fixed");
    expect(shape().pane).toBe(true);
    await fresh();
    await open("");
    expect(shape().heightRule).toBe("fits");
  });

  it("marks the paint of a key it answers itself, and drops an answer that comes back too late", async () => {
    performance.clearMarks();
    resetOmniMarks();
    const pending: Array<{ query: string; resolve: () => void }> = [];
    (dom.window as unknown as { app: { search: { omni: unknown } } }).app.search.omni = (
      input: never
    ) =>
      new Promise((resolve) =>
        pending.push({
          query: (input as { query: string }).query,
          resolve: () => resolve(omniFixture(false)(input))
        })
      );
    await open("");
    const marks = (name: string) =>
      performance
        .getEntriesByName(name, "mark")
        .map((mark) => (mark as PerformanceMark).detail as { seq: number; tookMs?: unknown });
    // Opening the palette is no key: no paint.
    expect(marks("omni:paint")).toEqual([]);

    await typeKey("f", "f");
    await settle();
    // One character: no request; the list is the answer, painted with this key's seq and no service time.
    expect(pending).toEqual([]);
    expect(marks("omni:send")).toEqual([]);
    expect(marks("omni:paint")).toEqual([{ seq: 1, tookMs: null }]);

    await typeKey("e", "fe");
    expect(pending.map((call) => call.query)).toEqual(["fe"]);
    expect(marks("omni:send").map((mark) => mark.seq)).toEqual([2]);

    // Backspace to one character while "fe" is in flight: the list, at once, and its own paint.
    await typeKey("Backspace", "f");
    await settle();
    expect(marks("omni:paint")).toEqual([
      { seq: 1, tookMs: null },
      { seq: 3, tookMs: null }
    ]);
    expect(groupIds()).toEqual(["recent", "pinned", "do"]);
    // The answer to "fe" returns: it is dropped, nothing is painted for it and nothing else is asked.
    pending[0]?.resolve();
    await settle();
    expect(dom.document.querySelector("[data-palette-row=result]")).toBeNull();
    expect(groupIds()).toEqual(["recent", "pinned", "do"]);
    expect(paletteState()).toBe("success");
    expect(marks("omni:paint").map((mark) => mark.seq)).toEqual([1, 3]);
    expect(pending).toHaveLength(1);

    // Deleting the last character: the empty box's list, painted for that key too.
    await typeKey("Backspace", "");
    await settle();
    expect(marks("omni:paint").map((mark) => mark.seq)).toEqual([1, 3, 4]);
    expect(groupIds()).toEqual(["recent", "pinned", "do"]);
    expect(pending).toHaveLength(1);

    // Two characters again: a request, and its paint carries the service's time.
    await typeKey("f", "f");
    await typeKey("e", "fe");
    expect(pending.map((call) => call.query)).toEqual(["fe", "fe"]);
    pending[1]?.resolve();
    await settle();
    expect(marks("omni:paint").at(-1)).toEqual({ seq: 6, tookMs: 14 });
    expect(dom.document.querySelector("[data-palette-row=result]")).not.toBeNull();
    performance.clearMarks();
  });

  it("writes no paint for a key the next key overtakes before its frame", async () => {
    performance.clearMarks();
    resetOmniMarks();
    await open("");
    // Two keys in one frame: only the second one's list reaches the screen.
    await typeKey("z", "z");
    await typeKey("Backspace", "");
    await settle();
    const seqs = performance
      .getEntriesByName("omni:paint", "mark")
      .map((mark) => ((mark as PerformanceMark).detail as { seq: number }).seq);
    expect(seqs).toEqual([2]);
    performance.clearMarks();
  });
  it("says a search failed in place and keeps the actions", async () => {
    (dom.window as unknown as { app: { search: { omni: unknown } } }).app.search.omni = () =>
      Promise.reject(new Error("no"));
    await open("ferment");
    expect(dom.document.querySelector("[data-surface=palette]")?.getAttribute("data-state")).toBe(
      "error"
    );
    expect(dom.document.querySelector("[role=alert]")?.textContent).toContain(
      "Não foi possível buscar agora."
    );
    expect(dom.document.querySelector("[data-palette-row=ask]")).not.toBeNull();
  });
});

describe("the first empty box (gate U2)", () => {
  it("shows where one can go, as tall as its rows, and a foot for actions", async () => {
    (dom.window as unknown as { app: { viewHistory: unknown } }).app.viewHistory = {
      list: () => Promise.resolve(recentFixture(true)())
    };
    await open("");
    const rows = [...dom.document.querySelectorAll("[data-palette-row]")].map(
      (row) => row.textContent ?? ""
    );
    // Nothing opened or pinned yet: the five destinations with their keys join Add and the theme.
    expect(rows).toHaveLength(7);
    for (const [label, key] of [
      ["Ir para o Início", "⌘1"],
      ["Ir para a Biblioteca", "⌘3"],
      ["Ir para o Mapa", "⌘5"]
    ])
      expect(rows.some((row) => row.includes(label!) && row.includes(key!))).toBe(true);
    // The list region fits its rows: no fixed minimum leaves a blank above the foot.
    const rule = dom.document.querySelector("[cmdk-list]")?.parentElement?.className ?? "";
    expect(rule).not.toContain("min-h-");
    expect(rule).not.toContain(" h-[min(34rem");
    // Only actions: Enter runs one; nothing opens beside or in this panel.
    const foot = dom.document.querySelector("[aria-label=Atalhos]")?.textContent ?? "";
    expect(foot).toContain("executar");
    expect(foot).not.toContain("abrir ao lado");
    expect(foot).not.toContain("abrir neste painel");
  });
});

describe("a result's place", () => {
  it("names a topic not named yet in italic, as the ribbon and the navigator do", () => {
    const pt = createTranslator("pt-BR");
    const html = renderToString(
      createElement(PlaceLine, {
        t: pt,
        terms: [],
        item: {
          address: "memora://note/00000000-0000-4000-8000-000000000001",
          kind: "note",
          title: "Lactic acid",
          status: "current",
          preview: "",
          updatedAt: "2026-11-03T09:12:00.000Z",
          path: [
            { kind: "topic", id: "00000000-0000-4000-8000-000000000002", title: "" },
            { kind: "topic", id: "00000000-0000-4000-8000-000000000003", title: "Fermentação" }
          ]
        }
      })
    );
    expect(html).toMatch(/<span class="italic">(<[^>]+>)*Tópico sem nome/u);
    expect(html).toContain("Fermentação");
  });
});
