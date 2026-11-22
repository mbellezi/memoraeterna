// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../workspace/test-dom";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { NoteLeaveDialog } from "./note-page/NoteLeaveDialog";
import { ConfirmDialog } from "./ui/confirm-dialog";
import { TopicNameDialog } from "./topics/ops/TopicNameDialog";

/**
 * The dialogs that were native `<dialog>` elements (T219, D17) now stand on `ui/dialog`: focus goes
 * in when they open, stays inside, and returns to the control that was focused when they close.
 */
const t = createTranslator("en");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
  Object.defineProperty(globalThis, "HTMLFormElement", {
    value: (dom.window as unknown as { HTMLFormElement?: unknown }).HTMLFormElement ?? class {},
    configurable: true,
    writable: true
  });
  // Radix moves focus with `element.focus()`: route it to the page's focus, as a browser would.
  Object.defineProperty(dom.window.HTMLElement.prototype, "focus", {
    value(this: HTMLElement) {
      dom.focus(this);
    },
    configurable: true,
    writable: true
  });
});
afterEach(async () => {
  await dom.dispose();
});

const noop = () => undefined;
const settle = () =>
  dom.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

/** The page with an opener button, the dialog beside it while `dialog` is given. */
const page = (dialog: ReactElement | null) => (
  <div>
    <button id="opener" type="button">
      Open
    </button>
    {dialog}
  </div>
);

const opener = () => dom.document.getElementById("opener") as HTMLButtonElement;

describe("the dialogs that left the native <dialog>", () => {
  it("starts the leave question on 'Keep editing' and gives focus back to the opener on close", async () => {
    await dom.render(page(null));
    dom.focus(opener());
    await dom.render(
      page(<NoteLeaveDialog t={t} portal={false} onKeepEditing={noop} onDiscard={noop} />)
    );
    await settle();
    const dialog = dom.host.querySelector('[role="alertdialog"]');
    expect(dialog).not.toBeNull();
    // Keeping the edit is the safe default.
    expect(dom.document.activeElement?.textContent).toBe("Keep editing");
    expect(dialog?.contains(dom.document.activeElement)).toBe(true);
    await dom.render(page(null));
    await settle();
    expect(dom.document.activeElement).toBe(opener());
  });

  it("starts the name dialog in its field and gives focus back to the opener on close", async () => {
    await dom.render(page(null));
    dom.focus(opener());
    await dom.render(
      page(
        <TopicNameDialog
          t={t}
          portal={false}
          parentTitle="Memory"
          top={false}
          busy={false}
          error={null}
          onSubmit={noop}
          onCancel={noop}
        />
      )
    );
    await settle();
    const dialog = dom.host.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dom.document.activeElement?.tagName).toBe("INPUT");
    expect(dialog?.contains(dom.document.activeElement)).toBe(true);
    await dom.render(page(null));
    await settle();
    expect(dom.document.activeElement).toBe(opener());
  });

  it("gives focus back to the opener when a state-opened confirmation closes, with no trigger", async () => {
    const confirm = (open: boolean) =>
      page(
        <ConfirmDialog
          t={t}
          portal={false}
          open={open}
          onOpenChange={noop}
          title="Delete?"
          confirmLabel="Delete"
          danger
          onConfirm={() => null}
        />
      );
    await dom.render(confirm(false));
    dom.focus(opener());
    await dom.render(confirm(true));
    await settle();
    expect(dom.host.querySelector('[role="dialog"]')?.contains(dom.document.activeElement)).toBe(
      true
    );
    await dom.render(confirm(false));
    await settle();
    expect(dom.document.activeElement).toBe(opener());
  });

  it("closes the leave question on Escape as 'keep editing'", async () => {
    let kept = 0;
    await dom.render(
      page(
        <NoteLeaveDialog t={t} portal={false} onKeepEditing={() => (kept += 1)} onDiscard={noop} />
      )
    );
    await settle();
    dom.key(dom.document.activeElement ?? dom.host, "Escape");
    expect(kept).toBe(1);
  });
});
