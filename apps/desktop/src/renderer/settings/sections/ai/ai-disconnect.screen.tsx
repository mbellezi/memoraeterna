import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";

import { settingsRegistryV2 } from "../../../../shared/settings-registry";
import { screenTranslator } from "../../../workspace/screen-locale";
import type { ScreenModule } from "../../../workspace/surfaces";
import { SettingsContext, type SettingsContextValue } from "../../settings-context";
import { groupLabelOf } from "../../settings-model";
import { aiCalls, routesEmptyFixture } from "./ai-fixtures";
import { AiSettingsController } from "./ai-controller";
import { GroupHeading } from "./ai-parts";
import type { DisconnectState } from "./CodexDisconnect";
import { ProviderRow } from "./ProviderRow";

export const surface = "settings-ai-disconnect";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The question under the ChatGPT row of Settings › AI, over the three provider rows it sits among.
 * Its four states: loading (the person said yes and the models are being removed), empty (no job uses
 * the sign-in, so only the models and the sign-in go), error (the removal failed and the question
 * stays, with the sentence in place) and success (the jobs that would lose their model are listed).
 *
 * The question is its own frame and reports its own state; this module writes neither. The fake
 * `window.app` tells it which scene it is in (`screen.scene`), because the loading and error scenes
 * press the destructive button at once, as the person would, and the call has no answer or fails.
 */
type Scene = DisconnectState;

/** Everything the rows read answers; only the removal itself is left to the scene. */
function reads(scene: Scene) {
  const calls = aiCalls(
    "apple-32",
    scene === "empty" ? { "ai.classRoutes": routesEmptyFixture } : {}
  );
  return { ...calls, "screen.scene": scene };
}

export const fixtures: ScreenModule["fixtures"] = {
  // The removal succeeds, but the question is left open: the screen stops at the question.
  success: {
    ...reads("success"),
    "ai.deleteProvider": true,
    "ai.disconnectOpenAiCodex": undefined
  },
  empty: { ...reads("empty"), "ai.deleteProvider": true, "ai.disconnectOpenAiCodex": undefined },
  // Every read answers; the removal has no answer, so the question shows the work in progress.
  loading: reads("loading"),
  // Every read answers; the removal rejects: the one failure of the scene.
  error: reads("error")
};

const providerEntries = settingsRegistryV2.filter((entry) => entry.id.startsWith("ai.provider."));

const context: SettingsContextValue = {
  t,
  section: "ai",
  describe: () => undefined,
  read: "ready",
  active: true,
  rowState: () => "idle",
  highlighted: null,
  reset: async () => "done",
  rowsChanged: noop,
  reportState: noop
};

/** Presses what the person would press, once each, as the rows appear: the row's "Disconnect", then the yes. */
function usePress(scene: Scene | null, root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const host = root.current;
    if (!scene || !host) return;
    const press = scene === "loading" || scene === "error";
    let step = 0;
    const drive = () => {
      if (step === 0) {
        const trigger = host.querySelector<HTMLButtonElement>(
          `[data-setting-id="ai.provider.openai-codex"] button[aria-label^="${t("settingsAi.providers.action.disconnect")}:"]`
        );
        if (!trigger) return;
        step = 1;
        trigger.click();
        return;
      }
      const question = host.querySelector<HTMLElement>("[data-surface='settings-ai-disconnect']");
      if (!question) return;
      question.scrollIntoView({ block: "center" });
      if (!press) {
        observer.disconnect();
        return;
      }
      step = 2;
      observer.disconnect();
      question.querySelectorAll("button")[1]?.click();
    };
    const observer = new MutationObserver(drive);
    observer.observe(host, { childList: true, subtree: true });
    drive();
    return () => observer.disconnect();
  }, [scene, root]);
}

function Screen() {
  const [scene, setScene] = useState<Scene | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const controller = useMemo(() => new AiSettingsController(() => window.app), []);
  useEffect(() => controller.retain(), [controller]);
  const snap = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );
  useEffect(() => {
    let live = true;
    const probe = window.app as unknown as { screen: { scene: () => Promise<Scene> } };
    void probe.screen.scene().then((value) => live && setScene(value), noop);
    return () => {
      live = false;
    };
  }, []);
  usePress(scene, root);

  const core = snap.core.status === "ready" ? snap.core.value : null;
  const notice = snap.notices.disconnect ? t(snap.notices.disconnect) : undefined;
  return (
    <SettingsContext.Provider value={context}>
      {/* The window bounds the settings content and it scrolls inside (SettingsSurface): the same chain here. */}
      <div ref={root} className="h-full min-h-0 overflow-auto bg-surface text-foreground">
        <div className="max-w-[45rem] px-10 pb-10 pt-2">
          <GroupHeading id="settings-ai-disconnect-group" first>
            {groupLabelOf(t, "ai", providerEntries[0]?.group ?? "providers")}
          </GroupHeading>
          {providerEntries.map((entry) => (
            <ProviderRow
              key={entry.id}
              entry={entry}
              configs={core?.providers ?? null}
              routes={core?.routes ?? null}
              profiles={core?.profiles ?? []}
              waiting={snap.core.status === "loading"}
              controller={controller}
              notice={undefined}
              disconnectNotice={notice}
            />
          ))}
        </div>
      </div>
    </SettingsContext.Provider>
  );
}

export function render() {
  return <Screen />;
}

/** Settings fills the content area: the screen shows the column edge to edge at the stated width. */
export const fullWindow = true;
