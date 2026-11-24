// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { useRef, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { SourceSnapshot } from "./source-controller";
import { SourceDeletion, type DeleteApi, type DeleteSnapshot } from "./source-delete";
import { SourceDeleteDialog, deleteDialogState } from "./source-delete-dialog";
import { deletePlan } from "./source-panel-model";
import { SourceMenu } from "./source-menu";
import { SourcePanelView } from "./SourcePanelView";
import { runningProgress, sourceFixture, sourceFixtureAddress } from "./source-panel-fixtures";

const en = createTranslator("en");
const detail = sourceFixture();
const readAt = Date.now();
const done = {
  deletedSources: 1,
  deletedAtomicNotes: 7,
  deletedFiles: 2,
  failedFiles: 0,
  graphCleanupFailed: false
};
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

function over(
  deleteSource: DeleteApi["knowledge"]["deleteSource"] = async () => done,
  children = 3
) {
  const onDeleted = vi.fn();
  const api = {
    knowledge: { deleteSource: vi.fn(deleteSource) },
    objects: { locate: vi.fn(async () => ({ counts: { children } }) as never) }
  };
  const deletion = new SourceDeletion({ api: () => api, onDeleted });
  return { deletion, api, onDeleted };
}

/** The panel's wiring, in a test: the page, its overflow, and the dialog the panel hosts. */
function Host({ deletion }: { deletion: SourceDeletion }) {
  const state = useSyncExternalStore(deletion.subscribe, deletion.getSnapshot);
  const menuRef = useRef<HTMLButtonElement>(null);
  const snapshot: SourceSnapshot = {
    load: { status: "ready", detail },
    strip: { status: "ready", progress: runningProgress() },
    paths: new Map(),
    parts: new Map(),
    cost: { status: "idle" },
    action: { status: "idle" },
    firstSource: false,
    readAt,
    relationsEpoch: 0
  };
  return (
    <>
      <SourcePanelView
        t={en}
        address={sourceFixtureAddress}
        mode="full"
        detail={detail}
        snapshot={snapshot}
        deleting={state.phase === "deleting"}
        menuRef={menuRef}
        handlers={{
          onOpen: vi.fn(),
          onRetryStrip: vi.fn(),
          onRun: vi.fn(),
          want: vi.fn(),
          onDelete: () => deletion.open(detail.id, deletePlan(detail, true))
        }}
      />
      <SourceDeleteDialog
        t={en}
        snapshot={state}
        onCancel={() => deletion.cancel()}
        onConfirm={() => void deletion.proceed()}
        onAcknowledge={() => deletion.acknowledge()}
        returnFocus={() => menuRef.current?.focus()}
      />
    </>
  );
}

const click = (element: Element) =>
  dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
const buttons = () => Array.from(dom.document.querySelectorAll("button"));
const named = (text: string) =>
  buttons().find((button) => button.textContent?.trim() === text) as HTMLButtonElement;
const dialogText = () => dom.document.querySelector('[role="dialog"]')?.textContent ?? "";
const settle = () =>
  dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

/** Opens the overflow and chooses "Delete source…". */
async function chooseDelete() {
  const trigger = dom.document.querySelector("[data-source-menu]") as HTMLElement;
  expect(trigger.getAttribute("aria-label")).toBe("More actions");
  dom.key(trigger, "Enter");
  const item = Array.from(dom.document.querySelectorAll('[role="menuitem"]')).find((candidate) =>
    candidate.textContent?.includes("Delete source…")
  ) as HTMLElement;
  expect(item, "the overflow offers Delete source…").toBeTruthy();
  await click(item);
  await settle();
}

describe("the Source panel's delete action, in the DOM", () => {
  it("has the overflow beside the title and no dialog until the item is chosen", async () => {
    const { deletion } = over();
    await dom.render(<Host deletion={deletion} />);
    expect(dom.document.querySelector("[data-source-menu]")).not.toBeNull();
    expect(dom.document.querySelector('[role="dialog"]')).toBeNull();
    // The destructive action is not on the page: only in the overflow, then in the confirmation.
    expect(buttons().some((button) => button.textContent?.includes("Delete source"))).toBe(false);
  });

  it("opens a dialog that names the source, what goes and what stays, with Cancel first", async () => {
    const { deletion, api } = over();
    await dom.render(<Host deletion={deletion} />);
    await chooseDelete();
    const text = dialogText();
    expect(text).toContain(`Delete “${detail.title}”?`);
    expect(text).toContain("It cannot be undone.");
    expect(text).toContain("7 notes made from it");
    expect(text).toContain("4 passages of its text");
    expect(text).toContain(
      "1\u00a0connection · 1\u00a0suggestion between its notes and other notes"
    );
    expect(text).toContain("3 parts inside it, with their notes and passages");
    expect(text).toContain("Notes still being made stop now");
    expect(text).toContain("Your other sources and notes");
    // T243 r3: the removals are under "Goes with it"; "Stays" names only what stays.
    expect(text).toContain("the copies the app stored for it; if an Obsidian vault is connected");
    expect(text).toContain("The original file on your computer");
    expect(text).not.toContain("the app removes only the copy it stored");
    const inDialog = Array.from(
      (dom.document.querySelector('[role="dialog"]') as Element).querySelectorAll("button")
    ).map((button) => button.textContent?.trim());
    // Cancel before the destructive button (it is on the right); the corner close control is last.
    expect(inDialog.indexOf("Cancel")).toBeLessThan(inDialog.indexOf("Delete source"));
    expect(api.knowledge.deleteSource).not.toHaveBeenCalled();
    expect(
      (dom.document.querySelector("[data-surface='source-delete']") as HTMLElement).dataset.state
    ).toBe("success");
  });

  it("cancels without a call, and the page is as it was", async () => {
    const { deletion, api, onDeleted } = over();
    await dom.render(<Host deletion={deletion} />);
    await chooseDelete();
    await click(named("Cancel"));
    expect(dom.document.querySelector('[role="dialog"]')).toBeNull();
    expect(api.knowledge.deleteSource).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("Esc cancels, as the dialog primitive does", async () => {
    const { deletion, api } = over();
    await dom.render(<Host deletion={deletion} />);
    await chooseDelete();
    const dialog = dom.document.querySelector('[role="dialog"]') as HTMLElement;
    await dom.act(() => void dom.key(dialog, "Escape"));
    expect(dom.document.querySelector('[role="dialog"]')).toBeNull();
    expect(api.knowledge.deleteSource).not.toHaveBeenCalled();
  });

  it("deletes once on confirm and hands the panel the close", async () => {
    const { deletion, api, onDeleted } = over();
    await dom.render(<Host deletion={deletion} />);
    await chooseDelete();
    await click(named("Delete source"));
    await settle();
    expect(api.knowledge.deleteSource).toHaveBeenCalledTimes(1);
    expect(api.knowledge.deleteSource).toHaveBeenCalledWith(detail.id);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(dom.document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("stays open with one sentence in place when the call fails, and tries again on request", async () => {
    let calls = 0;
    const { deletion, api, onDeleted } = over(async () => {
      calls += 1;
      if (calls === 1) throw new Error("closed");
      return done;
    });
    await dom.render(<Host deletion={deletion} />);
    await chooseDelete();
    await click(named("Delete source"));
    await settle();
    expect(dialogText()).toContain("The source could not be deleted. It is still in your library.");
    expect(dom.document.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(
      (dom.document.querySelector("[data-surface='source-delete']") as HTMLElement).dataset.state
    ).toBe("error");
    expect(onDeleted).not.toHaveBeenCalled();
    await click(named("Delete source"));
    await settle();
    expect(api.knowledge.deleteSource).toHaveBeenCalledTimes(2);
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("warns once, inline, when files or graph copies could not be removed, then closes the panel", async () => {
    const { deletion, onDeleted } = over(async () => ({ ...done, failedFiles: 1 }));
    await dom.render(<Host deletion={deletion} />);
    await chooseDelete();
    await click(named("Delete source"));
    await settle();
    expect(dialogText()).toContain("Source deleted");
    expect(dialogText()).toContain(
      "The source was deleted, but some files or graph copies could not be removed."
    );
    expect(onDeleted).not.toHaveBeenCalled();
    await click(named("Close"));
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(dom.document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("disables both buttons while the call runs and names what it does", async () => {
    let finish: (value: typeof done) => void = () => undefined;
    const { deletion } = over(() => new Promise((resolve) => (finish = resolve)));
    await dom.render(<Host deletion={deletion} />);
    await chooseDelete();
    await click(named("Delete source"));
    // While it runs the destructive button is disabled and says what it does.
    expect(named("Deleting…").disabled).toBe(true);
    expect(named("Cancel").disabled).toBe(true);
    await dom.act(async () => finish(done));
  });
});

describe("the overflow during a run (S6)", () => {
  it("keeps every item it can still do available, and Rename beside the title waits with its reason", async () => {
    const { deletion } = over();
    await dom.render(<Host deletion={deletion} />);
    // The fixture's run is unfinished: the title's Rename is the kit's unavailable link.
    expect(dom.document.querySelector("[data-rename]")?.getAttribute("aria-disabled")).toBe("true");
    dom.key(dom.document.querySelector("[data-source-menu]") as HTMLElement, "Enter");
    const item = dom.document.querySelector("[data-delete-source]");
    // Deleting stops the run, and the confirmation says so: it stays available.
    expect(item?.getAttribute("aria-disabled")).toBeNull();
    expect(item?.hasAttribute("data-disabled")).toBe(false);
  });

  it("says why adding a part stays available while the notes are made", async () => {
    await dom.render(
      <SourceMenu
        t={en}
        portal={false}
        running
        availability={{ enabled: true }}
        onDelete={vi.fn()}
        addPart={{ label: en("sourcePage.actions.addPart.sections"), onSelect: vi.fn() }}
      />
    );
    dom.key(dom.document.querySelector("[data-source-menu]") as HTMLElement, "Enter");
    const part = dom.document.querySelector("[data-add-part]");
    expect(part?.hasAttribute("data-disabled")).toBe(false);
    expect(part?.textContent).toContain(en("sourcePage.actions.addPartRunning"));
  });
});

describe("the dialog's state, as the screens report it", () => {
  const base = (over: Partial<DeleteSnapshot>): DeleteSnapshot => ({
    phase: "confirm",
    plan: deletePlan(detail, false),
    parts: { status: "ready", children: 0 },
    ...over
  });

  it("is loading while the parts are counted, error after a failed call, empty when nothing was made", () => {
    expect(deleteDialogState(base({ parts: { status: "loading" } }))).toBe("loading");
    expect(deleteDialogState(base({ phase: "failed" }))).toBe("error");
    expect(
      deleteDialogState(
        base({ plan: { ...deletePlan(detail, false), notes: 0, connections: 0, suggestions: 0 } })
      )
    ).toBe("empty");
    expect(deleteDialogState(base({}))).toBe("success");
    expect(deleteDialogState(base({ parts: { status: "error" } }))).toBe("success");
  });
});
