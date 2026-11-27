import { useEffect, useSyncExternalStore } from "react";

import type { TopicsHues } from "../../../shared/ipc-topics-hues";

/**
 * The one source of a topic's hue in the renderer (T233 round 3, finding 1): the main process's
 * `topics.hues` (rank among live siblings by creation, modulo six), read once when the first lens
 * holds it and again only when the tree changes (`tree.changed`, the event the navigator's tree
 * store follows). Never a timer. The lookup is synchronous, so the pure models keep their
 * signatures; a lens calls `useTopicHues()` to hold the store and re-render when it answers.
 */
export interface TopicHuesApi {
  topics: { hues?: () => Promise<TopicsHues> };
  onAppEvent(type: "tree.changed", listener: () => void): () => void;
}

export class TopicHueStore {
  private hues: ReadonlyMap<string, number> = new Map();
  private version = 0;
  private holders = 0;
  private stopFollow: (() => void) | null = null;
  private token = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly api: () => TopicHuesApi | null) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Changes each time the map changes; what `useSyncExternalStore` compares. */
  readonly getVersion = (): number => this.version;

  /** The map as last read; empty before the first answer (and in a screen without the read). */
  map(): ReadonlyMap<string, number> {
    return this.hues;
  }

  /** Holds the store: the first holder follows the bus and reads once. Returns what lets go. */
  retain(): () => void {
    this.holders += 1;
    if (this.holders === 1) {
      const api = this.api();
      if (api) {
        this.stopFollow = api.onAppEvent("tree.changed", () => this.load());
        this.load();
      }
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holders -= 1;
      if (this.holders === 0) {
        this.stopFollow?.();
        this.stopFollow = null;
        // The last map stays, so the next lens paints the same hues before its own read answers.
        this.token += 1;
      }
    };
  }

  /** Replaces the map (a read's answer, or a test). */
  set(rows: TopicsHues): void {
    this.hues = new Map(rows.map((row) => [row.topicId, row.hue] as const));
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  private load(): void {
    const read = this.api()?.topics.hues;
    if (!read) return;
    const token = ++this.token;
    read()
      .then((rows) => {
        if (token === this.token) this.set(rows);
      })
      // A failed read keeps the last map (or the fallback rank while there is none).
      .catch(() => undefined);
  }
}

const appOf = (): TopicHuesApi | null =>
  typeof window === "undefined"
    ? null
    : ((window as unknown as { app?: TopicHuesApi }).app ?? null);

const stores = new WeakMap<object, TopicHueStore>();
const detached = new TopicHueStore(() => null);

/** The store of the current `window.app` (a detached, empty one without it). */
export function topicHueStore(): TopicHueStore {
  const app = appOf();
  if (!app) return detached;
  let store = stores.get(app);
  if (!store) {
    store = new TopicHueStore(() => app);
    stores.set(app, store);
  }
  return store;
}

/** Holds the hue store for a lens and re-renders it when the map changes; returns its version. */
export function useTopicHues(): number {
  const store = topicHueStore();
  useEffect(() => store.retain(), [store]);
  return useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
}
