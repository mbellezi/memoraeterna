import { act } from "react";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { fixtureId, relationItem } from "./note-page-fixtures";
import { NoteRelations } from "./NoteRelations";

/**
 * Gate U2, 11-17 (finding 55): each Conexões row in a panel's body named a part of a source
 * ("Introduction") where the design record puts the related note's path (6.3 wide sheet, column 2;
 * 10.1 "Relation rows always show the target path in the row itself"). Mounted for real, so the
 * path read (`objects.resolveMany`) runs as it does in the app.
 */

function installDom() {
  const { window, document } = parseHTML("<!doctype html><html><body></body></html>");
  (window as unknown as Record<string, unknown>).location = { protocol: "http:" };
  const provided: Record<string, unknown> = {
    window,
    document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true
  };
  for (const [name, value] of Object.entries(provided))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return { window: window as unknown as { app: Record<string, unknown> }, document };
}

let dom: ReturnType<typeof installDom>;
let unmount: (() => void) | null = null;

beforeEach(() => {
  dom = installDom();
});
afterEach(() => {
  unmount?.();
  unmount = null;
  for (const key of ["window", "document", "navigator", "HTMLElement", "IS_REACT_ACT_ENVIRONMENT"])
    delete (globalThis as Record<string, unknown>)[key];
});

const t = createTranslator("pt-BR");
const noop = () => undefined;
const none = { items: [], total: 0 };
const idle = { status: "idle" as const };

const other = (n: number, title: string) => ({
  ...relationItem().other,
  id: fixtureId(n),
  title,
  sourceTitle: "Introduction"
});

async function mount(view: "full" | "summary") {
  const { createRoot } = await import("react-dom/client");
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as HTMLElement);
  await act(async () => {
    root.render(
      <NoteRelations
        t={t}
        thisId={fixtureId(1)}
        thisPrimary={null}
        relations={{
          total: 2,
          items: [
            relationItem({ id: fixtureId(10), other: other(11, "Curva clássica") }),
            relationItem({
              id: fixtureId(12),
              state: "suggested",
              probability: 0.7,
              other: other(13, "Ponto de 24 horas")
            })
          ]
        }}
        withdrawn={none}
        earlierVersions={none}
        openCard={null}
        explanations={{}}
        reviews={{}}
        more={{ shown: idle, withdrawn: idle, earlier: idle }}
        withdrawnOpen={false}
        focusRequest={null}
        view={view}
        embedded
        onCardEvent={noop}
        onOpenNote={noop}
        onRetryExplanation={noop}
        onReview={noop}
        onToggleWithdrawn={noop}
        onFocusHandled={noop}
        onShowMore={noop}
      />
    );
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  unmount = () => act(() => root.unmount());
  return container as unknown as HTMLElement;
}

const crumbs = (titles: string[]) =>
  titles.map((title, index) => ({ kind: "topic", id: fixtureId(500 + index), title }));

describe("a relation row in a panel's body", () => {
  it("says where the other note sits, as the context panel's row does, never a source's part", async () => {
    const resolveMany = vi.fn(async ({ addresses }: { addresses: string[] }) => ({
      items: Object.fromEntries(
        addresses.map((address) => [
          address,
          {
            address,
            kind: "note",
            title: "",
            status: "current",
            preview: "",
            updatedAt: "2026-11-12T01:26:00.000Z",
            path: address.endsWith(fixtureId(11))
              ? crumbs(["Memória", "Esquecimento", "Replicação experimental do esquecimento"])
              : crumbs(["Replicação experimental do esquecimento"])
          }
        ])
      ),
      missing: []
    }));
    dom.window.app = { objects: { resolveMany }, onAppEvent: () => noop };
    const html = (await mount("full")).innerHTML;
    expect(resolveMany).toHaveBeenCalledWith({
      addresses: [`memora://note/${fixtureId(11)}`, `memora://note/${fixtureId(13)}`].sort(),
      include: { path: true }
    });
    // Deep paths keep the last two crumbs after "…", as the context panel's path line does.
    expect(html).toContain("… › </span>Esquecimento › Replicação experimental do esquecimento");
    expect(html.split("Onde está").length - 1).toBe(2);
    expect(html).not.toContain("Introduction");
  });

  it("reads no path for the stance summary, which draws no rows", async () => {
    const resolveMany = vi.fn(async () => ({ items: {}, missing: [] }));
    dom.window.app = { objects: { resolveMany }, onAppEvent: () => noop };
    await mount("summary");
    expect(resolveMany).not.toHaveBeenCalled();
  });
});
