import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { presetCatalogIds } from "@app/domain";
import { createTranslator } from "@app/i18n";

import { providerDisplayName } from "../../lib/provider-display-name";
import { defaultAppSettings } from "../../../shared/ipc";
import { writerFixtures } from "../../workspace/add/add-screen-fixtures";
import { FirstImportStep } from "../../workspace/panels/import/FirstImportStep";
import { screenVariant } from "../../workspace/panels/import/screen-variant";
import type { ScreenModule } from "../../workspace/surfaces";
import { catalogRows, downloadEvent, recordedApi, settle } from "./onboarding-fixtures";
import { screenLocale } from "../../workspace/screen-locale";
import { OnboardingController } from "./onboarding-controller";
import { OnboardingView } from "./OnboardingView";
import { useFirstRun } from "./use-first-run";

export const surface = "onboarding";
/**
 * The first run takes the whole window in the app (`h-screen`), so it is captured edge to edge: on
 * the padded stand its full height overflowed the page and two scrollbars ran side by side.
 */
export const fullWindow = true;

const gib = 1024 ** 3;

/** What `hardware.profile` answers on an Apple silicon Mac (the tier card reads a subset of it). */
const macReading = (memoryBytes: number) => {
  const api = (monthlyUsd: number) => ({ kind: "api", monthlyUsd });
  return {
    profile: {
      platform: "darwin",
      nativeArch: "arm64",
      translated: false,
      cpu: { brand: "Apple M4 Max" },
      memoryBytes,
      workingSet: { bytes: memoryBytes * 0.75 }
    },
    recommendation: {
      recommended: "hybrid",
      local: {
        offer: "available",
        unavailableReason: null,
        writerCatalogId: presetCatalogIds.writerLarge
      },
      costs: {
        local: { routes: [{ kind: "local", monthlyUsd: 0 }] },
        hybrid: { routes: [api(0.39)] },
        cloud: { routes: [api(0.44)] }
      }
    }
  };
};

/** A PC without a local writer: the tier card offers the cloud setups only, and no model is installed. */
const windowsReading = {
  profile: {
    platform: "win32",
    nativeArch: "x64",
    translated: false,
    cpu: { brand: null },
    memoryBytes: 16 * gib,
    workingSet: null
  },
  recommendation: {
    recommended: "hybrid",
    local: {
      offer: "unavailable",
      unavailableReason: "no_local_writer_for_platform",
      writerCatalogId: null
    },
    costs: {
      local: { routes: [{ kind: "local", monthlyUsd: 0 }] },
      hybrid: { routes: [{ kind: "api", monthlyUsd: 0.39 }] },
      cloud: { routes: [{ kind: "api", monthlyUsd: 0.44 }] }
    }
  }
};

const due = { outcome: null, at: null, libraryEmpty: true, show: true };
const saved = (update: object) => ({
  ...defaultAppSettings,
  ...update,
  updatedAt: new Date(0).toISOString()
});

const failing = () => {
  throw new Error("fake window.app: the call fails");
};

/**
 * The variants this module draws in its success mode (see `import/screen-variant.ts`): the first
 * run's later frames, which the four modes never reach (they stop on step 2):
 * - "done": the set-up finished, "Tudo pronto" (step 2 checked, no way to skip);
 * - "source": step 3, the drop zone with "Escolher arquivo" (F5 `#empty`);
 * - "importing": step 3 with the chosen file being read;
 * - "setup": the set-up step with two model installs under way, the embedder at half (a known
 *   share) and the ranker with no size yet (an unknown share), for the meters of T217.
 * The first run is driven through the real controller over the onboarding tests' recording stand-in.
 */
const later =
  screenVariant === "done" ||
  screenVariant === "source" ||
  screenVariant === "importing" ||
  screenVariant === "setup"
    ? screenVariant
    : null;

export const fixtures: ScreenModule["fixtures"] = {
  success: later
    ? { ...writerFixtures(true), "settings.getApp": { metadataEnrichmentEnabled: true } }
    : {
        "onboarding.state": due,
        "settings.updateApp": saved,
        "hardware.profile": macReading(48 * gib),
        "localModels.list": catalogRows,
        "localModels.download": null
      },
  empty: {
    "onboarding.state": due,
    "settings.updateApp": saved,
    "hardware.profile": windowsReading,
    "localModels.list": []
  },
  // The question about the first run answers (a failed one shows the app, not this screen), so the
  // failure here is the tier card's: the hardware reading and the model list both fail.
  error: {
    "onboarding.state": due,
    "settings.updateApp": saved,
    "hardware.profile": failing,
    "localModels.list": failing
  }
};

/**
 * The first run takes the place of the shell while it is due (and nothing when the question about it
 * fails: a failed question never hides the app, so that answer is not a state of this surface).
 * The first step is passed through, as a click on Continue would, so the screen shows the AI mode
 * step with the tier card, where the loads and failures of this surface are.
 */
function FirstRun() {
  const host = useRef<HTMLDivElement>(null);
  const advanced = useRef(false);
  const node = useFirstRun({
    enabled: true,
    // The capture's language (`--locale`), as every screen takes it: pt-BR was never seen here.
    language: screenLocale(),
    contentLanguage: screenLocale(),
    dark: false,
    onSettings: () => undefined,
    onFirstSource: () => undefined
  });
  useEffect(() => {
    const element = host.current;
    if (!element) return undefined;
    const advance = () => {
      const submit = element.querySelector<HTMLButtonElement>("form button[type='submit']");
      if (!submit || advanced.current) return;
      advanced.current = true;
      submit.click();
    };
    advance();
    const observer = new MutationObserver(advance);
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={host} className="h-full">
      {node}
    </div>
  );
}

/**
 * A later frame of the first run (the variants above): the real controller over the recording
 * stand-in goes through the languages and the Hybrid set-up with its writer signed in, then stops
 * on "Tudo pronto" or goes on to step 3, whose body is the step `use-first-run` mounts.
 */
function DrivenFirstRun({ step }: { step: "done" | "source" | "importing" | "setup" }) {
  const [{ controller, recorded }] = useState(() => {
    const recorded = recordedApi({ installs: step === "setup" ? "manual" : "instant" });
    const controller = new OnboardingController({
      api: () => recorded.api,
      initial: () => ({ language: screenLocale(), contentLanguage: screenLocale() }),
      names: () => {
        const t = createTranslator(screenLocale());
        return {
          profile: t("onboarding.setup.steps.writer"),
          codexProvider: providerDisplayName(t, "openai-codex"),
          keyProvider: {
            google: providerDisplayName(t, "google"),
            "openai-compatible": providerDisplayName(t, "openai-compatible")
          }
        };
      }
    });
    return { controller, recorded };
  });
  useEffect(() => {
    let live = true;
    void (async () => {
      await controller.start();
      await controller.submitLanguages();
      await settle();
      await controller.signInCodex();
      controller.startSetup();
      await settle();
      if (step === "setup") {
        // Two installs under way: the embedder at half, the ranker before its size is known.
        recorded.emit(
          downloadEvent(presetCatalogIds.embedding, "downloading", {
            downloadedBytes: 300 * 1024 ** 2,
            totalBytes: 600 * 1024 ** 2,
            etaSeconds: 120
          })
        );
        recorded.emit(downloadEvent(presetCatalogIds.rankerMlx, "downloading"));
      } else if (live && step !== "done") controller.continueToSource();
    })();
    return () => {
      live = false;
    };
  }, [controller, recorded, step]);
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );
  const t = createTranslator(snapshot.languages.language);
  return (
    <OnboardingView
      t={t}
      snapshot={snapshot}
      actions={controller}
      dark={false}
      source={
        <FirstImportStep
          t={t}
          onSaved={() => undefined}
          // The first run is the surface here: the step's own frame would stand in for it.
          ownFrame={false}
          {...(step === "importing"
            ? {
                initialProgress: {
                  requestId: "00000000-0000-4000-8000-000000000001",
                  stage: "processing_pages" as const,
                  progress: 0.42,
                  completedPages: 21,
                  totalPages: 50
                }
              }
            : {})}
        />
      }
    />
  );
}

export function render() {
  return later ? <DrivenFirstRun step={later} /> : <FirstRun />;
}
