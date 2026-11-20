import type { Queryable } from "./types.js";

/**
 * The zone a read counts local days in ("new this week", "changed today", `topics.history`):
 * the one asked for, else the process's. PostgreSQL computes the days (`topicWindowStartSql`), so
 * the zone must be one it knows: each name is checked once per process against
 * `pg_timezone_names` (a lookup that never fails, so it is safe inside a read's transaction), and
 * one it does not know reads in UTC, with one warning line.
 */
export async function readTimeZone(
  db: Queryable,
  zone?: string,
  warn: (line: string) => void = console.warn
): Promise<string> {
  const wanted = zone ?? processTimeZone();
  if (wanted === "UTC") return wanted;
  let known = checked.get(wanted);
  if (!known) {
    known = db
      .query<{ known: boolean }>(
        "select exists (select 1 from pg_timezone_names where name = $1) as known",
        [wanted]
      )
      .then((result) => {
        const ok = result.rows[0]?.known === true;
        if (!ok) warn(`Time zone "${wanted}" is not known to PostgreSQL; local days read in UTC.`);
        return ok;
      });
    checked.set(wanted, known);
    // A failed lookup (a lost connection) is asked again next time.
    known.catch(() => checked.delete(wanted));
  }
  return (await known) ? wanted : "UTC";
}

const checked = new Map<string, Promise<boolean>>();

function processTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return typeof zone === "string" && zone.length > 0 ? zone : "UTC";
}
