/**
 * The keyboard cursor of the sigma graph canvas (the Grafo's branch scope): arrows step through its
 * items in order and wrap around, Home and End go to the ends. Moved here from the retired ego
 * graph's model (F6 T212), whose dial now steps with `useChartCursor` (`components/viz`).
 */

/** The key's effect on a cursor: the next index, or null for a key the cursor ignores. */
export function moveEgoCursor(count: number, current: number | null, key: string): number | null {
  if (count === 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const step =
    key === "ArrowRight" || key === "ArrowDown"
      ? 1
      : key === "ArrowLeft" || key === "ArrowUp"
        ? -1
        : 0;
  if (step === 0) return null;
  if (current === null) return step > 0 ? 0 : count - 1;
  return (current + step + count) % count;
}
