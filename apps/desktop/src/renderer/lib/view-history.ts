import { formatObjectAddress, parseObjectAddress, type ObjectKind } from "@app/domain";
import type { ViewHistoryEntry, ViewHistoryRecordInput } from "../../shared/view-history";

/**
 * The renderer side of the local view history. Recording is best effort: an open is never delayed
 * or failed because the history could not be written.
 */
export function recordView(input: ViewHistoryRecordInput): void {
  try {
    void window.app.viewHistory.record(input).catch(() => undefined);
  } catch {
    /* The history is a convenience; the view that was opened is unaffected. */
  }
}

export interface OpenedObject {
  kind: ObjectKind;
  id: string;
  title: string;
  parentAddress?: string;
}

const openKey = (object: OpenedObject) => formatObjectAddress({ kind: object.kind, id: object.id });

/**
 * Which of the objects on screen are new opens. A view that stays on screen (or is only hidden and
 * shown again) is one open; closing it and opening it again is another. `null` means the objects
 * cannot be told (the view is hidden): nothing is recorded and the memory is kept.
 */
export function viewsToRecord(
  shown: readonly OpenedObject[] | null,
  recorded: ReadonlySet<string>
): { record: OpenedObject[]; recorded: ReadonlySet<string> } {
  if (shown === null) return { record: [], recorded };
  return {
    record: shown.filter((object) => !recorded.has(openKey(object))),
    recorded: new Set(shown.map(openKey))
  };
}

/** What the Library opens for a recent entry: a source, and the note in it when it is one. */
export interface RecentTarget {
  sourceItemId: string;
  atomicNoteId?: string;
}

/** Where a recent entry leads in the Library, or `null` when the Library cannot open it. */
export function recentOpenTarget(
  entry: Pick<ViewHistoryEntry, "kind" | "id" | "parentAddress">
): RecentTarget | null {
  if (entry.kind === "source") return { sourceItemId: entry.id };
  if (entry.kind !== "note" || !entry.parentAddress) return null;
  const host = parseObjectAddress(entry.parentAddress);
  return host?.kind === "source" ? { sourceItemId: host.id, atomicNoteId: entry.id } : null;
}
