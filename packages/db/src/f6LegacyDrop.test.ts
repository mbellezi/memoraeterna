import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import * as schema from "./schema.js";
import {
  cloneServerOptions,
  droppedBy,
  outsideSetting,
  scratchClone
} from "./scripts/verify-f6-drop.js";

// Migration 0068 (F6 D31, T210, spec 3.7): the static half of `npm run db:f6-drop:verify`, which
// applies it to a real database (and, for gate M, to a scratch clone of a base).
const drizzleFolder = resolve(import.meta.dirname, "../drizzle");
const migration = await readFile(join(drizzleFolder, "0068_f6_legacy_drop.sql"), "utf8");
const statements = migration
  .split("\n")
  .filter((line) => !line.startsWith("--"))
  .join("\n");

describe("F6 legacy drop (migration 0068)", () => {
  it("drops the claims, their link to notes and the two dead profile columns, in order", () => {
    expect(droppedBy(migration)).toEqual({
      tables: ["claim_entity_links", "claims"],
      columns: [
        { table: "atomic_note_source_links", column: "claim_id" },
        { table: "ai_profile_sets", column: "privacy_mode" },
        { table: "ai_profile_tasks", column: "fallback_policy" }
      ],
      constraints: [
        {
          table: "atomic_note_source_links",
          name: "atomic_note_source_links_claim_id_claims_id_fk"
        }
      ],
      deletes: [
        { link: "claim_entity_links", statement: expect.stringMatching(/^DELETE FROM "entities"/u) }
      ]
    });
    // The reference goes first, then the link table, then the table it links (no CASCADE).
    const order = [
      'DROP CONSTRAINT "atomic_note_source_links_claim_id_claims_id_fk"',
      'DROP COLUMN "claim_id"',
      'DROP TABLE "claim_entity_links"',
      'DROP TABLE "claims"'
    ].map((text) => statements.indexOf(text));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(statements).not.toMatch(/cascade/iu);
    expect(statements).not.toMatch(/ROW LEVEL SECURITY/u);
  });

  it("refuses a migration that uses CASCADE", () => {
    expect(() => droppedBy('DROP TABLE "claims" CASCADE;')).toThrow(/CASCADE/u);
    expect(droppedBy('-- CASCADE in a comment is fine\nDROP TABLE "claims";').tables).toEqual([
      "claims"
    ]);
  });

  it("refuses a statement it does not recognise, so nothing the verifier cannot see runs", () => {
    const breakpoint = "--> statement-breakpoint\n";
    for (const statement of [
      'DROP TABLE IF EXISTS "claims";',
      'DROP INDEX "claims_hash_idx";',
      'UPDATE "entities" SET "confidence" = 0;',
      'DELETE FROM "entities";',
      'ALTER TABLE "claims" RENAME TO "old_claims";',
      'DROP TABLE "claims"; DROP TABLE "entities";'
    ])
      expect(() => droppedBy(`DROP TABLE "claims";${breakpoint}${statement}`)).toThrow(
        /does not recognise/u
      );
    // Comment lines and blank parts are not statements.
    expect(droppedBy(`-- header\n\n${breakpoint}DROP TABLE "claims";${breakpoint}`)).toEqual({
      tables: ["claims"],
      columns: [],
      constraints: [],
      deletes: []
    });
    // The claim-only delete is recognised only whole, and only before the tables go.
    const deleteStatement = migration
      .split(breakpoint.trim())
      .map((part) => part.trim())
      .find((part) => part.startsWith("DELETE FROM"))!;
    expect(() =>
      droppedBy(
        deleteStatement.replace(/ AND NOT EXISTS \(SELECT 1 FROM "entity_mentions"[^)]*\)/u, "")
      )
    ).toThrow(/does not recognise/u);
    expect(() => droppedBy(`DROP TABLE "claims";${breakpoint}${deleteStatement}`)).toThrow(
      /before the link table/u
    );
  });

  it("follows 0067 in the journal and closes the seed manifest", async () => {
    const journal = JSON.parse(
      await readFile(join(drizzleFolder, "meta/_journal.json"), "utf8")
    ) as { entries: Array<{ tag: string }> };
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags[tags.indexOf("0068_f6_legacy_drop") - 1]).toBe("0067_object_search_indexes");
    const manifest = JSON.parse(
      await readFile(resolve(import.meta.dirname, "../seed/manifest.json"), "utf8")
    ) as { includedMigrations: string[] };
    expect(manifest.includedMigrations.at(-1)).toBe("0068_f6_legacy_drop");
  });

  it("leaves no claims table and none of the dropped columns in the schema", () => {
    const tables = Object.values(schema).flatMap((value) =>
      is(value, PgTable) ? [getTableName(value)] : []
    );
    expect(tables.length).toBeGreaterThan(60);
    expect(tables.filter((name) => name.startsWith("claim"))).toEqual([]);
    expect(Object.keys(getTableColumns(schema.atomicNoteSourceLinks))).not.toContain("claimId");
    expect(Object.keys(getTableColumns(schema.aiProfileSets))).not.toContain("privacyMode");
    expect(Object.keys(getTableColumns(schema.aiProfileTasks))).not.toContain("fallbackPolicy");
  });
});

describe("verify-f6-drop --profile accepts only a scratch clone with a cluster", () => {
  let root = "";
  let clone = "";

  async function profile(dir: string, withCluster = true): Promise<void> {
    await mkdir(join(dir, "database", "postgres-data"), { recursive: true });
    await writeFile(join(dir, "database", "dev-connection.json"), "{}");
    if (withCluster) await writeFile(join(dir, "database", "postgres-data", "PG_VERSION"), "18\n");
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "memora-f6-drop-root-"));
    clone = join(root, ".cache", "f6", "scratch", "gatem", "env-g");
    await profile(clone);
  });

  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("accepts a clone strictly inside .cache/f6/scratch/", async () => {
    expect(await scratchClone(clone, root)).toMatch(/\.cache\/f6\/scratch\/gatem\/env-g$/u);
  });

  it("refuses a relative path, a path with .., the scratch folder itself and anything outside", async () => {
    await expect(scratchClone(".cache/f6/scratch/gatem/env-g", root)).rejects.toThrow(/Refusing/u);
    // A literal `..` (path.join would fold it away).
    await expect(
      scratchClone(`${root}/.cache/f6/scratch/gatem/../gatem/env-g`, root)
    ).rejects.toThrow(/not a plain absolute path/u);
    await expect(scratchClone(join(root, ".cache", "f6", "scratch"), root)).rejects.toThrow(
      /Refusing/u
    );
    const profiles = join(root, ".cache", "profiles", "env-g");
    await profile(profiles);
    await expect(scratchClone(profiles, root)).rejects.toThrow(/outside the scratch folder/u);
    const f5 = join(root, ".cache", "f5", "scratch", "env-g");
    await profile(f5);
    await expect(scratchClone(f5, root)).rejects.toThrow(/outside the scratch folder/u);
  });

  it("refuses a clone whose cluster is a symlink out of it, or that has no cluster yet", async () => {
    const linked = join(root, ".cache", "f6", "scratch", "linked");
    await mkdir(join(linked, "database"), { recursive: true });
    await writeFile(join(linked, "database", "dev-connection.json"), "{}");
    await symlink(
      join(root, ".cache", "profiles", "env-g", "database", "postgres-data"),
      join(linked, "database", "postgres-data")
    );
    await expect(scratchClone(linked, root)).rejects.toThrow(/resolves outside the clone/u);
    const empty = join(root, ".cache", "f6", "scratch", "empty");
    await profile(empty, false);
    await expect(scratchClone(empty, root)).rejects.toThrow(/PG_VERSION/u);
  });

  it("refuses a copy of a running server before anything starts (postmaster.pid)", async () => {
    const live = join(root, ".cache", "f6", "scratch", "live");
    await profile(live);
    await writeFile(join(live, "database", "postgres-data", "postmaster.pid"), "12345\n");
    await expect(scratchClone(live, root)).rejects.toThrow(/running server.*clone again/u);
  });

  it("refuses tablespaces and a configuration that points outside the clone", async () => {
    const spaced = join(root, ".cache", "f6", "scratch", "spaced");
    await profile(spaced);
    await mkdir(join(spaced, "database", "postgres-data", "pg_tblspc"), { recursive: true });
    await writeFile(join(spaced, "database", "postgres-data", "pg_tblspc", "16384"), "");
    await expect(scratchClone(spaced, root)).rejects.toThrow(/tablespaces/u);

    const configured = join(root, ".cache", "f6", "scratch", "configured");
    await profile(configured);
    const data = join(configured, "database", "postgres-data");
    await writeFile(join(data, "postgresql.conf"), "#data_directory = 'ConfigDir'\nport = 5432\n");
    expect(await scratchClone(configured, root)).toMatch(/configured$/u);
    await writeFile(join(data, "postgresql.auto.conf"), "hba_file = '/elsewhere/pg_hba.conf'\n");
    await expect(scratchClone(configured, root)).rejects.toThrow(
      /postgresql.auto.conf sets hba_file/u
    );

    expect(outsideSetting("include_dir 'conf.d'  # extra")).toBe("include_dir");
    expect(outsideSetting("# include = 'x'\nshared_buffers = 128MB")).toBeNull();
    expect(cloneServerOptions("/c/data")).toEqual([
      "-c",
      "data_directory=/c/data",
      "-c",
      "hba_file=/c/data/pg_hba.conf",
      "-c",
      "ident_file=/c/data/pg_ident.conf"
    ]);
  });

  it("refuses a scratch folder that is a symlink", async () => {
    const other = await mkdtemp(join(tmpdir(), "memora-f6-drop-root2-"));
    try {
      const target = join(other, "elsewhere");
      await profile(join(target, "env-g"));
      await mkdir(join(other, ".cache", "f6"), { recursive: true });
      await symlink(target, join(other, ".cache", "f6", "scratch"));
      await expect(
        scratchClone(join(other, ".cache", "f6", "scratch", "env-g"), other)
      ).rejects.toThrow(/scratch is a symlink/u);
    } finally {
      await rm(other, { recursive: true, force: true });
    }
  });
});
