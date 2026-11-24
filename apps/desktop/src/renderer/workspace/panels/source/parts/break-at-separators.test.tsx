import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { breakAtSeparators } from "./WorkbenchMargin";

const markup = (value: string) => renderToStaticMarkup(<>{breakAtSeparators(value)}</>);

describe("a record value in the margin breaks at its separators (T243)", () => {
  it("offers a break after every slash and dot of a token, and only there", () => {
    expect(markup("10.5555/streets.2023.12")).toBe(
      "10.<wbr/>5555/<wbr/>streets.<wbr/>2023.<wbr/>12"
    );
    expect(markup("https://example.org/a")).toBe("https:/<wbr/>/<wbr/>example.<wbr/>org/<wbr/>a");
  });

  it("leaves words and plain tokens as they are", () => {
    expect(markup("Journal of Urban Studies")).toBe("Journal of Urban Studies");
    expect(markup("9780306406157")).toBe("9780306406157");
    expect(markup("St. Louis")).toBe("St. Louis");
  });
});
