import { createContext, useState, useSyncExternalStore } from "react";

import type { SourceItemType } from "@app/domain";

import { useStableCallback } from "../../lib/stable-callback";
import { AddFlow, type AddFlowOptions, type AddFlowSnapshot } from "./add-flow";

function browserStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * The app's one Add flow: it lives as long as the window, reads through `window.app`, and calls
 * the app back to show a Source or the import panel. The callbacks may change every render; the
 * flow does not.
 */
export function useAddFlow(callbacks: {
  openSource: (sourceItemId: string) => void;
  openImportPanel: (kind?: SourceItemType) => void;
  openPart: (parentId: string, slot?: number) => void;
  reviewChapters: NonNullable<AddFlowOptions["reviewChapters"]>;
}): AddFlow {
  const openSource = useStableCallback(callbacks.openSource);
  const openImportPanel = useStableCallback(callbacks.openImportPanel);
  const openPart = useStableCallback(callbacks.openPart);
  const reviewChapters = useStableCallback(callbacks.reviewChapters);
  const [flow] = useState(
    () =>
      new AddFlow({
        api: () => window.app,
        openSource,
        openImportPanel,
        openPart,
        reviewChapters,
        storage: browserStorage()
      })
  );
  return flow;
}

/**
 * The app's Add flow for what sits below the app (D46: the composer's mode chip is Add's mode, one
 * setting shown in two places). Null outside the app: tests and the screens keep their own mode.
 */
export const AddFlowContext = createContext<AddFlow | null>(null);

/** The flow's snapshot, re-read when it changes. */
export function useAddFlowSnapshot(flow: AddFlow): AddFlowSnapshot {
  return useSyncExternalStore(flow.subscribe, flow.getSnapshot, flow.getSnapshot);
}
