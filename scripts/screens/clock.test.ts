import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { parseAst } from "vite";
import { describe, expect, it } from "vitest";

import { importExpressions, oneEagerChunk, unpinnedReads } from "./build-bundle";
import type { ClockReading } from "./harness";

interface PinnedWindow {
  webContents: FakeContents;
  destroy(): void;
}
interface ClockModule {
  pinnedInstant: string;
  pinnedEpochMs: number;
  pinnedTimeZone: string;
  pinnedWallClock: string;
  protocolVersion: string;
  anchorSlackMs: number;
  pinScript(pinnedMs?: number, zone?: string): string;
  icuLocale(locale: unknown): string;
  pinWebContents(webContents: FakeContents, locale: string): Promise<void>;
  openPinnedWindow(
    BrowserWindow: new (options: unknown) => PinnedWindow,
    options: { width: number; height: number; locale: string }
  ): Promise<PinnedWindow>;
  captureWindowOptions(width: number, height: number): Record<string, unknown>;
  clockProblems(clock: ClockReading | undefined, locale: string): string[];
}

const clock = createRequire(import.meta.url)("./clock.cjs") as ClockModule;
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");

/** A fresh realm (its own `Date` and `Intl`) with the page script installed, as the protocol would. */
function pinnedRealm(realNow?: { value: number }): vm.Context {
  const context = vm.createContext({});
  if (realNow) {
    // The realm's real clock, driven by the test: the pin must be only an offset on it.
    context.__real = realNow;
    vm.runInContext("Date.now = () => __real.value;", context);
  }
  vm.runInContext(clock.pinScript(), context);
  return context;
}
const run = <T>(context: vm.Context, code: string): T => vm.runInContext(code, context) as T;

describe("the pinned instant (SCLOCK)", () => {
  it("is one instant, read the same in every zone, and is noon in the pinned zone", () => {
    expect(clock.pinnedEpochMs).toBe(Date.UTC(2026, 10, 23, 15, 0, 0, 0));
    expect(new Date(clock.pinnedInstant).getTime()).toBe(clock.pinnedEpochMs);
    const wall = new Intl.DateTimeFormat("en-CA", {
      timeZone: clock.pinnedTimeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    })
      .format(clock.pinnedEpochMs)
      .replace(",", "");
    expect(wall).toBe(clock.pinnedWallClock);
  });
});

describe("the page's clock: held at the pin while the page loads, then a constant offset on the real one", () => {
  it("holds at the pinned instant until the first anchor, then moves by exactly the real time that passed", () => {
    const real = { value: 1_000 };
    const page = pinnedRealm(real);
    const P = clock.pinnedEpochMs;
    expect(run(page, "Date.now()")).toBe(P);
    expect(run(page, "new Date().getTime()")).toBe(P);
    // The bundle evaluates: real time passes, the clock holds.
    real.value += 750;
    expect(run(page, "Date.now()")).toBe(P);
    expect(run(page, "Date()")).toBe(run(page, `new Date(${P}).toString()`));
    // The first mount anchors: the clock runs from the pin.
    expect(run(page, "__screensClock.anchor()")).toBe(P);
    real.value += 750;
    expect(run(page, "Date.now()")).toBe(P + 750);
    expect(run(page, "new Date().getTime()")).toBe(P + 750);
    expect(run(page, "Date()")).toBe(run(page, `new Date(${P + 750}).toString()`));
    // Every later mount re-anchors: back at the pin whatever ran before, then running again.
    real.value += 90_000;
    expect(run(page, "__screensClock.anchor()")).toBe(P);
    expect(run(page, "Date.now()")).toBe(P);
    real.value += 40;
    expect(run(page, "Date.now()")).toBe(P + 40);
  });

  it("puts no fixture stamped at load in the future of a mount (R1: 'há 12 dias', not 11)", () => {
    const real = { value: 0 };
    const page = pinnedRealm(real);
    // As `integrations.screen.tsx` does at module level: paired 12 and 3 days before "now".
    run(
      page,
      "var paired = [12, 3].map((days) => new Date(Date.now() - days * 86400000)); var stamped = Date.now();"
    );
    real.value += 161; // the evaluation time of the 112-surface bundle the review measured
    run(page, "__screensClock.anchor()");
    real.value += 5;
    expect(run<number>(page, "Date.now() - stamped")).toBeGreaterThanOrEqual(0);
    // `GatewayRow.tsx`'s own arithmetic: whole days since pairing, floored.
    expect(
      run<number[]>(
        page,
        "paired.map((at) => Math.max(0, Math.floor((new Date().getTime() - at.getTime()) / 86400000)))"
      )
    ).toEqual([12, 3]);
  });

  it("advances at real speed on the real clock once anchored (it is never frozen in a mount)", () => {
    const page = pinnedRealm();
    const P = clock.pinnedEpochMs;
    const first = run<number>(page, "__screensClock.anchor()") - P;
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(clock.anchorSlackMs);
    const start = Date.now();
    while (Date.now() - start < 40) {
      // Real time passes.
    }
    const later = run<number>(page, "Date.now()") - P;
    expect(later - first).toBeGreaterThanOrEqual(40);
    expect(later - first).toBeLessThan(40 + 50);
  });

  it("keeps every other use of Date real", () => {
    const real = { value: 5 };
    const page = pinnedRealm(real);
    expect(run(page, "new Date(0).getTime()")).toBe(0);
    expect(run(page, "new Date(undefined).getTime()")).toBeNaN();
    expect(run(page, "new Date(2020, 0, 2, 3, 4).getMonth()")).toBe(0);
    expect(run(page, 'Date.parse("2026-01-01T00:00:00Z")')).toBe(Date.UTC(2026, 0, 1));
    expect(run(page, "Date.UTC(2026, 0, 1)")).toBe(Date.UTC(2026, 0, 1));
    expect(run(page, "Date.length")).toBe(7);
    expect(run(page, "Date.name")).toBe("Date");
    expect(run(page, "new Date() instanceof Date")).toBe(true);
    expect(run(page, "new Date().constructor === Date")).toBe(true);
    expect(run(page, "Object.prototype.toString.call(new Date())")).toBe("[object Date]");
    expect(
      run(page, "class Later extends Date {}; [new Later().getTime(), new Later() instanceof Date]")
    ).toEqual([clock.pinnedEpochMs, true]);
    expect(run(page, "typeof Date()")).toBe("string");
    // The page's own globals are unchanged in kind: the handle is there but not enumerable.
    expect(run(page, "Object.keys(globalThis).includes('__screensClock')")).toBe(false);
    expect(run(page, "__screensClock.pinnedMs")).toBe(clock.pinnedEpochMs);
    expect(run(page, "__screensClock.zone")).toBe(clock.pinnedTimeZone);
  });

  it("makes Intl.DateTimeFormat with no date read the pinned clock too", () => {
    const real = { value: 0 };
    const page = pinnedRealm(real);
    real.value += 30_000;
    const formatter = `new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short", hourCycle: "h23" })`;
    expect(run(page, `${formatter}.format()`)).toBe("2026-11-23, 12:00");
    run(page, "__screensClock.anchor()");
    real.value += 60_000;
    expect(run(page, `${formatter}.format()`)).toBe("2026-11-23, 12:01");
    expect(run(page, `${formatter}.format(${clock.pinnedEpochMs - 3_600_000})`)).toBe(
      "2026-11-23, 11:00"
    );
    expect(
      run<{ type: string; value: string }[]>(page, `${formatter}.formatToParts()`)
        .map((part) => part.value)
        .join("")
    ).toBe("2026-11-23, 12:01");
    expect(run(page, `[1, 2].map(${formatter}.format).length`)).toBe(2);
  });
});

interface FakeContents {
  calls: string[];
  loadURL(url: string): Promise<void>;
  debugger: {
    attach(version: string): void;
    sendCommand(method: string, params?: unknown): Promise<unknown>;
  };
}

function fakeContents(refuse?: string): FakeContents {
  const calls: string[] = [];
  return {
    calls,
    loadURL: (url) => {
      calls.push(`load ${url}`);
      return Promise.resolve();
    },
    debugger: {
      attach: (version) => void calls.push(`attach ${version}`),
      sendCommand: (method, params) => {
        calls.push(`${method} ${JSON.stringify(params)}`);
        return method === refuse
          ? Promise.reject(new Error(`${method} refused`))
          : Promise.resolve({});
      }
    }
  };
}

describe("pinning a page before it loads", () => {
  it("loads a blank document, attaches the protocol, then pins the zone, the locale and the clock script", async () => {
    const contents = fakeContents();
    await clock.pinWebContents(contents, "pt-BR");
    expect(contents.calls).toEqual([
      "load about:blank",
      `attach ${clock.protocolVersion}`,
      `Emulation.setTimezoneOverride ${JSON.stringify({ timezoneId: "America/Sao_Paulo" })}`,
      `Emulation.setLocaleOverride ${JSON.stringify({ locale: "pt_BR" })}`,
      "Page.enable undefined",
      `Page.addScriptToEvaluateOnNewDocument ${JSON.stringify({ source: clock.pinScript() })}`
    ]);
  });

  it("takes the run's locale in ICU form and refuses anything else (a window is never made unpinned)", () => {
    expect(clock.icuLocale("pt-BR")).toBe("pt_BR");
    expect(clock.icuLocale("en")).toBe("en");
    for (const bad of [undefined, null, "", "pt_BR", "en-us", "x"])
      expect(() => clock.icuLocale(bad)).toThrow("not a locale the capture can pin");
  });

  it("makes the window, pins it and returns it with nothing but the blank document loaded; a refused pin destroys it", async () => {
    const made: { options: unknown; window: PinnedWindow & { destroyed: boolean } }[] = [];
    class FakeWindow {
      webContents: FakeContents;
      destroyed = false;
      constructor(options: unknown) {
        this.webContents = fakeContents(
          made.length === 1 ? "Emulation.setLocaleOverride" : undefined
        );
        made.push({ options, window: this });
      }
      destroy() {
        this.destroyed = true;
      }
    }
    const window = await clock.openPinnedWindow(FakeWindow, {
      width: 960,
      height: 900,
      locale: "en"
    });
    expect(made[0]?.options).toEqual(clock.captureWindowOptions(960, 900));
    expect(window.webContents.calls.map((call) => call.split(" ")[0])).toEqual([
      "load",
      "attach",
      "Emulation.setTimezoneOverride",
      "Emulation.setLocaleOverride",
      "Page.enable",
      "Page.addScriptToEvaluateOnNewDocument"
    ]);
    await expect(
      clock.openPinnedWindow(FakeWindow, { width: 960, height: 900, locale: "en" })
    ).rejects.toThrow("Emulation.setLocaleOverride refused");
    expect(made[1]?.window.destroyed).toBe(true);
    await expect(
      clock.openPinnedWindow(FakeWindow, { width: 960, height: 900, locale: "" })
    ).rejects.toThrow("not a locale the capture can pin");
    expect(made[2]?.window.destroyed).toBe(true);
  });
});

/** Every source file under `directory` (recursively) whose name matches. */
function sources(directory: string, name: RegExp): string[] {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && name.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !/[\\/]node_modules[\\/]/u.test(path));
}
const count = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].length;

describe("guard: no capture reaches the renderer without the pin", () => {
  const capture = readFileSync(join(here, "capture.cjs"), "utf8");

  it("makes windows only through openPinnedWindow, which pins before it returns", () => {
    const tool = sources(here, /\.(c|m)?[jt]sx?$/u).filter((path) => !/\.test\.tsx?$/u.test(path));
    // `new BrowserWindow(`, `new electron.BrowserWindow(`, a view, or a bare web contents.
    const maker =
      /new\s+(?:[\w$]+\s*\.\s*)*BrowserWindow\b|\bBrowserView\b|\bWebContentsView\b|webContents\s*\.\s*create\b/u;
    expect(maker.test("new electron.BrowserWindow({})")).toBe(true);
    const makers = tool.filter((path) => maker.test(readFileSync(path, "utf8")));
    expect(makers.map((path) => relative(here, path))).toEqual(["clock.cjs"]);
    const source = readFileSync(join(here, "clock.cjs"), "utf8");
    expect(count(source, new RegExp(maker.source, "gu"))).toBe(1);
    expect(count(source, /new\s+BrowserWindow\(/gu)).toBe(1);
    // The opener loads nothing but the blank document the protocol needs before it can pin.
    expect(
      [...source.matchAll(/\.load(?:File|URL)\(([^)]*)\)/gu)].map((match) => match[1])
    ).toEqual(['"about:blank"']);
    const opener = source.slice(source.indexOf("async function openPinnedWindow"));
    expect(opener.indexOf("new BrowserWindow(")).toBeGreaterThan(0);
    expect(opener.indexOf("await pinWebContents(")).toBeGreaterThan(
      opener.indexOf("new BrowserWindow(")
    );
    expect(opener.indexOf("return window;")).toBeGreaterThan(
      opener.indexOf("await pinWebContents(")
    );
  });

  it("capture.cjs gets every window it loads from that opener, and leaves the protocol's attach to it", () => {
    // `BrowserWindow` is named twice: required, and handed to the opener.
    expect(count(capture, /\bBrowserWindow\b/gu)).toBe(2);
    expect(count(capture, /openPinnedWindow\(BrowserWindow,/gu)).toBe(1);
    const declarations = [...capture.matchAll(/(?:const|let|var)\s+window\s*=\s*([^;]+);/gu)].map(
      (match) => match[1]
    );
    expect(declarations.length).toBeGreaterThan(0);
    for (const declaration of declarations) expect(declaration).toMatch(/^await createWindow\(/u);
    const loads = [...capture.matchAll(/(\w+)\.load(?:File|URL)\(/gu)].map((match) => match[1]);
    expect(loads.length).toBeGreaterThan(0);
    expect(new Set(loads)).toEqual(new Set(["window"]));
    // Attached once by the opener, never attached again or detached (a detach drops the overrides).
    expect(capture).not.toMatch(/debugger\s*\.\s*(?:attach|detach)\b/u);
    expect(capture).not.toMatch(/\bwindow\.open\(|\bnew\s+Worker\b/u);
  });

  // Text order inside `mount` only: it proves the anchor precedes the variant, the fake API and the
  // render of a mount, not anything about fixtures evaluated at module level (those run while the bundle
  // loads, while the clock holds at the pin, and the bundle is one eager chunk: `oneEagerChunk`).
  it("the harness re-anchors the clock and refuses a page without it, before a mount's variant, fake API and render", () => {
    const harness = readFileSync(join(here, "harness.tsx"), "utf8");
    const mount = harness.slice(harness.indexOf("async function mount("));
    const anchored = mount.indexOf("const clock = anchorClock();");
    expect(anchored).toBeGreaterThan(0);
    expect(mount.indexOf("if (!clock)")).toBeGreaterThan(anchored);
    for (const later of ["buildVariant(", "createFakeApi(", "root.render("])
      expect(mount.indexOf(later)).toBeGreaterThan(anchored);
  });

  it("nothing the bundle holds reads a clock the pin does not move", () => {
    const bundled = [
      ...sources(join(root, "apps/desktop/src/renderer"), /\.tsx?$/u),
      ...sources(join(root, "packages"), /\.tsx?$/u).filter((path) =>
        /[\\/]packages[\\/][^\\/]+[\\/]src[\\/]/u.test(path)
      ),
      ...sources(here, /\.tsx?$/u)
    ].filter((path) => !/\.test\.tsx?$/u.test(path) && path !== fileURLToPath(import.meta.url));
    const readers = bundled.filter((path) =>
      /\bTemporal\.Now\b|performance\.timeOrigin/u.test(readFileSync(path, "utf8"))
    );
    expect(readers.map((path) => relative(root, path))).toEqual([]);
  });

  it("the bundle is refused unless it is one chunk evaluated at load that reads nothing unpinned", () => {
    const chunk = {
      type: "chunk" as const,
      fileName: "a.js",
      code: "x()",
      imports: [],
      dynamicImports: []
    };
    const css = { type: "asset" as const, fileName: "a.css" };
    expect(oneEagerChunk([chunk, css], [])).toEqual({ code: "x()" });
    expect(() => oneEagerChunk([chunk, { ...chunk, fileName: "b.js" }], [])).toThrow(
      "must be one chunk, evaluated at load; it has 2: a.js, b.js"
    );
    expect(() => oneEagerChunk([{ ...chunk, dynamicImports: ["lazy.js"] }], [])).toThrow(
      "imports what it does not hold: lazy.js"
    );
    expect(() => oneEagerChunk([chunk], ["12: import(name)"])).toThrow(
      "loads a module later: 12: import(name)"
    );
    for (const read of [
      "navigator.language",
      "navigator.languages",
      "Temporal.Now",
      "performance.timeOrigin"
    ])
      expect(() => oneEagerChunk([{ ...chunk, code: `f(${read})` }], [])).toThrow(
        `reads what the capture does not pin (clock.cjs): ${read}`
      );
    // Text that merely names them is fine; a method called `import` is not an import expression.
    expect(unpinnedReads('t("Temporal, para calibrar")')).toEqual([]);
    const code = "class G { import(data) { return data; } } g.import(1); const m = import(name);";
    expect(importExpressions(parseAst(code) as never, code)).toEqual([`65: import(name);`]);
  });
});
