import { useEffect, useState, type ReactNode } from "react";
import type {
  ObjectResolved,
  RelationDetail,
  RelationDetailInput,
  RelationDetailResult
} from "@app/domain";
import type { Translator } from "@app/i18n";

import { ErrorState } from "../components/ui/error-state";
import { LoadingState, Skeleton } from "../components/ui/skeleton";
import { useObjectChanged } from "../lib/object-events";
import { noteRelationOf, placeOf, titleOf, type SurfaceState } from "./ObjectLinkModel";
import { EvidenceKeys, RelationEvidenceBody } from "./RelationEvidenceBody";
import { previewBatcher, type PreviewBatcher } from "./preview-batcher";
import {
  evidenceOf,
  factsOfDetail,
  hasEvidence,
  relationEnds,
  type RelationEnds
} from "./relation-evidence";

/**
 * The relation card (design record §10.1, the plan's Evidence card), the hover card of a link into
 * a note's relation (`memora://note/<id>#relation=<id>`). It reads what the note page's card reads
 * and draws it with the body the note's own rows share (`RelationEvidenceBody`): what kind of link
 * it is, how sure and who decided, in words where the link points, where it goes, and on which text
 * each note rests. Every field is a stored one (`objects.relationDetail`): nothing is generated here.
 */

export type RelationCardState =
  | { status: "loading" }
  | { status: "error" }
  /** The note or the relation is no longer there. */
  | { status: "missing" }
  | { status: "ready"; item: ObjectResolved; detail: RelationDetail; otherId: string };

export type ReadRelationDetail = (input: RelationDetailInput) => Promise<RelationDetailResult>;

const defaultRead: ReadRelationDetail = (input) => {
  if (typeof window === "undefined" || !window.app)
    return Promise.reject(new Error("window.app is not available"));
  return window.app.objects.relationDetail(input);
};

export interface RelationPreview {
  state: RelationCardState;
  retry: () => void;
}

/**
 * Reads the other note (through the batcher the object card shares) and the relation's detail
 * while `enabled`, and again when the note changes (the bus's `object.changed`; no timer) or on
 * retry. `from` is the note the link is read from: with it `otherPath` is the other note's path.
 * What was read belongs to the address and to `from`: another of either starts over.
 */
export function useRelationPreview(
  address: string,
  enabled: boolean,
  options: { batcher?: PreviewBatcher; read?: ReadRelationDetail; from?: string } = {}
): RelationPreview {
  const { batcher, read = defaultRead, from } = options;
  const relation = noteRelationOf(address);
  const relationId = relation?.relationId ?? null;
  const otherId = relation?.noteId ?? null;
  const key = `${address}|${from ?? ""}`;
  const [held, setHeld] = useState<{ key: string; state: RelationCardState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled || relationId === null) return undefined;
    let live = true;
    const fresh = attempt > 0 ? { fresh: true } : undefined;
    Promise.all([
      (batcher ?? previewBatcher()).request(address, fresh),
      read({ relationIds: [relationId], ...(from ? { noteId: from } : {}) })
    ])
      .then(([object, answer]) => {
        if (!live) return;
        const detail = answer.relations.find((each) => each.id === relationId);
        setHeld({
          key,
          state:
            object.status === "ready" && detail && otherId
              ? { status: "ready", item: object.item, detail, otherId }
              : { status: "missing" }
        });
      })
      .catch(() => {
        // A failed re-read keeps what is shown; a first read says it failed.
        if (live)
          setHeld((current) =>
            current?.key === key && current.state.status === "ready"
              ? current
              : { key, state: { status: "error" } }
          );
      });
    return () => {
      live = false;
    };
  }, [address, enabled, attempt, batcher, read, relationId, otherId, from, key]);
  useObjectChanged([address], () => setAttempt((value) => value + 1), enabled);
  return {
    state: held && held.key === key ? held.state : { status: "loading" },
    retry: () => {
      setHeld(null);
      setAttempt((value) => value + 1);
    }
  };
}

/** What `useRelationDetailRead` answers: the detail, and whether it was read for the row as it is now. */
export interface RelationDetailRead {
  detail: RelationDetail;
  /**
   * False while a newer read is on its way after the row changed (the owner kept or removed it,
   * chose a direction): what the row says then wins over what this detail says.
   */
  fresh: boolean;
}

/**
 * The detail of one relation, read while `enabled` (a row's card reads it when it opens, so it can
 * say what only `objects.relationDetail` knows: who decided and when, the percentage, the
 * explanation's writer and time, where it goes). It is read again when `rowKey` changes (the row's
 * state, direction or decider) and when either note changes (the bus's `object.changed`; no timer).
 * Null until it first answers, and when the read fails: the card keeps what the row already knows.
 */
export function useRelationDetailRead(
  relationId: string,
  noteId: string,
  otherId: string,
  enabled: boolean,
  rowKey: string,
  read: ReadRelationDetail = defaultRead
): RelationDetailRead | null {
  const [held, setHeld] = useState<{ key: string; rowKey: string; detail: RelationDetail } | null>(
    null
  );
  const [attempt, setAttempt] = useState(0);
  const key = `${relationId}|${noteId}`;
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    read({ relationIds: [relationId], noteId }).then(
      (answer) => {
        const detail = answer.relations.find((each) => each.id === relationId);
        if (live && detail) setHeld({ key, rowKey, detail });
      },
      () => undefined
    );
    return () => {
      live = false;
    };
  }, [relationId, noteId, enabled, read, key, rowKey, attempt]);
  useObjectChanged(
    [`memora://note/${noteId}`, `memora://note/${otherId}`],
    () => setAttempt((value) => value + 1),
    enabled
  );
  return held && held.key === key ? { detail: held.detail, fresh: held.rowKey === rowKey } : null;
}

/** The four states of the card: missing and "nothing to rest on" are the empty one. */
export function relationSurfaceState(state: RelationCardState): SurfaceState {
  switch (state.status) {
    case "loading":
      return "loading";
    case "error":
      return "error";
    case "missing":
      return "empty";
    case "ready":
      return hasEvidence(state.detail, state.otherId) ? "success" : "empty";
  }
}

/** The skeleton in the shape of the card, so it keeps its size when the relation arrives. */
function RelationSkeleton() {
  return (
    <div className="grid gap-3" data-card-skeleton="">
      <div className="grid gap-1.5">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-3 w-3/5" />
      </div>
      <div className="grid gap-1.5">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
      <Skeleton className="h-12 w-full" />
      <div className="grid gap-2">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-4/5" />
      </div>
    </div>
  );
}

function RelationBody({
  t,
  item,
  detail,
  ends,
  now
}: {
  t: Translator;
  item: ObjectResolved;
  detail: RelationDetail;
  ends: RelationEnds;
  now: Date;
}) {
  const facts = factsOfDetail(detail, ends, titleOf(item, t("objects.kinds.note")));
  // Without the note the link is read from there is no `otherPath`: the place of the note the link
  // points at is the same path.
  const place = facts.place ?? placeOf(item).map((crumb) => crumb.title);
  return <RelationEvidenceBody t={t} evidence={evidenceOf(t, { ...facts, place }, now)} />;
}

/** The card with its own read: mounted when the card opens, so nothing is read before. */
export function RelationCardRead({
  t,
  address,
  from,
  batcher,
  read,
  now
}: {
  t: Translator;
  address: string;
  from?: string;
  batcher?: PreviewBatcher;
  read?: ReadRelationDetail;
  now?: Date;
}) {
  const preview = useRelationPreview(address, true, {
    ...(batcher ? { batcher } : {}),
    ...(read ? { read } : {}),
    ...(from ? { from } : {})
  });
  return <RelationCard t={t} preview={preview} {...(now ? { now } : {})} />;
}

/**
 * The card of a link into a note's relation. It carries its own `data-surface` and `data-state`
 * (the four states), wears the same two keys as the object card and holds its width while it loads.
 */
export function RelationCard({
  t,
  preview,
  now
}: {
  t: Translator;
  preview: RelationPreview;
  /** The clock the "when" of the explanation reads; a screen or a test fixes it. */
  now?: Date;
}) {
  const { state, retry } = preview;
  const surface = relationSurfaceState(state);
  const ends = state.status === "ready" ? relationEnds(state.detail, state.otherId) : null;
  let body: ReactNode;
  if (state.status === "loading") {
    body = (
      <LoadingState t={t} className="min-w-0">
        <RelationSkeleton />
      </LoadingState>
    );
  } else if (state.status === "error") {
    body = (
      <ErrorState
        t={t}
        message={t("preview.card.error")}
        kept={t("preview.card.errorKept")}
        onRetry={retry}
        retryLabel={t("shell.actions.retry")}
      />
    );
  } else if (state.status === "ready" && ends !== null) {
    body = (
      <RelationBody
        t={t}
        item={state.item}
        detail={state.detail}
        ends={ends}
        now={now ?? new Date()}
      />
    );
  } else {
    body = (
      <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
        {t("objectLink.relation.missing")}
      </p>
    );
  }
  return (
    <div
      data-surface="object-card"
      data-card="relation"
      data-state={surface}
      className="grid min-w-0 gap-3 font-sans"
    >
      {body}
      {state.status === "ready" ? <EvidenceKeys t={t} /> : null}
    </div>
  );
}
