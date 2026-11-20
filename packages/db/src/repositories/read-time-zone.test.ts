import type { QueryResult } from "pg";
import { describe, expect, it, vi } from "vitest";

import { readTimeZone } from "./read-time-zone.js";
import type { Queryable } from "./types.js";

/** A database that knows the zones in `known`, counting its lookups. */
function database(known: string[], fail = 0) {
  let failures = fail;
  const query = vi.fn(async (_text: string, values?: readonly unknown[]) => {
    if (failures > 0) {
      failures -= 1;
      throw new Error("connection lost");
    }
    return { rows: [{ known: known.includes(String(values?.[0])) }] } as unknown as QueryResult;
  });
  return { db: { query } as unknown as Queryable, query };
}

describe("readTimeZone", () => {
  it("keeps a zone PostgreSQL knows and checks each name once per process", async () => {
    const { db, query } = database(["Pacific/Chatham"]);
    const warn = vi.fn();
    expect(await readTimeZone(db, "Pacific/Chatham", warn)).toBe("Pacific/Chatham");
    expect(await readTimeZone(db, "Pacific/Chatham", warn)).toBe("Pacific/Chatham");
    expect(query).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it("reads in UTC, with one warning line, a zone PostgreSQL does not know", async () => {
    const { db, query } = database([]);
    const warn = vi.fn();
    expect(await readTimeZone(db, "Atlantis/Poseidonis", warn)).toBe("UTC");
    expect(await readTimeZone(db, "Atlantis/Poseidonis", warn)).toBe("UTC");
    expect(query).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain("Atlantis/Poseidonis");
  });

  it("never asks about UTC and asks again after a failed lookup", async () => {
    const { db, query } = database(["Antarctica/Troll"], 1);
    expect(await readTimeZone(db, "UTC")).toBe("UTC");
    expect(query).not.toHaveBeenCalled();
    await expect(readTimeZone(db, "Antarctica/Troll")).rejects.toThrow("connection lost");
    expect(await readTimeZone(db, "Antarctica/Troll")).toBe("Antarctica/Troll");
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("defaults to the process's zone", async () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const { db } = database([zone]);
    expect(await readTimeZone(db)).toBe(zone);
  });
});
