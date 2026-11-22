import { describe, expect, it } from "vitest";

import {
  reduce,
  defaultWorkspace,
  type WorkspaceAction,
  type WorkspaceState
} from "../../../state";
import { composerEntryActions, isComposerAddress, openComposerPanel } from "./composer-entry";

const sourceId = "00000000-0000-4000-8000-000000000042";
const run = (state: WorkspaceState, actions: readonly WorkspaceAction[]) =>
  actions.reduce((current, action) => reduce(current, action), state);
const top = (state: WorkspaceState) => {
  const stack = state.stacks[state.destination as "explore"];
  const panel = stack.panels[stack.focus]!;
  return panel.history[panel.index];
};

describe("D46's one-composer predicate", () => {
  it("counts a new import (the composer or its start page) and never a source's edit", () => {
    expect(isComposerAddress("memora://import")).toBe(true);
    expect(isComposerAddress("memora://import?kind=PersonalNote")).toBe(true);
    expect(isComposerAddress(`memora://import?source=${sourceId}`)).toBe(false);
    expect(isComposerAddress(undefined)).toBe(false);
  });

  it("opens the composer on the entry's kind beside Explore's focused panel when none is open", () => {
    const start = defaultWorkspace("2026-11-22");
    expect(openComposerPanel(start)).toBeNull();
    const entry = composerEntryActions(start, "WebArticle");
    expect(entry.reused).toBe(false);
    const after = run(start, entry.actions);
    expect(after.destination).toBe("explore");
    expect(top(after)).toBe("memora://import?kind=WebArticle");
  });

  it("focuses the open composer in any destination instead of opening a second one", () => {
    const opened = run(
      defaultWorkspace("2026-11-22"),
      composerEntryActions(defaultWorkspace("2026-11-22"), "PersonalNote").actions
    );
    const elsewhere = reduce(opened, { type: "go", destination: "library" });
    const entry = composerEntryActions(elsewhere, "WebArticle");
    expect(entry.reused).toBe(true);
    const after = run(elsewhere, entry.actions);
    expect(after.destination).toBe("explore");
    // The address keeps its kind: the panel itself decides whether it takes the entry's.
    expect(top(after)).toBe("memora://import?kind=PersonalNote");
    expect(
      after.stacks.explore.panels.filter((panel) => isComposerAddress(panel.history[panel.index]))
    ).toHaveLength(1);
  });
});
