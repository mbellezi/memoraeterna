// What the first-run onboarding shows and decides, as pure functions (F4 D31, spec 3.11): the tier
// card's options from the hardware profile and the model list, which catalog models a setup
// installs, how a model's download reads, and the message keys of every localized part. The
// controller holds the state; nothing here touches the preload.
import { presetCatalogIds, type AiPresetId } from "@app/domain";
import type { InterpolationValues, MessageKey } from "@app/i18n";

import type { AiClassRouteTarget, LocalModelView } from "../../../shared/ipc";
import { isMessageKey } from "../../lib/message-key";
import { firstRunClassTests, firstRunClassTestsFor } from "../../../shared/first-run-sequence";
import {
  localRefusal,
  runsMlx,
  type LocalRefusal,
  type OnboardingHardware
} from "../../../shared/onboarding";

export { firstRunClassTests };

/** A line of copy as the controller states it: a key and its parameters, translated by the view. */
export interface OnboardingMessage {
  key: MessageKey;
  values?: InterpolationValues;
}

/** A read that is in flight, failed, or answered. */
export type Load<T> = { status: "loading" } | { status: "error" } | { status: "ready"; value: T };

/**
 * The failure a handler reported as `new Error("errors.…")`, when the catalog has that message;
 * otherwise `fallback`. Raw error text never reaches the screen.
 */
export function errorMessageKey(error: unknown, fallback: MessageKey): MessageKey {
  const found = (error instanceof Error ? error.message : String(error)).match(
    /errors\.[A-Za-z0-9_.-]+/u
  )?.[0];
  return found !== undefined && isMessageKey(found) ? found : fallback;
}

// --- Models the setups install ---------------------------------------------------------------

/** The local ranker this computer runs (decision 12): MLX where it runs, else GGUF. */
export function rankerCatalogId(hardware: Pick<OnboardingHardware, "platform" | "nativeArch">) {
  return runsMlx(hardware) ? presetCatalogIds.rankerMlx : presetCatalogIds.rankerGguf;
}

/**
 * The ranker the card offers (F7, the owner's request of 2026-12-07: on by default, so every
 * feature works from the start): the one this computer runs, or, without a reading of it, the
 * first the model list says can run here. Null when none can: the card then offers nothing.
 */
export function offeredRanker(
  hardware: Pick<OnboardingHardware, "platform" | "nativeArch"> | null,
  models: readonly LocalModelView[] | null
): string | null {
  const ids = hardware
    ? [rankerCatalogId(hardware)]
    : [presetCatalogIds.rankerMlx, presetCatalogIds.rankerGguf];
  if (!models) return hardware ? ids[0]! : null;
  return (
    ids.find((id) => models.find((model) => model.catalogId === id)?.compatible === true) ?? null
  );
}

/**
 * The local formula reader the card offers (F7, the owner's request of 2026-12-10: on by default in
 * every setup): the OCR model runs only where MLX runs, and there is no GGUF one. Without a reading
 * of this computer, the model list says whether it can run here. Null where it cannot: no card.
 */
export function offeredOcr(
  hardware: Pick<OnboardingHardware, "platform" | "nativeArch"> | null,
  models: readonly LocalModelView[] | null
): string | null {
  const id = presetCatalogIds.ocrMlx;
  if (hardware && !runsMlx(hardware)) return null;
  if (!models) return hardware ? id : null;
  return models.find((model) => model.catalogId === id)?.compatible === true ? id : null;
}

/**
 * The catalog models a setup needs installed before it can be applied: the embedder always (Cloud
 * falls back to it), and for Local the writer the tier table names. The ranker is not among them:
 * it installs on its own once the embedding route exists and never blocks (decision 19), and the
 * formula reader is asked for after them and never waited for. Without a
 * reading of this computer no writer is guessed: the main process names the one it applies
 * (`model_missing`), and the controller installs that, so a model nobody needs is never fetched.
 */
export function modelsToInstall(
  preset: AiPresetId,
  hardware: Pick<OnboardingHardware, "local"> | null
): string[] {
  const writer = preset === "local" ? (hardware?.local.writerCatalogId ?? null) : null;
  return writer ? [presetCatalogIds.embedding, writer] : [presetCatalogIds.embedding];
}

export type ModelRole = "embedder" | "ranker" | "writer" | "ocr";

/** Which part of the setup a catalog model is; models the onboarding does not install have none. */
export function modelRole(catalogId: string): ModelRole | null {
  if (catalogId === presetCatalogIds.embedding) return "embedder";
  if (catalogId === presetCatalogIds.rankerMlx || catalogId === presetCatalogIds.rankerGguf)
    return "ranker";
  if (catalogId === presetCatalogIds.writerLarge || catalogId === presetCatalogIds.writerSmall)
    return "writer";
  if (catalogId === presetCatalogIds.ocrMlx) return "ocr";
  return null;
}

export const modelRoleKeys: Record<ModelRole, MessageKey> = {
  embedder: "onboarding.setup.models.embedder",
  ranker: "onboarding.setup.models.ranker",
  writer: "onboarding.setup.models.writer",
  ocr: "onboarding.setup.models.ocr"
};

// --- The tier card ---------------------------------------------------------------------------

export const presetOrder: readonly AiPresetId[] = ["local", "hybrid", "cloud"];

export const presetNameKeys: Record<AiPresetId, MessageKey> = {
  local: "settings.ai.classes.setup.local",
  hybrid: "settings.ai.classes.setup.hybrid",
  cloud: "settings.ai.classes.setup.cloud"
};

/**
 * The cards' second lines in plain words: the first run is no place for "embeddings", "ranqueador"
 * or "juiz generativo" (gate U2, the interactions' first reading). Settings keeps its own words.
 */
export const presetHintKeys: Record<AiPresetId, MessageKey> = {
  local: "onboarding.mode.hints.local",
  hybrid: "onboarding.mode.hints.hybrid",
  cloud: "onboarding.mode.hints.cloud"
};

/** What the card says when Local is refused: Apple silicon, or the memory its writer needs. */
export const localRefusalKeys: Record<LocalRefusal, MessageKey> = {
  requires_apple_silicon: "onboarding.mode.unavailable",
  no_local_writer_for_platform: "onboarding.mode.unavailable",
  memory: "onboarding.mode.unavailableMemory"
};

export interface ModeOption {
  preset: AiPresetId;
  /** False when this computer cannot run the setup (Local off Apple silicon, or too small). */
  available: boolean;
  /** Why Local is refused here; null for an available setup. */
  refusal: LocalRefusal | null;
  recommended: boolean;
  /**
   * Bytes the setup still downloads (its models, the ranker and the formula reader that follow), or
   * null when the model list is unknown or lacks one of them.
   */
  downloadBytes: number | null;
  /** The informative monthly estimate in US dollars; null when it is not metered or not known. */
  monthlyUsd: number | null;
  /** Whether the writer is a cloud model (the text of the sources leaves this computer). */
  remoteWriter: boolean;
}

/**
 * The three setups as the tier card offers them. Without the hardware, Hybrid is the safe lead. The
 * download counts the ranker and the formula reader while each is ticked (`ranker`, `ocr`, both on
 * by default); the reader only where it is offered.
 */
export function modeOptions(
  hardware: OnboardingHardware | null,
  models: readonly LocalModelView[] | null,
  ranker = true,
  ocr = true
): ModeOption[] {
  const reader = ocr && hardware ? offeredOcr(hardware, models) : null;
  return presetOrder.map((preset) => {
    const refusal = preset === "local" && hardware ? localRefusal(hardware) : null;
    const wanted = hardware
      ? [
          ...modelsToInstall(preset, hardware),
          ...(ranker ? [rankerCatalogId(hardware)] : []),
          ...(reader ? [reader] : [])
        ]
      : null;
    let downloadBytes: number | null = null;
    if (wanted && models) {
      const rows = wanted.map((id) => models.find((model) => model.catalogId === id));
      downloadBytes = rows.every((row) => row !== undefined)
        ? rows.reduce((sum, row) => sum + (row!.status === "ready" ? 0 : row!.expectedSizeBytes), 0)
        : null;
    }
    return {
      preset,
      available: refusal === null,
      refusal,
      recommended: hardware ? hardware.recommended === preset : preset === "hybrid",
      downloadBytes,
      monthlyUsd:
        hardware?.estimates.find((estimate) => estimate.preset === preset)?.monthlyUsd ?? null,
      remoteWriter: preset !== "local"
    };
  });
}

/** The setup chosen when the person has not chosen: the tier table's pick, else the first available. */
export function defaultPreset(options: readonly ModeOption[]): AiPresetId {
  return (
    options.find((option) => option.recommended && option.available) ??
    options.find((option) => option.available) ??
    options[0]!
  ).preset;
}

// --- Downloads, tests -------------------------------------------------------------------------

export interface DownloadView {
  catalogId: string;
  role: ModelRole;
  state: "waiting" | "downloading" | "verifying" | "ready" | "failed";
  downloadedBytes: number;
  totalBytes: number;
  etaSeconds: number | null;
  /** A message key set when the install failed. */
  error: MessageKey | null;
}

/** A share between 0 and 1, or null while the size is not known. */
export function downloadShare(download: Pick<DownloadView, "downloadedBytes" | "totalBytes">) {
  return download.totalBytes > 0
    ? Math.min(1, Math.max(0, download.downloadedBytes / download.totalBytes))
    : null;
}

/** Each check named by what it does for the person, not by the model class it tests. */
export const classTestNameKeys: Record<AiClassRouteTarget, MessageKey> = {
  embed: "onboarding.setup.tests.names.embed",
  decide: "onboarding.setup.tests.names.decide",
  "write-fast": "onboarding.setup.tests.names.writeFast",
  "write-quality": "onboarding.setup.tests.names.writeQuality",
  answer: "onboarding.setup.tests.names.answer",
  ocr: "onboarding.setup.tests.names.ocr",
  judge: "onboarding.setup.tests.names.judge"
};

export type ClassTestState = "waiting" | "running" | "passed" | "failed" | "none";

export interface ClassTestView {
  route: AiClassRouteTarget;
  state: ClassTestState;
  ms: number | null;
  /** The stored reason: a message key or a short redacted text. */
  error: string | null;
}

export const classTestStateKeys: Record<ClassTestState, MessageKey> = {
  waiting: "onboarding.setup.tests.waiting",
  running: "onboarding.setup.tests.running",
  passed: "onboarding.setup.tests.passed",
  failed: "onboarding.setup.tests.failed",
  none: "onboarding.setup.tests.none"
};

/** The fresh list of tests, in the order the sequence runs them; `decide` with the ranker only. */
export function waitingTests(ranker = true): ClassTestView[] {
  return firstRunClassTestsFor(ranker).map((route) => ({
    route,
    state: "waiting" as const,
    ms: null,
    error: null
  }));
}

/** How many checks need attention after the tests ran. */
export function failedTestCount(tests: readonly ClassTestView[]): number {
  return tests.filter((test) => test.state === "failed").length;
}

// --- Formatting -------------------------------------------------------------------------------

/** A size in the interface language: 640 MB, 1.2 GB. */
export function formatSize(locale: string, bytes: number): string {
  const gigabyte = 1024 ** 3;
  const megabyte = 1024 ** 2;
  const [value, unit] =
    bytes >= gigabyte ? [bytes / gigabyte, "gigabyte"] : [bytes / megabyte, "megabyte"];
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit,
    unitDisplay: "short",
    maximumFractionDigits: value >= 10 ? 0 : 1
  }).format(value);
}

/** An amount in US dollars, in the interface language. */
export function formatUsd(locale: string, usd: number): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: usd < 10 ? 2 : 0,
    maximumFractionDigits: usd < 10 ? 2 : 0
  }).format(usd);
}

/** Minutes left for a download, rounded up; null when the time is not known. */
export function etaMinutes(etaSeconds: number | null): number | null {
  return etaSeconds === null ? null : Math.max(1, Math.ceil(etaSeconds / 60));
}
