import { reprobeIntervalMs, reprobeMaxMs, slowNoticeMs } from "./config.js";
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
 * Opening: the saved pairing, then the token-less `/health`, then (only when Memora answers) ONE
 * authenticated handshake that confirms the saved pairing; that is what lets the status say
 * "Conectado". A refusal of that handshake is never retried: a 401 moves to the pairing layout.
 * While the "cannot work now" layout is open the popup asks `/health` again (no token) every
 * `reprobeIntervalMs`, for at most `reprobeMaxMs`, and returns to the everyday layout when Memora
 * answers.
 */
export function createPopupController(env: ControllerEnv) {
  const setTimer = env.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = env.clearTimer ?? ((handle) => clearTimeout(handle as number));
  const now = env.now ?? Date.now;
  let state = initialState;
  let confirmAttempted = false;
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
      const link = await checkLink();
      if (link === "answered" && !confirmAttempted) await confirm();
    } finally {
      checkInFlight = false;
    }
    syncProbe();
  }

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

  /** The token-less `/health` of the saved address. */
  async function checkLink(): Promise<LinkState | undefined> {
    const health = await ask({ type: "check-health" });
    if (!health.ok) {
      apply({ type: "failed", error: health.error });
      return undefined;
    }
    apply({ type: "health", link: health.link, otherPort: health.otherPort });
    return health.link;
  }

  /**
   * The one authenticated handshake with the saved pairing. A 401 or 403 ends "Conectado" and shows
   * the token-rejected message; incompatible versions show theirs; any other failure (a timeout, the
   * throttle) makes no claim: the status stays "Memora responde na porta N".
   */
  async function confirm(): Promise<void> {
    confirmAttempted = true;
    const answer = await ask({ type: "confirm-session" });
    if (answer.ok) apply({ type: "confirmed" });
    else if (answer.error.code === "token_rejected" || answer.error.code === "incompatible")
      apply({ type: "failed", error: answer.error });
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
      if (answer.ok) confirmAttempted = true; // the pairing's own handshake is the confirmation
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
      if (answer.state.paired) {
        checkInFlight = true;
        try {
          const link = await checkLink();
          if (link === "answered") await confirm();
        } finally {
          checkInFlight = false;
        }
        syncProbe();
      }
    },

    pairWithCode: (code: string) => pairWith({ type: "pair-code", code }),

    pairManually: (fields: { gatewayBaseUrl: string; clientId: string; pairingToken?: string }) =>
      pairWith({ type: "pair-manual", ...fields }),

    /** "Tentar de novo": the health check again and, when Memora answers, the confirmation again. */
    async retry(): Promise<void> {
      if (checkInFlight || state.phase === "working") return;
      checkInFlight = true;
      probeStartedAt = null; // a new budget of re-probes
      if (probeTimer !== null) clearTimer(probeTimer);
      probeTimer = null;
      apply({ type: "checkStarted" });
      try {
        const link = await checkLink();
        if (link === "answered") await confirm();
      } finally {
        checkInFlight = false;
        apply({ type: "checkEnded" });
      }
    },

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
