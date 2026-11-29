import type { ReactNode } from "react";
import type { MessageKey } from "@app/i18n";

import type { DuplicateCandidate, DuplicatePolicy } from "../../../../../shared/ipc";
import type { ComposerDraft, ComposerEvent } from "../Composer";
import type { ComposerDraftValue } from "./draft-store";
import type { PartContext } from "./part-context";
import type { SiblingPart } from "./part-rules";

/**
 * A part composer's panel (D47, T239): what the import host lends the panel when the address is
 * `import?parent=<id>`. The panel saves the part as any composer does; where the person goes next
 * is the host's.
 */
export interface PartPanel {
  context: PartContext;
  /** ⌘⇧↵ saved a part: the next part's context (the number advanced, the first page after it). */
  advance: (saved: SiblingPart & { lastPage: string | null }) => void;
  /**
   * ⌘↵ saved a part: back to its container, the new row focused and the save announced. `panelId`
   * is the composer's panel as it was when the save started (the focus was in it then; by the time
   * the save comes back it may be anywhere).
   */
  onSaved: (partId: string, announcement: string, panelId?: string | null) => void;
  onOpenSibling?: (id: string) => void;
  /** "Usar" on the language offer: one `editSource` of the container; true when it went through. */
  onUseLanguage?: (language: string) => Promise<boolean>;
}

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
  | { kind: "discarded" }
  /** A part saved by ⌘⇧↵ "Salvar e escrever o próximo" (D47): "Capítulo 8 salvo · Abrir". */
  | { kind: "partSaved"; id: string; number: string | null; title: string };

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
  /**
   * The manual draft this composer writes under (F7: one per new source, `manual:<uuid>`); a part
   * composer's is its container's. Absent: T239's one key, `none`.
   */
  draftKey?: string;
  /** "Salvar rascunho" (F7): the draft was just kept; the panel leaves it for the lists. */
  onKeepDraft?: () => void;
  /** Lends the panel the draft's `settle` for its own leave question (null when the composer goes). */
  onDraftControl?: (control: { settle: () => void } | null) => void;
  /** A kept manual draft chosen on the entry's list (F7): the panel opens it in this composer's place. */
  onContinueDraft?: (key: string) => void;
  onOpenSource?: (sourceItemId: string) => void;
  /** Tests and the screens tool render the discard question in place. */
  portal?: boolean;
  /** Screens only: the status line's event the composer opens with (a paste, the video switch). */
  screenEvent?: ComposerEvent;
}
