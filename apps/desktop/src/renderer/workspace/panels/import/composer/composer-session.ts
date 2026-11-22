import type { SourceItemType } from "@app/domain";

import type { FormValues } from "../descriptor-values";
import { carrySourceOf, type CarrySource } from "./composer-model";

/**
 * What the composer remembers for the window's session (D46): how many sources it saved, the last
 * one (the status row's "última: “…” Abrir") and the carry values "Repetir da anterior" offers.
 * Session memory only: nothing is stored or sent, and a reload forgets it.
 *
 * It also carries the entries (Add's two actions, ⌘⇧N, Cmd-K's command) to a composer that is
 * already open, which takes the entry's kind when it is empty and keeps its own otherwise (D46 "One
 * composer"); with no composer listening, the app opens a new one instead.
 */

export interface ComposerSessionState {
  count: number;
  last: { id: string; title: string } | null;
  carry: CarrySource | null;
}

export interface ComposerEntry {
  kind: SourceItemType;
}

const empty: ComposerSessionState = { count: 0, last: null, carry: null };

function createSession() {
  let state = empty;
  let pending: ComposerEntry | null = null;
  const listeners = new Set<() => void>();
  const entryListeners = new Set<(entry: ComposerEntry) => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    get: (): ComposerSessionState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** A source was saved from the composer (never a kept existing one, which saved nothing). */
    saved(source: { id: string; title: string; values: FormValues }): void {
      state = {
        count: state.count + 1,
        last: { id: source.id, title: source.title },
        carry: carrySourceOf(source.title, source.values)
      };
      emit();
    },
    /**
     * Hands an entry to the open composer: one listener, the one mounted first, never every mounted
     * one (the entries open one import panel at a time, `composer-entry.ts`). A composer whose panel is not
     * mounted yet (its destination was just shown) takes it when it mounts; false then.
     */
    enter(entry: ComposerEntry): boolean {
      const [composer] = entryListeners;
      if (!composer) {
        pending = entry;
        return false;
      }
      pending = null;
      composer(entry);
      return true;
    },
    onEntry(listener: (entry: ComposerEntry) => void): () => void {
      entryListeners.add(listener);
      const waiting = pending;
      pending = null;
      if (waiting) queueMicrotask(() => listener(waiting));
      return () => entryListeners.delete(listener);
    },
    /** Tests and the screens start from a session of their own. */
    reset(next: ComposerSessionState = empty): void {
      state = next;
      pending = null;
      emit();
    }
  };
}

export type ComposerSession = ReturnType<typeof createSession>;

/** The window's one composer session. */
export const composerSession: ComposerSession = createSession();
