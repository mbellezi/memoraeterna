import type { Translator } from "@app/i18n";

import type { SettingEntryV2 } from "../../shared/settings-registry";
import { InlineAction } from "./InlineAction";
import { labelOf } from "./settings-model";

/**
 * The one quiet notice at the top of Settings while stored settings that were invalid read as a safe
 * value (the next save stores the repair): which settings, each a link to its row. Only the settings'
 * names are drawn, never a stored value; main sends key paths and nothing else.
 */
export function RepairedNotice({
  t,
  entries,
  onOpen
}: {
  t: Translator;
  entries: readonly SettingEntryV2[];
  onOpen: (entry: SettingEntryV2) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <div
      role="status"
      data-repaired-notice=""
      className="mb-5 rounded-lg border border-border bg-soft px-3.5 py-2.5 text-sm leading-6 text-secondary-foreground [text-wrap:pretty]"
    >
      <span>{t("settingsShell.repairedLead")}</span>{" "}
      <ul aria-label={t("settingsShell.repairedList")} className="m-0 inline list-none p-0">
        {entries.map((entry, index) => (
          <li key={entry.id} className="inline">
            <InlineAction onClick={() => onOpen(entry)}>{labelOf(t, entry)}</InlineAction>
            {index < entries.length - 1 ? ", " : "."}
          </li>
        ))}
      </ul>
    </div>
  );
}
