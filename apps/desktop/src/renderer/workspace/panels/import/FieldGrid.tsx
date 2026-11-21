import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Globe2, X } from "lucide-react";
import { getLanguageDisplayName, type Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Input } from "../../../components/ui/input";
import { normalizeTags } from "../../../components/ui/tag-input";
import { Tooltip } from "../../../components/ui/tooltip";
import { creatorsFromField, creatorsToField, type FormValues } from "./descriptor-values";
import { fieldLabelKey, widthClass, type KindField } from "./field-registry";
import { Select, Textarea } from "./primitives";

const languages = ["und", "pt-BR", "en", "es", "fr", "it", "de", "ja", "zh", "ar"];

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
  marked
}: {
  id: string;
  t: Translator;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  marked: ReactNode;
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
    if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey && draft.trim())) {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !draft && tags.length > 0) {
      onChange(tags.slice(0, -1).join(", "));
    }
  };
  return (
    <div
      className={cn(
        "relative flex min-h-9 w-full flex-wrap items-center gap-1 rounded-md border border-border-strong bg-surface py-1 pl-1.5 pr-7",
        "focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent",
        disabled && "bg-soft"
      )}
    >
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex max-w-full items-center gap-0.5 rounded-full border border-border-strong py-px pl-2 pr-1 text-xs text-foreground"
        >
          <span className="min-w-0 [overflow-wrap:anywhere]">{tag}</span>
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
        </span>
      ))}
      <input
        ref={input}
        id={id}
        disabled={disabled}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={commit}
        placeholder={tags.length === 0 ? t("import.form.optional") : t("tagInput.placeholder")}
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

/** The control of one field, sized by the registry (D47) and saying "Opcional" when empty. */
export function FieldControl({
  t,
  field,
  id,
  value,
  onChange,
  disabled,
  fromCatalogue = false
}: {
  t: Translator;
  field: KindField;
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
  fromCatalogue?: boolean;
}) {
  const width = cn(widthClass[field.width], "max-w-full");
  const placeholder = field.required ? undefined : t("import.form.optional");
  const required = field.required || undefined;
  const mark = fromCatalogue ? <CatalogueMark t={t} /> : null;
  const room = fromCatalogue ? "pr-8" : "";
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
        />
      );
    case "language": {
      const options = languages.includes(value || "und") ? languages : [value, ...languages];
      return (
        <span className={cn("relative block", width)}>
          <Select
            id={id}
            disabled={disabled}
            value={value || "und"}
            className="w-full"
            onChange={(event) => onChange(event.target.value)}
          >
            {options.map((language) => (
              <option key={language} value={language}>
                {getLanguageDisplayName(t.locale, language)}
              </option>
            ))}
          </Select>
          {fromCatalogue ? (
            <span className="sr-only">{t("import.catalogue.fromCatalogue")}</span>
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
            value={creatorsToField(value)}
            placeholder={placeholder}
            className={cn("h-9 text-sm", room)}
            onChange={(event) => onChange(creatorsFromField(event.target.value))}
          />
          {mark}
        </span>
      );
    case "date":
    case "text":
      return (
        <span className={cn("relative block", width)}>
          <Input
            id={id}
            disabled={disabled}
            value={value}
            required={required}
            inputMode={field.width === "number" ? "numeric" : undefined}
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
 * Label and control rows for a list of registry fields (the edit form's margin, the composer's
 * "Detalhes" sheet): the label in the secondary tone on the left (96 px, as 9a draws it), a dot
 * after it when the field changed, a globe inside the control when the catalogue filled it. A
 * long value (a link, a DOI, a journal) puts its label above and takes the whole row.
 */
export function FieldGrid({
  t,
  fields,
  values,
  onChange,
  idPrefix,
  changed,
  fromCatalogue,
  disabled,
  className
}: {
  t: Translator;
  fields: readonly KindField[];
  values: FormValues;
  onChange: (name: string, value: string) => void;
  idPrefix: string;
  changed?: ReadonlySet<string>;
  fromCatalogue?: ReadonlySet<string>;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn("grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5", className)}
    >
      {fields.map((field) => {
        const id = `${idPrefix}-${field.name}`;
        return (
          <div key={field.name} className={field.wide ? "col-span-2 grid gap-1" : "contents"}>
            <label
              htmlFor={id}
              className={cn(
                "flex items-center gap-1.5 text-sm text-secondary-foreground",
                field.wide ? "min-h-0" : "min-h-9 [overflow-wrap:anywhere]"
              )}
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
            <div className="min-w-0">
              <FieldControl
                t={t}
                field={field}
                id={id}
                value={values[field.name] ?? ""}
                onChange={(value) => onChange(field.name, value)}
                disabled={disabled}
                fromCatalogue={fromCatalogue?.has(field.name) ?? false}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
