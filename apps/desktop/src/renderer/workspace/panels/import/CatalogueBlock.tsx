import { useEffect, useRef, useState } from "react";
import { AlertTriangle, BookOpen, Lock, Search } from "lucide-react";
import type { SourceItemType } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { EnrichmentCandidate } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import {
  draftToValues,
  expandProvenance,
  type FieldProvenance,
  type FormValues
} from "./descriptor-values";
import { kindOfEntry, recogniseCatalogueEntry, type CatalogueEntry } from "./import-model";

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
  entryRef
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
}) {
  const [text, setText] = useState(initialEntry);
  const entry = recogniseCatalogueEntry(text);
  const [lookup, setLookup] = useState<{
    key: string;
    state: LookupState;
    candidates: EnrichmentCandidate[];
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const sent = useRef<CatalogueEntry>({ kind: "empty" });

  /** The query a lookup answers; null when nothing goes to the catalogue. */
  const lookupKey =
    !enabled ||
    entry.kind === "empty" ||
    entry.kind === "url" ||
    (entry.kind === "title" && entry.value.length < 2)
      ? null
      : `${entry.kind}:${entry.value}:${attempt}`;
  const answered = lookupKey !== null && lookup?.key === lookupKey ? lookup : null;
  const state: LookupState = lookupKey === null ? "idle" : (answered?.state ?? "loading");
  const candidates = answered?.candidates ?? [];
  const identifierKind = kindOfEntry(entry);
  const current = useRef(lookupKey);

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
            if (results.length === 1 && entry.kind !== "title") await apply(results[0]!, key);
          })
          .catch(() => live && setLookup({ key, state: "error", candidates: [] }));
      },
      entry.kind === "title" ? titleLookupDelayMs : 0
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupKey]);

  /** Applies a record; a record whose entry changed while its cover downloaded is dropped. */
  async function apply(candidate: EnrichmentCandidate, key: string | null) {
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
    onRecord({ ...recordOf(candidate), coverAssetId });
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
    <section aria-labelledby="catalogue-entry-label" className="grid gap-2">
      <label
        id="catalogue-entry-label"
        htmlFor="catalogue-entry"
        className={
          asPage
            ? "text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground"
            : "sr-only"
        }
      >
        {t("import.catalogue.entryLabel")}
      </label>
      {asPage ? (
        <input
          ref={entryRef}
          id="catalogue-entry"
          value={text}
          autoComplete="off"
          placeholder={t("import.catalogue.entryPlaceholder")}
          onChange={(event) => setText(event.target.value)}
          className={cn(
            "w-full min-w-0 border-0 border-b border-border-strong bg-transparent pb-1.5 font-reading text-2xl font-semibold leading-snug",
            "text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground focus-visible:border-accent"
          )}
        />
      ) : (
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground"
          />
          <Input
            id="catalogue-entry"
            value={text}
            placeholder={t("import.catalogue.entryLabel")}
            className="h-10 pl-9 text-sm"
            onChange={(event) => setText(event.target.value)}
          />
        </div>
      )}

      {identifierKind && (entry.kind === "isbn" || entry.kind === "doi") ? (
        <p className="m-0 text-sm text-secondary-foreground">
          {t(
            entry.kind === "isbn"
              ? "import.catalogue.isbnRecognised"
              : "import.catalogue.doiRecognised",
            { values: { kind: t(`import.sourceTypes.${identifierKind}` as MessageKey) } }
          )}
        </p>
      ) : null}

      {!enabled ? (
        <p className="m-0 flex flex-wrap items-center gap-2 rounded-lg bg-soft px-3 py-2.5 text-sm text-secondary-foreground [&>svg]:size-4 [&>svg]:shrink-0">
          <Lock aria-hidden="true" />
          <span>{t("import.catalogue.off")}</span>
          {onOpenSettings ? (
            <Button variant="link" size="sm" className="px-0" onClick={onOpenSettings}>
              {t("import.catalogue.offLink")}
            </Button>
          ) : null}
        </p>
      ) : state === "loading" ? (
        <div role="status" className="grid gap-2 text-sm text-secondary-foreground">
          <p className="m-0">{sentLabel(entry, "sending")}</p>
          <p className="m-0">{t("import.catalogue.looking")}</p>
        </div>
      ) : state === "error" ? (
        <p
          role="alert"
          className="m-0 flex flex-wrap items-center gap-2 border-l-2 border-warning bg-warning-soft px-3 py-2.5 text-sm text-foreground [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning"
        >
          <AlertTriangle aria-hidden="true" />
          <span>{t("import.catalogue.error")}</span>
          <Button variant="link" size="sm" className="px-0" onClick={() => setAttempt(attempt + 1)}>
            {t("shell.actions.retry")}
          </Button>
        </p>
      ) : state === "empty" ? (
        <div role="status" className="grid gap-2 text-sm">
          <p className="m-0 text-secondary-foreground">{sentLabel(sent.current, "sent")}</p>
          <p className="m-0 font-semibold text-foreground">{t("import.catalogue.none")}</p>
          <p className="m-0 text-secondary-foreground">{t("import.catalogue.noneHint")}</p>
        </div>
      ) : state === "results" ? (
        <div className="grid gap-2">
          <p className="m-0 text-sm text-secondary-foreground">{sentLabel(sent.current, "sent")}</p>
          <ul className="m-0 grid list-none gap-0 border-t border-border p-0">
            {candidates.map((candidate) => (
              <li
                key={`${candidate.provider}-${candidate.id}`}
                className="flex items-center gap-3 border-b border-border py-2.5"
              >
                {candidate.coverPreviewDataUrl ? (
                  <img
                    src={candidate.coverPreviewDataUrl}
                    alt=""
                    className="h-14 w-10 shrink-0 rounded-sm object-cover"
                  />
                ) : (
                  <span className="grid h-14 w-10 shrink-0 place-items-center rounded-sm bg-soft text-secondary-foreground [&>svg]:size-4">
                    <BookOpen aria-hidden="true" />
                  </span>
                )}
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="font-reading text-base text-foreground [overflow-wrap:anywhere]">
                    {candidate.title}
                  </span>
                  <span className="text-xs text-secondary-foreground">
                    {[
                      candidate.creators.map((creator) => creator.name).join(", "),
                      candidate.year,
                      candidate.edition,
                      providerNames[candidate.provider] ?? candidate.provider
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Button variant="secondary" onClick={() => void apply(candidate, null)}>
                  {t("import.catalogue.use")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="m-0 text-sm text-secondary-foreground">{t("import.catalogue.hint")}</p>
      )}
    </section>
  );
}
