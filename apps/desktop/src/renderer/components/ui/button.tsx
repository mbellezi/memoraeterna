import type { ComponentPropsWithRef } from "react";
import { Check } from "lucide-react";
import { cn } from "../../lib/cn";

export const buttonSizes = {
  // 36 px is a field's height (`h-9`): a button and a field in one row share their top and bottom edges.
  default: "min-h-9 px-3 py-1.5",
  compact: "min-h-8 px-2.5 py-1",
  sm: "min-h-7 px-2.5 py-0.5",
  icon: "size-8 shrink-0 p-0",
  iconSm: "size-6 shrink-0 p-0"
} as const;

export type ButtonSize = keyof typeof buttonSizes;

/** A native button; `ref` reaches it (React 19 passes refs as props). */
type ButtonProps = ComponentPropsWithRef<"button"> & {
  variant?: "primary" | "secondary" | "ghost" | "link" | "danger" | "danger-outline" | "chip";
  /**
   * The height is the size's alone: a caller never passes `h-*`, `min-h-*`, `size-*` or padding in
   * `className` (the compiled stylesheet puts the larger class last, so an override loses; a test keeps
   * every caller clean). Text sizes: `default` 36 px (the height of a field), `compact` 32 px (a dense
   * toolbar row), `sm` 28 px (a dense row of chips, design record 5.11). Icon-only sizes, square: `icon`
   * 32 x 32 and `iconSm` 24 x 24. A button beside a field (an input, a select, a number field in one row)
   * is always `default`: the others are never placed next to a field, their edges would not line up.
   */
  size?: ButtonSize;
  /**
   * Not available now, but the person is on it: the disabled look (soft fill, dashed `--border-strong`
   * edge, secondary ink, the not-allowed cursor) with `aria-disabled` instead of `disabled`, so the
   * button keeps its focus and its place in the Tab order, and a press does nothing. Use it for the
   * focused action of a dialog or a form whose condition changes under the person's hands
   * (`canConfirm` turning false after a run); a native `disabled` would drop the focus to the page.
   */
  unavailable?: boolean;
  /**
   * Its action is running: `aria-disabled`, the wait cursor, and a press does nothing, but the button
   * keeps its full strength so the control the person pressed does not change under them. Say the work
   * in words beside it (a status line); the button never shows the state alone.
   */
  busy?: boolean;
};

// The pressed secondary button keeps a boundary of 3:1 or more: it swaps `--border-strong` for the
// solid accent (never a translucent one), which `npm run contrast` checks on every surface. Hover
// is `--surface-hover` everywhere: `--surface-soft` is the resting well of a pressed chip and of
// every disabled control, so a hovered button never looks disabled.
const variants = {
  primary: "border-accent bg-accent text-accent-foreground hover:brightness-95",
  secondary:
    "border-border-strong bg-surface text-foreground hover:bg-surface-hover aria-pressed:bg-accent-soft aria-pressed:text-accent aria-pressed:border-accent",
  ghost:
    "border-transparent bg-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground",
  // An action that reads as a link (accent text); `cn` does not merge classes, so variants own colour.
  link: "border-transparent bg-transparent text-accent hover:bg-surface-hover hover:text-accent-hover",
  // The solid danger state on its on-solid text, from the tokens in both themes (gate U2, the
  // interactions' first reading: a raw rose-700 was a saturated crimson in dark, off the palette).
  danger: "border-danger bg-danger text-accent-foreground hover:brightness-95",
  // The button that opens a step which erases for good: outlined and coloured, solid only in the confirmation.
  "danger-outline": "border-danger bg-surface text-danger hover:bg-danger-soft",
  // A filter or prefix chip that toggles (`aria-pressed`): bounded by `--border-strong` like every
  // control, and the pressed one is soft-filled, semibold and ringed a second time, as the segmented
  // control's pressed segment is (design record 5.11), with a 12 px check before the label; accent colour
  // stays with links, focus and the selection bar.
  chip: cn(
    "border-border-strong bg-transparent text-secondary-foreground hover:bg-surface-hover hover:text-foreground",
    "aria-pressed:bg-soft aria-pressed:font-semibold aria-pressed:text-foreground",
    "aria-pressed:[box-shadow:0_0_0_1px_var(--border-strong)]"
  )
};

// The one disabled language of the form primitives, with no opacity: the soft well, the strong
// boundary drawn dashed (the cue that needs no hue or luminance step), secondary ink. It replaces
// the variant's colours whole (the classes would otherwise race by stylesheet order), a pressed chip
// keeps its semibold, and nothing hovers. Every variant keeps the box, the ghost included: a button that
// cannot be used is still shown as a button; only the link variant differs (below).
// A button that cannot be used draws every icon in its own ink, whatever colour class the caller put on
// the icon (a category hue would read as a live signal): the descendant selector outweighs a utility class.
const inkOnIcons = "[&_svg]:text-secondary-foreground";

// A link sits in running text, so a boxed disabled link would break the line: it keeps no box, takes
// secondary ink and a dashed underline (dashed still means "cannot be used").
const unavailableLinkLook = cn(
  "cursor-not-allowed border-transparent bg-transparent text-secondary-foreground",
  "underline decoration-dashed underline-offset-4",
  inkOnIcons
);

const unavailableLook = cn(
  "cursor-not-allowed border-dashed border-border-strong bg-soft text-secondary-foreground",
  "aria-pressed:font-semibold",
  inkOnIcons
);

export function Button({
  className,
  type = "button",
  variant = type === "submit" ? "primary" : "secondary",
  size = "default",
  unavailable = false,
  busy = false,
  onClick,
  children,
  ...props
}: ButtonProps) {
  // `disabled` stays in `props`, where the caller wrote it: the markup keeps its attribute order.
  const off = (props.disabled === true || unavailable) && !busy;
  // A selected chip says so with a check before its label as well as the fill and the edge: never a tint alone.
  const selected =
    variant === "chip" && (props["aria-pressed"] === true || props["aria-pressed"] === "true");
  return (
    <button
      type={type}
      onClick={(event) => {
        if (unavailable || busy) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      className={cn(
        "inline-flex min-w-0 max-w-full items-center justify-center gap-1.5 rounded-lg border",
        // Labels break at word boundaries only, never inside a word by hyphenation; a single word longer than
        // the button (a URL, a file name) breaks anywhere as the last resort. `anywhere`, not `break-word`:
        // only `anywhere` lowers the min-content width, so such a word cannot overflow a grid or auto cell.
        "whitespace-normal [overflow-wrap:anywhere] hyphens-manual",
        "text-xs font-medium leading-5 transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        "[&>svg]:size-3.5 [&>svg]:shrink-0",
        buttonSizes[size],
        off ? (variant === "link" ? unavailableLinkLook : unavailableLook) : variants[variant],
        busy ? "cursor-wait" : null,
        className
      )}
      {...props}
      {...(unavailable || busy ? { "aria-disabled": true } : {})}
      {...(busy ? { "data-busy": "true" } : {})}
    >
      {selected ? (
        <span aria-hidden="true" className="inline-flex size-3 shrink-0">
          <Check className="size-full" strokeWidth={3} />
        </span>
      ) : null}
      {children}
    </button>
  );
}
