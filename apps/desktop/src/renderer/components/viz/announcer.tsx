import { createContext, useContext, useEffect, useState } from "react";

/**
 * Whether a live region is already mounted above (T200 review round 5, B5): `ChartFrame` provides
 * true for everything it holds, so a `Readout` inside a frame never mounts a second region and a
 * sentence is never spoken twice by a caller's slip. The frame's region is the only one.
 */
export const VizLiveRegionContext = createContext(false);

/** True inside a `ChartFrame` (or any provider): the chart's live region is already there. */
export function useHasVizLiveRegion(): boolean {
  return useContext(VizLiveRegionContext);
}

/**
 * What a chart's live region says (A11): on focus and selection only, never on pointer moves. The
 * `id` names the event (the focused or selected item and the moment), so the same sentence said
 * again for a new event is spoken again.
 */
export interface VizAnnouncement {
  id: string;
  text: string;
}

/** A string announcement is its own id (the same sentence twice is spoken once). */
export function toAnnouncement(
  value: VizAnnouncement | string | null | undefined
): VizAnnouncement | null {
  if (value === null || value === undefined || value === "") return null;
  return typeof value === "string" ? { id: value, text: value } : value;
}

const nextFrame = (run: () => void): (() => void) => {
  if (typeof requestAnimationFrame === "function") {
    const handle = requestAnimationFrame(run);
    return () => cancelAnimationFrame(handle);
  }
  const handle = setTimeout(run, 0);
  return () => clearTimeout(handle);
};

/**
 * The polite live region of a chart (T200 review S7). It renders empty and fills a frame later, so
 * a region that mounts with a sentence still speaks it, and it empties and refills when the
 * announcement's id changes, so a repeated sentence is spoken again. Keep it mounted for the
 * chart's whole life (`ChartFrame` holds one in every state); a region mounted with its content in
 * the same frame is ignored by some screen readers.
 */
export function VizAnnouncer({
  announcement
}: {
  announcement: VizAnnouncement | string | null | undefined;
}) {
  const current = toAnnouncement(announcement);
  const id = current?.id ?? null;
  const text = current?.text ?? "";
  // What the region last filled in, with the event it belongs to: a new id renders the region empty
  // at once (derived, no extra render), and the next frame fills it.
  const [spoken, setSpoken] = useState<VizAnnouncement | null>(null);
  useEffect(() => {
    if (id === null) return undefined;
    return nextFrame(() => setSpoken({ id, text }));
  }, [id, text]);
  const shown = spoken !== null && spoken.id === id && spoken.text === text ? text : "";
  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true" data-viz-announcer="">
      {shown}
    </p>
  );
}
