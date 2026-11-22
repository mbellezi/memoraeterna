// Data facts only (no layout, no bar): what history the clone stores.
import { resolve } from "node:path";
import pg from "pg";
import { startProfileServer } from "../../lib/profile-server.js";

const repoRoot = resolve(import.meta.dirname, "../../..");
const profile = process.argv[2]!;
const queries = process.argv.slice(3);
const server = await startProfileServer(profile, { repoRoot, allowIncomplete: true });
const pool = new pg.Pool({
  connectionString: server.connectionString,
  max: 1,
  options: "-c default_transaction_read_only=on -c statement_timeout=120000"
});
try {
  for (const q of queries) {
    const r = await pool.query(q);
    console.log(`## ${q}`);
    console.table(r.rows);
  }
} catch (e) {
  console.error(String(e));
} finally {
  await pool.end();
  await server.stop();
}
