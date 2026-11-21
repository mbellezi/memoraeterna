// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../lib/fake-app-events";
import { descriptorFromFile } from "../../add/add-descriptor";
import { writerFixtures } from "../../add/add-screen-fixtures";
import { sourceFixture } from "../source/source-panel-fixtures";
import { ImportHost } from "./ImportHost";
import { ImportPanelNext } from "./ImportPanelNext";
import { MoreOptions } from "./MoreOptions";
import { SourceEditForm } from "./SourceEditForm";
import { StructureEditor } from "./StructureEditor";
import { alienistaFile, sertoesStructure } from "./screen-fixtures";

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
  async function renderEditor(onImport = vi.fn()) {
    await dom.render(
      <StructureEditor
        t={en}
        structure={sertoesStructure}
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

  it("moves a row with ⌘↓ and undoes it with ⌘Z", async () => {
    const onImport = await renderEditor();
    const before = titles();
    const prelim = rowNamed("Preliminares");
    dom.key(prelim, "ArrowDown", { metaKey: true });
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
