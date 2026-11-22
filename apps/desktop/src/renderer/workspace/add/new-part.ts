/**
 * ⌘⌥N (D47): the most recent container's next part. The recents are pruned first, so a latest book
 * that was deleted is never opened on its "gone" page: the next recent one opens instead, and with
 * none left the status line says so and nothing opens.
 */
export async function openMostRecentPart(actions: {
  /** The recents after a read of each one's source (`pruneRecents`), newest first. */
  prune: () => Promise<ReadonlyArray<{ id: string }>>;
  open: (parentId: string) => void;
  /** No recent container: "Nenhum livro recente: …" on the status line. */
  noRecent: () => void;
}): Promise<void> {
  const [latest] = await actions.prune();
  if (latest) actions.open(latest.id);
  else actions.noRecent();
}
