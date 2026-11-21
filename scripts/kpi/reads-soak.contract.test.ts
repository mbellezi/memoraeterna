import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { styleReportSchema } from "../soak/report-style.js";
import { parseSoakStyleReport } from "./reads-soak.js";

/**
 * The collector's fixtures are held to the producer's own schema (`styleReportSchema`, strict on
 * every style check): a field the producer renames or drops fails here, and a name the collector
 * reads differently shows as a missing fact below. Together they tie the two cards' field names.
 */
const fixture = async (name: string): Promise<unknown> =>
  JSON.parse(
    await readFile(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8")
  ) as unknown;

describe("the soak-style fixtures against the producer's schema", () => {
  it.each(["soak-style-report-full.json", "soak-style-report-sleep-review.json"])(
    "%s is a report the producer could have written",
    async (name) => {
      const parsed = styleReportSchema.safeParse(await fixture(name));
      expect(parsed.success ? [] : parsed.error.issues).toEqual([]);
    }
  );

  it("reads every fact of the full report under the producer's names", async () => {
    const read = parseSoakStyleReport(await fixture("soak-style-report-full.json"));
    if (!("facts" in read)) throw new Error(read.problem);
    const { facts } = read;
    expect([
      facts.e1.blocked,
      facts.e1.lockEvents,
      facts.e1.exposure,
      facts.stuck.count,
      facts.stuck.thresholdMinutes,
      facts.quarantine.quarantined,
      facts.quarantine.inputs,
      facts.undo.scheduled,
      facts.undo.recorded,
      facts.undo.exact,
      facts.undo.failed,
      facts.undo.inconclusive
    ]).not.toContain(null);
  });

  it("refuses the old report format under the producer's schema too", async () => {
    expect(
      styleReportSchema.safeParse(await fixture("soak7-tail2-report-old-format.json")).success
    ).toBe(false);
  });
});
