import { screenVariant } from "../../../workspace/screen-variant";
import type { ScreenModule } from "../../../workspace/surfaces";
import { SectionScreen, describeFixture } from "../general/section-screen";
import { section } from "./PrivacySection";

/** Privacy and data, inside the Settings surface. */
export const fullWindow = true;

export const surface = "settings-privacy";

const test = {
  state: "passed",
  model: "model",
  ms: 420,
  at: "2026-11-12T08:00:00.000Z",
  error: null
};
const local = (id: string) => ({
  id,
  profileId: "0b2a4a7e-5f6e-4c8b-9a3b-1c2d3e4f5a61",
  profileName: "Local",
  modelId: "local-model",
  runtime: "mlx",
  remote: false,
  test
});
// The owner's writer (Codex Luna on the ChatGPT subscription), as the structure review's samples name it.
const cloud = (id: string) => ({
  id,
  profileId: "1c3b5b8f-6a7f-4d9c-8b4c-2d3e4f5a6b72",
  profileName: "ChatGPT / Codex",
  modelId: "gpt-5.6-luna",
  runtime: "remote",
  remote: true,
  test
});

/**
 * A Hybrid setup: the search and the comparison run on this Mac, the writing and the answers in the
 * cloud, OpenAI Decisions is off and book details come from the internet.
 */
const routes = (structureReader: "cloud" | "local") => ({
  preset: "hybrid",
  presets: [],
  classes: [
    local("embed"),
    { ...local("decide") },
    cloud("write-fast"),
    cloud("write-quality"),
    cloud("answer")
  ],
  judge: {
    profileId: "1c3b5b8f-6a7f-4d9c-8b4c-2d3e4f5a6b72",
    profileName: "ChatGPT / Codex",
    modelId: "gpt-5.6-luna",
    runtime: "remote",
    remote: true,
    providerName: "ChatGPT / Codex",
    routed: true,
    deciderMode: null,
    test
  },
  // The structure reading follows Quick writing (no route of its own); `settings-structure-local`
  // gives it a model of this Mac.
  structure:
    structureReader === "local"
      ? {
          profileId: "0b2a4a7e-5f6e-4c8b-9a3b-1c2d3e4f5a61",
          profileName: "Local",
          modelId: "qwen3-8b-mlx",
          runtime: "mlx",
          remote: false,
          providerName: null
        }
      : {
          profileId: null,
          profileName: "ChatGPT / Codex",
          modelId: "gpt-5.6-luna",
          runtime: "remote",
          remote: true,
          providerName: "ChatGPT / Codex"
        }
});

/** Only the key paths of the variant reach `settings.describe`, as on the real channel. */
const repairedOf = (data: { repaired: readonly string[] } | undefined) =>
  data ? { repaired: [...data.repaired] } : {};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    // `--variant settings-repaired-2`: a read that repaired two stored settings, so Settings shows its notice.
    "settings.describe": () => ({
      ...describeFixture({
        bookLookup: { value: "auto", default: "auto" },
        debugFullCapture: { value: false, default: false }
      }),
      ...repairedOf(screenVariant<{ repaired: readonly string[] }>("settings")?.data)
    }),
    "ai.classRoutes": () =>
      routes(
        screenVariant<{ structureReader?: "cloud" | "local" }>("settings")?.data.structureReader ??
          "cloud"
      ),
    "ai.decisionsStatus": {
      state: "off",
      enabled: false,
      presetAllowed: true,
      keyStored: false,
      keyInvalid: false,
      fallbackReason: null,
      model: "gpt-5",
      priceInputPerMillionUsd: 1.25,
      bodyCharacters: 600,
      spentTodayUsd: 0,
      dailyCapUsd: 1,
      requestsToday: 0,
      calibrated: false,
      lastUsedAt: null
    },
    "ai.listProviders": [
      { provider: "openai-codex", displayName: "ChatGPT / Codex", secretConfigured: true },
      { provider: "openai-compatible", displayName: "OpenAI-compatible", secretConfigured: true }
    ],
    "settings.getGoogleBooksKeyStatus": { configured: false },
    "questions.list": {
      items: Array.from({ length: 38 }, (_, index) => ({ id: String(index) })),
      next: undefined
    },
    "monitoring.list": { rows: [], totals: { count: 1284, failed: 0, running: 0 } }
  },
  empty: { "settings.describe": { entries: [] } }
};

export function render() {
  return <SectionScreen surface={surface} section={section.id} />;
}
