// The DOM globals must exist before React loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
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
import {
  drawnInk,
  livingAreaColours,
  paletteIsDark
} from "../../../../components/graph/living/area-colours";
import { fallbackGraphPalette, readGraphPalette } from "../../../../components/graph/graph-tokens";
import { notePage } from "../../../../components/note-page/note-page-fixtures";
import mediumFixture from "./__fixtures__/library-medium.json";
import tiny from "./__fixtures__/library-tiny.json";
import { libraryConfig, libraryDisplayDefaults } from "./library-config";
import { createDisplayStore } from "./library-display";
import type { SearchOmniInput, SearchOmniResult } from "../../../../../shared/ipc-search";
import { minConnectionsWords } from "./library-filters";
import {
  bridgeNotes,
  buildLibraryModel,
  connectionsOf,
  crossAreaLinks,
  hubNotes,
  pairNotes
} from "./library-model";
import { crossLinkWords } from "./library-panel";
import { searchCountWords } from "./library-search";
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
      setInsets: record("setInsets"),
      setForces: record("setForces"),
      setFilter: record("setFilter"),
      setDisplay: record("setDisplay"),
      setWheelZoomSensitivity: record("setWheelZoomSensitivity"),
      select: record("select"),
      focusArea: record("focusArea"),
      hintArea: record("hintArea"),
      nameAll: record("nameAll"),
      setHand: record("setHand"),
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
      displayStore={createDisplayStore(null)}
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
    // The owner's defaults (2026-12-10): names as the scene's, smaller notes, stronger lines.
    expect(options.display).toEqual({ names: 1, noteSize: 0.7, relationStrength: 2, arrows: true });
    expect(options.display).toEqual(libraryDisplayDefaults);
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
    const [spot, framing] = scene.named("spotlight").at(-1) as [Set<number>, unknown];
    expect([...spot].sort((a, b) => a - b)).toEqual(drawn);
    // The results arriving bring their notes into the middle of the picture, once.
    expect(framing).toEqual({ frame: true });
    expect(scene.named("spotlight").filter((args) => args[1] !== undefined)).toHaveLength(1);
    // A note out of the picture is listed and says why, with a muted mark that it opens.
    const outside = results.querySelector('[data-library-hit-place="noPlace"]')!;
    expect(outside.textContent).toContain(t("mapLibrary.search.whyNoPlace"));
    // A snippet that only repeats the title is left out (the fake engine's snippets do).
    expect(results.querySelector(".line-clamp-2")).toBeNull();
    // The header and the status line say the same counts.
    const hitsFound = results.querySelectorAll("[data-library-hit]").length;
    const counts = `${hitsFound}\u00a0results · ${drawn.length}\u00a0in the picture`;
    expect(results.querySelector("[data-library-results-count]")?.textContent).toBe(counts);
    expect(chip("search")?.textContent).toContain(`“${word}” · ${counts}`);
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
    // Choosing a note frames nothing again: the camera flies to the note.
    expect(scene.named("spotlight").filter((args) => args[1] !== undefined)).toHaveLength(1);
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-back="results"]') as HTMLButtonElement).click()
    );
    expect(dom.host.querySelector("[data-library-results]")).toBeTruthy();
    // "Results only" turns the highlight into a filter: the results are the notes drawn.
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-filter="only"]') as HTMLButtonElement).click()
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
    // A kind on shows its check; off, none.
    expect(supports.querySelector("svg.lucide-check")).toBeTruthy();
    // Real switches for what is simply on or off, each named; the state is the switch's own
    // (`aria-checked`), with no word beside it.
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
    expect(suggested.getAttribute("aria-checked")).toBe("false");
    // The switch's word (its first child) is kept out of sight: the track alone is drawn.
    expect(suggested.className).toContain("[&>span:first-child]:hidden");
    expect(suggested.firstElementChild?.tagName).toBe("SPAN");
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
  it("says a focused ramo's links with the others in words, and holds up a pair's bridges from a row", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-area="1"]') as HTMLButtonElement).click()
    );
    const expected = crossAreaLinks(current, 1);
    const rows = () => [...dom.host.querySelectorAll("[data-library-cross-area]")];
    expect(rows().map((row) => Number(row.getAttribute("data-library-cross-area")))).toEqual(
      expected.map((row) => row.area)
    );
    // Each row reads in words: the ramo, its links, its suggestions; no bare number columns.
    const first = expected[0]!;
    const other = current.areas[first.area]!.title;
    expect(rows()[0]!.textContent).toBe(`${other} · ${crossLinkWords(t, first)}`);
    expect(rows()[0]!.getAttribute("aria-label")).toBe(`${other} · ${crossLinkWords(t, first)}`);
    // A press holds up the pair's bridges, framed, and keeps the ramo in focus.
    const focusCalls = scene.named("focusArea").length;
    await dom.act(async () => (rows()[0] as HTMLButtonElement).click());
    const [spot, framing] = scene.named("spotlight").at(-1) as [Set<number>, unknown];
    expect([...spot].sort((a, b) => a - b)).toEqual(pairNotes(current, 1, first.area));
    expect(framing).toEqual({ frame: true });
    expect(scene.named("focusArea")).toHaveLength(focusCalls);
    expect(rows()[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(chip("pair")?.textContent).toContain(
      t("mapLibrary.status.pair", { values: { first: current.areas[1]!.title, second: other } })
    );
    await dom.act(async () => chipAction("pair").click());
    expect(scene.named("spotlight").at(-1)).toEqual([null]);
    expect(chip("pair")).toBeNull();
    // Pressed again it holds the pair up again; a second press lets it go.
    await dom.act(async () => (rows()[0] as HTMLButtonElement).click());
    await dom.act(async () => (rows()[0] as HTMLButtonElement).click());
    expect(scene.named("spotlight").at(-1)).toEqual([null]);
    await dom.act(async () => chipAction("focus").click());
    expect(scene.named("focusArea").at(-1)).toEqual([null]);
  });

  it("says a pair's links in the person's words, with the repo's plurals", () => {
    const pt = createTranslator("pt-BR");
    expect(crossLinkWords(pt, { area: 0, connections: 10, suggestions: 1 })).toBe(
      "10\u00a0ligações · 1\u00a0sugestão"
    );
    expect(crossLinkWords(pt, { area: 0, connections: 1, suggestions: 0 })).toBe("1\u00a0ligação");
    expect(crossLinkWords(pt, { area: 0, connections: 0, suggestions: 3 })).toBe(
      "3\u00a0sugestões"
    );
    expect(minConnectionsWords(pt, 0)).toBe("Qualquer número");
    expect(minConnectionsWords(pt, 3)).toBe("3\u00a0ou mais");
    expect(searchCountWords(pt, 10, 7)).toBe("10\u00a0resultados · 7\u00a0no desenho");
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
    expect(slider.getAttribute("aria-valuetext")).toBe(t("mapLibrary.filters.minAny"));
    await dom.act(() => propsOf(slider).onChange!({ currentTarget: { value: "3" } }));
    expect(slider.getAttribute("aria-valuetext")).toBe("3\u00a0or more");
    const [filter] = scene.named("setFilter").at(-1) as [{ visible: Set<number> }];
    const expected = current.incident.filter((list) => list.length >= 3).length;
    expect(filter.visible.size).toBe(expected);
    expect(chip("minConnections")?.textContent).toContain(
      t("mapLibrary.status.minConnections", { values: { count: "3\u00a0or more" } })
    );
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
    expect(scene.named("setDisplay").at(-1)).toEqual([libraryDisplayDefaults]);
  });

  it("hands the scene the hand while Space is held (what keeps its Space: `hand-key.test.ts`)", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const press = (type: "keydown" | "keyup") => {
      const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { code: "Space", key: " " });
      dom.window.dispatchEvent(event);
      return event;
    };
    let down: Event | undefined;
    await dom.act(() => void (down = press("keydown")));
    expect(scene.named("setHand")).toEqual([[true]]);
    expect(down!.defaultPrevented).toBe(true);
    await dom.act(() => void press("keyup"));
    expect(scene.named("setHand")).toEqual([[true], [false]]);
  });

  it("keeps the display the person left, and opens drawn that way the next time", async () => {
    const kept: Record<string, string> = {};
    const storage = {
      getItem: (key: string) => (Object.hasOwn(kept, key) ? kept[key]! : null),
      setItem: (key: string, value: string) => void (kept[key] = value)
    };
    const scene = fakeScene();
    await dom.render(lens(scene, { displayStore: createDisplayStore(storage) }));
    await settle();
    // Nothing is kept until the person moves something.
    expect(kept).toEqual({});
    const size = dom.host.querySelector(
      '[data-library-display-slider="noteSize"]'
    ) as HTMLInputElement;
    await dom.act(() => propsOf(size).onChange!({ currentTarget: { value: "1.4" } }));
    const left = { ...libraryDisplayDefaults, noteSize: 1.4 };
    expect(JSON.parse(kept[libraryConfig.displayStorageKey]!)).toEqual(left);
    // The lens opened again (another visit, another start): the scene is built with what was left.
    await dom.render(<div />);
    const again = fakeScene();
    await dom.render(lens(again, { displayStore: createDisplayStore(storage) }));
    await settle();
    expect(again.built[0]!.display).toEqual(left);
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
    // Near the canvas's top it stands under the note.
    expect(card.getAttribute("style")).toContain(`top:${50 + libraryConfig.hoverCard.offsetPx}px`);
    // Near the right edge it stands on the note's left; with room above, above the note.
    await dom.act(() => callbacks.onHover(3, { x: 780, y: 250 }));
    const flipped = dom.host.querySelector("[data-library-hover]")?.getAttribute("style") ?? "";
    expect(flipped).toContain(`right:${800 - 780 + libraryConfig.hoverCard.offsetPx}px`);
    expect(flipped).toContain(`top:${250 - libraryConfig.hoverCard.offsetPx / 2}px`);
    expect(flipped).toContain("translateY(-100%)");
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
    // In two steps: the gestures, then the ramos and Esc; put away at any step.
    const strip = () => dom.host.querySelector("[data-library-teach]") as HTMLElement | null;
    expect(strip()?.getAttribute("data-library-teach-step")).toBe("0");
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-teach-next]") as HTMLButtonElement).click()
    );
    expect(strip()?.getAttribute("data-library-teach-step")).toBe("1");
    expect(strip()?.textContent).toContain(t("mapLibrary.teach.areas"));
    expect(strip()?.textContent).not.toContain(t("mapLibrary.teach.globe"));
    expect(dom.host.querySelector("[data-library-teach-next]")).toBeNull();
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-teach-dismiss]") as HTMLButtonElement).click()
    );
    expect(strip()).toBeNull();
    // "?" brings it back from the first step.
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-teach-open]") as HTMLButtonElement).click()
    );
    expect(strip()?.getAttribute("data-library-teach-step")).toBe("0");
    // On the globe its second step adds the globe's two moves.
    await dom.render(lens(fakeScene(), { teachStore: teachStore(false), mode: "globe" }));
    await settle();
    expect(strip()?.textContent).not.toContain(t("mapLibrary.teach.globe"));
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-teach-next]") as HTMLButtonElement).click()
    );
    expect(strip()?.textContent).toContain(t("mapLibrary.teach.globe"));
  });

  it("says the pins in the status line and lets them go from there; says nothing when there is nothing", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    // Nothing to say: no line under the canvas at all, the canvas takes its height.
    expect(dom.host.querySelector("[data-library-status]")).toBeNull();
    await dom.act(() => scene.built[0]!.callbacks.onStatus({ ...resting, pinned: 2 }));
    expect(chip("pinned")?.textContent).toContain(
      t("mapLibrary.status.pinnedOther", { values: { count: "2" } })
    );
    expect(chipAction("pinned").getAttribute("aria-label")).toBe(t("mapLibrary.status.unpinLabel"));
    await dom.act(async () => chipAction("pinned").click());
    expect(scene.named("unpinAll")).toHaveLength(1);
  });

  it("keeps the picture out of the bands over the canvas: the strip at the foot, the inside chip at the top", async () => {
    // The layout the browser would give: the canvas's frame, the strip and the chip in it.
    const rects: Record<string, Partial<DOMRect>> = {
      frame: { top: 100, bottom: 600 },
      teach: { top: 540, bottom: 588 },
      inside: { top: 108, bottom: 148 }
    };
    const proto = dom.window.HTMLElement.prototype;
    const spy = vi.spyOn(proto, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement
    ) {
      const name = this.hasAttribute("data-library-teach")
        ? "teach"
        : this.hasAttribute("data-library-inside")
          ? "inside"
          : this.querySelector(":scope > [data-library-canvas]")
            ? "frame"
            : null;
      return { top: 0, bottom: 0, left: 0, right: 0, ...(name ? rects[name] : {}) } as DOMRect;
    });
    try {
      const scene = fakeScene();
      await dom.render(lens(scene, { teachStore: teachStore(false), mode: "globe" }));
      await settle();
      // The strip is up: its band at the foot (48 px and its 12 px from the edge, with 8 of air).
      expect(scene.named("setInsets")).toEqual([[{ top: 8, bottom: 68 }]]);
      // The eye goes inside: the chip's band at the top too.
      await dom.act(() =>
        scene.built[0]!.callbacks.onStatus({ ...resting, inside: true, nearArea: 0 })
      );
      expect(scene.named("setInsets").at(-1)).toEqual([{ top: 56, bottom: 68 }]);
      // Nothing changed: nothing is sent again.
      const sent = scene.named("setInsets").length;
      await dom.act(() =>
        scene.built[0]!.callbacks.onStatus({ ...resting, inside: true, nearArea: 0, running: true })
      );
      expect(scene.named("setInsets")).toHaveLength(sent);
      // The strip put away and the eye out: the scene's own bands again.
      await dom.act(async () =>
        (dom.host.querySelector("[data-library-teach-dismiss]") as HTMLButtonElement).click()
      );
      await dom.act(() => scene.built[0]!.callbacks.onStatus(resting));
      expect(scene.named("setInsets").at(-1)).toEqual([{ top: 8, bottom: 8 }]);
      // The status line under the canvas is no band over it: a chip there reserves nothing.
      const before = scene.named("setInsets").length;
      await dom.act(() => scene.built[0]!.callbacks.onStatus({ ...resting, pinned: 3 }));
      expect(scene.named("setInsets")).toHaveLength(before);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the notes with no place a row of the key: its focus holds up exactly those notes, its eye hides them", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    const last = current.areas.length - 1;
    expect(current.areas[last]!.topicId).toBeNull();
    // The scene has no area for it.
    expect(scene.built[0]!.data.areas).toHaveLength(last);
    const unplaced = current.data.nodes.flatMap((node, at) => (node.cluster < 0 ? [at] : []));
    expect(unplaced.length).toBe(current.areas[last]!.notes);
    const row = dom.host.querySelector(`[data-library-area="${last}"]`) as HTMLButtonElement;
    expect(row.querySelector("[data-area-swatch]")).toBeTruthy();
    await dom.act(() => propsOf(row).onMouseEnter!({}));
    expect(scene.named("hintArea").at(-1)).toEqual([null]);
    await dom.act(async () => row.click());
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(scene.named("focusArea")).toEqual([]);
    expect(scene.named("spotlight").at(-1)).toEqual([new Set(unplaced)]);
    await dom.act(async () => row.click());
    expect(scene.named("spotlight").at(-1)).toEqual([null]);
    // A ramo in focus is the scene's focus, never a spotlight.
    const spots = scene.named("spotlight").length;
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-area="0"]') as HTMLButtonElement).click()
    );
    expect(scene.named("focusArea")).toEqual([[0]]);
    expect(scene.named("spotlight")).toHaveLength(spots);
    // Its eye takes exactly those notes out of the picture.
    await dom.act(async () =>
      (dom.host.querySelector(`[data-library-area-eye="${last}"]`) as HTMLButtonElement).click()
    );
    const [filter] = scene.named("setFilter").at(-1) as [{ visible: Set<number> }];
    expect(filter.visible.size).toBe(current.data.nodes.length - unplaced.length);
    expect(unplaced.some((node) => filter.visible.has(node))).toBe(false);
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

describe("the whole-library lens's panel: one control language, conflicts, reveal", () => {
  /** The panel's rows of one kind, in order. */
  const all = (selector: string) => [...dom.host.querySelectorAll<HTMLElement>(selector)];
  /** Whether `parts` come in this order in `root`'s document order. */
  const inOrder = (root: Element, parts: readonly Element[]) => {
    const every = [...root.querySelectorAll("*")];
    const at = parts.map((part) => every.indexOf(part));
    return at.every((value, index) => value >= 0 && (index === 0 || value > at[index - 1]!));
  };

  it("lays the panel out as search, presets, ramos, filters, then the folded groups", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const panel = dom.host.querySelector("[data-library-panel]")!;
    const order = [
      "[data-library-search]",
      "[data-library-presets]",
      "[data-library-areas]",
      "[data-library-filters]",
      "[data-library-display]",
      "[data-library-physics]",
      "[data-library-how]"
    ].map((selector) => panel.querySelector(selector)!);
    expect(inOrder(panel, order)).toBe(true);
    // Every section title is one style; the folded groups' lines take it too.
    const titles = all("[data-library-panel] section > div > h3");
    expect(titles.map((each) => each.textContent)).toEqual([
      t("mapLibrary.presets.title"),
      t("mapLibrary.areas.title"),
      t("mapLibrary.filters.section")
    ]);
    const style = titles[0]!.className;
    expect(titles.every((each) => each.className === style)).toBe(true);
    expect(panel.querySelector("[data-library-display] summary span span")?.className).toBe(style);
    // The presets are rows with a check when on (none is on at first), not chips.
    const presets = all("[data-library-preset]");
    expect(presets.length).toBeGreaterThanOrEqual(4);
    expect(presets.every((row) => row.querySelector("svg.lucide-check") === null)).toBe(true);
    await dom.act(async () => presets[1]!.click());
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-preset-back]") as HTMLButtonElement).click()
    );
    expect(all("[data-library-preset]")[1]!.querySelector("svg.lucide-check")).toBeTruthy();
    // The one on offers its list at the row's right end.
    expect(
      all("[data-library-preset]")[1]!.closest("li")?.querySelector("[data-library-preset-list]")
    ).toBeTruthy();
    expect(dom.host.querySelector('[data-variant="chip"]')).toBeNull();
  });

  it("puts every count of the panel in one column: ramos, presets, kinds and switches alike", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    // The same column classes, and the same room reserved at each row's right end.
    const counts = all(
      "[data-library-area] > span:last-child, [data-library-preset] > span:last-child, [data-library-kind] > span:last-child, [data-library-switch-row] span[aria-hidden].tabular-nums"
    );
    expect(counts.length).toBeGreaterThan(10);
    expect(new Set(counts.map((each) => each.className)).size).toBe(1);
    const rows = all("[data-library-area], [data-library-preset], [data-library-kind]");
    const padding = (row: HTMLElement) => row.className.split(" ").filter((c) => /^pr-/u.test(c));
    expect(new Set(rows.map((row) => padding(row).join())).size).toBe(1);
    // A ramo's eye sits at the row's right end, inside the row's own box.
    const eye = dom.host.querySelector('[data-library-area-eye="0"]')!;
    expect(eye.closest("li")?.querySelector('[data-library-area="0"]')).toBeTruthy();
  });

  it("disables a setting another one cancels, says why in one line, and keeps the count and chips truthful", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const orphans = () =>
      dom.host.querySelector('[data-library-filter="orphans"]') as HTMLButtonElement;
    const slider = () =>
      dom.host.querySelector("[data-library-min-connections]") as HTMLInputElement;
    const activeWords = () => dom.host.querySelector("[data-library-active]")?.textContent;
    // The notes with none hidden: one filter on.
    await dom.act(async () => orphans().click());
    expect(activeWords()).toBe(t("mapLibrary.filters.activeOne", { values: { count: 1 } }));
    expect(chip("orphans")).toBeTruthy();
    // "Conexões mínimas" at 2 leaves them out anyway: the switch cannot apply and says why; the
    // header counts one filter, and only its chip stands.
    await dom.act(() => propsOf(slider()).onChange!({ currentTarget: { value: "2" } }));
    expect(orphans().disabled).toBe(true);
    const why = dom.document.getElementById(orphans().getAttribute("aria-describedby")!);
    expect(why?.textContent).toBe(t("mapLibrary.filters.orphansCovered"));
    expect(activeWords()).toBe(t("mapLibrary.filters.activeOne", { values: { count: 1 } }));
    expect(chip("orphans")).toBeNull();
    expect(chip("minConnections")).toBeTruthy();
    // The preset "Sem conexão" on holds up notes that are out of the picture: said under it.
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-preset="orphans"]') as HTMLButtonElement).click()
    );
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-preset-back]") as HTMLButtonElement).click()
    );
    expect(
      dom.host.querySelector('[data-library-preset="orphans"]')?.closest("li")?.textContent
    ).toContain(t("mapLibrary.presets.orphansHidden"));
    await dom.act(async () =>
      (dom.host.querySelector("[data-library-clear-filters]") as HTMLButtonElement).click()
    );
    expect(orphans().disabled).toBe(false);
    expect(dom.host.querySelector("[data-library-reason]")).toBeNull();
    // One ramo left in the picture: "Só pontes entre ramos" has no pair to bridge.
    const current = model();
    for (const area of current.areas.slice(1))
      await dom.act(async () =>
        (
          dom.host.querySelector(`[data-library-area-eye="${area.index}"]`) as HTMLButtonElement
        ).click()
      );
    const bridges = dom.host.querySelector(
      '[data-library-filter="crossAreas"]'
    ) as HTMLButtonElement;
    expect(bridges.disabled).toBe(true);
    expect(
      dom.document.getElementById(bridges.getAttribute("aria-describedby")!)?.textContent
    ).toBe(t("mapLibrary.filters.noBridges"));
  });

  it("brings an opened group's sliders into view in the panel's own scroller, gently unless motion is reduced", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const panel = dom.host.querySelector("[data-library-panel]") as HTMLElement;
    const scrollTo = vi.fn();
    Object.assign(panel, { scrollTo, scrollTop: 40 });
    Object.defineProperty(panel, "scrollHeight", { value: 1400, configurable: true });
    Object.defineProperty(panel, "clientHeight", { value: 500, configurable: true });
    const group = dom.host.querySelector("[data-library-display]") as HTMLElement;
    const spy = vi
      .spyOn(dom.window.HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const box =
          this === panel
            ? { top: 0, bottom: 500 }
            : this === group
              ? { top: 420, bottom: 700 }
              : {};
        return { top: 0, bottom: 0, left: 0, right: 0, ...box } as DOMRect;
      });
    const open = async () => {
      Object.defineProperty(group, "open", { value: true, configurable: true });
      await dom.act(() => void group.dispatchEvent(new dom.window.Event("toggle")));
    };
    try {
      await open();
      // Its foot (and the air below it) into the panel, never past its own line.
      const by = Math.min(700 + libraryConfig.revealAirPx - 500, 420 - libraryConfig.revealAirPx);
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 40 + by, behavior: "smooth" });
      Object.defineProperty(group, "open", { value: false, configurable: true });
      await dom.act(() => void group.dispatchEvent(new dom.window.Event("toggle")));
      Object.assign(dom.window, { matchMedia: () => ({ matches: true }) });
      await open();
      expect(scrollTo).toHaveBeenLastCalledWith({ top: 40 + by, behavior: "auto" });
      expect(scrollTo).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
      Object.assign(dom.window, { matchMedia: undefined });
    }
  });

  it('shows six ramos, the rest behind "+ N ramos" with the notes with no place last', async () => {
    const scene = fakeScene();
    const medium = RelationsLibraryResultSchema.parse(mediumFixture);
    await dom.render(lens(scene, { read: () => Promise.resolve(medium) }));
    await settle();
    const rows = () => all("[data-library-area]");
    expect(rows()).toHaveLength(libraryConfig.areaRowsShown);
    const more = dom.host.querySelector("[data-library-areas-more]") as HTMLButtonElement;
    const total = scene.built[0]!.data.areas.length + 1;
    expect(more.textContent).toBe(
      t("mapLibrary.areas.moreOther", {
        values: { count: total - libraryConfig.areaRowsShown }
      })
    );
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await dom.act(async () => more.click());
    expect(rows()).toHaveLength(total);
    expect(rows().at(-1)?.textContent).toContain(t("mapLibrary.areas.noPlace"));
    await dom.act(async () => more.click());
    expect(rows()).toHaveLength(libraryConfig.areaRowsShown);
    // A ramo in focus behind the fold opens it.
    await dom.act(() => scene.built[0]!.callbacks.onSelectArea(total - 2));
    expect(rows()).toHaveLength(total);
  });

  it("lists which ramos each bridge reaches as the key's swatches", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    await dom.act(async () =>
      (dom.host.querySelector('[data-library-preset="bridges"]') as HTMLButtonElement).click()
    );
    const current = model();
    const bridges = bridgeNotes(current, libraryConfig.bridgeMinAreas);
    const first = dom.host.querySelector("[data-library-bridge-reach]") as HTMLElement;
    expect(Number(first.getAttribute("data-library-bridge-reach"))).toBe(bridges[0]!.areas);
    expect(first.querySelectorAll("[data-area-swatch]")).toHaveLength(
      Math.min(bridges[0]!.areas, libraryConfig.bridgeSwatches)
    );
    // The names are said to assistive technology.
    expect(first.textContent).toContain(current.areas[bridges[0]!.reached[0]!]!.title);
  });

  it("reads a chosen note in order: title, path, summary, actions, neighbourhood, connections, text folded", async () => {
    const scene = fakeScene();
    const page = notePage();
    const readNote = vi.fn((id: string) =>
      Promise.resolve({
        ...page,
        note: {
          ...page.note,
          id,
          ideaStatement: "The idea of the note in one sentence.",
          bodyMarkdown: "Its text, longer than the summary."
        }
      })
    );
    await dom.render(lens(scene, { readNote }));
    await settle();
    await dom.act(() => scene.built[0]!.callbacks.onSelect(0));
    await settle();
    const note = dom.host.querySelector("[data-library-note]")!;
    const parts = [
      "h2",
      "[data-library-note-path]",
      "[data-library-summary]",
      "[data-library-note-actions]",
      "[data-library-depth]",
      "[data-library-group]",
      "[data-library-text]"
    ].map((selector) => note.querySelector(selector)!);
    expect(parts.every(Boolean)).toBe(true);
    expect(inOrder(note, parts)).toBe(true);
    expect(note.querySelector("[data-library-summary]")?.className).toContain("line-clamp-2");
    expect(note.querySelector("[data-library-text]")?.hasAttribute("open")).toBe(false);
    // A summary that only says the title again is left out.
    const title = model().data.nodes[1]!.label;
    readNote.mockImplementation((id: string) =>
      Promise.resolve({ ...page, note: { ...page.note, id, ideaStatement: `${title}.` } })
    );
    await dom.act(() => scene.built[0]!.callbacks.onSelect(1));
    await settle();
    expect(dom.host.querySelector("[data-library-summary]")).toBeNull();
  });

  it("shows the hovered note's kinds as glyphs with counts, and steps the zoom with + and -", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const current = model();
    await dom.act(() => scene.built[0]!.callbacks.onHover(0, { x: 40, y: 300 }));
    const kinds = dom.host.querySelector("[data-library-hover-kinds]")!;
    const byKind = connectionsOf(current, 0).reduce<Record<string, number>>((out, row) => {
      out[row.kind] = (out[row.kind] ?? 0) + 1;
      return out;
    }, {});
    expect(kinds.querySelectorAll("svg")).toHaveLength(Object.keys(byKind).length);
    for (const count of Object.values(byKind)) expect(kinds.textContent).toContain(String(count));
    dom.key(canvas(), "+");
    dom.key(canvas(), "-");
    expect(scene.named("zoom")).toEqual([[libraryConfig.zoomStep], [1 / libraryConfig.zoomStep]]);
    expect(
      dom.host.querySelector("[data-library-zoom-in]")?.getAttribute("aria-keyshortcuts")
    ).toBe("+");
    expect(dom.host.querySelector("[data-library-fit]")?.getAttribute("aria-keyshortcuts")).toBe(
      "Home"
    );
    // The fit's icon is a frame's corners, not a target.
    expect(dom.host.querySelector("[data-library-fit] svg.lucide-scan")).toBeTruthy();
  });

  it("paints the key's swatches in the ink the scene gives the dots, in the theme in use", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    let palette = fallbackGraphPalette;
    try {
      palette = readGraphPalette(dom.document.documentElement);
    } catch {
      // The tokens' own fallbacks, as the lens takes them.
    }
    const dark = paletteIsDark(palette);
    const expected = livingAreaColours(
      palette,
      model().areas.map((area) => ({ hue: area.hue ?? -1 })),
      dark ? "dark" : "light"
    ).map((colour) => drawnInk(colour, palette, dark));
    expect(
      all("[data-library-area] [data-area-swatch]").map((each) =>
        each.getAttribute("data-area-swatch")
      )
    ).toEqual(expected);
  });

  it("says the arranging beside the headline, never as a band under the canvas", async () => {
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    await dom.act(() => scene.built[0]!.callbacks.onStatus({ ...resting, running: true }));
    expect(dom.host.querySelector("[data-library-running]")?.textContent).toBe(
      t("mapLibrary.status.running")
    );
    expect(dom.host.querySelector("[data-library-status]")).toBeNull();
  });
});

describe("the whole-library lens's search list and the keyboard", () => {
  it("walks the results with the arrows from the field and back, one tab stop, Esc clears", async () => {
    enableFocus();
    const scene = fakeScene();
    await dom.render(lens(scene));
    await settle();
    const word = model().data.nodes[5]!.label.split(" ")[0]!;
    await type(word);
    await settle();
    // The field's own focus is counted, not moved: this DOM has no input events for React to watch.
    const focusField = vi.fn();
    Object.assign(field(), { focus: focusField });
    const rows = [...dom.host.querySelectorAll<HTMLElement>("[data-library-hit]")];
    expect(rows.length).toBeGreaterThan(2);
    expect(rows.map((row) => row.getAttribute("tabindex"))).toEqual([
      "0",
      ...rows.slice(1).map(() => "-1")
    ]);
    // ↓ in the field enters the list.
    const prevented = vi.fn();
    await dom.act(() =>
      propsOf(field()).onKeyDown!({ key: "ArrowDown", preventDefault: prevented })
    );
    expect(prevented).toHaveBeenCalled();
    expect(dom.document.activeElement).toBe(rows[0]);
    dom.key(rows[0]!, "ArrowDown");
    expect(dom.document.activeElement).toBe(rows[1]);
    await settle();
    // The tab stop follows the row the keyboard stands on.
    expect(rows[1]!.getAttribute("tabindex")).toBe("0");
    dom.key(rows[1]!, "ArrowUp");
    expect(dom.document.activeElement).toBe(rows[0]);
    // ↑ on the first row goes back to the field.
    dom.key(rows[0]!, "ArrowUp");
    expect(focusField).toHaveBeenCalledTimes(1);
    // Esc in the list clears the query and leaves the focus in the field.
    expect(dom.key(rows[1]!, "Escape")).toBe(false);
    await settle();
    expect(field().value).toBe("");
    expect(focusField).toHaveBeenCalledTimes(2);
  });
});
