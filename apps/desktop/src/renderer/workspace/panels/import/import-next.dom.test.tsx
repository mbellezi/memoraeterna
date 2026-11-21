// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { createTranslator } from "@app/i18n";

import type { FileStructurePreview } from "../../../../shared/ipc";
import { createFakeAppEvents } from "../../../lib/fake-app-events";
import { descriptorFromFile } from "../../add/add-descriptor";
import { planOfMode } from "../../add/add-model";
import { writerFixtures } from "../../add/add-screen-fixtures";
import { sourceFixture } from "../source/source-panel-fixtures";
import { Composer } from "./Composer";
import { PartsEditor, type ManualPart } from "./ComposerParts";
import { ImportHost } from "./ImportHost";
import { ImportPanelNext } from "./ImportPanelNext";
import { reviewStructureStorageKey } from "./import-options";
import { MoreOptions } from "./MoreOptions";
import { SourceEditForm } from "./SourceEditForm";
import { StructureEditor } from "./StructureEditor";
import {
  alienistaFile,
  brasCubasRecord,
  sertoesStructure,
  sertoesWithProblem
} from "./screen-fixtures";

/**
 * The rebuilt import in a real DOM over a fake `window.app`: the default path imports what the
 * old one did (byte for byte), a file that cannot be read shows the panel's own state, the
 * structure editor answers its keys, and the source edit form counts, saves and blocks.
 */

const en = createTranslator("en");
let dom: TestDom;
type Answer = (args: never) => unknown;
let calls: Array<{ path: string; args: unknown }>;

beforeEach(() => {
  dom = createTestDom();
  calls = [];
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
                  try {
                    return Promise.resolve(
                      typeof answer === "function" ? (answer as Answer)(args) : answer
                    );
                  } catch (error) {
                    return Promise.reject(error);
                  }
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
const propsOf = (element: Element) => {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
  return (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    key ?? ""
  ]!;
};
const type = (input: Element, value: string) =>
  dom.act(() => propsOf(input).onChange?.({ target: { value }, currentTarget: { value } }));
const called = (path: string) => calls.filter((call) => call.path === path);

describe("the new import's default path", () => {
  it("imports the chosen file with the descriptor the old path made, and does not stop", async () => {
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] },
      "ingestion.extractFileMetadata": alienistaFile,
      "ingestion.importFile": { sourceItemId: "s-1", jobId: "j-1", duplicate: null }
    });
    const onSaved = vi.fn();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled
        onSaved={onSaved}
        portal={false}
        autoChooseFile
      />
    );
    await settle(5);
    const [importCall] = called("ingestion.importFile");
    expect(importCall, "the import started on the choice").toBeTruthy();
    const request = importCall!.args as { descriptor: unknown; duplicatePolicy: string };
    // Byte equality with the old default path's descriptor (T202's descriptor rule).
    expect(JSON.stringify(request.descriptor)).toBe(
      JSON.stringify(descriptorFromFile(alienistaFile))
    );
    expect(request.duplicatePolicy).toBe("ignore");
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0]![0]).toBe("s-1");
  });

  it.each([
    ["errors.ingestion.noText", "empty", "No readable text"],
    ["pdf: bad xref", "error", "Damaged file"]
  ])(
    "shows a file it cannot read (%s) as the panel's own %s state",
    async (message, state, line) => {
      installApp({
        ...writerFixtures(true),
        "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] },
        "ingestion.extractFileMetadata": () => {
          throw new Error(message);
        }
      });
      const onState = vi.fn();
      await dom.render(
        <ImportHost
          t={en}
          address="memora://import"
          active
          onState={onState}
          onOpen={vi.fn()}
          portal={false}
          autoChooseFile
        />
      );
      await settle(5);
      expect(onState).toHaveBeenLastCalledWith(state);
      expect(text()).toContain(line);
      expect(text()).toContain("Nothing was created and the original file did not change.");
      expect(called("ingestion.importFile")).toHaveLength(0);
    }
  );

  it("opens straight on the composer for an initial kind (the Add menu's note)", async () => {
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] }
    });
    const onDirtyChange = vi.fn();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        initialKind="PersonalNote"
        onSaved={vi.fn()}
        onDirtyChange={onDirtyChange}
        portal={false}
      />
    );
    await settle();
    const title = dom.document.querySelector('input[placeholder="Title (follows the first line)"]');
    expect(title, "the composer's title").toBeTruthy();
    expect(text()).not.toContain("Drop a file here");
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    await type(title!, "Aula 7");
    await settle();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });
});

describe("the structure editor's keys", () => {
  const prelimId = sertoesStructure.divisions.find((item) => item.title === "Preliminares")!.id;
  async function renderEditor(
    onImport = vi.fn(),
    structure: FileStructurePreview = sertoesStructure
  ) {
    await dom.render(
      <StructureEditor
        t={en}
        structure={structure}
        initialSelectedId={prelimId}
        sourceTitle="Os sertões"
        modeName="Second brain"
        onImport={onImport}
      />
    );
    return onImport;
  }
  const rows = () => [...dom.document.querySelectorAll('[role="treeitem"]')] as HTMLElement[];
  const rowNamed = (title: string) => rows().find((row) => row.textContent?.includes(title))!;
  const titles = () =>
    rows().map((row) => row.querySelector("[data-row-title]")?.textContent ?? row.textContent);

  it("moves a row among its siblings with ⌘↓ and undoes it with ⌘Z", async () => {
    const onImport = await renderEditor();
    const before = titles();
    dom.key(rowNamed("Preliminares"), "ArrowDown", { metaKey: true });
    await settle();
    const after = titles();
    expect(after.findIndex((title) => title?.includes("Preliminares"))).toBe(
      before.findIndex((title) => title?.includes("Preliminares")) + 1
    );
    dom.key(rowNamed("Preliminares"), "z", { metaKey: true });
    await settle();
    expect(titles()).toEqual(before);
    // ⌘↵ imports what the list holds.
    dom.key(rowNamed("Preliminares"), "Enter", { metaKey: true });
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it("skips and includes a row with Space, and starts a rename with Enter", async () => {
    await renderEditor();
    expect(text()).toContain("10 chapters to create · 1 skipped");
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    expect(text()).toContain("9 chapters to create · 2 skipped");
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    expect(text()).toContain("10 chapters to create · 1 skipped");
    dom.key(rowNamed("Capítulo III"), "Enter");
    await settle();
    expect(dom.document.querySelector('input[aria-label="Row title"]')).toBeTruthy();
  });

  it("walks the rows with the arrows and folds a part with ←", async () => {
    await renderEditor();
    const count = rows().length;
    dom.key(rowNamed("A terra"), "ArrowLeft");
    await settle();
    expect(rows()).toHaveLength(count - 5);
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    expect(rows()).toHaveLength(count);
  });

  it("names the overlap on its row, reaches it from the banner, and fixes it to start after the part", async () => {
    const onImport = vi.fn();
    await renderEditor(onImport, sertoesWithProblem);
    expect(text()).toContain("Fix 1 problem in the structure before importing.");
    expect(text()).toContain("Starts on p. 590, inside “A luta” (233–597).");
    // The import waits for the fix: ⌘↵ does nothing while a problem blocks it.
    dom.key(rowNamed("Preliminares"), "Enter", { metaKey: true });
    expect(onImport).not.toHaveBeenCalled();
    await click(button("Show")!);
    expect(dom.document.activeElement?.textContent).toContain("Notas à 2ª edição");
    await click(button("Start on p. 598")!);
    await settle();
    expect(text()).not.toContain("Fix 1 problem");
    expect(text()).toContain("fixed");
    dom.key(rowNamed("Preliminares"), "Enter", { metaKey: true });
    expect(onImport).toHaveBeenCalledTimes(1);
    const notes = (onImport.mock.calls[0]![0] as Array<{ title: string; startPage?: number }>).find(
      (item) => item.title === "Notas à 2ª edição"
    );
    expect(notes?.startPage).toBe(598);
  });
});

describe("the source edit form", () => {
  const source = sourceFixture(Date.parse("2026-11-20T12:00:00Z"));

  async function renderForm(
    answers: Record<string, unknown>,
    props: Partial<Parameters<typeof SourceEditForm>[0]> = {}
  ) {
    installApp(answers);
    const onSaved = vi.fn();
    const onDirtyChange = vi.fn();
    await dom.render(
      <SourceEditForm
        t={en}
        source={source}
        onSaved={onSaved}
        onDirtyChange={onDirtyChange}
        {...props}
      />
    );
    await settle();
    return { onSaved, onDirtyChange };
  }
  const titleInput = () => dom.document.getElementById("edit-title")!;

  it("counts the changed fields, saves them against the version opened, and is clean after", async () => {
    const editSource = vi.fn(() => ({ sourceItemId: source.id }));
    const { onSaved, onDirtyChange } = await renderForm({ "ingestion.editSource": editSource });
    expect(text()).toContain("No changes");
    expect(button("Save changes")!.disabled).toBe(true);
    await type(titleInput(), `${source.title} (revised)`);
    expect(text()).toContain("1 unsaved change: title");
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    await click(button("Save changes")!);
    await settle();
    expect(editSource).toHaveBeenCalledTimes(1);
    const request = (editSource.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(request.expectedUpdatedAt).toBe(source.updatedAt);
    expect(request.sourceItemId).toBe(source.id);
    expect((request.descriptor as { title: string }).title).toBe(`${source.title} (revised)`);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(onSaved).toHaveBeenCalledWith(source.id);
  });

  it("keeps the changes and offers three ways out when the source changed meanwhile", async () => {
    await renderForm({
      "ingestion.editSource": () => {
        throw new Error("sourceWorkspace.conflict");
      }
    });
    await type(titleInput(), "Another title");
    await click(button("Save changes")!);
    await settle();
    expect(text()).toContain("This source changed since you opened it.");
    expect(text()).toContain("To save, choose one of the three options above.");
    expect(button("Reload and keep my changes")).toBeTruthy();
    expect(button("Copy my text")).toBeTruthy();
    expect(button("Discard my changes")).toBeTruthy();
    expect(button("Save changes")!.disabled).toBe(true);
    expect((titleInput() as HTMLInputElement).value).toBe("Another title");
  });

  it("is read-only while the source generates notes, the reason first", async () => {
    await renderForm({}, { initialBlock: "processing" });
    expect(text()).toContain("This source is generating notes.");
    expect(propsOf(titleInput()).readOnly).toBe(true);
    expect(button("Save changes")?.disabled ?? true).toBe(true);
  });
});

describe("the import options", () => {
  it("asks in the confirm dialog before removing a saved plan (no window.confirm)", async () => {
    const plans = [{ id: "p-1", name: "Books: search only", requestedStages: ["chunking"] }];
    const updateApp = vi.fn((update: { processingPresets: unknown[] }) => ({
      processingPresets: update.processingPresets
    }));
    installApp({
      "settings.getApp": { processingPresets: plans },
      "settings.updateApp": updateApp
    });
    // Radix's checkbox asks whether it sits in a form; linkedom has no form element class.
    const globals = globalThis as unknown as Record<string, unknown>;
    globals.HTMLFormElement ??= class {};
    const confirm = vi.fn(() => true);
    (globalThis.window as unknown as { confirm: unknown }).confirm = confirm;
    await dom.render(
      <MoreOptions
        t={en}
        mode="secondBrain"
        writerRouteReady
        onMode={vi.fn()}
        reviewStructure={false}
        onReviewStructure={vi.fn()}
        customPlan={null}
        onCustomPlan={vi.fn()}
        portal={false}
        initialCustomizeOpen
      />
    );
    await settle();
    const remove = dom.document.querySelector(
      'button[aria-label="Remove the plan “Books: search only”"]'
    );
    expect(remove, "each saved plan has its remove button").toBeTruthy();
    await click(remove!);
    await settle();
    expect(text()).toContain("Remove the plan “Books: search only”?");
    expect(updateApp).not.toHaveBeenCalled();
    await click(button("Remove plan")!);
    await settle();
    expect(updateApp).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });
});

/** Window storage for the options the import keeps (the review, the mode). */
const storage = new Map<string, string>();
function installStorage() {
  storage.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, String(value)),
      removeItem: (key: string) => void storage.delete(key)
    }
  });
}

const stored = (overrides: Partial<Record<string, unknown>> = {}) => ({
  sourceItemId: "root-1",
  documentId: null,
  ingestionRunId: null,
  jobId: null,
  batchId: null,
  structureId: "structure-1",
  requiresStructureReview: true,
  duplicate: false,
  ...overrides
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};

describe("the riskiest paths (review F15)", () => {
  beforeEach(installStorage);

  it("keeps the file's title and kind on Back from the structure, then imports once and confirms", async () => {
    storage.set(reviewStructureStorageKey, "true");
    // An ISBN in the file's metadata makes it a book, so it has a structure to review.
    const book = {
      ...alienistaFile,
      draft: {
        ...alienistaFile.draft,
        values: { ...alienistaFile.draft.values, isbn13: "9788582850350" }
      }
    };
    const importFile = vi.fn(() => stored({ sourceItemId: "s-1" }));
    const confirmStructure = vi.fn(() => ({ queued: [{ jobId: "j-1" }] }));
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.extractFileMetadata": book,
      "ingestion.findDuplicate": null,
      "ingestion.previewFileStructure": sertoesStructure,
      "ingestion.importFile": importFile,
      "ingestion.confirmStructure": confirmStructure
    });
    const onSaved = vi.fn();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={onSaved}
        portal={false}
        autoChooseFile
      />
    );
    await settle(6);
    const title = () => dom.document.getElementById("compose-title") as HTMLInputElement;
    expect(title().value).toBe("O Alienista");
    await type(title(), "O Alienista (1882)");
    await click(button("Review structure")!);
    await settle(5);
    expect(text()).toContain("A terra");
    await click(button("Back")!);
    await settle();
    expect(title().value).toBe("O Alienista (1882)");
    expect(dom.document.querySelector('button[aria-label="Kind: Book"]')).toBeTruthy();
    expect(importFile).not.toHaveBeenCalled();
    await click(button("Review structure")!);
    await settle(5);
    await click(button("Import 10")!);
    await settle(5);
    expect(importFile).toHaveBeenCalledTimes(1);
    const request = (importFile.mock.calls[0] as unknown as [{ descriptor: { title: string } }])[0];
    expect(request.descriptor.title).toBe("O Alienista (1882)");
    expect(confirmStructure).toHaveBeenCalledTimes(1);
    expect(
      (confirmStructure.mock.calls[0] as unknown as [{ structureId: string }])[0].structureId
    ).toBe("structure-1");
    expect(onSaved).toHaveBeenCalledWith("s-1", "import.status.queuedChildren");
  });

  it("reloads over a newer version keeping only the person's change, the contents plan and the cover", async () => {
    const base = sourceFixture(Date.parse("2026-11-20T12:00:00Z"));
    // A stored book with what the form never shows: a contents plan and a cover known by URL only.
    const details = {
      tableOfContents: [
        { number: "I", title: "A terra", pages: { start: "11", end: "96" } },
        { number: "II", title: "O homem", pages: { start: "97" } }
      ],
      cover: { sourceUrl: "https://covers.example.org/sertoes.jpg", mimeType: "image/jpeg" }
    };
    const withDetails = (source: typeof base, tags: string[], updatedAt: string) => ({
      ...source,
      type: "Book" as const,
      updatedAt,
      metadata: {
        descriptor: {
          type: "Book",
          title: source.title,
          creators: [{ name: "R. Andrade", role: "author" }],
          language: "en",
          ...details,
          tags
        }
      }
    });
    const opened = withDetails(base, ["streets", "mobility"], base.updatedAt);
    const fresh = withDetails(base, ["streets", "mobility", "transit"], "2026-11-20T12:30:00.000Z");
    let first = true;
    const editSource = vi.fn(() => {
      if (first) {
        first = false;
        throw new Error("sourceWorkspace.conflict");
      }
      return { sourceItemId: base.id };
    });
    installApp({
      "ingestion.editSource": editSource,
      "knowledge.getSourceDetail": fresh,
      "objects.locate": null
    });
    await dom.render(<SourceEditForm t={en} source={opened} onSaved={vi.fn()} />);
    await settle();
    await type(dom.document.getElementById("edit-title")!, "Complete streets, revised");
    await click(button("Save changes")!);
    await settle();
    await click(button("Reload and keep my changes")!);
    await settle();
    await click(button("Save changes")!);
    await settle();
    expect(editSource).toHaveBeenCalledTimes(2);
    const request = (editSource.mock.calls[1] as unknown as [Record<string, unknown>])[0];
    const descriptor = request.descriptor as Record<string, unknown>;
    expect(descriptor.title).toBe("Complete streets, revised");
    expect(descriptor.tags).toEqual(["streets", "mobility", "transit"]);
    expect(JSON.stringify(descriptor.tableOfContents)).toBe(
      JSON.stringify(details.tableOfContents)
    );
    expect(JSON.stringify(descriptor.cover)).toBe(JSON.stringify(details.cover));
    expect("content" in request, "the text did not change, so none is sent").toBe(false);
    expect(request.expectedUpdatedAt).toBe("2026-11-20T12:30:00.000Z");
  });

  it("never creates twice when the stored structure fails to load, and keeps it for later once", async () => {
    let structureReads = 0;
    const createManual = vi.fn(() => stored());
    const saveStructure = vi.fn(() => undefined);
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.findDuplicate": null,
      "ingestion.createManual": createManual,
      "ingestion.getStructure": () => {
        structureReads += 1;
        if (structureReads === 1) throw new Error("errors.common.unknown");
        return { ...sertoesStructure, id: "structure-1", sourceItemId: "root-1" };
      },
      "ingestion.saveStructure": saveStructure
    });
    const onSaved = vi.fn();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        initialKind="Book"
        onSaved={onSaved}
        portal={false}
      />
    );
    await settle();
    await type(dom.document.getElementById("compose-title")!, "Os sertões");
    await type(dom.document.getElementById("compose-text")!, "# A terra\n\nO planalto central.");
    await click(button("Continue")!);
    await settle(4);
    await click(button("Save source")!);
    await settle(4);
    expect(createManual).toHaveBeenCalledTimes(1);
    expect(structureReads).toBe(1);
    await click(button("Save source")!);
    await settle(4);
    expect(
      createManual,
      "the retry re-reads the structure, never creates again"
    ).toHaveBeenCalledTimes(1);
    expect(structureReads).toBe(2);
    expect(text()).toContain("A terra");
    await click(button("Finish later")!);
    await settle(4);
    expect(saveStructure).toHaveBeenCalledTimes(1);
    expect(
      (saveStructure.mock.calls[0] as unknown as [{ structureId: string }])[0].structureId
    ).toBe("structure-1");
    expect(onSaved).toHaveBeenCalledWith("root-1", "import.status.reviewStructure");
  });
});

describe("the start page", () => {
  beforeEach(installStorage);
  const now = Date.now();
  const recentRow = (n: number) => ({
    id: `00000000-0000-4000-8000-00000000070${n}`,
    title: `Source ${n}`,
    type: "PersonalNote",
    authors: [],
    addedAt: new Date(now - n * 60 * 60_000).toISOString(),
    updatedAt: new Date(now).toISOString(),
    status: "ready",
    reason: null,
    noteCount: n,
    place: null,
    hasCover: false
  });
  async function renderStart(
    answers: Record<string, unknown>,
    props: { onCancel?: () => void; onOpenSource?: (id: string) => void } = {}
  ) {
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      ...answers
    });
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={vi.fn()}
        portal={false}
        {...props}
      />
    );
    await settle(4);
  }

  it("closes with the Esc its footer prints", async () => {
    const onCancel = vi.fn();
    await renderStart({ "library.rows": { rows: [], total: 0 } }, { onCancel });
    dom.key(dom.document.body, "Escape");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("says the structure is reviewed first when the review is kept on", async () => {
    storage.set(reviewStructureStorageKey, "true");
    await renderStart({ "library.rows": { rows: [], total: 0 } });
    expect(text()).toContain("review the structure");
    expect(text()).toContain("before importing.");
  });

  it("lists at most five recent imports, each opening its source, and nothing when there is none", async () => {
    const onOpenSource = vi.fn();
    await renderStart(
      { "library.rows": { rows: [1, 2, 3, 4, 5, 6].map(recentRow), total: 6 } },
      { onOpenSource }
    );
    expect(text()).toContain("Added today and yesterday");
    expect(text()).toContain("Source 5");
    expect(text()).not.toContain("Source 6");
    await click(button("Source 2")!);
    expect(onOpenSource).toHaveBeenCalledWith(recentRow(2).id);
    await dom.dispose();
    dom = createTestDom();
    await renderStart({ "library.rows": { rows: [], total: 0 } });
    expect(text()).not.toContain("Added today and yesterday");
  });

  it("imports a file chosen before the writer's readiness is known in the mode it settles on", async () => {
    const importFile = vi.fn(() => stored({ requiresStructureReview: false, structureId: null }));
    await renderStart({
      "library.rows": { rows: [], total: 0 },
      "ingestion.extractFileMetadata": alienistaFile,
      "ingestion.importFile": importFile
    });
    await dom.dispose();
    dom = createTestDom();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={vi.fn()}
        portal={false}
        autoChooseFile
      />
    );
    await settle(6);
    expect(importFile).toHaveBeenCalledTimes(1);
    const request = (importFile.mock.calls[0] as unknown as [{ processingPlan: unknown }])[0];
    expect(request.processingPlan).toEqual(planOfMode("secondBrain"));
  });
});

describe("the composer's catalogue and parts", () => {
  it("fills only what is still empty when a record lands after a keystroke, and drops an older answer", async () => {
    const answers = [deferred<unknown[]>(), deferred<unknown[]>()];
    let lookups = 0;
    installApp({
      "ingestion.enrichMetadata": () => answers[lookups++]!.promise,
      "ingestion.applyEnrichmentCover": { assetId: "00000000-0000-4000-8000-000000000501" },
      "knowledge.getAssetDataUrl": null
    });
    await dom.render(
      <Composer
        t={en}
        initialKind="Book"
        enrichmentEnabled
        modeName="Second brain"
        initialDetailsOpen
        onContinue={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    await settle();
    const field = (name: string) =>
      dom.document.getElementById(`compose-${name}`) as HTMLInputElement;
    await type(dom.document.getElementById("catalogue-entry")!, "9788582850350");
    await settle();
    await type(dom.document.getElementById("catalogue-entry")!, "9780306406157");
    await settle();
    expect(lookups).toBe(2);
    await type(field("publisher"), "Editora da pessoa");
    await dom.act(async () => {
      answers[1]!.resolve([
        {
          ...brasCubasRecord,
          title: "Second",
          values: { ...brasCubasRecord.values, title: "Second" }
        }
      ]);
    });
    await settle();
    await dom.act(async () => {
      answers[0]!.resolve([brasCubasRecord]);
    });
    await settle();
    expect(field("title").value).toBe("Second");
    expect(field("publisher").value, "a keystroke before the answer wins").toBe(
      "Editora da pessoa"
    );
    expect(field("publicationDate").value).toBe("2014");
  });

  it("restores a removed part with Undo or ⌘Z", async () => {
    function Parts() {
      const [parts, setParts] = useState<ManualPart[]>([
        { id: "a", title: "One", content: "First." },
        { id: "b", title: "Two", content: "Second." }
      ]);
      return <PartsEditor t={en} parts={parts} onParts={setParts} unit="chapters" />;
    }
    await dom.render(<Parts />);
    const titlesNow = () =>
      [...dom.document.querySelectorAll('input[aria-label^="Chapter"]')].map(
        (input) => (input as HTMLInputElement).value
      );
    await click(dom.document.querySelector('button[aria-label="Remove part 1"]')!);
    await settle();
    expect(titlesNow()).toEqual(["Two"]);
    expect(text()).toContain("Chapter 1 removed.");
    dom.key(dom.document.querySelector('ol[aria-label="Parts"]')!, "z", { metaKey: true });
    await settle();
    expect(titlesNow()).toEqual(["One", "Two"]);
    await click(dom.document.querySelector('button[aria-label="Remove part 2"]')!);
    await settle();
    await click(button("Undo")!);
    await settle();
    expect(titlesNow()).toEqual(["One", "Two"]);
  });
});
