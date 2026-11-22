import { ClipboardPaste } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import type { ImportTextEditorHandle } from "../ImportTextEditor";
import { htmlToMarkdown } from "./paste-converter";
import type { PasteReport } from "./use-editor-keys";

/**
 * A paste's other form, in its place ("Colar como texto simples" after a conversion, "Converter
 * formatação" after a large HTML pasted as text). The sentence for the status line, or null when
 * the text moved on since and the paste is no longer where it was.
 */
export function pasteOtherForm(
  editor: ImportTextEditorHandle | null,
  report: PasteReport
): MessageKey | null {
  if (!editor) return null;
  if (report.kind === "converted")
    return editor.replace(report.start, report.markdown, report.plain)
      ? "import.composer.pastedPlain"
      : null;
  const converted = htmlToMarkdown(report.html)?.markdown ?? report.plain;
  return editor.replace(report.start, report.plain, converted)
    ? "import.composer.formattingConverted"
    : null;
}

/**
 * What a paste did, for a status line (D46): "Colado do Word com formatação." with "Colar como
 * texto simples", or "Colado como texto simples." with "Converter formatação" for an HTML too large
 * to convert while typing. The composer and the source edit both show it.
 */
export function PasteStatus({
  t,
  report,
  onOtherForm
}: {
  t: Translator;
  report: PasteReport;
  onOtherForm: () => void;
}) {
  return (
    <>
      <ClipboardPaste aria-hidden="true" />
      <span>
        {t(
          report.kind === "plainLarge"
            ? "import.composer.pastedPlain"
            : report.origin === "word"
              ? "import.composer.pastedWord"
              : report.origin === "googleDocs"
                ? "import.composer.pastedGoogleDocs"
                : "import.composer.pastedFormatted"
        )}
      </span>
      <Button variant="link" size="sm" onClick={onOtherForm}>
        {t(
          report.kind === "plainLarge"
            ? "import.composer.convertFormatting"
            : "import.composer.pastePlain"
        )}
      </Button>
    </>
  );
}
