import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { BookOpen, Globe2, X } from "lucide-react";
import { getLanguageDisplayName, type Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Input } from "../../../components/ui/input";
import { normalizeTags } from "../../../components/ui/tag-input";
import { Tooltip } from "../../../components/ui/tooltip";
import {
  creatorsFromField,
  creatorsToField,
  type CreatorRoleLabels,
  type FormValues
} from "./descriptor-values";
import { isSubmitKey } from "./import-model";
import { fieldLabelKey, type KindField } from "./field-registry";
import { Select } from "../../../components/ui/select";
import { Textarea } from "../../../components/ui/textarea";

const languages = ["und", "pt-BR", "en", "es", "fr", "it", "de", "ja", "zh", "ar"];

/**
 * A language as a field shows it: the language's name with its first letter in capitals, as the
 * page's read view writes it ("Inglês"), in the select and in a locked field alike (E6).
 */
export function languageLabel(t: Translator, code: string): string {
  const name = getLanguageDisplayName(t.locale, code);
  return name.charAt(0).toLocaleUpperCase(t.locale) + name.slice(1);
}

/**
 * The role words a creators field writes, in the interface's language (Q1, T241 round 4): no
 * English token in a pt-BR form; the same words are read back.
 */
export function creatorRoleLabels(t: Translator): CreatorRoleLabels {
  return {
    author: t("import.creatorRoles.author"),
    editor: t("import.creatorRoles.editor"),
    translator: t("import.creatorRoles.translator"),
    organizer: t("import.creatorRoles.organizer"),
    channel: t("import.creatorRoles.channel"),
    host: t("import.creatorRoles.host"),
    contributor: t("import.creatorRoles.contributor")
  };
}

/**
 * Tags as neutral outlined chips (frames 5d, 9a): a tag is a word, never a state, so no hue (the
 * shared input's hashed palette put one tag on the danger red). ↵ or Tab adds what is typed.
 */
function TagField({
  id,
  t,
  value,
  onChange,
  disabled,
  marked,
  invalid = false,
  describedBy
}: {
  id: string;
  t: Translator;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  marked: ReactNode;
  invalid?: boolean;
  describedBy?: string | undefined;
}) {
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const tags = normalizeTags(value.split(/[,\n]/));
  const commit = () => {
    if (!draft.trim()) return;
    onChange(normalizeTags([...tags, draft]).join(", "));
    setDraft("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    // ⌘↵ saves the page: the tag being typed goes in with it (the page submits after this render).
    if (isSubmitKey(event.nativeEvent)) commit();
    else if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey && draft.trim())) {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !draft && tags.length > 0) {
      onChange(tags.slice(0, -1).join(", "));
    }
  };
  return (
    <div
      className={cn(
        "relative flex min-h-9 w-full flex-wrap items-center gap-1 rounded-md border bg-surface py-1 pl-1.5 pr-7",
        invalid ? "border-danger" : "border-border-strong",
        "focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent",
        // Read only as the other fields are (their dashed edge), with nothing to add or remove.
        disabled && "border-dashed bg-soft"
      )}
    >
      {/* A long list scrolls in its own area; the field to type in stays outside it, so focusing it
          never scrolls the chips and its ring stays on the whole field. */}
      {tags.length > 0 ? (
        <span className="flex max-h-32 min-w-0 max-w-full flex-wrap gap-1 overflow-y-auto">
          {tags.map((tag) => (
            <span
              key={tag}
              className={cn(
                "inline-flex max-w-full items-center gap-0.5 rounded-full border border-border-strong py-px pl-2 text-xs text-foreground",
                disabled ? "pr-2" : "pr-1"
              )}
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{tag}</span>
              {disabled ? null : (
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={t("tagInput.remove", { values: { tag } })}
                  onClick={() => {
                    onChange(tags.filter((item) => item !== tag).join(", "));
                    input.current?.focus();
                  }}
                  className="grid size-4 shrink-0 place-items-center rounded-full text-secondary-foreground hover:bg-soft hover:text-foreground disabled:cursor-not-allowed [&>svg]:size-3"
                >
                  <X aria-hidden="true" />
                </button>
              )}
            </span>
          ))}
        </span>
      ) : null}
      <input
        ref={input}
        id={id}
        disabled={disabled}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={commit}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        placeholder={
          disabled
            ? undefined
            : tags.length === 0
              ? t("import.form.optional")
              : t("tagInput.placeholder")
        }
        className="h-6 min-w-16 flex-1 border-0 bg-transparent px-1 text-sm text-foreground outline-none placeholder:text-muted-foreground"
      />
      {marked}
    </div>
  );
}

/** The globe inside a field's right edge: the catalogue filled it (4b); "do catálogo" on hover. */
function CatalogueMark({ t }: { t: Translator }) {
  return (
    <span className="pointer-events-auto absolute right-2 top-1/2 flex -translate-y-1/2 text-secondary-foreground [&>svg]:size-3.5">
      <Tooltip label={t("import.catalogue.fromCatalogue")}>
        <Globe2 aria-label={t("import.catalogue.fromCatalogue")} />
      </Tooltip>
    </span>
  );
}

/** The book inside a field's right edge: the value came from the part's book (3b); "do livro" on hover. */
function InheritedMark({ label }: { label: string }) {
  return (
    <span className="pointer-events-auto absolute right-2 top-1/2 flex -translate-y-1/2 text-secondary-foreground [&>svg]:size-3.5">
      <Tooltip label={label}>
        <BookOpen aria-label={label} />
      </Tooltip>
    </span>
  );
}

/** The control of one field, sized by the registry (D47) and saying "Opcional" when empty. */
export function FieldControl({
  t,
  field,
  id,
  value,
  onChange,
  disabled,
  fromCatalogue = false,
  inheritedLabel,
  invalid = false,
  describedBy
}: {
  t: Translator;
  field: KindField;
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  fromCatalogue?: boolean;
  /** The value came from the part's book: its mark and its words ("do livro", D47). */
  inheritedLabel?: string | undefined;
  /** The value cannot be kept as it is: the kit's invalid look; the reason is `describedBy`'s. */
  invalid?: boolean;
  describedBy?: string | undefined;
}) {
  const placeholder = field.required ? undefined : t("import.form.optional");
  const required = field.required || undefined;
  const mark = fromCatalogue ? (
    <CatalogueMark t={t} />
  ) : inheritedLabel ? (
    <InheritedMark label={inheritedLabel} />
  ) : null;
  const room = mark ? "pr-8" : "";
  switch (field.control) {
    case "tags":
      return (
        <TagField
          id={id}
          t={t}
          disabled={Boolean(disabled)}
          value={value}
          onChange={onChange}
          marked={mark}
          invalid={invalid}
          describedBy={describedBy}
        />
      );
    case "language": {
      const options = languages.includes(value || "und") ? languages : [value, ...languages];
      return (
        // A form that is unavailable as a whole shows the select as its neighbours (S4): the dashed
        // edge, no lock (the kit's lock means "set elsewhere", which is not this case). The kit's
        // select keeps its own look on every other screen.
        <span
          className={cn(
            "relative block w-full",
            disabled && "[&_select]:border-dashed [&>span>svg]:hidden"
          )}
        >
          <Select
            id={id}
            disabled={disabled}
            value={value || "und"}
            onValueChange={onChange}
            invalid={invalid}
            aria-describedby={describedBy}
            options={options.map((language) => ({
              value: language,
              label: languageLabel(t, language)
            }))}
          />
          {fromCatalogue || inheritedLabel ? (
            <span className="sr-only">
              {fromCatalogue ? t("import.catalogue.fromCatalogue") : inheritedLabel}
            </span>
          ) : null}
        </span>
      );
    }
    case "multiline":
      return (
        <span className="relative block">
          <Textarea
            id={id}
            rows={2}
            disabled={disabled}
            value={value}
            required={required}
            placeholder={placeholder}
            className={room}
            invalid={invalid}
            aria-describedby={describedBy}
            onChange={(event) => onChange(event.target.value)}
          />
          {mark}
        </span>
      );
    case "creators":
      return (
        <span className="relative block">
          <Input
            id={id}
            disabled={disabled}
            value={creatorsToField(value, creatorRoleLabels(t))}
            placeholder={placeholder}
            invalid={invalid}
            aria-describedby={describedBy}
            className={cn("h-9 text-sm", room)}
            onChange={(event) =>
              onChange(creatorsFromField(event.target.value, creatorRoleLabels(t)))
            }
          />
          {mark}
        </span>
      );
    case "date":
    case "text":
      return (
        <span className="relative block w-full">
          <Input
            id={id}
            disabled={disabled}
            value={value}
            required={required}
            inputMode={field.width === "number" ? "numeric" : undefined}
            invalid={invalid}
            aria-describedby={describedBy}
            placeholder={field.control === "date" ? t("import.form.datePlaceholder") : placeholder}
            className={cn("h-9 w-full text-sm", room)}
            onChange={(event) => onChange(event.target.value)}
          />
          {mark}
        </span>
      );
  }
}

/**
 * A field's value as a locked form shows it (9d): filled, no edge, nothing to add or remove; the
 * same look for every kind of field, so none reads as usable and none as broken.
 */
function LockedValue({
  t,
  field,
  id,
  value
}: {
  t: Translator;
  field: KindField;
  id: string;
  value: string;
}) {
  const tags = field.control === "tags" ? normalizeTags(value.split(/[,\n]/)) : [];
  const shown =
    field.control === "language"
      ? languageLabel(t, value || "und")
      : field.control === "creators"
        ? creatorsToField(value, creatorRoleLabels(t))
        : value;
  return (
    <div
      id={id}
      role="textbox"
      aria-readonly="true"
      aria-label={t(fieldLabelKey(field.name))}
      className={cn(
        "flex w-full flex-wrap items-center gap-1 rounded-md bg-soft px-3 py-1.5 text-sm text-foreground",
        field.control === "multiline" ? "min-h-16 items-start whitespace-pre-wrap" : "min-h-9"
      )}
    >
      {field.control === "tags"
        ? tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center rounded-full border border-border-strong px-2 py-px text-xs"
            >
              {tag}
            </span>
          ))
        : shown}
    </div>
  );
}

/**
 * Label and control rows for a list of registry fields (the edit form's margin, the composer's
 * "Detalhes" sheet): one label column in the secondary tone, as wide as its longest label on one
 * line (9a), a dot after a label when the field changed, a globe inside the control when the
 * catalogue filled it; every control takes the one width left.
 */
export function FieldGrid({
  t,
  fields,
  values,
  onChange,
  idPrefix,
  changed,
  fromCatalogue,
  inherited,
  inheritedLabel,
  disabled,
  locked = false,
  fieldPrefix,
  labelColumn,
  className
}: {
  t: Translator;
  fields: readonly KindField[];
  values: FormValues;
  onChange: (name: string, value: string) => void;
  idPrefix: string;
  changed?: ReadonlySet<string>;
  fromCatalogue?: ReadonlySet<string>;
  /** The fields a part took from its book, marked with `inheritedLabel` ("do livro", D47). */
  inherited?: ReadonlySet<string>;
  inheritedLabel?: string;
  disabled?: boolean;
  /** Locked for a while (a source generating notes, 9d): every field in the one read-only look. */
  locked?: boolean;
  /**
   * The name each field's box carries (`data-field="<prefix>-<name>"`), for a lookup inside its own
   * page; `idPrefix` by default. A composer's ids are scoped, its field names are not.
   */
  fieldPrefix?: string;
  /** "fixed": a 9rem label column, so two grids one above the other line up (a part's sheet). */
  labelColumn?: "fit" | "fixed";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid items-start gap-x-4 gap-y-2.5",
        labelColumn === "fixed"
          ? "grid-cols-[9rem_minmax(0,1fr)]"
          : "grid-cols-[minmax(5rem,max-content)_minmax(0,1fr)]",
        className
      )}
    >
      {fields.map((field) => {
        const id = `${idPrefix}-${field.name}`;
        return (
          <div key={field.name} className="contents">
            <label
              htmlFor={id}
              className="flex min-h-9 items-center gap-1.5 whitespace-nowrap text-sm text-secondary-foreground"
            >
              <span>{t(fieldLabelKey(field.name))}</span>
              {field.required ? (
                <span aria-hidden="true" className="text-secondary-foreground">
                  *
                </span>
              ) : null}
              {changed?.has(field.name) ? (
                <span
                  aria-label={t("import.edit.changedField")}
                  className="size-1.5 shrink-0 rounded-full bg-accent"
                />
              ) : null}
            </label>
            <div className="min-w-0" data-field={`${fieldPrefix ?? idPrefix}-${field.name}`}>
              {locked ? (
                <LockedValue t={t} field={field} id={id} value={values[field.name] ?? ""} />
              ) : (
                <FieldControl
                  t={t}
                  field={field}
                  id={id}
                  value={values[field.name] ?? ""}
                  onChange={(value) => onChange(field.name, value)}
                  disabled={disabled}
                  fromCatalogue={fromCatalogue?.has(field.name) ?? false}
                  inheritedLabel={inherited?.has(field.name) ? inheritedLabel : undefined}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
