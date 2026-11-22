import { describe, expect, it } from "vitest";

import { cardBeside, cardPlacement, cardRun, relationCardBox } from "./ObjectLinkModel";

const base = { cardWidth: 320, gap: 8, edge: 8 };

describe("where a card hangs", () => {
  it("goes past the end of the text block, in the margin, never over the rest of the line", () => {
    // A 544 px column from 32 to 576; the link ends at 300 on its line.
    const placement = cardPlacement({
      ...base,
      link: { left: 100, right: 300 },
      block: { left: 32, right: 576 },
      viewportWidth: 960
    });
    expect(placement).toEqual({ side: "right", sideOffset: 576 - 300 + 8 });
  });

  it("takes the left margin when the right has no room, with the offset mirrored", () => {
    const placement = cardPlacement({
      ...base,
      link: { left: 450, right: 600 },
      block: { left: 400, right: 940 },
      viewportWidth: 960
    });
    expect(placement).toEqual({ side: "left", sideOffset: 450 - 400 + 8 });
  });

  it("shows no card when neither margin holds it", () => {
    expect(
      cardPlacement({
        ...base,
        link: { left: 100, right: 300 },
        block: { left: 40, right: 920 },
        viewportWidth: 960
      })
    ).toBeNull();
  });

  it("honours the preferred side and falls back to the other", () => {
    const wide = {
      ...base,
      link: { left: 400, right: 500 },
      block: { left: 400, right: 560 },
      viewportWidth: 1440
    };
    expect(cardPlacement({ ...wide, prefer: "left" })?.side).toBe("left");
    expect(cardPlacement({ ...wide, prefer: "right" })?.side).toBe("right");
  });

  it("hangs beside the link itself when it has no block around it", () => {
    expect(
      cardPlacement({ ...base, link: { left: 100, right: 180 }, block: null, viewportWidth: 960 })
    ).toEqual({ side: "right", sideOffset: 8 });
  });
});

describe("which way a card in the margin runs", () => {
  // Gate U2, the interactions' first reading (j4/02): run down from its link, the card fell over the
  // suggestion rows and their controls below.
  const link = { top: 562, bottom: 608 };
  const span = { left: 858, right: 1178 };
  const rect = (top: number, bottom: number, left = 380, right = 1004) => ({
    top,
    bottom,
    left,
    right
  });
  const run = (occupied: ReturnType<typeof rect>[], height = 256) =>
    cardRun({ link, span, occupied, height, gap: 8 });

  it("runs down from the link when nothing in the margin is in the way", () => {
    expect(run([])).toBeNull();
    expect(run([rect(900, 1200)])).toBeNull();
    // A block outside the card's columns is not in its way.
    expect(run([rect(640, 900, 380, 850)])).toBeNull();
  });

  it("runs up from the link's foot when the rows below would be covered", () => {
    expect(run([rect(640, 900)])).toEqual({ align: "end", alignOffset: 0 });
  });

  it("ends just above the rows below when neither run is clear", () => {
    // Evidence above ends at 370, the relation rows begin at 640: the card ends at 632.
    expect(run([rect(145, 370, 900, 1164), rect(640, 900)])).toEqual({
      align: "start",
      alignOffset: 640 - 8 - 256 - 562
    });
  });
});

describe("where a relation card hangs when no margin holds it (a narrow panel)", () => {
  it("has no margin in a 360 px panel, so the card goes below its link, never nowhere", () => {
    // The link sits in a 360 px column at the window's edge: neither side has 344 px.
    expect(
      cardPlacement({
        link: { left: 40, right: 200 },
        block: { left: 16, right: 344 },
        viewportWidth: 360,
        cardWidth: relationCardBox({ width: 360, height: 800 }, 16).width,
        gap: 8,
        edge: 8
      })
    ).toBeNull();
    expect(cardBeside({ link: { top: 100, bottom: 124 }, viewportHeight: 800, gap: 8 })).toEqual({
      side: "bottom",
      sideOffset: 8,
      align: "start",
      alignOffset: 0
    });
  });

  it("goes above the link when the room above is the larger", () => {
    expect(cardBeside({ link: { top: 600, bottom: 624 }, viewportHeight: 800, gap: 8 }).side).toBe(
      "top"
    );
  });

  it("is 24rem where the window is wide and cut to the window, its edges kept, where it is not", () => {
    expect(relationCardBox({ width: 1440, height: 900 }, 16).width).toBe(384);
    expect(relationCardBox({ width: 360, height: 800 }, 16).width).toBe(360 - 16);
    expect(relationCardBox({ width: 200, height: 800 }, 16).width).toBe(184);
  });

  it("is never taller than the window minus the design record's 120 px", () => {
    expect(relationCardBox({ width: 1440, height: 900 }, 16).height).toBe(780);
    expect(relationCardBox({ width: 1440, height: 100 }, 16).height).toBe(0);
  });
});
