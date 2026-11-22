// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { NotePageRelation, RelationDetail, RelationDetailResult } from "@app/domain";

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
  writer: { kind: "local", model: "m", writtenAt: new Date(2026, 10, 21, 23, 14).toISOString() },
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
const ownCard = () =>
  dom.document.querySelector(
    '[aria-label="Evidence for the relation: supports"]'
  ) as HTMLElement | null;
const hoverCard = () => dom.document.querySelector('[data-card="relation"]');
const advance = (ms: number) => dom.act(() => void vi.advanceTimersByTime(ms));
const words = () => (ownCard()?.textContent ?? "").replaceAll("\u00a0", " ");

describe("a relation row's own card, on the real note relations", () => {
  it("draws the shared body at once from what the row knows, then reads the detail from this note", async () => {
    await mount(relation.id);
    expect(ownCard()?.querySelector("[data-relation-evidence]")).not.toBeNull();
    // The detail is read when the card opens, from this note.
    expect(detailReads).toEqual([{ relationIds: [relation.id], noteId: thisId }]);
    await advance(20);
    // The row's own words (its source line) stay, and the detail's arrive: where it goes, who wrote
    // the explanation and when, the percentage.
    const text = words();
    expect(text).toContain("Go to");
    expect(text).toContain("Memory");
    expect(text).toContain("Explanation written by the local AI · yesterday");
    expect(text).toContain("medium confidence (64%)");
    expect(text).toContain("Spacing handbook · passage 5");
    expect(text).toContain("The Gardener suggested");
    expect(text).toContain("Passage from the other note");
    // The row's card wears the Enter key it can honour, and no Space it cannot.
    expect(text).toContain("open beside");
    expect(text).not.toContain("peek");
  });

  it("keeps what the row knows on screen when the detail cannot be read", async () => {
    const original = (dom.window as unknown as { app: { objects: { relationDetail: unknown } } })
      .app;
    original.objects.relationDetail = () => Promise.reject(new Error("offline"));
    await mount(relation.id);
    await advance(20);
    const text = words();
    expect(text).toContain("Passage from the other note");
    expect(text).toContain("medium confidence (64%)");
    expect(text).not.toContain("Go to");
  });

  it("says where it goes from the panel's own path when the detail cannot be read", async () => {
    const app = (dom.window as unknown as { app: { objects: { relationDetail: unknown } } }).app;
    app.objects.relationDetail = () => Promise.reject(new Error("offline"));
    await mount(relation.id, true);
    await advance(20);
    expect(words()).toContain("Go to");
    expect(words()).toContain("Memory");
  });

  it("has no second card around the row: focus or hover reads nothing and shows no hover card", async () => {
    await mount();
    dom.focus(row());
    await advance(400);
    await dom.act(() => {
      row().dispatchEvent(new dom.window.Event("pointerover", { bubbles: true }));
    });
    await advance(400);
    expect(hoverCard()).toBeNull();
    expect(detailReads).toEqual([]);
    expect(row().tagName).toBe("BUTTON");
    expect(row().querySelector("a")).toBeNull();
  });

  it("activating the row still opens the other note, once, as it always did", async () => {
    await mount();
    await dom.act(() => row().click());
    expect(opened).toEqual([otherId]);
    await mount(relation.id);
    await dom.act(() => row().click());
    expect(opened).toEqual([otherId, otherId]);
  });
});
