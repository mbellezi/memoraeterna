import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, lstat, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import type { PoolClient } from "pg";
import { z } from "zod";

import {
  closePgPool,
  createPgPool,
  PostgresSidecarManager,
  legacyClaimCleanupDefaults,
  type PgPool,
  removeLegacyClaimNodes,
  removeOrphanEntityNodes,
  resolvePostgresSidecarPaths,
  runMigrations
} from "../index.js";

/**
 * Real-database check of migration `0068_f6_legacy_drop` (F6 D31, T210; spec 3.7).
 *
 *   npm run db:f6-drop:verify -w @app/db                     a temporary sidecar of its own
 *   npm run db:f6-drop:verify -w @app/db -- --profile <dir>  gate M: a scratch clone of a base
 *
 * What it drops is read from the migration's own statements (`DROP TABLE`, `DROP COLUMN`,
 * `DROP CONSTRAINT`), so the check follows the file it verifies and names no dropped object itself.
 * Each run: before (the rows in each dropped table and column), the migration (timed), after (the
 * dropped objects are gone, no foreign key references a dropped table, every kept table's columns,
 * constraints, indexes, triggers, functions, views and enums are equal minus the dropped columns and
 * the definitions on them, every kept table's row count is equal), then `removeLegacyClaimNodes`
 * (timed) leaves 0 `Claim` vertices and the rest of the graph as it was, and a second run removes
 * nothing. The sidecar mode seeds rows (`verify-f6-drop.seed.sql`) and a graph with claims, and also
 * checks an empty database seeded from the baseline (no graph there: the cleanup removes nothing and
 * creates nothing). The profile mode starts PostgreSQL only on a clone strictly inside
 * `<repo>/.cache/f6/scratch/` whose cluster already exists; it applies any earlier pending
 * migration first, never a later one, and leaves the clone migrated. Exit 0 or 1 with one JSON line;
 * the clone's password is never printed.
 */
const migrationName = "0068_f6_legacy_drop";
const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const workspaceRoot = resolve(packageRoot, "../..");
const migrationsFolder = resolve(packageRoot, "drizzle");
const seedFolder = resolve(packageRoot, "seed");
const fixtureFile = resolve(dirname(fileURLToPath(import.meta.url)), "verify-f6-drop.seed.sql");
const graphName = "memora_knowledge";

interface Journal {
  entries: Array<{ tag: string; when: number }>;
}

interface Dropped {
  tables: string[];
  columns: Array<{ table: string; column: string }>;
  constraints: Array<{ table: string; name: string }>;
  /** The claim-only entity delete, with the dropped link table it reads. */
  deletes: Array<{ link: string; statement: string }>;
}

const statementForms = {
  table: /^DROP TABLE "([a-z_]+)";?$/u,
  column: /^ALTER TABLE "([a-z_]+)" DROP COLUMN "([a-z_]+)";?$/u,
  constraint: /^ALTER TABLE "([a-z_]+)" DROP CONSTRAINT "([a-z0-9_]+)";?$/u,
  claimOnlyEntities: new RegExp(
    [
      '^DELETE FROM "entities" e WHERE EXISTS \\(SELECT 1 FROM "([a-z_]+)" l WHERE l\\.entity_id = e\\.id\\)',
      'AND NOT EXISTS \\(SELECT 1 FROM "entity_mentions" m WHERE m\\.entity_id = e\\.id\\)',
      'AND NOT EXISTS \\(SELECT 1 FROM "atomic_note_entity_links" n WHERE n\\.entity_id = e\\.id\\)',
      'AND NOT EXISTS \\(SELECT 1 FROM "entity_relations" r WHERE r\\.subject_entity_id = e\\.id OR r\\.object_entity_id = e\\.id\\);?$'
    ].join(" "),
    "u"
  )
} as const;

/**
 * The objects 0068 drops, from its statements. Every statement (between breakpoints, comment lines
 * left out) must be one of the three forms above: an unrecognised one, or a `CASCADE`, fails.
 */
export function droppedBy(sql: string): Dropped {
  const dropped: Dropped = { tables: [], columns: [], constraints: [], deletes: [] };
  for (const part of sql.split("--> statement-breakpoint")) {
    const statement = part
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join(" ")
      .replace(/\s+/gu, " ")
      .trim();
    if (statement === "") continue;
    assert.doesNotMatch(statement, /\bcascade\b/iu, "0068 uses no CASCADE");
    const table = statementForms.table.exec(statement);
    const column = statementForms.column.exec(statement);
    const constraint = statementForms.constraint.exec(statement);
    const claimOnly = statementForms.claimOnlyEntities.exec(statement);
    if (table) dropped.tables.push(table[1]!);
    else if (claimOnly) {
      assert.equal(dropped.tables.length, 0, "the claim-only entities go before the link table");
      dropped.deletes.push({ link: claimOnly[1]!, statement });
    } else if (column) dropped.columns.push({ table: column[1]!, column: column[2]! });
    else if (constraint) dropped.constraints.push({ table: constraint[1]!, name: constraint[2]! });
    else assert.fail(`0068 holds a statement the verifier does not recognise: ${statement}`);
  }
  return dropped;
}

// ---------------------------------------------------------------------------------------------
// Shape and counts

async function tableNames(db: Queryable): Promise<string[]> {
  const result = await db.query<{ name: string }>(
    `select relname as name from pg_class
      where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') order by relname`
  );
  return result.rows.map((row) => row.name);
}

type Queryable = Pick<PoolClient, "query">;

async function tableCounts(db: Queryable): Promise<Record<string, number>> {
  const names = await tableNames(db);
  const result = await db.query<Record<string, number>>(
    `select ${names.map((name) => `(select count(*) from "${name}")::int as "${name}"`).join(", ")}`
  );
  return result.rows[0]!;
}

interface Shape {
  tables: string[];
  columns: string[];
  constraints: string[];
  indexes: string[];
  triggers: string[];
  functions: string[];
  views: string[];
  enums: string[];
}

/** Everything a migration could touch in `public`, as sorted lines (column order is not shape). */
async function shape(db: PgPool): Promise<Shape> {
  const lines = async (text: string) =>
    (await db.query<{ line: string }>(text)).rows.map((row) => row.line);
  return {
    tables: await tableNames(db),
    columns: await lines(
      `select table_name || '.' || column_name || ' ' || udt_name || ' ' || is_nullable || ' '
              || coalesce(column_default, '') as line
         from information_schema.columns where table_schema = 'public' order by 1`
    ),
    constraints: await lines(
      `select conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) as line
         from pg_constraint where connamespace = 'public'::regnamespace order by 1`
    ),
    indexes: await lines(
      `select indexname || ' ' || indexdef as line from pg_indexes where schemaname = 'public' order by 1`
    ),
    triggers: await lines(
      `select tgrelid::regclass::text || ' ' || tgname || ' ' || pg_get_triggerdef(t.oid) as line
         from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where not tgisinternal and c.relnamespace = 'public'::regnamespace order by 1`
    ),
    functions: await lines(
      `select proname as line from pg_proc where pronamespace = 'public'::regnamespace order by 1`
    ),
    views: await lines(
      `select viewname || ' ' || definition as line from pg_views where schemaname = 'public' order by 1`
    ),
    enums: await lines(
      `select t.typname || ' ' || string_agg(e.enumlabel, ',' order by e.enumsortorder) as line
         from pg_type t join pg_enum e on e.enumtypid = t.oid
        where t.typnamespace = 'public'::regnamespace group by t.typname order by 1`
    )
  };
}

/** Definitions on the dropped columns, read from the catalog before the migration. */
interface OnDropped {
  /** Constraint names: the listed foreign keys and the columns' NOT NULL constraints. */
  constraints: string[];
}

/** The shape before minus what 0068 drops: the dropped tables, columns and definitions on them. */
function withoutDropped(before: Shape, dropped: Dropped, on: OnDropped): Shape {
  const droppedTable = (table: string) => dropped.tables.includes(table);
  const columnsOf = (table: string) =>
    dropped.columns.filter((entry) => entry.table === table).map((entry) => entry.column);
  const head = (line: string) => line.split(" ")[0]!;
  const second = (line: string) => line.split(" ")[1] ?? "";
  const indexTable = (line: string) => / ON (?:ONLY )?public\.([a-z_0-9]+) /u.exec(line)?.[1] ?? "";
  return {
    tables: before.tables.filter((table) => !droppedTable(table)),
    columns: before.columns.filter((line) => {
      const [table, column] = head(line).split(".") as [string, string];
      return !droppedTable(table) && !columnsOf(table).includes(column);
    }),
    constraints: before.constraints.filter(
      (line) => !droppedTable(head(line)) && !on.constraints.includes(second(line))
    ),
    // `verifyBefore` failed on any index over a dropped column, so only the tables' own go.
    indexes: before.indexes.filter((line) => !droppedTable(indexTable(line))),
    triggers: before.triggers.filter((line) => !droppedTable(head(line))),
    functions: before.functions,
    views: before.views,
    enums: before.enums
  };
}

function assertSameLines(actual: string[], expected: string[], message: string): void {
  const extra = actual.filter((line) => !expected.includes(line));
  const missing = expected.filter((line) => !actual.includes(line));
  assert.ok(
    extra.length === 0 && missing.length === 0,
    `${message}\n  only after: ${JSON.stringify(extra)}\n  only before: ${JSON.stringify(missing)}`
  );
}

/** The rows each dropped table holds and the non-null values each dropped column holds. */
async function droppedRows(db: PgPool, dropped: Dropped): Promise<Record<string, number>> {
  const rows: Record<string, number> = {};
  for (const table of dropped.tables)
    rows[table] = (
      await db.query<{ n: number }>(`select count(*)::int as n from "${table}"`)
    ).rows[0]!.n;
  for (const { table, column } of dropped.columns)
    rows[`${table}.${column}`] = (
      await db.query<{ n: number }>(
        `select count(*)::int as n from "${table}" where "${column}" is not null`
      )
    ).rows[0]!.n;
  return rows;
}

/**
 * The dropped objects exist before the migration, and nothing kept depends on them, read from the
 * catalog: every foreign key into a dropped table sits on a dropped table or a dropped column; the
 * only definitions on a dropped column are the listed foreign keys and its NOT NULL constraint (no
 * index, no other constraint, no view); no view reads a dropped table; no function body in
 * `public` names a dropped table or column.
 */
async function verifyBefore(db: PgPool, dropped: Dropped): Promise<OnDropped> {
  const before = await shape(db);
  for (const table of dropped.tables)
    assert.ok(before.tables.includes(table), `${table} exists before the migration`);
  for (const { table, column } of dropped.columns)
    assert.ok(
      before.columns.some((line) => line.startsWith(`${table}.${column} `)),
      `${table}.${column} exists before the migration`
    );
  const into = await db.query<{ owner: string; definition: string }>(
    `select conrelid::regclass::text as owner, pg_get_constraintdef(oid) as definition
       from pg_constraint where contype = 'f' and confrelid::regclass::text = any($1::text[])`,
    [dropped.tables]
  );
  for (const row of into.rows) {
    const onDroppedColumn = dropped.columns.some(
      (entry) =>
        entry.table === row.owner && row.definition.startsWith(`FOREIGN KEY (${entry.column})`)
    );
    assert.ok(
      dropped.tables.includes(row.owner) || onDroppedColumn,
      `a kept reference into a dropped table: ${row.owner} ${row.definition}`
    );
  }

  const keys = dropped.columns.map(({ table, column }) => `${table}.${column}`);
  const listed = dropped.constraints.map((entry) => entry.name);
  const constraints = await db.query<{ key: string; name: string; type: string }>(
    `select t.relname || '.' || a.attname as key, c.conname as name, c.contype::text as type
       from pg_constraint c
       join pg_class t on t.oid = c.conrelid
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
      where t.relnamespace = 'public'::regnamespace and t.relname || '.' || a.attname = any($1::text[])`,
    [keys]
  );
  for (const row of constraints.rows)
    assert.ok(
      (row.type === "f" && listed.includes(row.name)) || row.type === "n",
      `a definition on the dropped column ${row.key} that 0068 does not list: constraint ${row.name} (${row.type})`
    );
  const indexes = await db.query<{ key: string; name: string }>(
    `select t.relname || '.' || a.attname as key, i.relname as name
       from pg_index x
       join pg_class i on i.oid = x.indexrelid
       join pg_class t on t.oid = x.indrelid
       join pg_attribute a on a.attrelid = t.oid
      where t.relnamespace = 'public'::regnamespace
        and t.relname || '.' || a.attname = any($1::text[])
        and (a.attnum = any(x.indkey::int2[])
             or pg_get_expr(x.indexprs, x.indrelid) ~ ('\\m' || a.attname || '\\M')
             or pg_get_expr(x.indpred, x.indrelid) ~ ('\\m' || a.attname || '\\M'))`,
    [keys]
  );
  assert.deepEqual(
    indexes.rows.map((row) => `${row.key}: ${row.name}`),
    [],
    "no index reads a dropped column"
  );
  const views = await db.query<{ view: string; target: string }>(
    `select distinct r.ev_class::regclass::text as view,
            d.refobjid::regclass::text || coalesce('.' || a.attname, '') as target
       from pg_depend d
       join pg_rewrite r on r.oid = d.objid and d.classid = 'pg_rewrite'::regclass
       join pg_class t on t.oid = d.refobjid
       left join pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid and d.refobjsubid > 0
      where d.refclassid = 'pg_class'::regclass and r.ev_class <> d.refobjid
        and t.relnamespace = 'public'::regnamespace
        and (t.relname = any($1::text[]) or t.relname || '.' || a.attname = any($2::text[]))`,
    [dropped.tables, keys]
  );
  assert.deepEqual(views.rows, [], "no view reads a dropped table or column");
  const names = [...dropped.tables, ...dropped.columns.map((entry) => entry.column)];
  const functions = await db.query<{ name: string }>(
    `select proname as name from pg_proc
      where pronamespace = 'public'::regnamespace and prosrc ~* $1 order by 1`,
    [`\\m(${names.join("|")})\\M`]
  );
  assert.deepEqual(
    functions.rows.map((row) => row.name),
    [],
    "no function body in public names a dropped table or column"
  );
  return {
    constraints: [...new Set(constraints.rows.map((row) => row.name))]
  };
}

/** Kept tables above this many rows are counted but not checksummed (said in the output). */
export const checksumRowBound = 1_000_000;

/**
 * An order-independent checksum of each kept table's rows over its kept columns (the sum of a
 * 64-bit hash of each row's JSON without the dropped columns), for tables at or under the bound.
 */
async function keptChecksums(
  db: Queryable,
  dropped: Dropped,
  counts: Record<string, number>
): Promise<{ sums: Record<string, string>; skipped: Array<{ table: string; rows: number }> }> {
  const sums: Record<string, string> = {};
  const skipped: Array<{ table: string; rows: number }> = [];
  for (const [table, rows] of Object.entries(counts)) {
    if (dropped.tables.includes(table)) continue;
    if (rows > checksumRowBound) {
      skipped.push({ table, rows });
      continue;
    }
    const columns = dropped.columns.filter((entry) => entry.table === table).map((e) => e.column);
    sums[table] = (
      await db.query<{ sum: string }>(
        `select coalesce(sum(hashtextextended((to_jsonb(t) - $1::text[])::text, 0)::numeric), 0)::text
                as sum from "${table}" t`,
        [columns]
      )
    ).rows[0]!.sum;
  }
  return { sums, skipped };
}

/**
 * The newest `created_at` in the migration history; fails when it is later than 0068's journal
 * `when` (drizzle applies only migrations newer than the newest applied one, so it would skip 0068).
 */
async function historyNewest(db: PgPool, journal: Journal): Promise<number | null> {
  const max = (
    await db.query<{ max: string | null }>(
      "select max(created_at)::text as max from drizzle.__drizzle_migrations"
    )
  ).rows[0]?.max;
  const newest = max === null || max === undefined ? null : Number(max);
  const when = journal.entries.find((entry) => entry.tag === migrationName)!.when;
  assert.ok(
    newest === null || newest < when,
    `a migration created at ${newest}, after 0068 (${when}), is already applied: drizzle would skip 0068`
  );
  return newest;
}

/** What gate M records before the drop (spec 3.7, T210 round 2); fails on what must be 0. */
async function gateFacts(db: PgPool, dropped: Dropped, journal: Journal) {
  const historyMaxCreatedAt = await historyNewest(db, journal);
  const when = journal.entries.find((entry) => entry.tag === migrationName)!.when;
  // The link table is the dropped table with an entity column; the claims table the other one.
  const link = (
    await db.query<{ table: string }>(
      `select table_name as table from information_schema.columns
        where table_schema = 'public' and table_name = any($1::text[]) and column_name = 'entity_id'`,
      [dropped.tables]
    )
  ).rows[0]?.table;
  assert.ok(link, "one dropped table links entities");
  const claims = dropped.tables.find((table) => table !== link)!;
  const fk = dropped.constraints[0]!;
  const claimColumn = dropped.columns.find((entry) => entry.table === fk.table)!.column;
  const count = async (text: string, values: unknown[] = []) =>
    Number((await db.query<{ n: string }>(`select (${text})::text as n`, values)).rows[0]?.n ?? 0);
  const linksWithClaimOnly = await count(
    `select count(*) from "${fk.table}" where "${claimColumn}" is not null
        and (chunk_id is null or source_item_id is null)`
  );
  assert.equal(linksWithClaimOnly, 0, "no note link exists only through a claim");
  const claimOnly = (
    await db.query<{ id: string }>(
      `select distinct l.entity_id as id from "${link}" l
        where not exists (select 1 from entity_mentions m where m.entity_id = l.entity_id)
          and not exists (select 1 from atomic_note_entity_links n where n.entity_id = l.entity_id)
          and not exists (select 1 from entity_relations r
                           where r.subject_entity_id = l.entity_id or r.object_entity_id = l.entity_id)`
    )
  ).rows.map((row) => row.id);
  const tablespaces =
    (await count(
      `select count(*) from pg_class where reltablespace <> 0 and reltablespace not in
         (select oid from pg_tablespace where spcname in ('pg_default', 'pg_global'))`
    )) +
    (await count(
      "select count(*) from pg_tablespace where spcname not in ('pg_default', 'pg_global')"
    ));
  assert.equal(tablespaces, 0, "no non-default tablespace");
  return {
    facts: {
      historyCount: await historyCount(db),
      historyMaxCreatedAt,
      migrationWhen: when,
      claimRows: await count(`select count(*) from "${claims}"`),
      claimEntityLinkRows: await count(`select count(*) from "${link}"`),
      linksWithClaimOnly,
      claimOnlyEntities: claimOnly.length,
      nonDefaultTablespaces: tablespaces
    },
    claimOnly,
    link
  };
}

async function verifyAfter(db: PgPool, dropped: Dropped, label: string): Promise<void> {
  for (const table of dropped.tables) {
    const found = await db.query<{ name: string | null }>("select to_regclass($1)::text as name", [
      `public.${table}`
    ]);
    assert.equal(found.rows[0]?.name, null, `${label}: ${table} is gone`);
  }
  for (const { table, column } of dropped.columns) {
    const found = await db.query(
      `select 1 from information_schema.columns
        where table_schema = 'public' and table_name = $1 and column_name = $2`,
      [table, column]
    );
    assert.equal(found.rowCount, 0, `${label}: ${table}.${column} is gone`);
  }
  for (const { name } of dropped.constraints) {
    const found = await db.query("select 1 from pg_constraint where conname = $1", [name]);
    assert.equal(found.rowCount, 0, `${label}: constraint ${name} is gone`);
  }
  const references = await db.query<{ line: string }>(
    `select conrelid::regclass::text || ' ' || pg_get_constraintdef(oid) as line
       from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`
  );
  const named = references.rows.filter((row) =>
    dropped.tables.some((table) =>
      new RegExp(`REFERENCES (?:public\\.)?${table}\\(`, "u").test(row.line)
    )
  );
  assert.deepEqual(named, [], `${label}: no foreign key references a dropped table`);
}

// ---------------------------------------------------------------------------------------------
// Graph

interface GraphCounts {
  graph: boolean;
  claims: number;
  claimEdges: number;
  vertices: number;
  edges: number;
}

async function withClient<T>(db: PgPool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    return await run(client);
  } finally {
    client.release();
  }
}

/**
 * The graph's vertices and edges, and the `Claim` vertices with their edges (all 0 without the
 * graph), read in SQL from AGE's label tables: an unlabelled Cypher pattern over a large graph
 * plans nested loops (minutes on a clone), and the counts must stay cheap on the reference bases.
 * Every label table inherits `_ag_label_vertex` or `_ag_label_edge`, so the parents count them all.
 */
async function graphCounts(db: PgPool): Promise<GraphCounts> {
  const extension = await db.query("select 1 from pg_extension where extname = 'age'");
  const graph =
    extension.rowCount !== 0 &&
    (await db.query("select 1 from ag_catalog.ag_graph where name = $1", [graphName])).rowCount !==
      0;
  if (!graph) return { graph: false, claims: 0, claimEdges: 0, vertices: 0, edges: 0 };
  const count = async (text: string) =>
    Number((await db.query<{ n: string }>(`select (${text})::text as n`)).rows[0]?.n ?? 0);
  const schema = `"${graphName}"`;
  const label = await db.query(
    `select 1 from ag_catalog.ag_label l join ag_catalog.ag_graph g on g.graphid = l.graph
      where g.name = $1 and l.name = 'Claim'`,
    [graphName]
  );
  const claimIds = `select id from ${schema}."Claim"`;
  return {
    graph: true,
    claims: label.rowCount === 0 ? 0 : await count(`select count(*) from ${schema}."Claim"`),
    claimEdges:
      label.rowCount === 0
        ? 0
        : await count(
            `select count(*) from ${schema}._ag_label_edge
              where start_id operator(ag_catalog.=) any (${claimIds})
                 or end_id operator(ag_catalog.=) any (${claimIds})`
          ),
    vertices: await count(`select count(*) from ${schema}._ag_label_vertex`),
    edges: await count(`select count(*) from ${schema}._ag_label_edge`)
  };
}

/** `Entity` vertices whose `entities` row is gone, and the edges that touch them. */
async function orphanEntityCounts(db: PgPool): Promise<{ vertices: number; edges: number }> {
  const extension = await db.query("select 1 from pg_extension where extname = 'age'");
  if (extension.rowCount === 0) return { vertices: 0, edges: 0 };
  const ready = await db.query(
    `select 1 from ag_catalog.ag_label l join ag_catalog.ag_graph g on g.graphid = l.graph
      where g.name = $1 and l.name = 'Entity'`,
    [graphName]
  );
  if (ready.rowCount === 0) return { vertices: 0, edges: 0 };
  const schema = `"${graphName}"`;
  const ids = `select v.id from ${schema}."Entity" v where not exists (select 1 from public.entities e
    where e.id::text = trim(both '"' from ag_catalog.agtype_access_operator(v.properties, '"id"'::ag_catalog.agtype)::text))`;
  const count = async (text: string) =>
    Number((await db.query<{ n: string }>(`select (${text})::text as n`)).rows[0]?.n ?? 0);
  return {
    vertices: await count(`select count(*) from (${ids}) o`),
    edges: await count(
      `select count(*) from ${schema}._ag_label_edge
        where start_id operator(ag_catalog.=) any (${ids}) or end_id operator(ag_catalog.=) any (${ids})`
    )
  };
}

/**
 * Runs the start's graph cleanup twice (timed): the Claim vertices, then the Entity vertices whose
 * row is gone. The first run leaves the rest of the graph; the second removes 0.
 */
async function verifyClaimCleanup(db: PgPool, label: string, batchSize: number) {
  const before = await graphCounts(db);
  // The whole cleanup, timed: gate M learns whether one start's budget would finish it.
  const run = await withClient(db, (client) =>
    removeLegacyClaimNodes(client, { batchSize, budgetMs: Number.POSITIVE_INFINITY })
  );
  const after = await graphCounts(db);
  assert.equal(run.removed, before.claims, `${label}: every Claim vertex is removed`);
  assert.deepEqual(
    after,
    {
      graph: before.graph,
      claims: 0,
      claimEdges: 0,
      vertices: before.vertices - before.claims,
      edges: before.edges - before.claimEdges
    },
    `${label}: only the Claim vertices and their edges leave the graph`
  );
  const again = await withClient(db, (client) =>
    removeLegacyClaimNodes(client, { batchSize, budgetMs: 0 })
  );
  assert.equal(again.removed, 0, `${label}: a second run removes 0`);
  assert.deepEqual(await graphCounts(db), after, `${label}: a second run changes nothing`);

  const orphans = await orphanEntityCounts(db);
  const sweep = await withClient(db, (client) =>
    removeOrphanEntityNodes(client, { batchSize, budgetMs: Number.POSITIVE_INFINITY })
  );
  assert.equal(sweep.removed, orphans.vertices, `${label}: every stale Entity vertex is removed`);
  const swept = {
    ...after,
    vertices: after.vertices - orphans.vertices,
    edges: after.edges - orphans.edges
  };
  assert.deepEqual(
    await graphCounts(db),
    swept,
    `${label}: only the stale Entity vertices and their edges leave the graph`
  );
  const sweptAgain = await withClient(db, (client) =>
    removeOrphanEntityNodes(client, { batchSize, budgetMs: 0 })
  );
  assert.equal(sweptAgain.removed, 0, `${label}: a second sweep removes 0`);
  assert.deepEqual(await graphCounts(db), swept, `${label}: a second sweep changes nothing`);
  return {
    orphanEntityNodesBefore: orphans.vertices,
    orphanEntityEdgesBefore: orphans.edges,
    orphanEntityRemovalMs: sweep.ms,
    orphanEntityBatches: sweep.batches,
    claimNodesBefore: before.claims,
    claimEdgesBefore: before.claimEdges,
    claimRemovalMs: run.ms,
    claimBatches: run.batches,
    claimBatchSize: batchSize,
    claimCleanupFitsOneStart: run.ms + sweep.ms <= legacyClaimCleanupDefaults.budgetMs
  };
}

/** A graph with two `Claim` vertices (and their edges), a stale `Entity`, and vertices that stay. */
async function seedGraph(db: PgPool): Promise<void> {
  await withClient(db, async (client) => {
    await client.query("create extension if not exists age");
    await client.query("load 'age'");
    await client.query(`set search_path = ag_catalog, "$user", public`);
    await client.query("select ag_catalog.create_graph($1)", [graphName]);
    const run = (statement: string) =>
      client.query(`select * from cypher('${graphName}', $$ ${statement} $$) as (v agtype)`);
    const chunk = "00000000-0000-4000-8000-000000000003";
    const entity = "00000000-0000-4000-8000-000000000021";
    await run(`CREATE (:Chunk {id: '${chunk}'}) RETURN 1`);
    await run(`CREATE (:Entity {id: '${entity}'}) RETURN 1`);
    await run(
      `MATCH (e:Entity {id: '${entity}'}) CREATE (:AtomicNote {id: '00000000-0000-4000-8000-000000000011'})-[:ABOUT]->(e) RETURN 1`
    );
    for (const claim of [
      "00000000-0000-4000-8000-000000000031",
      "00000000-0000-4000-8000-000000000032"
    ])
      await run(
        `MATCH (k:Chunk {id: '${chunk}'}) CREATE (:Claim {id: '${claim}'})-[:SUPPORTED_BY]->(k) RETURN 1`
      );
    await run(
      `MATCH (c:Claim {id: '00000000-0000-4000-8000-000000000031'}), (e:Entity {id: '${entity}'}) CREATE (c)-[:ABOUT]->(e) RETURN 1`
    );
    // Entity 22, which only claim 32 links in the tables, with a stale mention edge: 0068 deletes
    // its row, and the start's sweep removes the vertex.
    const claimOnly = "00000000-0000-4000-8000-000000000022";
    await run(
      `MATCH (k:Chunk {id: '${chunk}'}) CREATE (:Entity {id: '${claimOnly}'})-[:MENTIONED_IN]->(k) RETURN 1`
    );
    await run(
      `MATCH (c:Claim {id: '00000000-0000-4000-8000-000000000032'}), (e:Entity {id: '${claimOnly}'}) CREATE (c)-[:ABOUT]->(e) RETURN 1`
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Migration steps

/**
 * Applies the journal up to the migration before 0068 (`through: false`) or through it, from a copy
 * of the folder in `workDir`; returns the number of journal entries applied.
 */
async function migrateTo(
  db: PgPool,
  journal: Journal,
  workDir: string,
  through: boolean
): Promise<number> {
  const folder = join(workDir, through ? "migrations-through" : "migrations-before");
  await cp(migrationsFolder, folder, { recursive: true });
  const position = journal.entries.findIndex((entry) => entry.tag === migrationName);
  assert.ok(position > 0, "0068 is in the journal");
  const count = position + (through ? 1 : 0);
  await writeFile(
    join(folder, "meta/_journal.json"),
    JSON.stringify({ ...journal, entries: journal.entries.slice(0, count) }, null, 2)
  );
  await runMigrations(db, folder);
  return count;
}

async function historyCount(db: PgPool): Promise<number> {
  const result = await db.query<{ count: string }>(
    "select count(*)::text as count from drizzle.__drizzle_migrations"
  );
  return Number(result.rows[0]?.count ?? 0);
}

/** Before, migrate (timed), after, on a database already at the migration before 0068. */
async function verifyDrop(db: PgPool, journal: Journal, workDir: string, dropped: Dropped) {
  const on = await verifyBefore(db, dropped);
  const gate = await gateFacts(db, dropped, journal);
  const before = await shape(db);
  const countsBefore = await tableCounts(db);
  const sumsBefore = await keptChecksums(db, dropped, countsBefore);
  // What the kept tables must hold after: before, or, when 0068 deletes the claim-only entities,
  // the state after its delete statements (and their cascades), measured in a rolled-back
  // transaction.
  const expectedAfter = dropped.deletes.length
    ? await withClient(db, async (client) => {
        await client.query("begin");
        try {
          for (const { statement } of dropped.deletes) await client.query(statement);
          const counts = await tableCounts(client);
          return { counts, sums: (await keptChecksums(client, dropped, counts)).sums };
        } finally {
          await client.query("rollback");
        }
      })
    : { counts: countsBefore, sums: sumsBefore.sums };
  const rowsBefore = await droppedRows(db, dropped);
  const historyBefore = await historyCount(db);

  const started = performance.now();
  const through = await migrateTo(db, journal, workDir, true);
  const migrationMs = Math.round(performance.now() - started);
  assert.equal(await historyCount(db), historyBefore + 1, "only 0068 ran");
  assert.equal(historyBefore + 1, through, "the history holds every migration through 0068");
  await verifyAfter(db, dropped, "migrated");

  const countsAfter = await tableCounts(db);
  const keptCounts = Object.fromEntries(
    Object.entries(expectedAfter.counts).filter(([table]) => !dropped.tables.includes(table))
  );
  assert.deepEqual(countsAfter, keptCounts, "the row count of every kept table is as expected");
  const sumsAfter = await keptChecksums(db, dropped, countsAfter);
  assert.deepEqual(
    sumsAfter.sums,
    expectedAfter.sums,
    "every kept table's rows are as expected (checksum)"
  );
  const after = await shape(db);
  const expected = withoutDropped(before, dropped, on);
  for (const key of Object.keys(expected) as Array<keyof Shape>)
    assertSameLines(after[key], expected[key], `only the dropped definitions left: ${key}`);
  const claimOnlyEntitiesLeft = Number(
    (
      await db.query<{ n: string }>(
        "select count(*)::text as n from entities where id = any($1::uuid[])",
        [gate.claimOnly]
      )
    ).rows[0]?.n ?? 0
  );
  // What the claim-only delete removed, per table (its cascades included), from the rolled-back run.
  const claimOnlyDeleteRows = Object.fromEntries(
    Object.entries(countsBefore)
      .map(([table, n]) => [table, n - (expectedAfter.counts[table] ?? n)] as const)
      .filter(([, n]) => n !== 0)
  );
  return {
    migrationMs,
    gate: {
      ...gate.facts,
      claimOnlyEntitiesLeft,
      claimOnlyEntitiesDeleted: gate.facts.claimOnlyEntities - claimOnlyEntitiesLeft,
      claimOnlyDeleteRows,
      linkTable: gate.link
    },
    definitionsOnDroppedColumns: on.constraints,
    droppedRows: rowsBefore,
    keptTables: Object.keys(keptCounts).length,
    keptRows: Object.values(keptCounts).reduce((sum, n) => sum + n, 0),
    keptTablesWithRows: Object.values(keptCounts).filter((n) => n > 0).length,
    checksummedTables: Object.keys(sumsBefore.sums).length,
    checksumRowBound,
    checksumSkipped: sumsBefore.skipped,
    final: after
  };
}

// ---------------------------------------------------------------------------------------------
// Modes

async function sidecarMode(journal: Journal, dropped: Dropped) {
  const workDir = await mkdtemp(join(tmpdir(), "memora-f6-drop-db-"));
  const sidecar = resolvePostgresSidecarPaths({ cwd: workspaceRoot, env: process.env });
  const manager = new PostgresSidecarManager({
    binDir: sidecar.binDir,
    dataDir: join(workDir, "data"),
    database: "memora_f6_drop",
    user: "memora_f6_drop",
    password: `f6-drop-${randomUUID()}`,
    startupTimeoutMs: 30_000,
    shutdownTimeoutMs: 10_000
  });
  const pools: PgPool[] = [];
  try {
    const connection = await manager.start();
    const admin = createPgPool({ connectionString: connection.connectionString, max: 2 });
    pools.push(admin);
    const database = async (name: string) => {
      await admin.query(`create database ${name}`);
      const url = new URL(connection.connectionString);
      url.pathname = `/${name}`;
      const pool = createPgPool({ connectionString: url.toString(), max: 4 });
      pools.push(pool);
      return pool;
    };

    // 1. A database with history: every earlier migration, a row in each dropped table and
    // column, and a graph holding claims.
    const history = await database("memora_f6_drop_history");
    await migrateTo(history, journal, workDir, false);
    await history.query(await readFile(fixtureFile, "utf8"));
    const seeded = await droppedRows(history, dropped);
    for (const [object, n] of Object.entries(seeded))
      assert.ok(n > 0, `the fixture puts rows in ${object}`);
    await seedGraph(history);
    const drop = await verifyDrop(history, journal, workDir, dropped);
    // Batches of one: the loop runs, not only the first statement.
    const graphPresent = await verifyClaimCleanup(history, "with the graph", 1);
    assert.equal(graphPresent.claimNodesBefore, 2, "the graph held two Claim vertices");
    // The fixture's entity 22 is linked only by claim 32: 0068 deletes it, and keeps entity 21.
    assert.equal(drop.gate.claimOnlyEntities, 1, "the fixture holds one entity only a claim links");
    assert.equal(drop.gate.claimOnlyEntitiesLeft, 0, "0068 deletes that entity");
    assert.equal(drop.gate.claimOnlyEntitiesDeleted, 1, "0068 deletes one entity");
    assert.deepEqual(
      drop.gate.claimOnlyDeleteRows,
      { entities: 1, [drop.gate.linkTable]: 1 },
      "the delete takes the entity and its claim link"
    );
    assert.equal(graphPresent.orphanEntityNodesBefore, 1, "the sweep removes entity 22's vertex");
    assert.equal(graphPresent.orphanEntityEdgesBefore, 1, "and its stale mention edge");

    // 2. An empty database from the baseline: the same shape, and no graph to clean.
    const empty = await database("memora_f6_drop_empty");
    const baseline = await runMigrations(empty, migrationsFolder, { seedFolder });
    assert.ok(baseline.seed.seededMigrations.includes(migrationName), "the baseline carries 0068");
    await verifyAfter(empty, dropped, "baseline");
    await runMigrations(history, migrationsFolder, { seedFolder });
    const final = await shape(history);
    const seededShape = await shape(empty);
    for (const key of Object.keys(final) as Array<keyof Shape>)
      assertSameLines(seededShape[key], final[key], `baseline and pending paths agree: ${key}`);
    const graphAbsent = await verifyClaimCleanup(empty, "without the graph", 1);
    assert.equal((await graphCounts(empty)).graph, false, "the cleanup creates no graph");

    return {
      mode: "sidecar",
      migrations: journal.entries.length,
      dropped,
      droppedRows: drop.droppedRows,
      keptTables: drop.keptTables,
      keptTablesWithRows: drop.keptTablesWithRows,
      migrationMs: drop.migrationMs,
      gate: drop.gate,
      definitionsOnDroppedColumns: drop.definitionsOnDroppedColumns,
      checksummedTables: drop.checksummedTables,
      checksumRowBound: drop.checksumRowBound,
      checksumSkipped: drop.checksumSkipped,
      graphPresent,
      graphAbsent
    };
  } finally {
    for (const pool of pools.reverse()) await closePgPool(pool).catch(() => undefined);
    await manager.stop().catch(() => undefined);
    await rm(workDir, { recursive: true, force: true });
  }
}

/** The real path of a clone strictly inside `<repo>/.cache/f6/scratch/`, or a refusal. */
export async function scratchClone(path: string, root = workspaceRoot): Promise<string> {
  const scratch = join(root, ".cache", "f6", "scratch");
  const refusal = (why: string) =>
    new Error(
      `Refusing ${path}: ${why} (a clone must be a folder strictly inside ${scratch}${sep})`
    );
  if (!isAbsolute(path) || path.split(/[\\/]/u).includes(".."))
    throw refusal("not a plain absolute path");
  if (!existsSync(path)) throw refusal("it does not exist");
  // The scratch folder must be the checkout's own: a symlinked `.cache`, `f6` or `scratch` could
  // point anywhere, a real profile included.
  for (const part of [join(root, ".cache"), join(root, ".cache", "f6"), scratch])
    if (existsSync(part) && (await lstat(part)).isSymbolicLink())
      throw refusal(`${relative(root, part)} is a symlink`);
  const real = await realpath(path);
  const realScratch = existsSync(scratch) ? await realpath(scratch) : scratch;
  const inside = relative(realScratch, real);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside))
    throw refusal("outside the scratch folder");
  // The cluster and the descriptor must be the clone's own files, never a symlink out of it.
  for (const part of [
    "database",
    join("database", "postgres-data"),
    join("database", "dev-connection.json")
  ]) {
    const full = join(real, part);
    if (!existsSync(full)) throw refusal(`it has no ${part}`);
    if ((await realpath(full)) !== full) throw refusal(`${part} resolves outside the clone`);
  }
  const data = join(real, "database", "postgres-data");
  if (!existsSync(join(data, "PG_VERSION")))
    throw refusal("its cluster has no PG_VERSION (it would be created, not verified)");
  // A live server's pid: the sidecar manager would stop that server (`recoverPostmasterPid`), and
  // a copy taken while it ran is torn.
  if (existsSync(join(data, "postmaster.pid")))
    throw refusal("copied from a running server (postmaster.pid): stop the base and clone again");
  // Everything the server opens stays inside the clone: no tablespace, no configuration that
  // points elsewhere (the start also pins data_directory, hba_file and ident_file to the clone).
  const tablespaces = join(data, "pg_tblspc");
  if (existsSync(tablespaces) && (await readdir(tablespaces)).length > 0)
    throw refusal("its cluster has tablespaces (pg_tblspc is not empty)");
  for (const file of ["postgresql.conf", "postgresql.auto.conf"]) {
    const path = join(data, file);
    if (!existsSync(path)) continue;
    const setting = outsideSetting(await readFile(path, "utf8"));
    if (setting) throw refusal(`${file} sets ${setting}`);
  }
  return real;
}

/** The first active setting of a configuration file that can make the server read elsewhere. */
export function outsideSetting(conf: string): string | null {
  const keys = new Set([
    "data_directory",
    "config_file",
    "hba_file",
    "ident_file",
    "include",
    "include_dir",
    "include_if_exists"
  ]);
  for (const raw of conf.split("\n")) {
    const line = raw.replace(/#.*$/u, "").trim();
    const key = /^([a-z_]+)/u.exec(line)?.[1];
    if (key && keys.has(key)) return key;
  }
  return null;
}

/** Server options that pin the files a clone's server reads to the clone's own folder. */
export function cloneServerOptions(dataDir: string): string[] {
  return [
    "-c",
    `data_directory=${dataDir}`,
    "-c",
    `hba_file=${join(dataDir, "pg_hba.conf")}`,
    "-c",
    `ident_file=${join(dataDir, "pg_ident.conf")}`
  ];
}

const descriptorSchema = z
  .object({ database: z.string().min(1), user: z.string().min(1), password: z.string().min(1) })
  .passthrough();

async function profileMode(path: string, journal: Journal, dropped: Dropped) {
  const clone = await scratchClone(path);
  // A parse error could quote the file, which holds the password: the message says only which file.
  let descriptor: z.infer<typeof descriptorSchema>;
  try {
    descriptor = descriptorSchema.parse(
      JSON.parse(await readFile(join(clone, "database", "dev-connection.json"), "utf8"))
    );
  } catch {
    throw new Error(`The clone has no readable database/dev-connection.json: ${clone}`);
  }
  const workDir = await mkdtemp(join(tmpdir(), "memora-f6-drop-profile-"));
  const sidecar = resolvePostgresSidecarPaths({ cwd: workspaceRoot, env: process.env });
  const manager = new PostgresSidecarManager({
    binDir: sidecar.binDir,
    dataDir: join(clone, "database", "postgres-data"),
    database: descriptor.database,
    user: descriptor.user,
    password: descriptor.password,
    startupTimeoutMs: 120_000,
    shutdownTimeoutMs: 60_000,
    extraServerOptions: cloneServerOptions(join(clone, "database", "postgres-data"))
  });
  let pool: PgPool | null = null;
  try {
    const connection = await manager.start();
    pool = createPgPool({ connectionString: connection.connectionString, max: 4 });
    const position = journal.entries.findIndex((entry) => entry.tag === migrationName);
    const historyAtStart = await historyCount(pool);
    assert.ok(
      historyAtStart <= position,
      `the clone already holds ${historyAtStart} migrations (0068 is number ${position + 1}): clone the base again`
    );
    // Read before the earlier migrations run: a later migration already applied would make drizzle
    // skip every older one, 0068 included.
    const atStart = await historyNewest(pool, journal);
    const started = performance.now();
    await migrateTo(pool, journal, workDir, false);
    const earlierMs = Math.round(performance.now() - started);
    const drop = await verifyDrop(pool, journal, workDir, dropped);
    const cleanup = await verifyClaimCleanup(pool, "clone", legacyClaimCleanupDefaults.batchSize);
    return {
      mode: "profile",
      profile: relative(workspaceRoot, clone),
      migrations: journal.entries.length,
      historyAtStart,
      historyMaxCreatedAtStart: atStart,
      earlierPending: position - historyAtStart,
      earlierMs,
      dropped,
      droppedRows: drop.droppedRows,
      keptTables: drop.keptTables,
      keptTablesWithRows: drop.keptTablesWithRows,
      keptRows: drop.keptRows,
      migrationMs: drop.migrationMs,
      gate: drop.gate,
      definitionsOnDroppedColumns: drop.definitionsOnDroppedColumns,
      checksummedTables: drop.checksummedTables,
      checksumRowBound: drop.checksumRowBound,
      checksumSkipped: drop.checksumSkipped,
      graph: (await graphCounts(pool)).graph,
      ...cleanup
    };
  } finally {
    if (pool) await closePgPool(pool).catch(() => undefined);
    await manager.stop().catch(() => undefined);
    await rm(workDir, { recursive: true, force: true });
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const started = performance.now();
  try {
    const flag = argv.indexOf("--profile");
    const profile = flag >= 0 ? argv[flag + 1] : undefined;
    if (flag >= 0 && !profile) throw new Error("--profile needs the clone's absolute path");
    const journal = JSON.parse(
      await readFile(join(migrationsFolder, "meta/_journal.json"), "utf8")
    ) as Journal;
    const dropped = droppedBy(
      await readFile(join(migrationsFolder, `${migrationName}.sql`), "utf8")
    );
    assert.equal(dropped.tables.length, 2, "0068 drops two tables");
    assert.equal(dropped.columns.length, 3, "0068 drops three columns");
    const result = profile
      ? await profileMode(profile, journal, dropped)
      : await sidecarMode(journal, dropped);
    console.info(
      JSON.stringify({ ok: true, ...result, totalMs: Math.round(performance.now() - started) })
    );
    return 0;
  } catch (error) {
    console.info(
      JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        totalMs: Math.round(performance.now() - started)
      })
    );
    return 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = await main(process.argv.slice(2));
