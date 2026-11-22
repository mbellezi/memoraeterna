import type { ReactNode } from "react";
import type { MessageKey } from "@app/i18n";

import type { DuplicateCandidate, DuplicatePolicy } from "../../../../../shared/ipc";
import type { ComposerDraft, ComposerEvent } from "../Composer";
import type { ComposerDraftValue } from "./draft-store";

/**
 * D46's direct save, between the composer and its panel: the composer gathers the draft and shows
 * what came back, the panel talks to main and decides where the person goes next.
 */

/** ⌘↵ saves and opens the source; ⌘⇧↵ saves and stays for the next note. */
export type SaveIntent = "open" | "another";

export type SaveOutcome =
  /** Saved, and the composer stays (the panel remounts it for the next note). */
  | { status: "saved" }
  /** A similar source exists: nothing was saved; the composer asks what to do. */
  | { status: "duplicate"; candidate: DuplicateCandidate }
  | { status: "failed"; message: MessageKey }
  /** Saved, and the panel moved on (to the source, or to the structure's review). */
  | { status: "left" };

/** What the panel tells the next composer about the previous one (the status line's event). */
export type ComposerNotice =
  | { kind: "saved"; id: string; title: string; note: boolean }
  | { kind: "kept"; id: string; title: string }
  | { kind: "discarded" };

/** The direct-save mode of the composer: everything the panel lends it. */
export interface DirectSave {
  save: (
    draft: ComposerDraft,
    policy: DuplicatePolicy | null,
    intent: SaveIntent
  ) => Promise<SaveOutcome>;
  /** The footer's mode chip ("Ao salvar: Segundo cérebro ▾"), Add's mode. */
  modeChip: ReactNode;
  /** The cost line for the text as it settles (EST), or null when the plan costs nothing. */
  estimate: (content: string) => ReactNode;
  notice?: ComposerNotice | null;
  /** The stored draft the composer opens with (whatever the entry was). */
  restore?: ComposerDraftValue | null;
  /** "Descartar" confirmed: the panel removes the draft and opens an empty composer. */
  onDiscardDraft: () => void;
  onOpenSource?: (sourceItemId: string) => void;
  /** Tests and the screens tool render the discard question in place. */
  portal?: boolean;
  /** Screens only: the status line's event the composer opens with (a paste, the video switch). */
  screenEvent?: ComposerEvent;
}
