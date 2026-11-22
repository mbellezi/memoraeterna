// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { AddSourceContext } from "../../../workspace-bridge";
import { branchId, branchTopics, sampleBranch } from "./branch-fixtures";
import { RelationsLens, type RelationsLensProps } from "./RelationsLens";

// The Grafo lens in a real DOM: what the header does when the read fails, and what a pick reports.
vi.mock("../../../../components/graph/webgl", () => ({ isWebGLAvailable: () => true }));

const en = createTranslator("en");
let dom: TestDom;
const branch = vi.fn();
const picked: unknown[] = [];

const settle = () => dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));

beforeEach(() => {
  branch.mockReset();
  picked.length = 0;
  dom = createTestDom();
  (dom.window as unknown as { app: unknown }).app = {
    relations: { branch },
    topics: { tree: () => Promise.resolve({ nodes: [] }) },
    objects: { resolveMany: () => Promise.resolve({ items: {} }) },
    settings: { getApp: () => Promise.resolve({ graphWheelZoomSensitivity: 1 }) },
    onAppEvent: () => () => undefined
  };
});

afterEach(async () => {
  await dom.dispose();
});

const lens = (overrides: Partial<RelationsLensProps> = {}) => (
  <RelationsLens
    t={en}
    active
    scope={{ kind: "topic", id: branchTopics.fermentation }}
    onOpenNote={() => undefined}
    onShowTree={() => undefined}
    frame={{ surface: "map-relations", display: "table" }}
    {...overrides}
  />
);

const chip = () =>
  dom.document.querySelector(
    `button[aria-label="${en("mapRelations.scope.menu")}"]`
  ) as HTMLButtonElement | null;
/** The grouping control, or null: a branch with no levels to choose among has none (FU-13). */
const depthGroup = () =>
  dom.document.querySelector(
    `[role="group"][aria-label="${en("mapRelationsTable.groupBy")}"]`
  ) as HTMLElement | null;
const depthRests = () =>
  [...depthGroup()!.querySelectorAll("button")].every((item) => item.hasAttribute("disabled"));

describe("the Grafo header when the read fails (the way out stays open)", () => {
  it("keeps the branch chip enabled, naming what it is for, and draws no grouping control for a branch it never read", async () => {
    branch.mockRejectedValue(new Error("no"));
    await dom.render(lens());
    await settle();
    expect(dom.document.querySelector("[data-state=error]")).not.toBeNull();
    const button = chip();
    expect(button).not.toBeNull();
    expect(button!.disabled).toBe(false);
    expect(button!.textContent).toContain("Choose the branch");
    expect(depthGroup()).toBeNull();
    // The table alone says connections, not a graph it never drew.
    expect(dom.document.body.textContent).toContain(
      "The connections of this branch could not be loaded."
    );
    expect(dom.document.body.textContent).not.toContain("The graph could not be loaded.");
  });

  it("draws no grouping control and keeps the chip for a branch that is gone", async () => {
    branch.mockResolvedValue(null);
    await dom.render(lens());
    await settle();
    expect(chip()!.disabled).toBe(false);
    expect(depthGroup()).toBeNull();
  });

  it("waits only while the first read is under way, and keeps the depth control for a connected branch", async () => {
    branch.mockImplementation(() => new Promise(() => undefined));
    await dom.render(lens());
    expect(chip()!.disabled).toBe(true);
    await dom.dispose();
    dom = createTestDom();
    (dom.window as unknown as { app: unknown }).app = {
      relations: { branch: () => Promise.resolve(sampleBranch()) },
      topics: { tree: () => Promise.resolve({ nodes: [] }) },
      objects: { resolveMany: () => Promise.resolve({ items: {} }) },
      settings: { getApp: () => Promise.resolve({ graphWheelZoomSensitivity: 1 }) },
      onAppEvent: () => () => undefined
    };
    await dom.render(lens());
    await settle();
    expect(chip()?.disabled ?? false).toBe(false);
    expect(depthRests()).toBe(false);
  });
});

describe("the grouping levels a branch has (gate U2, FU-13)", () => {
  const items = () =>
    [...depthGroup()!.querySelectorAll("button")].map((item) => ({
      text: item.textContent,
      disabled: item.hasAttribute("disabled"),
      pressed: item.getAttribute("aria-pressed")
    }));

  it("offers the levels down to the branch's deepest topic, and no deeper", async () => {
    // Fermentação (the scope), its two subtopics, and Kefir under one of them: two levels.
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    expect(items().map((item) => item.text)).toEqual(["level 1", "level 2"]);
    expect(items().every((item) => !item.disabled)).toBe(true);
    expect(items()[0]!.pressed).toBe("true");
  });

  it("does not offer a grouping on a one-level tree: nothing to group, no control to promise it", async () => {
    branch.mockResolvedValue(sampleBranch({ topics: sampleBranch().topics.slice(0, 1) }));
    await dom.render(lens());
    await settle();
    expect(dom.document.querySelector("[data-state=success]")).not.toBeNull();
    expect(depthGroup()).toBeNull();
    // Nor a "level 2" or "level 3" anywhere on the page.
    expect(dom.document.body.textContent).not.toContain("level 2");
    expect(dom.document.body.textContent).not.toContain("level 3");
  });

  it("offers all three levels on a branch as deep as the control", async () => {
    const deep = sampleBranch();
    const kefir = deep.topics.find((topic) => topic.id === branchTopics.kefir)!;
    deep.topics.push({ ...kefir, id: branchId("topic:kefir-water"), parentId: kefir.id });
    branch.mockResolvedValue(deep);
    await dom.render(lens());
    await settle();
    expect(items().map((item) => item.text)).toEqual(["level 1", "level 2", "level 3"]);
    expect(items().every((item) => !item.disabled)).toBe(true);
  });

  it("gives its help to the keyboard and a screen reader through the group's description", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    const described = depthGroup()!.getAttribute("aria-describedby");
    expect(dom.document.getElementById(described ?? "")?.textContent).toBe(
      en("mapRelationsTable.groupByHelp")
    );
    expect(depthGroup()!.getAttribute("title")).toBe(en("mapRelationsTable.groupByHelp"));
  });
});

describe("the Grafo with no topic yet (gate U2)", () => {
  it("hides the controls that have nothing to act on and offers the first source instead", async () => {
    const added: string[] = [];
    await dom.render(
      <AddSourceContext.Provider value={() => void added.push("add")}>
        {lens({ scope: null, frame: { surface: "map-relations", display: "both" } })}
      </AddSourceContext.Provider>
    );
    await settle();
    expect(dom.document.querySelector("[data-state=empty]")).not.toBeNull();
    // Grouping, the view switch and the branch chip wait for a tree: none is shown.
    expect(depthGroup()).toBeNull();
    expect(chip()!.closest(".hidden")).not.toBeNull();
    const add = [...dom.document.querySelectorAll("button")].find(
      (button) => button.textContent === en("map.states.emptyAdd")
    );
    expect(add).toBeTruthy();
    await dom.act(() => void add!.click());
    expect(added).toEqual(["add"]);
  });
});

describe("a picked branch is reported to the host", () => {
  it("calls onScopeChange with the branch chosen outside the one on screen", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens({ onScopeChange: (scope) => void picked.push(scope) }));
    await settle();
    const outside = dom.document.querySelector(
      "section[aria-label] ul button[title]"
    ) as HTMLButtonElement | null;
    const target = [...dom.document.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("História da ciência")
    );
    expect(outside ?? target).toBeTruthy();
    await dom.act(() => void (target as HTMLButtonElement).click());
    expect(picked).toEqual([{ kind: "topic", id: branchTopics.history }]);
  });
});

describe("the readout beside the Grafo (F6 D8: no card over the drawing)", () => {
  const readout = () =>
    dom.document.querySelector(`[aria-label="${en("mapRelations.readout.label")}"]`);

  it("is the branch's overview until something is chosen, then reads the relation, then the note", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    expect(readout()?.textContent).toContain(en("mapRelations.readout.kicker.overview"));
    expect(readout()?.querySelector("[data-branch-kind-chips]")).not.toBeNull();
    // Choosing a row of the table chooses the relation: the readout reads it.
    const row = dom.document.querySelector("tr[data-row-id]") as HTMLElement;
    await dom.act(() => void row.click());
    expect(dom.document.querySelector("tr[aria-selected=true]")).not.toBeNull();
    expect(readout()?.textContent).toContain(en("mapRelations.readout.kicker.relation"));
    expect(readout()?.textContent).toContain(en("mapRelations.readout.notesOf"));
    // A note of the relation, chosen in the readout, reads as the note: its connections.
    const note = [...readout()!.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-pressed") !== null
    ) as HTMLElement;
    expect(note).toBeTruthy();
    await dom.act(() => void note.click());
    expect(readout()?.textContent).toContain(en("mapRelations.readout.kicker.note"));
    expect(readout()?.textContent).toContain(en("mapRelations.readout.connectionsOf"));
    // No card floats over the page: nothing absolute, z-10 and a pop shadow.
    expect(dom.document.querySelector("[class*='shadow-pop']")).toBeNull();
  });

  it("turns the kind rows into toggles: one kind at a time, the table twin follows, a second press clears (C1)", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    const rows = () => dom.document.querySelectorAll("tr[data-row-id]").length;
    const toggles = () =>
      [
        ...readout()!.querySelectorAll("[data-branch-kind-chips] button[aria-pressed]")
      ] as HTMLButtonElement[];
    const all = rows();
    expect(all).toBe(sampleBranch().edges.length);
    expect(toggles().length).toBeGreaterThanOrEqual(2);
    expect(toggles().every((button) => button.getAttribute("aria-pressed") === "false")).toBe(true);
    // The first kind row: only its connections remain, in the table, and it says it is pressed.
    await dom.act(() => void toggles()[0]!.click());
    expect(toggles()[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(
      toggles().filter((button) => button.getAttribute("aria-pressed") === "true")
    ).toHaveLength(1);
    expect(rows()).toBeLessThan(all);
    expect(rows()).toBeGreaterThan(0);
    // Another kind replaces it: never two at once.
    await dom.act(() => void toggles()[1]!.click());
    expect(toggles()[0]!.getAttribute("aria-pressed")).toBe("false");
    expect(toggles()[1]!.getAttribute("aria-pressed")).toBe("true");
    // Pressing it again clears the filter.
    await dom.act(() => void toggles()[1]!.click());
    expect(rows()).toBe(all);
    expect(toggles().every((button) => button.getAttribute("aria-pressed") === "false")).toBe(true);
  });

  it("has the suggestions as a toggle of their own, showing only them", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    const suggestions = [...readout()!.querySelectorAll("button[aria-pressed]")].find((button) =>
      (button.textContent ?? "").includes(en("mapRelations.readout.suggestionsRow"))
    ) as HTMLButtonElement;
    expect(suggestions).toBeTruthy();
    await dom.act(() => void suggestions.click());
    expect(dom.document.querySelectorAll("tr[data-row-id]").length).toBe(
      sampleBranch().edges.filter((edge) => edge.suggested).length
    );
  });

  it("writes the card of the drawing nowhere: the lens holds no hover card", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    expect(dom.document.querySelector("[role='presentation']")).toBeNull();
    expect(dom.document.body.textContent).not.toContain("Click to open the note beside the Map");
  });
});

describe("what is chosen on the picture (V2, V7)", () => {
  const readout = () =>
    dom.document.querySelector(`[aria-label="${en("mapRelations.readout.label")}"]`);
  const selectedRow = () => dom.document.querySelector("tr[aria-selected=true]");
  const chips = () =>
    [
      ...readout()!.querySelectorAll("[data-branch-kind-chips] button[aria-pressed]")
    ] as HTMLButtonElement[];

  it("drops a choice the branch read again no longer holds, and keeps one it still holds (V2)", async () => {
    const handlers = new Map<string, (event: unknown) => void>();
    (dom.window as unknown as { app: { onAppEvent: unknown } }).app.onAppEvent = (
      type: string,
      handler: (event: unknown) => void
    ) => {
      handlers.set(type, handler);
      return () => handlers.delete(type);
    };
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    const row = dom.document.querySelector("tr[data-row-id]") as HTMLElement;
    const chosenId = row.getAttribute("data-row-id")!;
    await dom.act(() => void row.click());
    expect(selectedRow()).not.toBeNull();
    // A pushed change reads the branch again once the burst settles (a second); the relation is still there.
    const later = (ms: number) =>
      dom.act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    await dom.act(() => void handlers.get("tree.changed")?.({}));
    await later(1_150);
    expect(branch).toHaveBeenCalledTimes(2);
    expect(selectedRow()?.getAttribute("data-row-id")).toBe(chosenId);
    // The next answer does not hold it: nothing is chosen, the readout is the overview again.
    const answer = sampleBranch();
    branch.mockResolvedValue({
      ...answer,
      edges: answer.edges.filter((edge) => edge.id !== chosenId)
    });
    await dom.act(() => void handlers.get("tree.changed")?.({}));
    await later(1_150);
    expect(branch).toHaveBeenCalledTimes(3);
    expect(dom.document.querySelector(`tr[data-row-id="${chosenId}"]`)).toBeNull();
    expect(selectedRow()).toBeNull();
    expect(readout()?.textContent).toContain(en("mapRelations.readout.kicker.overview"));
  });

  it("clears every choice when the scope changes (V2)", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    await dom.act(() => void chips()[0]!.click());
    await dom.act(
      () => void (dom.document.querySelector("tr[data-row-id]") as HTMLElement).click()
    );
    expect(selectedRow()).not.toBeNull();
    await dom.render(lens({ scope: { kind: "topic", id: branchTopics.lactic } }));
    await settle();
    expect(selectedRow()).toBeNull();
    expect(chips().every((chip) => chip.getAttribute("aria-pressed") === "false")).toBe(true);
  });

  it("answers one Esc with one undo, from a table row or a chip, and lets it through when there is none (V7)", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    const row = () => dom.document.querySelector("tr[data-row-id]") as HTMLElement;
    await dom.act(() => void chips()[0]!.click());
    await dom.act(() => void row().click());
    expect(selectedRow()).not.toBeNull();
    // First Esc, from the row: the chosen relation. The key is consumed.
    let passed = true;
    await dom.act(() => {
      passed = dom.key(row(), "Escape");
    });
    expect(passed).toBe(false);
    expect(selectedRow()).toBeNull();
    expect(chips()[0]!.getAttribute("aria-pressed")).toBe("true");
    // Second Esc, from the chip: the pressed kind.
    await dom.act(() => {
      passed = dom.key(chips()[0]!, "Escape");
    });
    expect(passed).toBe(false);
    expect(chips()[0]!.getAttribute("aria-pressed")).toBe("false");
    // Third Esc: nothing to undo, so it is not swallowed (the full window around closes on it).
    await dom.act(() => {
      passed = dom.key(chips()[0]!, "Escape");
    });
    expect(passed).toBe(true);
  });
});

describe("the Grafo's four states in one card (the frame's, F6 T214)", () => {
  it("shows the headline from its own numbers, then the key, with the topic swatches apart", async () => {
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens({ frame: { surface: "map-relations", display: "both" } }));
    await settle();
    // Without WebGL in the test the card holds the table, so the key is not drawn there; the headline is.
    const figure = dom.document.querySelector("figure[data-viz-state=ready]");
    expect(figure).not.toBeNull();
    expect(figure?.textContent).toContain(
      "5\u00a0connections and 2\u00a0suggestions link 8\u00a0notes"
    );
    expect(figure?.textContent).toContain(
      en("mapRelations.kicker.branch", { values: { title: "Fermentação" } }).toLocaleUpperCase("en")
    );
  });

  it("says a read cut truthfully under the same headline: the real total and the limit that applied (V3, V4)", async () => {
    branch.mockResolvedValue(sampleBranch({ noteTotal: 1000 }));
    await dom.render(lens({ frame: { surface: "map-relations", display: "both" } }));
    await settle();
    const figure = dom.document.querySelector("figure[data-viz-state=ready]");
    expect(figure?.textContent).toMatch(
      /The 80 most connected notes of each topic, 8 of 1,000: 5\s+connections and 2\s+suggestions across 3\s+topics/
    );
    expect(figure?.textContent).toContain(
      "The graph shows the most connected notes of each topic."
    );
    // One control for the suggestions filter: the chip; no link in the subtitle (G7).
    expect(figure?.textContent).not.toContain("Show only the suggestions");
  });

  it("says a branch with no connection in the card, with a way to the tree", async () => {
    branch.mockResolvedValue(sampleBranch({ edges: [], superEdges: [], outside: [] }));
    await dom.render(lens());
    await settle();
    expect(dom.document.querySelector("[data-state=empty]")).not.toBeNull();
    expect(dom.document.querySelector("figure[data-viz-state=empty]")).not.toBeNull();
    expect(dom.document.body.textContent).toContain(en("mapRelations.empty.headline"));
    expect(dom.document.body.textContent).toContain(en("mapRelations.empty.tree"));
    // The readout is for a branch with connections.
    expect(
      dom.document.querySelector(`[aria-label="${en("mapRelations.readout.label")}"]`)
    ).toBeNull();
  });
});
