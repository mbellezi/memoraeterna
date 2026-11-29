// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DOMParser as LinkedomParser } from "linkedom";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../../lib/fake-app-events";
import { addModeStorageKey } from "../../../add/add-flow";
import { writerFixtures } from "../../../add/add-screen-fixtures";
import { ImportHost } from "../ImportHost";
import { ImportPanelNext } from "../ImportPanelNext";
import { pasteInto, typingField } from "./__fixtures__/textarea-dom";
import { composerSession } from "./composer-session";
import {
  draftStorageKey,
  manualDraftParam,
  newManualDraftKey,
  readDraft,
  readDrafts,
  writeDraft
} from "./draft-store";
import { Component as ImportPanel } from "../../import.panel";

/** The one manual draft kept (F7: each new source writes under a key of its own). */
const onlyDraft = () => {
  const entries = readDrafts();
  expect(entries).toHaveLength(1);
  return { key: entries[0]!.key, ...readDraft(entries[0]!.key)! };
};
import { fieldIn } from "./composer-ids";

/**
 * T236's composer in a real DOM over a fake `window.app` (D46): the kind from the address, the
 * live title, the save gate, the direct save with its duplicate band, ⌘⇧↵, the draft, the YouTube
 * switch and the lone link, the mode chip and the one-composer entries.
 */

const en = createTranslator("en");
let dom: TestDom;
let calls: Array<{ path: string; args: unknown }>;
const storage = new Map<string, string>();

beforeEach(() => {
  // Radix's radio asks whether it sits in a form; linkedom has no form element class.
  (globalThis as unknown as Record<string, unknown>).HTMLFormElement ??= class {};
  dom = createTestDom();
  calls = [];
  storage.clear();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, String(value)),
      removeItem: (key: string) => void storage.delete(key)
    }
  });
  composerSession.reset();
});
afterEach(async () => {
  vi.useRealTimers();
  await dom.dispose();
  Reflect.deleteProperty(globalThis.window, "app");
});

function installApp(answers: Record<string, unknown>) {
  const events = createFakeAppEvents();
  (globalThis.window as unknown as { app: unknown }).app = new Proxy(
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
                        ? (answer as (a: never) => unknown)(args)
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
}

const saved = (id = "00000000-0000-4000-8000-000000000001", duplicate = false) => ({
  sourceItemId: id,
  documentId: null,
  ingestionRunId: null,
  jobId: null,
  batchId: null,
  structureId: null,
  requiresStructureReview: false,
  duplicate
});
const existing = {
  id: "00000000-0000-4000-8000-0000000000aa",
  title: "Aula 6",
  type: "PersonalNote"
};

const settle = async (rounds = 3) => {
  for (let round = 0; round < rounds; round += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const wait = (ms: number) =>
  dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const text = () => dom.document.body.textContent ?? "";
const byId = (id: string) => (fieldIn(dom.document, id) ?? dom.document.getElementById(id))!;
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
const valueOf = (element: Element) => (propsOf(element) as unknown as { value?: string }).value;
const type = (input: Element, value: string) =>
  dom.act(() => propsOf(input).onChange?.({ target: { value }, currentTarget: { value } }));
const readOnly = (element: Element) =>
  Boolean((propsOf(element) as unknown as { readOnly?: boolean }).readOnly);
const called = (path: string) => calls.filter((call) => call.path === path);
/** A key in the text, focused as in the app (see `typingField`). */
const keyInText = (init: Record<string, unknown>) => {
  const field = byId("compose-text") as HTMLTextAreaElement;
  typingField(dom, field, 0);
  return dom.key(field, "Enter", init);
};
const save = () => keyInText({ metaKey: true });
const saveAnother = () => keyInText({ metaKey: true, shiftKey: true });

function app(extra: Record<string, unknown> = {}) {
  installApp({
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
    "budget.estimateImport": { billing: "subscription" },
    "ingestion.findDuplicate": null,
    "ingestion.createManual": saved(),
    ...extra
  });
}

async function compose(props: Partial<Parameters<typeof ImportPanelNext>[0]> = {}) {
  const onSaved = vi.fn();
  const onDirtyChange = vi.fn();
  await dom.render(
    <ImportPanelNext
      t={en}
      active
      metadataEnrichmentEnabled={false}
      initialKind="PersonalNote"
      onSaved={onSaved}
      onDirtyChange={onDirtyChange}
      onOpenSource={vi.fn()}
      portal={false}
      {...props}
    />
  );
  await settle();
  return { onSaved, onDirtyChange };
}

describe("the composer's entry by address (D46, section 3.13)", () => {
  it("opens a kind=WebArticle address on the composer with the link field, not the start page", async () => {
    app();
    await dom.render(
      <ImportHost
        t={en}
        address="memora://import?kind=WebArticle"
        active
        onState={() => undefined}
        onOpen={vi.fn()}
        portal={false}
      />
    );
    await settle(4);
    expect(fieldIn(dom.document, "compose-url"), "the link field").toBeTruthy();
    expect(text()).not.toContain("Drop a file here");
    expect(text()).toContain("Web article");
  });
});

describe("the one-screen note", () => {
  it("lets the title follow the first line without its #, until the person writes one", async () => {
    app();
    await compose();
    await type(byId("compose-text"), "\n## Memória de trabalho\n\nO texto.");
    expect(valueOf(byId("compose-title"))).toBe("Memória de trabalho");
    expect(text()).toContain("title follows line 1");
    await type(byId("compose-title"), "Aula 7");
    await type(byId("compose-text"), "Outra primeira linha");
    expect(valueOf(byId("compose-title"))).toBe("Aula 7");
    expect(text()).not.toContain("title follows line 1");
    // Emptied, the title follows the text again.
    await type(byId("compose-title"), "");
    expect(valueOf(byId("compose-title"))).toBe("Outra primeira linha");
  });

  it("rests Save until there is text, and holds a periodical issue until its publication title", async () => {
    app();
    await compose();
    expect(button("Save")?.disabled).toBe(true);
    save();
    await settle();
    expect(called("ingestion.createManual")).toHaveLength(0);
    await type(byId("compose-text"), "Uma nota");
    expect(button("Save")?.disabled).toBe(false);
    await dom.dispose();
    storage.clear();
    dom = createTestDom();
    await compose({ initialKind: "PeriodicalIssue" });
    // An issue opens on the container entry (T242, frame 7g): "Criar edição" creates it with its
    // record only; "Texto da edição" goes on to its text.
    expect(button("Create issue"), "the periodical's own verb").toBeTruthy();
    await click(dom.document.querySelector("[data-entry-text]")!);
    await settle();
    await type(byId("compose-text"), "Sumário");
    expect(button("Save issue"), "with its text, the issue is saved").toBeTruthy();
    save();
    await settle();
    expect(called("ingestion.createManual")).toHaveLength(0);
    // The issue's title follows its text's first line, as a note's does.
    expect(text()).toContain("To save, fill in: publication title.");
    await type(byId("compose-publicationTitle"), "Piauí");
    save();
    await settle(4);
    expect(called("ingestion.createManual")).toHaveLength(1);
  });

  it("is never dirty to the panel's leave guard: the draft keeps what was typed", async () => {
    app();
    const { onDirtyChange } = await compose();
    await type(byId("compose-text"), "Uma nota");
    await settle();
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);
  });
});

describe("the direct save (D46: no confirmation step)", () => {
  it("saves on ⌘↵ with no duplicate and lands on the source; twice in a row saves once", async () => {
    app();
    const { onSaved } = await compose();
    await type(byId("compose-text"), "# Aula 6\n\nO texto.");
    save();
    save();
    await settle(5);
    expect(called("ingestion.findDuplicate")).toHaveLength(1);
    const create = called("ingestion.createManual");
    expect(create).toHaveLength(1);
    expect(create[0]!.args).toMatchObject({
      duplicatePolicy: "version",
      content: "# Aula 6\n\nO texto.",
      descriptor: { title: "Aula 6", type: "PersonalNote" }
    });
    expect(onSaved).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000001",
      "import.status.saved"
    );
    expect(storage.has(draftStorageKey)).toBe(false);
  });

  it("saves nothing when a duplicate is found until a choice; ⌘↵ confirms the preselected new source", async () => {
    app({ "ingestion.findDuplicate": existing });
    await compose();
    await type(byId("compose-text"), "Aula 6");
    save();
    await settle(4);
    expect(called("ingestion.createManual")).toHaveLength(0);
    expect(text()).toContain("A similar source already exists: “Aula 6”");
    expect(text()).toContain("Nothing saved yet");
    const chosen = dom.document.querySelector(
      '[data-composer-duplicate] [role="radio"][aria-checked="true"]'
    );
    expect(chosen?.closest("label, div")?.textContent).toContain("Save as a new source");
    dom.key(chosen!, "Enter", { metaKey: true });
    await settle(4);
    expect(called("ingestion.findDuplicate")).toHaveLength(1);
    expect(called("ingestion.createManual")[0]!.args).toMatchObject({ duplicatePolicy: "version" });
  });

  it("sends ignore only when “Keep existing” is chosen, and Esc goes back to the text", async () => {
    app({
      "ingestion.findDuplicate": existing,
      "ingestion.createManual": saved(existing.id, true)
    });
    await compose();
    await type(byId("compose-text"), "Aula 6");
    saveAnother();
    await settle(4);
    const band = dom.document.querySelector("[data-composer-duplicate]")!;
    dom.key(band, "Escape");
    await settle();
    expect(dom.document.querySelector("[data-composer-duplicate]")).toBeNull();
    saveAnother();
    await settle(4);
    const keep = [
      ...dom.document.querySelectorAll('[data-composer-duplicate] [role="radio"]')
    ].find((radio) => radio.getAttribute("value") === "ignore")!;
    await click(keep);
    saveAnother();
    await settle(5);
    expect(called("ingestion.createManual")[0]!.args).toMatchObject({ duplicatePolicy: "ignore" });
    expect(text()).toContain("Kept the existing source: “Aula 6”");
    // A kept source saved nothing: the session does not count it.
    expect(composerSession.get().count).toBe(0);
  });

  it("⌘⇧↵ saves and stays: kind and mode kept, text and title cleared, the status line names it", async () => {
    app();
    const { onSaved } = await compose();
    await type(byId("compose-text"), "Primeira nota\n\ncorpo");
    saveAnother();
    await settle(5);
    expect(onSaved).not.toHaveBeenCalled();
    expect(called("ingestion.createManual")).toHaveLength(1);
    expect(valueOf(byId("compose-text"))).toBe("");
    expect(valueOf(byId("compose-title"))).toBe("");
    expect(text()).toContain("Note saved: “Primeira nota”");
    expect(button("Open"), "Open on the saved note").toBeTruthy();
    expect(dom.document.querySelector('[aria-live="polite"]')?.textContent).toContain("Note saved");
    expect(composerSession.get()).toMatchObject({ count: 1, last: { title: "Primeira nota" } });
    // The live title works again in the new note.
    await type(byId("compose-text"), "Segunda");
    expect(valueOf(byId("compose-title"))).toBe("Segunda");
    expect(text()).toContain("1 source saved this session");
  });

  it("does not offer “Save and write another” on a book", async () => {
    app();
    await compose({ initialKind: "Book" });
    expect(button("Save and write another")).toBeUndefined();
  });
});

describe("the draft (D46)", () => {
  it("is written after the debounce, restored with its line, and removed by a confirmed Discard", async () => {
    app();
    await compose();
    await type(byId("compose-text"), "Rascunho da aula");
    expect(storage.has(draftStorageKey)).toBe(false);
    await wait(650);
    const draft = JSON.parse(storage.get(draftStorageKey)!) as Record<string, unknown>;
    // One draft per key since T239 (`v: 2`); each new manual source has its own since F7.
    expect(draft).toMatchObject({
      v: 2,
      entries: [{ draft: { kind: "PersonalNote", text: "Rascunho da aula" } }]
    });
    const { key } = onlyDraft();
    expect(key).toMatch(/^manual:[0-9a-f-]{36}$/u);
    expect(text()).toContain("draft kept");
    await dom.dispose();

    dom = createTestDom();
    // A new entry starts empty (F7): the kept draft is continued by name, on its own kind.
    await compose({ initialKind: "WebArticle" });
    expect(valueOf(byId("compose-text"))).not.toBe("Rascunho da aula");
    await dom.dispose();
    dom = createTestDom();
    await dom.render(
      <ImportPanelNext
        t={en}
        active
        metadataEnrichmentEnabled={false}
        onSaved={vi.fn()}
        portal={false}
        draft={manualDraftParam(key)}
      />
    );
    await settle();
    expect(valueOf(byId("compose-text"))).toBe("Rascunho da aula");
    expect(text()).toContain("Draft restored");
    await click(button("Discard")!);
    await settle();
    const dialogButtons = () => [
      ...dom.document.querySelectorAll('[role="dialog"] button, [role="alertdialog"] button')
    ];
    // The card's words: "Keep" is the way out and takes the first focus; "Discard" is the danger fill.
    const keep = dialogButtons().find((candidate) => candidate.textContent === "Keep")!;
    expect(keep, "Keep").toBeTruthy();
    const confirm = dialogButtons().find((candidate) =>
      candidate.textContent?.includes("Discard")
    )!;
    expect(confirm.className).toContain("bg-danger");
    expect(keep.className).not.toContain("bg-danger");
    await click(confirm);
    await settle(3);
    expect(storage.has(draftStorageKey)).toBe(false);
    expect(valueOf(byId("compose-text"))).toBe("");
    expect(text()).toContain("Draft discarded.");
  });

  it("is written at once when the composer closes with a change waiting", async () => {
    app();
    await compose();
    await type(byId("compose-text"), "Fecho logo");
    await dom.dispose();
    expect(onlyDraft()).toMatchObject({ text: "Fecho logo" });
    dom = createTestDom();
  });
});

describe("several manual drafts (F7, the owner's request of 11-29)", () => {
  it("“Save draft” beside the primary keeps this source's draft and closes the panel", async () => {
    app();
    const onCancel = vi.fn();
    await compose({ onCancel });
    const keep = dom.document.querySelector<HTMLButtonElement>('[data-composer-save="draft"]')!;
    expect(keep.textContent).toBe("Save draft");
    expect(keep.disabled, "nothing written, nothing to keep").toBe(true);
    await type(byId("compose-text"), "Ideia para depois");
    await click(keep);
    await settle();
    // Kept at once, without waiting for the debounce, and the panel left without asking.
    expect(onlyDraft()).toMatchObject({ kind: "PersonalNote", text: "Ideia para depois" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("lists the kept drafts under the new book's entry, newest first, and continues the one chosen", async () => {
    const older = newManualDraftKey();
    const newer = newManualDraftKey();
    const base = { titleEdited: true, fields: {} };
    writeDraft(
      {
        ...base,
        kind: "Book",
        title: "Seth Speaks",
        text: "Capítulo um",
        savedAt: "2026-11-28T10:00:00.000Z"
      },
      older
    );
    writeDraft(
      {
        ...base,
        kind: "PersonalNote",
        title: "Aula 7",
        text: "Notas da aula",
        savedAt: "2026-11-29T10:00:00.000Z"
      },
      newer
    );
    app();
    await compose({ initialKind: "Book" });
    const rows = [...dom.document.querySelectorAll<HTMLButtonElement>("[data-manual-draft]")];
    expect(rows.map((row) => row.dataset.manualDraft)).toEqual([newer, older]);
    expect(dom.document.querySelector("[data-manual-drafts] h2")?.textContent).toBe("Drafts · 2");
    expect(rows[1]!.textContent).toContain("Seth Speaks");
    expect(rows[1]!.textContent).toContain("Book · kept");
    await click(rows[1]!);
    await settle(3);
    // The book's composer, on what the draft held; the list is gone with the entry.
    expect(valueOf(byId("compose-title"))).toBe("Seth Speaks");
    expect(valueOf(byId("compose-text"))).toBe("Capítulo um");
    expect(dom.document.querySelector("[data-manual-drafts]")).toBeNull();
    // It goes on writing under its own key: the other draft is untouched.
    await type(byId("compose-text"), "Capítulo um e dois");
    await wait(650);
    expect(readDraft(older)?.text).toBe("Capítulo um e dois");
    expect(readDraft(newer)?.text).toBe("Notas da aula");
  });

  it("closing the panel never asks: what was written stays a draft, listed to continue (D46)", async () => {
    app();
    let guard: ((go: () => void) => void) | null = null;
    const go = vi.fn();
    await dom.render(
      <ImportPanel
        t={en}
        address="memora://import?kind=PersonalNote"
        active
        mode="full"
        onPlace={() => undefined}
        onState={() => undefined}
        onOpen={vi.fn()}
        onLeaveGuard={(next) => {
          guard = next;
        }}
      />
    );
    await settle(4);
    await type(byId("compose-text"), "Fica para depois");
    await dom.act(() => guard!(go));
    expect(go).toHaveBeenCalledTimes(1);
    await dom.dispose();
    dom = createTestDom();
    expect(onlyDraft()).toMatchObject({ text: "Fica para depois" });
  });
});

describe("links in the composer", () => {
  it("turns the chip to Video for a YouTube link, and back on “Back to Web article”", async () => {
    app();
    await compose({ initialKind: "WebArticle" });
    await type(byId("compose-url"), "https://www.youtube.com/watch?v=abc");
    expect(text()).toContain("Now a Video");
    await click(button("Back to Web article")!);
    expect(text()).not.toContain("Now a Video");
    expect(text()).toContain("Web article");
  });

  it("offers “Fetch this page” for a note that is one lone link, and fetches it as a web article", async () => {
    const previewUrl = vi.fn(() => ({
      draft: { values: { title: "A página" }, provenance: {} },
      markdown: "Texto da página"
    }));
    app({ "ingestion.previewUrl": previewUrl });
    await compose({ metadataEnrichmentEnabled: true });
    await type(byId("compose-text"), "https://example.org/artigo");
    await click(button("Fetch this page")!);
    await settle(4);
    expect(previewUrl).toHaveBeenCalledWith({
      type: "WebArticle",
      url: "https://example.org/artigo"
    });
    expect(valueOf(byId("compose-url"))).toBe("https://example.org/artigo");
  });
});

describe("a video's captions refused by YouTube for now (F7, the owner's request of 11-29)", () => {
  const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const answer = (status: "read" | "none" | "blocked", text = "") => ({
    draft: { values: { title: "Uma palestra" }, provenance: {} },
    markdown: "# Uma palestra\n\n## Description\n\nSobre fermentação.",
    transcript: { status, text }
  });

  it("asks to keep a draft, and “Save draft” keeps it and closes the panel", async () => {
    app({ "ingestion.previewUrl": vi.fn(() => answer("blocked")) });
    const onCancel = vi.fn();
    await compose({ initialKind: "Video", metadataEnrichmentEnabled: true, onCancel });
    await type(byId("compose-url"), video);
    await click(button("Fetch page")!);
    await settle(4);
    expect(text()).toContain("YouTube is blocking captions for a while");
    expect(text()).toContain("Save it as a draft");
    const dialog = dom.document.querySelector('[role="dialog"], [role="alertdialog"]')!;
    const keep = [...dialog.querySelectorAll("button")].find(
      (element) => element.textContent?.trim() === "Save draft"
    )!;
    await click(keep);
    await settle();
    expect(onlyDraft()).toMatchObject({ kind: "Video" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("“Get captions” reads them again and puts the transcript under the text", async () => {
    const previewUrl = vi
      .fn()
      .mockReturnValueOnce(answer("blocked"))
      .mockReturnValueOnce(answer("blocked"))
      .mockReturnValueOnce(answer("read", "Olá a todos."));
    app({ "ingestion.previewUrl": previewUrl });
    await compose({ initialKind: "Video", metadataEnrichmentEnabled: true });
    await type(byId("compose-url"), video);
    await click(button("Fetch page")!);
    await settle(4);
    await click(button("Continue without captions")!);
    await settle();
    expect(text()).toContain("No captions: YouTube is blocking caption reads for a while.");
    const again = () =>
      dom.document.querySelector<HTMLButtonElement>('[data-composer-captions="fetch"]');
    expect(again()?.textContent).toContain("Get captions");
    // Still refused: the dialog asks again.
    await click(again()!);
    await settle(4);
    expect(text()).toContain("YouTube is blocking captions for a while");
    await click(button("Continue without captions")!);
    await click(again()!);
    await settle(4);
    expect(previewUrl).toHaveBeenLastCalledWith({ type: "Video", url: video });
    expect(valueOf(byId("compose-text"))).toBe(
      "# Uma palestra\n\n## Description\n\nSobre fermentação.\n\n## Transcript\n\nOlá a todos."
    );
    expect(text()).toContain("Captions added at the end of the text.");
    expect(again(), "the transcript is in: nothing to get").toBeNull();
  });

  it("says a video with no captions has none, and offers nothing to get", async () => {
    app({ "ingestion.previewUrl": vi.fn(() => answer("none")) });
    await compose({ initialKind: "Video", metadataEnrichmentEnabled: true });
    await type(byId("compose-url"), video);
    await click(button("Fetch page")!);
    await settle(4);
    expect(text()).toContain("This video has no captions.");
    expect(text()).not.toContain("YouTube is blocking captions");
    expect(dom.document.querySelector('[data-composer-captions="fetch"]')).toBeNull();
  });
});

describe("a paste in the composer", () => {
  beforeEach(() => {
    // The converter reads the clipboard's HTML with the page's DOMParser, which this DOM lacks.
    (globalThis as unknown as Record<string, unknown>).DOMParser ??= LinkedomParser;
  });

  it("converts Word's HTML, says so, and pastes it as plain text on request", async () => {
    app();
    await compose();
    const area = typingField(dom, byId("compose-text") as HTMLTextAreaElement, 0);
    const html =
      '<html xmlns:w="urn:schemas-microsoft-com:office:word"><body><p class="MsoNormal"><b>Memória</b> de trabalho</p></body></html>';
    await pasteInto(dom, area.field, { html, text: "Memória de trabalho" });
    await settle();
    expect(valueOf(area.field)).toBe("**Memória** de trabalho");
    expect(text()).toContain("Pasted from Word with formatting.");
    await click(button("Paste as plain text")!);
    expect(valueOf(byId("compose-text"))).toBe("Memória de trabalho");
    expect(text()).toContain("Pasted as plain text.");
  });

  it("pastes an HTML above 512 KB as plain text, with “Convert formatting”", async () => {
    app();
    await compose();
    const area = typingField(dom, byId("compose-text") as HTMLTextAreaElement, 0);
    const html = `<p><strong>grande</strong></p>${"<span></span>".repeat(45_000)}`;
    await pasteInto(dom, area.field, { html, text: "grande" });
    await settle();
    expect(valueOf(area.field)).toBe("grande");
    expect(text()).toContain("Pasted as plain text.");
    await click(button("Convert formatting")!);
    expect(valueOf(byId("compose-text"))).toBe("**grande**");
    expect(text()).toContain("Formatting converted.");
  });
});

describe("the footer's mode chip and the entries", () => {
  it("shows Add's stored mode, and a choice there is Add's", async () => {
    storage.set(addModeStorageKey, "storeOnly");
    app();
    await compose();
    const chip = dom.document.querySelector("[data-composer-mode]")!;
    expect(chip.textContent).toContain("Just keep it");
    expect(chip.getAttribute("aria-label")).toContain("On save:");
  });

  it("lets an empty composer take an entry's kind, and keeps a composer that holds text", async () => {
    app();
    await compose();
    await dom.act(() => void composerSession.enter({ kind: "WebArticle" }));
    await settle();
    expect(fieldIn(dom.document, "compose-url"), "the link kind").toBeTruthy();
    await type(byId("compose-text"), "texto");
    await settle();
    await dom.act(() => void composerSession.enter({ kind: "PersonalNote" }));
    await settle();
    expect(fieldIn(dom.document, "compose-url"), "kept its kind").toBeTruthy();
    expect(valueOf(byId("compose-text"))).toBe("texto");
  });
});

describe("“Repeat from previous” (D46, repeat/notes.md)", () => {
  const previous = { id: "00000000-0000-4000-8000-0000000000bb", title: "Aula 6" };
  const repeatOn = (place: "meta" | "sheet") =>
    dom.document.querySelector(`[data-composer-repeat="${place}"]`);

  it("is absent with no saved source holding a carry value", async () => {
    app();
    await compose();
    expect(repeatOn("meta")).toBeNull();
    await dom.act(
      () =>
        void composerSession.saved({
          ...previous,
          values: { title: "Aula 6", subtitle: "não é série" }
        })
    );
    await settle();
    expect(repeatOn("meta"), "the subtitle is no carry field").toBeNull();
  });

  it("fills only the empty carry fields, says which, and Undo empties exactly those", async () => {
    composerSession.saved({
      ...previous,
      values: { tags: "memória", context: "Curso de neurociência" }
    });
    app();
    await compose();
    const meta = repeatOn("meta")!;
    expect(meta.textContent).toContain("Repeat from previous");
    expect(meta.getAttribute("aria-label")).toBe("Repeat from previous: “Aula 6”");
    expect(meta.getAttribute("title")).toContain("“Aula 6”");
    await click(button("Details")!);
    await settle();
    expect(repeatOn("meta"), "one door per view: the sheet's while it is open").toBeNull();
    expect(repeatOn("sheet")).toBeTruthy();
    expect(text()).toContain("What you filled in stays.");
    // A typed value is kept: the context the person wrote stays and is not repeated.
    await type(byId("compose-context"), "Minha anotação");
    await click(repeatOn("sheet")!);
    await settle();
    expect(valueOf(byId("compose-context"))).toBe("Minha anotação");
    expect(text()).toContain("Details repeated from “Aula 6”: tags.");
    const undo = [...dom.document.querySelectorAll("button")].find(
      (candidate) => candidate.getAttribute("aria-label") === "Undo the repeated details"
    )!;
    expect(undo.textContent).toBe("Undo");
    await click(undo);
    await settle();
    expect(valueOf(byId("compose-context"))).toBe("Minha anotação");
    expect(text()).not.toContain("Details repeated");
    await wait(150);
    expect(repeatOn("sheet"), "offered again once the field is empty").toBeTruthy();
  });

  it("stops offering Undo once a repeated field is edited", async () => {
    composerSession.saved({ ...previous, values: { context: "Curso" } });
    app();
    await compose();
    await click(repeatOn("meta")!);
    await settle();
    expect(button("Undo")).toBeTruthy();
    await click(button("Details")!);
    await settle();
    await type(byId("compose-context"), "Curso de verão");
    expect(button("Undo")).toBeUndefined();
  });

  it("shows the Details summary as the hint when empty and as “1 filled” after a repeat", async () => {
    composerSession.saved({ ...previous, values: { context: "Curso" } });
    app();
    await compose();
    const details = () => button("Details")!.textContent ?? "";
    expect(details()).toContain("tags…");
    await click(repeatOn("meta")!);
    await settle();
    expect(details()).toContain("1 filled");
  });
});

describe("the save in flight and its answers (T236 round 2)", () => {
  it("keeps the editor and the fields read-only while a save runs: nothing typed is lost", async () => {
    let finish: (value: unknown) => void = () => undefined;
    app({
      "ingestion.createManual": () => new Promise((resolve) => (finish = resolve))
    });
    await compose();
    await type(byId("compose-text"), "Aula 7\n\ncorpo");
    saveAnother();
    await settle(4);
    expect(called("ingestion.createManual")).toHaveLength(1);
    expect(readOnly(byId("compose-text"))).toBe(true);
    expect(readOnly(byId("compose-title"))).toBe(true);
    await type(byId("compose-text"), "Aula 7\n\ncorpo e mais");
    await type(byId("compose-title"), "Outro título");
    expect(valueOf(byId("compose-text"))).toBe("Aula 7\n\ncorpo");
    expect(valueOf(byId("compose-title"))).toBe("Aula 7");
    await dom.act(async () => finish(saved()));
    await settle(4);
    expect(valueOf(byId("compose-text"))).toBe("");
    expect(readOnly(byId("compose-text"))).toBe(false);
  });

  it("keeps the text and the draft when the save fails, and says so", async () => {
    app({ "ingestion.createManual": () => Promise.reject(new Error("disk full")) });
    await compose();
    await type(byId("compose-text"), "Não perca isto");
    await wait(650);
    expect(onlyDraft()).toMatchObject({ text: "Não perca isto" });
    save();
    await settle(5);
    expect(called("ingestion.createManual")).toHaveLength(1);
    expect(valueOf(byId("compose-text"))).toBe("Não perca isto");
    expect(onlyDraft()).toMatchObject({ text: "Não perca isto" });
    expect(readOnly(byId("compose-text"))).toBe(false);
    expect(dom.document.querySelector('[aria-live="polite"]')?.textContent?.trim()).not.toBe("");
  });

  it("sends update when “Update existing” is chosen", async () => {
    app({ "ingestion.findDuplicate": existing, "ingestion.createManual": saved(existing.id) });
    await compose();
    await type(byId("compose-text"), "Aula 6 revista");
    save();
    await settle(4);
    const update = [
      ...dom.document.querySelectorAll('[data-composer-duplicate] [role="radio"]')
    ].find((radio) => radio.getAttribute("value") === "update")!;
    await click(update);
    save();
    await settle(5);
    expect(called("ingestion.createManual")).toHaveLength(1);
    expect(called("ingestion.createManual")[0]!.args).toMatchObject({
      duplicatePolicy: "update",
      content: "Aula 6 revista"
    });
  });

  it("clears the duplicate's answer when the text or the title changes, and asks again", async () => {
    app({ "ingestion.findDuplicate": existing });
    await compose();
    await type(byId("compose-text"), "Aula 6");
    save();
    await settle(4);
    const update = [
      ...dom.document.querySelectorAll('[data-composer-duplicate] [role="radio"]')
    ].find((radio) => radio.getAttribute("value") === "update")!;
    await click(update);
    // An edit of the text: "Update existing" no longer applies to it.
    await type(byId("compose-text"), "Aula 6, outra versão");
    expect(dom.document.querySelector("[data-composer-duplicate]")).toBeNull();
    save();
    await settle(4);
    expect(called("ingestion.findDuplicate")).toHaveLength(2);
    expect(called("ingestion.createManual")).toHaveLength(0);
    // The title too.
    await type(byId("compose-title"), "Aula seis");
    expect(dom.document.querySelector("[data-composer-duplicate]")).toBeNull();
  });
});

describe("the draft's bound (T236 round 2)", () => {
  it("keeps no draft above 1 MB of text: the older one goes and the row says so", async () => {
    app();
    await compose();
    await type(byId("compose-text"), "Rascunho pequeno");
    await wait(650);
    expect(storage.has(draftStorageKey)).toBe(true);
    await type(byId("compose-text"), "a".repeat(1024 * 1024 + 1));
    await wait(650);
    expect(storage.has(draftStorageKey), "never restored as if current").toBe(false);
    expect(text()).toContain(en("import.composer.draftFailed"));
  });

  it("removes the older draft when the storage refuses the write (its quota)", async () => {
    app();
    await compose();
    await type(byId("compose-text"), "Primeira versão");
    await wait(650);
    expect(storage.has(draftStorageKey)).toBe(true);
    const local = globalThis.localStorage as unknown as { setItem: (k: string, v: string) => void };
    const setItem = local.setItem;
    local.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    try {
      await type(byId("compose-text"), "Segunda versão, maior");
      await wait(650);
    } finally {
      local.setItem = setItem;
    }
    expect(storage.has(draftStorageKey)).toBe(false);
    expect(text()).toContain(en("import.composer.draftFailed"));
  });
});

// Last in the file: `enableFocus` makes `focus()` real for the rest of this worker's tests.
describe("the focus after a confirmed Discard (T219's dialogs return it to their opener)", () => {
  it("lands in the new composer's text: the opener left with the remount", async () => {
    enableFocus();
    // React's old input polyfill watches a focused field through `attachEvent` (see `typingField`).
    for (const proto of [dom.window.HTMLElement.prototype, dom.window.Element.prototype])
      Object.assign(proto, { attachEvent: () => undefined, detachEvent: () => undefined });
    storage.set(
      draftStorageKey,
      JSON.stringify({
        v: 1,
        kind: "PersonalNote",
        title: "",
        titleEdited: false,
        text: "Rascunho",
        fields: {},
        savedAt: new Date().toISOString()
      })
    );
    app();
    // T236's one draft is read as `none`, a manual draft continued by name like the others (F7).
    await compose({ draft: "none" });
    expect(text()).toContain("Draft restored");
    const discard = button("Discard")!;
    discard.focus();
    await click(discard);
    await settle();
    const confirm = [
      ...dom.document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')
    ].find((candidate) => candidate.textContent?.includes("Discard"))!;
    confirm.focus();
    await click(confirm);
    await settle(3);
    await wait(60);
    expect(valueOf(byId("compose-text"))).toBe("");
    expect(dom.document.activeElement?.getAttribute("data-field")).toBe("compose-text");
  });
});
