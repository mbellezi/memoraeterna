import { Globe2 } from "lucide-react";
import { getLanguageDisplayName, type Translator } from "@app/i18n";

import { cn } from "../../../lib/cn";
import { Input } from "../../../components/ui/input";
import { TagInput } from "../../../components/ui/tag-input";
import { Tooltip } from "../../../components/ui/tooltip";
import { creatorsFromField, creatorsToField, type FormValues } from "./descriptor-values";
import { fieldLabelKey, widthClass, type KindField } from "./field-registry";
import { Select, Textarea } from "./primitives";

const languages = ["und", "pt-BR", "en", "es", "fr", "it", "de", "ja", "zh", "ar"];

/** The control of one field, sized by the registry (D47) and saying "Opcional" when empty. */
export function FieldControl({
  t,
  field,
  id,
  value,
  onChange,
  disabled
}: {
  t: Translator;
  field: KindField;
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean | undefined;
}) {
  const width = cn(widthClass[field.width], "max-w-full");
  const placeholder = field.required ? undefined : t("import.form.optional");
  const required = field.required || undefined;
  switch (field.control) {
    case "tags":
      return (
        <TagInput
          id={id}
          t={t}
          disabled={Boolean(disabled)}
          value={value.split(/[,\n]/)}
          onChange={(tags) => onChange(tags.join(", "))}
        />
      );
    case "language": {
      const options = languages.includes(value || "und") ? languages : [value, ...languages];
      return (
        <Select
          id={id}
          disabled={disabled}
          value={value || "und"}
          className={width}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((language) => (
            <option key={language} value={language}>
              {getLanguageDisplayName(t.locale, language)}
            </option>
          ))}
        </Select>
      );
    }
    case "multiline":
      return (
        <Textarea
          id={id}
          rows={2}
          disabled={disabled}
          value={value}
          required={required}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case "creators":
      return (
        <Input
          id={id}
          disabled={disabled}
          value={creatorsToField(value)}
          placeholder={placeholder}
          className="h-9 text-sm"
          onChange={(event) => onChange(creatorsFromField(event.target.value))}
        />
      );
    case "date":
    case "text":
      return (
        <Input
          id={id}
          disabled={disabled}
          value={value}
          required={required}
          inputMode={field.width === "number" ? "numeric" : undefined}
          placeholder={field.control === "date" ? t("import.form.datePlaceholder") : placeholder}
          className={cn("h-9 text-sm", width)}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}

/**
 * Label and control rows for a list of registry fields (the edit form's margin, the composer's
 * "Detalhes" sheet, the catalogue's page): the label in the secondary tone on the left, a dot
 * after it when the field changed, a globe when the catalogue filled it.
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
      className={cn(
        "grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5",
        className
      )}
    >
      {fields.map((field) => {
        const id = `${idPrefix}-${field.name}`;
        const label = t(fieldLabelKey(field.name));
        return (
          <div key={field.name} className="contents">
            <label
              htmlFor={id}
              className="flex min-h-9 items-center gap-1.5 text-sm text-secondary-foreground [overflow-wrap:anywhere]"
            >
              <span>{label}</span>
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
              {fromCatalogue?.has(field.name) ? (
                <Tooltip label={t("import.catalogue.fromCatalogue")}>
                  <Globe2
                    aria-label={t("import.catalogue.fromCatalogue")}
                    className="size-3.5 shrink-0 text-secondary-foreground"
                  />
                </Tooltip>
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
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
