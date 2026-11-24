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
  /**
   * A paste kept half done (T243): the rows it still has to create; empty when there is none. The
   * parts tab says so near the way back in.
   */
  left?(containerId: string): KeptRow[];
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

/** A row a kept paste still has to create: its number (null for an article) and title. */
export interface KeptRow {
  number: string | null;
  title: string;
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase("en")
    .replace(/\s+/gu, " ")
    .trim();
const sameNumber = (left: string, right: string) =>
  left.trim() === right.trim() ||
  (/^\d+$/u.test(left.trim()) && /^\d+$/u.test(right.trim()) && Number(left) === Number(right));

/**
 * What the parts tab may say of a kept paste (T243 R5), read at render against the book's parts as
 * they are now: the rows by name while each one's number (a numberless row: its title) is still free
 * in the book; once any of them is taken, only how many rows the paste still holds, no name.
 */
export function keptSaying(
  left: readonly KeptRow[],
  written: ReadonlyArray<{ number: string | null; title: string }>
): { names: string[] | null; count: number } {
  const taken = left.some((row) =>
    row.number !== null && row.number.trim() !== ""
      ? written.some((part) => part.number !== null && sameNumber(part.number, row.number!))
      : written.some((part) => fold(part.title) === fold(row.title))
  );
  return {
    names: taken ? null : left.map((row) => row.number?.trim() || row.title),
    count: left.length
  };
}

/** The rows a paste kept half done still has to create for the container, or an empty list. */
export function keptPaste(containerId: string): KeptRow[] {
  for (const store of stores) {
    const left = store.left?.(containerId) ?? [];
    if (left.length > 0) return left;
  }
  return [];
}

/** Forgets every paste the container's page keeps. */
export function dropPastes(containerId: string): void {
  for (const store of stores) store.drop(containerId);
}
