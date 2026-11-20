import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator, messages, supportedLanguageCodes, type LanguageCode } from "@app/i18n";

import { buildIcicle, topicCellKey, unsortedCellKey } from "./icicle-layout";
import type { ChangeAction, ChangeDetail, ShapeSnapshot } from "./shape-controller";
import {
  bigNodes,
  sample,
  sampleChange,
  sampleChangeSet,
  sampleNodes,
  sampleShape,
  shapeId
} from "./shape-fixtures";
import { tableRows } from "./shape-model";
import { mapLabelMinHeight } from "./icicle-fit";
import { ringsOf } from "./MapChart";
import { MapTable, mapTableOpenRows } from "./MapTable";
import { escapeStep, ShapeView, type ShapeViewProps } from "./ShapeView";

const noop = () => undefined;

function snapshot(overrides: Partial<ShapeSnapshot> = {}): ShapeSnapshot {
  return {
    load: { status: "ready", shape: sampleShape() },
    growth: {
      status: "ready",
      byTopic: new Map([
        [shapeId(sample.forgetting), 8],
        [shapeId(sample.memory), 9],
        [shapeId(sample.root), 12]
      ])
    },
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

const decode = (text: string) => text.replaceAll("&amp;", "&").replaceAll("&#x27;", "'");
const chartLabels = (html: string): string[] =>
  [...html.matchAll(/<button[^>]*data-cell="[^"]*"[^>]*aria-label="([^"]*)"/g)].map((match) =>
    decode(match[1]!)
  );
const tableHeads = (html: string): string[] =>
  [
    ...html.matchAll(
      /<th scope="row"[^>]*>.*?<span class="\[overflow-wrap:anywhere\]">([^<]*)<\/span>/g
    )
  ].map((match) => decode(match[1]!));

describe("the Shape view", () => {
  it("says what the Map shows in one line, then the chart, the selected topic and its table", () => {
    const html = view(snapshot());
    // The tree counts items (notes and sources), and says so (gate U2: never "notes" for items).
    expect(html).toContain("Size and health of the tree: 161 items in 17 topics");
    expect(html).toContain('aria-label="Display"');
    expect(html).toContain("Chart and table");
    expect(html).toContain("Table only");
    expect(html).toContain("Areas");
    expect(html).toContain("Subtopics");
    expect(html).toContain("The same numbers as a table");
    // An item is a note or a source placed in a topic: Home counts notes alone (gate U2).
    expect(html).toContain("Height = items (notes and sources)");
    expect(view(snapshot(), {}, "pt-BR")).toContain("Altura = itens (notas e fontes)");
    // The chart is never shown without its table, and no summary of statistics stands in for it.
    expect(html).toContain("<caption");
    expect(html).not.toContain("Average depth");
    expect(html).not.toContain("[[missing");
  });

  it("draws the first three levels as buttons, never the root, each named for a reader", () => {
    const labels = chartLabels(view(snapshot()));
    expect(labels).toHaveLength(18);
    expect(labels.some((label) => label.startsWith("Topics,"))).toBe(false);
    expect(labels).toContain("Memory and learning, 90 items, level 1, health: good");
    expect(labels).toContain("Forgetting curve, 26 items, level 2, health: good");
    expect(labels).toContain("Open science, 10 items, level 1, health: needs attention");
    expect(labels).toContain("Unnamed topic, 11 items, level 2, health: good");
    expect(labels).toContain("Unsorted, 3 items, level 1");
  });

  it("marks attention with a glyph and a word as well as a ring, and the selected block with aria-pressed", () => {
    const html = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.forgetting)) }));
    expect(html).toContain("inset 0 0 0 2px var(--state-warning)");
    expect(html).toContain("inset 0 0 0 2px var(--accent)");
    // The record's solid state glyph, never an outline icon (gate U2).
    expect(html).toContain('class="size-4 shrink-0 text-warning"');
    expect(html).not.toContain("lucide-triangle-alert");
    // The chart's selected block and its row in the table are the same topic.
    expect(html.match(/data-cell="[^"]*"[^>]*aria-pressed="true"/g)).toHaveLength(1);
    expect(
      html.match(/<button[^>]*aria-pressed="true"[^>]*title="Forgetting curve"/g)
    ).toHaveLength(1);
  });

  it("selects the topic that needs attention when nothing is selected or the selection is gone", () => {
    for (const selectedKey of [null, "topic:gone"]) {
      const html = view(snapshot({ selectedKey }));
      expect(html).toMatch(/<h2[^>]*>Testing effect<\/h2>/);
    }
  });

  it("selects the topic the person came from first, and the whole tree when nothing needs attention", () => {
    const origin = { topicId: shapeId(sample.retrieval), title: "Retrieval practice" };
    expect(view(snapshot(), { origin, onBack: noop })).toMatch(/<h2[^>]*>Retrieval practice<\/h2>/);
    const healthy = sampleShape({
      nodes: sampleNodes().map((node) => ({ ...node, health: "good" as const }))
    });
    expect(view(snapshot({ load: { status: "ready", shape: healthy } }))).toMatch(
      /<h2[^>]*>Whole tree<\/h2>/
    );
  });

  it("has one tab stop in the chart: the selected block, otherwise the first one drawn", () => {
    const tabStops = (html: string) =>
      [...html.matchAll(/<button[^>]*data-cell="([^"]*)"[^>]*tabindex="(-?\d)"/g)].filter(
        (match) => match[2] === "0"
      );
    const selected = topicCellKey(shapeId(sample.memory));
    expect(tabStops(view(snapshot({ selectedKey: selected }))).map((m) => m[1])).toEqual([
      selected
    ]);
    expect(tabStops(view(snapshot()))).toHaveLength(1);
  });

  it("sorts siblings by size, so the largest block comes first", () => {
    const labels = chartLabels(view(snapshot()));
    const names = labels.map((label) => label.split(",")[0]);
    expect(names.indexOf("Memory and learning")).toBeLessThan(names.indexOf("Literature"));
    expect(names.indexOf("Literature")).toBeLessThan(names.indexOf("Open science"));
  });

  it("shows the items placed directly in a topic as a dashed block that is not a control", () => {
    const html = view(snapshot());
    expect(html).toContain('aria-hidden="true" class="absolute rounded-md border border-dashed');
  });

  it("describes the selected topic in one line with its growth over seven days", () => {
    const html = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.forgetting)) }));
    expect(html).toMatch(/<h2[^>]*>Forgetting curve<\/h2>/);
    expect(html).toContain("Whole tree › Memory and learning");
    expect(html).toContain(
      '26 items\u00a0·</span> <span class="whitespace-nowrap">2 direct subtopics\u00a0·</span> <span class="whitespace-nowrap">+8 items in\u00a07\u00a0days</span>'
    );
    // The size words of the Map, short enough for its table: "Balanced" here, "balanced" in a cell.
    expect(html).toContain("Balanced");
    expect(html).toContain("Open topic");
    expect(html).toContain("Zoom into this branch");
  });

  it("leaves the growth out of the line while the history is not read", () => {
    const html = view(
      snapshot({
        growth: { status: "loading" },
        selectedKey: topicCellKey(shapeId(sample.forgetting))
      })
    );
    expect(html).toContain("2 direct subtopics</span></p>");
    expect(html).not.toContain("in 7 days");
  });

  it("offers no branch zoom for the root, a leaf or Unsorted", () => {
    const leaf = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.decay)) }));
    expect(leaf).toMatch(/<button[^>]*disabled=""[^>]*>(<svg.*?<\/svg>)?Zoom into this branch/);
    // The whole tree is no topic: it is named as the whole tree and offers neither action (gate U2).
    const root = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.root)) }));
    expect(root).toMatch(/<h2[^>]*>Whole tree<\/h2>/);
    // Its children are the tree's topics, as the description names them, not subtopics (gate U2).
    expect(root).toContain('161 items\u00a0·</span> <span class="whitespace-nowrap">3 topics');
    expect(root).not.toContain("direct subtopics");
    expect(root).not.toContain("Open topic");
    expect(root).not.toContain("Zoom into this branch");
    const unsorted = view(snapshot({ selectedKey: unsortedCellKey }));
    expect(unsorted).not.toContain("Zoom into this branch");
    expect(unsorted).not.toContain("Open topic");
    expect(unsorted).toContain("Items waiting for a place");
  });

  it("points to the Inbox when a proposal for the selected topic waits there", () => {
    const withProposal = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.testing)) }), {
      onOpenInbox: noop
    });
    expect(withProposal).toContain("Next step");
    expect(withProposal).toContain("See the proposal in the Inbox");
    const without = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.memory)) }), {
      onOpenInbox: noop
    });
    expect(without).not.toContain("See the proposal in the Inbox");
  });
});

describe("the zoom-out band and Esc", () => {
  const origin = { topicId: shapeId(sample.forgetting), title: "Forgetting curve" };

  it("names where the person was and marks the topic that holds it", () => {
    const html = view(snapshot(), { origin, onBack: noop });
    expect(html).toContain("You are seeing the whole tree.");
    expect(html).toContain("goes back to Forgetting curve, where you were.");
    expect(html).toContain(">Back<");
    expect(html).toContain("here = holds where you were");
    // Only the block that holds the origin carries the marker, not the ancestors above it or the root.
    expect(html).toContain("Forgetting curve, 26 items, level 2, health: good, here");
    expect(html).not.toContain("Memory and learning, 90 items, level 1, health: good, here");
    expect(html.match(/, here"/gu)).toHaveLength(1);
    expect(html).toContain("inset 3px 0 0 0 var(--accent)");
  });

  it("shows no band when the person did not come from an object", () => {
    expect(view(snapshot())).not.toContain("You are seeing the whole tree.");
  });

  it("zooms out one step, then leaves, and only when it came from an object", () => {
    expect(escapeStep(3, false)).toBe("zoomOut");
    expect(escapeStep(2, true)).toBe("zoomOut");
    expect(escapeStep(1, true)).toBe("leave");
    expect(escapeStep(1, false)).toBeNull();
  });
});

describe("the table", () => {
  it("lists every topic with the same numbers as the chart, in the order of the chart", () => {
    const state = snapshot();
    const html = view(state, { display: "table" });
    const heads = tableHeads(html);
    const layout = buildIcicle(sampleNodes(), { wholeTree: true, sortBySize: true });
    const rows = tableRows(createTranslator("en"), layout, true, 0, null);
    expect(heads).toEqual(rows.map((row) => row.name));
    expect(heads).toHaveLength(19);
  });

  it("is a real table: a caption, column headers with the 7-day growth, a header for each row", () => {
    const html = view(snapshot(), { display: "table" });
    expect(html).toContain("<caption");
    expect(html.match(/<th scope="col"/g)).toHaveLength(8);
    expect(html).toContain(">7 days</th>");
    expect(html.match(/<th scope="row"/g)).toHaveLength(19);
    expect(html).not.toContain("data-cell");
    expect(html).toContain("+8");
  });

  it("shows a dash where the growth was not read", () => {
    const html = view(snapshot({ growth: { status: "error" } }), { display: "table" });
    expect(html).not.toContain("+8");
    expect(html).toContain(">—<");
  });

  it("is beside the chart with Notes, Size and 7 days, the selected row marked", () => {
    const html = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.memory)) }));
    // Notes 52, a 28 px health glyph column (at every width), 7 days 52.
    expect(html.match(/<col style="width:52px"\/>/g)).toHaveLength(2);
    expect(html).toContain('<col style="width:28px"/>');
    expect(html).not.toContain("max-[1179px]:hidden");
    expect(html).toContain("bg-surface-selected");
  });

  it("drops 7 days in the compact tier and is as tall as its rows when they are few (gate U2)", () => {
    const en = createTranslator("en");
    const layout = buildIcicle(sampleNodes(), { wholeTree: true, sortBySize: true });
    const rows = tableRows(en, layout, true, 0, null);
    const table = (shown: typeof rows, growthColumn: boolean) =>
      renderToString(
        <MapTable
          t={en}
          rows={shown}
          selectedKey={null}
          hereKeys={new Set()}
          growthColumn={growthColumn}
          onSelect={noop}
        />
      );
    const narrow = table(rows.slice(0, mapTableOpenRows), false);
    expect(narrow).not.toContain(">7 days</th>");
    expect(narrow.match(/<col style="width:52px"\/>/g)).toHaveLength(1);
    expect(narrow).not.toContain("max-h-");
    expect(table(rows, true)).toContain("max-h-120");
  });

  it("adds rows a page at a time for a big tree", () => {
    const nodes = bigNodes(2_000);
    const html = view(
      snapshot({ load: { status: "ready", shape: sampleShape({ nodes, truncated: true }) } }),
      { display: "table" }
    );
    expect(html.match(/<th scope="row"/g)).toHaveLength(200);
    expect(html).toContain("Show more topics");
  });
});

describe("a big tree", () => {
  it("draws the blocks it can read, groups the small ones and says the table has the rest", () => {
    const nodes = bigNodes(2_000);
    const html = view(
      snapshot({ load: { status: "ready", shape: sampleShape({ nodes, truncated: true }) } })
    );
    const drawn = chartLabels(html).length;
    expect(drawn).toBeGreaterThan(5);
    expect(drawn).toBeLessThan(nodes.length);
    expect(html).toContain("Small blocks are grouped; the table lists each one.");
    expect(html).toContain("topics sit deeper");
    expect(html).toContain("Deeper levels are not drawn");
  });

  it("says nothing of the sort when everything is drawn", () => {
    const html = view(snapshot());
    expect(html).not.toContain("Small blocks are grouped");
    expect(html).not.toContain("topics sit deeper");
  });
});

describe("a branch", () => {
  it("shows the way back up and continues the levels from the whole tree's", () => {
    const html = view(
      snapshot({
        zoom: [
          { id: null, title: null, depth: 0 },
          { id: shapeId(sample.memory), title: "Memory and learning", depth: 1 }
        ],
        load: {
          status: "ready",
          shape: sampleShape({
            nodes: [
              { ...sampleNodes()[1]!, parentId: null, depth: 0 },
              ...sampleNodes()
                .filter((node) => node.parentId === shapeId(sample.memory))
                .map((node) => ({ ...node, depth: 1 }))
            ]
          })
        }
      })
    );
    expect(html).toMatch(/<button[^>]*>Topics<\/button>/);
    expect(html).toContain('aria-current="location"');
    expect(html).toContain("Level 2");
    expect(chartLabels(html)[0]).toContain("level 2");
  });
});

describe("warnings and proposals", () => {
  it("offers Apply, Dismiss and the before and after only for a proposal", () => {
    const html = view(snapshot());
    expect(html.match(/>Apply</g)).toHaveLength(1);
    expect(html.match(/>Dismiss</g)).toHaveLength(1);
    expect(html).toContain("waits for your decision");
    expect(html).toContain("Medium impact");
    expect(html).toContain("Chain of one: it holds only one subtopic.");
    expect(html.match(/aria-describedby="/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("shows a quiet line when there is nothing to warn about", () => {
    const html = view(
      snapshot({ load: { status: "ready", shape: sampleShape({ warnings: [] }) } })
    );
    expect(html).toContain("No warnings. The tree is in good shape.");
  });

  it("shows the answer being awaited and a refusal beside the proposal", () => {
    const id = shapeId(sample.pendingChange);
    const pending: Record<string, ChangeAction> = { [id]: { kind: "apply", status: "pending" } };
    const waiting = view(snapshot({ actions: pending }));
    expect(waiting).toMatch(/<button[^>]*disabled=""[^>]*>Working\.\.\.<\/button>/);
    const failed: Record<string, ChangeAction> = {
      [id]: { kind: "dismiss", status: "failed", messageKey: "topics.errors.unavailable" }
    };
    const refused = view(snapshot({ actions: failed }));
    expect(refused).toContain('role="alert"');
    expect(refused).toContain("This action is not available yet.");
  });

  it("opens the before and after of a proposal", () => {
    const id = shapeId(sample.pendingChange);
    expect(view(snapshot())).toContain("See before and after");
    const details: Record<string, ChangeDetail> = {
      [id]: { status: "ready", changeSet: sampleChangeSet() }
    };
    const open = view(snapshot({ details }));
    expect(open).toContain("Hide before and after");
    expect(open).toContain("Testing effect, under Memory and learning");
    expect(open).toContain("Quizzing beats rereading, in Retrieval practice");
  });
});

describe("what changed today", () => {
  it("lists a change with its time, its before and after and an Undo", () => {
    const html = view(snapshot());
    // The sentence's own full stop gives way to the dot before the time.
    expect(html).toContain("8 items moved when the structure was rebalanced");
    expect(html).not.toContain("rebalanced.<");
    expect(html).toMatch(/· \d{1,2}:\d{2}/);
    expect(html).toContain(">Undo<");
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

  it("shows an undo in progress and a failure", () => {
    const id = shapeId(sample.todayChange);
    const withAction = (action: ChangeAction) => view(snapshot({ actions: { [id]: action } }));
    expect(withAction({ kind: "undo", status: "pending" })).toContain("Undoing...");
    const failed = withAction({
      kind: "undo",
      status: "failed",
      messageKey: "topics.shape.changed.failed"
    });
    expect(failed).toContain("The change could not be undone. Try again.");
  });

  it("says when nothing changed", () => {
    const html = view(
      snapshot({ load: { status: "ready", shape: sampleShape({ changedToday: [] }) } })
    );
    expect(html).toContain("Nothing changed today.");
  });
});

describe("loading, empty and error states", () => {
  it("is a busy region with the layout's shape while loading, and no chart", () => {
    const html = view(snapshot({ load: { status: "loading" } }));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading");
    expect(html).not.toContain("data-cell");
    // The header keeps its shape: the view toggle is there, and disabled.
    expect(html).toContain('aria-label="Display"');
    expect(html).toContain("data-disabled");
    // The description is the same words as once loaded, so the header does not change on arrival.
    expect(html).toContain("Size and health of the tree.");
  });

  it("says in one sentence what failed, what is kept, and offers one retry", () => {
    const html = view(snapshot({ load: { status: "error" } }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("The map could not be loaded.");
    expect(html).toContain("Your sources and notes are untouched.");
    expect(html.match(/>Retry</g)).toHaveLength(1);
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

  it("teaches when there are no topics yet", () => {
    const html = view(snapshot({ load: { status: "missing" } }));
    expect(html).toContain("The map appears when there are topics");
    expect(html).toContain("topics are born on their own");
  });

  it("teaches when the tree holds no items", () => {
    const empty = sampleShape({
      nodes: [{ ...sampleNodes()[0]!, items: 0, directItems: 0, children: 0 }],
      summary: { ...sampleShape().summary, items: 0, topics: 0, unsortedShare: 0 }
    });
    const html = view(snapshot({ load: { status: "ready", shape: empty } }));
    expect(html).toContain("The map appears when there are topics");
    expect(html).not.toContain("data-cell");
  });

  it("shows the previous panel as its table alone, the open topic marked", () => {
    const html = view(snapshot(), {
      compact: true,
      currentTopicId: shapeId(sample.memory)
    });
    expect(html).not.toContain("data-cell");
    expect(html).not.toContain('aria-label="Display"');
    expect(html.match(/<th scope="col"/g)).toHaveLength(2);
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });

  it("rings the whole row of the previous panel's table, and draws the Unsorted row as text", () => {
    const rowButtons = (html: string) =>
      [...html.slice(html.indexOf("<table")).matchAll(/<button type="button" data-row[^>]*>/g)].map(
        (match) => match[0]
      );
    const compact = view(snapshot(), { compact: true, currentTopicId: shapeId(sample.memory) });
    const table = compact.slice(compact.indexOf("<table"));
    const buttons = rowButtons(compact);
    // The row button draws no ring of its own: the row does, inset, with the selected bar kept.
    for (const button of buttons) expect(button).toContain("focus-visible:outline-none");
    expect(table).toContain("has-[:focus-visible]:[box-shadow:inset_0_0_0_2px_var(--accent)]");
    expect(table).toContain(
      "has-[:focus-visible]:[box-shadow:inset_2px_0_0_0_var(--accent),inset_0_0_0_2px_var(--accent)]"
    );
    // Unsorted holds no topic: its row is text, so it is not a button and not a tab stop.
    expect(buttons.some((button) => button.includes('title="Unsorted"'))).toBe(false);
    expect(table).toContain('title="Unsorted"');
    expect(buttons.filter((button) => button.includes('tabindex="0"'))).toHaveLength(1);
    // In the full table Unsorted selects its block (the inspector explains it): it stays a button.
    expect(rowButtons(view(snapshot())).some((button) => button.includes('title="Unsorted"'))).toBe(
      true
    );
  });

  it("marks the row of the topic the person came from without ever cutting the marker", () => {
    const html = view(snapshot(), {
      origin: { topicId: shapeId(sample.forgetting), title: "Forgetting curve" }
    });
    const table = html.slice(html.indexOf("<table"));
    const rows = [...table.matchAll(/<button type="button" data-row[^>]*>(.*?)<\/button>/gs)].map(
      (match) => match[1]!
    );
    const marked = rows.filter((inner) => inner.includes("here ↳"));
    expect(marked.length).toBeGreaterThan(0);
    for (const inner of marked) {
      // The title wraps between words on two lines and keeps its head (§5.3 rule 4, the
      // navigator's rule for topics: never "…language" alone); "here" and its arrow keep their room.
      expect(inner).toContain("data-name-lines");
      expect(inner).not.toContain("data-fit-label");
      const marker = [...inner.matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)]
        .map((match) => ({ classes: match[1]!, text: match[2]! }))
        .find((span) => span.text.includes("here"));
      expect(marker!.text).toBe(" · here ↳");
      expect(marker!.classes).toContain("shrink-0");
      expect(marker!.classes).not.toContain("truncate");
    }
    for (const match of table.matchAll(/<button type="button" aria-pressed[^>]*class="([^"]*)"/g))
      expect(match[1]).not.toMatch(/\btruncate\b/);
  });

  it("announces results in a polite live region", () => {
    const html = view(snapshot({ announcement: "Change undone." }));
    expect(html).toMatch(
      /<p class="sr-only" role="status" aria-live="polite">Change undone\.<\/p>/
    );
  });
});

describe("every language", () => {
  it("renders the whole view with no missing message", () => {
    for (const language of supportedLanguageCodes) {
      const id = shapeId(sample.pendingChange);
      const states = [
        snapshot({ details: { [id]: { status: "ready", changeSet: sampleChangeSet() } } }),
        snapshot({ actions: { [id]: { kind: "apply", status: "pending" } } }),
        snapshot({ load: { status: "error" } }),
        snapshot({ load: { status: "loading" } }),
        snapshot({ load: { status: "missing" } })
      ];
      for (const state of states)
        expect(view(state, {}, language), language).not.toContain("[[missing");
      const table = view(snapshot(), { display: "table" }, language);
      expect(table, language).toContain(messages[language].topics.shape.table.caption);
      expect(view(snapshot(), {}, language), language).toContain(
        messages[language].map.chart.legend.height
      );
    }
  });
});

describe("a block's outline and its label (T142 UX round 1)", () => {
  it("reports the thickness of the outline all round, so the label can keep clear of it", () => {
    expect(ringsOf(false, "good", false, 40).outlinePx).toBe(0);
    expect(ringsOf(true, "good", false, 40).outlinePx).toBe(2);
    expect(ringsOf(false, "attention", false, 40).outlinePx).toBe(2);
    // Both rings need room for both: 4 px all round.
    expect(ringsOf(true, "attention", false, mapLabelMinHeight(4)).outlinePx).toBe(4);
    // A block too short for two rings keeps the selection's alone.
    expect(ringsOf(true, "attention", false, mapLabelMinHeight(4) - 1).outlinePx).toBe(2);
  });

  it("marks only the block that holds where the person was in the table too", () => {
    const origin = { topicId: shapeId(sample.forgetting), title: "Forgetting curve" };
    const html = view(snapshot(), { origin, onBack: noop });
    expect(html.match(/· here ↳/gu)).toHaveLength(1);
  });

  it("offers the app's Add in the empty Map and names the next step", () => {
    const html = view(snapshot({ load: { status: "missing" } }));
    expect(html).toContain("border-dashed");
    // One action, one name, wherever the first source is asked for (Home, Library, Map).
    expect(html).toContain("Add your first source");
    // The Map is empty as a whole: the page form of its siblings, a serif headline under an icon.
    expect(html).toContain("font-reading text-2xl");
  });

  it("keeps the empty Map narrow as the 240 px previous panel: no page headline, a small Add", () => {
    const html = view(snapshot({ load: { status: "missing" } }), { compact: true });
    expect(html).toContain("Add your first source");
    expect(html).toContain("border-dashed");
    expect(html).not.toContain("font-reading text-2xl");
    expect(html).not.toContain("p-8");
    expect(html).not.toContain("<svg");
  });

  it("words a topic's health as attention, never as a size, and keeps the table's glyph column", () => {
    const html = view(snapshot());
    expect(html).not.toContain("too large");
    // The health column has no visible title: its words are for a screen reader and the hover.
    expect(html).toContain('<span class="sr-only">Health</span>');
    expect(html).toContain('title="needs attention"');
    expect(html).toContain('<span class="sr-only">balanced</span>');
    expect(html).toContain('<span class="sr-only">needs attention</span>');
    // The inspector says it as a sentence.
    const selected = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.testing)) }));
    expect(selected).toContain("Needs attention");
  });

  it("is one tab stop: the selected row, or the first when none is selected", () => {
    const html = view(snapshot({ selectedKey: topicCellKey(shapeId(sample.forgetting)) }));
    const table = html.slice(html.indexOf("<table"));
    const stops = [...table.matchAll(/<button type="button" data-row="" tabindex="(-?\d)"/g)];
    expect(stops.length).toBeGreaterThan(5);
    expect(stops.filter((match) => match[1] === "0")).toHaveLength(1);
  });
});
