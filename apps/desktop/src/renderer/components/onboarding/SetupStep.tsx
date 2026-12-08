import { useId } from "react";
import { Circle, CircleCheck, LoaderCircle, Minus, TriangleAlert } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../ui/button";
import { Meter } from "../ui/meter";
import { testErrorText } from "../../settings/sections/ai/ai-model";
import type {
  BlockedView,
  OnboardingController,
  SetupState,
  SetupStepName,
  SetupStepStatus
} from "./onboarding-controller";
import {
  classTestNameKeys,
  classTestStateKeys,
  downloadShare,
  etaMinutes,
  failedTestCount,
  formatSize,
  modelRoleKeys,
  type ClassTestState,
  type DownloadView
} from "./onboarding-model";

export type SetupActions = Pick<
  OnboardingController,
  "retrySetup" | "continueToSource" | "skipRankerWait"
>;

/** What the setup says of the local ranker while it is not simply ready (F7). */
const rankerKeys = {
  waiting: "onboarding.setup.ranker.installing",
  validating: "onboarding.setup.ranker.validating",
  skipped: "onboarding.setup.ranker.skipped",
  failed: "onboarding.setup.ranker.failed"
} as const;

const stepNameKeys = {
  writer: "onboarding.setup.steps.writer",
  models: "onboarding.setup.steps.models",
  preset: "onboarding.setup.steps.preset",
  tests: "onboarding.setup.steps.tests"
} as const;

/** Once the set-up is done the steps read in their done forms (gate U2, eighth reading). */
const stepDoneKeys = {
  writer: "onboarding.setup.stepsDone.writer",
  models: "onboarding.setup.stepsDone.models",
  preset: "onboarding.setup.stepsDone.preset",
  tests: "onboarding.setup.stepsDone.tests"
} as const;

/** One bordered list per group, rows parted by hairlines. */
const groupList = "grid divide-y divide-border rounded-lg border border-border bg-surface";

const stepStateKeys = {
  pending: "onboarding.setup.state.pending",
  running: "onboarding.setup.state.running",
  done: "onboarding.setup.state.done",
  failed: "onboarding.setup.state.failed",
  skipped: "onboarding.setup.state.skipped"
} as const;

const downloadStateKeys = {
  waiting: "onboarding.setup.models.waiting",
  downloading: "onboarding.setup.models.downloading",
  verifying: "onboarding.setup.models.verifying",
  ready: "onboarding.setup.models.ready",
  failed: "onboarding.setup.models.failed"
} as const;

const blockedKeys = {
  model_missing: "onboarding.setup.blocked.modelMissing",
  no_remote_profile: "onboarding.setup.blocked.noWriter",
  local_requires_apple_silicon: "onboarding.setup.blocked.localUnavailable"
} as const;

const setupOrder: readonly SetupStepName[] = ["writer", "models", "preset", "tests"];

/** A state is a glyph and a word: colour only adds to them. */
function StepGlyph({ status }: { status: SetupStepStatus | ClassTestState }) {
  const className = "h-4 w-4 shrink-0";
  if (status === "running")
    return (
      <LoaderCircle
        className={`${className} animate-spin motion-reduce:animate-none`}
        aria-hidden="true"
      />
    );
  if (status === "done" || status === "passed")
    return <CircleCheck className={`${className} text-success`} aria-hidden="true" />;
  if (status === "failed")
    return <TriangleAlert className={`${className} text-danger`} aria-hidden="true" />;
  if (status === "skipped" || status === "none")
    return <Minus className={`${className} text-muted-foreground`} aria-hidden="true" />;
  return <Circle className={`${className} text-muted-foreground`} aria-hidden="true" />;
}

export interface SetupStepProps {
  t: Translator;
  setup: SetupState;
  actions: SetupActions;
}

/**
 * Step 2, after the choice: the writer, the models on this computer, the setup applied and one
 * check per part. A failure stays here with a retry and a way on. The local ranker the card ticked
 * installs with the models and is waited for, with a way on without waiting.
 */
export function SetupStep({ t, setup, actions }: SetupStepProps) {
  const failedCount = failedTestCount(setup.tests);
  const done = setup.status === "done";
  return (
    <div className="grid gap-5">
      <p className="text-sm text-secondary-foreground">
        {t(done ? "onboarding.setup.descriptionDone" : "onboarding.setup.description")}
      </p>
      <ol className={groupList}>
        {setupOrder.map((name) => (
          <li
            key={name}
            className="flex min-h-9 items-center justify-between gap-3 px-4 py-1.5 text-sm"
          >
            <span className="flex items-center gap-2 text-foreground">
              <StepGlyph status={setup.steps[name]} />
              {t(done && setup.steps[name] === "done" ? stepDoneKeys[name] : stepNameKeys[name])}
            </span>
            <span className="text-xs text-secondary-foreground">
              {t(stepStateKeys[setup.steps[name]])}
            </span>
          </li>
        ))}
      </ol>
      {setup.downloads.length > 0 ? (
        <Downloads t={t} downloads={setup.downloads} ranker={setup.ranker} actions={actions} />
      ) : null}
      {setup.steps.tests !== "pending" ? <Checks t={t} setup={setup} /> : null}
      {setup.failure ? (
        <div
          role="alert"
          className="grid gap-2 rounded-lg bg-danger-soft px-4 py-3 text-sm text-danger"
        >
          <p className="font-medium">{t(setup.failure.message.key)}</p>
          {setup.blocked.map((entry) => (
            <p key={`${entry.reason}|${entry.route ?? ""}|${entry.modelName ?? ""}`}>
              {blockedText(t, entry)}
            </p>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm text-secondary-foreground">
          {setup.status === "done"
            ? failedCount === 0
              ? t("onboarding.setup.summaryOk")
              : failedCount === 1
                ? t("onboarding.setup.summaryProblemsOne")
                : t("onboarding.setup.summaryProblems", { values: { count: failedCount } })
            : null}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {setup.status === "failed" ? (
            <>
              <Button type="button" onClick={() => actions.retrySetup()}>
                {t("onboarding.setup.retry")}
              </Button>
              <Button type="button" variant="primary" onClick={() => actions.continueToSource()}>
                {t("onboarding.setup.continueAnyway")}
              </Button>
            </>
          ) : setup.status === "done" ? (
            <Button type="button" variant="primary" onClick={() => actions.continueToSource()}>
              {t("onboarding.continue")}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function blockedText(t: Translator, entry: BlockedView): string {
  return t(blockedKeys[entry.reason], {
    values: { model: entry.modelName ?? "" }
  });
}

function Downloads({
  t,
  downloads,
  ranker,
  actions
}: {
  t: Translator;
  downloads: readonly DownloadView[];
  ranker: SetupState["ranker"];
  actions: SetupActions;
}) {
  const titleId = useId();
  const waiting = ranker === "waiting" || ranker === "validating";
  return (
    <section aria-labelledby={titleId} className="grid gap-2">
      <h3 id={titleId} className="text-sm font-medium text-foreground">
        {t("onboarding.setup.models.title")}
      </h3>
      <ul className={groupList}>
        {downloads.map((download) => (
          <DownloadRow key={download.catalogId} t={t} download={download} />
        ))}
      </ul>
      {ranker !== "off" && ranker !== "ready" ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p
            data-onboarding-ranker={ranker}
            className={
              ranker === "failed"
                ? "min-w-0 flex-1 text-xs text-danger"
                : "min-w-0 flex-1 text-xs text-secondary-foreground"
            }
          >
            {t(rankerKeys[ranker])}
          </p>
          {waiting ? (
            <Button type="button" size="sm" onClick={() => actions.skipRankerWait()}>
              {t("onboarding.setup.ranker.skip")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function DownloadRow({ t, download }: { t: Translator; download: DownloadView }) {
  const share = downloadShare(download);
  // "Ranqueador" is jargon: the ranker is named for what it does (gate U2, eighth reading).
  const name = t(
    download.role === "ranker"
      ? "onboarding.setup.models.connectionsModel"
      : modelRoleKeys[download.role]
  );
  const minutes = etaMinutes(download.etaSeconds);
  return (
    <li className="grid min-h-9 gap-1.5 px-4 py-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-2 text-foreground">
          <StepGlyph
            status={
              download.state === "ready"
                ? "done"
                : download.state === "failed"
                  ? "failed"
                  : download.state === "waiting"
                    ? "pending"
                    : "running"
            }
          />
          {name}
        </span>
        <span className="text-xs text-secondary-foreground">
          {download.state === "failed" && download.error
            ? t(download.error)
            : t(downloadStateKeys[download.state])}
        </span>
      </div>
      {download.state === "downloading" || download.state === "verifying" ? (
        <>
          <Meter
            label={name}
            hideLabel
            value={Math.round((share ?? 0) * 100)}
            indeterminate={share === null}
            valueText={
              share === null
                ? t(downloadStateKeys[download.state])
                : new Intl.NumberFormat(t.locale, { style: "percent" }).format(share)
            }
          />
          {download.totalBytes > 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("onboarding.setup.models.progress", {
                values: {
                  done: formatSize(t.locale, download.downloadedBytes),
                  total: formatSize(t.locale, download.totalBytes)
                }
              })}
              {minutes === null
                ? ""
                : ` · ${t("onboarding.setup.models.eta", { values: { minutes } })}`}
            </p>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

function Checks({ t, setup }: { t: Translator; setup: SetupState }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="grid gap-2">
      <h3 id={titleId} className="text-sm font-medium text-foreground">
        {t("onboarding.setup.tests.title")}
      </h3>
      <ul className={groupList}>
        {setup.tests.map((test) => (
          <li
            key={test.route}
            className="flex min-h-9 flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-sm"
          >
            <span className="flex items-center gap-2 text-foreground">
              <StepGlyph status={test.state} />
              {t(classTestNameKeys[test.route])}
            </span>
            {/* The time a check took is for the curious: on hover, not in the row. */}
            <span
              className="text-xs text-secondary-foreground"
              title={
                test.state === "passed" && test.ms !== null
                  ? t("onboarding.setup.tests.duration", { values: { ms: test.ms } })
                  : undefined
              }
            >
              {t(classTestStateKeys[test.state])}
              {test.state === "failed" && test.error ? ` · ${testErrorText(t, test.error)}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
