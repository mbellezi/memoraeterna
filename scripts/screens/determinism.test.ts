import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";

import {
  describeLineDifference,
  describePixelDifference,
  firstLineDifference,
  serializeDom
} from "./determinism";

const dom = (html: string) => {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  return document.querySelector("main")!;
};

const chart = (x: string) =>
  `<main id="stand"><svg width="10"><g><text x="${x}" y="4">média</text></g><g><text x="3">alta</text></g></svg></main>`;

describe("serializing a DOM subtree", () => {
  it("gives one line per element and per text run, with its place in the tree", () => {
    const snapshot = serializeDom(dom(chart("12.5")));
    expect(snapshot.lines).toEqual([
      '<main id="stand">',
      ' <svg width="10">',
      "  <g>",
      '   <text x="12.5" y="4">',
      '    "média"',
      "  <g>",
      '   <text x="3">',
      '    "alta"'
    ]);
    expect(snapshot.paths[3]).toBe(
      "main#stand:nth-child(1) > svg:nth-child(1) > g:nth-child(1) > text:nth-child(1)"
    );
  });

  it("does not count React's useId counter as a difference between two mounts", () => {
    const mount = (id: string) =>
      dom(`<main><button aria-controls="${id}">a</button><div id="${id}"></div></main>`);
    expect(
      firstLineDifference(serializeDom(mount("_r_1_")), serializeDom(mount("_r_9_")))
    ).toBeNull();
    expect(
      firstLineDifference(serializeDom(mount(":r1:")), serializeDom(mount(":ra:")))
    ).toBeNull();
    // A useId with its colons stripped, inside a longer id ("inbox-r0-option-0").
    expect(
      firstLineDifference(
        serializeDom(mount("inbox-r0-option-0")),
        serializeDom(mount("inbox-r8-option-0"))
      )
    ).toBeNull();
    expect(
      firstLineDifference(serializeDom(mount("panel-1")), serializeDom(mount("panel-2")))
    ).not.toBeNull();
  });

  it("does not turn two different class names or styles into the same token", () => {
    const swatch = (attribute: string, name: string) =>
      dom(`<main><i ${attribute}="${name}"></i></main>`);
    expect(
      firstLineDifference(
        serializeDom(swatch("class", "bg-red-500")),
        serializeDom(swatch("class", "bg-rose-500"))
      )
    ).not.toBeNull();
    // Even a class that has the shape of a stripped id: only id-holding attributes are renumbered.
    expect(
      firstLineDifference(
        serializeDom(swatch("class", "ring-r2-x")),
        serializeDom(swatch("class", "ring-r9-x"))
      )
    ).not.toBeNull();
    expect(
      firstLineDifference(
        serializeDom(swatch("style", "grid-r1-a")),
        serializeDom(swatch("style", "grid-r2-a"))
      )
    ).not.toBeNull();
  });

  it("renumbers a stripped useId, with letters or not, only where an id lives", () => {
    const option = (id: string) =>
      dom(
        `<main><ul aria-activedescendant="${id}-option-0"><li id="${id}-option-0"></li></ul></main>`
      );
    const pairs: [string, string][] = [
      ["inbox-r0", "inbox-r8"],
      ["inbox-ro", "inbox-r1g"],
      ["inbox-r2g", "inbox-r2o"]
    ];
    for (const [first, second] of pairs)
      expect(
        firstLineDifference(serializeDom(option(first)), serializeDom(option(second)))
      ).toBeNull();
    // A real id difference still shows.
    expect(
      firstLineDifference(serializeDom(option("inbox-r0")), serializeDom(option("outbox-r0")))
    ).not.toBeNull();
  });

  it("numbers ids by first appearance, so ids swapped between two targets show", () => {
    const form = (first: string, second: string, firstTarget: string, secondTarget: string) =>
      dom(
        `<main><label for="${firstTarget}">a</label><input id="${first}">` +
          `<label for="${secondTarget}">b</label><input id="${second}"></main>`
      );
    // The same structure under other counter values: no difference.
    expect(
      firstLineDifference(
        serializeDom(form("_r_1_", "_r_2_", "_r_1_", "_r_2_")),
        serializeDom(form("_r_7_", "_r_8_", "_r_7_", "_r_8_"))
      )
    ).toBeNull();
    // Each label pointing at the other's input: a real difference, whatever the counter says.
    const swapped = firstLineDifference(
      serializeDom(form("_r_1_", "_r_2_", "_r_1_", "_r_2_")),
      serializeDom(form("_r_7_", "_r_8_", "_r_8_", "_r_7_"))
    );
    expect(swapped).not.toBeNull();
    expect(swapped?.expected).toContain('id="⟨id1⟩"');
    expect(swapped?.actual).toContain('id="⟨id2⟩"');
  });

  it("ignores whitespace-only text and collapses runs of spaces", () => {
    const snapshot = serializeDom(dom("<main>\n  <p>a   b</p>\n</main>"));
    expect(snapshot.lines).toEqual(["<main>", " <p>", '  "a b"']);
  });
});

describe("finding the first place two renders differ", () => {
  it("is null for the same render twice", () => {
    expect(
      firstLineDifference(serializeDom(dom(chart("1"))), serializeDom(dom(chart("1"))))
    ).toBeNull();
  });

  it("names the line, the column and the element of the first difference", () => {
    const difference = firstLineDifference(
      serializeDom(dom(chart("12.5"))),
      serializeDom(dom(chart("12.6")))
    )!;
    expect(difference.line).toBe(3);
    expect(difference.column).toBe(15);
    expect(difference.path).toContain("g:nth-child(1) > text:nth-child(1)");
    expect(difference.expected).toContain('x="12.5"');
    expect(difference.actual).toContain('x="12.6"');
    expect(describeLineDifference(difference)).toContain("line 4, column 16");
    expect(describeLineDifference(difference)).toContain('x="12.6"');
  });

  it("calls a longer render a difference, at the first line one lacks", () => {
    const short = serializeDom(dom("<main><p>a</p></main>"));
    const long = serializeDom(dom("<main><p>a</p><p>b</p></main>"));
    const difference = firstLineDifference(short, long)!;
    expect(difference.line).toBe(3);
    expect(difference.expected).toBeNull();
    expect(difference.lineCounts).toEqual([3, 5]);
    expect(describeLineDifference(difference)).toContain("(3 lines against 5)");
    expect(describeLineDifference(difference)).toContain("first render has no such line");
  });

  it("catches a planted random value, the way the harness plants one", () => {
    const planted = (value: number) => dom(`<main><div data-planted="">${value}</div></main>`);
    expect(
      firstLineDifference(serializeDom(planted(0.1234)), serializeDom(planted(0.9876)))
    ).not.toBeNull();
  });
});

describe("the pixel sentence", () => {
  it("names the first pixel and both colours, and the count when known", () => {
    expect(
      describePixelDifference({
        reason: "pixel",
        x: 1408,
        y: 8,
        expected: [1, 2, 3, 255],
        actual: [4, 5, 6, 255],
        count: 630
      })
    ).toBe(
      "pixels differ first at x 1408, y 8: first render rgba(1,2,3,255), second render rgba(4,5,6,255); 630 pixels differ in all"
    );
    expect(
      describePixelDifference({ reason: "size", x: 0, y: 0, expected: null, actual: null })
    ).toContain("different sizes");
  });
});
