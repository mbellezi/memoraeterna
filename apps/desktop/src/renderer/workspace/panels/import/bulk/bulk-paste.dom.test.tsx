// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../../lib/fake-app-events";
import { writerFixtures } from "../../../add/add-screen-fixtures";
import { issueDetail } from "../../source/source-workbench-fixtures";
import type { WorkbenchRow } from "../../source/parts/parts-model";
import { keptPaste } from "../../source/parts/paste-sessions";
import type { WorkbenchContainer } from "../../source/parts/workbench-controller";
import { BulkPaste, BulkSeedContext, type BulkSeed } from "./BulkPaste";

/**
 * "Colar vários capítulos" in a real DOM (T242, D47 frames 6a-6b): the preview shows the rows that
 * will be made, ⌘↵ makes them one by one under the book, a refused row stops the rest and says
 * which, coming back finds the same rows and "Tentar de novo" sends only the missing ones (no
 * duplicate), and Esc leaves with nothing made.
 */

const en = createTranslator("en");
let dom: TestDom;
let calls: Array<{ path: string; args: unknown }>;
const storage = new Map<string, string>();
const bookId = "00000000-0000-4000-8000-0000000005b1";
let containerSerial = 0;

function fresh() {
  dom = createTestDom();
  enableFocus();
  Object.defineProperty(globalThis, "HTMLFormElement", {
    value: (dom.window as unknown as { HTMLFormElement?: unknown }).HTMLFormElement ?? class {},
    configurable: true,
    writable: true
  });
  // A focused text field makes React watch it the legacy way here (the test DOM has no `oninput`).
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
}

beforeEach(() => {
  fresh();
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

const settle = async (rounds = 3) => {
  for (let round = 0; round < rounds; round += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const click = (element: Element) =>
  dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
const text = () => dom.document.body.textContent ?? "";
const q = (selector: string) => dom.document.querySelector(selector)!;
const called = (path: string) => calls.filter((call) => call.path === path);

/** A fresh container id per test: the paste's session is kept per container while the window lives. */
function book(): WorkbenchContainer {
  containerSerial += 1;
  return {
    id: `${bookId.slice(0, -2)}${String(containerSerial % 100).padStart(2, "0")}`,
    title: "Raízes do Brasil",
    type: "Book",
    language: "pt-BR",
    updatedAt: "2026-11-22T20:00:00.000Z",
    descriptor: {
      type: "Book",
      title: "Raízes do Brasil",
      language: "pt-BR",
      creators: [{ name: "Sérgio Buarque de Holanda", role: "author" }],
      tags: [],
      provenance: {}
    },
    plan: null,
    hasText: false
  };
}

const written: WorkbenchRow[] = [
  {
    kind: "part",
    id: "00000000-0000-4000-8000-0000000006a1",
    title: "Fronteiras da Europa",
    number: "1",
    value: 1,
    firstPage: null,
    noteCount: 3,
    state: "ready",
    stop: null,
    updatedAt: "2026-11-22T20:00:00.000Z"
  }
];

const pasted = [
  "# Trabalho & aventura",
  "",
  "O texto do capítulo dois.",
  "",
  "# Herança rural",
  "",
  "O texto do capítulo três.",
  "",
  "# O semeador e o ladrilhador",
  "",
  "O texto do capítulo quatro."
].join("\n");

const made = (n: number) => ({
  sourceItemId: `00000000-0000-4000-8000-0000000007${String(n).padStart(2, "0")}`,
  documentId: null,
  ingestionRunId: null,
  jobId: null,
  batchId: null,
  structureId: null,
  requiresStructureReview: false,
  duplicate: false
});

async function paste(
  container: WorkbenchContainer,
  answers: Record<string, unknown>,
  seed: BulkSeed | null = { text: pasted },
  rows: readonly WorkbenchRow[] = written
) {
  installApp({ ...writerFixtures(true), "ingestion.findDuplicate": null, ...answers });
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const element = (
    <BulkPaste
      t={en}
      unit="chapters"
      container={container}
      rows={rows}
      head={null}
      onSaved={onSaved}
      onClose={onClose}
    />
  );
  await dom.render(
    seed ? <BulkSeedContext.Provider value={seed}>{element}</BulkSeedContext.Provider> : element
  );
  await settle();
  return { onClose, onSaved };
}

describe("the app chooses the numbers once (T242 N1)", () => {
  const typeNumber = async (index: number, value: string) => {
    const number = q(`[data-bulk-number="${index}"]`);
    const props = Object.keys(number).find((name) => name.startsWith("__reactProps$"))!;
    await dom.act(() =>
      (number as unknown as Record<string, { onChange: (event: unknown) => void }>)[
        props
      ]!.onChange({ target: { value } })
    );
    await settle();
  };
  const text = "# Capítulo 1 — De novo\n\nTexto.\n\n# Outro\n\nMais.";

  it("typing on one row never moves another: both clash, the other's field opens", async () => {
    await paste(book(), { "ingestion.createManual": () => made(1) }, { text });
    await settle(6);
    // "Outro" took 2, the lowest number nothing holds; "De novo" clashes with the written 1.
    expect(dom.document.querySelector('[data-bulk-number="1"]')).toBeNull();
    expect(q('[data-bulk-row="1"]').textContent).toContain("2");
    await typeNumber(0, "2");
    // The other row's field opens on its own number, untouched.
    expect((q('[data-bulk-number="1"]') as HTMLInputElement).value).toBe("2");
    expect(q('[data-bulk-row="0"]').textContent).toContain(
      "2 is also on “Outro”: choose another number; the next free one is 3."
    );
    expect(q('[data-bulk-row="1"]').textContent).toContain(
      "2 is also on “De novo”: choose another number; the next free one is 4."
    );
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).toBe("true");
  });

  it("“change” opens a number the app chose; an emptied field gives it back (round 9)", async () => {
    // The 12-chapter plan; chapter 1 is written: an unplanned title goes past the plan, to 13.
    const container: WorkbenchContainer = {
      ...book(),
      plan: {
        entries: Array.from({ length: 12 }, (_, index) => ({
          number: String(index + 1),
          title: index === 0 ? "Fronteiras da Europa" : `Capítulo previsto ${index + 1}`,
          pages: { start: String(index * 10 + 1) }
        })),
        local: false
      }
    };
    await paste(
      container,
      { "ingestion.createManual": () => made(1) },
      { text: "# Apêndice novo\n\nTexto." }
    );
    await settle(6);
    expect(q('[data-bulk-row="0"]').textContent).toContain("13");
    expect(q('[data-bulk-row="0"]').textContent).toContain("next free, past the plan (ends at 12)");
    const change = q('[data-bulk-change="0"]');
    expect(change.textContent).toBe("change");
    expect(change.getAttribute("aria-label")).toBe("Change the number of “Apêndice novo”");
    await click(change);
    await settle();
    const field = q('[data-bulk-number="0"]') as HTMLInputElement;
    expect(field.value).toBe("13");
    expect(dom.document.activeElement).toBe(field);
    // 6 is another title's plan slot: allowed, with no plan pages; the hint goes.
    await typeNumber(0, "6");
    expect(q('[data-bulk-row="0"]').textContent).not.toContain("next free");
    expect(q('[data-bulk-row="0"]').textContent).not.toContain("p. 51");
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).not.toBe("true");
    expect(q("[data-bulk-kicker]").textContent).toContain("6");
    // Emptied and left: back to the app's 13, with its hint and its link.
    await typeNumber(0, "");
    expect((q('[data-bulk-number="0"]') as HTMLInputElement).value).toBe("");
    const props = Object.keys(field).find((name) => name.startsWith("__reactProps$"))!;
    await dom.act(() =>
      (field as unknown as Record<string, { onBlur: () => void }>)[props]!.onBlur()
    );
    await settle();
    expect(dom.document.querySelector('[data-bulk-number="0"]')).toBeNull();
    expect(q('[data-bulk-row="0"]').textContent).toContain("13");
    expect(q('[data-bulk-row="0"]').textContent).toContain("next free, past the plan (ends at 12)");
    expect(dom.document.querySelector('[data-bulk-change="0"]')).not.toBeNull();
  });

  it("chooses again when the plan is read again before any attempt, never onto another row (X1)", async () => {
    const withPlan = (entries: { number: string; title: string; start: string }[]) => ({
      entries: entries.map(({ number, title, start }) => ({ number, title, pages: { start } })),
      local: false
    });
    const container: WorkbenchContainer = {
      ...book(),
      plan: withPlan([
        { number: "1", title: "Intro", start: "1" },
        { number: "2", title: "Corpo", start: "10" }
      ])
    };
    const text = "# Intro\n\nUm.\n\n# Corpo\n\nDois.";
    await paste(container, { "ingestion.createManual": () => made(1) }, { text }, []);
    await settle(6);
    expect(q('[data-bulk-row="0"]').textContent).toContain("p. 1");
    // Back on the tab, the container read again: a preface first, the rows one place later.
    const later: WorkbenchContainer = {
      ...container,
      plan: withPlan([
        { number: "1", title: "Prefácio", start: "1" },
        { number: "2", title: "Intro", start: "5" },
        { number: "3", title: "Corpo", start: "10" }
      ])
    };
    await paste(later, { "ingestion.createManual": () => made(1) }, null, []);
    await settle(6);
    const first = q('[data-bulk-row="0"]').textContent ?? "";
    expect(first).toContain("Intro");
    expect(first).toContain("p. 5");
    expect(first).not.toContain("Prefácio");
    expect(q('[data-bulk-row="1"]').textContent).toContain("p. 10");
  });

  it("articles keep their plan rows when the plan is read again after an attempt (Z1)", async () => {
    const detail = issueDetail("pt-BR", Date.parse("2026-11-22T20:00:00.000Z"));
    const editorial = (start: string) => ({ title: "Editorial", pages: { start } });
    const plan = [editorial("1"), editorial("20"), editorial("40")];
    const issue: WorkbenchContainer = {
      ...book(),
      title: detail.title,
      type: "PeriodicalIssue",
      descriptor: detail.metadata.descriptor as WorkbenchContainer["descriptor"],
      plan: { entries: plan, local: false }
    };
    const text = "# Editorial\n\nUm.\n\n# Editorial\n\nDois.\n\n# Editorial\n\nTrês.";
    let n = 0;
    const answers = {
      "ingestion.createManual": () => {
        n += 1;
        if (n === 2) throw new Error("errors.common.diskFull");
        return made(n);
      },
      "ingestion.process": { queued: [] }
    };
    await paste(issue, answers, { text }, []);
    await settle(6);
    const pages = () =>
      [0, 1, 2].map(
        (index) => /p\.\s(\d+)/u.exec(q(`[data-bulk-row="${index}"]`).textContent ?? "")?.[1]
      );
    expect(pages()).toEqual(["1", "20", "40"]);
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    expect(called("ingestion.createManual")).toHaveLength(2);
    // Back on the tab: the first row saved and read back, the plan read again with a row first.
    await dom.dispose();
    fresh();
    calls = [];
    const savedPart: WorkbenchRow = {
      ...(written[0] as Extract<WorkbenchRow, { kind: "part" }>),
      id: made(1).sourceItemId,
      title: "Editorial",
      number: null,
      value: null,
      noteCount: 0
    };
    const later = { ...issue, plan: { entries: [editorial("0"), ...plan], local: false } };
    await paste(later, answers, null, [savedPart]);
    await settle(6);
    // "Tentar de novo" sends the two rows left with the pages they showed, never the saved row's.
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    expect(
      called("ingestion.createManual").map(
        (call) => (call.args as { descriptor: { pages?: unknown } }).descriptor.pages
      )
    ).toEqual([{ start: "20" }, { start: "40" }]);
  });

  it("keeps its choice with the session when the written parts change meanwhile", async () => {
    const container = book();
    await paste(container, { "ingestion.createManual": () => made(1) }, { text });
    await settle(6);
    // Another panel wrote a chapter 2: back on the tab, "Outro" keeps 2 and says it is taken.
    const two: WorkbenchRow = {
      ...written[0]!,
      id: "00000000-0000-4000-8000-0000000006a2",
      title: "Escrito em outro painel",
      number: "2",
      value: 2
    } as WorkbenchRow;
    await paste(container, { "ingestion.createManual": () => made(1) }, null, [...written, two]);
    await settle(6);
    expect(q('[data-bulk-row="1"]').textContent).toContain(
      "2 already belongs to “Escrito em outro painel”"
    );
  });
});

describe("what the paste says and asks (T242 round 7)", () => {
  it("says nothing to create beside the unavailable button, the header keeping its sentence (W4)", async () => {
    await paste(
      book(),
      { "ingestion.createManual": () => made(1) },
      { text: "# Fronteiras da Europa\n\nDe novo." }
    );
    await settle(6);
    expect(q("[data-bulk-kicker]").textContent).toBe(
      "All these chapters are already in the book: nothing to create."
    );
    expect(q("[data-bulk-blocked]").textContent).toBe("Nothing to create.");
    expect(q("[data-bulk-save]").getAttribute("aria-describedby")).toBe(
      q("[data-bulk-blocked]").id
    );
    expect(q("[data-bulk-status]").textContent).toBe("");
  });

  it("counts each kind of duplicate on the header's second line, a link to its rows; the rows say the rest (W3, B-head)", async () => {
    await paste(
      book(),
      {
        "ingestion.findDuplicate": (args: { content: string }) =>
          args.content.includes("capítulo três")
            ? {
                id: "00000000-0000-4000-8000-0000000009c1",
                title: "Herança rural",
                type: "BookChapter"
              }
            : null,
        "knowledge.getSourceDetail": () => null,
        "ingestion.createManual": () => made(1)
      },
      { text: `${pasted}\n\n# Trabalho & aventura\n\nO texto do capítulo dois.` }
    );
    await settle(6);
    // B-head: one line of counts, each a link to its rows; the pinned footer keeps only what is read
    // at the click; the header is three lines at most.
    expect(q('[data-bulk-count="library"]').textContent).toBe("1 already in the Library");
    expect(q('[data-bulk-count="repeat"]').textContent).toBe("1 repeated text");
    expect(q("[data-bulk-kicker]").children.length).toBeLessThanOrEqual(3);
    expect(q("[data-bulk-status]").textContent).toBe("");
    // What the default and each answer make happen is said on the row, where it is given.
    const radio = (kind: string, value: string) =>
      q(`[data-bulk-duplicate="${kind}"] [role="radio"][value="${value}"]`);
    expect(radio("repeat", "create").getAttribute("aria-checked")).toBe("true");
    await click(radio("repeat", "skip"));
    await settle();
    expect(q('[data-bulk-duplicate="repeat"]').textContent).toContain("won’t be created");
    await click(radio("library", "skip"));
    await settle();
    expect(q('[data-bulk-duplicate="library"]').textContent).toContain("won’t be created");
    expect(q('[data-bulk-count="library"]').textContent).toBe("1 already in the Library");
  });

  it("says what each row becomes with the choice after it, not in the pinned footer (T243)", async () => {
    await paste(book(), { "ingestion.createManual": () => made(1) });
    await settle(6);
    const consequence = q("[data-bulk-consequence-each]");
    expect(consequence.textContent).toBe(
      "Each chapter becomes a source inside the book, with its notes generated afterwards."
    );
    expect(consequence.closest(".sticky")).toBeNull();
    expect(q("[data-bulk-save]").closest(".sticky")).not.toBeNull();
  });

  it("asks before discarding a paste that still holds an unsaved chapter, naming it (W5)", async () => {
    const { onClose } = await paste(
      book(),
      { "ingestion.createManual": () => made(1) },
      {
        text: pasted,
        open: true,
        statuses: { 0: { kind: "saved", id: "00000000-0000-4000-8000-000000000701" } }
      }
    );
    await click(q("[data-bulk-discard]"));
    await settle();
    const dialog = q('[role="alertdialog"]');
    expect(dialog.textContent).toContain(
      "Discarding deletes the text of chapters 3 and 4, which has not been saved yet."
    );
    expect(dom.document.activeElement?.textContent).toBe("Keep editing");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("discards at once a paste with nothing unsaved (W5)", async () => {
    const { onClose } = await paste(
      book(),
      { "ingestion.createManual": () => made(1) },
      {
        text: "# Trabalho & aventura\n\nO texto do capítulo dois.",
        open: true,
        statuses: { 0: { kind: "kept", id: null } }
      }
    );
    await click(q("[data-bulk-discard]"));
    await settle();
    expect(dom.document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(onClose).toHaveBeenCalledWith(0);
  });
});

describe("many parts at once", () => {
  it("makes the rows the preview shows with ⌘↵, numbered after the written ones, once each", async () => {
    let n = 0;
    const { onClose, onSaved } = await paste(book(), {
      "ingestion.createManual": () => made(++n),
      "ingestion.process": { queued: [] }
    });
    expect(q("[data-bulk]").getAttribute("data-bulk")).toBe("preview");
    // F1, Q1, B-rows: opened while the duplicate check runs (the primary unavailable), the focus
    // rests on the paste itself, never ringed on "Paste again"; the end of the check moves nothing.
    expect(dom.document.activeElement).toBe(q("[data-bulk]"));
    expect(dom.document.querySelectorAll("[data-bulk-row]")).toHaveLength(3);
    expect(q("[data-bulk-kicker]").textContent).toContain("2, 3");
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    const creates = called("ingestion.createManual");
    expect(creates).toHaveLength(3);
    const titles = creates.map(
      (call) => (call.args as { descriptor: { title: string } }).descriptor.title
    );
    expect(titles).toEqual(["Trabalho & aventura", "Herança rural", "O semeador e o ladrilhador"]);
    const numbers = creates.map(
      (call) => (call.args as { descriptor: { chapterNumber?: string } }).descriptor.chapterNumber
    );
    expect(numbers).toEqual(["2", "3", "4"]);
    expect(
      (creates[0]!.args as { content: string }).content,
      "each part keeps its own text"
    ).toContain("O texto do capítulo dois.");
    expect(called("ingestion.process"), "one run for the new parts").toHaveLength(1);
    expect(onSaved).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledWith(3);
  });

  it("stops at a refused row, says which, and resumes with only the missing ones, numbers frozen (C6)", async () => {
    const container = book();
    let n = 0;
    let refuse = true;
    const first = await paste(container, {
      "ingestion.createManual": () => {
        n += 1;
        if (n === 2 && refuse) throw new Error("errors.common.diskFull");
        return made(n);
      },
      "ingestion.process": { queued: [] }
    });
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    expect(called("ingestion.createManual")).toHaveLength(2);
    expect(first.onClose).not.toHaveBeenCalled();
    expect(q("[data-bulk-kicker]").textContent).toContain("1 of 3 chapters saved");
    // B-resume: the stop is drawn on its row and announced; the footer keeps one line.
    expect(q("[data-bulk-stop]").textContent).toContain("Chapter 3 was not saved");
    expect(q('[data-bulk-row="1"] [data-bulk-failed]').textContent).toContain(
      "Its text stays here."
    );
    // H4: the count is said once, in the kicker.
    expect(q("[data-bulk-status]").textContent).toBe("");
    expect(q("[data-bulk-consequence]").closest(".sticky")).toBeNull();
    // B-resume: what "Descartar" loses is read before the click.
    expect(q("[data-bulk-discard-what]").textContent).toBe(
      "Discarding deletes the text of chapters 3 and 4, which has not been saved yet."
    );
    // G4: what "Tentar de novo" does and what "Fechar" keeps.
    expect(q("[data-bulk-consequence]").textContent).toContain("Chapter 2 is already saved");
    expect(q("[data-bulk-consequence]").textContent).toContain("creates only chapters 3 and 4");
    // "Colar de novo" gives way to discarding the paste (never a dead link).
    expect(dom.document.querySelector("[data-bulk-again]")).toBeNull();
    expect(dom.document.querySelector("[data-bulk-discard]")).not.toBeNull();
    // T243 B4: the choice under the buttons is for what the retry creates.
    expect(text()).toContain("After creating the missing chapters:");
    // T243 B6: the parts tab can say the paste is kept, naming what it still has to create.
    expect(keptPaste(container.id).map((row) => row.number)).toEqual(["3", "4"]);

    // Leaving and coming back finds the same rows and their states (no seed: the session); the list
    // now reads the saved row back as a written chapter 2, and nothing renumbers.
    await dom.dispose();
    fresh();
    calls = [];
    refuse = false;
    const savedPart: WorkbenchRow = {
      ...(written[0] as Extract<WorkbenchRow, { kind: "part" }>),
      id: made(1).sourceItemId,
      title: "Trabalho & aventura",
      number: "2",
      value: 2,
      noteCount: 0
    };
    const second = await paste(
      container,
      {
        "ingestion.createManual": () => made(++n),
        "ingestion.process": { queued: [] }
      },
      null,
      [...written, savedPart]
    );
    expect(q("[data-bulk-kicker]").textContent).toContain("1 of 3 chapters saved");
    expect(
      [...dom.document.querySelectorAll("[data-bulk-row]")].map((row) =>
        row.getAttribute("data-state")
      )
    ).toEqual(["saved", "failed", "new"]);
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    const creates = called("ingestion.createManual");
    expect(creates, "the saved row is never sent again").toHaveLength(2);
    expect(
      creates.map((call) => (call.args as { descriptor: { title: string } }).descriptor.title)
    ).toEqual(["Herança rural", "O semeador e o ladrilhador"]);
    expect(
      creates.map(
        (call) => (call.args as { descriptor: { chapterNumber?: string } }).descriptor.chapterNumber
      ),
      "the numbers of the first attempt"
    ).toEqual(["3", "4"]);
    expect(second.onClose).toHaveBeenCalledWith(3);
    expect(keptPaste(container.id)).toEqual([]);
  });

  it("shows a text already in the Library on its row before creating, with two choices; “Não criar” sends nothing for it (K1)", async () => {
    let n = 0;
    const { onClose } = await paste(book(), {
      // Main's check: the second chapter's text is a chapter of another book.
      "ingestion.findDuplicate": (args: { content: string }) =>
        args.content.includes("capítulo três")
          ? {
              id: "00000000-0000-4000-8000-0000000009c1",
              title: "Herança rural",
              type: "BookChapter"
            }
          : null,
      "knowledge.getSourceDetail": () => ({
        parentSourceItemId: "00000000-0000-4000-8000-0000000009c0",
        breadcrumbs: [{ id: "00000000-0000-4000-8000-0000000009c0", title: "Visão do paraíso" }]
      }),
      "ingestion.createManual": () => made(++n),
      "ingestion.process": { queued: [] }
    });
    await settle(6);
    // Found and shown in the preview: nothing was created for it, nothing stops mid-run.
    expect(called("ingestion.createManual")).toHaveLength(0);
    const row = q('[data-bulk-row="1"]');
    expect(row.getAttribute("data-bulk-duplicate")).toBe("library");
    expect(row.textContent).toContain(
      "This text is already in the Library: “Herança rural”, in “Visão do paraíso”."
    );
    const radios = row.querySelectorAll('[role="radio"]');
    expect(radios).toHaveLength(2);
    expect(row.textContent).toContain("Create here anyway");
    expect(row.textContent).toContain("Don’t create (keep the existing one)");
    expect(row.textContent).not.toContain("Update");
    expect(radios[0]!.getAttribute("aria-checked"), "creating here is the default").toBe("true");
    expect(q('[data-bulk-count="library"]').textContent).toBe("1 already in the Library");
    // H1, B-head: the count is a link: it brings the row into view and focuses its choice.
    await click(q('[data-bulk-count="library"]'));
    expect(dom.document.activeElement).toBe(radios[0]);
    await click(radios[1]!);
    expect(q('[data-bulk-row="1"]').textContent).toContain("won’t be created");
    expect(q("[data-bulk-save]").textContent).toContain("Create 2 chapters");
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    const creates = called("ingestion.createManual");
    expect(
      creates.map((call) => (call.args as { descriptor: { title: string } }).descriptor.title)
    ).toEqual(["Trabalho & aventura", "O semeador e o ladrilhador"]);
    expect(
      creates.map((call) => (call.args as { duplicatePolicy: string }).duplicatePolicy),
      "never update, never ignore"
    ).toEqual(["version", "version"]);
    // The notice counts the parts really created.
    expect(onClose).toHaveBeenCalledWith(2);
  });

  it("forgets a row's answer when the pasted text changes before the first attempt (P3)", async () => {
    await paste(book(), {
      "ingestion.findDuplicate": (args: { content: string }) =>
        args.content.includes("capítulo três")
          ? {
              id: "00000000-0000-4000-8000-0000000009c1",
              title: "Herança rural",
              type: "BookChapter"
            }
          : null,
      "knowledge.getSourceDetail": () => null,
      "ingestion.createManual": () => made(1)
    });
    await settle(6);
    const choices = () => q('[data-bulk-row="1"]').querySelectorAll('[role="radio"]');
    await click(choices()[1]!);
    expect(choices()[1]!.getAttribute("aria-checked")).toBe("true");
    await click(q("[data-bulk-again]"));
    const field = q("[data-bulk-text]");
    const props = Object.keys(field).find((name) => name.startsWith("__reactProps$"))!;
    await dom.act(() =>
      (field as unknown as Record<string, { onChange: (event: unknown) => void }>)[props]!.onChange(
        { target: { value: `${pasted}\n` } }
      )
    );
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    expect(choices()[0]!.getAttribute("aria-checked"), "back to the default").toBe("true");
  });

  it("undoes the join when its row is answered “Não criar”, and says so in the row and the header (T243 R2)", async () => {
    await paste(
      book(),
      {
        "ingestion.findDuplicate": (args: { content: string }) =>
          args.content.includes("capítulo dois")
            ? { id: "00000000-0000-4000-8000-0000000009c2", title: "Trabalho", type: "BookChapter" }
            : null,
        "knowledge.getSourceDetail": () => null,
        "ingestion.createManual": () => made(1)
      },
      { text: `Uma nota antes de tudo.\n\n${pasted}`, joinLead: true }
    );
    await settle(6);
    expect(q("[data-bulk-lead]").textContent).toContain("added to chapter 2");
    expect(q('[data-bulk-count="lead"]').textContent).toBe("opening text added");
    await click(q('[data-bulk-row="0"]').querySelectorAll('[role="radio"]')[1]!);
    // V1: the join is undone, never moved to the next row: the header counts it, the lead's row
    // says why, naming the row by its title (it holds no number now, N2).
    expect(q("[data-bulk-lead]").textContent).toContain(
      "kept apart: “Trabalho & aventura” won’t be created"
    );
    expect(q("[data-bulk-join]").getAttribute("data-bulk-join")).toBe("out");
    expect(q('[data-bulk-count="lead"]').textContent).toBe("opening text kept apart");
    expect(dom.document.body.textContent).not.toContain("added to chapter 3");
  });

  it("a row main answers duplicate under version is a created part, counted, never stored again (K1a)", async () => {
    let n = 0;
    const { onClose } = await paste(book(), {
      "ingestion.createManual": () => ({ ...made(++n), duplicate: n === 2 }),
      "ingestion.process": { queued: [] }
    });
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    expect(called("ingestion.createManual")).toHaveLength(3);
    const run = called("ingestion.process")[0]!.args as {
      plan: { targetSourceItemIds: string[] };
    };
    expect(run.plan.targetSourceItemIds).toEqual([1, 2, 3].map((each) => made(each).sourceItemId));
    expect(onClose).toHaveBeenCalledWith(3);
  });

  it("two rows with one title are two chapters, flagged, never blocked or called duplicates (K1d)", async () => {
    await paste(
      book(),
      { "ingestion.createManual": () => made(1) },
      { text: "# Interlúdio\n\num texto\n\n# Interlúdio\n\noutro texto" }
    );
    const rows = [...dom.document.querySelectorAll("[data-bulk-row]")];
    expect(rows).toHaveLength(2);
    // M4, B-head: counted on the header's second line; each row says which it is and that both are
    // created (N1).
    expect(q('[data-bulk-count="same"]').textContent).toBe("2 with the same title");
    expect(rows.map((row) => row.querySelector("[data-bulk-same-title]")?.textContent)).toEqual([
      "row 1 of 2 with this title; each will be created",
      "row 2 of 2 with this title; each will be created"
    ]);
    expect(rows.some((row) => row.hasAttribute("data-bulk-duplicate"))).toBe(false);
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).toBeNull();
  });

  it("no longer says a title is shared once the other row is left out (T243)", async () => {
    await paste(
      book(),
      { "ingestion.createManual": () => made(1) },
      { text: "# Capítulo 1 — Interlúdio\n\num texto\n\n# Interlúdio\n\noutro texto" }
    );
    expect(q('[data-bulk-count="same"]').textContent).toBe("2 with the same title");
    await click(q('[data-bulk-leave-out="0"]'));
    await settle();
    expect(dom.document.querySelector('[data-bulk-count="same"]')).toBeNull();
    expect(dom.document.querySelector("[data-bulk-same-title]")).toBeNull();
  });

  it("never moves the focus when the duplicate check ends: it says the preview is ready (Q1)", async () => {
    let finish: (value: null) => void = () => undefined;
    let first = true;
    await paste(book(), {
      "ingestion.findDuplicate": () =>
        first ? ((first = false), new Promise<null>((resolve) => (finish = resolve))) : null,
      "ingestion.createManual": () => made(1)
    });
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).toBe("true");
    const opening = dom.document.activeElement;
    expect(opening).toBe(q("[data-bulk]"));
    expect(q("[data-bulk-ready]").textContent).toBe("");
    await dom.act(async () => finish(null));
    await settle(6);
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).toBeNull();
    expect(dom.document.activeElement, "still on the paste").toBe(opening);
    expect(q("[data-bulk-ready]").textContent).toBe("Check done: the preview is ready.");
  });

  it("never focuses a clash's number field by code; the focus stays put when the check ends (Q1, B-rows)", async () => {
    let finish: (value: null) => void = () => undefined;
    let first = true;
    await paste(
      book(),
      {
        "ingestion.findDuplicate": () =>
          first ? ((first = false), new Promise<null>((resolve) => (finish = resolve))) : null,
        "ingestion.createManual": () => made(1)
      },
      { text: "# Capítulo 1 — De novo\n\nTexto.\n\n# Capítulo 5 — Outro\n\nMais." }
    );
    const opening = dom.document.activeElement;
    expect(opening).toBe(q("[data-bulk]"));
    expect(opening?.getAttribute("data-bulk-number")).toBeNull();
    await dom.act(async () => finish(null));
    await settle(6);
    expect(dom.document.activeElement).toBe(opening);
    expect(called("ingestion.createManual")).toHaveLength(0);
  });

  it("“Criar” waits for the running duplicate check, saying so, and creates nothing meanwhile (L4b)", async () => {
    await paste(book(), {
      "ingestion.findDuplicate": () => new Promise(() => undefined),
      "ingestion.createManual": () => made(1)
    });
    expect(q("[data-bulk-checking]")).not.toBeNull();
    expect(q("[data-bulk-save]").textContent).toContain("Checking…");
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).toBe("true");
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle();
    expect(called("ingestion.createManual")).toHaveLength(0);
  });

  it("⌘↵ in the text opens the preview and creates nothing (C10)", async () => {
    await paste(book(), { "ingestion.createManual": () => made(1) }, null);
    const field = q("[data-bulk-text]");
    const props = Object.keys(field).find((name) => name.startsWith("__reactProps$"))!;
    await dom.act(() =>
      (field as unknown as Record<string, { onChange: (event: unknown) => void }>)[props]!.onChange(
        {
          target: { value: pasted }
        }
      )
    );
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle();
    expect(called("ingestion.createManual")).toHaveLength(0);
    expect(q("[data-bulk]").getAttribute("data-bulk")).toBe("preview");
    // The check runs as the preview opens: the paste itself holds the focus, with no ring (F1).
    expect(dom.document.activeElement).toBe(q("[data-bulk]"));
  });

  it("Esc leaves a pristine paste at once; with a paste it asks first (C11)", async () => {
    const pristine = await paste(book(), { "ingestion.createManual": () => made(1) }, null);
    dom.key(q("[data-bulk]"), "Escape");
    await settle();
    expect(pristine.onClose).toHaveBeenCalledWith(0);
    await dom.dispose();

    fresh();
    calls = [];
    const pastedOne = await paste(book(), { "ingestion.createManual": () => made(1) });
    dom.key(q("[data-bulk]"), "Escape");
    await settle();
    expect(pastedOne.onClose).not.toHaveBeenCalled();
    const dialog = q('[role="alertdialog"]');
    expect(dialog.textContent).toContain("Discard the pasted text?");
    const discard = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Discard"
    )!;
    await dom.act(
      () => void discard.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    await settle();
    expect(pastedOne.onClose).toHaveBeenCalledWith(0);
    expect(called("ingestion.createManual")).toHaveLength(0);
  });

  it("shows the cost before creating, beside the choice of what comes after (C4)", async () => {
    await paste(book(), { "ingestion.createManual": () => made(1) });
    expect(dom.document.querySelector("[data-bulk-estimate]")).not.toBeNull();
    expect(q('[data-bulk-after="generate"]').getAttribute("data-state")).toBe("on");
    expect(q("[data-bulk-kicker]").textContent).toContain(
      "The chapter already written does not change"
    );
  });

  it("marks a pasted part already in the book and does not make it again", async () => {
    await paste(
      book(),
      { "ingestion.createManual": () => made(1), "ingestion.process": { queued: [] } },
      { text: `# Fronteiras da Europa\n\nTexto.\n\n${pasted}` }
    );
    expect(text()).toContain("already in the book");
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    expect(
      called("ingestion.createManual").map(
        (call) => (call.args as { descriptor: { title: string } }).descriptor.title
      )
    ).not.toContain("Fronteiras da Europa");
  });

  it("flags a taken number and blocks “Criar” until it is changed (C12)", async () => {
    await paste(
      book(),
      { "ingestion.createManual": () => made(1) },
      { text: "# Capítulo 1 — De novo\n\nTexto.\n\n# Capítulo 5 — Outro\n\nMais." }
    );
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).toBe("true");
    // S1: the header counts what will be created once nothing blocks, the waiting row named after
    // the numbers; the reason sits beside the button, which is described by it; the focus lands on
    // the row that needs the person.
    expect(q("[data-bulk-kicker] > span").textContent).toBe(
      "2 chapters will be created: 5 and 1 that needs another number."
    );
    expect(q('[data-bulk-count="clash"]').textContent).toBe("1 number to choose");
    expect(q("[data-bulk-blocked]").textContent).toBe(
      "To create, give “De novo” another number or leave that row out. See the row"
    );
    expect(q("[data-bulk-save]").getAttribute("aria-describedby")).toBe(
      q("[data-bulk-blocked]").id
    );
    expect(q("[data-bulk-save]").textContent).toContain("Create 2 chapters");
    // Q4: "1" here is the written chapter 1 itself: the plain wording; W2, N2: the lowest number no
    // written part and no row holds (no plan here).
    expect(q('[data-bulk-row="0"]').textContent).toContain(
      "1 already belongs to “Fronteiras da Europa”: choose another number; the next free one is 2."
    );
    // B-rows: the field is never focused by code (its ring would read as typed in).
    expect(dom.document.activeElement?.getAttribute("data-bulk-number")).toBeNull();
    expect(q("[data-bulk-status]").textContent).toBe("");
    const number = q('[data-bulk-number="0"]');
    const props = Object.keys(number).find((name) => name.startsWith("__reactProps$"))!;
    await dom.act(() =>
      (number as unknown as Record<string, { onChange: (event: unknown) => void }>)[
        props
      ]!.onChange({
        target: { value: "2" }
      })
    );
    await settle();
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).not.toBe("true");
  });

  const clashing = "# Capítulo 1 — De novo\n\nTexto.\n\n# Capítulo 5 — Outro\n\nMais.";

  it("leaves a clashing row out with one visible control: no number, nothing created (T243 B2)", async () => {
    await paste(book(), { "ingestion.createManual": () => made(1) }, { text: clashing });
    expect(q('[data-bulk-leave-out="0"]').textContent).toBe("Leave out");
    await click(q('[data-bulk-leave-out="0"]'));
    await settle();
    const row = q('[data-bulk-row="0"]');
    // The row holds no number and says what it is; the header says it with what will be created.
    expect(row.querySelector("[data-bulk-number]")).toBeNull();
    expect(row.querySelector("[data-bulk-left-out]")!.textContent).toContain(
      "This row won’t be created and holds no number."
    );
    expect(row.textContent).not.toContain("1 already belongs");
    expect(q('[data-bulk-count="leftOut"]').textContent).toBe("1 left out");
    expect(dom.document.activeElement?.getAttribute("data-bulk-put-back")).toBe("0");
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).not.toBe("true");
    expect(q("[data-bulk-save]").textContent).toContain("Create 1 chapter");
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    const creates = called("ingestion.createManual");
    expect(
      creates.map((call) => (call.args as { descriptor: { title: string } }).descriptor.title)
    ).toEqual(["Outro"]);
  });

  it("takes a row left out back, with the number it had and its clash (T243 B2)", async () => {
    await paste(book(), { "ingestion.createManual": () => made(1) }, { text: clashing });
    await click(q('[data-bulk-leave-out="0"]'));
    await settle();
    await click(q('[data-bulk-put-back="0"]'));
    await settle();
    expect(q('[data-bulk-row="0"]').textContent).toContain("1 already belongs");
    // B-rows: back on the row's own control, never into its number field.
    expect(dom.document.activeElement?.getAttribute("data-bulk-leave-out")).toBe("0");
    expect(q("[data-bulk-save]").getAttribute("aria-disabled")).toBe("true");
    expect(dom.document.querySelector('[data-bulk-count="leftOut"]')).toBeNull();
  });

  it("leaving out stays reversible after an attempt: a missing row is left out and taken back (T243 R4)", async () => {
    let n = 0;
    await paste(book(), {
      "ingestion.createManual": () => {
        n += 1;
        if (n === 2) throw new Error("errors.common.diskFull");
        return made(n);
      },
      "ingestion.process": { queued: [] }
    });
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    // Chapter 2 saved; chapters 3 and 4 missing: each can be left out, the saved one cannot.
    expect(dom.document.querySelector('[data-bulk-leave-out="0"]')).toBeNull();
    expect(q('[data-bulk-leave-out="2"]').textContent).toBe("Leave out");
    await click(q('[data-bulk-leave-out="2"]'));
    await settle();
    expect(q('[data-bulk-row="2"] [data-bulk-left-out]').textContent).toContain("won’t be created");
    expect(q("[data-bulk-consequence]").textContent).toContain("creates only chapter 3");
    await click(q('[data-bulk-put-back="2"]'));
    await settle();
    expect(dom.document.querySelector('[data-bulk-row="2"] [data-bulk-left-out]')).toBeNull();
    expect(q("[data-bulk-consequence]").textContent).toContain("creates only chapters 3 and 4");
  });

  it("says in the header what happens to the text before the first heading (T243 B1)", async () => {
    await paste(
      book(),
      { "ingestion.createManual": () => made(1) },
      { text: "Um prefácio solto.\n\n# A\n\nx\n\n# B\n\ny" }
    );
    // B-head: counted on the header's second line, a link to the lead's row, which says the rest.
    const count = () => q('[data-bulk-count="lead"]').textContent;
    const row = () => q("[data-bulk-lead-state]").textContent;
    expect(count()).toBe("opening text left out");
    expect(row()).toContain("left out unless you add it");
    expect(q("[data-bulk-join]").textContent).toBe("Add to chapter 2");
    await click(q("[data-bulk-join]"));
    await settle();
    expect(count()).toBe("opening text added");
    expect(row()).toContain("added to chapter 2");
  });

  it("says an undone join once, and only while its row stays out (T243)", async () => {
    await paste(
      book(),
      { "ingestion.createManual": () => made(1) },
      { text: `Um prefácio.\n\n${clashing}` }
    );
    const count = () => q('[data-bulk-count="lead"]').textContent;
    // N2: the row's 1 clashes with the written chapter 1: the join names the row by its title.
    expect(q("[data-bulk-join]").textContent).toBe("Add to “De novo”");
    await click(q("[data-bulk-join]"));
    await settle();
    expect(q("[data-bulk-lead]").textContent).toContain("added to “De novo”");
    await click(q('[data-bulk-leave-out="0"]'));
    await settle();
    expect(count()).toBe("opening text kept apart");
    expect(q("[data-bulk-lead]").textContent).toContain("kept apart: “De novo” won’t be created");
    expect(q("[data-bulk-lead]").textContent).not.toContain("chapter 1");
    await click(q('[data-bulk-put-back="0"]'));
    await settle();
    // V1: taken back, the row is created again: nothing says it won't be, and the join is not made
    // again by itself.
    expect(count()).toBe("opening text left out");
    expect(q("[data-bulk-lead]").textContent).not.toContain("won’t be created");
    expect(q("[data-bulk-join]").getAttribute("data-bulk-join")).toBe("out");
  });
});
