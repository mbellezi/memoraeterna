import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import {
  resolveProcessingPlan,
  type ProcessingPlanRequest,
  type ProcessingStage
} from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import { importModes, modeCopy, planOfMode, type ImportMode } from "../../add/add-model";
import { optionalStages, planWithStageToggled } from "../../add/plan-options";
import { SectionLabel } from "./page-parts";
import { Checkbox, ConfirmDialog, Disclosure, RadioGroup, RadioGroupItem } from "./primitives";

interface SavedPlan {
  id: string;
  name: string;
  requestedStages: ProcessingStage[];
}

/** The most plans "Planos salvos" holds (the settings schema's bound). */
const maxSavedPlans = 50;

/**
 * "Mais opções de importação" (frames 1d and 1e): each group says its scope. The mode and the
 * review stay for the next imports; the destination and custom stages are for this import only.
 * Removing a saved plan asks in the confirm dialog (it replaces the old `window.confirm`).
 */
export function MoreOptions({
  t,
  mode,
  writerRouteReady,
  onMode,
  reviewStructure,
  onReviewStructure,
  customPlan,
  onCustomPlan,
  portal = true,
  initialCustomizeOpen = false
}: {
  t: Translator;
  mode: ImportMode;
  writerRouteReady: boolean | null;
  onMode: (mode: ImportMode) => void;
  reviewStructure: boolean;
  onReviewStructure: (value: boolean) => void;
  /** Stages chosen by hand for this import, or null to follow the mode. */
  customPlan: ProcessingPlanRequest | null;
  onCustomPlan: (plan: ProcessingPlanRequest | null) => void;
  portal?: boolean;
  /** A screen or a test opens "Personalizar etapas" (frame 1e). */
  initialCustomizeOpen?: boolean;
}) {
  const readiness =
    writerRouteReady === null
      ? ({ status: "loading" } as const)
      : ({ status: "ready", writer: writerRouteReady } as const);
  const plan = customPlan ?? planOfMode(mode);
  const effective = resolveProcessingPlan(plan).effectiveStages;
  const [saved, setSaved] = useState<SavedPlan[]>([]);
  const [savedState, setSavedState] = useState<"loading" | "ready" | "error">("loading");
  const [name, setName] = useState("");
  const [removing, setRemoving] = useState<SavedPlan | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    window.app.settings
      .getApp()
      .then((settings) => {
        if (!live) return;
        setSaved(settings.processingPresets ?? []);
        setSavedState("ready");
      })
      .catch(() => live && setSavedState("error"));
    return () => {
      live = false;
    };
  }, []);

  async function store(next: SavedPlan[]): Promise<string | null> {
    try {
      const settings = await window.app.settings.updateApp({ processingPresets: next });
      setSaved(settings.processingPresets ?? []);
      return null;
    } catch {
      return t("import.options.plansFailed");
    }
  }

  async function saveCurrent() {
    setBusy(true);
    const failure = await store([
      ...saved,
      {
        id: crypto.randomUUID(),
        name: name.trim(),
        requestedStages: resolveProcessingPlan(plan).requestedStages
      }
    ]);
    if (failure === null) setName("");
    else setSavedState("error");
    setBusy(false);
  }

  return (
    <div className="grid gap-6">
      <section className="grid gap-2.5" aria-labelledby="options-mode">
        <p className="m-0 flex flex-wrap items-baseline gap-x-2">
          <SectionLabel id="options-mode">{t("import.options.modeTitle")}</SectionLabel>
          <span className="text-xs text-secondary-foreground">
            {t("import.options.keptForNext")}
          </span>
        </p>
        <RadioGroup
          aria-labelledby="options-mode"
          value={customPlan ? "" : mode}
          onValueChange={(value) => {
            onCustomPlan(null);
            onMode(value as ImportMode);
          }}
          className="gap-0.5"
        >
          {importModes.map((item) => {
            const copy = modeCopy(item, readiness);
            const id = `options-mode-${item}`;
            return (
              <div
                key={item}
                className="flex items-start gap-3 rounded-md px-2 py-1.5 hover:bg-surface-hover"
              >
                <RadioGroupItem id={id} value={item} className="mt-0.5" />
                <label htmlFor={id} className="grid min-w-0 cursor-pointer gap-0.5">
                  <span className="text-sm font-medium text-foreground">{t(copy.name)}</span>
                  <span className="text-xs leading-5 text-secondary-foreground">
                    {t(copy.hint)}
                  </span>
                </label>
              </div>
            );
          })}
        </RadioGroup>
      </section>

      <section className="grid gap-2.5" aria-labelledby="options-structure">
        <p className="m-0 flex flex-wrap items-baseline gap-x-2">
          <SectionLabel id="options-structure">{t("import.options.structureTitle")}</SectionLabel>
          <span className="text-xs text-secondary-foreground">
            {t("import.options.keptForNext")}
          </span>
        </p>
        <div className="flex items-start gap-3 px-2">
          <Checkbox
            id="options-review"
            checked={reviewStructure}
            onCheckedChange={(checked) => onReviewStructure(checked === true)}
            className="mt-0.5"
          />
          <label htmlFor="options-review" className="grid min-w-0 cursor-pointer gap-0.5">
            <span className="text-sm font-medium text-foreground">
              {t("import.options.reviewStructure")}
            </span>
            <span className="text-xs leading-5 text-secondary-foreground">
              {t("import.options.reviewStructureHint")}
            </span>
          </label>
        </div>
      </section>

      <section className="grid gap-2" aria-labelledby="options-destination">
        <p className="m-0 flex flex-wrap items-baseline gap-x-2">
          <SectionLabel id="options-destination">
            {t("import.options.destinationTitle")}
          </SectionLabel>
          <span className="text-xs text-secondary-foreground">
            {t("import.options.thisImportOnly")}
          </span>
        </p>
        <p className="m-0 px-2 text-sm text-foreground">{t("import.options.destinationNew")}</p>
      </section>

      <Disclosure
        summary={t("import.options.customize")}
        detail={
          customPlan
            ? t("import.options.stageCount", { values: { count: effective.length } })
            : undefined
        }
        defaultOpen={initialCustomizeOpen || customPlan !== null}
      >
        <div className="mt-3 grid gap-4">
          <fieldset className="m-0 grid gap-1 border-0 p-0">
            <legend className="sr-only">{t("import.options.customize")}</legend>
            {optionalStages.map((stage) => {
              const id = `options-stage-${stage}`;
              return (
                <div key={stage} className="flex items-center gap-3 px-2 py-1">
                  <Checkbox
                    id={id}
                    checked={effective.includes(stage)}
                    onCheckedChange={() => onCustomPlan(planWithStageToggled(plan, stage))}
                  />
                  <label htmlFor={id} className="cursor-pointer text-sm text-foreground">
                    {t(`import.options.stages.${stage}` as MessageKey)}
                  </label>
                </div>
              );
            })}
          </fieldset>
          <section className="grid gap-2" aria-labelledby="options-plans">
            <SectionLabel id="options-plans">{t("import.options.savedPlans")}</SectionLabel>
            {savedState === "error" ? (
              <p role="alert" className="m-0 flex items-start gap-2 text-sm text-foreground">
                <SolidTriangle className="mt-0.5 text-danger" />
                {t("import.options.plansFailed")}
              </p>
            ) : saved.length === 0 && savedState === "ready" ? (
              <p className="m-0 text-sm text-secondary-foreground">
                {t("import.options.noSavedPlans")}
              </p>
            ) : null}
            <ul className="m-0 grid list-none gap-1 p-0">
              {saved.map((item) => (
                <li key={item.id} className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    className="min-w-0 flex-1 justify-start text-sm text-foreground"
                    onClick={() =>
                      onCustomPlan({
                        ...plan,
                        preset: "custom",
                        requestedStages: item.requestedStages
                      })
                    }
                  >
                    {item.name}
                  </Button>
                  <Button
                    variant="ghost"
                    aria-label={t("import.options.removePlanNamed", {
                      values: { name: item.name }
                    })}
                    onClick={() => setRemoving(item)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2">
              <Input
                aria-label={t("import.options.planName")}
                placeholder={t("import.options.planName")}
                value={name}
                maxLength={100}
                className="h-9 text-sm"
                onChange={(event) => setName(event.target.value)}
              />
              <Button
                variant="secondary"
                disabled={busy || !name.trim() || saved.length >= maxSavedPlans}
                onClick={() => void saveCurrent()}
              >
                {t("import.options.savePlan")}
              </Button>
            </div>
          </section>
        </div>
      </Disclosure>

      <p className="m-0 text-xs leading-5 text-secondary-foreground">
        {t("import.options.footnote")}
      </p>

      <ConfirmDialog
        t={t}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("import.options.removePlanTitle", { values: { name: removing?.name ?? "" } })}
        description={t("import.options.removePlanBody")}
        confirmLabel={t("import.options.removePlan")}
        danger
        portal={portal}
        onConfirm={() =>
          removing ? store(saved.filter((item) => item.id !== removing.id)) : Promise.resolve(null)
        }
      />
    </div>
  );
}
