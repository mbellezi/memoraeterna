import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import type { Translator } from "@app/i18n";

import { interpolateNodes } from "../components/note-page/note-page-model";
import { StanceGlyph } from "../components/ui/glyphs";
import { Kbd } from "../components/ui/kbd";
import { sentenceCase } from "../components/viz/headline";
import { kind as kindScale, kindWord } from "../components/viz/scales";
import { cn } from "../lib/cn";
import { relationTypeView, stanceTextClass } from "../lib/relation-stance";
import { PlaceText } from "./PlaceText";
import {
  clipText,
  deciderKeys,
  relationQuoteMax,
  relationSentence,
  relationTitleMax,
  type EvidenceQuote,
  type RelationEvidence
} from "./relation-evidence";

/**
 * One body for a relation's evidence (design record §10.1, F6 T218): what kind of link it is (the
 * stance's glyph and word, the only hue), who decided and how sure, in words where it points, where
 * it goes, and the text each note rests on. The hover card of a link into a relation and the
 * evidence card of a note's row both draw it from a `RelationEvidence`, so their words are one.
 * Every quote and the explanation run the card's full inner width; the explanation is shown whole
 * (the card's own height cap scrolls it).
 */

/** One side's evidence: its label, then the passage in the reading face, or why there is none. */
function Passage({
  label,
  quote,
  none
}: {
  label: string;
  quote: EvidenceQuote | null;
  none: string;
}) {
  const rule = "m-0 border-l-2 pl-3 font-reading text-sm leading-snug italic";
  return (
    <div className="grid gap-1" data-passage={quote ? "kept" : "none"}>
      <span className="text-xs font-medium text-secondary-foreground">{label}</span>
      {quote ? (
        <>
          <blockquote
            dir="auto"
            {...(quote.lang ? { lang: quote.lang } : {})}
            title={quote.text}
            className={cn(rule, "border-border-strong text-foreground")}
          >
            {clipText(quote.text, relationQuoteMax)}
          </blockquote>
          {quote.meta ? (
            <span className="pl-3.5 text-xs text-secondary-foreground">{quote.meta}</span>
          ) : null}
        </>
      ) : (
        <p className={cn(rule, "border-dashed border-border text-secondary-foreground")}>{none}</p>
      )}
    </div>
  );
}

/**
 * The keys a relation card wears: Enter opens the other note beside. A link's card also says Space
 * peeks (the link carries the quick-look address); a row's button does not, so its card never
 * promises it.
 */
export function EvidenceKeys({
  t,
  peek = true,
  bare = false
}: {
  t: Translator;
  peek?: boolean;
  /** In the pinned bar of a row's card: no rule above it of its own. */
  bare?: boolean;
}) {
  return (
    <p
      className={cn(
        "m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary-foreground",
        !bare && "border-t border-border pt-2.5"
      )}
    >
      <span className="inline-flex items-center gap-1.5">
        <Kbd>↵</Kbd>
        {t("preview.card.keys.open")}
      </span>
      {peek ? (
        <span className="inline-flex items-center gap-1.5">
          <Kbd>{t("preview.quickLook.keys.space")}</Kbd>
          {t("preview.card.keys.peek")}
        </span>
      ) : null}
    </p>
  );
}

export function RelationEvidenceBody({
  t,
  evidence,
  renderExplanation
}: {
  t: Translator;
  evidence: RelationEvidence;
  /** Draws the explanation its own way (note references); absent, its plain text. */
  renderExplanation?: (text: string) => ReactNode;
}) {
  const view = relationTypeView(evidence.type);
  const scale = kindScale(view.stance);
  const sentence = relationSentence(t, evidence.type, evidence.way);
  const quoted = (
    <strong className="font-semibold">
      {t("notePage.card.quoted", {
        values: { text: clipText(evidence.otherTitle, relationTitleMax) }
      })}
    </strong>
  );
  const noEvidence = evidence.there === null && evidence.here === null;
  const place = (evidence.place ?? []).map((title) => ({ title }));
  const gardener = evidence.decider === "gardener" || evidence.decider === "gardenerSuggested";
  return (
    <div className="grid min-w-0 gap-3" data-relation-evidence="">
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
        <p
          className="m-0 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5"
          data-relation-decider=""
        >
          <span
            className="text-xs text-secondary-foreground"
            {...(gardener ? { title: t("home.gardener.tip") } : {})}
          >
            {t(deciderKeys[evidence.decider])}
          </span>
          {evidence.confidence ? (
            <>
              <span aria-hidden="true" className="text-xs text-muted-foreground">
                ·
              </span>
              <span className="text-sm font-medium whitespace-nowrap text-foreground">
                {evidence.confidence}
              </span>
            </>
          ) : null}
        </p>
      </div>
      <p
        className="m-0 font-reading text-base leading-snug [overflow-wrap:anywhere] [text-wrap:pretty]"
        data-relation-sentence={evidence.way}
        title={evidence.otherTitle}
      >
        {interpolateNodes(sentence.template, {
          title: quoted,
          kind: sentence.kind ?? ""
        })}
      </p>
      {evidence.directionNote ? (
        <p className="m-0 text-xs text-secondary-foreground">{evidence.directionNote}</p>
      ) : null}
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
            quote={evidence.there}
            none={t("objectLink.relation.passage.thereNone")}
          />
          <Passage
            label={t("objectLink.relation.passage.here")}
            quote={evidence.here}
            none={t("objectLink.relation.passage.hereNone")}
          />
        </div>
      )}
      {evidence.explanation ? (
        <div className="grid gap-1" data-relation-explanation="">
          {evidence.explanation.byline ? (
            <span className="text-xs font-medium text-secondary-foreground">
              {evidence.explanation.byline}
            </span>
          ) : null}
          <p dir="auto" className="m-0 text-sm leading-snug text-secondary-foreground">
            {renderExplanation
              ? renderExplanation(evidence.explanation.text)
              : evidence.explanation.text}
          </p>
        </div>
      ) : null}
    </div>
  );
}
