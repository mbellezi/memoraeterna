/**
 * The one-shot intent that opens a Source page with its form open (D47 A5): the old address of the
 * edit panel, `memora://import?source=<id>`, now opens the source's page, and the page it lands on
 * opens "Editar fonte" once. The intent lives in memory only and is claimed by the first page of
 * that source that renders (m5): a second panel of the same source mounting meanwhile finds
 * nothing, and so does a reload or a later visit. An intent no page claims within a short while
 * (the page never mounted, the source is gone) is forgotten; the panel also forgets it when it
 * finds the source gone. The page opens the form only as its button would: after the runs were
 * read and while none is making the source's notes (the run guard).
 *
 * The screens of the edit (`source-edit*.screen.tsx`) hand the real panel a whole session the same
 * way (fields typed, a refused save), since a capture cannot type.
 */
import { formatObjectAddress } from "@app/domain";

import type { EditSession } from "./use-source-edit";

export type EditIntent = "form" | "text" | Exclude<EditSession, { kind: "none" }>;

interface Waiting {
  intent: EditIntent;
  at: number;
  /** The page that claimed it while rendering (a render may run twice: the same page reads it again). */
  claimedBy: string | null;
}

/** How long an intent waits for its page: an address opens its page at once, never later. */
export const intentLifetimeMs = 30_000;

const intents = new Map<string, Waiting>();

/** The pages open on a source's own address, newest last: an intent for them is taken at once. */
const watchers = new Map<string, Array<(intent: EditIntent) => void>>();

/**
 * Asks the next Source page of `sourceId` to open with `intent` (the form by default). When a page
 * of that source is already open on the source's own address, the stack shows that page instead of
 * mounting another (an address is never open twice): that page takes the intent at once, and
 * nothing is left waiting for a later page.
 */
export function requestEdit(sourceId: string, intent: EditIntent = "form"): void {
  const open = watchers.get(sourceId);
  const take = open?.[open.length - 1];
  if (take) {
    intents.delete(sourceId);
    take(intent);
    return;
  }
  intents.set(sourceId, { intent, at: Date.now(), claimedBy: null });
}

/**
 * A mounted page of `sourceId` at `address` listens for intents asked while it is open (only a page
 * on the source's own address, the one the stack would show). Returns the way to stop.
 */
export function watchEdit(
  sourceId: string,
  address: string,
  take: (intent: EditIntent) => void
): () => void {
  if (address !== formatObjectAddress({ kind: "source", id: sourceId })) return () => undefined;
  const list = watchers.get(sourceId) ?? [];
  list.push(take);
  watchers.set(sourceId, list);
  return () => {
    const now = watchers.get(sourceId) ?? [];
    const rest = now.filter((entry) => entry !== take);
    if (rest.length > 0) watchers.set(sourceId, rest);
    else watchers.delete(sourceId);
  };
}

/**
 * The intent waiting for `sourceId`, claimed by `claimant` (the page's own id): the first page to
 * ask takes it, the same page asking again gets it again, any other page gets nothing. An intent
 * older than `intentLifetimeMs` is forgotten.
 */
export function claimEdit(sourceId: string, claimant: string): EditIntent | null {
  const waiting = intents.get(sourceId);
  if (!waiting) return null;
  if (Date.now() - waiting.at > intentLifetimeMs) {
    intents.delete(sourceId);
    return null;
  }
  if (waiting.claimedBy !== null && waiting.claimedBy !== claimant) return null;
  waiting.claimedBy = claimant;
  return waiting.intent;
}

/** The intent waiting for `sourceId`, unclaimed and left in place (tests read it). */
export function peekEdit(sourceId: string): EditIntent | null {
  const waiting = intents.get(sourceId);
  return waiting && Date.now() - waiting.at <= intentLifetimeMs ? waiting.intent : null;
}

/** The page that opened on the intent has mounted, or the source is gone: the intent is spent. */
export function clearEdit(sourceId: string): void {
  intents.delete(sourceId);
}
