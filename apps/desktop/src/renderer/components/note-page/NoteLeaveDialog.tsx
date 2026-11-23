import { useRef } from "react";
import type { InterpolationValues, MessageKey, Translator } from "@app/i18n";

import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";

export interface LeaveCopy {
  title: MessageKey;
  description: MessageKey;
  keep: MessageKey;
  discard: MessageKey;
}

const defaultCopy: LeaveCopy = {
  title: "notePage.leave.title",
  description: "notePage.leave.description",
  keep: "notePage.leave.keepEditing",
  discard: "notePage.leave.discard"
};

/**
 * Asked before a move would drop an unsaved edit of the note: keep editing (the default, also
 * Escape and Cmd-W) or discard the edit and go on. A modal alert dialog on `ui/dialog`: it traps
 * focus, starts on "keep editing" and gives focus back to the control that was focused.
 */
export function NoteLeaveDialog({
  t,
  onKeepEditing,
  onDiscard,
  copy = defaultCopy,
  descriptionValues,
  portal = true
}: {
  t: Translator;
  onKeepEditing: () => void;
  onDiscard: () => void;
  /** Another form that holds unsaved work (the import panel) says its own words in the same dialog. */
  copy?: LeaveCopy;
  /** The description's values, when it names what would be lost ("o capítulo 12"). */
  descriptionValues?: InterpolationValues;
  /** Tests and the screens tool render the content in place. */
  portal?: boolean;
}) {
  const keepRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onKeepEditing();
      }}
    >
      <DialogContent
        t={t}
        size="sm"
        portal={portal}
        role="alertdialog"
        title={t(copy.title)}
        description={t(copy.description, descriptionValues ? { values: descriptionValues } : {})}
        onOpenAutoFocus={(event) => {
          // Keeping the edit is the safe default.
          event.preventDefault();
          keepRef.current?.focus();
        }}
      >
        <div className="flex flex-wrap justify-end gap-2 pt-2">
          <Button type="button" onClick={onDiscard}>
            {t(copy.discard)}
          </Button>
          <Button
            ref={keepRef}
            type="button"
            variant="primary"
            // The opening focus shows its ring on every path, a mouse's "Cancelar" too (T241 A5).
            className="focus:outline-2 focus:outline-offset-2 focus:outline-accent"
            onClick={onKeepEditing}
          >
            {t(copy.keep)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
