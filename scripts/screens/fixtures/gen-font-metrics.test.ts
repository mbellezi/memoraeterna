import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { buildMetrics, formatMetrics } from "./gen-font-metrics";

const committed = fileURLToPath(
  new URL("../../../apps/desktop/src/renderer/components/viz/font-metrics.json", import.meta.url)
);

describe("the committed font metrics table (T200)", () => {
  it("is what the generator reads from the bundled fonts today", async () => {
    expect(await formatMetrics(buildMetrics())).toBe(readFileSync(committed, "utf8"));
  }, 60_000);
});
