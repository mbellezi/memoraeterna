import { errorMessageKeys, type SerializedExtensionError } from "./errors.js";
import type { CaptureOutcome, PairingState } from "./messages.js";

/**
 * The popup as a small state machine: unpaired, ready, working, done, duplicate, failed (and
 * `loading` for the instant before the worker answers). `reduce` is pure; `viewOf` turns a state
 * into what the page shows, in the person's words; `popup.ts` only paints that.
 */

export interface Connection {
  paired: boolean;
  /** What the advanced form shows back (never the token). */
  endpoint: string | null;
  clientId: string | null;
  port: number | null;
  /** Whether Memora answered a token-less liveness check; null while unknown. */
  reachable: boolean | null;
}

export type PopupTask = "page" | "selection" | "pair" | "disconnect";

export type PopupState = { connection: Connection } & (
  | { phase: "loading" }
  | { phase: "unpaired" }
  | { phase: "ready" }
  | { phase: "working"; task: PopupTask; slow: boolean }
  | { phase: "done"; outcome: CaptureOutcome }
  | { phase: "duplicate"; outcome: CaptureOutcome }
  | { phase: "failed"; error: SerializedExtensionError }
);

export type PopupEvent =
  | { type: "loaded"; pairing: PairingState }
  | { type: "reachable"; reachable: boolean }
  | { type: "started"; task: PopupTask }
  | { type: "slow" }
  | { type: "captured"; outcome: CaptureOutcome }
  | { type: "paired"; pairing: PairingState }
  | { type: "disconnected" }
  | { type: "failed"; error: SerializedExtensionError }
  | { type: "dismissed" };

export const initialState: PopupState = {
  phase: "loading",
  connection: { paired: false, endpoint: null, clientId: null, port: null, reachable: null }
};

export function reduce(state: PopupState, event: PopupEvent): PopupState {
  const { connection } = state;
  const resting = (next: Connection): PopupState => ({
    phase: next.paired ? "ready" : "unpaired",
    connection: next
  });
  switch (event.type) {
    case "loaded":
      return resting({ ...connectionOf(event.pairing), reachable: null });
    case "reachable":
      return { ...state, connection: { ...connection, reachable: event.reachable } };
    case "started":
      // Nothing starts while something runs: the buttons are disabled, and this holds it too.
      return state.phase === "working"
        ? state
        : { connection, phase: "working", task: event.task, slow: false };
    case "slow":
      return state.phase === "working" ? { ...state, slow: true } : state;
    case "captured":
      return {
        connection,
        phase: event.outcome.duplicate ? "duplicate" : "done",
        outcome: event.outcome
      };
    case "paired":
      // The handshake just succeeded, so Memora is reachable.
      return resting({ ...connectionOf(event.pairing), reachable: true });
    case "disconnected":
      return resting(initialState.connection);
    case "failed":
      return {
        connection: failedConnection(connection, event.error),
        phase: "failed",
        error: event.error
      };
    case "dismissed":
      return resting(connection);
  }
}

function connectionOf(pairing: PairingState): Omit<Connection, "reachable"> {
  return {
    paired: pairing.paired,
    endpoint: pairing.endpoint,
    clientId: pairing.clientId,
    port: pairing.port
  };
}

/** What a failure says about the connection: a refused connection means Memora is closed. */
function failedConnection(connection: Connection, error: SerializedExtensionError): Connection {
  if (error.code === "desktop_closed" || error.code === "other_port")
    return { ...connection, reachable: false };
  return connection;
}

/** Failures after which the person has to paste a new code. */
const needsNewCode = new Set<SerializedExtensionError["code"]>([
  "not_paired",
  "token_rejected",
  "endpoint_refused",
  "other_port",
  "incompatible"
]);

export type Translate = (key: string, substitutions?: string[]) => string;

export interface PopupView {
  connection: { text: string; tone: "ok" | "warn" | "muted" } | null;
  showPairing: boolean;
  showCapture: boolean;
  showDisconnect: boolean;
  /** Every button is disabled while a task runs. */
  busy: boolean;
  /** The text of `role="status"`. */
  status: string | null;
  /** The text of `role="alert"`: failures only. */
  alert: string | null;
  notices: string[];
  /** "Abrir no Memora": the source's object address. */
  link: { href: string; label: string } | null;
}

export function viewOf(state: PopupState, t: Translate): PopupView {
  const { connection } = state;
  const paired = connection.paired;
  const failed = state.phase === "failed";
  const empty: PopupView = {
    connection: null,
    showPairing: !paired,
    showCapture: paired,
    showDisconnect: paired,
    busy: false,
    status: null,
    alert: null,
    notices: [],
    link: null
  };
  if (state.phase === "loading")
    return { ...empty, showPairing: false, showCapture: false, showDisconnect: false };
  const base: PopupView = {
    ...empty,
    connection: paired ? connectionLine(connection, t) : null,
    showPairing: !paired || (failed && needsNewCode.has(state.error.code))
  };
  switch (state.phase) {
    case "working":
      return {
        ...base,
        busy: true,
        status: t(
          state.slow
            ? "statusSlow"
            : state.task === "pair"
              ? "statusConnecting"
              : state.task === "disconnect"
                ? "statusDisconnecting"
                : "statusWorking"
        )
      };
    case "done":
    case "duplicate":
      return {
        ...base,
        status: t(state.phase === "done" ? "resultStored" : "resultDuplicate"),
        notices: noticesOf(state.outcome, t),
        link: state.outcome.sourceItemId
          ? { href: `memora://source/${state.outcome.sourceItemId}`, label: t("openInMemora") }
          : null
      };
    case "failed":
      return {
        ...base,
        alert: t(
          errorMessageKeys[state.error.code],
          state.error.port === undefined ? [] : [String(state.error.port)]
        )
      };
    case "ready":
    case "unpaired":
      return base;
  }
}

function connectionLine(connection: Connection, t: Translate): PopupView["connection"] {
  if (connection.reachable === false) return { text: t("stateMemoraClosed"), tone: "warn" };
  if (connection.reachable === null) return { text: t("stateChecking"), tone: "muted" };
  return {
    text:
      connection.port === null
        ? t("stateConnected")
        : t("stateConnectedPort", [String(connection.port)]),
    tone: "ok"
  };
}

function noticesOf(outcome: CaptureOutcome, t: Translate): string[] {
  const keys = {
    stored_only: "noticeStoredOnly",
    no_transcript: "noticeNoTranscript",
    metadata_unavailable: "noticeMetadataUnavailable"
  } as const;
  const lines = outcome.notices.map((notice) => t(keys[notice]));
  if (outcome.textOnly) lines.push(t("noticeTextOnly"));
  return lines;
}

/** The notice keys, for the locale parity test. */
export const popupMessageKeys = [
  "statusSlow",
  "statusConnecting",
  "statusDisconnecting",
  "statusWorking",
  "resultStored",
  "resultDuplicate",
  "openInMemora",
  "stateMemoraClosed",
  "stateChecking",
  "stateConnected",
  "stateConnectedPort",
  "noticeStoredOnly",
  "noticeNoTranscript",
  "noticeMetadataUnavailable",
  "noticeTextOnly"
] as const;
