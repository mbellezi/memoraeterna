// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { PanelProps } from "../../PanelStack";
import { formatView } from "../../route";
import { MapRoot, readMapAddress } from "./MapRoot";
import { RelationsLibraryResultSchema } from "../../../../shared/ipc-relations-library";
import tinyLibrary from "./library/__fixtures__/library-tiny.json";
import { branchNotes, branchTopics, sampleBranch } from "./relations/branch-fixtures";
import { sample, sampleShape, shapeId } from "./shape/shape-fixtures";

// Without WebGL the Grafo is its table alone: the branch picks are plain buttons.
vi.mock("../../../components/graph/webgl", () => ({ isWebGLAvailable: () => false }));

let dom: TestDom;
const opened: { address: string; options: unknown }[] = [];

beforeEach(() => {
  opened.length = 0;
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    relations: { branch: () => Promise.resolve(sampleBranch()) },
    topics: { tree: () => Promise.resolve({ nodes: [] }) },
    objects: { resolveMany: () => Promise.resolve({ items: {} }) },
    settings: { getApp: () => Promise.resolve({ graphWheelZoomSensitivity: 1 }) },
    onAppEvent: () => () => undefined
  };
});

afterEach(async () => {
  await dom.dispose();
});

const props = (address: string): PanelProps =>
  ({
    t: createTranslator("en"),
    address,
    mode: "full",
    active: true,
    onState: () => undefined,
    onPlace: () => undefined,
    onOpen: (next: string, options?: unknown) => void opened.push({ address: next, options })
  }) as PanelProps;

describe("the Grafo's picked branch lives in the Map's address", () => {
  it("replaces the address with the branch picked, so a note opened beside does not lose it", async () => {
    await dom.render(
      <MapRoot
        {...props(
          formatView({
            view: "map",
            lens: "relations",
            scope: { kind: "topic", id: branchTopics.fermentation }
          })
        )}
      />
    );
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const outside = [...dom.document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("História da ciência")
    ) as HTMLButtonElement;
    expect(outside).toBeTruthy();
    await dom.act(() => void outside.click());
    expect(opened).toEqual([
      {
        address: formatView({
          view: "map",
          lens: "relations",
          scope: { kind: "topic", id: branchTopics.history }
        }),
        options: { replace: true }
      }
    ]);
  });
});

describe("the Árvore is bounded by its page (F6 OVF)", () => {
  it("is one height chain, page to lens to grid to inspector, so only the card and the table scroll", async () => {
    // The tree never answers: the lens stays in its loading state, whose chain is the ready one's.
    (dom.window as unknown as { app: { topics: unknown } }).app.topics = {
      shape: () => new Promise(() => undefined)
    };
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "shape" }))} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const tokens = (node: Element | null | undefined) =>
      new Set((node?.getAttribute("class") ?? "").split(/\s+/u).filter(Boolean));
    const panel = dom.document.querySelector('[role="tabpanel"]');
    const page = panel?.parentElement;
    const lens = panel?.firstElementChild;
    for (const name of ["h-full", "min-h-0", "flex", "flex-col"])
      expect(tokens(page)).toContain(name);
    for (const name of ["flex", "flex-1", "min-h-0", "flex-col"])
      expect(tokens(panel)).toContain(name);
    for (const name of ["flex-1", "min-h-0"]) expect(tokens(lens)).toContain(name);
    // The grid has one row as tall as the host, and the host is the grid itself.
    const grid = dom.document.querySelector("aside")?.parentElement;
    for (const name of ["flex-1", "min-h-0", "@3xl:grid-rows-[minmax(0,1fr)]"])
      expect(tokens(grid)).toContain(name);
    expect(tokens(dom.document.querySelector("aside"))).toContain("min-h-0");
    // The display control sits in the Map's header row.
    expect(dom.document.querySelector("[data-map-header-slot] [role='group']")).toBeTruthy();
  });
});

describe("the Map's lenses (F6 T216; the Atlas, F7)", () => {
  it("names the Grafo first, then Árvore · Ramo · Atlas, and opens Ramo by its address", async () => {
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "branch" }))} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const en = createTranslator("en");
    const tabs = [...dom.document.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      en("map.lens.relations"),
      en("map.lens.shape"),
      en("map.lens.branch"),
      en("map.lens.atlas")
    ]);
    expect(tabs[2]!.getAttribute("aria-selected")).toBe("true");
    expect(dom.document.querySelector('[data-surface="map-ramo"]')).toBeTruthy();
    // The Ramo is bounded by the page (round 3b): the page, its tab panel and the lens are one
    // height chain, so the lens's sheet and readout scroll inside and the page never does.
    const tokens = (node: Element | null | undefined) =>
      new Set((node?.getAttribute("class") ?? "").split(/\s+/u).filter(Boolean));
    const ramo = dom.document.querySelector('[data-surface="map-ramo"]');
    // The lens's own root (the full window's focus fallback, which outlives a new scope) is one more
    // link of the chain between the tab panel and the lens.
    const root = ramo?.parentElement;
    const panel = root?.parentElement;
    const page = panel?.parentElement;
    expect(root?.hasAttribute("data-ramo-root")).toBe(true);
    expect(panel?.getAttribute("role")).toBe("tabpanel");
    for (const name of ["h-full", "min-h-0", "flex", "flex-col"])
      expect(tokens(page)).toContain(name);
    for (const name of ["flex", "flex-1", "min-h-0", "flex-col"]) {
      expect(tokens(panel)).toContain(name);
      expect(tokens(root)).toContain(name);
    }
    for (const name of ["flex-1", "min-h-0"]) expect(tokens(ramo)).toContain(name);
    // Its display control sits in the Map's header row, as the Árvore's does (round 3b).
    const slot = dom.document.querySelector("[data-map-header-slot]");
    expect(slot?.querySelector('[role="group"]')).toBeTruthy();
    expect(ramo?.contains(slot!)).toBe(false);
    // The Grafo's tab goes to its own address: the whole library as a globe until a scope is chosen.
    await dom.act(() => void (tabs[0] as HTMLButtonElement).click());
    expect(opened.at(-1)?.address).toBe(formatView({ view: "map", lens: "globe" }));
  });
});

describe("a note centred from the Grafo's branch (F7, the owner's request of 11-29)", () => {
  it("keeps the branch mounted beneath the centred note, and Esc or Back go to it again", async () => {
    let navigate: ((direction: "back" | "forward") => void) | null = null;
    const app = dom.window as unknown as { app: Record<string, Record<string, unknown>> };
    app.app.objects = {
      ...app.app.objects,
      neighborhood: () => new Promise(() => undefined),
      locate: () => new Promise(() => undefined)
    };
    app.app.system = {
      subscribeNavigation: (listener: (direction: "back" | "forward") => void) => {
        navigate = listener;
        return () => undefined;
      }
    };
    const branch = formatView({
      view: "map",
      lens: "relations",
      scope: { kind: "topic", id: branchTopics.fermentation }
    });
    await dom.render(<MapRoot {...props(branch)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const lens = dom.document.querySelector('[data-surface="map-relations"]');
    expect(lens).toBeTruthy();
    // A note chosen in the readout's lists, then "Centre on this note".
    const noteButton = [...dom.document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes(branchNotes.acid.title)
    );
    await dom.act(() => void noteButton!.click());
    const centreButton = [...dom.document.querySelectorAll("button")].find(
      (button) => button.textContent === "Centre on this note"
    );
    await dom.act(() => void centreButton!.click());
    const centred = formatView({
      view: "map",
      lens: "relations",
      scope: { kind: "note", id: branchNotes.acid.id }
    });
    expect(opened.at(-1)?.address).toBe(centred);
    await dom.render(<MapRoot {...props(centred)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    // The branch's lens is the same element, hidden beneath the centred note's.
    expect(dom.document.querySelector('[data-surface="map-relations"]')).toBe(lens);
    expect((lens?.parentElement as HTMLElement | null)?.hidden).toBe(true);
    expect(dom.document.querySelectorAll('[data-surface="map-relations"]').length).toBe(2);
    // Esc goes back to the branch.
    await dom.act(() => void dom.key(dom.document.body, "Escape"));
    expect(opened.at(-1)?.address).toBe(branch);
    // Centred again, the mouse's Back goes back too.
    await dom.render(<MapRoot {...props(branch)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const buttons = () => [...dom.document.querySelectorAll("button")];
    // The note chosen before centring is still chosen: its readout still offers to centre on it.
    await dom.act(
      () =>
        void buttons()
          .find((button) => button.textContent === "Centre on this note")!
          .click()
    );
    expect(opened.at(-1)?.address).toBe(centred);
    await dom.render(<MapRoot {...props(centred)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    opened.length = 0;
    await dom.act(() => void navigate?.("back"));
    expect(opened.at(-1)?.address).toBe(branch);
  });
});

describe("the Grafo's branch scope is bounded by its page (F6 T214)", () => {
  const tokens = (node: Element | null | undefined) =>
    new Set((node?.getAttribute("class") ?? "").split(/\s+/u).filter(Boolean));

  it("is one height chain, page to lens to grid to readout, so only the card, the table and the readout scroll", async () => {
    await dom.render(
      <MapRoot
        {...props(
          formatView({
            view: "map",
            lens: "relations",
            scope: { kind: "topic", id: branchTopics.fermentation }
          })
        )}
      />
    );
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const lens = dom.document.querySelector('[data-surface="map-relations"]');
    expect(lens).toBeTruthy();
    // The Grafo's own holder (kept mounted while a note folds the Map) sits between it and the tab panel.
    const holder = lens?.parentElement;
    const panel = holder?.parentElement;
    const page = panel?.parentElement;
    expect(panel?.getAttribute("role")).toBe("tabpanel");
    for (const name of ["h-full", "min-h-0", "flex", "flex-col"])
      expect(tokens(page)).toContain(name);
    for (const element of [panel, holder])
      for (const name of ["flex", "flex-1", "min-h-0", "flex-col"])
        expect(tokens(element)).toContain(name);
    for (const name of ["flex-1", "min-h-0", "flex-col"]) expect(tokens(lens)).toContain(name);
    // The grid has one row as tall as the host; the readout is bounded and scrolls its own lists.
    const host = dom.document.querySelector("[data-branch-host]");
    for (const name of ["flex-1", "min-h-0", "@3xl:grid-rows-[minmax(0,1fr)]"])
      expect(tokens(host)).toContain(name);
    const aside = dom.document.querySelector("aside");
    expect(tokens(aside)).toContain("min-h-0");
    expect(aside?.querySelector("[data-readout-scroll]")).toBeTruthy();
  });

  it("keeps the Grafo mounted, hidden, while a note opened from it folds the Map to its list", async () => {
    // The folded Map reads the Árvore's list; it never answers here.
    const app = (dom.window as unknown as { app: { topics: Record<string, unknown> } }).app;
    app.topics = { ...app.topics, shape: () => new Promise(() => undefined) };
    const address = formatView({
      view: "map",
      lens: "relations",
      scope: { kind: "topic", id: branchTopics.fermentation }
    });
    await dom.render(<MapRoot {...props(address)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const lens = dom.document.querySelector('[data-surface="map-relations"]');
    expect(lens).toBeTruthy();
    await dom.render(<MapRoot {...props(address)} mode="compact" />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    // The same element, not one built again; its holder is hidden while the list shows.
    expect(dom.document.querySelector('[data-surface="map-relations"]')).toBe(lens);
    expect((lens?.parentElement as HTMLElement | null)?.hidden).toBe(true);
    await dom.render(<MapRoot {...props(address)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(dom.document.querySelector('[data-surface="map-relations"]')).toBe(lens);
    expect((lens?.parentElement as HTMLElement | null)?.hidden).toBe(false);
  });

  it("bounds the dial's page too: a note scope scrolls its card inside", async () => {
    // The dial's read never answers: the page's chain is the same in every state.
    (dom.window as unknown as { app: { objects: Record<string, unknown> } }).app.objects = {
      resolveMany: () => Promise.resolve({ items: {} }),
      neighborhood: () => new Promise(() => undefined)
    };
    await dom.render(
      <MapRoot
        {...props(
          formatView({
            view: "map",
            lens: "relations",
            scope: { kind: "note", id: branchNotes.acid.id }
          })
        )}
      />
    );
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const panel = dom.document.querySelector('[role="tabpanel"]');
    // The dial's page is bounded like the others (FULLW): its card scrolls inside, with the fade.
    expect(tokens(panel)).toContain("flex-1");
    expect(tokens(panel)).toContain("min-h-0");
  });
});

describe("where the Map lands (gate U2)", () => {
  it("reads an address with no Map view as the lens a new workspace opens on, the Grafo's globe (the owner's request of 2026-12-10)", () => {
    expect(readMapAddress(formatView({ view: "home" })).lens).toBe("globe");
    expect(readMapAddress(formatView({ view: "map", lens: "relations" })).lens).toBe("relations");
  });
});

describe("the Ramo and the Grafo open on the topic chosen in the Árvore (F7 finding 8)", () => {
  it("carries the Árvore's choice to the lens, and gives the Árvore back its own scope", async () => {
    const pending = () => new Promise(() => undefined);
    (dom.window as unknown as { app: Record<string, unknown> }).app = {
      ...(dom.window as unknown as { app: Record<string, unknown> }).app,
      topics: {
        shape: () => Promise.resolve(sampleShape()),
        history: () => Promise.resolve({ days: [], topics: [] }),
        notes: pending,
        tree: () => Promise.resolve({ nodes: [] })
      },
      objects: { resolveMany: () => Promise.resolve({ items: {} }), neighborhood: pending }
    };
    const shape = formatView({ view: "map", lens: "shape" });
    await dom.render(<MapRoot {...props(shape)} />);
    for (let turn = 0; turn < 6; turn += 1) await dom.act(() => Promise.resolve());
    const literature = shapeId(sample.literature);
    const row = dom.document.querySelector(`button[data-row="topic:${literature}"]`);
    expect(row).toBeTruthy();
    await dom.act(() => void (row as HTMLButtonElement).click());
    const tab = (index: number) =>
      dom.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')[index]!;
    // Ramo: on "Literature", not on the largest area ("Memory and learning").
    await dom.act(() => void tab(2).click());
    expect(opened.at(-1)).toEqual({
      address: formatView({
        view: "map",
        lens: "branch",
        scope: { kind: "topic", id: literature }
      }),
      options: { replace: true }
    });
    // The Ramo's address lands; its Grafo tab keeps the branch, and the Árvore gets back the scope
    // it had (none: it marks no "aqui" on a topic the person did not come from).
    await dom.render(<MapRoot {...props(opened.at(-1)!.address)} />);
    await dom.act(() => void tab(0).click());
    expect(opened.at(-1)!.address).toBe(
      formatView({ view: "map", lens: "relations", scope: { kind: "topic", id: literature } })
    );
    await dom.act(() => void tab(1).click());
    expect(opened.at(-1)!.address).toBe(shape);
  });
});

describe("the Grafo's scopes: one branch, all branches, the 3D globe (F7, the owner's request of 2026-12-10)", () => {
  const en = createTranslator("en");
  let stored: Record<string, string>;
  beforeEach(() => {
    stored = {};
    const storage = {
      getItem: (key: string) => (Object.hasOwn(stored, key) ? stored[key]! : null),
      setItem: (key: string, value: string) => void (stored[key] = value)
    };
    for (const target of [dom.window, globalThis])
      Object.defineProperty(target, "localStorage", {
        value: storage,
        configurable: true,
        writable: true
      });
    // The library never answers: the lens stays in its loading state.
    (dom.window as unknown as { app: { relations: Record<string, unknown> } }).app.relations = {
      branch: () => Promise.resolve(sampleBranch()),
      library: () => new Promise(() => undefined)
    };
  });
  const scopeSwitch = () => dom.document.querySelector("[data-map-graph-scope]");
  const scopeItems = () => [...(scopeSwitch()?.querySelectorAll("button") ?? [])];
  const tabs = () => [...dom.document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];

  it("draws the scope switch on the Grafo tab only, the tab selected for each of its three scopes", async () => {
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "branch" }))} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(scopeSwitch()).toBeNull();
    for (const lens of ["relations", "web", "globe"] as const) {
      await dom.render(<MapRoot {...props(formatView({ view: "map", lens }))} />);
      await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
      expect(tabs()[0]!.getAttribute("aria-selected")).toBe("true");
      expect(scopeSwitch()?.getAttribute("aria-label")).toBe(en("map.lens.scope.label"));
      expect(scopeItems().map((item) => item.textContent)).toEqual([
        en("map.lens.scope.relations"),
        en("map.lens.scope.web"),
        en("map.lens.scope.globe")
      ]);
      const pressed = scopeItems().find((item) => item.getAttribute("aria-pressed") === "true");
      expect(pressed?.textContent).toBe(en(`map.lens.scope.${lens}`));
    }
    // The tab panel the Grafo's tab controls is the one on screen.
    expect(dom.document.querySelector('[role="tabpanel"]')?.id).toBe(
      tabs()[0]!.getAttribute("aria-controls")
    );
  });

  it("remembers the scope chosen, and the Grafo's tab opens it unless the Map was opened for an object", async () => {
    const app = (dom.window as unknown as { app: { topics: Record<string, unknown> } }).app;
    app.topics = { ...app.topics, shape: () => new Promise(() => undefined) };
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "relations" }))} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    await dom.act(() => void scopeItems()[2]!.click());
    expect(opened.at(-1)).toEqual({
      address: formatView({ view: "map", lens: "globe" }),
      options: { replace: true }
    });
    // From the Ramo, the Grafo's tab opens the globe again.
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "branch" }))} />);
    await dom.act(() => void tabs()[0]!.click());
    expect(opened.at(-1)?.address).toBe(formatView({ view: "map", lens: "globe" }));
    // Opened for a topic, the tab is that branch, as before.
    const topic = { kind: "topic" as const, id: branchTopics.fermentation };
    await dom.render(
      <MapRoot {...props(formatView({ view: "map", lens: "branch", scope: topic }))} />
    );
    await dom.act(() => void tabs()[0]!.click());
    expect(opened.at(-1)?.address).toBe(
      formatView({ view: "map", lens: "relations", scope: topic })
    );
    // On the globe the tab stays where it is; "Um ramo" goes back to the branch and is remembered.
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "globe" }))} />);
    await dom.act(() => void tabs()[0]!.click());
    expect(opened.at(-1)?.address).toBe(formatView({ view: "map", lens: "globe" }));
    await dom.act(() => void scopeItems()[0]!.click());
    expect(opened.at(-1)?.address).toBe(formatView({ view: "map", lens: "relations" }));
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "shape" }))} />);
    await dom.act(() => void tabs()[0]!.click());
    expect(opened.at(-1)?.address).toBe(formatView({ view: "map", lens: "relations" }));
  });

  it("keeps one lens for the plane and the globe, so the switch morphs the picture instead of drawing it again", async () => {
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "web" }))} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const lens = dom.document.querySelector('[data-surface="map-library"]');
    expect(lens).toBeTruthy();
    expect(lens?.getAttribute("data-state")).toBe("loading");
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "globe" }))} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    // The same element, now the globe's.
    expect(dom.document.querySelector('[data-surface="map-globe"]')).toBe(lens);
    expect(dom.document.querySelector("[data-map-graph-scope]")).toBeTruthy();
  });

  it("keeps the whole library mounted, hidden, while a note opened from it folds the Map to its list", async () => {
    const app = (dom.window as unknown as { app: { topics: Record<string, unknown> } }).app;
    app.topics = { ...app.topics, shape: () => new Promise(() => undefined) };
    const address = formatView({ view: "map", lens: "web" });
    await dom.render(<MapRoot {...props(address)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const lens = dom.document.querySelector('[data-surface="map-library"]');
    expect(lens).toBeTruthy();
    await dom.render(<MapRoot {...props(address)} mode="compact" />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(dom.document.querySelector('[data-surface="map-library"]')).toBe(lens);
    expect((lens?.parentElement as HTMLElement | null)?.hidden).toBe(true);
    expect(dom.document.querySelector("[data-map-graph-scope]")).toBeNull();
    await dom.render(<MapRoot {...props(address)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(dom.document.querySelector('[data-surface="map-library"]')).toBe(lens);
    expect((lens?.parentElement as HTMLElement | null)?.hidden).toBe(false);
  });

  it("keeps the whole library beneath a note centred from it, and Esc goes back to it", async () => {
    const answer = RelationsLibraryResultSchema.parse(tinyLibrary);
    const app = dom.window as unknown as { app: Record<string, Record<string, unknown>> };
    app.app.relations = { ...app.app.relations, library: () => Promise.resolve(answer) };
    app.app.objects = {
      ...app.app.objects,
      neighborhood: () => new Promise(() => undefined),
      locate: () => new Promise(() => undefined)
    };
    app.app.notes = { page: () => new Promise(() => undefined) };
    app.app.system = { subscribeNavigation: () => () => undefined };
    const web = formatView({ view: "map", lens: "web" });
    await dom.render(<MapRoot {...props(web)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const lens = dom.document.querySelector('[data-surface="map-library"]');
    expect(lens?.getAttribute("data-state")).toBe("success");
    // A note chosen from the panel's "Most connected", then "Centre in the Graph".
    await dom.act(
      () =>
        void (
          dom.document.querySelector('[data-library-preset="hubs"]') as HTMLButtonElement
        ).click()
    );
    const first = dom.document.querySelector("[data-library-preset-note]") as HTMLButtonElement;
    const note = { id: first.getAttribute("data-library-preset-note")! };
    await dom.act(() => void first.click());
    const centreButton = [...dom.document.querySelectorAll("button")].find(
      (button) => button.textContent === en("mapLibrary.note.centre")
    );
    await dom.act(() => void centreButton!.click());
    const centred = formatView({
      view: "map",
      lens: "relations",
      scope: { kind: "note", id: note.id }
    });
    expect(opened.at(-1)?.address).toBe(centred);
    await dom.render(<MapRoot {...props(centred)} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(dom.document.querySelector('[data-surface="map-library"]')).toBe(lens);
    expect((lens?.parentElement as HTMLElement | null)?.hidden).toBe(true);
    expect(dom.document.querySelector("[data-map-graph-scope]")).toBeTruthy();
    await dom.act(() => void dom.key(dom.document.body, "Escape"));
    expect(opened.at(-1)?.address).toBe(web);
  });

  it("reports the whole library's state as the Map's", async () => {
    const states: string[] = [];
    await dom.render(
      <MapRoot
        {...props(formatView({ view: "map", lens: "globe" }))}
        onState={(state) => void states.push(state)}
      />
    );
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    expect(
      dom.document.querySelector('[data-surface="destination-map"]')?.getAttribute("data-state")
    ).toBe("loading");
    expect(states.at(-1)).toBe("loading");
  });
});
