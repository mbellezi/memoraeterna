import { parseHTML } from "linkedom";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { inboxKinds, type InboxItem } from "@app/domain";
import { createTranslator, supportedLanguageCodes, type LanguageCode } from "@app/i18n";

import { defaultDiffInput } from "../viz/alluvial/__fixtures__/alluvial-screen-fixtures";
import { toTopicDiff } from "../viz/__fixtures__/diff-fixtures";
import { countsOf, item, resolvedToday, uuid } from "./inbox-fixtures";
import {
  initialInboxState,
  keyOf,
  reduceInbox,
  type InboxEvent,
  type InboxState
} from "./inbox-state";
import { Excerpt } from "./InboxNotePair";
import { createWholeRows, type WholeRowsElement } from "../../lib/use-whole-rows";
import { inboxListStops, quietFocusAttribute } from "./InboxList";
import { InboxView, type InboxViewProps } from "./InboxView";
import { RiskMark } from "./inbox-marks";

const noop = () => undefined;
const now = Date.UTC(2026, 9, 24, 8, 0, 0);

function stateOf(items: InboxItem[], ...events: InboxEvent[]): InboxState {
  return [
    { type: "loaded", items, nextCursor: null, at: now } as InboxEvent,
    { type: "counts", counts: countsOf(items) } as InboxEvent,
    ...events
  ].reduce(reduceInbox, initialInboxState());
}

function view(
  state: InboxState,
  overrides: Partial<InboxViewProps> = {},
  language: LanguageCode = "en"
) {
  return renderToString(
    <InboxView
      t={createTranslator(language)}
      state={state}
      idPrefix="inbox-test"
      openFailed={false}
      listRef={noop}
      detailRef={noop}
      onKey={noop}
      onRetry={noop}
      onFilter={noop}
      onSelect={noop}
      onLoadMore={noop}
      onVerb={noop}
      onUndo={noop}
      onHideUndo={noop}
      onToggleHelp={noop}
      onRetryDiff={noop}
      onRetryNote={noop}
      onRetryWhy={noop}
      onToggleResolved={noop}
      onUndoResolved={noop}
      onRetryResolved={noop}
      onOpenObject={noop}
      onOpenSettings={noop}
      {...overrides}
    />,
    {}
  );
}

const everyKind = inboxKinds.map((kind) => item(kind));

describe("the Inbox screen", () => {
  it("shows a loading state while the first page is read", () => {
    const html = view(initialInboxState());
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    // No sentence is drawn: the bars keep the layout, and the status is for screen readers.
    expect(html).not.toContain("Loading your Inbox...");
    expect(html).toContain(">Loading<");
    expect(html).not.toContain('role="listbox"');
  });

  it("shows a failed load with a Retry that can be reached", () => {
    const html = view(reduceInbox(initialInboxState(), { type: "loadFailed" }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("Your Inbox could not be loaded.");
    expect(html).toContain(">Retry<");
  });

  it("shows an empty Inbox as good news, and an empty filter as a way back", () => {
    const empty = view(stateOf([]));
    expect(empty).toContain("Nothing needs you");
    expect(empty).not.toContain('role="listbox"');
    const filtered = view(
      stateOf(
        [],
        { type: "filter", filter: { kind: "duplicate" } },
        { type: "loaded", items: [], nextCursor: null, at: now }
      )
    );
    expect(filtered).toContain("Nothing matches this filter.");
    // The filters stay so the person can leave the empty one.
    expect(filtered).toContain('aria-pressed="true"');
  });

  it("lists the items as a listbox with one tab stop, the selected one named by the list", () => {
    const html = view(stateOf(everyKind));
    expect(html).toContain('role="listbox"');
    expect(html).toContain('tabindex="0"');
    expect(html.match(/role="option"/gu)).toHaveLength(inboxKinds.length);
    expect(html).toContain('aria-selected="true"');
    expect(html.match(/aria-selected="true"/gu)).toHaveLength(1);
    expect(html).toContain('aria-activedescendant="inbox-test-option-0"');
    expect(html).toContain('aria-label="Items waiting for you"');
  });

  it("says each item's risk in a glyph and a word, and how long ago it arose", () => {
    const html = view(stateOf(everyKind));
    for (const word of ["High risk", "Medium risk", "Low risk"]) expect(html).toContain(word);
    expect(html).toContain("3 hours ago");
    expect(html).toContain('aria-hidden="true"');
  });

  it("shows the detail of the selected item with the verbs it offers and their keys", () => {
    const html = view(stateOf([item("review"), item("duplicate")]));
    expect(html).toContain("<h2");
    expect(html).toContain("Topic overview rewrite");
    expect(html).toContain("Involves");
    expect(html).toContain('aria-label="Open “Sleep”"');
    expect(html).toContain(">Apply<");
    expect(html).toContain(">Dismiss<");
    expect(html).toContain('aria-keyshortcuts="A"');
    expect(html).toContain('aria-keyshortcuts="X"');
    expect(html).toContain("<kbd");
  });

  it("draws Backspace on the remove button of a connection, and no X", () => {
    for (const kind of ["suggestion", "contradiction", "withdrawn"] as const) {
      const html = view(stateOf([item(kind)]));
      expect(html, kind).toContain(">Remove<");
      expect(html, kind).toContain('aria-keyshortcuts="Backspace"');
      expect(html, kind).toContain("⌫");
      expect(html, kind).not.toContain('aria-keyshortcuts="X"');
    }
  });

  it("offers the budget's continue as a button without a key", () => {
    const html = view(stateOf([item("budget")]));
    expect(html).toContain(">Continue<");
    expect(html).not.toContain('aria-keyshortcuts="A"');
    expect(html).toContain('aria-keyshortcuts="X"');
  });

  it("offers an Obsidian conflict a way to Settings and no verb", () => {
    const html = view(stateOf([item("obsidian_conflict")]));
    expect(html).toContain("Open Connections in Settings");
    expect(html).not.toContain(`aria-keyshortcuts="A"`);
    expect(html).not.toContain(`aria-keyshortcuts="X"`);
    expect(html).toContain("Notes/Sleep.md");
  });

  it("shows the change a review item would make: loading, failed, gone and the table", () => {
    const base = stateOf([item("review")]);
    const diff = (load: InboxState["diffs"][string]) =>
      view(reduceInbox(base, { type: "diff", changeSetId: uuid(900), load }));
    expect(diff({ status: "loading" })).toContain("Loading the changes...");
    const failed = diff({ status: "error" });
    expect(failed).toContain("The changes could not be loaded.");
    expect(failed).toContain(">Retry<");
    expect(diff({ status: "missing" })).toContain("This change is no longer available.");
    const topic = toTopicDiff(defaultDiffInput("en"));
    const html = view(
      reduceInbox(stateOf([item("review", { changeSet: topic.summary })]), {
        type: "diff",
        changeSetId: topic.summary.id,
        load: { status: "ready", diff: topic }
      })
    );
    // T215's alluvial: before and after on one scale, the impact numbers, the "What changes" table.
    expect(html).toContain("data-alluvial-card");
    expect(html).toContain("BEFORE AND AFTER · ONE SCALE ON BOTH SIDES");
    expect(html).toContain("data-alluvial=");
    expect(html).toContain("connections lost");
    expect(html).toContain("What changes");
    // The change is a word, not only a colour.
    for (const word of ["moved", "renamed", "new"]) expect(html).toContain(word);
  });

  it("shows a refusal beside the verbs, and a verb that is working", () => {
    const target = item("review");
    const key = keyOf(target);
    const refused = view(
      reduceInbox(stateOf([target]), { type: "actionRefused", key, message: "inbox.result.stale" })
    );
    expect(refused).toContain('role="alert"');
    expect(refused).toContain("This item changed. The list was refreshed.");
    const working = view(
      reduceInbox(stateOf([target]), { type: "actionPending", key, verb: "apply" })
    );
    expect(working).toContain("Working...");
    expect(working).toContain("disabled");
  });

  it("keeps an Undo for the last verb in view, reachable by button and by key", () => {
    const target = item("duplicate");
    const html = view(
      stateOf([item("backlog")], {
        type: "undoable",
        undo: {
          key: keyOf(target),
          kind: "duplicate",
          id: target.id,
          verb: "dismiss",
          message: "inbox.result.dismissed",
          params: {},
          status: "ready"
        }
      })
    );
    expect(html).toContain("Dismissed.");
    expect(html).toContain(">Undo<");
    expect(html).toContain("or press U");
    expect(html).toContain('aria-keyshortcuts="U"');
  });

  it("can hold the focus itself when the last item was decided, so U still reaches it", () => {
    const html = view(
      stateOf([], {
        type: "undoable",
        undo: {
          key: "duplicate:x",
          kind: "duplicate",
          id: uuid(1),
          verb: "dismiss",
          message: "inbox.result.dismissed",
          params: {},
          status: "ready"
        }
      })
    );
    expect(html).toContain("Nothing needs you");
    expect(html).toMatch(/^<div tabindex="-1" aria-label="Inbox" role="region"/u);
    expect(html).toContain("or press U");
  });

  it("shows the keyboard help when it is open, and says when keys do not work", () => {
    const closed = view(stateOf(everyKind));
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain("Next or previous item");
    const open = view(reduceInbox(stateOf(everyKind), { type: "help" }));
    expect(open).toContain('aria-expanded="true"');
    for (const text of ["Next or previous item", "Go to the details", "Undo the last decision"])
      expect(open).toContain(text);
    expect(open).toContain("never while you type or in a dialog");
    expect(open).toContain("Continuing past the spending limit is a button, never a key.");
  });

  it("words the keys sheet for the selected item: remove on a connection, dismiss on the rest", () => {
    const sheet = (state: InboxState) => view(reduceInbox(state, { type: "help" }));
    const connection = sheet(stateOf([item("suggestion")]));
    expect(connection).toContain("Remove a connection: it is never suggested again");
    expect(connection).not.toContain("Dismiss: it leaves the Inbox and nothing changes");
    const review = sheet(stateOf([item("review")]));
    expect(review).toContain("Dismiss: it leaves the Inbox and nothing changes");
    expect(review).not.toContain("Remove a connection");
    // Editing names is not offered anywhere: the writer takes none.
    expect(review).not.toContain("Edit the names before applying");
    expect(connection).not.toContain("Edit the names before applying");
  });

  it("shows only the item list when it is the previous panel, the selected item marked", () => {
    const html = view(stateOf(everyKind), { compact: true });
    expect(html).toContain('role="listbox"');
    expect(html.match(/role="option"/gu)).toHaveLength(inboxKinds.length);
    expect(html).toContain('aria-current="true"');
    expect(html).not.toContain("<h2");
    expect(html).not.toContain('aria-label="Filters"');
    expect(view(initialInboxState(), { compact: true })).toContain('aria-busy="true"');
    expect(view(stateOf([]), { compact: true })).toContain("Nothing needs you");
  });

  it("shows the previous panel's error and empty states on the shared words, as the full form does", () => {
    const failed = view(reduceInbox(initialInboxState(), { type: "loadFailed" }), {
      compact: true
    });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Your Inbox could not be loaded.");
    expect(failed).toContain("Nothing was decided or changed.");
    expect(failed.match(/Retry/gu)).toHaveLength(1);
    expect(view(initialInboxState(), { compact: true })).toContain('aria-busy="true"');
    const empty = view(stateOf([]), { compact: true });
    expect(empty).toContain("Nothing needs you");
    // The empty form is the dashed outline of the shared primitive, as in the full form.
    expect(empty).toContain("border-dashed");
  });

  it("gives the item list the width of its tier", () => {
    expect(view(stateOf(everyKind), { listWidth: 300 })).toContain("--inbox-list-w:300px");
    expect(view(stateOf(everyKind), { listWidth: 360 })).toContain("--inbox-list-w:360px");
  });

  it("filters by kind with the count of each, offering only the kinds that have items", () => {
    const html = view(
      stateOf([item("review"), item("duplicate"), item("duplicate", { id: uuid(41) })])
    );
    expect(html).toContain('aria-label="Duplicates: 2"');
    expect(html).toContain('aria-label="To review: 1"');
    expect(html).not.toContain("Obsidian conflicts");
    expect(html).toContain('aria-label="All: 3"');
    expect(html).toContain("Any risk");
  });

  it("lists suggested connections as a kind of their own, with their count", () => {
    const html = view(
      stateOf([item("suggestion"), item("suggestion", { id: uuid(86) }), item("duplicate")])
    );
    expect(html).toContain('aria-label="Suggested connections: 2"');
    expect(html).toContain('aria-label="Duplicates: 1"');
    // A kind with nothing waiting is not offered.
    expect(view(stateOf([item("duplicate")]))).not.toContain("Suggested connections");
  });

  it("shows a suggestion by both notes and its confidence, offering keep and remove and no dismiss", () => {
    const html = view(stateOf([item("suggestion")]));
    // The headline names what is at stake; the risk line of the detail carries kind and confidence.
    expect(html).toContain("Keep this connection?");
    expect(html).toMatch(
      /Suggested connection<\/span><span[^>]*>medium confidence \(64%\)<\/span>/u
    );
    expect(html).not.toContain("Suggested connection · ");
    expect(html).toContain("“Daylight sets the body clock”");
    expect(html).toContain("“Morning light shifts sleep timing”");
    expect(html).toContain("medium confidence (64%)");
    expect(html).toContain(">Keep<");
    expect(html).toContain(">Remove<");
    expect(html).not.toContain(">Dismiss<");
    expect(html).not.toContain(">Apply<");
    // The relation is named once, in the sentence, not again in a line of its own.
    expect(html).toContain("” supports “");
    expect(html).not.toContain("Connection: ");
    // Remove carries no X: x only dismisses (D34), and a suggestion has no dismiss.
    expect(html).not.toContain('aria-keyshortcuts="X"');
  });

  it("words an unknown confidence with no number (D33, Q37)", () => {
    const unknown = item("suggestion", { params: { relationType: "supports", probability: null } });
    const html = view(stateOf([unknown]));
    expect(html).toContain("unknown confidence");
    expect(html).not.toMatch(/%\)/u);
    expect(html).not.toContain("confidence (");
    const pt = view(stateOf([unknown]), {}, "pt-BR");
    expect(pt).toContain("confiança desconhecida");
    expect(pt).not.toMatch(/\d+\s?%/u);
  });

  it("offers to load more, and says when more could not be loaded", () => {
    const more = reduceInbox(stateOf([item("duplicate")]), {
      type: "loaded",
      items: [item("duplicate")],
      nextCursor: "next",
      at: now
    });
    expect(view(more)).toContain(">Load more<");
    expect(view(reduceInbox(more, { type: "moreLoading" }))).toContain("Loading more...");
    const failed = view(
      reduceInbox(reduceInbox(more, { type: "moreLoading" }), { type: "moreFailed" })
    );
    expect(failed).toContain("More items could not be loaded.");
  });

  it("announces a result to assistive technology without moving the focus", () => {
    const html = view(
      reduceInbox(stateOf([item("duplicate")]), {
        type: "announce",
        announcement: "inbox.result.accepted",
        params: { count: 3 }
      })
    );
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Notes queued to be matched again: 3.");
  });

  it("says when an object could not be opened", () => {
    expect(view(stateOf([item("review")]), { openFailed: true })).toContain(
      "That could not be opened"
    );
  });

  for (const locale of supportedLanguageCodes) {
    it(`${locale}: renders every state with no gap, no raw key and no ID`, () => {
      const states = [
        initialInboxState(),
        reduceInbox(initialInboxState(), { type: "loadFailed" }),
        stateOf([]),
        reduceInbox(stateOf(everyKind), { type: "help" }),
        ...everyKind.map((target) =>
          reduceInbox(stateOf(everyKind), { type: "select", key: keyOf(target) })
        )
      ];
      for (const state of states) {
        const html = view(state, {}, locale);
        expect(html, locale).not.toMatch(/\[\[missing/u);
        expect(html, locale).not.toMatch(/inbox\.[a-z]+\.[a-zA-Z.]+/u);
        // IDs belong to attributes the interface keeps for itself, never to its text.
        const text = html.replace(/<[^>]*>/gu, " ");
        expect(text, locale).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
      }
    });
  }
});

describe("the Inbox destination's key bar, risk groups and verdicts (T142 UX round 1)", () => {
  const mixed = [
    item("review"),
    item("quarantined", { id: "refresh|topic:2" }),
    item("suggestion"),
    item("withdrawn"),
    item("duplicate")
  ];

  it("draws the 40 px key bar from the keys the selected item offers, and the note beside it", () => {
    const html = view(stateOf(mixed), { keyBar: true });
    expect(html).toContain("<footer");
    expect(html).toContain("h-10");
    for (const word of ["navigate", "open", "apply", "dismiss", "undo", "shortcuts"])
      expect(html).toContain(`>${word}<`);
    // Backspace and e are the sheet's and the bar's only where they are offered: the review item
    // offers no remove, and nothing offers the names.
    expect(html).not.toContain(">remove<");
    expect(html).not.toContain(">edit<");
    expect(html).toContain("Single-key shortcuts do not work inside text fields.");
    // The note drops below 1180 px.
    expect(html).toContain("max-[1179px]:hidden");
  });

  it("lists remove, not dismiss, in the bar when a connection is selected", () => {
    const html = view(stateOf(mixed, { type: "select", key: keyOf(mixed[2]!) } as InboxEvent), {
      keyBar: true
    });
    expect(html).toContain(">remove<");
    expect(html).not.toContain(">dismiss<");
  });

  it("has no bar in the previous-panel form or without the option, where a button opens the sheet", () => {
    expect(view(stateOf(mixed), { keyBar: true, compact: true })).not.toContain("<footer");
    const plain = view(stateOf(mixed));
    expect(plain).not.toContain("<footer");
    expect(plain).toContain("Keyboard shortcuts");
  });

  it("offers no keyboard help when nothing waits or the read failed: there is no key to press", () => {
    const empty = view(stateOf([]));
    expect(empty).toContain("Nothing needs you");
    expect(empty).not.toContain("Keyboard shortcuts");
    const failed = view(reduceInbox(initialInboxState(), { type: "loadFailed" }));
    expect(failed).not.toContain("Keyboard shortcuts");
    // A filter that finds nothing keeps the help, with the filters beside it.
    const filtered = view(
      stateOf([], { type: "filter", filter: { kind: "review" } } as InboxEvent)
    );
    expect(filtered).toContain("Keyboard shortcuts");
  });

  it("opens the sheet above the bar, built from the same keys", () => {
    const html = view(stateOf(mixed, { type: "help", open: true } as InboxEvent), { keyBar: true });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("bottom-full");
    expect(html).toContain("Show or hide this help");
  });

  it("heads each run of risk once and names the risk to a screen reader on every option", () => {
    const html = view(stateOf(mixed));
    const headers = html.match(/role="presentation"/gu) ?? [];
    const risks = new Set(mixed.map((entry) => entry.risk));
    expect(headers).toHaveLength(risks.size);
    expect(html.match(/class="sr-only">(High|Medium|Low) risk</gu)).toHaveLength(mixed.length);
  });

  it("draws the list's keyboard ring inside the selected row, so no parent clips it", () => {
    const html = view(stateOf(mixed));
    expect(html).toContain(
      "[.group:focus-visible:not([data-quiet-focus])_&amp;]:-outline-offset-2"
    );
    expect(html).not.toMatch(/<ul[^>]*focus-visible:outline-offset-2/u);
  });

  it("keeps the verdict on a connection unfilled, with a line saying what each verb stores", () => {
    const html = view(stateOf([item("suggestion")]));
    expect(html).toContain("The connection stays and counts as your decision.");
    expect(html).toContain("The connection goes, and the Gardener does not suggest it again.");
    // Neither verb is the filled (primary) button: a verdict has no safe default.
    expect(html).not.toMatch(
      /<button[^>]*border-accent bg-accent text-accent-foreground[^>]*>Keep/u
    );
    expect(html).toContain("aria-describedby");
    // The verbs sit side by side, and what each stores is a legend under them at the reading
    // measure (gate U2): no verb column of its own beside the note cards at 1440 px.
    const block = /<div class="flex flex-col gap-2 max-w-\(--measure\)">([\s\S]*?)<\/dl>/u.exec(
      html
    )?.[1];
    expect(block).toBeDefined();
    expect(block).toMatch(/^<div class="flex flex-wrap items-center gap-2"><button/u);
    expect(block).toMatch(/<dt[^>]*>Keep<\/dt><dd id="[^"]+"[^>]*>The connection stays/u);
    expect(html).not.toContain("max-w-64");
    // A withdrawn connection comes back when it is kept.
    expect(view(stateOf([item("withdrawn")]))).toContain(
      "The connection comes back and counts as your decision."
    );
    // A structure proposal keeps its filled Apply and carries no such lines.
    const review = view(stateOf([item("review")]));
    expect(review).not.toContain("counts as your decision");
    expect(review).toMatch(/<button[^>]*border-accent bg-accent[^>]*>Apply/u);
  });

  it("states the count in the subtitle and folds the kinds into one menu below 1180 px", () => {
    const html = view(stateOf(mixed));
    expect(html).toContain("5 decisions · riskiest first");
    expect(html).toContain("min-[1180px]:hidden");
    expect(html).toContain("max-[1179px]:hidden");
    expect(view(stateOf([item("review")]))).toContain("1 decision waits for you");
  });

  it("folds the kinds into the menu at any width when too many would fill a second row of chips", () => {
    const html = view(stateOf(everyKind));
    expect(html).not.toContain("min-[1180px]:hidden");
    expect(html).toContain("Type");
  });

  it("offers neither filters nor keys when the read failed or nothing waits", () => {
    const failed = view(reduceInbox(initialInboxState(), { type: "loadFailed" }), { keyBar: true });
    expect(failed).not.toContain("<footer");
    expect(failed).not.toContain("Any risk");
    expect(view(stateOf([]), { keyBar: true })).not.toContain("<footer");
  });

  it("keeps the layout while loading: a list column and a detail sheet, no sentence", () => {
    const html = view(initialInboxState(), { listWidth: 300 });
    expect(html).toContain("--inbox-list-w:300px");
    expect(html).toContain("grid-cols-[var(--inbox-list-w)_minmax(0,1fr)]");
  });

  it("keeps the type control a menu and the key bar to the always-valid keys while loading", () => {
    const html = view(initialInboxState(), { keyBar: true });
    // The same control as once the items arrive, at every width, disabled until then.
    expect(html).toContain("gap-2 hidden");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Type: All"/u);
    expect(html).not.toContain("text-secondary-foreground min-[1180px]:hidden");
    for (const word of ["dismiss", "remove", "accept", "retry"])
      expect(html).not.toContain(`>${word}<`);
    expect(html).toContain("undo");
  });

  it("teaches in the empty state with a dashed outline and the Gardener's promise", () => {
    const html = view(stateOf([]));
    expect(html).toContain("border-dashed");
    expect(html).toContain("Nothing needs you");
    expect(html).toContain("The Gardener asks here when a change is risky.");
  });
});

describe("the Inbox after gate U2", () => {
  const pairs = [
    item("suggestion", {
      id: uuid(301),
      objects: [
        { kind: "note", id: uuid(311), title: "Evolução do uso da medida de economia" },
        { kind: "note", id: uuid(312), title: "Questões investigadas pela nova replicação" }
      ]
    }),
    item("suggestion", {
      id: uuid(302),
      objects: [
        {
          kind: "note",
          id: uuid(313),
          title: "Objetivo da replicação do experimento de Ebbinghaus"
        },
        { kind: "note", id: uuid(312), title: "Questões investigadas pela nova replicação" }
      ]
    })
  ];
  const listOf = (html: string) =>
    html.slice(html.indexOf('role="listbox"'), html.indexOf("</ul>"));

  it("leads each connection row with its two notes, not the question every row shares", () => {
    const html = view(stateOf(pairs), {}, "pt-BR");
    const list = listOf(html);
    expect(list).not.toContain("Manter esta conexão?");
    expect(list).toMatch(
      /font-medium[^>]*>Evolução do uso da medida de economia(<!-- -->)? <span[^>]*>↔<\/span>/u
    );
    expect(list).toContain("Objetivo da replicação do experimento de Ebbinghaus");
    // A line breaks before the arrow, never after it: the arrow leads the second note's line.
    expect(list).toMatch(/↔<\/span><span class="sr-only">·<\/span>(<!-- -->)?\u00a0\S/u);
    expect(list).not.toMatch(/↔<\/span><span class="sr-only">·<\/span>(<!-- -->)? /u);
    // The detail still asks the question.
    expect(html.slice(html.indexOf("</ul>"))).toContain("Manter esta conexão?");
  });

  it("words the bar's A as the button it presses: keep on a connection, apply on a proposal", () => {
    const keep = view(stateOf(pairs), { keyBar: true }, "pt-BR");
    expect(keep).toContain(">manter<");
    expect(keep).not.toContain(">aplicar<");
    const apply = view(stateOf([item("review")]), { keyBar: true }, "pt-BR");
    expect(apply).toContain(">aplicar<");
    expect(apply).not.toContain(">manter<");
  });

  it("shows a connection's notes as two cards with the relation between them", () => {
    const html = view(stateOf(pairs), {}, "pt-BR");
    const detail = html.slice(html.indexOf(">Envolve<"));
    const first = detail.indexOf("Evolução do uso da medida de economia");
    const second = detail.indexOf("Questões investigadas pela nova replicação");
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    // The relation's glyph and word sit between the two cards.
    const between = detail.slice(first, second);
    expect(between).toContain("<svg");
    expect(between).toContain(">apoia<");
  });

  it("keeps a note's excerpt inside its card: the fitted box takes the card's width, not its lines'", () => {
    // At 1440 the excerpt's box sized itself to its nowrap lines (the card aligns its items to the
    // start), the fit measured that grown width, and the lines ran past the card and the pane.
    const box = /<span[^>]*data-excerpt=""[^>]*class="([^"]*)"/u.exec(
      renderToString(<Excerpt text="A medida de economia permaneceu popular por décadas." />)
    )?.[1];
    for (const token of ["w-full", "min-w-0", "self-stretch", "overflow-hidden"])
      expect(box?.split(" "), token).toContain(token);
  });

  it("shows each note whole in its card: the idea and the text, with the title as the button that opens it", () => {
    const firstNote = pairs[0]!.objects[0]!;
    const secondNote = pairs[0]!.objects[1]!;
    const body =
      "A medida de economia permaneceu popular por décadas.\n\n" + "Detalhe. ".repeat(80);
    const html = view(
      stateOf(
        pairs,
        {
          type: "note",
          noteId: firstNote.id,
          load: {
            status: "ready",
            ideaStatement: "A medida de economia permaneceu popular por décadas.",
            bodyMarkdown: body,
            language: "pt-BR"
          }
        },
        { type: "note", noteId: secondNote.id, load: { status: "error" } }
      ),
      {},
      "pt-BR"
    );
    const cards = [...html.matchAll(/<article[^>]*data-note-card="([^"]*)"[^>]*class="([^"]*)"/gu)];
    expect(cards.map((match) => match[1])).toEqual(["ready", "error"]);
    // Nothing clips a card: the text runs to its end and the detail scrolls.
    for (const card of cards) expect(card[2]!.split(" ")).not.toContain("overflow-hidden");
    const first = html.slice(
      html.indexOf('data-note-card="ready"'),
      html.indexOf('data-note-card="error"')
    );
    expect(first).toContain('lang="pt-BR"');
    expect(first).toContain("A medida de economia permaneceu popular por décadas.");
    expect(first.match(/Detalhe\./gu)).toHaveLength(80);
    expect(first).not.toContain("line-clamp");
    expect(first).not.toContain("…");
    // The title is the one button of the card; the text is not inside it.
    expect(first).toMatch(
      /<button[^>]*aria-label="Abrir “Evolução do uso da medida de economia”"/u
    );
    expect(first.slice(first.indexOf("</button>"))).toContain("Detalhe.");
    // A note whose read failed says so, with a retry.
    const second = html.slice(html.indexOf('data-note-card="error"'));
    expect(second).toContain("Não foi possível ler o texto desta nota.");
    expect(second).toContain(">Tentar de novo<");
  });

  it("does not draw the idea twice when the note's text opens with it", () => {
    const firstNote = pairs[0]!.objects[0]!;
    const html = view(
      stateOf(pairs, {
        type: "note",
        noteId: firstNote.id,
        load: {
          status: "ready",
          ideaStatement: "Uma ideia só.",
          bodyMarkdown: "Uma ideia só.\n\nE o que vem depois dela.",
          language: null
        }
      }),
      {},
      "pt-BR"
    );
    expect(html.match(/Uma ideia só\./gu)).toHaveLength(1);
    expect(html).toContain("E o que vem depois dela.");
  });

  it("does not repeat a text that is only the note's idea", () => {
    const firstNote = pairs[0]!.objects[0]!;
    const html = view(
      stateOf(pairs, {
        type: "note",
        noteId: firstNote.id,
        load: {
          status: "ready",
          ideaStatement: "Uma ideia só.",
          bodyMarkdown: "Uma ideia só.",
          language: null
        }
      }),
      {},
      "pt-BR"
    );
    expect(html.match(/Uma ideia só\./gu)).toHaveLength(1);
  });

  describe("why the AI connected the notes", () => {
    const relationId = pairs[0]!.id;
    const firstNote = pairs[0]!.objects[0]!;
    const secondNote = pairs[0]!.objects[1]!;
    const why = (html: string) => {
      const start = html.indexOf("data-inbox-why=");
      return start < 0 ? "" : html.slice(start, html.indexOf("</section>", start));
    };

    it("holds its place with the writing line until the answer, above the notes", () => {
      const html = view(stateOf(pairs), {}, "pt-BR");
      expect(why(html)).toContain('data-inbox-why="waiting"');
      expect(why(html)).toContain(">Por que a IA ligou estas notas<");
      expect(why(html)).toContain("A IA está escrevendo a explicação…");
      expect(html.indexOf("data-inbox-why=")).toBeGreaterThan(html.indexOf("Manter esta conexão?"));
      expect(html.indexOf("data-inbox-why=")).toBeLessThan(html.indexOf("data-note-card="));
    });

    it("shows the text as it is written, then with who wrote it and when; a note reference reads as the note's title", () => {
      const text = `<note-ref id="${firstNote.id}" /> sustenta <note-ref id="${secondNote.id}" />, ao lado de <note-ref id="${uuid(999)}" />.`;
      const streaming = why(
        view(stateOf(pairs, { type: "whyText", relationId, text }), {}, "pt-BR")
      );
      expect(streaming).toContain('data-inbox-why="streaming"');
      expect(streaming).toContain("“Evolução do uso da medida de economia”");
      expect(streaming).toContain("“Questões investigadas pela nova replicação”");
      expect(streaming).not.toContain("note-ref");
      expect(streaming).not.toContain(firstNote.id);
      expect(streaming).not.toContain(uuid(999));
      expect(streaming).not.toContain("Explicação escrita pela IA");
      const ready = why(
        view(
          stateOf(pairs, {
            type: "why",
            relationId,
            why: { status: "ready", text, writtenAt: new Date(now - 3_600_000).toISOString() }
          }),
          {},
          "pt-BR"
        )
      );
      expect(ready).toContain('data-inbox-why="ready"');
      expect(ready).toContain("sustenta");
      expect(ready).toMatch(/Explicação escrita pela IA · hoje, /u);
    });

    it("says each way it has no text: failed with a retry, no model, unrelated, unexplained, gone", () => {
      const said = (status: Parameters<typeof stateOf>[1] & { type: "why" }) =>
        why(view(stateOf(pairs, status), {}, "pt-BR"));
      const failed = said({ type: "why", relationId, why: { status: "failed", kind: "failed" } });
      expect(failed).toContain("Não foi possível escrever a explicação.");
      expect(failed).toContain(">Tentar de novo<");
      expect(
        said({ type: "why", relationId, why: { status: "failed", kind: "noModel" } })
      ).toContain("Nenhum modelo está configurado para escrever explicações.");
      expect(said({ type: "why", relationId, why: { status: "vetoed" } })).toContain(
        "a IA concluiu que estas notas não estão relacionadas"
      );
      expect(said({ type: "why", relationId, why: { status: "unexplained" } })).toContain(
        "A IA não encontrou uma ligação entre estas notas"
      );
      expect(said({ type: "why", relationId, why: { status: "unavailable" } })).toContain(
        "Esta conexão não está mais disponível"
      );
    });

    it("is absent where there is no relation to explain, and silent where the item already says the verdict", () => {
      const sample = item("suggestion", {
        id: `${uuid(311)}:${uuid(312)}`,
        variant: "sample",
        objects: pairs[0]!.objects
      });
      expect(view(stateOf([sample]), {}, "pt-BR")).not.toContain("data-inbox-why=");
      expect(view(stateOf([item("review")]), {}, "pt-BR")).not.toContain("data-inbox-why=");
      const withdrawn = item("withdrawn", { id: relationId, objects: pairs[0]!.objects });
      expect(
        view(
          stateOf([withdrawn], { type: "why", relationId, why: { status: "vetoed" } }),
          {},
          "pt-BR"
        )
      ).not.toContain("data-inbox-why=");
    });
  });

  it("marks the selected row as a raised sheet with the accent bar, the ring only for the keyboard", () => {
    const html = view(stateOf(pairs));
    const selected = /<li[^>]*aria-selected="true"[^>]*class="([^"]*)"/u.exec(html)?.[1] ?? "";
    expect(selected).toContain("var(--shadow-sheet)");
    expect(selected).toContain("inset_2px_0_0_0_var(--accent)");
    expect(selected).toContain("bg-surface-selected");
    // The full ring is the list's keyboard focus only, never the selection's look.
    expect(selected).not.toMatch(/(^| )outline-2/u);
    // And not while the list holds only the focus the view took when it was shown (gate U2).
    expect(selected).toContain(
      `[.group:focus-visible:not([${quietFocusAttribute}])_&amp;]:outline-2`
    );
  });

  it("filters with the app's own menus at every width, never a system select", () => {
    for (const items of [pairs, everyKind]) {
      const html = view(stateOf(items));
      expect(html).not.toContain("<select");
      expect(html).toContain('aria-label="Risk: Any risk"');
      expect(html).toContain('aria-label="Type: All"');
    }
  });

  it("is empty in the page form of its siblings: an icon and a serif headline", () => {
    const html = view(stateOf([]), {}, "pt-BR");
    expect(html).toContain("Nada precisa de você");
    expect(html).toContain("font-reading text-2xl");
    expect(html).toContain("lucide-inbox");
  });
});

describe("Resolvidas hoje and Ver resolvidas (FU-10)", () => {
  const resolved = resolvedToday(now);
  const ready = { status: "ready" as const, ...resolved };
  const withResolved = (items: InboxItem[], ...events: InboxEvent[]) =>
    stateOf(items, { type: "resolvedLoaded", resolved }, ...events);

  it("closes the section at the foot of the list, with the day's count", () => {
    const html = view(withResolved(everyKind));
    expect(html).toContain("data-inbox-resolved");
    expect(html).toContain("Resolved today");
    // The toggle names the region it controls only while that region exists.
    expect(html).toMatch(/aria-expanded="false"/u);
    expect(html).not.toMatch(/aria-controls="[^"]*-resolved"/u);
    expect(view(withResolved(everyKind, { type: "resolvedToggle", open: true }))).toMatch(
      /aria-expanded="true" aria-controls="[^"]*-resolved"/u
    );
    // Closed: no row of it is drawn.
    expect(html).not.toContain("data-resolved-item");
    // The list's scroll area and the section are siblings: the items keep their height.
    expect(html.indexOf('role="listbox"')).toBeLessThan(html.indexOf("data-inbox-resolved"));
  });

  it("lists each decision with who decided it and how long ago, never struck through", () => {
    const html = view(withResolved(everyKind, { type: "resolvedToggle", open: true }));
    expect(html).toContain("data-resolved-item");
    expect(html).toContain("You kept it");
    expect(html).toContain("You removed it");
    expect(html).toContain("You dismissed it");
    // A finding the store only records as closed names no actor.
    expect(html).toContain("It closed");
    expect(html).not.toContain("line-through");
    // The fresh decision wears the new-dot and "just now".
    expect(html).toContain("just now");
    expect(html).toContain("bg-accent");
  });

  it("offers Undo only where the store can take the decision back", () => {
    const html = view(withResolved(everyKind, { type: "resolvedToggle", open: true }));
    // Four rows, one of them (the dismissed duplicate) undoable: a relation's Keep and Remove are final.
    expect(html.match(/data-resolved-item/gu)).toHaveLength(4);
    expect(html.match(/aria-label="Undo: /gu)).toHaveLength(1);
    // Its name says which decision it takes back.
    expect(html).toMatch(/aria-label="Undo: [^"]+"/u);
  });

  it("says once under the header what can be undone, and puts an undoable row among the first (round 3)", () => {
    const html = view(withResolved(everyKind, { type: "resolvedToggle", open: true }));
    expect(html).toContain("Only what was dismissed can be undone.");
    expect(html.indexOf("data-resolved-undo-note")).toBeLessThan(
      html.indexOf("data-resolved-item")
    );
    expect(resolved.items.slice(0, 2).some((entry) => entry.undoable)).toBe(true);
    // Desfazer is a button at rest on that row, not something a hover brings.
    expect(html).toMatch(/data-resolved-undo="[^"]*"/u);
    expect(html).not.toMatch(/group-hover|hover:visible|invisible/u);
    expect(
      view(withResolved(everyKind, { type: "resolvedToggle", open: true }), {}, "pt-BR")
    ).toContain("Só o que foi dispensado pode ser desfeito.");
  });

  it("teaches when nothing was resolved today", () => {
    const html = view(
      stateOf(
        everyKind,
        { type: "resolvedLoaded", resolved: { items: [], total: 0, omitted: 0 } },
        { type: "resolvedToggle", open: true }
      )
    );
    // Only what is true: which decisions are listed, and that only a dismissal can be undone. A
    // decision on a topic proposal or a relation pass is not listed (no decision time is kept), so
    // the line promises none of them.
    expect(html).toContain(
      "Nothing resolved today yet. Only the connections you kept or removed and the Gardener’s notices you dismissed appear here; only a dismissal can be undone."
    );
    expect(html).not.toMatch(/what you decide/iu);
  });

  it("says when it could not be read, with a Retry of its own, and keeps the list", () => {
    const html = view(
      stateOf(everyKind, { type: "resolvedFailed" }, { type: "resolvedToggle", open: true })
    );
    expect(html).toContain("Could not read what was resolved today.");
    expect(html).toContain("Retry");
    expect(html).toContain('role="listbox"');
  });

  it("holds the place with bars while it is read", () => {
    const html = view(
      stateOf(everyKind, { type: "resolvedLoading" }, { type: "resolvedToggle", open: true })
    );
    expect(html).toContain("Reading what was resolved today");
    expect(html).not.toContain("data-resolved-item");
  });

  it("says how many more were decided today than the page holds", () => {
    const html = view(
      stateOf(
        everyKind,
        { type: "resolvedLoaded", resolved: { ...resolved, total: 60 } },
        { type: "resolvedToggle", open: true }
      )
    );
    expect(html).toContain("And 56 more resolved today.");
    // One and many take their own sentences (Portuguese says "resolvida" and "resolvidas").
    const one = (count: number) =>
      view(
        stateOf(
          everyKind,
          { type: "resolvedLoaded", resolved: { ...resolved, total: 4 + count } },
          { type: "resolvedToggle", open: true }
        ),
        {},
        "pt-BR"
      );
    expect(one(1)).toContain("E mais 1 resolvida hoje.");
    expect(one(2)).toContain("E mais 2 resolvidas hoje.");
  });

  it("offers Ver resolvidas in the empty Inbox and opens the same section beside it", () => {
    const empty = stateOf([], { type: "resolvedLoaded", resolved });
    const closed = view(empty);
    expect(closed).toContain("See resolved");
    expect(closed).not.toContain("data-resolved-item");
    const open = view(reduceInbox(empty, { type: "resolvedToggle", open: true }));
    expect(open).toContain("Hide resolved");
    expect(open).toContain("data-resolved-item");
    // An empty filter is a way back, not a place to look at yesterday.
    const filtered = view(
      stateOf(
        [],
        { type: "resolvedLoaded", resolved },
        { type: "filter", filter: { kind: "review" } },
        { type: "loaded", items: [], nextCursor: null, at: now }
      )
    );
    expect(filtered).not.toContain("See resolved");
  });

  it("is not in the previous panel's item list", () => {
    expect(view(withResolved(everyKind), { compact: true })).not.toContain("data-inbox-resolved");
  });

  it("keeps a resolved state in the reducer: ready rows survive a refresh and a failed refresh", () => {
    const after = [
      { type: "resolvedLoading" },
      { type: "resolvedFailed" }
    ] as const satisfies readonly InboxEvent[];
    expect(after.reduce(reduceInbox, withResolved(everyKind)).resolved).toEqual(ready);
    // With nothing read yet a failure is shown, and a read that follows replaces it.
    const failed = reduceInbox(initialInboxState(), { type: "resolvedFailed" });
    expect(failed.resolved).toEqual({ status: "error" });
    expect(reduceInbox(failed, { type: "resolvedLoaded", resolved }).resolved).toEqual(ready);
  });
});

describe("the confidence word in a suggestion's row", () => {
  it("says what the suggestion claims and how sure the decider was under the pair, as the word alone (no percentage in a row)", () => {
    const plain = (html: string) => html.replaceAll("<!-- -->", "");
    const html = plain(view(stateOf([item("suggestion")])));
    expect(html.match(/data-confidence/gu)).toHaveLength(1);
    expect(html).toMatch(/data-confidence=""[^>]*>supports · medium confidence</u);
    const pt = plain(view(stateOf([item("suggestion")]), {}, "pt-BR"));
    expect(pt).toMatch(/data-confidence=""[^>]*>apoia · confiança média</u);
  });

  it('names the relation alone when the confidence is unknown: a row never says "unknown" (round 3)', () => {
    const unknown = item("suggestion", { params: { relationType: "supports", probability: null } });
    const html = view(stateOf([unknown])).replaceAll("<!-- -->", "");
    expect(html).toMatch(/data-confidence=""[^>]*>supports</u);
    const list = html.slice(html.indexOf('role="listbox"'), html.indexOf("data-inbox-resolved"));
    expect(list).not.toMatch(/unknown confidence/u);
    // The detail pane keeps it, once: journey J5's /^confiança desconhecida/ matches that one only.
    const pt = view(stateOf([unknown]), {}, "pt-BR").replaceAll("<!-- -->", "");
    expect(pt.match(/confiança desconhecida/gu)).toHaveLength(1);
    expect(pt).not.toMatch(/data-confidence=""[^>]*>apoia · confiança/u);
  });

  it("is every relation suggestion's, a contradiction between two notes included, with the same words (X3)", () => {
    const html = view(stateOf([item("suggestion"), item("contradiction")])).replaceAll(
      "<!-- -->",
      ""
    );
    expect(html.match(/data-confidence/gu)).toHaveLength(2);
    expect(html).toMatch(/data-confidence=""[^>]*>contradicts</u);
    const decided = view(
      stateOf([
        item("contradiction", { params: { relationType: "contradicts", probability: 0.8 } })
      ]),
      {},
      "pt-BR"
    ).replaceAll("<!-- -->", "");
    expect(decided).toMatch(/data-confidence=""[^>]*>contradiz · confiança média</u);
  });

  it("shows no percentage in any row of the list, while the detail pane keeps its own", () => {
    const items = [
      item("suggestion"),
      item("contradiction", { params: { relationType: "contradicts", probability: 0.8 } })
    ];
    const html = view(stateOf(items));
    const list = html.slice(html.indexOf('role="listbox"'), html.indexOf("data-inbox-resolved"));
    expect(list).not.toMatch(/\d\s?%/u);
    expect(list).toContain("data-confidence");
    // The selected item's detail still says the word with its number (journey J5 reads it there).
    const detail = html.slice(html.indexOf("data-inbox-detail"));
    expect(detail).toMatch(/medium confidence \(64%\)/u);
  });

  it("is not on a row that is no relation suggestion: a withdrawn connection, a duplicate, a Divergence", () => {
    const html = view(
      stateOf([
        item("withdrawn"),
        item("duplicate"),
        item("contradiction", { variant: "divergence" })
      ])
    );
    expect(html).not.toContain("data-confidence");
  });
});

describe("the risk glyph (gate U2)", () => {
  it("is the record's 3 / 2 / 1 bar meter beside its word, never a warning triangle", () => {
    const t = createTranslator("pt-BR");
    for (const [risk, bars] of [
      ["high", 3],
      ["medium", 2],
      ["low", 1]
    ] as const) {
      const html = renderToString(<RiskMark t={t} risk={risk} />);
      expect(html).toContain(`data-risk-bars="${bars}"`);
      expect(html).not.toContain("lucide");
    }
    expect(renderToString(<RiskMark t={t} risk="medium" />)).toContain("Risco médio");
  });
});

describe("the calibration samples in the Inbox (CALSAMP r2)", () => {
  const pt = createTranslator("pt-BR");
  const sample = (n: number, kind: "suggestion" | "contradiction"): InboxItem =>
    item(kind, {
      id: `${uuid(n)}:${uuid(n + 1)}`,
      risk: "low",
      variant: "sample",
      params:
        kind === "suggestion"
          ? { relationType: "supports", probability: null }
          : { relationType: "contradicts" },
      objects: [
        { kind: "note", id: uuid(n), title: `Nota ${n}` },
        { kind: "note", id: uuid(n + 1), title: `Nota ${n + 1}` }
      ]
    });
  // In the service's order: each risk, then the samples (ranked after every risk).
  const items = [
    item("contradiction", { id: uuid(80), risk: "high" }),
    item("suggestion", {
      id: uuid(81),
      risk: "low",
      params: { relationType: "related", probability: 0.4 }
    }),
    sample(90, "suggestion"),
    sample(92, "contradiction")
  ];

  it("closes the list with the samples' own group, each row wearing the tag (B1, B2)", () => {
    const html = view(stateOf(items), {}, "pt-BR");
    const groups = [...html.matchAll(/data-inbox-group="([a-z]+)"/gu)].map((match) => match[1]);
    expect(groups).toEqual(["high", "low", "sample"]);
    expect(html).toContain(pt("inbox.sampleGroup"));
    const list = html.slice(0, html.indexOf("data-inbox-detail"));
    expect(list.match(/data-sample-tag=""/gu)).toHaveLength(2);
  });

  it("shows a sample's detail with the tag and no risk, the contradiction's lines and the why line (B1, B4, B5)", () => {
    const state = stateOf(items, { type: "select", key: keyOf(items[3]!) } as InboxEvent);
    const html = view(state, { onOpenSampleSetting: noop }, "pt-BR");
    const detail = html.slice(html.indexOf("data-inbox-detail"));
    expect(detail).toContain('data-sample-tag=""');
    expect(detail).not.toContain(pt("inbox.risk.low"));
    expect(detail).toContain(pt("inbox.consequence.keepSampleContradiction"));
    expect(detail).toContain(pt("inbox.consequence.removeSampleContradiction"));
    expect(detail).toContain('data-sample-why=""');
    expect(detail).toContain("Ajustes › Avançado e diagnóstico</button>");
  });

  it("never ends the fitted list on a group's heading: it shows with a row of its group or not at all (r3)", () => {
    const { document } = parseHTML(
      `<html><body>${view(stateOf(items), {}, "pt-BR")}</body></html>`
    );
    const list = document.querySelector("ul")!;
    const scroller = list.parentElement!;
    // Rows 40 px tall, headings 24 px, stacked in order: their boxes as the layout would give them.
    let top = 0;
    const boxes: Array<{ heading: boolean; bottom: number }> = [];
    for (const li of Array.from(list.children) as HTMLElement[]) {
      const heading = li.hasAttribute("data-inbox-group");
      const height = heading ? 24 : 40;
      Object.defineProperties(li, {
        offsetTop: { value: top, configurable: true },
        offsetHeight: { value: height, configurable: true }
      });
      top += height;
      boxes.push({ heading, bottom: top });
    }
    const sampleHeading = boxes.findLastIndex((box) => box.heading);
    expect(sampleHeading).toBeGreaterThan(0);
    // The room ends just under the samples' heading, before its first row.
    const available = boxes[sampleHeading]!.bottom + 20;
    Object.defineProperties(scroller, {
      scrollHeight: { value: top, configurable: true },
      clientHeight: { value: available, configurable: true },
      scrollTop: { value: 0, writable: true, configurable: true }
    });
    const fitted = (stops: string) => {
      createWholeRows(scroller as unknown as WholeRowsElement, stops, () => available).fit();
      return (scroller as HTMLElement).style.maxHeight;
    };
    // Every li a stop: the list would end on the heading (the bug).
    expect(fitted("ul > li")).toBe(`${boxes[sampleHeading]!.bottom}px`);
    // The list's stops: it ends on the last row above the heading, which leaves with its group.
    expect(fitted(inboxListStops)).toBe(`${boxes[sampleHeading - 1]!.bottom}px`);
    expect(boxes[sampleHeading - 1]!.heading).toBe(false);
  });
});
