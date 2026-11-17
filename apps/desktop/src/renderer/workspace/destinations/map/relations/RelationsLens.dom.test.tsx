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
const depthRests = () =>
  [...depthGroup().querySelectorAll("button")].every((item) => item.hasAttribute("disabled"));
const depthGroup = () => dom.document.querySelector('[role="group"][aria-label]') as HTMLElement;

describe("the Grafo header when the read fails (the way out stays open)", () => {
  it("keeps the branch chip enabled, naming what it is for, and rests the depth control", async () => {
    branch.mockRejectedValue(new Error("no"));
    await dom.render(lens());
    await settle();
    expect(dom.document.querySelector("[data-state=error]")).not.toBeNull();
    const button = chip();
    expect(button).not.toBeNull();
    expect(button!.disabled).toBe(false);
    expect(button!.textContent).toContain("Choose the branch");
    expect(depthRests()).toBe(true);
    // The table alone says connections, not a graph it never drew.
    expect(dom.document.body.textContent).toContain(
      "The connections of this branch could not be loaded."
    );
    expect(dom.document.body.textContent).not.toContain("The graph could not be loaded.");
  });

  it("rests the depth control and keeps the chip for a branch that is gone", async () => {
    branch.mockResolvedValue(null);
    await dom.render(lens());
    await settle();
    expect(chip()!.disabled).toBe(false);
    expect(depthRests()).toBe(true);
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

describe("the grouping levels a branch has (gate U2)", () => {
  const items = () =>
    [...depthGroup().querySelectorAll("button")].map((item) => ({
      text: item.textContent,
      disabled: item.hasAttribute("disabled"),
      title: item.getAttribute("title"),
      pressed: item.getAttribute("aria-pressed")
    }));

  it("offers the levels down to the branch's deepest topic, and no deeper", async () => {
    // Fermentação (the scope), its two subtopics, and Kefir under one of them: two levels.
    branch.mockResolvedValue(sampleBranch());
    await dom.render(lens());
    await settle();
    expect(items().map((item) => item.disabled)).toEqual([false, false, true]);
    expect(items()[2]!.title).toBe(en("mapRelations.depth.notThatDeep"));
    expect(items()[1]!.title).toBeNull();
  });

  it("offers only the first level on a one-level tree, and shows it pressed", async () => {
    branch.mockResolvedValue(sampleBranch({ topics: sampleBranch().topics.slice(0, 1) }));
    await dom.render(lens());
    await settle();
    expect(items().map((item) => item.disabled)).toEqual([false, true, true]);
    expect(items()[0]!.pressed).toBe("true");
  });

  it("says why the deeper levels are off in the group's description, which keyboard and screen readers meet", async () => {
    branch.mockResolvedValue(sampleBranch({ topics: sampleBranch().topics.slice(0, 1) }));
    await dom.render(lens());
    await settle();
    const described = depthGroup().getAttribute("aria-describedby");
    const description = dom.document.getElementById(described ?? "")?.textContent ?? "";
    expect(description).toContain(en("mapRelations.depth.offHelp"));
    expect(depthGroup().getAttribute("title")).toContain(en("mapRelations.depth.offHelp"));
  });

  it("says nothing of levels turned off when the branch is as deep as the control", async () => {
    const deep = sampleBranch();
    const kefir = deep.topics.find((topic) => topic.id === branchTopics.kefir)!;
    deep.topics.push({ ...kefir, id: branchId("topic:kefir-water"), parentId: kefir.id });
    branch.mockResolvedValue(deep);
    await dom.render(lens());
    await settle();
    expect(items().every((item) => !item.disabled)).toBe(true);
    const described = depthGroup().getAttribute("aria-describedby");
    expect(dom.document.getElementById(described ?? "")?.textContent ?? "").not.toContain(
      en("mapRelations.depth.offHelp")
    );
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
    expect(depthGroup().closest(".hidden")).not.toBeNull();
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
