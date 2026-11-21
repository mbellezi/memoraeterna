import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it, vi } from "vitest";

import {
  decideExternalOpen,
  decideNavigation,
  externalOpenSchemes,
  installNavigationGuard,
  navigationEntryFor,
  type NavigationEntry
} from "./window-navigation-guard.js";

const rendererFile = "/Applications/Memora.app/Contents/Resources/app/out/renderer/index.html";
const fileEntry = navigationEntryFor({ rendererUrl: undefined, rendererFile });
const devEntry = navigationEntryFor({ rendererUrl: "http://localhost:5173", rendererFile });

describe("navigationEntryFor", () => {
  it("is the dev server's origin under ELECTRON_RENDERER_URL, the renderer file otherwise", () => {
    expect(devEntry).toEqual({ kind: "dev-server", origin: "http://localhost:5173" });
    expect(fileEntry).toEqual({
      kind: "file",
      pathname: pathToFileURL(rendererFile).pathname
    });
  });

  it("keeps a dev address with a path to its origin and allows nothing for an unparsable one", () => {
    expect(
      navigationEntryFor({ rendererUrl: "http://127.0.0.1:5174/index.html", rendererFile })
    ).toEqual({ kind: "dev-server", origin: "http://127.0.0.1:5174" });
    expect(navigationEntryFor({ rendererUrl: "not a url", rendererFile })).toEqual({
      kind: "none"
    });
    expect(decideNavigation({ kind: "none" }, "http://localhost:5173/")).toEqual({
      allow: false,
      origin: "http://localhost:5173"
    });
  });

  it("encodes a renderer path with spaces the way the loaded file URL is", () => {
    const spaced = "/Users/me/My App/out/renderer/index.html";
    const entry = navigationEntryFor({ rendererUrl: undefined, rendererFile: spaced });
    expect(decideNavigation(entry, pathToFileURL(spaced).href)).toEqual({ allow: true });
  });
});

describe("decideNavigation, packaged (file entry)", () => {
  const entryUrl = pathToFileURL(rendererFile).href;

  it("allows its own entry, with a query or a hash (the router's)", () => {
    expect(decideNavigation(fileEntry, entryUrl)).toEqual({ allow: true });
    expect(decideNavigation(fileEntry, `${entryUrl}#memora://home`)).toEqual({ allow: true });
    expect(decideNavigation(fileEntry, `${entryUrl}?reload=1`)).toEqual({ allow: true });
  });

  it.each([
    [
      "another file of the app",
      "file:///Applications/Memora.app/Contents/Resources/app/out/renderer/other.html"
    ],
    ["a dropped file path", "file:///Users/me/Downloads/paper.pdf"],
    ["a dropped file with a lookalike entry path", `${entryUrl}.pdf`],
    ["a file on a network host", "file://server/share/index.html"],
    ["an http page", "http://example.org/"],
    ["an https page", "https://example.org/a?token=secret"],
    ["javascript:", "javascript:alert(1)"],
    ["data:", "data:text/html,<h1>x</h1>"],
    ["a memora:// address", "memora://note/6f1f2f0e-2f0a-4c6e-9a54-0d1a3a1e7a11"],
    ["about:blank", "about:blank"],
    ["a custom scheme", "obsidian://open?vault=x"],
    ["the dev server's origin", "http://localhost:5173/"],
    ["an unparsable address", "::not a url::"]
  ])("prevents %s", (_name, target) => {
    expect(decideNavigation(fileEntry, target).allow).toBe(false);
  });
});

describe("decideNavigation, development (dev-server entry)", () => {
  it("allows any path of the exact dev origin (a reload, a full Vite reload)", () => {
    expect(decideNavigation(devEntry, "http://localhost:5173/")).toEqual({ allow: true });
    expect(decideNavigation(devEntry, "http://localhost:5173/index.html?t=1")).toEqual({
      allow: true
    });
  });

  it.each([
    ["a different dev port", "http://localhost:5174/"],
    ["another host of the same port", "http://127.0.0.1:5173/"],
    ["the https twin", "https://localhost:5173/"],
    ["an external page", "https://example.org/"],
    ["a file path", "file:///Users/me/paper.pdf"],
    ["the packaged entry", pathToFileURL(rendererFile).href],
    ["javascript:", "javascript:void(0)"],
    ["data:", "data:text/plain,hello"],
    ["a lookalike host", "http://localhost.evil.test:5173/"],
    ["credentials on the origin", "http://localhost:5173@evil.test/"]
  ])("prevents %s", (_name, target) => {
    expect(decideNavigation(devEntry, target).allow).toBe(false);
  });
});

describe("decideExternalOpen", () => {
  it("allows exactly the named schemes", () => {
    expect(externalOpenSchemes).toEqual(["http:", "https:", "mailto:", "obsidian:"]);
    expect(decideExternalOpen("https://example.org/a?b=c")).toEqual({ open: true });
    expect(decideExternalOpen("HTTPS://EXAMPLE.ORG/")).toEqual({ open: true });
    expect(decideExternalOpen("mailto:a@example.org")).toEqual({ open: true });
    expect(decideExternalOpen("obsidian://open?vault=x")).toEqual({ open: true });
  });

  it("refuses the rest, naming the scheme alone", () => {
    expect(decideExternalOpen("file:///etc/hosts")).toEqual({ open: false, scheme: "file:" });
    expect(decideExternalOpen("javascript:alert(1)")).toEqual({
      open: false,
      scheme: "javascript:"
    });
    expect(decideExternalOpen("ftp://example.org/x")).toEqual({ open: false, scheme: "ftp:" });
    expect(decideExternalOpen("not a url")).toEqual({ open: false, scheme: "unparsable" });
  });
});

describe("what a refusal exposes", () => {
  it("names the origin of a network address and only the scheme of anything else", () => {
    expect(decideNavigation(fileEntry, "https://example.org/a/b?token=secret#frag")).toEqual({
      allow: false,
      origin: "https://example.org"
    });
    expect(decideNavigation(fileEntry, "file:///Users/me/Private/diary.pdf")).toEqual({
      allow: false,
      origin: "file:"
    });
    expect(decideNavigation(fileEntry, "javascript:alert(1)")).toEqual({
      allow: false,
      origin: "javascript:"
    });
  });
});

// A fake `webContents`: records the listeners and the window-open handler the guard installs.
function fakeContents() {
  const listeners = new Map<string, (event: never) => void>();
  let openHandler: ((details: { url: string }) => { action: string }) | null = null;
  const contents = {
    on: (event: string, listener: (event: never) => void) => {
      listeners.set(event, listener);
      return contents;
    },
    setWindowOpenHandler: (handler: (details: { url: string }) => { action: string }) => {
      openHandler = handler;
    }
  };
  return {
    contents: contents as unknown as Parameters<typeof installNavigationGuard>[0],
    emit(event: string, url?: string) {
      const preventDefault = vi.fn();
      listeners.get(event)?.({ url, preventDefault } as never);
      return preventDefault;
    },
    open(url: string) {
      return openHandler?.({ url });
    },
    listening: () => [...listeners.keys()].sort()
  };
}

function guarded(entry: NavigationEntry = fileEntry) {
  const fake = fakeContents();
  const openExternal = vi.fn(async () => undefined);
  const log = vi.fn();
  installNavigationGuard(fake.contents, { entry, openExternal, log });
  return { ...fake, openExternal, log };
}

describe("installNavigationGuard", () => {
  it("guards will-navigate, will-redirect and will-attach-webview", () => {
    expect(guarded().listening()).toEqual([
      "will-attach-webview",
      "will-navigate",
      "will-redirect"
    ]);
  });

  it("lets the entry through and prevents everything else on both events", () => {
    const { emit, openExternal } = guarded();
    const entryUrl = pathToFileURL(rendererFile).href;
    for (const event of ["will-navigate", "will-redirect"]) {
      expect(emit(event, entryUrl)).not.toHaveBeenCalled();
      expect(emit(event, "file:///Users/me/Downloads/paper.pdf")).toHaveBeenCalledTimes(1);
      expect(emit(event, "https://example.org/")).toHaveBeenCalledTimes(1);
      expect(emit(event, "javascript:alert(1)")).toHaveBeenCalledTimes(1);
    }
    // A prevented navigation is never opened outside the app: no gesture is known (NAVG).
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("prevents a webview from attaching", () => {
    const { emit } = guarded();
    expect(emit("will-attach-webview")).toHaveBeenCalledTimes(1);
  });

  it.each([
    "https://example.org/license",
    "http://example.org/",
    "mailto:someone@example.org",
    "obsidian://open?vault=notes&file=a"
  ])("hands %s to the system and denies the window", (target) => {
    const { open, openExternal, log } = guarded();
    expect(open(target)).toEqual({ action: "deny" });
    expect(openExternal).toHaveBeenCalledWith(target);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ["a local path", "file:///Users/me/Private/diary.pdf", "file:"],
    ["javascript:", "javascript:alert(1)", "javascript:"],
    ["data:", "data:text/html,<h1>x</h1>", "data:"],
    ["memora:", "memora://note/6f1f2f0e-2f0a-4c6e-9a54-0d1a3a1e7a11", "memora:"],
    ["an unknown scheme", "smb://server/share?token=secret", "smb:"],
    ["an unparsable address", "::not a url::", "unparsable"]
  ])("refuses %s, still denies the window and logs the scheme only", (_name, target, scheme) => {
    const { open, openExternal, log } = guarded();
    expect(open(target)).toEqual({ action: "deny" });
    expect(open(target)).toEqual({ action: "deny" });
    expect(openExternal).not.toHaveBeenCalled();
    expect(log.mock.calls).toEqual([[`External open refused: ${scheme}`]]);
  });

  it("logs a failed external open without its address", async () => {
    const fake = fakeContents();
    const log = vi.fn();
    installNavigationGuard(fake.contents, {
      entry: fileEntry,
      openExternal: () => Promise.reject(new Error("https://example.org/?secret=1")),
      log
    });
    fake.open("https://example.org/?secret=1");
    await Promise.resolve();
    await Promise.resolve();
    expect(log).toHaveBeenCalledWith("External open failed");
  });

  it("logs a refusal once per origin, with no path, query or file name", () => {
    const { emit, log } = guarded();
    emit("will-navigate", "https://example.org/a?token=secret");
    emit("will-navigate", "https://example.org/b?token=other");
    emit("will-redirect", "https://example.org/c");
    emit("will-navigate", "file:///Users/me/Private/diary.pdf");
    emit("will-navigate", "file:///Users/me/Private/other.pdf");
    emit("will-navigate", "https://other.example.net/");
    expect(log.mock.calls.map((call) => call[0])).toEqual([
      "Navigation refused: https://example.org",
      "Navigation refused: file:",
      "Navigation refused: https://other.example.net"
    ]);
    for (const [line] of log.mock.calls) expect(line).not.toMatch(/token|diary|Private/u);
  });

  it("logs through console.debug by default", () => {
    const fake = fakeContents();
    const debug = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    installNavigationGuard(fake.contents, { entry: fileEntry, openExternal: vi.fn() });
    fake.emit("will-navigate", "https://example.org/x");
    expect(debug).toHaveBeenCalledWith("Navigation refused: https://example.org");
    debug.mockRestore();
  });
});

// The main process cannot start in a unit test: the entry files are read, as `ipc-wiring.test.ts` does.
describe("every window factory installs the guard", () => {
  const mainDir = import.meta.dirname;
  const sources = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return sources(path);
      return /\.(ts|tsx|cjs|mjs|js)$/u.test(entry.name) && !/\.test\./u.test(entry.name)
        ? [path]
        : [];
    });

  it("passes the main window's webContents through the guard, with the entry it loads", () => {
    const main = readFileSync(join(mainDir, "index.ts"), "utf8");
    expect(main).toMatch(
      /installNavigationGuard\(\s*mainWindow\.webContents,\s*\{\s*entry: navigationEntryFor\(\{\s*rendererUrl: process\.env\.ELECTRON_RENDERER_URL,\s*rendererFile\s*\}\),/u
    );
    expect(main).toMatch(/const rendererFile = join\(__dirname, "\.\.\/renderer\/index\.html"\)/u);
    expect(main).toMatch(/loadURL\(process\.env\.ELECTRON_RENDERER_URL\)/u);
    expect(main).toMatch(/loadFile\(rendererFile\)/u);
    // The guard owns the window-open handler and the webview refusal; no second handler remains.
    expect(main).not.toMatch(/setWindowOpenHandler/u);
  });

  it("leaves no BrowserWindow, BrowserView, WebContentsView or webview in the main process that skips it", () => {
    const creators = sources(mainDir).filter((file) =>
      /new (BrowserWindow|WebContentsView|BrowserView)\(|<webview|webviewTag/u.test(
        readFileSync(file, "utf8")
      )
    );
    // `electron-stub.ts` is the e2e harnesses' fake `electron`, not a window; the guard names the tags.
    const real = creators.filter(
      (file) => !file.endsWith("electron-stub.ts") && !file.endsWith("window-navigation-guard.ts")
    );
    expect(real.map((file) => file.slice(mainDir.length + 1))).toEqual(["index.ts"]);
    for (const file of real) {
      expect(readFileSync(file, "utf8")).toMatch(/installNavigationGuard\(/u);
    }
  });
});
