// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOMParser as LinkedomParser } from "linkedom";
import { useState } from "react";
import { resolveProcessingPlan } from "@app/domain";
import { createTranslator } from "@app/i18n";

import type { FileStructurePreview } from "../../../../shared/ipc";
import { createFakeAppEvents } from "../../../lib/fake-app-events";
import { descriptorFromFile } from "../../add/add-descriptor";
import { planOfMode } from "../../add/add-model";
import { writerFixtures } from "../../add/add-screen-fixtures";
import { optionalStages } from "../../add/plan-options";
import { sourceFixture } from "../source/source-panel-fixtures";
import { pasteInto, typingField } from "./composer/__fixtures__/textarea-dom";
import { composerSession } from "./composer/composer-session";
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
  brasCubasGoogle,
  brasCubasRecord,
  sertoesStructure,
  sertoesWithProblem
} from "./screen-fixtures";
import { fieldIn } from "./composer/composer-ids";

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
/** The options sheet's control by its name (`data-field`); its id carries the sheet's own scope. */
const optionEl = (name: string) => dom.document.querySelector(`[data-field="${name}"]`)!;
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
/** A field's value as React holds it (linkedom does not set `.value` on a textarea that mounts with one). */
const valueOf = (element: Element) => (propsOf(element) as unknown as { value?: string }).value;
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

  it("opens straight on the composer for an initial kind, which is never dirty (D46: its draft keeps it)", async () => {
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
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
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

  it("keeps a second rename of the same row when the field is left by a click (review r3 A1)", async () => {
    const onImport = await renderEditor();
    const field = () =>
      dom.document.querySelector('input[aria-label="Row title"]') as HTMLInputElement | null;
    const keys = { stopPropagation: () => {}, preventDefault: () => {} };
    dom.key(rowNamed("Capítulo III"), "Enter");
    await settle();
    await dom.act(() =>
      propsOf(field()!).onKeyDown?.({ ...keys, key: "Enter", currentTarget: { value: "Cap. 3" } })
    );
    await settle();
    expect(field(), "Enter closed the first rename").toBeNull();
    dom.key(rowNamed("Cap. 3"), "Enter");
    await settle();
    // The second rename is left by a click elsewhere (the import button): the blur commits it.
    await dom.act(() => propsOf(field()!).onBlur?.({ currentTarget: { value: "Capítulo três" } }));
    await settle();
    expect(field(), "the blur closed the second rename").toBeNull();
    dom.key(rowNamed("Capítulo três"), "Enter", { metaKey: true });
    expect(onImport).toHaveBeenCalledTimes(1);
    const sent = onImport.mock.calls[0]![0] as Array<{ title: string }>;
    expect(sent.map((item) => item.title)).toContain("Capítulo três");
  });

  it("undoes with ⌘Z from the footer too, outside the tree (review r3 B6)", async () => {
    await renderEditor();
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    expect(text()).toContain("9 chapters to create · 2 skipped");
    dom.key(button("Import 9")!, "z", { metaKey: true });
    await settle();
    expect(text()).toContain("10 chapters to create · 1 skipped");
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
    // D47's status line, in the composer's words (T236).
    expect(text()).toContain("Choose how to continue: reload, copy or discard.");
    expect(button("Reload and keep my changes")).toBeTruthy();
    expect(button("Copy my text")).toBeTruthy();
    expect(button("Discard my changes")).toBeTruthy();
    expect(button("Save changes")!.disabled).toBe(true);
    expect((titleInput() as HTMLInputElement).value).toBe("Another title");
  });

  it("is the composer's edit case: no ⌘⇧↵, no live title, no draft, a converted paste (D46)", async () => {
    installStorage();
    // The converter reads the clipboard's HTML with the page's DOMParser, which this DOM lacks.
    const globals = globalThis as unknown as Record<string, unknown>;
    globals.DOMParser ??= LinkedomParser;
    const editSource = vi.fn(() => ({ ...source, title: "Edited" }));
    await renderForm({ "ingestion.editSource": editSource });
    const area = typingField(
      dom,
      dom.document.getElementById("edit-content") as HTMLTextAreaElement,
      0
    );
    // ⌘⇧↵ is the composer's "save and write another": the edit has no such thing.
    dom.key(area.field, "Enter", { metaKey: true, shiftKey: true });
    await settle();
    expect(editSource).not.toHaveBeenCalled();
    await type(area.field, "# Uma primeira linha nova\n\ncorpo");
    expect((titleInput() as HTMLInputElement).value, "the title does not follow the text").toBe(
      source.title
    );
    await pasteInto(dom, area.field, {
      html: "<p><strong>negrito</strong> e texto</p>",
      text: "negrito e texto"
    });
    await settle();
    expect(text()).toContain("Pasted with formatting.");
    expect(button("Paste as plain text")).toBeTruthy();
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 650))));
    expect(storage.has("memora.import.draft"), "an edit keeps no draft").toBe(false);
    dom.key(area.field, "Enter", { metaKey: true });
    await settle(4);
    expect(editSource).toHaveBeenCalledTimes(1);
    expect(
      (editSource.mock.calls[0] as unknown as [{ expectedUpdatedAt: string }])[0].expectedUpdatedAt
    ).toBe(source.updatedAt);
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
    const title = () => fieldIn(dom.document, "compose-title") as HTMLInputElement;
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
    // A book opens on its entry (T242, frame 7a); "Texto do livro inteiro" goes on to its text.
    await type(fieldIn(dom.document, "catalogue-entry")!, "Os sertões");
    await click(dom.document.querySelector("[data-entry-text]")!);
    await settle();
    expect(valueOf(fieldIn(dom.document, "compose-title")!)).toBe("Os sertões");
    await type(fieldIn(dom.document, "compose-text")!, "# A terra\n\nO planalto central.");
    // D46: the composer saves straight away; a failed read of the structure leaves it on the page.
    const saveKey = () =>
      dom.key(fieldIn(dom.document, "compose-title")!, "Enter", { metaKey: true });
    saveKey();
    await settle(4);
    expect(createManual).toHaveBeenCalledTimes(1);
    expect(structureReads).toBe(1);
    expect(text()).not.toContain("A terra\u00a0");
    saveKey();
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
    const field = (name: string) => fieldIn(dom.document, `compose-${name}`) as HTMLInputElement;
    await type(fieldIn(dom.document, "catalogue-entry")!, "9788582850350");
    await settle();
    await type(fieldIn(dom.document, "catalogue-entry")!, "9780306406157");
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

  it("keeps a title and text typed while a link loads; the preview fills only what is empty (review r3 A2)", async () => {
    const answer = deferred<unknown>();
    installApp({ "ingestion.previewUrl": () => answer.promise });
    await dom.render(
      <Composer
        t={en}
        initialKind="WebArticle"
        enrichmentEnabled
        modeName="Second brain"
        onContinue={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    await settle();
    const field = (name: string) => fieldIn(dom.document, `compose-${name}`) as HTMLInputElement;
    await type(field("url"), "https://example.org/a");
    await dom.act(() =>
      propsOf(field("url")).onKeyDown?.({ key: "Enter", preventDefault: () => {} })
    );
    await type(field("title"), "My own title");
    await type(field("text"), "My own words.");
    await dom.act(async () => {
      answer.resolve({
        draft: {
          values: { title: "The page's title", description: "From the page." },
          provenance: {}
        },
        markdown: "The page's text."
      });
    });
    await settle();
    expect(field("title").value).toBe("My own title");
    expect(field("text").value).toBe("My own words.");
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

describe("review round 3", () => {
  beforeEach(installStorage);
  const book = {
    ...alienistaFile,
    draft: {
      ...alienistaFile.draft,
      values: { ...alienistaFile.draft.values, isbn13: "9788582850350" }
    }
  };
  const renderPanel = (props: Partial<Parameters<typeof ImportPanelNext>[0]> = {}) =>
    dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={vi.fn()}
        portal={false}
        {...props}
      />
    );

  it("keeps the structure editor on its saved source after a failed confirm: no Back, a retry (A4)", async () => {
    storage.set(reviewStructureStorageKey, "true");
    const importFile = vi.fn(() => stored({ sourceItemId: "s-1" }));
    let confirms = 0;
    const confirmStructure = vi.fn(() => {
      confirms += 1;
      if (confirms === 1) throw new Error("errors.common.unknown");
      return { queued: [{ jobId: "j-1" }] };
    });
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
    await renderPanel({ onSaved, onOpenSource: vi.fn(), autoChooseFile: true });
    await settle(6);
    await click(button("Review structure")!);
    await settle(5);
    expect(button("Back"), "Back exists before the save").toBeTruthy();
    await click(button("Import 10")!);
    await settle(5);
    expect(importFile).toHaveBeenCalledTimes(1);
    expect(button("Back"), "no way back to a draft of a saved source").toBeUndefined();
    expect(text()).toContain("is already in the Library.");
    expect(button("Open")).toBeTruthy();
    await click(button("Import 10")!);
    await settle(5);
    expect(importFile, "the retry never imports again").toHaveBeenCalledTimes(1);
    expect(confirmStructure).toHaveBeenCalledTimes(2);
    expect(onSaved).toHaveBeenCalledWith("s-1", "import.status.queuedChildren");
  });

  it("saves a note straight from the composer, Save resting while the duplicate check runs (D46)", async () => {
    const check = deferred<unknown>();
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "budget.estimateImport": { billing: "subscription" },
      "ingestion.findDuplicate": () => check.promise,
      "ingestion.createManual": stored({ structureId: null, requiresStructureReview: false })
    });
    const onSaved = vi.fn();
    await renderPanel({ initialKind: "PersonalNote", onSaved });
    await settle();
    await type(fieldIn(dom.document, "compose-title")!, "Aula 6");
    await type(fieldIn(dom.document, "compose-text")!, "A recuperação ativa.");
    const field = typingField(dom, fieldIn(dom.document, "compose-text") as HTMLTextAreaElement);
    dom.key(field.field, "Enter", { metaKey: true });
    await settle();
    expect(button("Continue"), "no confirmation step").toBeUndefined();
    expect(button("Saving")?.disabled, "Save rests while the check runs").toBe(true);
    await dom.act(async () => check.resolve(null));
    await settle(4);
    expect(called("ingestion.createManual")).toHaveLength(1);
    expect(onSaved).toHaveBeenCalledWith("root-1", "import.status.saved");
  });

  it("checks for a duplicate before a reviewed file's structure, and confirms nothing over it (F11)", async () => {
    storage.set(reviewStructureStorageKey, "true");
    const previewFileStructure = vi.fn(() => sertoesStructure);
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.extractFileMetadata": book,
      "ingestion.findDuplicate": {
        id: "00000000-0000-4000-8000-000000000901",
        title: "O Alienista",
        type: "Book"
      },
      "ingestion.previewFileStructure": previewFileStructure
    });
    await renderPanel({ onOpenSource: vi.fn(), autoChooseFile: true });
    await settle(6);
    await click(button("Review structure")!);
    await settle(5);
    expect(previewFileStructure).not.toHaveBeenCalled();
    expect(text()).toContain("A similar source already exists: “O Alienista”");
    expect(button("Open"), "the duplicate offers Open").toBeTruthy();
  });

  it("reports nothing after the panel is gone (F13)", async () => {
    const answer = deferred<unknown>();
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.extractFileMetadata": alienistaFile,
      "ingestion.importFile": () => answer.promise
    });
    const onSaved = vi.fn();
    await renderPanel({ onSaved, autoChooseFile: true });
    await settle(4);
    await dom.render(<div />);
    await dom.act(async () => answer.resolve(stored({ sourceItemId: "s-9" })));
    await settle();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("rests the primary of an empty note and says why (C6), then saves the tag being typed on ⌘↵ (B1)", async () => {
    installApp({});
    const onContinue = vi.fn();
    await dom.render(
      <Composer
        t={en}
        initialKind="PersonalNote"
        enrichmentEnabled={false}
        modeName="Second brain"
        initialDetailsOpen
        onContinue={onContinue}
        onCancel={vi.fn()}
      />
    );
    await settle();
    expect(button("Continue")!.disabled).toBe(true);
    expect(text()).toContain("Saving is possible once there is text.");
    await type(fieldIn(dom.document, "compose-text")!, "Uma ideia.");
    await type(fieldIn(dom.document, "compose-title")!, "Ideia");
    expect(button("Continue")!.disabled).toBe(false);
    const tags = fieldIn(dom.document, "compose-tags")!;
    await type(tags, "lecture");
    dom.key(tags, "Enter", { metaKey: true });
    await settle();
    expect(onContinue).toHaveBeenCalledTimes(1);
    const draft = onContinue.mock.calls[0]![0] as { values: Record<string, string> };
    expect(draft.values.tags).toBe("lecture");
  });

  it("keeps the parts as text when a book goes back to one document (B5)", async () => {
    installApp({});
    const onContinue = vi.fn();
    await dom.render(
      <Composer
        t={en}
        initialKind="Book"
        enrichmentEnabled={false}
        modeName="Second brain"
        onContinue={onContinue}
        onCancel={vi.fn()}
      />
    );
    await settle();
    const group = dom.document.querySelector('[role="group"], [role="radiogroup"]');
    const chapters = [...dom.document.querySelectorAll("button")].find(
      (item) => item.textContent === "Chapters"
    );
    expect(group && chapters, "the book offers chapters").toBeTruthy();
    await click(chapters!);
    await settle();
    await type(dom.document.querySelector('input[aria-label="Chapter 1"]')!, "A terra");
    const partText = dom.document.querySelector('textarea[data-field^="compose-part-"]')!;
    await type(partText, "O planalto central.");
    const one = [...dom.document.querySelectorAll("button")].find(
      (item) => item.textContent === "One document"
    );
    await click(one!);
    await settle();
    expect(valueOf(fieldIn(dom.document, "compose-text")!)).toBe(
      "# A terra\n\nO planalto central."
    );
  });

  it("restores two removed parts in turn (B6)", async () => {
    function Parts() {
      const [parts, setParts] = useState<ManualPart[]>([
        { id: "a", title: "One", content: "First." },
        { id: "b", title: "Two", content: "Second." },
        { id: "c", title: "Three", content: "Third." }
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
    await click(dom.document.querySelector('button[aria-label="Remove part 1"]')!);
    await settle();
    expect(titlesNow()).toEqual(["Three"]);
    await click(button("Undo")!);
    await settle();
    await click(button("Undo")!);
    await settle();
    expect(titlesNow()).toEqual(["One", "Two", "Three"]);
  });
});

describe("the source edit form, round 3", () => {
  const source = sourceFixture(Date.parse("2026-11-20T12:00:00Z"));
  const content = () => dom.document.getElementById("edit-content")!;

  it("says the person's text replaces the newer one when both changed it, and saves theirs", async () => {
    const fresh = {
      ...source,
      updatedAt: "2026-11-20T12:30:00.000Z",
      documents: [{ ...source.documents[0]!, canonicalMarkdown: "Their newer text." }]
    };
    let first = true;
    const editSource = vi.fn(() => {
      if (first) {
        first = false;
        throw new Error("sourceWorkspace.conflict");
      }
      return { sourceItemId: source.id };
    });
    installApp({
      "ingestion.editSource": editSource,
      "knowledge.getSourceDetail": fresh,
      "objects.locate": null
    });
    await dom.render(<SourceEditForm t={en} source={source} onSaved={vi.fn()} portal={false} />);
    await settle();
    await type(content(), "My own text.");
    await click(button("Save changes")!);
    await settle();
    await click(button("Reload and keep my changes")!);
    await settle();
    expect(text()).toContain("When you save, your text replaces the newer version’s text.");
    expect((content() as HTMLTextAreaElement).value).toBe("My own text.");
    await click(button("Save changes")!);
    await settle();
    const request = (editSource.mock.calls[1] as unknown as [Record<string, unknown>])[0];
    expect((request.content as { markdown: string }).markdown).toBe("My own text.");
    expect(request.expectedUpdatedAt).toBe("2026-11-20T12:30:00.000Z");
  });

  it("asks before Esc leaves unsaved changes (B5), and refuses an empty text with its reason (B6)", async () => {
    installApp({ "objects.locate": null });
    const onCancel = vi.fn();
    await dom.render(
      <SourceEditForm t={en} source={source} onSaved={vi.fn()} onCancel={onCancel} portal={false} />
    );
    await settle();
    await type(content(), "");
    expect(text()).toContain("The text cannot be empty");
    expect(button("Save changes")!.disabled).toBe(true);
    dom.key(dom.document.getElementById("edit-title")!, "Escape");
    await settle();
    expect(onCancel).not.toHaveBeenCalled();
    expect(text()).toContain("Leave without saving?");
    await click(button("Discard and leave")!);
    await settle();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("is locked whole while the source generates notes: one read-only look, no toolbar (C2)", async () => {
    installApp({ "objects.locate": null });
    await dom.render(
      <SourceEditForm
        t={en}
        source={source}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
        initialBlock="processing"
        portal={false}
      />
    );
    await settle();
    expect(text()).toContain("Available to edit when the notes are done.");
    expect(button("Save changes")!.disabled).toBe(true);
    expect(button("Close")).toBeTruthy();
    expect(dom.document.querySelector('[aria-label^="Remove"]'), "no remove x").toBeNull();
    expect(dom.document.querySelectorAll('[aria-readonly="true"]').length).toBeGreaterThan(3);
    expect(
      dom.document.querySelector('button[aria-label="Bold"]')?.closest("[hidden]")
    ).toBeTruthy();
  });
});

describe("review round 4", () => {
  beforeEach(installStorage);
  const source = sourceFixture(Date.parse("2026-11-20T12:00:00Z"));
  const title = () => dom.document.getElementById("edit-title")!;

  async function renderForm(answers: Record<string, unknown>) {
    installApp({ "objects.locate": null, ...answers });
    const onDirtyChange = vi.fn();
    const dirtyAtLeave: unknown[] = [];
    const onCancel = vi.fn(() => dirtyAtLeave.push(onDirtyChange.mock.calls.at(-1)?.[0]));
    await dom.render(
      <SourceEditForm
        t={en}
        source={source}
        onSaved={vi.fn()}
        onCancel={onCancel}
        onDirtyChange={onDirtyChange}
        portal={false}
      />
    );
    await settle();
    return { onCancel, dirtyAtLeave };
  }

  it("never saves from inside “Leave without saving?” and reports clean before leaving (A1, A3)", async () => {
    const editSource = vi.fn(() => ({ sourceItemId: source.id }));
    const { onCancel, dirtyAtLeave } = await renderForm({ "ingestion.editSource": editSource });
    await type(title(), "Another title");
    dom.key(title(), "Escape");
    await settle();
    expect(text()).toContain("Leave without saving?");
    dom.key(button("Discard and leave")!, "Enter", { metaKey: true });
    await settle();
    expect(editSource, "⌘↵ in the dialog saves nothing").not.toHaveBeenCalled();
    await click(button("Discard and leave")!);
    await settle();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(dirtyAtLeave, "the host's guard is told first: no second question").toEqual([false]);
    expect(editSource).not.toHaveBeenCalled();
  });

  it("asks before a form locked by its save drops the edits (A2)", async () => {
    const { onCancel } = await renderForm({
      "ingestion.editSource": () => {
        throw new Error("sourceWorkspace.processing");
      }
    });
    await type(title(), "Another title");
    await click(button("Save changes")!);
    await settle();
    expect(text()).toContain("Available to edit when the notes are done.");
    await click(button("Close")!);
    await settle();
    expect(onCancel).not.toHaveBeenCalled();
    expect(text()).toContain("Leave without saving?");
    expect(text()).toContain("cannot be saved now");
    await click(button("Discard and leave")!);
    await settle();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("saves once when two saves are asked for before the first starts (A6)", async () => {
    const editSource = vi.fn(() => ({ sourceItemId: source.id }));
    await renderForm({ "ingestion.editSource": editSource });
    await type(title(), "Another title");
    const save = button("Save changes")!;
    await dom.act(() => {
      propsOf(save).onClick?.({});
      propsOf(save).onClick?.({});
    });
    await settle();
    expect(editSource).toHaveBeenCalledTimes(1);
  });

  it("keeps the rename a split opened, and its notice (A4)", async () => {
    const pair = sertoesStructure.divisions.find((item) => item.title === "Capítulos IV e V")!;
    await dom.render(
      <StructureEditor
        t={en}
        structure={sertoesStructure}
        initialSelectedId={pair.id}
        sourceTitle="Os sertões"
        modeName="Second brain"
        onImport={vi.fn()}
      />
    );
    await settle();
    const split = [...dom.document.querySelectorAll("button")].find(
      (item) => item.textContent?.trim() === "Split"
    );
    // In a browser a row focus blurs the field, which ends the rename unchanged; linkedom moves no
    // focus and fires no blur, so the test reads which elements were asked to take the focus.
    const focus = vi.spyOn(dom.window.HTMLElement.prototype, "focus");
    await click(split!);
    await settle();
    // Past the next frame, where a row focus would take the field's focus away.
    await dom.act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const focused = focus.mock.contexts as HTMLElement[];
    focus.mockRestore();
    const field = dom.document.querySelector('input[aria-label="Row title"]');
    expect(field, "the new row is renaming").toBeTruthy();
    expect(
      focused.filter((element) => element.getAttribute("role") === "treeitem"),
      "no row takes the field's focus"
    ).toEqual([]);
    expect(text()).toContain("Split at page");
  });

  it("applies a record once on a double ↵, so Undo still clears it (A5)", async () => {
    // Each cover download answers on its own, the second after the first record landed.
    const covers = [deferred<{ assetId: string }>(), deferred<{ assetId: string }>()];
    let downloads = 0;
    installApp({
      "ingestion.enrichMetadata": [brasCubasRecord, brasCubasGoogle],
      "ingestion.applyEnrichmentCover": () => covers[downloads++]!.promise,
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
    const entry = fieldIn(dom.document, "catalogue-entry")!;
    await type(entry, "9788582850350");
    await settle();
    const enter = { key: "Enter", preventDefault: () => {} };
    await dom.act(() => propsOf(entry).onKeyDown?.(enter));
    await dom.act(() => propsOf(entry).onKeyDown?.(enter));
    for (const cover of covers) {
      await dom.act(async () => cover.resolve({ assetId: "00000000-0000-4000-8000-000000000501" }));
      await settle();
    }
    const field = (name: string) => fieldIn(dom.document, `compose-${name}`) as HTMLInputElement;
    expect(field("title").value).toBe(brasCubasRecord.values.title);
    await click(button("Undo")!);
    await settle();
    // Undo clears what the record wrote; with its title gone the page is the catalogue's again.
    expect(field("title")?.value ?? "", "Undo clears what the record wrote").toBe("");
    expect(fieldIn(dom.document, "catalogue-entry")).toBeTruthy();
  });

  it("leaves a read file's details without asking when nothing changed, and asks after a change (A6)", async () => {
    storage.set(reviewStructureStorageKey, "true");
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.extractFileMetadata": alienistaFile
    });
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
    expect(text(), "the file's details").toContain("o-alienista.pdf");
    await type(fieldIn(dom.document, "compose-title")!, "Outro título");
    await click(button("Cancel")!);
    await settle();
    expect(text()).toContain("Leave without saving?");
    const keep = [...dom.document.querySelectorAll('[role="dialog"] button')].find(
      (item) => item.textContent?.trim() === "Cancel"
    );
    await click(keep!);
    await settle();
    expect(text()).not.toContain("Leave without saving?");
    // The title as the file gave it: unchanged again.
    const original = alienistaFile.draft.values.title;
    await type(
      fieldIn(dom.document, "compose-title")!,
      typeof original === "string" ? original : ""
    );
    await settle();
    await click(button("Cancel")!);
    await settle();
    expect(text()).not.toContain("Leave without saving?");
    expect(text(), "back on the start page").not.toContain("o-alienista.pdf");
  });

  it("reports an untouched file-details page clean to the panel's guard, and dirty after a change (S4)", async () => {
    storage.set(reviewStructureStorageKey, "true");
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.extractFileMetadata": alienistaFile
    });
    const onDirtyChange = vi.fn();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={vi.fn()}
        onDirtyChange={onDirtyChange}
        portal={false}
        autoChooseFile
      />
    );
    await settle(6);
    expect(text(), "the file's details").toContain("o-alienista.pdf");
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    await type(fieldIn(dom.document, "compose-title")!, "Outro título");
    await settle();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("processes a source that stayed in the Library again, never asking for the file (B1)", async () => {
    let processes = 0;
    const process = vi.fn(() => {
      processes += 1;
      if (processes === 1) throw new Error("errors.common.unknown");
      return { batchId: "00000000-0000-4000-8000-000000000b01", queued: [{ jobId: "j-2" }] };
    });
    const extractFileMetadata = vi.fn(() => alienistaFile);
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.extractFileMetadata": extractFileMetadata,
      "ingestion.importFile": () => {
        throw new Error("errors.common.unknown");
      },
      "ingestion.findDuplicate": {
        id: "00000000-0000-4000-8000-000000000601",
        title: "O Alienista",
        type: "Book"
      },
      "ingestion.process": process
    });
    const onSaved = vi.fn();
    const onOpenSource = vi.fn();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={onSaved}
        onOpenSource={onOpenSource}
        portal={false}
        autoChooseFile
      />
    );
    await settle(6);
    const alert = () => dom.document.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alert()).toContain("This file could not be imported.");
    expect(alert(), "never invites a duplicate").not.toContain("Choose the file again");
    expect(alert()).toContain("try again to process it");
    expect(button("Choose another file"), "no second choice of the file").toBeUndefined();
    expect(button("Open"), "Open stays").toBeTruthy();
    await click(button("Retry")!);
    await settle(4);
    expect(process).toHaveBeenCalledTimes(1);
    const request = (process.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(request.runKind).toBe("missing_stages");
    expect((request.plan as { targetSourceItemIds: string[] }).targetSourceItemIds).toEqual([
      "00000000-0000-4000-8000-000000000601"
    ]);
    // The same failure again: the same page, still no second import of the file.
    expect(alert()).toContain("This file could not be imported.");
    await click(button("Retry")!);
    await settle(4);
    expect(onSaved).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000601",
      "import.status.queuedChildren"
    );
    expect(extractFileMetadata).toHaveBeenCalledTimes(1);
  });

  it("keeps “Choose another file” when nothing stayed in the Library (B1)", async () => {
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.extractFileMetadata": alienistaFile,
      "ingestion.importFile": () => {
        throw new Error("errors.common.unknown");
      },
      "ingestion.findDuplicate": null
    });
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
    expect(text()).toContain("Choose the file again to try once more.");
    expect(button("Choose another file")).toBeTruthy();
    expect(button("Retry")).toBeUndefined();
  });

  it("moves an untitled part into the text without a bare heading (A6)", async () => {
    installApp({});
    await dom.render(
      <Composer
        t={en}
        initialKind="Book"
        enrichmentEnabled={false}
        modeName="Second brain"
        onContinue={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    await settle();
    const choice = (label: string) =>
      [...dom.document.querySelectorAll("button")].find((item) => item.textContent === label)!;
    await click(choice("Chapters"));
    await settle();
    await type(
      dom.document.querySelector('textarea[data-field^="compose-part-"]')!,
      "O planalto central."
    );
    await click(choice("One document"));
    await settle();
    expect(valueOf(fieldIn(dom.document, "compose-text")!)).toBe("O planalto central.");
  });
});

describe("the cost line in the import (owner question 33)", () => {
  beforeEach(installStorage);
  const sizes: unknown[] = [];
  type Answer = { billing: string } & Record<string, unknown>;
  const subscription: Answer = { billing: "subscription" };
  const priced: Answer = {
    billing: "per_token",
    usd: 0.3,
    known: true,
    priceTableVersion: "v1"
  };
  let answer: Answer = subscription;
  const estimateImport = vi.fn((input: { chunkCount: number }) => {
    sizes.push(input.chunkCount);
    return answer;
  });
  beforeEach(() => {
    sizes.length = 0;
    answer = subscription;
    estimateImport.mockClear();
  });
  const app = (extra: Record<string, unknown> = {}, writer = true) =>
    installApp({
      ...writerFixtures(writer),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "budget.estimateImport": estimateImport,
      ...extra
    });
  const renderPanel = (props: Partial<Parameters<typeof ImportPanelNext>[0]> = {}) =>
    dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={vi.fn()}
        portal={false}
        {...props}
      />
    );
  const costLine = () => dom.document.querySelector('section[aria-label="Estimated cost"]');
  const costText = () => costLine()?.textContent ?? null;
  const compose = async (props: Partial<Parameters<typeof ImportPanelNext>[0]> = {}) => {
    await renderPanel({ initialKind: "PersonalNote", ...props });
    await settle();
    await type(fieldIn(dom.document, "compose-title")!, "Aula 6");
    await type(fieldIn(dom.document, "compose-text")!, "a".repeat(4_000));
    // The composer's footer prices the text once typing pauses (D46: no confirmation step).
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 450))));
    await settle(4);
  };

  it("sits under the modes in “More options”, asks attention without the review, and follows the checkbox", async () => {
    answer = priced;
    app({ "ingestion.extractFileMetadata": alienistaFile });
    const onDirtyChange = vi.fn();
    await renderPanel({ onDirtyChange });
    await settle();
    expect(costLine(), "nothing on the start page itself").toBeNull();
    expect(estimateImport).not.toHaveBeenCalled();
    await click(button("More options")!);
    await settle();
    // The sheet opens before a file is chosen: no size, no invented number.
    expect(sizes).toEqual([0]);
    // The route's model is named as Settings shows it.
    expect(costText()).toBe(
      "The writer model charges by use. Without the structure review, a file is imported without showing the cost first."
    );
    expect(costLine()?.getAttribute("data-cost")).toBe("meteredAttention");
    await click(optionEl("options-review")!);
    await settle();
    expect(costText()).toBe(
      "The writer model charges by use. You see the estimate before importing."
    );
    expect(costLine()?.getAttribute("data-cost")).toBe("metered");
    expect(sizes, "the checkbox is no new question for the price").toEqual([0]);
    expect(onDirtyChange.mock.calls.every(([dirty]) => dirty === false)).toBe(true);
  });

  it("adds the cost to the review checkbox's description on a paid route only", async () => {
    const hint = "It also shows the cost estimate before importing.";
    answer = priced;
    app();
    await renderPanel();
    await settle();
    await click(button("More options")!);
    await settle();
    expect(text()).toContain(hint);
    // A subscription route, then a plan that writes nothing: no promise of an amount.
    answer = subscription;
    await click(optionEl("options-mode-searchable")!);
    await click(optionEl("options-mode-secondBrain")!);
    await settle();
    expect(text()).not.toContain(hint);
    expect(text()).toContain("For books and magazines");
  });

  it("follows the selected mode at once, and never goes away", async () => {
    app();
    await renderPanel();
    await settle();
    await click(button("More options")!);
    await settle();
    expect(costText()).toBe("No extra cost: this import uses your ChatGPT subscription.");
    await click(optionEl("options-mode-searchable")!);
    await settle();
    expect(costText()).toBe("This mode does not write notes with AI. No\u00a0cost.");
    await click(optionEl("options-mode-storeOnly")!);
    await settle();
    expect(costText()).toBe("Just keep it does not use AI. No\u00a0cost.");
    await click(optionEl("options-mode-secondBrain")!);
    await settle();
    expect(costText()).toBe("No extra cost: this import uses your ChatGPT subscription.");
  });

  it("counts the stages that really run when no writing model is ready: the searchable mode's number", async () => {
    const countIn = (plan: ReturnType<typeof planOfMode>) =>
      optionalStages.filter((stage) => resolveProcessingPlan(plan).effectiveStages.includes(stage))
        .length;
    storage.set("memora.add.importMode", "secondBrain");
    answer = { billing: "none" };
    app({}, false);
    await renderPanel();
    await settle();
    await click(button("More options")!);
    await settle();
    const shown = () => /(\d+) stages in this plan/u.exec(text())?.[1];
    expect(shown()).toBe(String(countIn(planOfMode("searchable"))));
    await click(optionEl("options-mode-searchable")!);
    await settle();
    expect(shown()).toBe(String(countIn(planOfMode("searchable"))));
    expect(countIn(planOfMode("secondBrain"))).toBeGreaterThan(countIn(planOfMode("searchable")));
  });

  it("counts every stage of the second brain when a writing model is ready", async () => {
    storage.set("memora.add.importMode", "secondBrain");
    app();
    await renderPanel();
    await settle();
    await click(button("More options")!);
    await settle();
    const expected = optionalStages.filter((stage) =>
      resolveProcessingPlan(planOfMode("secondBrain")).effectiveStages.includes(stage)
    ).length;
    expect(text()).toContain(`${expected} stages in this plan`);
  });

  it("says a searchable mode spends nothing, with no call", async () => {
    storage.set("memora.add.importMode", "searchable");
    app();
    await renderPanel();
    await settle();
    await click(button("More options")!);
    await settle();
    expect(costText()).toBe("This mode does not write notes with AI. No\u00a0cost.");
    expect(estimateImport).not.toHaveBeenCalled();
  });

  it("prices the composer's text in its footer, on the plan chosen", async () => {
    app();
    await compose();
    // The composer's own words: the note uses the subscription, with no dash before the line.
    expect(costText()).toBe("No extra cost: this note uses your ChatGPT subscription.");
    expect(dom.document.querySelector('[data-cost] [data-glyph="minus"]')).toBeNull();
    // 4,000 characters are 3 chunks of 1,600.
    expect(sizes.at(-1)).toBe(3);
  });

  it("says in the composer's footer that a plan that only stores uses no AI", async () => {
    storage.set("memora.add.importMode", "storeOnly");
    app({ "ingestion.findDuplicate": null });
    await compose();
    expect(costText()).toBe("Just keep it does not use AI. No\u00a0cost.");
    expect(estimateImport).not.toHaveBeenCalled();
  });

  it("prices a read file by its preview, as at least what it shows when the preview was cut", async () => {
    storage.set(reviewStructureStorageKey, "true");
    answer = priced;
    app({
      "ingestion.extractFileMetadata": {
        ...alienistaFile,
        preview: { text: "a".repeat(3_300), truncated: true }
      },
      "ingestion.findDuplicate": null
    });
    await renderPanel({ autoChooseFile: true });
    await settle(6);
    await click(button("Continue")!);
    await settle(4);
    expect(sizes.at(-1)).toBe(3);
    expect(costText()).toBe("At least $0.30 for this import (only part of the file was read).");
  });

  it("shows a book's amount in its structure review too, where the review lands", async () => {
    storage.set(reviewStructureStorageKey, "true");
    answer = priced;
    app({
      "ingestion.extractFileMetadata": {
        ...alienistaFile,
        draft: {
          ...alienistaFile.draft,
          values: { ...alienistaFile.draft.values, isbn13: "9788582850350" }
        },
        preview: { text: "a".repeat(3_300), truncated: false }
      },
      "ingestion.findDuplicate": null,
      "ingestion.previewFileStructure": sertoesStructure
    });
    await renderPanel({ autoChooseFile: true });
    await settle(6);
    await click(button("Review structure")!);
    await settle(6);
    expect(text()).toContain("chapters to create");
    expect(costText()).toBe("About $0.30 for this import.");
    expect(sizes.at(-1)).toBe(3);
  });

  it("says a failed estimate does not stop the import, and the save goes ahead", async () => {
    // Every estimate fails: the composer prices the empty text first, then the written one.
    estimateImport.mockImplementation(() => {
      throw new Error("offline");
    });
    const createManual = vi.fn(() => ({
      sourceItemId: "s-9",
      jobId: "j-9",
      duplicate: false,
      requiresStructureReview: false
    }));
    const onSaved = vi.fn();
    app({ "ingestion.findDuplicate": null, "ingestion.createManual": createManual });
    await compose({ onSaved });
    expect(costText()).toContain(
      "The cost could not be estimated. You can import without seeing the amount first"
    );
    expect(button("Try again")).toBeTruthy();
    const primary = [...dom.document.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Save⌘↵"
    )!;
    expect(primary.disabled, "the save does not wait for the estimate").toBe(false);
    await click(primary);
    await settle(4);
    expect(createManual).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalled();
    estimateImport.mockImplementation((input: { chunkCount: number }) => {
      sizes.push(input.chunkCount);
      return answer;
    });
  });

  it("opens Settings › IA from the no-model state, and the footer does not promise a second brain", async () => {
    storage.set("memora.add.importMode", "secondBrain");
    answer = { billing: "none" };
    const onOpenAiSettings = vi.fn();
    app({ "ingestion.findDuplicate": null }, false);
    await compose({ onOpenAiSettings });
    expect(costText()).toContain(
      "No writing model is ready: the source is only made searchable, with no notes. No\u00a0cost"
    );
    // The composer's footer names the mode in its chip (D46).
    expect(dom.document.querySelector("[data-composer-mode]")?.textContent).toContain(
      "Searchable and organized"
    );
    expect(text()).not.toContain("Second brain");
    await click(button("Set up a model")!);
    expect(onOpenAiSettings).toHaveBeenCalledTimes(1);
  });

  it("keeps naming the second brain when a writing model is ready", async () => {
    storage.set("memora.add.importMode", "secondBrain");
    app({ "ingestion.findDuplicate": null });
    await compose();
    expect(dom.document.querySelector("[data-composer-mode]")?.textContent).toContain(
      "Second brain"
    );
  });

  it("the host sends that action to memora://settings/ai", async () => {
    storage.set("memora.add.importMode", "secondBrain");
    answer = { billing: "none" };
    const onOpen = vi.fn();
    app({ "ingestion.findDuplicate": null }, false);
    await dom.render(
      <ImportHost
        t={en}
        address="memora://import"
        active
        onState={vi.fn()}
        onOpen={onOpen}
        portal={false}
        initialKind="PersonalNote"
      />
    );
    await settle(4);
    await type(fieldIn(dom.document, "compose-title")!, "Aula 6");
    await type(fieldIn(dom.document, "compose-text")!, "A recuperação ativa.");
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 450))));
    await settle(4);
    await click(button("Set up a model")!);
    expect(onOpen).toHaveBeenCalledWith("memora://settings/ai");
  });
});

describe("an entry goes to the composer focused, and one save makes one source (review r3)", () => {
  beforeEach(installStorage);
  beforeEach(() => composerSession.reset());
  afterEach(() => composerSession.reset());
  const createManual = vi.fn(() => ({
    sourceItemId: "s-r3",
    jobId: "j-r3",
    duplicate: false,
    requiresStructureReview: false
  }));
  beforeEach(() => createManual.mockClear());
  const inPanel = (id: string) => dom.document.querySelector(`[data-panel-id="${id}"]`)!;
  const field = (id: string, name: string) => fieldIn(inPanel(id), name)!;
  const panel = (kind: "PersonalNote" | "WebArticle") => (
    <ImportPanelNext
      t={en}
      active
      metadataEnrichmentEnabled={false}
      onSaved={vi.fn()}
      portal={false}
      initialKind={kind}
    />
  );

  it("hands two entries to the panel they name, never the other import panel, and saves once", async () => {
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "budget.estimateImport": { billing: "subscription" },
      "ingestion.findDuplicate": null,
      "ingestion.createManual": createManual
    });
    // An older saved layout with two import panels in one stack: p1 holds text, p2 is empty.
    await dom.render(
      <>
        <div data-panel-id="p1">{panel("PersonalNote")}</div>
        <div data-panel-id="p2">{panel("WebArticle")}</div>
      </>
    );
    await settle();
    await type(field("p1", "compose-text"), "Texto do primeiro");
    await settle();
    // Two entries for the composer the app focuses (p2, the second panel, not the first mounted).
    expect(composerSession.enter({ kind: "PersonalNote" }, "p2")).toBe(true);
    expect(composerSession.enter({ kind: "PersonalNote" }, "p2")).toBe(true);
    await settle(4);
    expect(valueOf(field("p1", "compose-text")), "the other composer keeps its text").toBe(
      "Texto do primeiro"
    );
    expect(
      inPanel("p2").querySelector('[data-field="compose-url"]'),
      "p2 took the note's kind"
    ).toBeNull();
    await type(field("p2", "compose-text"), "Nota da entrada");
    await settle();
    const save = [...inPanel("p2").querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "Save⌘↵"
    )!;
    await click(save);
    await settle(4);
    expect(createManual).toHaveBeenCalledTimes(1);
    expect((createManual.mock.calls[0] as unknown as [{ content: string }])[0].content).toBe(
      "Nota da entrada"
    );
  });

  it("keeps an entry for a panel not mounted yet until that panel's composer listens", async () => {
    const heard: string[] = [];
    const box = (id: string) => {
      const element = dom.document.createElement("div");
      element.setAttribute("data-panel-id", id);
      dom.document.body.append(element);
      return element;
    };
    const [first, later] = [box("p1"), box("p3")];
    const offFirst = composerSession.onEntry(
      () => heard.push("p1"),
      () => first
    );
    expect(composerSession.enter({ kind: "Video" }, "p3")).toBe(false);
    expect(heard).toEqual([]);
    const offLater = composerSession.onEntry(
      () => heard.push("p3"),
      () => later
    );
    await settle();
    expect(heard).toEqual(["p3"]);
    // With no target the first listener takes it, as before.
    expect(composerSession.enter({ kind: "Video" })).toBe(true);
    expect(heard).toEqual(["p3", "p1"]);
    offFirst();
    offLater();
  });
});
