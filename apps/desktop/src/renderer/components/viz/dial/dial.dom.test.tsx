// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, type TestDom } from "../../../workspace/test-dom";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { ObjectNeighborhood, RelationDetailResult } from "@app/domain";

import { dialNeighbourhood, dialRelationDetail, dialSet } from "./__fixtures__/dial-fixtures";
import { DialView } from "./Dial";
import { SmallDial, SmallDialCounts } from "./SmallDial";
import { buildDialModel } from "./dial-model";
import { useKnownNote } from "./dial-reads";

// The dial in a real DOM (round 2, item 9): the reads, the keyboard, the selection and the live
// region run their effects here.

const pt = createTranslator("pt-BR");
let dom: TestDom;
const relationDetail = vi.fn();
const opened: string[] = [];

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  relationDetail.mockReset();
  // The cursor focuses a mark with element.focus(): the test page's focus follows it.
  dom = undefined as unknown as TestDom;
  opened.length = 0;
  dom = createTestDom();
  const page = dom;
  (dom.window.Element.prototype as unknown as { focus: () => void }).focus = function (
    this: HTMLElement
  ) {
    page.focus(this);
  };
  (dom.window as unknown as { app: unknown }).app = {
    objects: { relationDetail },
    onAppEvent: () => () => undefined
  };
});

afterEach(async () => {
  await dom.dispose();
});

const view = (answer: ObjectNeighborhood) => (
  <StrictMode>
    <DialView
      t={pt}
      load={{ status: "ready", answer }}
      onRetry={() => undefined}
      onOpenNote={(id) => void opened.push(id)}
      onCentre={() => undefined}
      view="chart"
      onViewChange={() => undefined}
    />
  </StrictMode>
);

const items = () => [...dom.document.querySelectorAll("svg [data-dial-item]")] as Element[];
const selected = () =>
  dom.document.querySelector("svg [data-dial-selected]")?.getAttribute("data-dial-item") ?? null;
const readoutTitle = () =>
  dom.document.querySelector("[data-dial-inspector] [data-viz-readout] h2")?.textContent ?? null;
const live = () => dom.document.querySelector("[data-viz-announcer]")?.textContent ?? "";
const without = (answer: ObjectNeighborhood, id: string): ObjectNeighborhood => ({
  ...answer,
  nodes: answer.nodes.filter((node) => node.id !== id),
  edges: answer.edges.filter((edge) => edge.lo !== id && edge.hi !== id),
  neighbourTotal: answer.neighbourTotal - 1
});
/** Each drawn mark's centre: a dot's or a disc's cx/cy, a square's x/y. */
const markPositions = () =>
  [...dom.document.querySelectorAll("svg [data-dial-item] [data-viz-mark]")].map((mark) => {
    const shape = mark.hasAttribute("cx") ? mark : (mark.querySelector("circle, rect") ?? mark);
    return ["cx", "cy", "x", "y"].map((name) => shape.getAttribute(name) ?? "").join(",");
  });
const ordered = () => {
  // The keyboard's order is the sweep's: the tab stop first, then the arrows.
  const stop = dom.document.querySelector('svg [data-dial-item][tabindex="0"]')!;
  return stop;
};

describe("the readout's details", () => {
  it("shows the percentage and who decided, under StrictMode's double effects", async () => {
    const input = dialSet("neighbours-11");
    relationDetail.mockImplementation((request) =>
      Promise.resolve(dialRelationDetail(input, request))
    );
    await dom.render(view(dialNeighbourhood(input)));
    await settle();
    const line = dom.document.querySelector("[data-dial-readout-line]")?.textContent ?? "";
    expect(line).toMatch(/\(\d+%\)/u);
    expect(dom.document.querySelector("[data-dial-verdict]")?.textContent).toBeTruthy();
  });

  it("reads the details again when the neighbourhood answer changes (no stale decider)", async () => {
    const input = dialSet("neighbours-11");
    let kept: string | null = null;
    relationDetail.mockImplementation((request) => {
      const result: RelationDetailResult = dialRelationDetail(input, request);
      return Promise.resolve({
        ...result,
        relations: result.relations.map((each) => ({
          ...each,
          ownerVerdictAt: kept,
          decider: { kind: "model" as const, key: "m" }
        }))
      });
    });
    const first = dialNeighbourhood(input);
    await dom.render(view(first));
    await settle();
    expect(dom.document.querySelector("[data-dial-verdict]")?.textContent).toBe(
      "decidida pelo Jardineiro"
    );
    kept = "2026-11-03T10:00:00.000Z";
    await dom.render(view({ ...first, edges: [...first.edges] }));
    await settle();
    expect(dom.document.querySelector("[data-dial-verdict]")?.textContent).toBe(
      "mantida por você em 3 de nov."
    );
  });
});

describe("selection and the keyboard", () => {
  beforeEach(() => {
    relationDetail.mockResolvedValue({ relations: [], missing: [] });
  });

  it("opens with the first neighbour selected at 11 and nothing at 24", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
    await settle();
    expect(selected()).toBe(ordered().getAttribute("data-dial-item"));
    expect(readoutTitle()).toBeTruthy();
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-24"))));
    await settle();
    expect(selected()).toBeNull();
    expect(dom.document.querySelector("[data-dial-nothing-selected]")).toBeTruthy();
    expect(dom.document.querySelector("[data-dial-reading]")).toBeTruthy();
    expect(dom.document.querySelector("[data-dial-list]")).toBeTruthy();
  });

  it('names in its key only the marks it draws: no "decidida" on a dial of suggestions (T233 V2 round 2)', async () => {
    const answer = dialNeighbourhood(dialSet("neighbours-11"));
    const key = () => dom.document.querySelector("[data-viz-how-to-read]")?.textContent ?? "";
    await dom.render(view(answer));
    await settle();
    expect(key()).toContain(pt("map.grafo.center.key.decided"));
    expect(key()).toContain(pt("map.grafo.center.key.suggested"));
    const suggestions = {
      ...answer,
      edges: answer.edges.map((edge) => ({ ...edge, state: "suggested" as const }))
    };
    await dom.render(view(suggestions));
    await settle();
    expect(key()).not.toContain(pt("map.grafo.center.key.decided"));
    expect(key()).toContain(pt("map.grafo.center.key.suggested"));
  });

  it("moves the selection with the arrows, says it once, and Enter opens it", async () => {
    const input = dialSet("neighbours-11");
    await dom.render(view(dialNeighbourhood(input)));
    await settle();
    const first = ordered();
    const before = selected();
    dom.key(first, "ArrowRight");
    await settle();
    const after = selected();
    expect(after).not.toBe(before);
    const title = input.neighbours.find((each) => after?.endsWith(each.id.slice(-12)))?.title;
    expect(readoutTitle()).toBe(title);
    expect(live()).toContain(title!);
    expect(live()).toMatch(/2 de 11/u);
    const now = dom.document.querySelector(`svg [data-dial-item="${after}"]`)!;
    dom.key(now, "Enter");
    expect(opened).toEqual([after]);
  });

  it("jumps a sector with Page Down", async () => {
    const model = buildDialModel(dialNeighbourhood(dialSet("neighbours-11")));
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
    await settle();
    const stop = ordered();
    const kindOf = (id: string | null) => model.neighbours.find((each) => each.id === id)?.kind;
    const start = stop.getAttribute("data-dial-item");
    dom.key(stop, "PageDown");
    await settle();
    expect(kindOf(selected())).not.toBe(kindOf(start));
  });

  it("keeps a selection at 11 when Esc is pressed, and goes back to Leitura at 24", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
    await settle();
    const before = selected();
    dom.key(ordered(), "Escape");
    await settle();
    expect(selected()).toBe(before);

    await dom.render(view(dialNeighbourhood(dialSet("neighbours-24"))));
    await settle();
    dom.key(ordered(), "ArrowRight");
    await settle();
    expect(selected()).not.toBeNull();
    expect(dom.document.querySelector("[data-dial-nothing-selected]")).toBeNull();
    const now = dom.document.querySelector(`svg [data-dial-item="${selected()}"]`)!;
    dom.key(now, "Escape");
    await settle();
    expect(selected()).toBeNull();
    expect(dom.document.querySelector("[data-dial-nothing-selected]")).toBeTruthy();
  });

  it("selects on click; hover never rewrites the readout", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
    await settle();
    const title = readoutTitle();
    const other = items().find((each) => !each.hasAttribute("data-dial-selected"))!;
    await dom.act(() => {
      other.dispatchEvent(new dom.window.Event("pointerover", { bubbles: true }));
    });
    expect(readoutTitle()).toBe(title);
    await dom.act(() => {
      other.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
    });
    expect(selected()).toBe(other.getAttribute("data-dial-item"));
    expect(readoutTitle()).not.toBe(title);
  });

  it("falls back to the opening selection when a revision removes the selected neighbour, and keeps the focus in the dial", async () => {
    const input = dialSet("neighbours-11");
    const answer = dialNeighbourhood(input);
    await dom.render(view(answer));
    await settle();
    const opening = selected();
    dom.key(ordered(), "ArrowRight");
    await settle();
    const gone = selected()!;
    expect(gone).not.toBe(opening);
    // The arrow moved the focus to the selected mark.
    expect(dom.document.activeElement?.getAttribute("data-dial-item")).toBe(gone);
    await dom.render(view(without(answer, gone)));
    await settle();
    expect(items().some((each) => each.getAttribute("data-dial-item") === gone)).toBe(false);
    expect(selected()).toBe(opening);
    // The focused mark is gone: the focus goes to the cursor's stop, never to the body.
    const active = dom.document.activeElement!;
    expect(active).not.toBe(dom.document.body);
    expect(active.getAttribute("data-dial-item")).toBe(ordered().getAttribute("data-dial-item"));
  });

  it("never takes the focus back once the person left the dial (a click on the page's text)", async () => {
    const answer = dialNeighbourhood(dialSet("neighbours-11"));
    await dom.render(view(answer));
    await settle();
    dom.key(ordered(), "ArrowRight");
    await settle();
    const mark = dom.document.activeElement!;
    expect(mark.getAttribute("data-dial-item")).toBeTruthy();
    // A click on plain text: the mark blurs to nothing, the body has the focus.
    await dom.act(() => {
      const event = new dom.window.Event("focusout", { bubbles: true });
      Object.assign(event, { relatedTarget: null });
      mark.dispatchEvent(event);
    });
    dom.focus(dom.document.body);
    // A pushed revision that removes another neighbour changes the order.
    const other = items()
      .map((each) => each.getAttribute("data-dial-item")!)
      .find((id) => id !== mark.getAttribute("data-dial-item"))!;
    await dom.render(view(without(answer, other)));
    await settle();
    expect(dom.document.activeElement).toBe(dom.document.body);
  });

  it("selects the first mark with the first arrow at 13-40, not the one after it", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-24"))));
    await settle();
    expect(selected()).toBeNull();
    const first = ordered().getAttribute("data-dial-item");
    dom.key(ordered(), "ArrowRight");
    await settle();
    expect(selected()).toBe(first);
  });

  it("keeps the marks where they are with and without a selection drawn", async () => {
    await dom.render(view(dialNeighbourhood(dialSet("neighbours-24"))));
    await settle();
    expect(selected()).toBeNull();
    const before = markPositions();
    expect(before.length).toBe(24);
    expect(before.every((each) => /\d/u.test(each))).toBe(true);
    dom.key(ordered(), "ArrowRight");
    dom.key(dom.document.activeElement!, "ArrowRight");
    await settle();
    expect(selected()).not.toBeNull();
    expect(markPositions()).toEqual(before);
  });

  it("draws the compact figure in a narrow host, the inspector under it, the text at 12 px", async () => {
    const real = dom.window.Element.prototype.getBoundingClientRect;
    dom.window.Element.prototype.getBoundingClientRect = function () {
      return {
        width: 860,
        height: 600,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 860,
        bottom: 600
      } as DOMRect;
    };
    try {
      await dom.render(view(dialNeighbourhood(dialSet("neighbours-11"))));
      await settle();
      const svg = dom.document.querySelector("svg[data-dial-size]")!;
      expect(svg.getAttribute("data-dial-size")).toBe("compact");
      // Drawn at its own size: never wider than the host it sits in.
      expect(Number(svg.getAttribute("width"))).toBeLessThanOrEqual(860);
      expect(dom.document.querySelector("[data-dial-beside]")).toBeNull();
      expect(dom.document.querySelector("[data-layout-defects]")).toBeNull();
    } finally {
      dom.window.Element.prototype.getBoundingClientRect = real;
    }
  });

  it("keeps the stacked selection line two lines high before and after a selection (round 5)", async () => {
    const real = dom.window.Element.prototype.getBoundingClientRect;
    dom.window.Element.prototype.getBoundingClientRect = function () {
      return {
        width: 860,
        height: 600,
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 860,
        bottom: 600
      } as DOMRect;
    };
    try {
      await dom.render(view(dialNeighbourhood(dialSet("neighbours-40"))));
      await settle();
      const strip = () => dom.document.querySelector("[data-dial-selected-strip]")!;
      expect(strip().textContent).toContain("Nada selecionado");
      expect(strip().className).toContain("min-h-10");
      await dom.act(() => {
        items()[0]!.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
      });
      await settle();
      expect(strip().textContent).toContain("Selecionada:");
      expect(strip().className).toContain("min-h-10");
      expect(strip().querySelector("p")!.className).toContain("line-clamp-2");
      expect(strip().querySelector("p")!.getAttribute("title")).toContain("Selecionada:");
    } finally {
      dom.window.Element.prototype.getBoundingClientRect = real;
    }
  });
});

describe("the note's heading when its neighbourhood fails (useKnownNote)", () => {
  function Probe({ noteId, wanted }: { noteId: string; wanted: boolean }) {
    const known = useKnownNote(noteId, wanted);
    return <p data-known="">{known ? `${known.title} | ${known.topicTitle ?? ""}` : "none"}</p>;
  }
  const located = (id: string) => ({
    object: { kind: "note", id, title: "A nota" },
    primaryPath: [
      { kind: "topic", id: "00000000-0000-4000-8000-000000000071", title: "Área" },
      { kind: "topic", id: "00000000-0000-4000-8000-000000000072", title: "Tópico" },
      { kind: "note", id, title: "A nota" }
    ],
    alsoIn: [],
    citedBy: [],
    counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 0, children: 0 }
  });
  const note = "00000000-0000-4000-8000-000000000070";

  it("reads the note once when wanted, never when not, and survives an unmount", async () => {
    const locate = vi.fn(async ({ address }: { address: string }) =>
      located(address.split("/").at(-1)!)
    );
    (dom.window as unknown as { app: { objects: Record<string, unknown> } }).app.objects.locate =
      locate;
    await dom.render(<Probe noteId={note} wanted={false} />);
    await settle();
    expect(locate).not.toHaveBeenCalled();
    await dom.render(<Probe noteId={note} wanted />);
    await settle();
    expect(locate).toHaveBeenCalledTimes(1);
    expect(locate).toHaveBeenCalledWith({ address: `memora://note/${note}` });
    expect(dom.document.querySelector("[data-known]")!.textContent).toBe("A nota | Tópico");
    // A re-render with the same input (a retry that fails again) reads nothing more.
    await dom.render(<Probe noteId={note} wanted />);
    await settle();
    expect(locate).toHaveBeenCalledTimes(1);
    await dom.render(<p />);
    await settle();
  });

  it("stays silent when the note itself cannot be read", async () => {
    const locate = vi.fn(async () => {
      throw new Error("gone");
    });
    (dom.window as unknown as { app: { objects: Record<string, unknown> } }).app.objects.locate =
      locate;
    await dom.render(<Probe noteId={note} wanted />);
    await settle();
    expect(locate).toHaveBeenCalledTimes(1);
    expect(dom.document.querySelector("[data-known]")!.textContent).toBe("none");
  });
});

describe("the small dial", () => {
  it("says how many of the related notes are drawn, the truncated total included", async () => {
    const model = buildDialModel(dialNeighbourhood(dialSet("neighbours-40")));
    await dom.render(
      <>
        <SmallDialCounts t={pt} model={model} />
        <SmallDial t={pt} model={model} onOpenNote={() => undefined} />
      </>
    );
    expect(dom.document.body.textContent).toMatch(/57\s+conexões/u);
    // The cut is said at the figure, not in the heading (T233 round 3): "12 de 57 no desenho" under
    // the dial and a "+45" tag on the ring where the clockwise run ends.
    expect(dom.document.querySelector("[data-small-dial-cut]")?.textContent).toBe(
      "12 de 57 no desenho"
    );
    expect(dom.document.querySelector("[data-small-dial-more]")?.textContent).toBe("+45");
    expect(dom.document.body.textContent).not.toContain("e mais");
    const row = dom.document.querySelector("[data-small-dial] ol button")!;
    expect(row.getAttribute("title")).toContain("confiança");
    expect(row.querySelector(".sr-only")?.textContent).toContain("confiança");
  });

  it("leads from the cut to the list twin when the host has one, and draws no cut at 12 or fewer", async () => {
    const onShowList = vi.fn();
    const model = buildDialModel(dialNeighbourhood(dialSet("neighbours-24")));
    await dom.render(
      <SmallDial t={pt} model={model} onOpenNote={() => undefined} onShowList={onShowList} />
    );
    const cut = dom.document.querySelector("[data-small-dial-cut]")!;
    expect(cut.textContent).toBe("12 de 24 no desenho · ver todas");
    expect(dom.document.querySelector("[data-small-dial-more]")?.textContent).toBe("+12");
    cut.querySelector("button")!.click();
    expect(onShowList).toHaveBeenCalledTimes(1);
    await dom.render(
      <SmallDial
        t={pt}
        model={buildDialModel(dialNeighbourhood(dialSet("neighbours-11")))}
        onOpenNote={() => undefined}
      />
    );
    expect(dom.document.querySelector("[data-small-dial-cut]")).toBeNull();
    expect(dom.document.querySelector("[data-small-dial-more]")).toBeNull();
  });
});
