import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTranslator, messages, supportedLanguageCodes, type LanguageCode } from "@app/i18n";

import { topicCellKey } from "./icicle-layout";
import type { ChangeAction, ChangeDetail, ShapeSnapshot } from "./shape-controller";
import {
  sample,
  sampleChange,
  sampleChangeSet,
  sampleNodes,
  sampleShape,
  shapeId
} from "./shape-fixtures";
import { escapeStep, ShapeView, tableFooter, type ShapeViewProps } from "./ShapeView";

// 0.3 s for the file alone (33 renders); the default five seconds failed it under load, twice.
vi.setConfig({ testTimeout: 30_000 });

const noop = () => undefined;

/** Own arrivals in 7 days: Forgetting curve 8, Memory and learning 1 of its own, the root 3. */
const own = new Map([
  [shapeId(sample.forgetting), 8],
  [shapeId(sample.memory), 1],
  [shapeId(sample.root), 3]
]);
const daily = new Map(
  [...own].map(([id, count]) => [
    id,
    Array.from({ length: 90 }, (_, day) => (day === 89 ? count : 0))
  ])
);

function snapshot(overrides: Partial<ShapeSnapshot> = {}): ShapeSnapshot {
  return {
    load: { status: "ready", shape: sampleShape() },
    growth: { status: "ready", byTopic: new Map(), own, daily },
    zoom: [{ id: null, title: null, depth: 0 }],
    selectedKey: null,
    actions: {},
    details: {},
    announcement: "",
    readAt: Date.UTC(2026, 9, 15, 18, 0, 0),
    ...overrides
  };
}

function view(
  state: ShapeSnapshot,
  overrides: Partial<ShapeViewProps> = {},
  language: LanguageCode = "en"
): string {
  return renderToString(
    <ShapeView
      t={createTranslator(language)}
      snapshot={state}
      display="chart"
      onDisplay={noop}
      onRetry={noop}
      onSelect={noop}
      onZoomInto={noop}
      onZoomTo={noop}
      onOpenTopic={noop}
      onReview={noop}
      onUndo={noop}
      onToggleDetails={noop}
      onRetryDetails={noop}
      {...overrides}
    />
  );
}

const decode = (text: string) =>
  text.replaceAll("&amp;", "&").replaceAll("&#x27;", "'").replaceAll("&quot;", '"');
const partLabels = (html: string): string[] =>
  [...html.matchAll(/<g data-part="[^"]*"[^>]*role="treeitem" aria-label="([^"]*)"/g)].map(
    (match) => decode(match[1]!)
  );

describe("the Árvore", () => {
  it("draws the tree in a chart frame with its kicker, headline, key and table", () => {
    const html = view(snapshot());
    expect(html).toContain("data-arvore");
    expect(html).toMatch(/TREE · 161\sNOTES · 17\sTOPICS · \+44\sIN 7\sDAYS/u);
    expect(html).toContain("received");
    expect(html).toContain("How to read");
    expect(html).toContain("height = notes · +N = new in 7 days · colour = % new:");
    expect(html).toContain("none (no +N)");
    expect(html).toContain("The same numbers as a table");
    // The header's toggle switches to the table: the frame has no "Show as table" link (round 3).
    expect(html).not.toContain("Show as table");
    expect(html).toContain('aria-label="Display"');
    expect(html).not.toContain("[[missing");
  });

  it("names every drawn part for a reader and never draws the root", () => {
    const labels = partLabels(view(snapshot()));
    expect(labels.length).toBeGreaterThan(3);
    expect(labels.some((label) => /^Memory and learning, area, 90\snotes/u.test(label))).toBe(true);
    expect(labels.some((label) => label.startsWith("Topics,"))).toBe(false);
    expect(labels.some((label) => label.includes("needs attention"))).toBe(true);
  });

  it("fills each part with its cell step and outlines the direct notes, dashed in --text-secondary", () => {
    const html = view(snapshot());
    expect(html).toContain("fill:var(--viz-cell-0)");
    expect(html).toMatch(/fill:var\(--viz-cell-[12]\)/u);
    expect(html).toContain("stroke:var(--text-secondary)");
    expect(html).toContain("stroke-dasharray:4 3");
    expect(html).not.toContain("color-mix");
  });

  it("has one tab stop in the chart, the selected part's", () => {
    const html = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.forgetting)) }));
    const stops = [...html.matchAll(/<g data-part="([^"]*)"[^>]*tabindex="0"/g)].map(
      (match) => match[1]
    );
    expect(stops).toEqual([topicCellKey(shapeId(sample.forgetting))]);
    expect(html).toContain('data-mark="selected"');
  });

  it("reads the selected topic out: its level, notes, growth and next steps", () => {
    const html = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.forgetting)) }));
    expect(html).toContain("Forgetting curve");
    expect(html).toContain("in 7 days");
    expect(html).toMatch(/\(31\s?%\)/u);
    expect(html).toContain("Open topic");
    expect(html).toContain("Notes in the last 90 days");
  });

  it("reads the whole tree out when nothing is selected, with new notes by area", () => {
    const html = view(snapshot());
    expect(html).toContain("Whole tree");
    expect(html).toContain("New notes by area, 7 days");
  });

  it("says the zero growth in words, never +0", () => {
    const html = view(
      snapshot({
        load: {
          status: "ready",
          shape: sampleShape({
            nodes: sampleNodes().map((node) => ({ ...node, newThisWeek: 0, newNotesThisWeek: 0 }))
          })
        }
      })
    );
    expect(html).toContain("NOTHING NEW IN 7 DAYS");
    expect(html).not.toContain("+0");
  });
});

describe("round 2: level-aware actions, the footer, the key and the empty tree", () => {
  const en = createTranslator("en");
  const pt = createTranslator("pt-BR");

  it("names its buttons by level, and a leaf has no zoom button", () => {
    const area = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.memory)) }));
    expect(area).toContain("Open area");
    expect(area).toContain("Show only this area");
    const topic = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.forgetting)) }));
    expect(topic).toContain("Open topic");
    expect(topic).toContain("Show only this topic");
    const leaf = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.retrieval)) }));
    expect(leaf).toContain("Open topic");
    expect(leaf).not.toContain("Show only this");
  });

  it("counts the table's rows with their root row, in the branch's words in a branch (S7)", () => {
    expect(tableFooter(pt, 31, null)).toBe("Veja as 31 linhas em Só tabela.");
    expect(tableFooter(pt, 7, "Memória e aprendizagem")).toBe(
      "Veja as 7 linhas de Memória e aprendizagem em Só tabela."
    );
    expect(tableFooter(en, 1, "Ciência aberta")).toBe(
      "See the 1 row of Ciência aberta in Table only."
    );
  });

  it("puts the key's lead words inside its first item, so no separator follows them", () => {
    const html = view(snapshot());
    const items = html.split("data-viz-how-to-read-item").length - 1;
    expect(items).toBeGreaterThanOrEqual(3);
    expect(html).toMatch(/height = notes · \+N = new in 7 days · colour = % new:<\/span>/u);
    // Two lines at most: the encodings, then the marks drawn and the one merged sentence.
    expect(html.split("data-viz-how-to-read=").length - 1).toBeLessThanOrEqual(2);
    // One percent style, through the formatter: "15%" in English.
    expect(html).toContain("15% or more");
    expect(html).toContain("under 15%");
  });

  it("puts the whole tree's way back on the kicker line, a link, with no band row (round 3, §1)", () => {
    const origin = { topicId: shapeId(sample.forgetting), title: "Forgetting curve" };
    const html = view(snapshot(), { origin, onBack: noop });
    expect(html.match(/Back to Forgetting curve · Esc/gu)).toHaveLength(1);
    expect(html).toContain('data-band="whole"');
    expect(html).not.toContain("You are seeing the whole tree.");
  });

  it("shows the empty state for notes with no topic yet (S8)", () => {
    const root = sampleNodes()[0]!;
    const notesOnly = sampleShape({
      nodes: [{ ...root, items: 12, directItems: 12, notes: 12, directNotes: 12, children: 0 }],
      summary: { ...sampleShape().summary, items: 12, notes: 12, topics: 0 }
    });
    const html = view(snapshot({ load: { status: "ready", shape: notesOnly } }));
    expect(html).toContain("The map appears when there are topics");
    expect(html).not.toContain("data-arvore");
  });
});

describe("the zoom-out band and Esc", () => {
  const origin = { topicId: shapeId(sample.forgetting), title: "Forgetting curve" };

  it("names where the person was and marks the way there and the deepest part on it", () => {
    const html = view(snapshot(), { origin, onBack: noop });
    expect(html).toContain("Back to Forgetting curve · Esc");
    expect(html).toContain('data-mark="aqui"');
    expect(html.match(/data-here=""/gu)).toHaveLength(1);
    expect(html).toContain('data-mark="path"');
    expect(html).toContain("where you were, and the way there");
  });

  it("shows no way back when the person did not come from an object", () => {
    expect(view(snapshot())).not.toContain('data-band="whole"');
  });

  it("zooms out one step, then leaves, and only when it came from an object", () => {
    expect(escapeStep(3, false)).toBe("zoomOut");
    expect(escapeStep(2, true)).toBe("zoomOut");
    expect(escapeStep(1, true)).toBe("leave");
    expect(escapeStep(1, false)).toBeNull();
  });
});

describe("the table", () => {
  it("heads its columns with the name, Notes and 7 days, the last explained on hover", () => {
    const html = view(snapshot());
    expect(html).toContain("Area, topic or subtopic");
    expect(html).toContain(">Notes<");
    expect(html).toContain("7 days");
    expect(html).toContain('title="Notes that arrived in the last 7 days');
  });

  it("selects the whole tree's row with the 2 px accent outline when nothing is selected", () => {
    const html = view(snapshot());
    expect(html).toContain("bg-surface-selected [box-shadow:inset_0_0_0_2px_var(--accent)]");
  });

  it("is one tab stop: the selected row, or the first when none is selected", () => {
    const html = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.forgetting)) }));
    const table = html.slice(html.indexOf("<table"));
    const stops = [...table.matchAll(/<button type="button" data-row="[^"]*" tabindex="(-?\d)"/g)];
    expect(stops.length).toBeGreaterThan(2);
    expect(stops.filter((match) => match[1] === "0")).toHaveLength(1);
  });

  it("gives the table the room in Só tabela, every row listed", () => {
    const html = view(snapshot(), { display: "table" });
    expect(html).toContain("data-map-table");
    expect(html).not.toContain("data-arvore");
  });

  it("shows the previous panel as its table alone, the open topic marked", () => {
    const html = view(snapshot(), { compact: true, currentTopicId: shapeId(sample.memory) });
    expect(html).not.toContain("data-arvore");
    expect(html).not.toContain('aria-label="Display"');
    expect(html.match(/<th scope="col"/g)).toHaveLength(2);
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });
});

describe("warnings and proposals", () => {
  it("offers Apply, Dismiss and the before and after only for a proposal", () => {
    const html = view(snapshot());
    expect(html.match(/>Apply</g)).toHaveLength(1);
    expect(html.match(/>Dismiss</g)).toHaveLength(1);
    expect(html).toContain("waits for your decision");
  });

  it("lists no warnings when there is nothing to warn about", () => {
    const html = view(
      snapshot({ load: { status: "ready", shape: sampleShape({ warnings: [] }) } })
    );
    expect(html).not.toContain("Warnings in the tree");
  });

  it("shows the answer being awaited and a refusal beside the proposal", () => {
    const id = shapeId(sample.pendingChange);
    const pending: Record<string, ChangeAction> = { [id]: { kind: "apply", status: "pending" } };
    expect(view(snapshot({ actions: pending }))).toMatch(
      /<button[^>]*disabled=""[^>]*>Working\.\.\.<\/button>/
    );
    const failed: Record<string, ChangeAction> = {
      [id]: { kind: "dismiss", status: "failed", messageKey: "topics.errors.unavailable" }
    };
    const refused = view(snapshot({ actions: failed }));
    expect(refused).toContain('role="alert"');
    expect(refused).toContain("This action is not available yet.");
  });

  it("opens the before and after of a proposal", () => {
    const id = shapeId(sample.pendingChange);
    const details: Record<string, ChangeDetail> = {
      [id]: { status: "ready", changeSet: sampleChangeSet() }
    };
    const open = view(snapshot({ details }));
    expect(open).toContain("Hide before and after");
    expect(open).toContain("Testing effect, under Memory and learning");
  });
});

describe("what changed today", () => {
  it("lists a change with its time, its before and after and an Undo, in the whole tree's readout", () => {
    const html = view(snapshot());
    expect(html).toContain("Changed today");
    expect(html).toContain("8 items moved when the structure was rebalanced");
    expect(html).toMatch(/· \d{1,2}:\d{2}/);
    expect(html).toContain(">Undo<");
    // Under the warnings, inside the readout.
    const readout = html.slice(html.indexOf("data-viz-readout"));
    expect(readout.indexOf("Changed today")).toBeGreaterThan(-1);
  });

  it("offers no Undo for a change that cannot be undone, and says why when a later change depends on it", () => {
    const html = (undo: "blocked" | "unavailable") =>
      view(
        snapshot({
          load: { status: "ready", shape: sampleShape({ changedToday: [sampleChange({ undo })] }) }
        })
      );
    expect(html("unavailable")).not.toContain(">Undo<");
    expect(html("blocked")).toContain("It cannot be undone now: a later change depends on it.");
  });

  it("says when nothing changed today, and while an Undo is under way", () => {
    expect(
      view(snapshot({ load: { status: "ready", shape: sampleShape({ changedToday: [] }) } }))
    ).toContain("Nothing changed today.");
    const id = sampleChange().id;
    expect(view(snapshot({ actions: { [id]: { kind: "undo", status: "pending" } } }))).toContain(
      "Undoing..."
    );
  });
});

describe("loading, empty and error states", () => {
  it("keeps the frame's height while loading, a busy region in the chart's shape", () => {
    const html = view(snapshot({ load: { status: "loading" } }));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-viz-state="loading"');
    expect(html).toMatch(/min-height:\d+px/u);
    expect(html).not.toContain("data-arvore");
    expect(html).toContain("data-disabled");
  });

  it("says in one sentence what failed, what is kept, and offers one retry, at the same height", () => {
    const html = view(snapshot({ load: { status: "error" } }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("The map could not be loaded.");
    expect(html).toContain("Your sources and notes are untouched.");
    expect(html.match(/>Retry</g)).toHaveLength(1);
    expect(html).toMatch(/min-height:\d+px/u);
  });

  it("says a branch is gone and offers the way back", () => {
    const html = view(
      snapshot({
        load: { status: "missing" },
        zoom: [
          { id: null, title: null, depth: 0 },
          { id: shapeId(5), title: "Gone", depth: 1 }
        ]
      })
    );
    expect(html).toContain("This branch no longer exists.");
    expect(html).toContain("Back to the whole tree");
  });

  it("teaches when there are no topics yet, or the tree holds no notes", () => {
    expect(view(snapshot({ load: { status: "missing" } }))).toContain(
      "The map appears when there are topics"
    );
    const empty = sampleShape({
      nodes: [
        {
          ...sampleNodes()[0]!,
          items: 0,
          directItems: 0,
          notes: 0,
          directNotes: 0,
          children: 0
        }
      ],
      summary: { ...sampleShape().summary, items: 0, notes: 0, topics: 0, unsortedShare: 0 }
    });
    const html = view(snapshot({ load: { status: "ready", shape: empty } }));
    expect(html).toContain("The map appears when there are topics");
    expect(html).not.toContain("data-arvore");
  });

  it("says the controller's news in the frame's one live region", () => {
    const html = view(snapshot({ announcement: "Change undone." }));
    // The announcer speaks after mount; its region is there from the first render.
    expect(html.match(/aria-live="polite"/g)).toHaveLength(1);
  });
});

describe("every language", () => {
  it("renders the whole view with no missing message", () => {
    for (const language of supportedLanguageCodes) {
      const id = shapeId(sample.pendingChange);
      const states = [
        snapshot(),
        snapshot({ selectedKey: topicCellKey(shapeId(sample.forgetting)) }),
        snapshot({ details: { [id]: { status: "ready", changeSet: sampleChangeSet() } } }),
        snapshot({ load: { status: "error" } }),
        snapshot({ load: { status: "loading" } }),
        snapshot({ load: { status: "missing" } })
      ];
      for (const state of states)
        expect(view(state, {}, language), language).not.toContain("[[missing");
      expect(view(snapshot(), {}, language), language).toContain(
        messages[language].map.shape.key.none
      );
    }
  });
});
