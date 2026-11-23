// Step 2 of the layout (§2.2): the children of each parent are ordered by seriation. First the heaviest
// child (ties by id), then repeatedly the unplaced child whose centroid has the highest cosine
// similarity to the last one placed (ties by id). The topic's direct notes ("notas diretas") form one
// pseudo-child that goes last.
import { cosine } from "./centroids.js";
import { compareIds } from "./prng.js";

export function seriate(
  children: readonly string[],
  weightOf: (id: string) => number,
  centroidOf: (id: string) => ArrayLike<number> | undefined
): string[] {
  const left = [...children].sort(compareIds);
  if (left.length <= 1) return left;
  let first = 0;
  for (let i = 1; i < left.length; i += 1) {
    const wi = weightOf(left[i] as string);
    const wf = weightOf(left[first] as string);
    if (wi > wf) first = i;
  }
  const order = [left.splice(first, 1)[0] as string];
  while (left.length > 0) {
    const last = centroidOf(order[order.length - 1] as string);
    let best = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < left.length; i += 1) {
      const centroid = centroidOf(left[i] as string);
      const score = last && centroid ? cosine(last, centroid) : -Infinity;
      // Strictly greater keeps the lower id on a tie (the list is in id order).
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    order.push(left.splice(best, 1)[0] as string);
  }
  return order;
}
