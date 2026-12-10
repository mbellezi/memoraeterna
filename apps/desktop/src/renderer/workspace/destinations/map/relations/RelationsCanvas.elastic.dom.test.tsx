// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type {
  LivingLayout,
  LivingLayoutFactory,
  LivingLayoutInit
} from "../../../../components/graph/living/contract";
import { createSettledLayout } from "../../../../components/graph/living/settled-layout";
import { branchConfig } from "./branch-config";
import { branchTopics, sampleBranch } from "./branch-fixtures";
import { readBranchPins, type PinStorage } from "./branch-elastic";
import { buildBranchModel, type BranchModel } from "./branch-model";
import { FakeSigma, sigmaMouse } from "./__fixtures__/fake-sigma";
import { RelationsCanvas, type BranchView } from "./RelationsCanvas";
import { settledLayout } from "./screen-fixtures";

// The elastic branch (F7, the owner's request of 2026-12-10) in a real DOM, with Sigma replaced by a
// stand-in that draws nothing and reports where each note is: a note pulled with the pointer moves
// its neighbours and stays where it is left; a click still chooses and a double click still opens.
vi.mock("sigma", async () => ({ default: (await import("./__fixtures__/fake-sigma")).FakeSigma }));
vi.mock(
  "../../../../components/graph/programs",
  async () => (await import("./__fixtures__/fake-sigma")).fakePrograms
);

const en = createTranslator("en");
let dom: TestDom;
let clock = 0;
let stored: string | null = null;
const storage: PinStorage = {
  getItem: () => stored,
  setItem: (_key, value) => {
    stored = value;
  }
};
let reducedMotion = false;

/** Each elastic layout the canvas started: its opening, and how often it was killed. */
const made: { init: LivingLayoutInit; kills: number; frames: number }[] = [];
let afterFirstFrame: (() => void) | null = null;
const spyElastic: LivingLayoutFactory = (init, onFrame, onError) => {
  const entry = { init, kills: 0, frames: 0 };
  made.push(entry);
  const layout: LivingLayout = createSettledLayout(
    init,
    (frame) => {
      onFrame(frame);
      entry.frames += 1;
      if (entry.frames === 1) afterFirstFrame?.();
    },
    onError
  );
  return {
    ...layout,
    kill() {
      entry.kills += 1;
      layout.kill();
    }
  };
};

const model = (): BranchModel =>
  buildBranchModel(sampleBranch(), {
    scope: { kind: "topic", id: branchTopics.fermentation },
    colourDepth: 1,
    t: en
  });

const handlers = {
  select: vi.fn(),
  open: vi.fn(),
  centre: vi.fn()
};

function canvas(
  props: { model?: BranchModel; refitOn?: boolean; view?: BranchView } = {}
): React.ReactElement {
  return (
    <RelationsCanvas
      t={en}
      model={props.model ?? current}
      wheelZoomSensitivity={1}
      onOpenNote={handlers.open}
      onCentreNote={handlers.centre}
      onUnavailable={() => undefined}
      onSelect={handlers.select}
      view={props.view ?? "notes"}
      onViewChange={() => undefined}
      createLayout={settledLayout}
      createElastic={spyElastic}
      refitOn={props.refitOn ?? false}
    />
  );
}

let current = model();
const wait = (ms = 120) => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const sigma = () => FakeSigma.last;
const place = (id: string) => {
  const { x, y } = sigma().graph.getNodeAttributes(id);
  return { x, y };
};
const picture = () => new Map(current.nodes.map((node) => [node.id, place(node.id)]));
const apart = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

/** The best-connected note and its neighbours. */
function hub() {
  const near = new Map<string, Set<string>>();
  for (const edge of current.edges) {
    near.set(edge.a, (near.get(edge.a) ?? new Set()).add(edge.b));
    near.set(edge.b, (near.get(edge.b) ?? new Set()).add(edge.a));
  }
  const [id, around] = [...near].sort(
    (a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1)
  )[0]!;
  return { id, around: [...around] };
}

async function press(id: string, original: Record<string, unknown> = {}) {
  const at = sigma().noteAt(id);
  await dom.act(() => sigma().emit("downNode", { node: id, event: sigmaMouse(at, original) }));
  return at;
}
async function move(at: { x: number; y: number }) {
  clock += 16;
  const event = sigmaMouse(at);
  await dom.act(() => sigma().captor.emit("mousemovebody", event));
  return event;
}
async function up(at: { x: number; y: number }) {
  clock += 16;
  await dom.act(() => sigma().captor.emit("mouseup", sigmaMouse(at)));
}
async function click(id: string, original: Record<string, unknown> = {}) {
  await dom.act(() =>
    sigma().emit("clickNode", { node: id, event: sigmaMouse(sigma().noteAt(id), original) })
  );
}
/** A pull of `id` by (dx, dy) px in `steps` moves, then the release. */
async function drag(id: string, dx: number, dy: number, steps = 12) {
  const from = await press(id);
  for (let step = 1; step <= steps; step += 1)
    await move({ x: from.x + (dx * step) / steps, y: from.y + (dy * step) / steps });
  await up({ x: from.x + dx, y: from.y + dy });
}
const unpinButton = () =>
  dom.document.querySelector(
    `button[aria-label="${en("mapRelations.controls.unpin")}"]`
  ) as HTMLButtonElement | null;

beforeEach(async () => {
  clock = 1000;
  stored = null;
  reducedMotion = false;
  made.length = 0;
  afterFirstFrame = null;
  FakeSigma.instances.length = 0;
  FakeSigma.size = { width: 800, height: 600 };
  handlers.select.mockReset();
  handlers.open.mockReset();
  handlers.centre.mockReset();
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  dom = createTestDom();
  const window = dom.window as unknown as Record<string, unknown>;
  Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
  window.matchMedia = (query: string) => ({
    matches: reducedMotion && query.includes("reduced-motion"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  });
  for (const [name, size] of [
    ["clientWidth", () => FakeSigma.size.width],
    ["clientHeight", () => FakeSigma.size.height]
  ] as const)
    Object.defineProperty(
      (dom.window as unknown as { HTMLElement: { prototype: object } }).HTMLElement.prototype,
      name,
      {
        get: size,
        configurable: true
      }
    );
  Object.defineProperty(globalThis, "getComputedStyle", {
    value: () => ({ getPropertyValue: () => "", animationName: "none", display: "block" }),
    configurable: true,
    writable: true
  });
  current = model();
});

afterEach(async () => {
  await dom.dispose();
  vi.restoreAllMocks();
});

async function ready(props: Parameters<typeof canvas>[0] = {}) {
  await dom.render(canvas(props));
  // The import, the settled layout's frame and the fit's frames.
  await wait();
}

describe("the elastic branch: a pulled note moves its neighbours and stays where it is left", () => {
  it("starts no elastic net for a person who never drags: a press without travel is a click that chooses", async () => {
    await ready();
    const { id } = hub();
    const before = picture();
    const at = await press(id);
    const small = await move({ x: at.x + branchConfig.elastic.dragPx - 1, y: at.y });
    // A pressed note never pans the camera, even before it is a drag.
    expect(small.sigmaDefaultPrevented).toBe(true);
    await up(at);
    await click(id);
    expect(made).toHaveLength(0);
    expect(handlers.select).toHaveBeenCalledWith({ type: "node", id });
    expect(picture()).toEqual(before);
    expect(unpinButton()).toBeNull();
  });

  it("takes the note where it is drawn (no jump), drags it and a neighbour, and leaves it in place without choosing it", async () => {
    await ready();
    const { id, around } = hub();
    const before = picture();
    let first: Map<string, { x: number; y: number }> | null = null;
    afterFirstFrame = () => {
      first = picture();
    };
    const from = await press(id);
    await move({ x: from.x + 6, y: from.y });
    expect(made).toHaveLength(1);
    // The first frame of the drag is the picture before it.
    expect(first).not.toBeNull();
    for (const [note, was] of before) expect(apart(first!.get(note)!, was)).toBeLessThan(1e-3);
    for (let step = 1; step <= 14; step += 1)
      await move({ x: from.x + 6 + step * 8, y: from.y - step * 3 });
    const during = picture();
    expect(apart(during.get(id)!, before.get(id)!)).toBeGreaterThan(20);
    expect(
      Math.max(...around.map((note) => apart(during.get(note)!, before.get(note)!)))
    ).toBeGreaterThan(0.5);
    await up({ x: from.x + 6 + 14 * 8, y: from.y - 14 * 3 });
    // The drag's own click chooses nothing.
    await click(id);
    expect(handlers.select).not.toHaveBeenCalled();
    // At rest: the note stays where it was left, the far notes are home, the control to free it shows.
    const after = picture();
    expect(apart(after.get(id)!, before.get(id)!)).toBeGreaterThan(20);
    expect(unpinButton()).not.toBeNull();
    expect(unpinButton()!.getAttribute("title")).toBe(en("mapRelations.controls.unpin"));
    expect(readBranchPins(storage, `topic:${branchTopics.fermentation}`).has(id)).toBe(true);
    // A double click right after the drag opens nothing; a later one does.
    await dom.act(() => sigma().emit("doubleClickNode", { node: id, event: sigmaMouse(from) }));
    expect(handlers.open).not.toHaveBeenCalled();
    clock += branchConfig.elastic.afterDragMs + 1;
    await dom.act(() => sigma().emit("doubleClickNode", { node: id, event: sigmaMouse(from) }));
    expect(handlers.open).toHaveBeenCalledWith(id);
    // A plain click after it chooses again.
    await press(id);
    await up(sigma().noteAt(id));
    await click(id);
    expect(handlers.select).toHaveBeenCalledWith({ type: "node", id });
  });

  it("frees every note with the control: they swing back home and the control goes", async () => {
    await ready();
    const { id } = hub();
    const before = picture();
    await drag(id, 90, 40);
    expect(apart(place(id), before.get(id)!)).toBeGreaterThan(20);
    await dom.act(() => unpinButton()!.click());
    for (const [note, was] of picture()) expect(apart(was, before.get(note)!)).toBeLessThan(0.05);
    expect(unpinButton()).toBeNull();
    expect(readBranchPins(storage, `topic:${branchTopics.fermentation}`).size).toBe(0);
    expect(dom.document.body.textContent).toContain(en("mapRelations.elastic.freedAll"));
  });

  it("frees one note with an Option-click, choosing nothing", async () => {
    await ready();
    const { id } = hub();
    const before = picture();
    await drag(id, 90, 40);
    clock += 1000;
    await press(id, { altKey: true });
    await click(id, { altKey: true });
    expect(handlers.select).not.toHaveBeenCalled();
    expect(apart(place(id), before.get(id)!)).toBeLessThan(0.05);
    expect(unpinButton()).toBeNull();
  });

  it("keeps the note's place across a new frame size and a model read again for the branch", async () => {
    await ready();
    const { id } = hub();
    const before = picture();
    await drag(id, 90, 40);
    const shift = readBranchPins(storage, `topic:${branchTopics.fermentation}`).get(id)!;
    expect(shift).toBeDefined();
    // The full window: a new frame, the notes gathered and stretched again; the net goes with the old homes.
    FakeSigma.size = { width: 1100, height: 520 };
    await dom.render(canvas({ refitOn: true }));
    await wait();
    expect(made[0]!.kills).toBeGreaterThanOrEqual(1);
    expect(readBranchPins(storage, `topic:${branchTopics.fermentation}`).get(id)).toEqual(shift);
    expect(unpinButton()).not.toBeNull();
    const resized = picture();
    // A model read again for the same branch builds the canvas again where it left off.
    current = model();
    await dom.render(canvas({ refitOn: true }));
    await wait();
    for (const [note, was] of resized) expect(apart(place(note), was)).toBeLessThan(1e-3);
    expect(unpinButton()).not.toBeNull();
    // Freed, it swings to its home in this frame through a net seeded with it pinned (its home is
    // its seed, not its pin): where it stood was its shift from there.
    const nets = made.length;
    await dom.act(() => unpinButton()!.click());
    await wait();
    expect(made).toHaveLength(nets + 1);
    expect(Array.from(made.at(-1)!.init.pins)[0]).toBe(current.nodes.findIndex((n) => n.id === id));
    expect(apart(place(id), resized.get(id)!)).toBeGreaterThan(5);
    void before;
  });

  it("reads the places left at the last opening", async () => {
    await ready();
    const { id } = hub();
    await drag(id, 90, 40);
    const left = place(id);
    await dom.dispose();
    dom = createTestDom();
    FakeSigma.instances.length = 0;
    current = model();
    await ready();
    expect(apart(place(id), left)).toBeLessThan(1e-3);
    expect(unpinButton()).not.toBeNull();
  });

  it("with less motion, draws the note at the pointer and leaves it at once, with no net of its own to swing", async () => {
    reducedMotion = true;
    await ready();
    const { id } = hub();
    const before = picture();
    const from = await press(id);
    await move({ x: from.x + 10, y: from.y });
    await move({ x: from.x + 60, y: from.y + 30 });
    // The note is under the pointer, not trailing it.
    expect(apart(sigma().noteAt(id), { x: from.x + 50, y: from.y + 30 })).toBeLessThan(0.5);
    expect(apart(place(id), before.get(id)!)).toBeGreaterThan(10);
    await up({ x: from.x + 60, y: from.y + 30 });
    // The injected engine is not the one used: the settled one is, and it rests at once.
    expect(made).toHaveLength(0);
    expect(unpinButton()).not.toBeNull();
    expect(apart(sigma().noteAt(id), { x: from.x + 50, y: from.y + 30 })).toBeLessThan(0.5);
  });

  it("kills the net with the canvas, once", async () => {
    await ready();
    await drag(hub().id, 50, 0);
    expect(made).toHaveLength(1);
    await dom.dispose();
    expect(made[0]!.kills).toBe(1);
    dom = createTestDom();
  });

  it("under the hand (Space held) a pressed note is the stage: the press pans, and nothing is chosen, opened or centred", async () => {
    await ready();
    const { id } = hub();
    const before = picture();
    const key = (type: "keydown" | "keyup") => {
      const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { code: "Space", key: " " });
      dom.window.dispatchEvent(event);
    };
    const container = sigma().container as HTMLElement;
    await dom.act(() => void key("keydown"));
    expect(container.style.cursor).toBe("grab");
    await dom.act(() => void container.dispatchEvent(new dom.window.Event("mousedown")));
    expect(container.style.cursor).toBe("grabbing");
    const from = await press(id);
    // No note is pressed: Sigma's own drag of the stage pans the picture.
    const event = await move({ x: from.x + 60, y: from.y + 20 });
    expect(event.sigmaDefaultPrevented).toBe(false);
    await up({ x: from.x + 60, y: from.y + 20 });
    await click(id);
    await dom.act(() =>
      sigma().emit("doubleClickNode", { node: id, event: sigmaMouse(sigma().noteAt(id)) })
    );
    await dom.act(() =>
      sigma().emit("rightClickNode", { node: id, event: sigmaMouse(sigma().noteAt(id)) })
    );
    expect(made).toHaveLength(0);
    expect(picture()).toEqual(before);
    expect(unpinButton()).toBeNull();
    expect(handlers.select).not.toHaveBeenCalled();
    expect(handlers.open).not.toHaveBeenCalled();
    expect(handlers.centre).not.toHaveBeenCalled();
    // The key let go: the cursor is the canvas's own, and the next press chooses again.
    await dom.act(() => void key("keyup"));
    expect(container.style.cursor).toBe("");
    await dom.act(() => void container.dispatchEvent(new dom.window.Event("mousedown")));
    await click(id);
    expect(handlers.select).toHaveBeenCalledWith({ type: "node", id });
  });

  it("drags nothing in the topic view", async () => {
    await ready({ view: "topics" });
    const { id } = hub();
    const from = await press(id);
    const event = await move({ x: from.x + 40, y: from.y });
    expect(event.sigmaDefaultPrevented).toBe(false);
    expect(made).toHaveLength(0);
  });
});
