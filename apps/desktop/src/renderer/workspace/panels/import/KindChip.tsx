import { createElement } from "react";
import {
  BookOpen,
  ChevronDown,
  FileText,
  Film,
  Globe2,
  Lock,
  Newspaper,
  NotebookPen,
  StickyNote,
  type LucideIcon
} from "lucide-react";
import type { SourceItemType } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "../../../components/ui/dropdown-menu";

const kindGroups: ReadonlyArray<{
  label: MessageKey;
  kinds: ReadonlyArray<{ kind: SourceItemType; icon: LucideIcon }>;
}> = [
  {
    label: "import.composer.groupNotes",
    kinds: [
      { kind: "PersonalNote", icon: StickyNote },
      { kind: "DailyNote", icon: NotebookPen }
    ]
  },
  {
    label: "import.composer.groupPublications",
    kinds: [
      { kind: "Book", icon: BookOpen },
      { kind: "PeriodicalIssue", icon: Newspaper },
      { kind: "AcademicPaper", icon: FileText },
      { kind: "StandaloneArticle", icon: FileText }
    ]
  },
  {
    label: "import.composer.groupWeb",
    kinds: [
      { kind: "WebArticle", icon: Globe2 },
      { kind: "Video", icon: Film },
      { kind: "GenericDocument", icon: FileText }
    ]
  }
];

/** The kinds a chosen file can be: a document, or a container whose structure can be reviewed. */
export const fileKinds: readonly SourceItemType[] = [
  "GenericDocument",
  "Book",
  "AcademicPaper",
  "PeriodicalIssue"
];

/** The glyph of a kind, the one the chip, the recents and the locked chip of the edit form show. */
export const kindIcon = (kind: SourceItemType): LucideIcon =>
  kindGroups.flatMap((group) => group.kinds).find((item) => item.kind === kind)?.icon ?? FileText;

const chipClass = cn(
  "inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 text-sm",
  "font-medium text-foreground [&>svg]:size-3.5 [&>svg]:shrink-0"
);

/**
 * The kind chip of the edit form and of a part composer: the kind's glyph and name, locked. A part
 * names itself in its container's words when they differ ("Artigo" in an issue, D47).
 */
export function LockedKindChip({
  t,
  kind,
  label
}: {
  t: Translator;
  kind: SourceItemType;
  label?: string;
}) {
  return (
    <span className={chipClass}>
      {createElement(kindIcon(kind), { "aria-hidden": true })}
      {label ?? t(`import.sourceTypes.${kind}` as MessageKey)}
      <Lock aria-label={t("import.edit.kindLocked")} className="text-secondary-foreground" />
    </span>
  );
}

/** The kind chip (D46): the current kind checked, the kinds grouped with a line each; parts absent. */
export function KindChip({
  t,
  kind,
  onKind,
  kinds,
  disabled
}: {
  t: Translator;
  kind: SourceItemType;
  onKind: (kind: SourceItemType) => void;
  /** Only these kinds are offered (a file's). Absent: every kind that needs no parent. */
  kinds?: readonly SourceItemType[];
  disabled?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          data-field="compose-kind"
          data-kind={kind}
          aria-label={t("import.composer.kindLabel", {
            values: { kind: t(`import.sourceTypes.${kind}` as MessageKey) }
          })}
          className={cn(
            chipClass,
            "hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
            "disabled:cursor-not-allowed disabled:bg-soft disabled:text-secondary-foreground"
          )}
        >
          {createElement(kindIcon(kind), { "aria-hidden": true })}
          {t(`import.sourceTypes.${kind}` as MessageKey)}
          <ChevronDown aria-hidden="true" className="text-secondary-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuRadioGroup
          value={kind}
          onValueChange={(value) => onKind(value as SourceItemType)}
        >
          {kindGroups.map((group, index) => {
            const offered = group.kinds.filter((item) => !kinds || kinds.includes(item.kind));
            if (offered.length === 0) return null;
            return (
              <div key={group.label}>
                {index > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuLabel>{t(group.label)}</DropdownMenuLabel>
                {offered.map((item) => (
                  <DropdownMenuRadioItem
                    key={item.kind}
                    value={item.kind}
                    description={t(`import.composer.kindHints.${item.kind}` as MessageKey)}
                  >
                    {t(`import.sourceTypes.${item.kind}` as MessageKey)}
                  </DropdownMenuRadioItem>
                ))}
              </div>
            );
          })}
        </DropdownMenuRadioGroup>
        {kinds ? null : (
          <p className="m-0 border-t border-border px-2 pb-1 pt-2 text-xs leading-5 text-secondary-foreground">
            {t("import.composer.partsAbsent")}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
