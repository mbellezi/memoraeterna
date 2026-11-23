// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../../lib/fake-app-events";
import { writerFixtures } from "../../../add/add-screen-fixtures";
import { ImportHost } from "../ImportHost";
import { typingField } from "./__fixtures__/textarea-dom";
import { composerSession } from "./composer-session";
import { noParentDraftKey, readDraft, removeDraft, writeDraft } from "./draft-store";
import { languageOffered } from "./part-context";
import { languageDeclined, readRecents, rememberContainer } from "./recents";
import { focusPartRow, workbenchStatus } from "./workbench-status";

// The row's focus after ⌘↵ is `focusPartRow`'s (its own tests follow the focus); here, which panel
// it is asked to look in.
vi.mock("./workbench-status", async (original) => ({
  ...(await original<typeof import("./workbench-status")>()),
  focusPartRow: vi.fn()
}));
import { fieldIn } from "./composer-ids";

/**
 * T239's part composer in a real DOM over a fake `window.app` (D47): `memora://import?parent=<id>`
 * filled in from its book, the "Herdado do livro" group, ⌘↵ back to the book, ⌘⇧↵ to the next
 * part, the sibling pre-check, no lookup on a part, one composer per draft key, the part's draft,
 * the language guess and a container that is gone.
 */

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
let dom: TestDom;
let calls: Array<{ path: string; args: unknown }>;
const storage = new Map<string, string>();

const book = "00000000-0000-4000-8000-0000000000b1";
const issue = "00000000-0000-4000-8000-0000000000c1";
const partId = (n: number) => `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
const savedId = "00000000-0000-4000-8000-0000000002aa";

beforeEach(() => {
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
  workbenchStatus.reset();
  languageOffered.clear();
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

const containerDetail = (
  id: string,
  type: "Book" | "PeriodicalIssue",
  overrides: Record<string, unknown> = {}
) => ({
  id,
  type,
  title: type === "Book" ? "Uma breve história do tempo" : "Quatro Cinco Um, nº 88",
  language: (overrides.language as string | undefined) ?? "pt-BR",
  updatedAt: "2026-11-21T10:00:00.000Z",
  parentSourceItemId: null,
  metadata: {
    descriptor: {
      type,
      title: type === "Book" ? "Uma breve história do tempo" : "Quatro Cinco Um, nº 88",
      language: (overrides.language as string | undefined) ?? "pt-BR",
      creators: [{ name: "Stephen Hawking", role: "author" }],
      publicationDate: "2015",
      tags: [],
      provenance: {},
      ...(type === "PeriodicalIssue" ? { publicationTitle: "Quatro Cinco Um" } : {}),
      ...((overrides.descriptor as Record<string, unknown> | undefined) ?? {})
    }
  }
});

const part = (n: number, number: string | null, title = `Capítulo ${n}`) => ({
  id: partId(n),
  title,
  type: "BookChapter",
  structurePosition: null,
  number,
  firstPage: null,
  noteCount: 0,
  processingStatus: "succeeded",
  createdAt: "2026-11-20T10:00:00.000Z",
  updatedAt: "2026-11-20T10:00:00.000Z"
});

const saved = (jobId: string | null = "00000000-0000-4000-8000-0000000003aa") => ({
  sourceItemId: savedId,
  documentId: null,
  ingestionRunId: null,
  jobId,
  batchId: null,
  structureId: null,
  requiresStructureReview: false,
  duplicate: false
});

function app(
  options: {
    container?: Record<string, unknown> | null;
    parts?: unknown[];
    extra?: Record<string, unknown>;
  } = {}
) {
  const container =
    options.container === undefined ? containerDetail(book, "Book") : options.container;
  installApp({
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: true, processingPresets: [] },
    "budget.estimateImport": { billing: "subscription" },
    "ingestion.findDuplicate": null,
    "ingestion.createManual": saved(),
    "ingestion.editSource": { sourceItemId: book, documentId: null, contentChanged: false },
    "knowledge.getSourceDetail": (id: string) =>
      container && id === (container as { id: string }).id
        ? container
        : id === partId(3)
          ? {
              ...containerDetail(partId(3), "Book"),
              metadata: { descriptor: { pages: { start: "41", end: "92" } } }
            }
          : null,
    "library.parts": { parts: options.parts ?? [part(1, "1"), part(2, "2"), part(3, "3")] },
    ...options.extra
  });
}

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
const called = (path: string) => calls.filter((call) => call.path === path);
const keyInText = (init: Record<string, unknown>) => {
  const field = byId("compose-text") as HTMLTextAreaElement;
  typingField(dom, field, 0);
  return dom.key(field, "Enter", init);
};
const save = () => keyInText({ metaKey: true });
const saveNext = () => keyInText({ metaKey: true, shiftKey: true });

async function open(parent = book, t = en) {
  const onOpen = vi.fn();
  const onState = vi.fn();
  await dom.render(
    <ImportHost
      t={t}
      address={`memora://import?parent=${parent}`}
      active
      onState={onState}
      onOpen={onOpen}
      portal={false}
    />
  );
  await settle(5);
  return { onOpen, onState };
}

describe("the part composer, filled in from its book (D47)", () => {
  it("prefills the kind, number, first page and the book's fields, and saves them with their provenance", async () => {
    app();
    const { onOpen } = await open();
    expect(text()).toContain("Chapter 4 of Uma breve história do tempo");
    expect(text()).toContain("Book chapter");
    const number = byId("part-number");
    expect(valueOf(number)).toBe("4");
    expect(number.getAttribute("aria-label")).toBe("Chapter number, 4");
    expect(valueOf(byId("part-pageStart"))).toBe("93");
    expect(text()).toContain("suggested");
    expect(text()).toContain("From the book: Stephen Hawking, 2015");
    // The title is the number's label until the text gives one.
    expect(valueOf(byId("compose-title"))).toBe("Chapter 4");
    await type(
      byId("compose-text"),
      "# Buracos negros\n\nHawking começa pela vida de uma estrela."
    );
    expect(valueOf(byId("compose-title"))).toBe("Buracos negros");
    save();
    await settle(6);
    const create = called("ingestion.createManual");
    expect(create).toHaveLength(1);
    expect(create[0]!.args).toMatchObject({
      descriptor: {
        type: "BookChapter",
        title: "Buracos negros",
        parentSourceItemId: book,
        chapterNumber: "4",
        pages: { start: "93" },
        creators: [{ name: "Stephen Hawking", role: "author" }],
        publicationDate: "2015",
        language: "pt-BR",
        provenance: {
          chapterNumber: { source: "extracted" },
          pageStart: { source: "extracted" },
          creators: { source: "extracted" },
          publicationDate: { source: "extracted" },
          language: { source: "extracted" },
          title: { source: "manual" }
        }
      }
    });
    // ⌘↵ goes back to the book, and the live region says the save and the run.
    expect(onOpen).toHaveBeenCalledWith(`memora://source/${book}`, { replace: true });
    expect(workbenchStatus.get().announcement?.text).toBe("Chapter 4 saved. Generating notes.");
    expect(readRecents()[0]).toMatchObject({ id: book, type: "Book", next: { number: "5" } });
    expect(readDraft(book)).toBeNull();
  });

  it("asks for the row in the panel the save started from, wherever the focus is when it ends", async () => {
    let release: () => void = () => undefined;
    app({
      extra: {
        "ingestion.createManual": () =>
          new Promise((done) => {
            release = () => done(saved());
          })
      }
    });
    await dom.render(
      <>
        <div data-panel-id="other">
          <button type="button" data-elsewhere="">
            elsewhere
          </button>
        </div>
        <div data-panel-id="composer">
          <ImportHost
            t={en}
            address={`memora://import?parent=${book}`}
            active
            onState={vi.fn()}
            onOpen={vi.fn()}
            portal={false}
          />
        </div>
      </>
    );
    await settle(5);
    await type(
      byId("compose-text"),
      "# Buracos negros\n\nHawking começa pela vida de uma estrela."
    );
    // The focus, as the browser holds it: in the composer's text when ⌘↵ is pressed.
    let current: Element | null = byId("compose-text");
    const own = Object.getOwnPropertyDescriptor(dom.document, "activeElement");
    Object.defineProperty(dom.document, "activeElement", {
      get: () => current,
      configurable: true
    });
    try {
      save();
      await settle(3);
      // While the save runs, the person moves to the other panel.
      current = dom.document.querySelector("[data-elsewhere]");
      release();
      await settle(4);
    } finally {
      if (own) Object.defineProperty(dom.document, "activeElement", own);
      else Reflect.deleteProperty(dom.document, "activeElement");
    }
    expect(vi.mocked(focusPartRow)).toHaveBeenCalledWith(savedId, 2000, undefined, "composer");
  });

  it("marks a typed field manual, and names the chip in Portuguese", async () => {
    app();
    await open(book, pt);
    expect(byId("part-number").getAttribute("aria-label")).toBe("Número do capítulo, 4");
    expect(text()).toContain("Capítulo 4 de Uma breve história do tempo");
    expect(text()).toContain("Herdado do livro: Stephen Hawking, 2015");
    await type(byId("part-number"), "IV");
    await type(byId("compose-text"), "Mudança\n\nFabiano, sinha Vitória.");
    save();
    await settle(6);
    expect(called("ingestion.createManual")[0]!.args).toMatchObject({
      descriptor: { chapterNumber: "IV", provenance: { chapterNumber: { source: "manual" } } }
    });
  });

  it("groups what the book gives under 'Herdado do livro', marked, in the Details sheet", async () => {
    app();
    await open(book, pt);
    await click(button("Alterar")!);
    await settle();
    const sheet = dom.document.querySelector('[data-part-group="inherited"]');
    expect(sheet?.textContent).toContain("Herdado do livro");
    expect(sheet?.querySelector('[aria-label="do livro"]'), "the book's mark").toBeTruthy();
    expect(dom.document.querySelector('[data-part-group="own"]')?.textContent).toContain(
      "Deste capítulo"
    );
    // The number and the pages sit in the chip row only.
    expect(fieldIn(dom.document, "compose-chapterNumber")).toBeNull();
    // One label column for both groups (B2).
    for (const group of ["inherited", "own"])
      expect(
        dom.document.querySelector(`[data-part-group="${group}"] [class*="grid-cols-[9rem"]`),
        group
      ).toBeTruthy();
  });

  it("marks each proposed value right after it, with the sentence that says where it came from", async () => {
    app({
      container: containerDetail(book, "Book", {
        descriptor: {
          tableOfContents: [
            { number: "1", title: "Nossa imagem do universo" },
            { number: "2", title: "Espaço e tempo" },
            { number: "3", title: "O universo em expansão" },
            { number: "4", title: "O princípio da incerteza" }
          ]
        }
      })
    });
    await open(book, pt);
    const hint = (field: Element) =>
      dom.document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent;
    const suggested = "Sugerido a partir dos capítulos que o livro já tem. Edite para trocar.";
    expect(hint(byId("part-number"))).toBe(suggested);
    expect(hint(byId("part-pageStart"))).toBe(suggested);
    expect(hint(byId("compose-title"))).toBe(
      "Título do plano de capítulos deste livro. Edite para trocar."
    );
    // The title's mark is the next thing after the title, and the number's after the number.
    expect(byId("compose-title").nextElementSibling?.textContent).toBe("do plano");
    expect(byId("part-number").parentElement?.nextElementSibling?.textContent).toBe("sugerido");
    // Edited, a value loses its mark.
    await type(byId("part-number"), "7");
    expect(byId("part-number").hasAttribute("aria-describedby")).toBe(false);
    // The cost line speaks of the text, not of a note (B9).
    expect(text()).not.toContain("esta nota");
    expect(text()).toContain("Sem custo extra: este texto usa sua assinatura do ChatGPT.");
  });

  it("⌘⇧↵ keeps the parent, advances the number and the first page, and says 'Chapter 4 saved · Open'", async () => {
    app();
    const { onOpen } = await open();
    await type(byId("part-pageEnd"), "116");
    await type(byId("compose-text"), "Buracos negros\n\nO texto do capítulo.");
    saveNext();
    await settle(6);
    expect(called("ingestion.createManual")).toHaveLength(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(valueOf(byId("part-number"))).toBe("5");
    expect(valueOf(byId("part-pageStart"))).toBe("117");
    expect(valueOf(byId("compose-text"))).toBe("");
    expect(text()).toContain("Chapter 4 saved");
    expect(button("Open")).toBeTruthy();
    expect(text()).toContain("Chapter 5 of Uma breve história do tempo");
    expect(button("Save and write the next")).toBeTruthy();
  });

  it("says a sibling's title before saving, with the planned title to take instead", async () => {
    app({
      container: containerDetail(book, "Book", {
        descriptor: {
          tableOfContents: [
            { number: "1", title: "Nossa imagem do universo" },
            { number: "2", title: "Espaço e tempo" },
            { number: "3", title: "O universo em expansão" },
            { number: "4", title: "O princípio da incerteza" }
          ]
        }
      }),
      parts: [part(1, "1"), part(2, "2"), part(3, "3", "Buracos negros")]
    });
    const { onOpen } = await open();
    expect(valueOf(byId("compose-title"))).toBe("O princípio da incerteza");
    expect(text()).toContain("from the plan");
    await type(byId("compose-text"), "# Buracos negros\n\nO texto.");
    expect(text()).toContain(
      "This book already has a chapter with this title: “Buracos negros”. You can save it anyway."
    );
    await click(button("Open the existing one")!);
    expect(onOpen).toHaveBeenCalledWith(`memora://source/${partId(3)}`);
    // It opened beside: the band and its text stay.
    expect(dom.document.querySelector("[data-part-sibling]")).toBeTruthy();
    await click(button("Use the planned title")!);
    await settle();
    expect(valueOf(byId("compose-title"))).toBe("O princípio da incerteza");
    expect(dom.document.querySelector("[data-part-sibling]")).toBeNull();
  });
});

describe("an issue's article", () => {
  it("takes no number, keeps its own authors, and runs no lookup on its title", async () => {
    app({
      container: containerDetail(issue, "PeriodicalIssue", {
        descriptor: {
          tableOfContents: [{ title: "A crítica e o algoritmo", pages: { start: "6", end: "11" } }]
        }
      }),
      parts: []
    });
    await open(issue, pt);
    expect(fieldIn(dom.document, "part-number")).toBeNull();
    expect(text()).toContain("Artigo de Quatro Cinco Um, nº 88");
    expect(text()).toContain("Artigo");
    expect(valueOf(byId("compose-title"))).toBe("A crítica e o algoritmo");
    expect(valueOf(byId("part-pageStart"))).toBe("6");
    expect(valueOf(byId("part-pageEnd"))).toBe("11");
    expect(valueOf(byId("part-creators"))).toBe("");
    expect(text()).toContain("Herdado da edição: 2015");
    expect(fieldIn(dom.document, "catalogue-entry"), "no catalogue on a part").toBeNull();
    await type(byId("compose-text"), "A crítica e o algoritmo\n\nO texto do artigo.");
    await wait(1100);
    expect(calls.some((call) => call.path.startsWith("enrichment."))).toBe(false);
    expect(called("ingestion.lookupMetadata")).toHaveLength(0);
    // The catalogue's own call (T242: never asked for a part, past the 900 ms of a title).
    expect(called("ingestion.enrichMetadata")).toHaveLength(0);
  });

  for (const [locale, translator, typed] of [
    ["pt-BR", pt, "Platão: Diálogos; tradutor: Ivo"],
    ["en", en, "Platão: Diálogos; translator: Ivo"]
  ] as const) {
    it(`saves a typed author whose name starts with "word:" as one author, in ${locale} (R1)`, async () => {
      app({
        container: containerDetail(issue, "PeriodicalIssue", {
          descriptor: { tableOfContents: [{ title: "A crítica e o algoritmo" }] }
        }),
        parts: []
      });
      await open(issue, translator);
      await type(byId("part-creators"), typed);
      await type(byId("compose-text"), "A crítica e o algoritmo\n\nO texto do artigo.");
      save();
      await settle(6);
      const create = called("ingestion.createManual");
      expect(create).toHaveLength(1);
      expect(
        (create[0]!.args as { descriptor: { creators: unknown } }).descriptor.creators
      ).toEqual([
        { name: "Platão: Diálogos", role: "author" },
        { name: "Ivo", role: "translator" }
      ]);
    });
  }
});

describe("one composer per draft key, and the part's draft (D47)", () => {
  it("never re-kinds a part composer for a no-parent entry", async () => {
    app();
    await open();
    composerSession.enter({ kind: "WebArticle" });
    await settle();
    expect(fieldIn(dom.document, "compose-url")).toBeNull();
    expect(valueOf(byId("part-number"))).toBe("4");
  });

  it("keeps the part's draft under its container, apart from the note's, and none for prefilled fields alone", async () => {
    app();
    writeDraft(
      {
        kind: "PersonalNote",
        title: "",
        titleEdited: false,
        text: "A nota de antes",
        savedAt: "2026-11-21T10:00:00.000Z"
      },
      noParentDraftKey
    );
    await open();
    await wait(650);
    expect(readDraft(book), "prefilled fields alone keep no draft").toBeNull();
    await type(byId("compose-text"), "Rascunho do capítulo");
    await wait(650);
    expect(readDraft(book)).toMatchObject({ kind: "BookChapter", text: "Rascunho do capítulo" });
    expect(readDraft(noParentDraftKey)?.text).toBe("A nota de antes");
    await dom.dispose();
    dom = createTestDom();
    await open();
    expect(valueOf(byId("compose-text"))).toBe("Rascunho do capítulo");
    expect(text()).toContain("Draft restored");
  });
});

const fortyWords =
  "Fabiano, sinha Vitória, os dois meninos e a cachorra Baleia atravessam a caatinga seca a pé, " +
  "fugindo da estiagem. O capítulo abre o ciclo do livro: a família chega a uma fazenda " +
  "abandonada e fica, sem saber por quanto tempo. A linguagem é seca como a paisagem, com " +
  "frases curtas, quase sem diálogo, e o narrador fica perto de cada um deles.";
const otherBook = "00000000-0000-4000-8000-0000000000b9";

describe("the language guess (final-plan item 8)", () => {
  it("guesses a book's missing language once the text has 40 words, and offers it to the book once", async () => {
    app({ container: containerDetail(book, "Book", { language: "und" }) });
    await open();
    await type(byId("compose-text"), fortyWords);
    await wait(500);
    expect(text()).toContain("detected");
    expect(text()).toContain("for the book too?");
    await click(button("Use")!);
    await settle(4);
    // The book's own stamp goes with it, so a book changed meanwhile refuses rather than loses.
    expect(called("ingestion.editSource")[0]?.args).toMatchObject({
      sourceItemId: book,
      expectedUpdatedAt: "2026-11-21T10:00:00.000Z",
      descriptor: { language: "pt-BR" }
    });
    expect(languageOffered.has(book)).toBe(true);
    expect(text()).toContain("Language saved: Brazilian Portuguese.");
    expect(dom.document.querySelector("[data-language-offer]")).toBeNull();
  });

  it("“Not now” closes the offer and remembers it for that book, as taking it would", async () => {
    app({ container: containerDetail(book, "Book", { language: "und" }) });
    await open();
    await type(byId("compose-text"), fortyWords);
    await wait(500);
    await click(button("Not now")!);
    await settle();
    expect(called("ingestion.editSource")).toHaveLength(0);
    expect(text()).not.toContain("for the book too?");
    expect(languageDeclined(book)).toBe(true);
    // Another window, another session: the book is not asked again.
    await dom.dispose();
    languageOffered.clear();
    removeDraft(book);
    composerSession.reset();
    dom = createTestDom();
    app({ container: containerDetail(book, "Book", { language: "und" }) });
    await open();
    await type(byId("compose-text"), `${fortyWords} A seca volta no fim.`);
    await wait(500);
    expect(text()).toContain("detected");
    expect(text()).not.toContain("for the book too?");
  });

  for (const [name, refusal] of [
    [
      "a conflict (the book changed meanwhile)",
      Object.assign(new Error("conflict"), { code: "conflict" })
    ],
    ["a failure", new Error("disk full")]
  ] as const) {
    it(`keeps the offer after ${name}, and says the book was not changed`, async () => {
      app({
        container: containerDetail(book, "Book", { language: "und" }),
        extra: {
          "ingestion.editSource": () => {
            throw refusal;
          }
        }
      });
      await open();
      await type(byId("compose-text"), fortyWords);
      await wait(500);
      await click(button("Use")!);
      await settle(4);
      expect(called("ingestion.editSource")).toHaveLength(1);
      const offer = dom.document.querySelector('[data-language-offer="failed"]');
      expect(offer?.textContent).toContain("Could not change the book's language.");
      expect(offer?.textContent).toContain("for the book too?");
      expect(button("Use"), "the offer can be taken again").toBeTruthy();
      // The part keeps the detected language for itself.
      expect(text()).toContain("detected");
    });
  }
});

describe("the row and the status of an empty part (T239 r3)", () => {
  it("says the text is what “Save” waits for, until an event line takes its place", async () => {
    app();
    await open(book, pt);
    expect(text()).toContain("Escreva o texto para salvar.");
    await type(byId("compose-text"), "Buracos negros\n\nO texto.");
    await settle();
    expect(text()).not.toContain("Escreva o texto para salvar.");
    // After ⌘⇧↵ the text is empty again, and the saved line is what the row says.
    saveNext();
    await settle(6);
    expect(valueOf(byId("compose-text"))).toBe("");
    expect(text()).toContain("Capítulo 4 salvo");
    expect(text()).not.toContain("Escreva o texto para salvar.");
  });

  it("keeps the number and the pages in one group that wraps as one", async () => {
    app();
    await open();
    const group = dom.document.querySelector("[data-part-numbers]");
    expect(group?.contains(byId("part-number"))).toBe(true);
    expect(group?.contains(byId("part-pageStart"))).toBe(true);
    expect(group?.contains(byId("part-pageEnd"))).toBe(true);
  });

  it("past the parts read, names the part “Novo capítulo de …” and says to fill the number and the page", async () => {
    app({
      extra: {
        // Every page says there is more: the read stops at its 1,000.
        "library.parts": () => ({
          parts: Array.from({ length: 100 }, (_, index) => part(index + 1, String(index + 1))),
          next: "more"
        })
      }
    });
    await open(book, pt);
    expect(text()).toContain("Novo capítulo de Uma breve história do tempo");
    expect(text()).toContain(
      "Este livro tem mais de 1.000 partes: o Memora não propõe o número. Preencha o número e a página."
    );
  });
});

describe("the drafts' total from the composer (3 MB)", () => {
  const old = (title: string, chars: number, day: number) => ({
    kind: "BookChapter" as const,
    title,
    titleEdited: true,
    text: "a".repeat(chars),
    savedAt: `2026-11-${String(day).padStart(2, "0")}T10:00:00.000Z`
  });
  const keyOf = (n: number) => `00000000-0000-4000-8000-0000000009${String(n).padStart(2, "0")}`;

  it("names one dropped draft, and an untitled one as “untitled”", async () => {
    writeDraft(old("", 1_000_000, 10), keyOf(1));
    writeDraft(old("B", 1_000_000, 11), keyOf(2));
    writeDraft(old("C", 1_100_000, 12), keyOf(3));
    app();
    await open();
    await type(byId("compose-text"), "b".repeat(100_000));
    await wait(650);
    expect(text()).toContain(
      "The oldest draft, “untitled”, was discarded to make room for this one."
    );
  });

  it("counts several dropped drafts", async () => {
    writeDraft(old("A", 200_000, 10), keyOf(1));
    writeDraft(old("B", 200_000, 11), keyOf(2));
    writeDraft(old("C", 1_100_000, 12), keyOf(3));
    writeDraft(old("D", 1_100_000, 13), keyOf(4));
    writeDraft(old("E", 500_000, 14), keyOf(5));
    app();
    await open();
    await type(byId("compose-text"), "b".repeat(300_000));
    await wait(650);
    expect(text()).toContain("2 old drafts were discarded to make room for this one.");
    expect(readDraft(keyOf(3))).not.toBeNull();
  });
});

describe("a part's save that fails (D46: nothing typed is lost)", () => {
  it("keeps the text, the fields and the draft, and stays in the composer", async () => {
    app({
      extra: {
        "ingestion.createManual": () => {
          throw new Error("disk full");
        }
      }
    });
    const { onOpen } = await open();
    await type(byId("compose-text"), "Buracos negros\n\nO texto que não pode se perder.");
    await wait(650);
    expect(readDraft(book)?.text).toBe("Buracos negros\n\nO texto que não pode se perder.");
    save();
    await settle(6);
    expect(called("ingestion.createManual")).toHaveLength(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(valueOf(byId("compose-text"))).toBe("Buracos negros\n\nO texto que não pode se perder.");
    expect(valueOf(byId("part-number"))).toBe("4");
    expect(readDraft(book)?.text).toBe("Buracos negros\n\nO texto que não pode se perder.");
    expect(readRecents()[0]?.next, "nothing advanced").toBeUndefined();
  });
});

describe("the recents after a part's save (D47)", () => {
  it("⌘⇧↵ puts its container first, with the next number", async () => {
    rememberContainer({ id: otherBook, title: "Outro livro", type: "Book" });
    app();
    await open();
    await type(byId("compose-text"), "Buracos negros\n\nO texto do capítulo.");
    saveNext();
    await settle(6);
    expect(readRecents().map((item) => item.id)).toEqual([book, otherBook]);
    expect(readRecents()[0]).toMatchObject({ type: "Book", next: { number: "5" } });
  });
});

describe("a container that is gone", () => {
  it("says so, and drops its draft and its recent entry", async () => {
    app({ container: null });
    writeDraft(
      {
        kind: "BookChapter",
        title: "",
        titleEdited: false,
        text: "Órfão",
        savedAt: "2026-11-21T10:00:00.000Z"
      },
      book
    );
    const { onState } = await open();
    expect(onState).toHaveBeenLastCalledWith("empty");
    expect(text()).toContain("This source no longer exists.");
    expect(readDraft(book)).toBeNull();
  });
});
