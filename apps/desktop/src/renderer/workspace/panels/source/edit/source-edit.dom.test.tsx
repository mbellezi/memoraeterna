// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator, type MessageKey } from "@app/i18n";

import type { AppEvent } from "../../../../../shared/app-events";
import type { EnrichmentCandidate, SourceDetail, SourceEditInput } from "../../../../../shared/ipc";
import type { LibrarySourceProgress } from "../../../../../shared/ipc-library";
import { createFakeAppEvents, type FakeAppEvents } from "../../../../lib/fake-app-events";
import type { LeaveGuard } from "../../../panel-guards";
import { Component } from "../../source.panel";
import {
  doneProgress,
  runningProgress,
  sourceFixture,
  sourceFixtureAddress,
  sourcePanelFixtures,
  uuid
} from "../source-panel-fixtures";
import { clearEdit, requestEdit } from "./edit-intent";

/**
 * Editing a source where it is shown (D47, T241), on the real Source panel over a fake
 * `window.app` that keeps one source and refuses a save whose stamp is not the stored one, as
 * `sourceEditingRepository` does. Every save path is driven by the controls a person uses.
 */

enableFocus();
// React's change plugin watches a focused text area through the old IE hooks when the DOM lacks
// `oninput` detection (linkedom): give it inert ones.
for (const name of ["attachEvent", "detachEvent"])
  Object.defineProperty(globalThis.HTMLElement.prototype, name, {
    value: () => undefined,
    configurable: true,
    writable: true
  });
const en = createTranslator("en");
const t = (key: MessageKey, values?: Record<string, string | number>) =>
  en(key, values ? { values } : undefined);

const start = Date.parse("2026-11-20T12:00:00.000Z");
let clock = 0;
/** A stamp as the store writes it: microseconds, which the main process compares to the millisecond. */
const stamp = () => {
  clock += 1;
  return new Date(start + clock * 60_000 + 123).toISOString().replace("Z", "456+00:00");
};

/**
 * The panel's paper as the store would hold it: a descriptor valid for its kind, a cover and a
 * contents plan the form never shows, its notes its own (no parts), and a stamp with microseconds.
 */
function paper(): SourceDetail {
  const detail = sourceFixture(start);
  const descriptor = { ...(detail.metadata.descriptor as Record<string, unknown>) };
  delete descriptor.volume;
  delete descriptor.pageCount;
  return {
    ...detail,
    updatedAt: "2026-11-20T12:00:00.123456+00:00",
    metadata: {
      descriptor: {
        ...descriptor,
        creators: [
          { name: "R. Andrade", role: "author" },
          { name: "L. Quispe", role: "author" }
        ],
        cover: { assetId: uuid(71) },
        tableOfContents: [{ number: "1", title: "Introduction" }]
      }
    },
    atomicNotes: detail.atomicNotes.map((note) => ({ ...note, sourceItemId: detail.id }))
  };
}

interface Store {
  detail: SourceDetail;
  progress: LibrarySourceProgress;
  edits: SourceEditInput[];
  reads: number;
  processes: unknown[];
  lookups: unknown[];
  candidates: EnrichmentCandidate[];
  enrichment: boolean;
  clipboard: string[];
  /** The next save fails with this message (a run started, say). */
  refuse: string | null;
}

let store: Store;
let events: FakeAppEvents;
let dom: TestDom;
let guard: LeaveGuard | null;

const descriptorOf = (detail: SourceDetail) =>
  detail.metadata.descriptor as Record<string, unknown>;

/** Another window saved the source: a new stamp and, optionally, new values. */
function savedElsewhere(change: {
  title?: string;
  values?: Record<string, unknown>;
  text?: string;
}) {
  const detail = store.detail;
  store.detail = {
    ...detail,
    title: change.title ?? detail.title,
    updatedAt: stamp(),
    metadata: {
      ...detail.metadata,
      descriptor: {
        ...descriptorOf(detail),
        ...(change.title ? { title: change.title } : {}),
        ...change.values
      }
    },
    documents:
      change.text === undefined
        ? detail.documents
        : detail.documents.map((document, index) =>
            index === 0 ? { ...document, canonicalMarkdown: change.text as string } : document
          )
  };
}

function installApp() {
  const answers: Record<string, (args: never) => unknown> = {
    ...sourcePanelFixtures(
      false,
      () => store.progress,
      () => store.detail
    ),
    "knowledge.getSourceDetail": () => {
      store.reads += 1;
      return store.detail;
    },
    "settings.getApp": () => ({ metadataEnrichmentEnabled: store.enrichment }),
    "ingestion.process": (request: never) => {
      store.processes.push(request);
      return { jobIds: [] };
    },
    "ingestion.enrichMetadata": (query: never) => {
      store.lookups.push(query);
      return store.candidates;
    },
    "ingestion.editSource": (input: SourceEditInput) => {
      store.edits.push(input);
      if (store.refuse) {
        const message = store.refuse;
        store.refuse = null;
        throw new Error(message);
      }
      if (input.expectedUpdatedAt !== new Date(store.detail.updatedAt).toISOString())
        throw new Error("sourceWorkspace.conflict");
      const before = store.detail.documents[0]?.canonicalMarkdown;
      const contentChanged = input.content !== undefined && input.content.markdown !== before;
      const changedAt = new Date(start + 3 * 86_400_000).toISOString();
      store.detail = {
        ...store.detail,
        title: input.descriptor.title,
        updatedAt: stamp(),
        metadata: {
          ...store.detail.metadata,
          descriptor: input.descriptor as unknown as Record<string, unknown>,
          ...(contentChanged ? { summaryStale: true, contentChangedAt: changedAt } : {})
        },
        documents: contentChanged
          ? store.detail.documents.map((document, index) =>
              index === 0
                ? { ...document, canonicalMarkdown: input.content?.markdown ?? "" }
                : document
            )
          : store.detail.documents
      };
      return {
        sourceItemId: input.sourceItemId,
        documentId: store.detail.documents[0]?.id ?? null,
        contentChanged
      };
    }
  };
  const app = new Proxy(
    { onAppEvent: events.api.onAppEvent },
    {
      get: (target, area: string) =>
        area in target
          ? target[area as keyof typeof target]
          : new Proxy(
              {},
              {
                get: (_, method: string) => async (args: never) => {
                  const answer = answers[`${area}.${method}`];
                  if (!answer) throw new Error(`no fixture for ${area}.${method}`);
                  return answer(args);
                }
              }
            )
    }
  );
  (globalThis.window as unknown as { app: unknown }).app = app;
  Object.defineProperty(globalThis.navigator, "clipboard", {
    value: {
      writeText: async (value: string) => {
        store.clipboard.push(value);
      }
    },
    configurable: true
  });
}

beforeEach(() => {
  clock = 0;
  guard = null;
  events = createFakeAppEvents();
  store = {
    detail: paper(),
    progress: doneProgress(start),
    edits: [],
    reads: 0,
    processes: [],
    lookups: [],
    candidates: [],
    enrichment: true,
    clipboard: [],
    refuse: null
  };
  installApp();
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
  clearEdit(uuid(1));
  Reflect.deleteProperty(globalThis.window, "app");
});

const settle = async () => {
  for (let turn = 0; turn < 4; turn += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};

async function mount(address: string = sourceFixtureAddress) {
  await dom.render(
    <Component
      t={en}
      address={address}
      mode="full"
      active
      onState={vi.fn()}
      onPlace={vi.fn()}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      onLeaveGuard={(next) => {
        guard = next;
      }}
    />
  );
  await settle();
}

const $ = (selector: string) => dom.document.querySelector(selector) as HTMLElement | null;
const buttonNamed = (text: string) =>
  Array.from(dom.document.querySelectorAll("button")).find((button) =>
    button.textContent?.trim().startsWith(text)
  ) as HTMLButtonElement | undefined;
const click = async (element: Element | null | undefined) => {
  expect(element, "the control is on the page").toBeTruthy();
  await dom.act(
    () => void element!.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
  );
  await settle();
};
const propsOf = (element: Element) => {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
  return (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    key ?? ""
  ]!;
};
const valueOf = (element: Element | null) =>
  (propsOf(element!) as unknown as { value?: string }).value;
const type = (input: Element | null, value: string) => {
  expect(input, "the field is on the page").toBeTruthy();
  return dom.act(() => propsOf(input!).onChange?.({ target: { value }, currentTarget: { value } }));
};
const tab = (id: string) => click($(`[role="tab"][data-tab="${id}"]`));
const heading = () => $("h1");
const titleField = () => $("h1 input") as HTMLInputElement | null;
const field = (name: string) =>
  $(`[data-field="edit-${name}"] input, [data-field="edit-${name}"] textarea`);
const save = () => $("[data-edit-save]");
const footerText = () => $("[data-edit-footer]")?.textContent ?? "";

async function openForm() {
  await tab("details");
  await click(buttonNamed(t("sourcePage.edit")));
}

async function emitJob() {
  events.emit({
    type: "job.progress",
    lanes: {
      heavy: {
        queued: 0,
        blocked: 0,
        scheduled: 0,
        running: 1,
        succeeded: 0,
        failed: 0,
        canceled: 0
      },
      light: {
        queued: 0,
        blocked: 0,
        scheduled: 0,
        running: 0,
        succeeded: 0,
        failed: 0,
        canceled: 0
      }
    },
    changedIds: [],
    changedIdsTruncated: false
  } as AppEvent);
  await settle();
}

describe("the title and the form, saved in place", () => {
  it("fixes a title typo with one editSource, its stamp to the millisecond, and a read after it", async () => {
    await mount();
    expect(heading()?.textContent, "the heading is the title alone").toBe(store.detail.title);
    await openForm();
    expect(dom.document.activeElement, "the focus goes to Title").toBe(titleField());
    await type(titleField(), "Complete streets: lessons from two Andean cites");
    const readsBefore = store.reads;
    await click(save());
    expect(store.edits).toHaveLength(1);
    expect(store.edits[0]?.expectedUpdatedAt).toBe("2026-11-20T12:00:00.123Z");
    expect(store.edits[0]?.descriptor.title).toBe(
      "Complete streets: lessons from two Andean cites"
    );
    expect(store.edits[0]).not.toHaveProperty("content");
    expect(store.reads, "the source is read again after the save").toBe(readsBefore + 1);
    expect(heading()?.textContent).toBe("Complete streets: lessons from two Andean cites");
    expect($("[data-edit-form]"), "the form closes").toBeNull();
    expect($('[data-edit-bar="details"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.saved")
    );
    expect(dom.document.activeElement?.textContent).toContain(t("sourcePage.edit"));
    expect($("[data-edit-announce]")?.textContent).toBe(t("sourcePage.inPlaceEdit.savedAnnounce"));
    expect(store.processes, "a metadata save generates nothing").toEqual([]);
  });

  it("renames in the h1, then saves the form on the new version without a conflict", async () => {
    await mount();
    await click($("[data-rename]"));
    expect(titleField()?.getAttribute("aria-label")).toBe(t("sourcePage.rename.field"));
    expect(dom.document.activeElement).toBe(titleField());
    await type(titleField(), "Complete streets");
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits).toHaveLength(1);
    expect(heading()?.textContent).toBe("Complete streets");
    expect(dom.document.activeElement?.hasAttribute("data-rename")).toBe(true);
    await openForm();
    await type(field("venue"), "Urban Review");
    await click(save());
    expect(store.edits).toHaveLength(2);
    expect(store.edits[1]?.expectedUpdatedAt).toBe(
      new Date(store.edits[1]!.expectedUpdatedAt).toISOString()
    );
    expect($("[data-edit-conflict]")).toBeNull();
    expect(descriptorOf(store.detail)).toMatchObject({
      title: "Complete streets",
      venue: "Urban Review"
    });
  });

  it("sends one save for a double ⌘↵", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    dom.key(field("venue")!, "Enter", { metaKey: true });
    dom.key(field("venue")!, "Enter", { metaKey: true });
    await settle();
    expect(store.edits).toHaveLength(1);
  });

  it("closes a pristine form on Esc, and says what is unsaved on a dirty one", async () => {
    await mount();
    await openForm();
    dom.key(titleField()!, "Escape");
    await settle();
    expect($("[data-edit-form]")).toBeNull();
    expect(dom.document.activeElement?.textContent).toContain(t("sourcePage.edit"));
    await click(buttonNamed(t("sourcePage.edit")));
    await type(field("venue"), "Urban Review");
    dom.key(field("venue")!, "Escape");
    await settle();
    expect($("[data-edit-form]"), "a dirty form stays").not.toBeNull();
    expect(footerText()).toContain(t("sourcePage.inPlaceEdit.unsavedEsc"));
    expect(footerText()).toContain(en("sourcePage.fields.venue").toLowerCase());
  });

  it("opens with E on Details only, never from a field", async () => {
    await mount();
    await tab("details");
    dom.key($('[role="tabpanel"]')!, "e");
    await settle();
    expect($("[data-edit-form]"), "E opens the form").not.toBeNull();
    dom.key(titleField()!, "Escape");
    await settle();
    await click($("[data-rename]"));
    dom.key(titleField()!, "e");
    await settle();
    expect($("[data-edit-form]"), "E typed in a field types").toBeNull();
    expect($('[data-edit-bar="details"] button')?.getAttribute("aria-keyshortcuts")).toBeNull();
  });
});

describe("a refused save", () => {
  it("keeps every value; the reload keeps them, rings the both-sides field with the newer value", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "My journal");
    await type(field("pageStart"), "7");
    savedElsewhere({ values: { venue: "Their journal" } });
    await click(save());
    expect($("[data-edit-conflict]"), "the conflict band").not.toBeNull();
    expect(valueOf(field("venue"))).toBe("My journal");
    expect(valueOf(field("pageStart"))).toBe("7");
    expect(save()?.getAttribute("aria-disabled")).toBe("true");
    await click($("[data-conflict-reload]"));
    expect($("[data-edit-conflict]")).toBeNull();
    expect(valueOf(field("venue")), "what was typed stays").toBe("My journal");
    expect(
      $('[data-field="edit-venue"] [data-ringed]'),
      "the both-sides field is ringed"
    ).not.toBeNull();
    expect(
      $('[data-field="edit-pageStart"] [data-ringed]'),
      "the others keep their dot"
    ).toBeNull();
    expect($('[data-field="edit-venue"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.newer", { value: "Their journal" })
    );
    expect(dom.document.activeElement, "the focus is on the first ringed field").toBe(
      field("venue")
    );
    expect(footerText()).toContain(t("sourcePage.inPlaceEdit.reloadedOne"));
    await click(save());
    expect(store.edits).toHaveLength(2);
    const sent = store.edits[1]!;
    expect(sent.expectedUpdatedAt).toBe(new Date(store.edits[1]!.expectedUpdatedAt).toISOString());
    expect(sent.descriptor).toMatchObject({
      venue: "My journal",
      cover: { assetId: uuid(71) },
      tableOfContents: [{ number: "1", title: "Introduction" }]
    });
  });

  it("discards: the form closes and the page shows the newer version", async () => {
    await mount();
    await openForm();
    await type(titleField(), "Mine");
    savedElsewhere({ title: "Theirs" });
    await click(save());
    await click($("[data-conflict-discard]"));
    expect($("[data-edit-form]")).toBeNull();
    expect(heading()?.textContent).toBe("Theirs");
    expect(store.edits).toHaveLength(1);
  });

  it("recovers a refused rename in its one field, with the other side's title said", async () => {
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "Mine");
    savedElsewhere({ title: "Theirs" });
    dom.key(titleField()!, "Enter");
    await settle();
    expect(valueOf(titleField())).toBe("Mine");
    expect($('[data-edit-title="rename"]')?.textContent).toContain(t("sourcePage.rename.conflict"));
    expect($('[data-edit-title="rename"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.newer", { value: "Theirs" })
    );
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits).toHaveLength(2);
    expect(heading()?.textContent).toBe("Mine");
  });

  it("keeps the text on a refused text save, and copies it", async () => {
    await mount();
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    const editor = $('[data-field="edit-text"]');
    expect(dom.document.activeElement).toBe(editor);
    await type(editor, "# My text\n\nRewritten.");
    savedElsewhere({ text: "# Their text" });
    await click(save());
    expect($('[data-edit-conflict="text"]')).not.toBeNull();
    expect(valueOf($('[data-field="edit-text"]'))).toBe("# My text\n\nRewritten.");
    await click($("[data-conflict-copy]"));
    expect(store.clipboard).toEqual(["# My text\n\nRewritten."]);
    expect($("[data-conflict-copy]")?.textContent).toContain(t("sourcePage.inPlaceEdit.copied"));
    await click($("[data-conflict-reload]"));
    expect(footerText()).toContain(t("sourcePage.inPlaceEdit.textOverNewer"));
    await click(save());
    expect(store.edits).toHaveLength(2);
    expect(store.edits[1]?.content?.markdown).toBe("# My text\n\nRewritten.");
  });

  it("says a run that started refused the save, and keeps the values", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    store.refuse = "sourceWorkspace.processing";
    await click(save());
    expect(valueOf(field("venue"))).toBe("Urban Review");
    expect(footerText()).toContain(t("sourcePage.inPlaceEdit.processingRefused"));
  });
});

describe("the run guard", () => {
  it("waits while the notes are made: the edit controls are unavailable, with the reason", async () => {
    store.progress = runningProgress(Date.now());
    await mount();
    await tab("details");
    const edit = buttonNamed(t("sourcePage.edit"));
    expect(edit?.getAttribute("aria-disabled")).toBe("true");
    expect($('[data-edit-bar="details"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.runReason")
    );
    expect($("[data-rename]")?.getAttribute("aria-disabled")).toBe("true");
    await click(edit);
    dom.key($('[role="tabpanel"]')!, "e");
    await settle();
    expect($("[data-edit-form]")).toBeNull();
  });

  it("follows a run that starts while the form is open, from job.progress, and saves nothing", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    store.progress = runningProgress(Date.now());
    await emitJob();
    expect(save()?.getAttribute("aria-disabled")).toBe("true");
    expect(footerText()).toContain(t("sourcePage.inPlaceEdit.waitFooter"));
    expect(valueOf(field("venue"))).toBe("Urban Review");
    dom.key(field("venue")!, "Enter", { metaKey: true });
    await settle();
    expect(store.edits).toEqual([]);
    store.progress = doneProgress(Date.now());
    await emitJob();
    await click(save());
    expect(store.edits).toHaveLength(1);
  });
});

describe("the leave guard", () => {
  it("lets a clean page go at once, asks before a dirty edit is dropped, and never after a save", async () => {
    await mount();
    const go = vi.fn();
    guard?.(go);
    expect(go).toHaveBeenCalledTimes(1);
    await openForm();
    await type(field("venue"), "Urban Review");
    const leave = vi.fn();
    await dom.act(() => guard?.(leave));
    expect(leave).not.toHaveBeenCalled();
    expect($('[role="alertdialog"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.leaveDescription")
    );
    await click(buttonNamed(t("addFlow.importPanel.leave.keep")));
    expect(leave).not.toHaveBeenCalled();
    expect(valueOf(field("venue"))).toBe("Urban Review");
    await dom.act(() => guard?.(leave));
    await click(buttonNamed(t("addFlow.importPanel.leave.discard")));
    expect(leave).toHaveBeenCalledTimes(1);
    expect($("[data-edit-form]")).toBeNull();
    expect(store.edits).toEqual([]);
    await click(buttonNamed(t("sourcePage.edit")));
    await type(field("venue"), "Urban Review");
    await click(save());
    const after = vi.fn();
    guard?.(after);
    expect(after).toHaveBeenCalledTimes(1);
  });
});

describe("after a text save", () => {
  it("offers to update the notes on this source alone, then says the text changed until a run", async () => {
    await mount();
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# New text");
    await click(save());
    expect(store.edits).toHaveLength(1);
    expect(store.edits[0]?.content).toEqual({ documentId: uuid(2), markdown: "# New text" });
    expect(store.edits[0]?.descriptor).toMatchObject({
      tableOfContents: [{ number: "1", title: "Introduction" }]
    });
    const strip = $("[data-after-save]");
    expect(strip?.textContent).toContain(t("sourcePage.inPlaceEdit.updateDescription"));
    expect(store.processes).toEqual([]);
    await click(buttonNamed(t("sourcePage.inPlaceEdit.notNow")));
    expect($("[data-after-save]")).toBeNull();
    // The dated line: the save set `contentChangedAt`, which the read after it carries.
    const line = $("[data-text-stale]")?.textContent ?? "";
    expect(line).not.toBe("");
    expect(line).not.toContain(t("sourcePage.inPlaceEdit.staleLineUndated"));
    await click($("[data-text-stale] [data-update-notes]"));
    expect(store.processes).toHaveLength(1);
    expect(store.processes[0]).toMatchObject({
      runKind: "reingestion",
      plan: {
        targetSourceItemIds: [uuid(1)],
        scope: "source_only",
        previousArtifactPolicy: "preserve_reviewed_archive_pending"
      }
    });
  });

  it("updates the notes from the strip itself", async () => {
    await mount();
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# New text");
    await click(save());
    await click($("[data-after-save] [data-update-notes]"));
    expect(store.processes).toHaveLength(1);
  });
});

describe("the persistent line", () => {
  it("is read from the source's marks after a reload, with and without the date", async () => {
    store.detail = {
      ...store.detail,
      metadata: {
        ...store.detail.metadata,
        summaryStale: true,
        contentChangedAt: "2026-11-15T10:00:00.000Z"
      }
    };
    await mount();
    expect($("[data-text-stale]")).not.toBeNull();
    expect($("[data-text-stale]")?.textContent).not.toContain(
      t("sourcePage.inPlaceEdit.staleLineUndated")
    );
    await dom.dispose();
    dom = createTestDom();
    store.detail = {
      ...store.detail,
      metadata: { ...store.detail.metadata, contentChangedAt: undefined }
    };
    await mount();
    expect($("[data-text-stale]")?.textContent).toContain(
      t("sourcePage.inPlaceEdit.staleLineUndated")
    );
  });

  it("is absent on a source with parts, which says its own line", async () => {
    // An article whose notes rest on a division of its own (the fixture's two oldest notes).
    store.detail = {
      ...sourceFixture(start),
      type: "WebArticle",
      metadata: { ...sourceFixture(start).metadata, summaryStale: true }
    };
    await mount();
    expect($("[data-text-stale]")).toBeNull();
  });
});

describe("the catalogue", () => {
  it("asks only on its button; a typed field starts unticked; applying fills the form only", async () => {
    store.candidates = [
      {
        id: "c1",
        provider: "crossref",
        title: store.detail.title,
        creators: [],
        values: { venue: "Journal of Urban Studies", pageStart: "14", doi: "10.1000/streets" },
        provenance: {}
      }
    ];
    await mount();
    await openForm();
    await type(field("pageStart"), "13");
    expect(store.lookups, "typing asks nothing").toEqual([]);
    await click($("[data-catalogue-lookup]"));
    expect(store.lookups).toHaveLength(1);
    const typed = $('[data-change="pageStart"] [role="checkbox"]');
    const other = $('[data-change="doi"] [role="checkbox"]');
    expect(typed?.getAttribute("aria-checked")).toBe("false");
    expect(other?.getAttribute("aria-checked")).toBe("true");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.applyOne", { count: 1 })));
    expect(valueOf(field("doi"))).toBe("10.1000/streets");
    expect(valueOf(field("pageStart"))).toBe("13");
    expect(store.edits, "nothing is saved until Save").toEqual([]);
  });

  it("says the lookup is off and sends nothing when the setting is off", async () => {
    store.enrichment = false;
    await mount();
    await openForm();
    await click($("[data-catalogue-lookup]"));
    expect(store.lookups).toEqual([]);
    expect($("[data-catalogue-changes]")?.textContent).toContain(
      t("sourcePage.inPlaceEdit.lookupOff")
    );
  });
});

describe("where each edit is offered", () => {
  it("offers Edit text only on a source with text of its own", async () => {
    store.detail = {
      ...store.detail,
      type: "WebArticle",
      documents: [],
      metadata: { descriptor: { type: "WebArticle", title: store.detail.title } }
    };
    await mount();
    await tab("content");
    expect(buttonNamed(t("sourcePage.inPlaceEdit.editText"))).toBeUndefined();
  });

  it("opens the form on a catalogue container without a document, and saves it", async () => {
    store.detail = {
      ...store.detail,
      type: "Book",
      documents: [],
      atomicNotes: [],
      relations: [],
      metadata: { descriptor: { type: "Book", title: "A catalogued book", creators: [] } },
      title: "A catalogued book"
    };
    await mount();
    await openForm();
    expect($("[data-edit-form]")).not.toBeNull();
    await type(field("publisher"), "Editora 34");
    await click(save());
    expect(store.edits).toHaveLength(1);
    expect(store.edits[0]).not.toHaveProperty("content");
    expect(descriptorOf(store.detail)).toMatchObject({ publisher: "Editora 34" });
  });

  it("opens the page with the form open once for the old edit address; a reload shows it closed", async () => {
    requestEdit(uuid(1), "form");
    await mount();
    expect($("[data-edit-form]")).not.toBeNull();
    expect(dom.document.activeElement).toBe(titleField());
    await dom.dispose();
    dom = createTestDom();
    await mount();
    expect($("[data-edit-form]")).toBeNull();
  });
});
