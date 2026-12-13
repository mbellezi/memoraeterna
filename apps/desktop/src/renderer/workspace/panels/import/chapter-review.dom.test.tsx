// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { divisionNotesLater } from "@app/domain";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../lib/fake-app-events";
import { writerFixtures } from "../../add/add-screen-fixtures";
import { chapterReviewHandoff } from "./chapter-review-handoff";
import { ImportPanelNext } from "./ImportPanelNext";
import { alienistaFile, sertoesStructure } from "./screen-fixtures";
import { StructureEditor } from "./StructureEditor";
import type { Division } from "./structure-model";

/**
 * A long file with chapters stops at its structure review instead of being imported at once, from
 * the panel's own default path and from a quick add's handoff; in the review each chapter's notes
 * are asked for now or kept for later (the chapter is made and indexed either way).
 */

const en = createTranslator("en");
let dom: TestDom;
type Answer = (args: never) => unknown;
let calls: Array<{ path: string; args: unknown }>;

beforeEach(() => {
  dom = createTestDom();
  calls = [];
  chapterReviewHandoff.reset();
});
afterEach(async () => {
  await dom.dispose();
  Reflect.deleteProperty(globalThis.window, "app");
});

/** `window.app.<area>.<method>(...)` answers from `answers`; a missing answer rejects. */
function installApp(answers: Record<string, unknown>) {
  const events = createFakeAppEvents();
  const app = new Proxy(
    { onAppEvent: events.api.onAppEvent },
    {
      get: (target, area: string) =>
        area in target
          ? target[area as keyof typeof target]
          : new Proxy(
              {},
              {
                get: (_, method: string) => (args: never) => {
                  const path = `${area}.${method}`;
                  calls.push({ path, args });
                  if (!(path in answers))
                    return Promise.reject(new Error(`no fixture for ${path}`));
                  const answer = answers[path];
                  return Promise.resolve(
                    typeof answer === "function" ? (answer as Answer)(args) : answer
                  );
                }
              }
            )
    }
  );
  (globalThis.window as unknown as { app: unknown }).app = app;
}

const settle = async (rounds = 3) => {
  for (let round = 0; round < rounds; round += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const text = () => dom.document.body.textContent ?? "";
const click = (element: Element) =>
  dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
const button = (label: string) =>
  [...dom.document.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(label)
  ) as HTMLButtonElement | undefined;
const called = (path: string) => calls.filter((call) => call.path === path);
const rows = () => [...dom.document.querySelectorAll('[role="treeitem"]')] as HTMLElement[];
const rowNamed = (title: string) => rows().find((row) => row.textContent?.includes(title))!;
const notesLine = () => dom.document.querySelector("[data-notes-line]");
const nextSentence = () => dom.document.querySelector("[data-structure-next]");

const storedResult = {
  sourceItemId: "root-1",
  documentId: null,
  ingestionRunId: null,
  jobId: null,
  batchId: null,
  structureId: "structure-1",
  requiresStructureReview: true,
  duplicate: false
};

function panelFixtures(overrides: Record<string, unknown> = {}) {
  return {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
    "ingestion.extractFileMetadata": alienistaFile,
    "ingestion.findDuplicate": null,
    "ingestion.chapterReview": { sourceType: "Book", units: 10 },
    "ingestion.previewFileStructure": sertoesStructure,
    ...overrides
  };
}

async function renderPanel(props: { autoChooseFile?: boolean; onSaved?: () => void } = {}) {
  await dom.render(
    <ImportPanelNext
      t={en}
      active
      metadataEnrichmentEnabled={false}
      onSaved={props.onSaved ?? vi.fn()}
      portal={false}
      autoChooseFile={props.autoChooseFile ?? false}
    />
  );
}

describe("a long file with chapters on the default path", () => {
  it("stops at the structure review, creating nothing, and imports as a book on the person's word", async () => {
    const importFile = vi.fn(() => storedResult);
    const confirmStructure = vi.fn(() => ({ batchId: "b-1", queued: [{ jobId: "j-1" }] }));
    installApp(
      panelFixtures({
        "ingestion.importFile": importFile,
        "ingestion.confirmStructure": confirmStructure
      })
    );
    const onSaved = vi.fn();
    await renderPanel({ autoChooseFile: true, onSaved });
    await settle(8);
    expect(text()).toContain("A terra");
    expect(importFile).not.toHaveBeenCalled();
    expect(called("ingestion.previewFileStructure")[0]!.args).toMatchObject({
      sourceType: "Book"
    });
    // The question it stopped for: whose notes the AI writes now. Every chapter, until told.
    expect(notesLine()?.textContent).toContain("Notes and connections now: 10 of 10 chapters");

    // The parts open folded here: a chapter of the main level is on screen.
    dom.key(rowNamed("Nota preliminar"), "n");
    await settle();
    expect(notesLine()?.textContent).toContain("9 of 10 chapters");
    expect(rowNamed("Nota preliminar").querySelector("[data-notes-later]")).toBeTruthy();
    expect(nextSentence()?.textContent).toContain("notes for 9 now, as Second brain; 1 without");

    await click(button("Import 10")!);
    await settle(6);
    expect(importFile).toHaveBeenCalledTimes(1);
    const request = (
      importFile.mock.calls[0] as unknown as [{ descriptor: { type: string; title: string } }]
    )[0];
    expect(request.descriptor.type).toBe("Book");
    expect(request.descriptor.title).toBe("O Alienista");
    const confirmed = (confirmStructure.mock.calls[0] as unknown as [{ divisions: Division[] }])[0];
    expect(confirmed.divisions.filter(divisionNotesLater).map((item) => item.title)).toEqual([
      "Nota preliminar"
    ]);
    expect(onSaved).toHaveBeenCalledWith("root-1", "import.status.queuedChildren");
  });

  it("goes on at once when main says the file is read whole", async () => {
    const importFile = vi.fn(() => ({ sourceItemId: "s-1", jobId: "j-1", duplicate: null }));
    installApp(
      panelFixtures({ "ingestion.chapterReview": null, "ingestion.importFile": importFile })
    );
    await renderPanel({ autoChooseFile: true });
    await settle(6);
    expect(importFile).toHaveBeenCalledTimes(1);
    expect(called("ingestion.previewFileStructure")).toHaveLength(0);
  });

  it("never asks of a file already in the Library: the import lands on it as before", async () => {
    const importFile = vi.fn(() => ({ sourceItemId: "s-9", jobId: null, duplicate: true }));
    installApp(
      panelFixtures({
        "ingestion.findDuplicate": { id: "s-9", title: "O Alienista" },
        "ingestion.importFile": importFile
      })
    );
    await renderPanel({ autoChooseFile: true });
    await settle(6);
    expect(called("ingestion.chapterReview")).toHaveLength(0);
    expect(importFile).toHaveBeenCalledTimes(1);
  });

  it("imports as before when the question cannot be asked", async () => {
    const importFile = vi.fn(() => ({ sourceItemId: "s-1", jobId: "j-1", duplicate: null }));
    installApp(
      panelFixtures({
        "ingestion.chapterReview": () => {
          throw new Error("unavailable");
        },
        "ingestion.importFile": importFile
      })
    );
    await renderPanel({ autoChooseFile: true });
    await settle(6);
    expect(importFile).toHaveBeenCalledTimes(1);
  });
});

describe("a quick add's file handed to the import panel", () => {
  const request = { file: alienistaFile, sourceType: "Book" as const };

  it("opens its review on the start page, asking main for the structure only", async () => {
    const importFile = vi.fn(() => storedResult);
    installApp(panelFixtures({ "ingestion.importFile": importFile }));
    await renderPanel();
    await settle(4);
    let outcome = "";
    await dom.act(() => void (outcome = chapterReviewHandoff.offer(request)));
    expect(outcome).toBe("taken");
    await settle(6);
    expect(text()).toContain("A terra");
    expect(called("ingestion.chapterReview")).toHaveLength(0);
    expect(importFile).not.toHaveBeenCalled();
    // A second file finds the review open: the panel is busy.
    expect(chapterReviewHandoff.offer(request)).toBe("busy");
  });

  it("is taken by the panel that mounts for it", async () => {
    installApp(panelFixtures());
    const refused = vi.fn();
    expect(chapterReviewHandoff.offer(request, refused)).toBe("waiting");
    await renderPanel();
    await settle(8);
    expect(text()).toContain("A terra");
    expect(refused).not.toHaveBeenCalled();
  });

  it("shows the file's details, never an import, when the structure cannot be read after all", async () => {
    const importFile = vi.fn(() => storedResult);
    installApp(
      panelFixtures({
        "ingestion.previewFileStructure": () => {
          throw new Error("gone");
        },
        "ingestion.importFile": importFile
      })
    );
    await renderPanel();
    await settle(4);
    await dom.act(() => void chapterReviewHandoff.offer(request));
    await settle(6);
    expect(importFile).not.toHaveBeenCalled();
    expect(button("Review structure") ?? button("Continue")).toBeTruthy();
  });
});

describe("each chapter's notes, now or later", () => {
  async function renderEditor(props: Partial<Parameters<typeof StructureEditor>[0]> = {}) {
    const onImport = vi.fn();
    await dom.render(
      <StructureEditor
        t={en}
        structure={sertoesStructure}
        // The part "A terra" opens on its chosen chapter, so its chapters are on screen.
        initialSelectedId={
          sertoesStructure.divisions.find((item) => item.title === "Preliminares")!.id
        }
        sourceTitle="Os sertões"
        modeName="Second brain"
        notesChoice
        onImport={onImport}
        {...props}
      />
    );
    return onImport;
  }
  const imported = (onImport: ReturnType<typeof vi.fn>) =>
    (onImport.mock.calls.at(-1) as unknown as [Division[]])[0];

  it("keeps every chapter for later at once, and asks for all of them again", async () => {
    const onImport = await renderEditor();
    expect(notesLine()?.getAttribute("data-notes-line")).toBe("all");
    expect(button("All now")!.disabled).toBe(true);
    await click(button("All later")!);
    expect(notesLine()?.textContent).toContain("0 of 10 chapters");
    expect(nextSentence()?.textContent).toContain("index them for search, without notes for now");
    expect(button("All later")!.disabled).toBe(true);
    await click(button("Import 10")!);
    // The same ten sources are made: the choice is about the notes only.
    expect(imported(onImport).filter(divisionNotesLater)).toHaveLength(10);
    await click(button("All now")!);
    expect(notesLine()?.getAttribute("data-notes-line")).toBe("all");
    expect(nextSentence()?.textContent).toContain("process them as Second brain");
  });

  it("asks for one kept chapter's notes again from its row, and undoes with ⌘Z", async () => {
    await renderEditor();
    dom.key(rowNamed("Capítulo II"), "n");
    await settle();
    const row = rowNamed("Capítulo II");
    expect(row.textContent).toContain("notes later");
    await click(
      [...row.querySelectorAll("button")].find((item) => item.textContent === "Notes now")!
    );
    expect(notesLine()?.getAttribute("data-notes-line")).toBe("all");
    dom.key(rowNamed("Capítulo II"), "z", { metaKey: true });
    await settle();
    expect(notesLine()?.textContent).toContain("9 of 10 chapters");
  });

  it("gives the choice to units only: a part and a skipped row take no N", async () => {
    await renderEditor();
    dom.key(rowNamed("A terra"), "n");
    dom.key(rowNamed("Fig. 3"), "n");
    await settle();
    expect(notesLine()?.getAttribute("data-notes-line")).toBe("all");
  });

  it("prices only what the AI reads now, and the searchable plan when it reads nothing", async () => {
    const asked: Array<{ text: string | null; none: boolean }> = [];
    await renderEditor({
      estimate: (now) => {
        asked.push(now);
        return <span data-cost="">cost</span>;
      }
    });
    // Every chapter now: the file's own size, as before the choice existed.
    expect(asked.at(-1)).toEqual({ text: null, none: false });
    dom.key(rowNamed("Capítulo II"), "n");
    await settle();
    const some = asked.at(-1)!;
    expect(some.none).toBe(false);
    expect(typeof some.text).toBe("string");
    await click(button("All later")!);
    expect(asked.at(-1)).toMatchObject({ text: "", none: true });
  });

  it("offers nothing when the import writes no notes", async () => {
    const onImport = await renderEditor({ notesChoice: false });
    expect(notesLine()).toBeNull();
    dom.key(rowNamed("Capítulo II"), "n");
    await settle();
    expect(text()).not.toContain("notes later");
    await click(button("Import 10")!);
    expect(imported(onImport).filter(divisionNotesLater)).toHaveLength(0);
  });
});
