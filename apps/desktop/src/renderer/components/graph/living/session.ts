import { livingSceneConfig as config } from "./scene-config";
import type { LivingMode } from "./types";

/**
 * The places a library's notes came to rest in, per mode, for as long as the renderer lives: a lens
 * opened again, or a switch back to a mode already seen, starts at rest (`start: "rest"`) instead of
 * settling again. Bounded: the least recently used layout leaves first. Presentation state only.
 */
const layouts = new Map<string, Float32Array>();

const keyOf = (dataKey: string, mode: LivingMode, count: number) =>
  `${dataKey}\u0000${mode}\u0000${count}`;

export function rememberLayout(dataKey: string, mode: LivingMode, positions: Float32Array): void {
  const key = keyOf(dataKey, mode, positions.length / 3);
  layouts.delete(key);
  layouts.set(key, positions.slice());
  while (layouts.size > config.sessionLayouts) layouts.delete(layouts.keys().next().value!);
}

/** A copy of the remembered layout, or null. */
export function recallLayout(
  dataKey: string,
  mode: LivingMode,
  count: number
): Float32Array | null {
  const key = keyOf(dataKey, mode, count);
  const found = layouts.get(key);
  if (!found) return null;
  layouts.delete(key);
  layouts.set(key, found);
  return found.slice();
}

export function forgetLayouts(): void {
  layouts.clear();
}
