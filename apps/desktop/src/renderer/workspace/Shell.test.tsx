import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { WorkspacePlace } from "./destinations";
import { AddMenu } from "./add/AddMenu";
import { AddFlow } from "./add/add-flow";
import { Rail, inboxWaitingText, railBadgePositions, railState } from "./Rail";
import { NavigatorHost } from "./NavigatorHost";
import {
  Shell,
  shellKey,
  shellKeyDown,
  shellState,
  titleKey,
  type ShellKeyDown,
  type ShellKeyEvent
} from "./Shell";
import { contextTabIds } from "./state";
import { railCurrentClass, railIdleClass, railItemClass } from "./rail-styles";
import { layoutCustomProperties } from "./shell-model";
import { TitleBar } from "./TitleBar";

const en = createTranslator("en");
const noop = () => undefined;
/** A flow over no window: the menu and the drop host only read its snapshot while rendered to a string. */
const addFlow = new AddFlow({
  api: () => ({}) as never,
  openSource: noop,
  openImportPanel: noop,
  storage: null
});

const rail = (inbox: Parameters<typeof Rail>[0]["inbox"], place: WorkspacePlace = "explore") =>
  renderToString(<Rail t={en} place={place} inbox={inbox} onGo={noop} />);

describe("the rail", () => {
  it("has exactly five destinations plus Settings", () => {
    const html = rail({ status: "ready", value: 0 });
    expect(html.match(/<button/g)).toHaveLength(6);
    expect(html).not.toContain("Old screens");
    expect(html).toContain('aria-label="Inbox"');
    expect(html).toContain('aria-current="page"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("shows the Inbox count as the one filled badge, named in words, and hides it at 0", () => {
    const html = rail({ status: "ready", value: 3 });
    expect(html).toContain("Inbox, 3 decisions are waiting for you");
    expect(html).toContain("bg-warning");
    expect(rail({ status: "ready", value: 0 })).not.toContain("bg-warning");
    expect(rail({ status: "ready", value: 250 })).toContain("99+");
    expect(inboxWaitingText(en, 1)).toBe("1 decision is waiting for you");
  });

  it("anchors the badge in the Inbox icon's box, which sits inside the Inbox item", () => {
    const html = rail({ status: "ready", value: 250 });
    const badge = /<span aria-hidden="true" class="([^"]*bg-warning[^"]*)"/u.exec(html)?.[1];
    expect(badge).toContain(railBadgePositions.capped);
    expect(badge).toContain("h-4");
    const short = rail({ status: "ready", value: 3 });
    expect(/<span aria-hidden="true" class="([^"]*bg-warning[^"]*)"/u.exec(short)?.[1]).toContain(
      railBadgePositions.short
    );
    // The mark is the icon box's child: the box is the positioned ancestor, not the item.
    expect(html).toMatch(
      /<span class="relative inline-flex"><svg[^>]*lucide-inbox[^]*?<\/svg><span aria-hidden="true" class="[^"]*bg-warning/u
    );
  });

  it("keeps the badge inside its own item at both rails: clear of the item above, the label, the edges (gate U2)", () => {
    // The box the classes give, in px of the item: the icon box is 20 px, centred, under the item's
    // top padding; the label starts 4 px under the icon. A badge is 16 px tall; one digit is 16 px
    // wide, two about 23 px with 4 px sides, "99+" about 24 px with its 1 px sides.
    const spacing = (token: string): number => {
      const match = /^(-?)(top|bottom|left|right)-(\d+(?:\.\d+)?)$/u.exec(token);
      if (!match) throw new Error(`not a spacing token: ${token}`);
      return (match[1] === "-" ? -1 : 1) * Number(match[3]) * 4;
    };
    const padTop = Number(/\bpy-(\d+)\b/u.exec(railItemClass)?.[1]) * 4;
    // The rail's gap between items (its `gap-1`).
    const railGapPx = 4;
    expect(rail({ status: "ready", value: 3 })).toMatch(/<nav[^>]*class="[^"]*\bgap-1\b/u);
    const icon = 20;
    const labelTop = padTop + icon + 4;
    const cases = [
      { position: railBadgePositions.short, widths: [16, 23] },
      { position: railBadgePositions.capped, widths: [24] }
    ];
    for (const { position, widths } of cases) {
      const tokens = position.split(" ");
      const topToken = tokens.find((token) => /^-?top-/u.test(token));
      const leftToken = tokens.find((token) => /^-?left-/u.test(token));
      const rightToken = tokens.find((token) => /^-?right-/u.test(token));
      expect(topToken).toBeDefined();
      expect(leftToken ?? rightToken).toBeDefined();
      // Over the icon, it takes no click from the item.
      expect(tokens).toContain("pointer-events-none");
      for (const itemWidth of [56, 60])
        for (const badgeWidth of widths) {
          const iconLeft = (itemWidth - icon) / 2;
          const iconRight = iconLeft + icon;
          const top = padTop + spacing(topToken!);
          const left = leftToken
            ? iconLeft + spacing(leftToken)
            : iconRight - spacing(rightToken!) - badgeWidth;
          const box = { top, bottom: top + 16, left, right: left + badgeWidth };
          const where = `${badgeWidth} px badge in a ${itemWidth} px item`;
          // Never above the gap between items: its 2 px ring stays in the rail's 4 px gap, clear
          // of the item above (Biblioteca's tile).
          expect(box.top - 2, where).toBeGreaterThanOrEqual(-railGapPx);
          // The rule (gate U2, round 2): the 2 px ring lies wholly inside the rail and at least 2 px
          // from its outer edge. The rail is 72 px wide round a 60 px item and 64 round a 56 px one,
          // so the item sits (rail - item) / 2 = 6 and 4 px from the edge.
          const railWidth = itemWidth === 60 ? 72 : 64;
          expect(layoutCustomProperties(itemWidth === 60 ? 1440 : 960)["--rail-w"], where).toBe(
            `${railWidth}px`
          );
          const margin = (railWidth - itemWidth) / 2;
          expect(box.left - 2 + margin, where).toBeGreaterThanOrEqual(2);
          expect(box.right + 2 + margin, where).toBeLessThanOrEqual(railWidth - 2);
          // On the icon's corner, clear of the label under it.
          expect(box.right, where).toBeGreaterThan(iconRight);
          expect(box.bottom, where).toBeGreaterThan(padTop);
          expect(box.bottom + 2, where).toBeLessThanOrEqual(labelTop - 4);
          // It leaves the glyph readable: up and right of the icon, it covers at most half of the
          // icon's width and 8 px of its height (gate U2: the second round's "99+" hid all but the
          // tray's bottom line, the fifth reading's still sat over half of its top).
          expect(iconRight - Math.max(iconLeft, box.left), where).toBeLessThanOrEqual(icon / 2);
          expect(box.bottom - padTop, where).toBeLessThanOrEqual(8);
          if (position === railBadgePositions.capped)
            expect(iconRight - box.left, where).toBeLessThanOrEqual(8);
        }
    }
  });

  it("gives the current item the accent colour and never the idle grey beside it", () => {
    // `cn` only joins strings and the stylesheet puts the grey after the accent: one never carries both.
    expect(railItemClass).not.toContain("text-secondary-foreground");
    expect(railCurrentClass).toContain("text-accent");
    expect(railCurrentClass).not.toContain("text-secondary-foreground");
    expect(railIdleClass).toContain("text-secondary-foreground");
    const classes = (html: string) =>
      [...html.matchAll(/<button[^>]*class="([^"]*)"/gu)].map((match) => match[1] ?? "");
    const html = rail({ status: "ready", value: 0 });
    const current = [...html.matchAll(/<button[^>]*aria-current="page"[^>]*class="([^"]*)"/gu)];
    expect(current).toHaveLength(1);
    expect(current[0]?.[1]).toContain("text-accent");
    expect(current[0]?.[1]).not.toContain("text-secondary-foreground");
    expect(
      classes(html).filter((value) => value.includes("text-secondary-foreground"))
    ).toHaveLength(5);
    const settings = rail({ status: "ready", value: 0 }, "settings");
    expect(settings.match(/class="[^"]*text-accent[^"]*"/gu)?.length).toBeGreaterThanOrEqual(1);
    // The bar sits against the rail's edge at every tier: (item - rail) / 2.
    expect(railCurrentClass).toContain("before:left-[calc((var(--rail-item-w)-var(--rail-w))/2)]");
    expect(railCurrentClass).not.toContain("before:-left-1.5");
  });

  it("reports loading, a failed count, none and some on its frame", () => {
    expect(railState({ status: "loading" })).toBe("loading");
    expect(railState({ status: "error" })).toBe("error");
    expect(railState({ status: "ready", value: 0 })).toBe("empty");
    expect(railState({ status: "ready", value: 2 })).toBe("success");
    expect(rail({ status: "loading" })).toContain('role="status" aria-busy="true"');
    expect(rail({ status: "error" })).toContain('role="alert"');
  });
});

describe("the title bar", () => {
  const html = renderToString(
    <TitleBar
      t={en}
      title="Explore"
      onOpenPalette={noop}
      status={<span>pill</span>}
      add={<AddMenu t={en} flow={addFlow} portal={false} />}
    />
  );

  it("has the name, the omni trigger with its keycap, the status slot and Add, and no back, forward or Ask", () => {
    expect(html).toContain("<h1");
    expect(html).toContain("Search, open or ask…");
    expect(html).toContain("⌘K");
    expect(html).toContain("pill");
    expect(html).toContain('aria-label="Add source"');
    expect(html).toContain('aria-label="More ways to add"');
    expect(html).not.toMatch(/Back|Forward|Ask/u);
    expect(html).toContain("min-w-(--omni-min)");
  });

  it("names Settings or a destination", () => {
    expect(titleKey("settings")).toBe("workspace.rail.settings");
    expect(titleKey("inbox")).toBe("workspace.destinations.inbox");
  });
});

describe("the shell frame", () => {
  it("reports error before loading before empty before success", () => {
    const ready = { status: "ready" as const };
    expect(shellState({ status: "error" }, { status: "loading" })).toBe("error");
    expect(shellState({ status: "ready" }, { status: "loading" })).toBe("loading");
    expect(shellState(ready, { status: "ready", empty: true })).toBe("empty");
    expect(shellState(ready, { status: "ready", empty: false })).toBe("success");
    expect(shellState(ready, null)).toBe("success");
    expect(shellState({ status: "loading" }, null)).toBe("loading");
  });

  it("hosts the navigator in Explore only, and writes the layout properties", () => {
    const render = (place: "explore" | "home") =>
      renderToString(
        <Shell
          t={en}
          place={place}
          navigatorOn
          onGo={vi.fn()}
          onOpenPalette={vi.fn()}
          addFlow={addFlow}
          onNavigateActivity={vi.fn()}
          onOpenInbox={vi.fn()}
        >
          <p>content</p>
        </Shell>
      );
    const explore = render("explore");
    expect(explore).toContain('aria-label="Navigator"');
    expect(explore).toContain("--rail-w:");
    expect(explore).toContain("--omni-min:240px");
    expect(render("home")).not.toContain('aria-label="Navigator"');
    expect(explore).toContain("content");
  });
});

describe("the keys the shell answers on the document (design record §5.6, §12)", () => {
  /** An element as `isEditableElement` reads it. */
  const element = (tag: string, attributes: Record<string, string> = {}, editable = false) =>
    ({
      tagName: tag.toUpperCase(),
      isContentEditable: editable,
      getAttribute: (name: string) => attributes[name] ?? null
    }) as unknown as EventTarget;
  const body = element("body");
  const option = (digit: number, typed: string, target: EventTarget = body): ShellKeyEvent => ({
    key: typed,
    code: `Digit${digit}`,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: true,
    isComposing: false,
    target
  });
  // What Option-1..6 type on macOS: the US layout, then ABNT2. The key code is what is read.
  const us = ["¡", "™", "£", "¢", "∞", "§"];
  const abnt2 = ["¹", "²", "³", "£", "¢", "¬"];

  it("hands ⌥1-⌥6 over as the context tabs in the owner's order, whatever character the layout types", () => {
    expect(contextTabIds).toEqual([
      "connections",
      "evidence",
      "mentions",
      "graph",
      "ask",
      "history"
    ]);
    for (const typed of [us, abnt2])
      contextTabIds.forEach((tab, index) =>
        expect(shellKey(option(index + 1, typed[index] ?? ""))).toEqual({ type: "contextTab", tab })
      );
  });

  it("leaves Option-digit to a text field or editor, where it types a character", () => {
    const fields = [
      element("input"),
      element("input", { type: "search" }),
      element("textarea"),
      element("div", { contenteditable: "true" }, true)
    ];
    for (const target of fields)
      for (let digit = 1; digit <= 6; digit += 1)
        expect(shellKey(option(digit, us[digit - 1] ?? "", target))).toBeNull();
    // A control that takes no text does not stop it.
    expect(shellKey(option(4, "¢", element("input", { type: "checkbox" })))).toEqual({
      type: "contextTab",
      tab: "graph"
    });
    expect(shellKey(option(4, "¢", element("button")))).toEqual({
      type: "contextTab",
      tab: "graph"
    });
  });

  it("answers no other digit, no chord with a further modifier and no key while composing", () => {
    expect(shellKey(option(7, "¶"))).toBeNull();
    expect(shellKey(option(0, "º"))).toBeNull();
    expect(shellKey({ ...option(5, "∞"), metaKey: true })).toBeNull();
    expect(shellKey({ ...option(5, "∞"), shiftKey: true })).toBeNull();
    expect(shellKey({ ...option(5, "∞"), isComposing: true })).toBeNull();
    // The menu's accelerators stay the menu's: Cmd-5 goes to the Map through the Go menu.
    expect(shellKey({ ...option(5, "5"), altKey: false, metaKey: true })).toBeNull();
  });

  it("still cycles the regions with F6 and Shift-F6", () => {
    const f6 = { ...option(1, "F6"), code: "F6", altKey: false };
    expect(shellKey(f6)).toEqual({ type: "cycleRegion", delta: 1 });
    expect(shellKey({ ...f6, shiftKey: true })).toEqual({ type: "cycleRegion", delta: -1 });
  });

  describe("the document listener (`shellKeyDown`)", () => {
    const down = (event: ShellKeyEvent, extra: Partial<ShellKeyDown> = {}) => ({
      ...event,
      defaultPrevented: false,
      repeat: false,
      preventDefault: vi.fn(),
      ...extra
    });
    const handlers = (covered = false) => ({
      onWorkspaceKey: vi.fn(),
      cycleRegion: vi.fn(),
      dialogOrMenuOpen: () => covered
    });

    it("hands each of ⌥1-⌥6 to the host's workspace handler once and takes the key", () => {
      contextTabIds.forEach((tab, index) => {
        const h = handlers();
        const event = down(option(index + 1, us[index] ?? ""));
        shellKeyDown(event, h);
        expect(h.onWorkspaceKey).toHaveBeenCalledExactlyOnceWith({ type: "contextTab", tab });
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
        expect(h.cycleRegion).not.toHaveBeenCalled();
      });
    });

    it("ignores a held key's repeats: the hidden panel is not toggled back", () => {
      const h = handlers();
      const repeat = down(option(5, "∞"), { repeat: true });
      shellKeyDown(repeat, h);
      expect(h.onWorkspaceKey).not.toHaveBeenCalled();
      expect(repeat.preventDefault).not.toHaveBeenCalled();
    });

    it("leaves ⌥1-⌥6 to a modal dialog or an open menu on screen", () => {
      const h = handlers(true);
      const event = down(option(5, "∞"));
      shellKeyDown(event, h);
      expect(h.onWorkspaceKey).not.toHaveBeenCalled();
      expect(event.preventDefault).not.toHaveBeenCalled();
    });

    it("does nothing in a text field, for a cancelled key or for a key it does not own", () => {
      const h = handlers();
      const typed = down(option(5, "∞", element("textarea")));
      shellKeyDown(typed, h);
      shellKeyDown(down(option(5, "∞"), { defaultPrevented: true }), h);
      const other = down({ ...option(1, "a"), code: "KeyA", altKey: false });
      shellKeyDown(other, h);
      expect(h.onWorkspaceKey).not.toHaveBeenCalled();
      expect(h.cycleRegion).not.toHaveBeenCalled();
      expect(typed.preventDefault).not.toHaveBeenCalled();
      expect(other.preventDefault).not.toHaveBeenCalled();
    });

    it("cycles the regions with F6 and Shift-F6 itself", () => {
      const h = handlers();
      const f6 = { ...option(1, "F6"), code: "F6", altKey: false };
      shellKeyDown(down(f6), h);
      shellKeyDown(down({ ...f6, shiftKey: true }), h);
      expect(h.cycleRegion.mock.calls).toEqual([[1], [-1]]);
      expect(h.onWorkspaceKey).not.toHaveBeenCalled();
    });
  });
});

describe("the rail's marks and items", () => {
  it("cuts the Inbox badge and the failed-count triangle out of the icon with a ring in the desk colour", () => {
    const ring = "[box-shadow:0_0_0_2px_var(--surface-canvas)]";
    expect(rail({ status: "ready", value: 3 })).toContain(ring);
    expect(rail({ status: "error" })).toContain(ring);
  });

  it("sizes an item from --rail-item-w with no side padding (60 px, 56 at the compact rail)", () => {
    expect(railItemClass).toContain("w-(--rail-item-w)");
    expect(railItemClass).not.toMatch(/\bpx-/u);
    expect(layoutCustomProperties(1440)["--rail-item-w"]).toBe("60px");
    expect(layoutCustomProperties(1180)["--rail-item-w"]).toBe("60px");
    expect(layoutCustomProperties(1179)["--rail-item-w"]).toBe("56px");
    expect(layoutCustomProperties(960)["--rail-item-w"]).toBe("56px");
  });
});

describe("the navigator's states", () => {
  const retry = vi.fn();
  const host = (tree: Parameters<typeof NavigatorHost>[0]["tree"], compact = false) =>
    renderToString(<NavigatorHost t={en} tree={tree} compact={compact} />);
  const ready = {
    status: "ready" as const,
    value: {
      topics: [{ id: "t1", title: "Nutrition", items: 96, children: 4, health: "good" as const }],
      total: 412,
      unsorted: 0,
      unsortedNotes: 0,
      rootId: null
    },
    retry
  };

  it("counts the notes with no place, never the items that wait there", () => {
    // Four items wait on the root, three of them current notes: the line says Home's number.
    const html = host({ ...ready, value: { ...ready.value, unsorted: 4, unsortedNotes: 3 } });
    expect(html).toContain("Unplaced · 3 notes");
    expect(html).not.toContain("4 items");
  });

  it("keeps no empty scrollbar gutter beside the names: a short tree gives them the width", () => {
    // Gate U2 (11-17): a stable gutter kept about 16 px empty at 960 and cut topic names live.
    const html = host(ready);
    expect(html).not.toContain("scrollbar-gutter:stable");
    expect(html).toContain("[scrollbar-width:thin]");
  });

  it("keeps the Tree header in every state, so the column does not jump", () => {
    for (const tree of [
      { status: "loading" as const, retry },
      { status: "error" as const, retry }
    ])
      expect(host(tree)).toContain(">Tree</h2>");
    expect(host(ready)).toContain(">Tree</h2>");
  });

  it("says a failed read in place: a plain sentence with a solid glyph and a link, not a danger card", () => {
    const html = host({ status: "error", retry });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not load the tree.");
    expect(html).toContain("Your sources and notes are untouched.");
    expect(html).toContain(">Try again<");
    expect(html).not.toContain("bg-danger-soft");
    expect(html).not.toContain("border-danger");
    expect(html).toContain("<svg"); // the solid triangle, not an outline icon
    expect(html).not.toContain("lucide");
  });

  it("shows counts on hover and focus only at the compact tier", () => {
    expect(host(ready, true)).toContain("hidden group-hover:block group-focus-visible:block");
    expect(host(ready, false)).not.toContain("group-hover:block");
  });
});
