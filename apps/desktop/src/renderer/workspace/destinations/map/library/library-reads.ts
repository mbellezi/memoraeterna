import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { RelationsLibraryResult } from "../../../../../shared/ipc-relations-library";
import { useAppEvent } from "../../../../lib/app-events";
import { useStableCallback } from "../../../../lib/stable-callback";
import { LiveRereads } from "../relations/branch-reads";
import { libraryConfig } from "./library-config";
import { sameLibraryAnswer } from "./library-model";

/**
 * The read behind the Grafo's whole-library views (F7): `relations.library` while the lens is shown,
 * read again in place when notes, relations or the tree change (the pushed events the branch scope
 * listens to) and when the lens is shown again after a read that succeeded. A read again that brings
 * back the answer on screen keeps it, the same object, so nothing downstream is built again; one that
 * fails keeps what is on screen. A first read that fails stays visible until the person retries.
 */

/** Reads the library; null when it has no tree yet. */
export type ReadLibrary = () => Promise<RelationsLibraryResult | null>;

export const readLibrary: ReadLibrary = () => window.app.relations.library({});

export type LibraryLoad =
  | { status: "loading" }
  /** No tree yet, or a tree with no note. */
  | { status: "empty" }
  | { status: "error" }
  | { status: "ready"; answer: RelationsLibraryResult };

const loading: LibraryLoad = { status: "loading" };

/** The kept load, or the new one when it says something else. */
function settle(previous: LibraryLoad, next: LibraryLoad): LibraryLoad {
  if (previous.status === "ready" && next.status === "ready")
    return sameLibraryAnswer(previous.answer, next.answer) ? previous : next;
  return previous.status === next.status && next.status !== "ready" ? previous : next;
}

export function useLibraryRead(
  active: boolean,
  read: ReadLibrary
): { load: LibraryLoad; retry: () => void } {
  const [load, setLoad] = useState<LibraryLoad>(loading);
  // Each request to read: a retry (shows the loading state) or a pushed change (in place).
  const [request, setRequest] = useState(0);
  const lastRequest = useRef<number | null>(null);
  const current = useRef(load);
  useEffect(() => {
    current.current = load;
  });
  // The read is the caller's: a new function from a parent's render reads nothing again.
  const readNow = useStableCallback(read);
  const reread = useStableCallback(() => setRequest((value) => value + 1));
  const rereads = useMemo(() => new LiveRereads(reread, libraryConfig.rereadDelayMs), [reread]);
  useEffect(() => () => rereads.dispose(), [rereads]);

  useEffect(() => {
    if (!active) return undefined;
    const fresh = lastRequest.current !== request;
    // Shown again after a read that failed: the failure stays, with its retry.
    if (!fresh && current.current.status === "error") return undefined;
    lastRequest.current = request;
    const quiet = current.current.status !== "loading";
    let live = true;
    Promise.resolve()
      .then(readNow)
      .then(
        (answer) => {
          if (!live) return;
          const next: LibraryLoad =
            answer && answer.notes.length > 0 ? { status: "ready", answer } : { status: "empty" };
          setLoad((previous) => settle(previous, next));
          rereads.answer();
        },
        () => {
          // A read in place that fails keeps what is on screen; a first read says so.
          if (live && !quiet) setLoad({ status: "error" });
        }
      );
    return () => {
      live = false;
    };
  }, [active, request, readNow, rereads]);

  const push = () => rereads.push();
  useAppEvent("tree.changed", push, active);
  useAppEvent(
    "object.changed",
    (event) => {
      const kinds =
        "refs" in event ? event.refs.map((ref) => ref.kind) : (event.kinds as readonly string[]);
      if (kinds.some((kind) => kind === "note" || kind === "topic")) push();
    },
    active
  );

  const retry = useCallback(() => {
    setLoad(loading);
    setRequest((value) => value + 1);
  }, []);
  return { load, retry };
}

/** `graphWheelZoomSensitivity` (Settings › Advanced), read once shown and again when it changes. */
export function useWheelSensitivity(active: boolean): number {
  const [value, setValue] = useState(1);
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    Promise.resolve()
      .then(() => window.app.settings.getApp())
      .then(
        (settings) => {
          if (live) setValue(settings.graphWheelZoomSensitivity);
        },
        () => undefined
      );
    return () => {
      live = false;
    };
  }, [active, request]);
  useAppEvent(
    "settings.changed",
    (event) => {
      if (event.stores.includes("app")) setRequest((count) => count + 1);
    },
    active
  );
  return value;
}
