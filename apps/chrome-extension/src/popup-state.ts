import { errorMessageKeys, type SerializedExtensionError } from "./errors.js";
import type { LinkState } from "./integration-client.js";
import type { CaptureOutcome, PairingState } from "./messages.js";

/**
 * The popup as a small state machine: unpaired, ready, working, done, duplicate, failed (and
 * `loading` for the instant before the worker answers). `reduce` is pure; `layoutOf` chooses one of
 * three layouts for the state, never mixed:
 *
 * - `pairing`: the person must pair (unpaired, a rejected or missing pairing, another port, a bad
 *   code or address): header, the error box, the form; no capture buttons, no Desconectar.
 * - `connected`: the everyday layout: header, the capture buttons, one note, the result, a footer.
 * - `blocked`: Memora cannot work now (not open, no answer, desktop closed, incompatible versions):
 *   header, a message that says what to do, "Tentar de novo", the capture buttons disabled (hidden
 *   when the versions are incompatible) and a footer with two exits: "Usar outro código" (the
 *   pairing layout, with "Voltar") and "Desconectar". Memora may have restarted on another port, or
 *   something else may answer on the saved one, and a new code carries the new address.
 *
 * (`loading` shows the title only.) `viewOf` turns a state into what the page shows, in the
 * person's words; `popup.ts` only paints that.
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
}

export type PopupTask = "page" | "selection" | "pair" | "disconnect";

export type PopupState = {
  connection: Connection;
  confirming: boolean;
  checking: boolean;
  /** The person chose "Usar outro código" from the "cannot work now" layout. */
  switched: boolean;
} & (
  | { phase: "loading" }
  | { phase: "unpaired" }
  | { phase: "ready" }
  | { phase: "working"; task: PopupTask; slow: boolean }
  | { phase: "done"; outcome: CaptureOutcome }
  | { phase: "duplicate"; outcome: CaptureOutcome }
  | { phase: "failed"; error: SerializedExtensionError; advanced: boolean }
);

export type PopupEvent =
  | { type: "loaded"; pairing: PairingState }
  | { type: "health"; link: LinkState; otherPort?: number | undefined }
  | { type: "checkStarted" }
  | { type: "checkEnded" }
  | { type: "started"; task: PopupTask }
  | { type: "slow" }
  | { type: "captured"; outcome: CaptureOutcome }
  | { type: "paired"; pairing: PairingState }
  | { type: "useAnotherCode" }
  | { type: "backFromCode" }
  | { type: "disconnectAsked" }
  | { type: "disconnectCanceled" }
  | { type: "disconnected" }
  | { type: "failed"; error: SerializedExtensionError; advanced?: boolean }
  | { type: "dismissed" };

export const initialState: PopupState = {
  phase: "loading",
  confirming: false,
  checking: false,
  switched: false,
  connection: {
    paired: false,
    endpoint: null,
    clientId: null,
    port: null,
    link: null,
    otherPort: null
  }
};

export function reduce(state: PopupState, event: PopupEvent): PopupState {
  const { connection } = state;
  const resting = (next: Connection): PopupState => ({
    phase: next.paired ? "ready" : "unpaired",
    connection: next,
    confirming: false,
    checking: false,
    switched: false
  });
  switch (event.type) {
    case "loaded": {
      const loaded = resting({ ...connectionOf(event.pairing), link: null, otherPort: null });
      // A pairing the desktop refused (a 401 or 403 to a handshake with its token) opens as such.
      return event.pairing.paired && event.pairing.rejected
        ? { ...loaded, phase: "failed", error: rejectedError, advanced: false }
        : loaded;
    }
    case "health": {
      const next: PopupState = {
        ...state,
        checking: false,
        connection: { ...connection, link: event.link, otherPort: event.otherPort ?? null }
      };
      // Memora answers again: a "closed" failure is over (incompatible versions are not).
      return next.phase === "failed" &&
        next.error.code === "desktop_closed" &&
        event.link === "answered"
        ? resting(next.connection)
        : next;
    }
    case "checkStarted":
      return { ...state, checking: true };
    case "checkEnded":
      return { ...state, checking: false };
    case "started":
      // Nothing starts while something runs: the buttons are replaced, and this holds it too.
      return state.phase === "working"
        ? state
        : {
            connection,
            confirming: false,
            checking: false,
            switched: state.switched,
            phase: "working",
            task: event.task,
            slow: false
          };
    case "slow":
      return state.phase === "working" ? { ...state, slow: true } : state;
    case "captured":
      return {
        // A command that succeeded: Memora took it.
        connection: { ...connection, link: "answered" },
        confirming: false,
        checking: false,
        switched: false,
        phase: event.outcome.duplicate ? "duplicate" : "done",
        outcome: event.outcome
      };
    case "paired":
      // The handshake just succeeded with this pairing.
      return resting({ ...connectionOf(event.pairing), link: "answered", otherPort: null });
    case "useAnotherCode":
      return connection.paired && state.phase !== "working"
        ? { ...state, switched: true, confirming: false }
        : state;
    case "backFromCode":
      return { ...state, switched: false };
    case "disconnectAsked":
      return state.phase === "working" || !connection.paired
        ? state
        : { ...state, confirming: true };
    case "disconnectCanceled":
      return { ...state, confirming: false };
    case "disconnected":
      return resting(initialState.connection);
    case "failed":
      return {
        connection: failedConnection(connection, event.error),
        confirming: false,
        checking: false,
        switched: state.switched,
        phase: "failed",
        error: event.error,
        advanced: event.advanced === true
      };
    case "dismissed":
      return resting(connection);
  }
}

const rejectedError: SerializedExtensionError = { code: "token_rejected", retryable: false };

function connectionOf(pairing: PairingState): Omit<Connection, "link" | "otherPort"> {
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
  return connection;
}

/** Failures after which the person has to paste a code (a new one, or a corrected one). */
const needsNewCode = new Set<SerializedExtensionError["code"]>([
  "not_paired",
  "token_rejected",
  "endpoint_refused",
  "other_port",
  "invalid_code",
  "wrong_client",
  "missing_fields"
]);

/** Failures that mean Memora cannot take anything now, whatever the person does in the popup. */
const blockingErrors = new Set<SerializedExtensionError["code"]>([
  "desktop_closed",
  "incompatible"
]);

export type Layout = "loading" | "pairing" | "connected" | "blocked";

/** The one layout a state is drawn in. Every state maps to exactly one. */
export function layoutOf(state: PopupState): Layout {
  if (state.phase === "loading") return "loading";
  const { connection } = state;
  if (!connection.paired) return "pairing";
  if (state.switched) return "pairing";
  if (state.phase === "working" && state.task === "pair") return "pairing";
  if (state.phase === "failed") {
    if (needsNewCode.has(state.error.code)) return "pairing";
    if (blockingErrors.has(state.error.code)) return "blocked";
  }
  if (connection.link === "other_port") return "pairing";
  if (connection.link === "refused" || connection.link === "unknown") return "blocked";
  return "connected";
}

/** Whether the popup should keep asking `/health` for a layout that Memora's answer can end. */
export function isProbing(state: PopupState): boolean {
  return (
    layoutOf(state) === "blocked" &&
    !(state.phase === "failed" && state.error.code === "incompatible")
  );
}

export type Translate = (key: string, substitutions?: string[]) => string;

export type Glyph = "check" | "dot" | "warning";

export interface PopupView {
  layout: Layout;
  /** The line under the title: a glyph and words (never colour alone); null hides it. */
  statusLine: { text: string; tone: "ok" | "warn" | "muted"; glyph: Glyph } | null;
  /** The first-run sentence above the code field. */
  intro: boolean;
  showPairing: boolean;
  /** "Voltar": the pairing layout was opened from the "cannot work now" one and returns to it. */
  showBack: boolean;
  /** "Usar outro código": one exit of the "cannot work now" layout (the other is Desconectar). */
  showUseOtherCode: boolean;
  /** "Tentar de novo". */
  showRetry: boolean;
  /** The retry is running: its button is disabled and the status says "Verificando…". */
  retrying: boolean;
  showCapture: boolean;
  /** The two capture buttons (hidden while working and when the versions are incompatible). */
  showActions: boolean;
  /** The buttons are visible but `disabled` (Memora cannot take a capture now). */
  actionsDisabled: boolean;
  /** The one-line note and its "Saiba mais" (hidden while working and when blocked). */
  showNote: boolean;
  /** The footer: Desconectar and its inline confirmation (and "Usar outro código" when blocked). */
  showFooter: boolean;
  confirming: boolean;
  /** A task is running: its progress line replaces the buttons (or the Conectar button). */
  progress: { text: string; where: "capture" | "pairing" } | null;
  /** A message box: an error, or what to do when Memora cannot work now. */
  errorBox: { text: string; where: "top" | "result" | "advanced-address" | "advanced-form" } | null;
  /**
   * "Guardado na Biblioteca" (a success box) or "Já estava na Biblioteca" (an info box: nothing new
   * was stored), with "Abrir no Memora" inside.
   */
  success: {
    text: string;
    variant: "success" | "info";
    link: { href: string; label: string } | null;
  } | null;
  /** One info box: its lines. */
  notices: string[];
  /** The "taking longer than usual" info box. */
  slow: string | null;
}

export function viewOf(state: PopupState, t: Translate): PopupView {
  const layout = layoutOf(state);
  const { connection } = state;
  const view: PopupView = {
    layout,
    statusLine: null,
    intro: false,
    showPairing: false,
    showBack: false,
    showUseOtherCode: false,
    showRetry: false,
    retrying: false,
    showCapture: false,
    showActions: false,
    actionsDisabled: false,
    showNote: false,
    showFooter: false,
    confirming: false,
    progress: null,
    errorBox: null,
    success: null,
    notices: [],
    slow: null
  };
  const failure = state.phase === "failed" ? state.error : null;
  const failureText = failure
    ? t(errorMessageKeys[failure.code], failure.port === undefined ? [] : [String(failure.port)])
    : null;

  if (layout === "loading") return view;

  if (layout === "pairing") {
    view.showPairing = true;
    view.intro = true;
    view.showBack = state.switched;
    if (connection.link === "other_port" || failure?.code === "other_port")
      view.statusLine = statusLine(connection, t);
    if (state.phase === "working")
      view.progress = { text: t("statusConnecting"), where: "pairing" };
    if (failureText) {
      // An error about a field of "Avançado" is shown under that field (the form opens for it).
      const advanced =
        state.phase === "failed" && state.advanced
          ? failure?.code === "endpoint_refused"
            ? "advanced-address"
            : failure?.code === "missing_fields"
              ? "advanced-form"
              : null
          : null;
      view.errorBox = { text: failureText, where: advanced ?? "top" };
    } else if (connection.link === "other_port") {
      // Found on another port by the health check alone: the box says what to do about it.
      view.errorBox = {
        text: t(
          "errorOtherPort",
          connection.otherPort === null ? [] : [String(connection.otherPort)]
        ),
        where: "top"
      };
    }
    return view;
  }

  if (layout === "blocked") {
    view.showRetry = true;
    view.retrying = state.checking;
    view.showCapture = true;
    view.showFooter = true;
    view.showUseOtherCode = true;
    view.confirming = state.confirming;
    const incompatible = failure?.code === "incompatible";
    view.showActions = !incompatible;
    view.actionsDisabled = true;
    view.statusLine = state.checking
      ? { text: t("stateChecking"), tone: "muted", glyph: "dot" }
      : incompatible
        ? { text: t("stateIncompatible"), tone: "warn", glyph: "warning" }
        : statusLine(connection, t);
    view.errorBox = {
      text: failureText ?? t(connection.link === "unknown" ? "blockedNoAnswer" : "blockedClosed"),
      where: "top"
    };
    return view;
  }

  // connected
  view.statusLine = statusLine(connection, t);
  view.showCapture = true;
  if (state.phase === "working") {
    view.progress = {
      text: t(state.task === "disconnect" ? "statusDisconnecting" : "statusWorking"),
      where: "capture"
    };
    if (state.slow) view.slow = t("statusSlow");
    return view;
  }
  view.showActions = true;
  view.showNote = true;
  view.showFooter = true;
  view.confirming = state.confirming;
  if (state.phase === "done" || state.phase === "duplicate") {
    view.success = {
      text: t(state.phase === "done" ? "resultStored" : "resultDuplicate"),
      variant: state.phase === "done" ? "success" : "info",
      link: state.outcome.sourceItemId
        ? { href: `memora://source/${state.outcome.sourceItemId}`, label: t("openInMemora") }
        : null
    };
    view.notices = noticesOf(state.outcome, t);
  }
  if (failureText) view.errorBox = { text: failureText, where: "result" };
  return view;
}

/**
 * The line under the title. A saved pairing whose address answered the token-less health check is
 * ONE thing, "Pareado · porta N" (the desktop's own word for a paired app): nothing authenticated is
 * sent to learn more, so nothing more is claimed. Refused, no answer and another port are warnings.
 */
function statusLine(connection: Connection, t: Translate): PopupView["statusLine"] {
  const port = connection.port === null ? [] : [String(connection.port)];
  switch (connection.link) {
    case null:
      return { text: t("stateChecking"), tone: "muted", glyph: "dot" };
    case "refused":
      return { text: t("stateMemoraClosed"), tone: "warn", glyph: "warning" };
    case "other_port":
      return {
        text: t(
          "stateOtherPort",
          connection.otherPort === null ? [] : [String(connection.otherPort)]
        ),
        tone: "warn",
        glyph: "warning"
      };
    case "unknown":
      return { text: t("stateNoAnswer"), tone: "warn", glyph: "warning" };
    case "answered":
      // Said once, for the saved pairing: no token was sent to learn it, and nothing here claims more.
      return {
        text: port.length > 0 ? t("statePairedPort", port) : t("statePaired"),
        tone: "ok",
        glyph: "check"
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

/** The keys the popup looks up that no `data-i18n` or literal call shows, for the locale parity test. */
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
  "statePaired",
  "statePairedPort",
  "stateIncompatible",
  "blockedClosed",
  "blockedNoAnswer",
  "noticeStoredOnly",
  "noticeNoTranscript",
  "noticeMetadataUnavailable",
  "noticeTextOnly"
] as const;
