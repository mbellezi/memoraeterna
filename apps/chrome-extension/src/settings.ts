import { isLoopbackGatewayUrl, parseIntegrationConnectionCode } from "@app/integration-contracts";

import { ExtensionError } from "./errors.js";
import type { GatewayClientSettings, SessionStore, StoredSession } from "./integration-client.js";
import type { PairingState } from "./messages.js";

/** The keys of `chrome.storage.local` (the pairing) and `chrome.storage.session` (the session). */
export const storageKeys = {
  endpoint: "gatewayBaseUrl",
  clientId: "clientId",
  token: "pairingToken",
  session: "gatewaySession"
} as const;

type Area = Pick<chrome.storage.StorageArea, "get" | "set" | "remove">;

/** The pairing saved on this browser; the token stays in `storage.local` and in the worker. */
export function createSettingsStore(area: Area) {
  return {
    async load(): Promise<GatewayClientSettings | null> {
      const stored = await area.get([
        storageKeys.endpoint,
        storageKeys.clientId,
        storageKeys.token
      ]);
      const gatewayBaseUrl = text(stored[storageKeys.endpoint]);
      const clientId = text(stored[storageKeys.clientId]);
      const pairingToken = text(stored[storageKeys.token]);
      return gatewayBaseUrl && clientId && pairingToken
        ? { gatewayBaseUrl, clientId, pairingToken }
        : null;
    },
    async save(settings: GatewayClientSettings): Promise<void> {
      await area.set({
        [storageKeys.endpoint]: settings.gatewayBaseUrl,
        [storageKeys.clientId]: settings.clientId,
        [storageKeys.token]: settings.pairingToken
      });
    },
    async clear(): Promise<void> {
      await area.remove([storageKeys.endpoint, storageKeys.clientId, storageKeys.token]);
    }
  };
}
export type SettingsStore = ReturnType<typeof createSettingsStore>;

/** The session in `chrome.storage.session`: gone when the browser closes, never synced. */
export function createChromeSessionStore(area: Area): SessionStore {
  return {
    async load() {
      const stored = (await area.get(storageKeys.session))[storageKeys.session] as unknown;
      return isStoredSession(stored) ? stored : null;
    },
    async save(session: StoredSession) {
      await area.set({ [storageKeys.session]: session });
    },
    async clear() {
      await area.remove(storageKeys.session);
    }
  };
}

/** What the popup may know of the pairing: never the token. */
export function pairingStateOf(settings: GatewayClientSettings | null): PairingState {
  if (!settings) return { paired: false, endpoint: null, port: null, clientId: null };
  const port = Number(new URL(settings.gatewayBaseUrl).port);
  return {
    paired: true,
    endpoint: settings.gatewayBaseUrl,
    port: Number.isInteger(port) && port > 0 ? port : null,
    clientId: settings.clientId
  };
}

/**
 * A pasted connection code as settings. A code made for another app is `wrong_client`, text that is
 * not a code is `invalid_code`; the code's endpoint is loopback by its own schema.
 */
export function settingsFromCode(code: string): GatewayClientSettings {
  let connection;
  try {
    connection = parseIntegrationConnectionCode(code);
  } catch (error) {
    throw new ExtensionError("invalid_code", { cause: error });
  }
  if (connection.kind !== "chrome-extension") throw new ExtensionError("wrong_client");
  return {
    gatewayBaseUrl: connection.endpoint,
    clientId: connection.clientId,
    pairingToken: connection.token
  };
}

/**
 * The advanced form as settings. An empty token keeps the saved one only while the address and the
 * client id are unchanged: a token is never carried to an address the person has just typed.
 */
export function settingsFromFields(
  fields: { gatewayBaseUrl: string; clientId: string; pairingToken?: string | undefined },
  saved: GatewayClientSettings | null
): GatewayClientSettings {
  const gatewayBaseUrl = fields.gatewayBaseUrl.trim().replace(/\/+$/, "");
  const clientId = fields.clientId.trim();
  const typedToken = fields.pairingToken?.trim() ?? "";
  if (!gatewayBaseUrl || !clientId) throw new ExtensionError("missing_fields");
  if (!isLoopbackGatewayUrl(gatewayBaseUrl)) throw new ExtensionError("endpoint_refused");
  const origin = new URL(gatewayBaseUrl).origin;
  const keepsSaved = saved && saved.gatewayBaseUrl === origin && saved.clientId === clientId;
  const pairingToken = typedToken || (keepsSaved ? saved.pairingToken : "");
  if (!pairingToken) throw new ExtensionError("missing_fields");
  return { gatewayBaseUrl: origin, clientId, pairingToken };
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isStoredSession(value: unknown): value is StoredSession {
  if (typeof value !== "object" || value === null) return false;
  const session = value as Record<string, unknown>;
  return (
    typeof session.endpoint === "string" &&
    typeof session.clientId === "string" &&
    typeof session.sessionToken === "string" &&
    typeof session.expiresAtMs === "number" &&
    Number.isFinite(session.expiresAtMs)
  );
}
