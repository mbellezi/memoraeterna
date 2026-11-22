import { useEffect, useRef, useState, type ComponentPropsWithRef } from "react";

import type { Json } from "../../../../shared/settings-registry";
import { Select } from "../../../components/ui/select";
import { Switch } from "../../../components/ui/toggle-switch";
import { cn } from "../../../lib/cn";
import { useSettings } from "../../settings-context";

/**
 * The controls the General, Library and Privacy sections share: a select, a switch with its word,
 * and the way a control keeps the choice it just made on screen until the saved value arrives. They
 * sit at the right of a `SettingRow` and use tokens only; the segmented control and the buttons are
 * the primitives of `components/ui`.
 */

export interface SelectOption<V extends string> {
  value: V;
  label: string;
}

/** A native select on the shared field (`ui/select`): the strong boundary, the chevron, the lock when disabled. */
export function SettingSelect<V extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className
}: {
  /** The select's accessible name (the row's label). */
  label: string;
  value: V;
  options: readonly SelectOption<V>[];
  onChange: (value: V) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex min-w-44 max-w-full", className)}>
      <Select<V>
        aria-label={label}
        value={value}
        options={options}
        onValueChange={onChange}
        disabled={disabled}
      />
    </span>
  );
}

/**
 * An on or off control that says which it is: the word ("On", "Off") beside a track and a thumb, the
 * shared `Switch` of `components/ui`. The state is also the track's fill and the thumb's side, so
 * colour is never the only signal.
 */
export function SettingSwitch({
  label,
  checked,
  onLabel,
  offLabel,
  onChange,
  disabled = false,
  ...props
}: {
  label: string;
  checked: boolean;
  onLabel: string;
  offLabel: string;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
} & Omit<
  ComponentPropsWithRef<"button">,
  "onChange" | "role" | "aria-checked" | "aria-label" | "children" | "type"
>) {
  return (
    <Switch
      {...props}
      label={label}
      checked={checked}
      onLabel={onLabel}
      offLabel={offLabel}
      onCheckedChange={onChange}
      disabled={disabled}
    />
  );
}

/** The state of a save the person asked for: nothing, running, or failed (nothing was changed). */
export type SaveState = "idle" | "saving" | "failed";

/**
 * The value a control shows for one registry entry, and how it saves a new one. The saved value is
 * what `settings.describe` says; while a save is running, and until the saved value catches up, the
 * control shows the choice the person made, so it never springs back and forth. A save that fails
 * puts the saved value back and says so (`state`). `write` goes through main (`window.app.settings`),
 * which announces the change; the surface's store reads again on that event.
 */
export function useSavedChoice<V extends Json>(
  id: string,
  write: (value: V) => Promise<unknown>
): { value: V | undefined; state: SaveState; save: (value: V) => void } {
  const settings = useSettings();
  const stored = settings.describe(id)?.value as V | undefined;
  const [pending, setPending] = useState<{ value: V; from: V | undefined } | null>(null);
  const [state, setState] = useState<SaveState>("idle");
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    []
  );
  // The saved value moved after the save ended (it caught up, or something else changed it): the
  // choice is no longer needed and the saved value is the truth again. State adjusted while rendering.
  if (pending !== null && state === "idle" && stored !== pending.from) setPending(null);

  const save = (value: V) => {
    setPending({ value, from: stored });
    setState("saving");
    write(value)
      .then(() => {
        if (alive.current) setState("idle");
      })
      .catch(() => {
        if (!alive.current) return;
        setPending(null);
        setState("failed");
      });
  };
  return { value: pending !== null ? pending.value : stored, state, save };
}
