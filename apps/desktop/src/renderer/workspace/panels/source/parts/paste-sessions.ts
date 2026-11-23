import type { LeaveCopy } from "../../../../components/note-page/NoteLeaveDialog";

/**
 * The pastes a container's page keeps while the person is away from them (T242 L2): the planner's
 * text and decisions, the bulk paste's text and rows, each in its own per-container session that
 * outlives a tab switch. The Source panel asks before a move that would drop the page (a close, Back,
 * a fold) while one of them holds a paste nothing saved, with that paste's own leave question, as
 * Esc does inside it (C11).
 */
export interface PasteStore {
  /** Whether the container's session holds a paste nothing saved. */
  unsaved(containerId: string): boolean;
  /** Forgets the container's session (the person chose to discard it). */
  drop(containerId: string): void;
  /** The paste's leave question. */
  copy: LeaveCopy;
}

const stores = new Set<PasteStore>();

/** A paste's module registers its sessions once, when it loads. */
export function registerPasteStore(store: PasteStore): void {
  stores.add(store);
}

/** The first store holding an unsaved paste for the container, or null. */
export function unsavedPaste(containerId: string): PasteStore | null {
  for (const store of stores) if (store.unsaved(containerId)) return store;
  return null;
}

/** Forgets every paste the container's page keeps. */
export function dropPastes(containerId: string): void {
  for (const store of stores) store.drop(containerId);
}
