import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode
} from "react";
import type { Translator } from "@app/i18n";

import { ContextPanel, contextTabRegistry } from "./ContextPanel";
import type { ContextDock } from "./context-dock";
import { contextLeftOut, focusedObject } from "./context-model";
import { contextMode } from "./layout-config";
import type { KeymapResult } from "./keymap";
import {
  contextTabFor,
  type ContextTabId,
  type WorkspaceAction,
  type WorkspaceState
} from "./state";

/**
 * The context panel as the application hosts it: whether it is shown (the workspace's `context`
 * flag, the stack on screen, no focus mode), the object and tab it follows, and the commands that
 * reach it (⌘⇧\ and ⌥1-⌥6). Below 1280 px the panel is a strip, and ⌘⇧\ opens and closes its
 * overlay instead of hiding it.
 */
export interface ContextHost {
  /** The panel, or null while it is not shown. */
  element: ReactNode;
  /** The shell reserves room for the panel (`LayoutChrome.context`). */
  present: boolean;
  /** Handles a keymap result that concerns the panel; false means the caller dispatches it. */
  command: (result: KeymapResult) => boolean;
  /** What the stack's panels read of the panel (`ContextDockContext`): docked, and how to link. */
  dock: ContextDock;
}

/**
 * What ⌘⇧\ does below 1280 px (design record §5.6: "a click or ⌘⇧\ opens a 304 overlay"): it opens
 * or closes the strip's overlay, and from a hidden panel it shows the strip with its overlay open,
 * so one press always shows the context. Null where it is not the panel's to handle (docked, where
 * the caller's toggle shows or hides the panel; no stack on screen; focus mode).
 */
export function contextToggle(input: {
  mode: "docked" | "strip";
  context: boolean;
  stackShown: boolean;
  focusMode: boolean;
  open: boolean;
}): { show: boolean; open: boolean } | null {
  if (input.mode !== "strip" || !input.stackShown || input.focusMode) return null;
  if (!input.context) return { show: true, open: true };
  return { show: false, open: !input.open };
}

/**
 * What ⌥1-⌥6 do (design record §5.6 and §12, "every stack"): choose that tab for the focused
 * object's kind, show the panel when it is hidden, and open the strip's overlay below 1280 px. Null
 * where the chord does nothing: no stack on screen (Ajustes), focus mode, or a tab this panel does
 * not have (`available`, the registered tabs).
 */
export function contextTabPress(input: {
  tab: ContextTabId;
  available: readonly ContextTabId[];
  mode: "docked" | "strip";
  context: boolean;
  stackShown: boolean;
  focusMode: boolean;
}): { show: boolean; open: boolean } | null {
  if (!input.stackShown || input.focusMode || !input.available.includes(input.tab)) return null;
  return { show: !input.context, open: input.mode === "strip" };
}

/** The tabs the panel has: one per `context/*-tab.tsx`. */
const registeredTabs: readonly ContextTabId[] = contextTabRegistry.map((entry) => entry.tab);

export function useContextPanel(options: {
  t: Translator;
  workspace: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
  viewportWidth: number;
  /** The destination's stack is on screen (Settings covers it otherwise). */
  stackShown: boolean;
  focusMode: boolean;
  /** Starts linking a note to another; absent, the panel does not offer "Ligar a outra nota". */
  onLink?: (address: string) => void;
}): ContextHost {
  const { t, workspace, dispatch, viewportWidth, stackShown, focusMode, onLink } = options;
  const [open, setOpen] = useState(false);
  // ⌘⇧\ showed the docked panel: its first focusable target takes focus once it is drawn, as the
  // overlay's opening does (Perguntar's field, else the selected tab).
  const [focusPending, setFocusPending] = useState(false);
  const mode = contextMode(viewportWidth);
  const present = workspace.context && stackShown && !focusMode && !contextLeftOut(workspace);
  const focus = focusedObject(workspace);
  const tab: ContextTabId = focus ? contextTabFor(workspace, focus.kind) : "connections";
  const stack =
    workspace.destination === "settings" ? null : workspace.stacks[workspace.destination];

  const onTab = useCallback(
    (next: ContextTabId) => {
      if (focus) dispatch({ type: "setContextTab", kind: focus.kind, tab: next });
    },
    [focus, dispatch]
  );
  const onOpen = useCallback(
    (address: string, options?: { replace?: boolean }) => {
      if (!stack) return;
      dispatch({
        type: "open",
        address,
        from: stack.focus,
        mode: options?.replace ? "replace" : "push"
      });
      // An overlay gives the panel back to what was opened.
      setOpen(false);
    },
    [stack, dispatch]
  );

  const command = (result: KeymapResult): boolean => {
    // Where the panel is left out (the Map with nothing open), its commands have nothing to show.
    if (
      (result.type === "toggleContext" || result.type === "contextTab") &&
      contextLeftOut(workspace)
    )
      return true;
    if (result.type === "toggleContext") {
      const next = contextToggle({
        mode,
        context: workspace.context,
        stackShown,
        focusMode,
        open
      });
      if (!next) {
        // Docked, the caller's toggle shows or hides the panel; one that it shows takes focus.
        setFocusPending(mode === "docked" && stackShown && !focusMode && !workspace.context);
        return false;
      }
      if (next.show) dispatch({ type: "toggleContext" });
      setOpen(next.open);
      return true;
    }
    if (result.type === "contextTab") {
      const next = contextTabPress({
        tab: result.tab,
        available: registeredTabs,
        mode,
        context: workspace.context,
        stackShown,
        focusMode
      });
      if (!next) return true;
      if (next.show) dispatch({ type: "toggleContext" });
      if (focus) onTab(result.tab);
      if (next.open) setOpen(true);
      return true;
    }
    return false;
  };

  // The panels read a stable value: the host's link callback may be a new function each render.
  const linkRef = useRef(onLink);
  // "Ver no Histórico" (design record §6.2) shows a tab as ⌥1-⌥6 do, with this render's state.
  const showRef = useRef<(tab: ContextTabId) => void>(() => undefined);
  useEffect(() => {
    linkRef.current = onLink;
    showRef.current = (next) => {
      command({ type: "contextTab", tab: next });
    };
  });
  const hasLink = onLink !== undefined;
  const link = useCallback((address: string) => linkRef.current?.(address), []);
  const showTab = useCallback((next: ContextTabId) => showRef.current(next), []);
  const docked = present && mode === "docked";
  // In focus mode the context stays hidden (design record §8 rule 9): nothing offers to show it.
  const canShow = stackShown && !focusMode;
  const dock = useMemo<ContextDock>(
    () => ({ docked, onLink: hasLink ? link : null, onShowTab: canShow ? showTab : null }),
    [docked, hasLink, link, canShow, showTab]
  );
  const onFocusHandled = useCallback(() => setFocusPending(false), []);

  return {
    present,
    command,
    dock,
    element: present ? (
      <ContextPanel
        t={t}
        focus={focus}
        tab={tab}
        onTab={onTab}
        mode={mode}
        open={open}
        onOpenChange={setOpen}
        onOpen={onOpen}
        {...(onLink ? { onLink } : {})}
        shown={stackShown}
        focusRequested={focusPending}
        onFocusHandled={onFocusHandled}
      />
    ) : null
  };
}
