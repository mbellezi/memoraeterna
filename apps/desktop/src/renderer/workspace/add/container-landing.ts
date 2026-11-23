/**
 * The container entry's landing (D47, frame 1b; T242): "Criar livro" opens the new book on its
 * Capítulos tab, and the focus goes to "Escrever capítulo 1". The composer marks the id it created;
 * the parts tab of that container takes the mark once, when its write button is on the page. One
 * mark at a time: a newer creation replaces an older one never landed on.
 */
let pending: string | null = null;

export function markContainerLanding(containerId: string): void {
  pending = containerId.toLowerCase();
}

/** Whether this container was just created by the entry; true once, then the mark is gone. */
export function takeContainerLanding(containerId: string): boolean {
  if (pending === null || pending !== containerId.toLowerCase()) return false;
  pending = null;
  return true;
}
