// The DOM globals must exist before the panel's modules load: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useScrollToCitation } from "./source-tab-bodies";

// Gate U2, fifth reading: landed on a passage at 960, the light capture showed the passage about
// 100 px lower than the dark one, the previous line on the ribbon's hairline. The theme was not
// the cause: an animated landing was taken before the text above it settled (the fonts, the
// reader's images). The landing is now instant and lands again when they settle, until the person
// scrolls. The live capture is the proof (orchestrator); this pins the rule.

let dom: TestDom;
let settleFonts: () => void = () => undefined;

beforeEach(() => {
  dom = createTestDom();
  const ready = new Promise<void>((done) => {
    settleFonts = done;
  });
  Object.defineProperty(dom.document, "fonts", { configurable: true, value: { ready } });
});
afterEach(async () => {
  await dom.dispose();
});

function Reader({ chunkId }: { chunkId: string }) {
  useScrollToCitation(chunkId, "passage");
  return (
    <div>
      <h2>Results</h2>
      <div id="cited-passage" tabIndex={-1}>
        The passage
      </div>
    </div>
  );
}

const frame = () => new Promise<void>((done) => setTimeout(done, 20));

async function mount() {
  await dom.render(<Reader chunkId="c1" />);
  const heading = dom.host.querySelector("h2") as HTMLElement;
  const passage = dom.host.querySelector("#cited-passage") as HTMLElement;
  const scrolls: ScrollIntoViewOptions[] = [];
  heading.scrollIntoView = (options) => {
    scrolls.push(options as ScrollIntoViewOptions);
  };
  const focus = vi.fn();
  passage.focus = focus;
  return { scrolls, focus };
}

describe("landing on a cited passage", () => {
  it("lands at once, by the heading that opens its section, and focuses the passage once", async () => {
    const { scrolls, focus } = await mount();
    await dom.act(frame);
    expect(scrolls).toEqual([{ behavior: "auto", block: "start" }]);
    expect(focus).toHaveBeenCalledTimes(1);
    // The fonts settle: it lands again in the same place, and the focus is not moved again.
    await dom.act(async () => {
      settleFonts();
      await frame();
    });
    expect(scrolls).toHaveLength(2);
    expect(scrolls.every((options) => options.behavior === "auto")).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("leaves the scroll to the person once they take it over", async () => {
    const { scrolls } = await mount();
    await dom.act(frame);
    dom.window.dispatchEvent(new dom.window.Event("wheel"));
    await dom.act(async () => {
      settleFonts();
      await frame();
    });
    expect(scrolls).toHaveLength(1);
  });
});
