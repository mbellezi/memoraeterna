import { useEffect, useRef, type RefObject } from "react";

/** What a canvas gives the full window's refit: its camera to keep, to give back, and a fit. */
export interface FrameRefitApi<Saved> {
  /** The camera the person has now. */
  save(): Saved;
  /** Gives a saved camera back (a fit again when the person had not moved it). */
  restore(saved: Saved): void;
  /** Fits the picture to the frame it now has, once that is laid out. */
  refit(): void;
}

/**
 * The camera across a full window (FULLW, V7). Opening saves the person's camera and fits the picture
 * to the larger frame; closing gives the saved camera back when the model is the one it was saved
 * for, and fits again when it is not. Nothing happens on mount.
 */
export function useFrameRefit<Saved, Model>(
  open: boolean | undefined,
  model: Model,
  api: RefObject<FrameRefitApi<Saved> | null>
): void {
  const seen = useRef(open);
  const entry = useRef<{ model: Model; saved: Saved } | null>(null);
  useEffect(() => {
    if (seen.current === open) return;
    seen.current = open;
    const canvas = api.current;
    if (!canvas) return;
    if (open) {
      entry.current = { model, saved: canvas.save() };
      canvas.refit();
      return;
    }
    const before = entry.current;
    entry.current = null;
    if (before && before.model === model) canvas.restore(before.saved);
    else canvas.refit();
  }, [open, model, api]);
}
