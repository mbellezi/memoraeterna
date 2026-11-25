// What the object journeys J4, J5, J6 and J8 share (F5 T155, spec 5.3), J3 too for the overview:
// reading the workspace's stack, opening an object address the way the system does, waiting for a
// surface by the `data-surface` and `data-state` its frame writes, waiting for a Topic panel's
// overview to be written (`waitForOverview`), and a step log that captures each step in both
// themes with its contrast scan (X12) and reports the failures at the end of the journey. A selector
// is a data attribute or a role the surface emits, never its copy.
import { expect, type ElectronApplication, type Locator, type Page } from "@playwright/test";

import {
  captureStep,
  followSystemTheme,
  invokeApp,
  stepFailures,
  unsettledNotes,
  type MemoraSession
} from "./app.js";
import { readGestures } from "./gestures.js";
import { recordTimeout } from "./record.js";
import { contextPanelHidden, pressShortcut } from "./shortcuts.js";
import { journeysWindowMode } from "./window-mode.js";

/** The device-local layout key of the workspace (`R/workspace/persist.ts`, D8). */
export const workspaceStorageKey = "memora.workspace.v1";

export interface StackView {
  root: string;
  /** The address each panel shows now (the current entry of its own history), left to right. */
  panels: string[];
  /** The focused panel's index; -1 is the root. */
  focus: number;
}

/** The stack of one destination in a stored workspace state; null when the shape is not one. */
export function stackOf(state: unknown, destination: string): StackView | null {
  const stacks = (state as { stacks?: Record<string, unknown> } | null)?.stacks;
  const stack = stacks?.[destination] as
    { root?: unknown; panels?: unknown; focus?: unknown } | undefined;
  if (!stack || typeof stack.root !== "string" || !Array.isArray(stack.panels)) return null;
  const panels = stack.panels.map((panel: { history?: unknown; index?: unknown }) =>
    Array.isArray(panel.history) && typeof panel.index === "number"
      ? (panel.history[panel.index] as string | undefined)
      : undefined
  );
  if (panels.some((address) => typeof address !== "string")) return null;
  return {
    root: stack.root,
    panels: panels as string[],
    focus: typeof stack.focus === "number" ? stack.focus : -1
  };
}

/**
 * The address of the top panel: the focused one (the design record's panel-stack rule 2, "the newest
 * or focused panel is the top"), which `data-panel-top` marks. An address opened while it is already
 * on the stack is focused where it stands, not pushed (rule 1, D8), so the top is not always the
 * rightmost panel. Null while the root has the focus.
 */
export function focusedAddress(stack: StackView): string | null {
  return stack.focus >= 0 ? (stack.panels[stack.focus] ?? null) : null;
}

/** The destination the workspace is in (`explore`, `inbox`, ...) and its stack, as stored. */
export async function readWorkspace(page: Page): Promise<{ destination: string; state: unknown }> {
  const raw = await page.evaluate((key) => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }, workspaceStorageKey);
  const state = raw ? (JSON.parse(raw) as unknown) : null;
  return {
    destination: (state as { destination?: string } | null)?.destination ?? "",
    state
  };
}

/** The stack of `destination` as stored (the shell saves it at most every 500 ms: poll for it). */
export async function readStack(page: Page, destination: string): Promise<StackView | null> {
  return stackOf((await readWorkspace(page)).state, destination);
}

/** Waits until the stored stack of `destination` satisfies `check`; the message names the stack. */
export async function expectStack(
  page: Page,
  destination: string,
  check: (stack: StackView) => boolean,
  what: string,
  timeout = 15_000
): Promise<StackView> {
  let last: StackView | null = null;
  await expect
    .poll(
      async () => {
        last = await readStack(page, destination);
        return last !== null && check(last);
      },
      { message: `the ${destination} stack: ${what}`, timeout }
    )
    .toBe(true);
  return last as unknown as StackView;
}

/**
 * Shows the context panel. It is shown by default (D8) unless the profile stored a choice to hide it, so the step
 * reads the state first and presses Cmd-Shift-\ (a toggle) only when the panel is hidden. From 1280 px it docks beside
 * the stack; below that it is a 40 px strip, and `open` also opens the strip's overlay.
 */
export async function showContextPanel(
  session: { electronApp: ElectronApplication; page: Page },
  options: { open?: boolean } = {}
): Promise<void> {
  const panel = session.page.locator('[data-surface="context-panel"]');
  if (await contextPanelHidden(session.page)) await pressShortcut(session, "Meta+Shift+\\");
  await expect(panel, "the context panel did not show").toBeVisible({ timeout: 15_000 });
  if (!options.open) return;
  const strip = panel.locator("button[aria-expanded]").first();
  if ((await strip.count()) === 0) return;
  if ((await strip.getAttribute("aria-expanded")) !== "true") await strip.click();
  await expect(strip).toHaveAttribute("aria-expanded", "true");
}

/** `memora://note/<id>`. */
export const noteAddress = (id: string) => `memora://note/${id}`;

/** Opens an object the way the system does (`open-url` in the main process, D10). */
export async function openObject(session: MemoraSession, address: string): Promise<void> {
  await session.electronApp.evaluate(({ app }, url) => {
    app.emit("open-url", { preventDefault: () => undefined }, url);
  }, address);
}

/** A topic's overview as `topics.page` carries it (`TopicOverviewState`), the fields read here. */
export interface OverviewRead {
  status?: string;
  canWrite?: boolean;
  messageKey?: string;
  reasonKey?: string;
  support?: { status?: string };
}

/** The reason an absent overview gives when autonomy is Off (`topicOverviewMessageKeys.autonomyOff`). */
const overviewAutonomyOffKey = "topics.overview.reasons.autonomyOff";

/**
 * Where a topic's overview has come to, or null while it is on its way: not read yet, `writing`,
 * `absent` while it can still be written (the panel has not asked yet), or `ready` while the support
 * check that follows the writing runs (`checking`: its ranker call belongs to the same launch). A
 * settled overview reads `ready`, `absent` (it cannot be written) or `failed (<message key>)`.
 */
export function overviewOutcome(overview: OverviewRead | null | undefined): string | null {
  if (!overview) return null;
  switch (overview.status) {
    case undefined:
    case "writing":
      return null;
    case "absent":
      return overview.canWrite ? null : "absent";
    case "ready":
      return overview.support?.status === "checking" ? null : "ready";
    case "failed":
      return `failed (${overview.messageKey ?? "no message"})`;
    default:
      return overview.status;
  }
}

/** How long a Topic panel's overview may take in a replay (a record run waits `recordTimeout` more). */
export const overviewTimeoutMs = 60_000;

/**
 * Under autonomy Off a Topic page that opens with no overview writes nothing on its own (F6 T189,
 * D12, `topic-overview.ts` `offState`): it says why and offers the action that writes it, the
 * person's act. A clone of BASE-J is such a profile (BASE-J's last step pauses the queue with
 * autonomy Off, `record-summary.ts` `queueHeldSince`), so a journey that needs the overview asks for
 * it as a person does: it presses the one button of the panel's overview section, and only when
 * `topics.page` reads absent, writable, for that reason. Returns what it did, for the journey's
 * annotations. Under any other state (an overview stored or being written, autonomy not Off, where
 * the page asks by itself) it presses nothing.
 */
export async function writeOverviewWhenOff(
  page: Page,
  panel: Locator,
  topicId: string
): Promise<"pressed" | "not offered"> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const read = await invokeApp<{ overview?: OverviewRead } | null>(page, "topics.page", {
      id: topicId
    }).catch(() => null);
    const overview = read?.overview;
    if (overview && overview.status !== undefined) {
      const off =
        overview.status === "absent" &&
        overview.canWrite === true &&
        overview.reasonKey === overviewAutonomyOffKey;
      if (!off) return "not offered";
      // The overview section is the panel's first labelled section; absent and writable, its one
      // button is the write action (`TopicOverviewSlot.tsx` `OverviewBody`).
      const write = panel.locator("section[aria-labelledby]").first().getByRole("button");
      await expect(
        write,
        "the Topic panel offers no way to write its overview under Off"
      ).toHaveCount(1, { timeout: 30_000 });
      await write.click();
      return "pressed";
    }
    if (Date.now() >= deadline) return "not offered";
    await page.waitForTimeout(500);
  }
}

/**
 * Waits until the overview of `topicId` settles (`overviewOutcome`), reading `topics.page` (the
 * panel's own read: it never asks the writer) every second, and returns its outcome, or
 * `unsettled (<last status>)` at the deadline. The journey records it and requires `ready`: the
 * Topic panel it captures must show the overview the cassette holds, not a failure.
 */
export async function waitForOverview(
  page: Page,
  topicId: string,
  timeoutMs: number = recordTimeout(overviewTimeoutMs)
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let last: OverviewRead | null = null;
  for (;;) {
    const read = await invokeApp<{ overview?: OverviewRead } | null>(page, "topics.page", {
      id: topicId
    }).catch(() => null);
    last = read?.overview ?? last;
    const outcome = overviewOutcome(read?.overview);
    if (outcome !== null) return outcome;
    if (Date.now() >= deadline)
      return `unsettled (${last?.status ?? "unread"}${last?.support?.status ? `, support ${last.support.status}` : ""})`;
    await page.waitForTimeout(1_000);
  }
}

/** A surface's frame by the id it reports; `state` narrows it to one of the four states. */
export function surface(page: Page, id: string, state?: string): Locator {
  return page.locator(`[data-surface="${id}"]${state ? `[data-state="${state}"]` : ""}`);
}

/** The top panel of the stack: the frame that marks itself `data-panel-top`. */
export function topPanel(page: Page): Locator {
  return page.locator("[data-panel-top]");
}

/**
 * The top panel of the destination on screen, of one surface kind. Every destination keeps its stack
 * mounted while it is hidden (`PanelStack`), each with its own top panel marked `data-panel-top`, so
 * the same object on top of two stacks (a Question in Explore and in the Library) is two frames: the
 * one a person sees is the one of the shown destination.
 */
export function shownTop(page: Page, kind: string): Locator {
  return page.locator(`[data-surface="${kind}"][data-panel-top]`).filter({ visible: true });
}

/** A topic's navigator row key (`topicKey` of `R/components/topics/topic-navigation.ts`). */
export const topicRowKey = (topicId: string) => `t:${topicId}`;

/**
 * The key of the navigator row that folds a branch's topics not named yet (two or more siblings with
 * no title: "Organizando · N tópicos"; `unnamedKey` of topic-navigation.ts): `u:root` at the top
 * level, `u:t:<parent>` under a topic.
 */
export const unnamedFoldKey = (parentId: string | null) =>
  `u:${parentId === null ? "root" : topicRowKey(parentId)}`;

const navRow = (navigator: Locator, key: string) =>
  navigator.locator(`[role="treeitem"][data-nav-key="${key}"]`);

/**
 * Waits, touching nothing, until the navigator shows a topic: its row in its branch, or the closed
 * or open fold of its branch's unnamed topics that holds it while it is not named yet. A journey
 * captures this state, the one a person sees, before `revealTopicRow` opens the fold.
 */
export async function topicShown(
  navigator: Locator,
  topicId: string,
  parentId: string | null,
  timeoutMs: number
): Promise<void> {
  const row = navRow(navigator, topicRowKey(topicId));
  const fold = navRow(navigator, unnamedFoldKey(parentId));
  await expect(
    row.or(fold).first(),
    `the navigator shows neither the topic ${topicId} nor its branch's unnamed fold`
  ).toBeVisible({ timeout: timeoutMs });
}

/**
 * The navigator row of a topic, as the person reaches it: shown in its branch, or, while it is not
 * named yet and has unnamed siblings, inside the branch's fold row. The fold is opened with its own
 * control (the keyboard's Right, as a branch is) and the topic's row must then show, one level in.
 * Which way it was reached is returned, so the journey can report it. `parentId` is the topic's
 * parent in the tree (null at the top level); the branch must already be open.
 */
export async function revealTopicRow(
  navigator: Locator,
  topicId: string,
  parentId: string | null,
  timeoutMs: number
): Promise<{ row: Locator; via: "branch" | "fold" }> {
  const row = navRow(navigator, topicRowKey(topicId));
  const fold = navRow(navigator, unnamedFoldKey(parentId));
  await topicShown(navigator, topicId, parentId, timeoutMs);
  if (await row.isVisible()) return { row, via: "branch" };
  if ((await fold.getAttribute("aria-expanded")) === "false") {
    await fold.focus();
    await navigator.page().keyboard.press("ArrowRight");
    await expect(fold, "the unnamed fold does not open").toHaveAttribute("aria-expanded", "true");
  }
  // A topic named meanwhile leaves the fold for its own row in the branch: either way it shows.
  await expect(row, `the open fold does not hold the topic ${topicId}`).toBeVisible({
    timeout: timeoutMs
  });
  return { row, via: "fold" };
}

export interface StepLogOptions {
  /**
   * The journey sets the app's theme itself (J7 proves the theme row and then picks "system"); the
   * log leaves the theme alone.
   */
  themeSetByJourney?: boolean;
  /** Seams for the unit test: the capture of a step and the switch to the system theme. */
  capture?: typeof captureStep;
  followTheme?: (session: MemoraSession) => Promise<void>;
}

/**
 * The steps of one journey: each is captured in light and dark and scanned for contrast (X12). The
 * failures are collected and asserted softly at the end, so a contrast defect does not hide what a
 * later functional step would have shown, and is still a red journey.
 *
 * Before its first capture the log makes the app follow the window's scheme (`followSystemTheme`),
 * explicitly: the default theme is dark (Q39), whose root class no scheme switch moves, so without it
 * every light scan would be drawn dark and fail the theme guard of `stepFailures` whatever the product
 * does. The first step comes after the journey's first screen is up, when the app follows a change.
 */
export class StepLog {
  private index = 0;
  private themeFollowed = false;
  private readonly failures: string[] = [];
  private readonly notes: string[] = [];

  constructor(
    private readonly session: MemoraSession,
    private readonly spec: string,
    private readonly options: StepLogOptions = {}
  ) {}

  async step(name: string): Promise<void> {
    this.index += 1;
    // A window another app covers is occluded: it stops rendering, so the theme switch of the capture
    // (its wait runs on animation frames) would never see the new colours. A front run raises it; a
    // background run (the default, `window-mode.ts`) never does: its app counts a covered window as
    // visible (`disable-backgrounding-occluded-windows`) and keeps it below the owner's windows.
    if (journeysWindowMode(process.env) === "front")
      await this.session.electronApp
        .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.moveTop())
        .catch(() => undefined);
    // Page-level only (the web contents' focus); it does not order the native window.
    await this.session.page.bringToFront().catch(() => undefined);
    if (!this.themeFollowed && !this.options.themeSetByJourney) {
      await (this.options.followTheme ?? followSystemTheme)(this.session);
      this.themeFollowed = true;
    }
    const capture = this.options.capture ?? captureStep;
    const record = await capture(this.session, this.spec, this.index, name);
    // Each failure of the step: a scan drawn in the other theme (a "light" scan of a page that stayed
    // dark proves nothing about light) and every contrast finding, per theme.
    this.failures.push(...stepFailures(record));
    // A theme whose colours were still moving at the wait's deadline: shown as a note, not a failure.
    for (const text of unsettledNotes(record)) this.note(text);
  }

  note(text: string): void {
    this.notes.push(text);
  }

  /** The notes so far, which `finish` records as annotations. */
  recordedNotes(): readonly string[] {
    return this.notes;
  }

  /** The contrast failures so far (X12). */
  contrastFailures(): readonly string[] {
    return this.failures;
  }

  /** Records the run's evidence on the test and asserts the contrast bar; call it last. */
  async finish(info: {
    annotations: { push(...items: { type: string; description: string }[]): void };
  }): Promise<void> {
    const gestures = await readGestures(this.session.page).catch(() => null);
    info.annotations.push(
      { type: "contrast failures", description: String(this.failures.length) },
      ...(gestures
        ? [
            {
              type: "gestures",
              description: `${gestures.total} (${gestures.pointer} pointer, ${gestures.keys} keys): ${gestures.log.join(" ")}`
            }
          ]
        : []),
      ...this.notes.map((text) => ({ type: "note", description: text }))
    );
    expect
      .soft(this.failures, "contrast (X12): every visible text and glyph, both themes")
      .toEqual([]);
  }
}
