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

/**
 * Puts the focus on the new part's row of its container's page once the page draws it: the page
 * marks each part's row `data-part-row="<id>"` (T240's list). Tries for `timeoutMs`; a page that
 * draws no such row keeps the focus where it put it: the book's panel frame, which focuses itself on
 * its new address (`part-landing.dom.test.tsx`). Until T240 draws the rows this is a seam: the
 * assertion that the focus reaches the row in the app belongs to T240.
 */
export function focusPartRow(
  partId: string,
  timeoutMs = 2000,
  root: () => ParentNode | null = () => globalThis.document ?? null
): void {
  // A source id is a UUID: nothing in it needs escaping in a selector.
  if (!/^[0-9a-f-]+$/iu.test(partId)) return;
  const started = Date.now();
  const attempt = () => {
    const row = root()?.querySelector<HTMLElement>(`[data-part-row="${partId}"]`);
    if (row) {
      row.focus({ preventScroll: false });
      return;
    }
    if (Date.now() - started < timeoutMs) globalThis.setTimeout(attempt, 50);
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
