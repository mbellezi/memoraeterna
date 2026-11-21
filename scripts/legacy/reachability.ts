/**
 * The renderer's reachability (F6 D29, T181; review CT9): which renderer modules the app itself
 * reaches from `R/main.tsx`, following static and dynamic imports, `import.meta.glob` patterns and
 * worker `new URL(…, import.meta.url)` edges.
 *
 * A module the app does not reach is classified by the graphs that do reach it:
 * - `screen-only`: the screens tool reaches it (its harness and every `*.screen.tsx`). Screens
 *   mask orphans, so this is a second graph: it passes only for screen support on the allowlist.
 * - `test-only`: only tests or e2e reach it; it passes only for test support on the allowlist.
 * - `dead`: nothing reaches it; it never passes.
 * A module on the scope list is legacy awaiting its removal card and is reported, not failed.
 */
import { globToRegExp, reachableFrom, type Edge, type SourceTree } from "./source-graph.ts";
import { isTestFile, layout, type LegacyScope } from "./scope-check.ts";

export const rendererRoot = `${layout.renderer}main.tsx`;
export const screenHarness = "scripts/screens/harness.tsx";

export type Reach = "product" | "screen-only" | "test-only" | "dead";

export interface ReachabilityReport {
  /** Every non-test renderer module the app does not reach, by class. */
  readonly unreached: ReadonlyMap<string, Exclude<Reach, "product">>;
  /** Unreached modules that the allowlist or the scope list does not cover. */
  readonly failures: readonly { readonly path: string; readonly reach: Reach }[];
  /** Listed legacy modules (pre-removal: still present). */
  readonly legacy: readonly string[];
  /** Modules the app reaches today only through a listed legacy module. */
  readonly onlyThroughLegacy: readonly string[];
  /** Allowlist entries that match no unreached module of their graph. */
  readonly unusedAllowlist: readonly string[];
}

const isRendererModule = (file: string) =>
  file.startsWith(layout.renderer) && /\.tsx?$/u.test(file) && !isTestFile(file);

/** The test roots: every test file and every e2e spec or support module. */
const isTestRoot = (file: string) => isTestFile(file) || file.startsWith("e2e/");

export function analyzeReachability(
  tree: SourceTree,
  edges: readonly Edge[],
  scope: Pick<LegacyScope, "modules" | "reachabilityAllowlist">
): ReachabilityReport {
  const product = reachableFrom([rendererRoot], edges);
  const screenRoots = tree.files.filter(
    (file) => file === screenHarness || (isRendererModule(file) && file.endsWith(".screen.tsx"))
  );
  const screens = reachableFrom(screenRoots, edges);
  const tests = reachableFrom(tree.files.filter(isTestRoot), edges);
  const legacy = new Set(scope.modules.map((entry) => entry.path));
  const allow = scope.reachabilityAllowlist.map((entry) => ({
    ...entry,
    re: globToRegExp(entry.pattern),
    used: false
  }));

  const unreached = new Map<string, Exclude<Reach, "product">>();
  const failures: { path: string; reach: Reach }[] = [];
  const legacyPresent: string[] = [];
  for (const file of tree.files.filter(isRendererModule)) {
    if (product.has(file)) continue;
    const reach = screens.has(file) ? "screen-only" : tests.has(file) ? "test-only" : "dead";
    unreached.set(file, reach);
    if (legacy.has(file)) {
      legacyPresent.push(file);
      continue;
    }
    const wanted = reach === "screen-only" ? "screens" : reach === "test-only" ? "tests" : null;
    const match = allow.find((entry) => entry.reachedBy === wanted && entry.re.test(file));
    if (match) match.used = true;
    else failures.push({ path: file, reach });
  }
  for (const file of tree.files)
    if (legacy.has(file) && product.has(file) && !legacyPresent.includes(file))
      legacyPresent.push(file);

  const withoutLegacy = edges.filter((edge) => !legacy.has(edge.from) && !legacy.has(edge.to));
  const productWithoutLegacy = reachableFrom([rendererRoot], withoutLegacy);
  const onlyThroughLegacy = [...product]
    .filter(
      (file) => isRendererModule(file) && !legacy.has(file) && !productWithoutLegacy.has(file)
    )
    .sort();

  return {
    unreached,
    failures,
    legacy: legacyPresent.sort(),
    onlyThroughLegacy,
    unusedAllowlist: allow.filter((entry) => !entry.used).map((entry) => entry.pattern)
  };
}

export function formatReachability(report: ReachabilityReport): string {
  const list = (title: string, items: readonly string[]) =>
    `${title} (${items.length})${items.length === 0 ? "" : `\n${items.map((item) => `  - ${item}`).join("\n")}`}`;
  const byClass = (reach: Reach) =>
    [...report.unreached].filter(([, value]) => value === reach).map(([path]) => path);
  return [
    list(
      "Not reached, not covered",
      report.failures.map((failure) => `${failure.path} (${failure.reach})`)
    ),
    list("Listed legacy modules still present", report.legacy),
    list("Reached only through listed legacy modules", report.onlyThroughLegacy),
    list("Screen-only", byClass("screen-only")),
    list("Test-only", byClass("test-only")),
    list("Dead", byClass("dead")),
    list("Allowlist entries that match nothing", report.unusedAllowlist)
  ].join("\n");
}
