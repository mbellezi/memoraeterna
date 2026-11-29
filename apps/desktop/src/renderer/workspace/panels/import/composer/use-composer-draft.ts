import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { composerConfig } from "./composer-config";
import {
  draftHasContent,
  draftTextChars,
  noParentDraftKey,
  readDraft,
  removeDraft,
  holdOpenDraft,
  writeDraftWithin,
  type ComposerDraftValue,
  type DraftKey
} from "./draft-store";

const noBaseline: Readonly<Record<string, string>> = {};

/** What the open composer holds, as the draft keeps it. */
export type DraftContent = Omit<ComposerDraftValue, "savedAt">;

/** The text a draft would keep: the text and every part's title and text. */
export function draftTextLength(draft: DraftContent): number {
  return draftTextChars(draft);
}

/**
 * The status row's right side: nothing yet, kept at a time (and the title of an older draft dropped
 * to make room for it, `draftTotalMaxTextChars`), or a write the storage refused.
 */
export type DraftState =
  { kind: "idle" } | { kind: "kept"; at: Date; dropped?: readonly string[] } | { kind: "failed" };

/**
 * Keeps the open composer's draft (D46 "Draft"): written 500 ms *(cal.)* after the last change and
 * at once when the composer closes with a change still waiting; removed when nothing written is
 * left. A text over `draftMaxTextChars` or a write the storage refuses removes the previous draft
 * (never restored as if current) and says the draft is not kept. `hold` stops the writes while a save
 * is in flight (the panel removes the draft once the save lands), and lets them go on if it fails.
 * The content's parts are separate arguments so a keystroke compares references, not the text.
 * `key` is the composer's draft key (`none`, or a part composer's container id: D47); `baseline` is
 * what it opened with (a part's prefilled number, pages and inherited fields), which alone keeps no
 * draft.
 */
export function useComposerDraft(
  enabled: boolean,
  content: DraftContent,
  key: DraftKey = noParentDraftKey,
  baseline: Readonly<Record<string, string>> = noBaseline
) {
  const [state, setState] = useState<DraftState>({ kind: "idle" });
  const latest = useRef({ content, key, baseline });
  useLayoutEffect(() => {
    latest.current = { content, key, baseline };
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
    const { content: draft, key: draftKey, baseline: opened } = latest.current;
    if (!draftHasContent(draft, opened)) {
      removeDraft(draftKey);
      if (mounted.current) setState({ kind: "idle" });
      return;
    }
    const at = new Date();
    const write =
      draftTextLength(draft) <= composerConfig.draftMaxTextChars
        ? writeDraftWithin({ ...draft, savedAt: at.toISOString() }, draftKey)
        : { ok: false, dropped: [] };
    // A draft too large to keep, or one the storage refused (its quota): the older one goes too, so
    // a reopen never restores a text older than the one on screen as if it were current.
    if (!write.ok) removeDraft(draftKey);
    const dropped = write.dropped.map((each) => each.title);
    if (mounted.current)
      setState(
        write.ok
          ? { kind: "kept", at, ...(dropped.length > 0 ? { dropped } : {}) }
          : { kind: "failed" }
      );
  }, []);

  // While this composer is open its draft is never the one the total's bound drops.
  useEffect(() => (enabled ? holdOpenDraft(key) : undefined), [enabled, key]);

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

  /**
   * "Salvar rascunho" (F7): what the composer holds is written now; true when a draft is kept (a
   * composer with nothing written keeps none).
   */
  const keep = useCallback((): boolean => {
    pending.current = true;
    held.current = false;
    flush();
    return readDraft(latest.current.key) !== null;
  }, [flush]);

  /** After a save or a discard: nothing waits, and nothing is written again from this composer. */
  const settle = useCallback(() => {
    pending.current = false;
    held.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  return { state, hold, settle, keep };
}
