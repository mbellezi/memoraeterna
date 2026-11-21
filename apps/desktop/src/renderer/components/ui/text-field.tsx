import { useId, type ComponentPropsWithRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Input } from "./input";
import { SolidTriangle } from "./solid-glyphs";

/**
 * The field-error line (D17): the solid danger triangle and the sentence in primary ink, the same
 * state language as the confirmation's failure and the error state (a solid shape and words, never
 * a red sentence alone). Tie it to its control with `aria-describedby` (`Field` and `TextField` do);
 * a checkbox or a radio group links it itself and sets `inset` so the triangle sits under the label's
 * words (16 px control + 8 px gap). The sentence says what to do ("Escolha uma licença para continuar."),
 * not that something is wrong.
 */
export function FieldError({
  id,
  inset = false,
  className,
  children
}: {
  id?: string;
  inset?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      className={cn(
        "m-0 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-1.5 text-xs text-foreground [text-wrap:pretty]",
        inset ? "pl-6" : null,
        className
      )}
    >
      <SolidTriangle className="mt-0.5 size-3 text-danger" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * The quiet line under a control: help, and, whenever the control is disabled, the reason it is
 * (`--text-secondary`, AA on every surface). Link it with `aria-describedby`.
 */
export function FieldDescription({
  id,
  className,
  children
}: {
  id?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      className={cn("m-0 text-xs text-secondary-foreground [text-wrap:pretty]", className)}
    >
      {children}
    </p>
  );
}

/** What a control inside a `Field` receives: its id, the ids it is described by, and whether it is invalid. */
export interface FieldControlProps {
  id: string;
  /** The error and the description ids, in the order they are read (the failure first). */
  describedBy?: string;
  invalid?: boolean;
}

export interface FieldProps {
  /** The control's id (the label's `htmlFor`); generated when left out. */
  id?: string;
  /** The visible name; a `<label>` for the control. */
  label: ReactNode;
  /** The label is already on the page: keep it as the accessible name only. */
  hideLabel?: boolean;
  /** Quiet words at the end of the label's line (a count: "92 de 300"). */
  aside?: ReactNode;
  /** A line under the control: help, or why it is disabled. */
  description?: ReactNode;
  /** The sentence that says what to fix; the control is then invalid and linked to it. */
  error?: ReactNode;
  className?: string;
  /** The control: pass `id`, `aria-describedby` and `invalid` to it. */
  children: (control: FieldControlProps) => ReactNode;
}

/**
 * A label over its control, with the description and the reason it fails its check under it (the
 * wrapper of D17's form family; the gallery's field, lifted). The label sits 6 px above the control so
 * the 2 px accent focus ring (+2) clears its descenders. Any control fits: `Select`, `Textarea`,
 * `Input`, `NumberField`, `Slider`.
 */
export function Field({
  id: idProp,
  label,
  hideLabel = false,
  aside,
  description,
  error,
  className,
  children
}: FieldProps) {
  const ownId = useId();
  const id = idProp ?? ownId;
  const errorId = `${id}-error`;
  const descriptionId = `${id}-description`;
  const describedBy =
    [error ? errorId : null, description ? descriptionId : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <label
          htmlFor={id}
          className={hideLabel ? "sr-only" : "text-xs font-medium text-secondary-foreground"}
        >
          {label}
        </label>
        {aside !== undefined && !hideLabel ? (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{aside}</span>
        ) : null}
      </div>
      {children({
        id,
        ...(describedBy ? { describedBy } : {}),
        ...(error ? { invalid: true } : {})
      })}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      {description ? <FieldDescription id={descriptionId}>{description}</FieldDescription> : null}
    </div>
  );
}

export type TextFieldProps = Omit<
  ComponentPropsWithRef<"input">,
  "value" | "defaultValue" | "onChange" | "size"
> &
  Pick<FieldProps, "label" | "hideLabel" | "aside" | "description" | "error"> & {
    value: string;
    onValueChange: (value: string) => void;
    /** Classes for the whole field (label, control and lines); the control fills it. */
    className?: string;
  };

/**
 * The labelled text field (D17) that replaces `Input` for new code: a `Field` around an `Input`. `error`
 * (a sentence) makes it invalid and tells why under it; `description` is help, and the reason when it
 * is `disabled`; `aside` is a count. Read-only keeps the primary text on the soft fill with a
 * solid edge; disabled is the dashed edge on the soft fill, no opacity. `ref`, `name`, `type`,
 * `inputMode`, `placeholder`, `autoComplete` and the rest reach the `<input>`; a caller's
 * `aria-describedby` is read after the field's own lines.
 */
export function TextField({
  id,
  label,
  hideLabel,
  aside,
  description,
  error,
  value,
  onValueChange,
  className,
  "aria-describedby": callerDescribedBy,
  ...props
}: TextFieldProps) {
  return (
    <Field
      {...(id === undefined ? {} : { id })}
      label={label}
      {...(hideLabel === undefined ? {} : { hideLabel })}
      {...(aside === undefined ? {} : { aside })}
      {...(description === undefined ? {} : { description })}
      {...(error === undefined ? {} : { error })}
      {...(className === undefined ? {} : { className })}
    >
      {({ id: controlId, describedBy, invalid }) => (
        <Input
          type="text"
          {...props}
          id={controlId}
          value={value}
          invalid={invalid === true}
          aria-describedby={[describedBy, callerDescribedBy].filter(Boolean).join(" ") || undefined}
          onChange={(event) => onValueChange(event.currentTarget.value)}
        />
      )}
    </Field>
  );
}
