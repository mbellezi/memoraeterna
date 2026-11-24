import { useRef, type Ref } from "react";
import { ListOrdered, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "../../../components/ui/dropdown-menu";
import type { DeleteAvailability } from "./source-panel-model";

/**
 * The page's overflow, beside the title: the actions that are not the page's main business. It holds
 * "Excluir fonte…"; editing already lives in Details and "Abrir no mapa" beside the notes. A
 * container that shows no workbench (an article imported whole, D1) also finds its first part here
 * ("Adicionar seção", the unit's word), which opens the part composer on it, and its planner
 * ("Planejar pelo sumário", T242), which plans its parts from a contents page. The delete item only
 * opens the confirmation (`onDelete`); the dialog is hosted by the panel, so it outlives this menu.
 * While the item is not available it says why, in words.
 */
export function SourceMenu({
  t,
  triggerRef,
  availability,
  onDelete,
  addPart,
  plan,
  running = false,
  waitReason,
  portal = true
}: {
  t: Translator;
  /** The trigger, so the panel can give it the focus back when the confirmation closes. */
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  availability: DeleteAvailability;
  onDelete: () => void;
  /** "Adicionar seção" (D1): the first part of a container that shows no workbench. */
  addPart?: { label: string; onSelect: () => void };
  /** "Planejar pelo sumário" (T242): the planner of a container that shows no workbench. */
  plan?: { label: string; onSelect: () => void };
  /**
   * A run of the source is unfinished (S6): every item here can still be done, and the part says
   * why (it is a source of its own); "Renomear" and the edits, beside the title, wait.
   */
  running?: boolean;
  /** Until when an item that saves waits under the run (the rename's reason, by the run's state). */
  waitReason?: string;
  /** Tests render the menu in place. */
  portal?: boolean;
}) {
  const chosen = useRef(false);
  const label = t("sourcePage.actions.more");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="icon"
          className="-mr-2 shrink-0"
          aria-label={label}
          title={label}
          data-source-menu=""
        >
          <MoreHorizontal aria-hidden="true" className="!size-5 text-secondary-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        portal={portal}
        // A chosen item opens the confirmation, which takes the focus: the menu must not give it
        // back to its trigger. Closing with Esc, or by clicking away, still does.
        onCloseAutoFocus={(event) => {
          if (!chosen.current) return;
          chosen.current = false;
          event.preventDefault();
        }}
      >
        {addPart ? (
          <DropdownMenuItem
            icon={<Plus />}
            data-add-part=""
            {...(running ? { description: t("sourcePage.actions.addPartRunning") } : {})}
            onSelect={() => {
              chosen.current = true;
              addPart.onSelect();
            }}
          >
            {addPart.label}
          </DropdownMenuItem>
        ) : null}
        {plan ? (
          // T243: the planner saves the plan through the edit path, which main refuses while a run
          // of the source is unfinished: the item waits, and says until when.
          <DropdownMenuItem
            icon={<ListOrdered />}
            data-plan-parts=""
            disabled={running}
            {...(running && waitReason ? { description: waitReason } : {})}
            onSelect={() => {
              chosen.current = true;
              plan.onSelect();
            }}
          >
            {plan.label}
          </DropdownMenuItem>
        ) : null}
        {/* The irreversible action sits apart, in the danger tone (E6), whether it is available or
            waits with its reason: the menu has one look in every state (P6). */}
        {addPart || plan ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem
          icon={<Trash2 />}
          data-delete-source=""
          className="[&>span]:text-danger"
          disabled={!availability.enabled}
          {...(availability.enabled ? {} : { description: t("sourcePage.delete.busy") })}
          onSelect={() => {
            chosen.current = true;
            onDelete();
          }}
        >
          {t("sourcePage.actions.delete")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
