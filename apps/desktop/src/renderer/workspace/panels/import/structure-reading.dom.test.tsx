// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createTranslator } from "@app/i18n";

import type {
  FileStructurePreview,
  StructureReadingDescription,
  StructureReadingResult
} from "../../../../shared/ipc";
import { createFakeAppEvents } from "../../../lib/fake-app-events";
import { planOfMode } from "../../add/add-model";
import { writerFixtures } from "../../add/add-screen-fixtures";
import { ImportPanelNext } from "./ImportPanelNext";
import { reviewStructureStorageKey } from "./import-options";
import {
  alienistaFile,
  readingDescription,
  sertoesAiReading,
  sertoesSameReading,
  sertoesStructure
} from "./screen-fixtures";
import { StructureEditor, type StructureEditorReading } from "./StructureEditor";
import type { Division } from "./structure-model";
import { promptsAddress, structureReaderAddress } from "./structure-reading";

/**
 * The structure reading in the review (F7): asked on demand, disclosed before anything is sent,
 * arriving as a second tab whose edits are its own, cancelled when the person cancels or leaves,
 * and said in words when it cannot be asked or fails. Over a fake `window.app`; no AI call.
 */

const en = createTranslator("en");
let dom: TestDom;
let calls: Array<{ path: string; args: unknown }>;
const fileToken = "00000000-0000-4000-8000-000000000301";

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
                      typeof answer === "function"
                        ? (answer as (args: never) => unknown)(args)
                        : answer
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
const rows = () => [...dom.document.querySelectorAll('[role="treeitem"]')] as HTMLElement[];
const rowNamed = (title: string) => rows().find((row) => row.textContent?.includes(title))!;
const tab = (key: "auto" | "ai") =>
  dom.document.querySelector<HTMLButtonElement>(`[data-reading-tab="${key}"]`);
const summary = () =>
  [...dom.document.querySelectorAll("span")].find((span) =>
    /chapters? to create/u.test(span.textContent ?? "")
  )?.textContent;
const evidenceKinds = (divisions: Array<{ evidence: Array<{ kind: string }> }>) =>
  new Set(divisions.flatMap((division) => division.evidence.map((item) => item.kind)));

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
};

const fileReading = (over: Partial<StructureEditorReading> = {}): StructureEditorReading => ({
  origin: { kind: "file", fileToken, sourceType: "Book" },
  plan: planOfMode("secondBrain"),
  ...over
});

async function renderEditor({
  describe = readingDescription("subscription") as StructureReadingDescription,
  request = sertoesAiReading() as StructureReadingResult | (() => unknown),
  reading = fileReading(),
  structure = sertoesStructure,
  onImport = vi.fn<(divisions: Division[]) => void>(),
  onLater = vi.fn<(divisions: Division[]) => void>(),
  onBack = vi.fn<() => void>()
}: {
  describe?: StructureReadingDescription | (() => unknown);
  request?: StructureReadingResult | (() => unknown);
  reading?: StructureEditorReading;
  structure?: FileStructurePreview;
  onImport?: Mock<(divisions: Division[]) => void>;
  onLater?: Mock<(divisions: Division[]) => void>;
  onBack?: Mock<() => void>;
} = {}) {
  installApp({
    "ingestion.describeStructureReading": describe,
    "ingestion.requestStructureReading": request,
    "ingestion.cancelStructureReading": true
  });
  await dom.render(
    <StructureEditor
      t={en}
      structure={structure}
      sourceTitle="Os sertões"
      modeName="Second brain"
      onImport={onImport}
      onLater={onLater}
      onBack={onBack}
      reading={reading}
    />
  );
  await settle();
  return { onImport, onLater, onBack };
}

async function askAndSend() {
  await click(button("Ask the AI for its reading")!);
  await settle();
  await click(dom.document.querySelector("[data-ai-reading-send]")!);
  await settle();
}

describe("asking for the AI's reading", () => {
  it("offers it near the summary, says what would be sent before sending, and opens its tab when it arrives", async () => {
    await renderEditor();
    expect(called("ingestion.describeStructureReading")).toHaveLength(1);
    expect(called("ingestion.requestStructureReading")).toHaveLength(0);
    const ask = button("Ask the AI for its reading")!;
    expect(ask.getAttribute("aria-expanded")).toBe("false");
    // The action is not in the footer with the import's buttons.
    expect(ask.closest("footer")).toBeNull();

    await click(ask);
    await settle();
    expect(ask.getAttribute("aria-expanded")).toBe("true");
    // Opening it checks again (a reader chosen in Settings meanwhile counts); still no AI call.
    expect(called("ingestion.describeStructureReading")).toHaveLength(2);
    expect(called("ingestion.requestStructureReading")).toHaveLength(0);
    const panel = dom.document.getElementById(ask.getAttribute("aria-controls")!)!;
    expect(panel.textContent).toContain("Who reads");
    expect(panel.textContent).toContain("gpt-5.6-luna, at ChatGPT / Codex");
    expect(panel.textContent).toContain("(the same as Quick writing)");
    expect(panel.textContent).toContain("What leaves this computer");
    expect(panel.textContent).toContain(
      "The file’s outline and the document’s heading lines (214 lines), never the whole text."
    );
    expect(panel.textContent).toContain("Up to about 13K tokens.");
    expect(panel.textContent).toContain("Covered by your subscription, with no per-use charge.");

    await click(dom.document.querySelector("[data-ai-reading-send]")!);
    await settle();
    const [request] = called("ingestion.requestStructureReading");
    expect(request!.args).toMatchObject({
      origin: { kind: "file", fileToken, sourceType: "Book" },
      plan: planOfMode("secondBrain")
    });
    expect((request!.args as { requestId: string }).requestId).toMatch(/^[0-9a-f-]{36}$/u);

    // Two readings, the AI's open, each with its count in the kind's own word.
    expect(tab("ai")?.getAttribute("aria-selected")).toBe("true");
    expect(tab("auto")?.getAttribute("aria-selected")).toBe("false");
    expect(tab("auto")?.textContent).toContain("Automatic·10 chapters");
    expect(tab("ai")?.textContent).toContain("AI·11 chapters");
    // Marked as generated by AI in words, never colour alone.
    expect(tab("ai")?.textContent).toContain("Reading generated by AI");
    expect(text()).toContain("structure read by the AI (gpt-5.6-luna)");
    expect(text()).toContain("Capítulo V — A seca");
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    expect(text()).toContain(
      "The automatic reading has 10 chapters; the AI’s, 11 chapters. 10 divisions start at the same place in both."
    );
    expect(text()).toContain("The model’s note (medium confidence):");
    expect(dom.document.querySelector("q")?.textContent).toBe(
      "The PDF outline lists chapters IV and V separately; the figure caption is not a division."
    );
    expect(text()).toContain(
      "2 lines the model pointed to did not match the document and were left out."
    );
    expect(text()).not.toContain("became headings only");
    const live = [...dom.document.querySelectorAll('[aria-live="polite"]')].map(
      (node) => node.textContent
    );
    expect(live).toContain(
      "AI reading open: 11 chapters. The other reading stays in the tab beside it."
    );
    // The offer is gone: the tabs are the choice now.
    expect(button("Ask the AI for its reading")).toBeUndefined();
  });

  it("closes the disclosure with Cancel or Escape and sends nothing", async () => {
    await renderEditor();
    await click(button("Ask the AI for its reading")!);
    await settle();
    await click(button("Cancel")!);
    expect(button("Ask the AI for its reading")!.getAttribute("aria-expanded")).toBe("false");
    await click(button("Ask the AI for its reading")!);
    await settle();
    dom.key(dom.document.querySelector("[data-ai-reading-send]")!, "Escape");
    await settle();
    expect(button("Ask the AI for its reading")!.getAttribute("aria-expanded")).toBe("false");
    expect(called("ingestion.requestStructureReading")).toHaveLength(0);
  });

  it.each([
    ["per_token", "gpt-4.1, at OpenAI", "Up to $0.03."],
    [
      "per_token_unknown",
      "gpt-4.1, at OpenAI",
      "This model’s price is not known; at most about $0.03."
    ],
    [
      "local",
      "qwen3-8b-mlx, on this computer",
      "Nothing leaves this computer and nothing is charged."
    ]
  ] as const)("discloses a %s route's reader and cost", async (billing, who, cost) => {
    await renderEditor({ describe: readingDescription(billing) });
    await click(button("Ask the AI for its reading")!);
    await settle();
    expect(text()).toContain(who);
    expect(text()).toContain(cost);
    // A reader chosen for the reading itself does not say it follows Quick writing.
    expect(text()).not.toContain("the same as Quick writing");
    expect(text()).toContain(billing === "local" ? "What it reads" : "What leaves this computer");
  });

  it("says a price under a cent as less than a cent, never as free", async () => {
    const description = readingDescription("per_token");
    await renderEditor({
      describe: {
        ...description,
        cost: { billing: "per_token", usdAtMost: 0.002, known: true }
      } as StructureReadingDescription
    });
    await click(button("Ask the AI for its reading")!);
    await settle();
    expect(text()).toContain("Less than $0.01.");
  });
});

describe("two readings, each its own", () => {
  it("keeps each reading's edits and undo while switching, and imports the reading shown", async () => {
    const { onImport, onLater } = await renderEditor();
    await askAndSend();
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    // An edit in the AI's reading.
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    expect(summary()).toBe("10 chapters to create · 2 skipped");

    // The automatic reading is as it was; its own edit stays its own.
    await click(tab("auto")!);
    expect(tab("auto")?.getAttribute("aria-selected")).toBe("true");
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    expect(text()).toContain("structure detected by the headings");
    // Its folds are its own too: "A terra" opens here as it did not in the AI's tab.
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    dom.key(rowNamed("Capítulo II"), " ");
    await settle();
    expect(summary()).toBe("9 chapters to create · 2 skipped");

    // Arrows move between the tabs (one tab stop), and ⌘Z undoes only the reading shown.
    dom.key(tab("auto")!, "ArrowRight");
    await settle();
    expect(tab("ai")?.getAttribute("aria-selected")).toBe("true");
    expect(tab("ai")?.getAttribute("tabindex")).toBe("0");
    expect(tab("auto")?.getAttribute("tabindex")).toBe("-1");
    expect(summary()).toBe("10 chapters to create · 2 skipped");
    dom.key(rowNamed("Preliminares"), "z", { metaKey: true });
    await settle();
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    dom.key(tab("ai")!, "Home");
    await settle();
    expect(summary()).toBe("9 chapters to create · 2 skipped");

    // "Importar" takes the reading shown: here the automatic one, edited.
    await click(button("Import 9 chapters")!);
    const automatic = onImport.mock.calls[0]![0] as Array<{
      evidence: Array<{ kind: string }>;
    }>;
    expect(evidenceKinds(automatic).has("ai-proposal")).toBe(false);

    // …and the AI's when its tab is open, as "Continuar depois" does.
    dom.key(tab("auto")!, "End");
    await settle();
    await click(button("Import 11 chapters")!);
    const fromAi = onImport.mock.calls[1]![0] as Array<{
      title: string;
      evidence: Array<{ kind: string; source: string }>;
      metadata: Record<string, unknown>;
    }>;
    expect(fromAi.map((item) => item.title)).toContain("Capítulo V — A seca");
    expect(fromAi.every((item) => item.evidence.some((e) => e.kind === "ai-proposal"))).toBe(true);
    expect(fromAi.every((item) => item.metadata.derivedFrom === "ai-proposal")).toBe(true);
    await click(button("Finish later")!);
    expect((onLater.mock.calls[0]![0] as unknown[]).length).toBe(fromAi.length);
  });

  it("restores the AI's own reading in its tab, never the automatic one", async () => {
    await renderEditor();
    await askAndSend();
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    await click(button("Restore the AI reading")!);
    await settle();
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    expect(text()).toContain("AI reading restored.");
  });

  it("names a draft the person kept “Current”, not the detector's reading", async () => {
    await renderEditor({
      reading: fileReading({
        origin: { kind: "stored", structureId: "00000000-0000-4000-8000-000000000302" },
        current: true
      })
    });
    await askAndSend();
    expect(
      (called("ingestion.requestStructureReading")[0]!.args as { origin: unknown }).origin
    ).toEqual({ kind: "stored", structureId: "00000000-0000-4000-8000-000000000302" });
    expect(tab("auto")?.textContent).toContain("Current·10 chapters");
    expect(text()).toContain("The current reading has 10 chapters");
  });

  it("says an identical reading is identical and offers no choice", async () => {
    await renderEditor({ request: sertoesSameReading() });
    await askAndSend();
    expect(tab("ai")).toBeNull();
    expect(text()).toContain(
      "The AI divided the document at the same places, with the same titles (10 chapters): the automatic reading stays, with nothing to choose."
    );
    expect(text()).toContain("structure detected by the headings");
    expect(button("Ask the AI for its reading")).toBeUndefined();
  });
});

describe("cancelling and leaving", () => {
  it("cancels a reading under way, back to the offer with nothing said, and drops its late answer", async () => {
    const answer = deferred<StructureReadingResult>();
    await renderEditor({ request: () => answer.promise });
    await askAndSend();
    expect(text()).toContain("The AI is reading the outline and headings…");
    // The tree stays usable while it reads.
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    expect(summary()).toBe("9 chapters to create · 2 skipped");
    const requestId = (
      called("ingestion.requestStructureReading")[0]!.args as { requestId: string }
    ).requestId;
    await click(button("Cancel reading")!);
    await settle();
    expect(called("ingestion.cancelStructureReading")[0]!.args).toEqual({ requestId });
    expect(button("Ask the AI for its reading")).toBeTruthy();
    expect(text()).not.toContain("The AI is reading");
    await dom.act(async () => answer.resolve(sertoesAiReading()));
    await settle();
    expect(tab("ai")).toBeNull();
    expect(summary()).toBe("9 chapters to create · 2 skipped");
  });

  it.each([
    ["Back", "onBack"],
    ["Finish later", "onLater"],
    ["Import 10 chapters", "onImport"]
  ] as const)("cancels a reading under way on “%s”", async (label, handler) => {
    const handlers = await renderEditor({ request: () => new Promise(() => undefined) });
    await askAndSend();
    await click(button(label)!);
    expect(called("ingestion.cancelStructureReading")).toHaveLength(1);
    expect(handlers[handler]).toHaveBeenCalledTimes(1);
  });

  it("cancels a reading under way when the review goes away", async () => {
    await renderEditor({ request: () => new Promise(() => undefined) });
    await askAndSend();
    await dom.render(<div />);
    expect(called("ingestion.cancelStructureReading")).toHaveLength(1);
  });
});

describe("when it cannot be asked, or fails", () => {
  it("says a failed call in words, keeps the automatic reading and tries again from the disclosure", async () => {
    let answer: StructureReadingResult = { ok: false, reason: "call_failed", usage: null };
    await renderEditor({ request: () => answer });
    await askAndSend();
    expect(text()).toContain("Could not reach the model. Nothing changed in the structure.");
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    expect(tab("ai")).toBeNull();
    answer = sertoesAiReading();
    await click(button("Try again")!);
    await settle();
    // The retry shows the estimate again before it sends.
    expect(text()).toContain("Who reads");
    await click(dom.document.querySelector("[data-ai-reading-send]")!);
    await settle();
    expect(tab("ai")?.getAttribute("aria-selected")).toBe("true");
  });

  it.each([
    ["invalid_answer", "The model’s answer could not be used. Nothing changed in the structure."],
    ["no_units", "The AI’s reading brought no usable divisions; nothing changed in the structure."],
    [
      "invalid_tree",
      "The AI’s reading brought no usable divisions; nothing changed in the structure."
    ]
  ] as const)("says %s in the person's words", async (reason, words) => {
    await renderEditor({ request: { ok: false, reason, usage: null } });
    await askAndSend();
    expect(text()).toContain(words);
    expect(button("Try again")).toBeTruthy();
  });

  it("points a lost outline placeholder at the model instructions", async () => {
    const onOpenSetting = vi.fn();
    await renderEditor({
      request: { ok: false, reason: "prompt_invalid", usage: null },
      reading: fileReading({ onOpenSetting })
    });
    await askAndSend();
    expect(text()).toContain(
      "The Structure reader’s instructions were edited and lost the place where the outline goes."
    );
    await click(button("Open Model instructions")!);
    expect(onOpenSetting).toHaveBeenCalledWith(promptsAddress);
  });

  it("says why it is unavailable, with the way to fix it where there is one", async () => {
    const onOpenSetting = vi.fn();
    await renderEditor({
      describe: { available: false, reason: "no_writer", reader: null },
      reading: fileReading({ onOpenSetting })
    });
    expect(text()).toContain("AI reading unavailable. No model is ready to read the structure.");
    expect(button("Ask the AI for its reading")).toBeUndefined();
    await click(button("Choose one in Structure reading")!);
    expect(onOpenSetting).toHaveBeenCalledWith(structureReaderAddress);
  });

  it.each([
    ["oversized", "This document’s outline is too large for the Structure reader."],
    ["plan_without_ai", "The import mode you chose uses no AI."],
    ["no_evidence", "This document has no outline or heading lines for the AI to read."],
    ["structure_not_editable", "This structure is already confirmed and can no longer change."]
  ] as const)("says %s without a link it cannot offer", async (reason, words) => {
    await renderEditor({
      describe: { available: false, reason, reader: null },
      reading: fileReading({ onOpenSetting: vi.fn() })
    });
    expect(text()).toContain(`AI reading unavailable. ${words}`);
    expect(button("Choose one in Structure reading")).toBeUndefined();
  });

  it("hides the offer for a kind it does not read, and offers nothing without a reading", async () => {
    await renderEditor({
      describe: { available: false, reason: "unsupported_kind", reader: null }
    });
    expect(text()).not.toContain("AI reading");
    expect(text()).not.toContain("Ask the AI");
    await dom.dispose();
    dom = createTestDom();
    calls = [];
    installApp({});
    await dom.render(
      <StructureEditor
        t={en}
        structure={sertoesStructure}
        sourceTitle="Os sertões"
        modeName="Second brain"
        onImport={vi.fn()}
      />
    );
    await settle();
    expect(called("ingestion.describeStructureReading")).toHaveLength(0);
    expect(text()).not.toContain("Ask the AI");
  });

  it("says a check that failed and checks again", async () => {
    let fail = true;
    await renderEditor({
      describe: () => {
        if (fail) throw new Error("errors.common.unknown");
        return readingDescription("subscription");
      }
    });
    expect(text()).toContain("Could not check whether the AI can read this document.");
    fail = false;
    await click(button("Try again")!);
    await settle();
    expect(button("Ask the AI for its reading")).toBeTruthy();
  });
});

describe("in the import panel", () => {
  const storage = new Map<string, string>();
  beforeEach(() => {
    storage.clear();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, String(value)),
        removeItem: (key: string) => void storage.delete(key)
      }
    });
  });

  it("asks for a previewed book's reading with the import's plan, and confirms the reading shown", async () => {
    storage.set(reviewStructureStorageKey, "true");
    const book = {
      ...alienistaFile,
      draft: {
        ...alienistaFile.draft,
        values: { ...alienistaFile.draft.values, isbn13: "9788582850350" }
      }
    };
    const confirmStructure = vi.fn(() => ({ queued: [{ jobId: "j-1" }] }));
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.extractFileMetadata": book,
      "ingestion.findDuplicate": null,
      "ingestion.previewFileStructure": sertoesStructure,
      "ingestion.importFile": {
        sourceItemId: "s-1",
        documentId: null,
        ingestionRunId: null,
        jobId: null,
        batchId: null,
        structureId: "structure-1",
        requiresStructureReview: true,
        duplicate: false
      },
      "ingestion.confirmStructure": confirmStructure,
      "ingestion.describeStructureReading": readingDescription("subscription"),
      "ingestion.requestStructureReading": sertoesAiReading(),
      "ingestion.cancelStructureReading": true
    });
    const onOpenSetting = vi.fn();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={vi.fn()}
        onOpenSetting={onOpenSetting}
        portal={false}
        autoChooseFile
      />
    );
    await settle(6);
    await click(button("Review structure")!);
    await settle(5);
    const [describe] = called("ingestion.describeStructureReading");
    expect(describe!.args).toMatchObject({
      origin: { kind: "file", fileToken: book.fileToken, sourceType: "Book" }
    });
    // The disclosure's "Change" opens the reader's own Settings route.
    await click(button("Ask the AI for its reading")!);
    await settle();
    await click(button("Change")!);
    expect(onOpenSetting).toHaveBeenCalledWith(structureReaderAddress);
    await click(dom.document.querySelector("[data-ai-reading-send]")!);
    await settle();
    expect(tab("ai")?.getAttribute("aria-selected")).toBe("true");
    await click(button("Import 11 chapters")!);
    await settle(5);
    const sent = (confirmStructure.mock.calls[0] as unknown as [{ divisions: unknown[] }])[0];
    expect(sent.divisions).toHaveLength(sertoesAiReading().divisions.length);
    expect(
      evidenceKinds(sent.divisions as Array<{ evidence: Array<{ kind: string }> }>).has(
        "ai-proposal"
      )
    ).toBe(true);
  });
});
