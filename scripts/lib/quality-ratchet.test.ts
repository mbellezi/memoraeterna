import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const script = join(repository, "scripts", "quality-ratchet.mjs");

let workspace: string;
beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "ratchet-"));
  execFileSync("git", ["init", "-q"], { cwd: workspace });
  mkdirSync(join(workspace, "scripts"), { recursive: true });
  copyFileSync(script, join(workspace, "scripts", "quality-ratchet.mjs"));
});
afterEach(() => rmSync(workspace, { recursive: true, force: true }));

const fixtures = new Set<string>();
function put(path: string, text: string): void {
  fixtures.add(path);
  const full = join(workspace, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

function record(values: Record<string, number>): void {
  put(
    "quality-ratchet.json",
    JSON.stringify({
      rawPaletteClasses: 0,
      rawColourClassesAll: 0,
      arbitraryFontSizes: 0,
      windowDialogs: 0,
      rendererSetIntervals: 0,
      rendererPollLoops: 0,
      productLinesOver200: 0,
      untypedTunables: 0,
      ...values
    })
  );
}

function ratchet(): { status: number | null; out: string } {
  const result = spawnSync("node", [join(workspace, "scripts", "quality-ratchet.mjs")], {
    cwd: workspace,
    encoding: "utf8"
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

const renderer = (file: string) => `apps/desktop/src/renderer/${file}`;
const main = (file: string) => `apps/desktop/src/main/${file}`;

/** The hits a metric counts in one file, read from a run against an all-zero record. */
function hits(metric: string, path: string, text: string): number {
  for (const previous of fixtures) rmSync(join(workspace, previous), { force: true });
  fixtures.clear();
  record({});
  put(path, text);
  const { out } = ratchet();
  const failed = new RegExp(`FAIL      ${metric}: (\\d+) > recorded 0`).exec(out);
  if (failed) return Number(failed[1]);
  expect(out).toContain(`ok        ${metric}: 0`);
  return 0;
}

function files(...paths: string[]): { status: number | null; out: string } {
  const result = spawnSync(
    "node",
    [join(workspace, "scripts", "quality-ratchet.mjs"), "--files", ...paths],
    { cwd: workspace, encoding: "utf8" }
  );
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}

describe("rendererPollLoops counts the loops that wait and ask again", () => {
  it("fails on the boot loop that awaits a delay between reads", () => {
    record({});
    put(
      renderer("App.tsx"),
      `async function wait() {
  while (true) {
    const status = await window.app.database.getStatus();
    if (status.state === "ready") return status;
    await delay(300);
  }
}
`
    );
    const { status, out } = ratchet();
    expect(status).toBe(1);
    expect(out).toContain("FAIL      rendererPollLoops: 1 > recorded 0");
    expect(out).toContain(renderer("App.tsx"));
  });

  it("counts awaited sleep, wait and pause helpers and a Promise armed with a real delay", () => {
    record({});
    put(
      renderer("lib/poll.ts"),
      `export async function a() { await sleep(100); await wait(5); await pause(1); }
export async function b() {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}
export async function c() { await new Promise((done) => window.setTimeout(done, 250)); }
`
    );
    expect(ratchet().out).toContain("FAIL      rendererPollLoops: 5 > recorded 0");
  });

  it("does not count a macrotask yield, a one-shot timer, or an await of a named wait", () => {
    record({});
    put(
      renderer("lib/ok.ts"),
      `export async function settle() { await new Promise<void>((done) => setTimeout(done, 0)); }
export function debounce(run: () => void) { return setTimeout(run, 250); }
export async function boot() { return await waitForDatabaseReady(window.app); }
export async function load() { await waitUntilShown(); }
`
    );
    const { status, out } = ratchet();
    expect(out).toContain("ok        rendererPollLoops: 0");
    expect(status).toBe(0);
  });

  it("looks at renderer sources only and leaves tests out", () => {
    record({});
    put("apps/desktop/src/main/services/poller.ts", "await delay(1000);\n");
    put(renderer("App.test.tsx"), "await delay(300);\n");
    put(renderer("lib/__fixtures__/slow.ts"), "await delay(300);\n");
    put(renderer("styles.css"), "/* await delay(300); */\n");
    const { status, out } = ratchet();
    expect(out).toContain("ok        rendererPollLoops: 0");
    expect(status).toBe(0);
  });

  it("measures both pollers: a setInterval is counted by the other metric", () => {
    record({});
    put(renderer("components/Card.tsx"), "useEffect(() => { setInterval(refresh, 3000); }, []);\n");
    const { status, out } = ratchet();
    expect(status).toBe(1);
    expect(out).toContain("FAIL      rendererSetIntervals: 1 > recorded 0");
    expect(out).toContain("ok        rendererPollLoops: 0");
  });

  it("records the new metric on --update when the file has no value for it", () => {
    put(
      "quality-ratchet.json",
      JSON.stringify({
        rawPaletteClasses: 0,
        arbitraryFontSizes: 0,
        windowDialogs: 0,
        rendererSetIntervals: 0,
        productLinesOver200: 0
      })
    );
    const missing = ratchet();
    expect(missing.out).toContain("MISSING   rendererPollLoops");
    expect(missing.status).toBe(0);
    const updated = spawnSync(
      "node",
      [join(workspace, "scripts", "quality-ratchet.mjs"), "--update"],
      {
        cwd: workspace,
        encoding: "utf8"
      }
    );
    expect(updated.stdout).toContain("recorded  rendererPollLoops: 0");
  });
});

describe("rawPaletteClasses keeps the plan's pattern", () => {
  it("counts text/bg/border/ring/fill/stroke with slate, cyan and gray", () => {
    expect(
      hits(
        "rawPaletteClasses",
        renderer("A.tsx"),
        `<p className="text-slate-500 bg-cyan-100 border-gray-200 ring-slate-300 fill-gray-400 stroke-cyan-500" />`
      )
    ).toBe(6);
  });

  it("does not see the families, prefixes and white/black that only the widened metric sees", () => {
    expect(
      hits(
        "rawPaletteClasses",
        renderer("A.tsx"),
        `<p className="text-red-500 bg-white border-t-slate-200 divide-slate-200 bg-slate-500/20" />`
      )
    ).toBe(1);
  });
});

describe("rawColourClassesAll counts every raw Tailwind colour class", () => {
  const all = (text: string, path = renderer("A.tsx")) => hits("rawColourClassesAll", path, text);

  it("counts every family", () => {
    expect(all(`"text-red-500 bg-emerald-50 bg-amber-950 text-stone-100 fill-zinc-900"`)).toBe(5);
    expect(
      all(`"bg-orange-50 text-lime-400 border-sky-300 ring-rose-200 stroke-fuchsia-600"`)
    ).toBe(5);
  });

  it("counts white and black, alone and with an opacity", () => {
    expect(all(`"bg-white text-black border-white/10 bg-black/50 shadow-white/5"`)).toBe(5);
  });

  it("counts the border sides, ring-offset, divide, outline, placeholder and gradient stops", () => {
    expect(
      all(
        `"border-t-slate-200 border-b-red-500 border-x-white border-s-blue-500 border-e-blue-500 ` +
          `ring-offset-white divide-gray-200 outline-red-500 placeholder-slate-400 ` +
          `from-blue-500 via-purple-500 to-pink-500 decoration-red-500 caret-green-500 accent-teal-500 shadow-black/20"`
      )
    ).toBe(16);
  });

  it("counts a class behind any variant prefix, dark: included", () => {
    expect(
      all(
        `"hover:bg-slate-100 dark:text-slate-400 md:dark:border-red-500 focus-visible:ring-blue-500 ` +
          `group-hover:text-white data-[state=open]:bg-black/20 !bg-white sm:hover:to-slate-900"`
      )
    ).toBe(8);
  });

  it("counts a class next to a quote, a backtick or a brace", () => {
    expect(all("const a = `bg-white`; const b = {c: 'text-red-500'};")).toBe(2);
  });

  it("does not count a token utility", () => {
    expect(
      all(
        `"bg-background text-foreground text-muted-foreground border-border border-t-border ` +
          `bg-surface bg-surface-hover bg-accent text-accent-foreground ring-accent divide-border ` +
          `text-danger bg-success-soft border-warning shadow-sm placeholder-muted-foreground"`
      )
    ).toBe(0);
  });

  it("does not count a lookalike: a longer word, a missing shade, an unknown family", () => {
    expect(
      all(
        `"bg-whitespace text-blackish bg-white-ish text-red bg-slate text-red-5 text-red-5000 ` +
          `bg-purple-ish text-brand-500 bg-redundant-500 my-bg-white x-text-black from-bluebird-500"`
      )
    ).toBe(0);
  });

  it("looks at renderer TSX only and leaves tests out", () => {
    const text = `"bg-white text-red-500"`;
    expect(all(text, main("view.tsx"))).toBe(0);
    expect(all(text, renderer("lib/classes.ts"))).toBe(0);
    expect(all(text, renderer("A.test.tsx"))).toBe(0);
    expect(all(text, renderer("lib/__fixtures__/A.tsx"))).toBe(0);
    expect(all(text, renderer("A.tsx"))).toBe(2);
  });

  it("skips a file the allowlist names and refuses a malformed or stale allowlist", () => {
    record({});
    put(renderer("Scrim.tsx"), `<div className="bg-black/50" />`);
    put(renderer("Other.tsx"), `<div className="bg-white" />`);
    put(
      "scripts/quality-ratchet-allowlist.json",
      JSON.stringify({
        rawColourClassesAll: [{ path: renderer("Scrim.tsx"), reason: "a scrim has no token" }]
      })
    );
    expect(ratchet().out).toContain("FAIL      rawColourClassesAll: 1 > recorded 0");

    put(
      "scripts/quality-ratchet-allowlist.json",
      JSON.stringify({ rawColourClassesAll: [{ path: renderer("Scrim.tsx"), reason: " " }] })
    );
    expect(ratchet().status).toBe(2);

    put(
      "scripts/quality-ratchet-allowlist.json",
      JSON.stringify({ rawColourClassesAll: [{ path: renderer("Gone.tsx"), reason: "gone" }] })
    );
    const stale = ratchet();
    expect(stale.status).toBe(2);
    expect(stale.out).toContain("stale entry");

    put("scripts/quality-ratchet-allowlist.json", JSON.stringify({ nonsense: [] }));
    expect(ratchet().status).toBe(2);
  });

  it("is reported, not failed, when the record has no value for it yet", () => {
    put("quality-ratchet.json", JSON.stringify({ rawPaletteClasses: 0 }));
    put(renderer("A.tsx"), `<div className="bg-white" />`);
    const { status, out } = ratchet();
    expect(out).toContain("MISSING   rawColourClassesAll: current 1");
    expect(status).toBe(0);
  });
});

describe("arbitraryFontSizes covers px and rem", () => {
  const sizes = (text: string, path = renderer("A.tsx")) => hits("arbitraryFontSizes", path, text);

  it("counts px and rem sizes, with a variant prefix and a fraction", () => {
    expect(sizes(`"text-[11px] md:text-[0.75rem] dark:text-[10.5px] text-[1rem]"`)).toBe(4);
  });

  it("does not count a utility size, a CSS-variable size, a colour or another unit", () => {
    expect(sizes(`"text-xs text-sm text-[length:var(--x)] text-[#fff] text-[1em] text-[12]"`)).toBe(
      0
    );
  });

  it("keeps looking at renderer ts, css and html, and leaves tests out", () => {
    expect(sizes(".a { @apply text-[11px]; }", renderer("styles.css"))).toBe(1);
    expect(sizes("const a = 'text-[11px]';", renderer("lib/a.ts"))).toBe(1);
    expect(sizes("const a = 'text-[11px]';", renderer("lib/a.test.ts"))).toBe(0);
    expect(sizes("const a = 'text-[11px]';", main("a.ts"))).toBe(0);
  });
});

describe("untypedTunables counts module-level numeric tunables outside config modules", () => {
  const tunables = (text: string, path = main("services/a.ts")) =>
    hits("untypedTunables", path, text);

  it("counts every suffix in camelCase and UPPER_SNAKE", () => {
    expect(
      tunables(`const pollIntervalMs = 500;
const requestTimeout = 30;
const rowLimit = 100;
const batchMax = 64;
const cacheTtl = 60;
const refreshInterval = 5;
const maxBytes = 1024;
const pageSize = 50;
const POLL_INTERVAL_MS = 500;
const IMPORT_MAX_BYTES = 1_000;
const TIMEOUT = 5;
const MAX = 5;
`)
    ).toBe(12);
  });

  it("counts exports, arithmetic, annotations, as const and a value on the next line", () => {
    expect(
      tunables(`export const quietPeriodMs = 5 * 60 * 1000;
export const uploadMaxBytes: number = 2 ** 20;
const idleMs = 10_000 as const;
const hourMs = 60 * 60_000; // an hour
const doubleHourMs = 2 * hourMs;
const spanMs =
  30_000;
`)
    ).toBe(6);
  });

  it("does not count another name, a non-numeric value or a nested constant", () => {
    expect(
      tunables(`const retryCount = 3;
const MAX_RETRIES = 3;
const maxRows = 10;
const sizeHint = 10;
const defaultTimeoutMs = readEnv("X");
const limitMs = Math.min(1, 2);
const windowMs = options.windowMs;
const labelMax = "10";
const flagMs = a ? 1 : 2;
const noneMs = undefined;
function run() {
  const innerLimit = 5;
  return innerLimit;
}
class Box {
  static readonly boxLimit = 5;
}
`)
    ).toBe(0);
  });

  it("counts main and packages/*/src, and leaves preload, the renderer and scripts out", () => {
    const line = "const retryLimit = 3;\n";
    expect(tunables(line, main("services/a.ts"))).toBe(1);
    expect(tunables(line, "packages/domain/src/a.ts")).toBe(1);
    expect(tunables(line, "packages/db/src/repositories/a.ts")).toBe(1);
    expect(tunables(line, "apps/desktop/src/preload/a.ts")).toBe(0);
    expect(tunables(line, renderer("a.ts"))).toBe(0);
    expect(tunables(line, "scripts/a.ts")).toBe(0);
  });

  it("leaves config modules and tests out", () => {
    const line = "const retryLimit = 3;\n";
    expect(tunables(line, main("config/import.ts"))).toBe(0);
    expect(tunables(line, main("services/import-config.ts"))).toBe(0);
    expect(tunables(line, "packages/domain/src/config/limits.ts")).toBe(0);
    expect(tunables(line, main("services/a.test.ts"))).toBe(0);
    expect(tunables(line, "packages/db/src/__tests__/a.ts")).toBe(0);
  });

  it("takes an allowlist entry for a file with a protocol constant", () => {
    record({});
    put(main("services/wire.ts"), "const frameMaxBytes = 4096;\n");
    put(
      "scripts/quality-ratchet-allowlist.json",
      JSON.stringify({
        untypedTunables: [{ path: main("services/wire.ts"), reason: "a protocol constant" }]
      })
    );
    const { status, out } = ratchet();
    expect(out).toContain("ok        untypedTunables: 0");
    expect(status).toBe(0);
  });
});

describe("--files checks only the named files", () => {
  it("lists every hit with its line and exits 1, whatever the record says", () => {
    record({ rawColourClassesAll: 100 });
    put(renderer("A.tsx"), `const a = 1;\n<div className="bg-white text-red-500" />\n`);
    put(renderer("B.tsx"), `<div className="bg-black" />\n`);
    const { status, out } = files(renderer("A.tsx"));
    expect(status).toBe(1);
    expect(out).toContain("HITS      rawColourClassesAll: 2");
    expect(out).toContain(`${renderer("A.tsx")}:2`);
    expect(out).not.toContain(renderer("B.tsx"));
  });

  it("exits 0 for clean files even when the rest of the tree has hits", () => {
    record({});
    put(renderer("Dirty.tsx"), `<div className="bg-white" />\n`);
    put(renderer("Clean.tsx"), `<div className="bg-background" />\n`);
    const { status, out } = files(renderer("Clean.tsx"));
    expect(status).toBe(0);
    expect(out).toContain("ok        rawColourClassesAll: 0");
  });

  it("reports the line of a hit of the other metrics", () => {
    put(main("services/a.ts"), `import x from "y";\n\nconst retryLimit = 3;\n`);
    const { status, out } = files(main("services/a.ts"));
    expect(status).toBe(1);
    expect(out).toContain(`${main("services/a.ts")}:3`);
  });

  it("takes several files and skips the allowlisted ones", () => {
    put(renderer("A.tsx"), `<div className="bg-white" />\n`);
    put(renderer("B.tsx"), `<div className="bg-white" />\n`);
    put(
      "scripts/quality-ratchet-allowlist.json",
      JSON.stringify({ rawColourClassesAll: [{ path: renderer("B.tsx"), reason: "a scrim" }] })
    );
    const both = files(renderer("A.tsx"), renderer("B.tsx"));
    expect(both.out).toContain("HITS      rawColourClassesAll: 1");
    expect(both.out).toContain(`${renderer("A.tsx")}:1`);
    expect(files(renderer("B.tsx")).status).toBe(0);
  });

  it("refuses a missing file, no path, a path outside the repository and --update", () => {
    record({});
    expect(files(renderer("Nope.tsx")).status).toBe(2);
    expect(files().status).toBe(2);
    expect(files("../outside.tsx").status).toBe(2);
    const both = spawnSync(
      "node",
      [join(workspace, "scripts", "quality-ratchet.mjs"), "--update", "--files", "x.ts"],
      { cwd: workspace, encoding: "utf8" }
    );
    expect(both.status).toBe(2);
  });
});

describe("the repository itself", () => {
  it("has no setInterval and no poll loop in the renderer", () => {
    const result = spawnSync("node", [script], { cwd: repository, encoding: "utf8" });
    const out = `${result.stdout}${result.stderr}`;
    expect(out).toContain("ok        rendererSetIntervals: 0");
    expect(out).toContain("ok        rendererPollLoops: 0");
  });
});
