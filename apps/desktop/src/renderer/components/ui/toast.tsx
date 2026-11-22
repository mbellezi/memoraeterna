import { useCallback, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info, X } from "lucide-react";
import { cn } from "../../lib/cn";
import { SolidCheck, SolidTriangle } from "./solid-glyphs";

export type ToastTone = "success" | "error" | "info";

export interface ToastItem {
  id: number;
  text: string;
  tone: ToastTone;
}

export const maxVisibleToasts = 4;
export const toastAutoDismissMs = 4_000;

export function addToast(toasts: ToastItem[], toast: ToastItem): ToastItem[] {
  return [...toasts, toast].slice(-maxVisibleToasts);
}

export function removeToast(toasts: ToastItem[], id: number): ToastItem[] {
  return toasts.filter((toast) => toast.id !== id);
}

export interface ToastController {
  toasts: ToastItem[];
  push: (text: string, tone?: ToastTone) => void;
  dismiss: (id: number) => void;
}

export function useToasts(): ToastController {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => removeToast(current, id));
  }, []);

  const push = useCallback(
    (text: string, tone: ToastTone = "info") => {
      const id = nextIdRef.current;
      nextIdRef.current += 1;
      setToasts((current) => addToast(current, { id, text, tone }));
      setTimeout(() => dismiss(id), toastAutoDismissMs);
    },
    [dismiss]
  );

  return { toasts, push, dismiss };
}

/**
 * A toast says its tone by a glyph the shape of which differs (the solid check, the solid triangle, the
 * outlined "i") and its hue on that glyph alone; the surface, the boundary and the words are the same
 * tokens for all three, so no tone leans on colour and none is a tinted slab behind text.
 */
const toneGlyphs: Record<ToastTone, ReactNode> = {
  success: <SolidCheck className="mt-0.5 text-success" />,
  error: <SolidTriangle className="mt-0.5 text-danger" />,
  info: <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
};

/** One toast, in the flow (the viewport stacks these; the gallery draws one per tone). */
export function ToastCard({
  toast,
  dismissLabel,
  onDismiss,
  announce = true
}: {
  toast: ToastItem;
  dismissLabel: string;
  onDismiss: (id: number) => void;
  /** A live toast is announced (`alert` for an error, `status` otherwise); a drawn sample is not. */
  announce?: boolean;
}) {
  return (
    <div
      {...(announce ? { role: toast.tone === "error" ? "alert" : "status" } : {})}
      className="motion-toast-in pointer-events-auto flex items-start gap-3 rounded-xl border border-border-strong bg-surface p-3 text-foreground [box-shadow:var(--shadow-pop)]"
    >
      {toneGlyphs[toast.tone]}
      <p className="min-w-0 flex-1 text-sm leading-5 [text-wrap:pretty]">{toast.text}</p>
      <button
        type="button"
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-md text-secondary-foreground transition-colors",
          "hover:bg-surface-hover hover:text-foreground",
          "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-accent"
        )}
        aria-label={dismissLabel}
        title={dismissLabel}
        onClick={() => onDismiss(toast.id)}
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastViewport({
  toasts,
  dismissLabel,
  onDismiss
}: {
  toasts: ToastItem[];
  dismissLabel: string;
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  const viewport = (
    <div
      data-toast-viewport
      className="pointer-events-none fixed bottom-4 right-4 z-[60] grid w-80 gap-2"
    >
      {toasts.map((toast) => (
        <ToastCard key={toast.id} toast={toast} dismissLabel={dismissLabel} onDismiss={onDismiss} />
      ))}
    </div>
  );
  // A child of the document body, not of the app root: a full-window layer makes the whole app inert
  // and its toasts, drawn over it, must keep a live dismiss button (FULLW). The page registry leaves
  // `[data-toast-viewport]` out of what it makes inert.
  return typeof document === "undefined" ? viewport : createPortal(viewport, document.body);
}
