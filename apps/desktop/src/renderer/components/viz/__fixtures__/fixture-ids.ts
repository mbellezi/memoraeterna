/**
 * Stable object ids for the viz fixtures' adapters: the same name gives the same id, in every set
 * and every run (never random, never a clock). The harness's fixtures (`scripts/screens/fixtures/`)
 * name topics and blocks by text; the contracts want UUIDs.
 */
function fnv1a(text: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
}

const hex = (value: number, digits: number): string =>
  (value >>> 0).toString(16).padStart(8, "0").slice(-digits).padStart(digits, "0");

/** `00000000-0000-4000-8000-<12 hex digits>` from a name. */
export function nameId(name: string): string {
  return `00000000-0000-4000-8000-${hex(fnv1a(name, 0x811c9dc5), 8)}${hex(fnv1a(name, 0x01000193) & 0xffff, 4)}`;
}

/** The id of a topic named by the chain of names from its area down: one id for one path. */
export function topicIdOfPath(path: readonly string[]): string {
  return nameId(`topic:${path.join(" > ")}`);
}

/** A numbered id, for ids the harness already numbers (`fixtureId` of the harness): the same digits. */
export function numberedId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}
