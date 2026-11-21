// The DOM globals must exist before the components load: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { TerritoryBar } from "./LibraryBars";
import type { LibraryFacets } from "./library-model";

// "Sem lugar" in the territory bar is a filter like any area: it sets the route's `topic=none` and a
// second press clears it (ND4).
let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const area = "11111111-2222-4333-8444-555555555555";
const facets: LibraryFacets = {
  territories: [
    { topic: { id: area, title: "Nutrição" }, count: 3 },
    { topic: null, count: 2 }
  ],
  statuses: { processing: 0, ready: 5, failed: 0, needsYou: 0, storedOnly: 0 }
};

const mount = (topic: string | undefined, onTopic = vi.fn()) =>
  dom.render(
    <TerritoryBar
      t={createTranslator("pt-BR")}
      facets={facets}
      loading={false}
      topic={topic}
      onTopic={onTopic}
      expanded={false}
      onExpand={() => undefined}
    />
  );

const press = (name: string) => {
  const button = [...dom.host.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.startsWith(name)
  )!;
  return dom.act(() => {
    button.dispatchEvent(new dom.window.Event("click", { bubbles: true }));
  });
};

describe("the territory bar's Sem lugar", () => {
  it("sets topic=none when pressed and clears it when pressed again", async () => {
    const onTopic = vi.fn();
    await mount(undefined, onTopic);
    await press("Sem lugar");
    expect(onTopic).toHaveBeenLastCalledWith("none");
    await mount("none", onTopic);
    await press("Sem lugar");
    expect(onTopic).toHaveBeenLastCalledWith(undefined);
  });

  it("is pressed only for none, and an area only for its own ID", async () => {
    await mount("none");
    const pressed = (name: string) =>
      [...dom.host.querySelectorAll("button")]
        .find((candidate) => candidate.textContent?.startsWith(name))!
        .getAttribute("aria-pressed");
    expect(pressed("Sem lugar")).toBe("true");
    expect(pressed("Nutrição")).toBe("false");
    await mount(area);
    expect(pressed("Sem lugar")).toBe("false");
    expect(pressed("Nutrição")).toBe("true");
  });

  it("keeps the words the line always had: no place, the count and the noun", async () => {
    await mount(undefined);
    const text = [...dom.host.querySelectorAll("button")].map((button) => button.textContent);
    expect(text).toContain("Sem lugar2fontes");
  });
});
