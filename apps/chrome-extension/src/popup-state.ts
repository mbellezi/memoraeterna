import { errorMessageKeys, type SerializedExtensionError } from "./errors.js";
import type { LinkState } from "./integration-client.js";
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
  /** What the token-less `/health` of the saved address said; null before it was asked. */
  link: LinkState | null;
  /** For `other_port`: where a Memora answered. */
  otherPort: number | null;
  /**
   * A handshake succeeded with the saved pairing (at pairing, or since by a command): only this is
   * "Conectado". A 401 ends it.
   */
  connected: boolean;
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
  | { type: "health"; link: LinkState; otherPort?: number | undefined; connected: boolean }
  | { type: "started"; task: PopupTask }
  | { type: "slow" }
  | { type: "captured"; outcome: CaptureOutcome }
  | { type: "paired"; pairing: PairingState }
  | { type: "disconnected" }
  | { type: "failed"; error: SerializedExtensionError }
  | { type: "dismissed" };

export const initialState: PopupState = {
  phase: "loading",
  connection: {
    paired: false,
    endpoint: null,
    clientId: null,
    port: null,
    link: null,
    otherPort: null,
    connected: false
  }
};

export function reduce(state: PopupState, event: PopupEvent): PopupState {
  const { connection } = state;
  const resting = (next: Connection): PopupState => ({
    phase: next.paired ? "ready" : "unpaired",
    connection: next
  });
  switch (event.type) {
    case "loaded":
      return resting({
        ...connectionOf(event.pairing),
        link: null,
        otherPort: null,
        connected: false
      });
    case "health":
      return {
        ...state,
        connection: {
          ...connection,
          link: event.link,
          otherPort: event.otherPort ?? null,
          connected: event.connected
        }
      };
    case "started":
      // Nothing starts while something runs: the buttons are disabled, and this holds it too.
      return state.phase === "working"
        ? state
        : { connection, phase: "working", task: event.task, slow: false };
    case "slow":
      return state.phase === "working" ? { ...state, slow: true } : state;
    case "captured":
      return {
        // A command that succeeded proves the saved pairing works.
        connection: { ...connection, link: "answered", connected: true },
        phase: event.outcome.duplicate ? "duplicate" : "done",
        outcome: event.outcome
      };
    case "paired":
      // The handshake just succeeded with this pairing.
      return resting({
        ...connectionOf(event.pairing),
        link: "answered",
        otherPort: null,
        connected: true
      });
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

function connectionOf(pairing: PairingState): Omit<Connection, "link" | "otherPort" | "connected"> {
  return {
    paired: pairing.paired,
    endpoint: pairing.endpoint,
    clientId: pairing.clientId,
    port: pairing.port
  };
}

/**
 * What a failure says about the connection: a failed request says Memora did not take it (closed,
 * or on another port); a 401 or 403 says the pairing no longer works.
 */
function failedConnection(connection: Connection, error: SerializedExtensionError): Connection {
  if (error.code === "desktop_closed") return { ...connection, link: "refused" };
  if (error.code === "other_port")
    return { ...connection, link: "other_port", otherPort: error.port ?? null };
  if (error.code === "token_rejected" || error.code === "not_paired")
    return { ...connection, connected: false };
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
  const port = connection.port === null ? [] : [String(connection.port)];
  switch (connection.link) {
    case null:
      return { text: t("stateChecking"), tone: "muted" };
    case "refused":
      return { text: t("stateMemoraClosed"), tone: "warn" };
    case "other_port":
      return {
        text: t(
          "stateOtherPort",
          connection.otherPort === null ? [] : [String(connection.otherPort)]
        ),
        tone: "warn"
      };
    case "unknown":
      return { text: t("stateNoAnswer"), tone: "muted" };
    case "answered":
      if (connection.connected)
        return {
          text: port.length > 0 ? t("stateConnectedPort", port) : t("stateConnected"),
          tone: "ok"
        };
      return {
        text: port.length > 0 ? t("stateResponding", port) : t("stateChecking"),
        tone: "muted"
      };
  }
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
  "stateNoAnswer",
  "stateOtherPort",
  "stateResponding",
  "stateConnected",
  "stateConnectedPort",
  "noticeStoredOnly",
  "noticeNoTranscript",
  "noticeMetadataUnavailable",
  "noticeTextOnly"
] as const;
