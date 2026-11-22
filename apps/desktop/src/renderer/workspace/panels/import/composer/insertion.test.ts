import { afterEach, describe, expect, it, vi } from "vitest";

import { editorInsertion } from "./insertion";

function field(value: string) {
  return {
    value,
    selection: [0, 0] as [number, number],
    focus: vi.fn(),
    setSelectionRange(start: number, end: number) {
      this.selection = [start, end];
    }
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the insertion helper", () => {
  it("edits through the browser's insertText command, so the field's own undo keeps the step", () => {
    const target = field("a b c");
    const execCommand = vi.fn((command: string, _ui: boolean, text?: string) => {
      expect(command).toBe("insertText");
      const [start, end] = target.selection;
      target.value = `${target.value.slice(0, start)}${text}${target.value.slice(end)}`;
      return true;
    });
    vi.stubGlobal("document", { execCommand });
    const fallback = vi.fn();
    const applied = editorInsertion.apply(
      target as unknown as HTMLTextAreaElement,
      { start: 2, end: 3, text: "**b**", selectStart: 4, selectEnd: 5 },
      fallback
    );
    expect(applied).toBe("native");
    expect(target.value).toBe("a **b** c");
    expect(target.selection).toEqual([4, 5]);
    expect(fallback).not.toHaveBeenCalled();
  });

  it("deletes a range with the delete command", () => {
    const target = field("- ");
    const execCommand = vi.fn(() => true);
    vi.stubGlobal("document", { execCommand });
    editorInsertion.apply(
      target as unknown as HTMLTextAreaElement,
      { start: 0, end: 2, text: "" },
      vi.fn()
    );
    expect(execCommand).toHaveBeenCalledWith("delete", false, undefined);
  });

  it("hands the next value to the component where the command does not exist", () => {
    vi.stubGlobal("document", {});
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
    const target = field("um");
    const fallback = vi.fn();
    expect(
      editorInsertion.apply(
        target as unknown as HTMLTextAreaElement,
        { start: 2, end: 2, text: "\n- " },
        fallback
      )
    ).toBe("fallback");
    expect(fallback).toHaveBeenCalledWith("um\n- ");
    expect(target.selection).toEqual([5, 5]);
  });
});
