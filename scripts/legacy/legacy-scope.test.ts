import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeAll, describe, expect, it } from "vitest";

import {
  assertFreezeCommit,
  freezeTag,
  freezeTagCommit,
  frozenScopePath,
  legacyScope
} from "./legacy-scope.ts";
import { fixtureTree, type FixtureTree } from "./fixture-tree.ts";
import {
  checkRetired,
  checkScope,
  failing,
  formatFindings,
  frozenScopeOf,
  isTestFile,
  layout,
  legacyOnlyKeys,
  loadScopeTree,
  missingFromFrozen,
  validateScope,
  type FrozenScope,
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
  watchList: [],
  keptNotLegacy: [],
  retiredBeforeF6: { files: [], channels: [], names: [], namespaces: [], localeOnlyNamespaces: [] }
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
  tables: [entry("old_table"), entry("claims")],
  columns: [entry("kept_table.old_column")],
  envNames: [entry("MEMORA_OLD_ENV")]
};

/** A comment that names every planted item: it must never be a finding. */
const mentions = `/*
 * import { Old } from "./components/Old"; import("./components/OldLazy");
 * oldChannel app:old:channel area.oldMethod oldSchema detailSchema.oldField kept.onlyOld
 * legacyNs.title old_table old_column MEMORA_OLD_ENV process.env.MEMORA_OLD_ENV
 */
// "legacyNs.title" "MEMORA_OLD_ENV" window.app.area.oldMethod() vi.mock("./components/Old")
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
  "apps/desktop/src/main/reads-env.ts": `export const on = process.env.MEMORA_OLD_ENV === "1";\n`,
  "apps/desktop/src/main/passes-env.ts": `export const env = { MEMORA_OLD_ENV: "1" };\n`,
  "apps/desktop/src/main/old-repository.ts": [
    "export const read = (id: string) => sql`select old_column from kept_table where id = ${id}`;",
    'export const drop = "delete from claims where id = $1";',
    'export const leases = "the worker claims a job";',
    "export const row = (r: { old_column: number }) => r.old_column;"
  ].join("\n"),
  "apps/desktop/src/main/sql-forms.ts": [
    'export const a = "truncate only claims";',
    "export const b = `delete from kept_table using ${schema}.claims c where c.id = kept_table.id`;",
    "export const c = \"select to_regclass('public.claims')\";",
    'export const d = "create table if not exists claims (id uuid)";'
  ].join("\n"),
  "apps/desktop/src/main/old-repository.test.ts": `expect(sql).not.toMatch(/old_column/);\nconst t = "select old_column from old_table";\n`,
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

const found = (scope: LegacyScope) => {
  const scopeTree = loadScopeTree(tree!.root, scope);
  return new Map(checkScope(scope, scopeTree).map((finding) => [finding.name, finding]));
};
const whereOf = (scope: LegacyScope) =>
  new Map([...found(scope)].map(([name, finding]) => [name, finding.where]));

describe("the legacy scope check on a planted tree", () => {
  it("finds a listed module imported statically, dynamically and through import.meta.glob", () => {
    tree = fixtureTree(sources);
    const where = whereOf(planted);
    expect(where.get(`${R}/components/Old.tsx`)).toEqual([
      "exists",
      `static import from ${R}/kept.tsx`
    ]);
    expect(where.get(`${R}/components/OldLazy.tsx`)).toEqual([
      `dynamic import from ${R}/kept.tsx`,
      "exists"
    ]);
    expect(where.get(`${R}/plugins/OldPlugin.tsx`)).toEqual([
      "exists",
      `glob import from ${R}/kept.tsx`
    ]);
  });

  it("finds a listed channel, preload entry, name, schema field, key, prefix and env name", () => {
    tree = fixtureTree(sources);
    const where = whereOf(planted);
    expect(where.get("oldChannel")).toEqual([
      "apps/desktop/src/preload/index.ts",
      "apps/desktop/src/shared/ipc.ts"
    ]);
    expect(where.get("area.oldMethod")).toEqual([
      `called in ${R}/kept.tsx`,
      "member in apps/desktop/src/preload/index.ts"
    ]);
    expect(where.get("oldSchema")).toEqual(["apps/desktop/src/shared/ipc.ts"]);
    expect(where.get("detailSchema.oldField")).toEqual(["apps/desktop/src/shared/ipc.ts"]);
    expect(where.get("kept.onlyOld")).toEqual([
      `named in ${R}/components/Old.tsx`,
      "packages/i18n/src/locales/en.json"
    ]);
    expect(where.get("legacyNs")).toEqual([
      `named in ${R}/kept.tsx`,
      "packages/i18n/src/locales/en.json"
    ]);
  });

  it("finds an env name listed as a string, read as process.env.NAME and passed as an object key", () => {
    tree = fixtureTree(sources);
    expect(whereOf(planted).get("MEMORA_OLD_ENV")).toEqual([
      "apps/desktop/src/main/dev.ts",
      "apps/desktop/src/main/passes-env.ts",
      "apps/desktop/src/main/reads-env.ts"
    ]);
  });

  it("finds tables and columns in the schema and in raw SQL, never in tests or in prose", () => {
    tree = fixtureTree(sources);
    const where = whereOf(planted);
    expect(where.get("old_table")).toEqual(["pgTable in packages/db/src/schema.ts"]);
    expect(where.get("claims")).toEqual([
      "sql in apps/desktop/src/main/old-repository.ts",
      "sql in apps/desktop/src/main/sql-forms.ts"
    ]);
    expect(where.get("kept_table.old_column")).toEqual([
      "column of kept_table in packages/db/src/schema.ts",
      "identifier in apps/desktop/src/main/old-repository.ts",
      "sql in apps/desktop/src/main/old-repository.ts"
    ]);
  });

  it("reports a vi.mock of a listed module as a failure and a string naming its path as a note", () => {
    tree = fixtureTree({
      ...sources,
      [`${R}/panel.test.tsx`]: `vi.mock("./components/OldLazy", () => ({}));\n`,
      [`${R}/reader.test.ts`]: `const text = sources["./components/OldLazy.tsx"];\n`,
      "apps/desktop/src/shared/registry.ts":
        "export const file = `${renderer}/components/OldLazy.tsx`;\n"
    });
    const finding = found(planted).get(`${R}/components/OldLazy.tsx`)!;
    expect(finding.where).toContain(`mock import from ${R}/panel.test.tsx`);
    expect(finding.notes).toEqual([
      `named in ${R}/reader.test.ts`,
      "named in apps/desktop/src/shared/registry.ts"
    ]);
  });

  it("never counts a comment that mentions a name", () => {
    tree = fixtureTree(sources);
    const scopeTree = loadScopeTree(tree.root, planted);
    const lines = checkScope(planted, scopeTree).flatMap((finding) => [
      ...finding.where,
      ...finding.notes
    ]);
    expect(lines.filter((line) => line.includes("comment-only"))).toEqual([]);
  });

  it("is empty once every listed item is gone, the mentioning comment included", () => {
    tree = fixtureTree({
      [`${R}/main.tsx`]: `export const kept = 1;\n`,
      [`${R}/comment-only.ts`]: mentions,
      "apps/desktop/src/shared/ipc.ts": `export const ipcChannels = { keptChannel: "app:kept" };\nexport const detailSchema = z.object({ id: z.string() });\n`,
      "apps/desktop/src/preload/index.ts": `export const api = { area: { keptMethod() {} } };\n`,
      "apps/desktop/src/main/old-repository.test.ts":
        sources["apps/desktop/src/main/old-repository.test.ts"]!,
      "packages/db/src/schema.ts": `export const keptTable = pgTable("kept_table", { id: uuid("id") });\n`,
      "packages/i18n/src/locales/en.json": JSON.stringify({ kept: { shared: "Shared" } })
    });
    const scopeTree = loadScopeTree(tree.root, planted);
    expect(checkScope({ ...planted, mode: "post-removal" }, scopeTree)).toEqual([]);
  });

  it("still reports an import left dangling by a deletion", () => {
    tree = fixtureTree(sources);
    tree.remove(`${R}/components/Old.tsx`);
    expect(whereOf(planted).get(`${R}/components/Old.tsx`)).toEqual([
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

  it("reports every retired item that came back, in any mode", () => {
    tree = fixtureTree({
      ...sources,
      [`${R}/back.tsx`]: `import { Gone } from "./components/Gone";\nexport const n = [listLibrary, t("debug.title")];\n`,
      "packages/i18n/src/locales/en.json": JSON.stringify({ monitoring: { a: "b" } })
    });
    const retired = {
      files: [`${R}/components/Gone.tsx`],
      channels: ["libraryList"],
      names: ["listLibrary"],
      namespaces: ["debug"],
      localeOnlyNamespaces: ["monitoring"]
    };
    const scopeTree = loadScopeTree(tree.root, { modules: [], retiredBeforeF6: retired });
    expect(
      Object.fromEntries(checkRetired(retired, scopeTree).map((f) => [f.name, f.where]))
    ).toEqual({
      [`${R}/components/Gone.tsx`]: [`static import from ${R}/back.tsx`],
      listLibrary: [`${R}/back.tsx`],
      "debug.*": [`named in ${R}/back.tsx`],
      "monitoring.*": ["packages/i18n/src/locales/en.json"]
    });
  });
});

describe("the list's own rules", () => {
  it("refuses duplicates, the library and import prefixes, a folder entry and a bad frozenAt", () => {
    const problems = validateScope(
      {
        ...planted,
        modules: [
          ...planted.modules,
          { path: `${R}/components/topic-shape`, lines: 1, removedBy: "T206", reason: "x" }
        ],
        identifiers: [entry("oldSchema"), entry("oldSchema")],
        i18nPrefixes: [entry("library")],
        keptNotLegacy: [{ name: "x", file: "package.json", reason: "fixture" }],
        retiredBeforeF6: { ...empty.retiredBeforeF6, files: ["apps/desktop/src/Old screens"] },
        frozenAt: "abc"
      },
      repoRoot
    );
    expect(problems).toEqual([
      "identifier oldSchema is listed twice",
      `module ${R}/components/topic-shape is not a source file (list a folder file by file)`,
      "retired file apps/desktop/src/Old screens is not a source file (list a folder file by file)",
      "i18n prefix library is never legacy (D29: kept files read it)",
      "frozenAt abc is not a full commit sha"
    ]);
  });

  it("refuses a tree with a layout file missing, which would make a check pass blind", () => {
    tree = fixtureTree(sources);
    const problems = validateScope(planted, tree.root);
    expect(problems).toContain(
      "layout file packages/i18n/src/locales/pt-BR.json is missing: the check would pass blind"
    );
    tree.remove("packages/db/src/schema.ts");
    expect(validateScope(planted, tree.root)).toContain(
      "layout file packages/db/src/schema.ts is missing: the check would pass blind"
    );
  });

  it("holds for F6's list", () => {
    expect(validateScope(legacyScope, repoRoot)).toEqual([]);
  });

  it("names every frozen item the current list dropped, swapped or resized", () => {
    const frozen: FrozenScope = frozenScopeOf(planted, "a".repeat(40));
    expect(missingFromFrozen(frozen, planted)).toEqual([]);
    const changed: LegacyScope = {
      ...planted,
      modules: [{ ...planted.modules[0]!, lines: 2 }, ...planted.modules.slice(2)],
      i18nKeys: ["kept.swapped"],
      envNames: [],
      identifiers: [...planted.identifiers, entry("addedAfterTheTag")]
    };
    expect(missingFromFrozen(frozen, changed)).toEqual([
      `module ${R}/components/Old.tsx: 1 lines frozen, 2 listed`,
      `module ${R}/components/OldLazy.tsx was removed from the list`,
      "i18n key kept.onlyOld was removed from the list",
      "env name MEMORA_OLD_ENV was removed from the list"
    ]);
  });
});

describe("the freeze's guards on a scratch repository", () => {
  let root = "";
  const run = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "tag.gpgsign=false",
        ...args
      ],
      { cwd: root }
    )
      .toString()
      .trim();
  afterEach(() => {
    // The test's own temporary repository only.
    if (root !== "") rmSync(root, { recursive: true, force: true });
    root = "";
  });

  it("accepts HEAD with a clean scripts/legacy, and refuses another commit, a change or a tag elsewhere", () => {
    root = mkdtempSync(join(tmpdir(), "memora-freeze-"));
    run("init", "-q");
    const list = join(root, "scripts", "legacy");
    mkdirSync(list, { recursive: true });
    writeFileSync(join(list, "legacy-scope.ts"), "export const a = 1;\n");
    run("add", ".");
    run("commit", "-q", "-m", "one");
    const first = run("rev-parse", "HEAD");
    writeFileSync(join(list, "legacy-scope.ts"), "export const a = 2;\n");
    run("commit", "-q", "-am", "two");
    const head = run("rev-parse", "HEAD");
    expect(() => assertFreezeCommit(root, head)).not.toThrow();
    expect(() => assertFreezeCommit(root, first)).toThrow(/is not HEAD/u);
    expect(() => assertFreezeCommit(root, "abc")).toThrow(/full commit sha/u);
    writeFileSync(join(list, "legacy-scope.ts"), "export const a = 3;\n");
    expect(() => assertFreezeCommit(root, head)).toThrow(/uncommitted changes/u);
    run("checkout", "-q", "--", ".");
    expect(freezeTagCommit(root)).toBeNull();
    run("tag", freezeTag, first);
    expect(freezeTagCommit(root)).toBe(first);
    expect(() => assertFreezeCommit(root, head)).toThrow(/names/u);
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
        expect(formatFindings(failing(findings))).toBe("Nothing listed is left.");
        return;
      }
      console.info(`Legacy scope, pre-removal:\n${formatFindings(findings)}`);
      expect(failing(findings).length).toBeGreaterThan(0);
    }
  );

  it("has nothing F5 retired back in the code, in any mode", slow, () => {
    expect(formatFindings(checkRetired(legacyScope.retiredBeforeF6, scopeTree))).toBe(
      "Nothing listed is left."
    );
  });

  it.runIf(legacyScope.frozenAt === null)(
    "records each listed module's size until the list is frozen at the tag",
    () => {
      const stale = legacyScope.modules.flatMap((module) => {
        if (!existsSync(join(repoRoot, module.path))) return [];
        const text = readFileSync(join(repoRoot, module.path), "utf8");
        const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
        return lines === module.lines
          ? []
          : [`${module.path}: ${module.lines} listed, ${lines} now`];
      });
      expect(stale).toEqual([]);
    }
  );

  it.runIf(legacyScope.frozenAt === null)(
    "lists an own test only while it still imports a listed module, until the list is frozen",
    slow,
    () => {
      const listed = new Set(
        legacyScope.modules.map((module) => module.path).filter((path) => !isTestFile(path))
      );
      const stale = legacyScope.modules
        .map((module) => module.path)
        .filter((path) => isTestFile(path) && existsSync(join(repoRoot, path)))
        .filter(
          (path) =>
            !scopeTree.edges.some(
              (edge) => edge.from === path && edge.kind === "static" && listed.has(edge.to)
            )
        )
        .map((path) => `${path} no longer tests a listed module`);
      expect(stale).toEqual([]);
    }
  );

  it.runIf(legacyScope.frozenAt === null)(
    "lists only keys that no kept file reads, until the list is frozen at the tag",
    slow,
    () => {
      const en = scopeTree.localeKeys(layout.enLocale)!;
      const sources = new Set(
        legacyScope.modules.map((module) => module.path).filter((path) => !isTestFile(path))
      );
      const legacyOnly = new Set(legacyOnlyKeys(scopeTree, sources, en));
      expect(legacyScope.i18nKeys.filter((key) => !legacyOnly.has(key))).toEqual([]);
    }
  );

  it.runIf(legacyScope.frozenAt === null)(
    `has no frozen record and no ${freezeTag} tag before the freeze`,
    () => {
      expect(existsSync(join(repoRoot, frozenScopePath))).toBe(false);
      expect(freezeTagCommit(repoRoot)).toBeNull();
    }
  );

  it.runIf(legacyScope.frozenAt !== null)(
    "still lists every item frozen at the tag, frozen at an ancestor of HEAD",
    () => {
      const frozen = JSON.parse(
        readFileSync(join(repoRoot, frozenScopePath), "utf8")
      ) as FrozenScope;
      expect(frozen.frozenAt).toBe(legacyScope.frozenAt);
      expect(missingFromFrozen(frozen, legacyScope)).toEqual([]);
      // Throws (and fails) when the commit is missing, a shallow clone included: never skipped.
      execFileSync("git", ["merge-base", "--is-ancestor", frozen.frozenAt, "HEAD"], {
        cwd: repoRoot
      });
    }
  );

  // A clone without tags (CI, a fresh worktree fetch) skips this one assertion; it never passes
  // with a tag that names another commit.
  it.runIf(legacyScope.frozenAt !== null && freezeTagCommit(repoRoot) !== null)(
    `has the ${freezeTag} tag on frozenAt (skipped where the tag is absent from the clone)`,
    () => {
      expect(freezeTagCommit(repoRoot)).toBe(legacyScope.frozenAt);
    }
  );
});
