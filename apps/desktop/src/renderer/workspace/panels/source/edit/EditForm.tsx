import type { ReactNode, Ref } from "react";
import { AlertTriangle, Check, Clock, Globe2, Pencil, X } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Checkbox } from "../../../../components/ui/checkbox";
import { Kbd } from "../../../../components/ui/kbd";
import { cn } from "../../../../lib/cn";
import { creatorsToField, supportsEnrichment } from "../../import/descriptor-values";
import { creatorRoleLabels, FieldControl, languageLabel } from "../../import/FieldGrid";
import { fieldLabelKey, type KindField } from "../../import/field-registry";
import { baseValues, formFields, type StoredLoss } from "./edit-model";
import { LossText } from "./EditFooter";
import { NewerLine } from "./EditTitle";
import type { Lookup, SourceEdit } from "./use-source-edit";

/**
 * "Detalhes" in place (D47, frames 8b, 8c, 9f, 9g): "Editar fonte" turns the tab into the
 * registry's form (T202's field registry, label-left rows), with each short field sized to its
 * content (D47: a number 96, a date or a year 160, an identifier or the language 240). A dot after
 * a label marks a field the person changed; after "Recarregar e manter minhas mudanças" a field the
 * other side changed too is ringed, with the newer value under it. "Buscar no catálogo" asks only
 * when pressed and lists what would change, field by field; what the person typed starts unticked.
 */

const widthClass: Record<KindField["width"], string> = {
  number: "max-w-24",
  short: "max-w-40",
  identifier: "max-w-60",
  full: ""
};

const fieldWidth = (field: KindField) =>
  field.control === "language" ? "max-w-60" : widthClass[field.width];

/** The bar over "Detalhes": "Editar fonte E", or the same button unavailable with the reason beside it. */
export function EditBar({
  t,
  label,
  running,
  reason,
  reasonId,
  onEdit,
  buttonRef,
  keyName,
  saved,
  data,
  children
}: {
  t: Translator;
  label: string;
  running: boolean;
  reason: string;
  reasonId: string;
  onEdit: () => void;
  buttonRef: Ref<HTMLButtonElement>;
  /** The single key printed on the button (E¹ on "Editar fonte"); none on "Editar texto". */
  keyName?: string;
  /** "Salvo" for a moment after a save of the details (8f). */
  saved?: boolean;
  data: string;
  /** Actions after the edit button and its line ("Ajustar transcrição" on a video, F7). */
  children?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2" data-edit-bar={data}>
      <Button
        ref={buttonRef}
        variant="secondary"
        unavailable={running}
        aria-describedby={running ? reasonId : undefined}
        aria-keyshortcuts={keyName && !running ? keyName.toUpperCase() : undefined}
        onClick={onEdit}
      >
        <Pencil aria-hidden="true" />
        {label}
        {keyName ? <Kbd>{keyName.toUpperCase()}</Kbd> : null}
      </Button>
      {running ? (
        <span
          id={reasonId}
          className="inline-flex items-center gap-1.5 text-sm text-secondary-foreground [&>svg]:size-3.5 [&>svg]:shrink-0"
        >
          <Clock aria-hidden="true" />
          {reason}
        </span>
      ) : saved ? (
        <span className="inline-flex items-center gap-1.5 text-sm text-foreground [&>svg]:size-4 [&>svg]:text-success">
          <Check aria-hidden="true" />
          {t("sourcePage.inPlaceEdit.saved")}
        </span>
      ) : null}
      {children}
    </div>
  );
}

/**
 * A field's flag (N1 c, S3): the same words as the save's list, one item per line, each ending in
 * what happens to it for good. The creators field names each of its creators' losses (Q1); they
 * stay while the person keeps that creator, typed or not.
 */
function FlagLines({
  t,
  id,
  losses
}: {
  t: Translator;
  id: string;
  losses: readonly StoredLoss[];
}) {
  // A warning about a stored value, never an error the person typed (C2): the footer list's amber
  // and its glyph; red stays for a value typed now that is invalid.
  return (
    <p
      id={id}
      data-flag-lines=""
      className="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-1.5 text-xs text-foreground [text-wrap:pretty]"
    >
      <AlertTriangle aria-hidden="true" className="mt-px size-3.5 text-warning" />
      <span className="grid gap-0.5">
        {losses.map((loss, index) => (
          <span key={index} className="[overflow-wrap:anywhere]">
            <LossText t={t} loss={loss} />
          </span>
        ))}
      </span>
    </p>
  );
}

export function EditForm({
  t,
  edit,
  running,
  lockedLine,
  ids
}: {
  t: Translator;
  edit: SourceEdit;
  running: boolean;
  /** Why nothing here can be changed while a run of the source is unfinished (E4, N2). */
  lockedLine: string;
  /** The page's own id scope: two panels of the same source never share an id. */
  ids: {
    field: (name: string) => string;
    newer: (name: string) => string;
    flag: (name: string) => string;
    heading: string;
  };
}) {
  const form = edit.form;
  if (!form) return null;
  const fields = formFields(form.base);
  // A stored value a save would drop shows in its field, flagged, until the person types there (a
  // creator's, while that creator is kept): the very losses a save names (N1, Q1).
  const flagsOf = (name: string) => edit.losses.filter((loss) => loss.field === name);
  const readOnly = form.saving || running;
  const canLookup = supportsEnrichment(form.base.type);
  return (
    <section aria-labelledby={ids.heading} data-edit-form="">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 id={ids.heading} className="m-0 text-sm font-semibold text-foreground">
          {t("sourcePage.edit")}
        </h3>
        {canLookup ? (
          <Button
            variant="secondary"
            size="compact"
            data-catalogue-lookup=""
            unavailable={readOnly || form.lookup.status === "loading"}
            onClick={() => void edit.lookup()}
          >
            <Globe2 aria-hidden="true" />
            {t("sourcePage.inPlaceEdit.lookup")}
          </Button>
        ) : null}
      </div>
      {running ? (
        // Why nothing here can be changed, where the form starts, not only in its footer (D6).
        <p
          className="m-0 mb-4 flex items-start gap-2 rounded-lg bg-soft px-3 py-2 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-secondary-foreground"
          data-edit-locked=""
        >
          <Clock aria-hidden="true" />
          <span className="min-w-0 [text-wrap:pretty]">{lockedLine}</span>
        </p>
      ) : null}
      {form.lookup.status !== "closed" ? (
        <CatalogueChanges t={t} edit={edit} lookup={form.lookup} />
      ) : null}
      <div className="grid grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)] items-start gap-x-6 gap-y-2.5">
        {fields.map((field) => {
          const id = ids.field(field.name);
          const ringed = form.ringed.includes(field.name);
          const changed = edit.changed.includes(field.name);
          const flags = flagsOf(field.name);
          const flag = flags[0];
          return (
            <div key={field.name} className="contents">
              <label
                htmlFor={id}
                className="flex min-h-9 items-center gap-1.5 text-sm whitespace-nowrap text-secondary-foreground"
              >
                <span>{t(fieldLabelKey(field.name))}</span>
                {field.required ? <span aria-hidden="true">*</span> : null}
                {changed ? (
                  <span
                    aria-label={t("import.edit.changedField")}
                    className="size-1.5 shrink-0 rounded-full bg-accent"
                  />
                ) : null}
              </label>
              <div className="grid min-w-0 gap-1" data-field={`edit-${field.name}`}>
                <div
                  data-flagged={flag ? flag.reason : undefined}
                  className={cn(
                    "min-w-0 rounded-md",
                    fieldWidth(field),
                    // The field the other side changed too has a warning edge of its own (D5): the
                    // control's boundary in the warning tone, apart from the accent focus ring.
                    ringed &&
                      "[&_.border-border-strong:not(.rounded-full)]:border-warning [&_.border-border-strong:not(.rounded-full)]:shadow-[inset_0_0_0_1px_var(--color-warning)]",
                    // A flagged stored value has the warning edge, thin (C2).
                    flag && "[&_.border-border-strong:not(.rounded-full)]:border-warning"
                  )}
                  data-ringed={ringed ? "" : undefined}
                >
                  <FieldControl
                    t={t}
                    field={field}
                    id={id}
                    value={edit.values[field.name] ?? ""}
                    onChange={(value) => edit.typeField(field.name, value)}
                    disabled={readOnly}
                    describedBy={flag && !edit.lossAsked ? ids.flag(field.name) : undefined}
                  />
                </div>
                {/* T243: while the footer's ask lists them, the field keeps its warning edge but
                    not its own copy of the line (said once, where the person decides). */}
                {flag && !edit.lossAsked ? (
                  <FlagLines t={t} id={ids.flag(field.name)} losses={flags} />
                ) : null}
                {ringed ? (
                  <NewerLine
                    t={t}
                    id={ids.newer(field.name)}
                    value={shownValue(t, field, form.base, field.name)}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** A value of the newer version as the form would show it (an author line, a language name). */
function shownValue(
  t: Translator,
  field: KindField,
  base: NonNullable<SourceEdit["form"]>["base"],
  name: string
): string {
  const raw = baseValues(base)[name] ?? "";
  if (field.control === "language") return raw && raw !== "und" ? languageLabel(t, raw) : "";
  if (field.control === "creators") return creatorsToField(raw, creatorRoleLabels(t));
  return raw;
}

/**
 * "Buscar no catálogo" (8c): what was sent, the fields that differ (each with a tick; a typed
 * value starts unticked), the ones that match, and "Aplicar {count} campos", which only fills the
 * form. Drawn in the tab, above the fields, so it sits where the person looks at every width.
 */
function CatalogueChanges({
  t,
  edit,
  lookup
}: {
  t: Translator;
  edit: SourceEdit;
  lookup: Exclude<Lookup, { status: "closed" }>;
}) {
  const close = (
    <button
      type="button"
      aria-label={t("ui.close")}
      onClick={edit.closeLookup}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-secondary-foreground hover:bg-surface-hover hover:text-foreground focus-ring [&>svg]:size-4"
    >
      <X aria-hidden="true" />
    </button>
  );
  return (
    <section
      role="region"
      aria-label={t("sourcePage.inPlaceEdit.lookup")}
      data-catalogue-changes={lookup.status}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          edit.closeLookup();
        }
      }}
      className="mb-5 grid gap-3 rounded-lg border border-border-strong bg-surface px-4 py-3"
    >
      <div className="flex items-center gap-2">
        <p className="m-0 flex min-w-0 flex-1 items-center gap-1.5 text-sm font-semibold text-foreground">
          {t("sourcePage.inPlaceEdit.lookup")}
          {lookup.status === "ready" ? (
            <span className="font-normal text-secondary-foreground">
              · {providerName(lookup.provider)}
            </span>
          ) : null}
        </p>
        {close}
      </div>
      {lookup.status === "off" ? (
        <p className="m-0 text-sm text-secondary-foreground">
          {t("sourcePage.inPlaceEdit.lookupOff")}
        </p>
      ) : (
        <>
          <p
            role="status"
            className="m-0 flex items-start gap-1.5 text-sm text-secondary-foreground [&>svg]:mt-0.5 [&>svg]:size-3.5 [&>svg]:shrink-0"
          >
            <Globe2 aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {lookup.status === "loading"
                ? t("sourcePage.inPlaceEdit.lookupLoading", { values: { query: lookup.query } })
                : lookup.status === "error"
                  ? t("sourcePage.inPlaceEdit.lookupError")
                  : lookup.status === "none"
                    ? t("sourcePage.inPlaceEdit.lookupNone", { values: { query: lookup.query } })
                    : t("sourcePage.inPlaceEdit.lookupSent", { values: { query: lookup.query } })}
            </span>
          </p>
          {lookup.status === "ready" ? <ChangeList t={t} edit={edit} lookup={lookup} /> : null}
        </>
      )}
    </section>
  );
}

function ChangeList({
  t,
  edit,
  lookup
}: {
  t: Translator;
  edit: SourceEdit;
  lookup: Extract<Lookup, { status: "ready" }>;
}) {
  const fieldName = (name: string) => t(fieldLabelKey(name));
  const count = lookup.ticked.length;
  if (lookup.changes.length === 0)
    return (
      <p className="m-0 text-sm text-secondary-foreground">
        {t("sourcePage.inPlaceEdit.lookupSame")}
      </p>
    );
  return (
    <>
      <p className="m-0 text-xs font-semibold tracking-[0.08em] text-secondary-foreground uppercase">
        {t(
          lookup.changes.length === 1
            ? "sourcePage.inPlaceEdit.differOne"
            : "sourcePage.inPlaceEdit.differ",
          { values: { count: lookup.changes.length } }
        )}
      </p>
      <ul className="m-0 grid list-none gap-2 p-0">
        {lookup.changes.map((change) => (
          <li key={change.name} data-change={change.name}>
            <Checkbox
              checked={lookup.ticked.includes(change.name)}
              onCheckedChange={() => edit.toggleChange(change.name)}
              label={
                <span className="flex flex-wrap items-center gap-x-2">
                  {fieldName(change.name)}
                  {change.typed ? (
                    <span className="text-xs text-secondary-foreground">
                      {t("sourcePage.inPlaceEdit.youTyped")}
                    </span>
                  ) : null}
                </span>
              }
              description={
                <span className="[overflow-wrap:anywhere]">
                  {change.from.trim() ? (
                    <span className="line-through">
                      {displayValue(t, change.name, change.from)}
                    </span>
                  ) : (
                    <span className="italic">{t("sourcePage.inPlaceEdit.emptyValue")}</span>
                  )}{" "}
                  →{" "}
                  <span className="text-foreground">{displayValue(t, change.name, change.to)}</span>
                </span>
              }
            />
          </li>
        ))}
      </ul>
      <p className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
        {lookup.same.length > 0
          ? `${t("sourcePage.inPlaceEdit.lookupSameFields", {
              values: {
                fields: lookup.same
                  .map((name) => fieldName(name).toLocaleLowerCase(t.locale))
                  .join(", ")
              }
            })} `
          : ""}
        {lookup.changes.some((change) => change.typed)
          ? t("sourcePage.inPlaceEdit.typedUnticked")
          : null}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button variant="primary" unavailable={count === 0} onClick={edit.applyChanges}>
          {t(count === 1 ? "sourcePage.inPlaceEdit.applyOne" : "sourcePage.inPlaceEdit.apply", {
            values: { count }
          })}
        </Button>
        {/* Applying is not saving (D10). */}
        <span className="text-xs text-secondary-foreground [text-wrap:pretty]">
          {t("sourcePage.inPlaceEdit.applyNote")}
        </span>
      </div>
    </>
  );
}

const providerNames: Readonly<Record<string, string>> = {
  "open-library": "Open Library",
  "google-books": "Google Books",
  crossref: "Crossref"
};

const providerName = (id: string) => providerNames[id] ?? id;

const displayValue = (t: Translator, name: string, value: string) =>
  name === "creators" ? creatorsToField(value, creatorRoleLabels(t)) : value;
