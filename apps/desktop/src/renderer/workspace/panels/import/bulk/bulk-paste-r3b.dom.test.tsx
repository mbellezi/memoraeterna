// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../../lib/fake-app-events";
import { writerFixtures } from "../../../add/add-screen-fixtures";
import type { WorkbenchRow } from "../../source/parts/parts-model";
import type { WorkbenchContainer } from "../../source/parts/workbench-controller";
import { BulkPaste, BulkSeedContext, type BulkSeed } from "./BulkPaste";

/**
 * T243 round 3b: the verifier's RELEASED-STALE and LEVEL-STALE-ANCHOR kept as tests of the panel,
 * then the same-title tag (m2), the number left free (point 6) and the copy of point 7.
 */

const en = createTranslator("en");
let dom: TestDom;
let calls: Array<{ path: string; args: unknown }>;
let serial = 0;
let made = 0;

beforeEach(() => {
  dom = createTestDom();
  enableFocus();
  Object.defineProperty(globalThis, "HTMLFormElement", {
    value: (dom.window as unknown as { HTMLFormElement?: unknown }).HTMLFormElement ?? class {},
    configurable: true,
    writable: true
  });
  for (const tag of ["textarea", "input"]) {
    const proto = Object.getPrototypeOf(dom.document.createElement(tag)) as Record<string, unknown>;
    proto.attachEvent ??= () => undefined;
    proto.detachEvent ??= () => undefined;
  }
  const view = dom.window as unknown as Record<string, unknown>;
  view.getSelection ??= () => ({
    rangeCount: 0,
    removeAllRanges: () => undefined,
    addRange: () => undefined
  });
  calls = [];
  made = 0;
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, String(value)),
      removeItem: (key: string) => void storage.delete(key)
    }
  });
});
afterEach(async () => {
  await dom.dispose();
  Reflect.deleteProperty(globalThis.window, "app");
});

const idOf = (n: number) => `00000000-0000-4000-8000-0000000089${String(n).padStart(2, "0")}`;

/** `fail(call)` refuses the n-th `createManual`; `library(content)` says a text is in the Library. */
function installApp(fail: (call: number) => boolean, library: (content: string) => boolean) {
  const events = createFakeAppEvents();
  let call = 0;
  const answers: Record<string, unknown> = {
    ...writerFixtures(true),
    "ingestion.findDuplicate": (args: { content: string }) =>
      library(args.content) ? { id: idOf(99), title: "Notas antigas" } : null,
    "knowledge.getSourceDetail": () => null,
    "ingestion.createManual": () => {
      call += 1;
      if (fail(call)) throw new Error("errors.common.unknown");
      made += 1;
      return {
        sourceItemId: idOf(made),
        documentId: null,
        ingestionRunId: null,
        jobId: null,
        batchId: null,
        structureId: null,
        requiresStructureReview: false,
        duplicate: false
      };
    },
    "ingestion.process": { queued: [] }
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

const settle = async (rounds = 8) => {
  for (let round = 0; round < rounds; round += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const click = async (element: Element) => {
  await dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
  await settle();
};
const q = (selector: string) => dom.document.querySelector(selector)!;
const radios = (index: number) =>
  q(`[data-bulk-row="${index}"]`).querySelectorAll('[role="radio"]');
const create = async () => {
  dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
  await settle();
};
const sent = () =>
  calls
    .filter((call) => call.path === "ingestion.createManual")
    .map((call) => (call.args as { content: string }).content);

function book(): WorkbenchContainer {
  serial += 1;
  return {
    id: `00000000-0000-4000-8000-0000000053${String(serial).padStart(2, "0")}`,
    title: "Livro",
    type: "Book",
    language: "pt-BR",
    updatedAt: "2026-11-22T20:00:00.000Z",
    descriptor: {
      type: "Book",
      title: "Livro",
      language: "pt-BR",
      creators: [],
      tags: [],
      provenance: {}
    },
    plan: null,
    hasText: false
  };
}

async function show(container: WorkbenchContainer, seed: BulkSeed, rows: WorkbenchRow[] = []) {
  const element = (
    <BulkPaste
      t={en}
      unit="chapters"
      container={container}
      rows={rows}
      head={null}
      onSaved={() => undefined}
      onClose={vi.fn()}
    />
  );
  await dom.render(<BulkSeedContext.Provider value={seed}>{element}</BulkSeedContext.Provider>);
  await settle();
}

const LEAD = "Uma nota antes de tudo que o autor escreveu.";
const levelButton = (mark: string) =>
  Array.from(dom.document.querySelectorAll("[data-bulk-level]")).find(
    (button) => (button.textContent ?? "").trim() === mark
  )!;
const tagOf = (index: number) =>
  dom.document.querySelector(`[data-bulk-row="${index}"] [data-bulk-same-title]`)?.textContent ??
  null;
const headline = () => q("[data-bulk-kicker] > span").textContent;

describe("RELEASED-STALE: a released line is said only while it is true (M1)", () => {
  it("row 1 “Não criar” on row 0; row 0 “Não criar” on the Library; row 0 “Criar mesmo assim”: the line goes, two copies", async () => {
    installApp(
      () => false,
      (content) => content.includes("X igual.")
    );
    const text = "# Notas\n\nX igual.\n\n# Notas\n\nX igual.\n\n# Fim\n\nY.";
    await show(book(), { text });
    expect(q('[data-bulk-row="0"]').getAttribute("data-bulk-duplicate")).toBe("library");
    expect(q('[data-bulk-row="1"]').getAttribute("data-bulk-duplicate")).toBe("repeat");
    await click(radios(1)[1]!); // row 1: don't create (repeat of row 0)
    await click(radios(0)[1]!); // row 0: don't create (in the Library)
    expect(
      dom.document.querySelector('[data-bulk-row="1"] [data-bulk-released]')?.textContent
    ).toBe("“Notas” (the 1st) was left out: this text will now be created here.");
    await click(radios(0)[0]!); // row 0: create here anyway
    expect(dom.document.querySelector('[data-bulk-row="1"] [data-bulk-released]')).toBeNull();
    // Row 1 is asked again, at the default (its "Não criar" is not restored); its text was found in
    // the Library once it stopped being a repeat, so that is what it now says.
    expect(q('[data-bulk-row="1"]').hasAttribute("data-bulk-duplicate")).toBe(true);
    expect(radios(1)[0]!.getAttribute("aria-checked")).toBe("true");
    await create();
    expect(sent().filter((content) => content.includes("X igual."))).toHaveLength(2);
  });
});

describe("LEVEL-STALE-ANCHOR: a heading-level switch is a new split (m1)", () => {
  it("answered at ##, switched to #: no answer stays; after a failed attempt and a leave-out the text is sent", async () => {
    installApp(
      (call) => call === 1,
      () => false
    );
    const text = "# P\n# P\n## B\n# P\n## C\nx\n# P\n## C\nx";
    await show(book(), { text });
    await click(levelButton("##"));
    expect(q('[data-bulk-row="2"]').getAttribute("data-bulk-duplicate")).toBe("repeat");
    await click(radios(2)[1]!); // row 2 (## C, the 2nd copy): don't create
    await click(levelButton("#"));
    // The answer went with the old split: nothing says row 2 repeats a row it does not.
    expect(q('[data-bulk-row="2"]').textContent).not.toContain("won’t be created");
    expect(q('[data-bulk-row="2"]').hasAttribute("data-bulk-duplicate")).toBe(false);
    await create(); // row 0 fails
    expect(sent()).toHaveLength(1);
    await click(q('[data-bulk-leave-out="3"]'));
    await create(); // retry
    expect(sent().filter((content) => content.includes("## C")).length).toBeGreaterThan(0);
  });
});

describe("the same-title tag counts what will be created, as “(the Nth)” names it (m2)", () => {
  it("a repeat is counted; a row not created lowers the count, never the place", async () => {
    installApp(
      () => false,
      () => false
    );
    await show(book(), { text: "# Notas\n\nA.\n\n# Notas\n\nB.\n\n# Notas\n\nA." });
    expect([tagOf(0), tagOf(1), tagOf(2)]).toEqual([
      "row 1 of 3 with this title; each will be created",
      "row 2 of 3 with this title; each will be created",
      "row 3 of 3 with this title; each will be created"
    ]);
    // The repeat answered "Não criar": two will be created; each row keeps its place.
    await click(radios(2)[1]!);
    expect([tagOf(0), tagOf(1), tagOf(2)]).toEqual([
      "row 1 of 3 with this title; 2 will be created",
      "row 2 of 3 with this title; 2 will be created",
      null
    ]);
    // The place agrees with the sentences' "(the Nth)".
    expect(q('[data-bulk-row="2"]').textContent).toContain("This text repeats “Notas” (the 1st)");
  });
});

describe("a number left free is said, never moved (point 6)", () => {
  it("“Não criar” in the middle: the header names the free number, the row too; what is sent keeps every number", async () => {
    installApp(
      () => false,
      (content) => content.includes("Texto b.")
    );
    await show(book(), { text: "# Alfa\n\nTexto a.\n\n# Beta\n\nTexto b.\n\n# Gama\n\nTexto g." });
    expect(headline()).toBe("3 chapters will be created: 1, 2, and 3.");
    await click(radios(1)[1]!);
    expect(headline()).toBe("2 chapters will be created: 1 and 3; 2 stays free.");
    expect(q('[data-bulk-row="1"] [data-bulk-freed]').textContent).toBe("2 stays free");
    await create();
    const numbers = calls
      .filter((call) => call.path === "ingestion.createManual")
      .map(
        (call) => (call.args as { descriptor: { chapterNumber?: string } }).descriptor.chapterNumber
      );
    expect(numbers).toEqual(["1", "3"]);
  });

  it("a row left out after an attempt says its number is free and the others keep theirs; the last one says nothing of it", async () => {
    installApp(
      (call) => call === 2,
      () => false
    );
    await show(book(), { text: "# Alfa\n\nTexto a.\n\n# Beta\n\nTexto b.\n\n# Gama\n\nTexto g." });
    await create(); // Alfa saved, Beta refused
    await click(q('[data-bulk-leave-out="1"]'));
    expect(q('[data-bulk-row="1"] [data-bulk-left-out-line]').textContent).toBe(
      "This row won’t be created: 2 stays free, and the other numbers don’t change."
    );
    await click(q('[data-bulk-put-back="1"]'));
    await click(q('[data-bulk-leave-out="2"]'));
    expect(q('[data-bulk-row="2"] [data-bulk-left-out-line]').textContent).toBe(
      "This row won’t be created and holds no number."
    );
  });
});

describe("the copy of point 7", () => {
  it("beside “Discard this paste” the loss is the discard's effect", async () => {
    installApp(
      (call) => call === 2,
      () => false
    );
    await show(book(), { text: "# Alfa\n\nTexto a.\n\n# Beta\n\nTexto b." });
    await create();
    expect(q("[data-bulk-discard-what]").textContent).toBe(
      "Discarding deletes the text of chapter 2, which has not been saved yet."
    );
  });

  it("the lead's link keeps its last two words together: the number never alone on a line", async () => {
    installApp(
      () => false,
      () => false
    );
    await show(book(), { text: `${LEAD}\n\n# Alfa\n\na.\n\n# Beta\n\nb.` });
    expect(q("[data-bulk-join]").textContent).toBe("Add to chapter 1");
    expect(q("[data-bulk-join]").querySelector(".whitespace-nowrap")?.textContent).toBe(
      "chapter 1"
    );
  });

  it("a link naming a row by its title keeps “(the 1st)” whole", async () => {
    installApp(
      () => false,
      () => false
    );
    await show(book(), { text: `${LEAD}\n\n# 1. Notas\n\na.\n\n# 1. Notas\n\nb.` });
    expect(q("[data-bulk-join]").textContent).toBe("Add to “Notas” (the 1st)");
    expect(q("[data-bulk-join]").querySelector(".whitespace-nowrap")?.textContent).toBe(
      "(the 1st)"
    );
  });
});
