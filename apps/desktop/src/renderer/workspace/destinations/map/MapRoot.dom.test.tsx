// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { PanelProps } from "../../PanelStack";
import { formatView } from "../../route";
import { MapRoot, readMapAddress } from "./MapRoot";
import { branchTopics, sampleBranch } from "./relations/branch-fixtures";

// Without WebGL the Grafo is its table alone: the branch picks are plain buttons.
vi.mock("../../../components/graph/webgl", () => ({ isWebGLAvailable: () => false }));

let dom: TestDom;
const opened: { address: string; options: unknown }[] = [];

beforeEach(() => {
  opened.length = 0;
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    relations: { branch: () => Promise.resolve(sampleBranch()) },
    topics: { tree: () => Promise.resolve({ nodes: [] }) },
    objects: { resolveMany: () => Promise.resolve({ items: {} }) },
    settings: { getApp: () => Promise.resolve({ graphWheelZoomSensitivity: 1 }) },
    onAppEvent: () => () => undefined
  };
});

afterEach(async () => {
  await dom.dispose();
});

const props = (address: string): PanelProps =>
  ({
    t: createTranslator("en"),
    address,
    mode: "full",
    active: true,
    onState: () => undefined,
    onPlace: () => undefined,
    onOpen: (next: string, options?: unknown) => void opened.push({ address: next, options })
  }) as PanelProps;

describe("the Grafo's picked branch lives in the Map's address", () => {
  it("replaces the address with the branch picked, so a note opened beside does not lose it", async () => {
    await dom.render(
      <MapRoot
        {...props(
          formatView({
            view: "map",
            lens: "relations",
            scope: { kind: "topic", id: branchTopics.fermentation }
          })
        )}
      />
    );
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const outside = [...dom.document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("História da ciência")
    ) as HTMLButtonElement;
    expect(outside).toBeTruthy();
    await dom.act(() => void outside.click());
    expect(opened).toEqual([
      {
        address: formatView({
          view: "map",
          lens: "relations",
          scope: { kind: "topic", id: branchTopics.history }
        }),
        options: { replace: true }
      }
    ]);
  });
});

describe("the Map's three lenses (F6 T216)", () => {
  it("names them in the mock's order, Árvore · Ramo · Grafo, and opens Ramo by its address", async () => {
    await dom.render(<MapRoot {...props(formatView({ view: "map", lens: "branch" }))} />);
    await dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
    const en = createTranslator("en");
    const tabs = [...dom.document.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      en("map.lens.shape"),
      en("map.lens.branch"),
      en("map.lens.relations")
    ]);
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(dom.document.querySelector('[data-surface="map-ramo"]')).toBeTruthy();
    // The Grafo's tab goes to its own address.
    await dom.act(() => void (tabs[2] as HTMLButtonElement).click());
    expect(opened.at(-1)?.address).toBe(formatView({ view: "map", lens: "relations" }));
  });
});

describe("where the Map lands (gate U2)", () => {
  it("reads an address with no Map view as the tree, the first tab, never the denser graph", () => {
    expect(readMapAddress(formatView({ view: "home" })).lens).toBe("shape");
    expect(readMapAddress(formatView({ view: "map", lens: "relations" })).lens).toBe("relations");
  });
});
