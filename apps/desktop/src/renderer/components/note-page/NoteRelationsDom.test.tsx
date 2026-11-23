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
  // A fixed "now", the day after the fixture's explanation was written: "yesterday" must not depend on the calendar.
  vi.useFakeTimers({ now: new Date(2026, 10, 22, 10, 0) });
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

async function mount(
  openCard: string | null = null,
  embedded = false,
  shown: NotePageRelation[] = [relation]
) {
  await dom.render(
    <NoteRelations
      t={en}
      thisId={thisId}
      thisPrimary={null}
      relations={{ items: shown, total: shown.length }}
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

  it("reads the detail again and lets the row win meanwhile: Keep says 'You decided', not 'The Gardener suggested'", async () => {
    await mount(relation.id);
    await advance(20);
    expect(words()).toContain("The Gardener suggested");
    expect(words()).toContain("medium confidence (64%)");
    // The owner presses Keep: the row is kept. The next read is on its way and not yet answered.
    let answer: (result: RelationDetailResult) => void = () => undefined;
    const app = (dom.window as unknown as { app: { objects: { relationDetail: unknown } } }).app;
    app.objects.relationDetail = (input: unknown) => {
      detailReads.push(input);
      return new Promise<RelationDetailResult>((resolve) => {
        answer = resolve;
      });
    };
    const kept: NotePageRelation = { ...relation, state: "kept" };
    await mount(relation.id, false, [kept]);
    await advance(20);
    expect(detailReads).toHaveLength(2);
    // The old detail (suggested, 64%) does not beat what the person just did.
    expect(words()).toContain("You decided");
    expect(words()).not.toContain("The Gardener suggested");
    expect(words()).not.toContain("confidence");
    // The new detail agrees and changes nothing.
    await dom.act(() =>
      answer({
        relations: [
          { ...detail, state: "kept", ownerVerdictAt: new Date(2026, 10, 22).toISOString() }
        ],
        missing: []
      })
    );
    await advance(20);
    expect(words()).toContain("You decided");
    expect(words()).not.toContain("The Gardener suggested");
  });

  it("says the direction the owner chose on Keep, never 'not recorded' beside 'set by you'", async () => {
    const undirected: NotePageRelation = {
      ...relation,
      direction: "unknown",
      directionSource: null
    };
    const unknownDetail: RelationDetail = {
      ...detail,
      direction: "unknown",
      directionShown: false
    };
    const app = (dom.window as unknown as { app: { objects: { relationDetail: unknown } } }).app;
    app.objects.relationDetail = (input: unknown) => {
      detailReads.push(input);
      return Promise.resolve({ relations: [unknownDetail], missing: [] });
    };
    await mount(relation.id, false, [undirected]);
    await advance(20);
    expect(words().replaceAll("\u00a0", " ")).toContain("the direction was not recorded");
    // Keep with a direction chosen: the row is kept, directed, and says who gave the direction.
    // The next read is on its way; until it answers the row's direction wins over the old detail.
    let answer: (result: RelationDetailResult) => void = () => undefined;
    app.objects.relationDetail = (input: unknown) => {
      detailReads.push(input);
      return new Promise<RelationDetailResult>((resolve) => {
        answer = resolve;
      });
    };
    const chosen: NotePageRelation = {
      ...relation,
      state: "kept",
      direction: "outgoing",
      directionSource: "owner"
    };
    await mount(relation.id, false, [chosen]);
    await advance(20);
    const pending = words().replaceAll("\u00a0", " ");
    expect(pending).toContain("direction set by you");
    expect(pending).not.toContain("was not recorded");
    expect(pending).toContain("This note supports");
    // The new detail agrees: the direction is shown, owner-decided.
    await dom.act(() =>
      answer({
        relations: [
          {
            ...detail,
            state: "kept",
            direction: "lo_to_hi",
            directionShown: true,
            ownerVerdictAt: new Date(2026, 10, 22).toISOString()
          }
        ],
        missing: []
      })
    );
    await advance(20);
    const text = words().replaceAll("\u00a0", " ");
    expect(text).toContain("direction set by you");
    expect(text).not.toContain("was not recorded");
    expect(text).toContain("This note supports");
  });

  it("closes the card with the relation when the owner removes it", async () => {
    await mount(relation.id);
    await advance(20);
    expect(ownCard()).not.toBeNull();
    await mount(relation.id, false, []);
    await advance(20);
    expect(ownCard()).toBeNull();
    expect(row()).toBeNull();
  });
});
