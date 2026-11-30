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

  it("laid flat, says the library in words: the scale's four steps and the areas with their notes", async () => {
    const atlas = TopicsAtlasSchema.parse(library);
    await dom.render(
      <AtlasLens
        t={t}
        active
        onOpenNote={vi.fn()}
        onOpenTopic={vi.fn()}
        read={() => Promise.resolve(atlas)}
        readPage={() => Promise.resolve(null)}
        frame={{ mode: "flat" }}
      />
    );
    await settle();
    expect(dom.host.querySelector('[data-surface="map-atlas"]')?.getAttribute("data-state")).toBe(
      "success"
    );
    expect(dom.host.textContent).toContain(t("map.atlas.whole2"));
    const steps = [...dom.host.querySelectorAll("[data-atlas-scale] button")];
    expect(steps.map((step) => step.textContent)).toEqual([
      `1${t("map.atlas.scale.areas")}${t("map.atlas.scale.areasSays")}`,
      `2${t("map.atlas.scale.topics")}${t("map.atlas.scale.topicsSays")}`,
      `3${t("map.atlas.scale.subtopics")}${t("map.atlas.scale.subtopicsSays")}`,
      `4${t("map.atlas.scale.notes")}${t("map.atlas.scale.notesSays")}`
    ]);
    expect(steps[0]!.getAttribute("aria-current")).toBe("step");
    const rows = [...dom.host.querySelectorAll("[data-atlas-areas] tbody tr")];
    expect(rows.length).toBe(12);
    // The largest area first, with its notes and what arrived this week.
    const first = [...rows[0]!.querySelectorAll("th, td")].map((cell) => cell.textContent);
    const largest = [...atlas.topics.filter((topic) => topic.depth === 1)].sort(
      (a, b) => b.notes - a.notes
    )[0]!;
    expect(first[0]).toBe(largest.title);
    expect(first[1]).toBe(largest.notes.toLocaleString());
    expect(first[3]).toBe(largest.newNotes > 0 ? `+${largest.newNotes}` : "–");
    // A row chooses its area: the panel reads the topic out.
    await dom.act(async () => (rows[0]!.querySelector("button") as HTMLButtonElement).click());
    await settle();
    expect(dom.host.querySelector("aside h2")?.textContent).toBe(largest.title);
  });

  it("says so when the computer gives the map no WebGL (the test DOM gives none)", async () => {
    const atlas = TopicsAtlasSchema.parse(library);
    await dom.render(
      <AtlasLens
        t={t}
        active
        onOpenNote={vi.fn()}
        onOpenTopic={vi.fn()}
        read={() => Promise.resolve(atlas)}
        frame={{ mode: "relief" }}
      />
    );
    await settle();
    expect(dom.host.querySelector('[role="alert"]')?.textContent).toContain(
      t("map.atlas.error.webgl")
    );
  });
});
