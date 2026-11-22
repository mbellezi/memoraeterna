import { useId, useState } from "react";
import type { Translator } from "@app/i18n";

import type { SettingEntryV2 } from "../../shared/settings-registry";
import { InlineAction } from "./InlineAction";
import { labelOf } from "./settings-model";

/** The most settings the notice lists before the button that shows the others. */
export const repairedNamed = 5;

/**
 * The one quiet notice at the top of Settings while stored settings that were invalid read as a safe
 * value (the next save stores the repair): what happened, that nothing is required, when it goes away,
 * then the settings, one link per line to its row. Past five, a button expands the list in place: the
 * others join the list above it, and the button, still holding the focus, closes the list as "Show
 * fewer" below them. A region, never an alert: it must not interrupt. Only the
 * settings' names are drawn, never a stored value; main sends key paths and nothing else.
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
  const [expanded, setExpanded] = useState(false);
  const leadId = useId();
  const restId = useId();
  if (entries.length === 0) return null;
  const named = entries.slice(0, repairedNamed);
  const rest = entries.slice(repairedNamed);
  const links = (list: readonly SettingEntryV2[], id?: string) => (
    <ul
      id={id}
      aria-label={t("settingsShell.repairedList")}
      className="m-0 mt-1.5 flex list-none flex-col items-start gap-1 p-0"
    >
      {list.map((entry) => (
        <li key={entry.id}>
          <InlineAction onClick={() => onOpen(entry)}>{labelOf(t, entry)}</InlineAction>
        </li>
      ))}
    </ul>
  );
  return (
    <section
      aria-labelledby={leadId}
      data-repaired-notice=""
      className="mb-5 rounded-lg border border-border bg-soft px-3.5 py-2.5 text-sm leading-6 text-secondary-foreground [text-wrap:pretty]"
    >
      <p className="m-0">
        <span id={leadId}>{t("settingsShell.repairedLead")}</span>{" "}
        <span>{t("settingsShell.repairedReassure")}</span>
      </p>
      {links(named)}
      {rest.length > 0 ? (
        <>
          {expanded ? links(rest, restId) : null}
          <div className="mt-1.5">
            <InlineAction
              data-repaired-more=""
              aria-expanded={expanded}
              aria-controls={expanded ? restId : undefined}
              onClick={() => setExpanded((open) => !open)}
            >
              {expanded
                ? t("settingsShell.repairedShowLess")
                : t(
                    rest.length === 1
                      ? "settingsShell.repairedShowOne"
                      : "settingsShell.repairedShowMany",
                    { values: { count: rest.length } }
                  )}
            </InlineAction>
          </div>
        </>
      ) : null}
    </section>
  );
}
