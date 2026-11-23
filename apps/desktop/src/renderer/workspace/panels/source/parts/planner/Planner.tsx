import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  RotateCw
} from "lucide-react";
import type { ContentsPlanEntry } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../../components/ui/button";
import { Input } from "../../../../../components/ui/input";
import { Kbd } from "../../../../../components/ui/kbd";
import { Textarea } from "../../../../../components/ui/textarea";
import { cn } from "../../../../../lib/cn";
import type { ContainerType, PartUnit } from "../../../import/composer/part-rules";
import {
  keptByPlan,
  pagesLabel,
  parseContents,
  planOf,
  planText,
  type LineDecision,
  type ParsedLine,
  type PlanProblem,
  type UnknownReason
} from "./contents-parser";
import type { PlanSaveOutcome } from "./plan-save";

/**
 * "Planejar pelo sumário" (D47 "The contents first", frames 5a-5c), in the parts tab's place: paste
 * the table of contents (5a), see the preview with the lines to check in their place (5b), and
 * "Guardar plano" (⌘↵) writes the plan into the container (T238's `tableOfContents`). An unknown line
 * is decided by a typed number, "Manter como parte sem número" or "Deixar de fora"; left alone it
 * stays out, and the status line says so. "Editar plano" opens on the saved plan as text. Esc or
 * "Cancelar" leaves without a change; a refused save keeps the text and says why. Written parts are
 * never touched.
 */

export interface PlannerSeed {
  /** Screens only: the text as if pasted (the screens tool types no text). */
  text: string;
  decisions?: Readonly<Record<number, LineDecision>>;
  /** Screens only: the parts tab opens on the planner once its list is read. */
  open?: boolean;
}

/** Screens and DOM tests only: what the planner opens with, given around the screen's page. */
export const PlannerSeedContext = createContext<PlannerSeed | null>(null);

export interface PlannerProps {
  t: Translator;
  unit: PartUnit;
  containerType: ContainerType;
  /** The plan as saved, for "Editar plano"; null for a container with none. */
  plan: readonly ContentsPlanEntry[] | null;
  /** How many parts are written: the preview says they stay as they are. */
  written: number;
  onSave: (entries: ContentsPlanEntry[]) => Promise<PlanSaveOutcome>;
  /** "Recarregar" after a refusal: the container read again; the planner guards on the new read. */
  onReload: () => Promise<boolean>;
  onClose: (saved: { count: number; leftOut: number } | null) => void;
}

const reasonKeys: Record<UnknownReason, MessageKey> = {
  unnumbered: "sourcePage.plan.reason.unnumbered",
  part: "sourcePage.plan.reason.part",
  level: "sourcePage.plan.reason.level",
  matter: "sourcePage.plan.reason.matter",
  heading: "sourcePage.plan.reason.heading",
  noTitle: "sourcePage.plan.reason.noTitle"
};

const byUnit = (base: string, unit: PartUnit) => `${base}.${unit}` as MessageKey;
const byType = (base: string, type: ContainerType) => `${base}.${type}` as MessageKey;

type Outcome = Exclude<PlanSaveOutcome["status"], "saved"> | "reloaded";

export function Planner({
  t,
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
  const [text, setText] = useState(() => seed?.text ?? (plan ? planText(plan) : ""));
  // Pasted (or seeded, or a saved plan): the preview; typed: the field, until "Ver prévia".
  const [view, setView] = useState<"text" | "preview">(() =>
    seed?.text || editing ? "preview" : "text"
  );
  const parsed = useMemo(() => parseContents(text), [text]);
  const [decisions, setDecisions] = useState<Readonly<Record<number, LineDecision>>>(
    () => seed?.decisions ?? keptByPlan(parseContents(seed?.text ?? planText(plan ?? [])), plan)
  );
  const outcome = planOf(parsed, decisions);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<Outcome | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const recognised = parsed.lines.filter((line) => line.kind === "entry").length;
  const unknown = parsed.lines.filter((line) => line.kind === "unknown");
  const undecided = unknown.filter((line) => !decisions[line.index]).length;
  const canSave = !saving && text.trim() !== "" && outcome.problem === null;

  useEffect(() => {
    if (view === "text") field.current?.focus();
    else root.current?.querySelector<HTMLElement>("[data-plan-save]")?.focus();
    // Where the planner opens only; later moves are the person's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const decide = (index: number, decision: LineDecision | null) => {
    setRefused(null);
    setDecisions((current) => {
      const next = { ...current };
      if (decision === null) delete next[index];
      else next[index] = decision;
      return next;
    });
  };

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setRefused(null);
    const result = await onSave(outcome.entries);
    setSaving(false);
    if (result.status === "saved") {
      onClose({ count: outcome.entries.length, leftOut: outcome.leftOut });
      return;
    }
    setRefused(result.status);
  }

  async function reload() {
    const ok = await onReload();
    setRefused(ok ? "reloaded" : "failed");
  }

  const problemText = (problem: PlanProblem): string => {
    switch (problem.kind) {
      case "empty":
        return t("sourcePage.plan.problem.empty");
      case "tooMany":
        return t("sourcePage.plan.problem.tooMany", { values: { count: problem.count } });
      case "sharedNumber":
        return t("sourcePage.plan.problem.sharedNumber", { values: { number: problem.number } });
      case "badNumber":
        return t("sourcePage.plan.problem.badNumber");
    }
  };

  const refusedText =
    refused === "changed"
      ? t(byType("sourcePage.plan.refused.changed", containerType))
      : refused === "processing"
        ? t("sourcePage.plan.refused.processing")
        : refused === "gone"
          ? t("sourcePage.plan.refused.gone")
          : refused === "failed"
            ? t("sourcePage.plan.refused.failed")
            : refused === "reloaded"
              ? t("sourcePage.plan.reloaded")
              : null;
  // One status line: a refusal, else the problem that keeps Save off, else what the unknown lines do.
  const status =
    refusedText ??
    (text.trim() && outcome.problem
      ? problemText(outcome.problem)
      : view === "preview" && undecided > 0
        ? t(undecided === 1 ? "sourcePage.plan.undecidedOne" : "sourcePage.plan.undecided", {
            values: { count: undecided }
          })
        : null);
  const warn =
    refused !== null && refused !== "reloaded" ? true : Boolean(text.trim() && outcome.problem);

  return (
    <section
      ref={root}
      className="max-w-[37.5rem]"
      data-planner={view}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          onClose(null);
        } else if (
          event.key === "Enter" &&
          (event.metaKey || event.ctrlKey) &&
          !event.shiftKey &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          void save();
        }
      }}
    >
      <h3 id={`${id}-title`} className="sr-only">
        {t(editing ? "sourcePage.plan.open.edit" : "sourcePage.plan.open.none")}
      </h3>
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
              setRefused(null);
              setText(event.target.value);
            }}
            onPaste={() => {
              // The pasted text lands first; the preview follows it, and the field it replaces hands
              // the focus to "Guardar plano", so ⌘↵ saves (the field leaving would drop it on the body).
              window.requestAnimationFrame(() => {
                flushSync(() => setView("preview"));
                root.current?.querySelector<HTMLElement>("[data-plan-save]")?.focus();
              });
            }}
            className="font-mono text-sm leading-6"
          />
          <p id={`${id}-hint`} className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
            {t(byUnit("sourcePage.plan.pasteHint", unit))}
          </p>
          {text.trim() ? (
            <p className="m-0 flex flex-wrap items-center gap-x-3 text-sm text-secondary-foreground">
              <span>{countLine(t, unit, recognised, unknown.length)}</span>
              <Button
                type="button"
                variant="link"
                size="sm"
                data-plan-preview=""
                onClick={() => setView("preview")}
              >
                {t("sourcePage.plan.preview")}
              </Button>
            </p>
          ) : null}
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
                {t(parsed.pasted === 1 ? "sourcePage.plan.pastedOne" : "sourcePage.plan.pasted", {
                  values: { count: parsed.pasted }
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
          <h4 className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {countLine(t, unit, recognised, unknown.length)}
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
            aria-label={t("sourcePage.plan.previewName")}
            className="m-0 grid list-none grid-cols-[1rem_2.75rem_minmax(0,1fr)_auto] gap-x-3 border-t border-border p-0"
          >
            {parsed.lines.map((line) => (
              <li key={line.index} className="col-span-full grid grid-cols-subgrid">
                {line.kind === "entry" ? (
                  <EntryRow t={t} line={line} />
                ) : (
                  <UnknownRow
                    t={t}
                    line={line}
                    idBase={`${id}-${line.index}`}
                    decision={decisions[line.index] ?? null}
                    disabled={saving}
                    onDecide={(decision) => decide(line.index, decision)}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="sticky bottom-0 mt-4 grid gap-2 border-t border-border bg-background pt-3 pb-1">
        <p
          role="status"
          aria-live="polite"
          data-plan-status=""
          className="m-0 flex min-h-5 flex-wrap items-start justify-between gap-x-4 gap-y-1 text-sm"
        >
          {status ? (
            <span className="flex min-w-0 items-start gap-2 text-foreground">
              {warn ? (
                <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              ) : (
                <CircleHelp
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-secondary-foreground"
                />
              )}
              <span className="min-w-0 [text-wrap:pretty]">{status}</span>
              {refused === "changed" ? (
                <Button type="button" variant="link" size="sm" onClick={() => void reload()}>
                  <RotateCw aria-hidden="true" />
                  {t("sourcePage.plan.reload")}
                </Button>
              ) : null}
            </span>
          ) : (
            <span />
          )}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="m-0 flex min-w-0 flex-1 items-start gap-1.5 text-sm text-secondary-foreground">
            <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="[text-wrap:pretty]">
              {view === "text" && !text.trim()
                ? t("sourcePage.plan.next.paste")
                : // Where the plan goes, after what saving does: "… O plano fica guardado no livro."
                  `${t(byUnit("sourcePage.plan.next.save", unit))} ${t(
                    byType("sourcePage.plan.storedIn", containerType)
                  )}`}
            </span>
          </p>
          <span className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              data-plan-cancel=""
              onClick={() => onClose(null)}
            >
              {t("sourcePage.plan.cancel")}
              <Kbd aria-hidden="true">Esc</Kbd>
            </Button>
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
              {t("sourcePage.plan.save")}
              <Kbd aria-hidden="true" tone={canSave || saving ? "on-solid" : "default"}>
                ⌘↵
              </Kbd>
            </Button>
            {!canSave && !saving && status ? (
              <span id={`${id}-why`} className="sr-only">
                {status}
              </span>
            ) : null}
          </span>
        </div>
      </div>
    </section>
  );
}

function countLine(t: Translator, unit: PartUnit, recognised: number, toCheck: number): string {
  const first = t(
    recognised === 1
      ? byUnit("sourcePage.plan.recognisedOne", unit)
      : byUnit("sourcePage.plan.recognised", unit),
    { values: { count: recognised } }
  );
  if (toCheck === 0) return first;
  const second = t(toCheck === 1 ? "sourcePage.plan.toCheckOne" : "sourcePage.plan.toCheck", {
    values: { count: toCheck }
  });
  return `${first} · ${second}`;
}

const rowBase = "col-span-full grid grid-cols-subgrid items-center border-b border-border px-2";

function EntryRow({ t, line }: { t: Translator; line: Extract<ParsedLine, { kind: "entry" }> }) {
  return (
    <div className={cn(rowBase, "min-h-10")} data-plan-entry={line.index}>
      <Check aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <span className="text-right text-sm whitespace-nowrap text-muted-foreground tabular-nums">
        {line.number ?? ""}
      </span>
      <span className="min-w-0 font-reading text-reading leading-snug text-foreground [overflow-wrap:anywhere]">
        {line.title}
      </span>
      <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        {line.pages
          ? t("sourcePage.parts.pages", { values: { pages: pagesLabel(line.pages) } })
          : ""}
      </span>
    </div>
  );
}

/**
 * A line the parser could not read as a part (5b): in its place, on a soft row, with its reason, a
 * number field, "Manter como parte sem número" and "Deixar de fora". Left undecided it stays out.
 */
function UnknownRow({
  t,
  line,
  idBase,
  decision,
  disabled,
  onDecide
}: {
  t: Translator;
  line: Extract<ParsedLine, { kind: "unknown" }>;
  idBase: string;
  decision: LineDecision | null;
  disabled: boolean;
  onDecide: (decision: LineDecision | null) => void;
}) {
  const number = decision?.kind === "number" ? decision.value : "";
  return (
    <div
      className={cn(rowBase, "min-h-10 bg-soft py-2")}
      data-plan-unknown={line.index}
      data-decision={decision?.kind ?? "undecided"}
    >
      <CircleHelp
        aria-hidden="true"
        className="size-3.5 self-start mt-2 text-secondary-foreground"
      />
      <span className="self-start">
        <Input
          id={`${idBase}-number`}
          data-plan-number={line.index}
          value={number}
          maxLength={100}
          disabled={disabled}
          placeholder={t("sourcePage.plan.numberPlaceholder")}
          aria-label={t("sourcePage.plan.numberName", { values: { line: line.title } })}
          aria-describedby={`${idBase}-reason`}
          onChange={(event) => {
            const value = event.target.value;
            onDecide(value.trim() ? { kind: "number", value } : null);
          }}
          className="h-8 w-11 px-1 text-center text-sm tabular-nums"
        />
      </span>
      <span className="grid min-w-0 gap-1">
        <span className="min-w-0 text-sm text-foreground [overflow-wrap:anywhere]">{line.raw}</span>
        <span className="flex flex-wrap gap-x-1 gap-y-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-plan-keep={line.index}
            aria-pressed={decision?.kind === "keep"}
            disabled={disabled}
            className="-ml-2.5 aria-pressed:bg-accent-soft aria-pressed:text-accent"
            onClick={() => onDecide(decision?.kind === "keep" ? null : { kind: "keep" })}
          >
            {t("sourcePage.plan.keep")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-plan-out={line.index}
            aria-pressed={decision?.kind === "out"}
            disabled={disabled}
            className="aria-pressed:bg-accent-soft aria-pressed:text-accent"
            onClick={() => onDecide(decision?.kind === "out" ? null : { kind: "out" })}
          >
            {t("sourcePage.plan.leaveOut")}
          </Button>
        </span>
      </span>
      <span
        id={`${idBase}-reason`}
        className="self-start mt-1.5 text-xs whitespace-nowrap text-secondary-foreground"
      >
        {t(reasonKeys[line.reason])}
      </span>
    </div>
  );
}
