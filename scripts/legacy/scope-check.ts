/**
 * The legacy scope check (F6 D29, T181): what the scope list (`legacy-scope.ts`) names, looked up
 * in a source tree. In `pre-removal` mode the findings are a report (today's importers and
 * callers); in `post-removal` mode (T210 commit 3) every finding is a failure.
 *
 * Every lookup reads syntax, never raw text: a name inside a comment is not a finding. The list
 * itself (`scripts/legacy/`) is never searched.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";

import {
  buildEdges,
  globToRegExp,
  repositoryFolders,
  walkSources,
  type Edge,
  type SourceTree
} from "./source-graph.ts";

// ---------------------------------------------------------------------------------------------
// The list's shape

/** The removal chain's cards (spec section 5, W2). */
export type RemovalCard = "T206" | "T207" | "T208" | "T209" | "T210";

export interface ModuleEntry {
  /** Repo-relative file path. */
  readonly path: string;
  /** Its line count when the list was written; frozen with the list at the tag. */
  readonly lines: number;
  readonly removedBy: RemovalCard;
  readonly reason: string;
}

export interface NamedEntry {
  readonly name: string;
  readonly removedBy: RemovalCard;
  readonly reason: string;
}

/** An IPC channel: its key in `ipcChannels` and the channel string it maps to. */
export interface ChannelEntry extends NamedEntry {
  readonly value: string;
}

export interface KeptEntry {
  readonly name: string;
  /** The repo-relative file that holds it (checked to exist). */
  readonly file: string;
  readonly reason: string;
}

export interface AllowEntry {
  /** A glob over repo-relative paths. */
  readonly pattern: string;
  /**
   * The graph that must reach a module the entry covers: `screens` covers screen support the app
   * does not reach, `tests` covers test or measurement support that only tests and e2e reach.
   */
  readonly reachedBy: "screens" | "tests";
  readonly reason: string;
}

export type ScopeMode = "pre-removal" | "post-removal";

export interface LegacyScope {
  readonly mode: ScopeMode;
  /** The sha of the tag's commit (O-TAG writes it); null until then. */
  readonly frozenAt: string | null;
  readonly modules: readonly ModuleEntry[];
  readonly ipcChannels: readonly ChannelEntry[];
  /** `section.method` members of the preload API. */
  readonly preloadEntries: readonly NamedEntry[];
  /** Exported names, types and parameters with no caller left. */
  readonly identifiers: readonly NamedEntry[];
  /** `schemaVariable.field` members of a shared Zod schema. */
  readonly schemaFields: readonly NamedEntry[];
  /** Message keys referenced only by legacy files, key by key (T209 deletes them). */
  readonly i18nKeys: readonly string[];
  /** Whole namespaces no kept file reads. */
  readonly i18nPrefixes: readonly NamedEntry[];
  readonly tables: readonly NamedEntry[];
  /** `table.column`. */
  readonly columns: readonly NamedEntry[];
  readonly envNames: readonly NamedEntry[];
  readonly reachabilityAllowlist: readonly AllowEntry[];
  readonly keptNotLegacy: readonly KeptEntry[];
}

// ---------------------------------------------------------------------------------------------
// Layout of the tree the checks read

export const layout = {
  renderer: "apps/desktop/src/renderer/",
  preloadIndex: "apps/desktop/src/preload/index.ts",
  sharedIpc: "apps/desktop/src/shared/ipc.ts",
  shared: "apps/desktop/src/shared/",
  schema: "packages/db/src/schema.ts",
  /** The source locale: the recount reads its keys. */
  enLocale: "packages/i18n/src/locales/en.json",
  locales: ["en", "pt-BR", "es", "fr", "it"].map(
    (code) => `packages/i18n/src/locales/${code}.json`
  ),
  /** Never searched: the list and its tests name everything they look for. */
  excluded: "scripts/legacy/"
} as const;

export const isTestFile = (file: string) => /\.test\.[cm]?[jt]sx?$/u.test(file);

// ---------------------------------------------------------------------------------------------
// Syntax facts of one file

export interface FileFacts {
  readonly identifiers: ReadonlySet<string>;
  readonly strings: ReadonlySet<string>;
  /** The literal head of every template literal (`import.step.` of `` `import.step.${x}` ``). */
  readonly templateHeads: ReadonlySet<string>;
  /** `a.b` for every property access `….a.b` or `a.b`. */
  readonly accessPairs: ReadonlySet<string>;
}

const scriptKindOf = (file: string): ts.ScriptKind =>
  file.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : /\.[cm]?ts$/u.test(file)
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;

export function parse(file: string, text: string): ts.SourceFile {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file));
}

const nameOf = (node: ts.Node): string | null =>
  ts.isIdentifier(node) || ts.isPrivateIdentifier(node)
    ? node.text
    : ts.isStringLiteral(node)
      ? node.text
      : null;

export function factsOf(file: string, text: string): FileFacts {
  const identifiers = new Set<string>();
  const strings = new Set<string>();
  const templateHeads = new Set<string>();
  const accessPairs = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) identifiers.add(node.text);
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      strings.add(node.text);
    else if (ts.isTemplateExpression(node)) templateHeads.add(node.head.text);
    if (ts.isPropertyAccessExpression(node)) {
      const inner = node.expression;
      const left = ts.isPropertyAccessExpression(inner)
        ? inner.name.text
        : ts.isIdentifier(inner)
          ? inner.text
          : null;
      if (left !== null) accessPairs.add(`${left}.${node.name.text}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file, text));
  return { identifiers, strings, templateHeads, accessPairs };
}

/**
 * The members of every object literal assigned to a property named `section` in a file, and of
 * every type literal declared for such a property (the `DesktopApi` interface's sections).
 */
export function objectMembers(source: ts.SourceFile, section: string): Set<string> {
  const members = new Set<string>();
  const addAll = (properties: ts.NodeArray<ts.ObjectLiteralElementLike | ts.TypeElement>) => {
    for (const property of properties) {
      const name = property.name ? nameOf(property.name) : null;
      if (name !== null) members.add(name);
    }
  };
  const visit = (node: ts.Node) => {
    if (
      (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) &&
      nameOf(node.name) === section &&
      node.initializer !== undefined &&
      ts.isObjectLiteralExpression(node.initializer)
    )
      addAll(node.initializer.properties);
    else if (
      ts.isPropertySignature(node) &&
      nameOf(node.name) === section &&
      node.type !== undefined &&
      ts.isTypeLiteralNode(node.type)
    )
      addAll(node.type.members);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return members;
}

/** Whether the initializer of the variable `variable` names a property `field` anywhere inside. */
export function variableHasField(source: ts.SourceFile, variable: string, field: string): boolean {
  let found = false;
  const inside = (node: ts.Node) => {
    if (found) return;
    if (
      (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      nameOf(node.name) === field
    )
      found = true;
    else ts.forEachChild(node, inside);
  };
  const visit = (node: ts.Node) => {
    if (found) return;
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === variable &&
      node.initializer
    )
      inside(node.initializer);
    else ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The string literals inside each `pgTable("<name>", …)` call, by table name. */
export function pgTables(source: ts.SourceFile): Map<string, Set<string>> {
  const tables = new Map<string, Set<string>>();
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "pgTable" &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const literals = new Set<string>();
      const collect = (inner: ts.Node) => {
        if (ts.isStringLiteral(inner)) literals.add(inner.text);
        ts.forEachChild(inner, collect);
      };
      for (const argument of node.arguments.slice(1)) collect(argument);
      tables.set(node.arguments[0].text, literals);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return tables;
}

/** The leaf keys of a locale file, dotted. */
export function flattenLocale(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix.slice(0, -1)];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) =>
    flattenLocale(child, `${prefix}${key}.`)
  );
}

// ---------------------------------------------------------------------------------------------
// The check

export type FindingKind =
  | "module"
  | "ipcChannel"
  | "preloadEntry"
  | "identifier"
  | "schemaField"
  | "i18nKey"
  | "i18nPrefix"
  | "table"
  | "column"
  | "envName";

export interface Finding {
  readonly kind: FindingKind;
  readonly name: string;
  /** What is still there: "exists", "imported by …", "used in …". */
  readonly where: readonly string[];
}

export interface ScopeTree {
  readonly tree: SourceTree;
  readonly facts: (file: string) => FileFacts;
  /** Edges with the scope's modules resolved even when deleted. */
  readonly edges: readonly Edge[];
  readonly localeKeys: (file: string) => ReadonlySet<string> | null;
}

/** Reads the repository (or a fixture tree laid out like it) once for every check. */
export function loadScopeTree(root: string, scope: Pick<LegacyScope, "modules">): ScopeTree {
  const tree = walkSources(root, repositoryFolders(root));
  const cache = new Map<string, FileFacts>();
  const localeCache = new Map<string, ReadonlySet<string> | null>();
  return {
    tree,
    facts(file) {
      let value = cache.get(file);
      if (!value) {
        value = factsOf(file, tree.text(file));
        cache.set(file, value);
      }
      return value;
    },
    edges: buildEdges(
      tree,
      scope.modules.map((entry) => entry.path)
    ),
    localeKeys(file) {
      if (!localeCache.has(file)) {
        const path = join(root, file);
        localeCache.set(
          file,
          existsSync(path)
            ? new Set(flattenLocale(JSON.parse(readFileSync(path, "utf8")) as unknown))
            : null
        );
      }
      return localeCache.get(file)!;
    }
  };
}

const searched = (scopeTree: ScopeTree) =>
  scopeTree.tree.files.filter((file) => !file.startsWith(layout.excluded));

/** Every listed item still present in the tree, with where it is. */
export function checkScope(scope: LegacyScope, scopeTree: ScopeTree): Finding[] {
  const { tree } = scopeTree;
  const files = searched(scopeTree);
  const findings: Finding[] = [];
  const add = (kind: FindingKind, name: string, where: string[]) => {
    if (where.length > 0) findings.push({ kind, name, where: [...new Set(where)].sort() });
  };
  const filesWith = (test: (facts: FileFacts) => boolean, within = files) =>
    within.filter((file) => test(scopeTree.facts(file)));

  for (const entry of scope.modules) {
    const where: string[] = [];
    if (existsSync(join(tree.root, entry.path))) where.push("exists");
    for (const edge of scopeTree.edges)
      if (
        edge.to === entry.path &&
        !edge.from.startsWith(layout.excluded) &&
        // A test's raw glob over every source reads text; it imports nothing in particular.
        !(edge.kind === "glob" && isTestFile(edge.from))
      )
        where.push(`${edge.kind} import from ${edge.from}`);
    add("module", entry.path, where);
  }

  for (const entry of scope.ipcChannels)
    add(
      "ipcChannel",
      entry.name,
      filesWith((facts) => facts.identifiers.has(entry.name) || facts.strings.has(entry.value))
    );

  const apiFiles = [layout.preloadIndex, layout.sharedIpc]
    .filter((file) => tree.files.includes(file))
    .map((file) => [file, parse(file, tree.text(file))] as const);
  for (const entry of scope.preloadEntries) {
    const [section, method] = entry.name.split(".") as [string, string];
    const where: string[] = [];
    for (const [file, source] of apiFiles)
      if (objectMembers(source, section).has(method)) where.push(`member in ${file}`);
    // Callers of the preload API live in the renderer and in e2e (`window.app.…`); a main-side
    // `ai.setTaskRoute(…)` is a service of the same name, not the preload entry.
    const callers = files.filter(
      (file) => file.startsWith(layout.renderer) || file.startsWith("e2e/")
    );
    for (const file of filesWith((facts) => facts.accessPairs.has(entry.name), callers))
      where.push(`called in ${file}`);
    add("preloadEntry", entry.name, where);
  }

  for (const entry of scope.identifiers)
    add(
      "identifier",
      entry.name,
      filesWith((facts) => facts.identifiers.has(entry.name))
    );

  const sharedFiles = files.filter((file) => file.startsWith(layout.shared));
  for (const entry of scope.schemaFields) {
    const [variable, field] = entry.name.split(".") as [string, string];
    add(
      "schemaField",
      entry.name,
      sharedFiles.filter((file) => variableHasField(parse(file, tree.text(file)), variable, field))
    );
  }

  const localeSets = layout.locales
    .map((file) => [file, scopeTree.localeKeys(file)] as const)
    .filter((pair): pair is readonly [string, ReadonlySet<string>] => pair[1] !== null);
  for (const key of scope.i18nKeys) {
    const where = localeSets.filter(([, keys]) => keys.has(key)).map(([file]) => file);
    for (const file of filesWith((facts) => facts.strings.has(key))) where.push(`named in ${file}`);
    add("i18nKey", key, where);
  }
  for (const entry of scope.i18nPrefixes) {
    const prefix = `${entry.name}.`;
    const where = localeSets
      .filter(([, keys]) => [...keys].some((key) => key.startsWith(prefix)))
      .map(([file]) => file);
    for (const file of filesWith(
      (facts) =>
        [...facts.strings].some((value) => value.startsWith(prefix)) ||
        [...facts.templateHeads].some((head) => head.startsWith(prefix))
    ))
      where.push(`named in ${file}`);
    add("i18nPrefix", entry.name, where);
  }

  const schema = tree.files.includes(layout.schema)
    ? pgTables(parse(layout.schema, tree.text(layout.schema)))
    : new Map<string, Set<string>>();
  for (const entry of scope.tables)
    add("table", entry.name, schema.has(entry.name) ? [`pgTable in ${layout.schema}`] : []);
  for (const entry of scope.columns) {
    const [table, column] = entry.name.split(".") as [string, string];
    add(
      "column",
      entry.name,
      schema.get(table)?.has(column) ? [`column of ${table} in ${layout.schema}`] : []
    );
  }

  for (const entry of scope.envNames)
    add(
      "envName",
      entry.name,
      filesWith((facts) => facts.strings.has(entry.name))
    );

  return findings;
}

/** The structural rules of the list itself, whatever the mode. Returns the problems found. */
export function validateScope(scope: LegacyScope, root: string): string[] {
  const problems: string[] = [];
  const duplicates = (kind: string, names: readonly string[]) => {
    const seen = new Set<string>();
    for (const name of names) {
      if (seen.has(name)) problems.push(`${kind} ${name} is listed twice`);
      seen.add(name);
    }
  };
  duplicates(
    "module",
    scope.modules.map((entry) => entry.path)
  );
  duplicates(
    "channel",
    scope.ipcChannels.map((entry) => entry.name)
  );
  duplicates(
    "preload entry",
    scope.preloadEntries.map((entry) => entry.name)
  );
  duplicates(
    "identifier",
    scope.identifiers.map((entry) => entry.name)
  );
  duplicates("i18n key", scope.i18nKeys);
  duplicates(
    "kept item",
    scope.keptNotLegacy.map((entry) => entry.name)
  );
  for (const entry of scope.modules)
    if (entry.path.startsWith("/") || entry.path.includes("\\") || entry.path.includes(".."))
      problems.push(`module ${entry.path} is not a repo-relative path`);
  for (const entry of scope.preloadEntries)
    if (!/^[A-Za-z]+\.[A-Za-z]+$/u.test(entry.name))
      problems.push(`preload entry ${entry.name} is not section.method`);
  for (const entry of [...scope.schemaFields, ...scope.columns])
    if (!/^[A-Za-z_]+\.[A-Za-z_]+$/u.test(entry.name))
      problems.push(`${entry.name} is not owner.member`);
  for (const prefix of scope.i18nPrefixes)
    if (prefix.name === "library" || prefix.name === "import")
      problems.push(`i18n prefix ${prefix.name} is never legacy (D29: kept files read it)`);
  for (const key of scope.i18nKeys)
    for (const prefix of scope.i18nPrefixes)
      if (key.startsWith(`${prefix.name}.`))
        problems.push(`i18n key ${key} is already covered by the prefix ${prefix.name}`);
  for (const kept of scope.keptNotLegacy) {
    if (!existsSync(join(root, kept.file)))
      problems.push(`kept item ${kept.name} names a missing file ${kept.file}`);
    if (scope.modules.some((entry) => entry.path === kept.file))
      problems.push(`kept item ${kept.name} names a listed module ${kept.file}`);
  }
  for (const entry of scope.reachabilityAllowlist) globToRegExp(entry.pattern);
  if (scope.frozenAt !== null && !/^[0-9a-f]{40}$/u.test(scope.frozenAt))
    problems.push(`frozenAt ${scope.frozenAt} is not a full commit sha`);
  return problems;
}

// ---------------------------------------------------------------------------------------------
// The i18n recount: keys that only legacy files name

/**
 * The message keys named by a string literal in a listed module and in no kept source file (tests
 * do not count as readers). A key under a prefix that a kept file builds dynamically (a template
 * head or a literal ending in `.`) is kept.
 */
export function legacyOnlyKeys(
  scopeTree: ScopeTree,
  legacyModules: ReadonlySet<string>,
  localeKeys: ReadonlySet<string>
): string[] {
  const readers = searched(scopeTree).filter((file) => !isTestFile(file));
  const legacyStrings = new Set<string>();
  const keptStrings = new Set<string>();
  const keptPrefixes = new Set<string>();
  for (const file of readers) {
    const facts = scopeTree.facts(file);
    if (legacyModules.has(file)) {
      for (const value of facts.strings) legacyStrings.add(value);
      continue;
    }
    for (const value of facts.strings) {
      keptStrings.add(value);
      if (value.endsWith(".") && value.length > 1) keptPrefixes.add(value);
    }
    for (const head of facts.templateHeads) if (head.includes(".")) keptPrefixes.add(head);
  }
  const prefixes = [...keptPrefixes];
  return [...localeKeys]
    .filter(
      (key) =>
        legacyStrings.has(key) &&
        !keptStrings.has(key) &&
        !prefixes.some((prefix) => key.startsWith(prefix))
    )
    .sort();
}

// ---------------------------------------------------------------------------------------------
// Report and the doc tables

export function formatFindings(findings: readonly Finding[]): string {
  if (findings.length === 0) return "Nothing listed is left.";
  return findings
    .map(
      (finding) =>
        `${finding.kind} ${finding.name}\n${finding.where.map((where) => `  - ${where}`).join("\n")}`
    )
    .join("\n");
}

const cell = (text: string) => text.replace(/\|/gu, "\\|");

const table = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`)
  ].join("\n");

/** The namespace a key belongs to for the doc's summary: its first segment. */
const keyGroup = (key: string) => key.split(".")[0]!;

/** The "Removal scope" tables of `docs/kpi-f6.md`, generated from the list. */
export function removalScopeMarkdown(scope: LegacyScope): string {
  const named = (title: string, entries: readonly NamedEntry[]) =>
    entries.length === 0
      ? `**${title}:** none.`
      : `**${title}** (${entries.length}):\n\n${table(
          ["Name", "Removed by", "Reason"],
          entries.map((entry) => [`\`${entry.name}\``, entry.removedBy, entry.reason])
        )}`;
  const groups = new Map<string, number>();
  for (const key of scope.i18nKeys) groups.set(keyGroup(key), (groups.get(keyGroup(key)) ?? 0) + 1);
  const lines = scope.modules.reduce((sum, entry) => sum + entry.lines, 0);
  return [
    `Mode: \`${scope.mode}\`. Frozen at: ${scope.frozenAt === null ? "not yet (O-TAG writes the tag's commit)" : `\`${scope.frozenAt}\``}.`,
    "",
    `**Modules** (${scope.modules.length} files, ${lines} lines):`,
    "",
    table(
      ["Path", "Lines", "Removed by", "Reason"],
      scope.modules.map((entry) => [
        `\`${entry.path}\``,
        String(entry.lines),
        entry.removedBy,
        entry.reason
      ])
    ),
    "",
    scope.ipcChannels.length === 0
      ? "**IPC channels:** none."
      : `**IPC channels** (${scope.ipcChannels.length}):\n\n${table(
          ["Key", "Channel", "Removed by", "Reason"],
          scope.ipcChannels.map((entry) => [
            `\`${entry.name}\``,
            `\`${entry.value}\``,
            entry.removedBy,
            entry.reason
          ])
        )}`,
    "",
    named("Preload entries", scope.preloadEntries),
    "",
    named("Identifiers", scope.identifiers),
    "",
    named("Schema fields", scope.schemaFields),
    "",
    scope.i18nKeys.length === 0
      ? "**i18n keys:** none."
      : `**i18n keys** (${scope.i18nKeys.length}, listed key by key in \`scripts/legacy/legacy-scope.ts\`; removed by T209), by namespace:\n\n${table(
          ["Namespace", "Keys"],
          [...groups.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([group, count]) => [`\`${group}.*\``, String(count)])
        )}`,
    "",
    named("i18n prefixes", scope.i18nPrefixes),
    "",
    named("Tables", scope.tables),
    "",
    named("Columns", scope.columns),
    "",
    named("Environment names", scope.envNames),
    "",
    scope.reachabilityAllowlist.length === 0
      ? "**Reachability allowlist:** none."
      : `**Reachability allowlist** (${scope.reachabilityAllowlist.length}; renderer modules that \`R/main.tsx\` does not reach and that are not legacy):\n\n${table(
          ["Pattern", "Reached by", "Reason"],
          scope.reachabilityAllowlist.map((entry) => [
            `\`${entry.pattern}\``,
            entry.reachedBy,
            entry.reason
          ])
        )}`
  ].join("\n");
}

/** The "Kept, not legacy" table of `docs/kpi-f6.md`, generated from the list. */
export function keptMarkdown(scope: LegacyScope): string {
  return table(
    ["Kept", "File", "Reason"],
    scope.keptNotLegacy.map((entry) => [entry.name, `\`${entry.file}\``, entry.reason])
  );
}

/** The markers that delimit a generated block in the doc. */
export const docMarkers = {
  scope: ["<!-- legacy-scope:removal-scope:start -->", "<!-- legacy-scope:removal-scope:end -->"],
  kept: ["<!-- legacy-scope:kept:start -->", "<!-- legacy-scope:kept:end -->"]
} as const;

/** The text between a pair of markers, or null when the doc lacks them. */
export function generatedBlock(
  doc: string,
  [start, end]: readonly [string, string]
): string | null {
  const from = doc.indexOf(start);
  const to = doc.indexOf(end);
  if (from < 0 || to < from) return null;
  return doc.slice(from + start.length, to).trim();
}

/** The doc with both generated blocks replaced by the list's tables. */
export function writeGeneratedBlocks(doc: string, scope: LegacyScope): string {
  let out = doc;
  for (const [markers, body] of [
    [docMarkers.scope, removalScopeMarkdown(scope)],
    [docMarkers.kept, keptMarkdown(scope)]
  ] as const) {
    const [start, end] = markers;
    const from = out.indexOf(start);
    const to = out.indexOf(end);
    if (from < 0 || to < from) throw new Error(`The doc lacks the markers ${start} … ${end}`);
    out = `${out.slice(0, from + start.length)}\n\n${body}\n\n${out.slice(to)}`;
  }
  return out;
}
