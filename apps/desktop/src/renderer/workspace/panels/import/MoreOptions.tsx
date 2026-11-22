import { useEffect, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import {
  resolveProcessingPlan,
  type ProcessingPlanRequest,
  type ProcessingStage
} from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { isWriterStage } from "../../../components/onboarding/import-estimate";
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
import { ImportEstimate, unknownBasis } from "./ImportEstimate";
import { QuietTag, SectionLabel } from "./page-parts";
import { scopedId, useComposerScope } from "./composer/composer-ids";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { Checkbox } from "../../../components/ui/checkbox";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Disclosure } from "../../../components/ui/disclosure";
import { RadioGroupItem } from "../../../components/ui/radio-group";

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

/**
 * Radio choices drawn as cards (frame 1d): the shared group lays out a ring and a label per choice,
 * so the cards sit on the same Radix root with the shared ring (one tab stop, arrows choose).
 */
function RadioCards({
  labelledBy,
  value,
  onValueChange,
  children
}: {
  labelledBy: string;
  value: string;
  onValueChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <RadioGroupPrimitive.Root
      aria-labelledby={labelledBy}
      value={value}
      onValueChange={onValueChange}
      className="grid gap-1.5"
    >
      {children}
    </RadioGroupPrimitive.Root>
  );
}

/** A radio choice drawn as a card (frame 1d): the selected one carries the accent's border and fill. */
function OptionCard({
  id,
  field,
  value,
  selected,
  name,
  hint,
  tag = null
}: {
  id: string;
  /** The control's name for tests and journeys (`data-field`), as the composer's fields have. */
  field?: string;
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
      <RadioGroupItem id={id} data-field={field} value={value} className="mt-0.5" />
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
 * runs, and a line under the modes says what the plan costs (a file's size is known only on the
 * review, which says it again; the line follows "Revisar a estrutura"). Removing a saved plan asks in the confirm dialog (it replaces the old `window.confirm`).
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
  onOpenAiSettings,
  writerModel,
  portal = true,
  initialCustomizeOpen = false,
  initialRemovingId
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
  /** Opens Settings › IA from the cost line when no writing model is ready. */
  onOpenAiSettings?: () => void;
  /** The writing model's name as Settings shows it, for the cost line. */
  writerModel?: string | null;
  portal?: boolean;
  /** A screen or a test opens "Personalizar etapas" (frame 1e). */
  initialCustomizeOpen?: boolean;
  /** A screen asks to remove this saved plan once the plans are read (frame 1e's dialog). */
  initialRemovingId?: string;
}) {
  // Two composers may each open this sheet: every id is the sheet's own (`useId`).
  const scope = useComposerScope();
  const oid = (name: string) => scopedId(scope, name);
  const readiness =
    writerRouteReady === null
      ? ({ status: "loading" } as const)
      : ({ status: "ready", writer: writerRouteReady } as const);
  const plan = customPlan ?? planOfMode(mode);
  const effective = resolveProcessingPlan(plan).effectiveStages;
  // Without a writing model the writing stages complete with nothing written: the count says what
  // really runs, the same number the searchable mode shows.
  const running =
    writerRouteReady === false ? effective.filter((stage) => !isWriterStage(stage)) : effective;
  const [paid, setPaid] = useState(false);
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
        const plans = settings.processingPresets ?? [];
        setSaved(plans);
        setSavedState("ready");
        if (initialRemovingId)
          setRemoving(plans.find((item) => item.id === initialRemovingId) ?? null);
      })
      .catch(() => live && setSavedState("error"));
    return () => {
      live = false;
    };
    // Read once, when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      <section className="grid gap-2.5" aria-labelledby={oid("options-mode")}>
        <GroupHead
          id={oid("options-mode")}
          title={t("import.options.modeTitle")}
          scope={t("import.options.keptForNext")}
        />
        <RadioCards
          labelledBy={oid("options-mode")}
          value={customPlan ? "" : mode}
          onValueChange={(value) => {
            onCustomPlan(null);
            onMode(value as ImportMode);
          }}
        >
          {importModes.map((item) => (
            <OptionCard
              key={item}
              id={oid(`options-mode-${item}`)}
              field={`options-mode-${item}`}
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
        </RadioCards>
        {/* What the chosen plan costs on the writing route: it follows the mode and the stages. */}
        <ImportEstimate
          t={t}
          plan={plan}
          basis={unknownBasis}
          variant="caption"
          review={reviewStructure}
          model={writerModel ?? null}
          onPaid={setPaid}
          {...(onOpenAiSettings ? { onOpenAiSettings } : {})}
        />
        <Disclosure
          summary={t("import.options.customize")}
          meta={t("import.options.stagesInPlan", {
            values: { count: optionalStages.filter((stage) => running.includes(stage)).length }
          })}
          defaultOpen={initialCustomizeOpen || customPlan !== null}
        >
          <div className="mt-3 grid gap-4">
            <fieldset className="m-0 grid gap-2 border-0 p-0">
              <legend className="sr-only">{t("import.options.customize")}</legend>
              {optionalStages.map((stage) => (
                <Checkbox
                  key={stage}
                  id={oid(`options-stage-${stage}`)}
                  checked={effective.includes(stage)}
                  onCheckedChange={() => onCustomPlan(planWithStageToggled(plan, stage))}
                  label={t(`import.options.stages.${stage}` as MessageKey)}
                />
              ))}
            </fieldset>
            <section className="grid gap-2" aria-labelledby={oid("options-plans")}>
              <SectionLabel id={oid("options-plans")}>
                {t("import.options.savedPlans")}
              </SectionLabel>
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
                  className="shrink-0 whitespace-nowrap"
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

      <section className="grid gap-2.5" aria-labelledby={oid("options-structure")}>
        <GroupHead
          id={oid("options-structure")}
          title={t("import.options.structureTitle")}
          scope={t("import.options.keptForNext")}
        />
        <Checkbox
          id={oid("options-review")}
          data-field="options-review"
          checked={reviewStructure}
          onCheckedChange={onReviewStructure}
          label={t("import.options.reviewStructure")}
          description={
            paid
              ? `${t("import.options.reviewStructureHint")}. ${t("import.options.reviewStructureCostHint")}`
              : t("import.options.reviewStructureHint")
          }
          className="px-1"
        />
      </section>

      <section className="grid gap-2.5" aria-labelledby={oid("options-destination")}>
        <GroupHead
          id={oid("options-destination")}
          title={t("import.options.destinationTitle")}
          scope={t("import.options.thisImportOnly")}
        />
        {/*
          One destination until the "Dentro de um livro, revista ou artigo…" picker lands (notes.md,
          "Not drawn": D47, T237-T241): plain text, since a lone pre-selected radio reads as a choice.
        */}
        <p className="m-0 grid gap-0.5 text-sm">
          <span className="font-medium text-foreground">
            {t("import.options.destinationNewName")}
          </span>
          <span className="text-secondary-foreground">
            {t("import.options.destinationNewHint")}
          </span>
        </p>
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
