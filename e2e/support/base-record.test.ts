import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  baseFromVerdict,
  baseRecordPath,
  readBaseFrom,
  stubBaseRecord,
  type BaseJRecord
} from "./base-record.js";
import { defaultCassette } from "./record.js";

const recorded: BaseJRecord = {
  run: "20261119T010000Z-rec",
  builtAt: "2026-11-19T02:00:00.000Z",
  from: null,
  writer: { providerConfigId: "00000000-0000-4000-8000-000000000001", modelId: "made-up-model" },
  classTests: [{ route: "embed", state: "passed" }],
  ranker: "ready",
  counts: { sources: 1, notes: 85, topics: 20, relations: 138 },
  misses: { total: 0, byTask: {} },
  cassette: "journeys-f5",
  recording: true
};

/** A record as a replay or a stub base leaves it: no `recording`. */
function notRecording(record: BaseJRecord, overrides: Partial<BaseJRecord> = {}): BaseJRecord {
  const copy: BaseJRecord = { ...record, ...overrides };
  delete copy.recording;
  return copy;
}

describe("the record beside a base", () => {
  it("is two folders up, for a run's base and for a stub base alike", () => {
    expect(baseRecordPath("/s/journeys/r1/profiles/base")).toBe("/s/journeys/r1/base-j.json");
    expect(baseRecordPath("/s/journeys/r1/stub/profiles/base")).toBe(
      "/s/journeys/r1/stub/base-j.json"
    );
  });
});

describe("MEMORA_JOURNEYS_BASE_FROM", () => {
  const from = "/s/journeys/r1/profiles/base";

  it("never clones a record run's own base", () => {
    expect(baseFromVerdict(recorded, "journeys-f5", from).refusal).toMatch(
      /record run's base: it holds a real credential/
    );
  });

  it("clones a base of the run's cassette, and refuses one of another cassette", () => {
    const stub = notRecording(recorded);
    expect(baseFromVerdict(stub, "journeys-f5", from)).toEqual({ refusal: null, warning: null });
    expect(baseFromVerdict(stub, "firstrun-hybrid-f4", from).refusal).toBe(
      `${from} was built with the cassette journeys-f5, not firstrun-hybrid-f4: its later requests are not this cassette's`
    );
  });

  it("accepts an older record that names no cassette only for the default cassette, with a warning", () => {
    const older = notRecording(recorded);
    delete older.cassette;
    const verdict = baseFromVerdict(older, defaultCassette, from);
    expect(verdict.refusal).toBeNull();
    expect(verdict.warning).toMatch(
      /names no cassette \(an older record\); accepted for firstrun-hybrid-f4/
    );
  });

  it("refuses an older record that names no cassette for any other cassette, naming the run's", () => {
    const older = notRecording(recorded);
    delete older.cassette;
    const verdict = baseFromVerdict(older, "journeys-f5", from);
    expect(verdict.warning).toBeNull();
    expect(verdict.refusal).toBe(
      `${from}: its base-j.json names no cassette (an older record), which is accepted only for firstrun-hybrid-f4, and this run uses journeys-f5`
    );
  });
});

describe("the base a run clones, read before the slots", () => {
  let folder: string;
  beforeAll(async () => {
    folder = await realpath(await mkdtemp(join(tmpdir(), "journeys-base-from-")));
  });
  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  /**
   * A base folder `<run>/profiles/base` with its `base-empty` twin and its `<run>/base-j.json` (the
   * record as written, or raw text; none when null).
   */
  async function baseOf(
    name: string,
    record: BaseJRecord | string | null,
    options: { twin?: boolean } = {}
  ): Promise<string> {
    const run = join(folder, name);
    const base = join(run, "profiles", "base");
    await mkdir(base, { recursive: true });
    if (options.twin !== false)
      await mkdir(join(run, "profiles", "base-empty"), { recursive: true });
    if (record !== null)
      await writeFile(
        join(run, "base-j.json"),
        typeof record === "string" ? record : JSON.stringify(record)
      );
    return base;
  }
  const knob = (from: string) => ({ MEMORA_JOURNEYS_BASE_FROM: from });

  it("is nothing when the knob is unset or blank", async () => {
    expect(await readBaseFrom({}, "journeys-f5")).toBeNull();
    expect(await readBaseFrom(knob("  "), "journeys-f5")).toBeNull();
  });

  it("refuses a base built on another cassette, naming both", async () => {
    const from = await baseOf("other", notRecording(recorded, { cassette: "firstrun-hybrid-f4" }));
    await expect(readBaseFrom(knob(from), "journeys-f5")).rejects.toThrow(
      /was built with the cassette firstrun-hybrid-f4, not journeys-f5/
    );
  });

  it("clones a base of the run's cassette without a warning", async () => {
    const from = await baseOf("same", notRecording(recorded));
    const read = await readBaseFrom(knob(from), "journeys-f5");
    expect(read).toMatchObject({ from, warning: null, record: { cassette: "journeys-f5" } });
  });

  it("accepts a base whose record names no cassette only on the default cassette, with one warning", async () => {
    const older = notRecording(recorded);
    delete older.cassette;
    const from = await baseOf("older", older);
    const read = await readBaseFrom(knob(from), defaultCassette);
    expect(read?.warning).toMatch(
      /names no cassette \(an older record\); accepted for firstrun-hybrid-f4/
    );
    expect(read?.record.cassette).toBeUndefined();
    await expect(readBaseFrom(knob(from), "journeys-f5")).rejects.toThrow(
      /names no cassette \(an older record\), which is accepted only for firstrun-hybrid-f4, and this run uses journeys-f5/
    );
  });

  it("requires an absolute path", async () => {
    await expect(readBaseFrom(knob("profiles/base"), "journeys-f5")).rejects.toThrow(
      /MEMORA_JOURNEYS_BASE_FROM must be an absolute path/
    );
  });

  it("refuses a path that does not exist", async () => {
    await expect(
      readBaseFrom(knob(join(folder, "nowhere", "base")), "journeys-f5")
    ).rejects.toThrow(/does not exist or cannot be reached/);
  });

  it("judges a link by the base it points at: a link to a record run's own base is refused", async () => {
    const real = await baseOf("linked-real", recorded);
    // A link whose own folder has a clean-looking record and a twin beside it.
    const clean = await baseOf("linked-clean", notRecording(recorded));
    const link = join(dirname(clean), "link");
    await symlink(real, link);
    await expect(readBaseFrom(knob(link), "journeys-f5")).rejects.toThrow(/record run's base/);
    // The same path to a base that is fine is followed and returned as its real path.
    const okLink = join(folder, "ok-link");
    await symlink(clean, okLink);
    const read = await readBaseFrom(knob(okLink), "journeys-f5");
    expect(read?.from).toBe(clean);
  });

  it("needs the base-empty twin beside the base", async () => {
    const from = await baseOf("no-twin", notRecording(recorded), { twin: false });
    await expect(readBaseFrom(knob(from), "journeys-f5")).rejects.toThrow(/has no base-empty twin/);
  });

  it("refuses a record run's own base, a base without a record and a record that is not JSON", async () => {
    await expect(readBaseFrom(knob(await baseOf("rec", recorded)), "journeys-f5")).rejects.toThrow(
      /record run's base/
    );
    await expect(readBaseFrom(knob(await baseOf("none", null)), "journeys-f5")).rejects.toThrow(
      /has no base-j.json beside its run/
    );
    await expect(readBaseFrom(knob(await baseOf("junk", "{")), "journeys-f5")).rejects.toThrow(
      /base-j.json is not JSON/
    );
  });
});

describe("the record of a stub base", () => {
  it("is the record run's, not recording, naming the cassette and the record it was made from", () => {
    const stub = stubBaseRecord(recorded, {
      cassette: "journeys-f5",
      madeAt: "2026-11-19T06:00:00.000Z"
    });
    expect(stub).toEqual(
      notRecording(recorded, {
        cassette: "journeys-f5",
        madeFromRecord: { run: recorded.run, madeAt: "2026-11-19T06:00:00.000Z" }
      })
    );
    expect("recording" in stub).toBe(false);
    expect(baseFromVerdict(stub, "journeys-f5", "/x/stub/profiles/base")).toEqual({
      refusal: null,
      warning: null
    });
  });

  it("is made only from a record run's base", () => {
    expect(() =>
      stubBaseRecord(notRecording(recorded), {
        cassette: "journeys-f5",
        madeAt: "2026-11-19T06:00:00.000Z"
      })
    ).toThrow(/is not a record run's/);
  });
});
