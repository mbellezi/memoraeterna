import { jobRecordSchema, type JobRecord } from "../../../shared/ipc";
import {
  monitoringDetailSchema,
  monitoringRowSchema,
  type MonitoringRow
} from "../../../shared/monitoring";
import { screenTranslator } from "../../workspace/screen-locale";
import type { ScreenModule } from "../../workspace/surfaces";
import { SettingsSurface } from "../SettingsSurface";
import { appSettings, describeEntries } from "../sections/advanced/advanced.screen";
import { useAppSettings } from "../sections/advanced/use-app-settings";
import { useSettings } from "../settings-context";
import { groupLabelOf, groupsOf } from "../settings-model";
import { DiagnosticsGroup } from "./DiagnosticsGroup";

/** Settings fills the content area of the window: the rail's width stands empty beside it. */
export const fullWindow = true;

export const surface = "settings-diagnostics";

const t = screenTranslator();

const minutesAgo = (minutes: number): string =>
  new Date(Date.now() - minutes * 60_000).toISOString();
/** A call's start: whole minutes ago plus seconds of its own, as real calls have (never all ":00"). */
const secondsOf = (n: number): number => 7 + ((n * 13) % 47);
const startOf = (n: number, minutes: number): number =>
  Date.now() - minutes * 60_000 - secondsOf(n) * 1_000;
const id = (n: number, prefix = "5"): string =>
  `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const call = (
  n: number,
  minutes: number,
  taskType: string,
  modelId: string,
  durationMs: number | null,
  tokens: number | null,
  status: MonitoringRow["status"] = "succeeded",
  error: string | null = null
): MonitoringRow =>
  monitoringRowSchema.parse({
    id: id(n),
    kind: "ai",
    operation: taskType,
    taskType,
    stage: "run",
    context: {},
    sources: [],
    // What main records: the provider id the adapter reports and the runtime of the model's route.
    provider: modelId.startsWith("gpt") ? "openai-codex" : "local-mlx",
    modelId,
    runtime: modelId.startsWith("gpt") ? "remote" : "mlx",
    profileId: null,
    aiTaskRunId: null,
    status,
    startedAt: new Date(startOf(n, minutes)).toISOString(),
    finishedAt:
      durationMs === null ? null : new Date(startOf(n, minutes) + durationMs).toISOString(),
    durationMs,
    tokenUsage: tokens === null ? {} : { totalTokens: tokens },
    costEstimate: null,
    debugRecorded: false,
    hasPayload: false,
    error
  });

const calls: MonitoringRow[] = [
  call(11, 1, "write-quality", "gpt-5.6-luna", null, null, "running"),
  call(1, 3, "write-fast", "gpt-5.6-luna", 1_240, 1_840),
  call(2, 4, "embed", "Qwen3-Embedding-0.6B", 38, 512),
  call(3, 4, "decide", "Qwen3-Reranker-0.6B", 96, 2_048),
  call(4, 8, "write-quality", "gpt-5.6-luna", 6_810, 9_112),
  call(
    5,
    9,
    "answer",
    "gpt-5.6-luna",
    2_310,
    null,
    "failed",
    "errors.relations.decisions.breakerOpen"
  ),
  call(6, 31, "judge", "gpt-5.6-luna", 3_140, 4_406),
  call(7, 33, "embed", "Qwen3-Embedding-0.6B", 41, 480),
  call(8, 36, "write-fast", "gpt-5.6-luna", 980, 1_520),
  call(9, 60 * 26, "write-fast", "gpt-5.6-luna", 1_100, 1_760),
  call(10, 60 * 27, "embed", "Qwen3-Embedding-0.6B", 40, 505)
];

/** A word-wrapped paragraph of a prompt; repeated, it is the long text a "Show more" is for. */
const longParagraph =
  "Resuma o trecho a seguir em até três frases, mantendo os nomes próprios e os números exatamente como aparecem no texto. " +
  "Não acrescente nada que o texto não diga e não traduza as citações. ";

/**
 * What `monitoring.detail` answers for the rows above (`monitoring-service.ts` `detail`: the stored
 * record plus `parameters`, `details`, `input` and `output`; null for a record that is gone, a
 * rejection for a failed read). The calls differ on purpose, one state each: 1 was made with full
 * capture on (a prompt, a response, the sources), 2 without it (`input` and `output` are null:
 * `MonitoringService.start` and `finish` store them only while the switch is on), 3 is gone, 4
 * fails to read, 5 failed after its prompt was stored (no response), 6 holds a text longer than
 * one block shows, a long source title and an unbroken value, and 11 still runs (its prompt is
 * stored, nothing else is reported yet).
 */
const detailOf = (row: MonitoringRow, more: Record<string, unknown>) =>
  monitoringDetailSchema.parse({
    ...row,
    parameters: {},
    details: {},
    input: null,
    output: null,
    ...more
  });

const detailFixture = (callId: string) => {
  const row = calls.find((candidate) => candidate.id === callId);
  if (!row) return null;
  const source = {
    id: "70000000-0000-4000-8000-000000000001",
    title: "Streets for People: how cities can put walking first"
  };
  switch (callId) {
    case id(1):
      return detailOf(
        { ...row, sources: [source], context: { origin: "ingestion", chunkIndex: 12 } },
        {
          tokenUsage: {
            inputTokens: 1_212,
            outputTokens: 628,
            reasoningTokens: 240,
            cachedInputTokens: 512,
            totalTokens: 1_840
          },
          costEstimate: 0.0042,
          aiTaskRunId: "80000000-0000-4000-8000-000000000001",
          profileId: "default",
          parameters: { temperature: 0.2, maxOutputTokens: 1_024 },
          details: { attempts: 2, retriedUsage: { inputTokens: 1_190, outputTokens: 0 } },
          input: `${longParagraph}\n\n“As ruas são o espaço público mais extenso de qualquer cidade.”`,
          // A structure (main's jsonb) is pretty-printed; a string would be shown as it came.
          output: {
            summary:
              "As ruas são o maior espaço público de uma cidade e podem priorizar quem anda a pé.",
            sentences: 1
          }
        }
      );
    case id(2):
      return detailOf(row, { details: {} });
    case id(3):
      return null;
    case id(4):
      throw new Error("monitoring.detail: the read failed");
    case id(5):
      return detailOf(row, { input: `${longParagraph}`, details: { attempts: 3 } });
    case id(6):
      return detailOf(
        {
          ...row,
          sources: [
            {
              ...source,
              title: `${source.title} (a very long title that has to wrap inside the detail without being cut: ${Array.from({ length: 8 }, () => "Ruas e calçadas").join(", ")})`
            }
          ],
          context: { origin: "job", trace: `https://example.test/${"segment-".repeat(30)}end` }
        },
        {
          tokenUsage: { totalTokens: 4_406 },
          input: longParagraph.repeat(240),
          output: "A resposta cabe em um bloco."
        }
      );
    case id(11):
      // Still running: its prompt is stored (full capture was on), nothing else is reported yet.
      return detailOf(row, { input: longParagraph });
    default:
      return detailOf(row, {});
  }
};

const totals = (rows: readonly MonitoringRow[]) => ({
  count: rows.length === 0 ? 0 : 1_284,
  failed: rows.filter((row) => row.status === "failed").length,
  running: 0,
  tokens: rows.length === 0 ? null : 412_000,
  inputTokens: null,
  outputTokens: null,
  reasoningTokens: null,
  cachedInputTokens: null,
  missingUsage: 0,
  costEstimate: null,
  missingCost: 0
});

const job = (
  n: number,
  type: string,
  status: JobRecord["status"],
  minutes: number,
  lastedSeconds: number,
  title: string | null,
  error: string | null = null
): JobRecord =>
  jobRecordSchema.parse({
    id: id(n, "6"),
    type,
    status,
    progress: status === "succeeded" ? 1 : 0.4,
    attempts: 1,
    maxAttempts: 3,
    canCancel: false,
    canRetry: status === "failed",
    error,
    errorHistory: error
      ? [{ message: error, stage: "run", attempt: 1, occurredAt: minutesAgo(minutes) }]
      : [],
    createdAt: minutesAgo(minutes + lastedSeconds / 60),
    updatedAt: minutesAgo(minutes),
    aiExecution: null,
    source: title ? { id: id(n, "7"), title, type: "WebArticle", origin: "file" } : null
  });

const jobs: JobRecord[] = [
  job(1, "knowledge-graph-generation", "succeeded", 12, 134, "Streets for People"),
  job(2, "atomic-note-matching", "succeeded", 40, 48, null),
  job(3, "topic-name", "succeeded", 62, 12, null),
  job(4, "summarization", "failed", 95, 3, "Protected scan.pdf", "errors.common.timeout"),
  job(5, "topic-rebalance", "canceled", 60 * 22, 5, null)
];

const emptyPage = { rows: [], totals: totals([]) };

/** What Settings reads before any page opens; the pages' own reads are what each state changes. */
const settings = {
  "settings.describe": { entries: describeEntries() },
  "settings.getApp": appSettings
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...settings,
    "monitoring.list": (query?: { status?: string }) => {
      const rows =
        query?.status === "failed" ? calls.filter((row) => row.status === "failed") : calls;
      return { rows, totals: totals(rows) };
    },
    "monitoring.detail": detailFixture,
    "jobs.list": jobs
  },
  empty: { ...settings, "monitoring.list": emptyPage, "jobs.list": [] },
  // Loading and failure belong to the pages: Settings itself has its values, the pages wait or fail.
  loading: settings,
  error: settings
};

/** The Diagnostics group of Advanced as the app shows it, with both pages open. */
function DiagnosticsBody() {
  const { t: translate, section } = useSettings();
  const app = useAppSettings();
  const entries = groupsOf(section).find(({ group }) => group === "diagnostics")?.entries ?? [];
  return (
    <section aria-labelledby="settings-group-advanced-diagnostics">
      <h3
        id="settings-group-advanced-diagnostics"
        className="m-0 mt-8 text-sm font-semibold text-foreground"
      >
        {groupLabelOf(translate, section, "diagnostics")}
      </h3>
      <p className="m-0 mt-1 max-w-[27.5rem] text-sm text-secondary-foreground [text-wrap:pretty]">
        {translate("settingsAdvanced.groups.diagnosticsIntro")}
      </p>
      <DiagnosticsGroup entries={entries} saveApp={app.save} openPages />
    </section>
  );
}

export function render() {
  return (
    <div className="h-screen bg-background text-foreground">
      <SettingsSurface
        t={t}
        surface={surface}
        initialSection="advanced"
        sections={{ advanced: { id: "advanced", Section: DiagnosticsBody } }}
      />
    </div>
  );
}
