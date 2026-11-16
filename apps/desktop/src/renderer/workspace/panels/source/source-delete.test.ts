import { describe, expect, it, vi } from "vitest";

import { SourceDeletion, type DeleteApi } from "./source-delete";
import { deletePlan } from "./source-panel-model";
import { sourceFixture } from "./source-panel-fixtures";

const detail = sourceFixture();
const plan = deletePlan(detail, false);
const done = {
  deletedSources: 1,
  deletedAtomicNotes: 7,
  deletedFiles: 2,
  failedFiles: 0,
  graphCleanupFailed: false
};

function setup(
  overrides: {
    deleteSource?: DeleteApi["knowledge"]["deleteSource"];
    children?: number | "fails" | "gone";
  } = {}
) {
  const deleteSource = vi.fn(overrides.deleteSource ?? (async () => done));
  const locate = vi.fn(async () => {
    if (overrides.children === "fails") throw new Error("closed");
    if (overrides.children === "gone") return null;
    return { counts: { children: overrides.children ?? 0 } } as never;
  });
  const onDeleted = vi.fn();
  const deletion = new SourceDeletion({
    api: () => ({ knowledge: { deleteSource }, objects: { locate } }),
    onDeleted
  });
  return { deletion, deleteSource, locate, onDeleted };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("deleting a source from its panel", () => {
  it("opens the confirmation with the plan and counts the parts once, calling nothing destructive", async () => {
    const { deletion, deleteSource, locate } = setup({ children: 3 });
    expect(deletion.getSnapshot().phase).toBe("closed");
    deletion.open(detail.id, plan);
    expect(deletion.getSnapshot()).toMatchObject({
      phase: "confirm",
      plan,
      parts: { status: "loading" }
    });
    await flush();
    expect(deletion.getSnapshot().parts).toEqual({ status: "ready", children: 3 });
    expect(locate).toHaveBeenCalledTimes(1);
    expect(locate).toHaveBeenCalledWith({ address: `memora://source/${detail.id}` });
    expect(deleteSource).not.toHaveBeenCalled();
  });

  it("calls the deletion once on confirm, closes the panel and leaves nothing open", async () => {
    const { deletion, deleteSource, onDeleted } = setup();
    deletion.open(detail.id, plan);
    await flush();
    const first = deletion.proceed();
    expect(deletion.deleting).toBe(true);
    // A second press while the call runs does nothing.
    void deletion.proceed();
    await first;
    expect(deleteSource).toHaveBeenCalledTimes(1);
    expect(deleteSource).toHaveBeenCalledWith(detail.id);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(deletion.getSnapshot().phase).toBe("closed");
  });

  it("cancels without a call, and can open again", async () => {
    const { deletion, deleteSource, onDeleted } = setup();
    deletion.open(detail.id, plan);
    deletion.cancel();
    expect(deletion.getSnapshot().phase).toBe("closed");
    expect(deleteSource).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    deletion.open(detail.id, plan);
    expect(deletion.getSnapshot().phase).toBe("confirm");
  });

  it("cannot be cancelled while the call runs", async () => {
    let finish: (value: typeof done) => void = () => undefined;
    const { deletion, onDeleted } = setup({
      deleteSource: () => new Promise((resolve) => (finish = resolve))
    });
    deletion.open(detail.id, plan);
    const running = deletion.proceed();
    deletion.cancel();
    expect(deletion.getSnapshot().phase).toBe("deleting");
    finish(done);
    await running;
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("keeps the confirmation open when the call throws, and the person can try again", async () => {
    let calls = 0;
    const { deletion, deleteSource, onDeleted } = setup({
      deleteSource: async () => {
        calls += 1;
        if (calls === 1) throw new Error("closed");
        return done;
      }
    });
    deletion.open(detail.id, plan);
    await deletion.proceed();
    expect(deletion.getSnapshot()).toMatchObject({ phase: "failed", plan });
    expect(onDeleted).not.toHaveBeenCalled();
    await deletion.proceed();
    expect(deleteSource).toHaveBeenCalledTimes(2);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(deletion.getSnapshot().phase).toBe("closed");
  });

  it("cancels after a failure without calling again", async () => {
    const { deletion, deleteSource } = setup({
      deleteSource: async () => {
        throw new Error("closed");
      }
    });
    deletion.open(detail.id, plan);
    await deletion.proceed();
    deletion.cancel();
    expect(deletion.getSnapshot().phase).toBe("closed");
    expect(deleteSource).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["files that could not be removed", { ...done, failedFiles: 2 }],
    ["graph copies that could not be removed", { ...done, graphCleanupFailed: true }]
  ])("tells once, in place, when it worked but left %s", async (_name, result) => {
    const { deletion, onDeleted } = setup({ deleteSource: async () => result });
    deletion.open(detail.id, plan);
    await deletion.proceed();
    expect(deletion.getSnapshot().phase).toBe("warned");
    // The panel stays until the person has read it.
    expect(onDeleted).not.toHaveBeenCalled();
    deletion.acknowledge();
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(deletion.getSnapshot().phase).toBe("closed");
  });

  it("words the parts generally when they cannot be counted, and for a source that is gone", async () => {
    for (const children of ["fails", "gone"] as const) {
      const { deletion } = setup({ children });
      deletion.open(detail.id, plan);
      await flush();
      expect(deletion.getSnapshot().parts).toEqual({ status: "error" });
    }
  });

  it("drops a parts answer that arrives after the confirmation was cancelled", async () => {
    const { deletion } = setup({ children: 2 });
    deletion.open(detail.id, plan);
    deletion.cancel();
    await flush();
    expect(deletion.getSnapshot()).toMatchObject({ phase: "closed", plan: null });
  });

  it("ignores confirm and acknowledge when nothing is open", async () => {
    const { deletion, deleteSource, onDeleted } = setup();
    await deletion.proceed();
    deletion.acknowledge();
    deletion.cancel();
    expect(deleteSource).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
