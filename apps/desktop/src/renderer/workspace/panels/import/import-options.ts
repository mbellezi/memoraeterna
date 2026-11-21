import { useCallback, useState } from "react";

import { addModeStorageKey } from "../../add/add-flow";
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

export function useImportOptions(writerRouteReady: boolean | null) {
  const [chosen, setChosen] = useState<ImportMode | null>(() => {
    const stored = read(addModeStorageKey);
    return isImportMode(stored) ? stored : null;
  });
  const [reviewStructure, setReview] = useState(() => read(reviewStructureStorageKey) === "true");
  const mode = effectiveMode(
    chosen,
    writerRouteReady === null
      ? { status: "loading" }
      : { status: "ready", writer: writerRouteReady }
  );
  const chooseMode = useCallback((next: ImportMode) => {
    write(addModeStorageKey, next);
    setChosen(next);
  }, []);
  const setReviewStructure = useCallback((next: boolean) => {
    write(reviewStructureStorageKey, String(next));
    setReview(next);
  }, []);
  return {
    options: { mode, modeChosen: chosen !== null, reviewStructure } satisfies ImportOptions,
    plan: planOfMode(mode),
    chooseMode,
    setReviewStructure
  };
}
