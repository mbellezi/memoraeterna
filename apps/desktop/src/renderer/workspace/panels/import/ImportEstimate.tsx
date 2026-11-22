import { useEffect, useState } from "react";
import { CircleDollarSign, CircleHelp, Info, Laptop, Minus } from "lucide-react";
import type { ProcessingPlanRequest } from "@app/domain";
import type { Translator } from "@app/i18n";

import {
  costLine,
  loadImportEstimate,
  type ChipState,
  type ChunkBasis,
  type CostKind,
  type EstimateApi
} from "../../../components/onboarding/import-estimate";
import { RunningRing, SolidTriangle } from "../../../components/ui/solid-glyphs";
import { cn } from "../../../lib/cn";
import { planUsesModels } from "../../add/plan-options";

const productApi = (): EstimateApi => window.app.budget;

/** The size of a file nobody has read yet (the options sheet opens before a choice). */
export const unknownBasis: ChunkBasis = { kind: "unknown" };

/**
 * Where the line sits: a `row` on the confirmation, in the glyph column of the duplicate answer
 * above it (14 px type, 16 px glyph); a `caption` in the options sheet, at the size of the mode
 * cards' captions.
 */
export type EstimateVariant = "row" | "caption";

const rowClass: Record<EstimateVariant, string> = {
  row: "text-sm",
  // Two lines of the caption's size are always kept, so a state that wraps does not move what is
  // under it ("Personalizar etapas").
  caption: "min-h-10 text-xs leading-5"
};

type Glyph = "money" | "minus" | "laptop" | "info" | "help" | "ring" | "attention";

/**
 * How loud a line is: the lines that speak of spending money take the primary ink, the no-cost and
 * the waiting ones the secondary; the one line where money can be spent with no number shown first
 * adds the warning glyph (never the danger colour).
 */
type Tone = "money" | "quiet";

const glyphOfKind: Record<CostKind, Glyph> = {
  metered: "money",
  // Nothing owed: a short dash, not a check (the duplicate answer above has one) and not a coin.
  subscription: "minus",
  searchable: "minus",
  storeOnly: "minus",
  local: "laptop",
  noModel: "info"
};

function GlyphMark({ glyph, variant }: { glyph: Glyph; variant: EstimateVariant }) {
  const size = variant === "row" ? "size-4" : "size-3.5";
  return (
    <span
      data-glyph={glyph}
      aria-hidden="true"
      className={cn("inline-flex shrink-0", variant === "row" ? "mt-0.5" : "mt-1")}
    >
      {glyph === "money" ? (
        <CircleDollarSign className={size} />
      ) : glyph === "minus" ? (
        <Minus className={size} />
      ) : glyph === "laptop" ? (
        <Laptop className={size} />
      ) : glyph === "info" ? (
        <Info className={size} />
      ) : glyph === "help" ? (
        <CircleHelp className={size} />
      ) : glyph === "attention" ? (
        <SolidTriangle className="text-warning" />
      ) : (
        <RunningRing className={cn("mx-0.5", variant === "row" && "mt-0.5")} />
      )}
    </span>
  );
}

function Line({
  t,
  variant,
  glyph,
  tone = "quiet",
  text,
  emphasis,
  action,
  state
}: {
  t: Translator;
  variant: EstimateVariant;
  /** No glyph: the composer's line says "no cost" in words, a lone dash before it says nothing. */
  glyph: Glyph | null;
  tone?: Tone;
  text: string;
  /** The phrase of `text` set heavier (the amount). */
  emphasis?: string;
  action?: { label: string; onPress: () => void };
  state: string;
}) {
  // An action follows after a middle dot: the sentence's own full stop would be a double.
  const sentence = action ? text.replace(/\.$/u, "") : text;
  const at = emphasis ? sentence.indexOf(emphasis) : -1;
  return (
    <section
      aria-label={t("import.cost.title")}
      data-cost={state}
      data-tone={tone}
      className={cn(
        "m-0 flex items-start gap-2 [text-wrap:pretty]",
        tone === "money" ? "text-foreground" : "text-secondary-foreground",
        rowClass[variant]
      )}
    >
      {glyph ? <GlyphMark glyph={glyph} variant={variant} /> : null}
      <div className="min-w-0 flex-1">
        <span role="status" aria-live="polite">
          {emphasis && at >= 0 ? (
            <>
              {sentence.slice(0, at)}
              <span className="font-medium text-foreground">{emphasis}</span>
              {sentence.slice(at + emphasis.length)}
            </>
          ) : (
            sentence
          )}
        </span>
        {action ? (
          <>
            <span aria-hidden="true">{"\u00a0· "}</span>
            {/* A link inside the sentence: the shared button's height would add a line's worth. */}
            <button
              type="button"
              onClick={action.onPress}
              className="inline rounded-sm text-accent underline-offset-2 hover:text-accent-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {action.label}
            </button>
          </>
        ) : null}
      </div>
    </section>
  );
}

/**
 * What the import plan costs on the route that writes (F4 D14, owner question 33), in one
 * vocabulary: "custo". A quiet line under the choice it describes, never a banner: it follows the
 * plan and the size of the source, reads once per change and says so while it waits. A failed read
 * is not a failed import: the line says so and offers another try, and the save never waits for it.
 * Storing alone calls no model and says that. The computation is the first run's
 * (`components/onboarding/import-estimate.ts`); the words are the import's (`import.cost.*`).
 */
export function ImportEstimate({
  t,
  plan,
  basis,
  variant,
  review,
  model,
  onPaid,
  onOpenAiSettings,
  note = false,
  subject = "note",
  api = productApi
}: {
  t: Translator;
  plan: ProcessingPlanRequest;
  basis: ChunkBasis;
  variant: EstimateVariant;
  /** The composer's line: it speaks of "esta nota", not "esta importação", and drops the dash. */
  note?: boolean;
  /** What the composer's line names: "esta nota", or "este texto" for a book's part (B9). */
  subject?: "note" | "text";
  /**
   * "Revisar a estrutura antes de importar", for the options sheet: a priced route with no file read
   * yet says whether the person sees the amount before importing.
   */
  review?: boolean;
  /** The writing model's name as Settings shows it; left out, the lines say "this model". */
  model?: string | null;
  /** Told whether the line is for a priced route (the review's checkbox says it shows the cost). */
  onPaid?: (paid: boolean) => void;
  /** Opens Settings › IA, offered when no writing model is ready. */
  onOpenAiSettings?: () => void;
  api?: () => EstimateApi;
}) {
  return planUsesModels(plan) ? (
    <EstimateLine
      t={t}
      plan={plan}
      basis={basis}
      variant={variant}
      note={note}
      subject={subject}
      api={api}
      {...(review === undefined ? {} : { review })}
      {...(model ? { model } : {})}
      {...(onPaid ? { onPaid } : {})}
      {...(onOpenAiSettings ? { onOpenAiSettings } : {})}
    />
  ) : (
    <StoreOnlyLine t={t} variant={variant} note={note} {...(onPaid ? { onPaid } : {})} />
  );
}

/** The composer's no-cost lines carry no glyph (a dash there reads as a stray mark). */
const shownGlyph = (glyph: Glyph, note: boolean): Glyph | null =>
  note && glyph === "minus" ? null : glyph;

function StoreOnlyLine({
  t,
  variant,
  note,
  onPaid
}: {
  t: Translator;
  variant: EstimateVariant;
  note: boolean;
  onPaid?: (paid: boolean) => void;
}) {
  useEffect(() => onPaid?.(false), [onPaid]);
  return (
    <Line
      t={t}
      variant={variant}
      glyph={shownGlyph(glyphOfKind.storeOnly, note)}
      text={t("import.cost.storeOnly")}
      state="storeOnly"
    />
  );
}

/** The subscription's line in the composer: the note (or a part's text) is what uses it (B5). */
const noteSubscription = {
  note: "import.composer.costSubscription",
  text: "import.composer.costSubscriptionText"
} as const;

function EstimateLine({
  t,
  plan,
  basis,
  variant,
  review,
  model,
  onPaid,
  onOpenAiSettings,
  note,
  subject,
  api
}: {
  t: Translator;
  plan: ProcessingPlanRequest;
  basis: ChunkBasis;
  variant: EstimateVariant;
  note: boolean;
  subject: "note" | "text";
  review?: boolean;
  model?: string;
  onPaid?: (paid: boolean) => void;
  onOpenAiSettings?: () => void;
  api: () => EstimateApi;
}) {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; state: ChipState } | null>(null);
  const chunks = basis.kind === "unknown" ? 0 : basis.chunks;
  const stages = plan.requestedStages.join(",");
  const key = `${attempt}|${basis.kind}|${chunks}|${plan.preset}|${stages}`;
  useEffect(() => {
    let live = true;
    void loadImportEstimate(api(), plan, basis).then((state) => {
      if (live) setAnswer({ key, state });
    });
    return () => {
      live = false;
    };
    // One read per key: a new object of the same plan and size is not a new question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key]);
  const state: ChipState = answer?.key === key ? answer.state : { status: "loading" };
  const line =
    state.status === "ready" ? costLine(state.reading, basis, t.locale, review, model) : null;
  const paid = state.status === "loading" ? null : line?.kind === "metered";
  useEffect(() => {
    if (paid !== null) onPaid?.(paid);
  }, [paid, onPaid]);

  if (state.status === "loading")
    return (
      <Line t={t} variant={variant} glyph="ring" text={t("import.cost.loading")} state="loading" />
    );
  if (state.status === "error" || !line)
    return (
      <Line
        t={t}
        variant={variant}
        glyph="help"
        text={t("import.cost.error")}
        action={{ label: t("import.cost.retry"), onPress: () => setAttempt((n) => n + 1) }}
        state="error"
      />
    );
  const figure = line.figure
    ? t(line.figure.key, { values: { amount: line.figure.amount } })
    : null;
  return (
    <Line
      t={t}
      variant={variant}
      glyph={line.attention ? "attention" : shownGlyph(glyphOfKind[line.kind], note)}
      tone={line.kind === "metered" ? "money" : "quiet"}
      text={t(
        note && line.key === "import.cost.subscription" ? noteSubscription[subject] : line.key,
        {
          values: {
            ...line.values,
            ...(figure ? { figure } : {})
          }
        }
      )}
      {...(figure ? { emphasis: figure } : {})}
      state={line.attention ? "meteredAttention" : line.kind}
      {...(line.kind === "noModel" && onOpenAiSettings
        ? { action: { label: t("import.cost.noModelAction"), onPress: onOpenAiSettings } }
        : {})}
    />
  );
}
