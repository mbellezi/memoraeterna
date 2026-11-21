import { useId, type ComponentPropsWithRef, type ReactNode } from "react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { cn } from "../../lib/cn";

/** One choice of a `RadioGroup`. */
export interface RadioOption<T extends string = string> {
  readonly value: T;
  readonly label: ReactNode;
  /** A quieter line under the label, linked by `aria-describedby`. */
  readonly description?: ReactNode;
  readonly disabled?: boolean;
}

export type RadioGroupProps<T extends string = string> = Omit<
  ComponentPropsWithRef<typeof RadioGroupPrimitive.Root>,
  "value" | "defaultValue" | "onValueChange" | "children" | "asChild" | "aria-label"
> & {
  /** The group's name, shown above the choices (or only announced with `hideLabel`). */
  label: ReactNode;
  hideLabel?: boolean;
  /** The chosen value; `null` while nothing is chosen yet. */
  value: T | null;
  onValueChange: (value: T) => void;
  options: readonly RadioOption<T>[];
  /**
   * Nothing chosen fails a required check: every ring turns to danger and `aria-invalid` is set. The
   * reason is the caller's text, linked with `aria-describedby` (it reaches the group).
   */
  invalid?: boolean;
};

/** The 16 px ring of one choice; the dot fills with `--accent` when chosen. */
export function RadioGroupItem({
  className,
  invalid = false,
  ...props
}: Omit<ComponentPropsWithRef<typeof RadioGroupPrimitive.Item>, "children" | "asChild"> & {
  invalid?: boolean;
}) {
  return (
    <RadioGroupPrimitive.Item
      {...props}
      className={cn(
        "group inline-flex size-4 shrink-0 items-center justify-center rounded-full border bg-surface transition-colors",
        // Offset 1, not 2: around the chosen ring and its dot a wider gap read as a target symbol.
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-accent",
        // Disabled: the soft well, and a neutral ring and dot in place of the accent.
        "disabled:cursor-not-allowed disabled:bg-soft",
        invalid
          ? "border-danger data-[state=checked]:border-danger"
          : "border-border-strong enabled:hover:border-accent data-[state=checked]:border-accent disabled:data-[state=checked]:border-border-strong",
        className
      )}
    >
      <RadioGroupPrimitive.Indicator className="size-2 rounded-full bg-accent group-disabled:bg-border-strong" />
    </RadioGroupPrimitive.Item>
  );
}

/**
 * The radio group (D17), on Radix's vendored primitive (F5 D2): role `radiogroup` named by its
 * label, each choice a `radio` with its own `<label>`. One tab stop: Tab lands on the chosen choice
 * (or the first), the arrows move and choose, Space chooses. A disabled choice is skipped by the
 * arrows; a disabled group disables every choice. Disabled speaks the checkbox's language, with no
 * opacity: the ring keeps its strong boundary on the soft fill, a chosen ring and dot turn neutral
 * (`--border-strong`), the label steps down to secondary ink and the description keeps its own.
 * Usage rule: a disabled choice always carries its reason as its `description`; a disabled group, as
 * a line under it that the caller links with `aria-describedby`. Rings are `--border-strong`, the chosen ring and dot `--accent`; the
 * 2 px accent focus ring sits outside, 1 px off the ring (the record's +2 drawn around a chosen dot
 * read as a target). In a horizontal group each label stays on top of its description.
 */
export function RadioGroup<T extends string = string>({
  label,
  hideLabel = false,
  value,
  onValueChange,
  options,
  invalid = false,
  disabled,
  orientation = "vertical",
  className,
  ...props
}: RadioGroupProps<T>) {
  const groupId = useId();
  const labelId = `${groupId}-label`;
  return (
    <div className={cn("grid min-w-0 gap-2", className)}>
      <span
        id={labelId}
        className={hideLabel ? "sr-only" : "text-xs font-medium text-secondary-foreground"}
      >
        {label}
      </span>
      <RadioGroupPrimitive.Root
        {...props}
        aria-labelledby={labelId}
        aria-invalid={invalid || undefined}
        value={value ?? ""}
        onValueChange={(next) => onValueChange(next as T)}
        disabled={disabled}
        orientation={orientation}
        className={cn(
          "flex min-w-0",
          orientation === "vertical" ? "flex-col gap-2" : "flex-row flex-wrap gap-x-5 gap-y-2"
        )}
      >
        {options.map((option, index) => {
          const itemId = `${groupId}-${index}`;
          const descriptionId = `${itemId}-description`;
          const off = disabled === true || option.disabled === true;
          return (
            <span
              key={option.value}
              className="inline-grid min-w-0 grid-cols-[auto_minmax(0,1fr)] content-start items-start gap-x-2"
            >
              <span className="flex h-5 items-center">
                <RadioGroupItem
                  id={itemId}
                  value={option.value}
                  invalid={invalid}
                  disabled={option.disabled}
                  {...(option.description ? { "aria-describedby": descriptionId } : {})}
                />
              </span>
              <label
                htmlFor={itemId}
                className={cn(
                  "min-w-0 text-sm [text-wrap:pretty]",
                  off
                    ? "cursor-not-allowed text-secondary-foreground"
                    : "cursor-pointer text-foreground"
                )}
              >
                {option.label}
              </label>
              {option.description ? (
                <span
                  id={descriptionId}
                  className="col-start-2 min-w-0 text-xs text-secondary-foreground [text-wrap:pretty]"
                >
                  {option.description}
                </span>
              ) : null}
            </span>
          );
        })}
      </RadioGroupPrimitive.Root>
    </div>
  );
}
