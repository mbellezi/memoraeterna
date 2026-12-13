import type { ChapterReview, FileMetadataExtractionResult } from "../../../../shared/ipc";

/**
 * A quick add (Adicionar's picker, Cmd-N, a drop on the window) that met a long file with chapters
 * hands it to the import panel, where its structure review opens: nothing is created before the
 * person says which chapters the AI reads now. The panel takes the file when it is free (its start
 * page); a panel that mounts for it takes it on mount. Session memory only, as the composer's.
 */

export interface ChapterReviewRequest {
  /** The prepared file, as the picker gives it (a drop gives the same token and draft). */
  file: FileMetadataExtractionResult;
  /** The kind the review opens on (main's answer). */
  sourceType: NonNullable<ChapterReview>["sourceType"];
}

/**
 * "taken": a panel opened the review. "waiting": no panel is mounted yet; the one the app opens
 * takes it (or refuses it, told through `onRefused`). "busy": the open panel holds other work.
 */
export type ChapterReviewOutcome = "taken" | "waiting" | "busy";

type Listener = (request: ChapterReviewRequest) => boolean;

function createHandoff() {
  let pending: { request: ChapterReviewRequest; onRefused: () => void } | null = null;
  const listeners = new Set<Listener>();
  return {
    offer(request: ChapterReviewRequest, onRefused: () => void = () => undefined) {
      if (listeners.size === 0) {
        pending = { request, onRefused };
        return "waiting" satisfies ChapterReviewOutcome;
      }
      pending = null;
      for (const listener of listeners) if (listener(request)) return "taken" as const;
      return "busy" as const;
    },
    /** A panel listens; it answers whether it took the file. */
    onOffer(listener: Listener): () => void {
      listeners.add(listener);
      const waiting = pending;
      if (waiting) {
        pending = null;
        queueMicrotask(() => {
          if (!listeners.has(listener) || !listener(waiting.request)) waiting.onRefused();
        });
      }
      return () => listeners.delete(listener);
    },
    /** Tests and the screens start from a handoff of their own. */
    reset(): void {
      pending = null;
      listeners.clear();
    }
  };
}

export type ChapterReviewHandoff = ReturnType<typeof createHandoff>;

/** The window's one handoff. */
export const chapterReviewHandoff: ChapterReviewHandoff = createHandoff();
export { createHandoff as createChapterReviewHandoff };
