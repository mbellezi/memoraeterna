import { AlertTriangle, CheckCircle2, CircleHelp } from "lucide-react";
import type { SourceDescriptor } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { DuplicateCandidate, DuplicatePolicy } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import {
  FooterPrimary,
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageTitle,
  PlaceLine
} from "./page-parts";
import { RadioGroup, RadioGroupItem } from "./primitives";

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
 * The confirmation before a save (T202 keeps the panel's step until T236 lands D46's direct save):
 * what will be made, the duplicate found with its three choices, and the mode it is processed in.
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
  busy,
  failure,
  onBack,
  onSave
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
  busy: boolean;
  failure: string | null;
  onBack: () => void;
  onSave: () => void;
}) {
  const ready = !busy && !checking;
  return (
    <ImportPageFrame
      surface="import-confirm"
      onSubmit={() => {
        if (ready) onSave();
      }}
      footer={
        <ImportFooter
          {...(failure ? { status: failure, statusTone: "warning" as const } : {})}
          note={
            <span>
              {t("import.confirm.next", { values: { title: descriptor.title } })}{" "}
              <strong>{modeName}</strong>
            </span>
          }
          actions={
            <>
              <Button variant="ghost" disabled={busy} onClick={onBack}>
                {t("import.flow.back")}
              </Button>
              <FooterPrimary disabled={!ready} onClick={onSave} autoFocus>
                {t(busy ? "import.confirm.saving" : "import.confirm.save")}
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
              {t("import.confirm.duplicateFound", { values: { title: duplicate.title } })}
            </p>
            <RadioGroup
              aria-labelledby="confirm-duplicate"
              value={policy}
              onValueChange={(value) => onPolicy(value as DuplicatePolicy)}
              className="gap-1.5 pl-6"
            >
              {duplicateChoices.map((choice) => (
                <div key={choice} className="flex items-center gap-2.5">
                  <RadioGroupItem id={`confirm-${choice}`} value={choice} />
                  <label
                    htmlFor={`confirm-${choice}`}
                    className="cursor-pointer text-sm text-foreground"
                  >
                    {t(choiceKeys[choice])}
                  </label>
                </div>
              ))}
            </RadioGroup>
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
      </div>
    </ImportPageFrame>
  );
}
