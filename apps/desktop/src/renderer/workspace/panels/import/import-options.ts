import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { addModeStorageKey, type AddFlow } from "../../add/add-flow";
import { effectiveMode, isImportMode, planOfMode, type ImportMode } from "../../add/add-model";

/**
 * What "Mais opções de importação" keeps (frame 1d): the mode ("Ao importar") is Add's stored
 * mode, one setting shown in two places; "Revisar a estrutura antes de importar" stays for the next
 * imports too. Both live in window storage, as Add's mode and the layout do; a storage that cannot
 * be read or written keeps the choice for this window only.
 */

export const reviewStructureStorageKey = "memora.import.reviewStructure";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    storage()?.setItem(key, value);
  } catch {
    // The choice still holds in this window.
  }
}

export interface ImportOptions {
  mode: ImportMode;
  /** True once a mode was chosen; until then the mode follows the writer's readiness. */
  modeChosen: boolean;
  reviewStructure: boolean;
}

const noSubscription = () => () => undefined;

/**
 * The import's options. With the app's Add flow, the mode is the flow's (a choice in Add's menu
 * shows here, a choice here is Add's); without it (tests, screens), the stored mode this hook reads.
 */
export function useImportOptions(writerRouteReady: boolean | null, flow: AddFlow | null = null) {
  const [chosenHere, setChosen] = useState<ImportMode | null>(() => {
    const stored = read(addModeStorageKey);
    return isImportMode(stored) ? stored : null;
  });
  const flowChosen = useSyncExternalStore(flow ? flow.subscribe : noSubscription, () =>
    flow ? flow.getSnapshot().chosen : null
  );
  const chosen = flow ? flowChosen : chosenHere;
  const [reviewStructure, setReview] = useState(() => read(reviewStructureStorageKey) === "true");
  const mode = effectiveMode(
    chosen,
    writerRouteReady === null
      ? { status: "loading" }
      : { status: "ready", writer: writerRouteReady }
  );
  const chooseMode = useCallback(
    (next: ImportMode) => {
      write(addModeStorageKey, next);
      setChosen(next);
      flow?.chooseMode(next);
    },
    [flow]
  );
  const setReviewStructure = useCallback((next: boolean) => {
    write(reviewStructureStorageKey, String(next));
    setReview(next);
  }, []);
  const plan = planOfMode(mode);
  return {
    options: { mode, modeChosen: chosen !== null, reviewStructure } satisfies ImportOptions,
    plan,
    chooseMode,
    setReviewStructure,
    settledPlan: useSettledPlan(plan, writerRouteReady)
  };
}

/**
 * The plan as it is when an import starts, not when the render that offered the button ran: a
 * choice made before the writer's readiness is known waits for it (as AddFlow does), so a file
 * chosen on mount is not processed in the mode the loading state happened to show.
 */
export function useSettledPlan(
  plan: ReturnType<typeof planOfMode>,
  writerRouteReady: boolean | null
) {
  const planNow = useRef(plan);
  const known = useRef(writerRouteReady !== null);
  const waiters = useRef<Array<() => void>>([]);
  useEffect(() => {
    planNow.current = plan;
    known.current = writerRouteReady !== null;
    if (known.current) for (const resolve of waiters.current.splice(0)) resolve();
  }, [plan, writerRouteReady]);
  return useCallback(async () => {
    if (!known.current) await new Promise<void>((resolve) => waiters.current.push(resolve));
    return planNow.current;
  }, []);
}
