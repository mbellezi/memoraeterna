/**
 * Whether the Source page's Content tab shows the rendered reading (the default) or the text as
 * Markdown, read-only. It is a per-device convenience kept in `localStorage`, like the workspace
 * layout (`memora.workspace.v1`), not a setting: best effort, and an unreadable value is the default.
 */

/**
 * `"rendered"` or `"markdown"`; a device-local key, not a setting, unversioned like the Map's
 * `memora.map.graph.scope` (a value it cannot read is the default).
 */
export const readingModeStorageKey = "memora.source.readingMode";

export type ReadingMode = "rendered" | "markdown";

/** What the choice needs of `localStorage`, so a test needs no DOM. */
export interface ReadingModeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): ReadingModeStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readReadingMode(
  storage: ReadingModeStorage | null = browserStorage()
): ReadingMode {
  try {
    return storage?.getItem(readingModeStorageKey) === "markdown" ? "markdown" : "rendered";
  } catch {
    return "rendered";
  }
}

export function writeReadingMode(
  mode: ReadingMode,
  storage: ReadingModeStorage | null = browserStorage()
): void {
  try {
    storage?.setItem(readingModeStorageKey, mode);
  } catch {
    // A full or blocked store keeps the choice for this opening only.
  }
}
