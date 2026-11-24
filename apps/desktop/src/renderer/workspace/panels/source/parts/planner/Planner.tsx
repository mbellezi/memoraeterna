import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  AlertTriangle,
  Ban,
  Check,
  CircleHelp,
  ClipboardList,
  Info,
  Pencil,
  RotateCw
} from "lucide-react";
import type { ContentsPlanEntry } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import {
  NoteLeaveDialog,
  type LeaveCopy
} from "../../../../../components/note-page/NoteLeaveDialog";
import { Button } from "../../../../../components/ui/button";
import { Input } from "../../../../../components/ui/input";
import { Kbd } from "../../../../../components/ui/kbd";
import { Textarea } from "../../../../../components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../../../../../components/ui/toggle-group";
import { Tooltip } from "../../../../../components/ui/tooltip";
import { cn } from "../../../../../lib/cn";
import type { ContainerType, PartUnit } from "../../../import/composer/part-rules";
import { registerPasteStore } from "../paste-sessions";
import { listSpaceProps, restProps, RowsBelowCue, useRowsBelow } from "../rows-below";
import { pagesLabel, planText, type UnknownReason } from "./contents-parser";
import {
  choiceOf,
  noChoices,
  planOutcome,
  planRows,
  rowFields,
  rowState,
  type PlanChoices,
  type PlanOutcome,
  type PlanProblem,
  type PlanRow,
  type RowChoice,
  type RowFix
} from "./plan-rows";
import { lossKey, type StoredLoss } from "../../edit/edit-model";
import { AcceptButton, LossList } from "../../edit/EditFooter";
import type { PlanSaveOutcome } from "./plan-save";

/**
 * "Planejar pelo sumário" (D47 "The contents first", frames 5a-5c), in the parts tab's place: paste
 * the table of contents (5a), see the preview with the doubtful lines in their place (5b), and
 * "Guardar plano" writes the plan into the container (T238's `tableOfContents`). A doubtful line
 * starts "Deixar de fora" (visibly chosen) and can be kept, with a number or without; every row can
 * be corrected in place. ⌘↵ in the text opens the preview; only the preview saves. Esc leaves a
 * pristine planner at once and asks before dropping a paste or a choice. "Editar plano" opens on the
 * saved plan, its rows carried verbatim (`plan-rows.ts`). Written parts are never touched.
 */

export interface PlannerSeed {
  /** Screens only: the text as if pasted (the screens tool types no text). */
  text: string;
  /** Screens only: choices by line index, as the person would have made them. */
  choices?: Readonly<Record<number, RowChoice>>;
  /** Screens only: the parts tab opens on the planner once its list is read. */
  open?: boolean;
  /** Screens only: the planner shows this refusal, as a failed save leaves it. */
  refused?: Outcome;
  /** Screens only: main's reason for a failed save (G3). */
  refusedReason?: MessageKey;
  /** Screens only: an older form's losses, named (T241's ask). */
  losses?: StoredLoss[];
}

/** Screens and DOM tests only: what the planner opens with, given around the screen's page. */
export const PlannerSeedContext = createContext<PlannerSeed | null>(null);

export interface PlannerProps {
  t: Translator;
  /** The container whose plan this is: its session keeps the paste across a tab switch (L2). */
  containerId: string;
  unit: PartUnit;
  containerType: ContainerType;
  /** The plan as stored when the planner opened (C1), for "Editar plano"; null for none. */
  plan: readonly ContentsPlanEntry[] | null;
  /** How many parts are written: the preview says they stay as they are. */
  written: number;
  onSave: (entries: ContentsPlanEntry[], accepted?: string) => Promise<PlanSaveOutcome>;
  /** "Recarregar" after a refusal: the container read again; the planner guards on the new read. */
  onReload: () => Promise<{ ok: boolean; planChanged: boolean }>;
  /** Closed: with the saved notice ("Plano guardado: …"), or null when nothing was saved. */
  onClose: (notice: string | null) => void;
}

const reasonKeys: Record<UnknownReason, MessageKey> = {
  unnumbered: "sourcePage.plan.reason.unnumbered",
  part: "sourcePage.plan.reason.part",
  level: "sourcePage.plan.reason.level",
  matter: "sourcePage.plan.reason.matter",
  heading: "sourcePage.plan.reason.heading",
  noTitle: "sourcePage.plan.reason.noTitle",
  tooLong: "sourcePage.plan.reason.tooLong"
};

const invalidKeys: Record<"number" | "title" | "pages", MessageKey> = {
  number: "sourcePage.plan.problem.invalid.number",
  title: "sourcePage.plan.problem.invalid.title",
  pages: "sourcePage.plan.problem.invalid.pages"
};

const byUnit = (base: string, unit: PartUnit) => `${base}.${unit}` as MessageKey;
const byType = (base: string, type: ContainerType) => `${base}.${type}` as MessageKey;

type Outcome =
  Exclude<PlanSaveOutcome["status"], "saved" | "losses"> | "reloaded" | "reloadedChanged";

const leaveCopy: LeaveCopy = {
  title: "sourcePage.plan.leave.title",
  description: "sourcePage.plan.leave.description",
  keep: "sourcePage.plan.leave.keep",
  discard: "sourcePage.plan.leave.discard"
};

/**
 * What the planner holds for a container while the person is away from it (T242 L2): the text, the
 * view and every decision, kept by container from the first change until a save or a discard, as the
 * bulk paste keeps its own; a tab switch unmounts the planner and coming back shows them.
 */
interface PlannerSession {
  text: string;
  view: "text" | "preview";
  choices: PlanChoices;
}

const plannerSessions = new Map<string, PlannerSession>();

registerPasteStore({
  unsaved: (containerId) => plannerSessions.has(containerId),
  drop: (containerId) => plannerSessions.delete(containerId),
  copy: leaveCopy
});

function listText(items: readonly string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}

/** The shown title of a left-out line, cut to a phrase. */
const quoted = (text: string) => `“${text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text}”`;

/** "Plano guardado: 7 capítulos e 1 parte sem número. 1 linha ficou de fora: “Prefácio”." (G2) */
export function savedNotice(t: Translator, unit: PartUnit, outcome: PlanOutcome): string {
  const numbered = outcome.entries.length - outcome.unnumbered;
  const counts = [
    numbered > 0
      ? t(
          numbered === 1
            ? byUnit("sourcePage.plan.done.countOne", unit)
            : byUnit("sourcePage.plan.done.count", unit),
          {
            values: { count: numbered }
          }
        )
      : null,
    outcome.unnumbered > 0
      ? t(
          outcome.unnumbered === 1
            ? "sourcePage.plan.done.unnumberedOne"
            : "sourcePage.plan.done.unnumbered",
          {
            values: { count: outcome.unnumbered }
          }
        )
      : null
  ].filter((part): part is string => part !== null);
  const lead = t("sourcePage.plan.done.lead", { values: { list: listText(counts, t.locale) } });
  if (outcome.leftOut.length === 0) return lead;
  const shown = outcome.leftOut.slice(0, 3).map(quoted);
  const more = outcome.leftOut.length - shown.length;
  const titles = listText(
    more > 0 ? [...shown, t("sourcePage.plan.done.more", { values: { count: more } })] : shown,
    t.locale
  );
  return `${lead} ${t(
    outcome.leftOut.length === 1
      ? "sourcePage.plan.done.leftOutOne"
      : "sourcePage.plan.done.leftOut",
    { values: { count: outcome.leftOut.length, titles } }
  )}`;
}

/** A seed's choices by line index, as the rows' keys. */
function seededChoices(rows: readonly PlanRow[], seed: PlannerSeed | null): PlanChoices {
  if (!seed?.choices) return noChoices;
  const choices: Record<string, RowChoice> = {};
  for (const row of rows) {
    const choice = seed.choices[row.line.index];
    if (choice) choices[row.key] = choice;
  }
  return { choices, fixes: {} };
}

export function Planner({
  t,
  containerId,
  unit,
  containerType,
  plan,
  written,
  onSave,
  onReload,
  onClose
}: PlannerProps) {
  const seed = useContext(PlannerSeedContext);
  const id = useId();
  const editing = Boolean(plan && plan.length > 0);
  // A seeded planner (screens, DOM tests) starts from its seed, never from a session kept before.
  const [kept] = useState(() => (seed ? undefined : plannerSessions.get(containerId)));
  const [initialText] = useState(() => seed?.text ?? (plan ? planText(plan) : ""));
  const [text, setText] = useState(() => kept?.text ?? initialText);
  // Pasted (or seeded, or a saved plan): the preview; typed: the field, until "Ver prévia".
  const [view, setView] = useState<"text" | "preview">(
    () => kept?.view ?? (seed?.text || editing ? "preview" : "text")
  );
  const rows = useMemo(() => planRows(text, plan), [text, plan]);
  const [choices, setChoices] = useState<PlanChoices>(
    () => kept?.choices ?? seededChoices(rows, seed)
  );
  const [fixing, setFixing] = useState<string | null>(null);
  const outcome = useMemo(() => planOutcome(rows, choices), [rows, choices]);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<Outcome | null>(() => seed?.refused ?? null);
  // An older form's losses, named before the plan is saved (T241's ask): only "Salvar mesmo assim"
  // saves then; a change to the plan takes the list away (the next save asks again).
  const [losses, setLosses] = useState<StoredLoss[] | null>(() => seed?.losses ?? null);
  const clearRefusal = () => {
    setRefused(null);
    setLosses(null);
  };
  // G3: main's own reason for a failed save, when it gave one.
  const [refusedReason, setRefusedReason] = useState<MessageKey | null>(
    () => seed?.refusedReason ?? null
  );
  const [leaving, setLeaving] = useState(false);
  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const footer = useRef<HTMLDivElement>(null);
  const below = useRowsBelow(list, footer, `${view}:${rows.length}`);

  const canSave = !saving && text.trim() !== "" && outcome.problem === null;
  const pristine =
    text === initialText &&
    Object.keys(choices.choices).length === 0 &&
    Object.keys(choices.fixes).length === 0;

  // L2: the session follows every change; a pristine planner keeps none (nothing to lose).
  useEffect(() => {
    if (seed) return;
    if (pristine) plannerSessions.delete(containerId);
    else plannerSessions.set(containerId, { text, view, choices });
  }, [seed, pristine, containerId, text, view, choices]);
  /** Closed for good (saved, discarded, or left with nothing to lose): the session goes with it. */
  const close = (notice: string | null) => {
    plannerSessions.delete(containerId);
    onClose(notice);
  };

  /**
   * The preview's focus (F1, one rule on every surface): the first thing that needs the person (a
   * line still waiting: its number field); if nothing does, the primary, "Guardar plano"; never an
   * unavailable button (then "Colar de novo"). Read from the page as it now stands.
   */
  function focusPreview() {
    const at = (selector: string) => root.current?.querySelector<HTMLElement>(selector) ?? null;
    const save = at("[data-plan-save]");
    const available = save !== null && save.getAttribute("aria-disabled") !== "true";
    (at("[data-plan-number]") ?? (available ? save : at("[data-plan-again]")))?.focus();
  }

  useEffect(() => {
    if (view === "text") field.current?.focus();
    else focusPreview();
    // Where the planner opens only; later moves are the person's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The preview, the focus handed to "Guardar plano" (the field it replaces would drop it). */
  const showPreview = () => {
    flushSync(() => setView("preview"));
    focusPreview();
  };

  const choose = (key: string, choice: RowChoice | null) => {
    clearRefusal();
    setChoices((current) => {
      const next = { ...current.choices };
      if (choice === null) delete next[key];
      else next[key] = choice;
      return { ...current, choices: next };
    });
  };
  const fix = (key: string, value: RowFix | null) => {
    clearRefusal();
    setChoices((current) => {
      const next = { ...current.fixes };
      if (value === null) delete next[key];
      else next[key] = value;
      return { ...current, fixes: next };
    });
  };

  async function save(accepted?: string) {
    if (!canSave) return;
    // Once named, only "Salvar mesmo assim" saves (T241 S3): ⌘↵ leaves the list where it is.
    if (losses && accepted === undefined) return;
    setSaving(true);
    setRefused(null);
    const result = await onSave(outcome.entries, accepted);
    setSaving(false);
    if (result.status === "saved") {
      close(savedNotice(t, unit, outcome));
      return;
    }
    if (result.status === "losses") {
      setLosses(result.losses);
      return;
    }
    setLosses(null);
    setRefused(result.status);
    setRefusedReason(result.status === "failed" ? (result.reason ?? null) : null);
  }

  async function reload() {
    const result = await onReload();
    setRefused(!result.ok ? "failed" : result.planChanged ? "reloadedChanged" : "reloaded");
  }

  const leave = () => {
    if (saving) return;
    if (pristine) close(null);
    else setLeaving(true);
  };

  const problemText = (problem: PlanProblem): string => {
    switch (problem.kind) {
      case "empty":
        return t("sourcePage.plan.problem.empty");
      case "tooMany":
        return t("sourcePage.plan.problem.tooMany", { values: { count: problem.count } });
      case "sharedNumber":
        return t("sourcePage.plan.problem.sharedNumber", { values: { number: problem.number } });
      case "invalid":
        return t(invalidKeys[problem.field], { values: { title: problem.title } });
    }
  };

  const refusedText =
    refused === "changed"
      ? t(byType("sourcePage.plan.refused.changed", containerType))
      : refused === "processing"
        ? t("sourcePage.plan.refused.processing")
        : refused === "gone"
          ? t("sourcePage.plan.refused.gone")
          : refused === "legacy"
            ? t("sourcePage.plan.refused.legacy")
            : refused === "failed"
              ? refusedReason
                ? t("sourcePage.plan.refused.failedWith", { values: { reason: t(refusedReason) } })
                : t("sourcePage.plan.refused.failed")
              : refused === "reloaded"
                ? t("sourcePage.plan.reloaded")
                : refused === "reloadedChanged"
                  ? t("sourcePage.plan.reloadedChanged")
                  : null;
  // T243: what a line to check does (it stays out of the plan) is said on its row; the footer counts
  // the lines, as the header does, without saying it a second time.
  const untouchedText =
    outcome.untouched > 0
      ? t(outcome.untouched === 1 ? "sourcePage.plan.toCheckOne" : "sourcePage.plan.toCheck", {
          values: { count: outcome.untouched }
        })
      : null;
  // One status line: a refusal, else the problem that keeps Save off, else what the doubtful lines do.
  const status =
    view === "text"
      ? text.trim()
        ? countLine(t, unit, outcome)
        : null
      : (refusedText ?? (outcome.problem ? problemText(outcome.problem) : untouchedText));
  // S6: a plan with no line in it yet is a state, not a fault: the neutral glyph, the body's ink.
  const refusedWarns = refused !== null && refused !== "reloaded" && refused !== "reloadedChanged";
  const emptyState = view === "preview" && !refusedWarns && outcome.problem?.kind === "empty";
  const warn = view === "preview" && (refusedWarns || (outcome.problem !== null && !emptyState));

  return (
    <section
      ref={root}
      className="max-w-[37.5rem]"
      data-planner={view}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        // Keys from the leave dialog (a portal, its events bubble through React) are its own.
        if (event.defaultPrevented || !root.current?.contains(event.target as Node)) return;
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          if (fixing) setFixing(null);
          else leave();
        } else if (
          event.key === "Enter" &&
          (event.metaKey || event.ctrlKey) &&
          !event.shiftKey &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          // C10: in the text, ⌘↵ opens the preview; only the preview saves.
          if (view === "text") {
            if (text.trim()) showPreview();
          } else void save();
        }
      }}
    >
      <h3 id={`${id}-title`} className="sr-only">
        {t(editing ? "sourcePage.plan.open.edit" : "sourcePage.plan.open.none")}
      </h3>
      {/* The planner's own state for the page's frame (T240's hook): empty while it has nothing to
          save (nothing pasted, or no line read as a part), success otherwise. */}
      <span
        hidden
        data-workbench-state={
          outcome.entries.length === 0 && outcome.problem?.kind !== "invalid" ? "empty" : "success"
        }
      />
      {view === "text" ? (
        <div className="grid gap-2">
          <label
            htmlFor={`${id}-text`}
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            {t("sourcePage.plan.pasteLabel")}
          </label>
          <Textarea
            ref={field}
            id={`${id}-text`}
            data-plan-text=""
            rows={9}
            value={text}
            disabled={saving}
            placeholder={t(byUnit("sourcePage.plan.placeholder", unit))}
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              clearRefusal();
              setText(event.target.value);
            }}
            onPaste={() => {
              // The pasted text lands first; the preview follows it.
              window.requestAnimationFrame(showPreview);
            }}
            className="font-mono text-sm leading-6"
          />
          <p id={`${id}-hint`} className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
            {t(byUnit("sourcePage.plan.pasteHint", unit))}
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2 text-secondary-foreground">
              <ClipboardList aria-hidden="true" className="size-4 shrink-0" />
              <span className="font-semibold text-foreground">
                {t(editing && !seed ? "sourcePage.plan.savedLabel" : "sourcePage.plan.pasteLabel")}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {t(rows.length === 1 ? "sourcePage.plan.pastedOne" : "sourcePage.plan.pasted", {
                  values: { count: rows.length }
                })}
              </span>
            </span>
            <Button
              type="button"
              variant="link"
              size="sm"
              data-plan-again=""
              disabled={saving}
              onClick={() => {
                setView("text");
                window.requestAnimationFrame(() => field.current?.focus());
              }}
            >
              {t(editing && !seed ? "sourcePage.plan.editText" : "sourcePage.plan.pasteAgain")}
            </Button>
          </div>
          <h4
            className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
            data-plan-count=""
          >
            {countLine(t, unit, outcome)}
          </h4>
          {written > 0 ? (
            <p
              className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]"
              data-plan-written=""
            >
              {t(
                written === 1
                  ? byUnit("sourcePage.plan.writtenStayOne", unit)
                  : byUnit("sourcePage.plan.writtenStay", unit),
                { values: { count: written } }
              )}
            </p>
          ) : null}
          <ul
            ref={list}
            aria-label={t("sourcePage.plan.previewName")}
            style={listSpaceProps(below).style}
            className={cn(
              "m-0 grid list-none grid-cols-[1rem_2.75rem_minmax(0,1fr)_auto] gap-x-3 border-t border-border p-0",
              listSpaceProps(below).className
            )}
          >
            {/* T243: the number column is named once for the list, over the numbers. */}
            {rows.some((row) => row.doubtful) ? (
              <li
                aria-hidden="true"
                className="col-span-full grid grid-cols-subgrid px-2 pt-2 text-xs text-secondary-foreground"
                data-plan-number-head=""
              >
                <span />
                <span id={`${id}-number-head`} className="text-center">
                  {t("sourcePage.plan.numberLabel")}
                </span>
                <span />
                <span />
              </li>
            ) : null}
            {rows.map((row) => (
              <li
                key={row.key}
                className="col-span-full grid grid-cols-subgrid"
                data-below-note={belowNoteOf(row, choices)}
              >
                {row.doubtful ? (
                  <DoubtfulRow
                    t={t}
                    row={row}
                    entry={(() => {
                      const state = rowState(row, choices);
                      return state.kind === "in" ? state.entry : null;
                    })()}
                    idBase={`${id}-${row.line.index}`}
                    numberHead={`${id}-number-head`}
                    unit={unit}
                    choice={choiceOf(row, choices)}
                    disabled={saving}
                    onChoose={(choice) => choose(row.key, choice)}
                  />
                ) : fixing === row.key ? (
                  <FixRow
                    t={t}
                    row={row}
                    idBase={`${id}-${row.line.index}`}
                    value={choices.fixes[row.key] ?? rowFields(row)}
                    onChange={(value) => fix(row.key, value)}
                    onDone={() => {
                      setFixing(null);
                      window.requestAnimationFrame(() =>
                        root.current
                          ?.querySelector<HTMLElement>(`[data-plan-fix="${CSS.escape(row.key)}"]`)
                          ?.focus()
                      );
                    }}
                  />
                ) : (
                  <EntryRow
                    t={t}
                    row={row}
                    choices={choices}
                    disabled={saving}
                    onFix={() => setFixing(row.key)}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* G3: the status, one short line of what the button does, then the buttons on their own row. */}
      {/* Sticky over the panel's bottom padding (PanelFrame's pb-12): the strip under it is painted
          too, so no row shows through below the buttons. */}
      <div
        ref={footer}
        {...restProps(below)}
        className="sticky bottom-0 z-[1] mt-4 grid gap-2 border-t border-border bg-surface pt-3 pb-1 after:absolute after:inset-x-0 after:top-full after:h-12 after:bg-surface"
      >
        {view === "preview" ? (
          <RowsBelowCue
            t={t}
            below={below}
            order={["kept", "waiting", "out", "invalid"]}
            plainText={(count) =>
              t(
                count === 1
                  ? byUnit("sourcePage.plan.belowPartsOne", unit)
                  : byUnit("sourcePage.plan.belowParts", unit),
                { values: { count } }
              )
            }
            noteText={(note, count) => {
              const pair = planNoteKeys[note];
              return pair ? t(count === 1 ? pair[0] : pair[1], { values: { count } }) : null;
            }}
          />
        ) : null}
        <p
          role="status"
          aria-live="polite"
          data-plan-status=""
          className="m-0 flex min-h-5 empty:min-h-0 flex-wrap items-start gap-x-2 gap-y-1 text-sm text-foreground"
        >
          {status ? (
            <>
              {warn ? (
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              ) : emptyState ? (
                <Info
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-secondary-foreground"
                  data-plan-empty-state=""
                />
              ) : view === "preview" ? (
                <CircleHelp
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-secondary-foreground"
                />
              ) : null}
              <span className="min-w-0 flex-1 [text-wrap:pretty]">{status}</span>
              {refused === "changed" ? (
                <Button type="button" variant="link" size="sm" onClick={() => void reload()}>
                  <RotateCw aria-hidden="true" />
                  {t("sourcePage.plan.reload")}
                </Button>
              ) : null}
            </>
          ) : null}
        </p>
        {losses ? (
          // The container's own ask (T241): the stored values the save drops or changes; the list
          // takes the focus, so a second ⌘↵ lands on nothing. Its accept stands in the save's place.
          <LossList t={t} losses={losses} focusOnShow />
        ) : null}
        <p
          className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]"
          data-plan-consequence=""
        >
          {view === "text"
            ? t("sourcePage.plan.next.paste")
            : t(byType("sourcePage.plan.consequence", containerType))}
        </p>
        {/* A blank line of air between what the button does and the buttons (M4). */}
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            data-plan-cancel=""
            onClick={leave}
          >
            {t("sourcePage.plan.cancel")}
            <Kbd aria-hidden="true">Esc</Kbd>
          </Button>
          {view === "text" ? (
            <Button
              type="button"
              variant="primary"
              data-plan-preview=""
              aria-keyshortcuts="Meta+Enter"
              unavailable={!text.trim()}
              onClick={() => {
                if (text.trim()) showPreview();
              }}
            >
              {t("sourcePage.plan.preview")}
              <Kbd aria-hidden="true" tone={text.trim() ? "on-solid" : "default"}>
                ⌘↵
              </Kbd>
            </Button>
          ) : losses ? (
            // X5, as T241's footer: the accept, with its guard, takes the save's place while the
            // list is shown; neither key is bound to it.
            <AcceptButton
              type="button"
              variant="secondary"
              data-plan-save-anyway=""
              busy={saving}
              onAccept={() => void save(lossKey(losses))}
            >
              {t("sourcePage.inPlaceEdit.saveAnyway")}
            </AcceptButton>
          ) : (
            <Button
              type="button"
              variant="primary"
              data-plan-save=""
              aria-keyshortcuts="Meta+Enter"
              unavailable={!canSave && !saving}
              busy={saving}
              {...(!canSave && !saving && status ? { "aria-describedby": `${id}-why` } : {})}
              onClick={() => void save()}
            >
              {/* T243: after a failed save, the button says it tries again. */}
              {t(refused === "failed" ? "sourcePage.plan.retry" : "sourcePage.plan.save")}
              <Kbd aria-hidden="true" tone={canSave || saving ? "on-solid" : "default"}>
                ⌘↵
              </Kbd>
            </Button>
          )}
          {view === "preview" && !canSave && !saving && status ? (
            <span id={`${id}-why`} className="sr-only">
              {status}
            </span>
          ) : null}
        </div>
      </div>
      {leaving ? (
        <NoteLeaveDialog
          t={t}
          copy={leaveCopy}
          onKeepEditing={() => setLeaving(false)}
          onDiscard={() => {
            setLeaving(false);
            close(null);
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * "7 capítulos · 1 parte sem número · 1 linha para conferir": every pasted line accounted for once
 * (T242 H1): numbered rows, rows kept without a number, lines not decided yet, lines left out, lines
 * that cannot be saved as they read. The header and the text view's status count alike.
 */
export function countLine(t: Translator, unit: PartUnit, outcome: PlanOutcome): string {
  const numbered = outcome.entries.length - outcome.unnumbered;
  const out = outcome.leftOut.length - outcome.untouched;
  const part = (count: number, one: MessageKey, many: MessageKey) =>
    count > 0 ? t(count === 1 ? one : many, { values: { count } }) : null;
  // T243: the lines are planned parts, not parts written yet (the tab beside it counts those: "Capítulos 0").
  const parts = [
    part(
      numbered,
      byUnit("sourcePage.plan.count.plannedOne", unit),
      byUnit("sourcePage.plan.count.planned", unit)
    ),
    part(outcome.unnumbered, "sourcePage.plan.count.keptOne", "sourcePage.plan.count.kept"),
    part(outcome.untouched, "sourcePage.plan.toCheckOne", "sourcePage.plan.toCheck"),
    part(out, "sourcePage.plan.count.outOne", "sourcePage.plan.count.out"),
    part(outcome.invalid, "sourcePage.plan.count.invalidOne", "sourcePage.plan.count.invalid")
  ].filter((text): text is string => text !== null);
  return parts.length > 0
    ? parts.join(" · ")
    : t(byUnit("sourcePage.plan.done.count", unit), { values: { count: 0 } });
}

/**
 * What a row hidden by the fold holds, for the cue's count (G2, S4): a line still waiting for the
 * person, one left out, one with an error, one kept without a number; a numbered part has no note
 * (it is one of the "capítulos").
 */
function belowNoteOf(row: PlanRow, choices: PlanChoices): string | undefined {
  if (row.doubtful && choiceOf(row, choices) === null) return "waiting";
  const state = rowState(row, choices);
  if (state.kind === "out") return "out";
  if (state.kind === "invalid") return "invalid";
  // V3: "mantida sem número" is a doubtful line the person kept; an unnumbered row the plan reads
  // as a part (an issue's articles) is one of the plain rows.
  return row.doubtful && !state.entry.number ? "kept" : undefined;
}

/** The cue's words per note, singular then plural (S4). */
const planNoteKeys: Readonly<Record<string, readonly [MessageKey, MessageKey]>> = {
  kept: ["sourcePage.plan.count.keptOne", "sourcePage.plan.count.kept"],
  waiting: ["sourcePage.plan.toCheckOne", "sourcePage.plan.toCheck"],
  out: ["sourcePage.plan.count.outOne", "sourcePage.plan.count.out"],
  invalid: ["sourcePage.plan.count.invalidOne", "sourcePage.plan.count.invalid"]
};

const rowBase = "col-span-full grid grid-cols-subgrid items-center border-b border-border px-2";

/** A row the plan takes (as read, as saved, or as corrected), with "Corrigir" (C8). */
function EntryRow({
  t,
  row,
  choices,
  disabled,
  onFix
}: {
  t: Translator;
  row: PlanRow;
  choices: PlanChoices;
  disabled: boolean;
  onFix: () => void;
}) {
  const state = rowState(row, choices);
  const entry = state.kind === "in" ? state.entry : null;
  const fixed = Boolean(choices.fixes[row.key]);
  const ownTitle = row.stored !== null || fixed || row.line.kind !== "entry" || row.line.ownTitle;
  const title = entry?.title ?? rowFields(row).title;
  return (
    <div className={cn(rowBase, "min-h-10")} data-plan-entry={row.line.index}>
      <Check aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <span className="text-right text-sm whitespace-nowrap text-muted-foreground tabular-nums">
        {entry?.number ?? ""}
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span
          className={cn(
            "min-w-0 font-reading text-reading leading-snug [overflow-wrap:anywhere]",
            ownTitle ? "text-foreground" : "text-secondary-foreground"
          )}
        >
          {title}
        </span>
        {!ownTitle ? (
          <span className="text-xs text-secondary-foreground">
            {t("sourcePage.plan.noOwnTitle")}
          </span>
        ) : null}
        {fixed ? (
          <span className="text-xs text-secondary-foreground">
            {t("sourcePage.plan.fix.corrected")}
          </span>
        ) : null}
      </span>
      {/* Pages then the pencil, held to the column's right edge so every pencil lines up. */}
      <span className="flex items-center justify-end gap-1 justify-self-end text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {entry?.pages
          ? t("sourcePage.parts.pages", { values: { pages: pagesLabel(entry.pages) } })
          : ""}
        <Tooltip label={t("sourcePage.plan.fix.hover")} tone="raised" side="top" align="end">
          <Button
            type="button"
            variant="ghost"
            size="iconSm"
            data-plan-fix={row.key}
            disabled={disabled}
            aria-label={t("sourcePage.plan.fix.open", { values: { title } })}
            onClick={onFix}
          >
            <Pencil aria-hidden="true" />
          </Button>
        </Tooltip>
      </span>
    </div>
  );
}

/** A row corrected in place: its number, title and pages (C8). */
function FixRow({
  t,
  row,
  idBase,
  value,
  onChange,
  onDone
}: {
  t: Translator;
  row: PlanRow;
  idBase: string;
  value: RowFix;
  onChange: (value: RowFix) => void;
  onDone: () => void;
}) {
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const set = (field: keyof RowFix) => (event: { target: { value: string } }) =>
    onChange({ ...value, [field]: event.target.value });
  return (
    <div
      className={cn(rowBase, "bg-soft py-2")}
      data-plan-fixing={row.line.index}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
          event.preventDefault();
          onDone();
        }
      }}
    >
      <Pencil aria-hidden="true" className="mt-7 size-3.5 self-start text-secondary-foreground" />
      <span className="grid gap-1 self-start">
        <label htmlFor={`${idBase}-fix-number`} className="text-xs text-secondary-foreground">
          {t("sourcePage.plan.fix.number")}
        </label>
        <Input
          ref={first}
          id={`${idBase}-fix-number`}
          value={value.number}
          maxLength={100}
          onChange={set("number")}
          className="h-8 px-1 text-center tabular-nums"
        />
      </span>
      <span className="grid min-w-0 gap-1 self-start">
        <label htmlFor={`${idBase}-fix-title`} className="text-xs text-secondary-foreground">
          {t("sourcePage.plan.fix.title")}
        </label>
        <Input
          id={`${idBase}-fix-title`}
          value={value.title}
          onChange={set("title")}
          className="h-8"
        />
      </span>
      <span className="grid gap-1 self-start">
        <label htmlFor={`${idBase}-fix-pages`} className="text-xs text-secondary-foreground">
          {t("sourcePage.plan.fix.pages")}
        </label>
        <span className="flex items-center gap-1">
          <Input
            id={`${idBase}-fix-pages`}
            value={value.pages}
            onChange={set("pages")}
            className="h-8 w-20 tabular-nums"
          />
          <Button type="button" variant="secondary" size="sm" onClick={onDone}>
            {t("sourcePage.plan.fix.done")}
          </Button>
        </span>
      </span>
    </div>
  );
}

/**
 * A line the parser could not read as a row (5b, G1): in its place, on a soft row, saying why, with
 * the segmented choice ("Deixar de fora", chosen from the start, or "Manter") and a labelled number
 * field; a number typed keeps the line with it, "Manter" alone keeps it without one. A decision made
 * (a line kept, one the saved plan had, or one left out on purpose) shows as a state, as a kept part
 * looks (M3): "mantida sem número" or "fora do plano", with "Mudar" to open the choice again; "?"
 * stays for the lines still waiting.
 */
function DoubtfulRow({
  t,
  unit,
  row,
  entry,
  idBase,
  numberHead,
  choice,
  disabled,
  onChoose
}: {
  t: Translator;
  unit: PartUnit;
  row: PlanRow;
  /** The plan row the line makes as it stands (kept), or null. */
  entry: ContentsPlanEntry | null;
  idBase: string;
  /** The id of the list's "Número" head: the field's name with its line. */
  numberHead: string;
  choice: RowChoice | null;
  disabled: boolean;
  onChoose: (choice: RowChoice | null) => void;
}) {
  const kept = choice?.kind === "keep";
  const number = kept ? choice.number : "";
  const [open, setOpen] = useState(choice === null);
  const change = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLSpanElement>(null);
  if (!open && choice !== null)
    return (
      <div
        className={cn(rowBase, "min-h-10")}
        data-plan-unknown={row.line.index}
        data-decision={choice.kind}
      >
        {kept ? (
          <Check aria-hidden="true" className="size-3.5 text-muted-foreground" />
        ) : (
          <Ban aria-hidden="true" className="size-3.5 text-muted-foreground" />
        )}
        <span className="text-right text-sm whitespace-nowrap text-muted-foreground tabular-nums">
          {kept ? (entry?.number ?? "") : ""}
        </span>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span
            className={cn(
              "min-w-0 font-reading text-reading leading-snug [overflow-wrap:anywhere]",
              kept ? "text-foreground" : "text-secondary-foreground"
            )}
          >
            {kept ? (entry?.title ?? row.line.title) : row.line.raw}
          </span>
          <span className="text-xs text-secondary-foreground" data-plan-decided="">
            {kept
              ? entry?.number
                ? t("sourcePage.plan.state.keptAs", { values: { number: entry.number } })
                : t("sourcePage.plan.state.keptBare")
              : t("sourcePage.plan.state.out")}
            {row.was ? ` · ${t("sourcePage.plan.state.was")}` : ""}
          </span>
        </span>
        <span className="flex items-center justify-end gap-1 justify-self-end text-xs whitespace-nowrap text-muted-foreground tabular-nums">
          {kept && entry?.pages
            ? t("sourcePage.parts.pages", { values: { pages: pagesLabel(entry.pages) } })
            : ""}
          <Button
            ref={change}
            type="button"
            variant="link"
            size="sm"
            data-plan-change={row.line.index}
            disabled={disabled}
            aria-label={t("sourcePage.plan.state.changeName", { values: { line: row.line.title } })}
            onClick={() => {
              flushSync(() => setOpen(true));
              toggle.current?.querySelector<HTMLElement>("[data-state=on]")?.focus();
            }}
          >
            {t("sourcePage.plan.state.change")}
          </Button>
        </span>
      </div>
    );
  return (
    <div
      className={cn(rowBase, "min-h-10 bg-soft py-2")}
      data-plan-unknown={row.line.index}
      data-decision={choice?.kind ?? "undecided"}
    >
      <CircleHelp
        aria-hidden="true"
        className="mt-2.5 size-3.5 self-start text-secondary-foreground"
      />
      {/* T243: the column's name is said once, over the list; the field is named by it and its line. */}
      <span className="grid gap-1 self-start">
        <Input
          id={`${idBase}-number`}
          aria-labelledby={`${numberHead} ${idBase}-line`}
          data-plan-number={row.line.index}
          value={number}
          maxLength={100}
          disabled={disabled}
          placeholder={t("sourcePage.plan.numberPlaceholder")}
          aria-describedby={`${idBase}-reason`}
          onChange={(event) => onChoose({ kind: "keep", number: event.target.value })}
          className="h-8 px-1 text-center tabular-nums"
        />
      </span>
      <span className="grid min-w-0 gap-1.5 self-start">
        <span
          id={`${idBase}-line`}
          className="min-w-0 pt-1.5 text-sm text-foreground [overflow-wrap:anywhere]"
        >
          {row.line.raw}
        </span>
        <span id={`${idBase}-reason`} className="text-xs text-secondary-foreground">
          {/* The reason is a phrase ("Sem número reconhecido"): a sentence after it ends it first.
              T243: the default is a state said in words, so the pressed segment under it reads as
              what holds now, not as a choice already made for the person. */}
          {[
            t(reasonKeys[row.reason ?? "noTitle"]),
            ...(row.was ? [t("sourcePage.plan.wasKept")] : []),
            ...(kept
              ? []
              : [t(choice ? "sourcePage.plan.stateOut" : "sourcePage.plan.stateOutDefault")])
          ]
            .map((part, index, all) => (index === 0 && all.length > 1 ? `${part}.` : part))
            .join(" ")}
        </span>
        <span ref={toggle} className="contents">
          <ToggleGroup<"out" | "keep">
            label={t("sourcePage.plan.choice.label", { values: { line: row.line.title } })}
            value={kept ? "keep" : "out"}
            disabled={disabled}
            onValueChange={(next) => {
              flushSync(() => {
                onChoose(next === "keep" ? { kind: "keep", number } : { kind: "out" });
                setOpen(false);
              });
              change.current?.focus();
            }}
          >
            <ToggleGroupItem value="out" data-plan-out={row.line.index}>
              {t("sourcePage.plan.choice.out")}
            </ToggleGroupItem>
            <ToggleGroupItem value="keep" data-plan-keep={row.line.index}>
              {number.trim()
                ? t(byUnit("sourcePage.plan.choice.keepAs", unit), {
                    values: { number: number.trim() }
                  })
                : t("sourcePage.plan.choice.keepBare")}
            </ToggleGroupItem>
          </ToggleGroup>
        </span>
      </span>
      <span />
    </div>
  );
}
