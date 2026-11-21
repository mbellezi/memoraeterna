import { useEffect, useState } from "react";
import type { ProcessingPlanRequest } from "@app/domain";
import type { Translator } from "@app/i18n";

import {
  loadImportEstimate,
  type ChipState,
  type ChunkBasis,
  type EstimateApi
} from "../../../components/onboarding/import-estimate";
import { Button } from "../../../components/ui/button";
import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import { planUsesModels } from "../../add/plan-options";

const productApi = (): EstimateApi => window.app.budget;

/** The size of a file nobody has read yet (the options sheet opens before a choice). */
export const unknownBasis: ChunkBasis = { kind: "unknown" };

/**
 * What the import plan costs on the route that writes (F4 D14, owner question 33): the money for a
 * priced model, "not metered" for a subscription, nothing for a model on this computer. A quiet
 * line under the choice it describes, never a banner: it follows the plan and the size of the
 * source, reads once per change and says so while it waits, and a failed read can be tried again
 * and never stops the import. Storing alone calls no model, so it says nothing at all. The words
 * and the computation are the first run's (`components/onboarding/import-estimate.ts`).
 */
export function ImportEstimate({
  t,
  plan,
  basis,
  api = productApi
}: {
  t: Translator;
  plan: ProcessingPlanRequest;
  basis: ChunkBasis;
  api?: () => EstimateApi;
}) {
  return planUsesModels(plan) ? <EstimateLine t={t} plan={plan} basis={basis} api={api} /> : null;
}

function EstimateLine({
  t,
  plan,
  basis,
  api
}: {
  t: Translator;
  plan: ProcessingPlanRequest;
  basis: ChunkBasis;
  api: () => EstimateApi;
}) {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; state: ChipState } | null>(null);
  const chunks = basis.kind === "unknown" ? 0 : basis.chunks;
  const stages = plan.requestedStages.join(",");
  const key = `${attempt}|${t.locale}|${basis.kind}|${chunks}|${plan.preset}|${stages}`;
  useEffect(() => {
    let live = true;
    void loadImportEstimate(api(), plan, basis, t.locale).then((state) => {
      if (live) setAnswer({ key, state });
    });
    return () => {
      live = false;
    };
    // One read per key: a new object of the same plan and size is not a new question.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, key]);
  const state: ChipState = answer?.key === key ? answer.state : { status: "loading" };

  return (
    <section
      aria-label={t("onboarding.estimate.title")}
      className="flex flex-wrap items-center gap-x-2 text-xs leading-5 text-secondary-foreground"
    >
      <div className="grid min-w-0 gap-0.5" role="status" aria-live="polite">
        {state.status === "loading" ? (
          <p className="m-0">{t("onboarding.estimate.loading")}</p>
        ) : state.status === "error" ? (
          <p className="m-0 flex items-center gap-1.5">
            <SolidTriangle className="text-danger" />
            {t("onboarding.estimate.error")}
          </p>
        ) : (
          state.lines.map((line) => (
            <p key={line.key} className="m-0">
              {t(line.key, line.values ? { values: line.values } : undefined)}
            </p>
          ))
        )}
      </div>
      {state.status === "error" ? (
        <Button type="button" variant="link" size="sm" onClick={() => setAttempt((n) => n + 1)}>
          {t("onboarding.estimate.retry")}
        </Button>
      ) : null}
    </section>
  );
}
