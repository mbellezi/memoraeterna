// The DOM globals must exist before React loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotePage } from "@app/domain";
import { createTranslator } from "@app/i18n";

import { notePage, relationItem } from "../../../../components/note-page/note-page-fixtures";
import { branchNotes, branchTopics, sampleBranch } from "./branch-fixtures";
import { buildBranchModel } from "./branch-model";
import { BranchReadout } from "./BranchReadout";
import { noteConnections } from "./branch-words";
import { connectionDetail, createNotePageCache } from "./note-details";

const en = createTranslator("en");
const scope = { kind: "topic", id: branchTopics.fermentation } as const;
const model = buildBranchModel(sampleBranch(), { scope, colourDepth: 1, t: en });
const acid = branchNotes.acid.id;
const edges = noteConnections(model, acid).map((entry) => entry.edge.id);

/** The acid note's page: a summary, a longer text, and its three connections in three states. */
const page = (overrides: Partial<NotePage["note"]> = {}): NotePage => {
  const base = notePage();
  return {
    ...base,
    note: {
      ...base.note,
      id: acid,
      ideaStatement: "Lactic acid keeps pathogens out of a ferment.",
      bodyMarkdown: "Lactic acid lowers the pH.\n\nBelow 4.6 most pathogens stop growing.",
      ...overrides
    },
    relations: {
      total: 3,
      items: [
        relationItem({
          id: edges[0]!,
          state: "suggested",
          probability: 0.99,
          explanation: { text: "Both notes describe the acid's protective effect.", writtenBy: "m" }
        }),
        relationItem({ id: edges[1]!, state: "kept" }),
        relationItem({ id: edges[2]!, state: "applied" })
      ]
    }
  };
};

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
const readout = (readNote: (id: string) => Promise<NotePage | null>, pointed = false) => (
  <BranchReadout
    t={en}
    model={model}
    item={{ type: "node", id: acid }}
    onSelect={() => undefined}
    onOpenNote={() => undefined}
    pointed={pointed}
    readNote={readNote}
  />
);

describe("the chosen note's summary, text and connections (the owner's request of 2026-12-03)", () => {
  it("reads the note once and shows its summary and text above its connections", async () => {
    const read = vi.fn(() => Promise.resolve(page()));
    await dom.render(readout(read));
    expect(dom.host.querySelector("[data-note-details=loading]")).not.toBeNull();
    await settle();
    expect(read).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledWith(acid);
    const details = dom.host.querySelector("[data-note-details=ready]")!;
    expect(details.textContent).toContain(en("mapRelations.readout.note.summary"));
    expect(details.textContent).toContain("Lactic acid keeps pathogens out of a ferment.");
    expect(details.textContent).toContain(en("mapRelations.readout.note.text"));
    expect(details.textContent).toContain("Below 4.6 most pathogens stop growing.");
    // Above the connections: the room the table had.
    const text = dom.host.textContent ?? "";
    expect(text.indexOf("Lactic acid keeps")).toBeLessThan(
      text.indexOf(en("mapRelations.readout.connectionsOf"))
    );
  });

  it("says each connection's state and its explanation, in little room", async () => {
    await dom.render(readout(() => Promise.resolve(page())));
    await settle();
    const text = dom.host.textContent ?? "";
    expect(text).toContain(en("contextPanel.connections.meta.confidenceHigh"));
    expect(text).toContain(en("mapRelations.readout.note.kept"));
    const detail = dom.host.querySelector("[data-readout-detail]")!;
    expect(detail.textContent).toBe("Both notes describe the acid's protective effect.");
    expect(detail.getAttribute("title")).toBe(detail.textContent);
    expect(detail.className).toContain("line-clamp-2");
    expect(dom.host.querySelectorAll("[data-readout-detail]")).toHaveLength(1);
  });

  it("shows no Text section when the text says only the summary", async () => {
    const same = "Lactic acid keeps pathogens out of a ferment.";
    await dom.render(
      readout(() => Promise.resolve(page({ ideaStatement: same, bodyMarkdown: same })))
    );
    await settle();
    const details = dom.host.querySelector("[data-note-details=ready]")!;
    expect(details.textContent).not.toContain(en("mapRelations.readout.note.text"));
  });

  it("says a failed read with a retry, and keeps the connections it had", async () => {
    const read = vi
      .fn<(id: string) => Promise<NotePage | null>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(page());
    await dom.render(readout(read));
    await settle();
    const failed = dom.host.querySelector("[data-note-details=failed]")!;
    expect(failed.textContent).toContain(en("mapRelations.readout.note.failed"));
    expect(dom.host.textContent).toContain(en("mapRelations.readout.connectionsOf"));
    const retry = [...failed.querySelectorAll("button")].find(
      (button) => button.textContent === en("ui.retry")
    )!;
    await dom.act(() => void retry.click());
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(dom.host.querySelector("[data-note-details=ready]")).not.toBeNull();
  });

  it("shows nothing more for a note that is gone", async () => {
    await dom.render(readout(() => Promise.resolve(null)));
    await settle();
    expect(dom.host.querySelector("[data-note-details]")).toBeNull();
    expect(dom.host.textContent).toContain(en("mapRelations.readout.connectionsOf"));
  });

  it("reads a note only pointed at once the pointer rests, and none it passed over", async () => {
    const read = vi.fn(() => Promise.resolve(page()));
    await dom.render(readout(read, true));
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    expect(read).not.toHaveBeenCalled();
    await dom.render(<div />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
    expect(read).not.toHaveBeenCalled();
    await dom.render(readout(read, true));
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 200)));
    expect(read).toHaveBeenCalledOnce();
  });
});

describe("a connection's words from its page", () => {
  it("says a suggestion with its confidence, an unknown one as a suggestion, a kept one as kept", () => {
    const suggested = (probability: number | null) =>
      connectionDetail(en, relationItem({ state: "suggested", probability }), acid)!.state;
    expect(suggested(0.99)).toBe(
      `${en("mapRelationsTable.suggested")} · ${en("contextPanel.connections.meta.confidenceHigh")}`
    );
    expect(suggested(null)).toBe(en("mapRelationsTable.suggested"));
    expect(connectionDetail(en, relationItem({ state: "kept" }), acid)!.state).toBe(
      en("mapRelations.readout.note.kept")
    );
    expect(connectionDetail(en, relationItem({ state: "applied" }), acid)!.state).toBeNull();
    expect(connectionDetail(en, undefined, acid)).toBeNull();
  });

  it("gives the explanation whole and trimmed, and none for a blank one", () => {
    const explained = (text: string) =>
      connectionDetail(en, relationItem({ explanation: { text, writtenBy: null } }), acid)!
        .explanation;
    expect(explained("  Both say the same.  ")).toBe("Both say the same.");
    expect(explained("   ")).toBeNull();
  });

  it("says the notes an explanation names in words, never a tag or an ID (the owner's finding)", () => {
    const other = relationItem().other;
    const text = `<note-ref id="${acid}" /> supports <note-ref id="${other.id.toUpperCase()}"/> and <note-ref id="00000000-0000-4000-8000-000000000999" />.`;
    const words = connectionDetail(
      en,
      relationItem({ explanation: { text, writtenBy: null } }),
      acid
    )!.explanation!;
    expect(words).not.toContain("<note-ref");
    expect(words).not.toContain(acid);
    expect(words).not.toContain(other.id);
    expect(words).toBe(
      `${en("notePage.card.thisNoteSubject")} supports ${en("notePage.card.quoted", { values: { text: other.title } })} and ${en("notePage.relations.otherNote")}.`
    );
  });

  it("keeps the latest pages, dropping the oldest past its size", () => {
    const cache = createNotePageCache(2);
    cache.set("a", null);
    cache.set("b", null);
    cache.set("c", null);
    expect(cache.has("a")).toBe(false);
    expect(cache.has("b") && cache.has("c")).toBe(true);
  });
});
