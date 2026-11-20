import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject
} from "react";
import type { MessageKey, Translator } from "@app/i18n";

import { ActivityHost } from "../components/activity/ActivityHost";
import type { ActivityNavigation } from "../components/activity/activity-model";
import { cn } from "../lib/cn";
import { AddStatusSlot } from "./add/AddFailureNotice";
import { AddMenu } from "./add/AddMenu";
import type { AddFlow } from "./add/add-flow";
import { DropHost } from "./add/DropOverlay";
import type { WorkspacePlace } from "./destinations";
import { keymap, type KeymapResult } from "./keymap";
import { NavigatorHost, navigatorIsEmpty } from "./NavigatorHost";
import { isEditableElement } from "./QuickLookModel";
import { Rail } from "./Rail";
import {
  destinationTitleKeys,
  hasNavigator,
  layoutCustomProperties,
  nextRegion,
  pillDropsWaiting,
  type RegionId
} from "./shell-model";
import { TitleBar } from "./TitleBar";
import { useInboxCount, useNavigatorTree } from "./use-shell-data";

export interface ShellProps {
  t: Translator;
  place: WorkspacePlace;
  /** The destination's navigator is on (`workspace.navigator[destination]`). */
  navigatorOn: boolean;
  /** Focus mode keeps the navigator host out of the way. */
  navigatorHidden?: boolean;
  /** The destination's own navigator, hosted in place of the top-level list (T141). */
  navigator?: ReactNode;
  /** False until the library is open: nothing is asked of the database before it is ready. */
  dataEnabled?: boolean;
  onGo: (place: WorkspacePlace) => void;
  /** Cmd-K and the omni trigger. */
  onOpenPalette: () => void;
  /** Adicionar and the window's drop: the flow behind Cmd-N, the split button and the drop overlay. */
  addFlow: AddFlow;
  /** What an action of the Activity drawer leads to (a place in Settings). */
  onNavigateActivity: (to: ActivityNavigation) => void;
  onOpenInbox: () => void;
  /** Opens a topic of the navigator host's default list beside the focused panel. */
  onOpenTopic?: (topicId: string) => void;
  /** The context panel (T143), docked or a strip, right of the content; absent while it is hidden. */
  context?: ReactNode;
  /** A shortcut the shell reads but does not carry out (⌥1-⌥6): the host's workspace handler. */
  onWorkspaceKey?: (result: KeymapResult) => void;
  /** The destination's content: the panel stack (T136) and Settings. */
  children: ReactNode;
}

/** The shell's state for its frame: what its own reads say (the Inbox count and the tree). */
export function shellState(
  inbox: { status: "loading" | "error" | "ready" },
  tree: { status: "loading" | "error" | "ready"; empty?: boolean } | null
): "loading" | "empty" | "error" | "success" {
  const reads = tree ? [inbox, tree] : [inbox];
  if (reads.some((read) => read.status === "error")) return "error";
  if (reads.some((read) => read.status === "loading")) return "loading";
  return tree?.empty ? "empty" : "success";
}

/** The title bar's name: Ajustes, or the destination's own full name. */
export function titleKey(place: WorkspacePlace): MessageKey {
  return place === "settings" ? "workspace.rail.settings" : destinationTitleKeys[place];
}

/** Tracks the window's width: the shell's tier and its title bar follow it. No timer. */
function useWidth(element: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth
  );
  useEffect(() => {
    const node = element.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

const focusable =
  "[aria-current='page'], [data-omni], button:not([disabled]), a[href], input, [tabindex='0']";

/** The part of a key event `shellKey` reads: the keymap's fields and the element that has the key. */
export type ShellKeyEvent = Pick<
  KeyboardEvent,
  "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "isComposing" | "target"
>;

/**
 * The shortcuts no menu item carries, which the shell answers on the document: F6 and Shift-F6
 * (regions) and ⌥1-⌥6 (the context panel's tabs, design record §5.6 and §12). ⌥1-⌥6 are read by key
 * code (on macOS Option-5 types "∞") and never inside a text field or editor, where Option-digit
 * types a character; a menu accelerator cannot tell where focus is, so they are not menu items.
 */
export function shellKey(event: ShellKeyEvent): KeymapResult | null {
  const result = keymap({
    key: event.key,
    code: event.code,
    metaKey: event.metaKey,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    isComposing: event.isComposing,
    editable: isEditableElement(event.target as Element | null)
  });
  return result?.type === "cycleRegion" || result?.type === "contextTab" ? result : null;
}

/** Moves focus into a region: its current item, its first control, or the region itself. */
function focusRegion(root: HTMLElement, id: RegionId): void {
  const region = root.querySelector<HTMLElement>(`[data-region="${id}"]`);
  if (!region) return;
  (region.querySelector<HTMLElement>(focusable) ?? region).focus();
}

/**
 * The shell (design record §3): the rail, the title bar, the navigator host and the destination's
 * content, on the desk colour. It writes the layout constants of `layout-config.ts` onto its element
 * as custom properties for the stylesheet and the panel stack, keeps F6 and Shift-F6 cycling the
 * regions (rail, top bar, navigator, stack, context), hands ⌥1-⌥6 to its host and reports its own state on its frame
 * (`data-surface`, `data-state`) from the two reads the chrome makes: the Inbox count behind the
 * rail's badge and the top level of the tree behind the navigator.
 */
export function Shell({
  t,
  place,
  navigatorOn,
  navigatorHidden = false,
  navigator,
  dataEnabled = true,
  onGo,
  onOpenPalette,
  addFlow,
  onNavigateActivity,
  onOpenInbox,
  onOpenTopic,
  context,
  onWorkspaceKey,
  children
}: ShellProps) {
  const root = useRef<HTMLDivElement>(null);
  const width = useWidth(root);
  const showNavigator = hasNavigator(place) && navigatorOn && !navigatorHidden;
  const inbox = useInboxCount(dataEnabled);
  const tree = useNavigatorTree(dataEnabled && showNavigator);
  const state = shellState(
    inbox,
    showNavigator
      ? { status: tree.status, empty: tree.status === "ready" && navigatorIsEmpty(tree.value) }
      : null
  );

  // F6, Shift-F6 and ⌥1-⌥6 (`shellKey`): the other accelerators belong to the application menu,
  // which fires them once.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const node = root.current;
      if (!node || event.defaultPrevented) return;
      const result = shellKey(event);
      if (!result) return;
      event.preventDefault();
      if (result.type !== "cycleRegion") {
        onWorkspaceKey?.(result);
        return;
      }
      const present = [...node.querySelectorAll<HTMLElement>("[data-region]")].map(
        (region) => region.dataset.region as RegionId
      );
      const active = document.activeElement?.closest<HTMLElement>("[data-region]");
      const current = (active?.dataset.region as RegionId | undefined) ?? null;
      const next = nextRegion(present, current, result.delta);
      if (next) focusRegion(node, next);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onWorkspaceKey]);

  const title = t(titleKey(place));

  return (
    <div
      ref={root}
      data-surface="shell"
      data-state={state}
      style={layoutCustomProperties(width) as CSSProperties}
      className={cn(
        "grid h-screen min-w-0 grid-cols-[var(--rail-w)_minmax(0,1fr)] grid-rows-[var(--top-h)_minmax(0,1fr)]",
        "overflow-hidden bg-background text-foreground"
      )}
    >
      <div className="row-span-2 min-h-0">
        <Rail t={t} place={place} inbox={inbox} onGo={onGo} onRetryInbox={inbox.retry} />
      </div>
      <TitleBar
        t={t}
        title={title}
        onOpenPalette={onOpenPalette}
        add={<AddMenu t={t} flow={addFlow} />}
        status={
          <AddStatusSlot t={t} flow={addFlow}>
            <ActivityHost
              t={t}
              onNavigate={onNavigateActivity}
              onOpenInbox={onOpenInbox}
              hideNeedsYou={place === "home"}
              compact={pillDropsWaiting(width)}
            />
          </AddStatusSlot>
        }
      />
      <div className="flex min-h-0 min-w-0">
        {showNavigator ? (
          <NavigatorHost
            t={t}
            tree={tree}
            compact={pillDropsWaiting(width)}
            {...(onOpenTopic ? { onOpenTopic } : {})}
          >
            {navigator}
          </NavigatorHost>
        ) : null}
        <main
          aria-label={t("workspace.regions.content")}
          data-region="stack"
          tabIndex={-1}
          className="relative min-h-0 min-w-0 flex-1 overflow-hidden focus-visible:outline-none"
        >
          {children}
        </main>
        {context}
      </div>
      <DropHost t={t} flow={addFlow} />
    </div>
  );
}
