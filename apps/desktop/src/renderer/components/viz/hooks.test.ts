import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The primitives' hooks, run by a small hook runtime (the tests have no DOM and no React renderer
 * that runs effects): `useState`, `useEffect`, `useRef` and `useCallback` keep their slots by call
 * order, a state change renders again, and effects run after each render when their dependencies
 * change (T200 review round 5, B2 and B7).
 */
const runtime = vi.hoisted(() => {
  type Effect = { deps: unknown[] | undefined; cleanup: (() => void) | void };
  const state = {
    slots: [] as unknown[],
    effects: [] as Effect[],
    pending: [] as (() => void)[],
    index: 0,
    effectIndex: 0,
    renders: 0,
    dirty: false,
    render: null as null | (() => void)
  };
  const changed = (a: unknown[] | undefined, b: unknown[] | undefined) =>
    a === undefined ||
    b === undefined ||
    a.length !== b.length ||
    a.some((v, i) => !Object.is(v, b[i]));
  const hooks = {
    useState<T>(initial: T | (() => T)) {
      const at = state.index++;
      if (!(at in state.slots))
        state.slots[at] = typeof initial === "function" ? (initial as () => T)() : initial;
      const set = (next: T | ((current: T) => T)) => {
        const value =
          typeof next === "function" ? (next as (current: T) => T)(state.slots[at] as T) : next;
        if (Object.is(value, state.slots[at])) return;
        state.slots[at] = value;
        state.dirty = true;
      };
      return [state.slots[at] as T, set] as const;
    },
    useRef<T>(initial: T) {
      const at = state.index++;
      if (!(at in state.slots)) state.slots[at] = { current: initial };
      return state.slots[at] as { current: T };
    },
    useCallback<T>(fn: T) {
      state.index++;
      return fn;
    },
    useMemo<T>(fn: () => T) {
      state.index++;
      return fn();
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      const at = state.effectIndex++;
      const previous = state.effects[at];
      if (previous && !changed(previous.deps, deps)) return;
      state.pending.push(() => {
        if (previous?.cleanup) previous.cleanup();
        state.effects[at] = { deps, cleanup: effect() };
      });
    }
  };
  return { state, hooks };
});

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, ...runtime.hooks };
});

const { useVizMeasureState, tableMeasure } = await import("./font-metrics");
const { VizAnnouncer } = await import("./announcer");
const { useChartCursor } = await import("./chart-cursor");

/** Renders `hook` until it settles (at most 20 times); returns the last result and the count. */
function mount<T>(hook: () => T) {
  const { state } = runtime;
  Object.assign(state, { slots: [], effects: [], pending: [], renders: 0, dirty: false });
  let result!: T;
  const render = () => {
    state.index = 0;
    state.effectIndex = 0;
    state.renders += 1;
    result = hook();
    const pending = state.pending.splice(0);
    for (const run of pending) run();
  };
  state.render = render;
  const settle = () => {
    render();
    for (let guard = 0; state.dirty && guard < 20; guard += 1) {
      state.dirty = false;
      render();
    }
  };
  settle();
  return {
    get result() {
      return result;
    },
    get renders() {
      return state.renders;
    },
    rerender: settle,
    settle: async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      settle();
    }
  };
}

describe("useVizMeasureState (B2)", () => {
  it("settles once with an inline fallback: no effect loop, one state", async () => {
    // Each render passes a new function, as a card that writes `useVizMeasureState((t, f) => …)`.
    const hook = mount(() => useVizMeasureState((text, font) => tableMeasure(text, font)));
    await hook.settle();
    const settled = hook.renders;
    const first = hook.result;
    for (let i = 0; i < 5; i += 1) hook.rerender();
    await hook.settle();
    expect(hook.result.source).toBe("fallback");
    expect(hook.result).toBe(first);
    // Five rerenders of our own and one settle: no render the hook asked for itself.
    expect(hook.renders).toBe(settled + 6);
  });
});

describe("VizAnnouncer (B7)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const textOf = (element: unknown) => (element as { props: { children: string } }).props.children;

  it("renders empty, fills on the next frame, and speaks a repeated sentence again", () => {
    let announcement: { id: string; text: string } | string | null = { id: "a", text: "Apoia" };
    const hook = mount(() => VizAnnouncer({ announcement }));
    expect(textOf(hook.result)).toBe("");
    vi.advanceTimersByTime(1);
    hook.rerender();
    expect(textOf(hook.result)).toBe("Apoia");
    // The same sentence for a new event: emptied at once, refilled a frame later.
    announcement = { id: "b", text: "Apoia" };
    hook.rerender();
    expect(textOf(hook.result)).toBe("");
    vi.advanceTimersByTime(1);
    hook.rerender();
    expect(textOf(hook.result)).toBe("Apoia");
    // Nothing to say: the region empties.
    announcement = null;
    hook.rerender();
    expect(textOf(hook.result)).toBe("");
  });
});

describe("useChartCursor (B4, B7)", () => {
  const key = (name: string) => {
    let prevented = false;
    return {
      event: { key: name, preventDefault: () => (prevented = true) } as never,
      prevented: () => prevented
    };
  };

  it("steps from the focused mark, focuses where it moves, selects and clears", () => {
    const focused: string[] = [];
    const selected: string[] = [];
    let cleared = 0;
    let selection: string | null = null;
    const hook = mount(() =>
      useChartCursor({
        ids: ["a", "b", "c"],
        onSelect: (id) => selected.push(id),
        onClear: () => (cleared += 1),
        canClear: selection !== null
      })
    );
    for (const id of ["a", "b", "c"])
      hook.result.itemProps(id).ref({ focus: () => focused.push(id) } as unknown as Element);
    // One tab stop: the first mark.
    expect(["a", "b", "c"].map((id) => hook.result.itemProps(id).tabIndex)).toEqual([0, -1, -1]);
    // The cursor sits on "a" but the person focused "b" with the pointer: steps go from "b".
    hook.result.itemProps("b").onFocus();
    hook.rerender();
    hook.result.itemProps("b").onKeyDown(key("ArrowRight").event);
    hook.rerender();
    expect(focused).toEqual(["c"]);
    expect(hook.result.activeId).toBe("c");
    expect(hook.result.itemProps("c").tabIndex).toBe(0);
    const end = key("Home");
    hook.result.itemProps("c").onKeyDown(end.event);
    expect(end.prevented()).toBe(true);
    expect(focused.at(-1)).toBe("a");
    hook.result.itemProps("a").onKeyDown(key("Enter").event);
    expect(selected).toEqual(["a"]);
    // Escape with nothing to clear is not the chart's: it is left to the panel or the zoom.
    const idle = key("Escape");
    hook.result.itemProps("a").onKeyDown(idle.event);
    expect(idle.prevented()).toBe(false);
    expect(cleared).toBe(0);
    selection = "a";
    hook.rerender();
    const clear = key("Escape");
    hook.result.itemProps("a").onKeyDown(clear.event);
    expect(clear.prevented()).toBe(true);
    expect(cleared).toBe(1);
    // Another key is not the cursor's either.
    const other = key("x");
    hook.result.itemProps("a").onKeyDown(other.event);
    expect(other.prevented()).toBe(false);
  });
});
