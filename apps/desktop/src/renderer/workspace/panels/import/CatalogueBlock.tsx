import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Globe2,
  Link2,
  Loader2,
  Lock,
  Search
} from "lucide-react";
import type { SourceItemType } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { EnrichmentCandidate } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Kbd } from "../../../components/ui/kbd";
import {
  draftToValues,
  expandProvenance,
  supportsEnrichment,
  type FieldProvenance,
  type FormValues
} from "./descriptor-values";
import { identifierDropped, kindNameKeys } from "./identify/container-entry";
import {
  kindOfEntry,
  recogniseCatalogueEntry,
  valuesOfEntry,
  type CatalogueEntry
} from "./import-model";

/**
 * A status line under the entry: a glyph and a sentence that never leaves its last word alone; the
 * sentences that quote a title wrap balanced (S7: no “Brás Cubas” alone on a line).
 */
const statusLine =
  "m-0 flex items-start gap-2 text-sm text-secondary-foreground [text-wrap:pretty] [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0";

/** How long a typed title waits before it is looked up (an identifier goes at once). */
export const titleLookupDelayMs = 900;

export type LookupState = "idle" | "loading" | "results" | "empty" | "error";

/**
 * A record the person (or a lone identifier match) chose: every value it carries, where each came
 * from, its cover if a real one was stored, and the provider. The composer decides, when it
 * applies it, which fields are still empty: a typed value is never replaced (D47), whatever was
 * typed while the cover downloaded.
 */
export interface CatalogueRecord {
  values: FormValues;
  provenance: FieldProvenance;
  coverAssetId: string | null;
  provider: string;
  /** The only record of a typed ISBN or DOI, applied on arrival (no choice was made). */
  alone?: "isbn" | "doi";
  /** The identifier the person typed, as its field ("isbn13", "doi"): theirs, not the record's. */
  typed?: FormValues;
}

/** The provider ids the copy names with their own article ("da Open Library", "do Google Books"). */
export const providerKeys: Readonly<Record<string, string>> = {
  "open-library": "openLibrary",
  "google-books": "googleBooks",
  crossref: "crossref"
};

const providerNames: Readonly<Record<string, string>> = {
  "open-library": "Open Library",
  "google-books": "Google Books",
  crossref: "Crossref"
};

/** The record as form values, with a provenance for each (the catalogue's, or "enriched"). */
export function recordOf(candidate: EnrichmentCandidate): Omit<CatalogueRecord, "coverAssetId"> {
  const values: FormValues = { ...draftToValues(candidate.values), title: candidate.title };
  const provenance = expandProvenance(candidate.provenance);
  const present = Object.keys(values).filter((key) => (values[key] ?? "").trim());
  return {
    values: Object.fromEntries(present.map((key) => [key, values[key]!])),
    provenance: Object.fromEntries(
      present.map((key) => [
        key,
        provenance[key] ?? { source: "enriched", provider: candidate.provider }
      ])
    ),
    provider: candidate.provider
  };
}

/** The fields a record fills in `current`: only the empty ones (D47). */
/** A field nobody set: empty, or the language left at "Não especificado". */
export const isUnset = (key: string, value: string | undefined) =>
  !(value ?? "").trim() || (key === "language" && value === "und");

export function emptyFieldsFilled(record: FormValues, current: FormValues): string[] {
  return Object.keys(record).filter(
    (key) => isUnset(key, current[key]) && !isUnset(key, record[key])
  );
}

/**
 * The catalogue by identifier and title (frames 4a-4e; D47): one entry, "Título, ISBN, DOI ou
 * link". On the catalogue's own page (4a) the entry is the page's title. A recognised ISBN or DOI
 * moves the kind chip and is sent at once; a title waits until the typing settles; the line under
 * the entry says what goes to which service before it goes. One record for an identifier is
 * applied on arrival; a title search lists the records and the person picks one. With the lookup
 * off nothing leaves the Mac and the entry says where to switch it on. Once a record is applied the
 * block steps aside: the composer's status says "Dados aplicados…" with "Desfazer".
 */
export function CatalogueBlock({
  t,
  enabled,
  sourceType,
  onKind,
  onRecord,
  onState,
  onOpenSettings,
  initialEntry = "",
  asPage = false,
  entryRef,
  idScope,
  belowEntry,
  onLink,
  kindHeld = false,
  createKey
}: {
  t: Translator;
  enabled: boolean;
  sourceType: SourceItemType;
  onKind: (type: SourceItemType) => void;
  onRecord: (record: CatalogueRecord) => void;
  /** What the entry holds and how its lookup stands (the page's footer reads it). */
  onState?: (state: LookupState, entry: CatalogueEntry) => void;
  onOpenSettings?: () => void;
  initialEntry?: string;
  /** The catalogue's page (4a): the entry is the title, in the reading face. */
  asPage?: boolean;
  entryRef?: React.Ref<HTMLInputElement>;
  /** The composer's id scope (`composer-ids.ts`): two composers never share an id. */
  idScope?: string;
  /** The container entry (T242, frame 7a): the kind chip and its required field under the entry. */
  belowEntry?: ReactNode;
  /** A link typed in the entry goes to the web article's composer (↵ or the line's button). */
  onLink?: (url: string) => void;
  /** The chip was set by hand: a recognised identifier says the kind stayed (T242). */
  kindHeld?: boolean;
  /** The container entry: what ⌘↵ does beside the records ("cria o livro"), said with ↵ (G6). */
  createKey?: MessageKey;
}) {
  const [text, setText] = useState(initialEntry);
  const entryId = idScope ? `${idScope}-catalogue-entry` : "catalogue-entry";
  const entry = recogniseCatalogueEntry(text);
  const [lookup, setLookup] = useState<{
    key: string;
    state: LookupState;
    candidates: EnrichmentCandidate[];
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const sent = useRef<CatalogueEntry>({ kind: "empty" });
  /** A record being applied (its cover downloading): a second ↵ or click meanwhile does nothing. */
  const applying = useRef(false);
  /** The same, drawn: the entry says the record is being brought in while its cover downloads. */
  const [importing, setImporting] = useState(false);

  /** The query a lookup answers; null when nothing goes to the catalogue. */
  const lookupKey =
    !enabled ||
    entry.kind === "empty" ||
    entry.kind === "url" ||
    (entry.kind === "title" && entry.value.length < 2) ||
    // A magazine's issue has no catalogue by title (T242, frame 7g); an identifier still goes.
    (entry.kind === "title" && !supportsEnrichment(sourceType))
      ? null
      : `${entry.kind}:${entry.value}:${attempt}`;
  // A title on a kind with no catalogue by title (an issue): nothing is asked, and the entry says so.
  const noTitleLookup =
    enabled && entry.kind === "title" && entry.value.length >= 2 && !supportsEnrichment(sourceType);
  const answered = lookupKey !== null && lookup?.key === lookupKey ? lookup : null;
  const state: LookupState = lookupKey === null ? "idle" : (answered?.state ?? "loading");
  const candidates = answered?.candidates ?? [];
  // T243 B5: the one cause the renderer can tell apart on its own: this computer has no network.
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  const identifierKind = kindOfEntry(entry);
  // The kind set by hand keeps no field for the typed identifier: it is said, never dropped silently.
  const dropped = kindHeld && identifierDropped(sourceType, entry);
  const current = useRef(lookupKey);
  // This ISBN's records first, then the same work's other editions (4a); a title lists them all.
  const isbnDigits = entry.kind === "isbn" ? isbnKey(entry.value) : null;
  const sameIsbn = (candidate: EnrichmentCandidate) =>
    [candidate.values.isbn13, candidate.values.isbn10].some(
      (value) => isbnKey(value) === isbnDigits
    );
  const own = isbnDigits ? candidates.filter(sameIsbn) : candidates;
  const others = isbnDigits ? candidates.filter((candidate) => !sameIsbn(candidate)) : [];
  const ordered = [...own, ...others];
  // The chosen row (↑ ↓, a click), for this lookup only: a new one starts on its first record.
  const [choice, setChoice] = useState<{ key: string | null; index: number }>({
    key: null,
    index: 0
  });
  const chosen = choice.key === lookupKey ? Math.min(choice.index, ordered.length - 1) : 0;
  const choose = (index: number) => setChoice({ key: lookupKey, index });
  /** ↑ ↓ choose a record and ↵ uses it, from the entry itself. */
  const onEntryKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (
      entry.kind === "url" &&
      onLink &&
      event.key === "Enter" &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      onLink(entry.value);
      return;
    }
    if (state !== "results" || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      choose(Math.max(0, Math.min(ordered.length - 1, chosen + step)));
    } else if (event.key === "Enter" && ordered[chosen]) {
      event.preventDefault();
      void apply(ordered[chosen], lookupKey);
    }
  };

  useEffect(() => {
    current.current = lookupKey;
  }, [lookupKey]);

  useEffect(() => {
    onState?.(state, entry);
    // The state and the entry's own text are what the footer reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, text]);

  useEffect(() => {
    if (identifierKind && identifierKind !== sourceType) onKind(identifierKind);
    // Only a new identifier moves the chip; the chip's own changes never do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.kind, entry.kind === "empty" ? "" : entry.value]);

  useEffect(() => {
    if (lookupKey === null || entry.kind === "empty" || entry.kind === "url") return undefined;
    const key = lookupKey;
    let live = true;
    const lookupType = kindOfEntry(entry) ?? sourceType;
    const timer = window.setTimeout(
      () => {
        sent.current = entry;
        void window.app.ingestion
          .enrichMetadata({
            sourceType: lookupType,
            ...(entry.kind === "isbn" ? { isbn: entry.value } : {}),
            ...(entry.kind === "doi" ? { doi: entry.value } : {}),
            ...(entry.kind === "title" ? { title: entry.value } : {})
          })
          .then(async (results) => {
            if (!live) return;
            setLookup({ key, state: results.length ? "results" : "empty", candidates: results });
            if (results.length === 1 && (entry.kind === "isbn" || entry.kind === "doi"))
              await apply(results[0]!, key, entry.kind);
          })
          .catch(() => live && setLookup({ key, state: "error", candidates: [] }));
      },
      // An identifier goes at once only when it is complete (an ISBN-13); an ISBN-10, a DOI or a title
      // waits for the entry to rest: an ISBN-10 may be the start of an ISBN-13 being typed (T242).
      entry.kind === "isbn" && isbnKey(entry.value).length === 13 ? 0 : titleLookupDelayMs
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupKey]);

  /** Applies a record; a record whose entry changed while its cover downloaded is dropped. */
  async function apply(
    candidate: EnrichmentCandidate,
    key: string | null,
    /** The identifier whose only record this is, applied on arrival (D47, frames 7d, 7f). */
    alone?: "isbn" | "doi"
  ) {
    if (applying.current) return;
    applying.current = true;
    setImporting(true);
    // The entry these records answer: a typed ISBN or DOI stays the person's own value.
    const identifier =
      sent.current.kind === "isbn" || sent.current.kind === "doi" ? sent.current : null;
    try {
      let coverAssetId: string | null = null;
      if (candidate.coverUrl) {
        try {
          coverAssetId = (await window.app.ingestion.applyEnrichmentCover(candidate.coverUrl))
            .assetId;
        } catch {
          coverAssetId = null;
        }
      }
      if (key !== null && current.current !== key) return;
      onRecord({
        ...recordOf(candidate),
        coverAssetId,
        ...(alone ? { alone } : {}),
        ...(identifier ? { typed: valuesOfEntry(identifier) } : {})
      });
    } finally {
      applying.current = false;
      setImporting(false);
    }
  }

  const sentLabel = (which: CatalogueEntry, tense: "sent" | "sending") =>
    which.kind === "isbn"
      ? t(`import.catalogue.${tense}Isbn` as MessageKey, { values: { value: which.value } })
      : which.kind === "doi"
        ? t(`import.catalogue.${tense}Doi` as MessageKey, { values: { value: which.value } })
        : which.kind === "title"
          ? t(`import.catalogue.${tense}Title` as MessageKey, { values: { value: which.value } })
          : "";

  return (
    <section aria-labelledby={`${entryId}-label`} className="grid gap-2">
      <label
        id={`${entryId}-label`}
        htmlFor={entryId}
        className={
          asPage
            ? "text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground"
            : "sr-only"
        }
      >
        {t("import.catalogue.entryLabel")}
      </label>
      {asPage ? (
        // The ring sits on a rounded box around the underline field, as the kit's fields draw it, with 4 px of
        // inline room so the text never touches it; the underline itself stays straight.
        <div className="-mx-1 rounded-md px-1 focus-ring-within">
          <input
            ref={entryRef}
            id={entryId}
            data-field="catalogue-entry"
            value={text}
            autoComplete="off"
            placeholder={t("import.catalogue.entryPlaceholder")}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onEntryKey}
            className={cn(
              "w-full min-w-0 border-0 border-b border-border-strong bg-transparent pb-1.5 font-reading text-2xl font-semibold leading-snug",
              "text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground focus-visible:border-accent"
            )}
          />
        </div>
      ) : !enabled ? null : (
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground"
          />
          <Input
            id={entryId}
            data-field="catalogue-entry"
            value={text}
            placeholder={t("import.catalogue.entryLabel")}
            className="h-10 pl-9 text-sm"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onEntryKey}
          />
        </div>
      )}
      {asPage ? belowEntry : null}

      {identifierKind && (entry.kind === "isbn" || entry.kind === "doi") ? (
        <p
          className={cn(statusLine, dropped ? "[&>svg]:text-warning" : "[&>svg]:text-success")}
          data-identifier={dropped ? "dropped" : kindHeld ? "held" : "recognised"}
        >
          {dropped ? <AlertTriangle aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
          <span>
            {dropped
              ? t(
                  entry.kind === "isbn"
                    ? "import.container.isbnDropped"
                    : "import.container.doiDropped",
                  { values: { kind: t(kindNameKeys[sourceType]) } }
                )
              : kindHeld
                ? t(
                    entry.kind === "isbn"
                      ? "import.container.isbnHeld"
                      : "import.container.doiHeld",
                    {
                      values: { kind: t(kindNameKeys[sourceType]) }
                    }
                  )
                : t(
                    entry.kind === "isbn"
                      ? "import.catalogue.isbnRecognised"
                      : "import.catalogue.doiRecognised",
                    { values: { kind: t(`import.sourceTypes.${identifierKind}` as MessageKey) } }
                  )}
          </span>
        </p>
      ) : null}
      {entry.kind === "url" && onLink ? (
        <p className={cn(statusLine, "flex-wrap items-center [&>svg]:mt-0")}>
          <Link2 aria-hidden="true" />
          <span>{t("import.container.link")}</span>
          <Button variant="link" size="sm" onClick={() => onLink(entry.value)}>
            {t("import.container.openLink")}
          </Button>
        </p>
      ) : null}

      {!enabled ? (
        <p className="m-0 flex flex-wrap items-center gap-2 rounded-lg bg-soft px-3 py-2.5 text-sm text-secondary-foreground [&>svg]:size-4 [&>svg]:shrink-0">
          <Lock aria-hidden="true" />
          <span>{t("import.catalogue.off")}</span>
          {onOpenSettings ? (
            <Button variant="link" size="sm" onClick={onOpenSettings}>
              {t("import.catalogue.offLink")}
            </Button>
          ) : null}
        </p>
      ) : state === "loading" ? (
        <div role="status" className="grid gap-1.5" data-lookup="loading">
          <p className={statusLine}>
            <Spinner />
            <span className="[text-wrap:balance]">{sentLabel(entry, "sending")}</span>
          </p>
          <p className="m-0 text-sm text-secondary-foreground">{t("import.catalogue.looking")}</p>
        </div>
      ) : state === "error" ? (
        <p
          role="alert"
          className={cn(
            "m-0 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2.5 text-sm text-foreground",
            "border border-border border-l-2 border-l-warning bg-warning-soft",
            "[&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning"
          )}
        >
          <AlertTriangle aria-hidden="true" />
          {/* T243 B5: the cause, then the next step, one sentence each. A rejected call is the app's
              own failure (main answers a catalogue that did not reply with no records), so the
              line never blames the catalogue; without a network it says so. */}
          <span className="grid min-w-0 flex-1 gap-0.5 [text-wrap:pretty]" data-lookup-failure="">
            <span>{t(offline ? "import.catalogue.offline" : "import.catalogue.error")}</span>
            <span className="text-secondary-foreground">
              {t(offline ? "import.catalogue.offlineNext" : "import.catalogue.errorNext")}
            </span>
          </span>
          <Button variant="secondary" size="sm" onClick={() => setAttempt(attempt + 1)}>
            {t("shell.actions.retry")}
          </Button>
        </p>
      ) : state === "empty" ? (
        <div role="status" className="grid gap-3">
          <p className={statusLine}>
            <Globe2 aria-hidden="true" />
            <span className="[text-wrap:balance]">{sentLabel(sent.current, "sent")}</span>
          </p>
          {/* T243 B5: main gives no records both when the catalogue has none and when it did not
              answer in time (metadata-enrichment-service.ts `search`), so the cause names both.
              Main keeps an answer with no records for a day (`putCached`, `cacheTtlMs` 24 h) and a
              failure for none: the next step says asking again helps only in the second case. */}
          <div
            className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 rounded-lg border border-border px-4 py-3 text-sm"
            data-lookup-none=""
          >
            <div className="grid min-w-0 flex-1 basis-64 gap-1.5">
              <p className="m-0 font-semibold text-foreground">{t("import.catalogue.none")}</p>
              <p className="m-0 text-foreground [text-wrap:pretty]">
                {t(offline ? "import.catalogue.offline" : "import.catalogue.noneCause")}
              </p>
              <p className="m-0 text-secondary-foreground [text-wrap:pretty]">
                {t(offline ? "import.catalogue.offlineNext" : "import.catalogue.noneNext")}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setAttempt(attempt + 1)}>
              {t("shell.actions.retry")}
            </Button>
          </div>
        </div>
      ) : state === "results" ? (
        <div className="grid gap-3">
          <p className={statusLine}>
            <Globe2 aria-hidden="true" />
            <span className="[text-wrap:balance]">{sentLabel(sent.current, "sent")}</span>
          </p>
          {importing ? (
            <p role="status" className={statusLine} data-lookup="importing">
              <Spinner />
              <span>{t("import.catalogue.importing")}</span>
            </p>
          ) : null}
          <RecordGroup
            t={t}
            heading={
              isbnDigits
                ? t(
                    own.length === 1
                      ? "import.catalogue.inCatalogueIsbnOne"
                      : "import.catalogue.inCatalogueIsbn",
                    { values: { count: own.length } }
                  )
                : t(
                    own.length === 1
                      ? "import.catalogue.inCatalogueOne"
                      : "import.catalogue.inCatalogue",
                    { values: { count: own.length } }
                  )
            }
            keys
            records={own}
            offset={0}
            chosen={chosen}
            onChoose={choose}
            onUse={(candidate) => void apply(candidate, lookupKey)}
          />
          {others.length > 0 ? (
            <RecordGroup
              t={t}
              heading={t("import.catalogue.otherEditions")}
              records={others}
              offset={own.length}
              chosen={chosen}
              onChoose={choose}
              onUse={(candidate) => void apply(candidate, lookupKey)}
            />
          ) : null}
          {createKey ? (
            <p
              data-record-keys=""
              className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-secondary-foreground"
            >
              <Kbd>↵</Kbd>
              <span>{t("import.container.keys.fill")}</span>
              <span aria-hidden="true">·</span>
              <Kbd>⌘↵</Kbd>
              <span>{t(createKey)}</span>
            </p>
          ) : null}
        </div>
      ) : entry.kind === "url" && onLink ? null : noTitleLookup ? (
        // G6: the issue says that no lookup ran, and why, rather than a hint about looking up.
        <p role="status" className={statusLine} data-lookup="none">
          <Globe2 aria-hidden="true" />
          <span>
            {t("import.container.noLookupSentence", {
              values: { kind: t(kindNameKeys[sourceType]).toLocaleLowerCase(t.locale) }
            })}
          </span>
        </p>
      ) : (
        <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
          {t("import.catalogue.hint")}
        </p>
      )}
    </section>
  );
}

/** The catalogue at work (a lookup, a record being brought in): turns only where motion is welcome. */
function Spinner() {
  return (
    <Loader2 aria-hidden="true" data-spinner="" className="text-accent motion-safe:animate-spin" />
  );
}

/** The digits of an ISBN, to tell this ISBN's records from other editions'. */
const isbnKey = (value: unknown) =>
  typeof value === "string" ? value.replace(/[^0-9X]/gi, "").toUpperCase() : "";

/** One group of records (4a): its label, then a row per record; the chosen one carries "Usar". */
/**
 * A record's facts joined by " · ": each short fact keeps to one line, so a narrow row (the
 * selected one, beside its button) breaks at a separator, never inside "2014" or "288 páginas".
 */
function MetaSegments({
  parts,
  className
}: {
  parts: ReadonlyArray<string | number | null | undefined>;
  className?: string;
}) {
  const shown = parts.filter((part) => part !== null && part !== undefined && part !== "");
  return (
    <span className={cn("text-secondary-foreground", className)}>
      {shown.map((part, at) => (
        <span key={at}>
          {at > 0 ? " " : null}
          {/* The separator ends its fact's line; a long fact (many authors) may still wrap inside
              itself rather than overflow. */}
          <span className={String(part).length <= 32 ? "whitespace-nowrap" : undefined}>
            {part}
            {at < shown.length - 1 ? " ·" : null}
          </span>
        </span>
      ))}
    </span>
  );
}

function RecordGroup({
  t,
  heading,
  keys = false,
  records,
  offset,
  chosen,
  onChoose,
  onUse
}: {
  t: Translator;
  heading: string;
  /** The first group says which keys choose (↑ ↓). */
  keys?: boolean;
  records: readonly EnrichmentCandidate[];
  offset: number;
  chosen: number;
  onChoose: (index: number) => void;
  onUse: (candidate: EnrichmentCandidate) => void;
}) {
  return (
    <section className="grid gap-1.5">
      <h3 className="m-0 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground">
        <span className="min-w-0 flex-1">{heading}</span>
        {keys ? (
          <span className="inline-flex items-center gap-1 font-normal normal-case tracking-normal">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
            {t("import.catalogue.choose")}
          </span>
        ) : null}
      </h3>
      <ul role="listbox" aria-label={heading} className="m-0 grid list-none gap-1 p-0">
        {records.map((candidate, at) => {
          const index = offset + at;
          const selected = index === chosen;
          const values = candidate.values;
          const pages = Number(values.pageCount ?? 0);
          const publisher = typeof values.publisher === "string" ? values.publisher : "";
          const isbn = isbnKey(values.isbn13) || isbnKey(values.isbn10);
          return (
            <li
              key={`${candidate.provider}-${candidate.id}`}
              role="option"
              aria-selected={selected}
              onClick={() => onChoose(index)}
              onDoubleClick={() => onUse(candidate)}
              className={cn(
                // One height for every record (G6): a long title or many authors end in an ellipsis, whole on
                // hover. The chosen one grows instead: its data whole, "Usar" under it (H4).
                "flex cursor-default gap-3 rounded-lg border px-3",
                selected
                  ? "min-h-[4.75rem] items-start border-accent bg-accent-soft py-2.5"
                  : "h-[4.75rem] items-center border-transparent hover:bg-soft"
              )}
            >
              {candidate.coverPreviewDataUrl ? (
                <img
                  src={candidate.coverPreviewDataUrl}
                  alt=""
                  className="h-14 w-10 shrink-0 rounded-sm object-cover"
                />
              ) : (
                <span className="grid h-14 w-10 shrink-0 place-items-center rounded-sm border border-border text-secondary-foreground [&>svg]:size-4">
                  <BookOpen aria-hidden="true" />
                </span>
              )}
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span
                  title={candidate.title}
                  className={cn(
                    "font-reading text-base font-semibold text-foreground",
                    selected ? "[overflow-wrap:anywhere]" : "truncate"
                  )}
                >
                  {candidate.title}
                </span>
                <MetaSegments
                  className={cn("text-sm", selected ? "[overflow-wrap:anywhere]" : "truncate")}
                  parts={[
                    candidate.creators.map((creator) => creator.name).join(", "),
                    // This edition's year (its publication date), not the work's first year.
                    [
                      publisher || candidate.edition,
                      typeof values.publicationDate === "string"
                        ? values.publicationDate.slice(0, 4)
                        : candidate.year
                    ]
                      .filter(Boolean)
                      .join(", "),
                    pages > 0 ? t("import.flow.pagesCount", { values: { count: pages } }) : ""
                  ]}
                />
                <span
                  className={cn(
                    "text-xs text-secondary-foreground",
                    selected ? "[overflow-wrap:anywhere]" : "truncate"
                  )}
                >
                  {[
                    isbn ? `ISBN ${isbn}` : t("import.catalogue.noIsbn"),
                    providerNames[candidate.provider] ?? candidate.provider
                  ].join(" · ")}
                </span>
                {selected ? (
                  <Button
                    variant="primary"
                    size="sm"
                    className="mt-1.5 justify-self-start"
                    onClick={(event) => {
                      event.stopPropagation();
                      onUse(candidate);
                    }}
                  >
                    {t("import.catalogue.use")}
                    <Kbd>↵</Kbd>
                  </Button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
