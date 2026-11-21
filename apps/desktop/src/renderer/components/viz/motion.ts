import { useEffect, useState } from "react";

/**
 * How charts move (F6 T200, D17; design §4.4): 160 ms ease-out for open and close, a scope change
 * and a selection (the Map's zoom constant, `RelationsCanvas.tsx`), no physics settle, labels never
 * move after rest, and nothing at all under reduced motion: the end state at once. Captures are
 * taken at rest. The easing is the `--ease-out` token; the duration is a chart constant (the
 * `--motion-*` tokens are the interface's 120/200/240 ms steps).
 */
export const vizMotion = {
  durationMs: 160,
  easing: "var(--ease-out)",
  /** The same curve for code that cannot read a token (a canvas tween): `--ease-out`'s value. */
  easingPoints: [0.2, 0, 0, 1] as const
} as const;

const reducedQuery = "(prefers-reduced-motion: reduce)";

/** Whether the person asked for reduced motion (false where there is no window, as in tests). */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(reducedQuery).matches
    : false;
}

/** The duration of a chart transition: 160 ms, or 0 under reduced motion. */
export function vizDuration(reduced: boolean): number {
  return reduced ? 0 : vizMotion.durationMs;
}

/** A CSS `transition` for the given properties, or "none" under reduced motion. */
export function vizTransition(properties: readonly string[], reduced: boolean): string {
  if (reduced || properties.length === 0) return "none";
  return properties
    .map((property) => `${property} ${vizMotion.durationMs}ms ${vizMotion.easing}`)
    .join(", ");
}

/** The ease-out curve at t in [0, 1] (cubic Bézier 0.2, 0, 0, 1), for a canvas tween. */
export function vizEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const [x1, y1, x2, y2] = vizMotion.easingPoints;
  const bezier = (a: number, b: number, u: number) =>
    3 * a * u * (1 - u) ** 2 + 3 * b * u ** 2 * (1 - u) + u ** 3;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 30; step += 1) {
    const mid = (low + high) / 2;
    if (bezier(x1, x2, mid) < t) low = mid;
    else high = mid;
  }
  return bezier(y1, y2, (low + high) / 2);
}

/** Reduced motion, live: follows the system setting while the chart is mounted. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(reducedQuery);
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}
