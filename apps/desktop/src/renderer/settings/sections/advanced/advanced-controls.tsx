import { useState, type ReactNode } from "react";

import { Input } from "../../../components/ui/input";
import { NumberField as NumberInput } from "../../../components/ui/number-field";
import { Select } from "../../../components/ui/select";
import { Slider } from "../../../components/ui/slider";
import { Switch } from "../../../components/ui/toggle-switch";
import { useSettings } from "../../settings-context";
import { clampValue, formatValue, parseNumber, type MatchingControlSpec } from "./matching-model";

/**
 * The controls Advanced and Diagnostics put at the right of a row: a switch for a yes or no, a
 * select for a choice, a number field for a quantity, a slider for a speed and a text field. Each is
 * the shared primitive of `components/ui` (D17) with the Settings row's contract around it: it keeps
 * what it shows until the saved value moves, so a control never flickers back while a save is on its
 * way, and it is named by its row's label.
 */

/** A switch that says its word ("Ligado", "Desligado"), named by the setting's label. */
export function SettingSwitch({
  label,
  checked,
  onChange,
  disabled = false,
  id
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  id?: string;
}) {
  const { t } = useSettings();
  return (
    <Switch
      {...(id ? { id } : {})}
      label={label}
      checked={checked}
      onCheckedChange={onChange}
      onLabel={t("settingsShell.row.valueOn")}
      offLabel={t("settingsShell.row.valueOff")}
      disabled={disabled}
    />
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

/** A native select on the shared field; the arrows move the choice as the system does. */
export function SettingSelect({
  label,
  value,
  options,
  onChange,
  disabled = false,
  id,
  width = "15rem"
}: {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (next: string) => void;
  disabled?: boolean;
  id?: string;
  /** The field's width; a long choice does not stretch the row. */
  width?: string;
}) {
  return (
    <span className="inline-flex max-w-full" style={{ width }}>
      <Select
        {...(id ? { id } : {})}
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
 * A quantity typed as text (a comma or a dot for the decimals): committed on Enter or on leaving,
 * Escape gives the saved value back, the arrows add or take a step. It is clamped to the limits; a
 * text that is not a number says so under the field. A disabled field is dashed and soft, the shared
 * cue for a value that is set elsewhere or read-only here.
 */
export function NumberField({
  id,
  label,
  value,
  control,
  locale,
  onCommit,
  disabled = false,
  suffix
}: {
  id: string;
  label: string;
  value: number;
  control: Pick<MatchingControlSpec, "kind" | "min" | "max" | "step">;
  locale: string;
  onCommit: (next: number) => void;
  disabled?: boolean;
  suffix?: ReactNode;
}) {
  const { t } = useSettings();
  const spec = control as MatchingControlSpec;
  const range = {
    min: new Intl.NumberFormat(locale).format(control.min),
    max: new Intl.NumberFormat(locale).format(control.max)
  };
  // Written only on Enter or on leaving the field: the arrows step the number in the box and Home and End
  // move the caret. A text that is not a number, or an emptied box, puts the saved value back, as before.
  return (
    <span className="inline-flex items-center gap-2">
      <NumberInput
        className={suffix ? "w-44" : "w-32"}
        {...(typeof suffix === "string" ? { suffix } : {})}
        id={id}
        aria-label={label}
        value={value}
        min={control.min}
        max={control.max}
        step={control.step}
        locale={locale}
        format={(next) => formatValue(control, next, locale)}
        parse={(text) => parseNumber(text, locale) ?? value}
        invalidMessage={t("settingsAdvanced.number.invalid", { values: range })}
        commitOnKeys={false}
        allowEmpty={false}
        disabled={disabled}
        onValueChange={(next) => {
          if (next === null) return;
          const clamped = clampValue(spec, next);
          if (clamped !== value) onCommit(clamped);
        }}
      />
      {typeof suffix === "string" ? null : suffix}
    </span>
  );
}

/** A slider whose value is saved when the person lets go (or leaves it), never at every tick. */
export function SettingRange({
  label,
  value,
  min,
  max,
  step,
  format,
  onCommit,
  disabled = false
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onCommit: (next: number) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(value);
  }
  const done = (at: number) => {
    if (at !== value) onCommit(at);
  };
  // The slider draws its focus on the thumb, which the contrast tool cannot read (a pseudo-element):
  // the shared ring around the whole control is the indicator it measures, and the thumb keeps its own.
  return (
    <span className="focus-ring-within inline-flex rounded-md">
      <Slider
        aria-label={label}
        value={draft}
        min={min}
        max={max}
        step={step}
        format={format}
        disabled={disabled}
        onValueChange={setDraft}
        // Saved when the person lets go or leaves the control, and again on any of those while the draft
        // still differs from the saved value (a failed save leaves it so): never at a tick of the drag.
        onPointerUp={(event) => done(Number(event.currentTarget.value))}
        onKeyUp={(event) => done(Number(event.currentTarget.value))}
        onBlur={(event) => done(Number(event.currentTarget.value))}
        className="w-56"
      />
    </span>
  );
}

/**
 * A text field saved on Enter or on leaving; Escape gives the saved text back. `valid` says whether
 * the text may be saved, and an invalid text stays in the field with `aria-invalid`.
 */
export function TextField({
  id,
  label,
  value,
  onCommit,
  valid,
  disabled = false,
  width = "13rem"
}: {
  id?: string;
  label: string;
  value: string;
  onCommit: (next: string) => void;
  valid: (text: string) => boolean;
  disabled?: boolean;
  width?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (shown !== value) {
    setShown(value);
    setDraft(value);
  }
  const ok = valid(draft);
  const commit = () => {
    const next = draft.trim();
    if (!valid(draft)) return;
    setDraft(next);
    if (next !== value) onCommit(next);
  };
  return (
    <Input
      {...(id ? { id } : {})}
      type="text"
      aria-label={label}
      invalid={!ok}
      disabled={disabled}
      value={draft}
      spellCheck={false}
      style={{ width }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          setDraft(value);
        }
      }}
      className="max-w-full"
    />
  );
}

/**
 * The value a control shows while a save is on its way: it takes the person's choice at once and
 * lets go of it when the saved value reaches it or the save fails. Returns the value to show and
 * the function that holds a choice.
 */
export function useHeldValue<T>(saved: T): readonly [T, (next: T | null) => void] {
  const [held, setHeld] = useState<{ value: T } | null>(null);
  // The choice is let go of when the saved value reaches it (state adjusted while rendering).
  if (held !== null && Object.is(held.value, saved)) setHeld(null);
  return [held ? held.value : saved, (next) => setHeld(next === null ? null : { value: next })];
}
