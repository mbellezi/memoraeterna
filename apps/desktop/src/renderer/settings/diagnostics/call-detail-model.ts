import type { MessageKey, Translator } from "@app/i18n";

import type { MonitoringDetail } from "../../../shared/monitoring";
import { errorText, formatDuration, formatFull } from "./call-log-model";

/**
 * What the row detail of the AI call log shows (F6 T203 part b, D30): one call's facts as
 * `monitoring.detail` answers them (`monitoring-service.ts` `detail`, the record plus `parameters`,
 * `details`, `input` and `output`), the way the old Monitoring dashboard listed them. Pure, so the
 * rules are tested without a renderer.
 *
 * What is absent stays absent: a prompt and an answer exist only while "Prompts e respostas
 * completos" was on when the call ran (`MonitoringService.start`/`finish` store them only then), a
 * cost or a token count the model did not report is "not reported", never 0.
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
  /** The whole text, pretty-printed when it is JSON. */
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
  /** Why the prompt or the answer is not shown, one sentence per missing part (empty when both are). */
  textNotes: string[];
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
 * The reading of a stored prompt or answer: null when there is none (null, undefined, empty text);
 * text that holds JSON (also inside a fenced block) is pretty-printed; anything else is shown as
 * it is.
 */
export function payloadOf(value: unknown): PayloadView | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    if (value.trim() === "") return null;
    const unfenced = value.replace(/^\s*```(?:json)?\s*\n([\s\S]*?)\n```\s*$/u, "$1").trim();
    if (/^[[{]/u.test(unfenced)) {
      try {
        return { text: JSON.stringify(JSON.parse(unfenced), null, 2), format: "json" };
      } catch {
        /* A prompt that only begins like JSON stays the text it is. */
      }
    }
    return { text: value, format: "text" };
  }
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

const fact = (id: string, label: string, value: string, technical = false): DetailFact => ({
  id,
  label,
  value,
  technical
});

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

/** The facts of a found call, in the order the detail lists them. */
export function callDetailView(detail: MonitoringDetail, t: Translator): CallDetailView {
  const none = t("diagnostics.detail.none");
  const call: DetailFact[] = [
    fact(
      "started",
      t("diagnostics.detail.call.started"),
      formatFull(t.locale, new Date(detail.startedAt))
    ),
    fact(
      "finished",
      t("diagnostics.detail.call.finished"),
      detail.finishedAt !== null
        ? formatFull(t.locale, new Date(detail.finishedAt))
        : detail.status === "running"
          ? t("diagnostics.detail.running")
          : none
    ),
    fact(
      "duration",
      t("diagnostics.detail.call.duration"),
      formatDuration(detail.durationMs, t.locale) ?? none
    ),
    fact("operation", t("diagnostics.detail.call.operation"), detail.operation, true),
    fact("stage", t("diagnostics.detail.call.stage"), detail.stage, true)
  ];
  const optional: ReadonlyArray<readonly [string, MessageKey, string | null, boolean]> = [
    ["taskType", "diagnostics.detail.call.taskType", detail.taskType, true],
    ["model", "diagnostics.detail.call.model", detail.modelId, true],
    ["provider", "diagnostics.detail.call.provider", detail.provider, true],
    ["runtime", "diagnostics.detail.call.runtime", detail.runtime, true],
    ["profile", "diagnostics.detail.call.profile", detail.profileId, true],
    ["audit", "diagnostics.detail.call.audit", detail.aiTaskRunId, true]
  ];
  for (const [id, label, value, technical] of optional)
    if (value !== null && value !== "") call.push(fact(id, t(label), value, technical));
  call.push(fact("id", t("diagnostics.detail.call.id"), detail.id, true));
  // The failure's stored text, when the list shows it in the person's words: the code stays readable.
  if (detail.error !== null && errorText(t, detail.error) !== detail.error)
    call.push(fact("errorCode", t("diagnostics.detail.call.errorCode"), detail.error, true));

  const usage: DetailFact[] = [];
  for (const [key, label] of tokenKeys) {
    const value = detail.tokenUsage[key];
    if (value !== undefined)
      usage.push(fact(key, t(label), new Intl.NumberFormat(t.locale).format(value)));
  }
  const known = new Set(tokenKeys.map(([key]) => key));
  for (const [key, value] of Object.entries(detail.tokenUsage))
    if (!known.has(key))
      usage.push(fact(key, key, new Intl.NumberFormat(t.locale).format(value), true));
  if (usage.length === 0)
    usage.push(
      fact("tokens", t("diagnostics.detail.usage.tokens"), t("diagnostics.detail.usage.unknown"))
    );
  usage.push(
    fact(
      "cost",
      t("diagnostics.detail.usage.cost"),
      detail.costEstimate === null
        ? t("diagnostics.detail.usage.unknown")
        : formatCost(detail.costEstimate, t.locale)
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

  return {
    call,
    usage,
    usageNote: partsShown ? t("diagnostics.detail.usage.note") : null,
    sources: detail.sources.map(({ id, title }) => ({ id, title })),
    input,
    output,
    textNotes,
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
