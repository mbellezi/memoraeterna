/**
 * The extension's numbers, in one place (RULES.md: numbers live in typed configuration).
 * Nothing here is a secret.
 */

/** The longest each kind of request may take before it is abandoned (`AbortSignal.timeout`). */
export const gatewayTimeoutMs = {
  /** A handshake touches the pairing store only: a slow one means something is wrong. */
  handshake: 10_000,
  /**
   * A capture is answered after the desktop stored it. A YouTube one reads the video's page and
   * transcript first, so it gets the longest allowance.
   */
  capture: 120_000,
  /** The token-less liveness check (`GET /health`) the popup shows as "connected". */
  health: 1_500,
  /** One token-less probe of a neighbouring port; they run in parallel. */
  probe: 1_200
} as const;

/**
 * While the popup shows "Memora cannot be reached now" it asks the token-less `/health` again this
 * often, for at most `reprobeMaxMs`, and returns to the everyday layout when Memora answers.
 */
export const reprobeIntervalMs = 3_000;

/**
 * The popup waits this long for any answer of the worker; a worker that does not answer ends the
 * check as "no answer" (the "cannot work now" layout), never in a status that stays "Verificando…".
 */
export const workerAnswerBoundMs = 10_000;
export const reprobeMaxMs = 120_000;

/** After this long a running capture is shown as "taking longer than usual" (never a silent spinner). */
export const slowNoticeMs = 8_000;

/** A stored session closer than this to its expiry is renewed before it is used. */
export const sessionRenewMarginMs = 60_000;

/**
 * While a capture runs the worker calls a cheap extension API this often, so Chrome's idle rule
 * (a service worker with no extension event for about 30 s may be stopped) does not cut it off.
 */
export const keepAliveMs = 20_000;

/** How long a badge set by the shortcut or the context menu stays up. */
export const badgeClearMs = 6_000;

/**
 * The largest request body the gateway reads: its `networkConfig.gateway.bodyMaxBytes`, 10 MiB
 * (`apps/desktop/src/main/config/network.ts`). The extension cannot import the desktop's
 * configuration, so the number is restated here; `integration-gateway.clients.test.ts` drives the
 * real client against a gateway with a smaller limit, so a change on either side shows up there.
 */
export const gatewayBodyLimitBytes = 10 * 1024 * 1024;

/** Kept free below the gateway's limit for headers and anything the measure cannot see. */
export const bodyMarginBytes = 256 * 1024;

/** What one request body may weigh, measured as the UTF-8 bytes of its JSON. */
export const captureBodyBudgetBytes = gatewayBodyLimitBytes - bodyMarginBytes;

/** What the injected extractor and the payload builders keep (characters, not bytes). */
/**
 * Reading a video's transcript from its page (F7): the page's transcript panel may take this long to
 * show its lines, is looked at this often meanwhile, and gives this many lines of this length at
 * most (the contract's bounds).
 */
export const transcriptLimits = {
  waitMs: 10_000,
  pollMs: 400,
  segmentsMax: 20_000,
  segmentMaxChars: 2_000
} as const;

export const captureLimits = {
  /** The contract's title bound (`captureBaseShape`). */
  titleMaxChars: 1_000,
  /**
   * The text around a selection that is sent with it: the selection's own paragraph (its nearest
   * block element), and never more than this; a longer block is cut to a window around the
   * selection. A selection in a big container never carries the whole page.
   */
  surroundingMaxChars: 1_500,
  /** A page whose HTML is longer than this is sent as text only. */
  htmlMaxChars: 6_000_000,
  /** The page's visible text is cut here. */
  textMaxChars: 2_000_000,
  /** A page with more elements than this is refused (`too_large`) before its HTML is built. */
  maxNodes: 150_000,
  /** A page whose visible text is longer than this is refused (`too_large`) before its HTML is built. */
  textRefuseChars: 8_000_000,
  /** The page's language tag. */
  langMaxChars: 35,
  /** Each metadata value (description, author, ...). */
  metadataValueMaxChars: 2_000
} as const;

/**
 * A captured page's pictures (F7): the ones of the page's own site that the page shows at least this
 * large are read with the browser's session and sent before the page. The desktop's web image keeper
 * keeps pictures of 160 x 100 px and more, at most 30 of 5 MiB and 40 MiB in all per page
 * (`import.webImages`); the extension cannot import that configuration, so it is restated here.
 */
export const pictureLimits = {
  maxPictures: 30,
  /** The contract's bound (`captureWebPagePictureRequestSchema`): one picture, before base64. */
  maxBytesPerPicture: 5 * 1024 * 1024,
  maxTotalBytes: 40 * 1024 * 1024,
  minWidth: 160,
  minHeight: 100,
  /** One picture's read; the browser usually answers from its cache. */
  readTimeoutMs: 15_000,
  /** All of a page's pictures; past it the page is captured with the ones already sent. */
  totalMs: 60_000,
  /** The addresses one picture may name (its `src`, the chosen source, its `srcset`). */
  maxAliases: 16
} as const;

/** The name the extension gives the gateway in its handshake. */
export const clientDisplayName = "Memora Chrome";
