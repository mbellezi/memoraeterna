import type { Translator } from "@app/i18n";

import { ImportTextEditor } from "../../import/ImportTextEditor";
import type { SourceEdit } from "./use-source-edit";

/**
 * "Conteúdo" in place (D47, frame 9a): "Editar texto" turns the tab into D46's editor, the
 * composer's own (its keys, its insertion helper and its paste conversion), on the source's text.
 * Offered only on a source with text of its own; a container made by hand has none.
 */
export function EditText({
  t,
  edit,
  running,
  id
}: {
  t: Translator;
  edit: SourceEdit;
  running: boolean;
  /** The page's own id for the editor: two panels of the same source never share one. */
  id: string;
}) {
  const text = edit.text;
  if (!text) return null;
  return (
    // The editor spans the page's main column (S5): one right edge with the status line and tabs.
    <div className="mb-2 min-w-0" data-edit-text="">
      <ImportTextEditor
        id={id}
        field="edit-text"
        t={t}
        label={t("sourcePage.inPlaceEdit.textLabel")}
        value={edit.shownText}
        onChange={edit.typeText}
        readOnly={text.saving || running}
        locked={running}
        convertPaste
      />
    </div>
  );
}
