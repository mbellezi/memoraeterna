import { z } from "zod";

import type { AppEventOf } from "../../../../../shared/app-events";
import type { ContainerType } from "./part-rules";

/**
 * The recent containers (D47, spec 3.13 "Recents"): the three books, issues or papers a person last
 * wrote a part of or opened, newest first, in window storage as the layout and the draft are (the
 * profile's userData holds it). They feed Add's "Continuar" group, the Cmd-K commands and ⌘⌥N.
 * Written when a part is saved or a container's page opens; read through its schema (an invalid
 * value is dropped); an item is dropped on read when a read of its source returns not found; the
 * Privacy reset removes the key. The key is spelled with its version as the layout's is
 * (`workspace/persist.ts`): window storage, not a setting of the settings registry.
 */

const recentVersion = 1;
export const recentStorageKey = `memora.workbench.recent.v${recentVersion}`;

/** At most this many containers are remembered. */
export const recentLimit = 3;

const recentItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(1000),
  type: z.enum(["Book", "PeriodicalIssue", "AcademicPaper"]),
  at: z.string(),
  /**
   * The next part as the container's part composer last saw it (its number, its planned title), so
   * the "Continuar" row can say which part comes next without reading the container again.
   */
  next: z
    .object({
      number: z.string().max(100).optional(),
      title: z.string().max(1000).optional()
    })
    .optional()
});

const recentsSchema = z.object({
  v: z.literal(recentVersion),
  items: z.array(recentItemSchema).max(recentLimit)
});

export type RecentContainer = z.infer<typeof recentItemSchema> & { type: ContainerType };

type RecentStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function windowStorage(): RecentStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The remembered containers, newest first; none when the value is missing, unreadable or invalid. */
export function readRecents(storage: RecentStorage | null = windowStorage()): RecentContainer[] {
  let raw: string | null;
  try {
    raw = storage?.getItem(recentStorageKey) ?? null;
  } catch {
    return [];
  }
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const value = recentsSchema.safeParse(parsed);
  if (value.success) return value.data.items;
  try {
    storage?.removeItem(recentStorageKey);
  } catch {
    // Nothing more to do: an unreadable value is read as none.
  }
  return [];
}

const listeners = new Set<() => void>();
let snapshot: RecentContainer[] | null = null;

function write(items: RecentContainer[], storage: RecentStorage | null): void {
  try {
    if (items.length === 0) storage?.removeItem(recentStorageKey);
    else storage?.setItem(recentStorageKey, JSON.stringify({ v: recentVersion, items }));
  } catch {
    // A storage that refuses the write keeps the previous list; the menus read what is there.
  }
  snapshot = null;
  confirmed.clear();
  for (const listener of listeners) listener();
}

/**
 * The containers a read found, so a menu opened again (or ⌘⌥N pressed again) does not read them
 * again; any write of the list forgets them.
 */
const confirmed = new Set<string>();

/** A container was written to or opened: it goes first, the oldest beyond three goes. */
export function rememberContainer(
  item: Omit<RecentContainer, "at"> & { at?: string },
  storage: RecentStorage | null = windowStorage()
): void {
  const current = readRecents(storage).filter((each) => each.id !== item.id);
  const entry: RecentContainer = {
    id: item.id,
    title: item.title.slice(0, 1000),
    type: item.type,
    at: item.at ?? new Date().toISOString(),
    ...(item.next ? { next: item.next } : {})
  };
  write([entry, ...current].slice(0, recentLimit), storage);
}

/** A container that no longer exists leaves the list. */
export function forgetContainer(id: string, storage: RecentStorage | null = windowStorage()): void {
  const current = readRecents(storage);
  if (current.some((item) => item.id === id))
    write(
      current.filter((item) => item.id !== id),
      storage
    );
}

/**
 * The app's own `object.changed` (T239 r3): a source it deleted leaves the recents at once, and its
 * cached "found" goes with it, so "Continuar" and Cmd-K never offer it again, nor open its "gone"
 * page. An overflowing batch that names sources forgets every cached answer.
 */
export function recentsOnObjectChanged(
  event: AppEventOf<"object.changed">,
  storage: RecentStorage | null = windowStorage()
): void {
  if ("overflow" in event) {
    if (event.kinds.includes("source")) confirmed.clear();
    return;
  }
  for (const ref of event.refs)
    if (ref.kind === "source" && ref.change === "deleted") {
      confirmed.delete(ref.id);
      forgetContainer(ref.id, storage);
    }
}

/** The Privacy reset: nothing is remembered. */
export function clearRecents(storage: RecentStorage | null = windowStorage()): void {
  write([], storage);
}

/** A container's plan as the workbench keeps it (spec 3.13, written by the plan's card). */
export const workbenchPlanStorageKey = `memora.workbench.plan.v${recentVersion}`;

/**
 * The containers whose language offer was declined ("Agora não", B4): like a taken offer, it is not
 * made again for that container. Ids only, the newest 200.
 */
export const languageDeclinedStorageKey = `memora.workbench.languageDeclined.v${recentVersion}`;
const declinedLimit = 200;

function readDeclined(storage: RecentStorage | null): string[] {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(languageDeclinedStorageKey) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function languageDeclined(
  id: string,
  storage: RecentStorage | null = windowStorage()
): boolean {
  return readDeclined(storage).includes(id);
}

export function declineLanguage(id: string, storage: RecentStorage | null = windowStorage()): void {
  const ids = [id, ...readDeclined(storage).filter((each) => each !== id)].slice(0, declinedLimit);
  try {
    storage?.setItem(languageDeclinedStorageKey, JSON.stringify(ids));
  } catch {
    // A storage that refuses keeps this window's memory of the offer (`languageOffered`).
  }
}

/**
 * The Privacy reset's part of the repeated act (D47): the recent containers, the containers' plans
 * and the declined language offers are forgotten. The drafts go with `removeAllDrafts`.
 */
export function forgetWorkbench(storage: RecentStorage | null = windowStorage()): void {
  clearRecents(storage);
  for (const key of [workbenchPlanStorageKey, languageDeclinedStorageKey])
    try {
      storage?.removeItem(key);
    } catch {
      // A storage that refuses keeps the value; the reset itself is done.
    }
}

/**
 * Pruned on read: each item whose source a read says is gone (`exists` answers false) is dropped; a
 * read that fails keeps the item (it may be there). Returns what is left.
 */
export async function pruneRecents(
  exists: (id: string) => Promise<boolean>,
  storage: RecentStorage | null = windowStorage()
): Promise<RecentContainer[]> {
  const items = readRecents(storage);
  const answers = await Promise.all(
    items.map((item) =>
      confirmed.has(item.id)
        ? true
        : exists(item.id).then(
            (found) => {
              if (found) confirmed.add(item.id);
              return found;
            },
            () => true
          )
    )
  );
  const gone = items.filter((_, index) => !answers[index]).map((item) => item.id);
  for (const id of gone) forgetContainer(id, storage);
  return gone.length > 0 ? readRecents(storage) : items;
}

/** Whether the source still exists, as `knowledge.getSourceDetail` answers (null: not found). */
export function sourceExists(id: string): Promise<boolean> {
  return window.app.knowledge.getSourceDetail(id).then((detail) => detail !== null);
}

/** For `useSyncExternalStore`: the list changes only through this module. */
export function subscribeRecents(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function recentsSnapshot(): RecentContainer[] {
  snapshot ??= readRecents();
  return snapshot;
}
