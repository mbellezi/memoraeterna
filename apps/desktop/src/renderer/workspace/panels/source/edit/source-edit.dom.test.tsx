// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SourceDescriptorSchema } from "@app/domain";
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
import { claimEdit, clearEdit, intentLifetimeMs, requestEdit } from "./edit-intent";
import { lossesFor } from "./edit-model";
import { acceptGuardMs } from "./EditFooter";
import { queuedRun, writerRouteFixtures } from "./source-edit-fixtures";
import { staleWords } from "./EditStrips";
import { fieldLabelKey } from "../../import/field-registry";
import { noteRows, sectionWords } from "../source-panel-model";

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
  /** A writing route is ready (the update makes notes) or not (the update is unavailable). */
  writer: boolean;
  /** Main refuses the update because a run of the source is already active (MNOTES). */
  busy: boolean;
  /** The strip's reads wait for this, when set (a read still on its way). */
  progressHold: Promise<void> | null;
  /** The addresses the page asked to open. */
  opened: string[];
  /** The earlier texts the page read (`knowledge.getSourceDocument`). */
  documentReads: Array<{ sourceItemId: string; documentId: string }>;
  /** Descriptors the strict schema refused: the page must never send one (B1). */
  invalid: unknown[];
  /** While set, reads and saves wait for `release()` (what the person does meanwhile, m4, m10). */
  hold: boolean;
  held: Array<() => void>;
  /** "Ajustar transcrição"'s calls, and what the next one answers (F7). */
  tidies: Array<{ sourceItemId: string; text: string; language: string }>;
  tidyAnswer: { text: string; passages: number; kept: number } | string;
  reconverts: Array<{ sourceItemId: string }>;
  reconvertAnswer: { markdown: string } | string;
}

/** Lets every held read and save answer. */
async function release() {
  const waiting = store.held.splice(0);
  store.hold = false;
  for (const go of waiting) go();
  await settle();
}

const gate = () =>
  store.hold
    ? new Promise<void>((resolve) => {
        store.held.push(resolve);
      })
    : Promise.resolve();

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
    // Read when asked, so a test can turn the writing route off before the page reads it.
    ...Object.fromEntries(
      Object.keys(writerRouteFixtures(true)).map((key) => [
        key,
        () => (writerRouteFixtures(store.writer) as Record<string, () => unknown>)[key]!()
      ])
    ),
    "library.sourceProgress": async () => {
      if (store.progressHold) await store.progressHold;
      return store.progress;
    },
    "knowledge.getSourceDetail": async () => {
      store.reads += 1;
      await gate();
      return store.detail;
    },
    "settings.getApp": () => ({ metadataEnrichmentEnabled: store.enrichment }),
    // Main's read of one text of a source (`knowledge-service.ts` `getSourceDocument`, line 358): it
    // refuses a document that is not that source's own.
    "knowledge.getSourceDocument": (input: { sourceItemId: string; documentId: string }) => {
      store.documentReads.push(input);
      const own =
        input.sourceItemId === store.detail.id &&
        store.detail.history.some((item) => item.id === input.documentId);
      if (!own) throw new Error("errors.common.validationFailed");
      return { title: store.detail.title, markdown: "# The earlier text\n\nAs it was." };
    },
    "ingestion.process": (request: never) => {
      store.processes.push(request);
      if (store.busy) throw new Error("sourceWorkspace.processing");
      return queuedRun(uuid(1));
    },
    "ingestion.reconvertSource": async (input: Store["reconverts"][number]) => {
      store.reconverts.push(input);
      await gate();
      if (typeof store.reconvertAnswer === "string") throw new Error(store.reconvertAnswer);
      return store.reconvertAnswer;
    },
    "ingestion.tidyTranscript": async (input: Store["tidies"][number]) => {
      store.tidies.push(input);
      await gate();
      if (typeof store.tidyAnswer === "string") throw new Error(store.tidyAnswer);
      return store.tidyAnswer;
    },
    "ingestion.enrichMetadata": (query: never) => {
      store.lookups.push(query);
      return store.candidates;
    },
    "ingestion.editSource": async (input: SourceEditInput) => {
      store.edits.push(input);
      await gate();
      // The main process parses what it receives with the strict schema: so does the fake.
      if (!SourceDescriptorSchema.safeParse(input.descriptor).success) {
        store.invalid.push(input.descriptor);
        throw new Error("errors.common.validationFailed");
      }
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
    refuse: null,
    writer: true,
    busy: false,
    progressHold: null,
    opened: [],
    documentReads: [],
    invalid: [],
    hold: false,
    held: [],
    tidies: [],
    tidyAnswer: { text: "", passages: 1, kept: 0 },
    reconverts: [],
    reconvertAnswer: { markdown: "" }
  };
  installApp();
  dom = createTestDom();
});
afterEach(async () => {
  expect(store.invalid, "no descriptor the schema refuses was ever sent").toEqual([]);
  await dom.dispose();
  clearEdit(uuid(1));
  Reflect.deleteProperty(globalThis.window, "app");
  vi.useRealTimers();
});

const settle = async () => {
  for (let turn = 0; turn < 4; turn += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};

async function mount(address: string = sourceFixtureAddress, translator = en) {
  await dom.render(
    <Component
      t={translator}
      address={address}
      mode="full"
      active
      onState={vi.fn()}
      onPlace={vi.fn()}
      onOpen={(next: string) => {
        store.opened.push(next);
      }}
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
/** The accept of a named loss list, which ignores activations while the list is new (A3). */
const isAccept = (element: Element) =>
  element.hasAttribute("data-save-anyway") || element.getAttribute("data-edit-save") === "anyway";
/** A click as a person makes it: on an accept, after reading the list (past the guard). */
const click = async (element: Element | null | undefined) => {
  expect(element, "the control is on the page").toBeTruthy();
  if (isAccept(element!)) vi.setSystemTime(new Date(Date.now() + acceptGuardMs + 100));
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

  it("closes a pristine form on Esc, and asks on a dirty one as Cancelar does (S1)", async () => {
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
    expect($('[role="alertdialog"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.leaveDescription")
    );
    // The footer names the fields by their labels (S3).
    expect(footerText()).toContain(
      `${t("sourcePage.inPlaceEdit.unsavedLeadOne")} ${t(fieldLabelKey("venue"))}`
    );
    await click(buttonNamed(t("addFlow.importPanel.leave.keep")));
    expect(valueOf(field("venue"))).toBe("Urban Review");
    await type(field("doi"), "10.1000/182");
    expect(footerText()).toContain(
      `${t("sourcePage.inPlaceEdit.unsavedLead", { count: 2 })} ${new Intl.ListFormat("en", {
        type: "conjunction"
      }).format(
        // In the form's order.
        ["doi", "venue"].map((name) => t(fieldLabelKey(name)))
      )}`
    );
    // A2: each name is a control that brings its field into view and focuses it.
    expect(
      [...dom.document.querySelectorAll("[data-unsaved-field]")].map((each) =>
        each.getAttribute("data-unsaved-field")
      )
    ).toEqual(["doi", "venue"]);
    field("doi")!.blur();
    await click($('[data-unsaved-field="venue"]'));
    expect(dom.document.activeElement).toBe(field("venue"));
    dom.key(field("venue")!, "Escape");
    await settle();
    await click(buttonNamed(t("addFlow.importPanel.leave.discard")));
    expect($("[data-edit-form]"), "discard closes the form").toBeNull();
    expect(store.edits).toEqual([]);
  });

  it("asks before Esc drops a changed title, and closes a pristine rename at once (S1)", async () => {
    await mount();
    await click($("[data-rename]"));
    dom.key(titleField()!, "Escape");
    await settle();
    expect($('[data-edit-title="rename"]'), "a pristine rename closes").toBeNull();
    await click($("[data-rename]"));
    await type(titleField(), "Complete streets, revised");
    dom.key(titleField()!, "Escape");
    await settle();
    expect($('[data-edit-title="rename"]'), "a changed rename stays").not.toBeNull();
    await click(buttonNamed(t("addFlow.importPanel.leave.discard")));
    expect($('[data-edit-title="rename"]')).toBeNull();
    expect(store.edits).toEqual([]);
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

  it("discards after the leave dialog: the form closes and the page shows the newer version (A5)", async () => {
    await mount();
    await openForm();
    await type(titleField(), "Mine");
    savedElsewhere({ title: "Theirs" });
    await click(save());
    await click($("[data-conflict-discard]"));
    // The changes are unsaved: the dialog in its own words, the person stays (E2), "Keep editing"
    // focused.
    expect($("[data-edit-form]"), "nothing is dropped before the dialog").not.toBeNull();
    const dialog = $('[role="alertdialog"]');
    expect(dialog?.textContent).toContain(t("sourcePage.inPlaceEdit.discardTitle"));
    expect(dialog?.textContent).toContain(t("sourcePage.inPlaceEdit.discardDescription"));
    expect(dialog?.textContent).not.toContain(t("import.leave.title"));
    expect(dom.document.activeElement?.textContent).toBe(t("sourcePage.inPlaceEdit.discardKeep"));
    await click(
      Array.from(dialog?.querySelectorAll("button") ?? []).find(
        (button) => button.textContent?.trim() === t("sourcePage.inPlaceEdit.discardConfirm")
      )
    );
    expect($("[data-edit-form]")).toBeNull();
    expect(heading()?.textContent).toBe("Theirs");
    expect(store.edits).toHaveLength(1);
  });

  it("recovers a refused rename in its one field, with the other side's title said", async () => {
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "Mine");
    savedElsewhere({ title: "Theirs" });
    const input = titleField()! as HTMLInputElement & Record<string, unknown>;
    const caret = vi.fn();
    const selectAll = vi.fn();
    Object.assign(input, { setSelectionRange: caret, select: selectAll });
    dom.key(titleField()!, "Enter");
    await settle();
    expect(valueOf(titleField())).toBe("Mine");
    // The caret at the end, the title not selected: one key never wipes it (S6).
    expect(dom.document.activeElement).toBe(input);
    expect(caret).toHaveBeenCalledWith(input.value.length, input.value.length);
    expect(selectAll).not.toHaveBeenCalled();
    expect($('[data-edit-title="rename"]')?.textContent).toContain(t("sourcePage.rename.conflict"));
    expect($('[data-edit-title="rename"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.newer", { value: "Theirs" })
    );
    // What "Save" does now is said above the two buttons (E3).
    expect($('[data-edit-title="rename"]')?.textContent).toContain(
      t("sourcePage.rename.saveOverLine")
    );
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits).toHaveLength(2);
    expect(heading()?.textContent).toBe("Mine");
  });

  it("offers the rename's save and cancel as buttons, each with its key (E3)", async () => {
    await mount();
    await click($("[data-rename]"));
    const saveButton = $("[data-rename-save]");
    const cancelButton = $("[data-rename-cancel]");
    expect(saveButton?.textContent).toBe(`${t("shell.actions.save")}↵`);
    expect(cancelButton?.textContent).toBe(`${t("shell.actions.cancel")}Esc`);
    expect(saveButton?.getAttribute("aria-keyshortcuts")).toBe("Enter");
    // Outside the field's description, their keycaps not read (M3).
    const described = dom.document.getElementById(titleField()!.getAttribute("aria-describedby")!);
    expect(described?.contains(saveButton)).toBe(false);
    expect(described?.contains(cancelButton)).toBe(false);
    for (const button of [saveButton, cancelButton])
      expect(button?.querySelector("kbd")?.getAttribute("aria-hidden")).toBe("true");
    // Cancel on a pristine rename closes it, as Esc does.
    await click(cancelButton);
    expect(titleField()).toBeNull();
    await click($("[data-rename]"));
    await type(titleField(), "Complete streets, by mouse");
    await click($("[data-rename-save]"));
    expect(store.edits).toHaveLength(1);
    expect(heading()?.textContent).toBe("Complete streets, by mouse");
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
    store.progress = runningProgress(Date.now());
    await click(save());
    expect(valueOf(field("venue"))).toBe("Urban Review");
    expect(footerText()).toContain(t("sourcePage.inPlaceEdit.processingRefused"));
    expect(save()?.getAttribute("aria-disabled")).toBe("true");
    // The run ends: the next read of the runs shows none, and Save works again.
    store.progress = doneProgress(Date.now());
    await emitJob();
    expect(footerText()).not.toContain(t("sourcePage.inPlaceEdit.processingRefused"));
    await click(save());
    expect(store.edits).toHaveLength(2);
  });

  it("lets the person save again when the run had already ended before the refusal came back (M2)", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    // The run was there when the main process looked, and gone by the read that follows.
    store.refuse = "sourceWorkspace.processing";
    await click(save());
    expect(store.edits).toHaveLength(1);
    expect(save()?.getAttribute("aria-disabled"), "the read after the refusal shows no run").toBe(
      null
    );
    await click(save());
    expect(store.edits).toHaveLength(2);
    expect(descriptorOf(store.detail)).toMatchObject({ venue: "Urban Review" });
  });

  it("offers to copy a text a run refused (M2)", async () => {
    await mount();
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# Mine");
    store.refuse = "sourceWorkspace.processing";
    store.progress = runningProgress(Date.now());
    await click(save());
    await click($("[data-processing-copy]"));
    expect(store.clipboard).toEqual(["# Mine"]);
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

  it("says editing waits and comes back when a run starts on a form with nothing changed (W1)", async () => {
    await mount();
    await openForm();
    store.progress = runningProgress(Date.now());
    await emitJob();
    // A3: the form's box says why and until when; the footer adds nothing with nothing typed, and
    // "Salvar" is off with its reason as its description (and its hover), not one more line.
    expect($("[data-edit-form]")?.textContent).toContain(t("sourcePage.inPlaceEdit.lockedTop"));
    expect($("[data-edit-wait]")).toBeNull();
    expect(footerText()).not.toContain(t("sourcePage.inPlaceEdit.waitKept"));
    const described = (save()?.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => dom.document.getElementById(id));
    const reason = described.find(
      (each) => each?.textContent === t("sourcePage.inPlaceEdit.renameReasonRun")
    );
    expect(reason, "the reason is the save's description").toBeTruthy();
    expect(reason?.hidden, "and never one more visible line").toBe(true);
  });

  it("follows a run that starts while the form is open, from job.progress, and saves nothing", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    store.progress = runningProgress(Date.now());
    await emitJob();
    expect(save()?.getAttribute("aria-disabled")).toBe("true");
    expect($("[data-edit-wait]")?.textContent).toBe(t("sourcePage.inPlaceEdit.waitKept"));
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
    // The consequence with the page's numbers (T243): the page's seven notes are all its own and
    // none was reviewed, so all seven are generated ones that updating archives.
    expect(
      [...dom.document.querySelectorAll("[data-after-save] [data-update-consequence] li")].map(
        (line) => line.textContent
      )
    ).toEqual([t("sourcePage.inPlaceEdit.updateGroupArchived", { count: 7 })]);
    expect($("[data-small-correction]")?.textContent).toBe(
      t("sourcePage.inPlaceEdit.smallCorrection")
    );
    expect(store.processes).toEqual([]);
    await click(buttonNamed(t("sourcePage.inPlaceEdit.notNow")));
    expect($("[data-after-save]")).toBeNull();
    // The dated line: the save set `contentChangedAt`, which the read after it carries.
    const line = $("[data-text-stale]")?.textContent ?? "";
    expect(line).not.toBe("");
    // Dated (E2: "hoje", "ontem", then the date; `staleWords` below), never the undated line.
    expect(line).not.toContain(t("sourcePage.inPlaceEdit.staleUndated"));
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
      t("sourcePage.inPlaceEdit.staleUndated")
    );
    await dom.dispose();
    dom = createTestDom();
    store.detail = {
      ...store.detail,
      metadata: { ...store.detail.metadata, contentChangedAt: undefined }
    };
    await mount();
    expect($("[data-text-stale]")?.textContent).toContain(t("sourcePage.inPlaceEdit.staleUndated"));
  });

  it("says when the text changed in the app's date words: today, yesterday, then the date (E2)", () => {
    const translator = createTranslator("pt-BR");
    const now = Date.parse("2026-11-22T15:00:00");
    const say = (at: string | null) => staleWords(translator, at, now);
    expect(say(new Date(Date.parse("2026-11-22T08:00:00")).toISOString())).toBe(
      "Texto alterado hoje; o Perguntar e a busca seguem com o texto anterior."
    );
    expect(say(new Date(Date.parse("2026-11-21T23:30:00")).toISOString())).toBe(
      "Texto alterado ontem; o Perguntar e a busca seguem com o texto anterior."
    );
    expect(say(new Date(Date.parse("2026-11-15T10:00:00")).toISOString())).toMatch(
      /^Texto alterado em .+; o Perguntar e a busca seguem com o texto anterior\.$/
    );
    expect(say(null)).toBe("O texto mudou; o Perguntar e a busca seguem com o texto anterior.");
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

  it("Esc closes an open lookup first, wherever the focus is; the next Esc is Cancel (A4)", async () => {
    store.enrichment = false;
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    await click($("[data-catalogue-lookup]"));
    expect($("[data-catalogue-changes]")).not.toBeNull();
    dom.key(field("venue")!, "Escape");
    await settle();
    expect($("[data-catalogue-changes]"), "the inner thing closes").toBeNull();
    expect($('[role="alertdialog"]'), "and nothing else").toBeNull();
    dom.key(field("venue")!, "Escape");
    await settle();
    expect($('[role="alertdialog"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.leaveDescription")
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

  it("gives the address's intent to one page, forgets it after a while, and never past the run guard (m5)", async () => {
    requestEdit(uuid(1), "form");
    expect(claimEdit(uuid(1), "first")).toBe("form");
    expect(claimEdit(uuid(1), "first"), "the same page rendering again").toBe("form");
    expect(claimEdit(uuid(1), "second"), "another panel of the source").toBeNull();
    clearEdit(uuid(1));
    const now = Date.now();
    requestEdit(uuid(1), "form");
    const later = vi.spyOn(Date, "now").mockReturnValue(now + intentLifetimeMs + 1);
    expect(claimEdit(uuid(1), "late"), "an intent no page took is forgotten").toBeNull();
    later.mockRestore();
    // A run is making the notes: the address opens the page on Details, the form stays closed.
    store.progress = runningProgress(Date.now());
    requestEdit(uuid(1), "form");
    await mount();
    expect($("[data-edit-form]")).toBeNull();
    expect($('[role="tab"][data-tab="details"]')?.getAttribute("aria-selected")).toBe("true");
  });
});

/** A book an older import stored (the round-3 probe): over the tag cap, and values its kind refuses. */
function oldBook(): SourceDetail {
  const detail = paper();
  return {
    ...detail,
    type: "Book",
    title: "O livro",
    metadata: {
      ...detail.metadata,
      descriptor: {
        type: "Book",
        title: "O livro",
        language: "pt-BR",
        creators: [
          { name: "Ana", role: "ilustrador" },
          { name: "Rui", role: "autor", externalIds: { orcid: "x" } }
        ],
        tags: ["Rio, RJ", ...Array.from({ length: 200 }, (_, index) => `t${index}`)],
        isbn13: "9780306406158",
        publicationDate: "199",
        url: "not a url",
        edition: "2"
      }
    }
  };
}

describe("stored values a save would drop (N1)", () => {
  /** What a save of the old book sends: the valid rest, the tags kept up to their cap. */
  function expectCleaned(sent: Record<string, unknown>) {
    expect((sent.tags as string[]).length).toBe(200);
    expect((sent.tags as string[])[0]).toBe("Rio, RJ");
    expect(sent).not.toHaveProperty("isbn13");
    expect(sent).not.toHaveProperty("publicationDate");
    expect(sent).not.toHaveProperty("url");
    expect(sent.creators).toEqual([
      { name: "Ana", role: "contributor" },
      { name: "Rui", role: "author", externalIds: { orcid: "x" } }
    ]);
  }
  const named = (text: string) => {
    for (const value of ["9780306406158", "199", "ilustrador", "t199", "not a url"])
      expect(text).toContain(value);
  };

  it("a rename names them first, and saves on “Save anyway”", async () => {
    store.detail = oldBook();
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "O livro novo");
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits, "nothing is sent before the person knows").toEqual([]);
    const line = $("[data-loss-line]")?.textContent ?? "";
    named(line);
    expect(line).toContain(t("import.creatorRoles.contributor"));
    // A5: one outline on the field (no warning underline under the focus ring), and the ask
    // stands under the meta line, never between the title and its meta.
    expect(titleField()?.className).not.toContain("border-warning");
    expect($("[data-edit-title] [data-rename-ask]")).toBeNull();
    expect($("[data-rename-ask]")).not.toBeNull();
    await click($("[data-save-anyway]"));
    expect(store.edits).toHaveLength(1);
    const sent = store.edits[0]!.descriptor as unknown as Record<string, unknown>;
    expect(sent.title).toBe("O livro novo");
    expectCleaned(sent);
  });

  it("“Fix in Details” from a rename opens the form with the title typed and the values flagged", async () => {
    store.detail = oldBook();
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "O livro novo");
    dom.key(titleField()!, "Enter");
    await settle();
    // Three ways, in order, and a line on what the first keeps (M1).
    const ways = Array.from($("[data-loss-line]")?.querySelectorAll("button") ?? []).map(
      (button) => button.textContent
    );
    expect(ways).toEqual([
      t("sourcePage.inPlaceEdit.fixInDetails"),
      t("sourcePage.inPlaceEdit.saveAnyway"),
      `${t("shell.actions.cancel")}Esc`
    ]);
    expect($("[data-loss-note]")?.textContent).toBe(t("sourcePage.inPlaceEdit.fixInDetailsNote"));
    await click($("[data-fix-details]"));
    expect($("[data-edit-form]")).not.toBeNull();
    // The typed title is in the form, an unsaved change of it: nothing was saved.
    expect(valueOf(titleField())).toBe("O livro novo");
    expect(footerText()).toContain(t("import.metadataFields.title"));
    expect(save()?.hasAttribute("disabled")).toBe(false);
    for (const name of ["isbn13", "publicationDate", "tags", "creators"])
      expect($(`[data-field="edit-${name}"] [data-flagged]`), name).not.toBeNull();
    expect(valueOf(field("isbn13"))).toBe("9780306406158");
    expect(valueOf(field("publicationDate"))).toBe("199");
    const flag = $('[data-field="edit-isbn13"]')?.textContent ?? "";
    expect(flag).toContain("9780306406158");
    // A stored value flagged is a warning, not an error typed now (C2): the flag is the field's
    // description, in the warning tone, and the field is not marked invalid.
    const flagLine = $('[data-field="edit-isbn13"] [data-flag-lines]');
    expect(field("isbn13")?.getAttribute("aria-describedby")).toBe(flagLine?.id);
    expect(flagLine?.querySelector("svg")?.getAttribute("class")).toContain("text-warning");
    expect(field("isbn13")?.getAttribute("aria-invalid")).toBeNull();
    expect(store.edits).toEqual([]);
  });

  it("the ask's Cancel does what Esc does: a changed title asks before it is dropped (M1)", async () => {
    store.detail = oldBook();
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "O livro novo");
    dom.key(titleField()!, "Enter");
    await settle();
    await click($("[data-loss-line] [data-rename-cancel]"));
    expect($('[role="alertdialog"]')?.textContent).toContain(t("import.leave.title"));
    await click(buttonNamed(t("addFlow.importPanel.leave.discard")));
    expect(titleField()).toBeNull();
    expect(store.edits).toEqual([]);
  });

  it("a text save names them first, then saves the text on “Save anyway”", async () => {
    store.detail = oldBook();
    await mount();
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# New text");
    await click(save());
    expect(store.edits).toEqual([]);
    named(footerText());
    expect(save()?.getAttribute("data-edit-save")).toBe("anyway");
    expect(save()?.textContent).toContain(t("sourcePage.inPlaceEdit.saveAnyway"));
    expect($("[data-fix-details]")).not.toBeNull();
    await click(save());
    expect(store.edits).toHaveLength(1);
    expect(store.edits[0]?.content?.markdown).toBe("# New text");
    expectCleaned(store.edits[0]!.descriptor as unknown as Record<string, unknown>);
  });

  it("a one-field form save names them, and a field typed valid is no longer named", async () => {
    store.detail = oldBook();
    await mount();
    await openForm();
    await type(field("edition"), "3");
    await type(field("isbn13"), "9780306406157");
    await click(save());
    expect(store.edits).toEqual([]);
    const text = footerText();
    expect(text).toContain("199");
    expect(text).not.toContain("9780306406158");
    await click(save());
    expect(store.edits).toHaveLength(1);
    const sent = store.edits[0]!.descriptor as unknown as Record<string, unknown>;
    expect(sent).toMatchObject({ edition: "3", isbn13: "9780306406157" });
    expect((sent.tags as string[]).length).toBe(200);
    expect(sent).not.toHaveProperty("publicationDate");
  });

  it("asks nothing when nothing would be dropped", async () => {
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "Complete streets");
    dom.key(titleField()!, "Enter");
    await settle();
    expect($("[data-loss-line]")).toBeNull();
    expect(store.edits).toHaveLength(1);
  });

  it("lists them whole, one per line, with both ways out outlined (P1, C3)", async () => {
    const book = oldBook();
    const descriptor = descriptorOf(book);
    store.detail = {
      ...book,
      metadata: { ...book.metadata, descriptor: { ...descriptor, isbn10: "123", issn: "x" } }
    } as SourceDetail;
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "O livro novo");
    dom.key(titleField()!, "Enter");
    await settle();
    const items = () => dom.document.querySelectorAll("[data-loss-list] li");
    expect($("[data-loss-line]")?.textContent).toContain(t("sourcePage.inPlaceEdit.lossIntro"));
    // Asked to accept, the person sees every item: no fold.
    expect(items().length).toBeGreaterThan(5);
    expect(items().length).toBe(lossesFor(store.detail, ["title"]).length);
    expect($("[data-loss-list]")?.className).not.toContain("overflow-y-auto");
    // The fix first, then "Save anyway": neither is filled.
    const actions = Array.from(dom.document.querySelectorAll("[data-loss-line] button")).filter(
      (button) => button.hasAttribute("data-fix-details") || button.hasAttribute("data-save-anyway")
    );
    expect(actions.map((button) => button.hasAttribute("data-fix-details"))).toEqual([true, false]);
    for (const button of actions) expect(button.className).not.toMatch(/(^|\s)bg-accent(\s|$)/u);
  });

  it("keeps a kept creator's losses named after the creators field is typed (Q1)", async () => {
    const book = oldBook();
    store.detail = {
      ...book,
      metadata: {
        ...book.metadata,
        descriptor: {
          ...descriptorOf(book),
          creators: [{ name: "Ana", role: "ilustrador", nickname: "Aninha", sortName: "" }],
          tags: ["rua"],
          isbn13: undefined,
          publicationDate: undefined,
          url: undefined
        }
      }
    } as SourceDetail;
    await mount();
    await openForm();
    // The field shows the role as stored, flagged with its reason.
    expect(valueOf(field("creators"))).toBe("ilustrador: Ana");
    const flag = $('[data-field="edit-creators"]')?.textContent ?? "";
    expect(flag).toContain("ilustrador");
    expect(flag).toContain(t("import.creatorRoles.contributor"));
    expect(flag).toContain("Aninha");
    await type(field("creators"), "ilustrador: Ana; author: Zé");
    await click(save());
    expect(store.edits, "the kept creator's losses are named first").toEqual([]);
    const text = footerText();
    expect(text).toContain("ilustrador");
    expect(text).toContain("Aninha");
    await click(save());
    expect(store.edits).toHaveLength(1);
    expect((store.edits[0]!.descriptor as unknown as Record<string, unknown>).creators).toEqual([
      { name: "Ana", role: "contributor" },
      { name: "Zé", role: "author" }
    ]);
  });

  it("names a removed creator's details, never her role, and asks nothing for one with none (Q1, A1)", async () => {
    const book = oldBook();
    const withAna = (ana: Record<string, unknown>) =>
      ({
        ...book,
        metadata: {
          ...book.metadata,
          descriptor: {
            ...descriptorOf(book),
            creators: [{ name: "Ana", role: "ilustrador", ...ana }],
            tags: ["rua"],
            isbn13: undefined,
            publicationDate: undefined,
            url: undefined
          }
        }
      }) as SourceDetail;
    store.detail = withAna({ nickname: "Aninha" });
    await mount();
    await openForm();
    // Zé is not Ana (A1): her nickname goes, and is named with her name.
    await type(field("creators"), "Zé; Bia");
    await click(save());
    expect(store.edits).toEqual([]);
    expect($("[data-loss-list]")?.textContent).toContain("Aninha");
    expect($("[data-loss-list]")?.textContent).not.toContain("ilustrador");
    await dom.dispose();
    dom = createTestDom();
    store.detail = withAna({});
    await mount();
    await openForm();
    await type(field("creators"), "Zé; Bia");
    await click(save());
    expect($("[data-loss-line]")).toBeNull();
    expect(store.edits).toHaveLength(1);
  });

  it("names the details a creator keeps under another name before the save, and asks again when the name changes (D1)", async () => {
    const detail = paper();
    store.detail = {
      ...detail,
      metadata: {
        descriptor: {
          ...descriptorOf(detail),
          creators: [
            {
              name: "R. Andrade",
              role: "author",
              sortName: "Andrade, R.",
              externalIds: { orcid: "0000-0001" }
            },
            { name: "L. Quispe", role: "author" }
          ]
        }
      }
    } as SourceDetail;
    await mount();
    await openForm();
    await type(field("creators"), "R. Andrada; L. Quispe");
    await click(save());
    expect(store.edits).toEqual([]);
    const ask = $("[data-loss-line]");
    // Its own group, under its own sentence; nothing is removed, so no "does not come back".
    expect($("[data-loss-carried]")?.textContent).toContain(
      t("sourcePage.inPlaceEdit.carriedIntro")
    );
    expect(ask?.textContent).toContain(
      "The ORCID 0000-0001 and the sort name “Andrade, R.”, of “R. Andrade”, go to “R. Andrada”: check it is the same person."
    );
    expect($("[data-loss-gone]")).toBeNull();
    expect(save()?.getAttribute("data-edit-save")).toBe("anyway");
    // Another name is another question.
    await type(field("creators"), "R. Andradi; L. Quispe");
    expect(save()?.getAttribute("data-edit-save")).toBe("");
    await click(save());
    expect(store.edits).toEqual([]);
    expect($("[data-loss-line]")?.textContent).toContain("go to “R. Andradi”");
    await click(save());
    expect(store.edits).toHaveLength(1);
    expect((store.edits[0]!.descriptor as unknown as Record<string, unknown>).creators).toEqual([
      {
        name: "R. Andradi",
        role: "author",
        sortName: "Andrade, R.",
        externalIds: { orcid: "0000-0001" }
      },
      { name: "L. Quispe", role: "author" }
    ]);
  });

  it("asks nothing for the same name in other letters, or a near name with no details (D1)", async () => {
    const detail = paper();
    store.detail = {
      ...detail,
      metadata: {
        descriptor: {
          ...descriptorOf(detail),
          creators: [
            { name: "R. Andrade", role: "author", externalIds: { orcid: "0000-0001" } },
            { name: "L. Quispe", role: "author" }
          ]
        }
      }
    } as SourceDetail;
    await mount();
    await openForm();
    await type(field("creators"), "r. andradé; L. Quispi");
    await click(save());
    expect($("[data-loss-line]")).toBeNull();
    expect(store.edits).toHaveLength(1);
  });

  it("asks again over a new set of losses: a field typed after the ask (Q3)", async () => {
    store.detail = oldBook();
    await mount();
    await openForm();
    await type(field("edition"), "3");
    await click(save());
    expect(save()?.getAttribute("data-edit-save")).toBe("anyway");
    // The date typed valid: the set named is no longer the set a save drops.
    await type(field("publicationDate"), "1999");
    expect(save()?.getAttribute("data-edit-save"), "a new set needs a fresh first act").toBe("");
    await click(save());
    expect(store.edits).toEqual([]);
    expect(footerText()).not.toContain("“199”");
    await click(save());
    expect(store.edits).toHaveLength(1);
  });

  it("after a reload, the list and the both-sides status show together (Q3)", async () => {
    store.detail = oldBook();
    await mount();
    await openForm();
    await type(field("edition"), "3");
    await click(save());
    savedElsewhere({ values: { edition: "4" } });
    await click(save());
    expect($("[data-edit-conflict]")).not.toBeNull();
    await click($("[data-conflict-reload]"));
    const text = footerText();
    expect(text).toContain(t("sourcePage.inPlaceEdit.reloadedOne"));
    expect($("[data-edit-footer] [data-loss-line]"), "the list stays beside it").not.toBeNull();
  });

  it("a text parked by “Fix in Details” comes back over a newer text as such (Q2)", async () => {
    store.detail = oldBook();
    await mount();
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# New text");
    await click(save());
    await click($("[data-fix-details]"));
    expect($("[data-edit-form]")).not.toBeNull();
    // Another window saves a newer text while the form is open.
    savedElsewhere({ text: "# Their text" });
    // The person fixes one value there, and saves the rest as it goes.
    await type(field("isbn13"), "9780306406157");
    await click(save());
    await click(save());
    expect($("[data-edit-conflict]")).not.toBeNull();
    await click($("[data-conflict-reload]"));
    await click(save());
    if (save()?.getAttribute("data-edit-save") === "anyway") await click(save());
    expect(store.edits).toHaveLength(2);
    // The text comes back, and says it would replace the newer one.
    expect(valueOf($('[data-field="edit-text"] textarea, [data-field="edit-text"]'))).toBe(
      "# New text"
    );
    expect(footerText()).toContain(t("sourcePage.inPlaceEdit.textOverNewer"));
  });
});

describe("the run guard on any unfinished run (N2)", () => {
  it.each([
    ["paused", { paused: true }, "lockedPaused", "runReasonPaused"],
    [
      "waiting for the person",
      { needsYou: "no_model.no_route" },
      "lockedNeedsYou",
      "runReasonNeedsYou"
    ]
  ] as const)(
    "holds editing while the run is %s, and says so",
    async (_, change, _locked, reason) => {
      store.progress = { ...runningProgress(Date.now()), ...change };
      await mount();
      await tab("details");
      const edit = buttonNamed(t("sourcePage.edit"));
      expect(edit?.getAttribute("aria-disabled")).toBe("true");
      expect($('[data-edit-bar="details"]')?.textContent).toContain(
        t(`sourcePage.inPlaceEdit.${reason}`)
      );
      expect($("[data-rename]")?.getAttribute("aria-disabled")).toBe("true");
      await click(edit);
      expect($("[data-edit-form]")).toBeNull();
    }
  );

  it("a run paused while the form is open holds the save, with the pause line", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    store.progress = { ...runningProgress(Date.now()), paused: true };
    await emitJob();
    expect(save()?.getAttribute("aria-disabled")).toBe("true");
    // A3: the box says why and when (the paused run's own words); the footer only that the
    // changes stay, with no chain of "ou".
    expect($("[data-edit-wait]")?.textContent).toBe(t("sourcePage.inPlaceEdit.waitKept"));
    expect($("[data-edit-form]")?.textContent).toContain(t("sourcePage.inPlaceEdit.lockedPaused"));
    await click(save());
    expect(store.edits).toEqual([]);
  });
});

describe("a rename that is saving (N6)", () => {
  it("ignores Esc until the save answers", async () => {
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "Complete streets");
    store.hold = true;
    dom.key(titleField()!, "Enter");
    await settle();
    dom.key(titleField()!, "Escape");
    await settle();
    expect(titleField(), "the field stays while the save is on its way").not.toBeNull();
    await release();
    expect(store.edits).toHaveLength(1);
    expect(heading()?.textContent).toContain("Complete streets");
  });
});

describe("an intent for a page already open", () => {
  it("is taken at once by that page, and nothing is left for a later one", async () => {
    await mount();
    expect($("[data-edit-form]")).toBeNull();
    await dom.act(() => requestEdit(uuid(1), "form"));
    await settle();
    expect($("[data-edit-form]")).not.toBeNull();
    expect(claimEdit(uuid(1), "later")).toBeNull();
  });

  it("is cleared under the run guard: the form stays closed", async () => {
    store.progress = runningProgress(Date.now());
    await mount();
    await dom.act(() => requestEdit(uuid(1), "form"));
    await settle();
    expect($("[data-edit-form]")).toBeNull();
    expect(claimEdit(uuid(1), "later")).toBeNull();
  });
});

describe("the notes an update left with the previous text (MNOTES)", () => {
  const kept = (index: number, title: string) => ({
    ...store.detail.atomicNotes[0]!,
    id: uuid(150 + index),
    title,
    // The fields main adds to each row (Q4): the cited version's date and its document.
    citedVersionAt: "2026-11-17T10:00:00.000Z",
    citedDocumentId: store.detail.documents[0]!.id
  });

  it("folds a long group beside current notes (more than five rows), never a short one (T243)", async () => {
    store.detail = {
      ...store.detail,
      previousVersionNotes: Array.from({ length: 6 }, (_, index) => kept(index, `Kept ${index}`))
    } as SourceDetail;
    await mount();
    await tab("notes");
    expect($("[data-previous-notes]")?.hasAttribute("open"), "six rows: folded").toBe(false);
  });

  it("lists them apart on Notas, open while short, each opening its note", async () => {
    store.detail = {
      ...store.detail,
      previousVersionNotes: [kept(0, "Kept note one"), kept(1, "Kept note two")]
    } as SourceDetail;
    await mount();
    await tab("notes");
    const group = $("[data-previous-notes]");
    expect(group).not.toBeNull();
    expect(group?.hasAttribute("open"), "two rows: open, the pointer leads to rows").toBe(true);
    expect(group?.querySelector("summary")?.textContent).toBe(
      t("sourcePage.notes.previousHeading", { count: 2 })
    );
    // V8: the rows cite a text the page cannot open as an earlier version (it is no earlier
    // version in the history), so the line names no date it cannot open, and offers no link.
    expect(group?.textContent).toContain(t("sourcePage.notes.previousLineUndated"));
    expect(group?.querySelector("[data-previous-version]")).toBeNull();
    await click(group?.querySelector(`[data-address="memora://note/${uuid(151)}"]`));
    expect(store.opened).toContain(`memora://note/${uuid(151)}`);
  });

  it("is pointed at from the tab's first line, which opens it; its rows carry a current row's meta (P4)", async () => {
    store.detail = {
      ...store.detail,
      previousVersionNotes: [kept(0, "Kept note one"), kept(1, "Kept note two")]
    } as SourceDetail;
    await mount();
    await tab("notes");
    const pointer = $("[data-previous-pointer]");
    expect(pointer?.textContent).toBe(t("sourcePage.notes.previousPointer", { count: 2 }));
    const group = $("[data-previous-notes]");
    await click(pointer?.querySelector("button"));
    expect(group?.hasAttribute("open"), "the pointer leaves the group open").toBe(true);
    // A kept note on the cited version's chunk names its place as the current note on it does.
    const current = noteRows(store.detail, Date.now(), false).find(
      (row) => row.id === store.detail.atomicNotes[0]!.id
    );
    expect(current?.section, "the current row has a section").toBeTruthy();
    const keptRow = group
      ?.querySelector(`[data-address="memora://note/${uuid(150)}"]`)
      ?.closest("li");
    expect(keptRow?.textContent).toContain(sectionWords(current!.section!, en));
  });

  it("reads as the previous text's, and opens the version its notes cite when it is this source's (T243)", async () => {
    // As main lists it: the cited text is in the history, not current (`listHistory`).
    const cited = uuid(149);
    const keptOld = (index: number, title: string) => ({
      ...kept(index, title),
      citedDocumentId: cited
    });
    store.detail = {
      ...store.detail,
      history: [
        ...store.detail.history,
        {
          id: cited,
          title: store.detail.title,
          createdAt: "2026-11-17T10:00:00.000Z",
          isCurrent: false
        }
      ],
      previousVersionNotes: [keptOld(0, "Kept note one")]
    } as SourceDetail;
    await mount();
    await tab("notes");
    const group = $("[data-previous-notes]");
    // Each row says which text it cites, in words.
    expect(group?.querySelector("[data-cited-version]")?.textContent).toMatch(/text of Nov\s17/);
    const link = group?.querySelector("[data-previous-version]");
    expect(link?.textContent).toBe(t("sourcePage.notes.previousShowVersion"));
    await click(link);
    expect($('[role="tab"][data-tab="details"]')?.getAttribute("aria-selected")).toBe("true");
    expect(store.documentReads).toEqual([{ sourceItemId: uuid(1), documentId: cited }]);
    expect(dom.document.body.textContent).toContain("As it was.");
  });

  it("does not promise a version the page cannot open (a part's text, or no history row)", async () => {
    store.detail = {
      ...store.detail,
      previousVersionNotes: [{ ...kept(0, "Kept note one"), citedDocumentId: uuid(148) }]
    } as SourceDetail;
    await mount();
    await tab("notes");
    expect($("[data-previous-notes] [data-cited-version]")).not.toBeNull();
    expect($("[data-previous-version]")).toBeNull();
  });

  it("is open when the source has no current notes, and absent when there are none to list", async () => {
    store.detail = {
      ...store.detail,
      atomicNotes: [],
      previousVersionNotes: [kept(0, "Kept note one")]
    } as SourceDetail;
    await mount();
    await tab("notes");
    expect($("[data-previous-notes]")?.hasAttribute("open")).toBe(true);
    await dom.dispose();
    dom = createTestDom();
    store.detail = { ...paper(), previousVersionNotes: [] } as SourceDetail;
    await mount();
    await tab("notes");
    expect($("[data-previous-notes]")).toBeNull();
  });
});

describe("a text saved without an update", () => {
  it("says it has no passages yet, never a bare 0", async () => {
    store.detail = {
      ...store.detail,
      metadata: { ...store.detail.metadata, summaryStale: true },
      documents: store.detail.documents.map((document) => ({ ...document, chunks: [] }))
    };
    await mount();
    await tab("content");
    expect($("[data-passages-pending]")?.textContent).toBe(t("sourcePage.reader.passagesPending"));
  });
});

/** The paper as an older version of the app stored it: valid values beside ones the schema refuses. */
function legacyPaper(): SourceDetail {
  const detail = paper();
  return {
    ...detail,
    metadata: {
      ...detail.metadata,
      descriptor: {
        ...descriptorOf(detail),
        legacyField: "kept by an older import",
        tags: ["Rio, RJ", "Mobility"],
        creators: [
          { name: "R. Andrade", role: "author", sortName: "Andrade, R." },
          { name: "L. Quispe", role: "autora" }
        ],
        cover: { sourceUrl: "https://example.org/cover.jpg" },
        provenance: { venue: { source: "enriched", provider: "crossref" } }
      }
    }
  };
}

describe("a stored descriptor the schema refuses (B1)", () => {
  /** What every save must send back as it was: the valid values the person did not touch. */
  const untouched = {
    tags: ["Rio, RJ", "Mobility"],
    cover: { sourceUrl: "https://example.org/cover.jpg" },
    tableOfContents: [{ number: "1", title: "Introduction" }],
    venue: "Journal of Urban Studies",
    year: 2023,
    language: "en"
  };
  const creators = [
    { name: "R. Andrade", role: "author", sortName: "Andrade, R." },
    // A role outside the list keeps its name, with the role it names.
    { name: "L. Quispe", role: "author" }
  ];

  it("keeps every valid untouched value through a rename, a text save and a one-field form save", async () => {
    store.detail = legacyPaper();
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "Complete streets");
    dom.key(titleField()!, "Enter");
    await settle();
    // The key an older import left is named before anything is sent (N1); Enter again does not save
    // (S3): only "Salvar mesmo assim" does.
    expect(store.edits).toHaveLength(0);
    expect($("[data-loss-line]")?.textContent).toContain("legacyField");
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits, "Enter keeps the list where it is").toHaveLength(0);
    expect(dom.document.activeElement, "the focus stays in the field").toBe(titleField());
    await click($("[data-save-anyway]"));
    const renamed = store.edits[0]!.descriptor as unknown as Record<string, unknown>;
    expect(renamed).toMatchObject({ ...untouched, title: "Complete streets", creators });
    expect(renamed.provenance, "the provenance is the stored one").toEqual({
      venue: { source: "enriched", provider: "crossref" }
    });
    expect(renamed).not.toHaveProperty("legacyField");

    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# New text");
    await click(save());
    const texted = store.edits[1]!.descriptor as unknown as Record<string, unknown>;
    expect(texted).toMatchObject({ ...untouched, title: "Complete streets", creators });
    expect(texted.provenance).toEqual({ venue: { source: "enriched", provider: "crossref" } });

    await openForm();
    await type(field("doi"), "10.5555/streets.2023.12");
    await click(save());
    expect(store.edits).toHaveLength(3);
    const formed = store.edits[2]!.descriptor as unknown as Record<string, unknown>;
    expect(formed).toMatchObject({
      ...untouched,
      creators,
      doi: "10.5555/streets.2023.12",
      title: "Complete streets"
    });
    expect(formed).not.toHaveProperty("legacyField");
  });

  it("says before the click that the save asks, with counts; the ask leads with them and the fields stop repeating them (T243)", async () => {
    const legacy = legacyPaper();
    store.detail = {
      ...legacy,
      metadata: {
        ...legacy.metadata,
        descriptor: { ...descriptorOf(legacy), year: "c. 1990" }
      }
    };
    await mount();
    await openForm();
    await type(field("doi"), "10.5555/streets.2023.12");
    const footer = () => $("[data-edit-footer]")?.textContent ?? "";
    expect(footer()).toContain("Saving asks first: it removes 2 old values.");
    expect(
      $("[data-flag-lines]"),
      "the field names its stored value before the ask"
    ).not.toBeNull();
    await click(save());
    expect(store.edits).toHaveLength(0);
    expect($("[data-loss-lead]")?.textContent).toBe("This save removes 2 old values.");
    expect($("[data-flag-lines]"), "said once, in the ask").toBeNull();
  });

  it("keeps the source's own language when the descriptor names none", async () => {
    const detail = paper();
    const descriptor = { ...descriptorOf(detail) };
    delete descriptor.language;
    store.detail = { ...detail, language: "pt-BR", metadata: { ...detail.metadata, descriptor } };
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "Ruas completas");
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits[0]?.descriptor.language).toBe("pt-BR");
  });
});

describe("a save that cannot be sent says why (M4)", () => {
  it("refuses a rename and a text save by the stored field's name, and sends nothing", async () => {
    store.detail = {
      ...store.detail,
      type: "DailyNote",
      parentSourceItemId: null,
      metadata: { descriptor: { type: "DailyNote", title: store.detail.title } }
    };
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "Monday");
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits).toEqual([]);
    expect($('[data-edit-title="rename"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.storedProblem", { field: en("import.metadataFields.noteDate") })
    );
    dom.key(titleField()!, "Escape");
    await settle();
    // The changed title asks first (S1).
    await click(buttonNamed(t("addFlow.importPanel.leave.discard")));
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# Monday");
    await click(save());
    expect(store.edits).toEqual([]);
    expect(footerText()).toContain(
      t("sourcePage.inPlaceEdit.storedProblem", { field: en("import.metadataFields.noteDate") })
    );
  });

  it("names the form's field whose value is refused while Save waits", async () => {
    await mount();
    await openForm();
    await type(field("year"), "around 1990");
    expect(save()?.getAttribute("aria-disabled")).toBe("true");
    expect(footerText()).toContain(
      t("sourcePage.inPlaceEdit.fieldInvalid", { field: en("import.metadataFields.year") })
    );
    await type(field("year"), "1990");
    expect(save()?.getAttribute("aria-disabled")).toBeNull();
  });

  it("forgets an author line typed back to the stored one (m2)", async () => {
    await mount();
    await openForm();
    await type(field("creators"), "R. Andrade; L. Quispe; M. Silva");
    expect(footerText()).toContain(en("import.metadataFields.creators"));
    await type(field("creators"), "R. Andrade; L. Quispe");
    expect(footerText()).toContain(t("import.edit.noChanges"));
    expect(save()?.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("one edit at a time (M1)", () => {
  it("keeps a dirty form: Edit text waits, with the reason, and the typed field stays", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Typed venue");
    await tab("content");
    const editText = buttonNamed(t("sourcePage.inPlaceEdit.editText"));
    expect(editText?.getAttribute("aria-disabled")).toBe("true");
    expect($('[data-edit-bar="text"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.otherOpen")
    );
    await click(editText);
    expect($("[data-source-edit]")?.getAttribute("data-source-edit")).toBe("form");
    await tab("details");
    expect(valueOf(field("venue"))).toBe("Typed venue");
  });

  it("keeps a rewritten text: Edit source and Rename wait, with the reason", async () => {
    await mount();
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# Rewritten");
    expect($("[data-rename]")?.getAttribute("aria-disabled")).toBe("true");
    await click($("[data-rename]"));
    await tab("details");
    const editSource = buttonNamed(t("sourcePage.edit"));
    expect(editSource?.getAttribute("aria-disabled")).toBe("true");
    expect($('[data-edit-bar="details"]')?.textContent).toContain(
      t("sourcePage.inPlaceEdit.otherOpen")
    );
    await click(editSource);
    expect($("[data-source-edit]")?.getAttribute("data-source-edit")).toBe("text");
    await tab("content");
    expect(valueOf($('[data-field="edit-text"]'))).toBe("# Rewritten");
  });
});

describe("what the person does while a read or a save is out", () => {
  it("keeps keystrokes typed while the reload reads the newer version (m4)", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Mine");
    savedElsewhere({ values: { venue: "Theirs" } });
    await click(save());
    store.hold = true;
    await click($("[data-conflict-reload]"));
    await type(field("pageStart"), "9");
    await release();
    expect(valueOf(field("venue"))).toBe("Mine");
    expect(valueOf(field("pageStart"))).toBe("9");
  });

  it("finishes a save already sent when the leave guard discards, and says it was saved (m10)", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    store.hold = true;
    await click(save());
    const leave = vi.fn();
    await dom.act(() => guard?.(leave));
    await click(buttonNamed(t("addFlow.importPanel.leave.discard")));
    expect(leave).toHaveBeenCalledTimes(1);
    await release();
    expect(descriptorOf(store.detail)).toMatchObject({ venue: "Urban Review" });
    expect($("[data-edit-announce]")?.textContent).toBe(t("sourcePage.inPlaceEdit.savedAnnounce"));
  });

  it("leaves Esc in a picker's list to the list (m8)", async () => {
    await mount();
    await openForm();
    await type(field("venue"), "Urban Review");
    const list = dom.document.createElement("div");
    list.setAttribute("role", "listbox");
    $("[data-edit-form]")!.appendChild(list);
    dom.key(list, "Escape");
    await settle();
    expect($('[role="alertdialog"]'), "the list's Esc asks nothing").toBeNull();
    expect($("[data-edit-form]")).not.toBeNull();
  });
});

describe("updating the notes after a text save (M3, D9)", () => {
  async function saveText() {
    await mount();
    await tab("content");
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    await type($('[data-field="edit-text"]'), "# New text");
    await click(save());
  }

  it("reads in order: the buttons, “When you update:” and its lines, then where “Not now” leaves it (T243 r3)", async () => {
    await saveText();
    const order = (root: string) =>
      Array.from(
        dom.document.querySelectorAll(
          `${root} [data-update-notes], ${root} [data-update-lead], ${root} [data-update-consequence], ${root} [data-later-line]`
        )
      ).map((element) =>
        element.hasAttribute("data-update-notes")
          ? "button"
          : element.hasAttribute("data-update-lead")
            ? "lead"
            : element.hasAttribute("data-update-consequence")
              ? "lines"
              : "later"
      );
    expect(order("[data-after-save]")).toEqual(["button", "lead", "lines", "later"]);
    expect($("[data-after-save] [data-update-lead]")?.textContent).toBe(
      t("sourcePage.inPlaceEdit.updateLead")
    );
    // The lead and the lines are the update button's description.
    const button = $("[data-after-save] [data-update-notes]");
    const described = (button?.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => dom.document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(described).toContain(t("sourcePage.inPlaceEdit.updateLead"));
    await click($("[data-after-save] [data-update-later]"));
    expect(order("[data-text-stale]")).toEqual(["button", "lead", "lines"]);
  });

  it("says what it does, what it keeps and the route before the click, and stays pending until the run shows", async () => {
    await saveText();
    const strip = $("[data-after-save]")?.textContent ?? "";
    expect(strip).toContain(t("sourcePage.inPlaceEdit.textSavedBody"));
    // One sentence, the consequence line in the body's ink, the rest folded under "Saiba mais" (S2).
    expect(strip).toContain(t("sourcePage.inPlaceEdit.updateGroupArchived", { count: 7 }));
    const more = $("[data-after-save] [data-learn-more]") as HTMLDetailsElement | null;
    expect(more?.hasAttribute("open"), "folded").toBe(false);
    // T243: what the update archives is said once, in the consequence line, never again folded.
    expect(more?.textContent).not.toContain(
      t("sourcePage.inPlaceEdit.updateGroupArchived", { count: 7 })
    );
    // A6: where "Agora não" leaves the offer is in sight, and is the button's description.
    const later = $("[data-after-save] [data-update-later]");
    expect(
      dom.document.getElementById(later?.getAttribute("aria-describedby") ?? "")?.textContent
    ).toBe(t("sourcePage.inPlaceEdit.notNowHint"));
    expect(more?.textContent).toContain(t("sourcePage.inPlaceEdit.smallCorrection"));
    expect(more?.querySelector("[data-show-earlier]")).not.toBeNull();
    // "Agora não" is outlined, never a bare word beside the primary (S2).
    expect($("[data-after-save] [data-update-later]")?.className).toContain("border-border-strong");
    expect(strip).toContain(t("sourcePage.strip.cost.local"));
    await click($("[data-after-save] [data-update-notes]"));
    expect(store.processes).toHaveLength(1);
    const pending = $("[data-text-stale] [data-update-notes]");
    expect(pending?.getAttribute("data-busy"), "pending until the strip shows the run").toBe(
      "true"
    );
    // T243: the stale line's consequence is in sight beside the button.
    expect($("[data-text-stale] [data-update-consequence]")?.textContent).toContain(
      t("sourcePage.inPlaceEdit.updateGroupArchived", { count: 7 })
    );
    await click(pending);
    expect(store.processes, "a second click queues nothing").toHaveLength(1);
  });

  it("waits while an edit of this source is open, with its reason in sight, and starts nothing", async () => {
    await saveText();
    await click(buttonNamed(t("sourcePage.inPlaceEdit.notNow")));
    await click(buttonNamed(t("sourcePage.inPlaceEdit.editText")));
    expect($('[data-field="edit-text"]')).not.toBeNull();
    const button = $("[data-text-stale] [data-update-notes]");
    expect(button?.getAttribute("aria-disabled")).toBe("true");
    const reason = $("[data-text-stale] [data-update-blocked]");
    expect(reason?.textContent).toBe(t("sourcePage.inPlaceEdit.otherOpen"));
    expect(button?.getAttribute("aria-describedby")).toContain(reason?.id ?? "-");
    await click(button);
    expect(store.processes, "the update waits for the open edit").toEqual([]);
    await click(buttonNamed(t("shell.actions.cancel")));
    expect($("[data-text-stale] [data-update-notes]")?.getAttribute("aria-disabled")).toBeNull();
  });

  it("without a writing route, the button is unavailable, says why and leads to Ajustes › IA (MNOTES)", async () => {
    store.writer = false;
    await saveText();
    const button = $("[data-after-save] [data-update-notes]");
    expect(button?.getAttribute("aria-disabled")).toBe("true");
    const reason = $("[data-after-save] [data-no-writer]");
    expect(reason?.textContent).toContain(t("sourcePage.inPlaceEdit.noWriter"));
    expect(button?.getAttribute("aria-describedby")).toContain(reason?.id ?? "missing");
    await click(button);
    expect(store.processes, "a click asks nothing").toEqual([]);
    await click($("[data-after-save] [data-choose-model]"));
    expect(store.opened).toEqual(["memora://settings/ai"]);
  });

  it("a run already active is said, and the button stays pending until the strip shows it (MNOTES)", async () => {
    store.busy = true;
    await saveText();
    // The strip read after main's refusal is still on its way.
    let release = () => undefined as void;
    store.progressHold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await click($("[data-after-save] [data-update-notes]"));
    expect(store.processes).toHaveLength(1);
    expect($('[data-update-status="already"]')?.textContent).toBe(
      t("sourcePage.inPlaceEdit.updateAlready")
    );
    const pending = $("[data-text-stale] [data-update-notes]");
    expect(pending?.getAttribute("data-busy")).toBe("true");
    await click(pending);
    expect(store.processes, "a click meanwhile asks nothing").toHaveLength(1);
    // The read shows no unfinished run (the run main named ended): nothing is left to wait for (N5).
    store.progressHold = null;
    release();
    await settle();
    expect($('[data-update-status="already"]')).toBeNull();
    expect($("[data-text-stale] [data-update-notes]")?.getAttribute("data-busy")).not.toBe("true");
  });
});

describe("round 5: names that read as roles, a creator's details, the losses in words (R1, R2, S3)", () => {
  const pt = createTranslator("pt-BR");
  const withCreators = (creators: unknown[]) => {
    const detail = paper();
    return {
      ...detail,
      metadata: { ...detail.metadata, descriptor: { ...descriptorOf(detail), creators } }
    } as SourceDetail;
  };
  const sentCreators = (index = 0) =>
    (store.edits[index]!.descriptor as unknown as Record<string, unknown>).creators;

  for (const [locale, translator, author] of [
    ["pt-BR", pt, "autor"],
    ["en", en, "author"]
  ] as const) {
    it(`keeps a stored "Who: The Doctor" an author and saves a typed "Platão: Diálogos" whole, in ${locale} (R1)`, async () => {
      store.detail = withCreators([
        { name: "Who: The Doctor", role: "author" },
        {
          name: "Ana Prado",
          role: "author",
          sortName: "Prado, Ana",
          externalIds: { orcid: "0000-1" }
        }
      ]);
      await mount(sourceFixtureAddress, translator);
      await tab("details");
      await click(buttonNamed(translator("sourcePage.edit")));
      expect(valueOf(field("creators"))).toBe(`${author}: Who: The Doctor; Ana Prado`);
      await type(field("creators"), `${author}: Who: The Doctor; Ana Prado; Platão: Diálogos`);
      await click(save());
      expect(store.edits).toHaveLength(1);
      expect(sentCreators()).toEqual([
        { name: "Who: The Doctor", role: "author" },
        {
          name: "Ana Prado",
          role: "author",
          sortName: "Prado, Ana",
          externalIds: { orcid: "0000-1" }
        },
        { name: "Platão: Diálogos", role: "author" }
      ]);
    });
  }

  it("keeps a creator's ORCID by place on a one-letter fix, and names it before a changed count drops it (R2)", async () => {
    store.detail = withCreators([
      { name: "Ana Prado", role: "author", externalIds: { orcid: "0000-1" } },
      { name: "Bia Lima", role: "editor" }
    ]);
    await mount();
    await openForm();
    await type(field("creators"), "Anna Prado; editor: Bia Lima");
    await click(save());
    // The ORCID stays on a changed name: named for a check first (D1), then saved.
    expect(store.edits).toEqual([]);
    expect($("[data-loss-carried]")?.textContent).toContain(
      "The ORCID 0000-1, of “Ana Prado”, goes to “Anna Prado”"
    );
    await click(save());
    expect(store.edits).toHaveLength(1);
    expect(sentCreators()).toEqual([
      { name: "Anna Prado", role: "author", externalIds: { orcid: "0000-1" } },
      { name: "Bia Lima", role: "editor" }
    ]);
    await click(buttonNamed(t("sourcePage.edit")));
    await type(field("creators"), "Ana Lima Prado; editor: Bia Lima; Caio");
    await click(save());
    expect(store.edits, "the dropped ORCID is named first").toHaveLength(1);
    expect(footerText()).toContain(
      t("sourcePage.inPlaceEdit.lossItemDetails", { value: "0000-1", name: "Anna Prado" })
    );
    await click(save());
    expect(store.edits).toHaveLength(2);
    expect(sentCreators(1)).toEqual([
      { name: "Ana Lima Prado", role: "author" },
      { name: "Bia Lima", role: "editor" },
      { name: "Caio", role: "author" }
    ]);
  });

  it("says each loss in a person's words, what is removed does not come back, and why on a rename (S3)", async () => {
    store.detail = oldBook();
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "O livro novo");
    dom.key(titleField()!, "Enter");
    await settle();
    const items = Array.from(dom.document.querySelectorAll("[data-loss-list] li")).map(
      (item) => item.textContent
    );
    expect(items).toContain(
      t("sourcePage.inPlaceEdit.lossItemRole", {
        value: "ilustrador",
        name: "Ana",
        role: t("import.creatorRoles.contributor")
      })
    );
    expect(items).toContain(
      t("sourcePage.inPlaceEdit.lossItemInvalid", {
        field: t(fieldLabelKey("isbn13")),
        value: "9780306406158"
      })
    );
    expect(dom.document.body.textContent).toContain(
      t("sourcePage.inPlaceEdit.lossItemTagOverflowOne", { value: "t199", cap: 200 })
    );
    expect($("[data-loss-gone]")?.textContent).toBe(
      `${t("sourcePage.inPlaceEdit.lossGone")} ${t("sourcePage.inPlaceEdit.lossWhyRename")}`
    );
    // "Salvar mesmo assim" carries no keycap: it takes a click.
    expect($("[data-save-anyway] kbd")).toBeNull();
    // The field's flag says the same words, one item per line.
    await click($("[data-fix-details]"));
    const lines = Array.from(
      dom.document.querySelectorAll('[data-field="edit-creators"] [data-flag-lines] > span')
    ).map((line) => line.textContent);
    expect(lines).toContain(
      t("sourcePage.inPlaceEdit.lossItemRole", {
        value: "ilustrador",
        name: "Ana",
        role: t("import.creatorRoles.contributor")
      })
    );
    expect($('[data-field="edit-creators"]')?.textContent).not.toContain(" · ");
  });

  it("⌘↵ does not accept the named losses: only a click on “Save anyway” saves (S3)", async () => {
    store.detail = oldBook();
    await mount();
    await openForm();
    await type(field("edition"), "3");
    dom.key(field("edition")!, "Enter", { metaKey: true });
    await settle();
    expect(store.edits).toEqual([]);
    expect($("[data-loss-line]")).not.toBeNull();
    dom.key(field("edition")!, "Enter", { metaKey: true });
    await settle();
    expect(store.edits, "a second ⌘↵ keeps the list").toEqual([]);
    const anyway = $('[data-edit-save="anyway"]');
    expect(anyway?.querySelector("kbd")).toBeNull();
    expect(anyway?.getAttribute("aria-keyshortcuts")).toBeNull();
    await click(anyway);
    expect(store.edits).toHaveLength(1);
  });
});

describe("the accept is its own act (A3)", () => {
  /** A click with no time to read: what a double click's second press is. */
  const rawClick = (element: Element | null) =>
    dom.act(() => void element!.dispatchEvent(new dom.window.Event("click", { bubbles: true })));

  it("a double click on “Save changes” with losses saves nothing; the list takes the focus", async () => {
    store.detail = oldBook();
    await mount();
    await openForm();
    await type(field("edition"), "3");
    const first = save();
    await rawClick(first);
    await settle();
    const anyway = $('[data-edit-save="anyway"]');
    expect(anyway, "a different element").not.toBe(first);
    await rawClick(anyway);
    await settle();
    expect(store.edits, "the second press lands on nothing").toEqual([]);
    // The list holds the focus, so a second Enter on the save button presses nothing.
    expect(dom.document.activeElement).toBe($("[data-loss-line]"));
    dom.key(dom.document.activeElement!, "Enter");
    await settle();
    expect(store.edits, "Enter twice saves nothing").toEqual([]);
    vi.setSystemTime(new Date(Date.now() + 700));
    await rawClick($('[data-edit-save="anyway"]'));
    await settle();
    expect(store.edits, "a click 700 ms later saves").toHaveLength(1);
  });

  it("the rename's “Save anyway” waits 600 ms too", async () => {
    store.detail = oldBook();
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "O livro novo");
    dom.key(titleField()!, "Enter");
    await settle();
    await rawClick($("[data-save-anyway]"));
    await settle();
    expect(store.edits).toEqual([]);
    vi.setSystemTime(new Date(Date.now() + 700));
    await rawClick($("[data-save-anyway]"));
    await settle();
    expect(store.edits).toHaveLength(1);
  });
});

describe("a rename refused as a conflict asks again over the newer version (T243 r3, M1)", () => {
  const rawClick = (element: Element | null) =>
    dom.act(() => void element!.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
  /** "Salvar mesmo assim" read, then clicked (past the 600 ms guard). */
  const accept = async () => {
    vi.setSystemTime(new Date(Date.now() + 700));
    await rawClick($("[data-save-anyway]"));
    await settle();
  };
  const renamed = async () => {
    await mount();
    await click($("[data-rename]"));
    await type(titleField(), "O livro novo");
    dom.key(titleField()!, "Enter");
    await settle();
    expect($("[data-rename-ask]"), "the first ask").not.toBeNull();
  };
  const newerStamp = () => new Date(store.detail.updatedAt).toISOString();

  it("Enter and “Salvar” after the conflict show the newer record's losses; nothing is sent unasked", async () => {
    store.detail = oldBook();
    await renamed();
    savedElsewhere({ title: "Theirs" });
    await accept();
    expect(store.edits, "one save, refused as a conflict").toHaveLength(1);
    expect($('[data-edit-title="rename"]')?.textContent).toContain(t("sourcePage.rename.conflict"));
    expect($("[data-rename-ask]"), "the accepted ask went with the old version").toBeNull();
    dom.key(titleField()!, "Enter");
    await settle();
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits, "Enter sends nothing more").toHaveLength(1);
    expect($("[data-rename-ask]"), "Enter names the newer record's losses").not.toBeNull();
    expect($("[data-rename-ask] [data-loss-line]")).not.toBeNull();
    expect(valueOf(titleField())).toBe("O livro novo");
    const newer = newerStamp();
    await accept();
    expect(store.edits).toHaveLength(2);
    expect(store.edits[1]?.expectedUpdatedAt, "saved over the newer version").toBe(newer);
    expect($('[data-edit-title="read"]'), "the rename landed").not.toBeNull();
  });

  it("“Salvar” after the conflict asks too, and a second conflict repeats the cycle", async () => {
    store.detail = oldBook();
    await renamed();
    savedElsewhere({ title: "Theirs" });
    await accept();
    await click($("[data-rename-save]"));
    expect(store.edits).toHaveLength(1);
    expect($("[data-rename-ask]"), "the button asks as Enter does").not.toBeNull();
    // A second window saves again before the accept: refused, and the ask is void once more.
    savedElsewhere({ title: "Theirs again" });
    await accept();
    expect(store.edits, "the second conflict").toHaveLength(2);
    expect($("[data-rename-ask]")).toBeNull();
    expect(valueOf(titleField())).toBe("O livro novo");
    dom.key(titleField()!, "Enter");
    await settle();
    expect(store.edits).toHaveLength(2);
    expect($("[data-rename-ask]")).not.toBeNull();
    const newer = newerStamp();
    await accept();
    expect(store.edits).toHaveLength(3);
    expect(store.edits[2]?.expectedUpdatedAt).toBe(newer);
    expect($('[data-edit-title="read"]')).not.toBeNull();
  });

  it("a newer record with nothing to drop saves on the next Enter, with its own stamp", async () => {
    store.detail = oldBook();
    await renamed();
    // Another window stored the book cleanly meanwhile.
    store.detail = {
      ...store.detail,
      updatedAt: stamp(),
      metadata: { descriptor: { type: "Book", title: "O livro", language: "pt-BR" } }
    };
    const newer = newerStamp();
    await accept();
    expect(store.edits).toHaveLength(1);
    dom.key(titleField()!, "Enter");
    await settle();
    expect($("[data-rename-ask]")).toBeNull();
    expect(store.edits).toHaveLength(2);
    expect(store.edits[1]?.expectedUpdatedAt).toBe(newer);
    expect($('[data-edit-title="read"]')).not.toBeNull();
  });
});

describe("“Ajustar transcrição” on a video (F7, the owner's request of 11-29)", () => {
  const before =
    "# A talk\n\nWhat it is about.\n\n## Transcript\n\nontem eu fui\nao parque com a maria\n";
  function video(markdown = before) {
    const detail = paper();
    store.detail = {
      ...detail,
      type: "Video",
      metadata: { descriptor: { type: "Video", title: detail.title, language: "pt-BR" } },
      documents: detail.documents.map((document, index) =>
        index === 0 ? { ...document, canonicalMarkdown: markdown, language: "pt-BR" } : document
      )
    };
  }
  const tidyButton = () => $("[data-transcript-tidy]");
  const status = () => $("[data-transcript-tidy-status]");

  it("tidies the transcript with the writing model and saves it in place as a text edit", async () => {
    video();
    store.tidyAnswer = { text: "Ontem eu fui ao parque com a Maria.", passages: 1, kept: 0 };
    await mount();
    await tab("content");
    store.hold = true;
    await click(tidyButton());
    expect(store.tidies).toEqual([
      { sourceItemId: uuid(1), text: "ontem eu fui\nao parque com a maria", language: "pt-BR" }
    ]);
    expect(status()?.textContent).toBe(t("sourcePage.transcript.tidying"));
    expect(tidyButton()?.getAttribute("aria-disabled")).toBe("true");
    await release();
    expect(store.edits).toHaveLength(1);
    expect(store.edits[0]?.content).toEqual({
      documentId: uuid(2),
      markdown:
        "# A talk\n\nWhat it is about.\n\n## Transcript\n\nOntem eu fui ao parque com a Maria.\n"
    });
    expect(status()?.textContent).toBe(t("sourcePage.transcript.tidied"));
    // The text changed: the page offers to update the notes, as after any text save.
    expect($("[data-after-save]")).not.toBeNull();
  });

  it("says how many passages stayed as they were, and a tidy that changed nothing saves nothing", async () => {
    video();
    store.tidyAnswer = { text: "Ontem eu fui ao parque com a Maria.", passages: 3, kept: 2 };
    await mount();
    await tab("content");
    await click(tidyButton());
    expect(status()?.textContent).toBe(t("sourcePage.transcript.partialOther", { count: 2 }));
    store.tidyAnswer = { text: "Ontem eu fui ao parque com a Maria.", passages: 1, kept: 0 };
    await click(tidyButton());
    expect(store.edits).toHaveLength(1);
    expect(status()?.textContent).toBe(t("sourcePage.transcript.unchanged"));
  });

  it("never writes over a text saved elsewhere meanwhile: the save is the editor's, which refuses it", async () => {
    video();
    store.tidyAnswer = { text: "Ontem eu fui ao parque com a Maria.", passages: 1, kept: 0 };
    await mount();
    await tab("content");
    store.hold = true;
    await click(tidyButton());
    savedElsewhere({ text: before.replace("maria", "joana") });
    await release();
    expect(store.detail.documents[0]?.canonicalMarkdown).toContain("joana");
    // The editor stays open on the tidied text, with the conflict's way out.
    expect($('[data-edit-conflict="text"]')).not.toBeNull();
  });

  it("says why a tidy failed, and saves nothing", async () => {
    video();
    store.tidyAnswer = "Error invoking remote method: Error: errors.ai.noCompatibleModel";
    await mount();
    await tab("content");
    await click(tidyButton());
    expect(store.edits).toEqual([]);
    expect(status()?.textContent).toBe(t("errors.ai.noCompatibleModel"));
    expect(status()?.getAttribute("data-transcript-tidy-status")).toBe("problem");
  });

  it("is offered only on a video whose text has a transcript", async () => {
    await mount();
    await tab("content");
    expect(tidyButton()).toBeNull();
    await dom.dispose();
    dom = createTestDom();
    video("# A talk\n\nNo transcript here.");
    await mount();
    await tab("content");
    expect(tidyButton()).toBeNull();
  });
});

describe("“Reconverter do original” (F7, the owner's request of 12-10)", () => {
  const converted =
    "# The paper\n\nFigure 1: A flowchart.\n\n![](memora-asset:5d0f3c2e-8f3a-4b7e-9a51-2a1f0c9b7e10)\n";
  function withOriginal() {
    store.detail = {
      ...store.detail,
      assets: [
        ...store.detail.assets,
        {
          id: uuid(81),
          originalFileName: "paper.pdf",
          mimeType: "application/pdf",
          role: "original"
        }
      ]
    };
  }
  const button = () => $("[data-source-reconvert]");
  const status = () => $("[data-source-reconvert-status]");

  it("converts the stored original again and saves it in place as a text edit", async () => {
    withOriginal();
    store.reconvertAnswer = { markdown: converted };
    await mount();
    await tab("content");
    store.hold = true;
    await click(button());
    expect(store.reconverts).toEqual([{ sourceItemId: uuid(1) }]);
    expect(status()?.textContent).toBe(t("sourcePage.reconvert.converting"));
    expect(button()?.getAttribute("aria-disabled")).toBe("true");
    await release();
    expect(store.edits).toHaveLength(1);
    expect(store.edits[0]?.content).toEqual({ documentId: uuid(2), markdown: converted });
    expect(status()?.textContent).toBe(t("sourcePage.reconvert.done"));
    // The text changed: the page offers to update the notes, as after any text save.
    expect($("[data-after-save]")).not.toBeNull();
  });

  it("saves nothing when the original gives the same text, its crops named afresh", async () => {
    withOriginal();
    store.detail = {
      ...store.detail,
      documents: store.detail.documents.map((document, index) =>
        index === 0 ? { ...document, canonicalMarkdown: converted } : document
      )
    };
    store.reconvertAnswer = {
      markdown: converted.replace(
        "5d0f3c2e-8f3a-4b7e-9a51-2a1f0c9b7e10",
        "0b6c2f1d-3e4a-4c8b-8d7e-6f5a4b3c2d1e"
      )
    };
    await mount();
    await tab("content");
    await click(button());
    expect(store.edits).toEqual([]);
    expect(status()?.textContent).toBe(t("sourcePage.reconvert.unchanged"));
  });

  it("says why a reconversion failed, and saves nothing", async () => {
    withOriginal();
    store.reconvertAnswer = "Error invoking remote method: Error: sourcePage.reconvert.noOriginal";
    await mount();
    await tab("content");
    await click(button());
    expect(store.edits).toEqual([]);
    expect(status()?.textContent).toBe(t("sourcePage.reconvert.noOriginal"));
    expect(status()?.getAttribute("data-source-reconvert-status")).toBe("problem");
  });

  it("is offered only on a source that keeps its original file", async () => {
    store.detail = {
      ...store.detail,
      assets: store.detail.assets.filter((asset) => asset.role !== "original")
    };
    await mount();
    await tab("content");
    expect(button()).toBeNull();
  });
});
