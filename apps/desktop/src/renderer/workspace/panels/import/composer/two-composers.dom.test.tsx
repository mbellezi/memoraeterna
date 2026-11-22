// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../../lib/fake-app-events";
import { writerFixtures } from "../../../add/add-screen-fixtures";
import { ImportHost } from "../ImportHost";
import { typingField } from "./__fixtures__/textarea-dom";
import { fieldIn } from "./composer-ids";
import { composerSession } from "./composer-session";
import { writeDraft } from "./draft-store";
import { languageOffered } from "./part-context";
import { workbenchStatus } from "./workbench-status";

/**
 * Two composers on one page (D47 makes it the normal case): a part composer beside the note
 * composer, or two books' part composers side by side. Each one's focus, labels and ⌘↵ stay its
 * own: nothing is found through the page's first `#compose-text`.
 */

const en = createTranslator("en");
let dom: TestDom;
let calls: Array<{ path: string; args: unknown }>;
const storage = new Map<string, string>();

const bookA = "00000000-0000-4000-8000-0000000000a1";
const bookB = "00000000-0000-4000-8000-0000000000b1";

beforeEach(() => {
  (globalThis as unknown as Record<string, unknown>).HTMLFormElement ??= class {};
  dom = createTestDom();
  enableFocus();
  // React's old input polyfill watches a focused field through `attachEvent` (see `typingField`).
  for (const proto of [dom.window.HTMLElement.prototype, dom.window.Element.prototype])
    Object.assign(proto, { attachEvent: () => undefined, detachEvent: () => undefined });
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
  workbenchStatus.reset();
  languageOffered.clear();
});
afterEach(async () => {
  await dom.dispose();
  Reflect.deleteProperty(globalThis.window, "app");
});

const detail = (id: string, title: string, tableOfContents?: unknown) => ({
  id,
  type: "Book",
  title,
  language: "pt-BR",
  updatedAt: "2026-11-21T10:00:00.000Z",
  parentSourceItemId: null,
  metadata: {
    descriptor: {
      type: "Book",
      title,
      language: "pt-BR",
      creators: [],
      tags: [],
      provenance: {},
      ...(tableOfContents ? { tableOfContents } : {})
    }
  }
});

function installApp() {
  const events = createFakeAppEvents();
  const answers: Record<string, unknown> = {
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
    "budget.estimateImport": { billing: "subscription" },
    "ingestion.findDuplicate": null,
    "ingestion.createManual": {
      sourceItemId: "00000000-0000-4000-8000-0000000002aa",
      documentId: null,
      ingestionRunId: null,
      jobId: null,
      batchId: null,
      structureId: null,
      requiresStructureReview: false,
      duplicate: false
    },
    "knowledge.getSourceDetail": (id: string) =>
      id === bookA
        ? detail(bookA, "Livro A")
        : id === bookB
          ? detail(bookB, "Livro B", [
              { number: "1", title: "Buracos negros" },
              { number: "2", title: "O princípio da incerteza" }
            ])
          : null,
    // Book B already has its chapter 1; book A has none.
    "library.parts": ({ parentId }: { parentId: string }) => ({
      parts:
        parentId === bookB
          ? [
              {
                id: "00000000-0000-4000-8000-0000000001b1",
                title: "Buracos negros",
                type: "BookChapter",
                structurePosition: null,
                number: "1",
                firstPage: null,
                noteCount: 0,
                processingStatus: "succeeded",
                createdAt: "2026-11-20T10:00:00.000Z",
                updatedAt: "2026-11-20T10:00:00.000Z"
              }
            ]
          : []
    })
  };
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
                  if (!(path in answers)) return Promise.reject(new Error(`no fixture: ${path}`));
                  const answer = answers[path];
                  return Promise.resolve(
                    typeof answer === "function" ? (answer as (a: never) => unknown)(args) : answer
                  );
                }
              }
            )
    }
  );
}

const settle = async (rounds = 5) => {
  for (let round = 0; round < rounds; round += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const wait = (ms: number) =>
  dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const panel = (id: string) => dom.document.querySelector<HTMLElement>(`[data-panel-id="${id}"]`)!;
const field = (id: string, name: string) => fieldIn(panel(id), name)!;
const panelOf = (element: Element | null) =>
  element?.closest("[data-panel-id]")?.getAttribute("data-panel-id") ?? null;
const propsOf = (element: Element) => {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
  return (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    key ?? ""
  ]!;
};
const valueOf = (element: Element) => (propsOf(element) as unknown as { value?: string }).value;
const type = (input: Element, value: string) =>
  dom.act(() => propsOf(input).onChange?.({ target: { value }, currentTarget: { value } }));
const keyIn = (id: string, init: Record<string, unknown>) => {
  const text = field(id, "compose-text") as HTMLTextAreaElement;
  typingField(dom, text, 0);
  return dom.key(text, "Enter", init);
};
const created = () =>
  calls
    .filter((call) => call.path === "ingestion.createManual")
    .map((call) => (call.args as { descriptor: Record<string, unknown> }).descriptor);

function host(address: string) {
  return (
    <ImportHost t={en} address={address} active onState={vi.fn()} onOpen={vi.fn()} portal={false} />
  );
}

/** Mounts the first panel, then the second beside it, as the app opens one after the other. */
async function sideBySide(first: string, second: string) {
  const page = (both: boolean) => (
    <>
      <div data-panel-id="p1">{host(first)}</div>
      {both ? <div data-panel-id="p2">{host(second)}</div> : null}
    </>
  );
  await dom.render(page(false));
  await settle();
  await wait(20);
  await dom.render(page(true));
  await settle();
  await wait(20);
}

/** Every label, `aria-labelledby` and `aria-describedby` of a panel points inside that panel. */
function expectOwnLabels(id: string) {
  const root = panel(id);
  const ids = [...dom.document.querySelectorAll("[id]")].map((element) => element.id);
  expect(new Set(ids).size, "no id twice on the page").toBe(ids.length);
  const pointers = [
    ...[...root.querySelectorAll("label[for]")].map((label) => label.getAttribute("for")!),
    ...[...root.querySelectorAll("[aria-labelledby], [aria-describedby]")].flatMap((element) =>
      `${element.getAttribute("aria-labelledby") ?? ""} ${element.getAttribute("aria-describedby") ?? ""}`
        .split(/\s+/u)
        .filter(Boolean)
    )
  ];
  expect(pointers.length).toBeGreaterThan(0);
  for (const target of pointers)
    expect(panelOf(dom.document.getElementById(target)), `${id} → ${target}`).toBe(id);
}

describe("two composers on one page (D47)", () => {
  it("a part composer opened beside the note composer takes its own focus and labels, and ⌘↵ saves it under its book", async () => {
    installApp();
    await sideBySide("memora://import?kind=PersonalNote", `memora://import?parent=${bookA}`);
    expect(panelOf(dom.document.activeElement), "the new composer's text").toBe("p2");
    expect(dom.document.activeElement?.getAttribute("data-field")).toBe("compose-text");
    expectOwnLabels("p1");
    expectOwnLabels("p2");

    await type(field("p2", "compose-text"), "# O começo\n\nO texto do capítulo.");
    await type(field("p1", "compose-text"), "Uma nota à parte.");
    keyIn("p2", { metaKey: true });
    await settle(6);
    expect(created()).toHaveLength(1);
    expect(created()[0]).toMatchObject({ type: "BookChapter", parentSourceItemId: bookA });
    // The note beside it kept its text.
    expect(valueOf(field("p1", "compose-text"))).toBe("Uma nota à parte.");
  });

  it("two books side by side: ⌘⇧↵ in the second advances the second and keeps the focus there", async () => {
    installApp();
    await sideBySide(`memora://import?parent=${bookA}`, `memora://import?parent=${bookB}`);
    expect(panelOf(dom.document.activeElement)).toBe("p2");
    expectOwnLabels("p1");
    expectOwnLabels("p2");
    expect(valueOf(field("p1", "part-number"))).toBe("1");
    expect(valueOf(field("p2", "part-number"))).toBe("2");

    await type(field("p2", "compose-text"), "# Primeiro de B\n\nTexto.");
    keyIn("p2", { metaKey: true, shiftKey: true });
    await settle(6);
    await wait(30);
    expect(created()).toHaveLength(1);
    expect(created()[0]).toMatchObject({ parentSourceItemId: bookB, chapterNumber: "2" });
    expect(valueOf(field("p2", "part-number"))).toBe("3");
    expect(valueOf(field("p1", "part-number")), "book A untouched").toBe("1");
    expect(panelOf(dom.document.activeElement), "the focus stayed in B").toBe("p2");

    // ⌘↵ in the first saves under the first book, not under the one focused last.
    await type(field("p1", "compose-text"), "# Primeiro de A\n\nTexto.");
    keyIn("p1", { metaKey: true });
    await settle(6);
    expect(created()).toHaveLength(2);
    expect(created()[1]).toMatchObject({ parentSourceItemId: bookA });
  });

  it("the sibling band's “Use the planned title” puts the focus in its own composer's title", async () => {
    installApp();
    await sideBySide(`memora://import?parent=${bookA}`, `memora://import?parent=${bookB}`);
    await type(field("p2", "compose-text"), "# Buracos negros\n\nO texto.");
    const band = panel("p2").querySelector("[data-part-sibling]")!;
    expect(band, "the band in B").toBeTruthy();
    expect(panel("p1").querySelector("[data-part-sibling]"), "none in A").toBeNull();
    const use = [...band.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Use the planned title")
    )!;
    use.focus();
    await dom.act(() => void use.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
    await settle();
    await wait(30);
    expect(valueOf(field("p2", "compose-title"))).toBe("O princípio da incerteza");
    expect(panelOf(dom.document.activeElement)).toBe("p2");
    expect(dom.document.activeElement?.getAttribute("data-field")).toBe("compose-title");
  });

  it("a confirmed Discard in the second composer gives the focus to the second's new text", async () => {
    installApp();
    writeDraft(
      {
        kind: "BookChapter",
        title: "",
        titleEdited: false,
        text: "Rascunho de B",
        fields: { chapterNumber: "2" },
        savedAt: new Date().toISOString()
      },
      bookB
    );
    await sideBySide("memora://import?kind=PersonalNote", `memora://import?parent=${bookB}`);
    expect(valueOf(field("p2", "compose-text"))).toBe("Rascunho de B");
    const discard = [...panel("p2").querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Discard")
    )!;
    discard.focus();
    await dom.act(
      () => void discard.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    await settle();
    const confirm = [
      ...dom.document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')
    ].find((candidate) => candidate.textContent?.includes("Discard"))!;
    confirm.focus();
    await dom.act(
      () => void confirm.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    await settle(3);
    await wait(60);
    expect(valueOf(field("p2", "compose-text"))).toBe("");
    expect(panelOf(dom.document.activeElement)).toBe("p2");
    expect(dom.document.activeElement?.getAttribute("data-field")).toBe("compose-text");
  });

  it("the note composer's ⌘⇧↵ beside a part composer gives the focus back to the note's text", async () => {
    installApp();
    await sideBySide(`memora://import?parent=${bookA}`, "memora://import?kind=PersonalNote");
    await type(field("p2", "compose-text"), "Nota um");
    keyIn("p2", { metaKey: true, shiftKey: true });
    await settle(6);
    await wait(30);
    expect(created()[0]).toMatchObject({ type: "PersonalNote" });
    expect(valueOf(field("p2", "compose-text"))).toBe("");
    expect(panelOf(dom.document.activeElement)).toBe("p2");
    expect(dom.document.activeElement?.getAttribute("data-field")).toBe("compose-text");
  });
});
