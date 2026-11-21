import { useEffect, useState } from "react";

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
  const [spoken, setSpoken] = useState("");
  useEffect(() => {
    setSpoken("");
    if (id === null) return undefined;
    return nextFrame(() => setSpoken(text));
  }, [id, text]);
  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true" data-viz-announcer="">
      {spoken}
    </p>
  );
}
