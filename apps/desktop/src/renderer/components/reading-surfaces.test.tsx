import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarkdownPreview } from "./reading/MarkdownEditor";

describe("reading surfaces use the serif reading token", () => {
  it("renders Markdown previews (source reader, wiki pages, answers) in the reading face", () => {
    const html = renderToString(
      <MarkdownPreview markdown={"First paragraph.\n\nSecond paragraph."} emptyLabel="Nothing" />
    );
    expect(html).toContain("font-reading");
    expect(html).toContain("text-reading");
    expect(html).toContain("First paragraph.");
  });

  it("keeps the empty state in the interface face", () => {
    const html = renderToString(<MarkdownPreview markdown="" emptyLabel="Nothing to preview" />);
    expect(html).toContain("Nothing to preview");
    expect(html).not.toContain("font-reading");
  });
});
