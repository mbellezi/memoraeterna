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

/** The attribute the panel stack writes on each panel's box: the panel's id in its stack. */
export const panelIdAttribute = "data-panel-id";

/** Where a listening composer is: a node inside its panel (null before it mounts). */
export type ComposerPlace = () => Node | null;

/** The id of the panel holding `node` (the nearest `data-panel-id`), or null. */
export function panelIdOf(node: Node | null): string | null {
  // Duck-typed: the session also runs where no DOM globals exist (node tests).
  const element = node && "closest" in node ? (node as Element) : (node?.parentElement ?? null);
  return element?.closest(`[${panelIdAttribute}]`)?.getAttribute(panelIdAttribute) ?? null;
}

const empty: ComposerSessionState = { count: 0, last: null, carry: null };

function createSession() {
  let state = empty;
  let pending: { entry: ComposerEntry; target: string | null } | null = null;
  const listeners = new Set<() => void>();
  const entryListeners = new Map<(entry: ComposerEntry) => void, ComposerPlace | null>();
  /** Whether a listener at `place` is the one `target` names (no target: any listener). */
  const isTarget = (place: ComposerPlace | null, target: string | null) =>
    target === null || (place !== null && panelIdOf(place()) === target);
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
     * Hands an entry to the composer the app focuses for it (`composer-entry.ts`): the one in the
     * panel `target` names (a panel id of the stack), never every mounted one, and never another
     * composer of an older layout that holds two import panels. With no target, the first listener
     * takes it. A composer whose panel is not mounted yet (its destination was just shown) takes it
     * when it mounts; false then.
     */
    enter(entry: ComposerEntry, target: string | null = null): boolean {
      const composer = [...entryListeners].find(([, place]) => isTarget(place, target))?.[0];
      if (!composer) {
        pending = { entry, target };
        return false;
      }
      pending = null;
      composer(entry);
      return true;
    },
    /** A composer listens for entries; `place` says which panel it is in. */
    onEntry(
      listener: (entry: ComposerEntry) => void,
      place: ComposerPlace | null = null
    ): () => void {
      entryListeners.set(listener, place);
      const waiting = pending;
      if (waiting && isTarget(place, waiting.target)) {
        pending = null;
        queueMicrotask(() => listener(waiting.entry));
      }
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
