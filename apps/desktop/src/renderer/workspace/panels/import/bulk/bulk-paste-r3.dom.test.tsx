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
 * T243 round 3: the verifier's probes on 59a17799 (LEAD-STALE, LEAD-UNDONE-STALE, REPEAT-FLIP,
 * REINCLUDE), each kept as a test of the panel, read through what the screen now says: the header's
 * count for the lead (`[data-bulk-count="lead"]`, B-head) and the lead's row. Then N1 and N2: a row
 * named in a sentence is told apart from a row of its title, and a join never names a number that is
 * not settled.
 */

const en = createTranslator("en");
let dom: TestDom;
let calls: Array<{ path: string; args: unknown }>;
let serial = 0;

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
                  return Promise.resolve(
                    typeof answer === "function" ? (answer as (a: never) => unknown)(args) : answer
                  );
                }
              }
            )
    }
  );
}

const settle = async (rounds = 6) => {
  for (let round = 0; round < rounds; round += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const click = (element: Element) =>
  dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
const q = (selector: string) => dom.document.querySelector(selector)!;

function book(): WorkbenchContainer {
  serial += 1;
  return {
    id: `00000000-0000-4000-8000-0000000051${String(serial).padStart(2, "0")}`,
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

const made = (n: number) => ({
  sourceItemId: `00000000-0000-4000-8000-0000000077${String(n).padStart(2, "0")}`,
  documentId: null,
  ingestionRunId: null,
  jobId: null,
  batchId: null,
  structureId: null,
  requiresStructureReview: false,
  duplicate: false
});

async function render(
  container: WorkbenchContainer,
  seed: BulkSeed | null,
  rows: readonly WorkbenchRow[]
) {
  let n = 0;
  installApp({
    ...writerFixtures(true),
    "ingestion.findDuplicate": null,
    "ingestion.createManual": () => made(++n),
    "ingestion.process": { queued: [] }
  });
  const onClose = vi.fn();
  const element = (
    <BulkPaste
      t={en}
      unit="chapters"
      container={container}
      rows={rows}
      head={null}
      onSaved={() => undefined}
      onClose={onClose}
    />
  );
  await dom.render(
    seed ? <BulkSeedContext.Provider value={seed}>{element}</BulkSeedContext.Provider> : element
  );
  await settle();
  return onClose;
}

async function renderWith(
  container: WorkbenchContainer,
  text: string,
  createManual: (n: number) => unknown
) {
  let n = 0;
  installApp({
    ...writerFixtures(true),
    "ingestion.findDuplicate": null,
    "ingestion.createManual": () => createManual(++n),
    "ingestion.process": { queued: [] }
  });
  const onClose = vi.fn();
  const element = (
    <BulkPaste
      t={en}
      unit="chapters"
      container={container}
      rows={[]}
      head={null}
      onSaved={() => undefined}
      onClose={onClose}
    />
  );
  await dom.render(<BulkSeedContext.Provider value={{ text }}>{element}</BulkSeedContext.Provider>);
  await settle();
  return onClose;
}
const radios = (index: number) =>
  q(`[data-bulk-row="${index}"]`).querySelectorAll('[role="radio"]');

const LEAD = "Uma nota antes de tudo que o autor escreveu.";
const sent = () =>
  calls
    .filter((call) => call.path === "ingestion.createManual")
    .map((call) => (call.args as { content: string }).content);
/** What the header says of the lead (B-head), and the lead's row. */
const saysJoined = () => q('[data-bulk-count="lead"]').textContent === "opening text added";

describe("LEAD-STALE: the screen says where the lead goes; the save agrees (V1)", () => {
  it("a heading-level switch after “Add”: the join goes, and nothing says it is in a chapter", async () => {
    const text = `${LEAD}\n\n# Um\n\nTexto um.\n\n## Um ponto a\n\nTexto a.\n\n# Dois\n\nTexto dois.`;
    await render(book(), { text }, []);
    await click(q("[data-bulk-join]"));
    await settle();
    expect(saysJoined()).toBe(true);
    const items = Array.from(dom.document.querySelectorAll("button")).filter((b) =>
      /^#+$/u.test((b.textContent ?? "").trim())
    );
    const other = items.find((b) => b.getAttribute("data-state") !== "on")!;
    expect(other, "the level toggle is offered").toBeDefined();
    await click(other);
    await settle();
    const header = saysJoined();
    const leadRow = q("[data-bulk-lead]").getAttribute("data-bulk-lead");
    expect(header, "another split drops the join").toBe(false);
    expect(leadRow).toBe("out");
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle();
    expect(sent().length, "rows were created").toBeGreaterThan(0);
    expect(sent().some((content) => content.includes(LEAD))).toBe(header);
  });

  it("the list read again: a written part now answers the pinned row; the join is undone, said, and nothing carries the lead", async () => {
    const container = book();
    const text = `${LEAD}\n\n# Alfa\n\nTexto alfa.\n\n# Beta\n\nTexto beta.`;
    await render(container, { text }, []);
    await click(q("[data-bulk-join]"));
    await settle();
    expect(saysJoined()).toBe(true);
    const alfa = {
      kind: "part",
      id: "00000000-0000-4000-8000-0000000066a1",
      title: "Alfa",
      number: "1",
      value: 1,
      firstPage: null,
      noteCount: 0,
      state: "ready",
      stop: null,
      updatedAt: "2026-11-22T20:00:00.000Z"
    } as WorkbenchRow;
    await render(container, null, [alfa]);
    const header = saysJoined();
    expect(header).toBe(false);
    expect(q('[data-bulk-count="lead"]').textContent).toBe("opening text kept apart");
    expect(q("[data-bulk-lead]").textContent).toContain(
      "kept apart: chapter 1 is already in the book"
    );
    expect(q("[data-bulk-lead]").getAttribute("data-bulk-lead")).toBe("undone");
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle();
    expect(sent().length, "rows were created").toBeGreaterThan(0);
    expect(sent().some((content) => content.includes(LEAD))).toBe(header);
  });
});

describe("LEAD-UNDONE-STALE: a row taken back after an undone join (V1)", () => {
  it("nothing says the row won't be created; the retry creates it, without the lead", async () => {
    const text = "Uma nota antes de tudo.\n\n# Alfa\n\nTexto alfa.\n\n# Beta\n\nTexto beta.";
    await renderWith(book(), text, (n) => {
      if (n === 1) throw new Error("errors.common.unknown");
      return made(n);
    });
    await click(q("[data-bulk-join]"));
    await settle();
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true }); // Alfa (with the lead) fails
    await settle();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toContain("Uma nota antes de tudo.");
    await click(q('[data-bulk-leave-out="0"]')); // the join is undone (R2)
    await settle();
    expect(q("[data-bulk-lead]").textContent).toContain("won’t be created");
    await click(q('[data-bulk-put-back="0"]')); // Alfa back
    await settle();
    const leadText = q("[data-bulk-lead]").textContent ?? "";
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true }); // retry
    await settle();
    const retried = sent().slice(1);
    expect(/won’t be created/u.test(leadText)).toBe(false);
    expect(retried.some((content) => content.includes("Texto alfa."))).toBe(true);
    // The join is not made again by itself: the lead's row said it is left out, and it is.
    expect(leadText).toContain("left out");
    expect(retried.some((content) => content.includes("Uma nota antes de tudo."))).toBe(false);
  });
});

describe("REPEAT-FLIP: a repeat's “Não criar” dropped while it is still a repeat says so (V2)", () => {
  it("C answered “Não criar” on B; A taken back; B answered “Não criar”: C says why and is asked again", async () => {
    const text = "# Notas\n\nX igual.\n\n# Notas\n\nX igual.\n\n# Notas\n\nX igual.";
    await renderWith(book(), text, (n) => {
      if (n === 1) throw new Error("errors.common.unknown");
      return made(n);
    });
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle();
    expect(sent()).toHaveLength(1);
    await click(q('[data-bulk-leave-out="0"]'));
    await settle();
    await click(radios(2)[1]!);
    await settle();
    expect(radios(2)[1]!.getAttribute("aria-checked")).toBe("true");
    await click(q('[data-bulk-put-back="0"]'));
    await settle();
    expect(radios(2)[1]!.getAttribute("aria-checked")).toBe("true");
    await click(radios(1)[1]!);
    await settle();
    const cChecked = radios(2)[1]?.getAttribute("aria-checked") ?? null;
    const cLine =
      dom.document.querySelector('[data-bulk-row="2"] [data-bulk-released]')?.textContent ?? null;
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle();
    const copies = sent()
      .slice(1)
      .filter((content) => content.includes("X igual.")).length;
    expect({ cChecked, copies }).toEqual({ cChecked: "false", copies: 2 });
    // N1: the row it names is told apart from the two others of its title.
    expect(cLine).toBe("“Notas” (the 2nd) was left out: this text will now be created here.");
  });
});

describe("REINCLUDE: a row taken back after an attempt repeats a part this paste saved (V3)", () => {
  it("is flagged as a repeat with the ordinary choice; “Don’t create” sends it nowhere", async () => {
    const text = "# Notas\n\nX igual.\n\n# Notas\n\nX igual.\n\n# Fim\n\nY.";
    await renderWith(book(), text, (n) => {
      if (n === 1 || n === 3) throw new Error("errors.common.unknown");
      return made(n);
    });
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true }); // A fails
    await settle();
    await click(q('[data-bulk-leave-out="0"]')); // B is no repeat now
    await settle();
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true }); // B saved, Fim fails
    await settle();
    expect(sent()).toHaveLength(3);
    await click(q('[data-bulk-put-back="0"]')); // A back
    await settle();
    const rowA = q('[data-bulk-row="0"]');
    expect(rowA.querySelector("[data-bulk-found]")).not.toBeNull();
    expect(rowA.textContent).toContain("This text repeats “Notas” (the 2nd), in this paste.");
    expect(radios(0)[0]!.getAttribute("aria-checked"), "creating is the default").toBe("true");
    await click(radios(0)[1]!);
    await settle();
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle();
    const copies = sent().filter((content, at) => at > 0 && content.includes("X igual.")).length;
    expect(copies, "only B's copy").toBe(1);
  });
});

describe("rows told apart and numbers never named before they are settled (N1, N2)", () => {
  it("N1: with one of two rows of a title left out, every sentence names the other with its place", async () => {
    // Two "Notas", both on the written chapter 1's number: both clash.
    const container = book();
    const one = {
      kind: "part",
      id: "00000000-0000-4000-8000-0000000066b1",
      title: "Começo",
      number: "1",
      value: 1,
      firstPage: null,
      noteCount: 0,
      state: "ready",
      stop: null,
      updatedAt: "2026-11-22T20:00:00.000Z"
    } as WorkbenchRow;
    await render(
      container,
      { text: "# Capítulo 1 — Notas\n\num.\n\n# Capítulo 1 — Notas\n\ndois.\n\n# Fim\n\nfim." },
      [one]
    );
    await click(q('[data-bulk-leave-out="0"]'));
    await settle();
    expect(q("[data-bulk-blocked]").textContent).toContain(
      "give “Notas” (the 2nd) another number or leave that row out"
    );
    expect(q('[data-bulk-number="1"]').getAttribute("aria-label")).toBe(
      "Number of “Notas (the 2nd)”"
    );
    expect(q('[data-bulk-put-back="0"]').getAttribute("aria-label")).toBe(
      "Include “Notas (the 1st)” again"
    );
  });

  it("N2: a join to a row whose number clashes names the row by its title, never that number", async () => {
    const container = book();
    const seven = {
      kind: "part",
      id: "00000000-0000-4000-8000-0000000066c7",
      title: "Sete",
      number: "7",
      value: 7,
      firstPage: null,
      noteCount: 0,
      state: "ready",
      stop: null,
      updatedAt: "2026-11-22T20:00:00.000Z"
    } as WorkbenchRow;
    await render(
      container,
      { text: `${LEAD}\n\n# Capítulo 7 — Notas de releitura\n\num.\n\n# Fim\n\nfim.` },
      [seven]
    );
    expect(q("[data-bulk-join]").textContent).toBe("Add to “Notas de releitura”");
    await click(q("[data-bulk-join]"));
    await settle();
    expect(q("[data-bulk-lead]").textContent).toContain("added to “Notas de releitura”");
    expect(q("[data-bulk-lead]").textContent).not.toContain("chapter 7");
  });

  it("N4: the footer states what comes after, and “change” brings the choice into view", async () => {
    await render(book(), { text: "# Um\n\num.\n\n# Dois\n\ndois." }, []);
    expect(q("[data-bulk-after-now]").textContent?.replace(/\s+/gu, " ")).toBe(
      "After creating: generate notes · change"
    );
    const change = q("[data-bulk-after-change]");
    expect(change.getAttribute("aria-label")).toBe("Change what happens after creating");
    expect(change.closest(".sticky")).not.toBeNull();
    await click(change);
    expect(q("[data-bulk-after-choice]").contains(dom.document.activeElement)).toBe(true);
  });
});

describe("the header's three lines and the footer after an attempt (B-head, B-resume)", () => {
  it("B-head: the counts of what needs the person on line 2; past the plan only alone; the lead with what does not change", async () => {
    const container = {
      ...book(),
      plan: {
        entries: [
          { number: "1", title: "Começo" },
          { number: "2", title: "Meio" }
        ]
      }
    } as unknown as WorkbenchContainer;
    const one = {
      kind: "part",
      id: "00000000-0000-4000-8000-0000000066d1",
      title: "Começo",
      number: "1",
      value: 1,
      firstPage: null,
      noteCount: 0,
      state: "ready",
      stop: null,
      updatedAt: "2026-11-22T20:00:00.000Z"
    } as WorkbenchRow;
    await render(
      container,
      { text: `${LEAD}\n\n# Capítulo 1 — Outro\n\num.\n\n# Ensaio\n\ndois.` },
      [one]
    );
    const lines = Array.from(q("[data-bulk-kicker]").children);
    expect(lines).toHaveLength(3);
    expect(lines[1]!.querySelector('[data-bulk-count="clash"]')).not.toBeNull();
    // Past the plan is no decision: not counted while a number waits for the person.
    expect(dom.document.querySelector('[data-bulk-count="pastPlan"]')).toBeNull();
    expect(lines[1]!.querySelector('[data-bulk-count="lead"]')).toBeNull();
    expect(lines[2]!.querySelector('[data-bulk-count="lead"]')?.textContent).toBe(
      "opening text left out"
    );
    expect(lines[2]!.textContent).not.toContain(". ·");
    await click(q('[data-bulk-leave-out="0"]'));
    await settle();
    expect(q('[data-bulk-count="pastPlan"]').textContent).toBe("1 past the plan");
  });

  it("B-resume: after a stop the footer is its buttons; the retry's cost is said with the choice", async () => {
    await renderWith(book(), "# Um\n\num.\n\n# Dois\n\ndois.", (n) => {
      if (n === 2) throw new Error("errors.common.unknown");
      return made(n);
    });
    expect(q("[data-bulk-estimate]").closest(".sticky")).not.toBeNull();
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle();
    expect(dom.document.querySelector("[data-bulk-estimate]")).toBeNull();
    expect(dom.document.querySelector("[data-bulk-after-now]")).toBeNull();
    expect(q("[data-bulk-after-choice]").querySelector("[data-cost]")).not.toBeNull();
  });
});
