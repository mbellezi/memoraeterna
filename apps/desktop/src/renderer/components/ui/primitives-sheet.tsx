import { useCallback, useEffect, useState, type ReactNode } from "react";
import { FileText, FolderPlus, Link2, PanelRight, Search } from "lucide-react";
import type { Translator } from "@app/i18n";
import { Button } from "./button";
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut
} from "./command";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from "./context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "./dropdown-menu";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "./hover-card";
import { Kbd } from "./kbd";
import { LoadingState, SkeletonRows } from "./skeleton";
import { ScrollArea } from "./scroll-area";
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader } from "./sheet";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group";
import { Tooltip } from "./tooltip";
import type { SheetCopy } from "./primitives-sheet-copy";

/**
 * The primitives sheet: every first-party primitive of `components/ui` on the tokens, in one place,
 * for the screens tool and for anyone choosing a control. It is a developer reference, not product
 * UI: nothing imports it except its screen module, so its labels are not product copy and it is
 * not part of the shipped bundle. Its words come from the screen module (`SheetCopy`, in the capture's
 * language), not from the product's locales. The "States" block is live: it loads a short sample list and
 * shows the loading, empty, error or success state that load is in, which is what the frame reports.
 */
export interface PrimitiveSample {
  id: string;
  title: string;
  meta: string;
}

type SampleState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; rows: readonly PrimitiveSample[] };

function useSamples(load: () => Promise<readonly PrimitiveSample[]>) {
  const [state, setState] = useState<SampleState>({ status: "loading" });
  const fetchRows = useCallback(() => {
    load().then(
      (rows) => setState({ status: "ready", rows }),
      (error: unknown) =>
        setState({
          status: "error",
          message: error instanceof Error ? error.message : String(error)
        })
    );
  }, [load]);
  useEffect(() => {
    fetchRows();
  }, [fetchRows]);
  const retry = useCallback(() => {
    setState({ status: "loading" });
    fetchRows();
  }, [fetchRows]);
  return { state, retry };
}

const frameState = (state: SampleState): string =>
  state.status === "ready" ? (state.rows.length === 0 ? "empty" : "success") : state.status;

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3 rounded-lg border border-border bg-surface p-4 shadow-[var(--shadow-sheet)]">
      <h2 className="m-0 text-xs font-semibold text-secondary-foreground">{title}</h2>
      {children}
    </section>
  );
}

function ControlsBlock({ copy }: { copy: SheetCopy["controls"] }) {
  const [density, setDensity] = useState("comfortable");
  return (
    <Block title={copy.heading}>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary">
          {copy.add} <Kbd tone="on-solid">⌘N</Kbd>
        </Button>
        <Button variant="secondary">{copy.secondary}</Button>
        <Button variant="ghost">{copy.quiet}</Button>
        <Button variant="link">{copy.link}</Button>
        <Tooltip label={copy.searchLabel} shortcut="⌘K" side="top">
          <Button variant="ghost" aria-label={copy.searchLabel}>
            <Search aria-hidden="true" />
          </Button>
        </Tooltip>
        {/* Held open, so a capture shows the tooltip itself: label, shortcut, side. */}
        <Tooltip label={copy.openBesideLabel} shortcut="⌥↵" side="right" open portal={false}>
          <Button variant="ghost" aria-label={copy.openBesideLabel}>
            <PanelRight aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>
      <ToggleGroup label={copy.density} value={density} onValueChange={setDensity}>
        <ToggleGroupItem value="comfortable">{copy.comfortable}</ToggleGroupItem>
        <ToggleGroupItem value="compact">{copy.compact}</ToggleGroupItem>
      </ToggleGroup>
      <p className="m-0 flex flex-wrap items-center gap-1 text-sm text-secondary-foreground">
        <Kbd>Esc</Kbd> {copy.keys.close} · <Kbd>↵</Kbd> {copy.keys.open} · <Kbd>⌥↵</Kbd>{" "}
        {copy.keys.openHere} · <Kbd>Space</Kbd> {copy.keys.peek}
      </p>
    </Block>
  );
}

function MenusBlock({ copy }: { copy: SheetCopy["menus"] }) {
  return (
    <Block title={copy.heading}>
      <div className="flex flex-wrap items-start gap-3">
        <DropdownMenu open modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary">{copy.add}</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent portal={false} align="start" side="bottom" className="w-56">
            <DropdownMenuItem icon={<FileText />} shortcut="⌘N">
              {copy.addFile}
            </DropdownMenuItem>
            <DropdownMenuItem icon={<Link2 />} description={copy.addLinkHelp}>
              {copy.addLink}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon={<FolderPlus />}>{copy.moreWays}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ContextMenu>
          <ContextMenuTrigger className="rounded-md border border-dashed border-border-strong px-3 py-2 text-sm text-secondary-foreground">
            {copy.rightClick}
          </ContextMenuTrigger>
          <ContextMenuContent portal={false}>
            <ContextMenuItem>{copy.openBeside}</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      </div>
      <div className="h-48" aria-hidden="true" />
    </Block>
  );
}

function HoverCardBlock({ copy }: { copy: SheetCopy["hoverCard"] }) {
  return (
    <Block title={copy.heading}>
      <HoverCard open>
        <HoverCardTrigger asChild>
          <a href="#primitives" className="text-sm text-accent underline underline-offset-2">
            {copy.trigger}
          </a>
        </HoverCardTrigger>
        <HoverCardContent portal={false} side="bottom" className="w-72">
          <p className="m-0 text-xs text-muted-foreground">{copy.kind}</p>
          <p className="m-0 font-reading text-base font-semibold">{copy.title}</p>
          <p className="m-0 text-sm text-secondary-foreground">{copy.body}</p>
        </HoverCardContent>
      </HoverCard>
      <div className="h-24" aria-hidden="true" />
    </Block>
  );
}

function PaletteBlock({ copy }: { copy: SheetCopy["palette"] }) {
  return (
    <Block title={copy.heading}>
      <div className="overflow-hidden rounded-xl border border-border-strong">
        <Command shouldFilter={false} label={copy.label} value={copy.item}>
          <CommandInput placeholder={copy.placeholder} />
          <CommandList>
            <CommandGroup heading={copy.bestMatch}>
              <CommandItem value={copy.item}>
                <FileText aria-hidden="true" /> {copy.item}
                <CommandShortcut>{copy.itemKind}</CommandShortcut>
              </CommandItem>
            </CommandGroup>
            <CommandGroup heading={copy.doGroup}>
              <CommandItem value={copy.goToMap}>
                {copy.goToMap} <CommandShortcut>⌘5</CommandShortcut>
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </div>
    </Block>
  );
}

function QuickLookBlock({ copy }: { copy: SheetCopy["quickLook"] }) {
  return (
    <Block title={copy.heading}>
      <Sheet open>
        <SheetContent
          title={copy.title}
          portal={false}
          lift
          className="static! mx-auto max-w-full! translate-x-0!"
        >
          <SheetHeader className="flex-wrap gap-x-4 gap-y-1">
            <span>{copy.peeking}</span>
            <span>
              <Kbd>Space</Kbd> {copy.closes}
            </span>
            <span>
              <Kbd>↵</Kbd> {copy.opensBeside}
            </span>
            <span>
              <Kbd>↑↓</Kbd> {copy.peekNext}
            </span>
            <span>
              <Kbd>⌥↵</Kbd> {copy.openHere}
            </span>
          </SheetHeader>
          <SheetBody>
            <p className="m-0 text-xs text-muted-foreground">{copy.meta}</p>
            <p className="m-0 font-reading text-xl font-semibold">{copy.title}</p>
            <p className="m-0 font-reading text-reading text-secondary-foreground">{copy.body}</p>
            <p className="m-0 text-xs text-muted-foreground">{copy.counts}</p>
          </SheetBody>
          <SheetFooter>
            <span>
              <Kbd>Esc</Kbd> {copy.close}
            </span>
            <span className="text-muted-foreground">{copy.note}</span>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </Block>
  );
}

function StatesBlock({
  t,
  copy,
  state,
  retry
}: {
  t: Translator;
  copy: SheetCopy["states"];
  state: SampleState;
  retry: () => void;
}) {
  return (
    <Block title={copy.heading}>
      {state.status === "loading" ? (
        <LoadingState t={t}>
          <SkeletonRows rows={5} className="h-40" />
        </LoadingState>
      ) : state.status === "error" ? (
        <ErrorState
          t={t}
          message={copy.errorMessage}
          kept={copy.errorKept}
          onRetry={retry}
          details={state.message}
        />
      ) : state.rows.length === 0 ? (
        <EmptyState
          headline={copy.emptyHeadline}
          action={<Button variant="primary">{copy.emptyAction}</Button>}
        >
          {copy.emptyBody}
        </EmptyState>
      ) : (
        <ScrollArea className="h-40">
          <ul className="m-0 grid list-none gap-1 p-0">
            {state.rows.map((row) => (
              <li
                key={row.id}
                className="flex items-baseline gap-3 rounded-md px-2 py-1 text-sm hover:bg-surface-hover"
              >
                <span className="min-w-0 flex-1 font-medium">{row.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{row.meta}</span>
              </li>
            ))}
          </ul>
        </ScrollArea>
      )}
    </Block>
  );
}

/** The sheet. `load` answers the sample list of the States block (the screen module's fake `window.app`). */
export function PrimitivesSheet({
  t,
  copy,
  load
}: {
  t: Translator;
  copy: SheetCopy;
  load: () => Promise<readonly PrimitiveSample[]>;
}) {
  const { state, retry } = useSamples(load);
  return (
    <div
      data-surface="primitives"
      data-state={frameState(state)}
      className="grid min-w-0 gap-4 bg-background p-6 text-foreground"
    >
      <h1 className="m-0 font-reading text-2xl font-semibold">{copy.title}</h1>
      <div className="grid min-w-0 grid-cols-2 gap-4">
        <div className="grid min-w-0 content-start gap-4">
          <ControlsBlock copy={copy.controls} />
          <StatesBlock t={t} copy={copy.states} state={state} retry={retry} />
          <PaletteBlock copy={copy.palette} />
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <MenusBlock copy={copy.menus} />
          <HoverCardBlock copy={copy.hoverCard} />
          <QuickLookBlock copy={copy.quickLook} />
        </div>
      </div>
    </div>
  );
}
