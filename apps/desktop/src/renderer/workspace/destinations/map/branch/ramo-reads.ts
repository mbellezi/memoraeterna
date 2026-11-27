import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { topicReadLimits, type TopicShape } from "@app/domain";

import { useAppEvent } from "../../../../lib/app-events";
import { useObjectKindChanged } from "../../../../lib/object-events";
import { ramoFillPage, ramoTopicsOf, type RamoNoteLeaf, type RamoTopic } from "./ramo-model";

/**
 * Ramo's reads (F6 T216): only `topics.shape`, `topics.notes` and `objects.neighborhood` (spec
 * T216 "Build"; no new IPC). The tree is read once per mount while the lens is shown, whole (as
 * the Árvore reads it), so the scope's ancestors name the crumb; only when that read was cut by its
 * node limit is the branch read again from its root (and a cut branch read says so: `truncated`).
 * The selected note's neighbourhood is the dial's read (`useNeighbourhood`); the notes of an open
 * topic that lists fewer than two are read one short page each, at most `ramoPageCap` topics per
 * mount, more on the person's "carregar".
 *
 * A change of the tree (`tree.changed` past the generation read, or a topic's `object.changed`)
 * reads everything again in place, as the Árvore does (`shape-controller.ts`, round 3 item A):
 * a burst is one re-read a second later (`useRamoRefresh`); the picture on screen, its pages
 * included, stays until each new answer arrives.
 */

/** How long a burst of tree changes waits before its one re-read (the Árvore's 1 s). */
export const ramoRefreshDelay = 1_000;

/**
 * The re-read revision: it moves once, `delayMs` after the first of a burst of tree changes; a
 * `tree.changed` whose generation the reads have already seen (`seen`) is skipped.
 */
export function useRamoRefresh(
  active: boolean,
  delayMs: number = ramoRefreshDelay
): { revision: number; seen: (generation: number) => void } {
  const [revision, setRevision] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenGeneration = useRef(-1);
  const schedule = () => {
    if (timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      setRevision((value) => value + 1);
    }, delayMs);
  };
  useObjectKindChanged(["topic"], schedule, active);
  useAppEvent(
    "tree.changed",
    (event) => {
      if (event.generation <= seenGeneration.current) return;
      schedule();
    },
    active
  );
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    },
    []
  );
  const seen = useCallback((generation: number) => {
    seenGeneration.current = Math.max(seenGeneration.current, generation);
  }, []);
  return { revision, seen };
}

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

const noRefresh = { revision: 0, seen: () => {} };

/** The whole tree as topics (and the branch again when the whole read was cut). */
export function useRamoTree(
  branchRoot: string | null,
  active: boolean,
  refresh: { revision: number; seen: (generation: number) => void } = noRefresh
): { load: TreeLoad; retry: () => void } {
  const [whole, setWhole] = useState<Whole | "loading" | "error">("loading");
  const [branch, setBranch] = useState<{ root: string; read: Whole } | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const { revision, seen } = refresh;

  // The whole tree: once per mount, again on a topic change or a retry (never on a scope change).
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    shapeOf(null).then(
      (answer) => {
        if (!live) return;
        // No tree yet (an empty library: `topics.shape` answers null for the whole tree) is a
        // state of its own, not a failure: no topics (T233 round 3b).
        if (answer === null) setWhole({ topics: new Map(), truncated: false });
        else {
          if (typeof answer.generation === "number") seen(answer.generation);
          setWhole({ topics: ramoTopicsOf(answer.nodes), truncated: answer.truncated });
        }
      },
      () => {
        if (live) setWhole((previous) => (typeof previous === "object" ? previous : "error"));
      }
    );
    return () => {
      live = false;
    };
  }, [active, revision, attempt, seen]);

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
  /** Wanted topics the cap left unread: their "+k" row offers "carregar". */
  capped: ReadonlySet<string>;
  /** Topics whose page read failed: their "+k" row keeps "carregar", the chart says so. */
  failed: ReadonlySet<string>;
  /** Reads one capped (or failed) topic's page (the person's "carregar"). */
  load: (topicId: string) => void;
}

/**
 * The first page of each topic in `topicIds` (`topics.notes`, its direct notes, notes placed there
 * as their primary place only), read once per topic and kept, at most `ramoPageCap` topics per
 * mount and any the person asks for (`load`); a failed read leaves the topic without a page, in
 * `failed`, its "+k" row offering "carregar" again (round 4 item 8). Answers that arrive after the lens left (a scope change remounts it)
 * or after a newer re-read began are dropped. A new `revision` reads the wanted topics again; the
 * pages on screen stay, each replaced when its new answer arrives (round 3 item A).
 */
export function useTopicPages(
  topicIds: readonly string[],
  active: boolean,
  revision = 0
): PageLoad {
  const [pages, setPages] = useState<ReadonlyMap<string, readonly RamoNoteLeaf[]>>(new Map());
  // Topics answered (or failed): the rest of the wanted ones within the cap are waited for, from
  // the render that wants them (not from the effect that asks), so a first picture never shows
  // before its pages. A re-read keeps them answered: the old page stands in until the new one.
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  // Topics the person asked for past the cap.
  const [extra, setExtra] = useState<ReadonlySet<string>>(new Set());
  // Every topic this mount has asked for (the cap counts them), as the render sees it.
  const [read, setRead] = useState<ReadonlySet<string>>(new Set());
  // Topics whose read failed, and a tick that asks a failed one again.
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [retries, setRetries] = useState(0);
  /** Every topic this mount has read (the cap counts them), and those read in this revision. */
  const ever = useRef(new Set<string>());
  const asked = useRef({ revision, ids: new Set<string>() });
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    []
  );
  const allowed = (id: string) => ever.current.has(id) || extra.has(id);
  const key = topicIds.join(",");
  const extraKey = [...extra].join(",");
  useEffect(() => {
    if (!active || typeof window === "undefined" || !window.app) return;
    if (asked.current.revision !== revision) {
      // A re-read: answers of the older one are dropped, the wanted topics asked again.
      generation.current += 1;
      asked.current = { revision, ids: new Set() };
    }
    const wanted: string[] = [];
    for (const id of topicIds) {
      if (asked.current.ids.has(id)) continue;
      if (!allowed(id) && ever.current.size >= ramoPageCap) continue;
      wanted.push(id);
      ever.current.add(id);
      asked.current.ids.add(id);
    }
    if (wanted.length === 0) return;
    // The render counts these against the cap from the next one on.
    void Promise.resolve().then(() => setRead((previous) => new Set([...previous, ...wanted])));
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
            if (generation.current !== mine) return;
            asked.current.ids.delete(id);
            setFailed((previous) => new Set([...previous, id]));
            settle(id);
          }
        );
    // `key` and `extraKey` stand for the ids; `retries` asks a failed topic again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, extraKey, revision, retries]);
  // The cap, from the render: the topics read stay inside, then new ones while there is room,
  // then those the person asked for; the rest keep their "+k" row with "carregar".
  const capped = new Set<string>();
  let room = ramoPageCap - read.size;
  let waiting = 0;
  for (const id of topicIds) {
    let inside = read.has(id) || extra.has(id);
    if (!inside && room > 0) {
      inside = true;
      room -= 1;
    }
    if (!inside || failed.has(id)) capped.add(id);
    else if (!done.has(id)) waiting += 1;
  }
  const cappedKey = [...capped].join(",");
  const load = useCallback((topicId: string) => {
    setFailed((previous) => {
      if (!previous.has(topicId)) return previous;
      const next = new Set(previous);
      next.delete(topicId);
      return next;
    });
    setExtra((previous) => new Set([...previous, topicId]));
    setRetries((value) => value + 1);
  }, []);
  return useMemo(
    () => ({ pages, waiting: active ? waiting : 0, capped, failed, load }),
    // `cappedKey` stands for `capped`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pages, waiting, active, cappedKey, failed, load]
  );
}
