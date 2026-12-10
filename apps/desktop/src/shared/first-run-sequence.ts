// The IPC sequence of the first run in Hybrid (F4 T90, extended by T96): what the onboarding calls,
// in order, from the question whether the first run is due to the last class test. The first-run
// end-to-end harness plays the renderer and issues exactly this; the onboarding controller makes
// these calls and its test asserts that they equal this fixture, so the proof and the screen cannot
// drift apart. Pure and free of Electron, so the renderer and the harness both import it.
//
// Steps (decision 31): the view is due (`onboarding.state`); (1) the languages; (2) the AI mode, in
// Hybrid: the tier card (`hardware.profile` and the model list, which state what the setups
// download before anything is fetched), the writer (the sign-in, then its provider and profile),
// the embedder and the local ranker (offered on the card and on by default since F7, the owner's
// request of 2026-12-07: the person waits for both, then the model list says the ranker passed its
// decide validation), the preset, then one test per class that has a route, `decide` included;
// (3) the first source, which is the user phase of the run and is not part of this sequence. Where
// MLX runs the card also offers the local formula reader, ticked by default (the owner's request of
// 2026-12-10): it is asked for after the ranker and never waited for (`ocr`). The end-to-end harness
// plays the card with it unticked, so a measured run fetches no OCR model it does not test.
import type { AiClassRouteTarget } from "./ipc.js";
import { ipcChannels } from "./ipc.js";

export type SetupStepId = "state" | "languages" | "card" | "writer" | "models" | "preset" | "tests";

export interface SetupCall {
  step: SetupStepId;
  /** The IPC channel the renderer invokes. */
  channel: string;
  /**
   * The browser sign-in cannot run without a browser: the harness puts the credential where the
   * sign-in leaves it (`pendingOpenAiCodexCredential`) and does not invoke the channel. A controller
   * test that drives the real channel skips these entries.
   */
  substitutedByHarness?: boolean;
}

/**
 * The classes tested right after the preset, in the order Settings lists them. `decide` is tested
 * when the ranker was installed with the setup; a person who declined it, or went on without
 * waiting for it, has no `decide` route yet ({@link firstRunClassTestsFor}). An empty `ocr` route
 * (Local without the OCR model) answers its test with `none`.
 */
export const firstRunClassTests: readonly AiClassRouteTarget[] = [
  "embed",
  "decide",
  "write-fast",
  "write-quality",
  "answer",
  "ocr",
  "judge"
];

/** The tests of a setup with the ranker installed and validated, or without one. */
export function firstRunClassTestsFor(ranker: boolean): readonly AiClassRouteTarget[] {
  return ranker ? firstRunClassTests : firstRunClassTests.filter((route) => route !== "decide");
}

export type WriterKind = "codex" | "remote";

/**
 * The setup calls of the first run in Hybrid, in order, for a writer signed in with `writer`; with
 * `ocr`, the formula reader the card ticked is asked for too.
 */
export function hybridSetupSequence(
  writer: WriterKind,
  { ocr = false }: { ocr?: boolean } = {}
): readonly SetupCall[] {
  return [
    { step: "state", channel: ipcChannels.onboardingState },
    { step: "languages", channel: ipcChannels.appSettingsUpdate },
    { step: "card", channel: ipcChannels.hardwareProfile },
    { step: "card", channel: ipcChannels.localModelsList },
    ...(writer === "codex"
      ? [
          {
            step: "writer" as const,
            channel: ipcChannels.aiOpenAiCodexConnect,
            substitutedByHarness: true
          }
        ]
      : []),
    { step: "writer", channel: ipcChannels.aiProvidersSave },
    { step: "writer", channel: ipcChannels.aiProfilesCreate },
    { step: "writer", channel: ipcChannels.aiProfilesUpdate },
    // The embedder, then the ranker (and the formula reader, never waited for); once both are
    // installed, the list says the ranker is validated.
    { step: "models", channel: ipcChannels.localModelsDownload },
    { step: "models", channel: ipcChannels.localModelsDownload },
    ...(ocr ? [{ step: "models" as const, channel: ipcChannels.localModelsDownload }] : []),
    { step: "models", channel: ipcChannels.localModelsList },
    { step: "preset", channel: ipcChannels.aiApplyPreset },
    ...firstRunClassTests.map((): SetupCall => ({
      step: "tests",
      channel: ipcChannels.aiTestClassRoute
    }))
  ];
}

/** The channels the harness invokes in the setup phase: the sequence without what it substitutes. */
export function invokedSetupChannels(
  writer: WriterKind,
  options: { ocr?: boolean } = {}
): string[] {
  return hybridSetupSequence(writer, options)
    .filter((call) => !call.substitutedByHarness)
    .map((call) => call.channel);
}
