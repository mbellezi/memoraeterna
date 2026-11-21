import { AlertTriangle, CheckCircle2, CircleHelp } from "lucide-react";
import type { ProcessingPlanRequest, SourceDescriptor } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { DuplicateCandidate, DuplicatePolicy } from "../../../../shared/ipc";
import type { ChunkBasis } from "../../../components/onboarding/import-estimate";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { ImportEstimate } from "./ImportEstimate";
import {
  FooterPrimary,
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageTitle,
  PlaceLine
} from "./page-parts";
import { RadioGroup } from "../../../components/ui/radio-group";

/** The duplicate choices, the new source first and preselected (D46: `ignore` never sent unasked). */
export const duplicateChoices: readonly DuplicatePolicy[] = ["version", "update", "ignore"];

const choiceKeys: Readonly<Record<DuplicatePolicy, MessageKey>> = {
  version: "import.confirm.duplicateVersion",
  update: "import.confirm.duplicateUpdate",
  ignore: "import.confirm.duplicateKeep"
};

const noteLine =
  "m-0 mt-4 flex items-start gap-2 text-sm text-secondary-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0";

/**
 * "Next: save “Title” and process it as <mode>." on one line: a title too long for the footer gives
 * way with an ellipsis, never the mode name. The sentence is the key's, split at the title.
 */
function NextNote({ t, title, modeName }: { t: Translator; title: string; modeName: string }) {
  const marker = "\u0000";
  const [before, after, ...rest] = t("import.confirm.nextAs", { values: { title: marker } }).split(
    marker
  );
  if (after === undefined || rest.length > 0)
    return (
      <span>
        {t("import.confirm.nextAs", { values: { title } })} <strong>{modeName}</strong>.
      </span>
    );
  return (
    <span className="flex min-w-0 items-baseline whitespace-nowrap">
      <span className="shrink-0">{before}</span>
      <span className="min-w-0 truncate">{title}</span>
      <span className="shrink-0">
        {after} <strong>{modeName}</strong>.
      </span>
    </span>
  );
}

/**
 * The confirmation before a save (T202 keeps the panel's step until T236 lands D46's direct save):
 * what will be made, the duplicate found with its three choices, the mode it is processed in and
 * what that plan costs on the writing route (a quiet line after the duplicate answer).
 * A duplicate check that failed says so instead of claiming there is none; the save then makes a
 * new source, which never loses anything.
 */
export function ConfirmStep({
  t,
  descriptor,
  words,
  duplicate,
  checking,
  checkFailed = false,
  policy,
  onPolicy,
  modeName,
  estimate,
  onOpenAiSettings,
  busy,
  failure,
  saved = null,
  onBack,
  onSave,
  onOpenSource
}: {
  t: Translator;
  descriptor: SourceDescriptor;
  words: number;
  duplicate: DuplicateCandidate | null;
  checking: boolean;
  checkFailed?: boolean;
  policy: DuplicatePolicy;
  onPolicy: (policy: DuplicatePolicy) => void;
  modeName: string;
  /**
   * The plan this save runs and the size of what is saved: the page says what the plan costs on the
   * writing route. Absent, it says nothing.
   */
  estimate?: { plan: ProcessingPlanRequest; basis: ChunkBasis; model?: string | null };
  /** Opens Settings › IA from the cost line when no writing model is ready. */
  onOpenAiSettings?: () => void;
  busy: boolean;
  failure: string | null;
  /**
   * The save already came back and what followed it failed (its structure did not open): the source
   * is in the Library, so the page offers only a retry that reads it again, never a way back to an
   * editable draft of it.
   */
  saved?: { title: string; sourceItemId: string } | null;
  /** Hidden while the duplicate check runs (its answer would land on another draft) and after a save. */
  onBack?: () => void;
  onSave: () => void;
  /** "Abrir" on the duplicate found, and on the source a save left in the Library. */
  onOpenSource?: (sourceItemId: string) => void;
}) {
  const ready = !busy && !checking;
  const openLink = (id: string) =>
    onOpenSource ? (
      <Button variant="link" size="sm" className="shrink-0" onClick={() => onOpenSource(id)}>
        {t("import.flow.open")}
      </Button>
    ) : null;
  return (
    <ImportPageFrame
      surface="import-confirm"
      onSubmit={() => {
        if (ready) onSave();
      }}
      footer={
        <ImportFooter
          {...(failure
            ? {
                status: saved ? (
                  <>
                    <span>
                      {failure} {t("import.confirm.savedWhere", { values: { title: saved.title } })}
                    </span>
                    {openLink(saved.sourceItemId)}
                  </>
                ) : (
                  failure
                ),
                statusTone: "warning" as const
              }
            : {})}
          note={<NextNote t={t} title={descriptor.title} modeName={modeName} />}
          actions={
            <>
              {onBack && !saved ? (
                <Button variant="ghost" disabled={busy || checking} onClick={onBack}>
                  {t("import.flow.back")}
                </Button>
              ) : null}
              <FooterPrimary disabled={!ready} onClick={onSave} autoFocus>
                {t(
                  busy
                    ? "import.confirm.saving"
                    : saved
                      ? "shell.actions.retry"
                      : "import.confirm.save"
                )}
              </FooterPrimary>
            </>
          }
        />
      }
    >
      <div className="grid max-w-[37.5rem] gap-3">
        <PlaceLine>{t("import.confirm.place")}</PlaceLine>
        <PageTitle>{descriptor.title}</PageTitle>
        <MetaLine>
          <span>{t(`import.sourceTypes.${descriptor.type}` as MessageKey)}</span>
          {words > 0 ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {t("import.edit.words", { values: { count: words } })}
              </span>
            </>
          ) : null}
        </MetaLine>
        {checking ? (
          <p role="status" className={noteLine}>
            {t("import.confirm.checking")}
          </p>
        ) : duplicate ? (
          <section
            aria-labelledby="confirm-duplicate"
            className="mt-4 grid gap-3 rounded-lg border border-border border-l-2 border-l-warning bg-surface px-4 py-3"
          >
            <p
              id="confirm-duplicate"
              className="m-0 flex items-start gap-2 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning"
            >
              <AlertTriangle aria-hidden="true" />
              <span className="min-w-0 flex-1">
                {t("import.confirm.duplicateFound", { values: { title: duplicate.title } })}
              </span>
              {openLink(duplicate.id)}
            </p>
            <RadioGroup<DuplicatePolicy>
              label={t("import.confirm.duplicateFound", { values: { title: duplicate.title } })}
              hideLabel
              value={policy}
              onValueChange={onPolicy}
              options={duplicateChoices.map((choice) => ({
                value: choice,
                label: t(choiceKeys[choice])
              }))}
              className="pl-6"
            />
          </section>
        ) : checkFailed ? (
          <p role="status" className={noteLine}>
            <CircleHelp aria-hidden="true" />
            {t("import.confirm.checkFailed")}
          </p>
        ) : (
          <p className={cn(noteLine, "[&>svg]:text-success")}>
            <CheckCircle2 aria-hidden="true" />
            {t("import.confirm.noDuplicate")}
          </p>
        )}
        {estimate ? (
          <ImportEstimate
            t={t}
            variant="row"
            {...estimate}
            {...(onOpenAiSettings ? { onOpenAiSettings } : {})}
          />
        ) : null}
      </div>
    </ImportPageFrame>
  );
}
