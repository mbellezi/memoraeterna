import { useEffect, useState } from "react";
import { CircleCheck, CircleHelp, CircleDollarSign, Info, Laptop } from "lucide-react";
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
import { RunningRing } from "../../../components/ui/solid-glyphs";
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

type Glyph = "money" | "check" | "laptop" | "info" | "help" | "ring";

const glyphOfKind: Record<CostKind, Glyph> = {
  metered: "money",
  subscription: "check",
  searchable: "check",
  storeOnly: "check",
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
      ) : glyph === "check" ? (
        <CircleCheck className={size} />
      ) : glyph === "laptop" ? (
        <Laptop className={size} />
      ) : glyph === "info" ? (
        <Info className={size} />
      ) : glyph === "help" ? (
        <CircleHelp className={size} />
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
  text,
  action,
  state
}: {
  t: Translator;
  variant: EstimateVariant;
  glyph: Glyph;
  text: string;
  action?: { label: string; onPress: () => void };
  state: string;
}) {
  return (
    <section
      aria-label={t("import.cost.title")}
      data-cost={state}
      className={cn(
        "m-0 flex items-start gap-2 text-secondary-foreground [text-wrap:pretty]",
        rowClass[variant]
      )}
    >
      <GlyphMark glyph={glyph} variant={variant} />
      <div className="min-w-0 flex-1">
        <span role="status" aria-live="polite">
          {text}
        </span>
        {action ? (
          <>
            {" "}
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
  onOpenAiSettings,
  api = productApi
}: {
  t: Translator;
  plan: ProcessingPlanRequest;
  basis: ChunkBasis;
  variant: EstimateVariant;
  /**
   * "Revisar a estrutura antes de importar", for the options sheet: a priced route with no file read
   * yet says whether the review will show the amount.
   */
  review?: boolean;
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
      api={api}
      {...(review === undefined ? {} : { review })}
      {...(onOpenAiSettings ? { onOpenAiSettings } : {})}
    />
  ) : (
    <Line
      t={t}
      variant={variant}
      glyph={glyphOfKind.storeOnly}
      text={t("import.cost.storeOnly")}
      state="storeOnly"
    />
  );
}

function EstimateLine({
  t,
  plan,
  basis,
  variant,
  review,
  onOpenAiSettings,
  api
}: {
  t: Translator;
  plan: ProcessingPlanRequest;
  basis: ChunkBasis;
  variant: EstimateVariant;
  review?: boolean;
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

  if (state.status === "loading")
    return (
      <Line t={t} variant={variant} glyph="ring" text={t("import.cost.loading")} state="loading" />
    );
  if (state.status === "error")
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
  const line = costLine(state.reading, basis, t.locale, review);
  return (
    <Line
      t={t}
      variant={variant}
      glyph={glyphOfKind[line.kind]}
      text={t(line.key, line.values ? { values: line.values } : undefined)}
      state={line.kind}
      {...(line.kind === "noModel" && onOpenAiSettings
        ? { action: { label: t("import.cost.noModelAction"), onPress: onOpenAiSettings } }
        : {})}
    />
  );
}
