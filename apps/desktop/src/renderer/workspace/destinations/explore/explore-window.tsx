import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { navigatorIsEmpty } from "../../NavigatorHost";
import { layoutCustomProperties } from "../../shell-model";
import { useNavigatorTree } from "../../use-shell-data";
import { useViewportWidth } from "../../use-workspace";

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
