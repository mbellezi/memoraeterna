import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Translator } from "@app/i18n";

import { cn } from "../lib/cn";
import { sideWidthStep, useSideWidthsContext, type Side } from "./side-widths";

/**
 * The border of a side the person drags to widen or narrow it (F7 finding 11): a strip a few pixels
 * wide over the border with the resize cursor; on hover and while dragged an accent line shows where
 * the border is. The arrow keys move it by a step on focus, a double click gives the side its
 * default width back. The navigator's handle sits on its right border, the context panel's on its
 * left one. Outside the shell (no widths to set) it draws nothing.
 */
export function SideResizeHandle({ t, side }: { t: Translator; side: Side }) {
  const widths = useSideWidthsContext();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  if (!widths) return null;
  const now = widths.width(side);
  // Dragging right widens the navigator and narrows the context panel.
  const sign = side === "navigator" ? 1 : -1;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width: now };
    setDragging(true);
    // The cursor and no text selection over the whole window while the border moves.
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    widths.set(side, start.width + sign * (event.clientX - start.x), false);
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    drag.current = null;
    setDragging(false);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    widths.set(side, start.width + sign * (event.clientX - start.x), true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? sideWidthStep * 4 : sideWidthStep;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const toward = event.key === "ArrowRight" ? 1 : -1;
      widths.set(side, now + sign * toward * step, true);
    } else if (event.key === "Home") {
      event.preventDefault();
      widths.reset(side);
    }
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t(
        side === "navigator" ? "workspace.resize.navigator" : "workspace.resize.context"
      )}
      aria-valuenow={now}
      aria-valuemin={widths.minimum(side)}
      aria-valuemax={widths.maximum(side)}
      title={t("workspace.resize.hint")}
      tabIndex={0}
      data-side-resize={side}
      data-dragging={dragging ? "" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => widths.reset(side)}
      onKeyDown={onKeyDown}
      className={cn(
        // An 8 px strip centred on the border; its line is the accent while hovered, focused or dragged.
        "group/resize absolute inset-y-0 z-30 w-2 cursor-col-resize touch-none outline-none",
        side === "navigator" ? "-right-1" : "-left-1"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-accent opacity-0 transition-opacity duration-100",
          "group-hover/resize:opacity-60 group-focus-visible/resize:opacity-100",
          dragging && "opacity-100"
        )}
      />
    </div>
  );
}
