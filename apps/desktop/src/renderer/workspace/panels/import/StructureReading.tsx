import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { AlertTriangle, Sparkles } from "lucide-react";
import type { Translator } from "@app/i18n";

import type { StructureReadingResult } from "../../../../shared/ipc";
import { formatUsd } from "../../../components/onboarding/onboarding-model";
import { Button } from "../../../components/ui/button";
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

/** A link inside a sentence of the bar: the shared button's height would add a line's worth. */
function InlineLink({ children, onPress }: { children: ReactNode; onPress: () => void }) {
  return (
    <button
      type="button"
      onClick={onPress}
      className="inline rounded-sm font-medium text-accent underline-offset-2 hover:text-accent-hover hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {children}
    </button>
  );
}

const line = "m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm [text-wrap:pretty]";

/**
 * The reading's offer under the review's title (never in the footer with the import's buttons):
 * one quiet action with the AI's glyph; its disclosure (who reads, what leaves this computer, the
 * size, the cost, then ask or cancel) opens inline under it, so the tree stays readable; while the
 * AI reads, a quiet status with its cancel; a failure stays beside the action with its retry.
 * Unavailable, the action is still named and says why, with the way to fix it where there is one.
 */
export function StructureReadingBar({
  t,
  offer,
  run,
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
  if (offer.status === "hidden" || run.status === "arrived") return null;
  const fix = (reason: Parameters<typeof fixOf>[0]) => {
    const target = fixOf(reason);
    return target && onOpenSetting ? (
      <InlineLink onPress={() => onOpenSetting(target.address)}>{t(target.label)}</InlineLink>
    ) : null;
  };

  if (run.status === "reading")
    return (
      <p role="status" className={cn(line, "text-secondary-foreground")} data-ai-reading="reading">
        <RunningRing />
        <span>
          {t("import.structureEditor.aiReading.reading")}{" "}
          {t("import.structureEditor.aiReading.readingHint")}
        </span>
        <InlineLink onPress={onCancel}>
          {t("import.structureEditor.aiReading.cancelReading")}
        </InlineLink>
      </p>
    );

  if (run.status === "failed") {
    const key = failureKeys[run.reason];
    return (
      <p role="status" className={cn(line, "text-foreground")} data-ai-reading="failed">
        <AlertTriangle aria-hidden="true" className="size-4 shrink-0 text-warning" />
        <span>
          {key ? t(key) : null}
          {run.reason === "no_units" || run.reason === "invalid_tree"
            ? null
            : ` ${t("import.structureEditor.aiReading.keepAutomatic")}`}
        </span>
        {fix(run.reason)}
        <InlineLink onPress={onOpen}>{t("import.structureEditor.aiReading.retry")}</InlineLink>
      </p>
    );
  }

  if (run.status === "same") return null;

  if (offer.status === "checkFailed")
    return (
      <p
        role="status"
        className={cn(line, "text-secondary-foreground")}
        data-ai-reading="checkFailed"
      >
        <AiGlyph />
        <span>{t("import.structureEditor.aiReading.describeFailed")}</span>
        <InlineLink onPress={onRecheck}>{t("import.structureEditor.aiReading.retry")}</InlineLink>
      </p>
    );

  if (offer.status === "unavailable") {
    const key = unavailableKeys[offer.reason];
    return (
      <p className={cn(line, "text-secondary-foreground")} data-ai-reading="unavailable">
        <AiGlyph />
        <span>
          <span className="font-medium text-foreground">
            {t("import.structureEditor.aiReading.unavailableTitle")}
          </span>
          {key ? <> {t(key)}</> : null}
        </span>
        {fix(offer.reason)}
      </p>
    );
  }

  const open = run.status === "disclosure";
  const description = offer.status === "available" ? offer.description : null;
  return (
    <div data-ai-reading={open ? "disclosure" : "offer"}>
      <div className={cn(line, "text-secondary-foreground")}>
        <Button
          ref={toggle}
          variant="link"
          size="sm"
          className="-ml-2.5"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          disabled={busy}
          busy={offer.status === "checking"}
          onClick={() => (open ? onClose() : onOpen())}
        >
          <AiGlyph />
          {t("import.structureEditor.aiReading.ask")}
        </Button>
        {open ? null : <span>{t("import.structureEditor.aiReading.askHint")}</span>}
      </div>
      {open ? (
        <section
          id={panelId}
          aria-label={t("import.structureEditor.aiReading.disclosureLabel")}
          onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            onClose();
            toggle.current?.focus();
          }}
          className="mt-2 grid max-w-[34rem] gap-3 rounded-lg border border-border-strong bg-surface px-4 py-3 text-sm"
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
              disabled={busy || !description}
              onClick={onSend}
              data-ai-reading-send=""
            >
              <AiGlyph />
              {t("import.structureEditor.aiReading.send")}
            </Button>
            <Button
              variant="ghost"
              size="compact"
              onClick={() => {
                onClose();
                toggle.current?.focus();
              }}
            >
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
  const size = t("import.structureEditor.aiReading.sizeValue", {
    values: { tokens: formatTokens(t.locale, tokens.inputAtMost + tokens.outputAtMost) }
  });
  const costText =
    cost.billing === "local"
      ? t("import.structureEditor.aiReading.costLocal")
      : cost.billing === "subscription"
        ? t("import.structureEditor.aiReading.costSubscription")
        : !cost.known
          ? t("import.structureEditor.aiReading.costUnknown", {
              values: { amount: formatUsd(t.locale, Math.max(cost.usdAtMost, 0.01)) }
            })
          : Math.round(cost.usdAtMost * 100) === 0
            ? t("import.structureEditor.aiReading.costUnderCent", {
                values: { amount: formatUsd(t.locale, 0.01) }
              })
            : t("import.structureEditor.aiReading.costAtMost", {
                values: { amount: formatUsd(t.locale, cost.usdAtMost) }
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
            <InlineLink onPress={() => onOpenSetting(structureReaderAddress)}>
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
    [t("import.structureEditor.aiReading.size"), size],
    [t("import.structureEditor.aiReading.cost"), costText]
  ];
  return (
    <dl className="m-0 grid gap-x-4 gap-y-1.5 @min-[34rem]/import:grid-cols-[max-content_minmax(0,1fr)]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="text-secondary-foreground">{term}</dt>
          <dd className="m-0 mb-1 min-w-0 text-foreground [overflow-wrap:anywhere] [text-wrap:pretty] @min-[34rem]/import:mb-0">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The two readings as tabs (the right control for views): the one shown is the one "Importar" and
 * "Continuar depois" use. The AI's tab carries the glyph and the word; arrows, Home and End move
 * between them as the tabs pattern does, with one tab stop.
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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div
        role="tablist"
        aria-label={t("import.structureEditor.aiReading.tabs")}
        className="inline-flex w-fit gap-0.5 rounded-lg border border-border-strong p-0.5"
        onKeyDown={(event) => {
          const at = order.indexOf(active);
          const next =
            event.key === "ArrowRight" || event.key === "ArrowDown"
              ? order[(at + 1) % order.length]
              : event.key === "ArrowLeft" || event.key === "ArrowUp"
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
      <span className="text-sm text-secondary-foreground">
        {t("import.structureEditor.aiReading.tabUsed")}
      </span>
    </div>
  );
}

/**
 * Under the tabs: the sentence that helps choose, the model's own short note as quoted model text
 * (plain React text, never HTML) with its confidence in words, and, only when it happened, what the
 * code set aside of the lines the model chose.
 */
export function ReadingNote({
  t,
  sentence,
  result
}: {
  t: Translator;
  sentence: string;
  result: Extract<StructureReadingResult, { ok: true }>;
}) {
  const note = result.note.trim();
  const setAside = [
    result.rejectedLines > 0
      ? t(
          result.rejectedLines === 1
            ? "import.structureEditor.aiReading.rejectedOne"
            : "import.structureEditor.aiReading.rejected",
          { values: { count: result.rejectedLines } }
        )
      : null,
    result.demotedLines > 0
      ? t(
          result.demotedLines === 1
            ? "import.structureEditor.aiReading.demotedOne"
            : "import.structureEditor.aiReading.demoted",
          { values: { count: result.demotedLines } }
        )
      : null
  ].filter((item): item is string => item !== null);
  return (
    <div className="grid gap-1.5 text-sm" data-ai-reading="note">
      <p className="m-0 text-foreground [text-wrap:pretty]">{sentence}</p>
      <p className="m-0 flex min-w-0 items-start gap-1.5 text-secondary-foreground [text-wrap:pretty]">
        <AiGlyph className="mt-0.5" />
        <span className="min-w-0">
          {t("import.structureEditor.aiReading.noteLabel", {
            values: { confidence: t(confidenceKeys[result.confidence]) }
          })}
          {note ? (
            <>
              {" "}
              <q lang="en" className="italic [overflow-wrap:anywhere]">
                {note}
              </q>
            </>
          ) : null}
        </span>
      </p>
      {setAside.length > 0 ? (
        <p className="m-0 pl-5 text-secondary-foreground [text-wrap:pretty]">
          {setAside.join(" ")}
        </p>
      ) : null}
    </div>
  );
}
