import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator, type Translator } from "@app/i18n";
import type { ObjectLocateResult } from "@app/domain";

import {
  PanelFrame,
  panelStates,
  pressFocusesPanel,
  ringsOnFocus,
  type PanelFrameProps
} from "./PanelFrame";
import {
  foldMiddle,
  isUnsorted,
  PathRibbon,
  PathRibbonView,
  clauseWrapped,
  ribbonSegments,
  settleClause,
  type Located
} from "./PathRibbon";
import { defaultWorkspace } from "./state";
import { focusedPanel } from "./use-workspace";

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
const noop = () => undefined;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const noteAddress = `memora://note/${uuid(1)}`;

function frame(props: Partial<PanelFrameProps> = {}, t: Translator = en) {
  return renderToString(
    <PanelFrame
      t={t}
      surface="note"
      address={noteAddress}
      kind="note"
      kindLabel="Note"
      title="Lactic acid lowers the pH"
      mode="full"
      top
      state="success"
      canBack={false}
      canForward={false}
      onBack={noop}
      onForward={noop}
      onClose={noop}
      onOpen={noop}
      onToggleFocusMode={noop}
      {...props}
    >
      <h1>Lactic acid lowers the pH</h1>
    </PanelFrame>
  );
}

describe("the panel frame", () => {
  it.each(panelStates)("writes the panel's own %s state on its frame", (state) => {
    const html = frame({ state });
    expect(html).toContain('data-surface="note"');
    expect(html).toContain(`data-state="${state}"`);
  });

  it("shows the path ribbon above an object page, and none on a view panel", () => {
    expect(frame()).toContain("data-path-ribbon");
    expect(frame()).toContain('aria-label="Place in the tree"');
    expect(
      frame({
        address: "memora://search?q=salt",
        kind: null,
        kindLabel: "Search",
        surface: "search"
      })
    ).not.toContain("data-path-ribbon");
  });

  it("says a failed object once, and shows no place for one that is gone", () => {
    expect(frame({ state: "error" })).not.toContain("data-path-ribbon");
    expect(frame({ state: "loading" })).toContain("data-path-ribbon");
    expect(frame({ state: "empty" })).not.toContain("data-path-ribbon");
  });

  it("gives the top panel Foco and close, and the arrows only where history exists", () => {
    const top = frame({}, pt);
    expect(top).toContain("Foco");
    expect(top).toContain('aria-label="Fechar painel"');
    expect(top).not.toContain("Voltar neste painel");
    const history = frame({ canBack: true, canForward: true }, pt);
    expect(history).toContain('aria-label="Voltar neste painel"');
    expect(history).toContain('aria-label="Avançar neste painel"');
    expect(frame({ focusMode: true }, pt)).toContain("Modo foco · Esc sai");
  });

  it("rings the frame only when focus moved to it from another panel, never when it opened", () => {
    const at = (top: boolean, address = noteAddress) => ({ top, address });
    // Opened (mounted), or its address changed: the raised sheet marks it, no ring.
    expect(ringsOnFocus(null, at(true))).toBe(false);
    expect(ringsOnFocus(at(true, `memora://note/${uuid(2)}`), at(true))).toBe(false);
    // The same panel, at the same address, made the top by a move (Ctrl-Tab): ringed.
    expect(ringsOnFocus(at(false), at(true))).toBe(true);
    // The ring is an accent outline on keyboard focus of a marked frame only, never a focus
    // shadow (that would replace the sheet's), and never on the unmarked frame.
    const html = frame();
    expect(html).toContain("data-[focus-ring]:focus-visible:outline-accent");
    expect(html).not.toContain("focus-visible:shadow");
    expect(html).not.toContain("data-focus-ring");
  });

  it("draws the ring as a solid outline over the frame's outline-none (Tailwind's own CSS)", async () => {
    // The class string is not the proof: compile the frame's classes and read the rule a marked,
    // keyboard-focused frame gets. `outline-none` sets the style to none and `outline-2` keeps the
    // style it finds, so the ring must set a solid style itself.
    const { compile } = await import("tailwindcss");
    const classes = /<section[^>]*class="([^"]*)"/u.exec(frame())?.[1]?.split(/\s+/u) ?? [];
    expect(classes).toContain("outline-none");
    const compiler = await compile("@theme { --color-accent: #000; } @tailwind utilities;");
    const css = compiler.build(classes);
    const ringed = [...css.matchAll(/&\[data-focus-ring\]\s*\{\s*&:focus-visible\s*\{([^}]*)\}/gu)]
      .map((match) => match[1] ?? "")
      .join(";");
    expect(ringed).toContain("outline-width: 2px");
    expect(ringed).toMatch(/(^|[;\s])outline-style:\s*solid/u);
  });

  it("shows only the kind and close on the previous panel, at its compact size", () => {
    const html = frame({ mode: "compact", top: false, canBack: true }, pt);
    expect(html).toContain('data-panel-mode="compact"');
    expect(html).not.toContain("Foco");
    expect(html).not.toContain("Voltar neste painel");
    expect(html).toContain('aria-label="Fechar painel"');
  });

  it("returns to the previous panel on a press of its surface, never of its controls", () => {
    const frameNode = { closest: () => null };
    const row = { role: "row button" };
    // A press on a list row or on × reaches the control itself: the panel does not jump first.
    expect(pressFocusesPanel({ closest: () => row }, frameNode)).toBe(false);
    // A press on the panel's text or padding makes it the top.
    expect(pressFocusesPanel({ closest: () => null }, frameNode)).toBe(true);
    expect(pressFocusesPanel({ closest: () => frameNode }, frameNode)).toBe(true);
    expect(pressFocusesPanel(null, frameNode)).toBe(true);
  });

  it("offers the pin only where a pin action exists", () => {
    expect(frame({}, pt)).not.toContain("Fixar no navegador");
    expect(frame({ onPin: noop }, pt)).toContain('aria-label="Fixar no navegador"');
  });
});

describe("the path ribbon", () => {
  const ref = (
    kind: "topic" | "source" | "note" | "entity" | "question",
    n: number,
    title: string
  ) => ({
    kind,
    id: uuid(n),
    title
  });
  const located = (path: ObjectLocateResult["primaryPath"], object = path.at(-1)!) =>
    ({
      object,
      primaryPath: path,
      alsoIn: [],
      citedBy: [],
      counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 0, children: 0 }
    }) as ObjectLocateResult;

  it("lists the topics from the root down, without the untitled root, the sources or the note", () => {
    const segments = ribbonSegments(
      located([
        ref("topic", 1, ""),
        ref("topic", 2, "Life sciences"),
        ref("topic", 3, "Fermentation"),
        ref("source", 4, "Food microbiology"),
        ref("note", 5, "Lactic acid")
      ])
    );
    expect(segments.map((segment) => segment.title)).toEqual(["Life sciences", "Fermentation"]);
    expect(segments[0]?.address).toBe(`memora://topic/${uuid(2)}`);
  });

  it("lists a topic's ancestors, not the topic itself", () => {
    const segments = ribbonSegments(
      located([
        ref("topic", 1, ""),
        ref("topic", 2, "Life sciences"),
        ref("topic", 3, "Fermentation")
      ])
    );
    expect(segments.map((segment) => segment.title)).toEqual(["Life sciences"]);
  });

  it("keeps the root and the leaf when the middle folds", () => {
    const crumbs = ["a", "b", "c", "d", "e"];
    expect(foldMiddle(crumbs, 0)).toEqual(crumbs);
    expect(foldMiddle(crumbs, 2)).toEqual(["a", { folded: 2 }, "d", "e"]);
    expect(foldMiddle(crumbs, 99)).toEqual(["a", { folded: 3 }, "e"]);
    expect(foldMiddle(["a", "b"], 5)).toEqual(["a", "b"]);
  });

  const ribbon = (
    address: string,
    read: Located,
    props: { place?: "tentativeSource" | "mostCited" } = {}
  ) =>
    renderToString(
      <PathRibbonView
        t={pt}
        address={address}
        onOpen={noop}
        located={read}
        onRetry={noop}
        {...props}
      />
    );

  it("draws a top-level topic as placed, never as unsorted", () => {
    const topic = ref("topic", 2, "Life sciences");
    const read = located([ref("topic", 1, ""), topic]);
    expect(ribbonSegments(read)).toEqual([]);
    expect(isUnsorted(read)).toBe(false);
    const html = ribbon(`memora://topic/${topic.id}`, { status: "ready", located: read });
    expect(html).toContain('data-ribbon-state="placed"');
    expect(html).toContain("No primeiro nível da árvore");
    expect(html).not.toContain("Sem lugar");
  });

  it("draws an object with no topic in its path as unsorted", () => {
    const loose = located([ref("source", 4, "Food microbiology"), ref("note", 5, "Lactic acid")]);
    expect(isUnsorted(loose)).toBe(true);
    expect(isUnsorted(null)).toBe(true);
    const html = ribbon(noteAddress, { status: "ready", located: loose });
    expect(html).toContain('data-ribbon-state="unsorted"');
    expect(html).toContain("Sem lugar");
  });

  it("draws a note held only by the tree's untitled root as unsorted, as the navigator lists it", () => {
    const atRoot = located([
      ref("topic", 1, ""),
      ref("source", 4, "Food microbiology"),
      ref("note", 5, "Lactic acid")
    ]);
    expect(ribbonSegments(atRoot)).toEqual([]);
    expect(isUnsorted(atRoot)).toBe(true);
    const html = ribbon(noteAddress, { status: "ready", located: atRoot });
    expect(html).toContain('data-ribbon-state="unsorted"');
    expect(html).toContain("Sem lugar");
    // One named topic under the root is a place.
    const placedOnce = located([
      ref("topic", 1, ""),
      ref("topic", 2, "Life sciences"),
      ref("note", 5, "Lactic acid")
    ]);
    expect(isUnsorted(placedOnce)).toBe(false);
  });

  it("draws the place a panel reports as tentative with a dashed path", () => {
    const read = located([
      ref("topic", 1, ""),
      ref("topic", 2, "Life sciences"),
      ref("note", 5, "Lactic acid")
    ]);
    const html = ribbon(
      noteAddress,
      { status: "ready", located: read },
      { place: "tentativeSource" }
    );
    expect(html).toContain('data-ribbon-state="tentative"');
    expect(html).toContain("Lugar provável:");
  });

  it("says a source's place is being chosen while its topics have no name or it has none yet", () => {
    // Gate U2, the interactions' first reading: "Lugar provável: Tópico sem nome" (j1/05) and
    // "Sem lugar" for a source still being read (j1/04).
    const paper = `memora://source/${uuid(4)}`;
    const unnamed = located([
      ref("topic", 1, ""),
      ref("topic", 2, ""),
      ref("source", 4, "Food microbiology")
    ]);
    const html = ribbon(paper, { status: "ready", located: unnamed }, { place: "tentativeSource" });
    expect(html).toContain('data-ribbon-state="tentative"');
    expect(html).toContain("Lugar em definição");
    expect(html).not.toContain("Lugar provável:");
    expect(html).not.toContain("Tópico sem nome");
    const none = located([ref("source", 4, "Food microbiology")]);
    const reading = ribbon(paper, { status: "ready", located: none }, { place: "tentativeSource" });
    expect(reading).toContain('data-ribbon-state="unsorted"');
    expect(reading).toContain("Lugar em definição");
    expect(reading).not.toContain("Sem lugar");
    // A named topic with an unnamed one under it: the path, the unnamed crumb in the same words.
    const mixed = located([
      ref("topic", 1, ""),
      ref("topic", 2, "Life sciences"),
      ref("topic", 3, ""),
      ref("note", 5, "Lactic acid")
    ]);
    const placed = ribbon(noteAddress, { status: "ready", located: mixed });
    expect(placed).toContain("Life sciences");
    expect(placed).toContain("Lugar em definição");
    expect(placed).not.toContain("Tópico sem nome");
  });

  it("says an entity's place is where it is most cited, before the path", () => {
    const read = located([
      ref("topic", 1, ""),
      ref("topic", 2, "Life sciences"),
      ref("entity", 5, "Lactobacillus")
    ]);
    const html = ribbon(
      `memora://entity/${read.primaryPath[2]?.id}`,
      { status: "ready", located: read },
      { place: "mostCited" }
    );
    expect(html).toContain("Mais citada em");
    expect(html).not.toContain("Lugar provável:");
    expect(html).toContain('data-ribbon-state="placed"');
    expect(ribbon(noteAddress, { status: "ready", located: read })).not.toContain("Mais citada em");
  });

  it("says an entity cited under no topic is not cited yet, with no place to choose", () => {
    const loose = located([ref("entity", 5, "Lactobacillus")]);
    const html = renderToString(
      <PathRibbonView
        t={pt}
        address={`memora://entity/${uuid(5)}`}
        place="mostCited"
        onOpen={noop}
        onChoosePlace={noop}
        located={{ status: "ready", located: loose }}
        onRetry={noop}
      />
    );
    expect(html).toContain("Ainda não citada em nenhum tópico");
    expect(html).not.toContain("Sem lugar");
    expect(html).not.toContain("Escolher lugar");
  });

  it("says a question that is being answered has no place yet, and offers none to choose", () => {
    const loose = located([ref("question", 5, "Why do fermented foods keep?")]);
    const html = renderToString(
      <PathRibbonView
        t={pt}
        address={`memora://question/${uuid(5)}`}
        place="tentativeQuestion"
        onOpen={noop}
        onChoosePlace={noop}
        located={{ status: "ready", located: loose }}
        onRetry={noop}
      />
    );
    expect(html).toContain("Lugar: sai das citações quando a resposta terminar");
    expect(html).not.toContain("Sem lugar");
    expect(html).not.toContain("Escolher lugar");
  });

  it("leaves the other places of an entity to the top panel's ribbon", () => {
    const read = {
      ...located([
        ref("topic", 1, ""),
        ref("topic", 2, "Life sciences"),
        ref("entity", 5, "Lactobacillus")
      ]),
      alsoIn: [ref("topic", 6, "Immunology")],
      counts: { alsoIn: 2, citedBy: 0, notes: 0, passages: 0, children: 0 }
    } as ObjectLocateResult;
    const draw = (compact: boolean) =>
      renderToString(
        <PathRibbonView
          t={pt}
          address={`memora://entity/${uuid(5)}`}
          place="mostCited"
          compact={compact}
          onOpen={noop}
          located={{ status: "ready", located: read }}
          onRetry={noop}
        />
      );
    expect(draw(false)).toContain("também em");
    expect(draw(true)).not.toContain("também em");
  });

  it("lays the crumbs beside the glyph, wrapping under the first crumb, never under the glyph", () => {
    // Three crumbs that fit two lines of a 208 px compact panel. Gate U2, sixth reading: in a line
    // that wraps, a crumb too long for the glyph's line left the glyph alone above it. The glyph
    // now keeps a column of its own (the line does not wrap) and the path wraps in the column
    // beside it, a hanging indent; the path's box takes the rest of the line, so it never drops.
    const read = located([
      ref("topic", 1, ""),
      ref("topic", 2, "Life sciences"),
      ref("topic", 3, "Microbiology"),
      ref("topic", 4, "Fermentation"),
      ref("note", 5, "Lactic acid")
    ]);
    const html = renderToString(
      <PathRibbonView
        t={pt}
        address={noteAddress}
        compact
        onOpen={noop}
        located={{ status: "ready", located: read }}
        onRetry={noop}
      />
    );
    const line = html.match(/<nav[^>]*><span class="([^"]*)">(.*)<\/span><\/nav>/u);
    expect(line?.[1]).not.toContain("flex-wrap");
    expect(line?.[2]).toMatch(/^<svg[^>]*class="[^"]*flex-none/u);
    const path = (line?.[2] ?? "").match(
      /<span data-ribbon-path="" class="([^"]*)">(.*)<\/span>$/u
    );
    expect(path?.[1]).toContain("flex-1");
    expect(path?.[1]).toContain("flex-wrap");
    // The path's children are each crumb with the separator that follows it; the last crumb
    // stands alone.
    const children = path?.[2] ?? "";
    expect(children.startsWith('<span class="max-w-full')).toBe(true);
    expect(children.match(/data-segment=/gu)).toHaveLength(3);
    // A separator is never the first thing of the line: it comes after the crumb it belongs to.
    // It is bound to the crumb's last word, so it follows that word when a long crumb wraps.
    expect(children.match(/<span[^>]*aria-hidden="true"[^>]*>\u00a0›<\/span>/gu)).toHaveLength(2);
    expect(children).toMatch(/<\/a><span[^>]*aria-hidden="true"[^>]*>\u00a0›<\/span><\/span>/u);
    expect(html).not.toContain("Mostrar o caminho inteiro");
  });

  it("makes every crumb and the secondary place an object link a peek can read", () => {
    const read = {
      ...located([
        ref("topic", 1, ""),
        ref("topic", 2, "Life sciences"),
        ref("topic", 3, "Microbiology"),
        ref("note", 5, "Lactic acid")
      ]),
      alsoIn: [{ kind: "topic" as const, id: uuid(9), title: "Fermented foods" }],
      counts: { alsoIn: 1, citedBy: 0, notes: 0, passages: 0, children: 0 }
    };
    const html = ribbon(noteAddress, { status: "ready", located: read });
    for (const id of [2, 3]) expect(html).toContain(`data-quick-look="memora://topic/${uuid(id)}"`);
    expect(html).toContain(`data-also-in="memora://topic/${uuid(9)}"`);
    expect(html).toContain(`data-quick-look="memora://topic/${uuid(9)}"`);
    expect(html).not.toContain("<button");
  });

  it("sets the leaf, where the object sits, in the charts' accent type and no other crumb", () => {
    const read = located([
      ref("topic", 1, ""),
      ref("topic", 2, "Life sciences"),
      ref("topic", 3, "Microbiology"),
      ref("note", 5, "Lactic acid")
    ]);
    const html = ribbon(noteAddress, { status: "ready", located: read });
    const anchors = html
      .split("<a ")
      .slice(1)
      .map((tag) => tag.slice(0, tag.indexOf(">")));
    const crumb = (id: number) =>
      anchors.find((tag) => tag.includes(`data-segment="memora://topic/${uuid(id)}"`)) ?? "";
    const leaf = crumb(3);
    expect(leaf).toContain('aria-current="location"');
    expect(leaf).toMatch(/class="[^"]*\bfont-semibold text-accent\b/u);
    // The root of the shown path is a plain link: only the hover turns it accent.
    expect(crumb(2)).not.toContain("aria-current");
    expect(crumb(2)).not.toMatch(/(^|\s)text-accent(\s|")/u);
    expect(crumb(2)).not.toContain("font-semibold");
    // A topic's own panel shows its ancestors only: none of them is "here".
    const topicHtml = ribbon(`memora://topic/${uuid(3)}`, {
      status: "ready",
      located: located([
        ref("topic", 1, ""),
        ref("topic", 2, "Life sciences"),
        ref("topic", 3, "Microbiology")
      ])
    });
    expect(topicHtml).not.toContain("aria-current");
  });

  it("keeps the separator of a trailing clause inside the clause, never on the last crumb", () => {
    const read = located([
      ref("topic", 1, ""),
      ref("topic", 2, "Life sciences"),
      ref("note", 5, "Lactic acid")
    ]);
    const html = ribbon(
      noteAddress,
      { status: "ready", located: read },
      { place: "tentativeSource" }
    );
    // The dot is the first child of the clause, hidden once the clause wraps to its own line; the
    // crumb before it carries none, so a wrap can leave no dot at the end of a line.
    expect(html).toMatch(
      /<span[^>]*data-ribbon-clause=""[^>]*><span[^>]*aria-hidden="true"[^>]*>·\u00a0<\/span>definido quando as notas terminarem<\/span>/u
    );
    expect(html).toContain("group-data-[wrapped]/clause:hidden");
    expect(html).not.toMatch(/Life sciences<\/a><span[^>]*>\s*·/u);
    expect(html.match(/·/gu)).toHaveLength(1);
  });

  it("calls a clause wrapped when it sits lower than the crumb before it, and marks it", () => {
    expect(clauseWrapped(0, 0)).toBe(false);
    expect(clauseWrapped(40, 40.4)).toBe(false);
    expect(clauseWrapped(0, 20)).toBe(true);
    const box = (before: number | null, top: number) => {
      const marks = new Set<string>(["data-wrapped"]);
      return {
        marks,
        node: {
          offsetTop: top,
          previousElementSibling: before === null ? null : { offsetTop: before },
          removeAttribute: (name: string) => marks.delete(name),
          setAttribute: (name: string) => marks.add(name)
        }
      };
    };
    // Beside the path: any old mark is taken off. On a line of its own: marked.
    const beside = box(0, 0);
    settleClause(beside.node);
    expect([...beside.marks]).toEqual([]);
    const lower = box(0, 20);
    settleClause(lower.node);
    expect([...lower.marks]).toEqual(["data-wrapped"]);
    expect(() => settleClause(null)).not.toThrow();
  });

  it("shows a busy skeleton while it reads the place", () => {
    const html = renderToString(<PathRibbon t={pt} address={noteAddress} onOpen={noop} />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Procurando lugar na árvore…");
  });
});

describe("the stack's window commands", () => {
  it("act on the focused panel of the destination on screen, never on a root or Settings", () => {
    const state = defaultWorkspace("2026-11-11");
    expect(focusedPanel(state)).toBeNull();
    state.destination = "explore";
    state.stacks.explore = {
      ...state.stacks.explore,
      panels: [{ id: "p0", history: [noteAddress], index: 0 }],
      focus: 0
    };
    expect(focusedPanel(state)).toBe(0);
    expect(focusedPanel({ ...state, destination: "settings" })).toBeNull();
  });
});
