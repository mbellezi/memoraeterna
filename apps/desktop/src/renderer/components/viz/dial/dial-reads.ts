import { useCallback, useEffect, useRef, useState } from "react";
import { relationDetailLimits, type ObjectNeighborhood, type RelationDetail } from "@app/domain";

/**
 * The dial's reads (F6 T212): the note's neighbourhood (`objects.neighborhood`, depth 1, the focus
 * and up to 40 neighbours) and the detail of the connections the readout shows
 * (`objects.relationDetail`, batched, at most 20 ids a call). The neighbourhood is read while the
 * dial is shown and again when the caller's revision grows (a pushed change to the note); a read in
 * place that fails keeps the dial on screen. Details are read once per relation and kept.
 */

export type NeighbourhoodLoad =
  | { status: "loading" }
  | { status: "error" }
  /** The note is gone (the read answered nothing). */
  | { status: "missing" }
  | { status: "ready"; answer: ObjectNeighborhood };

/** The note's neighbourhood, read while `active`; `retry` reads it again. */
export function useNeighbourhood(
  noteId: string,
  active: boolean,
  revision = 0
): { load: NeighbourhoodLoad; retry: () => void } {
  const [load, setLoad] = useState<NeighbourhoodLoad>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    // Another note starts over; the same note read again keeps the dial on screen meanwhile.
    if (shown.current !== noteId) setLoad({ status: "loading" });
    const read: Promise<ObjectNeighborhood | null> =
      typeof window === "undefined" || !window.app
        ? Promise.reject(new Error("window.app is not available"))
        : window.app.objects.neighborhood({ objectId: noteId, objectTypes: ["note"], depth: 1 });
    read.then(
      (answer) => {
        if (!live) return;
        shown.current = noteId;
        setLoad((previous) =>
          answer === null
            ? { status: "missing" }
            : previous.status === "ready" &&
                JSON.stringify(previous.answer) === JSON.stringify(answer)
              ? previous
              : { status: "ready", answer }
        );
      },
      () => {
        if (!live) return;
        setLoad((previous) =>
          previous.status === "ready" && shown.current === noteId ? previous : { status: "error" }
        );
      }
    );
    return () => {
      live = false;
    };
  }, [noteId, active, revision, attempt]);
  const retry = useCallback(() => {
    shown.current = null;
    setAttempt((value) => value + 1);
  }, []);
  return { load, retry };
}

/**
 * The details of `edgeIds` read from `noteId`'s side, in batches of at most 20, each id once. The
 * map grows as answers arrive; an id that failed is not asked again until the note changes.
 */
export function useRelationDetails(
  edgeIds: readonly string[],
  noteId: string,
  active: boolean
): ReadonlyMap<string, RelationDetail> {
  // Kept per note: a detail is read from the note's side, so another note starts empty.
  const [details, setDetails] = useState<{
    note: string;
    map: ReadonlyMap<string, RelationDetail>;
  }>({ note: noteId, map: new Map() });
  const asked = useRef({ note: noteId, ids: new Set<string>() });
  const key = edgeIds.join(",");
  useEffect(() => {
    if (!active || typeof window === "undefined" || !window.app) return undefined;
    if (asked.current.note !== noteId) asked.current = { note: noteId, ids: new Set() };
    const wanted = edgeIds.filter((id) => !asked.current.ids.has(id));
    if (wanted.length === 0) return undefined;
    let live = true;
    for (let start = 0; start < wanted.length; start += relationDetailLimits.ids) {
      const batch = wanted.slice(start, start + relationDetailLimits.ids);
      for (const id of batch) asked.current.ids.add(id);
      window.app.objects.relationDetail({ relationIds: batch, noteId }).then(
        (answer) => {
          if (!live) return;
          setDetails((previous) => {
            const next = new Map(previous.note === noteId ? previous.map : []);
            for (const relation of answer.relations) next.set(relation.id, relation);
            return { note: noteId, map: next };
          });
        },
        () => undefined
      );
    }
    return () => {
      live = false;
    };
    // `edgeIds` is keyed by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, noteId, active]);
  return details.note === noteId ? details.map : noDetails;
}

const noDetails: ReadonlyMap<string, RelationDetail> = new Map();

/** The width of an element, in CSS px, as it is laid out (0 before the first measure). */
export function useElementWidth<T extends Element>(): [(element: T | null) => void, number] {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element) return;
    setWidth(Math.round(element.getBoundingClientRect().width));
    if (typeof ResizeObserver === "undefined") return;
    observer.current = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.current.observe(element);
  }, []);
  return [ref, width];
}
