import { useEffect, useRef, useState } from "react";
import { AlertTriangle, BookOpen, Globe2, Lock, Search } from "lucide-react";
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

/** What applying a record gives the form: the values, where they came from, and a cover if real. */
export interface CatalogueFill {
  values: FormValues;
  provenance: FieldProvenance;
  coverAssetId: string | null;
  /** Only the fields that were empty are filled: these, for "Desfazer". */
  filled: string[];
}

const providerNames: Readonly<Record<string, string>> = {
  "open-library": "Open Library",
  "google-books": "Google Books",
  crossref: "Crossref"
};

/** The record's values over the form's: a typed value is never replaced (D47). */
export function fillFromCandidate(
  candidate: EnrichmentCandidate,
  current: FormValues
): Omit<CatalogueFill, "coverAssetId"> {
  const incoming: FormValues = { ...draftToValues(candidate.values), title: candidate.title };
  const filled = Object.keys(incoming).filter(
    (key) => !(current[key] ?? "").trim() && (incoming[key] ?? "").trim()
  );
  const provenance = expandProvenance(candidate.provenance);
  return {
    values: Object.fromEntries(filled.map((key) => [key, incoming[key]!])),
    provenance: Object.fromEntries(
      filled.map((key) => [
        key,
        provenance[key] ?? { source: "enriched", provider: candidate.provider }
      ])
    ),
    filled
  };
}

/**
 * The catalogue by identifier and title (frames 4a-4e; D47): one entry, "Título, ISBN, DOI ou
 * link". A recognised ISBN or DOI moves the kind chip and is sent at once; a title waits until the
 * typing settles. One record for an identifier fills the empty fields on arrival ("Preenchido pelo
 * catálogo", "Desfazer"); a title search lists the records and the person picks one. With the
 * lookup off nothing leaves the Mac and the entry says where to switch it on.
 */
export function CatalogueBlock({
  t,
  enabled,
  sourceType,
  values,
  onKind,
  onFill,
  onUndo,
  onOpenSettings,
  initialEntry = ""
}: {
  t: Translator;
  enabled: boolean;
  sourceType: SourceItemType;
  values: FormValues;
  onKind: (type: SourceItemType) => void;
  onFill: (fill: CatalogueFill) => void;
  onUndo: (filled: string[]) => void;
  onOpenSettings?: () => void;
  initialEntry?: string;
}) {
  const [text, setText] = useState(initialEntry);
  const entry = recogniseCatalogueEntry(text);
  const [lookup, setLookup] = useState<{
    key: string;
    state: LookupState;
    candidates: EnrichmentCandidate[];
  } | null>(null);
  const [applied, setApplied] = useState<{ filled: string[]; provider: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const valuesRef = useRef(values);
  valuesRef.current = values;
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
            if (results.length === 1 && entry.kind !== "title") await apply(results[0]!);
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

  async function apply(candidate: EnrichmentCandidate) {
    const fill = fillFromCandidate(candidate, valuesRef.current);
    let coverAssetId: string | null = null;
    if (candidate.coverUrl) {
      try {
        coverAssetId = (await window.app.ingestion.applyEnrichmentCover(candidate.coverUrl))
          .assetId;
      } catch {
        coverAssetId = null;
      }
    }
    onFill({ ...fill, coverAssetId });
    setApplied({
      filled: fill.filled,
      provider: providerNames[candidate.provider] ?? candidate.provider
    });
  }

  const sentLabel =
    sent.current.kind === "isbn"
      ? t("import.catalogue.sentIsbn", { values: { value: sent.current.value } })
      : sent.current.kind === "doi"
        ? t("import.catalogue.sentDoi", { values: { value: sent.current.value } })
        : sent.current.kind === "title"
          ? t("import.catalogue.sentTitle", { values: { value: sent.current.value } })
          : "";

  return (
    <section aria-labelledby="catalogue-entry-label" className="grid gap-3">
      <label id="catalogue-entry-label" htmlFor="catalogue-entry" className="sr-only">
        {t("import.catalogue.entryLabel")}
      </label>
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
          onChange={(event) => {
            setText(event.target.value);
            setApplied(null);
          }}
        />
      </div>

      {identifierKind && (entry.kind === "isbn" || entry.kind === "doi") ? (
        <p className="m-0 text-sm text-secondary-foreground">
          {t(
            entry.kind === "isbn"
              ? "import.catalogue.isbnRecognised"
              : "import.catalogue.doiRecognised",
            {
              values: { kind: t(`import.sourceTypes.${identifierKind}` as MessageKey) }
            }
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
        <p role="status" className="m-0 text-sm text-secondary-foreground">
          {t("import.catalogue.looking")}
        </p>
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
        <div role="status" className="grid gap-1 text-sm">
          <p className="m-0 text-secondary-foreground">{sentLabel}</p>
          <p className="m-0 font-semibold text-foreground">{t("import.catalogue.none")}</p>
          <p className="m-0 text-secondary-foreground">{t("import.catalogue.noneHint")}</p>
        </div>
      ) : state === "results" ? (
        <div className="grid gap-2">
          <p className="m-0 text-sm text-secondary-foreground">{sentLabel}</p>
          {applied ? (
            <p
              role="status"
              className="m-0 flex flex-wrap items-center gap-2 text-sm text-foreground [&>svg]:size-4 [&>svg]:text-secondary-foreground"
            >
              <Globe2 aria-hidden="true" />
              <span>
                {t("import.catalogue.filled", { values: { provider: applied.provider } })}
              </span>
              <Button
                variant="link"
                size="sm"
                className="px-0"
                onClick={() => {
                  onUndo(applied.filled);
                  setApplied(null);
                }}
              >
                {t("import.catalogue.undo")}
              </Button>
            </p>
          ) : null}
          {applied ? null : (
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
                    <span className={cn("text-xs text-secondary-foreground")}>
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
                  <Button variant="secondary" onClick={() => void apply(candidate)}>
                    {t("import.catalogue.use")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="m-0 text-sm text-secondary-foreground">{t("import.catalogue.hint")}</p>
      )}
    </section>
  );
}
