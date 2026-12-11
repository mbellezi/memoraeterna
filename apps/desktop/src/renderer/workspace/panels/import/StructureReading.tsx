import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type KeyboardEvent,
  type ReactNode
} from "react";
import { AlertTriangle, ChevronDown, Sparkles } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type {
  StructureReadingCallCause,
  StructureReadingFailureReason,
  StructureReadingResult
} from "../../../../shared/ipc";
import { formatUsd } from "../../../components/onboarding/onboarding-model";
import { Button } from "../../../components/ui/button";
import { Kbd } from "../../../components/ui/kbd";
import { Tooltip } from "../../../components/ui/tooltip";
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
  type ReadingRun,
  type DifferenceKind,
  type RowTag,
  type RowTagKind
} from "./structure-reading";
import type { TakeOffer, TakeRefusal, TakeVerb } from "./structure-take";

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
  onClick,
  tone = "accent",
  className,
  ...props
}: ComponentPropsWithoutRef<"button"> & {
  onPress: () => void;
  tone?: "accent" | "muted";
}) {
  return (
    <button
      type="button"
      {...props}
      // A wrapper's own click (a tooltip's trigger) runs too, never in place of the link's.
      onClick={(event) => {
        onClick?.(event);
        onPress();
      }}
      className={cn(
        "inline rounded-sm font-medium underline-offset-2 hover:underline",
        tone === "muted"
          ? "text-secondary-foreground hover:text-accent"
          : "text-accent hover:text-accent-hover",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        className
      )}
    >
      {children}
    </button>
  );
}

/**
 * One line of the bar: a glyph that stays beside the first line of text, however the text wraps.
 * It takes the focus when the control that had it goes (`tabIndex` -1: never a tab stop).
 */
function BarLine({
  glyph,
  state,
  children,
  ...props
}: {
  glyph: ReactNode;
  state?: string;
  children: ReactNode;
} & Omit<ComponentPropsWithoutRef<"p">, "children">) {
  return (
    <p
      tabIndex={-1}
      className="m-0 flex min-h-7 min-w-0 items-start gap-2 py-1 text-sm text-secondary-foreground outline-none"
      {...(state ? { "data-ai-reading": state } : {})}
      {...props}
    >
      <span className="mt-[3px] inline-flex w-3.5 shrink-0">{glyph}</span>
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

/** A failed call's cause in words, from the class the provider's error carries. */
const causeKeys: Record<StructureReadingCallCause, MessageKey> = {
  offline: "import.structureEditor.aiReading.cause.offline",
  signed_out: "import.structureEditor.aiReading.cause.signedOut",
  rate_limited: "import.structureEditor.aiReading.cause.rateLimited",
  provider_down: "import.structureEditor.aiReading.cause.providerDown",
  timeout: "import.structureEditor.aiReading.cause.timeout"
};

/** What failed, in the person's words, and that their structure stayed as it was. */
export function failureSentence(
  t: Translator,
  reason: StructureReadingFailureReason,
  model: string | null,
  cause?: StructureReadingCallCause
): string {
  const key = failureKeys[reason];
  const what =
    reason === "call_failed"
      ? cause
        ? model
          ? t("import.structureEditor.aiReading.failed.callCause", {
              values: { model, cause: t(causeKeys[cause]) }
            })
          : t("import.structureEditor.aiReading.failed.callCauseNoModel", {
              values: { cause: t(causeKeys[cause]) }
            })
        : model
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
 * an outcome. The disclosure (who reads, what leaves this Mac, the cost) opens inline under its
 * toggle, so the tree stays readable. Unavailable, one quiet line says why, with the way to fix it.
 *
 * With two readings (`tabs`), the bar's own line says what happened (the reading under way, a
 * failure, the arrival until the AI tab is opened) and a second row holds "Importar:", the tabs and,
 * at its end, the quiet "Pedir outra leitura" with the disclosure under it.
 */
export function StructureReadingBar({
  t,
  offer,
  run,
  asked,
  sameSentence,
  kept,
  arrival,
  notice,
  postponed,
  tabsLabelId,
  tabs,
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
  /** The structure shown is a draft kept from the AI's reading: the bar says so, by its model. */
  kept?: { model: string | null } | null | undefined;
  /** What the arrival says, until the AI tab is opened. */
  arrival?: string | null | undefined;
  /** A line that says what happened to a new reading the AI tab did not take (it was the same). */
  notice?: string | null | undefined;
  /**
   * A new reading came back while the AI tab was being edited: it waits beside it, and nothing is
   * dropped until the person chooses.
   */
  postponed?: { onReplace: () => void; onDiscard: () => void } | null | undefined;
  /** The id of the visible "Importar:" that names the tab list. */
  tabsLabelId?: string | undefined;
  /** The two readings' tabs: the bar becomes the comparison's first row. */
  tabs?: ReactNode;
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
  if (offer.status === "hidden" && !tabs) return null;
  const model = offer.status === "available" ? offer.description.reader.model : null;
  const fix = (reason: StructureReadingFailureReason) => {
    const target = fixOf(reason);
    if (!target || !onOpenSetting) return null;
    return <InlineLink onPress={() => onOpenSetting(target.address)}>{t(target.label)}</InlineLink>;
  };

  const statusLine =
    run.status === "reading" ? (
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
    ) : run.status === "failed" ? (
      <BarLine
        state="failed"
        glyph={<AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />}
      >
        <Words
          parts={[
            <span key="what" className="text-foreground">
              {failureSentence(t, run.reason, model, run.cause)}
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
    ) : offer.status === "checkFailed" && run.status !== "same" ? (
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
    ) : offer.status === "unavailable" && run.status !== "same" ? (
      <BarLine state="unavailable" glyph={<AiGlyph />}>
        <Words parts={[unavailableSentence(t, offer.reason), fix(offer.reason)]} />
      </BarLine>
    ) : null;
  if (statusLine && !tabs) return statusLine;

  const open = run.status === "disclosure" && offer.status !== "unavailable";
  const description = offer.status === "available" ? offer.description : null;
  const canSend = !busy && description !== null;
  const send = () => {
    if (canSend) onSend();
  };
  const closeAndReturn = () => {
    onClose();
    toggle.current?.focus();
  };
  // One name, open or closed (only `aria-expanded` and the chevron change): "Pedir leitura da IA",
  // or "Pedir outra leitura" once a reading came back or the structure is the AI's.
  const again = asked || Boolean(kept) || Boolean(tabs);
  const quiet = Boolean(tabs) || Boolean(kept);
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
        // Inside a sentence it is one more word of the line; alone, a row of its own.
        run.status === "same" || kept ? "align-baseline" : "-mx-1.5 min-h-7 px-1.5",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        "disabled:cursor-not-allowed disabled:text-secondary-foreground",
        open
          ? "text-foreground"
          : quiet
            ? "text-secondary-foreground hover:text-accent"
            : "text-accent hover:bg-surface-hover hover:text-accent-hover"
      )}
    >
      {run.status === "same" || kept || tabs ? null : <AiGlyph />}
      {t(
        again ? "import.structureEditor.aiReading.askAgain" : "import.structureEditor.aiReading.ask"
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
  const disclosure = open ? (
    <section
      id={panelId}
      aria-label={t("import.structureEditor.aiReading.disclosureLabel")}
      className="mt-2 grid w-full gap-3 rounded-lg border border-border-strong bg-surface px-4 py-3 text-sm"
    >
      <h3 className="m-0 text-sm font-semibold text-foreground">
        {t("import.structureEditor.aiReading.disclosureTitle")}
      </h3>
      {description ? (
        <Disclosure t={t} description={description} {...(onOpenSetting ? { onOpenSetting } : {})} />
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
  ) : null;
  // The disclosure's own key: Esc closes it, never the panel or a dialog behind it. ⌘↵ is the
  // page's: it imports the reading shown, and the request goes only by its button.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!open || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeAndReturn();
  };

  if (tabs)
    return (
      <div
        {...(statusLine ? {} : { "data-ai-reading": open ? "disclosure" : run.status })}
        onKeyDown={onKeyDown}
      >
        {statusLine ??
          (postponed ? (
            <BarLine glyph={<AiGlyph className="text-accent" />} data-ai-reading-postponed="">
              <Words
                parts={[
                  <span key="what" className="text-foreground">
                    {t("import.structureEditor.aiReading.postponed")}
                  </span>,
                  <LinkRow
                    key="links"
                    links={[
                      <InlineLink
                        key="replace"
                        onPress={postponed.onReplace}
                        data-ai-reading-replace=""
                      >
                        {t("import.structureEditor.aiReading.postponedReplace")}
                      </InlineLink>,
                      <InlineLink
                        key="discard"
                        onPress={postponed.onDiscard}
                        data-ai-reading-discard=""
                      >
                        {t("import.structureEditor.aiReading.postponedDiscard")}
                      </InlineLink>
                    ]}
                  />
                ]}
              />
            </BarLine>
          ) : notice ? (
            <BarLine glyph={<AiGlyph />} data-ai-reading-notice="">
              {notice}
            </BarLine>
          ) : arrival ? (
            <BarLine glyph={<AiGlyph className="text-accent" />} data-ai-reading-arrived="">
              <span className="text-foreground">{arrival}</span>
            </BarLine>
          ) : null)}
        <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="text-secondary-foreground" id={tabsLabelId}>
            {t("import.structureEditor.aiReading.importLabel")}
          </span>
          {tabs}
          {run.status === "reading" || offer.status === "unavailable" || postponed ? null : (
            <span className="ml-auto">{trigger}</span>
          )}
        </div>
        {disclosure}
      </div>
    );

  return (
    <div
      data-ai-reading={open ? "disclosure" : run.status === "idle" ? "offer" : run.status}
      onKeyDown={onKeyDown}
    >
      {run.status === "same" ? (
        <BarLine state="same" glyph={<AiGlyph />}>
          <Words parts={[sameSentence, trigger]} />
        </BarLine>
      ) : kept ? (
        <BarLine glyph={<AiGlyph />}>
          <Words parts={[t("import.structureEditor.aiReading.keptLine"), trigger]} />
        </BarLine>
      ) : (
        <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-secondary-foreground">
          {trigger}
          {open || asked ? null : <span>{t("import.structureEditor.aiReading.askHint")}</span>}
        </div>
      )}
      {disclosure}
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
  // What leaves, as the sheet builds it: the title, the outline when there is one, and each line
  // with the start of the text after it, cut at the limit the describe call states.
  const evidenceText = t(
    evidence.navigation === "none"
      ? "import.structureEditor.aiReading.evidenceHeadings"
      : "import.structureEditor.aiReading.evidenceOutline",
    { values: { lines: evidence.lines, chars: evidence.followingChars } }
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
  const rows: Array<[string, string, ReactNode, Record<string, string | number>?]> = [
    [
      "who",
      t("import.structureEditor.aiReading.who"),
      <>
        <span className="[overflow-wrap:anywhere]">{who}</span>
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
        {reader.ownRoute ? null : (
          <span className="block text-secondary-foreground">
            {t("import.structureEditor.aiReading.followsQuickWriting", {
              values: { route: t("settingsRegistry.aiRouteWriteFast.label") }
            })}
          </span>
        )}
      </>
    ],
    [
      "evidence",
      t(
        local
          ? "import.structureEditor.aiReading.whatRead"
          : "import.structureEditor.aiReading.whatSent"
      ),
      evidenceText,
      { "data-lines": evidence.lines }
    ],
    ["cost", t("import.structureEditor.aiReading.cost"), costText, { "data-billing": cost.billing }]
  ];
  return (
    <dl className="m-0 grid gap-x-4 gap-y-1.5 @min-[34rem]/import:grid-cols-[10rem_minmax(0,1fr)]">
      {rows.map(([row, term, value, attributes]) => (
        <div key={row} className="contents" data-ai-reading-row={row}>
          <dt className="text-secondary-foreground">{term}</dt>
          <dd
            {...attributes}
            className={cn(
              "m-0 mb-1 min-w-0 text-foreground [text-wrap:pretty]",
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
 * "Continuar depois" use, as the footer says. The AI's tab carries the glyph and the word, and a
 * quiet "nova" until it is first opened; ← → Home and End move between them, with one tab stop
 * (never ↑ ↓: the tree below uses them, and each switch changes what is imported).
 */
export function ReadingTabs({
  t,
  id,
  active,
  labels,
  labelledBy,
  onChoose
}: {
  t: Translator;
  id: string;
  active: ReadingKey;
  /** The visible words before the tabs ("Importar:"): the list's name starts with them. */
  labelledBy?: string | undefined;
  labels: Record<ReadingKey, { name: string; count: string; ai: boolean; fresh?: boolean }>;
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
      {...(labelledBy
        ? { "aria-labelledby": `${labelledBy} ${id}-name` }
        : { "aria-label": t("import.structureEditor.aiReading.tabs") })}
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
      {labelledBy ? (
        <span id={`${id}-name`} className="sr-only">
          {t("import.structureEditor.aiReading.tabs")}
        </span>
      ) : null}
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
            onClick={() => choose(key)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium",
              "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
              // Selected: the accent's ground and an accent ring, so it reads apart in both themes.
              selected
                ? "bg-accent-soft text-accent ring-1 ring-inset ring-accent"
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
            {label.fresh ? (
              <span className="text-xs font-normal text-accent" data-reading-tab-new="">
                {t("import.structureEditor.aiReading.tabNew")}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** The names a tag needs: the first reading's name, as a tab and inside a sentence. */
export interface TagNames {
  first: string;
  firstInline: string;
}

/** A row's tag in words, and whether it sits in the AI's tree (it then carries the AI's glyph). */
export function tagWords(
  t: Translator,
  tag: RowTag,
  names: TagNames
): { kind: RowTagKind; label: string; ai: boolean; other?: string } {
  return { kind: tag.kind, ...tagLabel(t, tag, names) };
}

function tagLabel(
  t: Translator,
  tag: RowTag,
  names: TagNames
): { label: string; ai: boolean; other?: string } {
  const base = { ai: false };
  switch (tag.kind) {
    case "aiSplits":
      return { ...base, label: t("import.structureEditor.aiReading.tag.aiSplits") };
    case "aiJoins":
      return { ...base, label: t("import.structureEditor.aiReading.tag.aiJoins") };
    case "aiRetitles":
      return {
        ...base,
        label: t("import.structureEditor.aiReading.tag.aiRetitles"),
        other: t("import.structureEditor.aiReading.tag.otherTitle", {
          values: { name: t("import.structureEditor.aiReading.tabAi"), title: tag.other }
        })
      };
    case "aiStartsElsewhere":
      return { ...base, label: t("import.structureEditor.aiReading.tag.aiStartsElsewhere") };
    case "aiSkips":
      return { ...base, label: t("import.structureEditor.aiReading.tag.aiSkips") };
    case "aiIncludes":
      return { ...base, label: t("import.structureEditor.aiReading.tag.aiIncludes") };
    case "onlyFirst":
      return {
        ...base,
        label: t("import.structureEditor.aiReading.tag.onlyFirst", {
          values: { name: names.firstInline }
        })
      };
    case "aiMoves":
      return { ...base, label: t("import.structureEditor.aiReading.tag.aiMoves") };
    case "partOf":
      return {
        ai: true,
        label: t("import.structureEditor.aiReading.tag.partOf", { values: { title: tag.title } })
      };
    case "joins":
      return {
        ai: true,
        label: t("import.structureEditor.aiReading.tag.joins", {
          values: { count: tag.count, name: names.firstInline }
        })
      };
    case "retitled":
      return {
        ai: true,
        label: t("import.structureEditor.aiReading.tag.retitled"),
        other: t("import.structureEditor.aiReading.tag.otherTitle", {
          values: { name: names.first, title: tag.other }
        })
      };
    case "startsElsewhere":
      return { ai: true, label: t("import.structureEditor.aiReading.tag.startsElsewhere") };
    case "importedFirst":
      return {
        ai: true,
        label: t("import.structureEditor.aiReading.tag.importedFirst", {
          values: { name: names.firstInline }
        })
      };
    case "skippedFirst":
      return {
        ai: true,
        label: t("import.structureEditor.aiReading.tag.skippedFirst", {
          values: { name: names.firstInline }
        })
      };
    case "onlyAi":
      return { ai: true, label: t("import.structureEditor.aiReading.tag.onlyAi") };
    case "moved":
      return { ai: true, label: t("import.structureEditor.aiReading.tag.moved") };
  }
}

/**
 * A row's difference tag: one family with the tabs (the accent's outline; the AI's glyph on the AI
 * tab's tags), never quieter than "confiança baixa". The other reading's title follows it in quiet
 * text, cut with an ellipsis and whole in the tooltip.
 */
export function DifferenceChip({
  kind,
  label,
  ai,
  other
}: {
  /** A row's tag kind, or "inside" on a folded part that holds differences. */
  kind: RowTagKind | "inside";
  label: string;
  ai: boolean;
  other?: string | undefined;
}) {
  return (
    <>
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-accent px-2 text-xs font-medium leading-5 text-accent"
        data-reading-difference={kind}
      >
        {ai ? <AiGlyph className="size-3" /> : null}
        {label}
      </span>
      {other ? (
        // Whole and wrapping, so it is read with the row, by a mouse or not.
        <span
          className="min-w-0 text-xs text-secondary-foreground [overflow-wrap:anywhere]"
          data-difference-other=""
        >
          {other}
        </span>
      ) : null}
    </>
  );
}

/** One kind of line the code set aside: its sentence, then an accent "Ver quais" for its titles. */
function SetAside({
  t,
  sentence,
  titles,
  count
}: {
  t: Translator;
  sentence: string;
  titles: string[];
  count: number;
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const one = titles.length === 1;
  return (
    <>
      {sentence}
      {titles.length > 0 ? (
        <>
          {" "}
          <InlineLink
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-label={
              open
                ? t("import.structureEditor.aiReading.hideTitlesLabel")
                : one
                  ? t("import.structureEditor.aiReading.seeTitleLabel")
                  : t("import.structureEditor.aiReading.seeTitlesLabel", {
                      values: { count: Math.min(count, titles.length) }
                    })
            }
            data-ai-reading-see-lines=""
            onPress={() => setOpen((value) => !value)}
          >
            {t(
              open
                ? "import.structureEditor.aiReading.hideLines"
                : one
                  ? "import.structureEditor.aiReading.seeOne"
                  : "import.structureEditor.aiReading.seeLines"
            )}
          </InlineLink>
          {open ? (
            <ul
              id={listId}
              className="m-0 mt-1 grid list-none gap-0.5 border-l border-border-strong pl-3 text-secondary-foreground"
            >
              {titles.map((title, index) => (
                <li key={index} className="font-reading [overflow-wrap:anywhere]">
                  {title}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </>
  );
}

/** The AI's note on one line, with "mais" when it does not fit and "menos" once it is open. */
function NoteLine({
  t,
  result
}: {
  t: Translator;
  result: Extract<StructureReadingResult, { ok: true }>;
}) {
  const note = result.note.trim();
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const text = useRef<HTMLSpanElement>(null);
  const noteId = useId();
  useLayoutEffect(() => {
    const node = text.current;
    if (!node || open) return;
    const measure = () => setOverflows(node.scrollWidth > node.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [open, note]);
  return (
    <p className="m-0 flex min-w-0 items-start gap-2 text-secondary-foreground">
      <AiGlyph className="mt-[3px]" />
      <span
        ref={text}
        id={noteId}
        className={cn("min-w-0 flex-1", open ? "[text-wrap:pretty]" : "truncate")}
      >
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
      {overflows || open ? (
        <InlineLink
          className="shrink-0"
          aria-expanded={open}
          aria-controls={noteId}
          aria-label={t(
            open
              ? "import.structureEditor.aiReading.noteLessLabel"
              : "import.structureEditor.aiReading.noteMoreLabel"
          )}
          onPress={() => setOpen((value) => !value)}
          data-ai-reading-note-more=""
        >
          {t(
            open
              ? "import.structureEditor.aiReading.noteLess"
              : "import.structureEditor.aiReading.noteMore"
          )}
        </InlineLink>
      ) : null}
    </p>
  );
}

/**
 * Under the tabs: one line that says where the readings differ (no counts: the tabs show them).
 * With several points it names the one the chosen row is in ("3 de 4: A IA divide …") once a step
 * went there, then "Próxima diferença ⌘G"; "Mostrar diferença" when the one point has no sentence
 * of its own or is folded away; the AI's note on one line, as quoted
 * model text (plain React text, never HTML, in the language it was asked in) with its certainty in
 * words; and, only when it happened, what the code set aside of the lines the AI chose.
 */
/** The take action at a difference: its words, what it does, and where it comes from. */
export interface TakeAction {
  label: string;
  /** The words in the row's strip ("Como a IA"): the tooltip and the line say the whole effect. */
  short: string;
  /** Its full effect, naming the units ("Junta “O sertanejo” e “Antônio Conselheiro”, como…"). */
  tip: string;
  kind: DifferenceKind;
  from: "ai" | "first";
  onTake: () => void;
}

const takeKeys: Record<TakeVerb, { ai: MessageKey; first: MessageKey }> = {
  divide: {
    ai: "import.structureEditor.aiReading.take.divide.ai",
    first: "import.structureEditor.aiReading.take.divide.first"
  },
  join: {
    ai: "import.structureEditor.aiReading.take.join.ai",
    first: "import.structureEditor.aiReading.take.join.first"
  },
  retitle: {
    ai: "import.structureEditor.aiReading.take.retitle.ai",
    first: "import.structureEditor.aiReading.take.retitle.first"
  },
  start: {
    ai: "import.structureEditor.aiReading.take.start.ai",
    first: "import.structureEditor.aiReading.take.start.first"
  },
  skip: {
    ai: "import.structureEditor.aiReading.take.skip.ai",
    first: "import.structureEditor.aiReading.take.skip.first"
  },
  include: {
    ai: "import.structureEditor.aiReading.take.include.ai",
    first: "import.structureEditor.aiReading.take.include.first"
  },
  add: {
    ai: "import.structureEditor.aiReading.take.add.ai",
    first: "import.structureEditor.aiReading.take.add.first"
  },
  regroup: {
    ai: "import.structureEditor.aiReading.take.regroup.ai",
    first: "import.structureEditor.aiReading.take.regroup.first"
  }
};

const takenKeys: Record<TakeVerb, { ai: MessageKey; first: MessageKey }> = {
  divide: {
    ai: "import.structureEditor.aiReading.taken.divide.ai",
    first: "import.structureEditor.aiReading.taken.divide.first"
  },
  join: {
    ai: "import.structureEditor.aiReading.taken.join.ai",
    first: "import.structureEditor.aiReading.taken.join.first"
  },
  retitle: {
    ai: "import.structureEditor.aiReading.taken.retitle.ai",
    first: "import.structureEditor.aiReading.taken.retitle.first"
  },
  start: {
    ai: "import.structureEditor.aiReading.taken.start.ai",
    first: "import.structureEditor.aiReading.taken.start.first"
  },
  skip: {
    ai: "import.structureEditor.aiReading.taken.skip.ai",
    first: "import.structureEditor.aiReading.taken.skip.first"
  },
  include: {
    ai: "import.structureEditor.aiReading.taken.include.ai",
    first: "import.structureEditor.aiReading.taken.include.first"
  },
  add: {
    ai: "import.structureEditor.aiReading.taken.add.ai",
    first: "import.structureEditor.aiReading.taken.add.first"
  },
  regroup: {
    ai: "import.structureEditor.aiReading.taken.regroup.ai",
    first: "import.structureEditor.aiReading.taken.regroup.first"
  }
};

const takeTipKeys: Record<TakeVerb, { ai: MessageKey; first: MessageKey }> = {
  divide: {
    ai: "import.structureEditor.aiReading.takeTip.divide.ai",
    first: "import.structureEditor.aiReading.takeTip.divide.first"
  },
  join: {
    ai: "import.structureEditor.aiReading.takeTip.join.ai",
    first: "import.structureEditor.aiReading.takeTip.join.first"
  },
  retitle: {
    ai: "import.structureEditor.aiReading.takeTip.retitle.ai",
    first: "import.structureEditor.aiReading.takeTip.retitle.first"
  },
  start: {
    ai: "import.structureEditor.aiReading.takeTip.start.ai",
    first: "import.structureEditor.aiReading.takeTip.start.first"
  },
  skip: {
    ai: "import.structureEditor.aiReading.takeTip.skip.ai",
    first: "import.structureEditor.aiReading.takeTip.skip.first"
  },
  include: {
    ai: "import.structureEditor.aiReading.takeTip.include.ai",
    first: "import.structureEditor.aiReading.takeTip.include.first"
  },
  add: {
    ai: "import.structureEditor.aiReading.takeTip.add.ai",
    first: "import.structureEditor.aiReading.takeTip.add.first"
  },
  regroup: {
    ai: "import.structureEditor.aiReading.takeTip.regroup.ai",
    first: "import.structureEditor.aiReading.takeTip.regroup.first"
  }
};

/** The take's words, by what it does ("Dividir como a IA", "Juntar como a automática"). */
export function takeLabel(t: Translator, offer: TakeOffer, name: string): string {
  if (offer.verb === "start" && offer.page === undefined)
    return t(
      offer.from === "ai"
        ? "import.structureEditor.aiReading.take.startNoPage.ai"
        : "import.structureEditor.aiReading.take.startNoPage.first",
      { values: { name } }
    );
  return t(takeKeys[offer.verb][offer.from], { values: { name, page: offer.page ?? "" } });
}

const quotedList = (t: Translator, titles: readonly string[]) =>
  new Intl.ListFormat(t.locale, { style: "long", type: "conjunction" }).format(
    titles.map((title) => `“${title}”`)
  );

/** What a take does, in full, naming the units: the action's tooltip. */
export function takeTip(
  t: Translator,
  offer: TakeOffer,
  name: string,
  own: readonly string[],
  theirs: readonly string[]
): string {
  return t(takeTipKeys[offer.verb][offer.from], {
    values: { name, own: quotedList(t, own), theirs: quotedList(t, theirs) }
  });
}

/** What a take did ("Dividido como a IA: “Capítulo IV” e “Capítulo V”."), for the footer. */
export function takenSentence(
  t: Translator,
  offer: TakeOffer,
  name: string,
  titles: readonly string[]
): string {
  return t(takenKeys[offer.verb][offer.from], { values: { name, titles: quotedList(t, titles) } });
}

/** How many differences a take left, after what it did. */
export function differencesLeft(t: Translator, count: number): string {
  return count === 0
    ? t("import.structureEditor.aiReading.takenNone")
    : count === 1
      ? t("import.structureEditor.aiReading.takenLeftOne")
      : t("import.structureEditor.aiReading.takenLeft", { values: { count } });
}

const refusalKeys: Record<TakeRefusal["reason"], MessageKey> = {
  overlap: "import.structureEditor.aiReading.takeRefused.overlap",
  parent: "import.structureEditor.aiReading.takeRefused.parent",
  cycle: "import.structureEditor.aiReading.takeRefused.cycle",
  order: "import.structureEditor.aiReading.takeRefused.order",
  outside: "import.structureEditor.aiReading.takeRefused.outside",
  heading: "import.structureEditor.aiReading.takeRefused.heading",
  gone: "import.structureEditor.aiReading.takeRefused.gone"
};

const refusalShortKeys: Record<TakeRefusal["reason"], MessageKey> = {
  overlap: "import.structureEditor.aiReading.takeRefusedShort.overlap",
  parent: "import.structureEditor.aiReading.takeRefusedShort.parent",
  cycle: "import.structureEditor.aiReading.takeRefusedShort.cycle",
  order: "import.structureEditor.aiReading.takeRefusedShort.order",
  outside: "import.structureEditor.aiReading.takeRefusedShort.outside",
  heading: "import.structureEditor.aiReading.takeRefusedShort.heading",
  gone: "import.structureEditor.aiReading.takeRefusedShort.gone"
};

/**
 * Why the take at this point cannot be made: what it would do and what to do instead, naming the
 * units ("“Nota” ocuparia parte de “Preliminares”, que já está nesta aba: ajuste…").
 */
export function takeRefusal(t: Translator, refusal: TakeRefusal): string {
  return t(refusalKeys[refusal.reason], {
    values: { unit: refusal.unit ?? "", title: refusal.title ?? "" }
  });
}

/** The same reason in a few words, for the row's own strip ("Falta a parte “Abertura”"). */
export function takeRefusalShort(t: Translator, refusal: TakeRefusal): string {
  return t(refusalShortKeys[refusal.reason], { values: { title: refusal.title ?? "" } });
}

/**
 * A row that holds a point taken from the other reading says so in quiet words set apart from its
 * title ("· trazido da IA"): the interface's face, never the title's serif, the secondary colour,
 * no glyph (the AI's sparkle reads as a suggestion) and no border.
 */
export function TakenMark({
  t,
  from,
  name
}: {
  t: Translator;
  from: "ai" | "first";
  name: string;
}) {
  return (
    <span
      className="min-w-0 font-sans text-xs text-secondary-foreground [overflow-wrap:anywhere]"
      data-reading-taken={from}
    >
      <span aria-hidden="true">· </span>
      {from === "ai"
        ? t("import.structureEditor.aiReading.takenMark.ai")
        : t("import.structureEditor.aiReading.takenMark.first", { values: { name } })}
    </span>
  );
}

/** The take action: quiet, its key beside it, the AI's glyph when it brings the AI's version. */
function TakeLink({ take, portal }: { take: TakeAction; portal: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Tooltip label={take.tip} shortcut="⌘J" portal={portal}>
        <InlineLink
          onPress={take.onTake}
          data-reading-take=""
          data-kind={take.kind}
          data-from={take.from}
          aria-keyshortcuts="Meta+J"
        >
          {take.label}
        </InlineLink>
      </Tooltip>
      <Kbd aria-hidden="true">⌘J</Kbd>
    </span>
  );
}

export function ReadingNote({
  t,
  sentence,
  points,
  position,
  walk,
  current,
  take,
  refused,
  named,
  away = false,
  kind,
  onNextDifference,
  portal = true,
  result
}: {
  t: Translator;
  sentence: string;
  /** How many points the readings differ at. */
  points: number;
  /** The point the chosen row is in (1-based, of `walk`), when it is in one. */
  position: number | null;
  /**
   * How many points "Próxima diferença" walks in the open tab and whether that is fewer than all
   * of them (a point with no row there to land on: it then counts "1 de 3 nesta aba").
   */
  walk: { count: number; tabOnly: boolean };
  /** The sentence of the point at `position`. */
  current?: string | null | undefined;
  /** Taking the other reading's version at the difference the chosen row is in. */
  take?: TakeAction | null | undefined;
  /** Why the version of the other reading cannot be taken here: said where the take would be. */
  refused?: string | null | undefined;
  /** The sentence names the one point itself. */
  named: boolean;
  /**
   * The chosen row is not at the one point (or it is folded away): "Ir para a diferença ⌘G" goes
   * there, and only there is its version offered.
   */
  away?: boolean;
  /** The one point's kind, when the sentence names it. */
  kind?: DifferenceKind | undefined;
  onNextDifference: () => void;
  portal?: boolean;
  result: Extract<StructureReadingResult, { ok: true }>;
}) {
  const setAside = [
    result.rejectedLines > 0 ? (
      <SetAside
        key="rejected"
        t={t}
        count={result.rejectedLines}
        titles={result.rejectedTitles}
        sentence={t(
          result.rejectedLines === 1
            ? "import.structureEditor.aiReading.rejectedOne"
            : "import.structureEditor.aiReading.rejected",
          { values: { count: result.rejectedLines } }
        )}
      />
    ) : null,
    result.demotedLines > 0 ? (
      <SetAside
        key="demoted"
        t={t}
        count={result.demotedLines}
        titles={result.demotedTitles}
        sentence={t(
          result.demotedLines === 1
            ? "import.structureEditor.aiReading.demotedOne"
            : "import.structureEditor.aiReading.demoted",
          { values: { count: result.demotedLines } }
        )}
      />
    ) : null
  ].filter(Boolean);
  return (
    <div className="grid gap-1 text-sm" data-ai-reading="note">
      {/* One left edge: the lines without a glyph start where the note's words do (S13). */}
      <p
        className="m-0 pl-[1.375rem] text-foreground [text-wrap:pretty]"
        data-reading-compare=""
        data-points={points}
        {...(named && kind ? { "data-kind": kind } : {})}
      >
        {points > 1 && position !== null ? (
          // On a point, the line says which, one count only ("Diferença 2 de 3 nesta aba (4 no
          // total): …"), never beside the sentence of how many there are.
          <span data-difference-position="">
            {t(
              walk.tabOnly
                ? "import.structureEditor.aiReading.positionTab"
                : "import.structureEditor.aiReading.position",
              { values: { at: position, count: walk.count, total: points } }
            )}
            {current ? `: ${current}` : "."}
          </span>
        ) : (
          sentence
        )}
        {take || refused ? (
          <>
            {" "}
            {take ? (
              <TakeLink take={take} portal={portal} />
            ) : (
              <span className="text-secondary-foreground" data-reading-take-refused="">
                <AlertTriangle
                  aria-hidden="true"
                  className="mr-1 inline size-3.5 align-[-2px] text-warning"
                />
                {refused}
              </span>
            )}
            {points > 1 || (points === 1 && away) ? (
              <span className="text-secondary-foreground" aria-hidden="true">
                {" · "}
              </span>
            ) : null}
          </>
        ) : null}
        {points > 1 ? (
          <>
            {take || refused ? null : " "}
            <span
              className="inline-flex items-center gap-1.5 whitespace-nowrap"
              data-reading-next-difference=""
              data-position={position ?? 0}
              data-total={points}
              data-walk={walk.count}
            >
              <Tooltip
                label={t("import.structureEditor.aiReading.nextDifferenceTip")}
                portal={portal}
              >
                <InlineLink
                  onPress={onNextDifference}
                  data-next-difference=""
                  aria-keyshortcuts="Meta+G Meta+Shift+G"
                >
                  {t("import.structureEditor.aiReading.nextDifference")}
                </InlineLink>
              </Tooltip>
              <Kbd aria-hidden="true">⌘G</Kbd>
            </span>
          </>
        ) : points === 1 && away ? (
          <>
            {take || refused ? null : " "}
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <InlineLink
                onPress={onNextDifference}
                data-show-difference=""
                aria-keyshortcuts="Meta+G"
              >
                {t("import.structureEditor.aiReading.showDifference")}
              </InlineLink>
              <Kbd aria-hidden="true">⌘G</Kbd>
            </span>
          </>
        ) : null}
      </p>
      <NoteLine t={t} result={result} />
      {setAside.length > 0 ? (
        <div className="pl-[1.375rem] text-secondary-foreground [text-wrap:pretty]">
          {setAside.map((part, index) => (
            <span key={index}>
              {index > 0 ? " " : null}
              {part}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
