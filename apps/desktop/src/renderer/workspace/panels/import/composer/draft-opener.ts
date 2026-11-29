/**
 * F7: where a kept manual draft is continued from outside its window (the Library's drafts). The app
 * registers the one opener (its composer focused when open, else opened beside Explore's focused
 * panel: `draftEntryActions`); a list calls `openManualDraft` with the draft's address value.
 */
let opener: ((param: string) => void) | null = null;

/** The app's opener; the returned function removes it. */
export function setDraftOpener(next: (param: string) => void): () => void {
  opener = next;
  return () => {
    if (opener === next) opener = null;
  };
}

/** Opens the composer of a kept manual draft; false with no opener (a screen, a test). */
export function openManualDraft(param: string): boolean {
  if (!opener) return false;
  opener(param);
  return true;
}
