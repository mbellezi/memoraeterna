import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { legacyScope } from "./legacy-scope.ts";
import { fixtureTree, type FixtureTree } from "./fixture-tree.ts";
import {
  checkScope,
  formatFindings,
  layout,
  legacyOnlyKeys,
  loadScopeTree,
  validateScope,
  type LegacyScope
} from "./scope-check.ts";

const repoRoot = resolve(import.meta.dirname, "../..");
const R = "apps/desktop/src/renderer";

const empty: LegacyScope = {
  mode: "pre-removal",
  frozenAt: null,
  modules: [],
  ipcChannels: [],
  preloadEntries: [],
  identifiers: [],
  schemaFields: [],
  i18nKeys: [],
  i18nPrefixes: [],
  tables: [],
  columns: [],
  envNames: [],
  reachabilityAllowlist: [],
  keptNotLegacy: []
};

const entry = (name: string) => ({ name, removedBy: "T207" as const, reason: "fixture" });

/** A planted scope: one item of every kind. */
const planted: LegacyScope = {
  ...empty,
  modules: [
    { path: `${R}/components/Old.tsx`, lines: 1, removedBy: "T206", reason: "fixture" },
    { path: `${R}/components/OldLazy.tsx`, lines: 1, removedBy: "T206", reason: "fixture" },
    { path: `${R}/plugins/OldPlugin.tsx`, lines: 1, removedBy: "T206", reason: "fixture" }
  ],
  ipcChannels: [{ ...entry("oldChannel"), value: "app:old:channel" }],
  preloadEntries: [entry("area.oldMethod")],
  identifiers: [entry("oldSchema")],
  schemaFields: [entry("detailSchema.oldField")],
  i18nKeys: ["kept.onlyOld"],
  i18nPrefixes: [entry("legacyNs")],
  tables: [entry("old_table")],
  columns: [entry("kept_table.old_column")],
  envNames: [entry("MEMORA_OLD_ENV")]
};

/** A comment that names every planted item: it must never be a finding. */
const mentions = `/*
 * import { Old } from "./components/Old"; import("./components/OldLazy");
 * oldChannel app:old:channel area.oldMethod oldSchema detailSchema.oldField kept.onlyOld
 * legacyNs.title old_table old_column MEMORA_OLD_ENV
 */
// "legacyNs.title" "MEMORA_OLD_ENV" window.app.area.oldMethod()
export const nothing = 0;
`;

const sources: Record<string, string> = {
  [`${R}/main.tsx`]: `import { kept } from "./kept";\nkept();\n`,
  [`${R}/kept.tsx`]: [
    `import { Old } from "./components/Old";`,
    `export const kept = () => import("./components/OldLazy");`,
    `export const plugins = import.meta.glob("./plugins/*.tsx", { eager: true });`,
    `export const title = t("legacyNs.title");`,
    `export const run = () => window.app.area.oldMethod();`,
    `void Old;`
  ].join("\n"),
  [`${R}/components/Old.tsx`]: `export const Old = () => t("kept.onlyOld");\n`,
  [`${R}/components/OldLazy.tsx`]: `export default 1;\n`,
  [`${R}/plugins/OldPlugin.tsx`]: `export const plugin = 1;\n`,
  [`${R}/comment-only.ts`]: mentions,
  "apps/desktop/src/shared/ipc.ts": [
    `export const ipcChannels = { keptChannel: "app:kept", oldChannel: "app:old:channel" };`,
    `export const oldSchema = z.object({});`,
    `export const detailSchema = z.object({ id: z.string(), oldField: z.number() });`
  ].join("\n"),
  "apps/desktop/src/preload/index.ts": [
    `import { ipcChannels } from "../shared/ipc";`,
    `export const api = { area: { keptMethod() {}, oldMethod() { return ipcChannels.oldChannel; } } };`
  ].join("\n"),
  "apps/desktop/src/main/dev.ts": `export const conflicts = ["MEMORA_KEPT", "MEMORA_OLD_ENV"];\n`,
  "packages/db/src/schema.ts": [
    `export const oldTable = pgTable("old_table", { id: uuid("id") });`,
    `export const keptTable = pgTable("kept_table", { id: uuid("id"), old: text("old_column") });`
  ].join("\n"),
  "packages/i18n/src/locales/en.json": JSON.stringify({
    kept: { onlyOld: "Old", shared: "Shared" },
    legacyNs: { title: "Old title" }
  })
};

let tree: FixtureTree | null = null;
afterEach(() => {
  tree?.dispose();
  tree = null;
});

const kinds = (scope: LegacyScope) => {
  const scopeTree = loadScopeTree(tree!.root, scope);
  return new Map(checkScope(scope, scopeTree).map((finding) => [finding.name, finding.where]));
};

describe("the legacy scope check on a planted tree", () => {
  it("finds a listed module imported statically, dynamically and through import.meta.glob", () => {
    tree = fixtureTree(sources);
    const found = kinds(planted);
    expect(found.get(`${R}/components/Old.tsx`)).toEqual([
      "exists",
      `static import from ${R}/kept.tsx`
    ]);
    expect(found.get(`${R}/components/OldLazy.tsx`)).toEqual([
      `dynamic import from ${R}/kept.tsx`,
      "exists"
    ]);
    expect(found.get(`${R}/plugins/OldPlugin.tsx`)).toEqual([
      "exists",
      `glob import from ${R}/kept.tsx`
    ]);
  });

  it("finds a listed channel, preload entry, name, schema field, key, prefix, table, column and env name", () => {
    tree = fixtureTree(sources);
    const found = kinds(planted);
    expect(found.get("oldChannel")).toEqual([
      "apps/desktop/src/preload/index.ts",
      "apps/desktop/src/shared/ipc.ts"
    ]);
    expect(found.get("area.oldMethod")).toEqual([
      `called in ${R}/kept.tsx`,
      "member in apps/desktop/src/preload/index.ts"
    ]);
    expect(found.get("oldSchema")).toEqual(["apps/desktop/src/shared/ipc.ts"]);
    expect(found.get("detailSchema.oldField")).toEqual(["apps/desktop/src/shared/ipc.ts"]);
    expect(found.get("kept.onlyOld")).toEqual([
      `named in ${R}/components/Old.tsx`,
      "packages/i18n/src/locales/en.json"
    ]);
    expect(found.get("legacyNs")).toEqual([
      `named in ${R}/kept.tsx`,
      "packages/i18n/src/locales/en.json"
    ]);
    expect(found.get("old_table")).toEqual(["pgTable in packages/db/src/schema.ts"]);
    expect(found.get("kept_table.old_column")).toEqual([
      "column of kept_table in packages/db/src/schema.ts"
    ]);
    expect(found.get("MEMORA_OLD_ENV")).toEqual(["apps/desktop/src/main/dev.ts"]);
  });

  it("never counts a comment that mentions a name", () => {
    tree = fixtureTree(sources);
    const scopeTree = loadScopeTree(tree.root, planted);
    const where = checkScope(planted, scopeTree).flatMap((finding) => finding.where);
    expect(where.filter((line) => line.includes("comment-only"))).toEqual([]);
  });

  it("is empty once every listed item is gone, the mentioning comment included", () => {
    tree = fixtureTree({
      [`${R}/main.tsx`]: `export const kept = 1;\n`,
      [`${R}/comment-only.ts`]: mentions,
      "apps/desktop/src/shared/ipc.ts": `export const ipcChannels = { keptChannel: "app:kept" };\nexport const detailSchema = z.object({ id: z.string() });\n`,
      "apps/desktop/src/preload/index.ts": `export const api = { area: { keptMethod() {} } };\n`,
      "packages/db/src/schema.ts": `export const keptTable = pgTable("kept_table", { id: uuid("id") });\n`,
      "packages/i18n/src/locales/en.json": JSON.stringify({ kept: { shared: "Shared" } })
    });
    const scopeTree = loadScopeTree(tree.root, planted);
    expect(checkScope({ ...planted, mode: "post-removal" }, scopeTree)).toEqual([]);
  });

  it("still reports an import left dangling by a deletion", () => {
    tree = fixtureTree(sources);
    tree.remove(`${R}/components/Old.tsx`);
    expect(kinds(planted).get(`${R}/components/Old.tsx`)).toEqual([
      `static import from ${R}/kept.tsx`
    ]);
  });

  it("counts the keys only a listed module names, and keeps keys under a prefix kept code builds", () => {
    tree = fixtureTree({
      ...sources,
      [`${R}/components/Old.tsx`]: `export const a = [t("kept.onlyOld"), t("kept.shared"), t("built.one")];\n`,
      [`${R}/kept-reader.tsx`]: 'export const b = [t(`built.${x}`), t("kept.shared")];\n',
      [`${R}/components/old.test.tsx`]: `t("kept.testOnly");\n`,
      "packages/i18n/src/locales/en.json": JSON.stringify({
        kept: { onlyOld: "Old", shared: "Shared", testOnly: "T" },
        built: { one: "One" }
      })
    });
    const scopeTree = loadScopeTree(tree.root, planted);
    const en = scopeTree.localeKeys("packages/i18n/src/locales/en.json")!;
    expect(legacyOnlyKeys(scopeTree, new Set([`${R}/components/Old.tsx`]), en)).toEqual([
      "kept.onlyOld"
    ]);
  });
});

describe("the list's own rules", () => {
  it("refuses duplicates, the library and import prefixes, and a kept item that is listed", () => {
    const problems = validateScope(
      {
        ...planted,
        identifiers: [entry("oldSchema"), entry("oldSchema")],
        i18nPrefixes: [entry("library")],
        keptNotLegacy: [{ name: "x", file: "package.json", reason: "fixture" }],
        frozenAt: "abc"
      },
      repoRoot
    );
    expect(problems).toEqual([
      "identifier oldSchema is listed twice",
      "i18n prefix library is never legacy (D29: kept files read it)",
      "frozenAt abc is not a full commit sha"
    ]);
  });

  it("holds for F6's list", () => {
    expect(validateScope(legacyScope, repoRoot)).toEqual([]);
  });
});

describe("F6's legacy scope in this repository", () => {
  // Parsing every source of the repository takes a few seconds, more beside other test files.
  const slow = { timeout: 120_000 };
  let scopeTree: ReturnType<typeof loadScopeTree>;
  let findings: ReturnType<typeof checkScope>;
  beforeAll(() => {
    scopeTree = loadScopeTree(repoRoot, legacyScope);
    findings = checkScope(legacyScope, scopeTree);
  }, slow.timeout);

  it(
    `is clean in post-removal mode, and reports today's importers before (mode: ${legacyScope.mode})`,
    slow,
    () => {
      if (legacyScope.mode === "post-removal") {
        expect(formatFindings(findings)).toBe("Nothing listed is left.");
        return;
      }
      console.info(`Legacy scope, pre-removal:\n${formatFindings(findings)}`);
      expect(findings.length).toBeGreaterThan(0);
    }
  );

  it.runIf(legacyScope.frozenAt === null)(
    "records each listed module's size until the list is frozen at the tag",
    () => {
      const stale = legacyScope.modules.flatMap((module) => {
        let text: string;
        try {
          text = readFileSync(join(repoRoot, module.path), "utf8");
        } catch {
          return [];
        }
        const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
        return lines === module.lines
          ? []
          : [`${module.path}: ${module.lines} listed, ${lines} now`];
      });
      expect(stale).toEqual([]);
    }
  );

  it.runIf(legacyScope.frozenAt === null)(
    "lists only keys that no kept file reads, until the list is frozen at the tag",
    slow,
    () => {
      const en = scopeTree.localeKeys(layout.enLocale)!;
      const sources = new Set(
        legacyScope.modules.map((module) => module.path).filter((path) => !path.includes(".test."))
      );
      const legacyOnly = new Set(legacyOnlyKeys(scopeTree, sources, en));
      expect(legacyScope.i18nKeys.filter((key) => !legacyOnly.has(key))).toEqual([]);
    }
  );
});
