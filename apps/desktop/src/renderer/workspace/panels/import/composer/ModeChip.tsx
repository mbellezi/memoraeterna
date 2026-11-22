import { ChevronDown } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from "../../../../components/ui/dropdown-menu";
import {
  importModes,
  isImportMode,
  modeCopy,
  type ImportMode,
  type Readiness
} from "../../../add/add-model";

/**
 * The footer's mode chip (D46, frame 5b): "Ao salvar: Segundo cérebro ▾". It is Add's mode, one
 * setting shown in two places: a choice here is Add's choice (the host writes it through Add's
 * flow), and a choice in Add's menu shows here.
 */
export function ModeChip({
  t,
  mode,
  modeName,
  readiness,
  onMode,
  disabled = false
}: {
  t: Translator;
  mode: ImportMode;
  /** The name the footer prints (a custom plan, or "Pesquisável" when nothing can write). */
  modeName: string;
  readiness: Readiness;
  onMode: (mode: ImportMode) => void;
  disabled?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          data-composer-mode=""
          aria-label={t("import.composer.modeChip", { values: { mode: modeName } })}
          className={cn(
            "inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-sm",
            "text-secondary-foreground hover:bg-surface-hover focus-ring [&>svg]:size-3.5 [&>svg]:shrink-0",
            "disabled:cursor-not-allowed disabled:bg-soft"
          )}
        >
          <span className="shrink-0">{t("import.composer.modeChipLabel")}</span>
          <strong className="min-w-0 truncate font-semibold text-foreground">{modeName}</strong>
          <ChevronDown aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-80">
        <DropdownMenuLabel>{t("import.composer.modeChipLabel")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={mode}
          onValueChange={(value) => {
            if (isImportMode(value)) onMode(value);
          }}
        >
          {importModes.map((candidate) => {
            const copy = modeCopy(candidate, readiness);
            return (
              <DropdownMenuRadioItem key={candidate} value={candidate} description={t(copy.hint)}>
                {t(copy.name)}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
