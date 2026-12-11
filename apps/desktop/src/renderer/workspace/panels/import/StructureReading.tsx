import {
  useId,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode
} from "react";
import { AlertTriangle, ChevronDown, Sparkles } from "lucide-react";
import type { Translator } from "@app/i18n";

import type { StructureReadingFailureReason, StructureReadingResult } from "../../../../shared/ipc";
import { formatUsd } from "../../../components/onboarding/onboarding-model";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { RunningRing } from "../../../components/ui/solid-glyphs";
import { cn } from "../../../lib/cn";
import {
  confidenceKeys,
  failureKeys,
  fixOf,
  formatTokens,
  structureReaderAddress,
  unavailableKeys,
  type Offer,
  type ReadingKey,
  type ReadingRun
} from "./structure-reading";

/** The AI's glyph, as the figure notes and the AI notes draw it: never colour alone. */
export function AiGlyph({ className }: { className?: string }) {
  return <Sparkles aria-hidden="true" className={cn("size-3.5 shrink-0", className)} />;
}

/**
 * A link inside a sentence of the bar: the shared button's height would add a line's worth.
 * "muted" reads as the sentence's own text and turns accent on hover (a "Ver" inside a quiet line).
 */
function InlineLink({
  children,
  onPress,
  tone = "accent",
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<"button">, "onClick"> & {
  onPress: () => void;
  tone?: "accent" | "muted";
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      className={cn(
        "inline rounded-sm font-medium underline-offset-2 hover:underline",
        tone === "muted"
          ? "text-secondary-foreground hover:text-accent"
          : "text-accent hover:text-accent-hover",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/** One line of the bar: a glyph that stays beside the first line of text, however the text wraps. */
function BarLine({
  glyph,
  state,
  children
}: {
  glyph: ReactNode;
  state: string;
  children: ReactNode;
}) {
  return (
    <p
      className="m-0 flex min-h-7 min-w-0 items-start gap-2 py-1 text-sm text-secondary-foreground"
      data-ai-reading={state}
    >
      <span className="mt-[3px] inline-flex shrink-0">{glyph}</span>
      <span className="min-w-0 flex-1 [text-wrap:pretty]">{children}</span>
    </p>
  );
}

/** A sentence and the links after it, with a space between each. */
function Words({ parts }: { parts: ReactNode[] }) {
  return (
    <>
      {parts
        .filter((part) => part !== null && part !== false && part !== "")
        .map((part, index) => (
          <span key={index}>
            {index > 0 ? " " : null}
            {part}
          </span>
        ))}
    </>
  );
}

/** Links after a sentence, kept apart by a quiet middle dot so two never read as one phrase. */
function LinkRow({ links }: { links: ReactNode[] }) {
  const shown = links.filter((link) => link !== null && link !== false);
  if (shown.length === 0) return null;
  return (
    <span className="whitespace-nowrap">
      {shown.map((link, index) => (
        <span key={index}>
          {index > 0 ? <span aria-hidden="true">{" · "}</span> : null}
          {link}
        </span>
      ))}
    </span>
  );
}

/** Why the reading cannot be asked, as one sentence ("A IA não pode ler a estrutura: …"). */
function unavailableSentence(t: Translator, reason: keyof typeof unavailableKeys): string | null {
  const key = unavailableKeys[reason];
  return key ? `${t("import.structureEditor.aiReading.unavailablePrefix")} ${t(key)}` : null;
}

/** What failed, in the person's words, and that their structure stayed as it was. */
export function failureSentence(
  t: Translator,
  reason: StructureReadingFailureReason,
  model: string | null
): string {
  const key = failureKeys[reason];
  const what =
    reason === "call_failed"
      ? model
        ? t("import.structureEditor.aiReading.failed.callFailed", { values: { model } })
        : t("import.structureEditor.aiReading.failed.callFailedNoModel")
      : key && key.startsWith("import.structureEditor.aiReading.unavailable.")
        ? unavailableSentence(t, reason as keyof typeof unavailableKeys)
        : key
          ? t(key)
          : null;
  return [what, t("import.structureEditor.aiReading.keepAutomatic")].filter(Boolean).join(" ");
}

/** A failure the person can answer by asking again (a reason outside their settings). */
const retryable = (reason: StructureReadingFailureReason) =>
  reason === "call_failed" ||
  reason === "invalid_answer" ||
  reason === "no_units" ||
  reason === "invalid_tree" ||
  reason === "prompt_invalid";

/**
 * The reading's offer under the review's title (never in the footer with the import's buttons),
 * in one stable line: the offer, the reading under way with its cancel, a failure with its way out,
 * an outcome with "Pedir outra leitura". The disclosure (who reads, what leaves this Mac, the cost)
 * opens inline under the offer, so the tree stays readable. Unavailable, one quiet line says why,
 * with the way to fix it where there is one.
 */
export function StructureReadingBar({
  t,
  offer,
  run,
  asked,
  sameSentence,
  busy,
  panelId,
  onOpen,
  onClose,
  onSend,
  onCancel,
  onRecheck,
  onOpenSetting
}: {
  t: Translator;
  offer: Offer;
  run: ReadingRun;
  /** A reading came back before: the offer asks for another one. */
  asked: boolean;
  /** What the "same" outcome says (the editor compares the two readings). */
  sameSentence: string;
  /** The import is under way: nothing new is asked. */
  busy: boolean;
  panelId: string;
  onOpen: () => void;
  onClose: () => void;
  onSend: () => void;
  onCancel: () => void;
  onRecheck: () => void;
  onOpenSetting?: ((address: string) => void) | undefined;
}) {
  const toggle = useRef<HTMLButtonElement>(null);
  if (offer.status === "hidden") return null;
  const model = offer.status === "available" ? offer.description.reader.model : null;
  const fix = (reason: StructureReadingFailureReason) => {
    const target = fixOf(reason);
    if (!target || !onOpenSetting) return null;
    return <InlineLink onPress={() => onOpenSetting(target.address)}>{t(target.label)}</InlineLink>;
  };

  if (run.status === "reading")
    return (
      <BarLine state="reading" glyph={<RunningRing />}>
        <Words
          parts={[
            t("import.structureEditor.aiReading.reading"),
            t("import.structureEditor.aiReading.readingHint"),
            <InlineLink key="cancel" onPress={onCancel} data-ai-reading-cancel="">
              {t("import.structureEditor.aiReading.cancelReading")}
            </InlineLink>
          ]}
        />
      </BarLine>
    );

  if (run.status === "failed")
    return (
      <BarLine
        state="failed"
        glyph={<AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />}
      >
        <Words
          parts={[
            <span key="what" className="text-foreground">
              {failureSentence(t, run.reason, model)}
            </span>,
            <LinkRow
              key="links"
              links={[
                retryable(run.reason) ? (
                  <InlineLink key="retry" onPress={onOpen} data-ai-reading-retry="">
                    {t("import.structureEditor.aiReading.retry")}
                  </InlineLink>
                ) : null,
                run.reason === "call_failed" && onOpenSetting ? (
                  <InlineLink key="model" onPress={() => onOpenSetting(structureReaderAddress)}>
                    {t("import.structureEditor.aiReading.changeModel")}
                  </InlineLink>
                ) : (
                  fix(run.reason)
                )
              ]}
            />
          ]}
        />
      </BarLine>
    );

  if (offer.status === "checkFailed" && run.status !== "same")
    return (
      <BarLine state="checkFailed" glyph={<AiGlyph />}>
        <Words
          parts={[
            t("import.structureEditor.aiReading.describeFailed"),
            <InlineLink key="recheck" onPress={onRecheck} data-ai-reading-trigger="">
              {t("import.structureEditor.aiReading.recheck")}
            </InlineLink>
          ]}
        />
      </BarLine>
    );

  if (offer.status === "unavailable" && run.status !== "same")
    return (
      <BarLine state="unavailable" glyph={<AiGlyph />}>
        <Words parts={[unavailableSentence(t, offer.reason), fix(offer.reason)]} />
      </BarLine>
    );

  const open = run.status === "disclosure";
  const description = offer.status === "available" ? offer.description : null;
  const canSend = !busy && description !== null;
  const send = () => {
    if (canSend) onSend();
  };
  const closeAndReturn = () => {
    onClose();
    toggle.current?.focus();
  };
  const trigger = (
    <button
      ref={toggle}
      type="button"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      disabled={busy}
      data-ai-reading-trigger=""
      onClick={() => (open ? onClose() : onOpen())}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md text-sm font-medium",
        // In the "same" sentence it is one more word of the line; alone, a row of its own.
        run.status === "same" ? "align-baseline" : "-ml-1.5 min-h-7 px-1.5",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        "disabled:cursor-not-allowed disabled:text-secondary-foreground",
        open ? "text-foreground" : "text-accent hover:bg-surface-hover hover:text-accent-hover"
      )}
    >
      {run.status === "same" ? null : <AiGlyph />}
      {open
        ? t("import.structureEditor.aiReading.disclosureTitle")
        : t(
            asked
              ? "import.structureEditor.aiReading.askAgain"
              : "import.structureEditor.aiReading.ask"
          )}
      <ChevronDown
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
          open ? "rotate-180" : null
        )}
      />
    </button>
  );
  return (
    <div
      data-ai-reading={open ? "disclosure" : run.status === "idle" ? "offer" : run.status}
      onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
        if (!open) return;
        const typing =
          event.target instanceof HTMLElement &&
          Boolean(event.target.closest("button, a, input, select, textarea"));
        if (event.key === "Escape") {
          // The disclosure closes, never the panel or a dialog behind it.
          event.preventDefault();
          event.stopPropagation();
          closeAndReturn();
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          // ⌘↵ inside the disclosure sends the request: it never imports.
          event.preventDefault();
          event.stopPropagation();
          send();
        } else if (event.key === "Enter" && !typing && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          event.stopPropagation();
          send();
        }
      }}
    >
      {run.status === "same" ? (
        <BarLine state="same" glyph={<AiGlyph />}>
          <Words parts={[sameSentence, open ? null : trigger]} />
        </BarLine>
      ) : (
        <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-secondary-foreground">
          {trigger}
          {open || asked ? null : <span>{t("import.structureEditor.aiReading.askHint")}</span>}
        </div>
      )}
      {open ? (
        <section
          id={panelId}
          aria-label={t("import.structureEditor.aiReading.disclosureLabel")}
          className={cn(
            "mt-2 grid max-w-[34rem] gap-3 rounded-lg border border-border-strong bg-surface",
            "px-4 py-3 text-sm"
          )}
        >
          {description ? (
            <Disclosure
              t={t}
              description={description}
              {...(onOpenSetting ? { onOpenSetting } : {})}
            />
          ) : (
            <p className="m-0 text-secondary-foreground">
              {t("import.structureEditor.aiReading.checking")}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="compact"
              unavailable={!canSend}
              onClick={send}
              data-ai-reading-send=""
            >
              <AiGlyph className="text-accent" />
              {t(
                description?.reader.runsOn === "this_computer"
                  ? "import.structureEditor.aiReading.sendLocal"
                  : "import.structureEditor.aiReading.send"
              )}
            </Button>
            <Button variant="ghost" size="compact" onClick={closeAndReturn}>
              {t("import.structureEditor.aiReading.cancel")}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** What the disclosure says before anything is sent (rules: a call the person starts shows its estimate first). */
function Disclosure({
  t,
  description,
  onOpenSetting
}: {
  t: Translator;
  description: Extract<Offer, { status: "available" }>["description"];
  onOpenSetting?: (address: string) => void;
}) {
  const { reader, evidence, tokens, cost } = description;
  const local = reader.runsOn === "this_computer";
  const who = local
    ? t("import.structureEditor.aiReading.whoLocal", { values: { model: reader.model } })
    : t("import.structureEditor.aiReading.whoProvider", {
        values: {
          model: reader.model,
          provider: reader.providerName ?? t("import.structureEditor.aiReading.unnamedProvider")
        }
      });
  const evidenceText = t(
    evidence.navigation === "none"
      ? "import.structureEditor.aiReading.evidenceHeadings"
      : "import.structureEditor.aiReading.evidenceOutline",
    { values: { lines: evidence.lines } }
  );
  // The size rides on the cost: what the request may spend, in tokens, never a time we cannot ground.
  const size = formatTokens(t.locale, tokens.inputAtMost + tokens.outputAtMost);
  const costText =
    cost.billing === "local"
      ? t("import.structureEditor.aiReading.costLocal")
      : cost.billing === "subscription"
        ? t("import.structureEditor.aiReading.costSubscription", { values: { tokens: size } })
        : !cost.known
          ? t("import.structureEditor.aiReading.costUnknown", { values: { tokens: size } })
          : Math.round(cost.usdAtMost * 100) === 0
            ? t("import.structureEditor.aiReading.costUnderCent", {
                values: { amount: formatUsd(t.locale, 0.01), tokens: size }
              })
            : t("import.structureEditor.aiReading.costAtMost", {
                values: { amount: formatUsd(t.locale, cost.usdAtMost), tokens: size }
              });
  const rows: Array<[string, ReactNode]> = [
    [
      t("import.structureEditor.aiReading.who"),
      <>
        {who}
        {reader.ownRoute ? null : (
          <span className="text-secondary-foreground">
            {" "}
            {t("import.structureEditor.aiReading.followsQuickWriting", {
              values: { route: t("settingsRegistry.aiRouteWriteFast.label") }
            })}
          </span>
        )}
        {onOpenSetting ? (
          <>
            <span aria-hidden="true" className="text-secondary-foreground">
              {" · "}
            </span>
            <InlineLink
              onPress={() => onOpenSetting(structureReaderAddress)}
              aria-label={t("import.structureEditor.aiReading.changeReaderLabel")}
            >
              {t("import.structureEditor.aiReading.changeReader")}
            </InlineLink>
          </>
        ) : null}
      </>
    ],
    [
      t(
        local
          ? "import.structureEditor.aiReading.whatRead"
          : "import.structureEditor.aiReading.whatSent"
      ),
      evidenceText
    ],
    [t("import.structureEditor.aiReading.cost"), costText]
  ];
  return (
    <dl className="m-0 grid gap-x-4 gap-y-1.5 @min-[34rem]/import:grid-cols-[max-content_minmax(0,1fr)]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-secondary-foreground">{term}</dt>
          <dd
            className={cn(
              "m-0 mb-1 min-w-0 text-foreground [overflow-wrap:anywhere] [text-wrap:pretty]",
              "@min-[34rem]/import:mb-0"
            )}
          >
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The two readings as tabs (the right control for views): the one shown is the one "Importar" and
 * "Continuar depois" use, as the footer says. The AI's tab carries the glyph and the word; ← → Home
 * and End move between them, with one tab stop (never ↑ ↓: the tree below uses them, and each
 * switch changes what is imported).
 */
export function ReadingTabs({
  t,
  id,
  active,
  labels,
  onChoose
}: {
  t: Translator;
  id: string;
  active: ReadingKey;
  labels: Record<ReadingKey, { name: string; count: string; ai: boolean }>;
  onChoose: (key: ReadingKey) => void;
}) {
  const refs = useRef(new Map<ReadingKey, HTMLButtonElement>());
  const order: ReadingKey[] = ["auto", "ai"];
  const choose = (key: ReadingKey) => {
    onChoose(key);
    refs.current.get(key)?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={t("import.structureEditor.aiReading.tabs")}
      className="inline-flex w-fit gap-0.5 rounded-lg border border-border-strong p-0.5"
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        const at = order.indexOf(active);
        const next =
          event.key === "ArrowRight"
            ? order[(at + 1) % order.length]
            : event.key === "ArrowLeft"
              ? order[(at + order.length - 1) % order.length]
              : event.key === "Home"
                ? order[0]
                : event.key === "End"
                  ? order[order.length - 1]
                  : null;
        if (!next) return;
        event.preventDefault();
        choose(next);
      }}
    >
      {order.map((key) => {
        const selected = key === active;
        const label = labels[key];
        return (
          <button
            key={key}
            ref={(node) => {
              if (node) refs.current.set(key, node);
              else refs.current.delete(key);
            }}
            type="button"
            role="tab"
            id={`${id}-${key}`}
            aria-selected={selected}
            aria-controls={`${id}-panel`}
            tabIndex={selected ? 0 : -1}
            data-reading-tab={key}
            title={label.ai ? t("import.structureEditor.aiReading.generated") : undefined}
            onClick={() => choose(key)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-sm font-medium",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              selected
                ? "bg-accent-soft text-accent"
                : "text-secondary-foreground hover:bg-soft hover:text-foreground"
            )}
          >
            {label.ai ? <AiGlyph /> : null}
            <span>{label.name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-normal">{label.count}</span>
            {label.ai ? (
              <span className="sr-only">{t("import.structureEditor.aiReading.generated")}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** One kind of line the code set aside, with its titles behind a quiet "Ver". */
function SetAside({ t, sentence, titles }: { t: Translator; sentence: string; titles: string[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <div className="grid gap-1">
      <p className="m-0 text-secondary-foreground [text-wrap:pretty]">
        {sentence}
        {titles.length > 0 ? (
          <>
            {" "}
            <InlineLink
              tone="muted"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              onPress={() => setOpen((value) => !value)}
            >
              {t(
                open
                  ? "import.structureEditor.aiReading.hideLines"
                  : "import.structureEditor.aiReading.seeLines"
              )}
            </InlineLink>
          </>
        ) : null}
      </p>
      {open ? (
        <ul
          id={listId}
          className="m-0 grid list-none gap-0.5 border-l border-border-strong pl-3 text-secondary-foreground"
        >
          {titles.map((title, index) => (
            <li key={index} className="font-reading [overflow-wrap:anywhere]">
              {title}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Under the tabs: the sentence that helps choose (where the readings differ, with "Próxima
 * diferença" when they differ at more than one point), the AI's own short note as quoted model text
 * (plain React text, never HTML, in the language it was asked in) with its confidence in words, and,
 * only when it happened, what the code set aside of the lines the AI chose.
 */
export function ReadingNote({
  t,
  sentence,
  points,
  onNextDifference,
  result
}: {
  t: Translator;
  sentence: string;
  /** How many points the readings differ at. */
  points: number;
  onNextDifference: () => void;
  result: Extract<StructureReadingResult, { ok: true }>;
}) {
  const note = result.note.trim();
  return (
    <div className="grid gap-1.5 text-sm" data-ai-reading="note">
      <p className="m-0 text-secondary-foreground [text-wrap:pretty]">
        {sentence}
        {points > 1 ? (
          <>
            {" "}
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <InlineLink onPress={onNextDifference} data-next-difference="">
                {t("import.structureEditor.aiReading.nextDifference")}
              </InlineLink>
              <Kbd aria-hidden="true">⌘G</Kbd>
            </span>
          </>
        ) : null}
      </p>
      <p className="m-0 flex min-w-0 items-start gap-1.5 text-secondary-foreground [text-wrap:pretty]">
        <AiGlyph className="mt-[3px]" />
        <span className="min-w-0">
          {t("import.structureEditor.aiReading.noteLabel", {
            values: { confidence: t(confidenceKeys[result.confidence]) }
          })}
          {note ? (
            <>
              {" "}
              <q lang={result.noteLanguage} className="text-foreground [overflow-wrap:anywhere]">
                {note}
              </q>
            </>
          ) : null}
        </span>
      </p>
      {result.rejectedLines > 0 ? (
        <SetAside
          t={t}
          titles={result.rejectedTitles}
          sentence={t(
            result.rejectedLines === 1
              ? "import.structureEditor.aiReading.rejectedOne"
              : "import.structureEditor.aiReading.rejected",
            { values: { count: result.rejectedLines } }
          )}
        />
      ) : null}
      {result.demotedLines > 0 ? (
        <SetAside
          t={t}
          titles={result.demotedTitles}
          sentence={t(
            result.demotedLines === 1
              ? "import.structureEditor.aiReading.demotedOne"
              : "import.structureEditor.aiReading.demoted",
            { values: { count: result.demotedLines } }
          )}
        />
      ) : null}
    </div>
  );
}
