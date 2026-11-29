// The DOM globals must exist before anything loads: keep this import first.
import { createTestDom, type TestDom } from "../test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { LeaveGuard } from "../panel-guards";
import { Component, title } from "./import.panel";
import {
  manualDraftParam,
  newManualDraftKey,
  removeDraft,
  writeDraft
} from "./import/composer/draft-store";
import { ImportSkeleton } from "./import/page-parts";
import { clearEdit, peekEdit } from "./source/edit/edit-intent";

// The rebuilt panels and the native dialog are not what is tested: the panel's host and its guard
// are (`ImportHost` is the real one). The stubs expose what the host gives the panels.
interface Panels {
  onDirtyChange?: (dirty: boolean) => void;
  onSaved?: (id: string) => void;
  onCancel?: () => void;
  metadataEnrichmentEnabled?: boolean;
  source?: unknown;
}
let panels: Panels = {};
vi.mock("./import/ImportPanelNext", () => ({
  ImportPanelNext: (props: Panels) => {
    panels = props;
    return <div data-testid="import" />;
  }
}));
vi.mock("../../components/note-page/NoteLeaveDialog", () => ({
  NoteLeaveDialog: (props: {
    copy: { title: string; description: string };
    onKeepEditing: () => void;
    onDiscard: () => void;
  }) => (
    <div role="alertdialog" data-title={props.copy.title} data-description={props.copy.description}>
      <button id="keep" onClick={props.onKeepEditing} />
      <button id="discard" onClick={props.onDiscard} />
    </div>
  )
}));

const en = createTranslator("en");
const sourceId = "00000000-0000-4000-8000-000000000042";
let dom: TestDom;
let guard: LeaveGuard | null;
const onOpen = vi.fn();
const onClose = vi.fn();

const detail = {
  id: sourceId,
  type: "Book",
  title: "A book",
  documents: [],
  metadata: {}
};

beforeEach(async () => {
  guard = null;
  panels = {};
  onOpen.mockReset();
  onClose.mockReset();
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    settings: { getApp: async () => ({ metadataEnrichmentEnabled: true }) },
    knowledge: { getSourceDetail: async () => null }
  };
  await dom.render(
    <Component
      t={en}
      address="memora://import"
      mode="full"
      active
      onState={() => undefined}
      onPlace={() => undefined}
      onOpen={onOpen}
      onClose={onClose}
      onLeaveGuard={(next) => {
        guard = next;
      }}
    />
  );
  await dom.act(async () => undefined);
});
afterEach(async () => {
  await dom.dispose();
});

const dialog = () => dom.document.querySelector('[role="alertdialog"]');
const press = (id: string) =>
  dom.act(
    () =>
      void dom.document
        .getElementById(id)
        ?.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
  );

describe("the import panel's title", () => {
  it("is the import's own; the old edit address is never titled as a form (D47 A5)", () => {
    const pt = createTranslator("pt-BR");
    expect(title(null, pt, "memora://import")).toBe("Importar");
    expect(title(null, pt)).toBe("Importar");
    expect(title(null, pt, `memora://import?source=${sourceId}`)).not.toBe("Editar fonte");
  });

  it("names the composer by the kind its entry opened it on (D46)", () => {
    const pt = createTranslator("pt-BR");
    expect(title(null, pt, "memora://import?kind=PersonalNote")).toBe("Nova nota");
    expect(title(null, pt, "memora://import?kind=WebArticle")).toBe("Novo link");
    expect(title(null, pt, "memora://import?kind=Book")).toBe("Novo livro");
    expect(title(null, en, "memora://import?kind=WebArticle")).toBe("New link");
    // The header follows the kind (T239, T237's round-4 polish).
    expect(title(null, pt, "memora://import?kind=PeriodicalIssue")).toBe(
      "Nova edição de periódico"
    );
    expect(title(null, pt, "memora://import?kind=AcademicPaper")).toBe("Novo artigo acadêmico");
    expect(title(null, pt, "memora://import?kind=GenericDocument")).toBe("Importar");
    // A kept manual draft's panel is titled as the entry that wrote it (F7); one gone is "Importar".
    const key = newManualDraftKey();
    const kept = new Map<string, string>();
    const storage = {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
      removeItem: (name: string) => void kept.delete(name)
    };
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
    writeDraft(
      {
        kind: "Book",
        title: "Seth Speaks",
        titleEdited: true,
        text: "",
        fields: {},
        savedAt: "2026-11-29T10:00:00.000Z"
      },
      key
    );
    expect(title(null, pt, `memora://import?draft=${manualDraftParam(key)}`)).toBe("Novo livro");
    removeDraft(key);
    expect(title(null, pt, `memora://import?draft=${manualDraftParam(key)}`)).toBe("Importar");
    Reflect.deleteProperty(globalThis, "localStorage");
  });

  it("names a part composer by its part (D47)", () => {
    const pt = createTranslator("pt-BR");
    const book = "00000000-0000-4000-8000-0000000000b1";
    // A container this window never read is taken for a book.
    expect(title(null, pt, `memora://import?parent=${book}`)).toBe("Novo capítulo");
    expect(title(null, en, `memora://import?parent=${book}`)).toBe("New chapter");
  });
});

describe("the import's loading skeleton (W3T L30)", () => {
  it("draws the page the address opens, within the 600 text column", () => {
    const compose = renderToStaticMarkup(<ImportSkeleton variant="compose" />);
    expect(compose).toContain("max-w-[37.5rem]");
    expect(compose).toContain('aria-hidden="true"');
    expect(renderToStaticMarkup(<ImportSkeleton variant="start" />)).not.toBe(compose);
    expect(renderToStaticMarkup(<ImportSkeleton variant="edit" />)).not.toBe(compose);
  });
});

describe("the import panel's leave guard", () => {
  it("registers a guard, and lets a clean import go at once", () => {
    expect(guard).not.toBeNull();
    const go = vi.fn();
    guard?.(go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("asks before an entered form is dropped, and keeps it on Keep working", async () => {
    await dom.act(() => panels.onDirtyChange?.(true));
    const go = vi.fn();
    await dom.act(() => guard?.(go));
    expect(go).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    await press("keep");
    expect(go).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("lets the move go once the person discards", async () => {
    await dom.act(() => panels.onDirtyChange?.(true));
    const go = vi.fn();
    await dom.act(() => guard?.(go));
    await press("discard");
    expect(go).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("never asks about the move a save makes, and is clean again after it", async () => {
    await dom.act(() => panels.onDirtyChange?.(true));
    await dom.act(() => panels.onSaved?.(sourceId));
    expect(onOpen).toHaveBeenCalledWith(`memora://source/${sourceId}`, { replace: true });
    const go = vi.fn();
    guard?.(go);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it("asks a new import in the import's own words", async () => {
    await dom.act(() => panels.onDirtyChange?.(true));
    await dom.act(() => guard?.(vi.fn()));
    expect(dialog()?.getAttribute("data-description")).toBe(
      "addFlow.importPanel.leave.description"
    );
  });

  it("closes the panel on Cancel, and asks nothing once the form reported itself clean", async () => {
    await dom.act(() => panels.onDirtyChange?.(true));
    await dom.act(() => panels.onDirtyChange?.(false));
    await dom.act(() => panels.onCancel?.());
    expect(onClose).toHaveBeenCalledTimes(1);
    const go = vi.fn();
    guard?.(go);
    expect(go).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });
});

describe("the import panel's first read", () => {
  // The shared setup already mounted a healthy new import: start again on a fresh DOM.
  const setApp = async (app: unknown) => {
    await dom.dispose();
    dom = createTestDom();
    (dom.window as unknown as { app: unknown }).app = app;
  };
  const mountAt = async (address: string) => {
    await dom.render(
      <Component
        t={en}
        address={address}
        mode="full"
        active
        onState={() => undefined}
        onPlace={() => undefined}
        onOpen={onOpen}
      />
    );
    await dom.act(async () => undefined);
  };
  const failing = async () => {
    throw new Error("settings could not be read");
  };

  it("opens a new import with the metadata lookup off when the settings cannot be read", async () => {
    panels = {};
    await setApp({
      settings: { getApp: failing },
      knowledge: { getSourceDetail: async () => null }
    });
    await mountAt("memora://import");
    expect(dom.document.querySelector('[data-testid="import"]')).not.toBeNull();
    expect(panels.metadataEnrichmentEnabled).toBe(false);
    expect(dom.document.body.textContent).not.toContain("could not be opened");
  });
});

describe("the old edit address (D47 A5)", () => {
  it("opens the source's page in the panel's place, with its form asked for once", async () => {
    await dom.dispose();
    dom = createTestDom();
    const getSourceDetail = vi.fn(async () => detail);
    (dom.window as unknown as { app: unknown }).app = {
      settings: { getApp: async () => ({ metadataEnrichmentEnabled: true }) },
      knowledge: { getSourceDetail }
    };
    const onRedirect = vi.fn();
    const states: string[] = [];
    await dom.render(
      <Component
        t={en}
        address={`memora://import?source=${sourceId}`}
        mode="full"
        active
        onState={(state) => states.push(state)}
        onPlace={() => undefined}
        onOpen={onOpen}
        onRedirect={onRedirect}
      />
    );
    await dom.act(async () => undefined);
    expect(onRedirect).toHaveBeenCalledWith(`memora://source/${sourceId}`);
    expect(onOpen).not.toHaveBeenCalled();
    expect(states).toEqual(["loading"]);
    expect(dom.document.querySelector('[data-testid="import"]')).toBeNull();
    expect(getSourceDetail, "the page reads the source, not this panel").not.toHaveBeenCalled();
    expect(peekEdit(sourceId)).toBe("form");
    clearEdit(sourceId);
    expect(peekEdit(sourceId), "a reload shows the page with the form closed").toBeNull();
  });

  it("replaces itself with the page where the stack gives no redirect (a root)", async () => {
    await dom.dispose();
    dom = createTestDom();
    (dom.window as unknown as { app: unknown }).app = {};
    await dom.render(
      <Component
        t={en}
        address={`memora://import?source=${sourceId}`}
        mode="full"
        active
        onState={() => undefined}
        onPlace={() => undefined}
        onOpen={onOpen}
      />
    );
    await dom.act(async () => undefined);
    expect(onOpen).toHaveBeenCalledWith(`memora://source/${sourceId}`, { replace: true });
    clearEdit(sourceId);
  });
});
