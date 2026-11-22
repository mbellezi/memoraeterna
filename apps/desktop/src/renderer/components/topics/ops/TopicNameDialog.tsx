import { useId, useRef, useState } from "react";
import { FolderPlus } from "lucide-react";
import { topicLimits } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../ui/button";
import { Dialog, DialogContent } from "../../ui/dialog";
import { Input } from "../../ui/input";
import { opsErrorText } from "./topic-ops";

export interface TopicNameDialogProps {
  t: Translator;
  /** The topic the new one goes under; null for the top level. */
  parentTitle: string | null;
  top: boolean;
  busy: boolean;
  /** Why the last attempt was refused. */
  error: MessageKey | null;
  onSubmit: (title: string) => void;
  onCancel: () => void;
  /** Tests and the screens tool render the content in place. */
  portal?: boolean;
}

/**
 * "New subtopic": asks for a name and creates the topic under the one the person chose. A modal
 * dialog (`ui/dialog`): focus goes to the field, stays inside, and returns to the control that opened it.
 */
export function TopicNameDialog({
  t,
  parentTitle,
  top,
  busy,
  error,
  onSubmit,
  onCancel,
  portal = true
}: TopicNameDialogProps) {
  const [value, setValue] = useState("");
  const fieldRef = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const heading = top
    ? t("topics.ops.create.titleTop")
    : t("topics.ops.create.title", {
        values: { parent: parentTitle ?? t("topics.unnamed") }
      });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent
        t={t}
        size="sm"
        portal={portal}
        showClose={false}
        onOpenAutoFocus={(event) => {
          // The name is the one thing to do here: the cursor starts in the field.
          event.preventDefault();
          fieldRef.current?.focus();
        }}
        title={
          <span className="flex items-center gap-2">
            <FolderPlus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{heading}</span>
          </span>
        }
      >
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) onSubmit(value);
          }}
        >
          <label className="grid gap-1.5 text-sm font-medium text-secondary-foreground">
            {t("topics.ops.create.label")}
            <Input
              ref={fieldRef}
              value={value}
              maxLength={topicLimits.titleMaxLength * 2}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
          {error ? (
            <p id={errorId} role="alert" className="m-0 text-sm text-danger">
              {opsErrorText(t, error)}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" onClick={onCancel}>
              {t("topics.ops.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? t("topics.ops.working") : t("topics.ops.create.submit")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
