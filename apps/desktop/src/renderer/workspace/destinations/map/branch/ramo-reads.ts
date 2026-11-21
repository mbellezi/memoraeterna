import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { topicReadLimits, type TopicShape } from "@app/domain";

import { useObjectKindChanged } from "../../../../lib/object-events";
import { ramoFillPage, ramoTopicsOf, type RamoNoteLeaf, type RamoTopic } from "./ramo-model";

/**
 * Ramo's reads (F6 T216): only `topics.shape`, `topics.notes` and `objects.neighborhood` (spec
 * T216 "Build"; no new IPC). The tree is read once per mount while the lens is shown, whole (as
 * the Árvore reads it), so the scope's ancestors name the crumb; only when that read was cut by its
 * node limit is the branch read again from its root (and a cut branch read says so: `truncated`).
 * A topic change pushed by the app reads both again in place. The selected note's neighbourhood is
 * the dial's read (`useNeighbourhood`); the notes of an open topic that lists fewer than two are
 * read one short page each, once, at most `ramoPageCap` topics per mount.
 */

export type TreeLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; topics: Map<string, RamoTopic>; truncated: boolean };

/** Topics whose page of notes one mount reads at most (the rest keep their "+k" row). */
export const ramoPageCap = 48;

/** `topics.shape`, a failure (or no bridge) as a rejected promise, never a throw. */
const shapeOf = (rootId: string | null): Promise<TopicShape | null> =>
  Promise.resolve().then(() => {
    if (typeof window === "undefined" || !window.app)
      throw new Error("window.app is not available");
    return window.app.topics.shape({ rootId, depth: topicReadLimits.shapeDepthMax });
  });

type Whole = { topics: Map<string, RamoTopic>; truncated: boolean };

/** The whole tree as topics (and the branch again when the whole read was cut). */
export function useRamoTree(
  branchRoot: string | null,
  active: boolean
): { load: TreeLoad; retry: () => void } {
  const [whole, setWhole] = useState<Whole | "loading" | "error">("loading");
  const [branch, setBranch] = useState<{ root: string; read: Whole } | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [revision, setRevision] = useState(0);
  useObjectKindChanged(["topic"], () => setRevision((value) => value + 1), active);

  // The whole tree: once per mount, again on a topic change or a retry (never on a scope change).
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    shapeOf(null).then(
      (answer) => {
        if (!live) return;
        if (answer === null) setWhole((previous) => (previous === "loading" ? "error" : previous));
        else setWhole({ topics: ramoTopicsOf(answer.nodes), truncated: answer.truncated });
      },
      () => {
        if (live) setWhole((previous) => (typeof previous === "object" ? previous : "error"));
      }
    );
    return () => {
      live = false;
    };
  }, [active, revision, attempt]);

  // The branch again, only when the whole read was cut.
  const base =
    typeof whole === "object" && whole.truncated && branchRoot
      ? whole.topics.get(branchRoot)
      : undefined;
  const baseDepth = base?.depth ?? null;
  useEffect(() => {
    if (!active || baseDepth === null || branchRoot === null) return undefined;
    let live = true;
    shapeOf(branchRoot).then(
      (answer) => {
        if (!live) return;
        setBranch(
          answer === null
            ? "error"
            : {
                root: branchRoot,
                read: { topics: ramoTopicsOf(answer.nodes, baseDepth), truncated: answer.truncated }
              }
        );
      },
      () => {
        if (live) setBranch("error");
      }
    );
    return () => {
      live = false;
    };
  }, [active, branchRoot, baseDepth, revision, attempt]);

  const load = useMemo((): TreeLoad => {
    if (whole === "loading") return { status: "loading" };
    if (whole === "error") return { status: "error" };
    if (!base || branchRoot === null) return { status: "ready", ...whole };
    if (branch === "error") return { status: "ready", topics: whole.topics, truncated: true };
    if (branch === null || branch.root !== branchRoot) return { status: "loading" };
    const topics = new Map(whole.topics);
    for (const [id, topic] of branch.read.topics) if (id !== branchRoot) topics.set(id, topic);
    // Children lists again from the merged parents.
    for (const [id, topic] of topics) topics.set(id, { ...topic, children: [] });
    for (const topic of topics.values())
      if (topic.parentId !== null) topics.get(topic.parentId)?.children.push(topic.id);
    return { status: "ready", topics, truncated: branch.read.truncated };
  }, [whole, base, branchRoot, branch]);

  const retry = useCallback(() => {
    setWhole((previous) => (previous === "error" ? "loading" : previous));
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
 * The first page of each topic in `topicIds` (`topics.notes`, its direct notes, notes placed there
 * as their primary place only), read once per topic and kept, at most `ramoPageCap` topics per
 * mount; a failed read leaves the topic without a page (its "+k" row says the rest). Answers that
 * arrive after the lens left (a scope change remounts it) are dropped; a topic change pushed by
 * the app drops every page and reads the wanted ones again.
 */
export function useTopicPages(topicIds: readonly string[], active: boolean): PageLoad {
  const [pages, setPages] = useState<ReadonlyMap<string, readonly RamoNoteLeaf[]>>(new Map());
  // Topics answered (or failed): the rest of the wanted ones within the cap are waited for, from
  // the render that wants them (not from the effect that asks), so a first picture never shows
  // before its pages.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [revision, setRevision] = useState(0);
  const asked = useRef(new Set<string>());
  const generation = useRef(0);
  useObjectKindChanged(
    ["topic"],
    () => {
      generation.current += 1;
      asked.current = new Set();
      setPages(new Map());
      setDone(new Set());
      setRevision((value) => value + 1);
    },
    active
  );
  useEffect(
    () => () => {
      generation.current += 1;
    },
    []
  );
  const key = topicIds.join(",");
  useEffect(() => {
    if (!active || typeof window === "undefined" || !window.app) return;
    const room = Math.max(0, ramoPageCap - asked.current.size);
    const wanted = topicIds.filter((id) => !asked.current.has(id)).slice(0, room);
    if (wanted.length === 0) return;
    for (const id of wanted) asked.current.add(id);
    const mine = generation.current;
    const settle = (id: string) => setDone((previous) => new Set([...previous, id]));
    const app = window.app;
    for (const id of wanted)
      Promise.resolve()
        .then(() => app.topics.notes({ id, scope: "direct", kind: "note", limit: ramoFillPage }))
        .then(
          (answer) => {
            if (generation.current !== mine) return;
            setPages((previous) => {
              const next = new Map(previous);
              next.set(
                id,
                (answer?.items ?? [])
                  .filter((item) => item.kind === "note" && item.role === "primary")
                  .map((item) => ({ id: item.id, title: item.title }))
              );
              return next;
            });
            settle(id);
          },
          () => {
            if (generation.current === mine) settle(id);
          }
        );
    // `key` stands for the ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, revision]);
  const waiting = topicIds.slice(0, ramoPageCap).filter((id) => !done.has(id)).length;
  return useMemo(() => ({ pages, waiting: active ? waiting : 0 }), [pages, waiting, active]);
}
