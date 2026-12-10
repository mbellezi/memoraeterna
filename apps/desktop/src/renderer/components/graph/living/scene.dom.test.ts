// The DOM globals must exist before the scene's modules load: keep this import first.
import "../../../workspace/test-dom";
import { describe, expect, it, vi } from "vitest";

import { createLivingGraph, type LivingGraphCallbacks, type LivingLayoutFactory } from "./index";
import { livingForceDefaults } from "./physics-config";

const callbacks = (): LivingGraphCallbacks => ({
  onSelect: vi.fn(),
  onHover: vi.fn(),
  onOpen: vi.fn(),
  onContext: vi.fn(),
  onHoverArea: vi.fn(),
  onSelectArea: vi.fn(),
  onStatus: vi.fn(),
  onFailure: vi.fn()
});

const data = {
  key: "dom",
  areas: [{ id: "a", label: "A", hue: 0 }],
  clusters: [{ id: "c", label: "C", area: 0, size: 2 }],
  nodes: [
    { id: "n0", label: "N0", cluster: 0, degree: 1 },
    { id: "n1", label: "N1", cluster: 0, degree: 1 }
  ],
  edges: [{ id: "e", a: 0, b: 1, kind: "related" as const, suggested: false, arrow: 0 as const }]
};

describe("the living graph where WebGL cannot draw", () => {
  it("reports a context failure instead of throwing, starts no layout, and gives everything back once", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    const heard = callbacks();
    const createLayout = vi.fn<LivingLayoutFactory>();
    const graph = createLivingGraph({
      container,
      data,
      mode: "flat",
      forces: livingForceDefaults.flat,
      filter: { kinds: null, suggested: true, orphans: true, crossAreas: false, visible: null },
      display: { names: 1, noteSize: 1, relationStrength: 1, arrows: true },
      wheelZoomSensitivity: 1,
      words: { unnamed: "Sem nome" },
      callbacks: heard,
      createLayout
    });
    await Promise.resolve();
    expect(heard.onFailure).toHaveBeenCalledWith("context");
    expect(createLayout).not.toHaveBeenCalled();
    // The handle answers without effect.
    graph.select(0, { fly: true });
    graph.setMode("globe");
    expect(graph.neighbours(0)).toEqual([]);
    graph.dispose();
    expect(container.childNodes.length).toBe(0);
    graph.dispose();
    expect(container.childNodes.length).toBe(0);
    container.remove();
  });

  it("reports nothing once disposed before the failure could be heard", async () => {
    const container = document.createElement("div");
    const heard = callbacks();
    const graph = createLivingGraph({
      container,
      data,
      mode: "globe",
      forces: livingForceDefaults.globe,
      filter: { kinds: null, suggested: true, orphans: true, crossAreas: false, visible: null },
      display: { names: 1, noteSize: 1, relationStrength: 1, arrows: true },
      wheelZoomSensitivity: 1,
      words: { unnamed: "Sem nome" },
      callbacks: heard
    });
    graph.dispose();
    await Promise.resolve();
    expect(heard.onFailure).not.toHaveBeenCalled();
  });
});
