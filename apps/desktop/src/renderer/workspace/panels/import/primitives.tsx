import { useState, type ComponentPropsWithRef, type ReactNode } from "react";
import { Checkbox as CheckboxPrimitive, RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { Check, ChevronRight } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Dialog, DialogContent } from "../../../components/ui/dialog";

/**
 * The form primitives the rebuilt import uses, with the interfaces T198 publishes for
 * `components/ui/{select, checkbox, radio-group, textarea, disclosure, confirm-dialog}.tsx`
 * (spec D17: a native select on tokens, checkbox and radio on Radix, a textarea, a chevron
 * disclosure, a confirm dialog whose async `onConfirm` answers an error sentence or null).
 *
 * INTERIM: T198 builds those files in parallel; until it merges, this module holds stand-ins with
 * the same props so the import compiles and is captured. On T198's merge every export below
 * becomes a re-export from `components/ui/*` and nothing else in `workspace/panels/import/`
 * changes.
 */

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent";

/** A native select on the tokens. */
export function Select({ className, children, ...props }: ComponentPropsWithRef<"select">) {
  return (
    <select
      className={cn(
        "h-9 min-w-0 rounded-md border border-border-strong bg-surface px-2.5 text-sm text-foreground [color-scheme:light_dark]",
        "disabled:cursor-not-allowed disabled:bg-soft",
        focusRing,
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}

/** A multi-line text field on the tokens. */
export function Textarea({ className, ...props }: ComponentPropsWithRef<"textarea">) {
  return (
    <textarea
      className={cn(
        "min-h-16 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 py-2 text-sm leading-6 text-foreground [color-scheme:light_dark]",
        "placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-soft",
        focusRing,
        className
      )}
      {...props}
    />
  );
}

/** A checkbox (Radix): its label is a sibling `<label htmlFor>` or its `aria-label`. */
export function Checkbox({
  className,
  ...props
}: ComponentPropsWithRef<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-sm border border-border-strong bg-surface",
        "data-[state=checked]:border-accent data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground",
        "disabled:cursor-not-allowed disabled:opacity-45",
        focusRing,
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator>
        <Check className="size-3" aria-hidden="true" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export function RadioGroup({
  className,
  ...props
}: ComponentPropsWithRef<typeof RadioGroupPrimitive.Root>) {
  return <RadioGroupPrimitive.Root className={cn("grid gap-1", className)} {...props} />;
}

export function RadioGroupItem({
  className,
  ...props
}: ComponentPropsWithRef<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-full border border-border-strong bg-surface",
        "data-[state=checked]:border-accent",
        "disabled:cursor-not-allowed disabled:opacity-45",
        focusRing,
        className
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator className="size-2 rounded-full bg-accent" />
    </RadioGroupPrimitive.Item>
  );
}

/**
 * A chevron disclosure: the summary is a button that says whether the part is open; what it hides
 * stays mounted only while open. Controlled (`open` with `onOpenChange`) or not (`defaultOpen`).
 */
export function Disclosure({
  summary,
  detail,
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  className,
  summaryClassName,
  children
}: {
  summary: ReactNode;
  /** A quiet note after the summary ("Segundo cérebro · fonte nova"). */
  detail?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  summaryClassName?: string;
  children: ReactNode;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const open = controlled ?? own;
  const toggle = () => {
    setOwn(!open);
    onOpenChange?.(!open);
  };
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className={cn(
          "inline-flex min-h-7 max-w-full items-center gap-1.5 rounded-md text-left text-sm text-foreground",
          focusRing,
          summaryClassName
        )}
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-secondary-foreground transition-transform duration-(--motion-fast)",
            open && "rotate-90"
          )}
        />
        <span className="font-semibold">{summary}</span>
        {detail ? <span className="min-w-0 text-secondary-foreground">{detail}</span> : null}
      </button>
      {open ? children : null}
    </div>
  );
}

/**
 * The step before something that cannot be taken back (D17): the dialog names what happens, the
 * destructive button outlined first and the safe choice filled last with the focus, Esc and the
 * scrim cancel. `onConfirm` answers null when it worked (the dialog closes) or the sentence that
 * says what went wrong (the dialog stays, with it in place). While it runs nothing is pressed twice.
 */
export function ConfirmDialog({
  t,
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  danger = false,
  busy = false,
  portal = true,
  children
}: {
  t: Translator;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => Promise<string | null>;
  danger?: boolean;
  busy?: boolean;
  portal?: boolean;
  children?: ReactNode;
}) {
  const [working, setWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const blocked = busy || working;
  const proceed = async () => {
    setWorking(true);
    setFailure(null);
    const result = await onConfirm();
    setWorking(false);
    if (result === null) onOpenChange(false);
    else setFailure(result);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (blocked) return;
        if (!next) setFailure(null);
        onOpenChange(next);
      }}
    >
      <DialogContent
        t={t}
        title={title}
        size="sm"
        portal={portal}
        showClose={false}
        {...(description ? { description } : {})}
      >
        {children}
        {failure ? (
          <p role="alert" className="m-0 text-sm text-danger">
            {failure}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button
            variant={danger ? "danger-outline" : "secondary"}
            disabled={blocked}
            onClick={() => void proceed()}
          >
            {confirmLabel}
          </Button>
          <Button
            variant="primary"
            disabled={blocked}
            autoFocus
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel ?? t("shell.actions.cancel")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
