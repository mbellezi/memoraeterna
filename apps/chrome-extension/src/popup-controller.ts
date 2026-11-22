import { reprobeIntervalMs, reprobeMaxMs, slowNoticeMs, workerAnswerBoundMs } from "./config.js";
import {
  ExtensionError,
  serializeExtensionError,
  type ExtensionErrorCode,
  type SerializedExtensionError
} from "./errors.js";
import type { LinkState } from "./integration-client.js";
import {
  responseSchemas,
  type ExtensionRequest,
  type ExtensionRequestType,
  type ExtensionResponse
} from "./messages.js";
import {
  initialState,
  isProbing,
  layoutOf,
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
  now?: () => number;
}

/**
 * The popup's behaviour: it turns the person's actions into messages to the worker and the worker's
 * answers into events of the state machine. It reads no DOM, so it is tested with a fake worker.
 *
 * Opening: the saved pairing, then the token-less `/health`. NOTHING authenticated is sent when the
 * popup opens or re-probes: the token leaves the extension only when the person pairs and when they
 * start a capture. A pairing the desktop refused earlier (the stored `rejected` mark) opens in the
 * pairing layout without asking anything. A health check that fails in any way, or that the worker
 * does not answer within `workerAnswerBoundMs`, ends as "no answer" (the "cannot work now" layout),
 * so "Verificando…" never stays. While that layout is open the popup asks `/health` again (no
 * token) every `reprobeIntervalMs`, for at most `reprobeMaxMs`, and returns to the everyday layout
 * when Memora answers.
 */
export function createPopupController(env: ControllerEnv) {
  const setTimer = env.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = env.clearTimer ?? ((handle) => clearTimeout(handle as number));
  const now = env.now ?? Date.now;
  let state = initialState;
  let probeTimer: unknown = null;
  let probeStartedAt: number | null = null;
  let checkInFlight = false;
  let disposed = false;

  const apply = (event: PopupEvent) => {
    state = reduce(state, event);
    env.render(state);
    syncProbe();
  };

  /** Starts, continues or stops the bounded re-probe according to the layout now shown. */
  function syncProbe(): void {
    if (disposed) return;
    if (!isProbing(state)) {
      if (probeTimer !== null) clearTimer(probeTimer);
      probeTimer = null;
      probeStartedAt = null;
      return;
    }
    probeStartedAt ??= now();
    if (probeTimer !== null || checkInFlight) return;
    if (now() - probeStartedAt >= reprobeMaxMs) return;
    probeTimer = setTimer(() => {
      probeTimer = null;
      void probe();
    }, reprobeIntervalMs);
  }

  async function probe(): Promise<void> {
    if (disposed || !isProbing(state)) return;
    checkInFlight = true;
    try {
      await checkLink();
    } finally {
      checkInFlight = false;
    }
    syncProbe();
  }

  /** One round trip, answer parsed with the worker's schema; a bad answer, or none in time, is `failed`. */
  async function ask<T extends ExtensionRequestType>(
    request: Extract<ExtensionRequest, { type: T }>
  ): Promise<ExtensionResponse<T>> {
    let raw: unknown;
    let timer: unknown = null;
    try {
      // A capture or a pairing may legitimately take long (the worker's own bounds govern them).
      const bounded = request.type !== "capture" && !request.type.startsWith("pair");
      const silence = new Promise<never>((_resolve, reject) => {
        if (bounded)
          timer = setTimer(
            () => reject(new ExtensionError("failed", { gatewayCode: "worker_silent" })),
            workerAnswerBoundMs
          );
      });
      raw = await Promise.race([env.send(request), silence]);
    } catch (error) {
      return { ok: false, error: toSerialized(error) } as ExtensionResponse<T>;
    } finally {
      if (timer !== null) clearTimer(timer);
    }
    const parsed = responseSchemas[request.type].safeParse(raw);
    return (
      parsed.success
        ? parsed.data
        : { ok: false, error: toSerialized(new ExtensionError("failed")) }
    ) as ExtensionResponse<T>;
  }

  /**
   * The token-less `/health` of the saved address. A check that fails in any way (the worker says so,
   * is silent, or sends nonsense) is "no answer", never a state without a link.
   */
  async function checkLink(): Promise<LinkState> {
    const health = await ask({ type: "check-health" });
    const link: LinkState = health.ok ? health.link : "unknown";
    apply({
      type: "health",
      link,
      otherPort: health.ok ? health.otherPort : undefined
    });
    return link;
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
          : { type: "failed", error: answer.error, advanced: request.type === "pair-manual" }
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
      // A pairing the desktop refused needs a new code: nothing is asked of anyone.
      if (answer.state.paired && !answer.state.rejected) {
        checkInFlight = true;
        try {
          await checkLink();
        } finally {
          checkInFlight = false;
        }
        syncProbe();
      }
    },

    pairWithCode: (code: string) => pairWith({ type: "pair-code", code }),

    pairManually: (fields: { gatewayBaseUrl: string; clientId: string; pairingToken?: string }) =>
      pairWith({ type: "pair-manual", ...fields }),

    /** "Tentar de novo": the token-less health check again, at once. */
    async retry(): Promise<void> {
      if (checkInFlight || state.phase === "working") return;
      checkInFlight = true;
      probeStartedAt = null; // a new budget of re-probes
      if (probeTimer !== null) clearTimer(probeTimer);
      probeTimer = null;
      apply({ type: "checkStarted" });
      try {
        await checkLink();
      } finally {
        checkInFlight = false;
        apply({ type: "checkEnded" });
      }
    },

    /** "Usar outro código" (from the "cannot work now" layout) and "Voltar". */
    useAnotherCode: () => apply({ type: "useAnotherCode" }),
    backFromCode: () => apply({ type: "backFromCode" }),

    askDisconnect: () => apply({ type: "disconnectAsked" }),
    cancelDisconnect: () => apply({ type: "disconnectCanceled" }),

    async disconnect(): Promise<void> {
      await task("disconnect", async () => {
        const answer = await ask({ type: "disconnect" });
        apply(answer.ok ? { type: "disconnected" } : { type: "failed", error: answer.error });
      });
    },

    async capture(mode: "page" | "selection"): Promise<void> {
      if (layoutOf(state) !== "connected") return;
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
    refuse: (code: ExtensionErrorCode, options: { advanced?: boolean } = {}) =>
      apply({
        type: "failed",
        error: serializeExtensionError(new ExtensionError(code)),
        advanced: options.advanced === true
      }),

    dismiss: () => apply({ type: "dismissed" }),

    /** Stops the re-probe (the popup is going away). */
    dispose(): void {
      disposed = true;
      if (probeTimer !== null) clearTimer(probeTimer);
      probeTimer = null;
    }
  };
}

function toSerialized(error: unknown): SerializedExtensionError {
  return serializeExtensionError(
    error instanceof ExtensionError ? error : new ExtensionError("failed", { cause: error })
  );
}
