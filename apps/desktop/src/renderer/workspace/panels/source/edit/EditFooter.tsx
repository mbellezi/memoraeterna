import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { AlertTriangle, Clock, Copy, Info, RefreshCw } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Kbd } from "../../../../components/ui/kbd";
import { Tooltip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/cn";
import { fieldLabelKey, fieldSpecs } from "../../import/field-registry";
import { inlineLink } from "../SourceStrip";
import type { SaveProblem, StoredLoss } from "./edit-model";
import { isProblem, type SourceEdit } from "./use-source-edit";

/**
 * The editing footer on the panel's bottom edge (frames 8b, 8g, 9a, 9d-9g): the conflict's band
 * when a save was refused, the status row (what saving does, or why "Salvar alterações" waits), and
 * the actions row: the unsaved count on the left, "Cancelar Esc" and "Salvar alterações ⌘↵" on the
 * right. It stays in view while the page scrolls.
 */

type Status = { tone: "info" | "warning" | "neutral"; text: ReactNode } | null;

/**
 * A save the schema refuses, by the field's name (M4): on the form, what to fill in or correct; on
 * the text, that the stored details hold it (the text editor cannot fix a field).
 */
export function problemText(t: Translator, problem: SaveProblem, where: "form" | "stored"): string {
  if (where === "form" && problem.field === "title" && problem.reason === "required")
    return t("import.edit.titleRequired");
  const field = t(fieldLabelKey(problem.field));
  if (where === "stored") return t("sourcePage.inPlaceEdit.storedProblem", { values: { field } });
  return t(
    problem.reason === "required"
      ? "sourcePage.inPlaceEdit.fieldRequired"
      : "sourcePage.inPlaceEdit.fieldInvalid",
    { values: { field } }
  );
}

/** A field as a line names it: its label, or the stored key when the form has none. */
export function fieldName(t: Translator, field: string): string {
  if (field === "title" || field in fieldSpecs) return t(fieldLabelKey(field));
  if (field === "cover") return t("sourcePage.inPlaceEdit.coverField");
  return field;
}

/** A creator's old detail the app names in a person's words ("Apelido"), by its stored key. */
const nicknameKeys = new Set(["nickname", "alias", "nick"]);

/** An identifier's name as people write it, by its stored key ("orcid" -> "ORCID"). */
const idLabels: Record<string, string> = {
  orcid: "ORCID",
  isni: "ISNI",
  viaf: "VIAF",
  lccn: "LCCN",
  wikidata: "Wikidata"
};

/**
 * What a written creator keeps from a stored one (D1), in a person's words, each detail that exists
 * once: "“Ana Lira” fica com o ORCID A-1 e o nome de ordenação “Lima, Ana”, que eram de “Ana Lima”."
 */
function carriedItem(t: Translator, loss: StoredLoss): string {
  const details = detailsSaid(t, loss);
  // T243: what moves leads, then whose it was and to whom ("O ORCID A-1, de “Ana Lima”, passa para
  // “Ana Lira”: confira…"): the details open the sentence, so their first letter is a capital.
  const lead = details.text.charAt(0).toLocaleUpperCase(t.locale) + details.text.slice(1);
  return t(
    details.count === 1
      ? "sourcePage.inPlaceEdit.lossItemCarriedOne"
      : "sourcePage.inPlaceEdit.lossItemCarried",
    { values: { name: loss.subject ?? "", from: loss.from ?? "", details: lead } }
  );
}

/**
 * A creator's sort name and identifiers in a person's words ("o ORCID A-1 e o nome de ordenação
 * “Lima, Ana”"): the identifiers first, then the sort name, since what tells one person from another
 * leads.
 */
function detailsSaid(t: Translator, loss: StoredLoss): { text: string; count: number } {
  // T243 R3: an identifier is "externalIds.orcid" in a whole entry's details, "orcid" elsewhere.
  // A creator's own details (`details`, `carried`) are its sort name, affiliation and identifiers.
  const whole = loss.reason === "invalid";
  const idOf = (key: string) => (key.startsWith("externalIds.") ? key.slice(12) : key);
  const isId = (key: string) =>
    key.startsWith("externalIds.") ||
    (!whole && key !== "sortName" && key !== "affiliation" && key !== "role");
  const rank = (key: string) => (isId(key) ? 0 : key === "sortName" ? 1 : 2);
  const ordered = [...(loss.details ?? [])].sort(([left], [right]) => rank(left) - rank(right));
  // Every detail the entry takes along, by the app's label, else by its stored key in quotes.
  const details = ordered.map(([key, value]) =>
    key === "sortName"
      ? t("sourcePage.inPlaceEdit.carriedSortName", { values: { value } })
      : key === "role"
        ? t("sourcePage.inPlaceEdit.carriedRole", { values: { value } })
        : key === "affiliation"
          ? t("sourcePage.inPlaceEdit.carriedAffiliation", { values: { value } })
          : isId(key)
            ? t("sourcePage.inPlaceEdit.carriedId", {
                values: { label: idLabels[idOf(key)] ?? `“${idOf(key)}”`, value }
              })
            : t("sourcePage.inPlaceEdit.carriedOther", { values: { key, value } })
  );
  return {
    text: new Intl.ListFormat(t.locale, { type: "conjunction" }).format(details),
    count: details.length
  };
}

/**
 * A stored creator entry the save removes whole (no name, or a name over the limit): with the sort
 * name and identifiers it takes along named one by one (T243), as a valid creator's removal names them.
 */
function invalidCreatorItem(t: Translator, loss: StoredLoss, field: string): string {
  const long = loss.detailKey === "name";
  if ((loss.details ?? []).length === 0)
    return t(
      long
        ? "sourcePage.inPlaceEdit.lossItemCreatorNameLong"
        : "sourcePage.inPlaceEdit.lossItemCreatorNoName",
      { values: { field, value: loss.value } }
    );
  const details = detailsSaid(t, loss).text;
  return long
    ? t("sourcePage.inPlaceEdit.lossItemCreatorNameLongWith", {
        values: { field, value: loss.value, details }
      })
    : t("sourcePage.inPlaceEdit.lossItemCreatorNoNameWith", { values: { field, details } });
}

/**
 * One stored value a save would drop or change (N1, P1, S3), in a person's words, ending in what
 * happens to it for good: "ISBN “9780306406158”: inválido; é removido."; "Papel “ilustrador” (Ana
 * Prado): não está na lista do app; passa a “colaborador”."; "Tag “rua 200”: passa do limite de 200
 * tags; é removida.".
 */
export function lossItem(t: Translator, loss: StoredLoss): string {
  const field = fieldName(t, loss.field);
  const values = { field, value: loss.value, name: loss.subject ?? "" };
  const tags = loss.field === "tags";
  switch (loss.reason) {
    case "title":
      return t("sourcePage.inPlaceEdit.lossItemTitle", {
        values: { value: loss.value, to: loss.to ?? "" }
      });
    case "rewrite":
      return t("sourcePage.inPlaceEdit.lossItemRewrite", {
        values: { ...values, to: loss.to ?? "" }
      });
    case "role":
      return t("sourcePage.inPlaceEdit.lossItemRole", {
        values: { ...values, role: t("import.creatorRoles.contributor") }
      });
    case "details":
      return t("sourcePage.inPlaceEdit.lossItemDetails", { values });
    case "carried":
      return carriedItem(t, loss);
    case "overflow":
      return loss.count === 1
        ? t(
            tags
              ? "sourcePage.inPlaceEdit.lossItemTagOverflowOne"
              : "sourcePage.inPlaceEdit.lossItemOverflowOne",
            { values: { ...values, cap: loss.cap ?? 0 } }
          )
        : t(
            tags
              ? "sourcePage.inPlaceEdit.lossItemTagOverflow"
              : "sourcePage.inPlaceEdit.lossItemOverflow",
            { values: { ...values, count: loss.count ?? 0, cap: loss.cap ?? 0 } }
          );
    case "unknown":
      return t(
        loss.subject === undefined
          ? "sourcePage.inPlaceEdit.lossItemUnknown"
          : nicknameKeys.has(loss.detailKey ?? "")
            ? "sourcePage.inPlaceEdit.lossItemNickname"
            : "sourcePage.inPlaceEdit.lossItemCreatorDetail",
        { values }
      );
    case "invalid":
      if (loss.field === "creators" && loss.subject === undefined)
        return invalidCreatorItem(t, loss, field);
      return t(
        loss.field !== "creators"
          ? "sourcePage.inPlaceEdit.lossItemInvalid"
          : "sourcePage.inPlaceEdit.lossItemCreatorInvalid",
        { values }
      );
  }
}

/**
 * The longest stored value a loss line shows whole (T243 R3, V6): the rule is on each VALUE the line
 * names, never on the line with its wording, so a 180-character value is whole in a longer line.
 */
export const lossValueCap = 200;

/**
 * The text's user-perceived characters (a letter with its accents, a flag), lazily: `Intl.Segmenter`,
 * else code points, so a cut never splits a surrogate pair either way.
 */
function* graphemes(text: string): Generator<string> {
  if (typeof Intl.Segmenter === "function") {
    for (const part of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text))
      yield part.segment;
    return;
  }
  yield* Array.from(text);
}

/**
 * A value over the cap, cut at a word boundary under it with "…"; null when it fits whole. It counts
 * in code points and cuts between graphemes (T243 r3), so a cut never leaves half of a surrogate pair
 * (an emoji), a letter without its combining accent or half of a flag behind.
 */
export function cutLossValue(text: string, cap = lossValueCap): string | null {
  if (Array.from(text).length <= cap) return null;
  let head = "";
  let points = 0;
  for (const cluster of graphemes(text)) {
    const size = Array.from(cluster).length;
    if (points + size > cap - 1) break;
    head += cluster;
    points += size;
  }
  const space = head.search(/\s\S*$/u);
  return `${(space > head.length / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

/**
 * The loss with each of its values over the cap cut (V6), a stored key it names in quotes too (an
 * unknown field's key, a creator's detail key, a detail's key); null when every one is whole.
 */
export function cutLoss(loss: StoredLoss): StoredLoss | null {
  let cut = false;
  const fit = (value: string): string => {
    const short = cutLossValue(value);
    if (short === null) return value;
    cut = true;
    return short;
  };
  const next: StoredLoss = {
    ...loss,
    value: fit(loss.value),
    field: fit(loss.field),
    ...(loss.detailKey === undefined ? {} : { detailKey: fit(loss.detailKey) }),
    ...(loss.subject === undefined ? {} : { subject: fit(loss.subject) }),
    ...(loss.from === undefined ? {} : { from: fit(loss.from) }),
    ...(loss.to === undefined ? {} : { to: fit(loss.to) }),
    ...(loss.details === undefined
      ? {}
      : { details: loss.details.map(([key, value]): [string, string] => [fit(key), fit(value)]) })
  };
  return cut ? next : null;
}

/**
 * One loss line (T243 R3, V6): each value whole up to 200 characters; a longer value is cut at a
 * word with "ver tudo", which shows the line whole in place. Every value the line names is in the
 * whole line. (Two rulings bound what "every" covers: an identifier the schema rewrites only by its
 * separators or its doi.org / "doi:" prefix, a DOI given as a doi.org URL or an ISBN with hyphens,
 * is not a loss and stays unnamed, while anything else the rewrite drops is a `rewrite` adjustment; two identifier keys of one creator that are equal once trimmed collapse into
 * one on main's parse, unnamed: recorded for a later phase.)
 */
export function LossText({ t, loss }: { t: Translator; loss: StoredLoss }) {
  const [whole, setWhole] = useState(false);
  const short = whole ? null : cutLoss(loss);
  if (short === null) return <>{lossItem(t, loss)}</>;
  return (
    <>
      {lossItem(t, short)}{" "}
      <Button
        type="button"
        variant="link"
        size="sm"
        data-loss-see-all=""
        className="-my-1 inline-flex"
        onClick={() => setWhole(true)}
      >
        {t("sourcePage.inPlaceEdit.lossSeeAll")}
      </Button>
    </>
  );
}

/** Why the list shows on a save that did not touch the details (S3): it writes the whole record. */
const lossWhy = {
  rename: "sourcePage.inPlaceEdit.lossWhyRename",
  text: "sourcePage.inPlaceEdit.lossWhyText"
} as const;

/** How long the accept ignores activations after the list appears (A3): the ask is read first. */
export const acceptGuardMs = 600;

/**
 * "Salvar mesmo assim" (A3): its own element, never the save button it replaces, so a double click
 * or a second key press on "Salvar alterações" lands on nothing; and for 600 ms after it appears
 * it ignores every activation, so the list is seen before it is accepted.
 */
export function AcceptButton({
  onAccept,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick"> & { onAccept: () => void }) {
  const shownAt = useRef(Number.POSITIVE_INFINITY);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);
  return (
    <Button
      {...props}
      onClick={() => {
        if (!(Date.now() - shownAt.current >= acceptGuardMs)) return;
        onAccept();
      }}
    >
      {children}
    </Button>
  );
}

/** Above this many items the whole list scrolls in its own box (C3). */
const scrollAbove = 10;

/** One group of the ask: its sentence and its items, the whole list (its own scroll above ten). */
function LossGroup({
  t,
  intro,
  losses,
  warn
}: {
  t: Translator;
  intro: string;
  losses: readonly StoredLoss[];
  /** The stored values' group carries the warning glyph; the check group sits under it. */
  warn: boolean;
}) {
  return (
    <>
      <p className="m-0 flex items-start gap-1.5 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning">
        {warn ? (
          <AlertTriangle aria-hidden="true" />
        ) : (
          <span aria-hidden="true" className="w-4 shrink-0" />
        )}
        <span className="min-w-0 [text-wrap:pretty]">{intro}</span>
      </p>
      <ul
        data-loss-list=""
        // A box that scrolls is reached by keyboard.
        tabIndex={losses.length > scrollAbove ? 0 : undefined}
        className={cn(
          "m-0 grid list-disc gap-0.5 pl-10 text-sm text-foreground marker:text-secondary-foreground",
          losses.length > scrollAbove && "max-h-56 overflow-y-auto rounded-sm focus-ring"
        )}
      >
        {losses.map((loss, index) => (
          <li key={index} className="[overflow-wrap:anywhere] [text-wrap:pretty]">
            <LossText t={t} loss={loss} />
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The stored values a save would drop or change (N1, P1, S3, C3), one per line under one sentence,
 * the whole list (its own scroll above ten items): the person is asked to accept what it says. Then
 * that what is removed does not come back, and, on a rename or a text save, why the list shows now.
 * The details a written creator keeps from a stored one under another name (D1) are a second group
 * under their own sentence ("Confira também:"), the first when nothing is dropped; "O que é removido
 * não volta." only follows a list that drops something.
 * The ways out (`children`) sit under it, both outlined and neither bound to a key: neither is the
 * page's default act. `focusOnShow`: the list takes the focus when it appears (the form's and the
 * text's footer), so a second key press on the save button that asked lands on nothing (A3).
 */
export function LossList({
  t,
  losses,
  why,
  focusOnShow = false,
  note,
  children
}: {
  t: Translator;
  losses: readonly StoredLoss[];
  /** The save that is not a form's: the list says why it shows now. */
  why?: keyof typeof lossWhy | undefined;
  focusOnShow?: boolean;
  /** One line above the ways out that says what the first one does (M1). */
  note?: string | undefined;
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOnShow) box.current?.focus({ preventScroll: true });
  }, [focusOnShow]);
  const dropped = losses.filter((loss) => loss.reason !== "carried");
  const carried = losses.filter((loss) => loss.reason === "carried");
  const lossIntro = t("sourcePage.inPlaceEdit.lossIntro");
  const carriedIntro = t(
    dropped.length > 0
      ? "sourcePage.inPlaceEdit.carriedMore"
      : "sourcePage.inPlaceEdit.carriedIntro"
  );
  return (
    <div
      ref={box}
      data-loss-line=""
      tabIndex={focusOnShow ? -1 : undefined}
      aria-label={focusOnShow ? (dropped.length > 0 ? lossIntro : carriedIntro) : undefined}
      className="grid min-w-0 gap-1.5 outline-none"
    >
      {/* T243: the ask leads with what it is about, counted, as the footer said before the click. */}
      <p data-loss-lead="" className="m-0 pl-5.5 text-sm font-semibold text-foreground">
        {lossCounts(t, losses, "ask")}
      </p>
      {dropped.length > 0 ? <LossGroup t={t} intro={lossIntro} losses={dropped} warn /> : null}
      {dropped.length > 0 ? (
        <p data-loss-gone="" className="m-0 pl-5.5 text-sm text-foreground [text-wrap:pretty]">
          {t("sourcePage.inPlaceEdit.lossGone")}
          {why ? <> {t(lossWhy[why])}</> : null}
        </p>
      ) : null}
      {carried.length > 0 ? (
        <div data-loss-carried="" className={cn("grid gap-1.5", dropped.length > 0 && "pt-1")}>
          <LossGroup t={t} intro={carriedIntro} losses={carried} warn={dropped.length === 0} />
        </div>
      ) : null}
      {dropped.length === 0 && why ? (
        <p className="m-0 pl-5.5 text-sm text-foreground [text-wrap:pretty]">{t(lossWhy[why])}</p>
      ) : null}
      {note ? (
        <p data-loss-note="" className="m-0 pl-5.5 text-sm text-foreground [text-wrap:pretty]">
          {note}
        </p>
      ) : null}
      {children ? (
        <div className="flex flex-wrap items-center gap-2 pl-5.5 pt-1">{children}</div>
      ) : null}
    </div>
  );
}

/** How many stored values one loss line names: each entry past a list's cap, else the one value. */
export function lossValueCount(loss: StoredLoss): number {
  return loss.reason === "overflow" ? Math.max(1, loss.count ?? 1) : 1;
}

/**
 * What a save's ask is about, counted (T243):"remove 6 valores antigos e ajusta 1" (a role read as
 * another, a stored title replaced, an identifier rewritten with more than its separators), "e pede para conferir 1" (details kept under another name).
 * `ahead`: the footer's line before the click ("Salvar pede confirmação: …"); `ask`: the ask's lead.
 */
export function lossCounts(
  t: Translator,
  losses: readonly StoredLoss[],
  where: "ahead" | "ask"
): string {
  const adjusts = (loss: StoredLoss) =>
    loss.reason === "role" || loss.reason === "title" || loss.reason === "rewrite";
  const adjusted = losses.filter(adjusts).length;
  const checked = losses.filter((loss) => loss.reason === "carried").length;
  // V7: the count is of VALUES: a line past a list's cap names each entry that leaves (203 tags
  // over a cap of 200 remove 3 values, on one line).
  const removed = losses
    .filter((loss) => !adjusts(loss) && loss.reason !== "carried")
    .reduce((sum, loss) => sum + lossValueCount(loss), 0);
  const parts = [
    removed === 0
      ? null
      : t(
          removed === 1
            ? "sourcePage.inPlaceEdit.lossCountRemoveOne"
            : "sourcePage.inPlaceEdit.lossCountRemove",
          { values: { count: removed } }
        ),
    adjusted === 0
      ? null
      : t(
          adjusted === 1
            ? "sourcePage.inPlaceEdit.lossCountAdjustOne"
            : "sourcePage.inPlaceEdit.lossCountAdjust",
          { values: { count: adjusted } }
        ),
    checked === 0
      ? null
      : t(
          checked === 1
            ? "sourcePage.inPlaceEdit.lossCountCheckOne"
            : "sourcePage.inPlaceEdit.lossCountCheck",
          { values: { count: checked } }
        )
  ].filter((part): part is string => part !== null);
  return t(
    where === "ahead" ? "sourcePage.inPlaceEdit.lossAhead" : "sourcePage.inPlaceEdit.lossAskLead",
    { values: { parts: listOf(t, parts) } }
  );
}

function statusOf(t: Translator, edit: SourceEdit, running: boolean): Status {
  const session = edit.session;
  if (session.kind === "form" || session.kind === "text") {
    const refusal = session.refusal;
    // The conflict's band says what each of its buttons does: no second line here.
    if (refusal === "conflict") return null;
    if (refusal === "processing")
      return { tone: "warning", text: t("sourcePage.inPlaceEdit.processingRefused") };
    if (isProblem(refusal))
      return {
        tone: "warning",
        text: problemText(t, refusal.problem, session.kind === "form" ? "form" : "stored")
      };
    if (refusal) return { tone: "warning", text: t(refusal) };
  }
  // The run guard (9e) is said once, on the actions row ("Disponível para salvar quando…").
  if (running) return null;
  if (session.kind === "form") {
    if (edit.problem) return { tone: "warning", text: problemText(t, edit.problem, "form") };
    if (session.reloaded && session.ringed.length > 0)
      return {
        tone: "warning",
        text: t(
          session.ringed.length === 1
            ? "sourcePage.inPlaceEdit.reloadedOne"
            : "sourcePage.inPlaceEdit.reloaded",
          { values: { count: session.ringed.length } }
        )
      };
    if (session.reloaded) return { tone: "info", text: t("sourcePage.inPlaceEdit.reloadedNone") };
    if (session.applied > 0)
      return {
        tone: "info",
        text: t(
          session.applied === 1
            ? "sourcePage.inPlaceEdit.appliedOne"
            : "sourcePage.inPlaceEdit.applied",
          { values: { count: session.applied } }
        )
      };
  }
  if (session.kind === "text") {
    if (edit.textChanged && !edit.shownText.trim())
      return { tone: "warning", text: t("import.edit.textEmpty") };
    if (session.copied === "failed")
      return { tone: "warning", text: t("sourcePage.inPlaceEdit.copyFailed") };
    if (session.overNewer && edit.textChanged)
      return { tone: "warning", text: t("sourcePage.inPlaceEdit.textOverNewer") };
  }
  // The list of stored values a save drops stands in for what a save does (P1).
  if (edit.lossAsked) return null;
  // T243: before the click, the footer says the save asks first, and what it will ask about.
  if (edit.losses.length > 0) return { tone: "warning", text: lossCounts(t, edit.losses, "ahead") };
  // What a save does: the details generate nothing; the text asks afterwards (D8).
  return {
    tone: "info",
    text: t(
      session.kind === "form"
        ? "sourcePage.inPlaceEdit.beforeForm"
        : "sourcePage.inPlaceEdit.before"
    )
  };
}

/**
 * The unsaved count with each field's name a control (A2, A7): "2 alterações não salvas: Veículo e
 * Página final", where a name brings its field into view and focuses it. The names wrap as one
 * group, so a narrow footer breaks after the colon, never leaving one name alone on a line.
 */
function UnsavedFields({
  t,
  names,
  onShowField
}: {
  t: Translator;
  names: readonly string[];
  onShowField: ((name: string) => void) | undefined;
}) {
  const labels = names.map((name) => t(fieldLabelKey(name)));
  let next = 0;
  const parts = listParts(t, labels).map((part, index) => {
    if (part.type !== "element") return <span key={index}>{part.value}</span>;
    const name = names[next++] ?? "";
    return onShowField ? (
      <button
        key={index}
        type="button"
        data-unsaved-field={name}
        className={inlineLink}
        onClick={() => onShowField(name)}
      >
        {part.value}
      </button>
    ) : (
      <span key={index}>{part.value}</span>
    );
  });
  return (
    <span className="min-w-0" data-unsaved-line="">
      {t(
        names.length === 1
          ? "sourcePage.inPlaceEdit.unsavedLeadOne"
          : "sourcePage.inPlaceEdit.unsavedLead",
        { values: { count: names.length } }
      )}{" "}
      <span className="inline-block">{parts}</span>
    </span>
  );
}

/** A list's parts in the interface's language ("Veículo", " e ", "Página final"). */
function listParts(
  t: Translator,
  labels: readonly string[]
): Array<{ type: "element" | "literal"; value: string }> {
  try {
    return new Intl.ListFormat(t.locale, { type: "conjunction" }).formatToParts(labels);
  } catch {
    return labels.flatMap((value, index) => [
      ...(index > 0 ? [{ type: "literal" as const, value: t("import.edit.listJoin") }] : []),
      { type: "element" as const, value }
    ]);
  }
}

export function EditFooter({
  t,
  column,
  edit,
  running,
  waitLine,
  saveReason,
  canSave,
  onSave,
  onSaveAnyway,
  onDiscard,
  onCancel,
  onShowField
}: {
  t: Translator;
  /**
   * The page's text column (its max-width class): the footer's ground spans the panel, its words and
   * buttons keep to the form's column, so "Salvar" sits under the form at any width (T243).
   */
  column: string;
  edit: SourceEdit;
  running: boolean;
  /**
   * What a run holding the save leaves to say in the footer (A3): only what the form's box does not
   * ("Suas mudanças ficam aqui."); null for nothing (no change typed).
   */
  waitLine: string | null;
  /** Why "Salvar" is off while a run holds it: on hover and focus, and its description (A3). */
  saveReason: string;
  canSave: boolean;
  onSave: () => void;
  /** "Salvar mesmo assim" (S3): a click (or Tab and Space), never ⌘↵. */
  onSaveAnyway: () => void;
  /** The conflict's "Descartar minhas mudanças": through the leave dialog when work is unsaved (A5). */
  onDiscard: () => void;
  onCancel: () => void;
  /** A field's name in the unsaved line, clicked: its field in view, focused (A2). */
  onShowField?: (name: string) => void;
}) {
  const session = edit.session;
  const waitId = useId();
  const reasonId = useId();
  if (session.kind !== "form" && session.kind !== "text") return null;
  const status = statusOf(t, edit, running);
  // The unsaved line names the fields by their labels (S3), each a way to its field (A2).
  const unsaved =
    session.kind === "form" && edit.changed.length > 0 ? (
      <UnsavedFields t={t} names={edit.changed} onShowField={onShowField} />
    ) : session.kind === "text" && edit.textChanged ? (
      t("import.edit.unsavedOne", {
        values: { count: 1, fields: t("sourcePage.inPlaceEdit.textWord") }
      })
    ) : null;
  const conflict = session.refusal === "conflict";
  // After the page named the stored values a save would drop, the save is a second act (N1); the
  // list shows beside any other status, a reload's "check the marked fields" included (Q3).
  const asked = edit.lossAsked && !session.refusal;
  // A refusal says its own line; otherwise a run holding the save says what the form's box does
  // not (A3): that the changes stay. The reason itself is the box's, and the button's on hover.
  const waiting = running && !conflict && status === null && waitLine !== null;
  const icon =
    status?.tone === "warning" ? (
      <AlertTriangle aria-hidden="true" className="text-warning" />
    ) : status?.tone === "info" ? (
      <Info aria-hidden="true" className="text-info" />
    ) : null;
  return (
    <footer
      data-edit-footer={session.kind}
      // The panel body's own padding (its side gutter and its 48 px foot) is taken back, so the
      // footer spans the panel and sits on its bottom edge: a sticky box stops at the scroll
      // container's padding, hence the negative inset.
      className="sticky -bottom-12 z-[2] -mx-(--top-pl) -mb-12 mt-8 border-t border-border bg-surface"
    >
      {conflict ? (
        <ConflictBand
          t={t}
          kind={session.kind}
          copied={session.kind === "text" && session.copied === true}
          onReload={() => void edit.reload()}
          onCopy={() => void edit.copyText()}
          onDiscard={onDiscard}
        />
      ) : null}
      {asked ? (
        <div role="status" className="border-b border-border px-(--top-pl) py-2.5">
          <div className={cn("min-w-0", column)}>
            <LossList
              t={t}
              losses={edit.losses}
              why={session.kind === "text" ? "text" : undefined}
              focusOnShow
            />
          </div>
        </div>
      ) : null}
      {waiting ? (
        // T243: under a run the footer says one thing, in one line across the column: what
        // happens to the save and until when (the state itself is said where the form starts).
        <div className="border-b border-border px-(--top-pl) py-2">
          <p
            id={waitId}
            data-edit-wait=""
            className={cn(
              "m-0 flex min-w-0 items-start gap-2 text-sm text-secondary-foreground [text-wrap:pretty] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0",
              column
            )}
          >
            <Clock aria-hidden="true" />
            <span className="min-w-0 flex-1">{waitLine}</span>
          </p>
        </div>
      ) : null}
      {status ? (
        <div className="border-b border-border px-(--top-pl) py-2">
          <p
            role="status"
            className={cn(
              "m-0 flex min-w-0 items-start gap-2 text-sm [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0",
              column,
              status.tone === "warning" ? "text-foreground" : "text-secondary-foreground"
            )}
          >
            {icon}
            <span className="min-w-0 flex-1 [text-wrap:pretty]">{status.text}</span>
            {/* A text refused because a run started can be kept outside the app meanwhile (M2). */}
            {session.kind === "text" && session.refusal === "processing" ? (
              <Button
                variant="secondary"
                size="compact"
                data-processing-copy=""
                className="-my-1 shrink-0"
                onClick={() => void edit.copyText()}
              >
                <Copy aria-hidden="true" />
                {t(
                  session.copied === true
                    ? "sourcePage.inPlaceEdit.copied"
                    : "sourcePage.inPlaceEdit.copy"
                )}
              </Button>
            ) : null}
          </p>
        </div>
      ) : null}
      <div className="px-(--top-pl)">
        <div
          className={cn(
            "flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5",
            column
          )}
        >
          <p className="m-0 flex min-w-0 flex-1 items-center gap-2 text-sm text-secondary-foreground [text-wrap:pretty]">
            {unsaved ? (
              <>
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-accent" />
                {unsaved}
              </>
            ) : (
              t("import.edit.noChanges")
            )}
          </p>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <Button variant="secondary" disabled={session.saving} onClick={onCancel}>
              {t("shell.actions.cancel")}
              <Kbd>Esc</Kbd>
            </Button>
            {asked && session.kind === "text" ? (
              <Button
                variant="secondary"
                data-fix-details=""
                disabled={session.saving}
                onClick={edit.fixInDetails}
              >
                {t("sourcePage.inPlaceEdit.fixInDetails")}
              </Button>
            ) : null}
            {asked ? (
              // Outlined (P1), bound to no key (S3), its own element (A3): not the page's default act.
              <AcceptButton
                key="anyway"
                variant="secondary"
                data-edit-save="anyway"
                unavailable={!canSave}
                busy={session.saving}
                onAccept={onSaveAnyway}
              >
                {t(session.saving ? "import.edit.saving" : "sourcePage.inPlaceEdit.saveAnyway")}
              </AcceptButton>
            ) : running ? (
              // A3: off under a run, its reason on hover and focus and as its description, never a
              // further visible sentence (the form's box says why and until when).
              <>
                <Tooltip label={saveReason} tone="raised" side="top" align="end">
                  <Button
                    key="save"
                    variant="primary"
                    data-edit-save=""
                    unavailable
                    aria-describedby={waiting ? `${reasonId} ${waitId}` : reasonId}
                    aria-keyshortcuts="Meta+Enter"
                    onClick={onSave}
                  >
                    {t("import.edit.save")}
                    <Kbd tone="default">⌘↵</Kbd>
                  </Button>
                </Tooltip>
                <span id={reasonId} hidden>
                  {saveReason}
                </span>
              </>
            ) : (
              <Button
                key="save"
                variant="primary"
                data-edit-save=""
                unavailable={!canSave}
                busy={session.saving}
                aria-keyshortcuts="Meta+Enter"
                onClick={onSave}
              >
                {t(session.saving ? "import.edit.saving" : "import.edit.save")}
                <Kbd tone={canSave || session.saving ? "on-solid" : "default"}>⌘↵</Kbd>
              </Button>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}

/** Labels as a list in the interface's language: "Veículo e Página final". */
function listOf(t: Translator, labels: readonly string[]): string {
  try {
    return new Intl.ListFormat(t.locale, { type: "conjunction" }).format(labels);
  } catch {
    return labels.join(t("import.edit.listJoin"));
  }
}

const conflictBody: Record<"form" | "text", MessageKey> = {
  form: "sourcePage.inPlaceEdit.conflictFormBody",
  text: "sourcePage.inPlaceEdit.conflictTextBody"
};

/**
 * What each of the band's acts does, one short line under its button, said before the click (D5,
 * E5): on the text, that a save after "Recarregar" puts the person's text over the newer one, which
 * stays under "Versões anteriores".
 */
const conflictDoes: Record<"reload" | "copy" | "discard", Record<"form" | "text", MessageKey>> = {
  reload: {
    form: "sourcePage.inPlaceEdit.conflictReloadForm",
    text: "sourcePage.inPlaceEdit.conflictReloadText"
  },
  copy: {
    form: "sourcePage.inPlaceEdit.conflictCopy",
    text: "sourcePage.inPlaceEdit.conflictCopy"
  },
  discard: {
    form: "sourcePage.inPlaceEdit.conflictDiscardForm",
    text: "sourcePage.inPlaceEdit.conflictDiscardText"
  }
};

/**
 * The band's content is wider than the form's column (A1): its acts stand in ONE row, the text's
 * three included, so the band stays short and the form's marked fields stay in sight above it.
 */
const conflictWidth = "max-w-[60rem]";

/** One act of the conflict: its button, and under it one short line on what it does. */
function ConflictAct({
  does,
  className,
  children
}: {
  does: string;
  className?: string;
  children: (describedBy: string) => ReactNode;
}) {
  const id = useId();
  return (
    // Each act is as wide as its button or its line, up to 17rem: the button never wraps, its line
    // wraps under it; at a narrow width the acts wrap as wholes.
    <div
      className={cn(
        "grid w-max max-w-[17rem] shrink-0 content-start justify-items-start gap-1",
        className
      )}
    >
      {children(id)}
      <p id={id} className="m-0 text-xs text-secondary-foreground [text-wrap:pretty]">
        {does}
      </p>
    </div>
  );
}

/**
 * The conflict (9d, 9f): the version moved after the edit started. Nothing was saved and nothing
 * typed is lost; the person chooses: reload and keep their changes (the primary: it loses
 * nothing), copy their text (the text only), or discard their changes, which stands apart at the
 * row's end (A1). One headline, then the acts in one row, each with one line on what it does.
 */
function ConflictBand({
  t,
  kind,
  copied,
  onReload,
  onCopy,
  onDiscard
}: {
  t: Translator;
  kind: "form" | "text";
  copied: boolean;
  onReload: () => void;
  onCopy: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={t("sourcePage.inPlaceEdit.conflictTitle")}
      data-edit-conflict={kind}
      className="border-b border-border border-l-2 border-l-warning bg-warning-soft px-(--top-pl) py-2.5"
    >
      <div className={cn("grid min-w-0 gap-2", conflictWidth)}>
        <p className="m-0 flex items-start gap-2 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning">
          <AlertTriangle aria-hidden="true" />
          <span className="[text-wrap:pretty]">
            <strong className="font-semibold">{t("sourcePage.inPlaceEdit.conflictTitle")}</strong>{" "}
            {t(conflictBody[kind])}
          </span>
        </p>
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2 pl-6" data-conflict-line="">
          <ConflictAct does={t(conflictDoes.reload[kind])}>
            {(describedBy) => (
              <Button
                variant="primary"
                size="compact"
                data-conflict-reload=""
                aria-describedby={describedBy}
                onClick={onReload}
              >
                <RefreshCw aria-hidden="true" />
                {t("sourcePage.inPlaceEdit.reload")}
              </Button>
            )}
          </ConflictAct>
          {kind === "text" ? (
            <ConflictAct does={t(conflictDoes.copy[kind])}>
              {(describedBy) => (
                <Button
                  variant="secondary"
                  size="compact"
                  data-conflict-copy=""
                  aria-describedby={describedBy}
                  onClick={onCopy}
                >
                  <Copy aria-hidden="true" />
                  {t(copied ? "sourcePage.inPlaceEdit.copied" : "sourcePage.inPlaceEdit.copy")}
                </Button>
              )}
            </ConflictAct>
          ) : null}
          <ConflictAct does={t(conflictDoes.discard[kind])} className="ml-auto">
            {(describedBy) => (
              <Button
                variant="danger-outline"
                size="compact"
                data-conflict-discard=""
                aria-describedby={describedBy}
                onClick={onDiscard}
              >
                {t("sourcePage.inPlaceEdit.discard")}
              </Button>
            )}
          </ConflictAct>
        </div>
      </div>
    </div>
  );
}
