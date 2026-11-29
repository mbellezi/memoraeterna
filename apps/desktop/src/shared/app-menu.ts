import { z } from "zod";
import type { MessageKey } from "@app/i18n";

/**
 * The application menu runs in the main process and acts on the renderer through these commands.
 * Back and Forward go through the existing window navigation channel instead.
 */

/**
 * The five destinations of the rail, in rail order (Cmd-1..5). The renderer's workspace keeps the
 * same list (`workspace/destinations.ts`, with a test that the two agree).
 */
export const appDestinationIds = ["home", "explore", "library", "inbox", "map"] as const;
export type AppDestinationId = (typeof appDestinationIds)[number];

/**
 * The places the renderer can show; the menu and the rail address them by these IDs: a
 * destination or Settings (Cmd-6..8 are free).
 */
export const appViewIds = [...appDestinationIds, "settings"] as const;
export const appViewIdSchema = z.enum(appViewIds);
export type AppViewId = z.infer<typeof appViewIdSchema>;

/**
 * The context panel's tabs in the owner's order (F7 11-29: Conexões, Evidência, Menções, Grafo,
 * Perguntar, Histórico; was amendment A5's, design record §5.6), the one table behind
 * ⌥1-⌥6, the View menu's "Context panel" items and the tab row with its "Mais" menu. The renderer's
 * workspace state keeps it as `contextTabIds`.
 */
export const appContextTabIds = [
  "connections",
  "evidence",
  "mentions",
  "graph",
  "ask",
  "history"
] as const;
export type AppContextTabId = (typeof appContextTabIds)[number];

/** Each tab's name, in the tab row, its "Mais" menu and the View menu. */
export const contextTabLabelKeys = {
  connections: "contextPanel.tabs.connections",
  evidence: "contextPanel.tabs.evidence",
  ask: "contextPanel.tabs.ask",
  mentions: "contextPanel.tabs.mentions",
  graph: "contextPanel.tabs.graph",
  history: "contextPanel.tabs.history"
} as const satisfies Readonly<Record<AppContextTabId, MessageKey>>;

export const appMenuCommandSchema = z.discriminatedUnion("type", [
  /** Closes the topmost dialog or panel; never the window. */
  z.object({ type: z.literal("close-panel") }).strict(),
  /** `go-to:<destination>` or Settings. */
  z.object({ type: z.literal("go-to"), view: appViewIdSchema }).strict(),
  z.object({ type: z.literal("toggle-navigation") }).strict(),
  z.object({ type: z.literal("toggle-theme") }).strict(),
  /** Cmd-K: search, open or ask. */
  z.object({ type: z.literal("open-palette") }).strict(),
  /** Cmd-N: add a source (the file picker). */
  z.object({ type: z.literal("new-import") }).strict(),
  /** `focus-panel:next|prev`: the next or previous panel of the stack. */
  z.object({ type: z.literal("focus-panel"), direction: z.enum(["next", "prev"]) }).strict(),
  /** Cmd-Shift-T. */
  z.object({ type: z.literal("reopen-closed") }).strict(),
  /** Cmd-Shift-\. */
  z.object({ type: z.literal("toggle-context") }).strict(),
  /** A tab of the context panel (View > Context panel; the keys are ⌥1-⌥6, read by the renderer). */
  z.object({ type: z.literal("context-tab"), tab: z.enum(appContextTabIds) }).strict(),
  /** Cmd-Shift-F. */
  z.object({ type: z.literal("toggle-focus-mode") }).strict(),
  /** "Show only this branch" for the topic in the top panel, and the way back. */
  z.object({ type: z.literal("hoist-topic") }).strict(),
  z.object({ type: z.literal("unhoist") }).strict()
]);
export type AppMenuCommand = z.infer<typeof appMenuCommandSchema>;
