// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from "vitest";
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
  sertoesAiReadingOf,
  sertoesAiReadingSeveral,
  sertoesKeptAiReading,
  sertoesSameReading,
  sertoesStructure
} from "./screen-fixtures";
import { StructureEditor, type StructureEditorReading } from "./StructureEditor";
import type { Division } from "./structure-model";
import { promptsAddress, structureReaderAddress } from "./structure-reading";

/**
 * The structure reading in the review (F7): asked on demand, disclosed before anything is sent,
 * arriving as a second tab whose edits are its own (the open tab stays open), its differences
 * tagged in both trees, cancelled when the person cancels or leaves, and said in words when it
 * cannot be asked or fails. Over a fake `window.app`; no AI call.
 */

enableFocus();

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
const focused = () => dom.document.activeElement as HTMLElement | null;
const live = () => dom.document.querySelector("[data-ai-reading-live]")?.textContent ?? "";
/** The live region once its message is set (it is emptied first, so a repeat is said again). */
const heard = async () => {
  await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 80))));
  return live();
};
const dialogButton = (label: string) =>
  [...dom.document.querySelectorAll("[role='alertdialog'] button, [role='dialog'] button")].find(
    (candidate) => candidate.textContent?.includes(label)
  ) as HTMLButtonElement | undefined;
const selectedTitle = () =>
  rows().find((row) => row.getAttribute("aria-selected") === "true")?.textContent ?? "";
const differenceOf = (title: string) =>
  rowNamed(title)
    .querySelector("[data-reading-difference]")
    ?.getAttribute("data-reading-difference");
const trigger = () => dom.document.querySelector<HTMLButtonElement>("[data-ai-reading-trigger]");
const sendButton = () => dom.document.querySelector<HTMLButtonElement>("[data-ai-reading-send]")!;
const footerText = () => dom.document.querySelector("footer")?.textContent ?? "";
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
  await click(trigger()!);
  await settle();
  await click(sendButton());
  await settle();
}

/** Opens the AI's tab, as a click does. */
async function openAiTab() {
  await click(tab("ai")!);
  await settle();
}

describe("asking for the AI's reading", () => {
  it("offers it near the summary, says what would be sent before sending, and leaves the open tab open when it arrives", async () => {
    await renderEditor({ reading: fileReading({ onOpenSetting: vi.fn() }) });
    expect(called("ingestion.describeStructureReading")).toHaveLength(1);
    expect(called("ingestion.requestStructureReading")).toHaveLength(0);
    const ask = button("Ask the AI for its reading")!;
    expect(ask.getAttribute("aria-expanded")).toBe("false");
    expect(text()).toContain("The AI proposes its own divisions; you compare and choose.");
    // The action is not in the footer with the import's buttons.
    expect(ask.closest("footer")).toBeNull();

    await click(ask);
    await settle();
    // Open, the toggle keeps its name; only its state and chevron change. The section has a heading.
    expect(ask.getAttribute("aria-expanded")).toBe("true");
    expect(ask.textContent).toBe("Ask the AI for its reading");
    // Opening it checks again (a reader chosen in Settings meanwhile counts); still no AI call.
    expect(called("ingestion.describeStructureReading")).toHaveLength(2);
    expect(called("ingestion.requestStructureReading")).toHaveLength(0);
    const panel = dom.document.getElementById(ask.getAttribute("aria-controls")!)!;
    const terms = [...panel.querySelectorAll("dt")].map((term) => term.textContent);
    expect(panel.querySelector("h3")?.textContent).toBe("AI reading");
    expect(terms).toEqual(["Who reads", "What leaves this Mac", "Cost"]);
    expect(panel.textContent).toContain("ChatGPT / Codex · gpt-5.6-luna");
    expect(panel.textContent).toContain("Follows the model of Quick writing.");
    // What leaves, as the sheet builds it: the "->" limit comes from the describe answer.
    expect(panel.querySelector("[data-ai-reading-row='evidence'] dd")?.textContent).toBe(
      "The document’s title and 214 lines from the outline and the text that look like headings, each with the start of the text that follows it (up to 60 characters). Never the whole text."
    );
    expect(panel.querySelector("[data-lines]")?.getAttribute("data-lines")).toBe("214");
    expect(panel.querySelector("[data-billing]")?.getAttribute("data-billing")).toBe(
      "subscription"
    );
    expect(panel.textContent).toContain(
      "No extra cost: covered by your subscription (a request of up to 13K tokens)."
    );
    expect(button("Change")?.getAttribute("aria-label")).toBe("Change who reads the structure");
    expect(sendButton().textContent).toBe("Send and ask for the reading");

    await click(sendButton());
    await settle();
    const [request] = called("ingestion.requestStructureReading");
    expect(request!.args).toMatchObject({
      origin: { kind: "file", fileToken, sourceType: "Book" },
      plan: planOfMode("secondBrain")
    });
    expect((request!.args as { requestId: string }).requestId).toMatch(/^[0-9a-f-]{36}$/u);

    // Two readings; the automatic one is still the one open (A3), the AI's says it is new in words.
    expect(tab("auto")?.getAttribute("aria-selected")).toBe("true");
    expect(tab("ai")?.getAttribute("aria-selected")).toBe("false");
    expect(tab("auto")?.textContent).toContain("Automatic·10 chapters");
    expect(tab("ai")?.textContent).toContain("AI·11 chapters");
    // Marked as generated by AI in words, never colour alone.
    expect(tab("ai")?.textContent).toContain("Reading generated by AI");
    expect(await heard()).toBe("AI reading ready: 11 chapters. Compare in the AI tab.");
    // The bar's own line says it too, until the AI tab is opened; the tab says "new".
    const arrivedLine = () => dom.document.querySelector("[data-ai-reading-arrived]");
    expect(arrivedLine()?.textContent).toBe(
      "AI reading ready: 11 chapters. Compare in the AI tab."
    );
    expect(tab("ai")?.querySelector("[data-reading-tab-new]")?.textContent).toBe("new");
    expect(tab("ai")?.hasAttribute("title")).toBe(false);
    // The tab list is named by the visible "Import:" before it (S10).
    const list = dom.document.querySelector("[role='tablist']")!;
    const names = (list.getAttribute("aria-labelledby") ?? "")
      .split(" ")
      .map((id) => dom.document.getElementById(id)?.textContent ?? "");
    expect(names[0]).toBe("Import:");
    expect(
      dom.document
        .getElementById(list.getAttribute("aria-labelledby")!.split(" ")[0]!)
        ?.getAttribute("aria-hidden")
    ).toBeNull();
    expect(text()).toContain("structure detected by the headings");
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    // The line names the difference without counts (the tabs show them); the tree tags it at once.
    const compare = dom.document.querySelector("[data-reading-compare]")!;
    expect(compare.textContent).toBe(
      "The readings differ at 1 point: the AI splits “Capítulos IV e V” at p. 79, into “Capítulo IV” and “Capítulo V — A seca”. Go to the difference⌘G"
    );
    expect(compare.getAttribute("data-points")).toBe("1");
    expect(compare.getAttribute("data-kind")).toBe("split");
    expect(button("Next difference")).toBeUndefined();
    // The open tab keeps its folds on arrival ("A terra" stays folded): the named point's row is
    // hidden, so "Go to the difference" goes there, unfolds its part and marks it.
    expect(rows().some((row) => row.textContent?.includes("Capítulos IV e V"))).toBe(false);
    await click(button("Go to the difference")!);
    await settle();
    expect(selectedTitle()).toContain("Capítulos IV e V");
    expect(button("Go to the difference")).toBeUndefined();
    expect(rowNamed("Capítulos IV e V").textContent).toContain("the AI splits");
    expect(differenceOf("Capítulos IV e V")).toBe("aiSplits");
    expect(text()).toContain("AI’s note (medium certainty):");
    const note = dom.document.querySelector("q")!;
    expect(note.textContent).toBe(
      "O sumário do PDF separa os capítulos IV e V; a legenda da figura não é uma divisão."
    );
    // The note is in the content language it was asked in, never a hard-coded English.
    expect(note.getAttribute("lang")).toBe("pt-BR");
    expect(text()).toContain(
      "The AI cited 2 titles that are not in the document; they were left out."
    );
    expect(text()).not.toContain("Índice das gravuras");
    const see = button("See which")!;
    // Its name starts with the word it shows.
    expect(see.getAttribute("aria-label")).toBe("See which: the 2 titles");
    await click(see);
    expect(text()).toContain("Índice das gravuras");
    expect(button("Hide")?.getAttribute("aria-expanded")).toBe("true");
    // The offer stays, as "Ask for another reading".
    expect(button("Ask the AI for its reading")).toBeUndefined();
    expect(trigger()?.textContent).toBe("Ask for another reading");

    // The AI's tab: every row of the point tagged by what it is, its place line the AI's. Opening
    // it ends the arrival line and the "new" mark.
    await openAiTab();
    expect(arrivedLine()).toBeNull();
    expect(tab("ai")?.querySelector("[data-reading-tab-new]")).toBeNull();
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    expect(rowNamed("Capítulo V — A seca").textContent).toContain("from “Capítulos IV e V”");
    expect(rowNamed("Capítulo IV").textContent).toContain("from “Capítulos IV e V”");
    expect(differenceOf("Capítulo IV")).toBe("partOf");
    expect(text()).toContain("structure read by the AI (gpt-5.6-luna)");
    const place = dom.document.querySelector("[data-structure-place]")!;
    expect(place.getAttribute("data-read-by")).toBe("ai");
    expect(place.getAttribute("data-model")).toBe("gpt-5.6-luna");
  });

  it("closes the disclosure with Cancel, or Escape from inside it or on its toggle, and sends nothing", async () => {
    await renderEditor();
    await click(trigger()!);
    await settle();
    await click(button("Cancel")!);
    expect(trigger()!.getAttribute("aria-expanded")).toBe("false");
    await click(trigger()!);
    await settle();
    dom.key(sendButton(), "Escape");
    await settle();
    expect(trigger()!.getAttribute("aria-expanded")).toBe("false");
    await click(trigger()!);
    await settle();
    const escaped = dom.key(trigger()!, "Escape");
    await settle();
    expect(escaped).toBe(false);
    expect(trigger()!.getAttribute("aria-expanded")).toBe("false");
    expect(called("ingestion.requestStructureReading")).toHaveLength(0);
  });

  it("imports with ⌘↵ even with the disclosure open, and sends only by its button", async () => {
    const { onImport } = await renderEditor();
    await click(trigger()!);
    await settle();
    // Enter on the disclosure's own text does nothing; ⌘↵ on its send button imports.
    dom.key(dom.document.querySelector("[data-ai-reading-row='cost'] dd")!, "Enter");
    await settle();
    expect(onImport).not.toHaveBeenCalled();
    dom.key(sendButton(), "Enter", { metaKey: true });
    await settle();
    expect(onImport).toHaveBeenCalledTimes(1);
    dom.key(trigger()!, "Enter", { metaKey: true });
    await settle();
    expect(onImport).toHaveBeenCalledTimes(2);
    expect(called("ingestion.requestStructureReading")).toHaveLength(0);
    await click(sendButton());
    await settle();
    expect(called("ingestion.requestStructureReading")).toHaveLength(1);
  });

  it.each([
    [
      "per_token",
      "OpenAI · gpt-4.1",
      "Up to $0.03 (a request of up to 13K tokens).",
      "What leaves this Mac"
    ],
    [
      "per_token_unknown",
      "OpenAI · gpt-4.1",
      "Unknown price for this model; the request uses up to 13K tokens.",
      "What leaves this Mac"
    ],
    ["local", "qwen3-8b-mlx · on this Mac", "None: it runs on this Mac.", "What the AI reads"]
  ] as const)("discloses a %s route's reader and cost", async (billing, who, cost, what) => {
    await renderEditor({ describe: readingDescription(billing) });
    await click(trigger()!);
    await settle();
    expect(text()).toContain(who);
    expect(text()).toContain(cost);
    expect(text()).toContain(what);
    // A reader chosen for the reading itself does not say it follows Quick writing.
    expect(text()).not.toContain("Follows the model of Quick writing.");
    expect(sendButton().textContent).toBe(
      billing === "local" ? "Ask for the reading" : "Send and ask for the reading"
    );
  });

  it("says a price under a cent as less than a cent, never as free", async () => {
    const description = readingDescription("per_token");
    await renderEditor({
      describe: {
        ...description,
        cost: { billing: "per_token", usdAtMost: 0.002, known: true }
      } as StructureReadingDescription
    });
    await click(trigger()!);
    await settle();
    expect(text()).toContain("Less than $0.01 (a request of up to 13K tokens).");
  });
});

describe("where the focus goes", () => {
  it("sends to “Cancel reading”, cancels back to the offer, and says each in the live region", async () => {
    await renderEditor({ request: () => new Promise(() => undefined) });
    await askAndSend();
    expect(focused()?.hasAttribute("data-ai-reading-cancel")).toBe(true);
    expect(await heard()).toBe("The AI is reading the structure…");
    await click(button("Cancel reading")!);
    await settle();
    expect(focused()).toBe(trigger());
    expect(focused()?.textContent).toBe("Ask the AI for its reading");
    expect(await heard()).toBe("Reading cancelled.");
    // No line on screen carries a role of its own: the live region is the one voice.
    expect(dom.document.querySelectorAll("[data-ai-reading] [role='status']")).toHaveLength(0);
  });

  it("fails to “Try again” (nothing came back), and trying again lands on the disclosure's send", async () => {
    await renderEditor({ request: { ok: false, reason: "call_failed", usage: null } });
    await askAndSend();
    expect(focused()?.textContent).toBe("Try again");
    expect(button("Ask for another reading")).toBeUndefined();
    expect(await heard()).toBe(
      "Could not reach the AI (gpt-5.6-luna). Your structure did not change."
    );
    await click(button("Try again")!);
    await settle();
    expect(focused()).toBe(sendButton());
  });

  it("arrives on the open tab when the focus was in the bar, and leaves it in the tree when it was there", async () => {
    await renderEditor();
    await askAndSend();
    expect(focused()).toBe(tab("auto"));

    await dom.dispose();
    dom = createTestDom();
    calls = [];
    const answer = deferred<StructureReadingResult>();
    await renderEditor({ request: () => answer.promise });
    await askAndSend();
    const row = rowNamed("Nota preliminar");
    dom.focus(row);
    expect(focused()).toBe(row);
    await dom.act(async () => answer.resolve(sertoesAiReading()));
    await settle();
    expect(tab("ai")).toBeTruthy();
    expect(focused()).toBe(row);
  });

  it("after an arrival, closing the disclosure or cancelling another reading returns to the offer", async () => {
    const answers: Array<() => unknown> = [
      () => sertoesAiReading(),
      () => new Promise(() => undefined)
    ];
    await renderEditor({ request: () => answers.shift()!() });
    await askAndSend();
    await click(trigger()!);
    await settle();
    dom.key(trigger()!, "Escape");
    await settle();
    expect(focused()).toBe(trigger());
    expect(trigger()?.textContent).toBe("Ask for another reading");
    await click(trigger()!);
    await settle();
    await click(sendButton());
    await settle();
    expect(focused()?.hasAttribute("data-ai-reading-cancel")).toBe(true);
    await click(button("Cancel reading")!);
    await settle();
    expect(focused()).toBe(trigger());
    // The first reading's tabs are still there.
    expect(tab("ai")).toBeTruthy();
  });

  it("lands on “Ask for another reading” when the AI read the same", async () => {
    await renderEditor({ request: sertoesSameReading() });
    await askAndSend();
    expect(focused()).toBe(trigger());
    expect(trigger()?.textContent).toBe("Ask for another reading");
  });
});

describe("two readings, each its own", () => {
  it("keeps each reading's edits and undo while switching, and imports the reading shown", async () => {
    const { onImport, onLater } = await renderEditor();
    await askAndSend();
    await openAiTab();
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    // An edit in the AI's reading.
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    expect(summary()).toBe("10 chapters to create · 2 skipped");

    // The automatic reading is as it was; its own edit stays its own.
    await click(tab("auto")!);
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    expect(tab("auto")?.getAttribute("aria-selected")).toBe("true");
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    expect(text()).toContain("structure detected by the headings");
    dom.key(rowNamed("Capítulo II"), " ");
    await settle();
    expect(summary()).toBe("9 chapters to create · 2 skipped");

    // ← → Home End move between the tabs (one tab stop), never ↑ ↓; ⌘Z undoes only the reading shown.
    dom.key(tab("auto")!, "ArrowDown");
    await settle();
    expect(tab("auto")?.getAttribute("aria-selected")).toBe("true");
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

    // "Importar" takes the reading shown, and the footer names it.
    expect(footerText()).toContain("9 chapters (automatic reading) in Os sertões");
    expect(footerText()).not.toContain("The open tab");
    // "Continuar depois" says what it loses, by the tab that is open (S5).
    expect(footerText()).toContain(
      "“Finish later” keeps only the automatic reading; the AI one is lost."
    );
    await click(button("Import 9 chapters")!);
    const automatic = onImport.mock.calls[0]![0] as Array<{
      evidence: Array<{ kind: string }>;
    }>;
    expect(evidenceKinds(automatic).has("ai-proposal")).toBe(false);

    // …and the AI's when its tab is open, as "Continuar depois" does, which says the other goes.
    dom.key(tab("auto")!, "End");
    await settle();
    expect(footerText()).toContain("11 chapters (the AI’s reading) in Os sertões");
    const later = button("Finish later")!;
    // Said in the footer where it can be read, and the button's description points there (never
    // inside the button, so it is not read twice).
    const laterNote = dom.document.getElementById(later.getAttribute("aria-describedby")!)!;
    expect(laterNote.textContent).toBe(
      "“Finish later” keeps only the AI reading; the automatic one is lost."
    );
    expect(later.contains(laterNote)).toBe(false);
    expect(laterNote.closest("footer")).toBeTruthy();
    await click(button("Import 11 chapters")!);
    const fromAi = onImport.mock.calls[1]![0] as Array<{
      title: string;
      evidence: Array<{ kind: string; source: string }>;
      metadata: Record<string, unknown>;
    }>;
    expect(fromAi.map((item) => item.title)).toContain("Capítulo V — A seca");
    expect(fromAi.every((item) => item.evidence.some((e) => e.kind === "ai-proposal"))).toBe(true);
    expect(fromAi.every((item) => item.metadata.derivedFrom === "ai-proposal")).toBe(true);
    await click(later);
    expect((onLater.mock.calls[0]![0] as unknown[]).length).toBe(fromAi.length);
  });

  it("commits an open rename before the tab changes, never drops it", async () => {
    await renderEditor();
    await askAndSend();
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    dom.key(rowNamed("Preliminares"), "Enter");
    await settle();
    const field = dom.document.querySelector<HTMLInputElement>("[role='treeitem'] input")!;
    field.value = "Preliminares — a terra";
    await click(tab("ai")!);
    await settle();
    expect(tab("ai")?.getAttribute("aria-selected")).toBe("true");
    await click(tab("auto")!);
    await settle();
    expect(dom.document.querySelector("[role='treeitem'] input")).toBeNull();
    expect(rows().some((row) => row.textContent?.includes("Preliminares — a terra"))).toBe(true);
    // A title now differs from the AI's: the row says so, with the AI's title beside it.
    expect(rowNamed("Preliminares — a terra").textContent).toContain("the AI renames it");
    expect(
      rowNamed("Preliminares — a terra").querySelector("[data-difference-other]")?.textContent
    ).toBe("AI: “Preliminares”");
  });

  it("recomputes the tags as the person edits: a tag goes when its difference does", async () => {
    await renderEditor({ request: sertoesAiReadingSeveral() });
    await askAndSend();
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    expect(rowNamed("Preliminares").textContent).toContain("the AI renames it");
    dom.key(rowNamed("Preliminares"), "Enter");
    await settle();
    const field = dom.document.querySelector<HTMLInputElement>("[role='treeitem'] input")!;
    field.value = "Capítulo I — Preliminares";
    dom.key(field, "Enter");
    await settle();
    expect(rowNamed("Capítulo I — Preliminares").textContent).not.toContain("other title");
    expect(dom.document.querySelector("[data-reading-compare]")?.getAttribute("data-points")).toBe(
      "3"
    );
    // The split is still a difference, said on both rows of the AI's side.
    await openAiTab();
    expect(rowNamed("Capítulo V — A seca").textContent).toContain("from “Capítulos IV e V”");
    expect(rowNamed("Capítulo I — Preliminares").textContent).not.toContain("other title");
  });

  it("walks the differences of the open tab with “Next difference” and ⌘G, cycling", async () => {
    await renderEditor({ request: sertoesAiReadingSeveral() });
    await askAndSend();
    expect(dom.document.querySelector("[data-reading-compare]")?.textContent).toContain(
      "The readings differ at 4 points."
    );
    expect(rowNamed("Nota preliminar").textContent).toContain("the AI leaves it out");
    // Before any step: the count and the link only, no position.
    expect(selectedTitle()).toContain("Nota preliminar");
    const navigator = () => dom.document.querySelector("[data-reading-next-difference]")!;
    const compareLine = () => dom.document.querySelector("[data-reading-compare]")!.textContent;
    expect(navigator().getAttribute("data-position")).toBe("0");
    expect(navigator().getAttribute("data-total")).toBe("4");
    expect(dom.document.querySelector("[data-difference-position]")).toBeNull();
    // The link's tooltip names both ways (S4), and the keys legend says them too.
    expect(text()).toContain("next and previous difference");
    await click(button("Next difference")!);
    await settle();
    // A step names the point it went to, and the live region says which one it is (S1).
    expect(selectedTitle()).toContain("Preliminares");
    expect(navigator().getAttribute("data-position")).toBe("2");
    expect(compareLine()).toContain(
      "Difference 2 of 4: The AI calls “Preliminares” “Capítulo I — Preliminares”."
    );
    expect(await heard()).toBe("Difference 2 of 4");
    // The join's rows sit in a folded part: its row says so before going there (S3).
    expect(rows().some((row) => row.textContent?.includes("Antônio Conselheiro"))).toBe(false);
    expect(
      rowNamed("O homem").querySelector('[data-reading-difference="inside"]')?.textContent
    ).toBe("1 difference inside");
    dom.key(rowNamed("Preliminares"), "g", { metaKey: true });
    await settle();
    dom.key(rowNamed("Preliminares"), "g", { metaKey: true });
    await settle();
    expect(selectedTitle()).toContain("O sertanejo");
    expect(navigator().getAttribute("data-position")).toBe("4");
    expect(compareLine()).toContain(
      "Difference 4 of 4: The AI joins “O sertanejo” and “Antônio Conselheiro” into “O sertanejo e o Conselheiro”."
    );
    expect(rowNamed("Antônio Conselheiro").hasAttribute("data-difference-group")).toBe(true);
    // The chosen row is of the group too (a journey finds it so).
    expect(rowNamed("O sertanejo").hasAttribute("data-difference-group")).toBe(true);
    expect(rowNamed("Antônio Conselheiro").textContent).toContain("the AI joins");
    expect(rowNamed("O sertanejo").textContent).toContain("the AI joins");
    expect(differenceOf("Antônio Conselheiro")).toBe("aiJoins");
    expect(rowNamed("Capítulos IV e V").hasAttribute("data-difference-group")).toBe(false);
    // Round from the last to the first: said so.
    dom.key(rowNamed("O sertanejo"), "g", { metaKey: true });
    await settle();
    expect(selectedTitle()).toContain("Nota preliminar");
    expect(await heard()).toBe("Difference 1 of 4, back to the first");
    // ⌘⇧G goes back, round to the last.
    dom.key(rowNamed("Nota preliminar"), "g", { metaKey: true, shiftKey: true });
    await settle();
    expect(selectedTitle()).toContain("O sertanejo");
    expect(await heard()).toBe("Difference 4 of 4, back to the last");
    // The AI's tab has no row for "Nota preliminar" (no unit of it holds that text): it counts
    // its own three, never skipping a number (S2).
    await openAiTab();
    expect(selectedTitle()).toContain("Capítulo I — Preliminares");
    await click(button("Next difference")!);
    await settle();
    expect(selectedTitle()).toContain("Capítulo IV");
    expect(navigator().getAttribute("data-position")).toBe("2");
    expect(navigator().getAttribute("data-walk")).toBe("3");
    expect(compareLine()).toContain("Difference 2 of 3 in this tab (4 in all): The AI splits");
    expect(await heard()).toBe("Difference 2 of 3 in this tab");
  });

  it("restores each reading's own start: the AI's in its tab, the automatic one by name", async () => {
    await renderEditor();
    await askAndSend();
    expect(button("Restore the automatic reading")).toBeTruthy();
    await openAiTab();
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
      }),
      request: sertoesAiReadingSeveral()
    });
    await askAndSend();
    expect(
      (called("ingestion.requestStructureReading")[0]!.args as { origin: unknown }).origin
    ).toEqual({ kind: "stored", structureId: "00000000-0000-4000-8000-000000000302" });
    expect(tab("auto")?.textContent).toContain("Current·10 chapters");
    expect(rowNamed("Nota preliminar").textContent).toContain("the AI leaves it out");
    expect(
      dom.document.getElementById(button("Finish later")!.getAttribute("aria-describedby")!)
        ?.textContent
    ).toBe("“Finish later” keeps only the current reading; the AI one is lost.");
    expect(footerText()).toContain("(current reading)");
    expect(button("Restore the current reading")).toBeTruthy();
  });

  it("shows a reopened draft kept from the AI's reading as read by the AI", async () => {
    await renderEditor({
      structure: sertoesKeptAiReading,
      reading: fileReading({
        origin: { kind: "stored", structureId: "00000000-0000-4000-8000-000000000302" },
        current: true
      })
    });
    // The bar says where it came from, then the quiet "Ask for another reading".
    expect(text()).toContain("The automatic reading of this document was not kept.");
    expect(trigger()?.textContent).toBe("Ask for another reading");
    expect(text()).toContain("saved structure, read by the AI (gpt-5.6-luna)");
    expect(text()).not.toContain("structure detected by the headings");
    expect(button("Restore saved version")).toBeTruthy();
    expect(footerText()).toContain("(the AI’s reading)");
    const place = dom.document.querySelector("[data-structure-place]")!;
    expect(place.getAttribute("data-read-by")).toBe("ai");
    expect(place.getAttribute("data-model")).toBe("gpt-5.6-luna");
  });

  it("says an identical reading is identical, offers no choice, and can be asked again", async () => {
    await renderEditor({ request: sertoesSameReading() });
    await askAndSend();
    expect(tab("ai")).toBeNull();
    const sentence =
      "The AI arrived at the same division: 10 chapters, at the same places and with the same titles. The automatic reading stays.";
    expect(text()).toContain(sentence);
    expect(await heard()).toBe(sentence);
    expect(text()).toContain("structure detected by the headings");
    await click(trigger()!);
    await settle();
    expect(trigger()?.getAttribute("aria-expanded")).toBe("true");
    expect(sendButton()).toBeTruthy();
  });

  it("asks before a new reading replaces an AI tab the person edited", async () => {
    await renderEditor({ request: () => sertoesAiReadingSeveral() });
    await askAndSend();
    await openAiTab();
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    await click(trigger()!);
    await settle();
    await click(sendButton());
    await settle();
    // Nothing is sent until the person agrees.
    expect(called("ingestion.requestStructureReading")).toHaveLength(1);
    expect(text()).toContain("Replace the AI’s reading?");
    await click(dialogButton("Ask for another reading")!);
    await settle();
    expect(called("ingestion.requestStructureReading")).toHaveLength(2);
    // The new reading took the AI tab's place, without the edit.
    expect(summary()).toBe("9 chapters to create · 1 skipped");
  });
});

describe("cancelling and leaving", () => {
  it("cancels a reading under way, back to the offer, and drops its late answer", async () => {
    const answer = deferred<StructureReadingResult>();
    await renderEditor({ request: () => answer.promise });
    await askAndSend();
    expect(text()).toContain("The AI is reading the structure…");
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
  it("says a failed call in words, keeps the structure and asks again from the disclosure", async () => {
    let answer: StructureReadingResult = { ok: false, reason: "call_failed", usage: null };
    const onOpenSetting = vi.fn();
    await renderEditor({ request: () => answer, reading: fileReading({ onOpenSetting }) });
    await askAndSend();
    expect(text()).toContain(
      "Could not reach the AI (gpt-5.6-luna). Your structure did not change."
    );
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    expect(tab("ai")).toBeNull();
    await click(button("Change model")!);
    expect(onOpenSetting).toHaveBeenCalledWith(structureReaderAddress);
    answer = sertoesAiReading();
    await click(button("Try again")!);
    await settle();
    // Asking again shows the estimate again before it sends.
    expect(text()).toContain("Who reads");
    await click(sendButton());
    await settle();
    expect(tab("ai")).toBeTruthy();
  });

  it.each([
    [
      "invalid_answer",
      "The AI answered in a format Memora cannot use. Your structure did not change."
    ],
    ["no_units", "The AI brought no usable divisions. Your structure did not change."],
    ["invalid_tree", "The AI brought no usable divisions. Your structure did not change."]
  ] as const)("says %s in the person's words", async (reason, words) => {
    await renderEditor({ request: { ok: false, reason, usage: null } });
    await askAndSend();
    expect(text()).toContain(words);
    expect(button("Try again")).toBeTruthy();
  });

  it("points a lost outline placeholder at the instructions", async () => {
    const onOpenSetting = vi.fn();
    await renderEditor({
      request: { ok: false, reason: "prompt_invalid", usage: null },
      reading: fileReading({ onOpenSetting })
    });
    await askAndSend();
    expect(text()).toContain(
      "The Structure reading instructions were edited and no longer say where the outline goes."
    );
    await click(button("Open the instructions")!);
    expect(onOpenSetting).toHaveBeenCalledWith(promptsAddress);
  });

  it("says why it is unavailable in one quiet line, with the way to fix it where there is one", async () => {
    const onOpenSetting = vi.fn();
    await renderEditor({
      describe: { available: false, reason: "no_writer", reader: null },
      reading: fileReading({ onOpenSetting })
    });
    const line = dom.document.querySelector('[data-ai-reading="unavailable"]')!;
    expect(line.textContent).toBe(
      "The AI cannot read the structure: no model chosen. Choose a model"
    );
    expect(line.querySelector("strong, .font-semibold")).toBeNull();
    expect(button("Ask the AI for its reading")).toBeUndefined();
    await click(button("Choose a model")!);
    expect(onOpenSetting).toHaveBeenCalledWith(structureReaderAddress);
  });

  it.each([
    ["oversized", "this document’s outline is too long. Go on with the automatic reading."],
    ["plan_without_ai", "the import mode you chose uses no AI."],
    ["no_evidence", "this document has no outline and no lines that look like headings."],
    ["structure_not_editable", "this structure is already confirmed and no longer changes."]
  ] as const)("says %s without a link it cannot offer", async (reason, words) => {
    await renderEditor({
      describe: { available: false, reason, reader: null },
      reading: fileReading({ onOpenSetting: vi.fn() })
    });
    expect(text()).toContain(`The AI cannot read the structure: ${words}`);
    expect(button("Choose a model")).toBeUndefined();
  });

  it("hides the offer for a kind it does not read, and offers nothing without a reading", async () => {
    await renderEditor({
      describe: { available: false, reason: "unsupported_kind", reader: null }
    });
    expect(text()).not.toContain("The AI cannot");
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

describe("differences in words, and where they are", () => {
  it("tags a join by what happened on both sides, and names the other reading's rows", async () => {
    await renderEditor({ request: sertoesAiReadingOf("merge") });
    await askAndSend();
    expect(dom.document.querySelector("[data-reading-compare]")?.textContent).toBe(
      "The readings differ at 1 point: the AI joins “O sertanejo” and “Antônio Conselheiro” into “O sertanejo e o Conselheiro”. Go to the difference⌘G"
    );
    dom.key(rowNamed("O homem"), "ArrowRight");
    await settle();
    expect(differenceOf("O sertanejo")).toBe("aiJoins");
    expect(differenceOf("Antônio Conselheiro")).toBe("aiJoins");
    await openAiTab();
    expect(rowNamed("O sertanejo e o Conselheiro").textContent).toContain("joins 2");
    // The AI tab's tags carry the AI's glyph (never colour alone: the words say it too).
    expect(
      rowNamed("O sertanejo e o Conselheiro").querySelector("[data-reading-difference] svg")
    ).toBeTruthy();
  });

  it("offers “Go to the difference” for one point the sentence cannot name", async () => {
    await renderEditor({ request: sertoesAiReadingOf("parts") });
    await askAndSend();
    // Only the parts differ: both tabs stay, and the sentence says so.
    expect(tab("ai")).toBeTruthy();
    const compare = dom.document.querySelector("[data-reading-compare]")!;
    expect(compare.textContent).toContain(
      "The AI groups the chapters into other parts; the chapters are the same."
    );
    expect(compare.getAttribute("data-points")).toBe("1");
    expect(compare.hasAttribute("data-kind")).toBe(false);
    expect(button("Next difference")).toBeUndefined();
    expect(rows().some((row) => row.textContent?.includes("O sertanejo"))).toBe(false);
    // The folded part says, on its own row and in the same tag family, that it holds it (S3).
    const holder = rowNamed("O homem").querySelector('[data-reading-difference="inside"]');
    expect(holder?.textContent).toBe("1 difference inside");
    await click(dom.document.querySelector("[data-show-difference]")!);
    await settle();
    // It unfolds the part, chooses the first row and marks every row of the point.
    expect(selectedTitle()).toContain("O sertanejo");
    expect(differenceOf("O sertanejo")).toBe("aiMoves");
    expect(rowNamed("Antônio Conselheiro").hasAttribute("data-difference-group")).toBe(true);
  });

  it("says another title beside its tag, whole and wrapping, so no mouse is needed to read it", async () => {
    await renderEditor({ request: sertoesAiReadingOf("retitle") });
    await askAndSend();
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    const other = rowNamed("Preliminares").querySelector("[data-difference-other]")!;
    expect(other.textContent).toBe("AI: “Capítulo I — Preliminares”");
    expect(other.className).not.toContain("truncate");
    // Read with its row: no tooltip holds it, and it takes no focus of its own.
    expect(other.closest("[data-state]")).toBeNull();
    expect(other.hasAttribute("tabindex")).toBe(false);
    expect(rowNamed("Preliminares").textContent).toContain("AI: “Capítulo I — Preliminares”");
    await openAiTab();
    expect(
      rowNamed("Capítulo I — Preliminares").querySelector("[data-difference-other]")?.textContent
    ).toBe("Automatic: “Preliminares”");
  });

  it.each([
    ["keeps the chosen row in place on screen when the arrival grows the block above it", 120, 64],
    [
      "never scrolls the page's head (place line and title) off screen to keep the row in place (S12)",
      40,
      40
    ]
  ] as const)("%s", async (_name, titleTop, expected) => {
    const answer = deferred<StructureReadingResult>();
    await renderEditor({ request: () => answer.promise });
    await askAndSend();
    const row = rowNamed("Nota preliminar");
    const viewport = row.closest<HTMLElement>("[data-radix-scroll-area-viewport]")!;
    let scrolled = 0;
    Object.defineProperty(viewport, "scrollTop", {
      configurable: true,
      get: () => scrolled,
      set: (value: number) => void (scrolled = value)
    });
    viewport.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
    // The page's head: the block that holds the place line and the title.
    const title = dom.document.querySelector("h1")!.parentElement!.parentElement!;
    title.getBoundingClientRect = () => ({ top: titleTop }) as DOMRect;
    // Before the arrival the row is 200px down; after it, the new lines push it 64px lower.
    let top = 200;
    row.getBoundingClientRect = () => ({ top }) as DOMRect;
    await dom.act(async () => {
      answer.resolve(sertoesAiReading());
      await Promise.resolve();
      top = 264;
    });
    await settle();
    expect(tab("ai")).toBeTruthy();
    expect(scrolled).toBe(expected);
  });

  it("says a reading asked from the AI tab arrived in the open tab, with no “new” mark", async () => {
    await renderEditor({ request: () => sertoesAiReading() });
    await askAndSend();
    await openAiTab();
    await click(trigger()!);
    await settle();
    await click(sendButton());
    await settle();
    expect(await heard()).toBe("New AI reading in this tab: 11 chapters.");
    expect(dom.document.querySelector("[data-ai-reading-arrived]")?.textContent).toBe(
      "New AI reading in this tab: 11 chapters."
    );
    expect(tab("ai")?.querySelector("[data-reading-tab-new]")).toBeNull();
  });
});

describe("choosing point by point", () => {
  const compareLine = () => dom.document.querySelector("[data-reading-compare]")!;
  const takeLink = () =>
    dom.document.querySelector<HTMLButtonElement>("[data-reading-compare] [data-reading-take]");
  const placeText = () =>
    dom.document.querySelector("[data-structure-place]")?.parentElement?.textContent ?? "";
  const footerStatus = () =>
    dom.document.querySelector("footer [role='status']")?.textContent ?? "";
  const takenMark = (title: string) => rowNamed(title).querySelector("[data-reading-taken]");
  const refusal = () => dom.document.querySelector("[data-reading-take-refused]");

  async function stepTo(title: string) {
    for (let step = 0; step < 6 && !selectedTitle().includes(title); step += 1) {
      dom.key(focused() ?? rows()[0]!, "g", { metaKey: true });
      await settle();
    }
    expect(selectedTitle()).toContain(title);
  }

  it("takes the AI's split into the automatic tab from the line, as one edit ⌘Z undoes", async () => {
    await renderEditor({ request: sertoesAiReadingSeveral() });
    await askAndSend();
    // Before a step, no difference is chosen ("Nota preliminar" is, but the take is offered only
    // at the difference the chosen row is in: here, that one).
    await stepTo("Capítulos IV e V");
    const link = takeLink()!;
    expect(link.textContent).toBe("Split like the AI");
    expect(link.getAttribute("data-kind")).toBe("split");
    expect(link.getAttribute("data-from")).toBe("ai");
    expect(link.getAttribute("aria-keyshortcuts")).toBe("Meta+J");
    expect(text()).toContain("takes the other reading’s version");
    // The selected row's strip offers the same action, set apart from the edits, first.
    const strip = dom.document.querySelector<HTMLButtonElement>(
      "[role='group'] [data-reading-take-group] [data-reading-take]"
    );
    // Short in the strip ("Like the AI"), so it keeps one line; its name says the whole action.
    expect(strip?.textContent).toBe("Like the AI⌘J");
    expect(strip?.getAttribute("aria-label")).toBe("Split like the AI");
    expect(
      strip?.closest("[role='group']")?.firstElementChild?.hasAttribute("data-reading-take-group")
    ).toBe(true);
    await click(link);
    await settle();
    // The point is no longer a difference: its tag gone, the count down, the rows the AI's.
    expect(compareLine().getAttribute("data-points")).toBe("3");
    expect(rowNamed("Capítulo IV")).toBeTruthy();
    expect(rowNamed("Capítulo V — A seca")).toBeTruthy();
    expect(rows().some((row) => row.textContent?.includes("Capítulos IV e V"))).toBe(false);
    expect(differenceOf("Capítulo IV")).toBeUndefined();
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    // The footer's notice says what happened and what is left, with its undo; its status line is
    // what is read out, so the live region does not say it again. The focus is on the row that
    // now holds the point.
    const said = "Split like the AI: “Capítulo IV” and “Capítulo V — A seca”. 3 differences left.";
    expect(footerStatus()).toContain(said);
    expect(footerStatus()).toContain("Undo");
    expect(await heard()).not.toContain("Split like the AI");
    expect(focused()?.textContent).toContain("Capítulo IV");
    // Both rows show, quietly, that they came from the AI's reading.
    for (const title of ["Capítulo IV", "Capítulo V — A seca"]) {
      expect(takenMark(title)?.getAttribute("data-reading-taken")).toBe("ai");
      expect(takenMark(title)?.textContent).toBe("· brought from the AI");
    }
    expect(takenMark("A terra")).toBeNull();
    // The arrival line and "new" have done their part: the tab holds a point of the AI's now.
    expect(text()).not.toContain("Compare in the AI tab");
    expect(tab("ai")?.textContent).not.toContain("new");
    // ⌘Z gives the tab back, and the focus stays on a row of the tree: the keys go on working.
    dom.key(focused()!, "z", { metaKey: true });
    await settle();
    expect(await heard()).not.toContain("Split like the AI");
    expect(focused()?.getAttribute("role")).toBe("treeitem");
    expect(focused()?.textContent).toContain("Capítulos IV e V");
    expect(compareLine().getAttribute("data-points")).toBe("4");
    dom.key(focused()!, "z", { metaKey: true, shiftKey: true });
    await settle();
    await heard();
    expect(focused()?.getAttribute("role")).toBe("treeitem");
    expect(focused()?.textContent).toContain("Capítulo IV");
    expect(compareLine().getAttribute("data-points")).toBe("3");
    dom.key(focused()!, "g", { metaKey: true });
    await settle();
    expect(focused()?.getAttribute("role")).toBe("treeitem");
    expect(compareLine().querySelector("[data-difference-position]")).toBeTruthy();
    await click(rowNamed("Capítulo IV"));
    await settle();
    // The place line and the footer say the automatic reading holds one point of the AI's.
    expect(placeText()).toContain("structure detected by the headings, with 1 point from the AI");
    expect(footerText()).toContain("(automatic reading, with 1 point from the AI)");
    expect(footerText()).toContain(
      "“Finish later” keeps the automatic reading with the point from the AI; the rest of the AI reading is lost."
    );
    // The AI's tab is untouched, and its own tags for that point are gone too.
    await openAiTab();
    expect(summary()).toBe("9 chapters to create · 1 skipped");
    expect(differenceOf("Capítulo IV")).toBeUndefined();
    expect(compareLine().getAttribute("data-points")).toBe("3");
    dom.key(tab("ai")!, "ArrowLeft");
    await settle();
    // ⌘Z undoes the take, like any edit of the tab.
    dom.key(rowNamed("Capítulo IV"), "z", { metaKey: true });
    await settle();
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    expect(compareLine().getAttribute("data-points")).toBe("4");
    expect(footerText()).toContain("(automatic reading)");
    expect(footerText()).not.toContain("point from the AI");
  });

  it("takes the automatic version into the AI's tab with ⌘J, never while typing, and imports the mix", async () => {
    const { onImport } = await renderEditor();
    await askAndSend();
    await openAiTab();
    await click(rowNamed("Capítulo IV"));
    await settle();
    expect(takeLink()?.textContent).toBe("Join like the automatic reading");
    expect(takeLink()?.getAttribute("data-from")).toBe("first");
    // While a title is typed, ⌘J does nothing.
    dom.key(rowNamed("Capítulo IV"), "Enter");
    await settle();
    const field = dom.document.querySelector<HTMLInputElement>("[role='treeitem'] input")!;
    dom.key(field, "j", { metaKey: true });
    await settle();
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    dom.key(field, "Escape");
    await settle();
    dom.key(rowNamed("Capítulo IV"), "j", { metaKey: true });
    await settle();
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    expect(compareLine().getAttribute("data-points")).toBe("0");
    expect(compareLine().textContent).toContain("The readings no longer differ.");
    expect(footerStatus()).toContain(
      "Joined like the automatic reading: “Capítulos IV e V”. No differences left."
    );
    expect(footerText()).toContain("(the AI’s reading, with 1 point from the automatic reading)");
    expect(footerText()).toContain(
      "“Finish later” keeps the AI reading with the point from the automatic one; the rest of the automatic reading is lost."
    );
    expect(takenMark("Capítulos IV e V")?.textContent).toBe("· brought from the automatic reading");
    // The import takes the open tab as it stands: the AI's reading with the automatic pair, which
    // keeps the detector's evidence and says where it came from.
    await click(button("Import 10 chapters")!);
    const imported = onImport.mock.calls[0]![0] as Division[];
    const pair = imported.find((item) => item.title === "Capítulos IV e V")!;
    expect(pair.evidence.some((item) => item.kind === "ai-proposal")).toBe(false);
    expect(pair.evidence.at(-1)).toMatchObject({ kind: "reading-take", source: "first" });
    expect(new Set(imported.map((item) => item.id)).size).toBe(imported.length);
  });

  it("takes from the row's own strip, and ⌘G goes on from there", async () => {
    await renderEditor({ request: sertoesAiReadingSeveral() });
    await askAndSend();
    await stepTo("O sertanejo");
    const strip = dom.document.querySelector<HTMLButtonElement>(
      "[role='group'] [data-reading-take]"
    )!;
    expect(strip.getAttribute("aria-label")).toBe("Join like the AI");
    expect(strip.getAttribute("data-kind")).toBe("join");
    await click(strip);
    await settle();
    expect(selectedTitle()).toContain("O sertanejo e o Conselheiro");
    expect(compareLine().getAttribute("data-points")).toBe("3");
    dom.key(rowNamed("O sertanejo e o Conselheiro"), "g", { metaKey: true });
    await settle();
    // The walk goes round to the first difference: the join is no longer one.
    expect(selectedTitle()).toContain("Nota preliminar");
  });

  it("includes like the row's own “Include”: the overlap it makes is the editor's own problem", async () => {
    await renderEditor({ request: sertoesAiReadingOf("skipOverlap") });
    await askAndSend();
    await openAiTab();
    await click(rowNamed("Nota preliminar"));
    await settle();
    expect(takeLink()?.textContent).toBe("Include like the automatic reading");
    expect(refusal()).toBeNull();
    dom.key(rowNamed("Nota preliminar"), "j", { metaKey: true });
    await settle();
    // Taken, never refused: the footer says what the take did and the problem it made, in one
    // line, with "Show" and the take's own undo; the folded part holding the problem row says so.
    expect(footerStatus()).toContain(
      "Included like the automatic reading: “Nota preliminar”. That made 1 problem."
    );
    expect(footerStatus()).toContain("Undo");
    expect(rowNamed("A terra").querySelector("[data-problem-inside]")?.textContent).toBe(
      "A problem inside this part"
    );
    await click(
      [...dom.document.querySelectorAll("footer button")].find(
        (item) => item.textContent === "Show"
      )!
    );
    await settle();
    expect(text()).toContain("inside “Nota preliminar”");
  });

  it("keeps the focus on a tree row when the footer's “Undo” undoes a take", async () => {
    await renderEditor({ request: sertoesAiReadingOf("retitle") });
    await askAndSend();
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    await click(rowNamed("Preliminares"));
    await settle();
    dom.key(rowNamed("Preliminares"), "j", { metaKey: true });
    await settle();
    await heard();
    const undoLink = [...dom.document.querySelectorAll("footer [role='status'] button")].find(
      (item) => item.textContent?.startsWith("Undo")
    )!;
    dom.focus(undoLink as HTMLElement);
    await click(undoLink);
    await settle();
    await heard();
    // Undone: the AI's title is a difference again, and the focus is on the row, not the page.
    expect(compareLine().getAttribute("data-points")).toBe("1");
    expect(focused()?.getAttribute("role")).toBe("treeitem");
    expect(focused()?.textContent).toContain("Preliminares");
    // ⌘G still answers from there (the one difference, said in the live region).
    dom.key(focused()!, "g", { metaKey: true });
    await settle();
    expect(await heard()).toContain("1 of 1");
    expect(focused()?.getAttribute("role")).toBe("treeitem");
  });

  it("says, at a point that mixes changes, that it is adjusted by hand: in the line and by ⌘J", async () => {
    await renderEditor({ request: sertoesAiReadingOf("otherStart") });
    await askAndSend();
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    // Renamed here, "Capítulo III" now differs from the AI's in its title and in its start.
    dom.key(rowNamed("Capítulo III"), "Enter");
    await settle();
    const field = dom.document.querySelector<HTMLInputElement>("[role='treeitem'] input")!;
    field.value = "Capítulo III — o clima";
    dom.key(field, "Enter");
    await settle();
    await click(rowNamed("Capítulo III — o clima"));
    await settle();
    const said = "Here the readings differ in more than one way: adjust by hand.";
    expect(takeLink()).toBeNull();
    expect(refusal()?.textContent).toBe(said);
    expect(
      dom.document.querySelector("[role='group'] [data-reading-take-refused-short]")?.textContent
    ).toBe("Adjust by hand");
    dom.key(rowNamed("Capítulo III — o clima"), "j", { metaKey: true });
    await settle();
    expect(footerStatus()).toContain(said);
    expect(footerStatus()).not.toContain("Go to the difference");
  });

  it("offers a take only at the chosen row's point; away from it ⌘J says how to get there", async () => {
    await renderEditor({ request: sertoesAiReadingOf("merge") });
    await askAndSend();
    // The one point is named with the count, and its version is not offered from here.
    expect(compareLine().textContent).toContain("The readings differ at 1 point: the AI joins");
    expect(takeLink()).toBeNull();
    const before = summary();
    dom.key(rows()[0]!, "j", { metaKey: true });
    await settle();
    expect(summary()).toBe(before);
    expect(footerStatus()).toContain("Go to the difference with ⌘G to use ⌘J.");
    // ⌘G goes there; the take is offered, its sentence and tooltip name the title it makes.
    dom.key(rows()[0]!, "g", { metaKey: true });
    await settle();
    expect(selectedTitle()).toContain("O sertanejo");
    expect(takeLink()?.textContent).toBe("Join like the AI");
    expect(compareLine().textContent).toContain("into “O sertanejo e o Conselheiro”");
    expect(footerStatus()).not.toContain("Go to the difference");
  });

  it("says why a take cannot be made, in the line and in the row's strip, and offers none", async () => {
    // The AI puts "O sertanejo" and "Antônio Conselheiro" in "Segunda parte", inside "Livro II":
    // this tab has neither part, so the chapters cannot go where the AI puts them.
    const same = sertoesSameReading();
    const homem = same.divisions.find((item) => item.title === "O homem")!;
    const book = { ...homem, id: "00000000-0000-4000-8000-000000000998", title: "Livro II" };
    const second = {
      ...homem,
      id: "00000000-0000-4000-8000-000000000999",
      title: "Segunda parte",
      parentId: book.id,
      level: homem.level + 1
    };
    const request = {
      ...same,
      divisions: same.divisions.flatMap((item) =>
        item === homem
          ? [book, second]
          : item.parentId === homem.id
            ? [{ ...item, parentId: second.id, level: item.level + 1 }]
            : [item]
      )
    };
    const structure = sertoesStructure;
    await renderEditor({ request, structure });
    await askAndSend();
    dom.key(rows()[0]!, "g", { metaKey: true });
    await settle();
    expect(takeLink()).toBeNull();
    expect(dom.document.querySelector("[data-reading-take]")).toBeNull();
    const said =
      "On the other reading, “O sertanejo” sits in “Livro II”, a part this tab doesn’t have: to have it so, import the other reading.";
    expect(refusal()?.textContent).toBe(said);
    expect(compareLine().contains(refusal())).toBe(true);
    expect(
      dom.document.querySelector("[role='group'] [data-reading-take-refused-short]")?.textContent
    ).toBe("Part “Livro II” is missing");
    const before = summary();
    dom.key(focused()!, "j", { metaKey: true });
    await settle();
    expect(await heard()).toBe(said);
    expect(summary()).toBe(before);
  });

  it("stops counting a take once its row differs again: included back, or renamed", async () => {
    const { onImport } = await renderEditor({ request: sertoesAiReadingOf("skip") });
    await askAndSend();
    await click(rowNamed("Nota preliminar"));
    await settle();
    expect(takeLink()?.textContent).toBe("Skip like the AI");
    dom.key(rowNamed("Nota preliminar"), "j", { metaKey: true });
    await settle();
    expect(footerText()).toContain("with 1 point from the AI");
    expect(takenMark("Nota preliminar")).toBeTruthy();
    // Space includes it again: the automatic version, the difference back, no point taken.
    dom.key(rowNamed("Nota preliminar"), " ");
    await settle();
    expect(compareLine().getAttribute("data-points")).toBe("1");
    expect(footerText()).not.toContain("point from the AI");
    expect(placeText()).not.toContain("point from the AI");
    expect(takenMark("Nota preliminar")).toBeNull();
    expect(footerText()).toContain("“Finish later” keeps only the automatic reading");
    // Saved or imported, the take that no longer holds leaves no evidence behind.
    await click(button("Import")!);
    const imported = onImport.mock.calls[0]![0] as Division[];
    expect(evidenceKinds(imported).has("reading-take")).toBe(false);
  });

  it("stops counting a title taken from the AI once the row is renamed", async () => {
    await renderEditor({ request: sertoesAiReadingOf("retitle") });
    await askAndSend();
    dom.key(rowNamed("A terra"), "ArrowRight");
    await settle();
    await click(rowNamed("Preliminares"));
    await settle();
    expect(takeLink()?.textContent).toBe("Rename like the AI");
    // Press Enter before the focus requested by the take reaches the row.
    const frames: FrameRequestCallback[] = [];
    const frame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => frames.push(cb));
    try {
      dom.key(rowNamed("Preliminares"), "j", { metaKey: true });
      await settle();
      expect(footerText()).toContain("with 1 point from the AI");
      dom.key(rowNamed("Capítulo I — Preliminares"), "Enter");
      await settle();
    } finally {
      frame.mockRestore();
    }
    expect(frames.length).toBeGreaterThan(0);
    await dom.act(() => frames.forEach((cb) => cb(performance.now())));
    const field = dom.document.querySelector<HTMLInputElement>("[role='treeitem'] input")!;
    expect(field).not.toBeNull();
    expect(focused() === field).toBe(true);
    field.value = "Preliminares de Os sertões";
    dom.key(field, "Enter");
    await settle();
    expect(footerText()).not.toContain("point from the AI");
    expect(takenMark("Preliminares de Os sertões")).toBeNull();
  });
});

describe("edits never lost silently", () => {
  async function editDuringReading(second: () => unknown) {
    const later = deferred<unknown>();
    const answers: Array<() => unknown> = [() => sertoesAiReading(), () => later.promise];
    await renderEditor({ request: () => answers.shift()!(), structure: sertoesStructure });
    await askAndSend();
    await openAiTab();
    await click(trigger()!);
    await settle();
    await click(sendButton());
    await settle();
    expect(called("ingestion.requestStructureReading")).toHaveLength(2);
    // While it reads, the person edits the AI tab, from the tree.
    dom.focus(rowNamed("Capítulo III"));
    dom.key(rowNamed("Capítulo III"), " ");
    await settle();
    expect(summary()).toBe("10 chapters to create · 2 skipped");
    await dom.act(async () => later.resolve(second()));
    await settle();
  }

  const postponedLine = () =>
    dom.document.querySelector<HTMLElement>("[data-ai-reading-postponed]");
  const anyDialog = () => dom.document.querySelector("[role='alertdialog'], [role='dialog']");

  it("keeps a reading that arrives over an edit aside, in a line, and drops nothing unasked (M4)", async () => {
    await editDuringReading(() => sertoesAiReadingSeveral());
    // No dialog opens by itself: a line in the bar says it, and the live region too.
    expect(anyDialog()).toBeNull();
    expect(postponedLine()?.textContent).toContain("New AI reading ready, kept aside.");
    expect(await heard()).toBe("New AI reading ready, kept aside.");
    // The focus stays in the tree, where the person was editing.
    expect(focused()?.getAttribute("role")).toBe("treeitem");
    // Esc decides nothing: the reading waits until one of the two actions.
    dom.key(focused()!, "Escape");
    await settle();
    expect(postponedLine()).toBeTruthy();
    expect(summary()).toBe("10 chapters to create · 2 skipped");
    // While it waits, nothing asks over it.
    expect(trigger()).toBeNull();
    await click(button("Discard")!);
    await settle();
    expect(postponedLine()).toBeNull();
    expect(summary()).toBe("10 chapters to create · 2 skipped");
    expect(await heard()).toBe("New reading discarded; the AI tab stayed as it was.");
    expect(trigger()?.textContent).toBe("Ask for another reading");
  });

  it("replaces the edited AI tab only on “Replace the AI tab”", async () => {
    await editDuringReading(() => sertoesAiReadingSeveral());
    expect(summary()).toBe("10 chapters to create · 2 skipped");
    await click(button("Replace the AI tab")!);
    await settle();
    expect(postponedLine()).toBeNull();
    expect(summary()).toBe("9 chapters to create · 1 skipped");
  });

  it("keeps a title being typed in the AI tab when a reading arrives, and counts it as an edit (M3)", async () => {
    const later = deferred<unknown>();
    const answers: Array<() => unknown> = [() => sertoesAiReading(), () => later.promise];
    await renderEditor({ request: () => answers.shift()!(), structure: sertoesStructure });
    await askAndSend();
    await openAiTab();
    await click(trigger()!);
    await settle();
    await click(sendButton());
    await settle();
    dom.key(rowNamed("Capítulo II"), "Enter");
    await settle();
    const field = dom.document.querySelector<HTMLInputElement>("[role='treeitem'] input")!;
    field.value = "Capítulo II — o clima";
    await dom.act(async () => later.resolve(sertoesAiReadingSeveral()));
    await settle();
    // The title is kept, and the new reading waits beside the tab instead of taking it.
    expect(rows().some((row) => row.textContent?.includes("Capítulo II — o clima"))).toBe(true);
    expect(postponedLine()).toBeTruthy();
    await click(button("Discard")!);
    await settle();
    expect(rows().some((row) => row.textContent?.includes("Capítulo II — o clima"))).toBe(true);
  });

  it("keeps an earlier, different AI tab when a new reading is the same as the first one (M2)", async () => {
    const answers: StructureReadingResult[] = [sertoesAiReading(), sertoesSameReading()];
    await renderEditor({ request: () => answers.shift()!, structure: sertoesStructure });
    await askAndSend();
    expect(tab("ai")).toBeTruthy();
    await click(trigger()!);
    await settle();
    await click(sendButton());
    await settle();
    const said =
      "The new AI reading is the same as the automatic one; the AI tab keeps the earlier reading.";
    expect(tab("ai")).toBeTruthy();
    expect(tab("ai")?.textContent).toContain("11 chapters");
    expect(dom.document.querySelector("[data-ai-reading-notice]")?.textContent).toBe(said);
    expect(await heard()).toBe(said);
  });

  it("keeps the AI tab too when the postponed reading is the same as the first one", async () => {
    await editDuringReading(() => sertoesSameReading());
    expect(tab("ai")).toBeTruthy();
    await click(button("Replace the AI tab")!);
    await settle();
    expect(tab("ai")).toBeTruthy();
    expect(summary()).toBe("10 chapters to create · 2 skipped");
    expect(dom.document.querySelector("[data-ai-reading-notice]")?.textContent).toContain(
      "the AI tab keeps the earlier reading"
    );
  });
});

describe("failures, focus and the live region", () => {
  it("says why the call failed when the provider's error says it", async () => {
    await renderEditor({
      request: { ok: false, reason: "call_failed", cause: "offline", usage: null }
    });
    await askAndSend();
    expect(text()).toContain(
      "The AI (gpt-5.6-luna) did not answer: this Mac is not connected to the internet. Your structure did not change."
    );
  });

  it("moves the focus to the line that says why when the offer turns unavailable while open", async () => {
    let unavailable = false;
    await renderEditor({
      describe: () =>
        unavailable
          ? { available: false, reason: "no_writer", reader: null }
          : readingDescription("subscription"),
      reading: fileReading({ onOpenSetting: vi.fn() })
    });
    unavailable = true;
    dom.focus(trigger()!);
    await click(trigger()!);
    await settle();
    expect(dom.document.querySelector('[data-ai-reading="unavailable"]')).toBeTruthy();
    expect(focused()?.textContent).toBe("Choose a model");
    expect(focused()).not.toBe(dom.document.body);
  });

  it("says a repeated message again: the live region is emptied before it is set", async () => {
    const answers: StructureReadingResult[] = [
      { ok: false, reason: "invalid_answer", usage: null },
      { ok: false, reason: "invalid_answer", usage: null }
    ];
    await renderEditor({ request: () => answers.shift()! });
    await askAndSend();
    const message = "The AI answered in a format Memora cannot use. Your structure did not change.";
    expect(await heard()).toBe(message);
    await click(button("Try again")!);
    await settle();
    await click(sendButton());
    await settle(1);
    // The same words again: emptied first, then said.
    expect(live()).toBe("");
    expect(await heard()).toBe(message);
  });

  it("clamps the AI's note to one line with “more” and “less”, named apart", async () => {
    // The DOM has no layout: the note's box says it is wider than it shows. The window is shared
    // by every test, so the measures go after this one.
    const proto = dom.window.HTMLElement.prototype;
    Object.defineProperty(proto, "scrollWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("truncate") ? 900 : 300;
      }
    });
    Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => 300 });
    onTestFinished(() => {
      Reflect.deleteProperty(proto, "scrollWidth");
      Reflect.deleteProperty(proto, "clientWidth");
    });
    await renderEditor();
    await askAndSend();
    const more = dom.document.querySelector<HTMLButtonElement>("[data-ai-reading-note-more]")!;
    expect(more.textContent).toBe("more");
    // Its name starts with the word it shows.
    expect(more.getAttribute("aria-label")).toBe("more: show the whole note");
    await click(more);
    await settle();
    const less = dom.document.querySelector<HTMLButtonElement>("[data-ai-reading-note-more]")!;
    expect(less.textContent).toBe("less");
    expect(less.getAttribute("aria-expanded")).toBe("true");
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
    expect(tab("auto")?.getAttribute("aria-selected")).toBe("true");
    await click(tab("ai")!);
    await settle();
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
