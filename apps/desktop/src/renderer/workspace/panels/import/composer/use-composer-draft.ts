import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { composerConfig } from "./composer-config";
import { draftHasContent, removeDraft, writeDraft, type ComposerDraftValue } from "./draft-store";

/** What the open composer holds, as the draft keeps it. */
export type DraftContent = Omit<ComposerDraftValue, "v" | "savedAt">;

/** The text a draft would keep: the text and every part's title and text. */
export function draftTextLength(draft: DraftContent): number {
  return (
    draft.text.length +
    (draft.parts ?? []).reduce((sum, part) => sum + part.title.length + part.content.length, 0)
  );
}

/** The status row's right side: nothing yet, kept at a time, or a write the storage refused. */
export type DraftState = { kind: "idle" } | { kind: "kept"; at: Date } | { kind: "failed" };

/**
 * Keeps the open composer's draft (D46 "Draft"): written 500 ms *(cal.)* after the last change and
 * at once when the composer closes with a change still waiting; removed when nothing written is
 * left. A text over `draftMaxTextChars` or a write the storage refuses removes the previous draft
 * (never restored as if current) and says the draft is not kept. `hold` stops the writes while a save
 * is in flight (the panel removes the draft once the save lands), and lets them go on if it fails.
 * The content's parts are separate arguments so a keystroke compares references, not the text.
 */
export function useComposerDraft(enabled: boolean, content: DraftContent) {
  const [state, setState] = useState<DraftState>({ kind: "idle" });
  const latest = useRef(content);
  useLayoutEffect(() => {
    latest.current = content;
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(false);
  const held = useRef(false);
  const first = useRef(true);
  const mounted = useRef(true);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!pending.current || held.current) return;
    pending.current = false;
    const draft = latest.current;
    if (!draftHasContent(draft)) {
      removeDraft();
      if (mounted.current) setState({ kind: "idle" });
      return;
    }
    const at = new Date();
    const ok =
      draftTextLength(draft) <= composerConfig.draftMaxTextChars &&
      writeDraft({ v: 1, ...draft, savedAt: at.toISOString() });
    // A draft too large to keep, or one the storage refused (its quota): the older one goes too, so
    // a reopen never restores a text older than the one on screen as if it were current.
    if (!ok) removeDraft();
    if (mounted.current) setState(ok ? { kind: "kept", at } : { kind: "failed" });
  }, []);

  const { kind, title, titleEdited, text, url, fields, parts } = content;
  useEffect(() => {
    if (!enabled) return;
    // The first render holds what the composer opened with (a restored draft is already stored).
    if (first.current) {
      first.current = false;
      return;
    }
    pending.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, composerConfig.draftDebounceMs);
  }, [enabled, flush, kind, title, titleEdited, text, url, fields, parts]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      flush();
    };
  }, [flush]);

  const hold = useCallback(
    (on: boolean) => {
      held.current = on;
      if (timer.current) clearTimeout(timer.current);
      timer.current =
        !on && pending.current ? setTimeout(flush, composerConfig.draftDebounceMs) : null;
    },
    [flush]
  );

  /** After a save or a discard: nothing waits, and nothing is written again from this composer. */
  const settle = useCallback(() => {
    pending.current = false;
    held.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  return { state, hold, settle };
}
