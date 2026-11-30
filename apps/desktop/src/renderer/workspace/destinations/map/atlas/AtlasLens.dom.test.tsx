// The DOM globals must exist before React loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { TopicsAtlasSchema } from "../../../../../shared/ipc-topics-atlas";
import library from "./__fixtures__/atlas-library.json";
import { AtlasLens } from "./AtlasLens";

const t = createTranslator("en");
let dom: TestDom;
const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const lens = (read: () => Promise<unknown>, onState = vi.fn()) => (
  <AtlasLens
    t={t}
    active
    onOpenNote={vi.fn()}
    onOpenTopic={vi.fn()}
    onState={onState}
    read={read as never}
  />
);

describe("the Atlas lens", () => {
  it("says it is drawing, then that there is nothing to draw for a library with no tree", async () => {
    const onState = vi.fn();
    let answer: (value: null) => void = () => undefined;
    await dom.render(lens(() => new Promise((resolve) => (answer = resolve)), onState));
    expect(dom.host.textContent).toContain(t("map.atlas.loading"));
    expect(dom.host.querySelector('[data-surface="map-atlas"]')?.getAttribute("data-state")).toBe(
      "loading"
    );
    await dom.act(async () => answer(null));
    await settle();
    expect(dom.host.textContent).toContain(t("map.atlas.empty.title"));
    expect(onState).toHaveBeenLastCalledWith("empty");
    // The view control is there in every state, and waits for a map.
    const modes = [...dom.host.querySelectorAll("button")].filter((button) =>
      [t("map.atlas.mode.flat"), t("map.atlas.mode.relief")].includes(button.textContent ?? "")
    );
    expect(modes.length).toBe(2);
    expect(modes.every((button) => button.disabled)).toBe(true);
  });

  it("offers to try again when the read fails, and reads again", async () => {
    const read = vi.fn(() => Promise.reject(new Error("topics.errors.unavailable")));
    await dom.render(lens(read));
    await settle();
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(
      t("map.atlas.error.title")
    );
    const retry = [...dom.host.querySelectorAll("button")].find(
      (button) => button.textContent === t("map.atlas.error.retry")
    )!;
    await dom.act(async () => retry.click());
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("says so when the computer gives the map no WebGL (the test DOM gives none)", async () => {
    const atlas = TopicsAtlasSchema.parse(library);
    await dom.render(lens(() => Promise.resolve(atlas)));
    await settle();
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(
      t("map.atlas.error.webgl")
    );
  });
});
