import { libraryConfig } from "./library-config";

/**
 * Whether the canvas's first-time strip ("Clique escolhe · duplo clique abre · …") was put away, kept
 * in the browser's storage under a versioned key (presentation state, like the pins). A store that
 * cannot be read or written shows the strip again next time and nothing more.
 */
export interface TeachStore {
  /** True once the person put the strip away. */
  read(): boolean;
  write(dismissed: boolean): void;
}

/** What the store needs of `localStorage`. */
export interface TeachStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): TeachStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** A store over `storage` (the window's `localStorage` by default; memory when there is none). */
export function createTeachStore(
  storage: TeachStorage | null = defaultStorage(),
  key: string = libraryConfig.teachStorageKey
): TeachStore {
  let memory = false;
  return {
    read() {
      if (memory) return true;
      try {
        return storage?.getItem(key) === "dismissed";
      } catch {
        return false;
      }
    },
    write(dismissed) {
      memory = dismissed;
      try {
        storage?.setItem(key, dismissed ? "dismissed" : "shown");
      } catch {
        // Without storage the choice lasts the visit.
      }
    }
  };
}
