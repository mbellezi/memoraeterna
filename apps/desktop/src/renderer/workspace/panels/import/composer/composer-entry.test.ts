import { describe, expect, it } from "vitest";

import {
  reduce,
  defaultWorkspace,
  type WorkspaceAction,
  type WorkspaceState
} from "../../../state";
import {
  composerEntryActions,
  composerKeyOf,
  importPanelActions,
  isComposerAddress,
  openComposerPanel,
  partEntryActions
} from "./composer-entry";
import { composerSession } from "./composer-session";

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
    // The entry is meant for that composer's panel and no other import panel (review r3, item 7).
    expect(entry.target).toBe(opened.stacks.explore.panels.at(-1)?.id);
    expect(composerEntryActions(defaultWorkspace("2026-11-22"), "Video").target).toBeNull();
    const after = run(elsewhere, entry.actions);
    expect(after.destination).toBe("explore");
    // The address keeps its kind: the panel itself decides whether it takes the entry's.
    expect(top(after)).toBe("memora://import?kind=PersonalNote");
    expect(
      after.stacks.explore.panels.filter((panel) => isComposerAddress(panel.history[panel.index]))
    ).toHaveLength(1);
  });

  const composers = (state: WorkspaceState) =>
    Object.values(state.stacks).flatMap((stack) =>
      stack.panels.filter((panel) => isComposerAddress(panel.history[panel.index]))
    );

  it("two entries open one composer", () => {
    const start = defaultWorkspace("2026-11-22");
    const once = run(start, composerEntryActions(start, "PersonalNote").actions);
    const twice = run(once, composerEntryActions(once, "WebArticle").actions);
    expect(composers(twice)).toHaveLength(1);
  });

  it("'Mais opções de importação…' focuses the open composer instead of opening its start page twice", () => {
    const start = defaultWorkspace("2026-11-22");
    // No import panel: the start page opens beside Explore's focused panel.
    const first = importPanelActions(start);
    expect(first.reused).toBe(false);
    expect(top(run(start, first.actions))).toBe("memora://import");
    // A composer open (from ⌘⇧N), the person elsewhere: the same panel is focused, nothing pushed.
    const writing = reduce(run(start, composerEntryActions(start, "PersonalNote").actions), {
      type: "go",
      destination: "library"
    });
    const again = importPanelActions(writing);
    expect(again.reused).toBe(true);
    const after = run(writing, again.actions);
    expect(after.destination).toBe("explore");
    expect(top(after)).toBe("memora://import?kind=PersonalNote");
    expect(composers(after)).toHaveLength(1);
    // And its start page, already open, is focused too: its manual origin is the one composer.
    const startPage = run(start, first.actions);
    expect(composers(run(startPage, importPanelActions(startPage).actions))).toHaveLength(1);
  });
});

describe("one composer per draft key (D47)", () => {
  const book = "00000000-0000-4000-8000-0000000000b1";
  const otherBook = "00000000-0000-4000-8000-0000000000b2";
  const keys = (state: WorkspaceState) =>
    Object.values(state.stacks).flatMap((stack) =>
      stack.panels
        .map((panel) => composerKeyOf(panel.history[panel.index]))
        .filter((key): key is string => key !== null)
    );

  it("names the draft key of an address", () => {
    expect(composerKeyOf("memora://import")).toBe("none");
    expect(composerKeyOf("memora://import?kind=Book")).toBe("none");
    expect(composerKeyOf(`memora://import?parent=${book}`)).toBe(book);
    expect(composerKeyOf(`memora://import?source=${sourceId}`)).toBeNull();
    expect(composerKeyOf(`memora://source/${sourceId}`)).toBeNull();
    expect(isComposerAddress(`memora://import?parent=${book}`)).toBe(false);
  });

  it("focuses the same parent's composer, opens another parent's beside it", () => {
    const start = defaultWorkspace("2026-11-22");
    const first = partEntryActions(start, book);
    expect(first.reused).toBe(false);
    const opened = run(start, first.actions);
    expect(top(opened)).toBe(`memora://import?parent=${book}`);
    const elsewhere = reduce(opened, { type: "go", destination: "library" });
    const same = partEntryActions(elsewhere, book.toUpperCase());
    expect(same.reused).toBe(true);
    expect(same.target).toBe(opened.stacks.explore.panels.at(-1)?.id);
    const again = run(elsewhere, same.actions);
    expect(again.destination).toBe("explore");
    expect(keys(again)).toEqual([book]);
    const other = run(again, partEntryActions(again, otherBook).actions);
    expect(keys(other)).toEqual([book, otherBook]);
  });

  it("never hands a no-parent entry to a part composer, nor a part entry to the note composer", () => {
    const start = defaultWorkspace("2026-11-22");
    const writingPart = run(start, partEntryActions(start, book).actions);
    const note = composerEntryActions(writingPart, "PersonalNote");
    expect(note.reused).toBe(false);
    const both = run(writingPart, note.actions);
    expect(keys(both).sort()).toEqual([book, "none"].sort());
    // "Mais opções" focuses the no-parent composer, never the part's.
    expect(importPanelActions(writingPart).reused).toBe(false);
    const part = partEntryActions(
      run(start, composerEntryActions(start, "PersonalNote").actions),
      book
    );
    expect(part.reused).toBe(false);
  });
});

describe("the composer session's entries", () => {
  it("hands an entry to one composer, never to every mounted one", () => {
    const heard: string[] = [];
    composerSession.reset();
    const offFirst = composerSession.onEntry((entry) => heard.push(`first ${entry.kind}`));
    const offSecond = composerSession.onEntry((entry) => heard.push(`second ${entry.kind}`));
    expect(composerSession.enter({ kind: "WebArticle" })).toBe(true);
    expect(heard).toEqual(["first WebArticle"]);
    offFirst();
    offSecond();
    // No composer mounted: the entry waits for the one that mounts.
    expect(composerSession.enter({ kind: "Video" })).toBe(false);
    composerSession.reset();
  });
});
