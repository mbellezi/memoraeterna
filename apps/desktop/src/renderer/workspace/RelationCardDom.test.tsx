// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "./test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { RelationDetailInput, RelationDetailResult } from "@app/domain";

import { hoverCardOpenDelayMs } from "../components/ui/hover-card";
import { ObjectLink } from "./ObjectLink";
import type { PreviewBatcher, PreviewResult } from "./preview-batcher";
import {
  defaultRelationCard,
  relationCardAddress,
  relationCardIds,
  relationDetailAnswer,
  relationObjectOf,
  screenNow
} from "./relation-card-fixtures";

const pt = createTranslator("pt-BR");

let dom: TestDom;
let objectReads: Array<{ address: string; fresh: boolean }>;
let detailReads: RelationDetailInput[];
let emitChange: (event: unknown) => void;
let detailFails = false;

const ready: PreviewResult = { status: "ready", item: relationObjectOf(defaultRelationCard) };
const batcher: PreviewBatcher = {
  request(asked, options) {
    objectReads.push({ address: asked, fresh: options?.fresh === true });
    return Promise.resolve(ready);
  }
};
const readRelation = (input: RelationDetailInput): Promise<RelationDetailResult> => {
  detailReads.push(input);
  return detailFails
    ? Promise.reject(new Error("offline"))
    : Promise.resolve(relationDetailAnswer(defaultRelationCard, input, false));
};

beforeEach(async () => {
  vi.useFakeTimers();
  objectReads = [];
  detailReads = [];
  detailFails = false;
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    onAppEvent: (_type: string, handler: (event: unknown) => void) => {
      emitChange = handler;
      return () => undefined;
    }
  };
  await dom.render(
    <ObjectLink
      t={pt}
      address={relationCardAddress}
      onOpen={() => undefined}
      portal={false}
      batcher={batcher}
      readRelation={readRelation}
      relationFrom={relationCardIds.thisNote}
      now={screenNow}
    >
      a nota
    </ObjectLink>
  );
});

afterEach(async () => {
  await dom.dispose();
  vi.useRealTimers();
});

const link = () => dom.document.querySelector("a") as HTMLElement;
const card = () => dom.document.querySelector('[data-surface="object-card"]');
const advance = (ms: number) => dom.act(() => void vi.advanceTimersByTime(ms));

describe("the relation card, in the DOM", () => {
  it("opens after 300 ms of focus and then reads the note and the relation together, from this note", async () => {
    expect(card()).toBeNull();
    dom.focus(link());
    await advance(hoverCardOpenDelayMs - 1);
    expect(objectReads).toEqual([]);
    expect(detailReads).toEqual([]);
    await advance(2);
    await advance(20);
    expect(card()?.getAttribute("data-card")).toBe("relation");
    expect(card()?.getAttribute("data-state")).toBe("success");
    expect(objectReads).toEqual([{ address: relationCardAddress, fresh: false }]);
    expect(detailReads).toEqual([
      { relationIds: [relationCardIds.relation], noteId: relationCardIds.thisNote }
    ]);
    const group = dom.document.querySelector('[role="group"]');
    expect(group?.getAttribute("aria-label")).toBe("Prévia da conexão");
  });

  it("shows the failure and one way back when the relation cannot be read, and reads again on retry", async () => {
    detailFails = true;
    dom.focus(link());
    await advance(hoverCardOpenDelayMs + 20);
    expect(card()?.getAttribute("data-state")).toBe("error");
    detailFails = false;
    const retry = [...dom.document.querySelectorAll("button")].find((button) =>
      /Tentar de novo/u.test(button.textContent ?? "")
    ) as HTMLElement;
    await dom.act(() => retry.click());
    await advance(20);
    expect(card()?.getAttribute("data-state")).toBe("success");
    expect(objectReads.at(-1)).toEqual({ address: relationCardAddress, fresh: true });
  });

  it("reads again after the note changes, and keeps the card on screen if that read fails", async () => {
    dom.focus(link());
    await advance(hoverCardOpenDelayMs + 20);
    expect(card()?.getAttribute("data-state")).toBe("success");
    detailFails = true;
    await dom.act(() => {
      emitChange({
        type: "object.changed",
        refs: [{ kind: "note", id: relationCardIds.otherNote, change: "updated" }]
      });
    });
    await advance(20);
    expect(detailReads).toHaveLength(2);
    expect(card()?.getAttribute("data-state")).toBe("success");
  });

  it("closes with Esc and never takes the focus", async () => {
    dom.focus(link());
    await advance(hoverCardOpenDelayMs + 20);
    expect(card()).not.toBeNull();
    expect(dom.document.activeElement).toBe(link());
    expect(dom.document.querySelector("[aria-modal]")).toBeNull();
    dom.key(dom.document.body, "Escape");
    await advance(20);
    expect(card()).toBeNull();
    expect(dom.document.activeElement).toBe(link());
  });
});
