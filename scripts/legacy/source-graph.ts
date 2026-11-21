/**
 * The module graph the legacy checks read (F6 D29, T181): every edge a source file makes to another
 * file of the tree, found by the TypeScript parser, so a name inside a comment is never an edge.
 *
 * An edge is a static import or re-export, a dynamic `import("…")`, a `require("…")`, every file an
 * `import.meta.glob(…)` pattern matches (Vite expands those at build time), and a worker
 * `new URL("…", import.meta.url)`, and a test's `vi.mock("…")` or `vi.importActual("…")` (kind
 * `mock`, which no reachability graph follows). Specifiers resolve as the desktop build resolves them: relative
 * paths with or without an extension (`.js` naming a `.ts` file), folder `index` files, the
 * `@desktop/` alias and the `@app/<package>` workspace entries; a query (`?raw`) is dropped.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import ts from "typescript";

/** The extensions of a source file the graph reads. */
export const sourceExtensions = [".ts", ".tsx", ".mts", ".cts", ".mjs", ".cjs", ".js"] as const;

/** Folders never walked: dependencies, build output and caches. */
const skippedFolders = new Set([
  "node_modules",
  ".git",
  ".cache",
  "dist",
  "out",
  "build",
  "vendor"
]);

export interface SourceTree {
  /** The repository root (absolute). */
  readonly root: string;
  /** Every source file, repo-relative with `/` separators, sorted. */
  readonly files: readonly string[];
  /** The text of a file, read once. */
  text(file: string): string;
}

/** The kind of an edge: how the importer reaches the file. */
export type EdgeKind = "static" | "dynamic" | "require" | "glob" | "worker" | "mock";

export interface Edge {
  readonly from: string;
  readonly to: string;
  readonly kind: EdgeKind;
  /** The specifier or glob pattern as written. */
  readonly specifier: string;
  /**
   * A glob whose options carry a `query` (`?raw`): it reads files as text and imports nothing, so
   * the reachability graphs never follow it.
   */
  readonly raw: boolean;
}

/** `vi.mock(…)` and its siblings: a test names a module it replaces or loads by hand. */
const mockCalls = new Set(["mock", "doMock", "unmock", "doUnmock", "importActual", "importMock"]);

const isSource = (name: string) => sourceExtensions.some((extension) => name.endsWith(extension));

/** Walks `folders` (repo-relative) under `root` and returns their source files. */
export function walkSources(root: string, folders: readonly string[]): SourceTree {
  const files: string[] = [];
  const visit = (relative: string) => {
    let entries;
    try {
      entries = readdirSync(join(root, relative), { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skippedFolders.has(entry.name)) visit(path);
      } else if (entry.isFile() && isSource(entry.name) && !entry.name.endsWith(".d.ts")) {
        files.push(path);
      }
    }
  };
  for (const folder of folders) visit(folder);
  const unique = [...new Set(files)].sort();
  const cache = new Map<string, string>();
  return {
    root,
    files: unique,
    text(file) {
      let value = cache.get(file);
      if (value === undefined) {
        value = readFileSync(join(root, file), "utf8");
        cache.set(file, value);
      }
      return value;
    }
  };
}

/** The folders every legacy check walks: the apps' and packages' sources, scripts and e2e. */
export function repositoryFolders(root: string): string[] {
  const children = (folder: string) => {
    try {
      return readdirSync(join(root, folder), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${folder}/${entry.name}/src`);
    } catch {
      return [];
    }
  };
  return [...children("apps"), ...children("packages"), "scripts", "e2e"];
}

// ---------------------------------------------------------------------------------------------
// Globs

/** A Vite glob (`*`, `**`, `?`, `{a,b}`) as a regular expression over repo-relative paths. */
export function globToRegExp(pattern: string): RegExp {
  let out = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]!;
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        const slash = pattern[index + 2] === "/";
        out += slash ? "(?:.*/)?" : ".*";
        index += slash ? 2 : 1;
      } else out += "[^/]*";
    } else if (char === "?") out += "[^/]";
    else if (char === "{") {
      const end = pattern.indexOf("}", index);
      if (end < 0) throw new Error(`Unclosed brace in glob ${pattern}`);
      const options = pattern.slice(index + 1, end).split(",");
      out += `(?:${options.map((option) => globToRegExp(option).source.slice(1, -1)).join("|")})`;
      index = end;
    } else out += char.replace(/[.+^$()|[\]\\]/gu, "\\$&");
  }
  return new RegExp(`^${out}$`, "u");
}

/** The files of the tree a set of glob patterns (relative to `fromFile`, `!` negates) matches. */
export function expandGlob(
  fromFile: string,
  patterns: readonly string[],
  files: readonly string[]
): string[] {
  const directory = posix.dirname(fromFile);
  const compile = (pattern: string) =>
    globToRegExp(posix.normalize(posix.join(directory, pattern)));
  const include = patterns.filter((pattern) => !pattern.startsWith("!")).map(compile);
  const exclude = patterns
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => compile(pattern.slice(1)));
  return files.filter(
    (file) => include.some((re) => re.test(file)) && !exclude.some((re) => re.test(file))
  );
}

// ---------------------------------------------------------------------------------------------
// Resolution

/**
 * Resolves a specifier written in `fromFile` to a file of the tree, or null (a package outside the
 * tree, a missing file). `files` must be a set of repo-relative paths.
 */
export function resolveSpecifier(
  fromFile: string,
  specifier: string,
  files: ReadonlySet<string>
): string | null {
  const bare = specifier.split("?")[0]!;
  let base: string;
  if (bare.startsWith("./") || bare.startsWith("../")) {
    base = posix.normalize(posix.join(posix.dirname(fromFile), bare));
  } else if (bare.startsWith("@desktop/")) {
    base = `apps/desktop/src/${bare.slice("@desktop/".length)}`;
  } else if (bare === "@app/domain/topic-tree") {
    base = "packages/domain/src/topic-tree/index";
  } else if (/^@app\/[a-z-]+$/u.test(bare)) {
    base = `packages/${bare.slice("@app/".length)}/src/index`;
  } else return null;
  const candidates = [base];
  const extension = posix.extname(base);
  const stem = extension === "" ? base : base.slice(0, -extension.length);
  if ([".js", ".jsx", ".mjs", ".cjs"].includes(extension))
    candidates.push(`${stem}.ts`, `${stem}.tsx`, `${stem}.mts`, `${stem}.cts`);
  for (const added of sourceExtensions) candidates.push(`${base}${added}`);
  for (const added of [".ts", ".tsx", ".js"]) candidates.push(`${base}/index${added}`);
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Edges

const scriptKindOf = (file: string): ts.ScriptKind =>
  file.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : file.endsWith(".ts") || file.endsWith(".mts") || file.endsWith(".cts")
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;

const isImportMeta = (node: ts.Node) =>
  ts.isMetaProperty(node) &&
  node.keywordToken === ts.SyntaxKind.ImportKeyword &&
  node.name.text === "meta";

const stringOf = (node: ts.Node | undefined): string | null =>
  node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;

interface RawEdge {
  readonly kind: EdgeKind;
  readonly specifiers: readonly string[];
  readonly raw?: boolean;
}

/** Whether a glob call's options object has a `query` property (a text read, `?raw`). */
const hasQueryOption = (options: ts.Expression | undefined) =>
  options !== undefined &&
  ts.isObjectLiteralExpression(options) &&
  options.properties.some(
    (property) =>
      property.name !== undefined &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === "query"
  );

/** Whether a glob call's options set `eager: true` (the modules load with the file). */
const hasEagerOption = (options: ts.Expression | undefined) =>
  options !== undefined &&
  ts.isObjectLiteralExpression(options) &&
  options.properties.some(
    (property) =>
      ts.isPropertyAssignment(property) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      property.name.text === "eager" &&
      property.initializer.kind === ts.SyntaxKind.TrueKeyword
  );

/**
 * Whether a lazy glob's result only feeds `Object.keys(…)`: the keys list file paths without
 * loading a module, so the glob is a sweep like a raw read.
 */
const onlyKeysRead = (call: ts.CallExpression) => {
  const parent = call.parent;
  return (
    ts.isCallExpression(parent) &&
    parent.arguments[0] === call &&
    ts.isPropertyAccessExpression(parent.expression) &&
    ts.isIdentifier(parent.expression.expression) &&
    parent.expression.expression.text === "Object" &&
    parent.expression.name.text === "keys" &&
    !hasEagerOption(call.arguments[1])
  );
};

/** The specifiers a file's syntax names, by kind; comments and strings that are not imports are skipped. */
export function rawEdges(file: string, text: string): RawEdge[] {
  const out: RawEdge[] = [];
  // Parents are set: a glob read only through `Object.keys(…)` is told by its parent call.
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKindOf(file));
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined
    ) {
      const specifier = stringOf(node.moduleSpecifier);
      if (specifier !== null) out.push({ kind: "static", specifiers: [specifier] });
    } else if (ts.isImportEqualsDeclaration(node)) {
      const reference = node.moduleReference;
      if (ts.isExternalModuleReference(reference)) {
        const specifier = stringOf(reference.expression);
        if (specifier !== null) out.push({ kind: "require", specifiers: [specifier] });
      }
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const first = node.arguments[0];
      if (callee.kind === ts.SyntaxKind.ImportKeyword) {
        const specifier = stringOf(first);
        if (specifier !== null) out.push({ kind: "dynamic", specifiers: [specifier] });
      } else if (ts.isIdentifier(callee) && callee.text === "require") {
        const specifier = stringOf(first);
        if (specifier !== null) out.push({ kind: "require", specifiers: [specifier] });
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "vi" &&
        mockCalls.has(callee.name.text)
      ) {
        const specifier = stringOf(first);
        if (specifier !== null) out.push({ kind: "mock", specifiers: [specifier] });
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === "glob" &&
        isImportMeta(callee.expression)
      ) {
        const patterns =
          first && ts.isArrayLiteralExpression(first)
            ? first.elements.map((element) => stringOf(element))
            : [stringOf(first)];
        const strings = patterns.filter((pattern): pattern is string => pattern !== null);
        if (strings.length > 0)
          out.push({
            kind: "glob",
            specifiers: strings,
            raw: hasQueryOption(node.arguments[1]) || onlyKeysRead(node)
          });
      }
    } else if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "URL" &&
      node.arguments?.length === 2
    ) {
      const [target, base] = node.arguments;
      const specifier = stringOf(target);
      if (
        specifier !== null &&
        base !== undefined &&
        ts.isPropertyAccessExpression(base) &&
        base.name.text === "url" &&
        isImportMeta(base.expression)
      )
        out.push({ kind: "worker", specifiers: [specifier] });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/**
 * Every resolved edge of the tree. A specifier that names no file of the tree yields no edge;
 * `virtualFiles` (deleted modules) are resolved as if they existed, so an import left dangling by a
 * deletion is still an edge. Globs expand over the real files only: a pattern such as
 * `./panels/*.panel.tsx` names no particular module, so a deleted file is simply not matched.
 */
export function buildEdges(tree: SourceTree, virtualFiles: readonly string[] = []): Edge[] {
  const fileSet = new Set([...tree.files, ...virtualFiles]);
  const edges: Edge[] = [];
  for (const from of tree.files) {
    for (const raw of rawEdges(from, tree.text(from))) {
      if (raw.kind === "glob") {
        for (const to of expandGlob(from, raw.specifiers, tree.files))
          edges.push({
            from,
            to,
            kind: "glob",
            specifier: raw.specifiers.join(", "),
            raw: raw.raw === true
          });
        continue;
      }
      for (const specifier of raw.specifiers) {
        const to = resolveSpecifier(from, specifier, fileSet);
        if (to !== null) edges.push({ from, to, kind: raw.kind, specifier, raw: false });
      }
    }
  }
  return edges;
}

/** The files reachable from `roots` along `edges` (the roots included). */
export function reachableFrom(roots: readonly string[], edges: readonly Edge[]): Set<string> {
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    const list = next.get(edge.from);
    if (list) list.push(edge.to);
    else next.set(edge.from, [edge.to]);
  }
  const seen = new Set<string>();
  const stack = [...roots];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const to of next.get(file) ?? []) if (!seen.has(to)) stack.push(to);
  }
  return seen;
}
