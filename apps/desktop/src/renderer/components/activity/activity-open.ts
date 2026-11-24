/**
 * The typed way to open the Activity drawer from a place that is not its pill ("Ver todas" and
 * "Por quê?" in Home's Jardineiro column). The shell's `ActivityHost` is the one listener while it
 * is mounted; a caller never reaches into the pill's markup, so renaming the pill or its attributes
 * cannot silently break the two links.
 */
const listeners = new Set<() => void>();

/** The host listens for the requests; the returned function stops it. */
export function subscribeOpenActivity(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether a shell hosts an Activity now: a link to it is drawn only where it can open it (T243). */
export function activityHosted(): boolean {
  return listeners.size > 0;
}

/**
 * Asks the drawer to open. False where no shell hosts an Activity, so a caller can tell nothing
 * listened; an open drawer stays open, and a full-window layer keeps it closed (the host decides).
 */
export function openActivity(): boolean {
  if (listeners.size === 0) return false;
  for (const listener of [...listeners]) listener();
  return true;
}
