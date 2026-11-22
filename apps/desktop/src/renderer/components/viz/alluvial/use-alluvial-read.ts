import { useCallback, useEffect, useState } from "react";
import type { ChangesDiff } from "@app/domain";

import type { DesktopApi } from "../../../../shared/ipc";
import type { AlluvialLoad } from "./AlluvialFigure";

const appOf = (): DesktopApi | undefined =>
  typeof window === "undefined" ? undefined : window.app;

/**
 * Reads one structure change-set's diff for the alluvial (`changes.diff` with `includeSiblings`, spec
 * §3.2: the unchanged siblings are the stay blocks and the fold) while `changeSetId` is set: once
 * when it is set or changes, again on "Tentar de novo". Nothing polls; an answer for an older id is
 * dropped. A change-set that is gone is `missing`; a diff that is not a topic diff too.
 */
export function useAlluvialRead(changeSetId: string | null): AlluvialLoad | null {
  // The answer with the read it answers (id and attempt): any other read shows as loading, so the
  // effect never sets a loading state itself.
  const [entry, setEntry] = useState<{ id: string; attempt: number; load: AlluvialLoad } | null>(
    null
  );
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  useEffect(() => {
    if (changeSetId === null) return;
    let live = true;
    const app = appOf();
    const read: Promise<ChangesDiff | null> = app
      ? app.changes.diff({ kind: "topic", id: changeSetId, includeSiblings: true })
      : Promise.reject(new Error("window.app is not available"));
    read.then(
      (diff) => {
        if (!live) return;
        setEntry({
          id: changeSetId,
          attempt,
          load: diff && diff.kind === "topic" ? { status: "ready", diff } : { status: "missing" }
        });
      },
      () => {
        if (live) setEntry({ id: changeSetId, attempt, load: { status: "error", onRetry: retry } });
      }
    );
    return () => {
      live = false;
    };
  }, [changeSetId, attempt, retry]);
  if (changeSetId === null) return null;
  return entry && entry.id === changeSetId && entry.attempt === attempt
    ? entry.load
    : { status: "loading" };
}
