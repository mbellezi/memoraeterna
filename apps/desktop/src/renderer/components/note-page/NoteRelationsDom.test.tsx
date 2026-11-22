// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { NotePageRelation, RelationDetail, RelationDetailResult } from "@app/domain";

import { hoverCardOpenDelayMs } from "../ui/hover-card";
import { NoteRelations } from "./NoteRelations";
import { fixtureId, idleMore, relationItem } from "./note-page-fixtures";

const en = createTranslator("en");
const thisId = fixtureId(1);
const relation: NotePageRelation = relationItem({
  state: "suggested",
  band: "suggest",
  probability: 0.64,
  explanation: { text: "Both describe the same barrier.", writtenBy: "m" }
});
const otherId = relation.other.id;
const empty = { items: [], total: 0 };

let dom: TestDom;
let opened: string[];
let detailReads: unknown[];

const detail: RelationDetail = {
  id: relation.id,
  kind: "note",
  lo: thisId,
  hi: otherId,
  direction: "hi_to_lo",
  type: "supports",
  state: "suggested",
  confidence: "medium",
  probability: 0.64,
  decider: { key: "m", kind: "model" },
  ownerVerdictAt: null,
  passages: {
    lo: { sourceId: fixtureId(5), chunkId: fixtureId(6), excerpt: "Here.", anchor: "passage=x" },
    hi: { sourceId: fixtureId(7), chunkId: fixtureId(8), excerpt: "There.", anchor: "passage=y" }
  },
  explanation: "Both describe the same barrier.",
  writer: null,
  directionShown: true,
  otherPath: ["Memory", "Spacing"]
};

beforeEach(async () => {
  vi.useFakeTimers();
  opened = [];
  detailReads = [];
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    onAppEvent: () => () => undefined,
    objects: {
      resolveMany: (input: { addresses: string[] }) =>
        Promise.resolve({
          items: Object.fromEntries(
            input.addresses.map((address) => [
              address,
              {
                address,
                kind: "note",
                title: relation.other.title,
                status: "current",
                preview: "Preview.",
                updatedAt: "2026-11-03T09:12:00.000Z",
                path: [{ kind: "topic", id: fixtureId(9), title: "Memory" }]
              }
            ])
          ),
          missing: []
        }),
      relationDetail: (input: unknown): Promise<RelationDetailResult> => {
        detailReads.push(input);
        return Promise.resolve({ relations: [detail], missing: [] });
      }
    }
  };
});

afterEach(async () => {
  await dom.dispose();
  vi.useRealTimers();
});

async function mount(openCard: string | null = null, embedded = false) {
  await dom.render(
    <NoteRelations
      t={en}
      thisId={thisId}
      thisPrimary={null}
      relations={{ items: [relation], total: 1 }}
      withdrawn={empty}
      earlierVersions={empty}
      openCard={openCard}
      explanations={{}}
      reviews={{}}
      more={idleMore}
      withdrawnOpen={false}
      embedded={embedded}
      focusRequest={null}
      onCardEvent={() => undefined}
      onOpenNote={(id) => opened.push(id)}
      onRetryExplanation={() => undefined}
      onReview={() => undefined}
      onToggleWithdrawn={() => undefined}
      onFocusHandled={() => undefined}
      onShowMore={() => undefined}
    />
  );
}

const row = () =>
  dom.document.querySelector(`[data-relation-button="${relation.id}"]`) as HTMLElement;
const hoverCard = () => dom.document.querySelector('[data-card="relation"]');
const advance = (ms: number) => dom.act(() => void vi.advanceTimersByTime(ms));

describe("a relation row's hover card, on the real note relations", () => {
  it("shows the relation's card after 300 ms of keyboard focus on the row, read from this note", async () => {
    await mount();
    expect(hoverCard()).toBeNull();
    dom.focus(row());
    await advance(hoverCardOpenDelayMs - 1);
    expect(hoverCard()).toBeNull();
    expect(detailReads).toEqual([]);
    await advance(2);
    await advance(20);
    expect(hoverCard()?.getAttribute("data-state")).toBe("success");
    expect(detailReads).toEqual([{ relationIds: [relation.id], noteId: thisId }]);
    // The card says what the row's own card says: the kind, the sentence, both passages.
    const text = hoverCard()?.textContent ?? "";
    expect(text).toContain("Support");
    expect(text).toContain("Passage from the other note");
    expect(text).toContain("Both describe the same barrier.");
    expect(text.replaceAll(" ", " ")).toContain("supports this note");
  });

  it("shows it in the context panel's Connections too, where the row is the same", async () => {
    await mount(null, true);
    dom.focus(row());
    await advance(hoverCardOpenDelayMs + 40);
    await advance(20);
    expect(hoverCard()?.getAttribute("data-state")).toBe("success");
    expect(detailReads).toEqual([{ relationIds: [relation.id], noteId: thisId }]);
  });

  it("shows it after the same 300 ms of pointer hover", async () => {
    await mount();
    await dom.act(() => {
      row().dispatchEvent(new dom.window.Event("pointerover", { bubbles: true }));
    });
    await advance(hoverCardOpenDelayMs + 20);
    await advance(20);
    expect(hoverCard()).not.toBeNull();
  });

  it("closes with Esc, takes no focus and nests no link in the row's button", async () => {
    await mount();
    dom.focus(row());
    await advance(hoverCardOpenDelayMs + 40);
    expect(hoverCard()).not.toBeNull();
    expect(dom.document.activeElement).toBe(row());
    dom.key(dom.document.body, "Escape");
    await advance(20);
    expect(hoverCard()).toBeNull();
    // One interactive element: the row is its button, with no anchor inside it.
    expect(row().querySelector("a")).toBeNull();
    expect(row().tagName).toBe("BUTTON");
  });

  it("activating the row still opens the other note, once, as it always did", async () => {
    await mount();
    await dom.act(() => row().click());
    expect(opened).toEqual([otherId]);
    // Even with the card open over it.
    dom.focus(row());
    await advance(hoverCardOpenDelayMs + 40);
    await dom.act(() => row().click());
    expect(opened).toEqual([otherId, otherId]);
  });

  it("never shows two cards: while the row's own evidence card is open the hover card yields", async () => {
    await mount(relation.id);
    // The row's own card is open (the note page's state) and draws the same body.
    const own = dom.document.querySelector('[aria-label="Evidence for the relation: supports"]');
    expect(own?.querySelector("[data-relation-evidence]")).not.toBeNull();
    dom.focus(row());
    await advance(hoverCardOpenDelayMs + 40);
    expect(hoverCard()).toBeNull();
  });
});
