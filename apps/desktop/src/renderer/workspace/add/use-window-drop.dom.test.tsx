// The DOM globals must exist before anything loads: keep this import first.
import { createTestDom, type TestDom } from "../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useSwallowFileDrops } from "./use-window-drop";

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

function Probe() {
  useSwallowFileDrops();
  return <p>nothing here takes a drop</p>;
}

function drag(type: string, types: string[]) {
  const event = new dom.window.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types, files: [], items: [] } });
  dom.window.dispatchEvent(event);
  return event;
}

describe("a drop where nothing imports it", () => {
  it("is swallowed, so the window never opens the file in place of the app", async () => {
    await dom.render(<Probe />);
    expect(drag("dragover", ["Files"]).defaultPrevented).toBe(true);
    expect(drag("drop", ["Files"]).defaultPrevented).toBe(true);
  });

  it("leaves a dragged text or link alone", async () => {
    await dom.render(<Probe />);
    expect(drag("drop", ["text/plain"]).defaultPrevented).toBe(false);
    expect(drag("dragover", ["text/uri-list"]).defaultPrevented).toBe(false);
  });

  it("stops listening once the screen is gone", async () => {
    await dom.render(<Probe />);
    await dom.dispose();
    expect(drag("drop", ["Files"]).defaultPrevented).toBe(false);
  });
});
