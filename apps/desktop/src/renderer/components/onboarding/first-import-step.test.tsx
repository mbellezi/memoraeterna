// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents, type FakeAppEvents } from "../../lib/fake-app-events";
import { descriptorFromFile } from "../../workspace/add/add-descriptor";
import { planOfMode } from "../../workspace/add/add-model";
import { writerFixtures } from "../../workspace/add/add-screen-fixtures";
import { FirstImportStep } from "../../workspace/panels/import/FirstImportStep";
import { alienistaFile } from "../../workspace/panels/import/screen-fixtures";

/**
 * Onboarding's step 3 is the rebuilt import's `FirstImportStep` (D20, T208): the first source in two
 * gestures, "Escolher arquivo" then the picker's "Abrir"; the import starts on the choice with the
 * mode shown, follows its own run's progress and lands on the source.
 */

const en = createTranslator("en");
let dom: TestDom;
let events: FakeAppEvents;
let calls: Array<{ path: string; args: unknown }>;

beforeEach(() => {
  dom = createTestDom();
  calls = [];
});
afterEach(async () => {
  await dom.dispose();
  Reflect.deleteProperty(globalThis.window, "app");
});

type Answer = (args: never) => unknown;

/** `window.app.<area>.<method>(...)` answers from `answers`; a missing answer rejects. */
function installApp(answers: Record<string, unknown>) {
  events = createFakeAppEvents();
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
const called = (path: string) => calls.filter((call) => call.path === path);

const writer = writerFixtures(true);
const requestIdOf = () =>
  (called("ingestion.extractFileMetadata")[0]?.args as { requestId: string }).requestId;

describe("onboarding's step 3: the first source in two gestures", () => {
  it("imports the chosen file in the shown mode with the file's own descriptor, then lands on it", async () => {
    installApp({
      ...writer,
      "ingestion.extractFileMetadata": alienistaFile,
      "ingestion.importFile": { sourceItemId: "s-1", jobId: "j-1", duplicate: null }
    });
    const onSaved = vi.fn();
    await dom.render(<FirstImportStep t={en} onSaved={onSaved} />);
    await settle();
    // Nothing runs before the person acts: the drop zone waits with its one button.
    expect(called("ingestion.extractFileMetadata")).toHaveLength(0);
    const choose = button("Choose file");
    expect(choose, "the step offers Choose file").toBeTruthy();
    await click(choose!);
    await settle(5);
    // Gesture 1 (the button) and gesture 2 (the picker's Open, not a click here): the import began.
    const [importCall] = called("ingestion.importFile");
    expect(importCall, "the import started on the choice").toBeTruthy();
    const request = importCall!.args as {
      descriptor: unknown;
      duplicatePolicy: string;
      processingPlan: unknown;
    };
    expect(JSON.stringify(request.descriptor)).toBe(
      JSON.stringify(descriptorFromFile(alienistaFile))
    );
    expect(request.duplicatePolicy).toBe("ignore");
    // A writer is ready, so the shown mode is the second brain's plan.
    expect(request.processingPlan).toEqual(planOfMode("secondBrain"));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0]![0]).toBe("s-1");
  });

  it("imports in the mode the person chose here: store only is a plan with no model stage", async () => {
    installApp({
      ...writer,
      "ingestion.extractFileMetadata": alienistaFile,
      "ingestion.importFile": { sourceItemId: "s-2", jobId: null, duplicate: null }
    });
    await dom.render(<FirstImportStep t={en} onSaved={vi.fn()} />);
    await settle();
    const storeOnly = button(en("addFlow.modes.storeOnly.name"));
    expect(storeOnly, "the mode group offers store-only").toBeTruthy();
    await click(storeOnly!);
    await click(button("Choose file")!);
    await settle(5);
    const request = called("ingestion.importFile")[0]!.args as { processingPlan: unknown };
    expect(request.processingPlan).toEqual(planOfMode("storeOnly"));
  });

  it("shows the progress of its own run and ignores another run's", async () => {
    let finish: (value: unknown) => void = () => undefined;
    installApp({
      ...writer,
      "ingestion.extractFileMetadata": alienistaFile,
      "ingestion.importFile": () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    });
    await dom.render(<FirstImportStep t={en} onSaved={vi.fn()} />);
    await settle();
    await click(button("Choose file")!);
    await settle(3);
    const own = requestIdOf();
    await dom.act(() =>
      events.emit({
        type: "import.progress",
        runId: own,
        fileIndex: 0,
        fraction: 0.37,
        stage: "processing_pages"
      })
    );
    expect(text()).toContain("37%");
    // The import under way has its plan: the mode cannot be changed meanwhile.
    expect(button(en("addFlow.modes.storeOnly.name"))?.disabled).toBe(true);
    // The mode the import uses stays marked while the group rests.
    const chosen = button(en("addFlow.modes.secondBrain.name"));
    expect(chosen?.getAttribute("data-state")).toBe("on");
    expect(chosen?.className).toContain("disabled:data-[state=on]:bg-surface");
    expect(button(en("addFlow.modes.storeOnly.name"))?.getAttribute("data-state")).toBe("off");
    await dom.act(() =>
      events.emit({
        type: "import.progress",
        runId: "00000000-0000-4000-8000-0000000000ff",
        fileIndex: 0,
        fraction: 0.9
      })
    );
    expect(text()).toContain("37%");
    expect(text()).not.toContain("90%");
    await dom.act(() => finish({ sourceItemId: "s-3", jobId: null, duplicate: null }));
  });

  it("starts nothing when the picker is closed without a file, and the zone is ready again", async () => {
    installApp({ ...writer, "ingestion.extractFileMetadata": null });
    const onSaved = vi.fn();
    await dom.render(<FirstImportStep t={en} onSaved={onSaved} />);
    await settle();
    await click(button("Choose file")!);
    await settle(3);
    expect(called("ingestion.importFile")).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
    expect(button("Choose file")?.disabled).toBe(false);
    expect(dom.document.querySelector("[role='progressbar'], [role='alert']")).toBeNull();
  });

  it.each([
    ["errors.ingestion.noText", "empty", "status"],
    ["pdf: bad xref", "error", "alert"]
  ])(
    "says a file it cannot read (%s) as the step's own %s state and offers another try",
    async (message, state, role) => {
      installApp({
        ...writer,
        "ingestion.extractFileMetadata": () => {
          throw new Error(message);
        }
      });
      const onReadState = vi.fn();
      await dom.render(<FirstImportStep t={en} onSaved={vi.fn()} onReadState={onReadState} />);
      await settle();
      await click(button("Choose file")!);
      await settle(3);
      expect(onReadState).toHaveBeenLastCalledWith(state);
      expect(dom.document.querySelector(`[role='${role}']`)).not.toBeNull();
      expect(
        dom.document.querySelector("[data-surface='first-import-step']")?.getAttribute("data-state")
      ).toBe(state);
      expect(called("ingestion.importFile")).toHaveLength(0);
      // Nothing is stuck: the button chooses again.
      expect(button("Choose file")?.disabled).toBe(false);
    }
  );
});

describe("a file dropped on step 3", () => {
  const ready = (name: string, n: number) => ({
    status: "ready" as const,
    fileToken: `00000000-0000-4000-8000-0000000000${n}`,
    name,
    size: 10,
    kind: "pdf",
    mimeType: "application/pdf",
    draft: alienistaFile.draft
  });
  const drop = async (names: string[]) => {
    const files = names.map((name) => ({ name }));
    const event = new dom.window.Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files, items: [] } });
    await dom.act(() => void dom.window.dispatchEvent(event));
    return event;
  };

  it("starts the import with the dropped file, in the shown mode, and lands on it", async () => {
    installApp({
      ...writer,
      "ingestion.prepareDroppedFiles": (files: Array<{ name: string }>) =>
        files.map((file) => ready(file.name, 11)),
      "ingestion.importFile": { sourceItemId: "s-9", jobId: "j-9", duplicate: null }
    });
    const onSaved = vi.fn();
    await dom.render(<FirstImportStep t={en} onSaved={onSaved} />);
    await settle();
    const event = await drop(["paper.pdf"]);
    await settle(5);
    expect(event.defaultPrevented).toBe(true);
    expect(called("ingestion.extractFileMetadata")).toHaveLength(0);
    const request = called("ingestion.importFile")[0]!.args as {
      fileToken: string;
      processingPlan: unknown;
    };
    expect(request.fileToken).toBe(ready("paper.pdf", 11).fileToken);
    expect(request.processingPlan).toEqual(planOfMode("secondBrain"));
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0]![0]).toBe("s-9");
  });

  it("lands on the first of several files, and the others follow it into the Library", async () => {
    installApp({
      ...writer,
      "ingestion.prepareDroppedFiles": (files: Array<{ name: string }>) =>
        files.map((file, index) => ready(file.name, 20 + index)),
      "ingestion.importFile": () => ({ sourceItemId: "s-1", jobId: null, duplicate: null })
    });
    const onSaved = vi.fn();
    await dom.render(<FirstImportStep t={en} onSaved={onSaved} />);
    await settle();
    await drop(["one.pdf", "two.pdf", "three.pdf"]);
    await settle(8);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(called("ingestion.importFile")).toHaveLength(3);
  });

  it("says a refused file as the step's own state and imports nothing", async () => {
    installApp({
      ...writer,
      "ingestion.prepareDroppedFiles": (files: Array<{ name: string }>) =>
        files.map((file) => ({ status: "refused", name: file.name, reason: "unsupported" }))
    });
    const onReadState = vi.fn();
    const onSaved = vi.fn();
    await dom.render(<FirstImportStep t={en} onSaved={onSaved} onReadState={onReadState} />);
    await settle();
    await drop(["song.mp3"]);
    await settle(5);
    expect(called("ingestion.importFile")).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onReadState).toHaveBeenLastCalledWith("error");
    expect(text()).toContain("Format not accepted");
    expect(button("Choose file")?.disabled).toBe(false);
  });
});
