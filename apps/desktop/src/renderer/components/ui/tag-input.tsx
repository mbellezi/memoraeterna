import { useRef, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import type { Translator } from "@app/i18n";
import { cn } from "../../lib/cn";

export function normalizeTags(tags: readonly string[]): string[] {
  return [
    ...new Set(
      tags
        .flatMap((tag) => tag.split(/[,\n]/))
        .map((tag) => tag.trim().normalize("NFC").toLowerCase())
        .filter(Boolean)
    )
  ];
}

/**
 * The tag chips (D17): outlined, on tokens only. Every chip is the same: a `--border-strong` outline
 * on the raised surface, primary ink. One tag is told from another by its words alone (and its place
 * in the order they were added): no hue is drawn from a hash, so no tag can land on a state colour (a
 * red tag read as an error) and none is lost to colour vision. A disabled chip rests in the soft well
 * with a dashed edge and secondary ink and offers no removal (its remove buttons are not drawn: a disabled
 * field must not look editable). Removal is a 20 px button named by the tag.
 */
export function TagBadges({
  tags,
  t,
  onRemove,
  disabled = false
}: {
  tags: readonly string[];
  t: Translator;
  onRemove?: (tag: string) => void;
  disabled?: boolean;
}) {
  return (
    <>
      {normalizeTags(tags).map((tag) => (
        <span
          key={tag}
          className={cn(
            "inline-flex max-w-full items-center gap-0.5 rounded-full border py-0.5 pl-2.5 text-xs font-medium",
            onRemove && !disabled ? "pr-1" : "pr-2.5",
            disabled
              ? "border-dashed border-border-strong bg-soft text-secondary-foreground"
              : "border-border-strong bg-surface text-foreground"
          )}
        >
          <span className="min-w-0 whitespace-pre-wrap break-words">{tag}</span>
          {onRemove && !disabled ? (
            <button
              type="button"
              aria-label={t("tagInput.remove", { values: { tag } })}
              onClick={() => onRemove(tag)}
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full",
                "hover:bg-surface-hover",
                "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-accent"
              )}
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          ) : null}
        </span>
      ))}
    </>
  );
}

/**
 * The tag field (D17): chips and a text box in one field, with the field's look (`--border-strong`
 * boundary, the 2 px accent outline outside, danger when `invalid`, soft with a dashed edge when
 * `disabled`) and the hint under it. Enter, Tab or leaving the box turns the text into a tag; a comma or
 * a new line splits pasted text into several. Disabled, the hint and the remove buttons are not drawn. Name it with a `<label htmlFor={id}>`. A disabled field
 * says why in a description the caller links, as the other controls do.
 */
export function TagInput({
  id,
  value,
  onChange,
  t,
  disabled = false,
  invalid = false,
  "aria-describedby": callerDescribedBy
}: {
  id: string;
  value: readonly string[];
  onChange: (tags: string[]) => void;
  t: Translator;
  disabled?: boolean;
  /** The tags fail a check: the boundary turns to danger. Say why in text the caller links with `aria-describedby`. */
  invalid?: boolean;
  "aria-describedby"?: string;
}) {
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const tags = normalizeTags(value);
  const commit = () => {
    if (!draft.trim()) return;
    onChange(normalizeTags([...tags, draft]));
    setDraft("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey && draft.trim())) {
      event.preventDefault();
      commit();
    }
  };
  return (
    <div className="min-w-0">
      <div
        className={cn(
          "flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border px-2 py-1 transition-colors",
          "focus-within:outline-2 focus-within:outline-solid focus-within:outline-offset-2 focus-within:outline-accent",
          disabled ? "cursor-not-allowed border-dashed bg-soft" : "bg-surface",
          invalid ? "border-danger" : "border-border-strong"
        )}
      >
        <TagBadges
          tags={tags}
          t={t}
          disabled={disabled}
          onRemove={(tag) => {
            onChange(tags.filter((item) => item !== tag));
            input.current?.focus();
          }}
        />
        <input
          ref={input}
          id={id}
          disabled={disabled}
          value={draft}
          aria-invalid={invalid || undefined}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={commit}
          aria-describedby={
            [disabled ? null : `${id}-hint`, callerDescribedBy].filter(Boolean).join(" ") ||
            undefined
          }
          {...(disabled ? {} : { placeholder: t("tagInput.placeholder") })}
          className="min-w-0 flex-[1_1_8rem] bg-transparent px-1 py-0.5 text-sm text-foreground outline-none disabled:cursor-not-allowed"
        />
      </div>
      {disabled ? null : (
        <p id={`${id}-hint`} className="mt-1 text-xs text-secondary-foreground">
          {t("tagInput.hint")}
        </p>
      )}
    </div>
  );
}
