import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { render } from "./explore.screen";

describe("the Explore screen", () => {
  it("draws its tree in the shell's own navigator column, so a capture has the live widths", () => {
    // Gate U2 (11-17): a copied column without the shell's scroller gave the names about 16 px the
    // live app does not, and the 960 captures read whole names the app cut.
    const html = renderToString(render());
    expect(html).toContain('data-region="navigator"');
    expect(html).toContain("overscroll-contain");
  });
});
