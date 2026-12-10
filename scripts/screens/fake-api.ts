/**
 * A fake `window.app` for the screens tool, one per mode. It runs inside the fixture bundle (a
 * browser), so it imports nothing.
 *
 * - loading: every call stays pending, so a surface shows what it shows while it waits; a screen
 *   module whose loading is part of the surface (a sheet that reads after its page is there) lists
 *   the calls that answer in `fixtures.loading` (the fourth argument) and only the others wait;
 * - error: every call rejects, so a surface shows its failure and its way back; a screen module that
 *   needs part of the surface to load first lists those calls in `fixtures.error` (the third
 *   argument) and only the others reject;
 * - empty and success: a call is answered from the screen module's fixtures, keyed by the call path
 *   (`"inbox.list"`, or `"onAppEvent"` at the top level). A fixture is a value or a function of the
 *   call's arguments. A call with no fixture rejects and is listed in `missing`, so the check names
 *   a surface whose fixtures do not cover what it asks.
 *
 * Subscriptions (`subscribe…` and `on…`) are no-ops in every mode: they return an unsubscribe
 * function and never deliver an event.
 */
export type FakeMode = "loading" | "empty" | "error" | "success";

export interface FakeCall {
  readonly path: string;
  readonly args: readonly unknown[];
}

export interface FakeApi {
  /** The object to install as `window.app`. */
  readonly app: unknown;
  readonly calls: FakeCall[];
  /** Call paths that a success or empty surface made without a fixture to answer them. */
  missing(): string[];
}

export const isSubscription = (name: string): boolean => /^(subscribe|on)[A-Z]/u.test(name);

const never = (): Promise<never> => new Promise<never>(() => undefined);

interface HueTopic {
  id: string;
  parentId: string | null;
  depth?: number;
}

/**
 * The hue map of a screen's fixture tree, by the rule of `topics.hues` (`topicHueOf` in the db
 * package): `rank` is a topic's place among its siblings in the order the fixture lists them (its
 * order of creation); a first-level topic (its parent not among the topics: the root) takes
 * `rank % 6`, a deeper one `(parent's hue + 1 + rank % 5) % 6`, so a child never shares its parent's
 * hue. The topics are the ones of the screen's `topics.shape` (the root left out) and
 * `relations.branch` fixtures. A `relations.library` fixture (the Grafo's whole-library views, F7)
 * carries each topic's hue as the read answers it: its topics keep their own, after the others.
 */
export function fixtureHues(
  fixtures: Readonly<Record<string, unknown>>
): Array<{ topicId: string; hue: number }> {
  const read = (path: string): unknown => {
    const fixture = fixtures[path];
    try {
      return typeof fixture === "function" ? (fixture as () => unknown)() : fixture;
    } catch {
      return null;
    }
  };
  const listed = (value: unknown, key: string): HueTopic[] => {
    const list = (value as Record<string, unknown> | null)?.[key];
    return Array.isArray(list) ? (list as HueTopic[]) : [];
  };
  const seen = new Map<string, { parentId: string; rank: number }>();
  const order: string[] = [];
  const counts = new Map<string | null, number>();
  for (const topic of [
    ...listed(read("topics.shape"), "nodes").filter((node) => node.depth !== 0),
    ...listed(read("relations.branch"), "topics")
  ]) {
    if (typeof topic?.id !== "string" || topic.parentId === null || seen.has(topic.id)) continue;
    const rank = counts.get(topic.parentId) ?? 0;
    counts.set(topic.parentId, rank + 1);
    seen.set(topic.id, { parentId: topic.parentId, rank });
    order.push(topic.id);
  }
  const hueById = new Map<string, number>();
  const hueOf = (id: string, depth = 0): number => {
    const known = hueById.get(id);
    if (known !== undefined) return known;
    const { parentId, rank } = seen.get(id)!;
    const hue =
      seen.has(parentId) && depth < seen.size
        ? (hueOf(parentId, depth + 1) + 1 + (rank % 5)) % 6
        : rank % 6;
    hueById.set(id, hue);
    return hue;
  };
  const hues = order.map((id) => ({ topicId: id, hue: hueOf(id) }));
  for (const topic of listed(read("relations.library"), "topics") as (HueTopic & {
    hue?: unknown;
  })[])
    if (
      typeof topic?.id === "string" &&
      typeof topic.hue === "number" &&
      !seen.has(topic.id) &&
      !hues.some((known) => known.topicId === topic.id)
    )
      hues.push({ topicId: topic.id, hue: topic.hue });
  return hues;
}

export function createFakeApi(
  mode: FakeMode,
  fixtures: Readonly<Record<string, unknown>> = {},
  errorFixtures: Readonly<Record<string, unknown>> = {},
  loadingFixtures: Readonly<Record<string, unknown>> = {}
): FakeApi {
  const calls: FakeCall[] = [];
  const missing = new Set<string>();

  const answer = (path: string, args: unknown[]): unknown => {
    calls.push({ path, args });
    // `topics.hues` (T233 round 3, finding 1) is answered for every screen that does not give it,
    // by the main process's rule over the screen's own fixture tree, so every lens of a screen
    // paints a topic in one hue.
    if (path === "topics.hues" && (mode === "empty" || mode === "success"))
      if (!Object.hasOwn(fixtures, path)) return Promise.resolve(fixtureHues(fixtures));
    if (mode === "loading" && !Object.hasOwn(loadingFixtures, path)) return never();
    if (mode === "error" && !Object.hasOwn(errorFixtures, path))
      return Promise.reject(new Error(`fake window.app: ${path} fails`));
    if (mode !== "error" && mode !== "loading" && !Object.hasOwn(fixtures, path)) {
      missing.add(path);
      return Promise.reject(new Error(`fake window.app: no fixture for ${path}`));
    }
    const fixture = (
      mode === "error" ? errorFixtures : mode === "loading" ? loadingFixtures : fixtures
    )[path];
    try {
      return Promise.resolve(typeof fixture === "function" ? fixture(...args) : fixture);
    } catch (error) {
      return Promise.reject(error);
    }
  };

  const node = (path: string): unknown =>
    new Proxy(function fakeCall() {}, {
      get(_target, key) {
        // Never thenable, never a symbol lookup: `await window.app.topics` must not hang.
        if (typeof key !== "string" || key === "then" || key === "toJSON") return undefined;
        return node(path === "" ? key : `${path}.${key}`);
      },
      apply(_target, _this, args: unknown[]) {
        const name = path.slice(path.lastIndexOf(".") + 1);
        if (isSubscription(name)) {
          calls.push({ path, args });
          return () => undefined;
        }
        return answer(path, args);
      }
    });

  return { app: node(""), calls, missing: () => [...missing].sort() };
}
