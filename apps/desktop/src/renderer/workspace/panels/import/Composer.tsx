import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, FileText, Globe2, Info, Link2, Network } from "lucide-react";
import type { SourceItemType } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { FileMetadataExtractionResult } from "../../../../shared/ipc";
import { loadCoverDataUrl } from "../../../lib/cover-cache";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Kbd } from "../../../components/ui/kbd";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import {
  CatalogueBlock,
  emptyFieldsFilled,
  isUnset,
  providerKeys,
  type CatalogueRecord,
  type LookupState
} from "./CatalogueBlock";
import {
  compileParts,
  newPart,
  PartsEditor,
  partsReady,
  type ManualPart,
  type PartUnit
} from "./ComposerParts";
import {
  buildDescriptor,
  creatorsToField,
  draftToValues,
  errorMessageKey,
  expandProvenance,
  initialValues,
  isContainerType,
  suggestSourceTitle,
  supportsEnrichment,
  type FieldProvenance,
  type FormValues
} from "./descriptor-values";
import { FieldControl, FieldGrid } from "./FieldGrid";
import {
  detailFields,
  fieldLabelKey,
  missingRequired,
  requiredDetailFields
} from "./field-registry";
import type { CatalogueEntry } from "./import-model";
import { ImportTextEditor } from "./ImportTextEditor";
import { fileKinds, KindChip } from "./KindChip";
import {
  FooterPrimary,
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageGrid,
  PlaceLine,
  SideSheet
} from "./page-parts";

export { compileParts, newPart, partsReady, type ManualPart } from "./ComposerParts";

const partFilled = (part: ManualPart) => Boolean(part.title.trim() || part.content.trim());
export { fileKinds, kindIcon, KindChip } from "./KindChip";

/** What the composer hands on when the person continues: the descriptor's inputs and the text. */
export interface ComposerDraft {
  kind: SourceItemType;
  values: FormValues;
  provenance: FieldProvenance;
  coverAssetId: string | null;
  /** The text (or the parts as one text); empty for a container saved without text. */
  content: string;
  /** The fields the catalogue filled (their globe marks), kept when the person comes back. */
  fromCatalogue?: readonly string[];
}

/** A record applied: which fields it wrote and with what, so "Desfazer" clears only those. */
interface Applied {
  provider: string;
  written: Readonly<Record<string, string>>;
  coverBefore: string | null;
  provenanceBefore: FieldProvenance;
}

const fileCover = (file: FileMetadataExtractionResult | null): string | null => {
  const cover = file?.draft.values.cover;
  return cover &&
    typeof cover === "object" &&
    "assetId" in cover &&
    typeof cover.assetId === "string"
    ? cover.assetId
    : null;
};

/** The meta line's catalogue facts (4b): the authors, then the publisher with the year. */
function catalogueFacts(values: FormValues): string[] {
  const authors = creatorsToField(values.creators ?? "")
    .split("; ")
    .filter(Boolean)
    .join(", ");
  const year = (values.publicationDate ?? values.year ?? "").slice(0, 4);
  const imprint = [values.publisher?.trim(), year].filter(Boolean).join(", ");
  return [authors, imprint].filter(Boolean);
}

/**
 * The composer (T202's manual-entry list, D20; frames 4a-4b, 5a-5d, 7a, 8a-8b): the Source page's
 * anatomy with the text first. The title is the page's `h1` field, suggested from the first line
 * when the focus leaves the editor; the kind is a chip (the kinds that need a parent are absent),
 * the kind's required fields sit beside it, the rest is in a collapsed "Detalhes" that opens as a
 * sheet over the gutter. A container writes one text or its parts one by one; a link is fetched
 * when the lookup is on. Opened on the catalogue ("Livro, revista ou artigo"), the page starts as
 * the catalogue's entry (4a); a record, or "Seguir sem catálogo", turns it into the composer (4b),
 * with the filled fields marked in the open "Detalhes". A chosen file shows its first text in
 * place of the editor. "Continuar ⌘↵" goes to the confirmation step, which T236 replaces with
 * D46's direct save.
 */
export function Composer({
  t,
  initialKind = "PersonalNote",
  file = null,
  enrichmentEnabled,
  modeName,
  continueLabel,
  busy = false,
  failure = null,
  onContinue,
  onCancel,
  onDirtyChange,
  onOpenSettings,
  initialFocus,
  initialContent = "",
  initialValues: startValues,
  initialDetailsOpen = false,
  initialCatalogueEntry,
  draft
}: {
  t: Translator;
  initialKind?: SourceItemType;
  file?: FileMetadataExtractionResult | null;
  enrichmentEnabled: boolean;
  /** The import mode's name, for the footer's sentence ("Ao salvar: Segundo cérebro"). */
  modeName: string;
  /** The primary's words: "Continuar" by default ("Revisar estrutura" for a container file). */
  continueLabel?: string;
  busy?: boolean;
  failure?: MessageKey | null;
  onContinue: (draft: ComposerDraft) => void;
  onCancel?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onOpenSettings?: () => void;
  initialFocus?: "text" | "link" | "catalogue";
  initialContent?: string;
  initialValues?: FormValues;
  initialDetailsOpen?: boolean;
  /** What the catalogue entry starts with (a screen's ISBN). */
  initialCatalogueEntry?: string;
  /** What the person had entered before going on (Voltar from the structure or the confirmation). */
  draft?: ComposerDraft | null;
}) {
  const fileValues = useMemo(() => (file ? draftToValues(file.draft.values) : {}), [file]);
  const firstKind = draft?.kind ?? initialKind;
  const [kind, setKind] = useState<SourceItemType>(firstKind);
  const [values, setValues] = useState<FormValues>(
    () =>
      draft?.values ?? {
        ...initialValues(firstKind),
        ...fileValues,
        ...startValues
      }
  );
  const valuesRef = useRef(values);
  const [provenance, setProvenance] = useState<FieldProvenance>(
    () => draft?.provenance ?? (file ? expandProvenance(file.draft.provenance) : {})
  );
  const [fromCatalogue, setFromCatalogue] = useState<Set<string>>(
    () => new Set(draft?.fromCatalogue ?? [])
  );
  const [coverAssetId, setCoverAssetId] = useState<string | null>(
    () => draft?.coverAssetId ?? fileCover(file)
  );
  const [cover, setCover] = useState<string | null>(null);
  const [content, setContent] = useState(draft?.content ?? initialContent);
  const [mode, setMode] = useState<"document" | "parts">("document");
  const [parts, setParts] = useState<ManualPart[]>(() => [newPart()]);
  const [detailsOpen, setDetailsOpen] = useState(
    initialDetailsOpen || Boolean(draft?.fromCatalogue?.length)
  );
  const [linkState, setLinkState] = useState<"idle" | "loading" | "fetched" | "error">("idle");
  const [linkError, setLinkError] = useState<MessageKey | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [applied, setApplied] = useState<Applied | null>(null);
  // Opened on the catalogue, the page is the catalogue's entry until a record or "Seguir sem catálogo".
  const [onCatalogue, setOnCatalogue] = useState(
    initialFocus === "catalogue" &&
      !file &&
      !draft &&
      supportsEnrichment(firstKind) &&
      enrichmentEnabled
  );
  const [lookup, setLookup] = useState<{ state: LookupState; entry: CatalogueEntry }>({
    state: "idle",
    entry: { kind: "empty" }
  });
  const root = useRef<HTMLDivElement>(null);
  /** The newest link preview asked for; an older answer is dropped. */
  const linkToken = useRef(0);

  useEffect(() => {
    valuesRef.current = values;
  }, [values]);

  useEffect(() => {
    let live = true;
    if (coverAssetId)
      void loadCoverDataUrl(coverAssetId).then((url) => {
        if (live) setCover(url);
      });
    return () => {
      live = false;
    };
  }, [coverAssetId]);

  const isFile = file !== null;
  const container = isContainerType(kind);
  const partsMode = container && mode === "parts" && !isFile;
  const text = partsMode ? compileParts(parts) : content;
  const link = kind === "WebArticle" || kind === "Video";
  const required = requiredDetailFields(kind);
  const details = detailFields(kind).filter((field) => !required.includes(field.name));
  const missing = missingRequired(kind, values);
  const textReady =
    isFile || container ? (partsMode ? partsReady(parts) : true) : Boolean(content.trim());
  const descriptor = useMemo(
    () => buildDescriptor(kind, values, coverAssetId, provenance),
    [kind, values, coverAssetId, provenance]
  );
  const ready = !busy && missing.length === 0 && textReady && descriptor.success;
  const baseline = useMemo(
    () => ({ ...initialValues(firstKind), ...fileValues, ...startValues }),
    [firstKind, fileValues, startValues]
  );
  const dirty =
    Boolean(draft) ||
    kind !== firstKind ||
    content !== initialContent ||
    parts.some(partFilled) ||
    Object.entries(values).some(
      ([key, value]) => (value ?? "").trim() !== (baseline[key] ?? "").trim()
    );
  // A default nobody chose (the language) is not "filled" (D46's summary).
  const filledCount = details.filter(
    (field) =>
      values[field.name]?.trim() &&
      !(field.name === "language" && values.language === baseline.language)
  ).length;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    const target =
      initialFocus === "link"
        ? document.getElementById("compose-url")
        : initialFocus === "catalogue"
          ? document.getElementById("catalogue-entry")
          : initialFocus === "text"
            ? document.getElementById("compose-text")
            : null;
    target?.focus();
    // Only where the composer opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (name: string, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    setProvenance((current) => ({ ...current, [name]: { source: "manual" } }));
    setFromCatalogue((current) => {
      if (!current.has(name)) return current;
      const next = new Set(current);
      next.delete(name);
      return next;
    });
  };

  function chooseKind(next: SourceItemType) {
    setKind(next);
    setValues((current) => ({ ...initialValues(next), ...current }));
    if (!isContainerType(next)) setMode("document");
  }

  /** The sheet opens on a fill only where it sits beside the text (it would cover it as a drawer). */
  const sheetBesideText = () => {
    const page = root.current?.closest<HTMLElement>("[data-import-page]");
    return Boolean(page && page.clientWidth >= 57 * 16);
  };

  /** Applies a record against what the form holds now: only the fields still empty (D47). */
  function applyRecord(record: CatalogueRecord) {
    const names = emptyFieldsFilled(record.values, valuesRef.current);
    const written = Object.fromEntries(names.map((name) => [name, record.values[name]!]));
    setValues((current) => ({
      ...current,
      ...Object.fromEntries(
        Object.entries(written).filter(([name]) => isUnset(name, current[name]))
      )
    }));
    setProvenance((current) => ({
      ...current,
      ...Object.fromEntries(names.map((name) => [name, record.provenance[name]!]))
    }));
    setFromCatalogue((current) => new Set([...current, ...names]));
    // A record that writes nothing new (the same one again) keeps the undo of the one that did.
    setApplied((current) =>
      names.length === 0 && current
        ? current
        : {
            provider: record.provider,
            written,
            coverBefore: coverAssetId,
            provenanceBefore: provenance
          }
    );
    if (record.coverAssetId) {
      setCoverAssetId(record.coverAssetId);
      setProvenance((current) => ({
        ...current,
        cover: { source: "enriched", provider: record.provider }
      }));
    }
    setOnCatalogue(false);
    if (names.length > 0 && sheetBesideText()) setDetailsOpen(true);
  }

  /** "Desfazer": clears what the record wrote and the person has not changed since; the cover too. */
  function undoRecord() {
    if (!applied) return;
    const untouched = Object.entries(applied.written)
      .filter(([name, value]) => valuesRef.current[name] === value)
      .map(([name]) => name);
    setValues((current) => ({
      ...current,
      // A field goes back to unset: the language to "und" (its select has no empty choice).
      ...Object.fromEntries(untouched.map((name) => [name, name === "language" ? "und" : ""]))
    }));
    setProvenance(applied.provenanceBefore);
    setFromCatalogue(new Set());
    setCoverAssetId(applied.coverBefore);
    if (!applied.coverBefore) setCover(null);
    setApplied(null);
    if (!valuesRef.current.title?.trim() || untouched.includes("title")) setOnCatalogue(true);
  }

  function skipCatalogue() {
    const entry = lookup.entry;
    if (entry.kind === "title" && !values.title?.trim()) set("title", entry.value);
    setOnCatalogue(false);
    window.requestAnimationFrame(() => document.getElementById("compose-text")?.focus());
  }

  async function fetchLink() {
    if (!enrichmentEnabled || !values.url?.trim() || !link) return;
    const token = ++linkToken.current;
    setLinkState("loading");
    setLinkError(null);
    try {
      const preview = await window.app.ingestion.previewUrl({ type: kind, url: values.url.trim() });
      if (token !== linkToken.current) return;
      // Applied against what the form holds when the answer lands, like a catalogue record: only
      // the fields (and the text) still empty then, so what was typed meanwhile stays.
      const incoming = draftToValues(preview.draft.values);
      const filled = Object.keys(incoming).filter((name) => isUnset(name, valuesRef.current[name]));
      setValues((current) => ({
        ...current,
        ...Object.fromEntries(
          filled
            .filter((name) => isUnset(name, current[name]))
            .map((name) => [name, incoming[name]!])
        )
      }));
      const incomingProvenance = expandProvenance(preview.draft.provenance);
      setProvenance((current) => ({
        ...current,
        ...Object.fromEntries(
          filled
            .filter((name) => incomingProvenance[name])
            .map((name) => [name, incomingProvenance[name]!])
        )
      }));
      setContent((current) => (current.trim() ? current : preview.markdown));
      setLinkState("fetched");
    } catch (error) {
      if (token !== linkToken.current) return;
      setLinkError(errorMessageKey(error));
      setLinkState("error");
    }
  }

  function proceed() {
    if (onCatalogue) {
      skipCatalogue();
      return;
    }
    setAttempted(true);
    if (!ready) return;
    onContinue({
      kind,
      values,
      provenance,
      coverAssetId,
      content: isFile ? "" : text,
      fromCatalogue: [...fromCatalogue]
    });
  }

  const providerKey = applied ? providerKeys[applied.provider] : undefined;
  const status = failure
    ? { text: t(failure), tone: "warning" as const }
    : linkError
      ? { text: t(linkError), tone: "warning" as const }
      : attempted && !ready
        ? {
            text:
              missing.length > 0
                ? t("import.composer.missing", {
                    values: {
                      fields: missing
                        .map((name) => t(fieldLabelKey(name)).toLocaleLowerCase(t.locale))
                        .join(t("import.edit.listJoin"))
                    }
                  })
                : t(partsMode ? "import.composer.partsIncomplete" : "import.composer.textRequired"),
            tone: "warning" as const
          }
        : null;

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const unitLabel: PartUnit =
    kind === "PeriodicalIssue" ? "articles" : kind === "AcademicPaper" ? "sections" : "chapters";
  const facts = catalogueFacts(values);
  const pages = Number(values.pageCount ?? 0);
  const fileMeta = [
    facts[0] ?? "",
    pages > 0 ? t("import.flow.pagesCount", { values: { count: pages } }) : ""
  ].filter(Boolean);
  /** A note (not a file, not a container) is saved only with text: until then the primary rests. */
  const needsText = !isFile && !container && !content.trim();
  const primaryLabel =
    continueLabel ??
    (isFile && container ? t("import.flow.reviewStructure") : t("import.flow.continue"));

  const footer = onCatalogue ? (
    <ImportFooter
      note={t(lookup.state === "results" ? "import.catalogue.next" : "import.catalogue.nextNone")}
      actions={
        <>
          {onCancel ? (
            <Button variant="ghost" disabled={busy} onClick={onCancel}>
              {t("shell.actions.cancel")}
            </Button>
          ) : null}
          {lookup.state === "results" ? (
            <Button variant="secondary" onClick={skipCatalogue}>
              {t("import.catalogue.skip")}
            </Button>
          ) : (
            <FooterPrimary onClick={skipCatalogue}>{t("import.catalogue.skip")}</FooterPrimary>
          )}
        </>
      }
    />
  ) : (
    <ImportFooter
      {...(status
        ? { status: status.text, statusTone: status.tone }
        : applied
          ? {
              status: (
                <>
                  <CheckCircle2 aria-hidden="true" className="text-accent" />
                  <span>
                    {providerKey
                      ? t(`import.catalogue.appliedBy.${providerKey}` as MessageKey)
                      : t("import.catalogue.appliedByOther", {
                          values: { provider: applied.provider }
                        })}
                  </span>
                  <Button
                    variant="link"
                    size="sm"
                    className="min-h-0 px-0 py-0"
                    onClick={undoRecord}
                  >
                    {t("import.catalogue.undo")}
                  </Button>
                </>
              )
            }
          : {})}
      note={
        // What the primary does next, never a promise it does not keep: a note waits for its text,
        // a file goes to its structure or its confirmation first. A book without text says what is
        // saved once, in the box under its text; here only the next step (nothing is processed yet).
        needsText ? (
          t("import.composer.textRequired")
        ) : isFile ? (
          t(container ? "import.composer.nextStructure" : "import.composer.nextConfirm")
        ) : container && !text.trim() ? (
          t("import.composer.nextConfirm")
        ) : (
          <span>
            {t("import.composer.modeLine")} <strong>{modeName}</strong>
          </span>
        )
      }
      actions={
        <>
          {onCancel ? (
            <Button variant="secondary" disabled={busy} onClick={onCancel}>
              {t("shell.actions.cancel")}
            </Button>
          ) : null}
          <FooterPrimary disabled={busy || needsText} onClick={proceed}>
            {primaryLabel}
          </FooterPrimary>
        </>
      }
    />
  );

  const sheet =
    detailsOpen && !onCatalogue ? (
      <SideSheet
        t={t}
        title={t("import.form.details")}
        detail={
          fromCatalogue.size > 0 ? (
            <>
              <Globe2 aria-hidden="true" />
              {t("import.composer.detailsCatalogue")}
            </>
          ) : (
            t("import.composer.detailsScope")
          )
        }
        labelledBy="compose-details"
        onClose={() => setDetailsOpen(false)}
        footnote={t("import.composer.detailsFootnote")}
      >
        {coverAssetId && cover ? (
          <figure className="m-0 mb-4 flex items-end gap-3">
            <img src={cover} alt="" className="h-28 w-20 rounded-sm object-cover shadow-sm" />
            <figcaption className="text-sm text-secondary-foreground">
              {applied && providerKey
                ? t(`import.catalogue.coverBy.${providerKey}` as MessageKey)
                : t("import.catalogue.coverByOther")}
            </figcaption>
          </figure>
        ) : null}
        <FieldGrid
          t={t}
          idPrefix="compose"
          fields={details}
          values={values}
          onChange={set}
          fromCatalogue={fromCatalogue}
          disabled={busy}
        />
      </SideSheet>
    ) : null;

  return (
    <ImportPageFrame surface="import-compose" sheet={sheet} footer={footer} onSubmit={proceed}>
      <div ref={root}>
        <PageGrid
          main={
            <div className="grid gap-3">
              <PlaceLine
                // The line says where the item goes in the tree: the place glyph the other pages use.
                icon={isFile ? <FileText aria-hidden="true" /> : <Network aria-hidden="true" />}
              >
                {isFile ? (
                  <>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{file.fileName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t("import.flow.readHere")}</span>
                  </>
                ) : (
                  <span>
                    {t(
                      kind === "PersonalNote" || kind === "DailyNote"
                        ? "import.composer.destination"
                        : "import.composer.destinationSource"
                    )}
                  </span>
                )}
              </PlaceLine>
              {onCatalogue ? (
                <CatalogueBlock
                  t={t}
                  asPage
                  enabled={enrichmentEnabled}
                  sourceType={kind}
                  onKind={chooseKind}
                  onRecord={applyRecord}
                  onState={(state, entry) => setLookup({ state, entry })}
                  {...(onOpenSettings ? { onOpenSettings } : {})}
                  {...(initialCatalogueEntry ? { initialEntry: initialCatalogueEntry } : {})}
                />
              ) : (
                <>
                  <label htmlFor="compose-title" className="sr-only">
                    {t("import.metadataFields.title")}
                  </label>
                  <input
                    id="compose-title"
                    value={values.title ?? ""}
                    required
                    placeholder={t(
                      container && !isFile
                        ? "import.composer.titlePlaceholderSource"
                        : "import.composer.titlePlaceholder"
                    )}
                    aria-invalid={(attempted && !values.title?.trim()) || undefined}
                    onChange={(event) => set("title", event.target.value)}
                    className={cn(
                      "w-full min-w-0 border-0 border-b border-transparent bg-transparent pb-1 font-reading",
                      "text-2xl font-semibold leading-snug text-foreground outline-none placeholder:text-muted-foreground hover:border-border focus-visible:border-accent"
                    )}
                  />
                  <MetaLine>
                    <KindChip
                      t={t}
                      kind={kind}
                      onKind={chooseKind}
                      disabled={busy}
                      {...(isFile ? { kinds: fileKinds } : {})}
                    />
                    {required.map((name) => {
                      const field = detailFields(kind).find((item) => item.name === name)!;
                      return (
                        <span key={name} className="inline-flex items-center gap-2">
                          <label
                            htmlFor={`compose-${name}`}
                            className="text-sm text-secondary-foreground"
                          >
                            {t(fieldLabelKey(name))}
                          </label>
                          <FieldControl
                            t={t}
                            field={field}
                            id={`compose-${name}`}
                            value={values[name] ?? ""}
                            onChange={(value) => set(name, value)}
                            disabled={busy}
                          />
                        </span>
                      );
                    })}
                    {isFile && fileMeta.length > 0 ? (
                      // A read file says who wrote it and how long it is (frame 2b).
                      <span>{fileMeta.join(" · ")}</span>
                    ) : !isFile && !text.trim() && fromCatalogue.size > 0 && facts.length > 0 ? (
                      facts.map((fact, index) => (
                        <span key={fact} className="inline-flex items-center gap-3">
                          {index > 0 ? <span aria-hidden="true">·</span> : null}
                          <span>{fact}</span>
                        </span>
                      ))
                    ) : !isFile ? (
                      <span className="tabular-nums">
                        {t(words === 1 ? "import.edit.wordsOne" : "import.edit.words", {
                          values: { count: words }
                        })}
                      </span>
                    ) : null}
                    <Button
                      variant="ghost"
                      aria-expanded={detailsOpen}
                      className={cn("text-sm", detailsOpen && "bg-accent-soft text-accent")}
                      onClick={() => setDetailsOpen(!detailsOpen)}
                    >
                      <ChevronDown
                        aria-hidden="true"
                        className={cn("transition-transform", !detailsOpen && "-rotate-90")}
                      />
                      {t("import.form.details")}
                      {detailsOpen ? null : (
                        <span
                          className={
                            filledCount > 0 ? "text-foreground" : "text-secondary-foreground"
                          }
                        >
                          {filledCount > 0
                            ? t(
                                filledCount === 1
                                  ? "import.composer.filledOne"
                                  : "import.composer.filled",
                                { values: { count: filledCount } }
                              )
                            : t("import.composer.detailsHint")}
                        </span>
                      )}
                    </Button>
                  </MetaLine>
                </>
              )}

              {!onCatalogue && link ? (
                <div className="grid gap-1.5">
                  <label htmlFor="compose-url" className="text-sm text-secondary-foreground">
                    {t("import.composer.link")}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative min-w-0 flex-1">
                      <Link2
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground"
                      />
                      <Input
                        id="compose-url"
                        value={values.url ?? ""}
                        placeholder="https://"
                        className="h-9 pl-9 text-sm"
                        onChange={(event) => set("url", event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
                            event.preventDefault();
                            if (enrichmentEnabled) void fetchLink();
                            else document.getElementById("compose-text")?.focus();
                          }
                        }}
                      />
                    </div>
                    {enrichmentEnabled ? (
                      <Button
                        variant="secondary"
                        disabled={busy || linkState === "loading" || !values.url?.trim()}
                        onClick={() => void fetchLink()}
                      >
                        {t(
                          linkState === "loading"
                            ? "import.composer.fetching"
                            : "import.composer.fetch"
                        )}
                        <Kbd>↵</Kbd>
                      </Button>
                    ) : null}
                  </div>
                  <p className="m-0 text-xs text-secondary-foreground">
                    {enrichmentEnabled
                      ? t(
                          linkState === "fetched"
                            ? "import.composer.fetched"
                            : "import.composer.fetchHint"
                        )
                      : t("import.composer.fetchOff")}
                  </p>
                </div>
              ) : null}

              {!onCatalogue &&
              !applied &&
              !isFile &&
              supportsEnrichment(kind) &&
              (initialFocus !== "catalogue" || !enrichmentEnabled) ? (
                <CatalogueBlock
                  t={t}
                  enabled={enrichmentEnabled}
                  sourceType={kind}
                  onKind={chooseKind}
                  onRecord={applyRecord}
                  {...(onOpenSettings ? { onOpenSettings } : {})}
                  {...(initialCatalogueEntry ? { initialEntry: initialCatalogueEntry } : {})}
                />
              ) : null}

              {onCatalogue ? null : isFile ? (
                <section aria-labelledby="compose-preview" className="mt-2 grid gap-2">
                  <h2
                    id="compose-preview"
                    className="m-0 text-xs font-semibold uppercase tracking-[0.08em] text-secondary-foreground"
                  >
                    {t("import.flow.preview")}
                  </h2>
                  <p className="m-0 max-h-96 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-soft px-4 py-3 font-reading text-base leading-7 text-foreground">
                    {file.preview?.text?.trim() || t("import.flow.noPreview")}
                  </p>
                </section>
              ) : (
                <>
                  {container ? (
                    <ToggleGroup
                      label={t("import.composer.containerMode")}
                      value={mode}
                      onValueChange={(next) => {
                        // "Um documento" keeps what the parts hold: they move into the text (each
                        // part's title as a heading), so a save never drops them unasked.
                        if (next === "document" && mode === "parts" && parts.some(partFilled)) {
                          const moved = compileParts(parts);
                          setContent((current) =>
                            current.trim() ? `${current.trimEnd()}\n\n${moved}` : moved
                          );
                          setParts([newPart()]);
                        }
                        setMode(next);
                      }}
                      className="mt-1"
                    >
                      <ToggleGroupItem value="document">
                        {t("import.composer.oneDocument")}
                      </ToggleGroupItem>
                      <ToggleGroupItem value="parts">
                        {t(`import.composer.partsBy.${unitLabel}` as MessageKey)}
                      </ToggleGroupItem>
                    </ToggleGroup>
                  ) : null}
                  {partsMode ? (
                    <PartsEditor t={t} parts={parts} onParts={setParts} unit={unitLabel} />
                  ) : (
                    <div
                      onBlur={() => {
                        if (!values.title?.trim() && content.trim())
                          set("title", suggestSourceTitle(content));
                      }}
                    >
                      <ImportTextEditor
                        id="compose-text"
                        t={t}
                        label={t(container ? "import.composer.wholeText" : "import.composer.text")}
                        value={content}
                        onChange={setContent}
                        required={!container}
                        {...(container
                          ? {
                              placeholder: t(
                                `import.composer.textPlaceholder.${unitLabel}` as MessageKey
                              )
                            }
                          : {})}
                        after={
                          container && !content.trim() ? (
                            <p className="m-0 flex items-start gap-2 rounded-lg bg-soft px-3 py-2.5 text-sm text-secondary-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
                              <Info aria-hidden="true" />
                              {t(`import.composer.noTextOk.${unitLabel}` as MessageKey)}
                            </p>
                          ) : container ? (
                            <p className="m-0 text-xs text-secondary-foreground">
                              {t("import.composer.containerHint")}
                            </p>
                          ) : null
                        }
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          }
        />
      </div>
    </ImportPageFrame>
  );
}
