import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import type { AiPresetId, HardwareProfileResult } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../../../components/ui/button";
import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import { cn } from "../../../lib/cn";
import { ChoiceCard, ChoiceGrid } from "../../SettingControls";
import type { SetupStage } from "./ai-controller";
import {
  formatUsd,
  setupHelpKeys,
  setupNameKeys,
  setupNeedsWriterWarning,
  type SetupCard
} from "./ai-model";
import { AreaNotice, StatusLine } from "./ai-parts";
import { routeLabel } from "./route-labels";

export interface PresetChoiceProps {
  t: Translator;
  /** The row's name, which names the radio group. */
  label: string;
  cards: readonly SetupCard[];
  /** No setup is stored yet: the block says what to do. */
  unset: boolean;
  stage: SetupStage;
  hardware: HardwareProfileResult | null;
  notice?: string | undefined;
  onSelect: (id: SetupCard["id"]) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The one big decision of the AI section: where the AI runs. Four cards (Local, Hybrid, Cloud,
 * Custom) as one radio group; the arrows only move the focus and Space or Enter chooses, so passing
 * over a card never applies a setup. Choosing a setup asks first, in place: it replaces the model of
 * every job and tests one call of each. Local says why it cannot be chosen on a Mac that cannot run
 * it, and the recommended card carries a word as well as a colour.
 */
export function PresetChoice({
  t,
  label,
  cards,
  unset,
  stage,
  hardware,
  notice,
  onSelect,
  onConfirm,
  onCancel
}: PresetChoiceProps) {
  const group = useRef<HTMLDivElement>(null);
  const busy = stage.kind === "working";
  const tabbable =
    cards.find((card) => card.current && card.available) ?? cards.find((c) => c.available);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    const radios = [
      ...(group.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])
    ].filter((radio) => radio.getAttribute("aria-disabled") !== "true");
    const at = radios.findIndex((radio) => radio === document.activeElement);
    if (at === -1) return;
    event.preventDefault();
    radios[(at + step + radios.length) % radios.length]?.focus();
  };

  return (
    <div className="grid w-full gap-3">
      <ChoiceGrid
        ref={group}
        count={cards.length}
        role="radiogroup"
        aria-label={label}
        onKeyDown={onKeyDown}
      >
        {cards.map((card) => (
          <SetupOption
            key={card.id}
            t={t}
            card={card}
            checked={card.current}
            tabbable={tabbable?.id === card.id}
            asked={stage.kind === "asking" && stage.setup === card.id}
            disabled={busy}
            onSelect={() => onSelect(card.id)}
          />
        ))}
      </ChoiceGrid>

      {stage.kind === "asking" ? (
        <SetupConfirmation
          t={t}
          setup={stage.setup}
          warnWriter={setupNeedsWriterWarning(stage.setup, hardware)}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      ) : null}

      {stage.kind === "working" ? (
        <StatusLine tone="working" live>
          {stage.phase === "applying" || stage.route === null
            ? t("settingsAi.status.applying", {
                values: { setup: t(setupNameKeys[stage.setup]) }
              })
            : t("settingsAi.status.testing", { values: { name: routeLabel(t, stage.route) } })}
        </StatusLine>
      ) : null}

      {stage.kind === "done" ? (
        <StatusLine tone="ok" live>
          {t("settingsAi.status.applied", { values: { setup: t(setupNameKeys[stage.setup]) } })}
        </StatusLine>
      ) : null}

      {stage.kind === "blocked" ? <BlockedBand t={t} stage={stage} /> : null}

      {unset && stage.kind === "idle" ? (
        <StatusLine tone="idle">{t("settingsAi.preset.unset")}</StatusLine>
      ) : null}

      <AreaNotice message={notice} />
    </div>
  );
}

function SetupOption({
  t,
  card,
  checked,
  tabbable,
  asked,
  disabled,
  onSelect
}: {
  t: Translator;
  card: SetupCard;
  checked: boolean;
  tabbable: boolean;
  /** The setup is waiting for its confirmation: it reads as pressed, not as chosen. */
  asked: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  const noteId = useId();
  const unavailable = !card.available;
  // Selectable, but it replaces the writing model with one that is not there yet: it says so as a word, not as a colour.
  const needsModel = card.note === "settingsAi.preset.local.unverified";
  return (
    <ChoiceCard
      chosen={checked}
      asked={asked}
      unavailable={unavailable}
      aria-disabled={unavailable || disabled ? true : undefined}
      aria-describedby={noteId}
      tabIndex={tabbable ? 0 : -1}
      onClick={() => {
        if (!unavailable && !disabled && !checked) onSelect();
      }}
      title={t(setupNameKeys[card.id])}
      tag={
        card.recommended ? (
          <>
            <Check aria-hidden="true" className="size-3 text-success" />
            {t("settingsAi.preset.recommended")}
          </>
        ) : needsModel ? (
          <>
            <SolidTriangle className="size-3 text-warning" />
            {t("settingsAi.preset.needsModel")}
          </>
        ) : undefined
      }
    >
      <span id={noteId} className="grid gap-1">
        <span className="text-xs leading-4 text-secondary-foreground [text-wrap:pretty]">
          {t(setupHelpKeys[card.id])}
        </span>
        {card.note ? (
          <span
            className={cn(
              "text-xs leading-4 [text-wrap:pretty]",
              unavailable || needsModel ? "text-warning" : "text-muted-foreground"
            )}
          >
            {t(card.note)}
          </span>
        ) : null}
        {card.estimateUsd !== null ? (
          <span className="text-xs leading-4 text-muted-foreground [text-wrap:pretty]">
            {t("settingsAi.preset.estimate", {
              values: { amount: formatUsd(t.locale, card.estimateUsd) }
            })}
          </span>
        ) : null}
      </span>
    </ChoiceCard>
  );
}

function SetupConfirmation({
  t,
  setup,
  warnWriter,
  onConfirm,
  onCancel
}: {
  t: Translator;
  setup: AiPresetId;
  warnWriter: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const headingId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="group"
      aria-labelledby={headingId}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
      className="grid gap-2 rounded-lg border border-border-strong bg-soft p-3 text-sm outline-none"
    >
      <p id={headingId} className="m-0 font-semibold text-foreground">
        {t("settingsAi.confirm.title", { values: { setup: t(setupNameKeys[setup]) } })}
      </p>
      <p className="m-0 text-secondary-foreground [text-wrap:pretty]">
        {t("settingsAi.confirm.body")}
      </p>
      {warnWriter ? <StatusLine tone="warn">{t("settingsAi.confirm.bodyLocal")}</StatusLine> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={onConfirm}>
          {t("settingsAi.confirm.apply")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("shell.actions.cancel")}
        </Button>
      </div>
    </div>
  );
}

/** Why a setup could not be applied: which job lacks which model, and what to do about it. */
function BlockedBand({
  t,
  stage
}: {
  t: Translator;
  stage: Extract<SetupStage, { kind: "blocked" }>;
}) {
  return (
    <div
      role="alert"
      className="grid gap-1 rounded-lg bg-warning-soft px-4 py-3 text-sm text-foreground"
    >
      <p className="m-0 flex items-start gap-2 font-semibold">
        <StatusLine tone="warn" className="text-sm font-semibold leading-5 text-foreground">
          {t("settingsAi.blocked.title", { values: { setup: t(setupNameKeys[stage.setup]) } })}
        </StatusLine>
      </p>
      <ul className="m-0 grid list-disc gap-1 pl-9 text-secondary-foreground">
        {stage.blocked.map((entry, index) => (
          <li key={`${entry.route ?? "all"}-${index}`} className="[text-wrap:pretty]">
            {entry.reason === "local_requires_apple_silicon"
              ? t("settingsAi.blocked.localRequiresAppleSilicon")
              : t(
                  entry.reason === "model_missing"
                    ? "settingsAi.blocked.modelMissing"
                    : "settingsAi.blocked.noRemoteProfile",
                  {
                    values: {
                      name:
                        entry.route === null
                          ? t("settingsAi.blocked.thisJob")
                          : routeLabel(t, entry.route),
                      model: entry.modelName ?? ""
                    }
                  }
                )}
          </li>
        ))}
      </ul>
    </div>
  );
}
