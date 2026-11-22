import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type {
  ObjectResolved,
  RelationDetail,
  RelationDetailInput,
  RelationDetailResult,
  RelationPassageRef
} from "@app/domain";
import type { Translator } from "@app/i18n";

import { confidenceText } from "../components/viz/dial/dial-model";
import { kind as kindScale, kindWord } from "../components/viz/scales";
import { sentenceCase } from "../components/viz/headline";
import { interpolateNodes } from "../components/note-page/note-page-model";
import { ErrorState } from "../components/ui/error-state";
import { StanceGlyph } from "../components/ui/glyphs";
import { Kbd } from "../components/ui/kbd";
import { LoadingState, Skeleton } from "../components/ui/skeleton";
import { cn } from "../lib/cn";
import { useObjectChanged } from "../lib/object-events";
import { relationTypeView, stanceTextClass } from "../lib/relation-stance";
import { PlaceText } from "./PlaceText";
import {
  clipAtWord,
  deciderKey,
  explanationByline,
  noteRelationOf,
  placeOf,
  relationEnds,
  relationExplanationMax,
  relationQuoteMax,
  type RelationEnds,
  relationSentence,
  relationTitleMax,
  relationWay,
  titleOf,
  type SurfaceState
} from "./ObjectLinkModel";
import { previewBatcher, type PreviewBatcher } from "./preview-batcher";

/**
 * The relation card (design record §10.1, the plan's Evidence card), the hover card of a link into
 * a note's relation (`memora://note/<id>#relation=<id>`). It reads what the note page's card reads
 * and says it in five seconds: what kind of link it is (the stance's glyph and word, the only hue),
 * how sure and who decided, in words where the link points, where it goes, and on which text each
 * note rests. Every field is a stored one (`objects.relationDetail`): nothing is generated here.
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
  const [held, setHeld] = useState<{ address: string; state: RelationCardState } | null>(null);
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
          address,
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
            current?.address === address && current.state.status === "ready"
              ? current
              : { address, state: { status: "error" } }
          );
      });
    return () => {
      live = false;
    };
  }, [address, enabled, attempt, batcher, read, relationId, otherId, from]);
  useObjectChanged([address], () => setAttempt((value) => value + 1), enabled);
  return {
    state: held && held.address === address ? held.state : { status: "loading" },
    retry: () => {
      setHeld(null);
      setAttempt((value) => value + 1);
    }
  };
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
      return relationEnds(state.detail, state.otherId) === null ||
        (state.detail.passages.lo === null &&
          state.detail.passages.hi === null &&
          !state.detail.explanation?.trim())
        ? "empty"
        : "success";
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

/** One side's evidence: its label, then the passage in the reading face, or why there is none. */
function Passage({
  label,
  passage,
  none
}: {
  label: string;
  passage: RelationPassageRef | null;
  none: string;
}) {
  return (
    <div className="grid gap-1" data-passage={passage ? "kept" : "none"}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {passage ? (
        <blockquote
          title={passage.excerpt}
          className="m-0 border-l-2 border-border pl-3 font-reading text-sm leading-snug text-secondary-foreground italic [text-wrap:pretty]"
        >
          {clipAtWord(passage.excerpt, relationQuoteMax)}
        </blockquote>
      ) : (
        <span className="text-xs text-muted-foreground [text-wrap:pretty]">{none}</span>
      )}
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
  const view = relationTypeView(detail.type);
  const scale = kindScale(view.stance);
  const way = relationWay(detail, ends.thisId);
  const sentence = relationSentence(t, detail.type, way);
  const title = titleOf(item, t("objects.kinds.note"));
  const strong = (text: string) => <strong className="font-semibold">{text}</strong>;
  const quoted = strong(
    t("notePage.card.quoted", { values: { text: clipAtWord(title, relationTitleMax) } })
  );
  const place = detail.otherPath
    ? detail.otherPath.map((crumb) => ({ title: crumb }))
    : placeOf(item);
  const noEvidence = ends.there === null && ends.here === null;
  const explanation = detail.explanation?.trim() ? detail.explanation : null;
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid gap-1" data-relation-head="">
        <p
          className={cn(
            "m-0 inline-flex items-center gap-1.5 text-sm font-semibold",
            stanceTextClass[view.stance]
          )}
          data-relation-kind={view.stance}
        >
          <StanceGlyph stance={scale.glyph} size={16} />
          {sentenceCase(kindWord(t, view.stance, 1), t.locale)}
        </p>
        <p className="m-0 text-xs text-secondary-foreground" data-relation-decider="">
          {t(deciderKey(detail))}
          <span aria-hidden="true" className="px-1.5 text-muted-foreground">
            ·
          </span>
          <span className="whitespace-nowrap">
            {confidenceText(t, detail.confidence, detail.probability)}
          </span>
        </p>
      </div>
      <p
        className="m-0 font-reading text-base leading-snug [overflow-wrap:anywhere] [text-wrap:pretty]"
        data-relation-sentence={way}
        title={title}
      >
        {interpolateNodes(sentence.template, {
          title: quoted,
          subject: strong(t("notePage.card.thisNoteSubject")),
          object: quoted,
          word: sentence.linked ?? ""
        })}
      </p>
      {place.length > 0 ? (
        <div className="grid gap-0.5 rounded-md bg-soft px-3 py-2" data-go-to="">
          <span className="inline-flex items-center gap-1.5 text-xs text-secondary-foreground">
            <ArrowRight aria-hidden="true" className="size-3 text-muted-foreground" />
            {t("preview.card.goTo")}
          </span>
          <PlaceText
            t={t}
            path={place}
            className="text-sm font-semibold text-foreground [text-wrap:pretty]"
          />
        </div>
      ) : null}
      {noEvidence ? (
        <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
          {t("objectLink.relation.passagesNone")}
        </p>
      ) : (
        <div className="grid gap-2.5" data-relation-passages="">
          <Passage
            label={t("objectLink.relation.passage.there")}
            passage={ends.there}
            none={t("objectLink.relation.passage.thereNone")}
          />
          <Passage
            label={t("objectLink.relation.passage.here")}
            passage={ends.here}
            none={t("objectLink.relation.passage.hereNone")}
          />
        </div>
      )}
      {explanation ? (
        <div className="grid gap-1" data-relation-explanation="">
          <span className="text-xs font-medium text-muted-foreground">
            {explanationByline(t, detail.writer, now)}
          </span>
          <p
            title={explanation}
            className="m-0 text-sm leading-snug text-secondary-foreground [text-wrap:pretty]"
          >
            {clipAtWord(explanation, relationExplanationMax)}
          </p>
        </div>
      ) : null}
    </div>
  );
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
      <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2.5 text-xs text-secondary-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Kbd>↵</Kbd>
          {t("preview.card.keys.open")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Kbd>{t("preview.quickLook.keys.space")}</Kbd>
          {t("preview.card.keys.peek")}
        </span>
      </p>
    </div>
  );
}
