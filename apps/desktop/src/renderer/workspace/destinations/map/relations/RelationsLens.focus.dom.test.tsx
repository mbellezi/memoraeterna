// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { branchNotes, branchTopics, sampleBranch } from "./branch-fixtures";
import { RelationsLens, type RelationsLensProps } from "./RelationsLens";

// The lens in a real DOM with the canvas replaced by a small stand-in (the test DOM has no WebGL): what
// the lens does with the focus and with Esc around the chart (round 6, W1-W3).
vi.mock("../../../../components/graph/webgl", () => ({ isWebGLAvailable: () => true }));
vi.mock("./RelationsCanvas", () => ({
  RelationsCanvas: (props: {
    view: string;
    topic?: string | null;
    model: { groups: { id: string }[]; nodes: { id: string }[] };
    refitOn?: boolean;
    onShowTopic?: (topic: string) => void;
    onBackToTopics?: () => void;
    onSelect?: (item: { type: "node"; id: string } | null) => void;
    onOpenNote: (id: string) => void;
    onViewChange: (view: "topics" | "notes") => void;
  }) => (
    <div
      role="application"
      tabIndex={0}
      data-view={props.view}
      data-refit={String(props.refitOn)}
      data-full-window-first=""
      id="canvas"
    >
      <button
        type="button"
        id="drill"
        onClick={() => props.onShowTopic?.(props.model.groups[1]!.id)}
      >
        drill
      </button>
      <button
        type="button"
        id="pick"
        onClick={() => props.onSelect?.({ type: "node", id: props.model.nodes[0]!.id })}
      >
        pick
      </button>
      <button type="button" id="open" onClick={() => props.onOpenNote(props.model.nodes[0]!.id)}>
        open
      </button>
    </div>
  )
}));

const en = createTranslator("en");
let dom: TestDom;
const branch = vi.fn();

beforeEach(() => {
  enableFocus();
  branch.mockReset();
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    relations: { branch },
    topics: { tree: () => Promise.resolve({ nodes: [] }) },
    objects: { resolveMany: () => Promise.resolve({ items: {} }) },
    settings: { getApp: () => Promise.resolve({ graphWheelZoomSensitivity: 1 }) },
    onAppEvent: () => () => undefined
  };
});
afterEach(async () => {
  await dom.dispose();
});

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
const lens = (overrides: Partial<RelationsLensProps> = {}) => (
  <RelationsLens
    t={en}
    active
    scope={{ kind: "topic", id: branchTopics.fermentation }}
    onOpenNote={() => undefined}
    onShowTree={() => undefined}
    frame={{ surface: "map-relations", display: "both" }}
    {...overrides}
  />
);
const byId = (id: string) => dom.document.getElementById(id) as HTMLElement;
const layer = () => dom.document.querySelector("[data-full-window]") as HTMLElement | null;
const toggle = () => dom.document.querySelector("[data-full-window-toggle]") as HTMLElement;
const closeButton = () => dom.document.querySelector("[data-full-window-close]") as HTMLElement;
const readoutBack = () =>
  [...dom.document.querySelectorAll("aside button")].find((button) =>
    (button.textContent ?? "").includes(en("mapRelations.drill.back"))
  ) as HTMLElement | undefined;

async function ready(overrides: Partial<RelationsLensProps> = {}) {
  branch.mockResolvedValue(sampleBranch());
  await dom.render(lens(overrides));
  await settle();
  expect(byId("canvas")).not.toBeNull();
}

describe("the way back to the topics keeps the focus (W1)", () => {
  it("moves it to the topics' canvas when the readout's button, which unmounts, was the focused one", async () => {
    await ready();
    await dom.act(() => byId("drill").click());
    expect(byId("canvas").getAttribute("data-view")).toBe("notes");
    const back = readoutBack()!;
    expect(back).toBeDefined();
    dom.focus(back);
    await dom.act(() => back.click());
    expect(byId("canvas").getAttribute("data-view")).toBe("topics");
    expect(readoutBack()).toBeUndefined();
    expect(dom.document.activeElement).toBe(byId("canvas"));
  });

  it("does the same when the chip was focused, and when Esc did the going back", async () => {
    await ready();
    await dom.act(() => byId("drill").click());
    const chip = () => dom.document.querySelector("[data-branch-drill-chip]") as HTMLElement;
    dom.focus(chip());
    await dom.act(() => chip().click());
    expect(dom.document.activeElement).toBe(byId("canvas"));
    // Esc, with a drill-down open and nothing else chosen: back to the topics, the focus on the canvas.
    await dom.act(() => byId("drill").click());
    dom.focus(byId("canvas"));
    let passed = true;
    await dom.act(() => {
      passed = dom.key(byId("canvas"), "Escape");
    });
    expect(passed).toBe(false);
    expect(byId("canvas").getAttribute("data-view")).toBe("topics");
    expect(dom.document.activeElement).toBe(byId("canvas"));
  });
});

describe("the view switch stands on the card's header row, out of the plot (T233 round 5)", () => {
  it("puts Tópicos/Notas and the way back beside the kicker, never inside the canvas", async () => {
    await ready();
    const bar = dom.document.querySelector("[data-branch-view-switch]") as HTMLElement;
    expect(bar).not.toBeNull();
    expect(byId("canvas").contains(bar)).toBe(false);
    expect(bar.closest("header")).not.toBeNull();
    const notes = [...bar.querySelectorAll("button")].find(
      (button) => button.textContent === en("mapRelations.view.notes")
    )!;
    await dom.act(() => notes.click());
    expect(byId("canvas").getAttribute("data-view")).toBe("notes");
    // A topic's notes: the way back is a chip on the same row, outside the canvas too.
    await dom.act(() => byId("drill").click());
    const chip = dom.document.querySelector("[data-branch-drill-chip]") as HTMLElement;
    expect(chip).not.toBeNull();
    expect(byId("canvas").contains(chip)).toBe(false);
    expect(chip.closest("header")).not.toBeNull();
  });

  it("shows no switch with the table alone", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens({ frame: { surface: "map-relations", display: "table" } }));
    await settle();
    expect(dom.document.querySelector("[data-branch-view-switch]")).toBeNull();
  });
});

describe("the full window around the lens (W2, W3)", () => {
  const open = async () => {
    dom.focus(toggle());
    await dom.act(() => toggle().click());
    expect(layer()).not.toBeNull();
  };

  it("takes Esc from the layer's container in the order selection, then close, wherever the focus is in it (W2a)", async () => {
    await ready();
    await dom.act(() => byId("pick").click());
    await open();
    // The focus lands on the chart's own stop (the canvas), not on the exit.
    expect(dom.document.activeElement).toBe(byId("canvas"));
    // First Esc, with the focus on the container: the chosen note is undone, the layer stays.
    dom.focus(layer()!);
    await dom.act(() => {
      dom.key(layer()!, "Escape");
    });
    expect(layer()).not.toBeNull();
    // From its close button too: nothing is left to undo, so it closes.
    await dom.act(() => {
      dom.key(closeButton(), "Escape");
    });
    expect(layer()).toBeNull();
  });

  it("goes from the container's Shift+Tab to the last control, not out to the page (W2b)", async () => {
    await ready();
    await open();
    const stops = [
      ...layer()!.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ];
    let passed = true;
    dom.focus(layer()!);
    await dom.act(() => {
      passed = dom.key(layer()!, "Tab", { shiftKey: true });
    });
    expect(passed).toBe(false);
    expect(dom.document.activeElement).toBe(stops.at(-1));
    expect(layer()!.contains(dom.document.activeElement)).toBe(true);
  });

  it("makes the rest of the page inert while open, gives it back on close and on unmount (W2c)", async () => {
    await ready();
    expect(dom.host.hasAttribute("inert")).toBe(false);
    await open();
    expect(dom.host.hasAttribute("inert")).toBe(true);
    expect(layer()!.hasAttribute("inert")).toBe(false);
    await dom.act(() => closeButton().click());
    expect(dom.host.hasAttribute("inert")).toBe(false);
    await open();
    expect(dom.host.hasAttribute("inert")).toBe(true);
    // The lens goes away while the layer is open: nothing stays inert.
    await dom.render(<div id="elsewhere" />);
    expect(dom.host.hasAttribute("inert")).toBe(false);
    expect(layer()).toBeNull();
  });

  it("closes when the chart goes (a branch read again), and the focus goes to the lens root, never body (W2d)", async () => {
    await ready();
    await open();
    // Another branch is read: the chart is not on screen while it loads.
    branch.mockImplementation(() => new Promise(() => undefined));
    await dom.render(lens({ scope: { kind: "topic", id: branchTopics.lactic } }));
    await settle();
    expect(layer()).toBeNull();
    const root = dom.document.querySelector("[data-branch-host]") as HTMLElement;
    expect(root).not.toBeNull();
    expect(dom.document.activeElement).toBe(root);
    expect(dom.document.activeElement).not.toBe(dom.document.body);
  });

  it("opening a note closes the layer first and restores no focus over the note's (W3)", async () => {
    const probe = dom.document.createElement("button");
    probe.id = "opened-note";
    await ready({
      onOpenNote: () => {
        // The note's page takes the focus, as the real navigation does.
        dom.document.body.appendChild(probe);
        dom.focus(probe as unknown as HTMLElement);
      }
    });
    await open();
    await dom.act(() => byId("open").click());
    expect(layer()).toBeNull();
    expect(dom.document.activeElement).toBe(probe);
    expect(branchNotes.acid.id).toBeTruthy();
  });

  it("has its button in the corner of the outer card, out of the canvas's zoom stack, and one exit in the layer (F1, F2)", async () => {
    await ready();
    const button = toggle();
    expect(button.getAttribute("aria-label")).toBe(en("viz.fullWindow.enter"));
    expect(button.parentElement!.className).toContain("right-2");
    expect(button.parentElement!.className).toContain("top-2");
    expect(byId("canvas").contains(button)).toBe(false);
    // The card that carries the kicker and the headline gives its header room for the button.
    const card = button.closest(".relative") as HTMLElement;
    expect(card.className).toContain("[&_header]:pr-10");
    expect(card.querySelector("header")).not.toBeNull();
    await open();
    // In the layer: the layer's labelled exit only, no second toggle, and no room kept for one.
    expect(dom.document.querySelector("[data-full-window-toggle]")).toBeNull();
    expect(closeButton().querySelector("kbd")?.textContent).toBe("Esc");
    expect(
      (layer()!.querySelector("header")!.closest(".relative") as HTMLElement).className
    ).not.toContain("[&_header]:pr-10");
  });

  it("fits the camera again when the layer opens and when it closes (F3)", async () => {
    await ready();
    expect(byId("canvas").getAttribute("data-refit")).toBe("false");
    await open();
    expect(byId("canvas").getAttribute("data-refit")).toBe("true");
    await dom.act(() => closeButton().click());
    expect(byId("canvas").getAttribute("data-refit")).toBe("false");
  });

  /** The lens's frame is `width` px wide (the layer's, once it is open): the DOM here has no layout. */
  const frameWidth = (width: number) => {
    for (const proto of [dom.window.HTMLElement.prototype, dom.window.Element.prototype])
      Object.defineProperty(proto, "getBoundingClientRect", {
        value: () => ({
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: width,
          bottom: 600,
          width,
          height: 600
        }),
        configurable: true,
        writable: true
      });
  };
  const disclosure = () =>
    [...layer()!.querySelectorAll("aside button[aria-expanded]")].find((each) =>
      (each.textContent ?? "").includes(en("mapRelations.readout.label"))
    );

  it("keeps the readout open beside the card in a layer as wide as the lens's two columns (F3)", async () => {
    frameWidth(1100);
    await ready();
    await open();
    expect(disclosure()).toBeUndefined();
    expect(layer()!.querySelector("aside")).not.toBeNull();
  });

  it("puts the readout under a closed disclosure only in a layer narrower than that (F3)", async () => {
    frameWidth(700);
    await ready();
    // At rest the lens is laid out by the page, whatever its width: no disclosure there.
    expect(dom.document.querySelector("aside button[aria-expanded]")).toBeNull();
    await open();
    expect(disclosure()).toBeDefined();
    expect(disclosure()!.getAttribute("aria-expanded")).toBe("false");
  });
});
