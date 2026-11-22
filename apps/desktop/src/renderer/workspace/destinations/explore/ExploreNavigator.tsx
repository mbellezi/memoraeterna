import { useEffect, useState, type CSSProperties, type Dispatch, type ReactNode } from "react";
import { formatObjectAddress, parseObjectAddress } from "@app/domain";
import type { Translator } from "@app/i18n";

import { TopicNavigator } from "../../../components/topics/TopicNavigator";
import type { FollowedLeaf } from "../../../components/topics/topic-navigator-store";
import { tierFor } from "../../layout-config";
import { navigatorIsEmpty } from "../../NavigatorHost";
import { layoutCustomProperties } from "../../shell-model";
import { useNavigatorTree } from "../../use-shell-data";
import { useViewportWidth } from "../../use-workspace";
import type { WorkspaceAction, WorkspaceState } from "../../state";

/**
 * Explore's navigator (design record 5.3): the topic tree hosted in the navigator column. A click
 * on a topic, a note or a source opens it beside the focused panel of Explore's stack and never
 * leaves Explore; the tree follows the top panel: a topic, or the topic a note or source is placed
 * in, with that leaf marked among its neighbours; "Show only this branch"
 * hoists the tree to a topic, and the breadcrumb at its top brings the whole tree back.
 */

/** The object the top panel of Explore shows, as its address parses; null with no panel. */
function topObject(workspace: WorkspaceState) {
  const stack = workspace.stacks.explore;
  const panel = stack.panels[stack.focus];
  const address = panel?.history[panel.index];
  return address ? parseObjectAddress(address) : null;
}

/** The topic the top panel of Explore shows, which the tree follows; null for another kind. */
export function followedTopic(workspace: WorkspaceState): string | null {
  const parsed = topObject(workspace);
  return parsed?.kind === "topic" ? parsed.id : null;
}

/**
 * The note or source the top panel shows, which the tree follows to its topic (design record 5.3).
 * Entities and questions are not leaves of the tree, so they leave it as it is.
 */
export function followedLeaf(workspace: WorkspaceState): FollowedLeaf | null {
  const parsed = topObject(workspace);
  return parsed?.kind === "note" || parsed?.kind === "source"
    ? { kind: parsed.kind, id: parsed.id }
    : null;
}

/** The hoist the "Show only this branch" command applies: the topic in the top panel, else none. */
export function hoistAction(workspace: WorkspaceState): WorkspaceAction | null {
  const topicId = followedTopic(workspace);
  return topicId === null ? null : { type: "hoist", topicId };
}

export interface ExploreNavigatorProps {
  t: Translator;
  workspace: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
  /** Whether Explore's root is on screen beside the tree; by default, when no panel is open. */
  rootShown?: boolean | undefined;
}

export function ExploreNavigator({ t, workspace, dispatch, rootShown }: ExploreNavigatorProps) {
  // At 960-1179 px a row's count shows on hover, focus and the open row (design record 5.3).
  const compact = tierFor(useViewportWidth()).name === "compact";
  const openBeside = (address: string) =>
    dispatch({
      type: "open",
      address,
      from: workspace.stacks.explore.focus,
      mode: "push"
    });
  return (
    <TopicNavigator
      t={t}
      active
      selectedTopicId={followedTopic(workspace)}
      followed={followedLeaf(workspace)}
      quietCounts={compact}
      // With no panel open Explore's root is on screen, and it carries the retry of a failed read.
      retryBeside={rootShown ?? workspace.stacks.explore.panels.length === 0}
      hoistId={workspace.hoist}
      onExitHoist={() => dispatch({ type: "hoist", topicId: null })}
      onOpenTopic={(id) => openBeside(formatObjectAddress({ kind: "topic", id }))}
      onOpenSource={(sourceItemId, atomicNoteId) =>
        openBeside(
          atomicNoteId
            ? formatObjectAddress({ kind: "note", id: atomicNoteId })
            : formatObjectAddress({ kind: "source", id: sourceItemId })
        )
      }
      onOpenObject={openBeside}
    />
  );
}

/**
 * The frame of the "Explore with a note open" screen (T222): the shell's column and the desk beside
 * it, reporting the navigator's own read as Explore's root does. Once the tree is read the state
 * waits for the follow of the open note (a few reads: its place, its topic's leaves), so a capture
 * shows the window under the topic and not the tree before it opened.
 */
export const exploreWindowSurface = "destination-explore-window";

/** How long after mounting the tree is given to follow the open note before it reports success. */
const followMs = 600;

export function ExploreWindowFrame({ children }: { children: ReactNode }) {
  const width = useViewportWidth();
  const tree = useNavigatorTree(true);
  const [followed, setFollowed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setFollowed(true), followMs);
    return () => clearTimeout(timer);
  }, []);
  const state =
    tree.status === "loading"
      ? "loading"
      : tree.status === "error"
        ? "error"
        : navigatorIsEmpty(tree.value)
          ? "empty"
          : followed
            ? "success"
            : "loading";
  return (
    <div
      data-surface={exploreWindowSurface}
      data-state={state}
      className="flex h-full bg-background"
      style={layoutCustomProperties(width) as CSSProperties}
    >
      {children}
    </div>
  );
}
