// The DOM globals must exist before the panel's modules load: keep this import first.
import { createTestDom, type TestDom } from "../../../../test-dom";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { SourceDetail } from "../../../../../../shared/ipc";
import { bookDetail, bookParts, workbenchBookId } from "../../source-workbench-fixtures";
import { useWorkbench, type Workbench } from "../use-workbench";

/**
 * C1 through `useWorkbench`: the planner guards on what it opened on. Panel A opens the planner on
 * plan P0; panel B saves P1 (the page re-reads the container, newer, with P1); A's "Guardar plano"
 * is refused as a change and nothing is written over P1. "Recarregar" replaces the base and says the
 * stored plan changed; only then does A's save go out, guarded by the new stamp.
 */

const pt = createTranslator("pt-BR");
const now = new Date(2026, 10, 22, 10, 0).getTime();
let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

describe("the planner's base (C1)", () => {
  it("a re-read between open and save never swaps the stamp: another panel's plan is not overwritten", async () => {
    const opened = bookDetail("pt-BR", now);
    const moved = structuredClone(opened) as SourceDetail;
    moved.updatedAt = new Date(Date.parse(opened.updatedAt) + 60_000).toISOString();
    (moved.metadata.descriptor as Record<string, unknown>).tableOfContents = [
      { number: "1", title: "Plano do outro painel" }
    ];
    const api = {
      knowledge: {
        getSourceDetail: vi.fn(async (id: string) => (id === workbenchBookId ? moved : null))
      },
      library: { parts: vi.fn(async () => ({ parts: bookParts("pt-BR", now) })) },
      ingestion: {
        editSource: vi.fn(async () => ({
          sourceItemId: workbenchBookId,
          documentId: null,
          contentChanged: false
        }))
      },
      onAppEvent: () => () => undefined
    };
    Object.defineProperty(dom.window, "app", { configurable: true, value: api });
    const seen: { bench: Workbench | null } = { bench: null };
    function Probe({ detail }: { detail: SourceDetail }) {
      const workbench = useWorkbench({
        t: pt,
        detail,
        active: true,
        onOpen: vi.fn(),
        api: () => api as never
      });
      useEffect(() => {
        seen.bench = workbench;
      });
      return null;
    }
    await dom.render(<Probe detail={opened} />);
    await dom.act(() => vi.waitFor(() => expect(seen.bench?.read.status).toBe("ready")));
    await dom.act(() => seen.bench!.openPanel("plan"));
    const base = seen.bench!.planBase!;
    expect(base.updatedAt).toBe(opened.updatedAt);
    const planAtOpen = base.plan;
    expect(planAtOpen?.length).toBeGreaterThan(1);

    // The page reads the container again (another panel saved P1).
    await dom.render(<Probe detail={moved} />);
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 200))));
    expect(seen.bench!.planBase, "the base stays what the planner opened on").toEqual(base);

    const mine = [{ number: "1", title: "Meu plano colado" }];
    expect(await seen.bench!.savePlan(mine)).toEqual({ status: "changed" });
    expect(api.ingestion.editSource).not.toHaveBeenCalled();

    // "Recarregar": the base is the new read, and the planner is told the stored plan changed.
    let reload: { ok: boolean; planChanged: boolean } | null = null;
    await dom.act(async () => {
      reload = await seen.bench!.reloadContainer();
    });
    expect(reload).toEqual({ ok: true, planChanged: true });
    expect(seen.bench!.planBase).toEqual({
      updatedAt: moved.updatedAt,
      plan: [{ number: "1", title: "Plano do outro painel" }]
    });
    expect(await seen.bench!.savePlan(mine)).toMatchObject({ status: "saved" });
    const call = api.ingestion.editSource.mock.calls[0] as unknown as [
      { expectedUpdatedAt: string; descriptor: { tableOfContents: unknown } }
    ];
    expect(call[0].expectedUpdatedAt).toBe(new Date(moved.updatedAt).toISOString());
    expect(call[0].descriptor.tableOfContents).toEqual(mine);
  });

  it("a door pressed while the planner is open never captures again (K2, the probe stamp2)", async () => {
    const { api, opened, moved, seen, Probe } = await setup();
    await dom.render(<Probe detail={opened} />);
    await dom.act(() => vi.waitFor(() => expect(seen.bench?.read.status).toBe("ready")));
    await dom.act(() => seen.bench!.openPanel("plan"));
    const base = seen.bench!.planBase!;
    await dom.render(<Probe detail={moved} />);
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 200))));
    expect(await seen.bench!.savePlan([{ number: "1", title: "A" }])).toEqual({
      status: "changed"
    });
    // The margin's "Editar plano" while the planner is still open.
    await dom.act(() => seen.bench!.openPanel("plan"));
    expect(seen.bench!.planBase).toEqual(base);
    expect(await seen.bench!.savePlan([{ number: "1", title: "Meu plano" }])).toEqual({
      status: "changed"
    });
    expect(api.ingestion.editSource).not.toHaveBeenCalled();
  });

  it("opened again right after its own save, guards on the stamp that save left (K2)", async () => {
    const { api, opened, seen, Probe, store } = await setup();
    store.current = opened;
    await dom.render(<Probe detail={opened} />);
    await dom.act(() => vi.waitFor(() => expect(seen.bench?.read.status).toBe("ready")));
    await dom.act(() => seen.bench!.openPanel("plan"));
    // The save moves the container's stamp (main writes a new updatedAt).
    const after = new Date(Date.parse(opened.updatedAt) + 5_000).toISOString();
    api.ingestion.editSource.mockImplementationOnce(async () => {
      store.current = { ...opened, updatedAt: after };
      return { sourceItemId: workbenchBookId, documentId: null, contentChanged: false };
    });
    const mine = [{ number: "1", title: "Meu plano" }];
    let first: unknown = null;
    await dom.act(async () => {
      first = await seen.bench!.savePlan(mine);
    });
    expect(first).toEqual({ status: "saved", updatedAt: after });
    await dom.act(() => seen.bench!.closePanel());
    // Before the page reads again: the base is the save's own stamp, never a false "changed".
    await dom.act(() => seen.bench!.openPanel("plan"));
    expect(seen.bench!.planBase).toEqual({ updatedAt: after, plan: mine });
    expect(await seen.bench!.savePlan(mine)).toMatchObject({ status: "saved" });
  });
});

async function setup() {
  const opened = bookDetail("pt-BR", now);
  const moved = structuredClone(opened) as SourceDetail;
  moved.updatedAt = new Date(Date.parse(opened.updatedAt) + 60_000).toISOString();
  (moved.metadata.descriptor as Record<string, unknown>).tableOfContents = [
    { number: "1", title: "Plano do outro painel" }
  ];
  const store = { current: moved };
  const api = {
    knowledge: {
      getSourceDetail: vi.fn(async (id: string) => (id === workbenchBookId ? store.current : null))
    },
    library: { parts: vi.fn(async () => ({ parts: bookParts("pt-BR", now) })) },
    ingestion: {
      editSource: vi.fn(async () => ({
        sourceItemId: workbenchBookId,
        documentId: null,
        contentChanged: false
      }))
    },
    onAppEvent: () => () => undefined
  };
  Object.defineProperty(dom.window, "app", { configurable: true, value: api });
  const seen: { bench: Workbench | null } = { bench: null };
  function Probe({ detail }: { detail: SourceDetail }) {
    const workbench = useWorkbench({
      t: pt,
      detail,
      active: true,
      onOpen: vi.fn(),
      api: () => api as never
    });
    useEffect(() => {
      seen.bench = workbench;
    });
    return null;
  }
  return { api, opened, moved, seen, Probe, store };
}
