// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { createFakeAppEvents } from "../../../../lib/fake-app-events";
import { takeContainerLanding } from "../../../add/container-landing";
import { writerFixtures } from "../../../add/add-screen-fixtures";
import { fieldIn } from "../composer/composer-ids";
import { composerSession } from "../composer/composer-session";
import { ImportPanelNext } from "../ImportPanelNext";
import { EntryComposer } from "./container-screen-parts";
import { brasCubasGoogle, brasCubasRecord } from "../screen-fixtures";

/**
 * The container entry in a real DOM over a fake `window.app` (T242, D47 frames 7a-7g): "Novo
 * livro, revista ou artigo…" opens on "Título, ISBN, DOI ou link" with the kind chip; a title is
 * looked up once the typing settles (900 ms), an identifier at once, and the line says what goes
 * before it goes; nothing goes with the lookup off; a title search's records wait for "Usar estes
 * dados", the only record of an identifier fills the empty fields on arrival with "Desfazer"; the
 * chip set by hand stays; an issue waits for its publication; ⌘↵ creates once and lands on the parts.
 */

const en = createTranslator("en");
const pt = createTranslator("pt-BR");
let dom: TestDom;
let calls: Array<{ path: string; args: unknown }>;
const storage = new Map<string, string>();
const created = "00000000-0000-4000-8000-0000000004c1";

beforeEach(() => {
  // Radix's radio group (the duplicate's choices) reads it; the test DOM has no forms.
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
const wait = (ms: number) =>
  dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const text = () => dom.document.body.textContent ?? "";
const called = (path: string) => calls.filter((call) => call.path === path);
const propsOf = (element: Element) => {
  const key = Object.keys(element).find((name) => name.startsWith("__reactProps$"));
  return (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[
    key ?? ""
  ]!;
};
const valueOf = (element: Element | null) =>
  element ? (propsOf(element) as unknown as { value?: string }).value : undefined;
const type = (input: Element, value: string) =>
  dom.act(() => propsOf(input).onChange?.({ target: { value }, currentTarget: { value } }));
const click = (element: Element) =>
  dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
const button = (label: string) =>
  [...dom.document.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(label)
  ) as HTMLButtonElement | undefined;
const entry = () => fieldIn(dom.document, "catalogue-entry")!;
const createKey = () => dom.key(entry(), "Enter", { metaKey: true });

const result = (overrides: Record<string, unknown> = {}) => ({
  sourceItemId: created,
  documentId: null,
  ingestionRunId: null,
  jobId: null,
  batchId: null,
  structureId: null,
  requiresStructureReview: false,
  duplicate: false,
  ...overrides
});

async function open(
  answers: Record<string, unknown>,
  { lookup = true, t = en }: { lookup?: boolean; t?: typeof en } = {}
) {
  const onSaved = vi.fn();
  installApp({
    ...writerFixtures(true),
    "settings.getApp": { metadataEnrichmentEnabled: lookup, processingPresets: [] },
    "ingestion.findDuplicate": null,
    "ingestion.applyEnrichmentCover": { assetId: "00000000-0000-4000-8000-000000000501" },
    "knowledge.getAssetDataUrl": null,
    "ingestion.createContainerSource": () => result(),
    ...answers
  });
  await dom.render(
    <ImportPanelNext
      t={t}
      active
      metadataEnrichmentEnabled={lookup}
      initialKind="Book"
      onSaved={onSaved}
      onOpenSettings={vi.fn()}
      portal={false}
    />
  );
  await settle();
  return { onSaved };
}

describe("the container entry's lookup", () => {
  it("asks for a typed title once it settles (900 ms), saying first what goes", async () => {
    await open({ "ingestion.enrichMetadata": [brasCubasRecord, brasCubasGoogle] });
    expect(text()).toContain("Title, ISBN, DOI or link");
    await type(entry(), "Memórias póstumas");
    await settle();
    expect(text(), "the notice is on screen before any request").toContain(
      "Sends to the catalogue (Open Library and Google Books): the title “Memórias póstumas”"
    );
    expect(called("ingestion.enrichMetadata")).toHaveLength(0);
    await wait(500);
    // A keystroke starts the wait again.
    await type(entry(), "Memórias póstumas de Brás");
    await wait(600);
    expect(called("ingestion.enrichMetadata")).toHaveLength(0);
    await wait(400);
    await settle();
    expect(called("ingestion.enrichMetadata")).toHaveLength(1);
    expect(called("ingestion.enrichMetadata")[0]!.args).toMatchObject({
      sourceType: "Book",
      title: "Memórias póstumas de Brás"
    });
    // A title's records wait for a choice: nothing is filled, the entry page stays.
    expect(text()).toContain("Use this record");
    expect(entry()).toBeTruthy();
    // G6: the keys are said where the records are.
    expect(dom.document.querySelector("[data-record-keys]")?.textContent).toBe(
      "↵fills the form with this record·⌘↵creates the book with only what was typed"
    );
    expect(called("ingestion.applyEnrichmentCover")).toHaveLength(0);
    // ↵ on the chosen record applies it; the composer opens with the record's title.
    await dom.act(() => propsOf(entry()).onKeyDown?.({ key: "Enter", preventDefault: () => {} }));
    await settle(4);
    expect(valueOf(fieldIn(dom.document, "compose-title"))).toBe(brasCubasRecord.title);
    expect(text()).toContain("Create book");
  });

  it("asks at once for an ISBN and fills only the empty fields from its one record, with Undo", async () => {
    await open({ "ingestion.enrichMetadata": [brasCubasRecord] });
    await type(entry(), "978-85-8285-035-0");
    await settle(4);
    expect(called("ingestion.enrichMetadata")).toHaveLength(1);
    expect(called("ingestion.enrichMetadata")[0]!.args).toMatchObject({ isbn: "9788582850350" });
    expect(valueOf(fieldIn(dom.document, "compose-title"))).toBe(brasCubasRecord.title);
    expect(text()).toContain(
      "Filled in from the catalogue: the only record of this ISBN, from Open Library."
    );
    // Undo clears what the record wrote; with its title gone the page is the entry again.
    await click(button("Undo")!);
    await settle();
    expect(entry()).toBeTruthy();
    // Again, then ⌘↵: the book is created with the record and the typed ISBN, the person's own.
    await type(entry(), "9788582850350");
    await settle(4);
    expect(text()).toContain("Create book");
    dom.key(fieldIn(dom.document, "compose-title")!, "Enter", { metaKey: true });
    await settle(4);
    const made = called("ingestion.createContainerSource");
    expect(made).toHaveLength(1);
    const descriptor = (made[0]!.args as { descriptor: Record<string, unknown> }).descriptor;
    expect(descriptor).toMatchObject({
      type: "Book",
      title: brasCubasRecord.title,
      isbn13: "9788582850350",
      publisher: "Penguin-Companhia"
    });
    expect(
      JSON.stringify(descriptor.provenance ?? {}),
      "the typed ISBN carries no catalogue mark"
    ).not.toMatch(/"isbn13":\{[^}]*enriched/);
  });

  it("asks for a DOI once the entry rests (a DOI can always go on), which moves the chip to a paper", async () => {
    await open({ "ingestion.enrichMetadata": [] }, { t: pt });
    await type(entry(), "https://doi.org/10.1111/j.1745-6916.2006.00012.x");
    await settle(4);
    expect(called("ingestion.enrichMetadata"), "nothing while it may still be typed").toHaveLength(
      0
    );
    await wait(1000);
    expect(called("ingestion.enrichMetadata")[0]!.args).toMatchObject({
      sourceType: "AcademicPaper",
      doi: "10.1111/j.1745-6916.2006.00012.x"
    });
    expect(text()).toContain("DOI reconhecido · o tipo foi para Artigo acadêmico");
    expect(text()).toContain("Criar artigo acadêmico");
  });

  it("says a cause and a next step when no record comes, and asks again on “Try again” (T243 B5)", async () => {
    await open({ "ingestion.enrichMetadata": [] });
    await type(entry(), "9788582850350");
    await settle(4);
    const none = dom.document.querySelector("[data-lookup-none]")?.textContent ?? "";
    expect(none).toContain(en("import.catalogue.noneCause"));
    expect(none).toContain(en("import.catalogue.noneNext"));
    await click(button(en("shell.actions.retry"))!);
    await settle(4);
    expect(called("ingestion.enrichMetadata")).toHaveLength(2);
  });

  it("turns a spinner while the catalogue is asked and while the chosen record is brought in (F7)", async () => {
    let answer!: (records: unknown[]) => void;
    let cover!: (value: { assetId: string }) => void;
    await open({
      "ingestion.enrichMetadata": () => new Promise((resolve) => (answer = resolve)),
      "ingestion.applyEnrichmentCover": () => new Promise((resolve) => (cover = resolve))
    });
    const spinning = (where: string) =>
      dom.document.querySelector(`[data-lookup="${where}"] [data-spinner]`);
    await type(entry(), "Memórias póstumas");
    await settle();
    expect(
      spinning("loading"),
      "the wait before the request already says it is looking"
    ).toBeTruthy();
    await wait(950);
    await settle();
    expect(called("ingestion.enrichMetadata")).toHaveLength(1);
    expect(spinning("loading"), "while the catalogue answers").toBeTruthy();
    await dom.act(async () => answer([brasCubasRecord, brasCubasGoogle]));
    await settle();
    expect(spinning("loading")).toBeNull();
    expect(spinning("importing")).toBeNull();
    await dom.act(() => propsOf(entry()).onKeyDown?.({ key: "Enter", preventDefault: () => {} }));
    await settle();
    expect(called("ingestion.applyEnrichmentCover")).toHaveLength(1);
    expect(spinning("importing"), "while the record's cover downloads").toBeTruthy();
    expect(text()).toContain(en("import.catalogue.importing"));
    await dom.act(async () => cover({ assetId: "00000000-0000-4000-8000-000000000501" }));
    await settle(4);
    expect(valueOf(fieldIn(dom.document, "compose-title"))).toBe(brasCubasRecord.title);
    expect(dom.document.querySelector("[data-spinner]")).toBeNull();
  });

  it("never blames the catalogue for the app's own failed search (T243 B5)", async () => {
    await open({
      "ingestion.enrichMetadata": () => {
        throw new Error("errors.common.validationFailed");
      }
    });
    await type(entry(), "9788582850350");
    await settle(4);
    const failure = dom.document.querySelector("[data-lookup-failure]")?.textContent ?? "";
    expect(failure).toContain(en("import.catalogue.error"));
    expect(failure).toContain(en("import.catalogue.errorNext"));
    expect(failure).not.toContain("did not answer");
  });

  it("never asks for an ISBN-10 that may begin an ISBN-13 until the entry rests", async () => {
    await open({ "ingestion.enrichMetadata": [] }, { t: pt });
    await type(entry(), "8582850352");
    await settle(4);
    expect(called("ingestion.enrichMetadata")).toHaveLength(0);
    await type(entry(), "9788582850350");
    await settle(4);
    expect(called("ingestion.enrichMetadata"), "the complete ISBN-13 goes at once").toHaveLength(1);
    expect(called("ingestion.enrichMetadata")[0]!.args).toMatchObject({ isbn: "9788582850350" });
  });

  it("sends nothing with the lookup off, and still creates the book from its title", async () => {
    const { onSaved } = await open({}, { lookup: false, t: pt });
    expect(text()).toContain("A busca no catálogo está desligada; nada é enviado.");
    await type(entry(), "Vidas secas");
    await wait(1000);
    expect(called("ingestion.enrichMetadata")).toHaveLength(0);
    createKey();
    await settle(4);
    expect(called("ingestion.createContainerSource")).toHaveLength(1);
    expect(called("ingestion.createContainerSource")[0]!.args).toMatchObject({
      descriptor: { type: "Book", title: "Vidas secas" }
    });
    expect(onSaved).toHaveBeenCalledWith(created, "import.status.saved");
    expect(
      takeContainerLanding(created),
      "the book lands on its parts, the write button focused"
    ).toBe(true);
  });
});

describe("the container entry's chip and primary", () => {
  it("keeps a chip set by hand when an ISBN is typed, and says so", async () => {
    await open({ "ingestion.enrichMetadata": [] }, { t: pt });
    // The chip's menu, by hand: "Edição de periódico".
    dom.key(dom.document.querySelector('button[aria-label="Tipo: Livro"]')!, "Enter");
    await settle();
    const issue = [...dom.document.querySelectorAll("[role=menuitemradio]")].find((item) =>
      item.textContent?.includes("Edição de periódico")
    );
    expect(issue).toBeTruthy();
    await click(issue!);
    await settle();
    await type(entry(), "9788582850350");
    await settle(4);
    expect(text()).toContain(
      "ISBN reconhecido · o tipo fica Edição de periódico, escolhido à mão, que não guarda ISBN: ele não será salvo"
    );
    expect(text()).toContain("Criar edição");
    // The issue waits for its publication: nothing is created, the reason is said.
    await type(entry(), "Quatro Cinco Um, nº 88");
    await settle();
    // G6: an issue has no catalogue by title, and the entry says no lookup ran.
    expect(text()).toContain(
      "Nada foi buscado: o catálogo não tem registro de edição de periódico por título, então preencha a ficha à mão"
    );
    // H3: with the publication blank, "Criar edição" is unavailable and says why from the start.
    const create = dom.document.querySelector("[data-entry-create]")!;
    expect(create.getAttribute("aria-disabled")).toBe("true");
    expect(text()).toContain("Escreva o nome da publicação para criar a edição.");
    expect(
      dom.document.getElementById(create.getAttribute("aria-describedby") ?? "")?.textContent
    ).toBe("Escreva o nome da publicação para criar a edição.");
    // I1: the reason sits on the buttons' line, and the label says the field is required in words.
    expect(dom.document.querySelector("[data-entry-blocked]")?.textContent).toBe(
      "Escreva o nome da publicação para criar a edição."
    );
    expect(text()).toContain("Nome da publicação (obrigatório)");
    createKey();
    await settle();
    expect(called("ingestion.createContainerSource")).toHaveLength(0);
    expect(text()).toContain("Escreva o nome da publicação para criar a edição.");
    await type(fieldIn(dom.document, "compose-publicationTitle")!, "Quatro Cinco Um");
    await settle();
    expect(
      dom.document.querySelector("[data-entry-create]")!.getAttribute("aria-disabled")
    ).toBeNull();
    createKey();
    await settle(4);
    expect(called("ingestion.createContainerSource")).toHaveLength(1);
    expect(called("ingestion.createContainerSource")[0]!.args).toMatchObject({
      descriptor: {
        type: "PeriodicalIssue",
        title: "Quatro Cinco Um, nº 88",
        publicationTitle: "Quatro Cinco Um"
      }
    });
  });

  it("creates once on two quick ⌘↵, and offers the existing source when the book is already there", async () => {
    const existing = {
      id: "00000000-0000-4000-8000-0000000004d1",
      title: "Raízes do Brasil",
      type: "Book"
    };
    let checks = 0;
    await open({
      "ingestion.enrichMetadata": [],
      "ingestion.findDuplicate": () => (checks++ === 0 ? null : existing)
    });
    await type(entry(), "Raízes do Brasil");
    await settle();
    createKey();
    createKey();
    await settle(4);
    expect(called("ingestion.createContainerSource"), "one creation for two keys").toHaveLength(1);

    // A second composer: the same book again finds the one in the Library and creates nothing.
    await dom.dispose();
    dom = createTestDom();
    calls = [];
    await open({
      "ingestion.enrichMetadata": [],
      "ingestion.findDuplicate": existing
    });
    await type(entry(), "Raízes do Brasil");
    await settle();
    createKey();
    await settle(4);
    expect(called("ingestion.createContainerSource")).toHaveLength(0);
    expect(valueOf(fieldIn(dom.document, "compose-title")), "the composer shows the choice").toBe(
      "Raízes do Brasil"
    );
    expect(text()).toContain("Raízes do Brasil");
  });

  it("sends a link to the web article's composer", async () => {
    await open({ "ingestion.previewUrl": () => new Promise(() => undefined) });
    await type(entry(), "https://example.org/an-essay");
    await settle();
    expect(text()).toContain("This is a link");
    await dom.act(() => propsOf(entry()).onKeyDown?.({ key: "Enter", preventDefault: () => {} }));
    await settle();
    expect(valueOf(fieldIn(dom.document, "compose-url"))).toBe("https://example.org/an-essay");
    expect(called("ingestion.createContainerSource")).toHaveLength(0);
  });

  it("goes on to the composer's text from “Text of the whole book”, the title kept", async () => {
    await open({ "ingestion.enrichMetadata": [] });
    await type(entry(), "Os sertões");
    await click(dom.document.querySelector("[data-entry-text]")!);
    await settle();
    expect(valueOf(fieldIn(dom.document, "compose-title"))).toBe("Os sertões");
    expect(fieldIn(dom.document, "compose-text")).toBeTruthy();
  });
});

describe("the container entry's opening focus", () => {
  it("opens an issue whose entry is typed on its blank publication, the one thing it waits for (F1)", async () => {
    // Last in the file: the real focus stays on for the rest of the run.
    enableFocus();
    installApp({
      ...writerFixtures(true),
      "settings.getApp": { metadataEnrichmentEnabled: false, processingPresets: [] },
      "ingestion.findDuplicate": null
    });
    await dom.render(
      <EntryComposer kind="PeriodicalIssue" entry="Quatro Cinco Um, nº 88" enrichment={false} />
    );
    await settle();
    expect(dom.document.activeElement).toBe(fieldIn(dom.document, "compose-publicationTitle"));
  });
});
