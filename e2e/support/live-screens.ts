// The plan of live screens, gate U2 (F5 T137, D1): which profile each listed surface opens on and
// in what order it is captured. Every surface gets its own session (a fresh clone, one launch), is
// opened once (its keys pressed once, its address emitted once) and is captured at each width by
// resizing that window: a toggle shortcut (Cmd-\, Cmd-Shift-\, focus mode) or a dialog left open
// (Cmd-K) can never change what a later width or a later surface shows.
//
// A surface's `keys` is an ordered list of tokens (`parseKeyToken`):
//   - a key chord (`Meta+1`, `Meta+Shift+\`, `Tab`): pressed through `pressShortcut`
//     (`support/shortcuts.ts`), which presses the key on the page and, when the chord is a native
//     menu accelerator (Cmd-1..5, Cmd-,, Cmd-K, ...), also clicks the menu item that owns it, because
//     a key Playwright injects never reaches the menu; a chord that is no accelerator is a plain press;
//     Cmd-Shift-\ toggles the context panel, which starts SHOWN (D8, T224), so that token reads the panel's state
//     first and presses only when it is hidden: it always means "show the context panel";
//   - Cmd-[ and Cmd-] (`Meta+[`, `Meta+]`, and `ControlOrMeta+` for either): the history chords main
//     takes in `before-input-event`, which a page-level press never reaches: `pressHistoryKey` runs
//     main's own handler. A chord main does not take (Cmd-Shift-[, Option-Arrow on macOS) is a plain press;
//   - `wait:<css selector>`: waits (bounded) until the first match is visible;
//   - `click:<css selector>`: clicks the first match.
// Nothing else is a token: the schema refuses it before the first launch.
//
// The run is a list of independent surfaces: one that never shows fails its own capture and the next
// one is tried. `buildLiveScreensReport` turns what each surface did into `report.json`.
import { z } from "zod";

import {
  contextPanelHidden,
  isContextToggle,
  isMenuShortcut,
  pressHistoryKey,
  pressShortcut,
  type HistoryCombo
} from "./shortcuts.js";

/**
 * `base`: a BASE-J clone; `empty`: its empty-library twin (onboarded, no source: the empty states);
 * `first-run`: a new, never-onboarded userData (the first-run surface, `onboarding.state().show`).
 */
export const liveProfiles = ["base", "empty", "first-run"] as const;
export type LiveProfile = (typeof liveProfiles)[number];

/** How long a `wait:` token waits for its selector and a `click:` token for its target. */
export const liveTokenTimeoutMs = 60_000;

const keyModifiers = ["ControlOrMeta", "Control", "Meta", "Shift", "Alt"] as const;

/** One step of a surface's `keys`. */
export type KeyToken =
  | { kind: "key"; combo: string; menu: boolean }
  | { kind: "history"; combo: HistoryCombo }
  | { kind: "wait"; selector: string }
  | { kind: "click"; selector: string };

/** The chords main takes in `before-input-event` (`navigationDirectionFromInput`), as tokens. */
const historyTokens: Readonly<Record<string, HistoryCombo>> = {
  "Meta+[": "Meta+[",
  "Meta+]": "Meta+]",
  "ControlOrMeta+[": "Meta+[",
  "ControlOrMeta+]": "Meta+]",
  // Main also reads `input.code` (`navigationDirectionFromInput`): the same chords by key code.
  "Meta+BracketLeft": "Meta+[",
  "Meta+BracketRight": "Meta+]",
  "ControlOrMeta+BracketLeft": "Meta+[",
  "ControlOrMeta+BracketRight": "Meta+]"
};

/** The keys main takes as history with no chord (`BrowserBack`, `BrowserForward`): no helper sends them. */
const browserHistoryKeys: readonly string[] = ["BrowserBack", "BrowserForward"];

/**
 * Reads one token of `keys`: `wait:<selector>` or `click:<selector>` (a non-empty selector after the
 * prefix), or a key chord in Playwright's spelling (zero or more modifiers, then one character or one
 * key name: `Meta+,`, `Meta+Shift+\`, `Tab`, `ArrowDown`). `menu` says whether the chord is an
 * accelerator of the native application menu, so the press also goes through the menu (see
 * `pressShortcut`); the decision is `isMenuShortcut`, the one `pressShortcut` takes itself. The
 * history chords (Cmd-[ and Cmd-], by key or by code) are `history` tokens (`pressHistoryKey`);
 * `BrowserBack` and `BrowserForward` are refused (`keyTokenRefusal`). Anything else is null.
 */
export function parseKeyToken(token: string): KeyToken | null {
  for (const kind of ["wait", "click"] as const) {
    const prefix = `${kind}:`;
    if (token.startsWith(prefix)) {
      const selector = token.slice(prefix.length).trim();
      return selector === "" ? null : { kind, selector };
    }
  }
  const history = historyTokens[token];
  if (history) return { kind: "history", combo: history };
  const key = keyOf(token);
  if (browserHistoryKeys.includes(key)) return null;
  const single = [...key].length === 1;
  if (!single && !/^[A-Za-z][A-Za-z0-9]+$/u.test(key)) return null;
  return { kind: "key", combo: token, menu: isMenuShortcut(token) };
}

/** The key of a chord, its modifiers taken off. */
function keyOf(token: string): string {
  let key = token;
  for (;;) {
    const modifier = keyModifiers.find(
      (name) => key.startsWith(`${name}+`) && key.length > name.length + 1
    );
    if (!modifier) return key;
    key = key.slice(modifier.length + 1);
  }
}

/** Why a token that `parseKeyToken` refuses is refused: the message the schema gives. */
export function keyTokenRefusal(token: string): string {
  if (browserHistoryKeys.includes(keyOf(token)))
    return `${token}: main takes ${keyOf(token)} as history, and no helper can send it; use Meta+[ or Meta+]`;
  return 'a key token is a key chord ("Meta+1", "Tab"), "wait:<css selector>" or "click:<css selector>"';
}

/** What a key step presses with: the harness's own (`pressShortcut`, `pressHistoryKey`) unless a test gives others. */
export interface KeyPresses {
  pressShortcut: typeof pressShortcut;
  pressHistoryKey: typeof pressHistoryKey;
  /** Whether the context panel is hidden now (`contextPanelHidden` on the session's page). */
  contextHidden: (session: Parameters<typeof pressShortcut>[0]) => Promise<boolean>;
}

/** What the live-screens run presses with. */
export const defaultKeyPresses: KeyPresses = {
  pressShortcut,
  pressHistoryKey,
  contextHidden: (session) => contextPanelHidden(session.page)
};

/**
 * Presses a `key` or `history` token as a real press reaches the app (see the file's header). Cmd-Shift-Backslash
 * toggles the context panel, which starts shown by default (D8): the token means "show it", so the state is read first
 * and the chord is pressed only when the panel is hidden (a profile that stored a choice to hide it).
 */
export async function pressKeyStep(
  session: Parameters<typeof pressShortcut>[0],
  step: Extract<KeyToken, { kind: "key" | "history" }>,
  presses: KeyPresses = defaultKeyPresses
): Promise<void> {
  if (step.kind === "history") await presses.pressHistoryKey(session, step.combo);
  else if (isContextToggle(step.combo) && !(await presses.contextHidden(session))) return;
  else await presses.pressShortcut(session, step.combo);
}

export const liveScreenSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/u),
    profile: z.enum(liveProfiles).default("base"),
    // Object addresses only (`memora://<kind>/<uuid>[#anchor]`): main hands the address to the
    // deep-link reader, which refuses a view (`memora://home`, `library?tab=`, `settings/...`). A view
    // is reached through `keys`.
    address: z
      .string()
      .regex(/^memora:\/\/[a-z]+\/[0-9a-f-]{36}/u)
      .optional(),
    keys: z
      .array(
        z.string().superRefine((token, context) => {
          if (parseKeyToken(token) === null)
            context.addIssue({ code: "custom", message: keyTokenRefusal(token) });
        })
      )
      .default([]),
    ready: z.string().min(1).optional()
  })
  .strict();
export type LiveScreen = z.infer<typeof liveScreenSchema>;

export const liveScreenListSchema = z.array(liveScreenSchema).min(1);

/** The widths every surface is captured at, in this order (the window minimum first). */
export const liveScreenWidths = [960, 1440] as const;

export interface LiveScreenSession {
  screen: LiveScreen;
  /** The run profile the session clones (`profiles/<source>`), or null for a new, empty userData. */
  source: "base" | "base-empty" | null;
  /** The session's own profile folder name inside the run. */
  profileName: string;
  /** The capture index of each width (`<nn>-<id>-<width>`), unique across the run. */
  captures: { width: (typeof liveScreenWidths)[number]; index: number }[];
}

const sources: Record<LiveProfile, LiveScreenSession["source"]> = {
  base: "base",
  empty: "base-empty",
  "first-run": null
};

/** One session per listed surface, in list order. */
export function liveScreenSessions(screens: readonly LiveScreen[]): LiveScreenSession[] {
  let index = 0;
  return screens.map((screen, position) => ({
    screen,
    source: sources[screen.profile],
    profileName: `live-${String(position + 1).padStart(2, "0")}-${screen.id}`,
    captures: liveScreenWidths.map((width) => ({ width, index: ++index }))
  }));
}

/** The first line of an error, trimmed, for a report (a Playwright error carries a long call log). */
export function reasonOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = text.split("\n").find((candidate) => candidate.trim() !== "") ?? "unknown error";
  return line.trim().slice(0, 300);
}

/** What one width of one surface produced. */
export interface LiveCaptureResult {
  width: number;
  /** False when the surface's frame never showed at this width: nothing was captured. */
  shown: boolean;
  /** The PNGs written (light and dark). */
  screenshots: string[];
  /** The contrast findings of both themes, each `<id>-<width> <theme>: ...`. */
  contrastFailures: string[];
  /**
   * The themes whose colours were still moving when the capture's wait reached its deadline, each
   * `<id>-<width> <theme>: ...` (`unsettledNotes`): shown, never a failure. Absent in older reports.
   */
  unsettled?: string[];
}

/** What one surface did in its session. */
export interface LiveSurfaceResult {
  /** True when the frame showed at every width. */
  opened: boolean;
  /** Why it did not open (the first failure), null when it did. */
  reason: string | null;
  captures: LiveCaptureResult[];
  /** Screenshots taken of a surface that did not open, to see what the app showed instead. */
  diagnostics: string[];
}

export type LiveSurfaceStatus = "ok" | "not-open" | "contrast" | "not-tried";

export interface LiveSurfaceReport extends LiveSurfaceResult {
  /** 1-based position in the list. */
  position: number;
  id: string;
  profile: LiveProfile;
  address: string | null;
  keys: string[];
  status: LiveSurfaceStatus;
}

export interface LiveScreensReport {
  total: number;
  opened: number;
  notOpen: number;
  notTried: number;
  /** Contrast findings over every capture. */
  contrastFailures: number;
  /** Captures (one width of one surface) with a theme whose colours were still moving: not a failure. */
  unsettledCaptures: number;
  /** True only when every surface opened and no capture has a contrast finding. */
  ok: boolean;
  surfaces: LiveSurfaceReport[];
}

/**
 * The run's result, one entry per listed surface in list order. `results` is keyed by the 0-based
 * position of the session; a surface with no result was never tried (its test did not finish).
 */
export function buildLiveScreensReport(
  sessions: readonly LiveScreenSession[],
  results: ReadonlyMap<number, LiveSurfaceResult>
): LiveScreensReport {
  const surfaces = sessions.map((session, position): LiveSurfaceReport => {
    const result = results.get(position);
    const base = {
      position: position + 1,
      id: session.screen.id,
      profile: session.screen.profile,
      address: session.screen.address ?? null,
      keys: session.screen.keys
    };
    if (!result)
      return {
        ...base,
        status: "not-tried",
        opened: false,
        reason: "not tried: the surface's test did not finish",
        captures: [],
        diagnostics: []
      };
    const findings = result.captures.reduce(
      (sum, capture) => sum + capture.contrastFailures.length,
      0
    );
    const status: LiveSurfaceStatus = !result.opened
      ? "not-open"
      : findings > 0
        ? "contrast"
        : "ok";
    return { ...base, ...result, status };
  });
  const contrastFailures = surfaces.reduce(
    (sum, surface) =>
      sum + surface.captures.reduce((inner, capture) => inner + capture.contrastFailures.length, 0),
    0
  );
  return {
    total: surfaces.length,
    opened: surfaces.filter((surface) => surface.opened).length,
    notOpen: surfaces.filter((surface) => surface.status === "not-open").length,
    notTried: surfaces.filter((surface) => surface.status === "not-tried").length,
    contrastFailures,
    unsettledCaptures: surfaces.reduce(
      (sum, surface) =>
        sum + surface.captures.filter((capture) => (capture.unsettled?.length ?? 0) > 0).length,
      0
    ),
    ok: surfaces.every((surface) => surface.status === "ok"),
    surfaces
  };
}

/** The run's summary line; the captures with colours still moving are counted only when there are any. */
export function liveScreensSummary(report: LiveScreensReport): string {
  const unsettled =
    report.unsettledCaptures > 0
      ? `, ${report.unsettledCaptures} capture(s) with colours still moving`
      : "";
  return (
    `live-screens: ${report.opened}/${report.total} opened, ${report.notOpen} not open, ` +
    `${report.notTried} not tried, ${report.contrastFailures} contrast failure(s)${unsettled}: ` +
    (report.ok ? "OK" : "FAILED")
  );
}

/** The one line printed for a surface. */
export function liveSurfaceLine(surface: LiveSurfaceReport): string {
  const label = `${String(surface.position).padStart(2, "0")} ${surface.id} (${surface.profile})`;
  const pngs = surface.captures.reduce((sum, capture) => sum + capture.screenshots.length, 0);
  const findings = surface.captures.reduce(
    (sum, capture) => sum + capture.contrastFailures.length,
    0
  );
  switch (surface.status) {
    case "ok":
      return `ok         ${label}: ${pngs} png, no contrast failure`;
    case "contrast":
      return `CONTRAST   ${label}: ${pngs} png, ${findings} contrast failure(s)`;
    case "not-open":
      return `NOT OPEN   ${label}: ${surface.reason ?? "unknown"} (${pngs} png)`;
    case "not-tried":
      return `NOT TRIED  ${label}: ${surface.reason ?? "unknown"}`;
  }
}
