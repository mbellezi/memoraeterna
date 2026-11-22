import {
  useRef,
  type ComponentPropsWithRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject
} from "react";
import type { MessageKey, Translator } from "@app/i18n";

import { NumberField as NumberInput } from "../components/ui/number-field";
import { Select } from "../components/ui/select";
import { RunningRing, SolidCheck, SolidTriangle } from "../components/ui/solid-glyphs";
import { Switch } from "../components/ui/toggle-switch";
import { InlineAction } from "./InlineAction";
import { cn } from "../lib/cn";

/**
 * The controls the Knowledge and Integrations sections share (F5 T164, design record §7.6 and the
 * Settings v2 mockup): a switch that says its word, a native select, radio cards, a number field, a
 * status line with its glyph, a read problem with its retry and a group heading. The switch, the
 * select and the number field are the shared primitives of `components/ui` (D17); the cards, the
 * status line and the group heading are Settings' own. Tokens only; every control is named by its
 * row's label so a screen reader hears the setting. The disclosure of a "page" row is `PageRow.tsx`.
 */

/** The heading of a group of rows, the same one `GenericSection` draws. */
export function SettingsGroup({
  section,
  group,
  title,
  first,
  intro,
  children
}: {
  section: string;
  group: string;
  title: string;
  first: boolean;
  /** One line under the heading that holds for every row of the group. */
  intro?: ReactNode;
  children: ReactNode;
}) {
  const headingId = `settings-group-${section}-${group}`;
  return (
    <section aria-labelledby={headingId}>
      <h3
        id={headingId}
        className={cn("m-0 text-sm font-semibold text-foreground", first ? "mt-8" : "mt-10")}
      >
        {title}
      </h3>
      {intro ? (
        <p className="m-0 mt-1 max-w-[34rem] text-sm text-secondary-foreground [text-wrap:pretty]">
          {intro}
        </p>
      ) : null}
      <div>{children}</div>
    </section>
  );
}

/** The id of the label of a setting row, for a control that names itself by it. */
export const labelIdOf = (entryId: string): string => `settings-label-${entryId}`;

/**
 * On or off, with the word beside it (colour is never the only signal): the shared `Switch` of
 * `components/ui`, which draws a disabled switch dashed and neutral, never half transparent.
 */
export function SwitchControl({
  t,
  checked,
  onChange,
  label,
  describedBy,
  disabled = false
}: {
  t: Translator;
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The accessible name: the setting's label. */
  label: string;
  describedBy?: string;
  disabled?: boolean;
}) {
  return (
    <Switch
      label={label}
      checked={checked}
      onCheckedChange={onChange}
      onLabel={t("settingsShell.row.valueOn")}
      offLabel={t("settingsShell.row.valueOff")}
      disabled={disabled}
      {...(describedBy ? { "aria-describedby": describedBy } : {})}
    />
  );
}

/** A native select (the OS draws the list) on the shared field of `components/ui`. */
export function SelectControl<T extends string>({
  value,
  options,
  onChange,
  label,
  describedBy,
  disabled = false,
  width
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>;
  onChange: (next: T) => void;
  label: string;
  describedBy?: string;
  disabled?: boolean;
  /** A width that keeps a long choice from stretching the row (one `Select` width for all rows). */
  width?: string;
}) {
  return (
    <span className="inline-flex max-w-full" style={width ? { width } : undefined}>
      <Select<T>
        aria-label={label}
        value={value}
        options={options}
        onValueChange={onChange}
        disabled={disabled}
        {...(describedBy ? { "aria-describedby": describedBy } : {})}
      />
    </span>
  );
}

/**
 * One card of a choice that is the point of a section: a radio dot and the label, then the words
 * under it. The chosen card is marked one way everywhere in Settings (the accent border and the
 * selected fill, with the filled dot); a card that cannot be chosen is drawn dashed on the soft
 * surface, never dimmed. `asked` is a card waiting for its confirmation: it reads as pressed, not as
 * chosen. A `tag` stands at the foot of the card ("recomendada"), a word as well as a colour.
 */
export function ChoiceCard({
  chosen,
  asked = false,
  unavailable = false,
  title,
  tag,
  className,
  children,
  ...props
}: Omit<ComponentPropsWithRef<"button">, "role" | "aria-checked" | "title" | "type"> & {
  chosen: boolean;
  asked?: boolean;
  unavailable?: boolean;
  title: ReactNode;
  tag?: ReactNode;
}) {
  return (
    <button
      {...props}
      type="button"
      role="radio"
      aria-checked={chosen}
      className={cn(
        "focus-ring flex min-w-0 flex-col items-start gap-1 rounded-lg border p-3 text-left",
        "transition-colors [transition-duration:var(--motion-fast)]",
        chosen
          ? "border-accent bg-surface-selected [box-shadow:inset_0_0_0_1px_var(--accent)]"
          : asked
            ? "border-accent bg-surface"
            : unavailable
              ? "border-dashed border-border-strong bg-soft"
              : "border-border-strong bg-surface hover:bg-surface-hover",
        unavailable || props.disabled ? "cursor-not-allowed" : "cursor-pointer",
        className
      )}
    >
      <span className="flex w-full items-center gap-2 text-base font-semibold leading-5 text-foreground">
        <span
          aria-hidden="true"
          className={cn(
            "relative size-4 shrink-0 rounded-full border-[1.5px]",
            chosen ? "border-accent" : "border-border-strong"
          )}
        >
          {chosen ? <span className="absolute inset-[3px] rounded-full bg-accent" /> : null}
        </span>
        <span className="min-w-0">{title}</span>
      </span>
      {children}
      {tag ? (
        <span
          className={cn(
            "mt-1 inline-flex h-5 max-w-full shrink-0 items-center gap-1 whitespace-nowrap",
            "rounded-full border border-border bg-surface px-2 text-xs leading-none text-secondary-foreground"
          )}
        >
          {tag}
        </span>
      ) : null}
    </button>
  );
}

/**
 * The grid of a group of cards: three across, and four in a 2 x 2 grid until the room holds all four
 * on one row (a container query on the column's own width, so a narrow window never leaves one card
 * alone on a second row).
 */
export function ChoiceGrid({
  count,
  children,
  ...props
}: ComponentPropsWithRef<"div"> & { count: number }) {
  return (
    <div className="@container w-full">
      <div
        {...props}
        className={cn(
          "grid w-full gap-2",
          count === 4 ? "grid-cols-2 @[40rem]:grid-cols-4" : "grid-cols-3"
        )}
      >
        {children}
      </div>
    </div>
  );
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  description: string;
  /** A word at the foot of the card ("recomendada"). */
  tag?: ReactNode;
}

/**
 * A decision that is the point of the section, as radio cards (Settings v2 mockup): the label, one
 * plain sentence for each choice, the chosen one filled and ringed. The arrows move focus only;
 * Space or Enter chooses (a card is never chosen by passing through it).
 */
export function ChoiceCards<T extends string>({
  value,
  options,
  onChange,
  label,
  describedBy,
  disabled = false
}: {
  value: T;
  options: ReadonlyArray<ChoiceOption<T>>;
  onChange: (next: T) => void;
  label: string;
  describedBy?: string;
  disabled?: boolean;
}) {
  const group = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent<HTMLButtonElement>) => {
    const keys: Record<string, number> = {
      ArrowRight: 1,
      ArrowDown: 1,
      ArrowLeft: -1,
      ArrowUp: -1
    };
    const cards = [...(group.current?.querySelectorAll<HTMLElement>("[role=radio]") ?? [])];
    const at = cards.indexOf(event.currentTarget);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? cards.length - 1
          : keys[event.key] !== undefined
            ? (at + (keys[event.key] ?? 0) + cards.length) % cards.length
            : -1;
    if (next < 0) return;
    event.preventDefault();
    cards[next]?.focus();
  };
  return (
    <ChoiceGrid
      ref={group}
      count={options.length}
      role="radiogroup"
      aria-label={label}
      {...(describedBy ? { "aria-describedby": describedBy } : {})}
    >
      {options.map((option) => {
        const chosen = option.value === value;
        return (
          <ChoiceCard
            key={option.value}
            chosen={chosen}
            tabIndex={chosen ? 0 : -1}
            disabled={disabled}
            unavailable={disabled}
            title={option.label}
            tag={option.tag}
            onClick={() => onChange(option.value)}
            onKeyDown={move}
          >
            <span className="text-xs leading-4 text-secondary-foreground [text-wrap:pretty]">
              {option.description}
            </span>
          </ChoiceCard>
        );
      })}
    </ChoiceGrid>
  );
}

/**
 * A number typed in, with a prefix or a suffix: the shared `NumberField` of `components/ui`, set to
 * write only when the person confirms (Enter or leaving the field, put back by Escape). The arrows
 * step the number in the box within `min` and `max` and never save it; Home and End move the caret.
 * What was typed is parsed by the caller (a comma is a decimal mark in some languages); a text that
 * does not parse, an empty box included, says so in place, writes nothing and keeps the focus.
 */
export function NumberField({
  value,
  format,
  parse,
  onCommit,
  label,
  describedBy,
  prefix,
  suffix,
  invalidMessage,
  min,
  max,
  step,
  disabled = false,
  inputRef
}: {
  value: number;
  format: (value: number) => string;
  /** The number in the text, or null when it is not one. */
  parse: (text: string) => number | null;
  onCommit: (value: number) => void;
  label: string;
  describedBy?: string;
  prefix?: string;
  suffix?: string;
  invalidMessage: string;
  /** The range the arrow keys stay within (a number written outside it is the caller's `parse` to bring in). */
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  return (
    <NumberInput
      {...(inputRef ? { ref: inputRef } : {})}
      aria-label={label}
      {...(describedBy ? { "aria-describedby": describedBy } : {})}
      value={value}
      format={format}
      parse={parse}
      {...(prefix ? { prefix } : {})}
      {...(suffix ? { suffix } : {})}
      {...(min === undefined ? {} : { min })}
      {...(max === undefined ? {} : { max })}
      {...(step === undefined ? {} : { step })}
      invalidMessage={invalidMessage}
      commitOnKeys={false}
      allowEmpty={false}
      disabled={disabled}
      className="w-36"
      onValueChange={(next) => {
        if (next !== null && next !== value) onCommit(next);
      }}
    />
  );
}

export type StatusTone = "ok" | "idle" | "warn" | "working";

/** A status in one line: a solid glyph and the words, so the state is never colour alone. */
export function StatusLine({
  tone,
  children,
  role,
  plain = false
}: {
  tone: StatusTone;
  children: ReactNode;
  role?: "status";
  /** Wrap line by line, not balanced: for a line that ends in an action, which balancing would strand. */
  plain?: boolean;
}) {
  return (
    <span
      {...(role ? { role } : {})}
      className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-0.5 text-xs leading-5 text-secondary-foreground"
    >
      <span className="mt-0.5 inline-flex h-4 items-center">
        {tone === "ok" ? (
          <SolidCheck className="text-success" />
        ) : tone === "warn" ? (
          <SolidTriangle className="text-warning" />
        ) : tone === "working" ? (
          <RunningRing />
        ) : (
          <span aria-hidden="true" className="inline-block size-2 rounded-full bg-border-strong" />
        )}
      </span>
      <span className={cn("min-w-0 flex-1 basis-40", !plain && "[text-wrap:pretty]")}>
        {children}
      </span>
    </span>
  );
}

/** A read that failed, said quietly in its place, with the way to try again. */
export function ReadProblem({
  t,
  message,
  onRetry
}: {
  t: (key: MessageKey) => string;
  message: string;
  onRetry: () => void;
}) {
  return (
    <span
      role="alert"
      className="flex flex-wrap items-center gap-x-2 text-xs text-secondary-foreground"
    >
      <SolidTriangle className="size-3.5 text-warning" />
      <span>{message}</span>
      <InlineAction size="xs" onClick={onRetry}>
        {t("shell.actions.retry")}
      </InlineAction>
    </span>
  );
}
