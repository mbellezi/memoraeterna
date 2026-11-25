import type { MessageKey, Translator } from "@app/i18n";

import type { MonitoringDetail } from "../../../shared/monitoring";
import { settingsRegistryV2 } from "../../../shared/settings-registry";
import { providerEntryId, providerKinds } from "../sections/ai/ai-model";
import { labelOf } from "../settings-model";
import { errorText, formatDuration, formatFull } from "./call-log-model";

/**
 * What the row detail of the AI call log shows (F6 T203 part b, D30): one call's facts as
 * `monitoring.detail` answers them (`monitoring-service.ts` `detail`, the record plus `parameters`,
 * `details`, `input` and `output`), the way the old Monitoring dashboard listed them. Pure, so the
 * rules are tested without a renderer.
 *
 * What is absent stays absent: a prompt and an answer exist only while "Prompts e respostas
 * completos" was on when the call ran (`MonitoringService.start`/`finish` store them only then), a
 * cost or a token count the model did not report is left out (never 0, never a row that says
 * "not reported"), and a call that still runs says "not yet" once for its usage. What a person reads
 * (when, how long, which job and model, where it ran, the message, usage, sources, texts) is the
 * panel; identifiers and internals (ids, stage, profile, raw values, context, parameters, details)
 * are all under "Technical data".
 */

export type CallDetailRead =
  | { status: "loading" }
  | { status: "error" }
  /** The record is not there (`detail` answered null): it was deleted after the list was read. */
  | { status: "missing" }
  | { status: "found"; value: MonitoringDetail };

export interface DetailFact {
  id: string;
  label: string;
  value: string;
  /** An identifier or a technical name: set in the monospace face, wrapped anywhere. */
  technical: boolean;
}

export interface PayloadView {
  /**
   * The whole text. A string main returned is shown byte for byte; only a value main returned as a
   * structure (its jsonb) is pretty-printed.
   */
  text: string;
  format: "json" | "text";
}

export interface DetailSource {
  id: string;
  title: string;
}

export interface TechnicalBlock {
  id: "context" | "parameters" | "details";
  label: string;
  payload: PayloadView;
}

export interface CallDetailView {
  call: DetailFact[];
  usage: DetailFact[];
  /** The line under the usage facts, only when a part of the total is shown. */
  usageNote: string | null;
  sources: DetailSource[];
  input: PayloadView | null;
  output: PayloadView | null;
  /** Why a stored text is there, said once above it (null when no text is shown). */
  textKept: string | null;
  /** Why the prompt or the answer is not shown, one sentence per missing part (empty when both are). */
  textNotes: string[];
  /** Identifiers and internals, as facts: under "Technical data", before the blocks. */
  technicalFacts: DetailFact[];
  technical: TechnicalBlock[];
}

/** How many characters of a prompt or an answer one block shows before "Show more". */
export const payloadStep = 32_000;

/** The text to show for the first `limit` characters, never cutting a surrogate pair in two. */
export function payloadSlice(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const code = text.charCodeAt(limit - 1);
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit);
}

/**
 * The reading of a stored prompt or answer: null when there is none (null, undefined, empty text).
 * A string is the text main returned and is shown verbatim, byte for byte (re-serializing a JSON text
 * would show what main did not return: reordered keys, a rounded number, a dropped fence); only a
 * value that is not a string (main's jsonb) is pretty-printed.
 */
export function payloadOf(value: unknown): PayloadView | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string")
    return value.trim() === "" ? null : { text: value, format: "text" };
  const text = JSON.stringify(value, null, 2);
  return text === undefined ? null : { text, format: "json" };
}

const tokenKeys: ReadonlyArray<readonly [key: string, label: MessageKey]> = [
  ["inputTokens", "diagnostics.detail.usage.input"],
  ["outputTokens", "diagnostics.detail.usage.output"],
  ["reasoningTokens", "diagnostics.detail.usage.reasoning"],
  ["cachedInputTokens", "diagnostics.detail.usage.cached"],
  ["totalTokens", "diagnostics.detail.usage.total"]
];

/** The estimate in US dollars, with the digits a fraction of a cent needs. */
export function formatCost(amount: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: amount > 0 && amount < 0.01 ? 6 : 4
  }).format(amount);
}

function technicalBlocks(detail: MonitoringDetail, t: Translator): TechnicalBlock[] {
  const blocks: TechnicalBlock[] = [];
  const add = (id: TechnicalBlock["id"], label: MessageKey, value: Record<string, unknown>) => {
    if (Object.keys(value).length === 0) return;
    const payload = payloadOf(value);
    if (payload) blocks.push({ id, label: t(label), payload });
  };
  add("context", "diagnostics.detail.technical.context", detail.context);
  add("parameters", "diagnostics.detail.technical.parameters", detail.parameters);
  add("details", "diagnostics.detail.technical.details", detail.details);
  return blocks;
}

/** The runtimes main records for a call that ran on this Mac (`packages/ai` descriptors, local models). */
const localRuntimes: readonly string[] = ["mlx", "gguf", "local", "sidecar"];

/** "On this Mac" or "in the cloud" for a runtime main is known to send; anything else as it is. */
export function runtimeWords(t: Translator, runtime: string): string {
  if (runtime === "remote") return t("diagnostics.detail.where.remote");
  if (localRuntimes.includes(runtime)) return t("diagnostics.detail.where.local");
  return runtime;
}

/** The name the AI section of Settings gives a provider of this kind; any other provider as it is. */
export function providerWords(t: Translator, provider: string): string {
  const kind = providerKinds.find((candidate) => candidate === provider);
  const entry = kind ? settingsRegistryV2.find((item) => item.id === providerEntryId(kind)) : null;
  return entry ? labelOf(t, entry) : provider;
}

const fact = (id: string, label: string, value: string, technical = false): DetailFact => ({
  id,
  label,
  value,
  technical
});

/** The facts of a found call, in the order the detail lists them. */
export function callDetailView(detail: MonitoringDetail, t: Translator): CallDetailView {
  const number = (value: number) => new Intl.NumberFormat(t.locale).format(value);
  const started = formatFull(t.locale, new Date(detail.startedAt));
  const call: DetailFact[] = [fact("started", t("diagnostics.detail.call.started"), started)];
  // The end only when it is known and says something the start does not, at the precision shown
  // (the duration says the rest).
  if (detail.finishedAt !== null) {
    const finished = formatFull(t.locale, new Date(detail.finishedAt));
    if (finished !== started)
      call.push(fact("finished", t("diagnostics.detail.call.finished"), finished));
  }
  const duration = formatDuration(detail.durationMs, t.locale);
  if (duration !== null)
    call.push(fact("duration", t("diagnostics.detail.call.duration"), duration));
  // One line when the operation and the job type are one name.
  if (detail.taskType !== null && detail.taskType !== "" && detail.taskType !== detail.operation) {
    call.push(fact("operation", t("diagnostics.detail.call.operation"), detail.operation, true));
    call.push(fact("taskType", t("diagnostics.detail.call.taskType"), detail.taskType, true));
  } else call.push(fact("job", t("diagnostics.detail.call.job"), detail.operation, true));
  if (detail.modelId !== null && detail.modelId !== "")
    call.push(fact("model", t("diagnostics.detail.call.model"), detail.modelId, true));
  const providerShown =
    detail.provider !== null && detail.provider !== "" ? providerWords(t, detail.provider) : null;
  if (providerShown !== null)
    call.push(fact("provider", t("diagnostics.detail.call.provider"), providerShown));
  const runtimeShown =
    detail.runtime !== null && detail.runtime !== "" ? runtimeWords(t, detail.runtime) : null;
  if (runtimeShown !== null)
    call.push(fact("runtime", t("diagnostics.detail.call.runtime"), runtimeShown));
  // The message the table shows for the call, in the person's words.
  const message =
    detail.status === "failed" || detail.status === "interrupted"
      ? errorText(t, detail.error)
      : null;
  if (message !== null) call.push(fact("message", t("diagnostics.detail.call.message"), message));

  const usage: DetailFact[] = [];
  for (const [key, label] of tokenKeys) {
    const value = detail.tokenUsage[key];
    if (value !== undefined) usage.push(fact(key, t(label), number(value)));
  }
  const known = new Set(tokenKeys.map(([key]) => key));
  for (const [key, value] of Object.entries(detail.tokenUsage))
    if (!known.has(key)) usage.push(fact(key, key, number(value), true));
  if (detail.costEstimate !== null)
    usage.push(
      fact("cost", t("diagnostics.detail.usage.cost"), formatCost(detail.costEstimate, t.locale))
    );
  // A call that still runs has reported nothing yet: said once for the group, not row by row.
  if (usage.length === 0 && detail.status === "running")
    usage.push(
      fact(
        "usagePending",
        t("diagnostics.detail.usage.tokensAndCost"),
        t("diagnostics.detail.usage.notYet")
      )
    );
  const partsShown = ["reasoningTokens", "cachedInputTokens"].some(
    (key) => detail.tokenUsage[key] !== undefined
  );

  const input = payloadOf(detail.input);
  const output = payloadOf(detail.output);
  const textNotes: string[] = [];
  if (!input && !output) textNotes.push(t("diagnostics.detail.text.none"));
  else {
    if (!input) textNotes.push(t("diagnostics.detail.text.noPrompt"));
    if (!output)
      textNotes.push(
        t(
          detail.status === "running"
            ? "diagnostics.detail.text.noAnswerRunning"
            : detail.status === "succeeded"
              ? "diagnostics.detail.text.noAnswerKept"
              : "diagnostics.detail.text.noAnswerEnded"
        )
      );
  }

  // Identifiers and internals, in one place.
  const technicalFacts: DetailFact[] = [
    fact("id", t("diagnostics.detail.call.id"), detail.id, true),
    ...(detail.aiTaskRunId !== null && detail.aiTaskRunId !== ""
      ? [fact("audit", t("diagnostics.detail.call.audit"), detail.aiTaskRunId, true)]
      : []),
    fact("stage", t("diagnostics.detail.call.stage"), detail.stage, true),
    ...(detail.profileId !== null && detail.profileId !== ""
      ? [fact("profile", t("diagnostics.detail.call.profile"), detail.profileId, true)]
      : []),
    ...(detail.provider && providerShown !== detail.provider
      ? [
          fact(
            "providerValue",
            t("diagnostics.detail.technical.providerValue"),
            detail.provider,
            true
          )
        ]
      : []),
    ...(detail.runtime && runtimeShown !== detail.runtime
      ? [fact("runtimeValue", t("diagnostics.detail.technical.runtimeValue"), detail.runtime, true)]
      : []),
    ...detail.sources.map((source) =>
      fact(`source-${source.id}`, t("diagnostics.detail.technical.sourceId"), source.id, true)
    ),
    // The stored text of a failure, when the table says it in words: the code stays readable.
    ...(detail.error !== null && message !== null && message !== detail.error
      ? [fact("errorCode", t("diagnostics.detail.call.errorCode"), detail.error, true)]
      : [])
  ];

  return {
    call,
    usage,
    usageNote: partsShown ? t("diagnostics.detail.usage.note") : null,
    sources: detail.sources.map(({ id, title }) => ({ id, title })),
    input,
    output,
    textKept: input || output ? t("diagnostics.detail.text.kept") : null,
    textNotes,
    technicalFacts,
    technical: technicalBlocks(detail, t)
  };
}

/**
 * The call that stays open after the table was read again: the open one when it is still listed,
 * else none (a pruned or filtered-out call leaves nothing open that could come back by surprise).
 */
export function openCallAfter(
  open: string | null,
  listed: readonly { id: string }[]
): string | null {
  return open !== null && listed.some((row) => row.id === open) ? open : null;
}
