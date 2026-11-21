import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import {
  resolveProcessingPlan,
  type ProcessingPlanRequest,
  type ProcessingStage
} from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import {
  importModes,
  modeCopy,
  modeHintKey,
  planOfMode,
  type ImportMode
} from "../../add/add-model";
import { optionalStages, planWithStageToggled } from "../../add/plan-options";
import { QuietTag, SectionLabel } from "./page-parts";
import { Checkbox, ConfirmDialog, Disclosure, RadioGroup, RadioGroupItem } from "./primitives";

interface SavedPlan {
  id: string;
  name: string;
  requestedStages: ProcessingStage[];
}

/** The most plans "Planos salvos" holds (the settings schema's bound). */
const maxSavedPlans = 50;

/** A group's label and how long its choice lasts ("· fica para as próximas"). */
function GroupHead({ id, title, scope }: { id: string; title: string; scope: string }) {
  return (
    <p className="m-0 flex flex-wrap items-baseline gap-x-2">
      <SectionLabel id={id}>{title}</SectionLabel>
      <span className="text-xs text-secondary-foreground">{scope}</span>
    </p>
  );
}

/** A radio choice drawn as a card (frame 1d): the selected one carries the accent's border and fill. */
function OptionCard({
  id,
  value,
  selected,
  name,
  hint,
  tag = null
}: {
  id: string;
  value: string;
  selected: boolean;
  name: string;
  hint: string;
  tag?: string | null;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors",
        selected ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-hover"
      )}
    >
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <span className="grid min-w-0 gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium text-foreground">
          {name}
          {tag ? <QuietTag>{tag}</QuietTag> : null}
        </span>
        <span className="text-xs leading-5 text-secondary-foreground">{hint}</span>
      </span>
    </label>
  );
}

/**
 * "Mais opções de importação" (frames 1d and 1e): each group says its scope. The mode and the
 * review stay for the next imports; the destination and custom stages are for this import only.
 * "Personalizar etapas" sits under the modes it adjusts and always says how many stages the plan
 * runs. Removing a saved plan asks in the confirm dialog (it replaces the old `window.confirm`).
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
        <GroupHead
          id="options-mode"
          title={t("import.options.modeTitle")}
          scope={t("import.options.keptForNext")}
        />
        <RadioGroup
          aria-labelledby="options-mode"
          value={customPlan ? "" : mode}
          onValueChange={(value) => {
            onCustomPlan(null);
            onMode(value as ImportMode);
          }}
          className="gap-1.5"
        >
          {importModes.map((item) => (
            <OptionCard
              key={item}
              id={`options-mode-${item}`}
              value={item}
              selected={!customPlan && mode === item}
              name={t(modeCopy(item, readiness).name)}
              hint={t(modeHintKey(item))}
              tag={
                item === "secondBrain" && readiness.status === "ready"
                  ? t(readiness.writer ? "import.options.recommended" : "import.options.needsModel")
                  : null
              }
            />
          ))}
        </RadioGroup>
        <Disclosure
          summary={t("import.options.customize")}
          detail={t("import.options.stagesInPlan", { values: { count: effective.length } })}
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
      </section>

      <section className="grid gap-2.5" aria-labelledby="options-structure">
        <GroupHead
          id="options-structure"
          title={t("import.options.structureTitle")}
          scope={t("import.options.keptForNext")}
        />
        <div className="flex items-start gap-3 px-1">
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

      <section className="grid gap-2.5" aria-labelledby="options-destination">
        <GroupHead
          id="options-destination"
          title={t("import.options.destinationTitle")}
          scope={t("import.options.thisImportOnly")}
        />
        {/* One destination until the "Dentro de um livro…" picker lands (notes.md: D47, T237-T241). */}
        <RadioGroup aria-labelledby="options-destination" value="new" onValueChange={() => {}}>
          <OptionCard
            id="options-destination-new"
            value="new"
            selected
            name={t("import.options.destinationNewName")}
            hint={t("import.options.destinationNewHint")}
          />
        </RadioGroup>
      </section>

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
