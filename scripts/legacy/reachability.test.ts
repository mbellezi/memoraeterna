import { resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { legacyScope } from "./legacy-scope.ts";
import { fixtureTree, type FixtureTree } from "./fixture-tree.ts";
import { analyzeReachability, formatReachability } from "./reachability.ts";
import { loadScopeTree, type LegacyScope } from "./scope-check.ts";

const repoRoot = resolve(import.meta.dirname, "../..");
const R = "apps/desktop/src/renderer";

const scope = (
  overrides: Partial<LegacyScope>
): Pick<LegacyScope, "modules" | "reachabilityAllowlist"> => ({
  modules: [],
  reachabilityAllowlist: [],
  ...overrides
});

let tree: FixtureTree | null = null;
afterEach(() => {
  tree?.dispose();
  tree = null;
});

const graph: Record<string, string> = {
  [`${R}/main.tsx`]: [
    `import { App } from "./App";`,
    `// import "./dead"; a comment is not an edge`,
    `App();`
  ].join("\n"),
  [`${R}/App.tsx`]: [
    `const panels = import.meta.glob(["./panels/*.panel.tsx", "!./panels/hidden.panel.tsx"], { eager: true });`,
    `const worker = new Worker(new URL("./layout-worker.ts", import.meta.url), { type: "module" });`,
    `const notAWorker = new URL("https://example.org/dead.ts");`,
    `import("./lazy").then(() => undefined);`,
    `export const App = () => [panels, worker, notAWorker];`
  ].join("\n"),
  [`${R}/panels/note.panel.tsx`]: `import { shared } from "../shared";\nexport const kind = shared;\n`,
  [`${R}/panels/hidden.panel.tsx`]: `export const kind = "hidden";\n`,
  [`${R}/layout-worker.ts`]: `import { step } from "./physics.js";\nstep();\n`,
  [`${R}/physics.ts`]: `export const step = () => 1;\n`,
  [`${R}/lazy.tsx`]: `export default 1;\n`,
  [`${R}/shared.ts`]: `export const shared = "note";\n`,
  [`${R}/note.screen.tsx`]: `import { only } from "./screen-only";\nexport const screen = only;\n`,
  [`${R}/screen-only.tsx`]: `export const only = 1;\n`,
  [`${R}/test-kit.ts`]: `export const kit = 1;\n`,
  [`${R}/kit.test.ts`]: `import { kit } from "./test-kit";\nvoid kit;\n`,
  [`${R}/dead.tsx`]: `export const dead = 1;\n`,
  [`${R}/Old.tsx`]: `export const old = 1;\n`
};

const report = (overrides: Partial<LegacyScope>) => {
  const scopeTree = loadScopeTree(tree!.root, { modules: overrides.modules ?? [] });
  return analyzeReachability(scopeTree.tree, scopeTree.edges, scope(overrides));
};

describe("reachability on a fixture graph", () => {
  it("reaches a glob-only module and a worker-only module, and classifies the rest", () => {
    tree = fixtureTree(graph);
    const result = report({});
    expect(Object.fromEntries(result.unreached)).toEqual({
      [`${R}/Old.tsx`]: "dead",
      [`${R}/dead.tsx`]: "dead",
      [`${R}/panels/hidden.panel.tsx`]: "dead",
      [`${R}/note.screen.tsx`]: "screen-only",
      [`${R}/screen-only.tsx`]: "screen-only",
      [`${R}/test-kit.ts`]: "test-only"
    });
  });

  it("reports a screen-only module the allowlist does not cover, and fails a dead one", () => {
    tree = fixtureTree(graph);
    const result = report({
      modules: [{ path: `${R}/Old.tsx`, lines: 1, removedBy: "T206", reason: "fixture" }],
      reachabilityAllowlist: [
        { pattern: `${R}/**/*.screen.tsx`, reachedBy: "screens", reason: "screens" },
        { pattern: `${R}/test-kit.ts`, reachedBy: "tests", reason: "test support" },
        { pattern: `${R}/dead.tsx`, reachedBy: "screens", reason: "the wrong graph covers nothing" }
      ]
    });
    expect(result.failures).toEqual([
      { path: `${R}/dead.tsx`, reach: "dead" },
      { path: `${R}/panels/hidden.panel.tsx`, reach: "dead" },
      { path: `${R}/screen-only.tsx`, reach: "screen-only" }
    ]);
    expect(result.legacy).toEqual([`${R}/Old.tsx`]);
    expect(result.unusedAllowlist).toEqual([`${R}/dead.tsx`]);
    expect(formatReachability(result)).toContain(
      `Not reached, not covered (3)\n  - ${R}/dead.tsx (dead)`
    );
  });

  it("names the modules the app reaches only through a listed legacy module", () => {
    tree = fixtureTree({
      ...graph,
      [`${R}/lazy.tsx`]: `import { helper } from "./helper";\nexport default helper;\n`,
      [`${R}/helper.ts`]: `export const helper = 1;\n`
    });
    const result = report({
      modules: [{ path: `${R}/lazy.tsx`, lines: 2, removedBy: "T208", reason: "fixture" }]
    });
    expect(result.onlyThroughLegacy).toEqual([`${R}/helper.ts`]);
    expect(result.legacy).toEqual([`${R}/lazy.tsx`]);
  });
});

describe("the renderer of this repository", () => {
  // Parsing every source of the repository takes a few seconds, more beside other test files.
  it(
    "has no module the app does not reach that is neither legacy nor allowlisted",
    { timeout: 120_000 },
    () => {
      const scopeTree = loadScopeTree(repoRoot, legacyScope);
      const result = analyzeReachability(scopeTree.tree, scopeTree.edges, legacyScope);
      console.info(`Renderer reachability:\n${formatReachability(result)}`);
      expect(result.failures).toEqual([]);
    }
  );
});
