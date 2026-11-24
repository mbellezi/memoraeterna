import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import { flushSync } from "react-dom";
import {
  AlertTriangle,
  Ban,
  Check,
  ClipboardPaste,
  Copy,
  FileText,
  Info,
  LoaderCircle
} from "lucide-react";
import type { ContentsPlanEntry } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { importChunkBasis } from "../../../../components/onboarding/import-estimate";
import { NoteLeaveDialog, type LeaveCopy } from "../../../../components/note-page/NoteLeaveDialog";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Kbd } from "../../../../components/ui/kbd";
import { RadioGroup } from "../../../../components/ui/radio-group";
import { Textarea } from "../../../../components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { cn } from "../../../../lib/cn";
import { useWriterRoute } from "../../../../lib/writer-route";
import { modeCopy, planOfMode, type ImportMode } from "../../../add/add-model";
import { AddFlowContext } from "../../../add/use-add-flow";
import type { WorkbenchRow } from "../../source/parts/parts-model";
import type { WorkbenchContainer } from "../../source/parts/workbench-controller";
import type { PartContainer } from "../composer/part-context";
import { partKindOf, type PartUnit, type SiblingPart } from "../composer/part-rules";
import { ImportEstimate } from "../ImportEstimate";
import { useImportOptions } from "../import-options";
import {
  listSpaceProps,
  RowsBelowCue,
  showAboveFooter,
  useRowsBelow,
  wholeOrBelowFooter
} from "../../source/parts/rows-below";
import {
  anchoredOn,
  answerRow as answerOn,
  atNewSplit,
  bulkRows,
  chooseNumbers,
  joinLeadTo,
  leadApart,
  leadInput,
  leadOf,
  rowKeyOf,
  noChoices,
  releasedBy,
  settleLead,
  bulkTally,
  duplicateOf,
  duplicateScope,
  findDuplicates,
  freedNumbers,
  isLeftOut,
  isOpen,
  isSkipped,
  saveBulk,
  titleKey,
  type BulkRow,
  type ChosenNumbers,
  type DuplicateAnswer,
  type FrozenAnswer,
  type PasteChoices,
  type RowDuplicate,
  type LibraryDuplicate,
  type RowStatus
} from "./bulk-model";
import { registerPasteStore, type KeptRow } from "../../source/parts/paste-sessions";
import { countTextWords, splitByHeadings } from "./heading-split";

/**
 * "Colar vários capítulos" (D47 A3, frames 6a and 6b), in the parts tab's place: paste a text, see
 * it cut at its headings into the parts that will be created (numbers, titles, words, pages), join
 * the text before the first heading to the first part to create or leave it out, see what creating
 * costs (C4), and "Criar N capítulos" saves them under the container. ⌘↵ in the text opens the
 * preview; only the preview creates (C10). A number already held stops "Criar" until changed (C12).
 * A text already in the Library (or repeated in the paste) is found when the preview opens and said
 * on its row with two choices, "Criar aqui mesmo assim" (the default) or "Não criar" (K1); nothing
 * stops mid-run for it. A partial save keeps
 * every row where it is, with its number frozen (C6), and "Tentar de novo" sends only the rest. The
 * session is kept per container while the window lives; "Descartar esta colagem" ends it.
 */

export interface BulkSeed {
  /** Screens only: the text as if pasted (the screens tool types no text). */
  text: string;
  joinLead?: boolean;
  /** Screens only: row states by row index, as a partial failure leaves them. */
  statuses?: Readonly<Record<number, RowStatus>>;
  /** Screens only: the parts tab opens on the paste once its list is read. */
  open?: boolean;
}

/** Screens and DOM tests only: what the paste opens with, given around the screen's page. */
export const BulkSeedContext = createContext<BulkSeed | null>(null);

interface Session {
  text: string;
  level: number | null;
  statuses: Record<string, RowStatus>;
  /** The numbers as the first attempt sent them (C6). */
  frozen: Record<string, string>;
  /**
   * A first attempt started on this text (Z1): set before it sends a row, for every kind (a kind
   * with no number field freezes no number), and the one condition that stops choosing again.
   */
  tried: boolean;
  typed: Record<number, string>;
  /** The numbers the app chose when the preview was built from this text (N1). */
  chosen: Chosen | null;
  /** What the preview found in the Library per row key (K1). */
  found: Record<string, LibraryDuplicate | null>;
  /**
   * The person's answers, the released ones and the lead's join (T243 V1): one value the model
   * reads and changes (`answerRow`, `settleLead`, `leadOf`), held here only.
   */
  choices: PasteChoices;
  /**
   * After an attempt, the rows still to create (number and title): what the parts tab says of a
   * paste kept half done (T243 R5), with the way back in.
   */
  left: KeptRow[];
}

/**
 * The app's numbers for one text (T242 N1): chosen once from the text, the plan and the written
 * parts, then kept, so only the person's typing on a row changes that row. A new text, or another
 * heading level (another split), chooses again.
 */
interface Chosen {
  text: string;
  level: number | null;
  /** The plan the choice was made from (X1 b): another plan, before any attempt, chooses again. */
  plan: string;
  numbers: ChosenNumbers;
}

/** A plan as the choice reads it: its rows' numbers, titles and pages, in order. */
const planSignature = (entries: readonly ContentsPlanEntry[] | null) =>
  JSON.stringify((entries ?? []).map((row) => [row.number ?? null, row.title, row.pages ?? null]));

/** The paste per container while the window lives (its rows' states included). */
const sessions = new Map<string, Session>();

const byUnit = (base: string, unit: PartUnit) => `${base}.${unit}` as MessageKey;

const leaveCopy: LeaveCopy = {
  title: "import.bulk.leave.title",
  description: "import.bulk.leave.description",
  keep: "import.bulk.leave.keep",
  discard: "import.bulk.leave.discard"
};
const discardCopy: LeaveCopy = {
  title: "import.bulk.discard.title",
  // W5: replaced by the unit's sentence naming what would be lost.
  description: "import.bulk.discard.lostOne.chapters",
  keep: "import.bulk.leave.keep",
  discard: "import.bulk.discard.confirm"
};

// L2: a paste nothing saved asks before the page drops it (a close, Back), as Esc does (C11); a
// partial save keeps its rows for "Tentar de novo" and closes without asking, as `leave` does.
registerPasteStore({
  unsaved: (containerId) => {
    const kept = sessions.get(containerId);
    return Boolean(
      kept?.text.trim() && !Object.values(kept.statuses).some((status) => status.kind !== "pending")
    );
  },
  drop: (containerId) => sessions.delete(containerId),
  left: (containerId) => sessions.get(containerId)?.left ?? [],
  copy: leaveCopy
});

/**
 * The two answers on a duplicate (K1b): creating here destroys nothing, so it is the default; the bulk
 * never offers "Atualizar existente" (it would rewrite another object).
 */
const duplicateChoices: ReadonlyArray<{ value: DuplicateAnswer; label: MessageKey }> = [
  { value: "create", label: "import.bulk.dup.create" },
  { value: "skip", label: "import.bulk.dup.skip" }
];

/** A stop's reason in the paste's words: a timeout says what was interrupted (H4). */
const reasonOf = (reason: MessageKey): MessageKey =>
  reason === "errors.common.timeout" ? "import.bulk.reason.timeout" : reason;

function listText(items: readonly string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}

const nameOf = (row: BulkRow) => row.number ?? row.title;

/** A link inside a line of text (the header's counts, the footer's "mudar"): accent, underlined on hover. */
const inlineLink =
  "rounded-sm text-accent underline-offset-2 hover:text-accent-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export function BulkPaste({
  t,
  unit,
  container,
  rows: written,
  head,
  onSaved,
  onClose
}: {
  t: Translator;
  unit: PartUnit;
  container: WorkbenchContainer;
  /** The workbench's rows: the written parts a paste is checked against. */
  rows: readonly WorkbenchRow[];
  /** The count and progress line over the paste (frame 6a keeps them). */
  head: ReactNode;
  /** Parts were made: the list reads again. */
  onSaved: () => void;
  onClose: (created: number) => void;
}) {
  const id = useId();
  const seed = useContext(BulkSeedContext);
  // A seeded paste (screens, DOM tests) starts from its seed, never from a session kept before.
  const kept = seed ? undefined : sessions.get(container.id);
  const [text, setText] = useState(() => seed?.text ?? kept?.text ?? "");
  const [view, setView] = useState<"text" | "preview">(() =>
    seed?.text || kept?.text ? "preview" : "text"
  );
  const [level, setLevel] = useState<number | null>(() => kept?.level ?? null);
  // A screen's seeded row states land on its rows by index, as the states a save leaves: the saved
  // ones answer their rows by id and anchor repeats (V3), as a real attempt's would.
  const [statuses, setStatuses] = useState<Record<string, RowStatus>>(
    () => kept?.statuses ?? seededStatuses(seed)
  );
  const [frozen, setFrozen] = useState<Record<string, string>>(() => kept?.frozen ?? {});
  const [tried, setTried] = useState(() => kept?.tried ?? Boolean(seed?.statuses));
  const [typed, setTyped] = useState<Record<number, string>>(() => kept?.typed ?? {});
  const [chosen, setChosen] = useState<Chosen | null>(() => kept?.chosen ?? null);
  const [found, setFound] = useState<Record<string, LibraryDuplicate | null>>(
    () => kept?.found ?? {}
  );
  const [choices, setChoices] = useState<PasteChoices>(() => kept?.choices ?? noChoices);
  const answers = choices.answers;
  // A seed that opens joined (screens) joins on the first read, as "Juntar" would.
  const [seedJoin, setSeedJoin] = useState(() => Boolean(seed?.joinLead));
  const [saving, setSaving] = useState(false);
  const [processStop, setProcessStop] = useState(false);
  const [asking, setAsking] = useState<"leave" | "discard" | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const footer = useRef<HTMLDivElement>(null);

  const { ready: writerReady, modelId: writerModel } = useWriterRoute(true);
  const addFlow = useContext(AddFlowContext);
  const { options, chooseMode } = useImportOptions(writerReady, addFlow);
  const readiness =
    writerReady === null
      ? ({ status: "loading" } as const)
      : ({ status: "ready", writer: writerReady } as const);
  // The generating choice: the person's own mode, or the second brain when they store only now.
  const [generating] = useState<Exclude<ImportMode, "storeOnly">>(() =>
    options.mode === "storeOnly" ? "secondBrain" : options.mode
  );
  const shownGenerating =
    generating === "secondBrain" && readiness.status === "ready" && !readiness.writer
      ? "searchable"
      : generating;
  const generatingName = t(modeCopy(shownGenerating, readiness).name);

  const kind = partKindOf(container.type)!;
  const parts: SiblingPart[] = useMemo(
    () =>
      written.flatMap((row) =>
        row.kind === "part"
          ? [{ id: row.id, title: row.title, number: row.number, firstPage: row.firstPage }]
          : []
      ),
    [written]
  );
  const split = useMemo(() => splitByHeadings(text, level ?? undefined), [text, level]);
  const pastedWords = useMemo(() => countTextWords(text), [text]);
  const skipped = useMemo(
    () =>
      new Set([
        ...Object.entries(answers).flatMap(([key, each]) => (each.answer === "skip" ? [key] : [])),
        ...Object.entries(statuses).flatMap(([key, each]) => (each.kind === "kept" ? [key] : []))
      ]),
    [answers, statuses]
  );
  // The source each row saved: the written part it created answers that row (T243).
  const saved = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(statuses).flatMap(([key, each]) =>
          each.kind === "saved" ? [[key, each.id]] : []
        )
      ),
    [statuses]
  );
  // N1: the numbers are chosen once for this text, then kept with the session; the rows below read
  // them, so typing on one row or answering on it never moves another row.
  // X1 b, Z1: a plan read again (a session restored, the container re-read) chooses again while
  // nothing was attempted (`tried`, every kind); after an attempt the choice stays and each row
  // keeps its plan row only while the plan still holds it (`bulkRows`). Typed numbers and answers stay.
  const plan = planSignature(container.plan?.entries ?? null);
  const choice: Chosen =
    chosen !== null &&
    chosen.text === text &&
    chosen.level === level &&
    (chosen.plan === plan || tried)
      ? chosen
      : {
          text,
          level,
          plan,
          numbers: chooseNumbers({
            split,
            joinLead: false,
            kind,
            plan: container.plan?.entries ?? null,
            parts,
            frozen
          })
        };
  if (choice !== chosen) setChosen(choice);
  const rows = useMemo(
    () =>
      bulkRows({
        split,
        kind,
        plan: container.plan?.entries ?? null,
        parts,
        frozen,
        typed,
        skipped,
        saved,
        chosen: choice.numbers,
        ...leadInput(choices.lead)
      }),
    [
      split,
      kind,
      container.plan,
      parts,
      frozen,
      typed,
      skipped,
      saved,
      choice.numbers,
      choices.lead
    ]
  );
  // T243 V1: the join as the rows stand: a pin whose row stopped taking the lead (an answer, the
  // parts read again) is undone, said by `leadOf`; the model decides, the panel only holds it.
  const joinInput = {
    split,
    joinLead: true,
    kind,
    plan: container.plan?.entries ?? null,
    parts,
    skipped,
    saved
  };
  if (seedJoin) {
    setSeedJoin(false);
    setChoices((current) => ({ ...current, lead: joinLeadTo(joinInput) }));
  } else {
    const settled = settleLead(choices.lead, rows);
    if (settled !== choices.lead) setChoices((current) => ({ ...current, lead: settled }));
  }
  const lead = leadOf(choices.lead, rows, answers, split.lead !== null);
  const shown = statuses;
  const tally = bulkTally(rows, shown, found, answers);
  // Point 6 (r3b): a row not created whose number the numbers created skip leaves that number free,
  // said in the header and on the row; no number moves.
  const freed = freedNumbers(
    { split, joinLead: false, kind, plan: container.plan?.entries ?? null, parts, skipped },
    rows
  );
  const attempted = rows.some((row) => shown[row.key] && shown[row.key]!.kind !== "pending");
  // T243: no rest: the list keeps the height to the footer's edge, a row the edge cuts counted below.
  const below = useRowsBelow(list, footer, `${view}:${rows.length}:${attempted}`, { rest: false });
  const leftRows: KeptRow[] = attempted
    ? tally.missing.map((row) => ({ number: row.number, title: row.title }))
    : [];
  const leftKey = JSON.stringify(leftRows);
  // K1c, L4a: the rows still to check against the Library (none once a save started); rows past the
  // check's limit are not waited for: they are named as not checked.
  const scope = useMemo(() => duplicateScope(rows), [rows]);
  const unchecked = scope.checkable.filter((row) => !(row.textKey in found)).length;
  const checking = view === "preview" && !attempted && !saving && unchecked > 0;
  // L4b: "Criar" waits for the running check (its label says so), so no row is created unchecked.
  const canSave = !saving && !checking && tally.missing.length > 0 && tally.clashes.length === 0;
  // M2: the rows that will be created as they stand; a row whose number clashes waits for another.
  const ready = tally.missing.filter((row) => !tally.clashes.includes(row));

  useEffect(() => {
    sessions.set(container.id, {
      text,
      level,
      statuses,
      frozen,
      tried,
      typed,
      chosen,
      found,
      choices,
      left: JSON.parse(leftKey) as KeptRow[]
    });
  }, [leftKey, choices, container.id, text, level, statuses, frozen, tried, typed, chosen, found]);

  /**
   * The preview's opening focus (F1, one rule on every surface): the first row that needs the person
   * (a number that clashes); if none does, the primary; never an unavailable button ("Colar de novo"
   * while the duplicate check runs). Q1: the focus never moves by itself after this one; when the
   * check ends a polite line says the preview is ready, and ⌘↵ works from anywhere in the paste.
   */
  function focusPreview() {
    const at = (selector: string) => root.current?.querySelector<HTMLElement>(selector) ?? null;
    const save = at("[data-bulk-save]");
    const available = save !== null && save.getAttribute("aria-disabled") !== "true";
    const clash = at("[data-bulk-number][aria-invalid=true]");
    // B-rows: a number field is never focused by code (its ring would read as typed in): the first
    // row that needs the person is brought into view, and the focus rests on the paste itself, with
    // no ring, as it does when the primary is unavailable (never "Colar de novo" left ringed).
    if (clash) showAboveFooter(clash.closest("[data-bulk-row]"), footer.current);
    if (available && !clash) save.focus();
    else root.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
  }

  useEffect(() => {
    if (view === "text") field.current?.focus();
    else focusPreview();
    // H1: a paste opened again after a stop lands on the row it is about, whole above the footer.
    const stoppedAt = tally.stopped?.index;
    if (view === "preview" && stoppedAt !== undefined)
      window.requestAnimationFrame(() => {
        const row = root.current?.querySelector(`[data-bulk-row="${stoppedAt}"]`) ?? null;
        showAboveFooter(row, footer.current);
        // B-resume: the choice under the rows is whole in sight, or out of it; never cut. The
        // footer settles after the scroll (its "rows below" line goes), so it is read again each
        // time the footer changes size, for the first second.
        const settleChoice = () => wholeOrBelowFooter(after.current, footer.current, row);
        settleChoice();
        const node = footer.current;
        if (node && typeof ResizeObserver !== "undefined") {
          const watch = new ResizeObserver(settleChoice);
          watch.observe(node);
          window.setTimeout(() => watch.disconnect(), 1000);
        }
      });
    // Where the paste opens only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The preview, the focus handed to the create button (the field it replaces would drop it). */
  const showPreview = () => {
    flushSync(() => setView("preview"));
    focusPreview();
  };

  const partContainer: PartContainer = {
    id: container.id,
    title: container.title,
    type: container.type,
    language: container.language,
    updatedAt: container.updatedAt,
    descriptor: container.descriptor,
    plan: container.plan?.entries ?? null
  };

  const mode: ImportMode = options.mode;
  const chooseAfter = (next: "generate" | "storeOnly") =>
    chooseMode(next === "storeOnly" ? "storeOnly" : generating);

  // K1c: the preview checks each new row against the Library before anything is created, one call
  // at a time, stopped by a new paste, a save or the paste closing; what it finds shows on the row.
  const checkInput = useRef({ container: partContainer, parts, found });
  useEffect(() => {
    checkInput.current = { container: partContainer, parts, found };
  });
  useEffect(() => {
    if (!checking) return;
    let stop = false;
    const { container: base, parts: siblings, found: checked } = checkInput.current;
    void findDuplicates(
      window.app,
      { container: base, parts: siblings, rows, checked },
      (key, duplicate) => setFound((current) => ({ ...current, [key]: duplicate })),
      () => stop
    );
    return () => {
      stop = true;
    };
    // A new check starts only when the rows change or the check may run again.
  }, [checking, rows]);

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setProcessStop(false);
    // C6: the first attempt freezes every number; the join stays pinned to its row by key (V1).
    if (!attempted) {
      setTried(true);
      setFrozen(
        Object.fromEntries(rows.flatMap((row) => (row.number ? [[row.key, row.number]] : [])))
      );
    }
    const result = await saveBulk(
      window.app,
      { container: partContainer, parts, rows, mode, statuses: shown, found, answers },
      (key, status) => setStatuses((current) => ({ ...current, [key]: status }))
    );
    setSaving(false);
    if (result.created.length > 0) onSaved();
    setProcessStop(result.processed === "failed");
    const after = bulkTally(rows, result.statuses, found, answers);
    if (after.missing.length === 0 && result.processed !== "failed") {
      sessions.delete(container.id);
      onClose(after.saved.length);
    }
  }

  /**
   * One answer on a row, set or taken back (T243 R1, R2, R4): a row that stops being created drops
   * the answers anchored on it (its repeats are created again, each saying why) and undoes a join
   * made to it; taking a row back after an attempt opens it again for "Tentar de novo".
   */
  const answerRow = (row: BulkRow, next: FrozenAnswer | null) => {
    // The model's (V1): the answers, the released rows and the join change together.
    const { choices: after, opened } = answerOn(choices, row, next, statuses);
    setChoices(after);
    // A row taken back, and a repeat whose anchor went, are open again (R1 c, R4): a save that kept
    // them out no longer does.
    if (opened.length > 0)
      setStatuses((current) => {
        const rest = { ...current };
        for (const key of opened) delete rest[key];
        return rest;
      });
  };

  const leave = () => {
    if (saving) return;
    // A partial save keeps its rows for "Tentar de novo"; nothing pasted has nothing to lose.
    if (attempted) onClose(0);
    else if (!text.trim()) {
      sessions.delete(container.id);
      onClose(0);
    } else setAsking("leave");
  };

  const toCreateNumbers = ready.map((row) => row.number).filter((n): n is string => Boolean(n));
  const writtenCount = parts.length;
  const writtenLine =
    writtenCount > 0
      ? t(
          writtenCount === 1
            ? byUnit("import.bulk.writtenStayOne", unit)
            : byUnit("import.bulk.writtenStay", unit),
          {
            values: { count: writtenCount }
          }
        )
      : "";
  // N1: rows that share a title are told apart wherever a sentence names one ("(a 2ª)").
  const ordinals = useMemo(() => titleOrdinals(rows), [rows]);
  const whichOf = (row: BulkRow | null | undefined): string => {
    const place = row ? ordinals.get(row.key) : undefined;
    return place
      ? ` ${t("import.bulk.which", { values: { nth: ordinalText(place.nth, t.locale) } })}`
      : "";
  };
  const rowByKey = (key: string | null | undefined) =>
    key ? (rows.find((row) => row.key === key) ?? null) : null;
  // M2: a row whose number clashes waits for another; S1: the header counts it among what will be
  // created once nothing blocks ("13, 14, 15 e 1 que espera outro número"); its name and reason are
  // on its row (B-head), and the button carries the same count.
  const waitingClashes = attempted ? [] : tally.clashes.filter((row) => row.clash !== null);
  const waitingItem =
    waitingClashes.length === 1
      ? t("import.bulk.waitingOne")
      : waitingClashes.length > 1
        ? t("import.bulk.waitingMany", { values: { count: waitingClashes.length } })
        : null;
  const listed = [...toCreateNumbers, ...(waitingItem ? [waitingItem] : [])];
  const createCount = tally.missing.length;
  // Point 6 (r3b): the numbers the created ones skip, named after them ("13, 15 e 16; o 14 fica livre").
  const freeNumbers = [...new Set(rows.flatMap((row) => freed.get(row.key) ?? []))];
  const freeNote =
    attempted || toCreateNumbers.length === 0 || freeNumbers.length === 0
      ? null
      : freeNumbers.length === 1
        ? t("import.bulk.freeNumberOne", { values: { number: freeNumbers[0]! } })
        : t("import.bulk.freeNumbers", { values: { numbers: listText(freeNumbers, t.locale) } });
  // S2: nothing to create is one statement, in the header (no count of zero, no second line).
  const nothingLine =
    !attempted && rows.length > 0 && tally.toCreate.length === 0
      ? t(
          // T243: a row the person left out is no "Não criar" row: said in its own words.
          rows.some((row) => isLeftOut(row, answers))
            ? "import.bulk.allLeftOut"
            : tally.kept.length > 0
              ? "import.bulk.dup.allSkipped"
              : byUnit("import.bulk.nothingNew", unit)
        )
      : null;
  const kicker = nothingLine
    ? nothingLine
    : !attempted
      ? listed.length > 0
        ? `${t(
            createCount === 1
              ? byUnit("import.bulk.willCreateOne", unit)
              : byUnit("import.bulk.willCreate", unit),
            { values: { count: createCount, numbers: listText(listed, t.locale) } }
          )}${freeNote ? `; ${freeNote}` : ""}`
        : t(
            createCount === 1
              ? byUnit("import.bulk.willCreateOneBare", unit)
              : byUnit("import.bulk.willCreateBare", unit),
            { values: { count: createCount } }
          )
      : tally.missing.length === 0
        ? t(byUnit("import.bulk.allSaved", unit), { values: { count: tally.saved.length } })
        : t(
            byUnit(
              tally.missing.length === 1 ? "import.bulk.someSavedOne" : "import.bulk.someSaved",
              unit
            ),
            {
              values: {
                saved: tally.saved.length,
                total: tally.toCreate.length,
                count: tally.missing.length,
                missing: listText(tally.missing.map(nameOf), t.locale)
              }
            }
          );
  // M4: rows that share a title, each said on its row; a title shared only with a row left out is
  // shared with nothing that will be created. m2 (r3b): the count is every row of that title that
  // will be created, repeats included; the row's place is its "(a Nª)" among all rows of its title,
  // so the tag and the sentences name a row alike ("linha 3 de 3 …; 2 serão criadas").
  const createdTitles = new Map<string, number>();
  for (const row of tally.missing)
    createdTitles.set(titleKey(row.title), (createdTitles.get(titleKey(row.title)) ?? 0) + 1);
  const sameTitles = attempted
    ? []
    : tally.missing.filter((row) => (createdTitles.get(titleKey(row.title)) ?? 0) > 1);
  const sameTitleOf = (row: BulkRow) => {
    const place = ordinals.get(row.key);
    if (!sameTitles.includes(row) || !place) return null;
    return {
      nth: place.nth,
      total: place.count,
      count: createdTitles.get(titleKey(row.title)) ?? 0
    };
  };
  // Q1: the duplicate check ran and has ended (said once, politely).
  const checkEnded =
    view === "preview" && !attempted && !saving && !checking && scope.checkable.length > 0;
  const stopped = tally.stopped;
  const stoppedStatus = stopped ? shown[stopped.key] : undefined;
  const libraryRows = tally.duplicates.filter(
    (row) => duplicateOf(row, found, answers)?.kind === "library"
  );
  const repeatRows = tally.duplicates.filter(
    (row) => duplicateOf(row, found, answers)?.kind === "repeat"
  );
  // T243: rows numbered past the plan say so on the row (a 12-chapter plan, rows 13 to 15).
  const planEntries = container.plan?.entries ?? [];
  const pastPlanRows =
    attempted || planEntries.length === 0
      ? []
      : rows.filter(
          (row) =>
            !row.existing && !isSkipped(row, answers) && row.numberFrom === "free" && row.number
        );
  const planLast =
    [...planEntries].reverse().find((entry) => entry.number)?.number ?? String(planEntries.length);
  const leftOutRows = attempted ? [] : rows.filter((row) => isLeftOut(row, answers));
  // L4a: rows past the check's limit are created without it: each says so on its row.
  const uncheckedRows =
    view === "preview" && !attempted && !checking && scope.beyond > 0
      ? rows.filter((row) => !row.existing && !row.repeatOf && !scope.checkable.includes(row))
      : [];
  // B-head: the header's second line counts what needs a decision or deserves a look, each count a
  // link to its rows (the next one on each press); the reason of each is on its row.
  const [seen, setSeen] = useState<Record<string, number>>({});
  const showNext = (id: string, targets: readonly Element[]) => {
    if (targets.length === 0) return;
    const at = (seen[id] ?? -1) + 1;
    setSeen((current) => ({ ...current, [id]: at % targets.length }));
    below.show(targets[at % targets.length] ?? null);
  };
  const rowElements = (list: readonly BulkRow[]) =>
    list.flatMap((row) => {
      const element = root.current?.querySelector(`[data-bulk-row="${row.index}"]`);
      return element ? [element] : [];
    });
  const leadItem: MessageKey | null = attempted
    ? null
    : lead.kind === "joined"
      ? "import.bulk.count.leadJoined"
      : lead.kind === "undone"
        ? "import.bulk.count.leadUndone"
        : lead.kind === "apart"
          ? "import.bulk.count.leadApart"
          : null;
  const countItems: Array<{ id: string; text: string; rows: readonly BulkRow[] }> =
    view !== "preview" || attempted || nothingLine
      ? []
      : [
          ...(waitingClashes.length > 0
            ? [
                {
                  id: "clash",
                  text: t(
                    waitingClashes.length === 1
                      ? "import.bulk.count.clashOne"
                      : "import.bulk.count.clash",
                    { values: { count: waitingClashes.length } }
                  ),
                  rows: waitingClashes
                }
              ]
            : []),
          ...(libraryRows.length > 0
            ? [
                {
                  id: "library",
                  text: t(
                    libraryRows.length === 1
                      ? "import.bulk.below.libraryOne"
                      : "import.bulk.below.library",
                    { values: { count: libraryRows.length } }
                  ),
                  rows: libraryRows
                }
              ]
            : []),
          ...(repeatRows.length > 0
            ? [
                {
                  id: "repeat",
                  text: t(
                    repeatRows.length === 1
                      ? "import.bulk.count.repeatOne"
                      : "import.bulk.count.repeat",
                    { values: { count: repeatRows.length } }
                  ),
                  rows: repeatRows
                }
              ]
            : []),
          ...(sameTitles.length > 0
            ? [
                {
                  id: "same",
                  text: t("import.bulk.count.sameTitle", { values: { count: sameTitles.length } }),
                  rows: sameTitles
                }
              ]
            : []),
          // Past the plan is no decision: said here only while nothing needs the person (the
          // numbers are on the first line, the reason on each row), so the line stays one line.
          ...(pastPlanRows.length > 0 &&
          waitingClashes.length + libraryRows.length + repeatRows.length === 0
            ? [
                {
                  id: "pastPlan",
                  text: t("import.bulk.count.pastPlan", {
                    values: { count: pastPlanRows.length }
                  }),
                  rows: pastPlanRows
                }
              ]
            : []),
          ...(leftOutRows.length > 0
            ? [
                {
                  id: "leftOut",
                  text: t("import.bulk.count.leftOut", { values: { count: leftOutRows.length } }),
                  rows: leftOutRows
                }
              ]
            : []),
          ...(uncheckedRows.length > 0
            ? [
                {
                  id: "unchecked",
                  text: t("import.bulk.count.unchecked", {
                    values: { count: uncheckedRows.length }
                  }),
                  rows: uncheckedRows
                }
              ]
            : [])
        ];
  // The lead's state is said with what does not change (third line): its row is the first one.
  const leadCount =
    view !== "preview" || attempted || nothingLine || !leadItem ? null : t(leadItem);
  // M2, W4: why the button cannot be pressed, said beside it: a number to change (the row named, N1),
  // or nothing to create (a state, not a fault: the neutral glyph).
  const blockedLine =
    view !== "preview" || saving
      ? null
      : nothingLine
        ? t("import.bulk.blocked.nothing")
        : waitingClashes.length === 0
          ? null
          : waitingClashes.length === 1
            ? t("import.bulk.blocked.one", {
                values: { title: waitingClashes[0]!.title, which: whichOf(waitingClashes[0]) }
              })
            : t("import.bulk.blocked.many", { values: { count: waitingClashes.length } });
  // B-resume: the stop is said on its row and announced here; the footer keeps one line.
  const stopSaid =
    view === "preview" && stopped && stoppedStatus?.kind === "failed"
      ? t(byUnit("import.bulk.stopped", unit), {
          values: { part: nameOf(stopped), reason: t(reasonOf(stoppedStatus.reason)) }
        })
      : null;
  const status =
    view !== "preview"
      ? null
      : stopSaid
        ? null
        : processStop
          ? t("import.bulk.processFailed")
          : nothingLine
            ? null
            : tally.toCreate.length === 0 && tally.kept.length > 0
              ? t("import.bulk.dup.allSkipped")
              : tally.toCreate.length === 0 && rows.length > 0
                ? t(byUnit("import.bulk.nothingNew", unit))
                : rows.length === 0 && text.trim()
                  ? t("import.bulk.noHeadings")
                  : null;
  // G4: what the button does. B-resume: a retry's account is in the body above the list.
  const savedNames = tally.saved.map(nameOf);
  const retryAccount =
    view === "preview" && attempted && tally.missing.length > 0
      ? [
          savedNames.length > 0
            ? t(
                byUnit(
                  savedNames.length === 1
                    ? "import.bulk.resume.savedOne"
                    : "import.bulk.resume.saved",
                  unit
                ),
                {
                  values: { parts: listText(savedNames, t.locale) }
                }
              )
            : "",
          t(
            byUnit(
              tally.missing.length === 1
                ? "import.bulk.resume.retryOne"
                : "import.bulk.resume.retry",
              unit
            ),
            {
              values: { parts: listText(tally.missing.map(nameOf), t.locale) }
            }
          ),
          t("import.bulk.resume.close")
        ]
          .filter(Boolean)
          .join(" ")
      : null;
  const consequence =
    view === "text"
      ? t(byUnit("import.bulk.next", unit))
      : t(
          mode === "storeOnly"
            ? byUnit("import.bulk.eachStoreOnly", unit)
            : byUnit("import.bulk.each", unit)
        );
  const headingsMark = "#".repeat(split.level ?? 1);
  // V1, N2: the lead's row and its name, read from the model: joined to which row, or not and why.
  // A row whose number is not settled (it clashes) is named by its title, never by that number.
  const leadName = (row: BulkRow, keys: { number: MessageKey; title: MessageKey }) =>
    // A row left out or answered "Não criar" holds no number: named by its title too (N2).
    row.number !== null && row.clash === null && !isSkipped(row, answers) && unit !== "articles"
      ? t(keys.number, { values: { number: row.number } })
      : t(keys.title, { values: { title: row.title, which: whichOf(row) } });
  // Not joined (apart or undone): "Juntar" offers the first row that will be created, by the
  // person's act only.
  const leadTarget =
    lead.kind === "joined"
      ? lead.row
      : lead.kind === "apart"
        ? lead.candidate
        : lead.kind === "undone"
          ? (rows.find((row) => row.joinable && !row.existing) ?? null)
          : null;
  const leadSubline =
    lead.kind === "joined"
      ? leadName(lead.row, {
          number: byUnit("import.bulk.leadJoined", unit),
          title: "import.bulk.leadJoinedTitle"
        })
      : lead.kind === "undone"
        ? lead.row === null
          ? t("import.bulk.leadApart")
          : lead.why === "written"
            ? t(byUnit("import.bulk.leadUndoneWritten", unit), {
                values: { number: nameOf(lead.row) }
              })
            : leadName(lead.row, {
                number: byUnit("import.bulk.leadUndone", unit),
                title: "import.bulk.leadUndoneTitle"
              })
        : lead.kind === "apart" && !attempted
          ? t("import.bulk.leadApart")
          : null;
  const afterLabel: MessageKey =
    attempted && tally.missing.length > 0
      ? byUnit("import.bulk.after.labelRetry", unit)
      : "import.bulk.after.label";
  const estimateText = view === "text" ? text : tally.missing.map((row) => row.text).join("\n\n");
  const after = useRef<HTMLDivElement>(null);
  // N4: "mudar" brings the choice of what comes after into view, above the footer, on its control.
  // The cost of what comes after (nothing for "só guardar"): beside the buttons before an attempt,
  // with the choice in the page after one (B-resume).
  const estimate =
    mode === "storeOnly" ? null : (
      <ImportEstimate
        t={t}
        variant="caption"
        note
        subject="text"
        plan={planOfMode(mode)}
        model={writerModel}
        basis={importChunkBasis({ origin: "manual", content: estimateText, file: null })}
      />
    );
  const showAfter = () => {
    const block = after.current;
    if (!block) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    block.scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" });
    block
      .querySelector<HTMLElement>('[data-state="on"], [aria-checked="true"], button')
      ?.focus({ preventScroll: true });
  };
  const discardWhat =
    attempted && tally.missing.length > 0
      ? t(
          byUnit(
            tally.missing.length === 1 ? "import.bulk.discard.lostOne" : "import.bulk.discard.lost",
            unit
          ),
          { values: { parts: listText(tally.missing.map(nameOf), t.locale) } }
        )
      : null;

  return (
    <section
      ref={root}
      tabIndex={-1}
      className="max-w-[37.5rem] outline-none"
      data-bulk={attempted ? "attempted" : view}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        // Keys from a dialog (a portal, its events bubble through React) are its own.
        if (event.defaultPrevented || !root.current?.contains(event.target as Node)) return;
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          leave();
        } else if (
          event.key === "Enter" &&
          (event.metaKey || event.ctrlKey) &&
          !event.shiftKey &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          // C10: in the text, ⌘↵ opens the preview; only the preview creates.
          if (view === "text") {
            if (text.trim()) showPreview();
          } else void save();
        }
      }}
    >
      <h3 id={`${id}-title`} className="sr-only">
        {t(byUnit("import.bulk.open", unit))}
      </h3>
      {/* The paste's own state for the page's frame (T240's hook): empty while nothing pasted is a
          part to create (nothing read, or every row already in the book), before any attempt. */}
      <span
        hidden
        data-workbench-state={
          rows.length === 0 || (!attempted && tally.toCreate.length === 0) ? "empty" : "success"
        }
      />
      {head}
      {view === "text" ? (
        <div className="grid gap-2">
          <label
            htmlFor={`${id}-text`}
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            {t(byUnit("import.bulk.pasteLabel", unit))}
          </label>
          <Textarea
            ref={field}
            id={`${id}-text`}
            data-bulk-text=""
            rows={10}
            value={text}
            placeholder={t(byUnit("import.bulk.placeholder", unit))}
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              setStatuses({});
              setFrozen({});
              setTried(false);
              setTyped({});
              // P3: the answers on duplicates and the join go with the text they answered.
              setChoices(noChoices);
              setText(event.target.value);
            }}
            onPaste={() => window.requestAnimationFrame(showPreview)}
            className="text-sm leading-6"
          />
          <p id={`${id}-hint`} className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
            {t(byUnit("import.bulk.pasteHint", unit))}
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          <div className="grid gap-1 rounded-lg border border-border px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="flex min-w-0 items-center gap-2 text-secondary-foreground">
                <ClipboardPaste aria-hidden="true" className="size-4 shrink-0" />
                <span className="font-semibold text-foreground">
                  {t(byUnit("import.bulk.open", unit))}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t(split.parts.length === 1 ? "import.bulk.pastedOne" : "import.bulk.pasted", {
                    values: {
                      words: new Intl.NumberFormat(t.locale).format(pastedWords),
                      count: split.parts.length,
                      mark: headingsMark
                    }
                  })}
                </span>
              </span>
              {attempted ? null : (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={saving}
                  data-bulk-again=""
                  onClick={() => {
                    setView("text");
                    window.requestAnimationFrame(() => field.current?.focus());
                  }}
                >
                  {t("import.bulk.pasteAgain")}
                </Button>
              )}
            </div>
            {/* B-resume: what "Descartar" loses is read before the click, beside it. */}
            {attempted ? (
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={saving}
                  data-bulk-discard=""
                  className="-ml-2.5"
                  {...(discardWhat ? { "aria-describedby": `${id}-discard` } : {})}
                  onClick={() => {
                    // W5: nothing unsaved goes at once; otherwise the dialog names what is lost.
                    if (tally.missing.length > 0) setAsking("discard");
                    else {
                      sessions.delete(container.id);
                      onClose(0);
                    }
                  }}
                >
                  {t("import.bulk.discard.action")}
                </Button>
                {discardWhat ? (
                  <span
                    id={`${id}-discard`}
                    className="min-w-0 text-xs text-secondary-foreground [text-wrap:pretty]"
                    data-bulk-discard-what=""
                  >
                    {discardWhat}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          {split.levels.length > 1 && !attempted ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
              <span id={`${id}-level`}>{t("import.bulk.levelLabel")}</span>
              <ToggleGroup
                label={t("import.bulk.levelLabel")}
                value={String(split.level ?? split.levels[0])}
                onValueChange={(next) => {
                  setStatuses({});
                  setTyped({});
                  // V1: another split, other rows: the join goes.
                  setChoices(atNewSplit);
                  setLevel(Number(next));
                }}
              >
                {split.levels.map((each) => (
                  <ToggleGroupItem key={each} value={String(each)} data-bulk-level={each}>
                    {"#".repeat(each)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}
          {/* Nothing read as a part: no count of zero, the status says why. */}
          {rows.length > 0 ? (
            // B-head: three lines at most: what will be created; the counts that need a decision or
            // deserve a look, each a link to its rows; what does not change. Each reason is on its row.
            <div
              className="m-0 grid gap-0.5 text-sm text-foreground [text-wrap:pretty]"
              data-bulk-kicker=""
            >
              <span className="block font-semibold [text-wrap:balance]">
                {nothingLine ?? (attempted ? kicker : `${kicker}.`)}
              </span>
              {checking ? (
                <span className="block text-secondary-foreground" data-bulk-checking="">
                  {t("import.bulk.dup.checking")}
                </span>
              ) : countItems.length > 0 ? (
                <span
                  className="flex flex-wrap items-baseline gap-x-1.5 text-secondary-foreground"
                  data-bulk-counts=""
                >
                  {countItems.map((item, at) => (
                    <span key={item.id} className="inline-flex items-baseline gap-x-1.5">
                      {at > 0 ? <span aria-hidden="true">·</span> : null}
                      <button
                        type="button"
                        data-bulk-count={item.id}
                        className={inlineLink}
                        onClick={() => showNext(item.id, rowElements(item.rows))}
                      >
                        {item.text}
                      </button>
                    </span>
                  ))}
                </span>
              ) : null}
              {retryAccount ? (
                <span className="block text-secondary-foreground" data-bulk-consequence="">
                  {retryAccount}
                </span>
              ) : null}
              {(writtenLine && !attempted && !nothingLine) || leadCount ? (
                <span className="flex flex-wrap items-baseline gap-x-1.5 text-secondary-foreground">
                  {writtenLine && !attempted && !nothingLine ? (
                    // A sentence, then the lead's count after a dot: the sentence's own full stop goes.
                    <span>{leadCount ? writtenLine.replace(/\.$/, "") : writtenLine}</span>
                  ) : null}
                  {leadCount ? (
                    <span className="inline-flex items-baseline gap-x-1.5">
                      {writtenLine && !attempted ? <span aria-hidden="true">·</span> : null}
                      <button
                        type="button"
                        data-bulk-count="lead"
                        className={inlineLink}
                        onClick={() =>
                          below.show(root.current?.querySelector("[data-bulk-lead]") ?? null)
                        }
                      >
                        {leadCount}
                      </button>
                    </span>
                  ) : null}
                </span>
              ) : null}
            </div>
          ) : null}
          <ul
            ref={list}
            aria-label={t(byUnit("import.bulk.listName", unit))}
            style={listSpaceProps(below).style}
            className={cn(
              "m-0 grid list-none grid-cols-[1rem_3rem_minmax(0,1fr)_auto] gap-x-3 border-t border-border p-0",
              listSpaceProps(below).className
            )}
          >
            {split.lead ? (
              <li className="col-span-full grid grid-cols-subgrid">
                <div
                  className="col-span-full grid min-h-10 grid-cols-subgrid items-center border-b border-border px-2 py-2"
                  data-bulk-lead={
                    lead.kind === "joined" ? "joined" : lead.kind === "undone" ? "undone" : "out"
                  }
                >
                  <Ban aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span />
                  {/* G8: not a part, so not drawn as one (no reading face). */}
                  <span className="min-w-0 text-sm text-secondary-foreground">
                    {t("import.bulk.lead")}
                    <span className="block text-xs text-muted-foreground" data-bulk-lead-state="">
                      {t(split.lead.words === 1 ? "import.bulk.wordsOne" : "import.bulk.words", {
                        values: { count: new Intl.NumberFormat(t.locale).format(split.lead.words) }
                      })}
                      {leadSubline ? ` · ${leadSubline}` : ""}
                    </span>
                  </span>
                  {leadTarget && !attempted ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="-mr-2.5 justify-self-end text-right"
                      data-bulk-join={lead.kind === "joined" ? "joined" : "out"}
                      onClick={() =>
                        // R2, V1: the join is pinned to the row it names; separating forgets it.
                        setChoices((current) => ({
                          ...current,
                          lead: lead.kind === "joined" ? leadApart : joinLeadTo(joinInput)
                        }))
                      }
                    >
                      {/* The kit's link may break anywhere; in this narrow column a word stays
                          whole ("Separar" was cut as "Separa/r" at 960). */}
                      <span className="[overflow-wrap:normal]">
                        {lead.kind === "joined"
                          ? t("import.bulk.leadSeparate")
                          : keepLastTwo(
                              leadName(leadTarget, {
                                number: byUnit("import.bulk.leadJoin", unit),
                                title: "import.bulk.leadJoinTitle"
                              })
                            )}
                      </span>
                    </Button>
                  ) : (
                    <span className="justify-self-end text-right text-xs whitespace-nowrap text-secondary-foreground">
                      {t(lead.kind === "joined" ? "import.bulk.leadIn" : "import.bulk.leadOut")}
                    </span>
                  )}
                </div>
              </li>
            ) : null}
            {rows.map((row) => {
              const duplicate = duplicateOf(row, found, answers);
              const anchorRow = duplicate?.kind === "repeat" ? rowByKey(duplicate.anchor) : null;
              const released = releasedBy(choices, rows, row);
              return (
                <li
                  key={row.key}
                  className="col-span-full grid grid-cols-subgrid"
                  // H1, S4, N5: what the cue counts when the fold hides the row: after an attempt,
                  // saved or not; before, what needs the person (a number, a duplicate, left out).
                  data-below-note={
                    attempted
                      ? shown[row.key]?.kind === "saved"
                        ? "saved"
                        : shown[row.key]?.kind === "failed"
                          ? "failed"
                          : undefined
                      : isLeftOut(row, answers)
                        ? "leftOut"
                        : !isOpen(row, shown[row.key])
                          ? undefined
                          : row.clash !== null && !isSkipped(row, answers)
                            ? "clash"
                            : duplicate?.kind === "library"
                              ? "library"
                              : duplicate?.kind === "repeat"
                                ? "repeat"
                                : undefined
                  }
                >
                  <RowView
                    t={t}
                    unit={unit}
                    idBase={`${id}-${row.index}`}
                    row={row}
                    which={whichOf(row)}
                    status={shown[row.key]}
                    attempted={attempted}
                    disabled={saving}
                    typedValue={typed[row.index]}
                    onNumber={(value) =>
                      setTyped((current) => ({ ...current, [row.index]: value }))
                    }
                    onChangeNumber={() => {
                      // "mudar" (T242 round 9): the app's number becomes the person's, in its field,
                      // focused: the person asked for it.
                      flushSync(() =>
                        setTyped((current) => ({ ...current, [row.index]: row.number ?? "" }))
                      );
                      root.current
                        ?.querySelector<HTMLInputElement>(`[data-bulk-number="${row.index}"]`)
                        ?.focus();
                    }}
                    onNumberLeft={() =>
                      // An emptied field, left: the row goes back to the app's stored choice.
                      setTyped((current) => {
                        if (current[row.index]?.trim()) return current;
                        const rest = { ...current };
                        delete rest[row.index];
                        return rest;
                      })
                    }
                    duplicate={duplicate}
                    anchorWhich={whichOf(anchorRow)}
                    holderWhich={whichOf(rowByKey(row.clash?.key))}
                    answer={answers[row.key]?.answer ?? "create"}
                    onAnswer={(answer, of) =>
                      // L1: frozen by the row's key with what it answered, as the numbers are.
                      answerRow(row, { answer, of })
                    }
                    leftOut={isLeftOut(row, answers)}
                    canLeaveOut={attempted ? isOpen(row, shown[row.key]) : row.clash !== null}
                    anchors={anchoredOn(answers, row.key).flatMap((key) => {
                      const other = rowByKey(key);
                      return other ? [{ title: other.title, which: whichOf(other) }] : [];
                    })}
                    releasedBy={
                      released ? { title: released.title, which: whichOf(released) } : null
                    }
                    sameTitle={sameTitleOf(row)}
                    freed={freed.get(row.key) ?? null}
                    pastPlan={pastPlanRows.includes(row) ? planLast : null}
                    unchecked={uncheckedRows.includes(row)}
                    onLeaveOut={() => {
                      // T243: a row the person chose not to create (a clash not renumbered; after an
                      // attempt, any row still missing): a "skip" with no duplicate, frozen by the
                      // row's key; it holds no number. The focus goes to the way back.
                      flushSync(() => answerRow(row, { answer: "skip", of: null }));
                      root.current
                        ?.querySelector<HTMLElement>(`[data-bulk-put-back="${row.index}"]`)
                        ?.focus();
                    }}
                    onPutBack={() => {
                      flushSync(() => answerRow(row, null));
                      // B-rows: the focus goes to the row's own control, never into its number field
                      // (a field focused by code wears the ring of one typed in).
                      root.current
                        ?.querySelector(`[data-bulk-row="${row.index}"]`)
                        ?.querySelector<HTMLElement>(
                          "[data-bulk-leave-out], [data-bulk-change], button"
                        )
                        ?.focus();
                    }}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {/* C4, S3: the choice of what comes after, its label above it, in the page after the rows; the
          footer states its value with "mudar" (N4), which brings it here. */}
      <div
        ref={after}
        className="mt-4 grid justify-items-start gap-1.5 text-sm text-secondary-foreground"
        data-bulk-after-choice=""
      >
        {/* T243: on a retry the choice is for what the retry creates, the rows still missing. */}
        <span id={`${id}-after`}>{t(afterLabel)}</span>
        <ToggleGroup<"generate" | "storeOnly">
          label={t(afterLabel)}
          value={mode === "storeOnly" ? "storeOnly" : "generate"}
          disabled={saving}
          onValueChange={chooseAfter}
        >
          <ToggleGroupItem value="generate" data-bulk-after="generate">
            {t("import.bulk.after.generate", {
              // H3: the mode's name in the label's own casing ("Gerar notas · pesquisável e organizado").
              values: { mode: generatingName.toLocaleLowerCase(t.locale) }
            })}
          </ToggleGroupItem>
          <ToggleGroupItem value="storeOnly" data-bulk-after="storeOnly">
            {t("import.bulk.after.storeOnly")}
          </ToggleGroupItem>
        </ToggleGroup>
        {view === "preview" ? (
          <p className="m-0 [text-wrap:pretty]" data-bulk-consequence-each="">
            {consequence}
            {mode === "storeOnly" ? ` ${t(byUnit("import.bulk.after.later", unit))}` : ""}
          </p>
        ) : null}
        {/* B-resume: after an attempt the footer is its buttons; the retry's cost is said here. */}
        {attempted ? (
          <div className="text-xs leading-5 [&_[data-cost]]:min-h-0">{estimate}</div>
        ) : null}
      </div>
      {/* G3, T243: the pinned footer holds what is read at the click: the cue over the rows it
          hides, the reason the button is off, then the choice's value and cost beside the buttons. */}
      {/* Sticky 32 px into the panel's bottom padding (PanelFrame's pb-12), so the blank under the
          buttons is about 20 px while rows wait below; the strip under it is painted too, so no row
          shows through below the buttons. */}
      <div
        ref={footer}
        className="sticky -bottom-8 z-[1] mt-4 grid gap-1.5 border-t border-border bg-surface pt-2 pb-1 after:absolute after:inset-x-0 after:top-full after:h-12 after:bg-surface"
      >
        {view === "preview" ? (
          <RowsBelowCue
            t={t}
            below={below}
            order={["clash", "library", "repeat", "leftOut", "saved", "failed"]}
            plainText={(count) =>
              t(
                count === 1
                  ? byUnit("sourcePage.plan.belowPartsOne", unit)
                  : byUnit("sourcePage.plan.belowParts", unit),
                { values: { count } }
              )
            }
            noteText={(note, count) => {
              const pair = belowNoteKeys[note];
              return pair ? t(count === 1 ? pair[0] : pair[1], { values: { count } }) : null;
            }}
          />
        ) : null}
        {view === "text" ? (
          <p
            className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]"
            data-bulk-consequence=""
          >
            {consequence}
          </p>
        ) : null}
        {/* Out of the grid while empty (no gap for nothing), in the page so it is announced. */}
        <p
          role="status"
          aria-live="polite"
          data-bulk-status=""
          className="m-0 flex items-start gap-2 text-sm text-foreground empty:absolute"
        >
          {status ? (
            <>
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              <span className="min-w-0 [text-wrap:pretty]">{status}</span>
            </>
          ) : null}
        </p>
        {/* B-resume: the stop is drawn on its row; it is announced from here. */}
        <span role="status" aria-live="polite" className="sr-only" data-bulk-stop="">
          {stopSaid ?? ""}
        </span>
        {/* Q1: the check's end is said, never shown by moving the focus. */}
        <span role="status" aria-live="polite" className="sr-only" data-bulk-ready="">
          {checkEnded ? t("import.bulk.dup.ready") : ""}
        </span>
        {/* M2, W4, T243: why the button cannot be pressed, one line across the footer over the
            buttons (a state, not a fault, when nothing is to create: the neutral glyph); N5: the
            rows it names are one press away, the next one on each press. */}
        {blockedLine ? (
          <p
            id={`${id}-blocked`}
            data-bulk-blocked=""
            className="m-0 flex items-start gap-2 text-sm text-foreground [text-wrap:pretty]"
          >
            {nothingLine ? (
              <Info
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-secondary-foreground"
              />
            ) : (
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
            )}
            <span className="min-w-0">
              {blockedLine}
              {waitingClashes.length > 0 ? (
                <>
                  {" "}
                  <button
                    type="button"
                    data-bulk-see-clash=""
                    className={cn(inlineLink, "whitespace-nowrap")}
                    onClick={() => showNext("clash", rowElements(waitingClashes))}
                  >
                    {t(
                      waitingClashes.length === 1 ? "import.bulk.dup.seeRow" : "import.bulk.seeNext"
                    )}
                  </button>
                </>
              ) : null}
            </span>
          </p>
        ) : null}
        {/* C4, N4: the value of what comes after, its cost, and "mudar", beside the buttons. */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {attempted ? null : (
            <div
              className="grid min-w-0 flex-1 gap-0.5 text-xs leading-5 text-secondary-foreground [&_[data-cost]]:min-h-0"
              data-bulk-estimate=""
            >
              <span className="min-w-0" data-bulk-after-now="">
                {t("import.bulk.after.now", {
                  values: {
                    choice:
                      mode === "storeOnly"
                        ? t("import.bulk.after.nowStoreOnly")
                        : // The mode's name is on the choice itself; the footer stays short.
                          t("import.bulk.after.nowGenerate")
                  }
                })}
                <span aria-hidden="true">{" · "}</span>
                <button
                  type="button"
                  data-bulk-after-change=""
                  disabled={saving}
                  aria-label={t("import.bulk.after.changeName")}
                  title={t("import.bulk.after.changeName")}
                  className={cn("inline", inlineLink, "disabled:text-secondary-foreground")}
                  onClick={showAfter}
                >
                  {t("import.bulk.change")}
                </button>
              </span>
              {estimate}
            </div>
          )}
          <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
            <span className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={saving}
                data-bulk-cancel=""
                onClick={leave}
              >
                {t(attempted ? "import.bulk.close" : "import.bulk.cancel")}
                <Kbd aria-hidden="true">Esc</Kbd>
              </Button>
              {view === "text" ? (
                <Button
                  type="button"
                  variant="primary"
                  data-bulk-preview=""
                  aria-keyshortcuts="Meta+Enter"
                  unavailable={!text.trim()}
                  onClick={() => {
                    if (text.trim()) showPreview();
                  }}
                >
                  {t("import.bulk.preview")}
                  <Kbd aria-hidden="true" tone={text.trim() ? "on-solid" : "default"}>
                    ⌘↵
                  </Kbd>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  data-bulk-save=""
                  aria-keyshortcuts="Meta+Enter"
                  unavailable={!canSave && !saving}
                  busy={saving}
                  {...(blockedLine ? { "aria-describedby": `${id}-blocked` } : {})}
                  onClick={() => void save()}
                >
                  {checking
                    ? t("import.bulk.dup.checkingShort")
                    : attempted
                      ? t("import.bulk.retry")
                      : createCount === 0
                        ? t(byUnit("import.bulk.createNone", unit))
                        : t(
                            createCount === 1
                              ? byUnit("import.bulk.createOne", unit)
                              : byUnit("import.bulk.create", unit),
                            { values: { count: createCount } }
                          )}
                  <Kbd aria-hidden="true" tone={canSave || saving ? "on-solid" : "default"}>
                    ⌘↵
                  </Kbd>
                </Button>
              )}
            </span>
          </span>
        </div>
      </div>
      {asking === "leave" ? (
        <NoteLeaveDialog
          t={t}
          copy={leaveCopy}
          onKeepEditing={() => setAsking(null)}
          onDiscard={() => {
            setAsking(null);
            sessions.delete(container.id);
            onClose(0);
          }}
        />
      ) : asking === "discard" ? (
        <NoteLeaveDialog
          t={t}
          copy={{
            ...discardCopy,
            description: byUnit(
              tally.missing.length === 1
                ? "import.bulk.discard.lostOne"
                : "import.bulk.discard.lost",
              unit
            )
          }}
          descriptionValues={{ parts: listText(tally.missing.map(nameOf), t.locale) }}
          onKeepEditing={() => setAsking(null)}
          onDiscard={() => {
            setAsking(null);
            sessions.delete(container.id);
            onClose(0);
          }}
        />
      ) : null}
    </section>
  );
}

/** A seed's row states (screens, DOM tests), by row key, as a save leaves them. */
function seededStatuses(seed: BulkSeed | null): Record<string, RowStatus> {
  if (!seed?.statuses) return {};
  const parts = splitByHeadings(seed.text).parts;
  return Object.fromEntries(
    Object.entries(seed.statuses).flatMap(([index, status]) => {
      const part = parts[Number(index)];
      return part ? [[rowKeyOf(part), status]] : [];
    })
  );
}

/** N1: each row's place among the rows of its title, for the rows whose title another row shares. */
function titleOrdinals(rows: readonly BulkRow[]): Map<string, { nth: number; count: number }> {
  const groups = new Map<string, BulkRow[]>();
  for (const row of rows) {
    const key = titleKey(row.title);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const out = new Map<string, { nth: number; count: number }>();
  for (const group of groups.values())
    if (group.length > 1)
      group.forEach((row, at) => out.set(row.key, { nth: at + 1, count: group.length }));
  return out;
}

/**
 * A link's text with its last two words kept on one line (r3b): "Juntar a “Notas” (a 1ª)" never
 * wraps inside "(a 1ª)", and "Juntar ao capítulo 10" never leaves the number alone on a line.
 */
function keepLastTwo(text: string): ReactNode {
  const words = text.split(" ");
  if (words.length < 3) return <span className="whitespace-nowrap">{text}</span>;
  return (
    <>
      {`${words.slice(0, -2).join(" ")} `}
      <span className="whitespace-nowrap">{words.slice(-2).join(" ")}</span>
    </>
  );
}

/** An ordinal as each locale writes it after its article ("2ª", "2nd", "2.ª", "2e", "1re"). */
function ordinalText(nth: number, locale: string): string {
  if (locale.startsWith("en")) {
    const suffix: Record<string, string> = { one: "st", two: "nd", few: "rd", other: "th" };
    return `${nth}${suffix[new Intl.PluralRules("en", { type: "ordinal" }).select(nth)] ?? "th"}`;
  }
  if (locale.startsWith("fr")) return nth === 1 ? "1re" : `${nth}e`;
  if (locale.startsWith("es")) return `${nth}.ª`;
  return `${nth}ª`;
}

/** The cue's words per note, singular then plural (S4, N5). */
const belowNoteKeys: Readonly<Record<string, readonly [MessageKey, MessageKey]>> = {
  clash: ["import.bulk.below.clashOne", "import.bulk.below.clash"],
  library: ["import.bulk.below.libraryOne", "import.bulk.below.library"],
  repeat: ["import.bulk.below.repeatOne", "import.bulk.below.repeat"],
  leftOut: ["import.bulk.below.leftOutOne", "import.bulk.below.leftOut"],
  saved: ["import.bulk.below.savedOne", "import.bulk.below.saved"],
  failed: ["import.bulk.below.failedOne", "import.bulk.below.failed"]
};

/** A row named in a sentence: its title, and which of the rows of that title it is (N1). */
type Named = { title: string; which: string };

function RowView({
  t,
  unit,
  idBase,
  row,
  which,
  status,
  attempted,
  disabled,
  typedValue,
  onNumber,
  onChangeNumber,
  onNumberLeft,
  duplicate,
  anchorWhich,
  holderWhich,
  answer,
  onAnswer,
  leftOut,
  canLeaveOut,
  anchors,
  releasedBy,
  sameTitle,
  freed,
  pastPlan,
  unchecked,
  onLeaveOut,
  onPutBack
}: {
  t: Translator;
  unit: PartUnit;
  idBase: string;
  row: BulkRow;
  /** This row's place among the rows of its title (N1), "" when its title is its own. */
  which: string;
  status: RowStatus | undefined;
  attempted: boolean;
  disabled: boolean;
  /** The number the person is typing on this row: the field stays while they do, showing it. */
  typedValue: string | undefined;
  onNumber: (value: string) => void;
  /** "mudar": opens the field on the number the app chose. */
  onChangeNumber: () => void;
  /** The field was left (an empty one gives the row back to the app's choice). */
  onNumberLeft: () => void;
  duplicate: RowDuplicate | null;
  /** The repeated row's place among the rows of its title (N1). */
  anchorWhich: string;
  /** The clash's holding row's place among the rows of its title (N1). */
  holderWhich: string;
  answer: DuplicateAnswer;
  onAnswer: (answer: DuplicateAnswer, of: RowDuplicate) => void;
  /** The person left this row out (T243): no number, nothing created. */
  leftOut: boolean;
  /**
   * "Deixar de fora" is offered here (T243 R4): on a row whose number clashes; after an attempt, on
   * every row still missing.
   */
  canLeaveOut: boolean;
  /** The repeats whose "Não criar" hangs on this row: leaving it out creates them (R1 d). */
  anchors: readonly Named[];
  /** This row's "Não criar" went when the row it repeated stopped being created (R1 c, V2). */
  releasedBy: Named | null;
  /**
   * This row shares its title with other rows to create (M4): its place among the rows of its title
   * (`nth` of `total`, as "(a Nª)" says it) and how many of them will be created (m2).
   */
  sameTitle: { nth: number; total: number; count: number } | null;
  /** The row is not created and the numbers created skip its number: that number is free (point 6). */
  freed: string | null;
  /** The row's free number is past the plan's end: the plan's last number. */
  pastPlan: string | null;
  /** The row is past the duplicate check's limit (L4a). */
  unchecked: boolean;
  onLeaveOut: () => void;
  /** "Incluir de novo": the row comes back with the number it had. */
  onPutBack: () => void;
}) {
  const words = t(row.words === 1 ? "import.bulk.wordsOne" : "import.bulk.words", {
    values: { count: new Intl.NumberFormat(t.locale).format(row.words) }
  });
  const pages = row.pages
    ? t("sourcePage.parts.pages", { values: { pages: row.pages.start } })
    : null;
  const open = isOpen(row, status);
  const skipping = open && duplicate !== null && answer === "skip";
  // T243 R4: the person's leave-out only (open, or kept out by a save), never a "Não criar" row.
  const out = leftOut && (open || status?.kind === "kept");
  // Where the same text already is: "“Título”, em “Livro”", or the other row of this paste.
  const dupValues =
    duplicate?.kind === "library"
      ? { title: duplicate.found.title, container: duplicate.found.parentTitle ?? "", which: "" }
      : {
          title: duplicate?.kind === "repeat" ? duplicate.of : "",
          container: "",
          which: anchorWhich
        };
  const dupIn = duplicate?.kind === "library" && duplicate.found.parentTitle !== null;
  const named = `${row.title}${which}`;
  // B-rows: one right edge for every row's count or state.
  const state =
    row.existing && !status ? (
      <span className="text-secondary-foreground">{t(byUnit("import.bulk.existing", unit))}</span>
    ) : status?.kind === "saved" ? (
      <span className="inline-flex items-center gap-1 text-secondary-foreground">
        <Check aria-hidden="true" className="size-3.5 text-success" />
        {t("import.bulk.saved")}
      </span>
    ) : out ? (
      <span className="inline-flex items-center gap-1 text-secondary-foreground">
        <Ban aria-hidden="true" className="size-3.5" />
        {t("import.bulk.leftOut")}
      </span>
    ) : status?.kind === "kept" ? (
      <span className="inline-flex items-center gap-1 text-secondary-foreground">
        <Copy aria-hidden="true" className="size-3.5" />
        {t("import.bulk.dup.notCreated")}
      </span>
    ) : status?.kind === "saving" ? (
      <span className="inline-flex items-center gap-1 text-secondary-foreground">
        <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />
        {t("import.bulk.saving")}
      </span>
    ) : status?.kind === "failed" ? (
      <span className="inline-flex items-center gap-1 text-foreground">
        <AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />
        {t("import.bulk.notSaved")}
      </span>
    ) : skipping ? (
      <span className="text-secondary-foreground">{t("import.bulk.dup.willSkip")}</span>
    ) : attempted ? (
      <span className="text-secondary-foreground">{t("import.bulk.waiting")}</span>
    ) : (
      <span className="text-secondary-foreground tabular-nums">
        {[words, pages].filter(Boolean).join(" · ")}
      </span>
    );
  const clash = open && !skipping && !out && row.clash;
  const editable = open && !skipping && !out && (Boolean(row.clash) || typedValue !== undefined);
  // The app chose this number (a free one, or the plan's): the person can change it ("mudar").
  const chosenByApp =
    open &&
    !skipping &&
    !out &&
    !attempted &&
    (row.numberFrom === "free" || row.numberFrom === "plan");
  const changeName = t("import.bulk.changeName", { values: { title: named } });
  // Only where the app chose the number, in the quiet tone (M4, Q3): the next free one (past the
  // plan's end, said so), or the plan's for a heading with no number of its own; then what else
  // this row is (a title another row shares, a text past the check).
  const tags = [
    // A "Não criar" row takes no number: where its number came from is not said (point 6 says it
    // stays free instead).
    open && !out && !skipping && row.numberFrom === "free" && row.number ? (
      <span key="free" className="text-xs text-muted-foreground" data-bulk-free="">
        {pastPlan !== null
          ? t("import.bulk.freePastPlan", { values: { last: pastPlan } })
          : t("import.bulk.freeSlot")}
      </span>
    ) : open && !out && !skipping && row.numberFrom === "plan" && row.number ? (
      <span key="plan" className="text-xs text-muted-foreground" data-bulk-plan-number="">
        {t("import.bulk.planNumber")}
      </span>
    ) : null,
    // An inline link is no control while a save runs (it would draw a box in a line of text).
    chosenByApp && !editable && row.number && !disabled ? (
      <Button
        key="change"
        type="button"
        variant="link"
        size="sm"
        data-bulk-change={row.index}
        // The link's text lines up with the tags (its box's padding outside the line), also when
        // it wraps to a line of its own.
        className="-mx-2.5 -my-1 align-baseline"
        aria-label={changeName}
        title={changeName}
        onClick={onChangeNumber}
      >
        {t("import.bulk.change")}
      </Button>
    ) : null,
    sameTitle && open && !out ? (
      <span key="same" className="text-xs text-muted-foreground" data-bulk-same-title="">
        {sameTitle.count === sameTitle.total
          ? t("import.bulk.sameTitleRow", {
              values: { nth: sameTitle.nth, count: sameTitle.count }
            })
          : t("import.bulk.sameTitleRowSome", { values: sameTitle })}
      </span>
    ) : null,
    // Point 6 (r3b): a "Não criar" row whose number the others skip: that number stays free.
    skipping && freed !== null ? (
      <span key="freed" className="text-xs text-muted-foreground" data-bulk-freed="">
        {t("import.bulk.freeNumberOne", { values: { number: freed } })}
      </span>
    ) : null,
    unchecked && open && !out ? (
      <span key="unchecked" className="text-xs text-muted-foreground" data-bulk-unchecked="">
        {t("import.bulk.uncheckedRow")}
      </span>
    ) : null
  ].filter(Boolean);
  return (
    <div
      className={cn(
        "col-span-full grid min-h-12 grid-cols-subgrid items-center border-b border-border px-2 py-2",
        clash || (open && duplicate) ? "bg-soft" : null
      )}
      data-bulk-row={row.index}
      data-state={row.existing && !status ? "existing" : (status?.kind ?? "new")}
      {...(duplicate ? { "data-bulk-duplicate": duplicate.kind } : {})}
    >
      {out ? (
        <Ban aria-hidden="true" className="size-3.5 self-start mt-1.5 text-muted-foreground" />
      ) : (
        <FileText aria-hidden="true" className="size-3.5 self-start mt-1.5 text-muted-foreground" />
      )}
      {editable ? (
        <Input
          id={`${idBase}-number`}
          data-bulk-number={row.index}
          value={typedValue ?? row.number ?? ""}
          invalid={Boolean(clash)}
          maxLength={100}
          disabled={disabled}
          aria-label={t("import.bulk.numberName", { values: { title: named } })}
          {...(clash ? { "aria-describedby": `${idBase}-clash` } : {})}
          onChange={(event) => onNumber(event.target.value)}
          onBlur={onNumberLeft}
          className="h-8 self-start px-1 text-center tabular-nums"
        />
      ) : (
        <span className="self-start pt-0.5 text-right text-sm whitespace-nowrap text-muted-foreground tabular-nums">
          {out ? "" : (row.number ?? "")}
        </span>
      )}
      <span className="grid min-w-0 gap-1">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span
            className={cn(
              "min-w-0 font-reading text-reading leading-snug [overflow-wrap:anywhere]",
              (row.existing && !status) || skipping || out || status?.kind === "kept"
                ? "text-secondary-foreground"
                : "text-foreground",
              !row.ownTitle && "text-secondary-foreground"
            )}
          >
            {row.title}
          </span>
          {!row.ownTitle ? (
            <span className="text-xs text-secondary-foreground">
              {t("sourcePage.plan.noOwnTitle")}
            </span>
          ) : null}
        </span>
        {tags.length > 0 ? (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5" data-bulk-tags="">
            {tags}
          </span>
        ) : null}
        {status?.kind === "failed" ? (
          // B-resume: the stop's reason on its row, where "não salvo" is.
          <span className="text-sm text-foreground [text-wrap:pretty]" data-bulk-failed="">
            {t("import.bulk.failedRow", { values: { reason: t(reasonOf(status.reason)) } })}
          </span>
        ) : null}
        {clash ? (
          <span className="grid justify-items-start gap-1.5" data-bulk-clash="">
            <span id={`${idBase}-clash`} className="text-sm text-foreground">
              {t(
                // Q4, V5: the same value written in another style ("1" beside "I") says so.
                row.clash!.otherStyle
                  ? "import.bulk.clashStyle"
                  : row.clash!.kind === "written"
                    ? "import.bulk.clashWrittenRow"
                    : "import.bulk.clashRowRow",
                {
                  values: {
                    number: row.number ?? "",
                    holder: row.clash!.title,
                    which: holderWhich,
                    holderNumber: row.clash!.number ?? "",
                    free: row.clash!.free ?? ""
                  }
                }
              )}
            </span>
          </span>
        ) : out ? (
          // R4: the way back, before and after an attempt; on its own line, with air above it.
          <span className="grid justify-items-start gap-1.5" data-bulk-left-out="">
            <span className="text-sm text-secondary-foreground" data-bulk-left-out-line="">
              {freed !== null
                ? t("import.bulk.leftOutFree", { values: { number: freed } })
                : t("import.bulk.leftOutLine")}
            </span>
            {disabled ? null : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                data-bulk-put-back={row.index}
                aria-label={t("import.bulk.putBackName", { values: { title: named } })}
                onClick={onPutBack}
              >
                {t("import.bulk.putBack")}
              </Button>
            )}
          </span>
        ) : row.opening && !(open && duplicate) && status?.kind !== "kept" ? (
          <span className="line-clamp-2 min-w-0 text-sm text-secondary-foreground [overflow-wrap:anywhere]">
            {row.opening}
          </span>
        ) : null}
        {status?.kind === "kept" && duplicate ? (
          <span className="text-sm text-secondary-foreground" data-bulk-kept="">
            {t(
              duplicate.kind === "repeat"
                ? "import.bulk.dup.keptRepeat"
                : dupIn
                  ? "import.bulk.dup.keptIn"
                  : "import.bulk.dup.kept",
              {
                values: dupValues
              }
            )}
          </span>
        ) : null}
        {/* V2: a "Não criar" released with its anchor always says so, also while the row is still a
            repeat of another row: it is asked again below, never answered for the person. */}
        {releasedBy !== null && open && !out ? (
          <span className="text-sm text-foreground [text-wrap:pretty]" data-bulk-released="">
            {t("import.bulk.released", { values: releasedBy })}
          </span>
        ) : null}
        {open && duplicate && status?.kind !== "kept" ? (
          <span className="grid gap-1.5" data-bulk-found="">
            <span className="text-sm text-foreground [overflow-wrap:anywhere]">
              {t(
                duplicate.kind === "repeat"
                  ? "import.bulk.dup.repeat"
                  : dupIn
                    ? "import.bulk.dup.libraryIn"
                    : "import.bulk.dup.library",
                {
                  values: dupValues
                }
              )}
            </span>
            <RadioGroup<DuplicateAnswer>
              label={t("import.bulk.dup.label", { values: { title: named } })}
              hideLabel
              orientation="horizontal"
              value={answer}
              disabled={disabled}
              onValueChange={(next) => onAnswer(next, duplicate)}
              options={duplicateChoices.map((choice) => ({
                value: choice.value,
                label: t(choice.label)
              }))}
            />
          </span>
        ) : null}
        {/* T243: the other way out, as visible as the field: this row is not created and holds no
            number; "Incluir de novo" takes it back, in the same style. R1 d: what it does to a
            repeat is said first. */}
        {canLeaveOut && open && !out && !skipping && !disabled ? (
          <span className="grid justify-items-start gap-1" data-bulk-leave="">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-bulk-leave-out={row.index}
              aria-label={t("import.bulk.leaveOutName", { values: { title: named } })}
              {...(anchors.length > 0 ? { "aria-describedby": `${idBase}-anchors` } : {})}
              onClick={onLeaveOut}
            >
              {t("import.bulk.leaveOut")}
            </Button>
            {anchors.length > 0 ? (
              <span
                id={`${idBase}-anchors`}
                className="text-xs text-secondary-foreground [text-wrap:pretty]"
                data-bulk-leave-anchors=""
              >
                {t(
                  anchors.length === 1
                    ? "import.bulk.leaveOutAnchorOne"
                    : "import.bulk.leaveOutAnchor",
                  {
                    values: { ...anchors[0]!, count: anchors.length }
                  }
                )}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      <span className="self-start justify-self-end pt-1 text-right text-xs whitespace-nowrap">
        {state}
      </span>
    </div>
  );
}
