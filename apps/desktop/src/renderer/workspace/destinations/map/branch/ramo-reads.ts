import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { topicReadLimits, type TopicShape } from "@app/domain";

import { useObjectKindChanged } from "../../../../lib/object-events";
import { ramoFillPage, ramoTopicsOf, type RamoNoteLeaf, type RamoTopic } from "./ramo-model";

/**
 * Ramo's reads (F6 T216): only `topics.shape`, `topics.notes` and `objects.neighborhood` (spec
 * T216 "Build"; no new IPC). The tree is read once while the lens is shown, whole (as the Árvore
 * reads it), so the scope's ancestors name the crumb; when the read was cut by its node limit the
 * branch is read again from its root. A topic change pushed by the app reads it again in place. The
 * selected note's neighbourhood is the dial's read (`useNeighbourhood`); the notes of an open topic
 * that lists fewer than two are read one short page each, once.
 */

export type TreeLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; topics: Map<string, RamoTopic>; truncated: boolean };

/** The whole tree as topics (and the branch again when the whole read was cut). */
export function useRamoTree(
  branchRoot: string | null,
  active: boolean
): { load: TreeLoad; retry: () => void } {
  const [load, setLoad] = useState<TreeLoad>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [revision, setRevision] = useState(0);
  useObjectKindChanged(["topic"], () => setRevision((value) => value + 1), active);
  const shown = useRef(false);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    if (!shown.current) setLoad({ status: "loading" });
    const shape = (rootId: string | null): Promise<TopicShape | null> =>
      typeof window === "undefined" || !window.app
        ? Promise.reject(new Error("window.app is not available"))
        : window.app.topics.shape({ rootId, depth: topicReadLimits.shapeDepthMax });
    (async () => {
      const whole = await shape(null);
      if (whole === null) throw new Error("no tree");
      const topics = ramoTopicsOf(whole.nodes);
      let truncated = whole.truncated;
      const base = branchRoot ? topics.get(branchRoot) : undefined;
      if (whole.truncated && branchRoot && base) {
        const branch = await shape(branchRoot);
        if (branch) {
          for (const [id, topic] of ramoTopicsOf(branch.nodes, base.depth))
            if (id !== branchRoot) topics.set(id, topic);
          // Children lists again from the merged parents.
          for (const topic of topics.values()) topic.children = [];
          for (const topic of topics.values())
            if (topic.parentId !== null) topics.get(topic.parentId)?.children.push(topic.id);
          truncated = branch.truncated;
        }
      }
      return { topics, truncated };
    })().then(
      ({ topics, truncated }) => {
        if (!live) return;
        shown.current = true;
        setLoad({ status: "ready", topics, truncated });
      },
      () => {
        if (!live) return;
        setLoad((previous) => (previous.status === "ready" ? previous : { status: "error" }));
      }
    );
    return () => {
      live = false;
    };
  }, [active, branchRoot, revision, attempt]);
  const retry = useCallback(() => {
    shown.current = false;
    setAttempt((value) => value + 1);
  }, []);
  return { load, retry };
}

export interface PageLoad {
  pages: ReadonlyMap<string, readonly RamoNoteLeaf[]>;
  /** Topics asked and not answered yet. */
  waiting: number;
}

/**
 * The first page of each topic in `topicIds` (`topics.notes`, its direct notes, notes only), read
 * once per topic and kept; a failed read leaves the topic without a page (its "+k" row says the
 * rest).
 */
export function useTopicPages(topicIds: readonly string[], active: boolean): PageLoad {
  const [pages, setPages] = useState<ReadonlyMap<string, readonly RamoNoteLeaf[]>>(new Map());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const key = topicIds.join(",");
  useEffect(() => {
    if (!active || typeof window === "undefined" || !window.app) return;
    const wanted = topicIds.filter((id) => !asked.current.has(id));
    if (wanted.length === 0) return;
    for (const id of wanted) asked.current.add(id);
    setPending((previous) => new Set([...previous, ...wanted]));
    for (const id of wanted)
      window.app.topics.notes({ id, scope: "direct", kind: "note", limit: ramoFillPage }).then(
        (answer) => {
          setPages((previous) => {
            const next = new Map(previous);
            next.set(
              id,
              (answer?.items ?? [])
                .filter((item) => item.kind === "note")
                .map((item) => ({ id: item.id, title: item.title }))
            );
            return next;
          });
          setPending((previous) => {
            const next = new Set(previous);
            next.delete(id);
            return next;
          });
        },
        () =>
          setPending((previous) => {
            const next = new Set(previous);
            next.delete(id);
            return next;
          })
      );
    // `key` stands for the ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key]);
  return useMemo(() => ({ pages, waiting: pending.size }), [pages, pending]);
}
