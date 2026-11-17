// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "./test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { PanelFrame } from "./PanelFrame";

// Gate U2 b, 25/40: landed on a passage, a source page showed its path and not which source was
// open. Once the page's heading slides under the ribbon, the header names the object.
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const noop = () => undefined;
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const rect = (bottom: number) => () => ({ bottom }) as DOMRect;

async function mount(address = `memora://source/${uuid(1)}`, work?: string) {
  await dom.render(
    <PanelFrame
      t={createTranslator("pt-BR")}
      surface="source"
      address={address}
      kind="source"
      kindLabel="Fonte"
      title="Complete streets: lessons from two Andean cities"
      mode="full"
      top
      active={false}
      state="success"
      canBack={false}
      canForward={false}
      onBack={noop}
      onForward={noop}
      onClose={noop}
      onOpen={noop}
    >
      <h1 data-header-context={work}>Complete streets: lessons from two Andean cities</h1>
    </PanelFrame>
  );
}

async function scrollWith(headingBottom: number) {
  const body = dom.host.querySelector<HTMLElement>("[data-panel-body]")!;
  const ribbon = body.querySelector<HTMLElement>("[data-ribbon-stuck], .sticky")!;
  Object.assign(ribbon, { getBoundingClientRect: rect(96) });
  Object.assign(body.querySelector("h1")!, { getBoundingClientRect: rect(headingBottom) });
  await dom.act(() => {
    body.dispatchEvent(new dom.window.Event("scroll"));
  });
}

const headerTitle = () => dom.host.querySelector("header [data-header-title]");

describe("the panel header once the page's heading has scrolled away", () => {
  it("names the object beside its kind, and only then", async () => {
    await mount();
    expect(headerTitle()).toBeNull();
    // The heading still shows below the ribbon: the header stays "Fonte".
    await scrollWith(140);
    expect(headerTitle()).toBeNull();
    // A passage landing scrolled it under the ribbon: the header says which source is open.
    await scrollWith(80);
    expect(headerTitle()?.textContent).toBe("Complete streets: lessons from two Andean cities");
    expect(headerTitle()?.getAttribute("title")).toBe(
      "Complete streets: lessons from two Andean cities"
    );
    // Back at the top, the page's own heading names it again.
    await scrollWith(140);
    expect(headerTitle()).toBeNull();
  });

  it("starts another object with its own heading in view, one shown before too (A, B, A)", async () => {
    await mount();
    await scrollWith(80);
    expect(headerTitle()).not.toBeNull();
    await mount(`memora://source/${uuid(2)}`);
    expect(headerTitle()).toBeNull();
    // Back to the first object with no scroll between: its heading is in view, the header plain.
    await mount();
    expect(headerTitle()).toBeNull();
  });

  it("names a part with its work first, the work cut before the part (gate U2, 11-17)", async () => {
    await mount(`memora://source/${uuid(3)}`, "Urban mobility in the Andes");
    await scrollWith(80);
    const work = headerTitle()?.querySelector("[data-header-context]");
    expect(work?.textContent).toBe("Urban mobility in the Andes");
    expect(work?.className).toContain("shrink-[100]");
    expect(headerTitle()?.textContent).toBe(
      "Urban mobility in the AndesComplete streets: lessons from two Andean cities"
    );
    expect(headerTitle()?.getAttribute("title")).toBe(
      "Urban mobility in the Andes › Complete streets: lessons from two Andean cities"
    );
    // A whole work keeps its own title alone.
    await mount();
    await scrollWith(80);
    expect(headerTitle()?.querySelector("[data-header-context]")).toBeNull();
  });

  it("names the frame with words, never the header's decorative dot", async () => {
    await mount();
    await scrollWith(80);
    const frame = dom.host.querySelector("section")!;
    expect(frame.getAttribute("aria-label")).toBe(
      "Fonte: Complete streets: lessons from two Andean cities"
    );
    expect(frame.hasAttribute("aria-labelledby")).toBe(false);
    expect(headerTitle()?.getAttribute("aria-hidden")).toBe("true");
  });
});
