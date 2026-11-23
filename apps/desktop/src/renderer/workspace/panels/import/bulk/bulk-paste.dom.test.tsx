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

beforeEach(() => {
  dom = createTestDom();
  enableFocus();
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
const text = () => dom.document.body.textContent ?? "";
const q = (selector: string) => dom.document.querySelector(selector)!;
const called = (path: string) => calls.filter((call) => call.path === path);

/** A fresh container id per test: the paste's session is kept per container while the window lives. */
function book(): WorkbenchContainer {
  containerSerial += 1;
  return {
    id: bookId.replace(/1$/u, String(containerSerial % 10)),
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
  seed: BulkSeed | null = { text: pasted }
) {
  installApp({ ...writerFixtures(true), ...answers });
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const element = (
    <BulkPaste
      t={en}
      unit="chapters"
      container={container}
      rows={written}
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

describe("many parts at once", () => {
  it("makes the rows the preview shows with ⌘↵, numbered after the written ones, once each", async () => {
    let n = 0;
    const { onClose, onSaved } = await paste(book(), {
      "ingestion.createManual": () => made(++n),
      "ingestion.process": { queued: [] }
    });
    expect(q("[data-bulk]").getAttribute("data-bulk")).toBe("preview");
    expect(dom.document.activeElement?.hasAttribute("data-bulk-save")).toBe(true);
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

  it("stops at a refused row, says which, and resumes with only the missing ones", async () => {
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
    expect(q("[data-bulk-status]").textContent).toContain("chapter 3 was not saved");

    // Leaving and coming back finds the same rows and their states (no seed: the session).
    await dom.dispose();
    dom = createTestDom();
    calls = [];
    refuse = false;
    const second = await paste(
      container,
      {
        "ingestion.createManual": () => made(++n),
        "ingestion.process": { queued: [] }
      },
      null
    );
    expect(q("[data-bulk-kicker]").textContent).toContain("1 of 3 chapters saved");
    dom.key(q("[data-bulk]"), "Enter", { metaKey: true });
    await settle(6);
    const creates = called("ingestion.createManual");
    expect(creates, "the saved row is never sent again").toHaveLength(2);
    expect(
      creates.map((call) => (call.args as { descriptor: { title: string } }).descriptor.title)
    ).toEqual(["Herança rural", "O semeador e o ladrilhador"]);
    expect(second.onClose).toHaveBeenCalledWith(3);
  });

  it("leaves with Esc, nothing made", async () => {
    const { onClose } = await paste(book(), { "ingestion.createManual": () => made(1) });
    dom.key(q("[data-bulk]"), "Escape");
    await settle();
    expect(called("ingestion.createManual")).toHaveLength(0);
    expect(onClose).toHaveBeenCalledWith(0);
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
});
