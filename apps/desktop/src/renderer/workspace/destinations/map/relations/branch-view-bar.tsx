import { ChevronLeft } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { countPhrase } from "../../../../components/viz";
import type { BranchModel } from "./branch-model";
import type { BranchView } from "./RelationsCanvas";
import { drillChipLabel as drillChipName } from "./branch-words";

/** The words of the way back from one topic's notes ("← Variações temporais · 4 notas"), or null. */
export function drillChipText(
  t: Translator,
  model: BranchModel,
  view: BranchView,
  topic: string | null | undefined
): string | null {
  if (model.groups.length < 2 || view !== "notes" || topic === null || topic === undefined)
    return null;
  const group = model.groups.find((candidate) => candidate.id === topic);
  return group
    ? t("mapRelations.drill.chip", {
        values: { topic: group.legendLabel, notes: countPhrase(t, "notes", group.notes) }
      })
    : null;
}

/**
 * The Grafo's two views, Tópicos and Notas, and the way back from one topic's notes, on the card's
 * header row beside its other controls (T233 round 5): never inside the plot, so no hull, dot or
 * name is ever under them and the fit has the whole canvas. Only a branch with two topics or more
 * has two views.
 */
export function BranchViewBar({
  t,
  model,
  view,
  onViewChange,
  topic,
  onBackToTopics
}: {
  t: Translator;
  model: BranchModel;
  view: BranchView;
  onViewChange: (view: BranchView) => void;
  topic?: string | null | undefined;
  onBackToTopics?: (() => void) | undefined;
}) {
  if (model.groups.length < 2) return null;
  const chip = drillChipText(t, model, view, topic);
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2" data-branch-view-bar="">
      <div data-branch-view-switch="">
        <ToggleGroup
          label={t("mapRelations.view.label")}
          value={view}
          onValueChange={(next: BranchView) => onViewChange(next)}
        >
          <ToggleGroupItem value="topics">{t("mapRelations.view.topics")}</ToggleGroupItem>
          <ToggleGroupItem value="notes">{t("mapRelations.view.notes")}</ToggleGroupItem>
        </ToggleGroup>
      </div>
      {chip !== null && onBackToTopics ? (
        <button
          type="button"
          data-branch-drill-chip=""
          aria-label={drillChipName(t, chip)}
          title={`${t("mapRelations.drill.back")} (Esc)`}
          onClick={onBackToTopics}
          className={cn(
            "focus-ring inline-flex h-8 min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg",
            "border border-border bg-soft px-2.5 text-xs font-medium text-foreground",
            "hover:bg-surface-hover"
          )}
        >
          <ChevronLeft aria-hidden="true" className="size-4 shrink-0" />
          <span className="truncate">{chip}</span>
        </button>
      ) : null}
    </div>
  );
}
