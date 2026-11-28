import { cn } from "../../lib/cn";
import { graphTopicInkTokenName, graphTopicTokenName } from "./graph-tokens";

/**
 * A topic's colour where it is not an area of its own (palette option B, D84 (1): "a topic is an
 * AREA, a relation is a LINE"): a small tinted tile (`--graph-topic-N`) with a thin
 * `--border-strong` outline, so the pale tint is visible on any ground (a tint is only about
 * 1.2 to 1.45:1 on it by design), holding one dot of the topic's ink (`--graph-topic-N-ink`, 3:1 on
 * every tint), where a tile alone would be too faint to tell topics apart. The topic's name is always
 * beside it. `hue` null draws the neutral tile (a note with no place, or a key whose topics step
 * back while connections are emphasised).
 */
export function TopicSwatch({
  hue,
  dot = true,
  size = "md",
  className,
  mark = "topic-ink"
}: {
  hue: number | null;
  /** The ink dot inside the tile (the default); a tile alone where the area itself is the swatch. */
  dot?: boolean;
  size?: "sm" | "md";
  className?: string;
  /** The contrast-mark name of the ink dot (the screens' scan judges it at 3:1 on the tint). */
  mark?: string;
}) {
  const tint = hue === null ? "var(--surface-soft)" : `var(${graphTopicTokenName(hue)})`;
  const ink = hue === null ? "var(--graph-note-dot)" : `var(${graphTopicInkTokenName(hue)})`;
  return (
    <span
      aria-hidden="true"
      data-topic-swatch=""
      {...(hue === null ? {} : { "data-topic-hue": hue + 1 })}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-[3px] align-[-1px]",
        size === "sm" ? "size-3" : "size-3.5",
        className
      )}
      style={{ background: tint, boxShadow: "inset 0 0 0 1px var(--border-strong)" }}
    >
      {dot ? (
        <span
          data-contrast-mark={mark}
          className={cn("block rounded-full", size === "sm" ? "size-1.5" : "size-[7px]")}
          style={{ background: ink }}
        />
      ) : null}
    </span>
  );
}
