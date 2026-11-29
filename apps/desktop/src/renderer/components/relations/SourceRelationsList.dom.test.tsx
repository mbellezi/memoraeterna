// The DOM globals must exist before React loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceRelationView } from "@app/domain";
import { createTranslator } from "@app/i18n";

import { SourceRelationsList } from "./SourceRelationsList";

// Two findings of the owner's trial (2026-11-29) on a Source's related sources: a row's text cut at
// two lines could only be read whole by opening all the evidence, and Accept or Reject sent the page
// to its top.
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const relation = (n: number, over: Partial<SourceRelationView> = {}): SourceRelationView => ({
  id: uuid(600 + n),
  sourceItemId: uuid(1),
  targetSourceItemId: uuid(10 + n),
  relationType: "supports",
  sourceTitle: "Cities and shade",
  targetTitle: `Safe streets ${n}`,
  sourceIdea: null,
  targetIdea: null,
  explanation: null,
  writtenExplanation: null,
  importance: 0.82,
  confidence: 0.9,
  origin: "judged",
  supportCount: null,
  directed: true,
  suggested: true,
  status: "pending_review",
  current: true,
  evidence: [
    {
      id: uuid(100 + n),
      origin: "atomic_notes",
      sourceChunkId: uuid(200 + n),
      targetChunkId: uuid(300 + n),
      sourceSpanId: null,
      targetSpanId: null,
      sourceExcerpt: "Tree shade lowers the pavement's temperature.",
      targetExcerpt: "Shaded pavements stay in use for more hours.",
      sourceNoteId: uuid(400 + n),
      targetNoteId: uuid(500 + n),
      noteRelationId: null,
      current: true
    }
  ],
  updatedAt: "2026-11-20T10:00:00.000Z",
  ...over
});

let dom: TestDom;
const t = createTranslator("en");
const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const button = (label: string) =>
  [...dom.host.querySelectorAll("button")].find((node) => node.textContent?.trim() === label);

interface Api {
  listSourceRelations: ReturnType<typeof vi.fn>;
  reviewSourceRelation: ReturnType<typeof vi.fn>;
}
function mountApi(relations: SourceRelationView[]): Api {
  const api: Api = {
    listSourceRelations: vi.fn(() =>
      Promise.resolve({ relations, hasMore: false, total: relations.length })
    ),
    reviewSourceRelation: vi.fn(() => Promise.resolve(true))
  };
  (dom.window as unknown as { app: unknown }).app = {
    knowledge: {
      listSourceRelations: api.listSourceRelations,
      reviewSourceRelation: api.reviewSourceRelation
    },
    relations: { explainSource: vi.fn(), cancelExplainSource: vi.fn(() => Promise.resolve()) }
  };
  return api;
}

beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

describe("a row's excerpt cut at two lines", () => {
  /** A layout the test DOM lacks: every excerpt's text is taller than the two lines it is given. */
  function cutEveryExcerpt(cut: boolean) {
    const proto = (dom.window as unknown as { HTMLElement: { prototype: object } }).HTMLElement
      .prototype;
    Object.defineProperty(proto, "scrollHeight", {
      configurable: true,
      get: () => (cut ? 96 : 32)
    });
    Object.defineProperty(proto, "clientHeight", { configurable: true, get: () => 32 });
  }

  it("shows the whole text in place with the circled plus, the evidence still closed", async () => {
    mountApi([relation(0), relation(1)]);
    cutEveryExcerpt(true);
    await dom.render(<SourceRelationsList t={t} sourceItemId={uuid(1)} />);
    await settle();
    const first = dom.host.querySelectorAll("article")[0]!;
    const toggle = () => first.querySelector("[data-excerpt-toggle]") as HTMLElement;
    const excerpt = () => first.querySelector("[data-excerpt]")!;
    expect(dom.host.querySelectorAll("[data-excerpt-toggle]").length).toBe(2);
    expect(toggle().getAttribute("aria-label")).toBe(t("sourceRelations.excerptMore"));
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    expect(excerpt().getAttribute("class")).toContain("line-clamp-2");
    await dom.act(async () => toggle().click());
    expect(excerpt().getAttribute("class")).not.toContain("line-clamp-2");
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    expect(toggle().getAttribute("aria-label")).toBe(t("sourceRelations.excerptLess"));
    expect(first.querySelector("details")?.hasAttribute("open")).toBe(false);
    // Only that row opened; the minus puts the two lines back.
    const second = dom.host.querySelectorAll("article")[1]!;
    expect(second.querySelector("[data-excerpt]")!.getAttribute("class")).toContain("line-clamp-2");
    await dom.act(async () => toggle().click());
    expect(excerpt().getAttribute("class")).toContain("line-clamp-2");
  });

  it("draws no plus on a text that fits its two lines", async () => {
    mountApi([relation(0)]);
    cutEveryExcerpt(false);
    await dom.render(<SourceRelationsList t={t} sourceItemId={uuid(1)} />);
    await settle();
    expect(dom.host.querySelector("[data-excerpt]")).not.toBeNull();
    expect(dom.host.querySelector("[data-excerpt-toggle]")).toBeNull();
  });
});

describe("a decision made in the list", () => {
  it("re-reads in place: the rows stay on screen while the answer is on its way", async () => {
    const api = mountApi([relation(0), relation(1), relation(2)]);
    await dom.render(<SourceRelationsList t={t} sourceItemId={uuid(1)} />);
    await settle();
    expect(dom.host.querySelectorAll("article").length).toBe(3);
    // The read after the decision does not answer yet.
    let reread: (value: unknown) => void = () => undefined;
    api.listSourceRelations.mockImplementation(() => new Promise((resolve) => (reread = resolve)));
    await dom.act(async () => button(t("sourceRelations.accept"))?.click());
    await settle();
    expect(api.reviewSourceRelation).toHaveBeenCalledWith({
      id: uuid(600),
      status: "accepted",
      expectedUpdatedAt: "2026-11-20T10:00:00.000Z"
    });
    expect(api.listSourceRelations).toHaveBeenCalledTimes(2);
    // No loading line took the list's place: the page keeps its height, so its scroll position.
    expect(dom.host.querySelectorAll("article").length).toBe(3);
    expect(dom.host.querySelector('[role="status"]')).toBeNull();
    await dom.act(async () =>
      reread({
        relations: [
          relation(0, { status: "accepted", suggested: false }),
          relation(1),
          relation(2)
        ],
        hasMore: false,
        total: 3
      })
    );
    await settle();
    expect(dom.host.querySelectorAll("article").length).toBe(3);
    expect(dom.host.querySelectorAll("article")[0]!.textContent).toContain(
      t("sourceRelations.accepted")
    );
  });
});
