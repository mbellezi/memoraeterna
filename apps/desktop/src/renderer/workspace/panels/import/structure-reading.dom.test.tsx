// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../test-dom";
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
    // Open, the toggle is a heading-like row, not a second verb.
    expect(ask.getAttribute("aria-expanded")).toBe("true");
    expect(ask.textContent).toBe("AI reading");
    // Opening it checks again (a reader chosen in Settings meanwhile counts); still no AI call.
    expect(called("ingestion.describeStructureReading")).toHaveLength(2);
    expect(called("ingestion.requestStructureReading")).toHaveLength(0);
    const panel = dom.document.getElementById(ask.getAttribute("aria-controls")!)!;
    const terms = [...panel.querySelectorAll("dt")].map((term) => term.textContent);
    expect(terms).toEqual(["Who reads", "What leaves this Mac", "Cost"]);
    expect(panel.textContent).toContain("gpt-5.6-luna, at ChatGPT / Codex");
    expect(panel.textContent).toContain("(the same model as Quick writing)");
    expect(panel.textContent).toContain(
      "The file’s outline and the 214 lines that look like headings; never the running text."
    );
    expect(panel.textContent).toContain(
      "Covered by your subscription, with no per-use charge (at most 13K tokens)."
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
    expect(live()).toBe("AI reading ready: 11 chapters. Open the AI tab to compare.");
    expect(text()).toContain("structure detected by the headings");
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    // The sentence names the difference; the first tree tags its side of it at once.
    expect(text()).toContain(
      "Automatic: 10 chapters. AI: 11. The AI splits “Capítulos IV e V” in two (p. 79)."
    );
    expect(button("Next difference")).toBeUndefined();
    expect(rowNamed("Capítulos IV e V").textContent).toContain("different title");
    expect(text()).toContain("The AI’s note (medium confidence):");
    const note = dom.document.querySelector("q")!;
    expect(note.textContent).toBe(
      "O sumário do PDF separa os capítulos IV e V; a legenda da figura não é uma divisão."
    );
    // The note is in the content language it was asked in, never a hard-coded English.
    expect(note.getAttribute("lang")).toBe("pt-BR");
    expect(text()).toContain(
      "2 lines the AI pointed to do not exist in the document and were left out."
    );
    expect(text()).not.toContain("Índice das gravuras");
    await click(button("Show")!);
    expect(text()).toContain("Índice das gravuras");
    expect(button("Hide")?.getAttribute("aria-expanded")).toBe("true");
    // The offer stays, as "Ask for another reading".
    expect(button("Ask the AI for its reading")).toBeUndefined();
    expect(trigger()?.textContent).toBe("Ask for another reading");

    // The AI's tab: its own side tagged, its place line the AI's.
    await openAiTab();
    expect(summary()).toBe("11 chapters to create · 1 skipped");
    expect(rowNamed("Capítulo V — A seca").textContent).toContain("only in AI");
    expect(rowNamed("Capítulo IV").textContent).toContain("different title");
    expect(text()).toContain("structure read by the AI (gpt-5.6-luna)");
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

  it("sends with ⌘↵ inside the disclosure and never imports from there", async () => {
    const { onImport } = await renderEditor();
    await click(trigger()!);
    await settle();
    dom.key(trigger()!, "Enter", { metaKey: true });
    await settle();
    expect(called("ingestion.requestStructureReading")).toHaveLength(1);
    expect(onImport).not.toHaveBeenCalled();
    // Outside it, ⌘↵ still imports.
    dom.key(rowNamed("Preliminares"), "Enter", { metaKey: true });
    await settle();
    expect(onImport).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "per_token",
      "gpt-4.1, at OpenAI",
      "Up to $0.03 (at most 13K tokens).",
      "What leaves this Mac"
    ],
    [
      "per_token_unknown",
      "gpt-4.1, at OpenAI",
      "Memora does not know this model’s price; the request is at most 13K tokens.",
      "What leaves this Mac"
    ],
    ["local", "qwen3-8b-mlx, on this Mac", "None: it runs on this Mac.", "What the AI reads"]
  ] as const)("discloses a %s route's reader and cost", async (billing, who, cost, what) => {
    await renderEditor({ describe: readingDescription(billing) });
    await click(trigger()!);
    await settle();
    expect(text()).toContain(who);
    expect(text()).toContain(cost);
    expect(text()).toContain(what);
    // A reader chosen for the reading itself does not say it follows Quick writing.
    expect(text()).not.toContain("the same model as Quick writing");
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
    expect(text()).toContain("Less than $0.01 (at most 13K tokens).");
  });
});

describe("where the focus goes", () => {
  it("sends to “Cancel reading”, cancels back to the offer, and says each in the live region", async () => {
    await renderEditor({ request: () => new Promise(() => undefined) });
    await askAndSend();
    expect(focused()?.hasAttribute("data-ai-reading-cancel")).toBe(true);
    expect(live()).toBe("The AI is reading the outline and headings…");
    await click(button("Cancel reading")!);
    await settle();
    expect(focused()).toBe(trigger());
    expect(focused()?.textContent).toBe("Ask the AI for its reading");
    expect(live()).toBe("Reading cancelled.");
    // No line on screen carries a role of its own: the live region is the one voice.
    expect(dom.document.querySelectorAll("[data-ai-reading] [role='status']")).toHaveLength(0);
  });

  it("fails to “Ask again”, and asking again lands on the disclosure's send", async () => {
    await renderEditor({ request: { ok: false, reason: "call_failed", usage: null } });
    await askAndSend();
    expect(focused()?.textContent).toBe("Ask again");
    expect(live()).toBe("Could not reach the AI (gpt-5.6-luna). Your structure stays as it was.");
    await click(button("Ask again")!);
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
    expect(dom.document.getElementById(later.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Keeps the open reading; the other is not kept."
    );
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
    // A title now differs from the AI's: the row says so.
    expect(rowNamed("Preliminares — a terra").textContent).toContain("different title");
  });

  it("recomputes the tags as the person edits: a tag goes when its difference does", async () => {
    await renderEditor();
    await askAndSend();
    expect(rowNamed("Capítulos IV e V").textContent).toContain("different title");
    dom.key(rowNamed("Capítulos IV e V"), "Enter");
    await settle();
    const field = dom.document.querySelector<HTMLInputElement>("[role='treeitem'] input")!;
    field.value = "Capítulo IV";
    dom.key(field, "Enter");
    await settle();
    expect(rowNamed("Capítulo IV").textContent).not.toContain("different title");
    // The split is still a difference, said on the AI's side.
    await openAiTab();
    expect(rowNamed("Capítulo V — A seca").textContent).toContain("only in AI");
    expect(rowNamed("Capítulo IV").textContent).not.toContain("different title");
  });

  it("walks the differences of the open tab with “Next difference” and ⌘G, cycling", async () => {
    await renderEditor({ request: sertoesAiReadingSeveral() });
    await askAndSend();
    expect(text()).toContain("Automatic: 10 chapters. AI: 9. They differ at 4 points.");
    expect(rowNamed("Nota preliminar").textContent).toContain("only in automatic");
    expect(rowNamed("Antônio Conselheiro").textContent).toContain("only in automatic");
    const selectedTitle = () =>
      rows().find((row) => row.getAttribute("aria-selected") === "true")?.textContent ?? "";
    // From the first row, chosen when the review opened: the next point after it.
    expect(selectedTitle()).toContain("Nota preliminar");
    await click(button("Next difference")!);
    await settle();
    expect(selectedTitle()).toContain("Preliminares");
    const order = ["Capítulos IV e V", "O sertanejo", "Nota preliminar", "Preliminares"];
    for (const title of order) {
      dom.key(rowNamed("Nota preliminar"), "g", { metaKey: true });
      await settle();
      expect(selectedTitle()).toContain(title);
    }
    // ⌘⇧G goes back.
    dom.key(rowNamed("Nota preliminar"), "g", { metaKey: true, shiftKey: true });
    await settle();
    expect(selectedTitle()).toContain("Nota preliminar");
    // The AI's tab opens on its first difference; the next is its own next row.
    await openAiTab();
    expect(selectedTitle()).toContain("Capítulo I — Preliminares");
    await click(button("Next difference")!);
    await settle();
    expect(selectedTitle()).toContain("Capítulo IV");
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
    expect(text()).toContain("Current: 10 chapters.");
    expect(rowNamed("Nota preliminar").textContent).toContain("only in current");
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
    expect(text()).toContain("structure read by the AI (gpt-5.6-luna)");
    expect(text()).not.toContain("structure detected by the headings");
    expect(button("Restore the AI reading")).toBeTruthy();
  });

  it("says an identical reading is identical, offers no choice, and can be asked again", async () => {
    await renderEditor({ request: sertoesSameReading() });
    await askAndSend();
    expect(tab("ai")).toBeNull();
    const sentence =
      "The AI arrived at the same division: 10 chapters, at the same places and with the same titles. The automatic reading stays.";
    expect(text()).toContain(sentence);
    expect(live()).toBe(sentence);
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
    await click(button("Ask for a new reading")!);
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
  it("says a failed call in words, keeps the structure and asks again from the disclosure", async () => {
    let answer: StructureReadingResult = { ok: false, reason: "call_failed", usage: null };
    const onOpenSetting = vi.fn();
    await renderEditor({ request: () => answer, reading: fileReading({ onOpenSetting }) });
    await askAndSend();
    expect(text()).toContain(
      "Could not reach the AI (gpt-5.6-luna). Your structure stays as it was."
    );
    expect(summary()).toBe("10 chapters to create · 1 skipped");
    expect(tab("ai")).toBeNull();
    await click(button("Change model")!);
    expect(onOpenSetting).toHaveBeenCalledWith(structureReaderAddress);
    answer = sertoesAiReading();
    await click(button("Ask again")!);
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
      "The AI’s answer came in a form that could not be used. Your structure stays as it was."
    ],
    ["no_units", "The AI brought no usable divisions. Your structure stays as it was."],
    ["invalid_tree", "The AI brought no usable divisions. Your structure stays as it was."]
  ] as const)("says %s in the person's words", async (reason, words) => {
    await renderEditor({ request: { ok: false, reason, usage: null } });
    await askAndSend();
    expect(text()).toContain(words);
    expect(button("Ask again")).toBeTruthy();
  });

  it("points a lost outline placeholder at the instructions", async () => {
    const onOpenSetting = vi.fn();
    await renderEditor({
      request: { ok: false, reason: "prompt_invalid", usage: null },
      reading: fileReading({ onOpenSetting })
    });
    await askAndSend();
    expect(text()).toContain(
      "The Structure reading instructions were edited and lost the outline’s place."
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
    ["oversized", "this document’s outline is too long."],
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
