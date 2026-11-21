// NAVG (F6): an app window never navigates away from the app. A file dropped on a screen without a
// drop handler, a stray `<a href>` in rendered content or a redirect would otherwise replace the
// renderer with another page, one that holds the preload bridge. The decision is pure (`decide
// Navigation`); `installNavigationGuard` wires it to one window's `webContents`.
//
// What is allowed: the window's own entry, exactly as `createMainWindow` loads it (the dev server's
// origin under `ELECTRON_RENDERER_URL`, else the packaged `renderer/index.html` file). In-page hash
// and history changes are not navigations (Electron emits no `will-navigate` for them), so routing
// keeps working; a reload of the entry is the entry. Everything else is prevented: another file,
// `http(s):`, `javascript:`, `data:`, `memora://` (the workspace opens objects, never the window),
// an unparsable address.
//
// A prevented navigation is never opened outside the app: Electron gives `will-navigate` no user
// gesture, and the one external-open policy the app has (`setWindowOpenHandler`, below) belongs to
// `window.open` and `target="_blank"` links, which carry a gesture. It is kept exactly as it was.
import { pathToFileURL } from "node:url";

import type { WebContents } from "electron";

/** What the window loads at start: the one address a navigation may target. */
export type NavigationEntry =
  | { kind: "dev-server"; origin: string }
  | { kind: "file"; pathname: string }
  /** A configured address that does not parse: nothing is allowed. */
  | { kind: "none" };

/** The entry `createMainWindow` loads: the dev server when `ELECTRON_RENDERER_URL` is set, else the file. */
export function navigationEntryFor(input: {
  rendererUrl: string | undefined;
  rendererFile: string;
}): NavigationEntry {
  if (input.rendererUrl) {
    const origin = parseUrl(input.rendererUrl)?.origin;
    return origin && origin !== "null" ? { kind: "dev-server", origin } : { kind: "none" };
  }
  return { kind: "file", pathname: pathToFileURL(input.rendererFile).pathname };
}

export type NavigationDecision =
  | { allow: true }
  /** `origin` is `scheme//host` for a network address and the bare scheme otherwise: safe to log. */
  | { allow: false; origin: string };

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** Whether the window may go to `target`; anything but its own entry is refused. */
export function decideNavigation(entry: NavigationEntry, target: string): NavigationDecision {
  const url = parseUrl(target);
  if (!url) return { allow: false, origin: "unparsable" };
  if (entry.kind === "dev-server" && url.origin === entry.origin) return { allow: true };
  if (
    entry.kind === "file" &&
    url.protocol === "file:" &&
    url.host === "" &&
    url.pathname === entry.pathname
  ) {
    return { allow: true };
  }
  const networked = url.protocol === "http:" || url.protocol === "https:";
  return { allow: false, origin: networked ? url.origin : url.protocol };
}

/** The page's navigation events as far as the guard reads them. */
interface NavigationEvent {
  url: string;
  preventDefault: () => void;
}

export interface NavigationGuardOptions {
  entry: NavigationEntry;
  /** The app's one external-open helper, used for `window.open` and `target="_blank"` as before. */
  openExternal: (url: string) => Promise<void>;
  /** Low-level log line; never receives a query string, a path or a file name. */
  log?: (message: string) => void;
}

/**
 * Guards one window's `webContents`: `will-navigate` and `will-redirect` allow only the entry,
 * `will-attach-webview` is refused (the app has no `<webview>`), and a new window is never created:
 * `window.open` and `target="_blank"` go to the external-open helper, as they did before the guard.
 * A prevented navigation is logged once per origin.
 */
export function installNavigationGuard(
  contents: Pick<WebContents, "on" | "setWindowOpenHandler">,
  options: NavigationGuardOptions
): void {
  const log = options.log ?? ((message: string) => console.debug(message));
  const logged = new Set<string>();

  const guard = (event: NavigationEvent): void => {
    const decision = decideNavigation(options.entry, event.url);
    if (decision.allow) return;
    event.preventDefault();
    if (logged.has(decision.origin)) return;
    logged.add(decision.origin);
    log(`Navigation refused: ${decision.origin}`);
  };

  contents.on("will-navigate", guard);
  contents.on("will-redirect", guard);
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
    log("Webview refused");
  });
  contents.setWindowOpenHandler(({ url }) => {
    options.openExternal(url).catch(() => log("External open failed"));
    return { action: "deny" };
  });
}
