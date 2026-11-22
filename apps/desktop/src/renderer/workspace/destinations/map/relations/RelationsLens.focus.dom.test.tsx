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
    controlsStart?: unknown;
    onShowTopic?: (topic: string) => void;
    onBackToTopics?: () => void;
    onSelect?: (item: { type: "node"; id: string } | null) => void;
    onOpenNote: (id: string) => void;
    onViewChange: (view: "topics" | "notes") => void;
  }) => (
    <div role="application" tabIndex={0} data-view={props.view} id="canvas">
      {props.controlsStart as never}
      <div data-branch-view-switch="">
        <button type="button" onClick={() => props.onViewChange("topics")}>
          Topics
        </button>
        <button type="button" onClick={() => props.onViewChange("notes")}>
          Notes
        </button>
      </div>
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
      {props.topic && props.view === "notes" ? (
        <button type="button" id="chip" onClick={props.onBackToTopics}>
          chip
        </button>
      ) : null}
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
    dom.focus(byId("chip"));
    await dom.act(() => byId("chip").click());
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
    expect(dom.document.activeElement).toBe(layer());
    // First Esc, with the focus on the container: the chosen note is undone, the layer stays.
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
});
