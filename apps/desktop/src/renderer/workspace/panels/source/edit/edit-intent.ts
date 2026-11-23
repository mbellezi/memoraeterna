/**
 * The one-shot intent that opens a Source page with its form open (D47 A5): the old address of the
 * edit panel, `memora://import?source=<id>`, now opens the source's page, and the page it lands on
 * opens "Editar fonte" once. The intent lives in memory only and is taken by the first page of that
 * source that mounts, so a reload, a second panel of the same source or a later visit shows the page
 * as it is, with the form closed.
 *
 * The screens of the edit (`source-edit*.screen.tsx`) hand the real panel a whole session the same
 * way (fields typed, a refused save), since a capture cannot type.
 */
import type { EditSession } from "./use-source-edit";

export type EditIntent = "form" | "text" | Exclude<EditSession, { kind: "none" }>;

const intents = new Map<string, EditIntent>();

/** Asks the next Source page of `sourceId` to open with `intent` (the form by default). */
export function requestEdit(sourceId: string, intent: EditIntent = "form"): void {
  intents.set(sourceId, intent);
}

/**
 * The intent waiting for `sourceId`, left in place: a page reads it while it renders (a render may
 * run twice) and clears it with `clearEdit` once it has mounted.
 */
export function peekEdit(sourceId: string): EditIntent | null {
  return intents.get(sourceId) ?? null;
}

/** The page that opened on the intent has mounted: the intent is spent. */
export function clearEdit(sourceId: string): void {
  intents.delete(sourceId);
}
