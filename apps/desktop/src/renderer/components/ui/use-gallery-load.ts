import { useCallback, useEffect, useState } from "react";

/** What a gallery's load is doing: the frame of a gallery reports it as loading, error, empty or success. */
export type GalleryLoad<T> =
  { status: "loading" } | { status: "error" } | { status: "ready"; items: readonly T[] };

/** The frame state a load stands for (an empty answer is the empty state). */
export const galleryFrame = (
  state: GalleryLoad<unknown>
): "loading" | "error" | "empty" | "success" =>
  state.status === "ready" ? (state.items.length === 0 ? "empty" : "success") : state.status;

/**
 * Loads a list once and answers its state, with a retry that goes back to loading. The galleries'
 * live blocks (a table, a tag field) follow it, so the screens tool can show each of the four states.
 * A developer reference's helper, like the galleries themselves.
 */
export function useGalleryLoad<T>(load: () => Promise<readonly T[]>) {
  const [state, setState] = useState<GalleryLoad<T>>({ status: "loading" });
  const fetchItems = useCallback(() => {
    load().then(
      (items) => setState({ status: "ready", items }),
      () => setState({ status: "error" })
    );
  }, [load]);
  useEffect(() => {
    fetchItems();
  }, [fetchItems]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    fetchItems();
  }, [fetchItems]);
  return { state, retry };
}
