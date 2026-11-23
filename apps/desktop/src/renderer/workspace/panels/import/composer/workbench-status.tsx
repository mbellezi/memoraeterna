import { useEffect, useSyncExternalStore } from "react";
import { Info } from "lucide-react";

/**
 * The repeated act's words outside a composer (D47): the live announcement after ⌘↵ ("Capítulo 8
 * salvo. Gerando notas.", read by a screen reader while the book's page takes the panel) and the
 * status line ⌘⌥N leaves when there is no recent container ("Nenhum livro recente: …", frame 4c),
 * at the foot of the workspace, with nothing opened. One store, so the app mounts one region.
 */

export interface WorkbenchStatusState {
  /** The polite announcement; the counter makes the same words heard twice. */
  announcement: { text: string; serial: number } | null;
  /** The visible status line, or null. */
  line: { text: string; serial: number } | null;
}

/** How long the visible line stays before it goes by itself. */
export const workbenchStatusLineMs = 8000;

let state: WorkbenchStatusState = { announcement: null, line: null };
let serial = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};

export const workbenchStatus = {
  get: (): WorkbenchStatusState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Said once by the polite live region (a save and a run start are its only announcements). */
  announce(text: string): void {
    serial += 1;
    state = { ...state, announcement: { text, serial } };
    emit();
  },
  /** Shown at the workspace's foot until it times out or another line replaces it. */
  show(text: string): void {
    serial += 1;
    state = { ...state, line: { text, serial } };
    emit();
  },
  dismiss(): void {
    if (!state.line) return;
    state = { ...state, line: null };
    emit();
  },
  reset(): void {
    state = { announcement: null, line: null };
    emit();
  }
};

/** A layer the person opens over the page: the focus inside it belongs to it. */
const openLayer = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';

/** A field the person types in. */
const typingField = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/**
 * Whether the focus is the person's just now: inside an open menu, dialog or list box, on the
 * trigger holding one open, or in a field they type in (the composer's text while it is still on
 * the page, or a composer opened since).
 */
export function focusIsTheirs(active: Element | null): boolean {
  if (!active || typeof active.closest !== "function") return false;
  if (active.closest(openLayer) || active.matches(typingField)) return true;
  return active.getAttribute("aria-expanded") === "true" && active.hasAttribute("aria-haspopup");
}

/**
 * Puts the focus on the new part's row of its container's page once the page draws it: the page
 * marks each part's row `data-part-row="<id>"` (T240's list). The row is looked for inside the
 * panel the composer was in (`panelId`, its `data-panel-id`: ⌘↵ replaces that panel's address and
 * keeps its id). When the book is already open in another panel the stack focuses that one instead,
 * so after the first half of `timeoutMs` a row in any panel that is not hidden is taken. An attempt
 * succeeds only when the row holds the focus; until then it tries again. A page that draws no such
 * row keeps the focus where it put it: the book's panel frame (`part-landing.dom.test.tsx`). While
 * the focus is the person's (`focusIsTheirs`: a menu, a dialog or a list box they opened, or a field
 * they type in) an attempt leaves it there, since moving it would close what they opened, and the
 * next attempt looks again: once the layer closes within `timeoutMs`, the row takes the focus.
 */
export function focusPartRow(
  partId: string,
  timeoutMs = 2000,
  root: () => ParentNode | null = () => globalThis.document ?? null,
  panelId: string | null = null
): void {
  // A source id is a UUID: nothing in it needs escaping in a selector, nor in a panel id.
  if (!/^[0-9a-f-]+$/iu.test(partId)) return;
  const panel = panelId && /^[\w-]+$/u.test(panelId) ? panelId : null;
  const selector = `[data-part-row="${partId}"]`;
  const started = Date.now();
  const find = (late: boolean): HTMLElement | null => {
    const scope = root();
    if (!scope) return null;
    const own = panel
      ? scope.querySelector<HTMLElement>(`[data-panel-id="${panel}"] ${selector}`)
      : null;
    if (own && !own.closest("[hidden]")) return own;
    if (panel && !late) return null;
    for (const row of scope.querySelectorAll<HTMLElement>(selector))
      if (!row.closest("[hidden]")) return row;
    return null;
  };
  const attempt = () => {
    const elapsed = Date.now() - started;
    const theirs = focusIsTheirs(globalThis.document?.activeElement ?? null);
    const row = theirs ? null : find(elapsed >= timeoutMs / 2);
    if (row) {
      row.focus({ preventScroll: false });
      if (row.ownerDocument.activeElement === row) return;
    }
    if (elapsed < timeoutMs) globalThis.setTimeout(attempt, 50);
  };
  attempt();
}

/** The app's one region for those words: a polite live region and, when there is one, the line. */
export function WorkbenchStatus({ label }: { label: string }) {
  const current = useSyncExternalStore(
    workbenchStatus.subscribe,
    workbenchStatus.get,
    workbenchStatus.get
  );
  const line = current.line;
  useEffect(() => {
    if (!line) return undefined;
    const timer = setTimeout(() => workbenchStatus.dismiss(), workbenchStatusLineMs);
    return () => clearTimeout(timer);
  }, [line]);
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only" data-workbench-announcement="">
        {current.announcement ? (
          <span key={current.announcement.serial}>{current.announcement.text}</span>
        ) : null}
      </p>
      {line ? (
        // A status row across the workspace's foot (frame 4c), in the composer's status row's
        // look, gone after a few seconds: nothing opened, so nothing else says why.
        <div
          role="status"
          aria-label={label}
          data-workbench-status=""
          className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background px-4 py-2 text-sm text-foreground"
        >
          <p className="m-0 flex min-w-0 items-start gap-2 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-accent">
            <Info aria-hidden="true" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{line.text}</span>
          </p>
        </div>
      ) : null}
    </>
  );
}
