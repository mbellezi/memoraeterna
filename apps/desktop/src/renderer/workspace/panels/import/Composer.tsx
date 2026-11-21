import { createElement, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  FileText,
  Film,
  Globe2,
  Laptop,
  Link2,
  NotebookPen,
  Plus,
  StickyNote,
  Trash2,
  type LucideIcon
} from "lucide-react";
import type { SourceItemType } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import type { FileMetadataExtractionResult } from "../../../../shared/ipc";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Kbd } from "../../../components/ui/kbd";
import { MarkdownEditor } from "../../../components/reading/MarkdownEditor";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from "../../../components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import { CatalogueBlock, type CatalogueFill } from "./CatalogueBlock";
import {
  buildDescriptor,
  draftToValues,
  errorMessageKey,
  expandProvenance,
  initialValues,
  isContainerType,
  mergeDraftValues,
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
import { isSubmitKey } from "./import-model";
import {
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageGrid,
  PlaceLine,
  SideSheet
} from "./page-parts";

/** A part written by hand under a container ("Capítulos"): its title and its text. */
export interface ManualPart {
  id: string;
  title: string;
  content: string;
}

export const newPart = (): ManualPart => ({ id: crypto.randomUUID(), title: "", content: "" });

/** The parts as one text, each under its own heading (the import splits it back by heading). */
export function compileParts(parts: readonly ManualPart[]): string {
  return parts
    .filter((part) => part.title.trim() || part.content.trim())
    .map((part) => `# ${part.title.trim()}\n\n${part.content.trim()}`.trim())
    .join("\n\n");
}

/** A part started needs both its title and its text; no part at all is allowed. */
export function partsReady(parts: readonly ManualPart[]): boolean {
  const started = parts.filter((part) => part.title.trim() || part.content.trim());
  return started.every((part) => part.title.trim() && part.content.trim());
}

/** What the composer hands on when the person continues: the descriptor's inputs and the text. */
export interface ComposerDraft {
  kind: SourceItemType;
  values: FormValues;
  provenance: FieldProvenance;
  coverAssetId: string | null;
  /** The text (or the parts as one text); empty for a container saved without text. */
  content: string;
}

const kindGroups: ReadonlyArray<{
  label: MessageKey;
  kinds: ReadonlyArray<{ kind: SourceItemType; icon: LucideIcon }>;
}> = [
  {
    label: "import.composer.groupNotes",
    kinds: [
      { kind: "PersonalNote", icon: StickyNote },
      { kind: "DailyNote", icon: NotebookPen }
    ]
  },
  {
    label: "import.composer.groupPublications",
    kinds: [
      { kind: "Book", icon: BookOpen },
      { kind: "PeriodicalIssue", icon: BookOpen },
      { kind: "AcademicPaper", icon: FileText },
      { kind: "StandaloneArticle", icon: FileText }
    ]
  },
  {
    label: "import.composer.groupWeb",
    kinds: [
      { kind: "WebArticle", icon: Globe2 },
      { kind: "Video", icon: Film },
      { kind: "GenericDocument", icon: FileText }
    ]
  }
];

/** The kinds a chosen file can be: a document, or a container whose structure can be reviewed. */
export const fileKinds: readonly SourceItemType[] = [
  "GenericDocument",
  "Book",
  "AcademicPaper",
  "PeriodicalIssue"
];

export const kindIcon = (kind: SourceItemType): LucideIcon =>
  kindGroups.flatMap((group) => group.kinds).find((item) => item.kind === kind)?.icon ?? FileText;

/** The kind chip (D46): the current kind checked, the kinds grouped with a line each; parts absent. */
export function KindChip({
  t,
  kind,
  onKind,
  kinds,
  disabled
}: {
  t: Translator;
  kind: SourceItemType;
  onKind: (kind: SourceItemType) => void;
  /** Only these kinds are offered (a file's). Absent: every kind that needs no parent. */
  kinds?: readonly SourceItemType[];
  disabled?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={t("import.composer.kindLabel", {
            values: { kind: t(`import.sourceTypes.${kind}` as MessageKey) }
          })}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 text-sm",
            "font-medium text-foreground hover:bg-surface-hover [&>svg]:size-3.5 [&>svg]:shrink-0",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
            "disabled:cursor-not-allowed disabled:bg-soft disabled:text-secondary-foreground"
          )}
        >
          {createElement(kindIcon(kind), { "aria-hidden": true })}
          {t(`import.sourceTypes.${kind}` as MessageKey)}
          <ChevronDown aria-hidden="true" className="text-secondary-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuRadioGroup
          value={kind}
          onValueChange={(value) => onKind(value as SourceItemType)}
        >
          {kindGroups.map((group, index) => {
            const offered = group.kinds.filter((item) => !kinds || kinds.includes(item.kind));
            if (offered.length === 0) return null;
            return (
              <div key={group.label}>
                {index > 0 ? <DropdownMenuSeparator /> : null}
                <DropdownMenuLabel>{t(group.label)}</DropdownMenuLabel>
                {offered.map((item) => (
                  <DropdownMenuRadioItem
                    key={item.kind}
                    value={item.kind}
                    description={t(`import.composer.kindHints.${item.kind}` as MessageKey)}
                  >
                    {t(`import.sourceTypes.${item.kind}` as MessageKey)}
                  </DropdownMenuRadioItem>
                ))}
              </div>
            );
          })}
        </DropdownMenuRadioGroup>
        {kinds ? null : (
          <p className="m-0 border-t border-border px-2 pb-1 pt-2 text-xs leading-5 text-secondary-foreground">
            {t("import.composer.partsAbsent")}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The composer (T202's manual-entry list, D20; frames 5a-5d, 7a, 8a-8b): the Source page's
 * anatomy with the text first. The title is the page's `h1` field, suggested from the first line
 * when the focus leaves the editor; the kind is a chip (the kinds that need a parent are absent),
 * the kind's required fields sit beside it, the rest is in a collapsed "Detalhes" that opens as a
 * sheet over the gutter. A container writes one text or its parts one by one; a link is fetched
 * when the lookup is on; a book, a paper or an article looks itself up in the catalogue. A chosen
 * file shows its first text in place of the editor. "Continuar ⌘↵" goes to the confirmation step,
 * which T236 replaces with D46's direct save.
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
  initialCatalogueEntry
}: {
  t: Translator;
  initialKind?: SourceItemType;
  file?: FileMetadataExtractionResult | null;
  enrichmentEnabled: boolean;
  /** The import mode's name, for the footer's sentence ("Ao salvar: Segundo cérebro"). */
  modeName: string;
  /** The primary's words: "Continuar", or "Revisar estrutura" for a container file. */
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
}) {
  const fileValues = useMemo(() => (file ? draftToValues(file.draft.values) : {}), [file]);
  const [kind, setKind] = useState<SourceItemType>(initialKind);
  const [values, setValues] = useState<FormValues>(() => ({
    ...initialValues(initialKind),
    ...fileValues,
    ...startValues
  }));
  const [provenance, setProvenance] = useState<FieldProvenance>(() =>
    file ? expandProvenance(file.draft.provenance) : {}
  );
  const [fromCatalogue, setFromCatalogue] = useState<Set<string>>(() => new Set());
  const [coverAssetId, setCoverAssetId] = useState<string | null>(() => {
    const cover = file?.draft.values.cover;
    return cover &&
      typeof cover === "object" &&
      "assetId" in cover &&
      typeof cover.assetId === "string"
      ? cover.assetId
      : null;
  });
  const [content, setContent] = useState(initialContent);
  const [mode, setMode] = useState<"document" | "parts">("document");
  const [parts, setParts] = useState<ManualPart[]>(() => [newPart()]);
  const [detailsOpen, setDetailsOpen] = useState(initialDetailsOpen);
  const [linkState, setLinkState] = useState<"idle" | "loading" | "fetched" | "error">("idle");
  const [linkError, setLinkError] = useState<MessageKey | null>(null);
  const [attempted, setAttempted] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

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
  const dirty =
    content !== initialContent ||
    parts.some((part) => part.title || part.content) ||
    Object.entries(values).some(
      ([key, value]) =>
        (value ?? "").trim() !==
        (startValues?.[key] ?? fileValues[key] ?? initialValues(initialKind)[key] ?? "").trim()
    );
  const filledCount = details.filter((field) => values[field.name]?.trim()).length;

  useEffect(() => {
    onDirtyChange?.(dirty || isFile);
  }, [dirty, isFile, onDirtyChange]);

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

  function fill(result: CatalogueFill) {
    setValues((current) => ({ ...current, ...result.values }));
    setProvenance((current) => ({ ...current, ...result.provenance }));
    setFromCatalogue((current) => new Set([...current, ...result.filled]));
    if (result.coverAssetId) setCoverAssetId(result.coverAssetId);
  }

  function undoFill(names: string[]) {
    setValues((current) => ({
      ...current,
      ...Object.fromEntries(names.map((name) => [name, ""]))
    }));
    setFromCatalogue(new Set());
  }

  async function fetchLink() {
    if (!enrichmentEnabled || !values.url?.trim() || !link) return;
    setLinkState("loading");
    setLinkError(null);
    try {
      const preview = await window.app.ingestion.previewUrl({ type: kind, url: values.url.trim() });
      setValues((current) =>
        mergeDraftValues(current, draftToValues(preview.draft.values), provenance)
      );
      setProvenance((current) => ({ ...expandProvenance(preview.draft.provenance), ...current }));
      if (!content.trim()) setContent(preview.markdown);
      setLinkState("fetched");
    } catch (error) {
      setLinkError(errorMessageKey(error));
      setLinkState("error");
    }
  }

  function proceed() {
    setAttempted(true);
    if (!ready) return;
    onContinue({ kind, values, provenance, coverAssetId, content: isFile ? "" : text });
  }

  const status = failure
    ? t(failure)
    : linkError
      ? t(linkError)
      : attempted && !ready
        ? missing.length > 0
          ? t("import.composer.missing", {
              values: {
                fields: missing
                  .map((name) => t(fieldLabelKey(name)).toLocaleLowerCase(t.locale))
                  .join(t("import.edit.listJoin"))
              }
            })
          : t(partsMode ? "import.composer.partsIncomplete" : "import.composer.textRequired")
        : null;

  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const unitLabel =
    kind === "PeriodicalIssue" ? "articles" : kind === "AcademicPaper" ? "sections" : "chapters";

  return (
    <ImportPageFrame
      surface="import-compose"
      sheet={
        detailsOpen ? (
          <SideSheet
            t={t}
            title={t("import.form.details")}
            detail={t("import.composer.detailsScope")}
            labelledBy="compose-details"
            onClose={() => setDetailsOpen(false)}
          >
            <FieldGrid
              t={t}
              idPrefix="compose"
              fields={details}
              values={values}
              onChange={set}
              fromCatalogue={fromCatalogue}
              disabled={busy}
            />
            {fromCatalogue.size > 0 ? (
              <p className="m-0 mt-4 flex items-center gap-2 text-sm text-secondary-foreground [&>svg]:size-3.5">
                <Globe2 aria-hidden="true" />
                {t("import.catalogue.legend")}
              </p>
            ) : null}
          </SideSheet>
        ) : null
      }
      footer={
        <ImportFooter
          {...(status ? { status, statusTone: "warning" as const } : {})}
          note={
            <span>
              {t("import.composer.modeLine")} <strong>{modeName}</strong>
            </span>
          }
          actions={
            <>
              {onCancel ? (
                <Button variant="secondary" disabled={busy} onClick={onCancel}>
                  {t("shell.actions.cancel")}
                </Button>
              ) : null}
              <Button variant="primary" disabled={busy} onClick={proceed}>
                {continueLabel ?? t("import.flow.continue")}
                <Kbd tone="on-solid">⌘↵</Kbd>
              </Button>
            </>
          }
        />
      }
    >
      <div
        onKeyDown={(event) => {
          if (isSubmitKey(event.nativeEvent)) {
            event.preventDefault();
            proceed();
          }
        }}
      >
        <PageGrid
          main={
            <div className="grid gap-3">
              <PlaceLine
                icon={isFile ? <FileText aria-hidden="true" /> : <Laptop aria-hidden="true" />}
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
              <label htmlFor="compose-title" className="sr-only">
                {t("import.metadataFields.title")}
              </label>
              <input
                ref={titleRef}
                id="compose-title"
                value={values.title ?? ""}
                required
                placeholder={t("import.composer.titlePlaceholder")}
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
                {!isFile ? (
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
                  <span
                    className={filledCount > 0 ? "text-foreground" : "text-secondary-foreground"}
                  >
                    {filledCount > 0
                      ? t(
                          filledCount === 1
                            ? "import.composer.filledOne"
                            : "import.composer.filled",
                          {
                            values: { count: filledCount }
                          }
                        )
                      : t("import.composer.detailsHint")}
                  </span>
                </Button>
              </MetaLine>

              {link ? (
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

              {supportsEnrichment(kind) ? (
                <CatalogueBlock
                  t={t}
                  enabled={enrichmentEnabled}
                  sourceType={kind}
                  values={values}
                  onKind={chooseKind}
                  onFill={fill}
                  onUndo={undoFill}
                  {...(onOpenSettings ? { onOpenSettings } : {})}
                  {...(initialCatalogueEntry ? { initialEntry: initialCatalogueEntry } : {})}
                />
              ) : null}

              {isFile ? (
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
                      onValueChange={setMode}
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
                      <MarkdownEditor
                        id="compose-text"
                        t={t}
                        label={t(container ? "import.composer.wholeText" : "import.composer.text")}
                        value={content}
                        onChange={setContent}
                        required={!container}
                        minHeightClass="min-h-96"
                      />
                    </div>
                  )}
                  {container && !partsMode ? (
                    <p className="m-0 text-xs text-secondary-foreground">
                      {t("import.composer.containerHint")}
                    </p>
                  ) : null}
                </>
              )}
            </div>
          }
        />
      </div>
    </ImportPageFrame>
  );
}

/** "Capítulos": the parts one by one, each with its title and its text. */
function PartsEditor({
  t,
  parts,
  onParts,
  unit
}: {
  t: Translator;
  parts: ManualPart[];
  onParts: (parts: ManualPart[]) => void;
  unit: "chapters" | "articles" | "sections";
}) {
  const [openId, setOpenId] = useState(parts[0]?.id ?? null);
  const update = (id: string, patch: Partial<ManualPart>) =>
    onParts(parts.map((part) => (part.id === id ? { ...part, ...patch } : part)));
  return (
    <div className="grid gap-2">
      <ol className="m-0 grid list-none gap-0 border-t border-border p-0">
        {parts.map((part, index) => (
          <li key={part.id} className="border-b border-border py-2">
            <div className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-right text-sm tabular-nums text-secondary-foreground">
                {index + 1}
              </span>
              <Input
                aria-label={t(`import.composer.partTitle.${unit}` as MessageKey, {
                  values: { number: index + 1 }
                })}
                value={part.title}
                placeholder={t(`import.composer.partTitle.${unit}` as MessageKey, {
                  values: { number: index + 1 }
                })}
                className="h-9 font-reading text-base"
                onFocus={() => setOpenId(part.id)}
                onChange={(event) => update(part.id, { title: event.target.value })}
              />
              <Button
                variant="ghost"
                aria-label={t("import.composer.removePart", { values: { number: index + 1 } })}
                disabled={parts.length === 1}
                onClick={() => onParts(parts.filter((item) => item.id !== part.id))}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
            {openId === part.id ? (
              <div className="mt-2 pl-8">
                <MarkdownEditor
                  id={`compose-part-${part.id}`}
                  t={t}
                  label={t("import.composer.partText")}
                  value={part.content}
                  onChange={(value) => update(part.id, { content: value })}
                  minHeightClass="min-h-48"
                />
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      <div>
        <Button
          variant="secondary"
          onClick={() => {
            const part = newPart();
            onParts([...parts, part]);
            setOpenId(part.id);
          }}
        >
          <Plus aria-hidden="true" />
          {t(`import.composer.addPart.${unit}` as MessageKey, {
            values: { number: parts.length + 1 }
          })}
        </Button>
      </div>
    </div>
  );
}
