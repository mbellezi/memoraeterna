import { slowNoticeMs } from "./config.js";
import {
  ExtensionError,
  serializeExtensionError,
  type ExtensionErrorCode,
  type SerializedExtensionError
} from "./errors.js";
import {
  responseSchemas,
  type ExtensionRequest,
  type ExtensionRequestType,
  type ExtensionResponse
} from "./messages.js";
import {
  initialState,
  reduce,
  type PopupEvent,
  type PopupState,
  type PopupTask
} from "./popup-state.js";

export interface ControllerEnv {
  /** `chrome.runtime.sendMessage`: resolves with the worker's raw answer. */
  send(request: ExtensionRequest): Promise<unknown>;
  /** The active tab's id (the popup passes it to the worker), or null. */
  activeTabId(): Promise<number | null>;
  /** Called with every new state. */
  render(state: PopupState): void;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * The popup's behaviour: it turns the person's actions into messages to the worker and the worker's
 * answers into events of the state machine. It reads no DOM, so it is tested with a fake worker.
 */
export function createPopupController(env: ControllerEnv) {
  const setTimer = env.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = env.clearTimer ?? ((handle) => clearTimeout(handle as number));
  let state = initialState;
  const apply = (event: PopupEvent) => {
    state = reduce(state, event);
    env.render(state);
  };

  /** One round trip, answer parsed with the worker's schema; a bad answer is `failed`. */
  async function ask<T extends ExtensionRequestType>(
    request: Extract<ExtensionRequest, { type: T }>
  ): Promise<ExtensionResponse<T>> {
    let raw: unknown;
    try {
      raw = await env.send(request);
    } catch (error) {
      return { ok: false, error: toSerialized(error) } as ExtensionResponse<T>;
    }
    const parsed = responseSchemas[request.type].safeParse(raw);
    return (
      parsed.success
        ? parsed.data
        : { ok: false, error: toSerialized(new ExtensionError("failed")) }
    ) as ExtensionResponse<T>;
  }

  /** Runs a task with the "taking longer than usual" timer; a second one cannot start meanwhile. */
  async function task(name: PopupTask, run: () => Promise<void>): Promise<void> {
    if (state.phase === "working") return;
    apply({ type: "started", task: name });
    const timer = setTimer(() => apply({ type: "slow" }), slowNoticeMs);
    try {
      await run();
    } finally {
      clearTimer(timer);
    }
  }

  const pairWith = (
    request: Extract<ExtensionRequest, { type: "pair-code" | "pair-manual" }>
  ): Promise<void> =>
    task("pair", async () => {
      const answer = await ask(request);
      apply(
        answer.ok
          ? { type: "paired", pairing: answer.state }
          : { type: "failed", error: answer.error }
      );
    });

  return {
    get state() {
      return state;
    },

    async init(): Promise<void> {
      const answer = await ask({ type: "get-state" });
      if (!answer.ok) {
        apply({ type: "failed", error: answer.error });
        return;
      }
      apply({ type: "loaded", pairing: answer.state });
      if (answer.state.paired) {
        const health = await ask({ type: "check-health" });
        if (health.ok)
          apply({
            type: "health",
            link: health.link,
            otherPort: health.otherPort,
            connected: health.connected
          });
        else apply({ type: "failed", error: health.error });
      }
    },

    pairWithCode: (code: string) => pairWith({ type: "pair-code", code }),

    pairManually: (fields: { gatewayBaseUrl: string; clientId: string; pairingToken?: string }) =>
      pairWith({ type: "pair-manual", ...fields }),

    async disconnect(): Promise<void> {
      await task("disconnect", async () => {
        const answer = await ask({ type: "disconnect" });
        apply(answer.ok ? { type: "disconnected" } : { type: "failed", error: answer.error });
      });
    },

    async capture(mode: "page" | "selection"): Promise<void> {
      await task(mode, async () => {
        const tabId = await env.activeTabId();
        if (tabId === null) {
          apply({
            type: "failed",
            error: serializeExtensionError(new ExtensionError("no_active_tab"))
          });
          return;
        }
        const answer = await ask({ type: "capture", mode, tabId });
        apply(
          answer.ok
            ? { type: "captured", outcome: answer.outcome }
            : { type: "failed", error: answer.error }
        );
      });
    },

    /** A refusal the popup itself decides (before anything is sent). */
    refuse: (code: ExtensionErrorCode) =>
      apply({ type: "failed", error: serializeExtensionError(new ExtensionError(code)) }),

    dismiss: () => apply({ type: "dismissed" })
  };
}

function toSerialized(error: unknown): SerializedExtensionError {
  return serializeExtensionError(
    error instanceof ExtensionError ? error : new ExtensionError("failed", { cause: error })
  );
}
