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
  useRowsBelow
} from "../../source/parts/rows-below";
import {
  anchoredOn,
  bulkRows,
  chooseNumbers,
  leadCandidate,
  setAnswer,
  bulkTally,
  duplicateCheckLimit,
  duplicateOf,
  duplicateScope,
  findDuplicates,
  isLeftOut,
  isOpen,
  isSkipped,
  saveBulk,
  titleKey,
  type BulkRow,
  type ChosenNumbers,
  type DuplicateAnswer,
  type FrozenAnswer,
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
  joinLead: boolean;
  level: number | null;
  statuses: Record<string, RowStatus>;
  /** The numbers and the lead's row as the first attempt sent them (C6). */
  frozen: Record<string, string>;
  /**
   * A first attempt started on this text (Z1): set before it sends a row, for every kind (a kind
   * with no number field freezes no number), and the one condition that stops choosing again.
   */
  tried: boolean;
  leadAt: number | null | undefined;
  typed: Record<number, string>;
  /** The numbers the app chose when the preview was built from this text (N1). */
  chosen: Chosen | null;
  /** What the preview found in the Library per row key, and the person's answers (K1). */
  found: Record<string, LibraryDuplicate | null>;
  answers: Record<string, FrozenAnswer>;
  /** The row the person joined the lead to, by key (T243 R2); null while it is not joined. */
  leadKey: string | null;
  /**
   * Rows whose "Não criar" on a repeat went when its anchor stopped being created (T243 R1 c), by
   * row key, with the anchor's key: the row says why it is now created.
   */
  released: Record<string, string>;
  /** The join undone because its row stopped being created: that row's name, said on the lead. */
  leadUndone: string | null;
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
  const [joinLead, setJoinLead] = useState(() => seed?.joinLead ?? kept?.joinLead ?? false);
  const [level, setLevel] = useState<number | null>(() => kept?.level ?? null);
  const [statuses, setStatuses] = useState<Record<string, RowStatus>>(() => kept?.statuses ?? {});
  const [frozen, setFrozen] = useState<Record<string, string>>(() => kept?.frozen ?? {});
  const [tried, setTried] = useState(() => kept?.tried ?? false);
  const [leadAt, setLeadAt] = useState<number | null | undefined>(() => kept?.leadAt);
  const [typed, setTyped] = useState<Record<number, string>>(() => kept?.typed ?? {});
  const [chosen, setChosen] = useState<Chosen | null>(() => kept?.chosen ?? null);
  const [found, setFound] = useState<Record<string, LibraryDuplicate | null>>(
    () => kept?.found ?? {}
  );
  const [answers, setAnswers] = useState<Record<string, FrozenAnswer>>(() => kept?.answers ?? {});
  const [leadKey, setLeadKey] = useState<string | null>(() => kept?.leadKey ?? null);
  const [released, setReleased] = useState<Record<string, string>>(() => kept?.released ?? {});
  const [leadUndone, setLeadUndone] = useState<string | null>(() => kept?.leadUndone ?? null);
  // The undone join's row by key, for what the header says of it (T243: one fact said once, and
  // nothing said of a row taken back); a session restored knows only its name.
  const [leadUndoneKey, setLeadUndoneKey] = useState<string | null>(null);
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
            joinLead,
            kind,
            plan: container.plan?.entries ?? null,
            parts,
            frozen,
            ...(leadAt === undefined ? {} : { leadAt })
          })
        };
  if (choice !== chosen) setChosen(choice);
  const rows = useMemo(
    () =>
      bulkRows({
        split,
        joinLead,
        kind,
        plan: container.plan?.entries ?? null,
        parts,
        frozen,
        typed,
        skipped,
        saved,
        chosen: choice.numbers,
        leadKey,
        ...(leadAt === undefined ? {} : { leadAt })
      }),
    [
      split,
      joinLead,
      kind,
      container.plan,
      parts,
      frozen,
      typed,
      skipped,
      saved,
      choice.numbers,
      leadAt,
      leadKey
    ]
  );
  // T243 R2: a join is pinned to its row when it is made (a seeded or kept join, on its first read).
  if (joinLead && leadKey === null && leadAt === undefined) {
    const pinned = leadCandidate({
      split,
      joinLead,
      kind,
      plan: container.plan?.entries ?? null,
      parts,
      skipped,
      saved
    });
    if (pinned !== null) setLeadKey(pinned);
  }
  // A screen's seeded states land on its rows by index.
  const [seeded] = useState(() => seed?.statuses);
  const shown: Record<string, RowStatus> = useMemo(() => {
    if (!seeded) return statuses;
    const out: Record<string, RowStatus> = { ...statuses };
    rows.forEach((row) => {
      const status = seeded[row.index];
      if (status && !out[row.key]) out[row.key] = status;
    });
    return out;
  }, [statuses, seeded, rows]);
  const tally = bulkTally(rows, shown, found, answers);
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
      joinLead,
      level,
      statuses,
      frozen,
      tried,
      leadAt,
      typed,
      chosen,
      found,
      answers,
      leadKey,
      released,
      leadUndone,
      left: JSON.parse(leftKey) as KeptRow[]
    });
  }, [
    leftKey,
    leadKey,
    released,
    leadUndone,
    container.id,
    text,
    joinLead,
    level,
    statuses,
    frozen,
    tried,
    leadAt,
    typed,
    chosen,
    found,
    answers
  ]);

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
    const fallback =
      at("[data-bulk-again]") ?? at("[data-bulk-discard]") ?? at("[data-bulk-cancel]");
    (at("[data-bulk-number][aria-invalid=true]") ?? (available ? save : fallback))?.focus();
  }

  useEffect(() => {
    if (view === "text") field.current?.focus();
    else focusPreview();
    // H1: a paste opened again after a stop lands on the row it is about, whole above the footer.
    const stoppedAt = tally.stopped?.index;
    if (view === "preview" && stoppedAt !== undefined)
      window.requestAnimationFrame(() =>
        showAboveFooter(
          root.current?.querySelector(`[data-bulk-row="${stoppedAt}"]`) ?? null,
          footer.current
        )
      );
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
    // C6: the first attempt freezes every number and the lead's row; a retry or a re-paste keeps them.
    if (!attempted) {
      setTried(true);
      setFrozen(
        Object.fromEntries(rows.flatMap((row) => (row.number ? [[row.key, row.number]] : [])))
      );
      setLeadAt(joinLead ? (rows.find((row) => row.leadJoined)?.index ?? null) : null);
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
    const change = setAnswer(answers, row, next);
    setAnswers(change.answers);
    setReleased((current) => {
      const out = { ...current };
      delete out[row.key];
      if (next === null)
        for (const [key, anchor] of Object.entries(out)) if (anchor === row.key) delete out[key];
      for (const key of change.released) out[key] = row.key;
      return out;
    });
    if (next?.answer === "skip" && row.leadJoined) {
      setJoinLead(false);
      setLeadKey(null);
      setLeadUndone(nameOf(row));
      setLeadUndoneKey(row.key);
    }
    // A row taken back, and a repeat whose anchor went, are open again (R1 c, R4): a save that kept
    // them out no longer does.
    const opened = [...change.released, ...(next === null ? [row.key] : [])].filter(
      (key) => statuses[key]?.kind === "kept"
    );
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
  // M2: a row whose number clashes waits for another; S1: the header counts it among what will be
  // created once nothing blocks, named after the numbers ("6, 8, 10 e “Notas”, que espera outro
  // número"), and the button carries the same count.
  const waitingClashes = attempted ? [] : tally.clashes.filter((row) => row.clash !== null);
  const waitingItem =
    waitingClashes.length === 1
      ? t("import.bulk.waitingOne", { values: { title: waitingClashes[0]!.title } })
      : waitingClashes.length > 1
        ? t("import.bulk.waitingMany", { values: { count: waitingClashes.length } })
        : null;
  const listed = [...toCreateNumbers, ...(waitingItem ? [waitingItem] : [])];
  const createCount = tally.missing.length;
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
        ? t(
            createCount === 1
              ? byUnit("import.bulk.willCreateOne", unit)
              : byUnit("import.bulk.willCreate", unit),
            { values: { count: createCount, numbers: listText(listed, t.locale) } }
          )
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
  // M4: rows that share a title are said once, plainly; each is created.
  // T243: a title shared only with a row left out is shared with nothing that will be created.
  const createdTitles = new Map<string, number>();
  for (const row of tally.missing)
    if (!row.repeatOf)
      createdTitles.set(titleKey(row.title), (createdTitles.get(titleKey(row.title)) ?? 0) + 1);
  const sameTitles = attempted
    ? []
    : tally.missing.filter(
        (row) => !row.repeatOf && (createdTitles.get(titleKey(row.title)) ?? 0) > 1
      );
  const sameLine =
    sameTitles.length === 2 && titleKey(sameTitles[0]!.title) === titleKey(sameTitles[1]!.title)
      ? t(byUnit("import.bulk.sameTitleTwo", unit), { values: { title: sameTitles[0]!.title } })
      : sameTitles.length > 0
        ? t(byUnit("import.bulk.sameTitleMany", unit), { values: { count: sameTitles.length } })
        : null;
  // L4a: rows past the check's limit are created without it, and said so once the check ends.
  const beyondLine =
    view === "preview" && !attempted && !checking && scope.beyond > 0
      ? t(scope.beyond === 1 ? "import.bulk.dup.beyondOne" : "import.bulk.dup.beyond", {
          values: { count: scope.beyond, limit: duplicateCheckLimit }
        })
      : null;
  // M2, W4: why the button cannot be pressed, said beside it: a number to change, or nothing to create
  // (a state, not a fault: the neutral glyph).
  const blockedLine =
    view !== "preview" || saving
      ? null
      : nothingLine
        ? t("import.bulk.blocked.nothing")
        : waitingClashes.length === 0
          ? null
          : waitingClashes.length === 1
            ? t("import.bulk.blocked.one", { values: { title: waitingClashes[0]!.title } })
            : t("import.bulk.blocked.many", { values: { count: waitingClashes.length } });
  // Q1: the duplicate check ran and has ended (said once, politely).
  const checkEnded =
    view === "preview" && !attempted && !saving && !checking && scope.checkable.length > 0;
  const stopped = tally.stopped;
  const stoppedStatus = stopped ? shown[stopped.key] : undefined;
  // H1: "Ver a linha" brings the first duplicate row into view and focuses its choice.
  const firstDuplicate = tally.duplicates[0] ?? null;
  // W3: one sentence per kind: a text already in the Library, a text repeated in this paste.
  // T243: the sentence says what the answers given make happen; the default is named only while no
  // row of that kind has an answer ("Por padrão, os dois são criados" read false after "Não criar").
  const duplicateSentence = (kind: "library" | "repeat") => {
    const ofKind = tally.duplicates.filter(
      (row) => duplicateOf(row, found, answers)?.kind === kind
    );
    const count = ofKind.length;
    if (count === 0) return null;
    const answeredAny = ofKind.some((row) => answers[row.key] !== undefined);
    const skips = ofKind.filter((row) => answers[row.key]?.answer === "skip").length;
    const keys: Record<"default" | "create" | "skip", [MessageKey, MessageKey]> =
      kind === "library"
        ? {
            default: ["import.bulk.dup.statusLibraryOne", "import.bulk.dup.statusLibrary"],
            create: ["import.bulk.dup.libraryCreateOne", "import.bulk.dup.libraryCreate"],
            skip: ["import.bulk.dup.librarySkipOne", "import.bulk.dup.librarySkip"]
          }
        : {
            default: ["import.bulk.dup.statusRepeatOne", "import.bulk.dup.statusRepeat"],
            create: ["import.bulk.dup.repeatCreateOne", "import.bulk.dup.repeatCreate"],
            skip: ["import.bulk.dup.repeatSkipOne", "import.bulk.dup.repeatSkip"]
          };
    if (answeredAny && skips > 0 && skips < count)
      return t(
        kind === "library" ? "import.bulk.dup.libraryMixed" : "import.bulk.dup.repeatMixed",
        {
          values: { count, create: count - skips }
        }
      );
    const [one, many] = keys[!answeredAny ? "default" : skips === 0 ? "create" : "skip"];
    return t(count === 1 ? one : many, { values: { count } });
  };
  // T243: said in the header's account with "Ver a linha", not in the pinned footer: the footer keeps
  // only what is read at the click, so the rows keep the window's height.
  const duplicateStatus =
    view === "preview" && !attempted && !nothingLine && tally.duplicates.length > 0
      ? [duplicateSentence("library"), duplicateSentence("repeat")].filter(Boolean).join(" ")
      : null;
  const status =
    view !== "preview"
      ? null
      : stopped && stoppedStatus?.kind === "failed"
        ? // H4: the count is the kicker's ("2 de 3 capítulos salvos"), said once.
          t(byUnit("import.bulk.stopped", unit), {
            values: { part: nameOf(stopped), reason: t(reasonOf(stoppedStatus.reason)) }
          })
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
  // G4: what the button does, where it is pressed.
  const savedNames = tally.saved.map(nameOf);
  const consequence =
    view === "text"
      ? t(byUnit("import.bulk.next", unit))
      : attempted && tally.missing.length > 0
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
        : t(
            mode === "storeOnly"
              ? byUnit("import.bulk.eachStoreOnly", unit)
              : byUnit("import.bulk.each", unit)
          );
  // T243: before an attempt, what each row becomes is said with the choice of what comes after,
  // in the page; the footer says it only for the text (what the button opens) and for a retry.
  const consequenceInFooter = view === "text" || attempted;
  const headingsMark = "#".repeat(split.level ?? 1);
  // R2: the lead's row is the joined one, else the first row that will be created (never a
  // written, skipped or left-out row), named as that row is shown.
  const leadRow =
    rows.find((row) => row.leadJoined) ??
    rows.find((row) => !row.existing && !isSkipped(row, answers)) ??
    null;
  const joined = rows.some((row) => row.leadJoined);
  // T243: what happens to the text before the first heading is said in the header's account, where
  // the person decides, not only under the list: left out, or the part it goes into. An undone join
  // is said while its row stays out; a row taken back is created, and the lead reads as any lead
  // not joined.
  const undoneSaid =
    !joinLead &&
    leadUndone !== null &&
    (leadUndoneKey === null ||
      rows.some((row) => row.key === leadUndoneKey && isSkipped(row, answers)));
  const leadLine =
    !split.lead || attempted || nothingLine
      ? null
      : undoneSaid
        ? t(byUnit("import.bulk.leadUndoneLine", unit), { values: { number: leadUndone } })
        : leadRow && !joinLead
          ? t(byUnit("import.bulk.leadHint", unit), { values: { number: nameOf(leadRow) } })
          : joinLead && leadRow && !isSkipped(leadRow, answers)
            ? t(byUnit("import.bulk.leadInLine", unit), { values: { number: nameOf(leadRow) } })
            : t("import.bulk.leadOutAlone");
  // T243: the rows the person left out (a clash they chose not to renumber), said with the account.
  // The row whose join was undone is said once, by the lead's line ("onde você o juntou, não será
  // criado"), not again as left out.
  const leftOutRows = attempted
    ? []
    : rows.filter(
        (row) =>
          isLeftOut(row, answers) && !(undoneSaid && leadLine !== null && row.key === leadUndoneKey)
      );
  const leftOutLine =
    leftOutRows.length === 0
      ? null
      : leftOutRows.length === 1
        ? t("import.bulk.leftOutHeadOne", { values: { title: leftOutRows[0]!.title } })
        : t("import.bulk.leftOutHead", { values: { count: leftOutRows.length } });
  // T243: rows numbered past the plan say so where the count is (a 12-chapter plan, rows 13 to 15).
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
  const pastPlanLine =
    pastPlanRows.length === 0
      ? null
      : t(pastPlanRows.length === 1 ? "import.bulk.pastPlanOne" : "import.bulk.pastPlan", {
          values: {
            numbers: listText(
              pastPlanRows.map((row) => row.number!),
              t.locale
            ),
            last: planLast
          }
        });
  const accountLines = [sameLine, pastPlanLine, leadLine, leftOutLine].filter(
    (line): line is string => line !== null
  );
  const estimateText = view === "text" ? text : tally.missing.map((row) => row.text).join("\n\n");
  const afterLabel: MessageKey =
    attempted && tally.missing.length > 0
      ? byUnit("import.bulk.after.labelRetry", unit)
      : "import.bulk.after.label";

  return (
    <section
      ref={root}
      className="max-w-[37.5rem]"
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
              setLeadAt(undefined);
              setTyped({});
              // P3: the answers on duplicates go with the text they answered.
              setAnswers({});
              setReleased({});
              setLeadKey(null);
              setLeadUndone(null);
              setLeadUndoneKey(null);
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
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-sm">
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
            {attempted ? (
              <Button
                type="button"
                variant="link"
                size="sm"
                disabled={saving}
                data-bulk-discard=""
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
            ) : (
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
          {split.levels.length > 1 && !attempted ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
              <span id={`${id}-level`}>{t("import.bulk.levelLabel")}</span>
              <ToggleGroup
                label={t("import.bulk.levelLabel")}
                value={String(split.level ?? split.levels[0])}
                onValueChange={(next) => {
                  setStatuses({});
                  setTyped({});
                  setLevel(Number(next));
                }}
              >
                {split.levels.map((each) => (
                  <ToggleGroupItem key={each} value={String(each)}>
                    {"#".repeat(each)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}
          {/* Nothing read as a part: no count of zero, the status says why. */}
          {rows.length > 0 ? (
            // H5: one fact per line when there is more than the count (what will be created; what
            // waits and why; the same-title note), the written parts last and quiet.
            <div
              className="m-0 grid gap-0.5 text-sm text-foreground [text-wrap:pretty]"
              data-bulk-kicker=""
            >
              {nothingLine ? (
                <span className="block font-semibold">{nothingLine}</span>
              ) : accountLines.length > 0 || duplicateStatus ? (
                <>
                  <span className="block font-semibold [text-wrap:balance]">{`${kicker}.`}</span>
                  {accountLines.map((line) => (
                    <span
                      key={line}
                      className="block"
                      {...(line === leadLine ? { "data-bulk-lead-line": "" } : {})}
                    >
                      {line}
                    </span>
                  ))}
                  {/* H1, T243: a row that needs a decision is one click away from the account. */}
                  {duplicateStatus ? (
                    <span className="block" data-bulk-duplicates="">
                      {duplicateStatus}
                      {firstDuplicate ? (
                        <>
                          {" "}
                          <Button
                            type="button"
                            variant="link"
                            size="sm"
                            data-bulk-see-duplicate=""
                            className="-my-1 align-baseline"
                            onClick={() =>
                              below.show(
                                root.current?.querySelector(
                                  `[data-bulk-row="${firstDuplicate.index}"]`
                                ) ?? null
                              )
                            }
                          >
                            {t(
                              tally.duplicates.length === 1
                                ? "import.bulk.dup.seeRow"
                                : "import.bulk.dup.seeFirst"
                            )}
                          </Button>
                        </>
                      ) : null}
                    </span>
                  ) : null}
                  {writtenLine ? (
                    <span className="block text-secondary-foreground">{writtenLine}</span>
                  ) : null}
                </>
              ) : (
                <span className="block">
                  <span className="font-semibold">{kicker}</span>
                  {attempted ? null : "."}
                  {!attempted && writtenLine ? (
                    <span className="text-secondary-foreground">{` ${writtenLine}`}</span>
                  ) : null}
                </span>
              )}
              {checking ? (
                <span className="block text-secondary-foreground" data-bulk-checking="">
                  {t("import.bulk.dup.checking")}
                </span>
              ) : beyondLine ? (
                <span className="block text-secondary-foreground" data-bulk-unchecked="">
                  {beyondLine}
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
                  data-bulk-lead={joined ? "joined" : "out"}
                >
                  <Ban aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span />
                  {/* G8: not a part, so not drawn as one (no reading face). */}
                  <span className="min-w-0 text-sm text-secondary-foreground">
                    {t("import.bulk.lead")}
                    <span className="block text-xs text-muted-foreground">
                      {t(split.lead.words === 1 ? "import.bulk.wordsOne" : "import.bulk.words", {
                        values: { count: new Intl.NumberFormat(t.locale).format(split.lead.words) }
                      })}
                      {joined && leadRow
                        ? ` · ${t(byUnit("import.bulk.leadJoined", unit), {
                            values: { number: nameOf(leadRow) }
                          })}`
                        : undoneSaid
                          ? ` · ${t(byUnit("import.bulk.leadUndone", unit), {
                              values: { number: leadUndone }
                            })}`
                          : ""}
                    </span>
                  </span>
                  {leadRow && !attempted ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      data-bulk-join={joined ? "joined" : "out"}
                      onClick={() => {
                        setStatuses({});
                        setLeadUndone(null);
                        setLeadUndoneKey(null);
                        // R2: the join is pinned to the row it names; separating forgets it.
                        setLeadKey(joined ? null : leadRow.key);
                        setJoinLead(!joined);
                      }}
                    >
                      {joined
                        ? t("import.bulk.leadSeparate")
                        : t(byUnit("import.bulk.leadJoin", unit), {
                            values: { number: nameOf(leadRow) }
                          })}
                    </Button>
                  ) : (
                    <span className="text-xs whitespace-nowrap text-secondary-foreground">
                      {t(joined ? "import.bulk.leadIn" : "import.bulk.leadOut")}
                    </span>
                  )}
                </div>
              </li>
            ) : null}
            {rows.map((row) => (
              <li
                key={row.key}
                className="col-span-full grid grid-cols-subgrid"
                // H1, S4: what the cue counts when the fold hides the row: after an attempt, saved or
                // not; before, a Library duplicate still open.
                data-below-note={
                  attempted
                    ? shown[row.key]?.kind === "saved"
                      ? "saved"
                      : shown[row.key]?.kind === "failed"
                        ? "failed"
                        : undefined
                    : isOpen(row, shown[row.key]) &&
                        duplicateOf(row, found, answers)?.kind === "library"
                      ? "library"
                      : undefined
                }
              >
                <RowView
                  t={t}
                  unit={unit}
                  idBase={`${id}-${row.index}`}
                  row={row}
                  status={shown[row.key]}
                  attempted={attempted}
                  disabled={saving}
                  typedValue={typed[row.index]}
                  onNumber={(value) => setTyped((current) => ({ ...current, [row.index]: value }))}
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
                  duplicate={duplicateOf(row, found, answers)}
                  answer={answers[row.key]?.answer ?? "create"}
                  onAnswer={(answer, of) =>
                    // L1: frozen by the row's key with what it answered, as the numbers are.
                    answerRow(row, { answer, of })
                  }
                  leftOut={isLeftOut(row, answers)}
                  canLeaveOut={attempted ? isOpen(row, shown[row.key]) : row.clash !== null}
                  anchors={anchoredOn(answers, row.key).flatMap((key) => {
                    const other = rows.find((each) => each.key === key);
                    return other ? [other.title] : [];
                  })}
                  releasedBy={
                    released[row.key] !== undefined && !row.repeatOf
                      ? (rows.find((each) => each.key === released[row.key])?.title ?? null)
                      : null
                  }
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
                    root.current
                      ?.querySelector(`[data-bulk-row="${row.index}"]`)
                      ?.querySelector<HTMLElement>(
                        "[data-bulk-number], [data-bulk-leave-out], button"
                      )
                      ?.focus();
                  }}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* C4, S3: the choice of what comes after, its label above it (the two labels do not fit
          beside it at 960). T243: it follows the rows in the page rather than ride in the pinned
          footer, so the rows keep the window's height (at 960 x 900 the footer with the choice in it
          left one row in sight); the cost of the choice stays beside the buttons. Before an attempt,
          what each row becomes is said here, with the choice it depends on. */}
      <div className="mt-4 grid justify-items-start gap-1.5 text-sm text-secondary-foreground">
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
        {consequenceInFooter ? null : (
          <p className="m-0 [text-wrap:pretty]" data-bulk-consequence="">
            {consequence}
          </p>
        )}
      </div>
      {/* G3, T243: the pinned footer holds what is read at the click: the cue over the rows it
          hides, a stop or the reason the button is off (one line across the footer, its sign on the
          edge), what a retry does, then the cost and the buttons. */}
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
            order={["saved", "failed", "library"]}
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
        {/* Q1: the check's end is said, never shown by moving the focus. */}
        <span role="status" aria-live="polite" className="sr-only" data-bulk-ready="">
          {checkEnded ? t("import.bulk.dup.ready") : ""}
        </span>
        {consequenceInFooter ? (
          <p
            className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]"
            data-bulk-consequence=""
          >
            {consequence}
          </p>
        ) : null}
        {/* M2, W4, T243: why the button cannot be pressed, one line across the footer over the
            buttons (a state, not a fault, when nothing is to create: the neutral glyph). */}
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
            <span className="min-w-0">{blockedLine}</span>
          </p>
        ) : null}
        {/* C4: the cost of what comes after stays beside the buttons (the choice itself is above the
            footer, T243). */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="grid min-w-0 gap-1">
            {/* H3, S3: the line follows the choice: the cost from the first moment (the empty paste
                included), or when the notes come. */}
            <div data-bulk-estimate="">
              {mode === "storeOnly" ? (
                <p className="m-0 text-xs text-secondary-foreground" data-bulk-later="">
                  {t(byUnit("import.bulk.after.later", unit))}
                </p>
              ) : (
                <ImportEstimate
                  t={t}
                  variant="caption"
                  note
                  subject="text"
                  plan={planOfMode(mode)}
                  model={writerModel}
                  basis={importChunkBasis({ origin: "manual", content: estimateText, file: null })}
                />
              )}
            </div>
          </div>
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

/** The cue's words per note, singular then plural (S4). */
const belowNoteKeys: Readonly<Record<string, readonly [MessageKey, MessageKey]>> = {
  saved: ["import.bulk.below.savedOne", "import.bulk.below.saved"],
  failed: ["import.bulk.below.failedOne", "import.bulk.below.failed"],
  library: ["import.bulk.below.libraryOne", "import.bulk.below.library"]
};

function RowView({
  t,
  unit,
  idBase,
  row,
  status,
  attempted,
  disabled,
  typedValue,
  onNumber,
  onChangeNumber,
  onNumberLeft,
  duplicate,
  answer,
  onAnswer,
  leftOut,
  canLeaveOut,
  anchors,
  releasedBy,
  onLeaveOut,
  onPutBack
}: {
  t: Translator;
  unit: PartUnit;
  idBase: string;
  row: BulkRow;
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
  anchors: readonly string[];
  /** This row's "Não criar" went when the row it repeated was left out: that row's title (R1 c). */
  releasedBy: string | null;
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
  // Where the same text already is: "“Título”, em “Livro”", or the earlier row of this paste.
  const dupValues =
    duplicate?.kind === "library"
      ? { title: duplicate.found.title, container: duplicate.found.parentTitle ?? "" }
      : { title: duplicate?.kind === "repeat" ? duplicate.of : "", container: "" };
  const dupIn = duplicate?.kind === "library" && duplicate.found.parentTitle !== null;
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
  // Only where the app chose the number, in the quiet tone (M4, Q3): the next free one, or the plan's
  // for a heading with no number of its own.
  const tags = [
    open && !out && row.numberFrom === "free" && row.number ? (
      <span key="free" className="text-xs text-muted-foreground" data-bulk-free="">
        {t("import.bulk.freeSlot")}
      </span>
    ) : open && !out && row.numberFrom === "plan" && row.number ? (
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
        className="-my-1 align-baseline"
        aria-label={t("import.bulk.changeName", { values: { title: row.title } })}
        onClick={onChangeNumber}
      >
        {t("import.bulk.change")}
      </Button>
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
          aria-label={t("import.bulk.numberName", { values: { title: row.title } })}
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
          <span className="flex flex-wrap items-center gap-1.5" data-bulk-tags="">
            {tags}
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
            <span className="text-sm text-secondary-foreground">
              {t("import.bulk.leftOutLine")}
            </span>
            {disabled ? null : (
              <Button
                type="button"
                variant="link"
                size="sm"
                data-bulk-put-back={row.index}
                aria-label={t("import.bulk.putBackName", { values: { title: row.title } })}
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
        {releasedBy !== null && open && !out ? (
          <span className="text-sm text-foreground [text-wrap:pretty]" data-bulk-released="">
            {t("import.bulk.released", { values: { title: releasedBy } })}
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
              label={t("import.bulk.dup.label", { values: { title: row.title } })}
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
            number; "Incluir de novo" takes it back. R1 d: what it does to a repeat is said first. */}
        {canLeaveOut && open && !out && !skipping && !disabled ? (
          <span className="grid justify-items-start gap-1" data-bulk-leave="">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-bulk-leave-out={row.index}
              aria-label={t("import.bulk.leaveOutName", { values: { title: row.title } })}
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
                    values: { title: anchors[0]!, count: anchors.length }
                  }
                )}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      <span className="self-start pt-1 text-xs whitespace-nowrap">{state}</span>
    </div>
  );
}
