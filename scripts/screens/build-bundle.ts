/**
 * Builds the fixture bundle of the screens tool: one page that holds the harness, the renderer's
 * styles (the renderer's own Tailwind and font setup, fonts inlined, nothing fetched at run time)
 * and the screen modules of the requested surfaces. Vite builds it into one HTML file that
 * `capture.cjs` loads over `file://`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { build, type Plugin } from "vite";

import type { LanguageCode } from "../../packages/i18n/src/index";
import type { SurfaceEntry } from "../../apps/desktop/src/renderer/workspace/surfaces";
import { harnessScrollbarCss } from "./page-overflow";

const here = dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = resolve(here, "../..");
export const rendererRoot = join(repositoryRoot, "apps/desktop/src/renderer");

const entryId = "\0screens-entry";

/** The renderer's force-layout module: the one place that starts a Worker from a module URL. */
const layoutModuleSuffix = "apps/desktop/src/renderer/components/graph/layout.ts";
const workerStart =
  /new Worker\(\s*new URL\(\s*"\.\/layout-worker\.ts",\s*import\.meta\.url\s*\),\s*\{\s*type:\s*"module"\s*\}\s*\)/u;

/**
 * A page loaded over `file://` cannot start a Worker from a module file next to it, so the layout
 * worker is bundled inline (a Blob worker) for the screens: the branch graph then draws, as in the app.
 * Returns the source unchanged when it does not start the worker the known way.
 */
export function inlineLayoutWorker(code: string): string {
  if (!workerStart.test(code)) return code;
  return (
    `import InlineLayoutWorker from "./layout-worker.ts?worker&inline";\n` +
    code.replace(workerStart, "new InlineLayoutWorker()")
  );
}

/** The generated entry: the harness, the styles and every screen module, registered by surface id. */
export function entrySource(surfaces: readonly SurfaceEntry[], root = rendererRoot): string {
  const lines = [
    `import { registerScreens } from ${JSON.stringify(join(here, "harness.tsx"))};`,
    `import ${JSON.stringify(join(root, "styles.css"))};`
  ];
  surfaces.forEach((surface, index) => {
    lines.push(`import * as screen${index} from ${JSON.stringify(join(root, surface.screen))};`);
  });
  const modules = surfaces
    .map((surface, index) => `${JSON.stringify(surface.id)}: screen${index}`)
    .join(", ");
  const ribbons = surfaces.filter((surface) => surface.ribbon).map((surface) => surface.id);
  const kinds = Object.fromEntries(surfaces.map((surface) => [surface.id, surface.kind]));
  lines.push(
    `registerScreens({ ${modules} }, ${JSON.stringify(ribbons)}, ${JSON.stringify(kinds)});`
  );
  return `${lines.join("\n")}\n`;
}

/** The page that carries the bundle (a script body never contains a closing script tag). */
export function pageHtml(code: string, css: string, locale: LanguageCode = "en"): string {
  const safe = (text: string, closing: string) =>
    text.replaceAll(closing, closing.replace("</", "<\\/"));
  // The language is set before the bundle runs: a screen module reads it when it builds its translator.
  return (
    `<!doctype html><html lang="${locale}" class="light"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<style>${safe(css, "</style")}</style>` +
    // After the app's CSS, so it wins: every capture has the same scrollbar mode (none).
    `<style data-harness-scrollbars>${harnessScrollbarCss}</style></head><body>` +
    `<script>window.__screenLocale=${JSON.stringify(locale)}</script>` +
    `<script>${safe(code, "</script")}</script></body></html>`
  );
}

/** What `oneEagerChunk` reads of Rollup's output items. */
interface OutputItem {
  type: "chunk" | "asset";
  fileName: string;
  code?: string;
  imports?: readonly string[];
  dynamicImports?: readonly string[];
}

/**
 * The bundle's one script, refusing any other shape (SCLOCK, `clock.cjs`): every module of the page
 * must be evaluated when the page loads, while the pinned clock still holds at the pin. One IIFE chunk
 * that imports nothing, statically or dynamically (Rollup inlines a dynamic `import()` as a promise of
 * a namespace whose module body ran with the rest), and that holds no `import(` expression left for the
 * page to resolve later (`lazyImports`: found in the output's syntax tree by `eagerChunkGuard`).
 */
export function oneEagerChunk(
  items: readonly OutputItem[],
  lazyImports: readonly string[]
): { code: string } {
  const chunks = items.filter((item) => item.type === "chunk");
  if (chunks.length !== 1)
    throw new Error(
      `The screens bundle must be one chunk, evaluated at load; it has ${chunks.length}: ${chunks.map((chunk) => chunk.fileName).join(", ")}`
    );
  const chunk = chunks[0]!;
  const imports = [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])];
  if (imports.length > 0)
    throw new Error(`The screens bundle imports what it does not hold: ${imports.join(", ")}`);
  if (!chunk.code) throw new Error("The screens bundle has no script");
  if (lazyImports.length > 0)
    throw new Error(`The screens bundle loads a module later: ${lazyImports.join("; ")}`);
  const unpinned = unpinnedReads(chunk.code);
  if (unpinned.length > 0)
    throw new Error(
      `The screens bundle reads what the capture does not pin (clock.cjs): ${unpinned.join(", ")}`
    );
  return { code: chunk.code };
}

/**
 * What the bundle's code reads that the pin does not move: the machine's language (`navigator.language`
 * stays the machine's under the locale override), and the clocks `installPinnedClock` leaves real.
 */
export function unpinnedReads(code: string): string[] {
  return [
    ...new Set(code.match(/navigator\.languages?\b|Temporal\.Now\b|performance\.timeOrigin\b/gu))
  ];
}

interface SyntaxNode {
  type: string;
  start?: number;
  [key: string]: unknown;
}

/** Every `import(…)` expression in a syntax tree, as `offset: source text`. */
export function importExpressions(tree: SyntaxNode, code: string): string[] {
  const found: string[] = [];
  const stack: unknown[] = [tree];
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) {
      stack.push(...(node as unknown[]));
      continue;
    }
    if (!node || typeof node !== "object" || typeof (node as SyntaxNode).type !== "string")
      continue;
    const syntax = node as SyntaxNode;
    if (syntax.type === "ImportExpression")
      found.push(
        `${syntax.start ?? 0}: ${code.slice(syntax.start ?? 0, (syntax.start ?? 0) + 80)}`
      );
    for (const [key, value] of Object.entries(syntax))
      if (key !== "type" && value && typeof value === "object") stack.push(value);
  }
  return found;
}

/** A Rollup plugin that parses the finished chunks and keeps every `import(…)` left in them. */
function eagerChunkGuard(lazyImports: string[]): Plugin {
  return {
    name: "screens-one-eager-chunk",
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle))
        if (item.type === "chunk")
          lazyImports.push(
            ...importExpressions(this.parse(item.code) as unknown as SyntaxNode, item.code)
          );
    }
  };
}

export interface BundleResult {
  /** The HTML file, ready for `loadFile`. */
  file: string;
  bytes: number;
}

export async function buildBundle(
  surfaces: readonly SurfaceEntry[],
  outDirectory: string,
  root = rendererRoot,
  locale: LanguageCode = "en"
): Promise<BundleResult> {
  const entry = entrySource(surfaces, root);
  const lazyImports: string[] = [];
  const result = await build({
    configFile: false,
    logLevel: "warn",
    root: repositoryRoot,
    esbuild: { jsx: "automatic" },
    define: { "process.env.NODE_ENV": '"production"' },
    resolve: {
      alias: {
        "@app/i18n": join(repositoryRoot, "packages/i18n/src/index.ts"),
        "@app/domain": join(repositoryRoot, "packages/domain/src/index.ts"),
        "@app/integration-contracts": join(
          repositoryRoot,
          "packages/integration-contracts/src/index.ts"
        ),
        "@desktop": join(repositoryRoot, "apps/desktop/src")
      }
    },
    build: {
      write: false,
      minify: false,
      cssCodeSplit: false,
      // Fonts and images become data URIs: the page needs nothing from the network.
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      lib: { entry: "screens-entry", name: "MemoraScreens", formats: ["iife"] },
      rollupOptions: {
        onwarn(warning, warn) {
          // Icon packages carry a "use client" directive that a plain bundle ignores.
          if (warning.code !== "MODULE_LEVEL_DIRECTIVE") warn(warning);
        }
      }
    },
    plugins: [
      tailwindcss(),
      eagerChunkGuard(lazyImports),
      {
        name: "screens-inline-layout-worker",
        enforce: "pre",
        transform(code, id) {
          const path = id.split("?")[0]!.replaceAll("\\", "/");
          return path.endsWith(layoutModuleSuffix) ? inlineLayoutWorker(code) : undefined;
        }
      },
      {
        name: "screens-entry",
        resolveId(id) {
          if (id === "screens-entry" || id.endsWith("/screens-entry")) return entryId;
          return undefined;
        },
        load(id) {
          return id === entryId ? entry : undefined;
        }
      }
    ]
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!output || !("output" in output)) throw new Error("The screens bundle produced no output");
  const code = oneEagerChunk(output.output, lazyImports).code;
  const css = output.output
    .filter((item) => item.type === "asset" && item.fileName.endsWith(".css"))
    .map((item) => String((item as { source: string | Uint8Array }).source))
    .join("\n");
  mkdirSync(outDirectory, { recursive: true });
  const file = join(outDirectory, "screens.html");
  const html = pageHtml(code, css, locale);
  writeFileSync(file, html);
  return { file, bytes: Buffer.byteLength(html) };
}
