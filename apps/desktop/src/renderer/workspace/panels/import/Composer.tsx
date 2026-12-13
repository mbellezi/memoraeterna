import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode
} from "react";
import {
  AlertTriangle,
  BookOpen,
  Captions,
  CheckCircle2,
  FileCheck,
  ChevronDown,
  ChevronRight,
  FileText,
  Film,
  Globe2,
  Info,
  Link2,
  Loader2,
  Network
} from "lucide-react";
import type { SourceItemType } from "@app/domain";
import { getLanguageDisplayName, type MessageKey, type Translator } from "@app/i18n";

import type {
  DuplicateCandidate,
  DuplicatePolicy,
  FileMetadataExtractionResult
} from "../../../../shared/ipc";
import { loadCoverDataUrl } from "../../../lib/cover-cache";
import { cn } from "../../../lib/cn";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input } from "../../../components/ui/input";
import { Kbd } from "../../../components/ui/kbd";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import { Tooltip } from "../../../components/ui/tooltip";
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
import { composerConfig } from "./composer/composer-config";
import {
  carryPlan,
  clockTime,
  draftWhen,
  isYouTubeUrl,
  liveTitle,
  loneLink,
  saveGate,
  undoCarry,
  type CarryPlan
} from "./composer/composer-model";
import type { ComposerNotice, DirectSave, SaveIntent } from "./composer/composer-save";
import { titleFromFileName } from "../../add/add-descriptor";
import { composerSession } from "./composer/composer-session";
import { ComposerFooter, DuplicateStrip } from "./composer/ComposerFooter";
import { PasteStatus, pasteOtherForm } from "./composer/PasteStatus";
import { useComposerDraft } from "./composer/use-composer-draft";
import { EntryDrafts } from "./composer/ManualDraftList";
import type { PasteReport } from "./composer/use-editor-keys";
import { carryFieldNames, RepeatAction } from "./composer/RepeatAction";
import { guessTextLanguage } from "./composer/language-guess";
import { partsReadLimit, type PartContext } from "./composer/part-context";
import { formatPartNumber, inheritableFields, parsePartNumber } from "./composer/part-rules";
import { tierFor } from "../../layout-config";
import { useViewportWidth } from "../../use-workspace";
import { SolidTriangle } from "../../../components/ui/solid-glyphs";
import {
  inheritedKeys,
  inheritedMarkKeys,
  inheritedSummary,
  changeTipKeys,
  languageFailedKeys,
  languageInText,
  languageOfferKeys,
  numberLabelKeys,
  overCapKeys,
  numberNameKeys,
  ownKeys,
  PartMark,
  partPlace,
  partTitle,
  PartTag,
  planPagesHintKeys,
  planTitleHintKeys,
  saveNextKeys,
  saveNextTipKeys,
  saveNextTipNextKeys,
  saveTipKeys,
  savedKeys,
  SiblingBand,
  siblingWithTitle,
  suggestedHintKeys
} from "./composer/PartFields";
import { FieldControl, FieldGrid } from "./FieldGrid";
import {
  detailFields,
  fieldLabelKey,
  missingRequired,
  requiredDetailFields
} from "./field-registry";
import type { CatalogueEntry } from "./import-model";
import {
  containerEntryKinds,
  createKeys,
  entryCreateGate,
  entryCreateValues,
  filledKey,
  gateKeys,
  identifierHeld,
  isContainerEntryKind,
  nextAfterKeys,
  nextKeys,
  recordCreateKeys,
  wholeTextKeys
} from "./identify/container-entry";
import { ImportTextEditor, type ImportTextEditorHandle } from "./ImportTextEditor";
import { composerPage, fieldIn, scopedId, useComposerScope } from "./composer/composer-ids";
import { fileKinds, KindChip, LockedKindChip } from "./KindChip";
import {
  FooterPrimary,
  ImportFooter,
  ImportPageFrame,
  MetaLine,
  PageGrid,
  PlaceLine,
  QuietTag,
  SectionLabel,
  SideSheet
} from "./page-parts";

/** Whether a field on the page is (`empty`) or is not (`!empty`) blank; false when it is not there. */
const emptyField = (field: HTMLElement | null, empty: boolean) => {
  // Read by its value, not its class: the test DOM has no global input classes.
  const value = (field as { value?: unknown } | null)?.value;
  return typeof value === "string" ? (value.trim() === "") === empty : false;
};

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
  /** The only record of a typed ISBN or DOI, filled on arrival ("Preenchido pelo catálogo", T242). */
  alone?: "isbn" | "doi" | undefined;
}

/**
 * The draft a file's details page would hand on untouched: the kind's empty fields under the
 * file's own metadata, with its provenance and cover. A quick add that stops at the structure
 * review starts from it (the file's details stay one step back), with the file name as the title
 * when the file names none.
 */
export function draftOfFile(
  file: FileMetadataExtractionResult,
  kind: SourceItemType
): ComposerDraft {
  const values = { ...initialValues(kind), ...draftToValues(file.draft.values) };
  return {
    kind,
    values: values.title?.trim() ? values : { ...values, title: titleFromFileName(file.fileName) },
    provenance: expandProvenance(file.draft.provenance),
    coverAssetId: fileCover(file),
    content: ""
  };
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

/** What the direct composer's status line says last (D46): one event at a time, the newest. */
export type ComposerEvent =
  | { kind: "notice"; notice: ComposerNotice }
  | { kind: "restored"; savedAt: string }
  | { kind: "paste"; report: PasteReport }
  | { kind: "said"; key: MessageKey }
  | { kind: "video"; url: string }
  | { kind: "repeated"; title: string; fields: string }
  /** A part detected its language in a book that has none (D47): "Usar {language} para o livro também?" */
  | { kind: "languageOffer"; language: string; failed?: boolean }
  | { kind: "languageUsed"; language: string }
  | null;

/**
 * The part composer (D47, T239): the composer opened from a container, already filled in by the
 * part rules. The panel lends it the container's context and the actions that reach outside it.
 */
export interface ComposerPart {
  context: PartContext;
  /** "Abrir" on the sibling that already has the title. */
  onOpenSibling?: (id: string) => void;
  /** "Usar" on the language offer: one `editSource` of the container; true when it went through. */
  onUseLanguage?: (language: string) => Promise<boolean>;
  /** Whether the language was already offered for this container in this session (it is once). */
  languageOffered?: () => boolean;
  onLanguageOffered?: () => void;
  /** "Agora não" on the offer: remembered for this container, as a taken offer is (B4). */
  onLanguageDeclined?: () => void;
}

/** A value as it settles: the cost line is priced on the text once typing pauses. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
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
  draft,
  direct,
  part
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
  /**
   * D46's direct save (T236): no confirmation step, the live title, the duplicate asked on save,
   * ⌘⇧↵, the draft and the session's status row. A chosen file keeps its own steps.
   */
  direct?: DirectSave;
  /** A new part of a container (D47): its kind, number, pages and inherited fields come with it. */
  part?: ComposerPart;
}) {
  const fileValues = useMemo(() => (file ? draftToValues(file.draft.values) : {}), [file]);
  const isDirect = Boolean(direct) && !file;
  const partContext = isDirect ? (part?.context ?? null) : null;
  const restore = isDirect ? (direct?.restore ?? null) : null;
  const firstKind = partContext?.kind ?? draft?.kind ?? restore?.kind ?? initialKind;
  const [kind, setKind] = useState<SourceItemType>(firstKind);
  const [values, setValues] = useState<FormValues>(
    () =>
      draft?.values ?? {
        ...initialValues(firstKind),
        ...fileValues,
        ...startValues,
        ...(partContext?.values ?? {}),
        ...(restore
          ? {
              ...restore.fields,
              title: restore.title,
              ...(restore.url ? { url: restore.url } : {})
            }
          : {})
      }
  );
  const valuesRef = useRef(values);
  const [provenance, setProvenance] = useState<FieldProvenance>(
    () =>
      draft?.provenance ??
      (file
        ? expandProvenance(file.draft.provenance)
        : partContext
          ? // A restored value the person had changed is theirs; one still as prefilled is not.
            Object.fromEntries(
              Object.entries(partContext.provenance).filter(
                ([name]) =>
                  restore?.fields?.[name] === undefined ||
                  restore.fields[name] === partContext.values[name]
              )
            )
          : {})
  );
  const [fromCatalogue, setFromCatalogue] = useState<Set<string>>(
    () => new Set(draft?.fromCatalogue ?? [])
  );
  const [coverAssetId, setCoverAssetId] = useState<string | null>(
    () => draft?.coverAssetId ?? fileCover(file)
  );
  const [cover, setCover] = useState<string | null>(null);
  const [content, setContent] = useState(draft?.content ?? restore?.text ?? initialContent);
  const [mode, setMode] = useState<"document" | "parts">(() =>
    restore?.parts?.some(partFilled) ? "parts" : "document"
  );
  const [parts, setParts] = useState<ManualPart[]>(() =>
    restore?.parts?.length ? restore.parts : [newPart()]
  );
  // The title follows the text's first line until the person writes one (D46 "live title").
  const [titleEdited, setTitleEdited] = useState(restore?.titleEdited ?? false);
  const [event, setEvent] = useState<ComposerEvent>(() =>
    isDirect && direct?.screenEvent !== undefined
      ? direct.screenEvent
      : restore
        ? { kind: "restored", savedAt: restore.savedAt }
        : isDirect && direct?.notice
          ? { kind: "notice", notice: direct.notice }
          : null
  );
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveFailure, setSaveFailure] = useState<MessageKey | null>(null);
  const [duplicateFound, setDuplicate] = useState<{
    candidate: DuplicateCandidate;
    policy: DuplicatePolicy;
    /** What the save that found it held: an edit of the text or the title asks again. */
    asked: { title: string; text: string; kind: SourceItemType };
  } | null>(null);
  const [discardAsked, setDiscardAsked] = useState(false);
  /** A YouTube link the person sent back to "Artigo web" is not switched again. */
  const [videoDeclined, setVideoDeclined] = useState<string | null>(null);
  const editor = useRef<ImportTextEditorHandle>(null);
  /** The last "Repetir da anterior": "Desfazer" empties its fields until one is edited or a save. */
  const [repeated, setRepeated] = useState<CarryPlan | null>(null);
  const session = useSyncExternalStore(composerSession.subscribe, composerSession.get);
  const [detailsOpen, setDetailsOpen] = useState(
    initialDetailsOpen || Boolean(draft?.fromCatalogue?.length)
  );
  const [linkState, setLinkState] = useState<"idle" | "loading" | "fetched" | "error">("idle");
  const [linkError, setLinkError] = useState<MessageKey | null>(null);
  /**
   * A video's captions as the last read left them (F7, the owner's request of 11-29): being read
   * again, refused by YouTube for now ("blocked", which asks once with a dialog), or none listed.
   */
  const [captions, setCaptions] = useState<"idle" | "loading" | "blocked" | "none">("idle");
  const [captionsAsked, setCaptionsAsked] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [applied, setApplied] = useState<Applied | null>(null);
  // Opened on the catalogue, the page is the catalogue's entry until a record or "Seguir sem catálogo".
  // The direct composer keeps the entry with the lookup off too (frame 7e): nothing is sent, and
  // "Criar livro" still creates from the title typed there (T242).
  const [onCatalogue, setOnCatalogue] = useState(
    initialFocus === "catalogue" &&
      !file &&
      !draft &&
      // A kept draft opens on what it holds (F7), not on the catalogue's entry again.
      !restore &&
      (isDirect
        ? supportsEnrichment(firstKind) || isContainerEntryKind(firstKind)
        : supportsEnrichment(firstKind) && enrichmentEnabled)
  );
  /** The chip set by hand: an identifier no longer moves it (T242). */
  const [kindByHand, setKindByHand] = useState(false);
  /** Why the entry's "Criar livro" was refused, until the entry or the chip changes. */
  const [entryBlocked, setEntryBlocked] = useState<keyof typeof gateKeys | null>(null);
  const [lookup, setLookup] = useState<{ state: LookupState; entry: CatalogueEntry }>({
    state: "idle",
    entry: { kind: "empty" }
  });
  const root = useRef<HTMLDivElement>(null);
  // This composer's ids and lookups (`composer-ids.ts`): a second composer on the page never takes
  // its focus or its labels.
  const scope = useComposerScope();
  // At 960 the label beside the locked chip is "N.º"; the field's name stays the full one (B7).
  const compact = tierFor(useViewportWidth()).name === "compact";
  const idOf = (name: string) => scopedId(scope, name);
  const fieldEl = (name: string) => fieldIn(composerPage(root.current), name);
  /** The newest link preview asked for; an older answer is dropped. */
  const linkToken = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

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
  // F7: "Salvar rascunho" is the direct composer's for a new manual source.
  const canKeepDraft = Boolean(direct?.onKeepDraft) && !partContext;
  // "Baixar legenda" (F7): a YouTube video whose text was brought in or written has no transcript yet.
  const captionsMissing =
    enrichmentEnabled &&
    !partsMode &&
    kind === "Video" &&
    isYouTubeUrl(values.url ?? "") &&
    content.trim() !== "" &&
    !/^## Transcript\s*$/mu.test(content) &&
    captions !== "none";
  const titleLive = isDirect && !titleEdited;
  const numberField = partContext?.numberField ?? null;
  const partNumber = numberField ? (values[numberField] ?? "") : "";
  // A part's title follows its own rule (D47): a heading or a short first line, the plan, the number.
  const partTitled = partContext
    ? partTitle(t, partContext, {
        content,
        edited: titleEdited ? (values.title ?? "") : null,
        number: partNumber
      })
    : null;
  const shownTitle = partTitled
    ? partTitled.title
    : titleLive
      ? liveTitle(content)
      : (values.title ?? "");
  const saveValues = useMemo(
    () => (titleLive ? { ...values, title: shownTitle } : values),
    [titleLive, values, shownTitle]
  );
  // The answer to a duplicate holds for the text it was asked about: an edit of the text, the title or
  // the kind clears it, so "Atualizar existente" is never applied to a text the person did not see
  // compared.
  const duplicate =
    duplicateFound &&
    duplicateFound.asked.text === text &&
    duplicateFound.asked.title === shownTitle &&
    duplicateFound.asked.kind === kind
      ? duplicateFound
      : null;
  /** A save in flight: the editor and the fields are read-only, so nothing typed is lost to it. */
  const locked = busy || saving;
  const draftStore = useComposerDraft(
    isDirect,
    {
      kind,
      title: shownTitle,
      titleEdited,
      text: content,
      ...(values.url?.trim() ? { url: values.url } : {}),
      fields: values,
      ...(container ? { parts } : {})
    },
    // One draft per key (D47): a part composer keeps its container's; its prefilled fields alone
    // keep none. A new manual source keeps its own (F7).
    partContext?.container.id ?? direct?.draftKey,
    partContext?.values
  );
  const onDraftControl = direct?.onDraftControl;
  useEffect(() => {
    if (!onDraftControl) return undefined;
    onDraftControl({ settle: draftStore.settle });
    return () => onDraftControl(null);
  }, [onDraftControl, draftStore.settle]);
  const settledText = useSettled(text, composerConfig.textSettleMs);
  const link = kind === "WebArticle" || kind === "Video";
  const required = requiredDetailFields(kind);
  const details = detailFields(kind).filter((field) => !required.includes(field.name));
  // A part's sheet groups what its book gives apart from its own fields; the number, the pages and
  // an article's authors sit in the chip row instead (frames 3a, 3b, 3g).
  const inheritable = partContext ? inheritableFields(partContext.container.type) : [];
  const inChips = partContext
    ? [
        partContext.numberField ?? "",
        "pageStart",
        "pageEnd",
        ...(partContext.unit === "articles" ? ["creators"] : [])
      ]
    : [];
  const partInheritable = details.filter((field) => inheritable.includes(field.name));
  const partOwn = details.filter(
    (field) => !inheritable.includes(field.name) && !inChips.includes(field.name)
  );
  /** The inherited fields that still hold the book's value ("do livro" until changed). */
  const inheritedNow = new Set(
    partContext
      ? partContext.inherited.filter((name) => values[name] === partContext.values[name])
      : []
  );
  const missing = missingRequired(kind, values);
  const textReady =
    isFile || container ? (partsMode ? partsReady(parts) : true) : Boolean(content.trim());
  const descriptor = useMemo(
    () => buildDescriptor(kind, saveValues, coverAssetId, provenance),
    [kind, saveValues, coverAssetId, provenance]
  );
  const gate = saveGate({
    kind,
    values: saveValues,
    text,
    partsMode,
    partsReady: partsReady(parts)
  });
  const ready = isDirect
    ? !busy && !saving && gate.ready && descriptor.success
    : !busy && missing.length === 0 && textReady && descriptor.success;
  const baseline = useMemo(
    () => ({
      ...initialValues(firstKind),
      ...fileValues,
      ...startValues,
      ...(partContext?.values ?? {})
    }),
    [firstKind, fileValues, startValues, partContext]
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
        ? fieldEl("compose-url")
        : initialFocus === "catalogue"
          ? // F1: an issue whose entry is typed and whose publication is blank opens on that field,
            // the one thing it waits for; otherwise the entry.
            emptyField(fieldEl("catalogue-entry"), false) &&
            emptyField(fieldEl("compose-publicationTitle"), true)
            ? fieldEl("compose-publicationTitle")
            : fieldEl("catalogue-entry")
          : initialFocus === "text"
            ? fieldEl("compose-text")
            : null;
    target?.focus();
    // Only where the composer opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The part's language (D47, final-plan item 8): the book's when it has one; else a local guess
  // once the text reaches 40 words, shown "detectado" and replaced by any choice the person makes.
  const languageChosen = useRef(
    Boolean(restore?.fields?.language && restore.fields.language !== "und")
  );
  const [languageDetected, setLanguageDetected] = useState(false);
  const bookLanguageUnknown = partContext?.container.language === "und";
  useEffect(() => {
    if (!bookLanguageUnknown) return undefined;
    // The text as it settles, as the cost line reads it: a keystroke costs no guess.
    const timer = setTimeout(() => {
      if (languageChosen.current || savingRef.current || !mounted.current) return;
      const guess = guessTextLanguage(content);
      if (!guess || guess === valuesRef.current.language) return;
      setValues((current) => ({ ...current, language: guess }));
      setProvenance((current) => ({ ...current, language: { source: "extracted" } }));
      setLanguageDetected(true);
      // The book is offered the language once per container and session (frame 3e).
      if (part?.languageOffered?.() !== true) {
        part?.onLanguageOffered?.();
        setEvent({ kind: "languageOffer", language: guess });
      }
    }, composerConfig.textSettleMs);
    return () => clearTimeout(timer);
    // Only the text decides; the rest is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content, bookLanguageUnknown]);

  const languageName = (code: string) => languageInText(t, code);

  function declineLanguageForBook() {
    part?.onLanguageDeclined?.();
    setEvent(null);
    // The offer and its buttons leave: the focus goes back to this composer's text.
    window.requestAnimationFrame(() => fieldEl("compose-text")?.focus());
  }

  async function adoptLanguageForBook(language: string) {
    const ok = (await part?.onUseLanguage?.(language)) ?? false;
    if (!mounted.current) return;
    // A refused or failed change keeps the offer on screen, saying the book was not changed.
    setEvent(
      ok ? { kind: "languageUsed", language } : { kind: "languageOffer", language, failed: true }
    );
  }

  const set = (name: string, value: string) => {
    if (savingRef.current) return;
    if (name === "language") {
      languageChosen.current = true;
      setLanguageDetected(false);
    }
    if (repeated?.fields.includes(name)) setRepeated(null);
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
    setDuplicate(null);
  }

  /** The chip, by the person: from now on an identifier never moves it (T242). */
  function chooseKindByHand(next: SourceItemType) {
    setKindByHand(true);
    setEntryBlocked(null);
    chooseKind(next);
  }

  /** An ISBN or DOI recognised in the entry: the chip follows unless it was set by hand. */
  function chooseKindByIdentifier(next: SourceItemType) {
    if (!kindByHand) chooseKind(next);
  }

  /** The link field: a YouTube link on "Artigo web" turns the chip to Vídeo (D46). */
  function setLink(url: string) {
    set("url", url);
    if (isDirect && kind === "WebArticle" && isYouTubeUrl(url) && url.trim() !== videoDeclined) {
      chooseKind("Video");
      setEvent({ kind: "video", url: url.trim() });
    }
  }

  /** "Voltar a Artigo web": the chip goes back and stays there for this link. */
  function declineVideo(url: string) {
    setVideoDeclined(url);
    chooseKind("WebArticle");
    setEvent(null);
  }

  /** "Buscar esta página" on a note that is one lone link: the composer becomes the link's. */
  function fetchLonePage(url: string) {
    setContent("");
    chooseKind("WebArticle");
    set("url", url);
    if (isYouTubeUrl(url)) {
      chooseKind("Video");
      setEvent({ kind: "video", url });
    }
    void fetchLink(url, isYouTubeUrl(url) ? "Video" : "WebArticle");
    window.requestAnimationFrame(() => fieldEl("compose-url")?.focus());
  }

  // A part inherits from its book instead: "Repetir da anterior" is the note composer's.
  const repeatPlan =
    isDirect && !onCatalogue && !partContext ? carryPlan(kind, values, session.carry) : null;

  /**
   * "Repetir da anterior": the carry values into the empty carry fields; the focus goes to the text,
   * or to the sheet's first field still empty while the sheet is open.
   */
  function repeatPrevious() {
    const source = session.carry;
    if (!repeatPlan || !source) return;
    const plan = repeatPlan;
    setValues((current) => ({ ...current, ...plan.values }));
    setProvenance((current) => ({
      ...current,
      ...Object.fromEntries(plan.fields.map((name) => [name, { source: "manual" as const }]))
    }));
    setRepeated(plan);
    setEvent({
      kind: "repeated",
      title: source.title,
      fields: carryFieldNames(t, plan.fields)
    });
    window.requestAnimationFrame(() => {
      const empty = detailsOpen
        ? details.find((field) => !plan.fields.includes(field.name) && !values[field.name]?.trim())
        : undefined;
      fieldEl(empty ? `compose-${empty.name}` : "compose-text")?.focus();
    });
  }

  function undoRepeat() {
    if (!repeated) return;
    const plan = repeated;
    setValues((current) => undoCarry(current, plan));
    setRepeated(null);
    setEvent(null);
  }

  function onPasted(report: PasteReport) {
    setEvent({ kind: "paste", report });
  }

  /** "Colar como texto simples" / "Converter formatação": the paste's other form, in its place. */
  function otherForm(report: PasteReport) {
    const key = pasteOtherForm(editor.current, report);
    setEvent(key ? { kind: "said", key } : null);
  }

  /** The sheet opens on a fill only where it sits beside the text (it would cover it as a drawer). */
  const sheetBesideText = () => {
    const page = root.current?.closest<HTMLElement>("[data-import-page]");
    return Boolean(page && page.clientWidth >= 57 * 16);
  };

  /** Applies a record against what the form holds now: only the fields still empty (D47). */
  function applyRecord(record: CatalogueRecord) {
    // The ISBN or DOI the person typed is theirs (no globe; Undo keeps it): it goes in first (T242).
    const typed = Object.fromEntries(
      Object.entries(record.typed ?? {}).filter(([name]) => isUnset(name, valuesRef.current[name]))
    );
    const names = emptyFieldsFilled(record.values, { ...valuesRef.current, ...typed });
    const written = Object.fromEntries(names.map((name) => [name, record.values[name]!]));
    setValues((current) => ({
      ...current,
      ...Object.fromEntries(Object.entries(typed).filter(([name]) => isUnset(name, current[name]))),
      ...Object.fromEntries(
        Object.entries(written).filter(([name]) => isUnset(name, current[name]))
      )
    }));
    setProvenance((current) => ({
      ...current,
      ...Object.fromEntries(
        Object.keys(typed).map((name) => [name, { source: "manual" as const }])
      ),
      ...Object.fromEntries(names.map((name) => [name, record.provenance[name]!]))
    }));
    setFromCatalogue((current) => new Set([...current, ...names]));
    if (names.includes("title")) setTitleEdited(true);
    // A record that writes nothing new (the same one again) keeps the undo of the one that did.
    setApplied((current) =>
      names.length === 0 && current
        ? current
        : {
            provider: record.provider,
            written,
            coverBefore: coverAssetId,
            provenanceBefore: provenance,
            alone: record.alone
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
    setEvent(null);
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
    if (untouched.includes("title")) setTitleEdited(false);
    if (!valuesRef.current.title?.trim() || untouched.includes("title")) {
      // V4: back on the entry, a failure from the composer's last save no longer applies.
      setSaveFailure(null);
      setOnCatalogue(true);
    }
  }

  /**
   * Writes what the entry holds into the form's empty fields (its title, a typed ISBN or DOI), each
   * the person's own; returns the values the form now holds.
   */
  function takeEntry(): { values: FormValues; added: string[] } {
    const next = entryCreateValues(lookup.entry, valuesRef.current);
    const added = Object.keys(next).filter((name) => next[name] !== valuesRef.current[name]);
    if (added.length > 0) {
      setValues(next);
      setProvenance((current) => ({
        ...current,
        ...Object.fromEntries(added.map((name) => [name, { source: "manual" as const }]))
      }));
      if (added.includes("title")) setTitleEdited(true);
    }
    return { values: next, added };
  }

  /** "Seguir sem catálogo", or the entry's "Texto do livro inteiro": the composer, at its text. */
  function skipCatalogue() {
    takeEntry();
    setOnCatalogue(false);
    window.requestAnimationFrame(() => fieldEl("compose-text")?.focus());
  }

  /** A link typed in the container entry: the composer of a web article, its page fetched. */
  function openLinkFromEntry(url: string) {
    setOnCatalogue(false);
    setKindByHand(false);
    fetchLonePage(url);
  }

  /**
   * The entry's primary (⌘↵, frames 7a-7g): "Criar livro" / "Criar edição" / "Criar artigo
   * acadêmico" creates the container from what the entry and the chip hold, with no text; it lands
   * on its parts. An identifier with no record still needs a title: the composer opens at it, the
   * identifier kept. An issue waits for its publication's name, the focus in that field.
   */
  function createFromEntry() {
    if (!direct || savingRef.current) return;
    const entry = lookup.entry;
    if (entry.kind === "url") {
      openLinkFromEntry(entry.value);
      return;
    }
    const gate = entryCreateGate(kind, entry, entryCreateValues(entry, valuesRef.current));
    if (!gate.ready) {
      setEntryBlocked(gate.reason);
      if (gate.reason === "title" && entry.kind !== "empty") {
        takeEntry();
        setOnCatalogue(false);
        window.requestAnimationFrame(() => fieldEl("compose-title")?.focus());
      } else if (gate.reason === "publicationTitle")
        window.requestAnimationFrame(() => fieldEl("compose-publicationTitle")?.focus());
      else window.requestAnimationFrame(() => fieldEl("catalogue-entry")?.focus());
      return;
    }
    setEntryBlocked(null);
    const taken = takeEntry();
    void saveDirect("open", taken);
  }

  async function fetchLink(urlOverride?: string, kindOverride?: SourceItemType) {
    const url = (urlOverride ?? values.url ?? "").trim();
    const type = kindOverride ?? kind;
    if (!enrichmentEnabled || !url || !(type === "WebArticle" || type === "Video")) return;
    const token = ++linkToken.current;
    setLinkState("loading");
    setLinkError(null);
    try {
      const preview = await window.app.ingestion.previewUrl({ type, url });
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
      // The page's own title stops the live title: the text below is the page, not a note.
      if (filled.includes("title")) setTitleEdited(true);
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
      if (type === "Video") noteCaptions(preview.transcript);
    } catch (error) {
      if (token !== linkToken.current) return;
      setLinkError(errorMessageKey(error));
      setLinkState("error");
    }
  }

  /** What a video's read says of its captions: refused for now asks to keep a draft (F7). */
  function noteCaptions(transcript: { status: "read" | "none" | "blocked" } | undefined) {
    const status = transcript?.status ?? "read";
    setCaptions(status === "read" ? "idle" : status);
    if (status === "blocked") setCaptionsAsked(true);
  }

  /**
   * "Baixar legenda": the video is read again for its captions alone; the transcript goes under the
   * text (all of the video's text when the text is empty), and nothing else the form holds changes.
   */
  async function fetchCaptions() {
    const url = values.url?.trim();
    if (!enrichmentEnabled || !url || captions === "loading") return;
    setCaptions("loading");
    setLinkError(null);
    try {
      const preview = await window.app.ingestion.previewUrl({ type: "Video", url });
      const transcript = preview.transcript;
      if (transcript?.status === "read" && transcript.text.trim()) {
        setContent((current) =>
          current.trim()
            ? `${current.trimEnd()}\n\n## Transcript\n\n${transcript.text}`
            : preview.markdown
        );
        setCaptions("idle");
        setEvent({ kind: "said", key: "import.composer.captions.fetched" });
      } else noteCaptions(transcript ?? { status: "none" });
    } catch (error) {
      setCaptions("idle");
      setLinkError(errorMessageKey(error));
    }
  }

  async function saveDirect(
    intent: SaveIntent,
    /** The container entry's values (T242): saved as they are, with no text, before React re-renders. */
    fromEntry?: { values: FormValues; added: readonly string[] }
  ) {
    if (!direct || savingRef.current) return;
    if (onCatalogue && !fromEntry) {
      createFromEntry();
      return;
    }
    if (!fromEntry) {
      setAttempted(true);
      if (!ready) return;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveFailure(null);
    draftStore.hold(true);
    let outcome: Awaited<ReturnType<DirectSave["save"]>>;
    try {
      outcome = await direct.save(
        fromEntry
          ? {
              kind,
              values: fromEntry.values,
              provenance: {
                ...provenance,
                ...Object.fromEntries(
                  fromEntry.added.map((name) => [name, { source: "manual" as const }])
                )
              },
              coverAssetId,
              content: "",
              fromCatalogue: [...fromCatalogue]
            }
          : {
              kind,
              values: saveValues,
              provenance,
              coverAssetId,
              content: text,
              fromCatalogue: [...fromCatalogue]
            },
        duplicate && !fromEntry ? duplicate.policy : null,
        container ? "open" : intent
      );
    } catch {
      outcome = { status: "failed", message: "errors.common.unknown" };
    }
    if (outcome.status === "saved" || outcome.status === "left") {
      draftStore.settle();
      return;
    }
    savingRef.current = false;
    draftStore.hold(false);
    if (!mounted.current) return;
    setSaving(false);
    // A refused creation from the entry goes on in the composer, where its band or its reason
    // shows (a source already in the Library: the duplicate's choices).
    if (fromEntry) setOnCatalogue(false);
    if (outcome.status === "duplicate")
      setDuplicate({
        candidate: outcome.candidate,
        policy: "version",
        asked: fromEntry
          ? { title: fromEntry.values.title ?? "", text: "", kind }
          : { title: shownTitle, text, kind }
      });
    else setSaveFailure(outcome.message);
  }

  function proceed() {
    if (isDirect) {
      void saveDirect("open");
      return;
    }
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
  const failureKey = saveFailure ?? failure;
  const status = failureKey
    ? { text: t(failureKey), tone: "warning" as const }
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

  // The count reads the text as it settles: a 1 MB text is not split on every keystroke (D46).
  const counted = isDirect ? settledText : text;
  const words = counted.trim() ? counted.trim().split(/\s+/).length : 0;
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

  const lone = isDirect && kind === "PersonalNote" ? loneLink(content) : null;
  const openButton = (sourceItemId: string) =>
    direct?.onOpenSource ? (
      <Button variant="link" size="sm" onClick={() => direct.onOpenSource?.(sourceItemId)}>
        {t("import.flow.open")}
      </Button>
    ) : null;
  const gateStatus =
    isDirect && attempted && !gate.ready && !onCatalogue
      ? gate.reason === "fields"
        ? t("import.composer.missing", {
            values: {
              fields: gate.missing
                .map((name) => t(fieldLabelKey(name)).toLocaleLowerCase(t.locale))
                .join(t("import.edit.listJoin"))
            }
          })
        : t(
            gate.reason === "parts"
              ? "import.composer.partsIncomplete"
              : "import.composer.textRequired"
          )
      : null;
  const sessionLine = session.last ? (
    <>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {t(session.count === 1 ? "import.composer.sessionOne" : "import.composer.sessionOther", {
          values: { count: session.count, title: session.last.title }
        })}
      </span>
      {openButton(session.last.id)}
    </>
  ) : null;
  const eventLine = ((): ReactNode => {
    if (saving) return t("import.composer.savingStatus");
    if (failureKey) return t(failureKey);
    if (gateStatus) return gateStatus;
    switch (event?.kind) {
      case "restored":
        return (
          <>
            {/* In the primary ink, so a draft brought back is not missed (r3). */}
            <CheckCircle2 aria-hidden="true" />
            <span className="text-foreground">{t("import.composer.draftRestored")}</span>
            <span aria-hidden="true" className="text-foreground">
              ·
            </span>
            <span className="text-foreground">
              {t("import.composer.draftFrom", {
                values: { when: draftWhen(event.savedAt, new Date(), t.locale) }
              })}
            </span>
            <Button variant="link" size="sm" onClick={() => setDiscardAsked(true)}>
              {t("import.composer.discard")}
            </Button>
          </>
        );
      case "notice": {
        const notice = event.notice;
        if (notice.kind === "discarded")
          return (
            <>
              <CheckCircle2 aria-hidden="true" />
              <span>{t("import.composer.discarded")}</span>
            </>
          );
        if (notice.kind === "partSaved")
          // ⌘⇧↵ on a part (frame 3d): "Capítulo 6 salvo · Abrir".
          return (
            <>
              <CheckCircle2 aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {t(savedKeys[partContext?.unit ?? "chapters"], {
                  values: { number: notice.number ?? "", title: notice.title }
                })}
              </span>
              <span aria-hidden="true">·</span>
              {openButton(notice.id)}
            </>
          );
        return (
          <>
            <CheckCircle2 aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {t(
                notice.kind === "kept"
                  ? "import.composer.kept"
                  : notice.note
                    ? "import.composer.savedNote"
                    : "import.composer.savedSource",
                { values: { title: notice.title } }
              )}
            </span>
            {openButton(notice.id)}
          </>
        );
      }
      case "paste": {
        const report = event.report;
        return <PasteStatus t={t} report={report} onOtherForm={() => otherForm(report)} />;
      }
      case "said":
        return t(event.key);
      case "languageOffer": {
        const language = event.language;
        const container = partContext?.container.type ?? "Book";
        return (
          <>
            {event.failed ? (
              <SolidTriangle aria-hidden="true" className="text-warning" />
            ) : (
              <Info aria-hidden="true" />
            )}
            <span
              className="min-w-0 text-foreground [overflow-wrap:anywhere]"
              data-language-offer={event.failed ? "failed" : ""}
            >
              {event.failed ? `${t(languageFailedKeys[container])} ` : null}
              {t(languageOfferKeys[container], {
                values: { language: languageName(language) }
              })}
            </span>
            {part?.onUseLanguage ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void adoptLanguageForBook(language)}
                >
                  {t("import.part.languageUse")}
                </Button>
                <Button variant="ghost" size="sm" onClick={declineLanguageForBook}>
                  {t("import.part.languageNotNow")}
                </Button>
              </>
            ) : null}
          </>
        );
      }
      case "languageUsed":
        return (
          <>
            <CheckCircle2 aria-hidden="true" />
            <span>
              {t("import.part.languageUsed", {
                values: { language: languageName(event.language) }
              })}
            </span>
          </>
        );
      case "repeated":
        return (
          <>
            <CheckCircle2 aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {t("import.composer.repeated", {
                values: { title: event.title, fields: event.fields }
              })}
            </span>
            {repeated ? (
              <Button
                variant="link"
                size="sm"
                aria-label={t("import.composer.undoRepeatName")}
                onClick={undoRepeat}
              >
                {t("import.composer.undo")}
              </Button>
            ) : null}
          </>
        );
      case "video": {
        const url = event.url;
        return (
          <>
            <Film aria-hidden="true" />
            <span>{t("import.composer.videoSwitched")}</span>
            <Button variant="link" size="sm" onClick={() => declineVideo(url)}>
              {t("import.composer.backToArticle")}
            </Button>
          </>
        );
      }
      default:
        break;
    }
    if (applied)
      return (
        <>
          <CheckCircle2 aria-hidden="true" />
          <span>
            {applied.alone
              ? // "Preenchido pelo catálogo: o único registro deste ISBN, da Open Library." (7d, 7f)
                t(filledKey(applied.alone, providerKey), {
                  values: { provider: applied.provider }
                })
              : providerKey
                ? t(`import.catalogue.appliedBy.${providerKey}` as MessageKey)
                : t("import.catalogue.appliedByOther", { values: { provider: applied.provider } })}
          </span>
          <Button variant="link" size="sm" onClick={undoRecord}>
            {t("import.catalogue.undo")}
          </Button>
        </>
      );
    return null;
  })();
  /** Beside an event, the session's count alone: its title and "Abrir" are the event's (B4). */
  const sessionCount = session.last ? (
    <span>
      {t(
        session.count === 1
          ? "import.composer.sessionCountOne"
          : "import.composer.sessionCountOther",
        { values: { count: session.count } }
      )}
    </span>
  ) : null;
  const draftLine =
    draftStore.state.kind === "kept" && draftStore.state.dropped !== undefined ? (
      // The drafts' total was full: the oldest other one went, and the row names it.
      <span className="inline-flex items-center gap-1.5 text-foreground [&>svg]:size-3.5 [&>svg]:text-warning">
        <Info aria-hidden="true" />
        {draftStore.state.dropped.length > 1
          ? t("import.composer.draftDroppedMany", {
              values: { count: draftStore.state.dropped.length }
            })
          : t("import.composer.draftDropped", {
              values: {
                title: draftStore.state.dropped[0] || t("import.composer.untitledDraft")
              }
            })}
      </span>
    ) : draftStore.state.kind === "kept" ? (
      <span className="inline-flex items-center gap-1.5 [&>svg]:size-3.5">
        <FileCheck aria-hidden="true" />
        {t("import.composer.draftKept", {
          values: { time: clockTime(draftStore.state.at, t.locale) }
        })}
      </span>
    ) : draftStore.state.kind === "failed" ? (
      <span className="inline-flex items-center gap-1.5 text-foreground [&>svg]:size-3.5 [&>svg]:text-warning">
        <Info aria-hidden="true" />
        {t("import.composer.draftFailed")}
      </span>
    ) : null;
  const saveLabel = t(
    saving
      ? "import.composer.saving"
      : // A book, an issue or a paper with no text yet is created, with its record only (7c-7g).
        isContainerEntryKind(kind) && !partContext && !text.trim()
        ? createKeys[kind]
        : kind === "PeriodicalIssue"
          ? "import.composer.saveIssue"
          : "import.composer.save"
  );
  const resting = busy || saving || gate.reason === "text";
  // "Salvar" waits for the text: the status row says so until any event line takes its place.
  const textHint =
    isDirect && !onCatalogue && !saving && gate.reason === "text"
      ? t("import.composer.writeToSave")
      : null;
  // A part's save buttons say where each lands (B8): its book, or the next part's composer.
  const nextNumber = partContext && partNumber ? parsePartNumber(partNumber) : null;
  const saveTip = partContext ? t(saveTipKeys[partContext.container.type]) : null;
  const saveNextTip = !partContext
    ? null
    : partContext.unit === "articles"
      ? t(saveNextTipKeys.articles)
      : nextNumber
        ? t(saveNextTipKeys[partContext.unit], {
            values: { number: formatPartNumber({ ...nextNumber, value: nextNumber.value + 1 }) }
          })
        : t(saveNextTipNextKeys[partContext.unit]);

  const directFooter =
    isDirect && direct && !onCatalogue ? (
      <ComposerFooter
        band={
          duplicate ? (
            <DuplicateStrip
              t={t}
              candidate={duplicate.candidate}
              policy={duplicate.policy}
              onPolicy={(policy) =>
                setDuplicate((current) => (current ? { ...current, policy } : current))
              }
              onBack={() => {
                setDuplicate(null);
                fieldEl("compose-text")?.focus();
              }}
              onSubmit={(intent) => void saveDirect(intent)}
            />
          ) : null
        }
        event={eventLine ?? textHint ?? sessionLine}
        eventTone={!saving && (failureKey || gateStatus) ? "warning" : "neutral"}
        aside={
          (eventLine ?? textHint) && sessionCount ? (
            <>
              {sessionCount}
              {draftLine}
            </>
          ) : (
            draftLine
          )
        }
        start={
          <>
            {direct.modeChip}
            {/* The caption keeps two lines in the options sheet; here it centres on the chip. */}
            <div className="contents [&_[data-cost]]:min-h-0">{direct.estimate(settledText)}</div>
          </>
        }
        // A part prints its keys on its buttons only (T237's frames 3a-3g dropped the hint).
        hint={
          partContext
            ? undefined
            : t(container ? "import.composer.keyHintSingle" : "import.composer.keyHint")
        }
        actions={
          <>
            {container ? null : (
              <SaveTip label={saveNextTip}>
                <Button
                  variant="secondary"
                  disabled={resting}
                  data-composer-save="another"
                  aria-keyshortcuts="Meta+Shift+Enter"
                  onClick={() => void saveDirect("another")}
                >
                  {t(partContext ? saveNextKeys[partContext.unit] : "import.composer.saveAnother")}
                  <Kbd>⌘⇧↵</Kbd>
                </Button>
              </SaveTip>
            )}
            {canKeepDraft ? (
              // F7: the manual source stays a draft, listed under "Novo livro" and in the Library.
              <Button
                variant="secondary"
                disabled={busy || saving || !dirty}
                data-composer-save="draft"
                onClick={() => {
                  if (draftStore.keep()) direct.onKeepDraft?.();
                }}
              >
                {t("import.composer.keepDraft")}
              </Button>
            ) : null}
            <SaveTip label={saveTip}>
              <FooterPrimary disabled={resting} onClick={() => void saveDirect("open")}>
                {saveLabel}
              </FooterPrimary>
            </SaveTip>
          </>
        }
      />
    ) : null;

  /**
   * A kind's required fields beside its chip ("Nome da publicação" for an issue); at the container
   * entry (the catalogue page, its only other place) the label says it is required in words (I1:
   * "Nome da publicação (obrigatório)").
   */
  const requiredMarked = onCatalogue && isDirect;
  const requiredView = required.map((name) => {
    const field = detailFields(kind).find((item) => item.name === name)!;
    return (
      <span key={name} className="inline-flex items-center gap-2" data-field={`compose-${name}`}>
        <label
          htmlFor={idOf(`compose-${name}`)}
          className="shrink-0 whitespace-nowrap text-sm text-secondary-foreground"
        >
          {requiredMarked
            ? t("import.container.requiredLabel", { values: { field: t(fieldLabelKey(name)) } })
            : t(fieldLabelKey(name))}
        </label>
        <FieldControl
          t={t}
          field={field}
          id={idOf(`compose-${name}`)}
          value={values[name] ?? ""}
          onChange={(value) => {
            set(name, value);
            setEntryBlocked(null);
          }}
          disabled={locked}
        />
      </span>
    );
  });

  // The container entry (T242, frames 7a-7g): the chip of the three container kinds under the
  // entry, an issue's publication beside it, the fold into the text, and "Criar livro ⌘↵".
  const entryKind = isContainerEntryKind(kind) ? kind : "Book";
  const entryEmpty = lookup.entry.kind === "empty" && !values.title?.trim();
  const entryGate = entryCreateGate(kind, lookup.entry, entryCreateValues(lookup.entry, values));
  const entryChips = (
    <div className="grid justify-items-start gap-1.5">
      <MetaLine>
        <KindChip
          t={t}
          kind={kind}
          onKind={chooseKindByHand}
          disabled={locked}
          kinds={containerEntryKinds}
        />
        {requiredView}
      </MetaLine>
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2.5"
        data-entry-text=""
        disabled={locked}
        onClick={skipCatalogue}
      >
        <ChevronRight aria-hidden="true" />
        <span className="font-semibold text-foreground">{t(wholeTextKeys[entryKind])}</span>
        <span className="font-normal text-secondary-foreground">
          {t("import.container.optional")}
        </span>
      </Button>
    </div>
  );
  // H3: an issue with its publication blank cannot be created: the button is unavailable and the
  // reason sits beside it from the start (its field is on screen, beside the chip).
  const publicationMissing =
    !entryEmpty && !entryGate.ready && entryGate.reason === "publicationTitle";
  // I1: an issue's missing publication is said beside the button it holds back (as the bulk's
  // reason is), not in a strip above the footer; a save failure keeps its own line above (Q5: both
  // show, and the button names both).
  const entryWhy = publicationMissing ? t(gateKeys.publicationTitle) : null;
  const entryStatus =
    saveFailure && !saving
      ? t(saveFailure)
      : entryBlocked &&
          !entryGate.ready &&
          entryGate.reason === entryBlocked &&
          !(publicationMissing && entryBlocked === "publicationTitle")
        ? t(gateKeys[entryBlocked])
        : null;
  const entryStatusWarns = Boolean((saveFailure && !saving) || entryBlocked);
  const entryResults = lookup.state === "results";
  const id = useId();
  const escapeCancels = Boolean(onCatalogue && onCancel && !locked && !detailsOpen && !busy);
  const entryFooter =
    isDirect && direct && onCatalogue ? (
      <ImportFooter
        {...(entryStatus
          ? {
              status: <span id={`${id}-entry-status`}>{entryStatus}</span>,
              statusTone: entryStatusWarns ? ("warning" as const) : ("neutral" as const)
            }
          : {})}
        note={t(
          entryResults
            ? nextAfterKeys[entryKind]
            : entryEmpty
              ? "import.container.next.empty"
              : nextKeys[entryKind]
        )}
        actions={
          <>
            {entryWhy ? (
              <span
                id={`${id}-entry-why`}
                data-entry-blocked=""
                className="flex max-w-[15rem] items-start gap-1.5 text-sm text-foreground [text-wrap:pretty]"
              >
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
                {entryWhy}
              </span>
            ) : null}
            {onCancel ? (
              <Button variant="secondary" disabled={locked} data-entry-cancel="" onClick={onCancel}>
                {t("shell.actions.cancel")}
                <Kbd aria-hidden="true">Esc</Kbd>
              </Button>
            ) : null}
            <Button
              variant={entryResults ? "secondary" : "primary"}
              unavailable={entryEmpty || publicationMissing}
              busy={saving}
              data-entry-create=""
              {...(publicationMissing
                ? {
                    "aria-describedby": [
                      entryStatus ? `${id}-entry-status` : null,
                      `${id}-entry-why`
                    ]
                      .filter(Boolean)
                      .join(" ")
                  }
                : {})}
              aria-keyshortcuts="Meta+Enter"
              onClick={createFromEntry}
            >
              {t(saving ? "import.container.creating" : createKeys[entryKind])}
              <Kbd
                {...(entryResults || entryEmpty || publicationMissing || saving
                  ? {}
                  : { tone: "on-solid" as const })}
              >
                ⌘↵
              </Kbd>
            </Button>
          </>
        }
      />
    ) : null;

  const footer =
    directFooter ??
    entryFooter ??
    (onCatalogue ? (
      <ImportFooter
        // T243: the catalogue step's buttons keep to the column they act on.
        column="max-w-[37.5rem]"
        note={t(lookup.state === "results" ? "import.catalogue.next" : "import.catalogue.nextNone")}
        actions={
          <>
            {onCancel ? (
              <Button variant="secondary" disabled={busy} onClick={onCancel}>
                {t("shell.actions.cancel")}
                <Kbd aria-hidden="true">Esc</Kbd>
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
                    <Button variant="link" size="sm" onClick={undoRecord}>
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
    ));

  const numbered = partContext && partContext.unit !== "articles" ? partContext.unit : null;
  // Each proposed value carries its own mark right after it (B3), until it is edited.
  const pagesMark =
    partContext?.pages && values.pageStart === partContext.values.pageStart
      ? partContext.pages === "plan"
        ? {
            label: t("import.part.fromPlan"),
            hint: t(planPagesHintKeys[partContext.container.type])
          }
        : {
            label: t("import.part.suggested"),
            hint: t(suggestedHintKeys[partContext.container.type])
          }
      : null;
  const proposedNumber = numberField ? (partContext?.values[numberField] ?? "") : "";
  const numberMark =
    partContext && proposedNumber && partNumber === proposedNumber
      ? {
          label: t("import.part.suggested"),
          hint: t(suggestedHintKeys[partContext.container.type])
        }
      : null;
  const titleMark =
    partContext && partTitled?.source === "plan"
      ? {
          label: t("import.part.fromPlan"),
          hint: t(planTitleHintKeys[partContext.container.type])
        }
      : null;
  const titleTag = partTitled?.source === "text" ? t("import.composer.titleLive") : null;
  const inheritedLine = partContext
    ? inheritedSummary(
        t,
        partContext.inherited.filter((name) => inheritedNow.has(name)),
        values
      )
    : "";
  const creatorsField = detailFields(kind).find((field) => field.name === "creators");
  /** The part's chip row (frames 3a, 3g): its kind, number and pages, what the book gives. */
  const partMeta = partContext ? (
    <MetaLine>
      <LockedKindChip
        t={t}
        kind={kind}
        {...(partContext.unit === "articles" ? { label: t("import.part.article") } : {})}
      />
      {/* The number and the pages wrap as one: on the kind's row when it has room, else together
          on the next; apart only when they alone do not fit (T239 r3). */}
      <span
        data-part-numbers=""
        className="inline-flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2"
      >
        {numbered && numberField ? (
          <span className="inline-flex items-center gap-2">
            <label
              htmlFor={idOf("part-number")}
              className="shrink-0 whitespace-nowrap text-sm text-secondary-foreground"
            >
              {compact ? t("import.part.numberShort") : t(numberLabelKeys[numbered])}
            </label>
            <span className="w-16 shrink-0">
              <Input
                id={idOf("part-number")}
                data-field="part-number"
                value={partNumber}
                disabled={locked}
                aria-label={t(numberNameKeys[numbered], { values: { number: partNumber } })}
                {...(numberMark ? { "aria-describedby": idOf("part-number-mark") } : {})}
                className="tabular-nums"
                onChange={(event) => set(numberField, event.target.value)}
              />
            </span>
            {numberMark ? <PartMark id={idOf("part-number-mark")} {...numberMark} /> : null}
          </span>
        ) : null}
        <span
          role="group"
          aria-labelledby={idOf("part-pages")}
          className="inline-flex items-center gap-2"
        >
          <span id={idOf("part-pages")} className="shrink-0 whitespace-nowrap text-sm">
            {t("import.part.pages")}
          </span>
          <span className="w-16 shrink-0">
            <Input
              id={idOf("part-pageStart")}
              data-field="part-pageStart"
              value={values.pageStart ?? ""}
              disabled={locked}
              inputMode="numeric"
              aria-label={t("import.part.pageStart")}
              {...(pagesMark ? { "aria-describedby": idOf("part-pages-mark") } : {})}
              className="tabular-nums"
              onChange={(event) => set("pageStart", event.target.value)}
            />
          </span>
          <span aria-hidden="true">–</span>
          <span className="w-16 shrink-0">
            <Input
              id={idOf("part-pageEnd")}
              data-field="part-pageEnd"
              value={values.pageEnd ?? ""}
              disabled={locked}
              inputMode="numeric"
              aria-label={t("import.part.pageEnd")}
              className="tabular-nums"
              onChange={(event) => set("pageEnd", event.target.value)}
            />
          </span>
          {pagesMark ? <PartMark id={idOf("part-pages-mark")} {...pagesMark} /> : null}
        </span>
      </span>
      {partContext.unit === "articles" && creatorsField ? (
        // An issue's article does not inherit its authors (D47, frame 3g): they sit in the row.
        <span className="inline-flex min-w-0 items-center gap-2">
          <label
            htmlFor={idOf("part-creators")}
            className="shrink-0 whitespace-nowrap text-sm text-secondary-foreground"
          >
            {t(fieldLabelKey("creators"))}
          </label>
          <span className="w-56 max-w-full" data-field="part-creators">
            <FieldControl
              t={t}
              field={creatorsField}
              id={idOf("part-creators")}
              value={values.creators ?? ""}
              onChange={(value) => set("creators", value)}
              disabled={locked}
            />
          </span>
        </span>
      ) : null}
      {languageDetected && values.language && values.language !== "und" ? (
        <span className="inline-flex items-center gap-2">
          <span>{t("import.part.languageChip")}</span>
          <span className="text-foreground">
            {getLanguageDisplayName(t.locale, values.language)}
          </span>
          <PartTag>{t("import.part.detected")}</PartTag>
        </span>
      ) : null}
      {partContext.truncated ? (
        // Past the parts read (D47): no number is proposed, and the line says to check it.
        <p
          className="m-0 inline-flex basis-full items-start gap-1.5 text-foreground [&>svg]:mt-0.5 [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-warning"
          data-part-over-cap=""
        >
          <SolidTriangle aria-hidden="true" />
          <span>
            {t(overCapKeys[partContext.container.type], {
              values: { count: partsReadLimit.toLocaleString(t.locale) }
            })}
          </span>
        </p>
      ) : null}
      {/* "Detalhes" and what the book gives start their own line, "Alterar" kept beside them. */}
      <span className="flex min-w-0 basis-full flex-wrap items-center gap-x-1">
        <Button
          variant="ghost"
          aria-expanded={detailsOpen}
          className={cn(
            "whitespace-normal text-left text-sm",
            detailsOpen && "bg-accent-soft text-accent"
          )}
          onClick={() => setDetailsOpen(!detailsOpen)}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn("transition-transform", !detailsOpen && "-rotate-90")}
          />
          {t("import.form.details")}
          {detailsOpen ? null : (
            <span className={inheritedLine ? "text-foreground" : "text-secondary-foreground"}>
              {inheritedLine
                ? t("import.part.inheritedSummary", {
                    values: {
                      group: t(inheritedKeys[partContext.container.type]),
                      values: inheritedLine
                    }
                  })
                : t("import.composer.detailsHint")}
            </span>
          )}
        </Button>
        {!detailsOpen && inheritedLine ? (
          <Tooltip label={t(changeTipKeys[partContext.unit])}>
            <Button variant="link" size="sm" onClick={() => setDetailsOpen(true)}>
              {t("import.part.change")}
            </Button>
          </Tooltip>
        ) : null}
      </span>
    </MetaLine>
  ) : null;
  const sibling = partContext && !saving ? siblingWithTitle(partContext, shownTitle) : null;
  const planned = partContext?.plannedTitle ?? null;
  /** "Já existe um capítulo com este título neste livro" (frame 3c), said before saving. */
  const siblingBand =
    partContext && sibling ? (
      <SiblingBand
        t={t}
        unit={partContext.unit}
        title={sibling.title}
        onOpen={part?.onOpenSibling ? () => part.onOpenSibling?.(sibling.id) : undefined}
        onUsePlanTitle={
          planned && planned !== shownTitle && !siblingWithTitle(partContext, planned)
            ? () => {
                set("title", planned);
                setTitleEdited(true);
                // The band and its button leave: the focus goes to this composer's title.
                window.requestAnimationFrame(() => fieldEl("compose-title")?.focus());
              }
            : undefined
        }
      />
    ) : null;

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
            t(isDirect ? "import.composer.detailsScopeDirect" : "import.composer.detailsScope")
          )
        }
        labelledBy={idOf("compose-details")}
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
        {isDirect && !partContext ? (
          <RepeatAction
            t={t}
            plan={repeatPlan}
            source={session.carry}
            place="sheet"
            onRepeat={repeatPrevious}
          />
        ) : null}
        {partContext ? (
          // A part's sheet (frame 3b): what the book gives, marked, then the part's own fields.
          <div className="grid gap-5">
            {partInheritable.length > 0 ? (
              <section
                aria-labelledby={idOf("part-inherited")}
                data-part-group="inherited"
                className="grid gap-2.5"
              >
                <SectionLabel id={idOf("part-inherited")}>
                  {t(inheritedKeys[partContext.container.type])}
                </SectionLabel>
                <FieldGrid
                  t={t}
                  idPrefix={idOf("compose")}
                  fieldPrefix="compose"
                  fields={partInheritable}
                  values={values}
                  onChange={set}
                  inherited={inheritedNow}
                  inheritedLabel={t(inheritedMarkKeys[partContext.container.type])}
                  disabled={locked}
                  labelColumn="fixed"
                />
              </section>
            ) : null}
            <section
              aria-labelledby={idOf("part-own")}
              data-part-group="own"
              className="grid gap-2.5"
            >
              <SectionLabel id={idOf("part-own")}>{t(ownKeys[partContext.unit])}</SectionLabel>
              <FieldGrid
                t={t}
                idPrefix={idOf("compose")}
                fieldPrefix="compose"
                fields={partOwn}
                values={values}
                onChange={set}
                disabled={locked}
                labelColumn="fixed"
              />
            </section>
          </div>
        ) : (
          <FieldGrid
            t={t}
            idPrefix={idOf("compose")}
            fieldPrefix="compose"
            fields={details}
            values={values}
            onChange={set}
            fromCatalogue={fromCatalogue}
            disabled={locked}
          />
        )}
      </SideSheet>
    ) : null;

  return (
    <ImportPageFrame
      surface="import-compose"
      sheet={sheet}
      footer={footer}
      onSubmit={proceed}
      {...(isDirect && !container ? { onSubmitAnother: () => void saveDirect("another") } : {})}
      onKeyDown={(event) => {
        // H4: the catalogue's and the entry's "Cancelar" print "Esc", so Esc cancels there (a sheet
        // or a menu above takes it first).
        if (event.key !== "Escape" || event.defaultPrevented || !escapeCancels) return;
        event.preventDefault();
        onCancel?.();
      }}
    >
      <div ref={root}>
        <PageGrid
          main={
            <div className="grid gap-3">
              <PlaceLine
                // The line says where the item goes in the tree: the place glyph the other pages use.
                icon={
                  isFile ? (
                    <FileText aria-hidden="true" />
                  ) : partContext ? (
                    <BookOpen aria-hidden="true" />
                  ) : (
                    <Network aria-hidden="true" />
                  )
                }
              >
                {partContext ? (
                  // "Capítulo 6 de Uma breve história do tempo" (frame 3a): the part and its book.
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    {partPlace(t, partContext, partNumber)}
                  </span>
                ) : isFile ? (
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
                  idScope={scope}
                  enabled={enrichmentEnabled}
                  sourceType={kind}
                  onKind={chooseKindByIdentifier}
                  onRecord={applyRecord}
                  onState={(state, entry) => {
                    setLookup({ state, entry });
                    if (entry.kind !== lookup.entry.kind) setEntryBlocked(null);
                  }}
                  kindHeld={identifierHeld({
                    current: kind,
                    entry: lookup.entry,
                    byHand: kindByHand
                  })}
                  {...(isDirect
                    ? {
                        belowEntry: entryChips,
                        onLink: openLinkFromEntry,
                        createKey: recordCreateKeys[entryKind]
                      }
                    : {})}
                  {...(onOpenSettings ? { onOpenSettings } : {})}
                  {...(initialCatalogueEntry ? { initialEntry: initialCatalogueEntry } : {})}
                />
              ) : null}
              {onCatalogue && isDirect && direct?.onContinueDraft && entryEmpty ? (
                // F7: the kept manual drafts, under the empty entry, to continue one instead.
                <EntryDrafts
                  t={t}
                  except={direct.draftKey ?? null}
                  onContinue={direct.onContinueDraft}
                />
              ) : null}
              {onCatalogue ? null : (
                <>
                  <label htmlFor={idOf("compose-title")} className="sr-only">
                    {t("import.metadataFields.title")}
                  </label>
                  <div className="flex min-w-0 items-center gap-3">
                    <input
                      id={idOf("compose-title")}
                      data-field="compose-title"
                      value={isDirect ? shownTitle : (values.title ?? "")}
                      readOnly={saving}
                      required
                      placeholder={t(
                        container && !isFile
                          ? "import.composer.titlePlaceholderSource"
                          : "import.composer.titlePlaceholder"
                      )}
                      aria-invalid={
                        (attempted && !(isDirect ? shownTitle : values.title)?.trim()) || undefined
                      }
                      {...(titleMark && shownTitle
                        ? { "aria-describedby": idOf("part-title-mark") }
                        : {})}
                      onChange={(event) => {
                        if (savingRef.current) return;
                        set("title", event.target.value);
                        // Emptied, the title follows the first line again.
                        if (isDirect) setTitleEdited(event.target.value.trim() !== "");
                      }}
                      className={cn(
                        "min-w-0 border-0 border-b border-transparent bg-transparent pb-1 font-reading",
                        "text-2xl font-semibold leading-snug text-foreground outline-none placeholder:text-muted-foreground hover:border-border focus-visible:border-accent",
                        // A marked title is as wide as its text, so the mark sits right after it.
                        partContext && (titleMark || titleTag) && shownTitle
                          ? "max-w-full [field-sizing:content]"
                          : "w-full"
                      )}
                    />
                    {/* A part says where its title comes from right after it: its text or the plan. */}
                    {partContext && titleMark && shownTitle ? (
                      <PartMark id={idOf("part-title-mark")} {...titleMark} />
                    ) : partContext && titleTag && shownTitle ? (
                      <span className="shrink-0">
                        <PartTag>{titleTag}</PartTag>
                      </span>
                    ) : null}
                  </div>
                  {partContext ? (
                    partMeta
                  ) : (
                    <MetaLine>
                      <KindChip
                        t={t}
                        kind={kind}
                        onKind={chooseKindByHand}
                        disabled={locked}
                        {...(isFile ? { kinds: fileKinds } : {})}
                      />
                      {requiredView}
                      {titleLive && shownTitle ? (
                        // What the chip means, on hover and on focus, and to a screen reader (B7).
                        <Tooltip
                          label={t("import.composer.titleLiveHint")}
                          portal={direct?.portal ?? true}
                        >
                          <span
                            tabIndex={0}
                            aria-describedby={idOf("compose-title-live-hint")}
                            className="focus-ring inline-flex rounded-full"
                          >
                            <QuietTag>{t("import.composer.titleLive")}</QuietTag>
                            <span id={idOf("compose-title-live-hint")} className="sr-only">
                              {t("import.composer.titleLiveHint")}
                            </span>
                          </span>
                        </Tooltip>
                      ) : null}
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
                      {isDirect && !detailsOpen ? (
                        <RepeatAction
                          t={t}
                          plan={repeatPlan}
                          source={session.carry}
                          place="meta"
                          onRepeat={repeatPrevious}
                        />
                      ) : null}
                    </MetaLine>
                  )}
                  {siblingBand}
                </>
              )}

              {!onCatalogue && link ? (
                <div className="grid gap-1.5">
                  <label
                    htmlFor={idOf("compose-url")}
                    className="text-sm text-secondary-foreground"
                  >
                    {t("import.composer.link")}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative min-w-0 flex-1">
                      <Link2
                        aria-hidden="true"
                        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-secondary-foreground"
                      />
                      <Input
                        id={idOf("compose-url")}
                        data-field="compose-url"
                        value={values.url ?? ""}
                        readOnly={saving}
                        placeholder="https://"
                        className="h-9 pl-9 text-sm"
                        onChange={(event) => setLink(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
                            event.preventDefault();
                            if (enrichmentEnabled) void fetchLink();
                            else fieldEl("compose-text")?.focus();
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
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <p
                      className={cn(
                        "m-0 text-xs",
                        captions === "blocked" ? "text-warning" : "text-secondary-foreground"
                      )}
                      data-captions={captions === "idle" ? undefined : captions}
                    >
                      {enrichmentEnabled
                        ? t(
                            captions === "blocked"
                              ? "import.composer.captions.blocked"
                              : captions === "none"
                                ? "import.composer.captions.none"
                                : linkState === "fetched"
                                  ? "import.composer.fetched"
                                  : "import.composer.fetchHint"
                          )
                        : t("import.composer.fetchOff")}
                    </p>
                    {captionsMissing ? (
                      <Button
                        variant="link"
                        size="sm"
                        data-composer-captions="fetch"
                        disabled={busy || saving || captions === "loading"}
                        onClick={() => void fetchCaptions()}
                      >
                        {captions === "loading" ? (
                          <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />
                        ) : (
                          <Captions aria-hidden="true" />
                        )}
                        {t(
                          captions === "loading"
                            ? "import.composer.captions.fetching"
                            : "import.composer.captions.fetch"
                        )}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {!onCatalogue &&
              !applied &&
              !isFile &&
              // No lookup on a part's title (D47): its details come from its book.
              !partContext &&
              supportsEnrichment(kind) &&
              (initialFocus !== "catalogue" || !enrichmentEnabled) ? (
                <CatalogueBlock
                  t={t}
                  idScope={scope}
                  enabled={enrichmentEnabled}
                  sourceType={kind}
                  onKind={chooseKindByIdentifier}
                  onRecord={applyRecord}
                  onState={(state, entry) => setLookup({ state, entry })}
                  kindHeld={identifierHeld({
                    current: kind,
                    entry: lookup.entry,
                    byHand: kindByHand
                  })}
                  {...(onOpenSettings ? { onOpenSettings } : {})}
                  {...(initialCatalogueEntry ? { initialEntry: initialCatalogueEntry } : {})}
                />
              ) : null}

              {onCatalogue ? null : isFile ? (
                <section aria-labelledby={idOf("compose-preview")} className="mt-2 grid gap-2">
                  <h2
                    id={idOf("compose-preview")}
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
                  {container && !partsMode && content.trim() ? (
                    // What "Documento único" does with the text, under the switch that chose it.
                    <p className="-mt-1 text-xs text-secondary-foreground">
                      {t("import.composer.containerHint")}
                    </p>
                  ) : null}
                  {partsMode ? (
                    // A save in flight leaves the parts as they are (a disabled fieldset).
                    <fieldset disabled={saving} className="m-0 min-w-0 border-0 p-0">
                      <PartsEditor
                        t={t}
                        parts={parts}
                        onParts={setParts}
                        unit={unitLabel}
                        idScope={scope}
                      />
                    </fieldset>
                  ) : (
                    <div
                      onBlur={() => {
                        if (!isDirect && !values.title?.trim() && content.trim())
                          set("title", suggestSourceTitle(content));
                      }}
                    >
                      <ImportTextEditor
                        id={idOf("compose-text")}
                        field="compose-text"
                        t={t}
                        label={t(container ? "import.composer.wholeText" : "import.composer.text")}
                        value={content}
                        onChange={(next) => {
                          if (!savingRef.current) setContent(next);
                        }}
                        readOnly={saving}
                        required={!container}
                        convertPaste={isDirect}
                        handle={editor}
                        {...(isDirect ? { onPasted } : {})}
                        placeholder={t(
                          container
                            ? (`import.composer.textPlaceholder.${unitLabel}` as MessageKey)
                            : "import.composer.textPlaceholderNote"
                        )}
                        after={
                          container && !content.trim() ? (
                            // The box spans the text box's own edges (6 px past the text's column).
                            <p className="-mx-1.5 my-0 flex items-start gap-2 rounded-lg bg-soft px-3 py-2.5 text-sm text-secondary-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
                              <Info aria-hidden="true" />
                              {t(`import.composer.noTextOk.${unitLabel}` as MessageKey)}
                            </p>
                          ) : lone ? (
                            <p className="m-0 flex flex-wrap items-center gap-x-2 text-sm text-secondary-foreground [&>svg]:size-4 [&>svg]:shrink-0">
                              <Link2 aria-hidden="true" />
                              <span>{t("import.composer.loneLink")}</span>
                              <Button variant="link" size="sm" onClick={() => fetchLonePage(lone)}>
                                {t("import.composer.fetchThisPage")}
                              </Button>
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
      {isDirect ? (
        <ConfirmDialog
          t={t}
          open={captionsAsked}
          onOpenChange={(open) => !open && setCaptionsAsked(false)}
          title={t("import.composer.captions.blockedTitle")}
          description={t(
            canKeepDraft
              ? "import.composer.captions.blockedBody"
              : "import.composer.captions.blockedBodyLater"
          )}
          confirmLabel={t(
            canKeepDraft ? "import.composer.keepDraft" : "import.composer.captions.understood"
          )}
          cancelLabel={t("import.composer.captions.continueWithout")}
          portal={direct?.portal ?? true}
          onConfirm={() => {
            // F7: kept as a draft, the video's captions are asked again from it ("Baixar legenda").
            if (canKeepDraft && draftStore.keep()) direct?.onKeepDraft?.();
            return null;
          }}
        />
      ) : null}
      {isDirect ? (
        <ConfirmDialog
          t={t}
          open={discardAsked}
          onOpenChange={(open) => !open && setDiscardAsked(false)}
          title={t("import.composer.discardTitle")}
          description={t("import.composer.discardBody")}
          confirmLabel={t("import.composer.discard")}
          // The card's words: "Manter" is the way out (and the first focus of a danger question).
          cancelLabel={t("import.composer.discardKeep")}
          danger
          portal={direct?.portal ?? true}
          onConfirm={() => {
            draftStore.settle();
            direct?.onDiscardDraft();
            return null;
          }}
        />
      ) : null}
    </ImportPageFrame>
  );
}

/** A part's save button with the tooltip that says where it lands (B8); a note's has none. */
function SaveTip({ label, children }: { label: string | null; children: ReactElement }) {
  if (!label) return children;
  // The span carries the tooltip, so a disabled button still says where it would land.
  return (
    <Tooltip label={label}>
      <span className="inline-flex">{children}</span>
    </Tooltip>
  );
}
