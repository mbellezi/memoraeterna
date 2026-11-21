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

/** What the dial says of a note whose neighbourhood could not be read: its title and topic. */
export interface KnownNote {
  title: string;
  topicTitle: string | null;
}

/**
 * The note's own heading, read only when `wanted` (its neighbourhood read failed): the note may
 * still be there, so the error keeps its topic kicker and its title (T212 round 4). Null while
 * unread, or when the note itself cannot be read (the kicker then stays "Grafo").
 */
export function useKnownNote(noteId: string, wanted: boolean): KnownNote | null {
  const [known, setKnown] = useState<{ id: string; note: KnownNote } | null>(null);
  useEffect(() => {
    if (!wanted || typeof window === "undefined" || !window.app) return undefined;
    let live = true;
    window.app.objects.locate({ address: `memora://note/${noteId}` }).then(
      (located) => {
        if (!live || !located) return;
        const topics = located.primaryPath.filter((each) => each.kind === "topic" && each.title);
        setKnown({
          id: noteId,
          note: { title: located.object.title, topicTitle: topics.at(-1)?.title ?? null }
        });
      },
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [noteId, wanted]);
  return known && known.id === noteId ? known.note : null;
}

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

/** What a set of details belongs to: the note they are read from and the neighbourhood answer. */
interface DetailScope {
  note: string;
  generation: unknown;
}

const sameScope = (a: DetailScope, b: DetailScope) =>
  a.note === b.note && a.generation === b.generation;

/**
 * The details of `edgeIds` read from `noteId`'s side, in batches of at most 20, each id once per
 * scope. The scope is the note and `generation` (the neighbourhood answer they belong to): a new
 * answer (the owner kept a suggestion, a relation went) starts over, so the readout never keeps a
 * stale decider. An answer is never discarded because the effect re-ran (StrictMode, a hover that
 * moved on): the setter keeps it while its scope is current. An id whose read failed is asked again
 * the next time the wanted ids change.
 */
export function useRelationDetails(
  edgeIds: readonly string[],
  noteId: string,
  active: boolean,
  generation: unknown = null
): ReadonlyMap<string, RelationDetail> {
  const [details, setDetails] = useState<{
    scope: DetailScope;
    map: ReadonlyMap<string, RelationDetail>;
  }>({ scope: { note: noteId, generation }, map: new Map() });
  const asked = useRef<{ scope: DetailScope; ids: Set<string> }>({
    scope: { note: noteId, generation },
    ids: new Set()
  });
  const key = edgeIds.join(",");
  useEffect(() => {
    if (!active || typeof window === "undefined" || !window.app) return;
    const scope: DetailScope = { note: noteId, generation };
    if (!sameScope(asked.current.scope, scope)) asked.current = { scope, ids: new Set() };
    const mine = asked.current;
    const wanted = edgeIds.filter((id) => !mine.ids.has(id));
    for (let start = 0; start < wanted.length; start += relationDetailLimits.ids) {
      const batch = wanted.slice(start, start + relationDetailLimits.ids);
      for (const id of batch) mine.ids.add(id);
      window.app.objects.relationDetail({ relationIds: batch, noteId }).then(
        (answer) =>
          setDetails((previous) => {
            // An answer for a scope that is no longer asked about is dropped; any other is kept.
            if (asked.current !== mine) return previous;
            const next = new Map(sameScope(previous.scope, scope) ? previous.map : []);
            for (const relation of answer.relations) next.set(relation.id, relation);
            return { scope, map: next };
          }),
        () => {
          for (const id of batch) mine.ids.delete(id);
        }
      );
    }
    // `edgeIds` is keyed by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, noteId, active, generation]);
  return sameScope(details.scope, { note: noteId, generation }) ? details.map : noDetails;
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
