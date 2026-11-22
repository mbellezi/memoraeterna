import { Fragment, type Ref } from "react";
import { Undo2, X } from "lucide-react";
import { formatObjectAddress, type InboxItem, type InboxObject, type InboxVerb } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { ObjectKindGlyph, StanceGlyph } from "../ui/glyphs";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { structureConsequence } from "../viz/alluvial/alluvial-copy";
import { alluvialModel } from "../viz/alluvial/alluvial-model";
import { InboxDiff } from "./InboxDiff";
import { kindIcon, RiskMark, SampleTag } from "./inbox-marks";
import {
  ageText,
  confidenceText,
  excerptEnd,
  fitExcerpt,
  itemBody,
  itemHint,
  isSample,
  itemTitle,
  kindWords,
  objectName,
  probabilityOf,
  sampleConsequence,
  verbLabel
} from "./inbox-model";
import { isConnection, keyHint } from "./inbox-keys";
import { type InboxDiffLoad, type InboxItemAction, type InboxUndo } from "./inbox-state";
import { relationTypeView, stanceTextClass } from "../../lib/relation-stance";
import { useResolved } from "../../workspace/palette/use-resolved";
import { useFittedLines } from "../../workspace/destinations/fitted-lines";

/** The ID of the line that says what a verdict's verb stores (the button's description). */
const verdictLineId = (item: Pick<InboxItem, "kind" | "id">, verb: InboxVerb): string =>
  `${item.kind}-${item.id}-${verb}`.replace(/[^a-zA-Z0-9-]/gu, "");

/** An object the item names, as a small card that opens it. */
const objectCardClass = cn(
  "flex w-full min-w-0 items-start gap-2 rounded-lg border border-border bg-surface px-3 py-2",
  "text-left text-sm font-medium text-foreground hover:bg-soft",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
);

/**
 * A note of a connection: a taller card with what the note says (its own classes, never merged).
 * Nothing inside draws past its border: the excerpt's fitted lines are clipped by the card.
 */
const noteCardClass = cn(
  "flex h-full w-full min-w-0 flex-col items-start gap-1.5 overflow-hidden rounded-lg border border-border bg-surface px-3 py-3",
  "text-left text-sm font-medium text-foreground hover:bg-soft",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
);

export interface InboxDetailProps {
  t: Translator;
  item: InboxItem | null;
  action: InboxItemAction | undefined;
  diff: InboxDiffLoad | undefined;
  now: number;
  /** The region itself takes the focus on Enter from the list. */
  regionRef: Ref<HTMLElement>;
  onVerb: (verb: InboxVerb) => void;
  onOpenObject: (object: InboxObject) => void;
  onOpenSettings: () => void;
  /** Opens the calibration sample's setting (Ajustes › Avançado e diagnóstico); a sample's "why" line. */
  onOpenSampleSetting?: () => void;
  onRetryDiff: () => void;
}

/**
 * The selected item: what it is, which objects it names (each a button that opens it), the verbs it
 * offers with the key that carries each one, and, for a change that waits for review, what it
 * would change. A refusal stays beside the verbs, as text.
 */
export function InboxDetail({
  t,
  item,
  action,
  diff,
  now,
  regionRef,
  onVerb,
  onOpenObject,
  onOpenSettings,
  onOpenSampleSetting,
  onRetryDiff
}: InboxDetailProps) {
  if (!item)
    return (
      <section
        ref={regionRef}
        data-inbox-detail=""
        tabIndex={-1}
        aria-label={t("inbox.detail.empty")}
        className="flex min-h-0 flex-col justify-center rounded-lg border border-border bg-surface p-5 focus-visible:outline-2 focus-visible:outline-accent"
      >
        <p className="text-sm text-muted-foreground">{t("inbox.detail.empty")}</p>
      </section>
    );
  const Icon = kindIcon[item.kind];
  const hint = itemHint(t, item);
  const pending = action?.status === "pending";
  // A connection between two notes shows both notes as cards, with the relation between them
  // (design record §7.4), so the verdict can be judged by what each note says.
  const pairType =
    isConnection(item) &&
    item.objects.length === 2 &&
    item.objects.every((object) => object.kind === "note")
      ? typeof item.params.relationType === "string"
        ? item.params.relationType
        : "related"
      : null;
  // A suggestion's sentence, or the pair's cards, already name the relation: no line of its own.
  const relationType =
    item.kind !== "suggestion" && pairType === null && typeof item.params.relationType === "string"
      ? item.params.relationType
      : null;
  // A verdict on a connection offers keep and remove: neither is filled, because a verdict has no
  // safe default, and each says in a line what it stores (design record §7.4).
  const verdicts =
    isConnection(item) && item.actions.includes("apply") && item.actions.includes("dismiss");
  // A calibration sample has no relation yet (CALSAMP): Keep creates it, Remove keeps it out; a
  // contradiction says so of a contradiction.
  const sample = isSample(item.variant);
  // A structure change says what each verb does to the tree, from its own diff (T215 round 2).
  const structure =
    item.kind === "review" && diff?.status === "ready" && diff.diff.kind === "topic"
      ? structureConsequence(
          t,
          alluvialModel(diff.diff, { unnamed: t("topics.page.unnamed") }),
          diff.diff.summary.origin
        )
      : null;
  const verdictKeys: Partial<Record<InboxVerb, MessageKey>> = !verdicts
    ? {}
    : sample
      ? sampleConsequence(item.kind)
      : {
          apply: item.kind === "withdrawn" ? "inbox.consequence.restore" : "inbox.consequence.keep",
          dismiss: "inbox.consequence.remove"
        };
  const consequence: Partial<Record<InboxVerb, string>> = verdicts
    ? Object.fromEntries(Object.entries(verdictKeys).map(([verb, key]) => [verb, t(key)]))
    : (structure ?? {});
  return (
    <section
      ref={regionRef}
      data-inbox-detail=""
      tabIndex={-1}
      aria-label={itemTitle(t, item)}
      className="relative flex min-h-0 flex-col gap-4 overflow-y-auto rounded-lg border border-border bg-surface p-5 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <header className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {/* A sample wears its tag in place of a risk: it is not an item at risk (CALSAMP). */}
          {sample ? null : <RiskMark t={t} risk={item.risk} />}
          <span className="inline-flex items-center gap-1 text-xs text-secondary-foreground">
            <Icon className="size-3.5" aria-hidden="true" />
            {t(kindWords[item.kind])}
          </span>
          {sample ? (
            <SampleTag t={t} />
          ) : item.kind === "suggestion" ? (
            <span className="text-xs text-secondary-foreground">
              {confidenceText(t, probabilityOf(item), item.variant)}
            </span>
          ) : null}
          <span className="text-xs text-muted-foreground">{ageText(t, item.at, now)}</span>
        </div>
        <h2 className="m-0 mt-1 font-reading text-2xl font-semibold text-foreground [overflow-wrap:anywhere]">
          {itemTitle(t, item)}
        </h2>
        <p className="m-0 mt-1 max-w-(--measure) font-reading text-base text-secondary-foreground [overflow-wrap:anywhere] [text-wrap:pretty]">
          {itemBody(t, item)}
        </p>
        {hint && !verdicts ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
        {relationType ? (
          <p className="text-xs text-muted-foreground">
            {t("inbox.detail.connection", {
              values: { type: t(relationTypeView(relationType).wordKey) }
            })}
          </p>
        ) : null}
      </header>

      {item.objects.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold text-secondary-foreground">
            {t("inbox.detail.involves")}
          </h3>
          {pairType !== null ? (
            <NotePair
              t={t}
              objects={[item.objects[0]!, item.objects[1]!]}
              relationType={pairType}
              onOpenObject={onOpenObject}
            />
          ) : (
            <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
              {item.objects.map((object) => {
                const name = objectName(t, object);
                return (
                  <li key={`${object.kind}:${object.id}`} className="min-w-0">
                    <button
                      type="button"
                      aria-label={t("inbox.detail.open", { values: { name } })}
                      onClick={() => onOpenObject(object)}
                      className={objectCardClass}
                    >
                      <ObjectKindGlyph
                        kind={object.kind}
                        className="mt-0.5 shrink-0 text-muted-foreground"
                      />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      {/* The verbs side by side at the left, and, for a verdict, what each stores in a legend under
          them at the reading measure (gate U2): at any width they read as one block, never as a
          grid of their own beside the cards. */}
      <div className={cn("flex flex-col gap-2", (verdicts || structure) && "max-w-(--measure)")}>
        <div className="flex flex-wrap items-center gap-2">
          {item.actions.map((verb) => {
            const hint = keyHint(item, verb);
            const line = consequence[verb];
            return (
              <Fragment key={verb}>
                <Button
                  type="button"
                  variant={
                    !verdicts && (verb === "apply" || verb === "retry") ? "primary" : "secondary"
                  }
                  disabled={pending}
                  aria-keyshortcuts={hint?.shortcut}
                  aria-describedby={line ? verdictLineId(item, verb) : undefined}
                  onClick={() => onVerb(verb)}
                >
                  {pending && action.verb === verb
                    ? t("inbox.detail.working")
                    : verbLabel(t, item.kind, verb, item.variant)}
                  {hint ? (
                    <kbd
                      aria-hidden="true"
                      className="ml-1 rounded-sm border border-border-strong px-1 font-sans text-xs font-medium"
                    >
                      {hint.label}
                    </kbd>
                  ) : null}
                </Button>
              </Fragment>
            );
          })}
          {item.kind === "obsidian_conflict" ? (
            <Button type="button" variant="primary" onClick={onOpenSettings}>
              {t("inbox.detail.openSettings")}
            </Button>
          ) : null}
        </div>
        {verdicts || structure ? (
          <dl
            data-verdict-lines=""
            className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs"
          >
            {item.actions.map((verb) => {
              const line = consequence[verb];
              if (!line) return null;
              return (
                <Fragment key={verb}>
                  <dt className="font-medium text-secondary-foreground">
                    {verbLabel(t, item.kind, verb, item.variant)}
                  </dt>
                  <dd
                    id={verdictLineId(item, verb)}
                    className="m-0 text-muted-foreground [text-wrap:pretty]"
                  >
                    {line}
                  </dd>
                </Fragment>
              );
            })}
          </dl>
        ) : null}
      </div>
      {action?.status === "refused" ? (
        <p role="alert" className="text-xs text-danger">
          {t(action.message, action.params ? { values: action.params } : undefined)}
        </p>
      ) : null}
      {sample ? <SampleWhy t={t} onOpen={onOpenSampleSetting} /> : null}

      {item.changeSet ? (
        <InboxDiff
          t={t}
          load={diff}
          onRetry={onRetryDiff}
          onOpenTopic={(id) => onOpenObject({ kind: "topic", id, title: null })}
        />
      ) : null}
    </section>
  );
}

/** Stands for the place's link inside the translated sentence, which is split around it. */
const placeMark = "\u0001";

/**
 * Why a calibration sample is in the Inbox, at the foot of its detail: the setting that is on, and
 * where it lives as a link that opens it there (`memora://settings/advanced#…`).
 */
function SampleWhy({ t, onOpen }: { t: Translator; onOpen: (() => void) | undefined }) {
  const place = `${t("settingsShell.title")} › ${t("settingsShell.sections.advanced.name")}`;
  const [before = "", after = ""] = t("inbox.detail.sampleWhy", {
    values: { place: placeMark }
  }).split(placeMark);
  return (
    <p
      data-sample-why=""
      className="m-0 mt-auto max-w-(--measure) border-t border-border pt-3 text-xs text-muted-foreground [text-wrap:pretty]"
    >
      {before}
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="rounded-sm text-left text-accent underline underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {place}
        </button>
      ) : (
        place
      )}
      {after}
    </p>
  );
}

/**
 * A note's excerpt on at most three lines, cut after a whole word with the one ending of
 * `excerptEnd` (gate U2: the CSS clamp ended "Posteriormente,…" here and "memória …" there). Until
 * its width is known it is the plain clamp; the whole text stays for a screen reader. The box is
 * stretched to the card's width (the card's column aligns its items to the start): sized by its own
 * nowrap lines, it grew with them and the fit measured the grown width (gate U2, 11-18).
 */
export function Excerpt({ text }: { text: string }) {
  const { box, lines } = useFittedLines(text, (measure, width) => fitExcerpt(text, measure, width));
  return (
    <span
      ref={box}
      data-excerpt=""
      className={cn(
        "block w-full min-w-0 self-stretch overflow-hidden font-reading text-sm font-normal text-secondary-foreground",
        lines === null && "line-clamp-3 [overflow-wrap:anywhere]"
      )}
    >
      {lines === null ? (
        excerptEnd(text)
      ) : (
        <>
          <span aria-hidden="true">
            {lines.map((line, at) => (
              <span key={at} className="block overflow-hidden text-ellipsis whitespace-nowrap">
                {line}
              </span>
            ))}
          </span>
          <span className="sr-only">{text}</span>
        </>
      )}
    </span>
  );
}

/**
 * Two notes a connection joins, side by side with the relation's glyph and word between them: each
 * card gives the note's title, what it says (its preview, in reading type) and where it sits, and
 * opens the note. What the read cannot give stays out; the title alone is never wrong.
 */
function NotePair({
  t,
  objects,
  relationType,
  onOpenObject
}: {
  t: Translator;
  objects: readonly [InboxObject, InboxObject];
  relationType: string;
  onOpenObject: (object: InboxObject) => void;
}) {
  const addresses = objects.map((object) =>
    formatObjectAddress({ kind: object.kind, id: object.id })
  );
  const resolved = useResolved(addresses);
  const relation = relationTypeView(relationType);
  const card = (object: InboxObject, address: string) => {
    const name = objectName(t, object);
    const read = resolved.get(address);
    const place = read?.path?.at(-1)?.title ?? null;
    return (
      <button
        type="button"
        aria-label={t("inbox.detail.open", { values: { name } })}
        onClick={() => onOpenObject(object)}
        className={noteCardClass}
      >
        <span className="flex min-w-0 items-start gap-2">
          <ObjectKindGlyph kind={object.kind} className="mt-0.5 shrink-0 text-object-note" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
        </span>
        {read?.preview ? <Excerpt text={read.preview} /> : null}
        {place ? (
          <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">
            {place}
          </span>
        ) : null}
      </button>
    );
  };
  return (
    <div className="grid items-stretch gap-2 min-[1180px]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      {card(objects[0], addresses[0]!)}
      <p
        className={cn(
          "m-0 inline-flex items-center gap-1.5 self-center justify-self-center text-xs font-medium",
          stanceTextClass[relation.stance]
        )}
      >
        <StanceGlyph stance={relation.stance} size={14} />
        {t(relation.wordKey)}
      </p>
      {card(objects[1], addresses[1]!)}
    </div>
  );
}

/** The last verb that can be taken back: always reachable, until the next verb replaces it. */
export function UndoBanner({
  t,
  undo,
  onUndo,
  onHide
}: {
  t: Translator;
  undo: InboxUndo;
  onUndo: () => void;
  onHide: () => void;
}) {
  const pending = undo.status === "pending";
  return (
    <div
      role="status"
      data-inbox-undo-banner=""
      className="flex flex-wrap items-center gap-2 rounded-md border border-border-strong bg-soft px-3 py-2 text-sm text-foreground"
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {t(undo.message, { values: undo.params })}
      </span>
      <Button type="button" disabled={pending} aria-keyshortcuts="U" onClick={onUndo}>
        <Undo2 aria-hidden="true" />
        {pending ? t("inbox.detail.working") : t("inbox.undo.action")}
        <span className="text-muted-foreground">{t("inbox.undo.hint")}</span>
      </Button>
      <Button type="button" variant="ghost" aria-label={t("inbox.undo.hide")} onClick={onHide}>
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
