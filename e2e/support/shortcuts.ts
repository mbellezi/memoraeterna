// The application's shortcuts in a journey (F5 T154). Cmd-1..5, Cmd-,, Cmd-K, Cmd-N, Cmd-W, Cmd-\ and
// the other workspace accelerators are items of the native application menu (`M/application-menu.ts`):
// on macOS the menu runs them after the page has seen the key, and a key that Playwright injects with
// the DevTools protocol never reaches the menu, so `page.keyboard.press("Meta+K")` opens nothing.
// `pressShortcut` therefore does both halves of a real key press: the key reaches the page (a
// trusted keydown, which the gesture counter counts as the gesture it is) and the menu item that owns
// the accelerator is clicked in main, exactly as the menu would on that key.
//
// Cmd-[ and Cmd-] are not menu keys either: main reads them in `before-input-event`, takes them from
// the page and sends the direction to the renderer (`M/index.ts`, `M/window-navigation.ts`); the
// renderer has no keydown handler of its own for them. A key Playwright injects did not reach
// `before-input-event` (J3, run 20261118T023651Z-try1: Cmd-[ left the panel's history where it was),
// so `pressHistoryKey` runs main's own handler with the input a real press gives it. The page sees
// no key, as with a real press, which main takes before the page.
//
// The other keys (Cmd-Y; Space; Escape; the arrows) are pressed as keys only.
import type { ElectronApplication, Page } from "@playwright/test";

/** The menu accelerators of the workspace, in Electron's spelling. */
export const menuAccelerators: readonly string[] = [
  "CmdOrCtrl+1",
  "CmdOrCtrl+2",
  "CmdOrCtrl+3",
  "CmdOrCtrl+4",
  "CmdOrCtrl+5",
  "CmdOrCtrl+,",
  "CmdOrCtrl+K",
  "CmdOrCtrl+N",
  "CmdOrCtrl+W",
  "CmdOrCtrl+\\",
  "CmdOrCtrl+Shift+\\",
  "CmdOrCtrl+Shift+F",
  "CmdOrCtrl+Shift+T"
];

/** Playwright's `Meta+K` as Electron's `CmdOrCtrl+K`; a letter is upper case, as the menu spells it. */
export function acceleratorOf(combo: string): string {
  // The `+` key ends the combination with a second `+`: "Meta++".
  const plus = combo.endsWith("++");
  const parts = (plus ? combo.slice(0, -2) : combo).split("+");
  const key = plus ? "+" : (parts.pop() ?? "");
  const modifiers = parts.map((part) =>
    part === "Meta" || part === "Control" ? "CmdOrCtrl" : part
  );
  return [...modifiers, key.length === 1 ? key.toUpperCase() : key].join("+");
}

/** Whether the combination is an accelerator of the application menu. */
export function isMenuShortcut(combo: string): boolean {
  return menuAccelerators.includes(acceleratorOf(combo));
}

/** Clicks the menu item that owns `accelerator`; false when the menu has none. */
async function clickMenuItem(electronApp: ElectronApplication, accelerator: string) {
  return electronApp.evaluate(({ BrowserWindow, Menu }, wanted) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | null => {
      for (const item of items) {
        if (String(item.accelerator ?? "") === wanted) return item;
        const inner = item.submenu ? find(item.submenu.items) : null;
        if (inner) return inner;
      }
      return null;
    };
    const item = find(Menu.getApplicationMenu()?.items ?? []);
    if (!item) return false;
    const window = BrowserWindow.getAllWindows()[0];
    item.click({ triggeredByAccelerator: true } as never, window, window?.webContents);
    return true;
  }, accelerator);
}

/**
 * Presses `combo` (Playwright's spelling: `Meta+K`, `Meta+,`, `Meta+Shift+T`). A menu shortcut also
 * clicks its menu item, so the workspace acts on it; the page sees the key either way.
 */
export async function pressShortcut(
  session: { electronApp: ElectronApplication; page: Page },
  combo: string
): Promise<void> {
  await session.page.keyboard.press(combo);
  if (!isMenuShortcut(combo)) return;
  const accelerator = acceleratorOf(combo);
  if (!(await clickMenuItem(session.electronApp, accelerator)))
    throw new Error(`The application menu has no item for ${accelerator}`);
}

/**
 * Whether `combo` is Cmd-Shift-Backslash, which TOGGLES the context panel. The panel starts shown (D8: docked from
 * 1280 px, a 40 px strip below) on a profile with no stored choice and hidden on one whose stored choice says so, so a
 * step that wants it shown reads the state first (`contextPanelHidden`) and presses only when it is hidden.
 */
export function isContextToggle(combo: string): boolean {
  return acceleratorOf(combo.replace(/^ControlOrMeta\+/u, "Meta+")) === "CmdOrCtrl+Shift+\\";
}

/** Whether the context panel is hidden now (its frame's `hidden`; a page that has none reads as hidden). */
export async function contextPanelHidden(page: Page): Promise<boolean> {
  return page
    .locator('[data-surface="context-panel"]')
    .evaluate((node) => node.hasAttribute("hidden"))
    .catch(() => true);
}

/** The two history chords main reads before the page (design record §8 rule 6). */
export type HistoryCombo = "Meta+[" | "Meta+]";

/** What Electron's `before-input-event` hands main on a real press of `combo` on `platform`. */
export function historyKeyInput(combo: HistoryCombo, platform: string) {
  const mac = platform === "darwin";
  const back = combo === "Meta+[";
  return {
    type: "keyDown",
    key: back ? "[" : "]",
    code: back ? "BracketLeft" : "BracketRight",
    shift: false,
    control: !mac,
    alt: false,
    meta: mac,
    isAutoRepeat: false
  };
}

/**
 * Presses Cmd-[ or Cmd-] as main receives it: its `before-input-event` handler runs with the input of
 * a real press and must take the key (prevent its default), or the press is an error.
 */
export async function pressHistoryKey(
  session: { electronApp: ElectronApplication },
  combo: HistoryCombo
): Promise<void> {
  const platform = await session.electronApp.evaluate(() => process.platform);
  const taken = await session.electronApp.evaluate(
    ({ BrowserWindow }, { wanted, input }) => {
      // The window whose contents main listens to (the main window registers the handler).
      const window = BrowserWindow.getAllWindows().find(
        (each) => each.webContents.listenerCount("before-input-event") > 0
      );
      if (!window) throw new Error(`No window reads ${wanted} in before-input-event`);
      let prevented = false;
      const event = {
        preventDefault: () => {
          prevented = true;
        }
      };
      window.webContents.emit("before-input-event", event, input);
      return prevented;
    },
    { wanted: combo, input: historyKeyInput(combo, platform) }
  );
  if (!taken) throw new Error(`Main did not take ${combo} in before-input-event`);
}
