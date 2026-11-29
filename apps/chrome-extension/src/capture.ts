import { randomUUID } from "./uuid.js";

import {
  captureSelectionRequestSchema,
  captureWebPageRequestSchema,
  captureYouTubeVideoRequestSchema,
  type CaptureSelectionRequest,
  type CaptureWebPageRequest,
  type CaptureYouTubeVideoRequest,
  type YouTubePageTranscript
} from "@app/integration-contracts";

import { captureBodyBudgetBytes, captureLimits } from "./config.js";
import { ExtensionError } from "./errors.js";

/** What the injected extractor reads from the page (`extract.ts`). */
export interface ExtractedPage {
  url: string;
  title: string;
  /** Empty when the page's HTML is over `captureLimits.htmlMaxChars` or the mode is a selection. */
  html: string;
  textContent: string;
  selection: string;
  surroundingText?: string | undefined;
  metadata: Record<string, unknown>;
  /** The extractor refused the page before reading it (too many elements or too much text; a clobbered root). */
  refused?: "too_large" | "clobbered" | undefined;
  /** The selection is in a password field and was not read. */
  selectionBlocked?: boolean | undefined;
  /** How many iframes the top document holds (to tell "nothing selected" from "maybe in a frame"). */
  iframes?: number | undefined;
}

export type CaptureKind = "page" | "selection" | "youtube";

export interface BuiltCapture {
  kind: CaptureKind;
  /** The gateway route. */
  path: "/v1/capture/web-page" | "/v1/capture/selection" | "/v1/capture/youtube";
  payload: CaptureWebPageRequest | CaptureSelectionRequest | CaptureYouTubeVideoRequest;
  /** A web page sent without its HTML (too large): only its text goes. */
  textOnly: boolean;
}

export function parseYouTubeVideoId(value: string): string | null {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return validVideoId(url.pathname.split("/")[1]);
    if (!["youtube.com", "m.youtube.com", "music.youtube.com"].includes(host)) return null;
    if (url.pathname === "/watch") return validVideoId(url.searchParams.get("v"));
    const match = /^\/(?:shorts|embed|live)\/([^/?]+)/.exec(url.pathname);
    return validVideoId(match?.[1]);
  } catch {
    return null;
  }
}

/** What to send for this page: a video's address goes to the YouTube route, a selection to its own. */
export function buildCapture(
  page: ExtractedPage,
  mode: "page" | "selection",
  transcript?: YouTubePageTranscript | null
): BuiltCapture {
  if (mode === "selection")
    return {
      kind: "selection",
      path: "/v1/capture/selection",
      payload: createSelectionCapture(page),
      textOnly: false
    };
  const videoId = parseYouTubeVideoId(page.url);
  if (videoId)
    return {
      kind: "youtube",
      path: "/v1/capture/youtube",
      payload: createYouTubeCapture(page, videoId, transcript),
      textOnly: false
    };
  const built = buildWebCapture(page);
  return { kind: "page", path: "/v1/capture/web-page", ...built };
}

export function createWebCapture(page: ExtractedPage): CaptureWebPageRequest {
  return buildWebCapture(page).payload;
}

/**
 * A web page: an empty text is left out; nothing to send is `no_text`; the JSON is measured in
 * UTF-8 bytes against the gateway's limit (with a margin) and, when over, goes without its HTML
 * (`textOnly`); still over is `too_large`.
 */
export function buildWebCapture(page: ExtractedPage): {
  payload: CaptureWebPageRequest;
  textOnly: boolean;
} {
  requireWebAddress(page.url);
  const html = page.html.trim() ? page.html : undefined;
  const text = page.textContent.trim() ? page.textContent : undefined;
  if (!html && !text) throw new ExtensionError("no_text");
  const draft = (withHtml: boolean) =>
    parseOrRefuse(() =>
      captureWebPageRequestSchema.parse({
        requestId: randomUUID(),
        url: sanitiseAddress(page.url),
        title: titleOf(page),
        capturedAt: new Date().toISOString(),
        ...(withHtml && html ? { html } : {}),
        ...(text ? { textContent: text } : {}),
        metadata: page.metadata
      })
    );
  const full = draft(true);
  if (fits(full)) return { payload: full, textOnly: false };
  if (!text) throw new ExtensionError("too_large");
  const textOnly = draft(false);
  if (!fits(textOnly)) throw new ExtensionError("too_large");
  return { payload: textOnly, textOnly: true };
}

/**
 * A selection: nothing selected is `no_selection`. The surrounding text is kept only when it adds
 * to the selection and is cut to `captureLimits.surroundingMaxChars` (the extractor already sends
 * the selection's own paragraph).
 */
export function createSelectionCapture(page: ExtractedPage): CaptureSelectionRequest {
  requireWebAddress(page.url);
  const selection = page.selection.trim();
  if (!selection) throw new ExtensionError("no_selection");
  const surrounding = page.surroundingText?.trim().slice(0, captureLimits.surroundingMaxChars);
  const payload = parseOrRefuse(() =>
    captureSelectionRequestSchema.parse({
      requestId: randomUUID(),
      url: sanitiseAddress(page.url),
      title: titleOf(page),
      capturedAt: new Date().toISOString(),
      selection,
      ...(surrounding && surrounding !== selection ? { surroundingText: surrounding } : {}),
      metadata: page.metadata
    })
  );
  if (!fits(payload)) throw new ExtensionError("too_large");
  return payload;
}

/**
 * A video: its address and id, and the transcript read from its page when there is one (F7). A
 * transcript too large to send goes without, and the desktop reads the captions itself.
 */
export function createYouTubeCapture(
  page: ExtractedPage,
  videoId: string,
  transcript?: YouTubePageTranscript | null
): CaptureYouTubeVideoRequest {
  const title = page.title.trim() ? truncate(page.title.trim(), captureLimits.titleMaxChars) : "";
  const draft = (withTranscript: boolean) =>
    parseOrRefuse(() =>
      captureYouTubeVideoRequestSchema.parse({
        requestId: randomUUID(),
        url: sanitiseAddress(page.url),
        videoId,
        ...(title ? { title } : {}),
        capturedAt: new Date().toISOString(),
        visibleMetadata: page.metadata,
        ...(withTranscript && transcript ? { transcript } : {})
      })
    );
  const full = draft(true);
  return fits(full) ? full : draft(false);
}

/** The same capture without the page's transcript (a desktop that does not take one yet). */
export function withoutTranscript(payload: CaptureYouTubeVideoRequest): CaptureYouTubeVideoRequest {
  return Object.fromEntries(
    Object.entries(payload).filter(([name]) => name !== "transcript")
  ) as CaptureYouTubeVideoRequest;
}

const secretAddressParameters = new Set(["access_token", "id_token", "refresh_token"]);

/**
 * The address that is sent: a query parameter or a fragment parameter named `access_token`,
 * `id_token` or `refresh_token` is dropped (an OAuth redirect lands on such an address). A route
 * fragment (`#/inbox`, `#section`) is kept, as the desktop keeps it.
 */
export function sanitiseAddress(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  let changed = false;
  for (const name of [...url.searchParams.keys()])
    if (secretAddressParameters.has(name.toLowerCase())) {
      url.searchParams.delete(name);
      changed = true;
    }
  const fragment = url.hash.slice(1);
  if (fragment.includes("=")) {
    const parameters = new URLSearchParams(fragment);
    const secret = [...parameters.keys()].filter((name) =>
      secretAddressParameters.has(name.toLowerCase())
    );
    for (const name of secret) parameters.delete(name);
    if (secret.length > 0) {
      url.hash = parameters.toString();
      changed = true;
    }
  }
  return changed ? url.href : value;
}

/** The bytes the gateway would read: the UTF-8 length of the JSON body. */
export function bodyBytes(payload: unknown): number {
  return new TextEncoder().encode(JSON.stringify(payload)).length;
}

function fits(payload: unknown): boolean {
  return bodyBytes(payload) <= captureBodyBudgetBytes;
}

/** The title the contract accepts: the page's, else its address, cut without splitting a character. */
function titleOf(page: ExtractedPage): string {
  const title = page.title.trim() || sanitiseAddress(page.url);
  return truncate(title, captureLimits.titleMaxChars);
}

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  // Do not end on half of a surrogate pair.
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** The extension captures web addresses only. */
function requireWebAddress(value: string): void {
  let protocol = "";
  try {
    protocol = new URL(value).protocol;
  } catch {
    /* an address that is not one */
  }
  if (protocol !== "http:" && protocol !== "https:")
    throw new ExtensionError("cannot_capture_page");
}

/** A payload the contract's own schema refuses is a page the extension cannot capture. */
function parseOrRefuse<T>(build: () => T): T {
  try {
    return build();
  } catch (error) {
    throw new ExtensionError("cannot_capture_page", { cause: error });
  }
}

function validVideoId(value: string | null | undefined): string | null {
  return value && /^[A-Za-z0-9_-]{11}$/.test(value) ? value : null;
}
