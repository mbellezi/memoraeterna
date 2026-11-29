import { createElement, useSyncExternalStore } from "react";
import { FilePen } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { kindNameKeys } from "../identify/container-entry";
import { kindIcon } from "../KindChip";
import { draftWhen } from "./composer-model";
import {
  isDraftOpen,
  manualDraftsSnapshot,
  onDraftsChange,
  type DraftKey,
  type ManualDraft
} from "./draft-store";

/** The manual drafts kept now, kept current as they are written (F7). */
export function useManualDrafts(): ManualDraft[] {
  return useSyncExternalStore(onDraftsChange, manualDraftsSnapshot, manualDraftsSnapshot);
}

/** The drafts a list offers to continue: none a composer holds open now, and none named `except`. */
export function draftsToContinue(
  drafts: readonly ManualDraft[],
  except: DraftKey | null = null
): ManualDraft[] {
  return drafts.filter((draft) => draft.key !== except && !isDraftOpen(draft.key));
}

/**
 * The kept manual drafts (F7, the owner's request of 11-29): a heading and a row per draft, the
 * newest first, each its kind's icon, its title ("sem título" when none was written), its kind and
 * when it was kept. A row continues the draft. The new source's entry ("Novo livro") lists them under
 * its field; the Library lists them above its sources.
 */
export function ManualDraftList({
  t,
  drafts,
  onContinue,
  now = new Date(),
  className
}: {
  t: Translator;
  drafts: readonly ManualDraft[];
  onContinue: (draft: ManualDraft) => void;
  now?: Date;
  className?: string;
}) {
  if (drafts.length === 0) return null;
  const headingId = "manual-drafts-heading";
  return (
    <section
      aria-labelledby={headingId}
      className={cn("grid gap-1.5", className)}
      data-manual-drafts=""
    >
      <h2
        id={headingId}
        className="m-0 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground [&>svg]:size-3.5"
      >
        <FilePen aria-hidden="true" />
        {t("import.drafts.heading", { values: { count: drafts.length } })}
      </h2>
      <ul className="m-0 grid list-none gap-0.5 p-0">
        {drafts.map((draft) => (
          <li key={draft.key}>
            <button
              type="button"
              data-manual-draft={draft.key}
              onClick={() => onContinue(draft)}
              className={cn(
                "group -mx-2 flex w-[calc(100%+1rem)] min-w-0 items-start gap-2.5 rounded-md px-2 py-1.5 text-left",
                "hover:bg-soft focus-ring"
              )}
            >
              {createElement(kindIcon(draft.kind), {
                "aria-hidden": true,
                className: "mt-0.5 size-4 shrink-0 text-secondary-foreground"
              })}
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span
                  className={cn(
                    "truncate text-sm",
                    draft.title ? "text-foreground" : "italic text-secondary-foreground"
                  )}
                >
                  {draft.title || t("import.composer.untitledDraft")}
                </span>
                <span className="truncate text-xs text-secondary-foreground">
                  {t(kindNameKeys[draft.kind])}
                  {" · "}
                  {t("import.drafts.kept", {
                    values: { when: draftWhen(draft.savedAt, now, t.locale) }
                  })}
                </span>
              </span>
              <span className="mt-0.5 shrink-0 text-sm text-accent opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
                {t("import.drafts.continue")}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The entry's list ("Novo livro", F7): the kept drafts but this composer's own and any open elsewhere. */
export function EntryDrafts({
  t,
  except,
  onContinue
}: {
  t: Translator;
  except: DraftKey | null;
  onContinue: (key: DraftKey) => void;
}) {
  const drafts = draftsToContinue(useManualDrafts(), except);
  return (
    <ManualDraftList
      t={t}
      drafts={drafts}
      onContinue={(draft) => onContinue(draft.key)}
      className="mt-4"
    />
  );
}
