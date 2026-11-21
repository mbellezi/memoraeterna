/**
 * The legacy scope check (F6 D29, T181): what the scope list (`legacy-scope.ts`) names, looked up
 * in a source tree. In `pre-removal` mode the findings are a report (today's importers and
 * callers); in `post-removal` mode (T210 commit 3) every finding is a failure.
 *
 * Every lookup reads syntax, never raw text: a name inside a comment is not a finding. The list
 * itself (`scripts/legacy/`) is never searched.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";

import {
  buildEdges,
  globToRegExp,
  repositoryFolders,
  sourceExtensions,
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
   * does not reach, `tests` covers test or measurement support that only tests and e2e reach,
   * `nothing` covers a dead file kept on purpose (a re-export shim a later card deletes).
   */
  readonly reachedBy: "screens" | "tests" | "nothing";
  readonly reason: string;
}

/** A module the list watches without listing it (reported only; never a removal). */
export interface WatchEntry {
  readonly path: string;
  readonly reason: string;
}

/**
 * What F5's removal cards deleted (T156-T158, T166), checked in every mode: moved here from
 * F5's `R/legacy-modules.test.ts` (D29: the scope test absorbs it).
 */
export interface RetiredBeforeF6 {
  /** Repo-relative files that must not exist or be imported. */
  readonly files: readonly string[];
  /** Keys of `ipcChannels` that must not come back (as identifiers or strings in the app). */
  readonly channels: readonly string[];
  /** `DesktopApi` methods, schemas and components that must not come back in the app. */
  readonly names: readonly string[];
  /** Message namespaces read by no app code and present in no locale. */
  readonly namespaces: readonly string[];
  /** Namespaces gone from the locales whose word the code still uses otherwise. */
  readonly localeOnlyNamespaces: readonly string[];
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
  /**
   * Modules the app reached only through listed legacy modules when the list was written: not
   * removed by the list; the reachability check names them if they end up orphaned.
   */
  readonly watchList: readonly WatchEntry[];
  readonly keptNotLegacy: readonly KeptEntry[];
  readonly retiredBeforeF6: RetiredBeforeF6;
}

// ---------------------------------------------------------------------------------------------
// Layout of the tree the checks read

export const layout = {
  renderer: "apps/desktop/src/renderer/",
  preload: "apps/desktop/src/preload/",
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
  /**
   * The whole text of every string literal and template literal, a substitution read as `*`
   * (SQL readers of a table, a path a string names).
   */
  readonly texts: ReadonlySet<string>;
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
  const texts = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) identifiers.add(node.text);
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      strings.add(node.text);
      texts.add(node.text);
    } else if (ts.isTemplateExpression(node)) {
      templateHeads.add(node.head.text);
      texts.add(
        node.head.text + node.templateSpans.map((span) => `*${span.literal.text}`).join("")
      );
    }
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
  return { identifiers, strings, templateHeads, accessPairs, texts };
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
  | "envName"
  | "retired";

export interface Finding {
  readonly kind: FindingKind;
  readonly name: string;
  /** What is still there: "exists", "imported by …", "used in …". Fails in post-removal mode. */
  readonly where: readonly string[];
  /**
   * Advisory lines, never failures: a string that names a listed module's path (a reader test, a
   * settings-registry reader path). The removal card re-points them; deletion makes them fail loudly.
   */
  readonly notes: readonly string[];
}

/** The findings that fail the check in post-removal mode. */
export const failing = (findings: readonly Finding[]) =>
  findings.filter((finding) => finding.where.length > 0);

/** The part of a module path a string names it by: what follows `src/<area>/` (or the whole path). */
export function pathSuffix(path: string): string {
  const match = /(?:^|\/)src\/[^/]+\/(.+)$/u.exec(path);
  return match ? match[1]! : path;
}

/** Whether a string's text names `suffix` as a path (whole, or after a `/` or a `*`). */
export const namesPath = (text: string, suffix: string) =>
  text === suffix || (text.endsWith(suffix) && /[/*]$/u.test(text.slice(0, -suffix.length)));

export interface ScopeTree {
  readonly tree: SourceTree;
  readonly facts: (file: string) => FileFacts;
  /** Edges with the scope's modules resolved even when deleted. */
  readonly edges: readonly Edge[];
  readonly localeKeys: (file: string) => ReadonlySet<string> | null;
}

/** Reads the repository (or a fixture tree laid out like it) once for every check. */
export function loadScopeTree(
  root: string,
  scope: Pick<LegacyScope, "modules"> & { readonly retiredBeforeF6?: RetiredBeforeF6 }
): ScopeTree {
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
    edges: buildEdges(tree, [
      ...scope.modules.map((entry) => entry.path),
      ...(scope.retiredBeforeF6?.files ?? [])
    ]),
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
  const add = (kind: FindingKind, name: string, where: string[], notes: string[] = []) => {
    if (where.length > 0 || notes.length > 0)
      findings.push({
        kind,
        name,
        where: [...new Set(where)].sort(),
        notes: [...new Set(notes)].sort()
      });
  };
  const filesWith = (test: (facts: FileFacts) => boolean, within = files) =>
    within.filter((file) => test(scopeTree.facts(file)));

  for (const entry of scope.modules) {
    const where: string[] = [];
    if (existsSync(join(tree.root, entry.path))) where.push("exists");
    const importers = new Set<string>();
    for (const edge of scopeTree.edges)
      if (
        edge.to === entry.path &&
        !edge.from.startsWith(layout.excluded) &&
        // A raw glob, or a test's glob over every source, reads text; it imports nothing.
        !(edge.kind === "glob" && (edge.raw || isTestFile(edge.from)))
      ) {
        importers.add(edge.from);
        where.push(`${edge.kind} import from ${edge.from}`);
      }
    const suffix = pathSuffix(entry.path);
    const notes = filesWith((facts) => [...facts.texts].some((text) => namesPath(text, suffix)))
      .filter((file) => file !== entry.path && !importers.has(file))
      .map((file) => `named in ${file}`);
    add("module", entry.path, where, notes);
  }

  for (const entry of scope.ipcChannels)
    add(
      "ipcChannel",
      entry.name,
      filesWith((facts) => facts.identifiers.has(entry.name) || facts.strings.has(entry.value))
    );

  // Every preload module (the API's sections are spread from sibling `create*Api` files) and the
  // shared IPC contract with its `ipc-*.ts` areas.
  const apiFiles = tree.files
    .filter(
      (file) =>
        !isTestFile(file) &&
        (file.startsWith(layout.preload) ||
          (file.startsWith(layout.shared) && /\/ipc(-[^/]+)?\.ts$/u.test(file)))
    )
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
  // Raw-SQL readers (tsc cannot see them): product sources only, never tests (which assert
  // absence) and never the schema (reported above).
  const sqlReaders = files.filter((file) => !isTestFile(file) && file !== layout.schema);
  const sqlIn = (pattern: RegExp) =>
    filesWith((facts) => [...facts.texts].some((text) => pattern.test(text)), sqlReaders).map(
      (file) => `sql in ${file}`
    );
  for (const entry of scope.tables)
    add("table", entry.name, [
      ...(schema.has(entry.name) ? [`pgTable in ${layout.schema}`] : []),
      ...sqlIn(tableSqlPattern(entry.name))
    ]);
  for (const entry of scope.columns) {
    const [table, column] = entry.name.split(".") as [string, string];
    add("column", entry.name, [
      ...(schema.get(table)?.has(column) ? [`column of ${table} in ${layout.schema}`] : []),
      ...sqlIn(columnSqlPattern(column)),
      // A row's field keeps the column's name (`row.claim_id`, `{ claim_id }`).
      ...(column.includes("_")
        ? filesWith((facts) => facts.identifiers.has(column), sqlReaders).map(
            (file) => `identifier in ${file}`
          )
        : [])
    ]);
  }

  // An env name is read as `process.env.NAME` and passed as an object key `{ NAME: … }`
  // (identifiers), or listed as a string.
  for (const entry of scope.envNames)
    add(
      "envName",
      entry.name,
      filesWith((facts) => facts.strings.has(entry.name) || facts.identifiers.has(entry.name))
    );

  return findings;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * A table read in SQL: after `from`, `join`, `into`, `update`, `table` or `references`; a name with
 * an underscore also bare. A bare short word (`claims`) is never enough: job leases and prose use it.
 */
export function tableSqlPattern(name: string): RegExp {
  const word = escapeRegExp(name);
  // A schema or an interpolated prefix (`${schema}.` reads as `*.` in the facts) may come first.
  const prefix = `(?:(?:"?[A-Za-z_][\\w$]*"?|\\*)\\.)?`;
  const keyword = `\\b(?:from|join|into|update|table|references|truncate|using|only|exists)\\s+${prefix}"?${word}\\b`;
  // A quoted literal names it too: `to_regclass('public.claims')`, `table_name = 'claims'`.
  const quoted = `'${prefix}${word}'`;
  return new RegExp(
    name.includes("_") ? `${keyword}|${quoted}|\\b${word}\\b` : `${keyword}|${quoted}`,
    "iu"
  );
}

/** A column read in SQL: its bare name, only when it has an underscore (else never matched). */
export function columnSqlPattern(name: string): RegExp {
  return name.includes("_") ? new RegExp(`\\b${escapeRegExp(name)}\\b`, "u") : /(?!)/u;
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
  for (const entry of scope.modules) {
    if (entry.path.startsWith("/") || entry.path.includes("\\") || entry.path.includes(".."))
      problems.push(`module ${entry.path} is not a repo-relative path`);
    // Files only: an edge names a file, so a folder entry would report its existence alone.
    if (!sourceExtensions.some((extension) => entry.path.endsWith(extension)))
      problems.push(`module ${entry.path} is not a source file (list a folder file by file)`);
  }
  for (const file of scope.retiredBeforeF6.files)
    if (!sourceExtensions.some((extension) => file.endsWith(extension)))
      problems.push(`retired file ${file} is not a source file (list a folder file by file)`);
  // A missing layout file would make a whole class of findings vanish.
  for (const file of [layout.preloadIndex, layout.sharedIpc, layout.schema, ...layout.locales])
    if (!existsSync(join(root, file)))
      problems.push(`layout file ${file} is missing: the check would pass blind`);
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
  duplicates(
    "watched module",
    scope.watchList.map((entry) => entry.path)
  );
  for (const watched of scope.watchList)
    if (scope.modules.some((entry) => entry.path === watched.path))
      problems.push(`watched module ${watched.path} is also listed for removal`);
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
    .map((finding) =>
      [
        `${finding.kind} ${finding.name}`,
        ...finding.where.map((where) => `  - ${where}`),
        ...finding.notes.map((note) => `  - note (advisory): ${note}`)
      ].join("\n")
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
        )}\n\nsha256 of the sorted keys, one per line: \`${i18nKeysDigest(scope.i18nKeys)}\`.`,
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
        )}`,
    "",
    scope.watchList.length === 0
      ? "**Watch list:** none."
      : `**Watch list** (${scope.watchList.length}; reported only, never removed by the list: the reachability check names each if it ends up orphaned):\n\n${table(
          ["Path", "Reason"],
          scope.watchList.map((entry) => [`\`${entry.path}\``, entry.reason])
        )}`
  ].join("\n");
}

/** The digest the doc prints for the key list, so a swapped key changes a doc line. */
export function i18nKeysDigest(keys: readonly string[]): string {
  return createHash("sha256")
    .update([...keys].sort().join("\n"))
    .digest("hex");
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

// ---------------------------------------------------------------------------------------------
// F5's retired items (moved here from `R/legacy-modules.test.ts`), checked in every mode

const appSources = "apps/desktop/src/";

/** Every retired item still present: always a failure. */
export function checkRetired(retired: RetiredBeforeF6, scopeTree: ScopeTree): Finding[] {
  const { tree } = scopeTree;
  const findings: Finding[] = [];
  const add = (name: string, where: string[]) => {
    if (where.length > 0)
      findings.push({ kind: "retired", name, where: [...new Set(where)].sort(), notes: [] });
  };
  const app = searched(scopeTree).filter(
    (file) => file.startsWith(appSources) && !isTestFile(file)
  );
  for (const file of retired.files) {
    const where: string[] = [];
    if (existsSync(join(tree.root, file))) where.push("exists");
    for (const edge of scopeTree.edges)
      if (edge.to === file && !edge.from.startsWith(layout.excluded) && !edge.raw)
        if (!(edge.kind === "glob" && isTestFile(edge.from)))
          where.push(`${edge.kind} import from ${edge.from}`);
    add(file, where);
  }
  for (const name of [...retired.channels, ...retired.names])
    add(
      name,
      app.filter((file) => {
        const facts = scopeTree.facts(file);
        return facts.identifiers.has(name) || facts.strings.has(name);
      })
    );
  const locales = layout.locales
    .map((file) => [file, scopeTree.localeKeys(file)] as const)
    .filter((pair): pair is readonly [string, ReadonlySet<string>] => pair[1] !== null);
  for (const namespace of [...retired.namespaces, ...retired.localeOnlyNamespaces]) {
    const prefix = `${namespace}.`;
    const where = locales
      .filter(([, keys]) => [...keys].some((key) => key.startsWith(prefix)))
      .map(([file]) => file);
    if (retired.namespaces.includes(namespace))
      for (const file of app) {
        const facts = scopeTree.facts(file);
        if (
          [...facts.strings].some((value) => value.startsWith(prefix)) ||
          [...facts.templateHeads].some((head) => head.startsWith(prefix))
        )
          where.push(`named in ${file}`);
      }
    add(`${namespace}.*`, where);
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------
// The frozen list (D29: after the tag entries may be added, never removed)

/** What O-TAG commits as `scripts/legacy/frozen-scope.json`: every listed item at the tag. */
export interface FrozenScope {
  readonly frozenAt: string;
  readonly modules: readonly { readonly path: string; readonly lines: number }[];
  readonly ipcChannels: readonly { readonly name: string; readonly value: string }[];
  readonly preloadEntries: readonly string[];
  readonly identifiers: readonly string[];
  readonly schemaFields: readonly string[];
  readonly i18nKeys: readonly string[];
  readonly i18nPrefixes: readonly string[];
  readonly tables: readonly string[];
  readonly columns: readonly string[];
  readonly envNames: readonly string[];
}

const names = (entries: readonly NamedEntry[]) => entries.map((entry) => entry.name);

export function frozenScopeOf(scope: LegacyScope, frozenAt: string): FrozenScope {
  return {
    frozenAt,
    modules: scope.modules.map((entry) => ({ path: entry.path, lines: entry.lines })),
    ipcChannels: scope.ipcChannels.map((entry) => ({ name: entry.name, value: entry.value })),
    preloadEntries: names(scope.preloadEntries),
    identifiers: names(scope.identifiers),
    schemaFields: names(scope.schemaFields),
    i18nKeys: [...scope.i18nKeys],
    i18nPrefixes: names(scope.i18nPrefixes),
    tables: names(scope.tables),
    columns: names(scope.columns),
    envNames: names(scope.envNames)
  };
}

/** Every frozen item the current list dropped or changed (a module's size included). */
export function missingFromFrozen(frozen: FrozenScope, current: LegacyScope): string[] {
  const problems: string[] = [];
  const modules = new Map(current.modules.map((entry) => [entry.path, entry.lines]));
  for (const entry of frozen.modules) {
    const lines = modules.get(entry.path);
    if (lines === undefined) problems.push(`module ${entry.path} was removed from the list`);
    else if (lines !== entry.lines)
      problems.push(`module ${entry.path}: ${entry.lines} lines frozen, ${lines} listed`);
  }
  const channels = new Map(current.ipcChannels.map((entry) => [entry.name, entry.value]));
  for (const entry of frozen.ipcChannels)
    if (channels.get(entry.name) !== entry.value)
      problems.push(`ipc channel ${entry.name} (${entry.value}) was removed or changed`);
  const sets: [string, readonly string[], readonly string[]][] = [
    ["preload entry", frozen.preloadEntries, names(current.preloadEntries)],
    ["identifier", frozen.identifiers, names(current.identifiers)],
    ["schema field", frozen.schemaFields, names(current.schemaFields)],
    ["i18n key", frozen.i18nKeys, current.i18nKeys],
    ["i18n prefix", frozen.i18nPrefixes, names(current.i18nPrefixes)],
    ["table", frozen.tables, names(current.tables)],
    ["column", frozen.columns, names(current.columns)],
    ["env name", frozen.envNames, names(current.envNames)]
  ];
  for (const [kind, before, now] of sets) {
    const present = new Set(now);
    for (const name of before)
      if (!present.has(name)) problems.push(`${kind} ${name} was removed from the list`);
  }
  return problems;
}
