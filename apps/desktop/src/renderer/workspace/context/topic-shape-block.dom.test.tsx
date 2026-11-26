// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, type TestDom } from "../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { TopicShapeWarning } from "@app/domain";

import { defaultDiffInput } from "../../components/viz/alluvial/__fixtures__/alluvial-screen-fixtures";
import { toTopicDiff } from "../../components/viz/__fixtures__/diff-fixtures";
import { sample, sampleShape, shapeId } from "../destinations/map/shape/shape-fixtures";
import { formatView } from "../route";
import { TopicShapeBlock } from "./topic-shape-block";

// The topic panel's pending structure change (F6 T215, chain link 2): one line with the impact
// numbers and the way to the Inbox's review items, read only when the shape names one.

const pt = createTranslator("pt-BR");
let dom: TestDom;
const shape = vi.fn();
const diff = vi.fn();
const opened: string[] = [];
const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const topicId = shapeId(sample.memory);
const proposal = toTopicDiff(defaultDiffInput("pt-BR"));

const pendingOn = (changeSetId: string | null, pendingReview = true): TopicShapeWarning => ({
  topicId,
  code: "pending-review",
  params: { origin: "rebalance", risk: "high", titleKey: "topics.changeSets.proposal" },
  changeSetId,
  pendingReview
});

beforeEach(() => {
  shape.mockReset();
  diff.mockReset();
  opened.length = 0;
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    topics: { shape },
    changes: { diff },
    onAppEvent: () => () => undefined
  };
});

afterEach(async () => {
  await dom.dispose();
});

const view = () => (
  <TopicShapeBlock
    t={pt}
    id={topicId}
    active
    address={`memora://topic/${topicId}`}
    treeAddress={formatView({ view: "map", lens: "shape", scope: { kind: "topic", id: topicId } })}
    onOpen={(address) => void opened.push(address)}
  />
);
const pending = () => dom.document.querySelector("[data-topic-shape-pending]");

describe("the topic panel's pending structure change", () => {
  it("says it in one line with the impact numbers and opens the Inbox's review items", async () => {
    shape.mockResolvedValue(sampleShape({ warnings: [pendingOn(proposal.summary.id)] }));
    diff.mockResolvedValue(proposal);
    await dom.render(view());
    await settle();
    expect(diff).toHaveBeenCalledWith({
      kind: "topic",
      id: proposal.summary.id,
      includeSiblings: true
    });
    const text = (pending()?.textContent ?? "").replace(/\s/gu, " ");
    expect(text).toContain("Uma reorganização espera por você");
    expect(text).toContain(
      "64 notas ganham caminho novo: 33 trocam de tópico e 31 só acompanham um tópico renomeado · 0 conexões perdidas"
    );
    const link = [...(pending()?.querySelectorAll("button") ?? [])].find(
      (button) => button.textContent === "Ver na Caixa de entrada"
    ) as HTMLButtonElement;
    await dom.act(() => link.click());
    expect(opened).toEqual([formatView({ view: "inbox", kind: "review" })]);
  });

  it("keeps the lead and the link when the diff cannot be read", async () => {
    shape.mockResolvedValue(sampleShape({ warnings: [pendingOn(proposal.summary.id)] }));
    diff.mockRejectedValue(new Error("gone"));
    await dom.render(view());
    await settle();
    expect(pending()?.textContent).toContain("Uma reorganização espera por você");
    expect(pending()?.textContent).not.toContain("conexões perdidas");
    expect(pending()?.querySelector("button")).toBeTruthy();
  });

  it("shows nothing and reads no diff without a change waiting for review", async () => {
    shape.mockResolvedValue(
      sampleShape({ warnings: [pendingOn(null, false), pendingOn(proposal.summary.id, false)] })
    );
    await dom.render(view());
    await settle();
    expect(dom.document.querySelector("[data-topic-shape]")).toBeTruthy();
    expect(pending()).toBeNull();
    expect(diff).not.toHaveBeenCalled();
  });

  it("says under its rows what the bar and the fill mean (T233 V2 round 2)", async () => {
    shape.mockResolvedValue(sampleShape({ warnings: [] }));
    await dom.render(view());
    await settle();
    expect(dom.document.querySelector("[data-topic-shape-key]")?.textContent).toBe(
      pt("map.shape.panel.key")
    );
  });
});
