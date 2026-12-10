// The DOM globals must exist before React loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  RelationsLibraryResultSchema,
  type RelationsLibraryResult
} from "../../../../../shared/ipc-relations-library";
import type {
  LivingGraph,
  LivingGraphFactory,
  LivingGraphOptions
} from "../../../../components/graph/living/types";
import tiny from "./__fixtures__/library-tiny.json";
import { libraryConfig } from "./library-config";
import type { SearchOmniInput, SearchOmniResult } from "../../../../../shared/ipc-search";
import {
  bridgeNotes,
  buildLibraryModel,
  connectionsOf,
  crossAreaLinks,
  hubNotes
} from "./library-model";
import type { TeachStore } from "./library-teach";
import { LibraryGraphLens, type LibraryGraphLensProps } from "./LibraryGraphLens";

const t = createTranslator("en");
let dom: TestDom;
const settle = (ms = 20) => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const library = (): RelationsLibraryResult => RelationsLibraryResultSchema.parse(tiny);
const model = () =>
  buildLibraryModel(library(), {
    unnamedTopic: t("topics.unnamed"),
    untitledNote: t("inbox.detail.unnamed"),
    noPlace: t("mapLibrary.areas.noPlace")
  });

/** A scene that records what the lens tells it, and lets a test speak for the person on it. */
function fakeScene() {
  const calls: { name: string; args: unknown[] }[] = [];
  const built: LivingGraphOptions[] = [];
  let disposed = 0;
  const neighbours = vi.fn((node: number) => {
    const current = model();
    return connectionsOf(current, node).map((row) => row.other);
  });
  /** The notes the person left in place, as the fake scene answers `isPinned`. */
  const pinned = new Set<number>();
  const factory: LivingGraphFactory = (options) => {
    built.push(options);
    const record =
      (name: string) =>
      (...args: unknown[]) =>
        void calls.push({ name, args });
    const graph: LivingGraph = {
      setMode: record("setMode"),
      setForces: record("setForces"),
      setFilter: record("setFilter"),
      setDisplay: record("setDisplay"),
      setWheelZoomSensitivity: record("setWheelZoomSensitivity"),
      select: record("select"),
      focusArea: record("focusArea"),
      hintArea: record("hintArea"),
      nameAll: record("nameAll"),
      fit: record("fit"),
      zoom: record("zoom"),
      unpinAll: record("unpinAll"),
      unpin: (node: number) => {
        pinned.delete(node);
        calls.push({ name: "unpin", args: [node] });
      },
      isPinned: (node: number) => pinned.has(node),
      setDepth: record("setDepth"),
      spotlight: record("spotlight"),
      reheat: record("reheat"),
      setActive: record("setActive"),
      neighbours,
      dispose: () => {
        disposed += 1;
      }
    };
    return graph;
  };
  return {
    factory,
    built,
    calls,
    named: (name: string) => calls.filter((call) => call.name === name).map((call) => call.args),
    get disposed() {
      return disposed;
    },
    neighbours,
    pinned
  };
}

const memoryPins = () => {
  const pins: Record<string, Record<string, readonly [number, number, number]>> = {};
  return {
    read: (mode: string) => pins[mode] ?? {},
    write: (mode: string, value: Record<string, readonly [number, number, number]>) => {
      pins[mode] = { ...value };
    }
  };
};

/** The first-time strip already put away, unless a test says otherwise. */
const teachStore = (dismissed = true): TeachStore & { writes: boolean[] } => {
  let value = dismissed;
  const writes: boolean[] = [];
  return {
    writes,
    read: () => value,
    write: (next) => {
      value = next;
      writes.push(next);
    }
  };
};
const resting = { running: false, pinned: 0, inside: false, nearArea: null };

/** The app's search over the tiny library: the notes whose title holds the query, and one topic. */
const omni = vi.fn((input: SearchOmniInput): Promise<SearchOmniResult> => {
  const words = input.query.toLowerCase();
  const answer = library();
  const notes = answer.notes
    .filter((note) => note.title.toLowerCase().includes(words))
    .map((note) => ({
      address: `memora://note/${note.id}`,
      kind: "note" as const,
      title: note.title,
      snippet: `… ${note.title} …`,
      arms: [],
      score: 1
    }));
  const topic = answer.topics.find((each) => each.title.toLowerCase().includes(words));
  return Promise.resolve({
    requestId: input.requestId!,
    items: [
      ...notes,
      ...(topic
        ? [
            {
              address: `memora://topic/${topic.id}`,
              kind: "topic" as const,
              title: topic.title,
              arms: [],
              score: 0.5
            }
          ]
        : []),
      {
        address: "memora://note/00000000-0000-4000-8000-0000000fffff",
        kind: "note" as const,
        title: "Not drawn",
        arms: [],
        score: 0.1
      }
    ],
    degraded: [],
    tookMs: 3
  });
});

beforeEach(() => {
  dom = createTestDom();
  omni.mockClear();
  (dom.window as unknown as { app: unknown }).app = {
    settings: { getApp: () => Promise.resolve({ graphWheelZoomSensitivity: 1 }) },
    search: { omni },
    onAppEvent: () => () => undefined
  };
});
afterEach(async () => {
  await dom.dispose();
});

type Overrides = Partial<LibraryGraphLensProps>;
function lens(scene: ReturnType<typeof fakeScene>, overrides: Overrides = {}) {
  return (
    <LibraryGraphLens
      t={t}
      active
      mode="flat"
      onOpenNote={vi.fn()}
      onOpenTopic={vi.fn()}
      read={() => Promise.resolve(library())}
      readNote={() => Promise.resolve(null)}
      createGraph={scene.factory}
      pinStore={memoryPins()}
      teachStore={teachStore()}
      {...overrides}
    />
  );
}

const root = () => dom.host.querySelector("[data-surface]") as HTMLElement;
const canvas = () => dom.host.querySelector("[data-library-canvas]") as HTMLElement;
const buttons = () => [...dom.host.querySelectorAll("button")];
const button = (text: string) =>
  buttons().find((candidate) => candidate.textContent?.includes(text));
const field = () => dom.host.querySelector("[data-library-search] input") as HTMLInputElement;
/** Types into the panel's search through the handler React holds. */
const type = (value: string) => dom.act(() => propsOf(field()).onChange!({ target: { value } }));
const chip = (id: string) => dom.host.querySelector(`[data-library-chip="${id}"]`);
const chipAction = (id: string) =>
  dom.host.querySelector(`[data-library-chip-action="${id}"]`) as HTMLButtonElement;
const propsOf = (element: Element) => {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
  return (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    key ?? ""
  ]!;
};

describe("the whole-library lens's states", () => {
  it("shows the card's shapes while it reads, then teaches the next step for a library with no notes", async () => {
    const onState = vi.fn();
    let answer: (value: null) => void = () => undefined;
    const scene = fakeScene();
    await dom.render(
      lens(scene, { read: () => new Promise((resolve) => (answer = resolve)), onState })
    );
    expect(root().getAttribute("data-state")).toBe("loading");
    expect(dom.host.querySelector("[data-library-skeleton]")).toBeTruthy();
    expect(onState).toHaveBeenLastCalledWith("loading");
    await dom.act(async () => answer(null));
    await settle();
    expect(root().getAttribute("data-state")).toBe("empty");
    expect(dom.host.textContent).toContain(t("mapLibrary.empty.title"));
    expect(button(t("map.states.emptyAdd"))).toBeTruthy();
    expect(onState).toHaveBeenLastCalledWith("empty");
    expect(scene.built).toHaveLength(0);
  });

  it("says a failed read, keeps nothing drawn, and reads again on retry", async () => {
    const read = vi.fn(() => Promise.reject(new Error("unavailable")));
    const scene = fakeScene();
    await dom.render(lens(scene, { read }));
    await settle();
    expect(root().getAttribute("data-state")).toBe("error");
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(
      t("mapLibrary.error.title")
    );
    await dom.act(async () => button(t("ui.retry"))!.click());
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("draws a library with notes but no connection, and says the connections come as it is read", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene, { read: () => Promise.resolve({ ...library(), edges: [] }) }));
    await settle();
    expect(root().getAttribute("data-state")).toBe("success");
    expect(scene.built).toHaveLength(1);
    expect(dom.host.querySelector("[data-library-no-connections]")?.textContent).toBe(
      t("mapLibrary.empty.noConnections")
    );
  });

  it("builds the scene once with the library, its mode, forces and filter, and names the canvas by what it draws", async () => {
    const onState = vi.fn();
    const scene = fakeScene();
    await dom.render(lens(scene, { onState }));
    await settle();
    expect(onState).toHaveBeenLastCalledWith("success");
    expect(root().getAttribute("data-surface")).toBe("map-library");
    expect(scene.built).toHaveLength(1);
    const options = scene.built[0]!;
    expect(options.mode).toBe("flat");
    expect(options.data.nodes).toHaveLength(74);
    expect(options.filter).toEqual({
      kinds: null,
      suggested: true,
      orphans: true,
      crossAreas: false,
      visible: null
    });
    expect(options.display).toEqual({ names: 1, noteSize: 1, relationStrength: 1, arrows: true });
    expect(options.pinStore).toBeTruthy();
    expect(scene.named("setActive")).toEqual([[true]]);
    expect(canvas().getAttribute("role")).toBe("application");
    expect(canvas().getAttribute("tabindex")).toBe("0");
    expect(canvas().getAttribute("aria-label")).toContain("74\u00a0notes");
    expect(
      dom.document.getElementById(canvas().getAttribute("aria-describedby")!)?.textContent
    ).toBe(t("mapLibrary.chart.hint"));
    // The headline counts; the full window's button is in the card's corner.
    expect(dom.host.querySelector("h2")?.textContent).toMatch(
      /74\u00a0notes · .* · 6\u00a0branches/u
    );
    expect(dom.host.querySelector("[data-full-window-toggle]")).toBeTruthy();
  });
});

describe("the whole-library lens and its scene", () => {
  it("morphs to the globe on a new mode, the same scene told, never built again", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    await dom.render(lens(scene, { mode: "globe" }));
    await settle();
    expect(scene.built).toHaveLength(1);
    expect(scene.disposed).toBe(0);
    expect(scene.named("setMode")).toEqual([["globe"]]);
    expect(root().getAttribute("data-surface")).toBe("map-globe");
  });

  it("shows a note the scene chose in the panel, and never tells the scene its own choice back", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    await dom.act(() => scene.built[0]!.callbacks.onSelect(0));
    await settle();
    expect(dom.host.querySelector("[data-library-note]")?.querySelector("h2")?.textContent).toBe(
      current.data.nodes[0]!.label
    );
    expect(scene.named("select")).toEqual([]);
    // A click on nothing lets it go: the panel shows the library again.
    await dom.act(() => scene.built[0]!.callbacks.onSelect(null));
    await settle();
    expect(dom.host.querySelector("[data-library-note]")).toBeNull();
    expect(dom.host.querySelector("[data-library-areas]")).toBeTruthy();
    expect(scene.named("select")).toEqual([]);
  });

  it("asks the app's search, lists its results and holds their notes up, then chooses one and flies to it", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    const word = current.data.nodes[5]!.label.split(" ")[0]!;
    await type(word);
    await settle();
    expect(omni).toHaveBeenCalledWith(
      expect.objectContaining({
        query: word,
        mode: "full",
        kinds: ["note", "topic", "source"],
        limit: 50
      })
    );
    // The results take the panel's body; the notes drawn are held up as a selection would.
    expect(dom.host.querySelector("[data-library-areas]")).toBeNull();
    const results = dom.host.querySelector("[data-library-results]") as HTMLElement;
    expect(results.getAttribute("data-library-results")).toBe("ready");
    const drawn = current.data.nodes
      .map((node, at) => (node.label.toLowerCase().includes(word.toLowerCase()) ? at : -1))
      .filter((at) => at >= 0);
    const [spot] = scene.named("spotlight").at(-1) as [Set<number>];
    expect([...spot].sort((a, b) => a - b)).toEqual(drawn);
    // A note out of the picture is listed and said so.
    expect(results.textContent).toContain(t("mapLibrary.search.outside"));
    // The status line says the search and clears it.
    expect(chip("search")?.textContent).toContain(`“${word}”`);
    // Choosing a note flies to it and keeps the query; "Results (n)" goes back.
    await dom.act(async () =>
      (
        dom.host.querySelector(
          `[data-library-hit="${current.data.nodes[drawn[0]!]!.id}"]`
        ) as HTMLButtonElement
      ).click()
    );
    expect(scene.named("select").at(-1)).toEqual([drawn[0], { fly: true }]);
    expect(dom.host.querySelector("[data-library-note]")).toBeTruthy();
    expect(field().value).toBe(word);
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-back="results"]') as HTMLButtonElement).click()
    );
    expect(dom.host.querySelector("[data-library-results]")).toBeTruthy();
    // "Results only" turns the highlight into a filter: the results are the notes drawn.
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-only]") as HTMLButtonElement).click()
    );
    const [filter] = scene.named("setFilter").at(-1) as [{ visible: Set<number> }];
    expect([...filter.visible].sort((a, b) => a - b)).toEqual(drawn);
    expect(scene.named("spotlight").at(-1)).toEqual([null]);
    // Esc in the field clears the query, the filter and the highlight (typed keys go through the
    // handler React holds: this DOM has no input-event polyfill target).
    const stopped = vi.fn();
    await dom.act(() =>
      propsOf(field()).onKeyDown!({
        key: "Escape",
        preventDefault: () => undefined,
        stopPropagation: stopped
      })
    );
    expect(stopped).toHaveBeenCalled();
    await settle();
    expect(field().value).toBe("");
    expect(scene.named("setFilter").at(-1)).toEqual([expect.objectContaining({ visible: null })]);
    expect(dom.host.querySelector("[data-library-areas]")).toBeTruthy();
  });

  it("holds up a topic's notes while its result is pointed at, and focuses its ramo on a press", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    const area = current.areas[0]!;
    await type(area.title);
    await settle();
    const row = dom.host.querySelector(`[data-library-hit="${area.topicId}"]`) as HTMLButtonElement;
    await dom.act(() => propsOf(row).onMouseEnter!({}));
    const [spot] = scene.named("spotlight").at(-1) as [Set<number>];
    expect(spot.size).toBe(area.notes);
    await dom.act(async () => row.click());
    expect(scene.named("focusArea").at(-1)).toEqual([0]);
  });

  it("says a search that failed, with its retry, and one with nothing found", async () => {
    const scene = fakeScene();
    omni.mockImplementationOnce(() => Promise.reject(new Error("down")));
    await dom.render(lens(scene));
    await settle();
    await type("zzz");
    await settle();
    expect(
      dom.host.querySelector('[data-library-results="error"] [role="alert"]')?.textContent
    ).toContain(t("mapLibrary.search.failed"));
    omni.mockImplementationOnce((input) =>
      Promise.resolve({ requestId: input.requestId!, items: [], degraded: ["ann"], tookMs: 2 })
    );
    await dom.act(async () => button(t("ui.retry"))!.click());
    await settle();
    const results = dom.host.querySelector("[data-library-results]")!;
    expect(results.textContent).toContain(
      t("mapLibrary.search.none", { values: { query: "zzz" } })
    );
    // A search that ran without one of its arms says so in one quiet line.
    expect(results.textContent).toContain(t("palette.results.degradedAnn"));
  });

  it("focuses an area from the key, marks its row, and lets it go from the row's clear button", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const row = dom.host.querySelector('[data-library-area="1"]') as HTMLButtonElement;
    await dom.act(async () => row.click());
    expect(scene.named("focusArea")).toEqual([[1]]);
    expect(row.getAttribute("aria-pressed")).toBe("true");
    await dom.act(async () =>
      (
        dom.host.querySelector(`[aria-label="${t("mapLibrary.areas.clear")}"]`) as HTMLButtonElement
      ).click()
    );
    expect(scene.named("focusArea")).toEqual([[1], [null]]);
    // Pointing at a row marks its area, without a focus.
    await dom.act(() => propsOf(row).onMouseEnter!({}));
    expect(scene.named("hintArea")).toEqual([[1]]);
  });

  it("paints each area's swatch in the colour the canvas gives it: areas that share a hue apart", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const rows = [...dom.host.querySelectorAll("[data-library-area]")];
    const swatches = rows.map(
      (row) => row.querySelector("[data-area-swatch]")?.getAttribute("data-area-swatch") ?? null
    );
    expect(swatches.length).toBeGreaterThan(1);
    expect(swatches.every((colour) => colour !== null && /^#[0-9a-f]{6}$/u.test(colour))).toBe(
      true
    );
    // One colour per area, even where two areas share a topic hue.
    expect(new Set(swatches).size).toBe(swatches.length);
  });

  it("hands the filters to the scene", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const supports = dom.host.querySelector('[data-library-kind="supports"]') as HTMLButtonElement;
    expect(supports.getAttribute("aria-pressed")).toBe("true");
    await dom.act(async () => supports.click());
    const [filter] = scene.named("setFilter").at(-1) as [{ kinds: Set<string> }];
    expect(filter.kinds.has("supports")).toBe(false);
    expect(filter.kinds.size).toBeGreaterThan(0);
    // Pressed again, every kind is drawn: no set at all.
    await dom.act(async () => supports.click());
    expect(scene.named("setFilter").at(-1)).toEqual([expect.objectContaining({ kinds: null })]);
    // The kinds are rows of the legend: glyph, capitalised word, count at the right.
    expect(supports.textContent).toMatch(/^Supports\d/u);
    // "Show": two real switches, each named and saying its state.
    const suggested = dom.host.querySelector(
      '[data-library-filter="suggested"]'
    ) as HTMLButtonElement;
    expect(suggested.getAttribute("role")).toBe("switch");
    expect(suggested.getAttribute("aria-label")).toBe(t("mapLibrary.filters.suggestions"));
    expect(suggested.getAttribute("aria-checked")).toBe("true");
    await dom.act(async () => suggested.click());
    expect(scene.named("setFilter").at(-1)).toEqual([
      expect.objectContaining({ suggested: false })
    ]);
    expect(suggested.textContent).toContain(t("mapLibrary.filters.suggestionsOff"));
    const orphans = dom.host.querySelector('[data-library-filter="orphans"]') as HTMLButtonElement;
    await dom.act(async () => orphans.click());
    expect(scene.named("setFilter").at(-1)).toEqual([
      expect.objectContaining({ orphans: false, suggested: false })
    ]);
  });

  it("hands a slider's force to the scene once the hand rests, says the default, and reorganizes on request", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const slider = dom.host.querySelector('[data-library-force="repulsion"]') as HTMLInputElement;
    await dom.act(() => propsOf(slider).onChange!({ currentTarget: { value: "120" } }));
    await dom.act(() => propsOf(slider).onChange!({ currentTarget: { value: "140" } }));
    expect(scene.named("setForces")).toEqual([]);
    await settle(libraryConfig.forcesDebounceMs + 20);
    expect(scene.named("setForces")).toEqual([[expect.objectContaining({ repulsion: 140 })]]);
    await dom.act(async () => button(t("mapLibrary.physics.reheat"))!.click());
    expect(scene.named("reheat")).toHaveLength(1);
    // The group is the product's words, folded at first; a slider at its default says so.
    const group = dom.host.querySelector("[data-library-physics]") as HTMLDetailsElement;
    expect(group.querySelector("summary")?.textContent).toBe(t("mapLibrary.physics.title"));
    expect(group.hasAttribute("open")).toBe(false);
    const gravity = dom.host.querySelector('[data-library-force="gravity"]') as HTMLInputElement;
    expect(gravity.getAttribute("aria-valuetext")).toBe(t("mapLibrary.physics.default"));
    expect(slider.getAttribute("aria-valuetext")).toBe("140");
    const reset = group.querySelector("[data-library-physics-reset]") as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    await dom.act(async () => reset.click());
    expect(slider.getAttribute("aria-valuetext")).toBe(t("mapLibrary.physics.default"));
  });

  it("undoes one thing per Esc: the chosen note, then the area in focus, then lets the key through", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-area="0"]') as HTMLButtonElement).click()
    );
    await dom.act(() => scene.built[0]!.callbacks.onSelect(3));
    expect(dom.key(canvas(), "Escape")).toBe(false);
    expect(scene.named("select")).toEqual([[null, { fly: false }]]);
    expect(dom.host.querySelector("[data-library-note]")).toBeNull();
    expect(dom.key(canvas(), "Escape")).toBe(false);
    expect(scene.named("focusArea").at(-1)).toEqual([null]);
    // Nothing left to undo: the key goes on (to the full window, then the Map).
    expect(dom.key(canvas(), "Escape")).toBe(true);
  });

  it("walks the chosen note's neighbours with the arrows, says each, and opens the one it stands on with Enter", async () => {
    const onOpenNote = vi.fn();
    const scene = fakeScene();
    await dom.render(lens(scene, { onOpenNote }));
    await settle();
    const current = model();
    await dom.act(() => scene.built[0]!.callbacks.onSelect(0));
    const order = connectionsOf(current, 0).map((row) => row.other);
    dom.key(canvas(), "ArrowRight");
    dom.key(canvas(), "ArrowRight");
    await settle();
    expect(scene.neighbours).toHaveBeenCalledWith(0);
    const announcer = dom.host.querySelector("[data-viz-announcer]");
    expect(announcer?.textContent).toContain(current.data.nodes[order[1]!]!.label);
    expect(announcer?.textContent).toContain(`(2 of ${order.length})`);
    expect(
      dom.host.querySelector('[data-library-connection] [aria-pressed="true"]')?.textContent
    ).toContain(current.data.nodes[order[1]!]!.label);
    dom.key(canvas(), "Enter");
    expect(onOpenNote).toHaveBeenCalledWith(current.data.nodes[order[1]!]!.id);
    // Space chooses the neighbour stood on: the walk goes on from there.
    dom.key(canvas(), "ArrowLeft");
    dom.key(canvas(), " ");
    await settle();
    expect(scene.named("select").at(-1)).toEqual([order[0], { fly: true }]);
  });

  it("loads nothing while hidden and tells the scene to rest, then gives it back once on unmount", async () => {
    const read = vi.fn(() => Promise.resolve(library()));
    const scene = fakeScene();
    await dom.render(lens(scene, { active: false, read }));
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(scene.built).toHaveLength(0);
    await dom.render(lens(scene, { read }));
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    await dom.render(lens(scene, { read, active: false }));
    expect(scene.named("setActive")).toEqual([[true], [false]]);
    await dom.render(<div />);
    expect(scene.disposed).toBe(1);
  });

  it("keeps the panel's words when the canvas cannot draw, with a way to try again", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    await dom.act(() => scene.built[0]!.callbacks.onFailure("context"));
    expect(dom.host.querySelector('[data-library-failure="context"]')?.textContent).toContain(
      t("mapLibrary.failure.context")
    );
    expect(dom.host.querySelector("[data-library-areas]")).toBeTruthy();
    await dom.act(async () => button(t("mapLibrary.failure.retry"))!.click());
    await settle();
    expect(scene.built).toHaveLength(2);
    expect(scene.disposed).toBe(1);
    await dom.act(() => scene.built[1]!.callbacks.onFailure("layout"));
    expect(dom.host.querySelector('[data-library-failure="layout"]')?.textContent).toContain(
      t("mapLibrary.failure.layout")
    );
  });

  it("says a scene that cannot be built as a drawing failure, not a read failure", async () => {
    const failing: LivingGraphFactory = () => {
      throw new Error("no webgl");
    };
    const scene = fakeScene();
    await dom.render(lens({ ...scene, factory: failing }));
    await settle();
    expect(root().getAttribute("data-state")).toBe("success");
    expect(dom.host.querySelector('[data-library-failure="context"]')).toBeTruthy();
  });
});

describe("the whole-library lens's panel and canvas tools", () => {
  it("says a focused ramo's links with the others, most first, each a way to focus that one", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-area="1"]') as HTMLButtonElement).click()
    );
    const expected = crossAreaLinks(current, 1);
    const rows = [...dom.host.querySelectorAll("[data-library-cross-area]")];
    expect(rows.map((row) => Number(row.getAttribute("data-library-cross-area")))).toEqual(
      expected.map((row) => row.area)
    );
    expect(rows[0]!.getAttribute("aria-label")).toContain(current.areas[expected[0]!.area]!.title);
    await dom.act(async () => (rows[0] as HTMLButtonElement).click());
    expect(scene.named("focusArea").at(-1)).toEqual([expected[0]!.area]);
    expect(chip("focus")?.textContent).toContain(current.areas[expected[0]!.area]!.title);
    await dom.act(async () => chipAction("focus").click());
    expect(scene.named("focusArea").at(-1)).toEqual([null]);
  });

  it("takes a ramo out of the picture with its eye, and brings every ramo back", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    const eye = dom.host.querySelector('[data-library-area-eye="0"]') as HTMLButtonElement;
    expect(eye.getAttribute("aria-label")).toBe(
      t("mapLibrary.areas.hide", { values: { area: current.areas[0]!.title } })
    );
    await dom.act(async () => eye.click());
    const [filter] = scene.named("setFilter").at(-1) as [{ visible: Set<number> }];
    expect(filter.visible.size).toBe(current.data.nodes.length - current.areas[0]!.notes);
    expect(eye.getAttribute("aria-pressed")).toBe("true");
    expect(dom.host.querySelector("[data-library-active]")?.textContent).toBe(
      t("mapLibrary.filters.activeOne", { values: { count: 1 } })
    );
    // A filter that did not change sends nothing again.
    const sent = scene.named("setFilter").length;
    await dom.act(() => scene.built[0]!.callbacks.onStatus({ ...resting, running: true }));
    expect(scene.named("setFilter")).toHaveLength(sent);
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-areas-show-all]") as HTMLButtonElement).click()
    );
    expect(scene.named("setFilter").at(-1)).toEqual([expect.objectContaining({ visible: null })]);
  });

  it("turns a preset on: its notes held up, its list in the panel, a note chosen with a flight, cleared from the status line", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    const hubs = hubNotes(current, libraryConfig.hubCount);
    const preset = dom.host.querySelector('[data-library-preset="hubs"]') as HTMLButtonElement;
    await dom.act(async () => preset.click());
    const [spot] = scene.named("spotlight").at(-1) as [Set<number>];
    expect([...spot]).toEqual(hubs.map((row) => row.node));
    const list = dom.host.querySelector('[data-library-preset-view="hubs"]') as HTMLElement;
    expect(list.querySelectorAll("[data-library-preset-note]")).toHaveLength(hubs.length);
    await dom.act(async () =>
      (list.querySelector("[data-library-preset-note]") as HTMLButtonElement).click()
    );
    expect(scene.named("select").at(-1)).toEqual([hubs[0]!.node, { fly: true }]);
    // Clearing the choice brings the list back; "Back to the filters" keeps the preset on.
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-note-clear]") as HTMLButtonElement).click()
    );
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-preset-back]") as HTMLButtonElement).click()
    );
    expect(dom.host.querySelector("[data-library-filters]")).toBeTruthy();
    expect(
      preset.isConnected ? preset : dom.host.querySelector('[data-library-preset="hubs"]')
    ).toBeTruthy();
    expect(
      dom.host.querySelector('[data-library-preset="hubs"]')?.getAttribute("aria-pressed")
    ).toBe("true");
    await dom.act(async () => chipAction("preset").click());
    expect(scene.named("spotlight").at(-1)).toEqual([null]);
    // The bridges preset lists the model's bridges, each saying how many ramos it joins.
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-preset="bridges"]') as HTMLButtonElement).click()
    );
    const bridges = bridgeNotes(current, libraryConfig.bridgeMinAreas);
    expect(
      dom.host.querySelectorAll('[data-library-preset-view="bridges"] [data-library-preset-note]')
    ).toHaveLength(Math.min(bridges.length, libraryConfig.findPageRows));
  });

  it("narrows the notes by their least connections and says it in the status line", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    const slider = dom.host.querySelector("[data-library-min-connections]") as HTMLInputElement;
    expect(slider.getAttribute("aria-valuetext")).toBe(t("mapLibrary.filters.minAll"));
    await dom.act(() => propsOf(slider).onChange!({ currentTarget: { value: "3" } }));
    const [filter] = scene.named("setFilter").at(-1) as [{ visible: Set<number> }];
    const expected = current.incident.filter((list) => list.length >= 3).length;
    expect(filter.visible.size).toBe(expected);
    expect(chip("minConnections")).toBeTruthy();
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-clear-filters]") as HTMLButtonElement).click()
    );
    expect(scene.named("setFilter").at(-1)).toEqual([expect.objectContaining({ visible: null })]);
    expect(chip("minConnections")).toBeNull();
  });

  it("hands the display group's sliders and arrows to the scene, and restores them", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const names = dom.host.querySelector(
      '[data-library-display-slider="names"]'
    ) as HTMLInputElement;
    await dom.act(() => propsOf(names).onChange!({ currentTarget: { value: "1.5" } }));
    expect(scene.named("setDisplay").at(-1)).toEqual([expect.objectContaining({ names: 1.5 })]);
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-filter="arrows"]') as HTMLButtonElement).click()
    );
    expect(scene.named("setDisplay").at(-1)).toEqual([
      expect.objectContaining({ names: 1.5, arrows: false })
    ]);
    await dom.act(async () =>
      dom.host
        .querySelector("[data-library-display]")!
        .querySelectorAll("button")
        .forEach((each) => {
          if (each.textContent === t("mapLibrary.physics.reset")) each.click();
        })
    );
    expect(scene.named("setDisplay").at(-1)).toEqual([
      { names: 1, noteSize: 1, relationStrength: 1, arrows: true }
    ]);
  });

  it("reaches two steps of neighbours on request, back to one when the choice clears; lets a pinned note go", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    scene.pinned.add(0);
    await dom.act(() => scene.built[0]!.callbacks.onSelect(0));
    const two = [...dom.host.querySelectorAll("[data-library-depth] button")].find(
      (each) => each.textContent === "2"
    ) as HTMLButtonElement;
    await dom.act(async () => two.click());
    expect(scene.named("setDepth")).toEqual([[2]]);
    const unpin = dom.host.querySelector("[data-library-note-unpin]") as HTMLButtonElement;
    await dom.act(async () => unpin.click());
    expect(scene.named("unpin")).toEqual([[0]]);
    expect(dom.host.querySelector("[data-library-note-unpin]")).toBeNull();
    await dom.act(() => scene.built[0]!.callbacks.onSelect(1));
    expect(dom.host.querySelector("[data-library-note-unpin]")).toBeNull();
    await dom.act(() => scene.built[0]!.callbacks.onSelect(null));
    expect(scene.named("setDepth")).toEqual([[2], [1]]);
  });

  it("chooses a neighbour from its row and opens it from the row's own button", async () => {
    const onOpenNote = vi.fn();
    const scene = fakeScene();
    await dom.render(lens(scene, { onOpenNote }));
    await settle();
    const current = model();
    await dom.act(() => scene.built[0]!.callbacks.onSelect(0));
    const first = connectionsOf(current, 0)[0]!;
    const row = dom.host.querySelector(`[data-library-connection="${first.id}"]`)!;
    await dom.act(async () =>
      (row.querySelector("[data-library-connection-open]") as HTMLButtonElement).click()
    );
    expect(onOpenNote).toHaveBeenCalledWith(current.data.nodes[first.other]!.id);
    await dom.act(async () => (row.querySelector("button") as HTMLButtonElement).click());
    expect(scene.named("select").at(-1)).toEqual([first.other, { fly: true }]);
  });

  it("shows a card beside the note the pointer rests on, none while dragging, and one for the keyboard's note", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    const callbacks = scene.built[0]!.callbacks;
    Object.defineProperty(canvas(), "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(canvas(), "clientHeight", { value: 500, configurable: true });
    await dom.act(() => callbacks.onHover(3, { x: 40, y: 50 }));
    const card = dom.host.querySelector("[data-library-hover]") as HTMLElement;
    expect(card.getAttribute("role")).toBe("tooltip");
    expect(card.textContent).toContain(current.data.nodes[3]!.label);
    expect(card.textContent).toContain(
      current.areas[current.places[current.data.nodes[3]!.cluster]!.area.index]!.title
    );
    // Beside the note, never over it.
    expect(card.getAttribute("style")).toContain(`left:${40 + libraryConfig.hoverCard.offsetPx}px`);
    // Near the right edge it stands on the note's left.
    await dom.act(() => callbacks.onHover(3, { x: 780, y: 250 }));
    expect(dom.host.querySelector("[data-library-hover]")?.getAttribute("style")).toContain(
      `right:${800 - 780 + libraryConfig.hoverCard.offsetPx}px`
    );
    await dom.act(() => callbacks.onHover(null, null));
    expect(dom.host.querySelector("[data-library-hover]")).toBeNull();
    // A press on the canvas (a drag) holds the card back until the button is let go.
    await dom.act(() =>
      propsOf(canvas()).onPointerDown!({
        pointerType: "mouse",
        currentTarget: canvas(),
        target: canvas()
      })
    );
    await dom.act(() => callbacks.onHover(3, { x: 40, y: 50 }));
    expect(dom.host.querySelector("[data-library-hover]")).toBeNull();
    await dom.act(() => void dom.window.dispatchEvent(new dom.window.Event("pointerup")));
    // The keyboard's walk shows the card of the note it stands on, in the canvas's corner.
    await dom.act(() => callbacks.onSelect(0));
    dom.key(canvas(), "ArrowRight");
    expect(
      dom.host
        .querySelector('[data-library-hover-place="docked"]')
        ?.getAttribute("data-library-hover")
    ).toBe(current.data.nodes[connectionsOf(current, 0)[0]!.other]!.id);
  });

  it("teaches the first moves once, remembers it was put away, and brings it back from the canvas's ?", async () => {
    const store = teachStore(false);
    const scene = fakeScene();
    await dom.render(lens(scene, { teachStore: store }));
    await settle();
    expect(dom.host.querySelector("[data-library-teach]")?.textContent).toContain(
      t("mapLibrary.teach.notes")
    );
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-teach-dismiss]") as HTMLButtonElement).click()
    );
    expect(dom.host.querySelector("[data-library-teach]")).toBeNull();
    expect(store.writes).toEqual([true]);
    await dom.render(<div />);
    await dom.render(lens(fakeScene(), { teachStore: store }));
    await settle();
    expect(dom.host.querySelector("[data-library-teach]")).toBeNull();
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-teach-open]") as HTMLButtonElement).click()
    );
    expect(dom.host.querySelector("[data-library-teach]")).toBeTruthy();
    // On the globe it adds the globe's two moves.
    await dom.render(lens(fakeScene(), { teachStore: teachStore(false), mode: "globe" }));
    await settle();
    expect(dom.host.querySelector("[data-library-teach]")?.textContent).toContain(
      t("mapLibrary.teach.globe")
    );
  });

  it("says the pins in the status line and lets them go from there; says nothing when there is nothing", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    expect(dom.host.querySelector("[data-library-status]")?.children).toHaveLength(0);
    await dom.act(() => scene.built[0]!.callbacks.onStatus({ ...resting, pinned: 2 }));
    expect(chip("pinned")?.textContent).toContain(
      t("mapLibrary.status.pinnedOther", { values: { count: "2" } })
    );
    expect(chipAction("pinned").getAttribute("aria-label")).toBe(t("mapLibrary.status.unpinLabel"));
    await dom.act(async () => chipAction("pinned").click());
    expect(scene.named("unpinAll")).toHaveLength(1);
  });

  it("says when the eye is inside the globe, near which ramo, with the way out", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene, { mode: "globe" }));
    await settle();
    const current = model();
    await dom.act(() =>
      scene.built[0]!.callbacks.onStatus({ ...resting, inside: true, nearArea: 2 })
    );
    const inside = dom.host.querySelector("[data-library-inside]") as HTMLElement;
    expect(inside.textContent).toContain(
      t("mapLibrary.inside.near", { values: { area: current.areas[2]!.title } })
    );
    await dom.act(async () =>
      (inside.querySelector("[data-library-inside-out]") as HTMLButtonElement).click()
    );
    expect(scene.named("fit")).toHaveLength(1);
    // Home on the canvas fits too; the corner's control says what it does.
    dom.key(canvas(), "Home");
    expect(scene.named("fit")).toHaveLength(2);
    expect(dom.host.querySelector("[data-library-fit]")?.getAttribute("aria-label")).toBe(
      t("mapLibrary.controls.fit")
    );
  });

  it("goes to the search with / and ⌘F, never while typing", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const focus = vi.fn();
    Object.assign(field(), { focus, select: vi.fn() });
    expect(dom.key(canvas(), "/")).toBe(false);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(dom.key(canvas(), "f", { metaKey: true })).toBe(false);
    expect(focus).toHaveBeenCalledTimes(2);
    // Typing in a field, "/" is a character: the lens leaves it alone.
    const other = dom.document.createElement("textarea");
    dom.host.querySelector("[data-library-panel]")!.append(other);
    expect(dom.key(other, "/")).toBe(true);
    expect(focus).toHaveBeenCalledTimes(2);
  });

  it("undoes the one on top per Esc: the strip, the chosen note, the query, the preset, the ramo", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene, { teachStore: teachStore(false) }));
    await settle();
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-area="0"]') as HTMLButtonElement).click()
    );
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-preset="orphans"]') as HTMLButtonElement).click()
    );
    await type("a");
    await settle();
    await dom.act(() => scene.built[0]!.callbacks.onSelect(3));
    expect(dom.key(canvas(), "Escape")).toBe(false);
    expect(dom.host.querySelector("[data-library-teach]")).toBeNull();
    expect(dom.key(canvas(), "Escape")).toBe(false);
    expect(dom.host.querySelector("[data-library-note]")).toBeNull();
    expect(dom.key(canvas(), "Escape")).toBe(false);
    expect(field().value).toBe("");
    expect(dom.key(canvas(), "Escape")).toBe(false);
    expect(chip("preset")).toBeNull();
    expect(dom.key(canvas(), "Escape")).toBe(false);
    expect(scene.named("focusArea").at(-1)).toEqual([null]);
    expect(dom.key(canvas(), "Escape")).toBe(true);
  });

  it("names its controls: the canvas, the search, the corner controls, the panel", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    expect(field().getAttribute("aria-label")).toBe(t("mapLibrary.search.label"));
    expect(field().getAttribute("aria-keyshortcuts")).toBe("/");
    const corner = [...dom.host.querySelectorAll("[data-library-canvas] ~ div button")];
    expect(corner.every((each) => (each.getAttribute("aria-label") ?? "") !== "")).toBe(true);
    expect(dom.host.querySelector("[data-library-panel]")?.getAttribute("aria-label")).toBe(
      t("mapLibrary.panel.label")
    );
    // Every button in the panel has a name.
    const unnamed = [...dom.host.querySelectorAll("[data-library-panel] button")].filter(
      (each) => (each.getAttribute("aria-label") ?? each.textContent ?? "").trim() === ""
    );
    expect(unnamed).toHaveLength(0);
  });
});
