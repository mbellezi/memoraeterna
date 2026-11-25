// J3, one more step: deleting a source (F6 T203 part a, D30), on a BASE-J clone. Not a gating
// journey: no measurement run names it; it runs with its own `--grep`. It is a file of its own, beside
// `j3-read-topic.spec.ts`, so the gating J3 keeps its steps and its timings, and a test that destroys
// data keeps its own clone.
//
// The steps, as a person takes them (`SourcePanelView`, `source-menu.tsx`, `source-delete-dialog.tsx`):
//   - a source's panel, the "Mais ações" menu beside its title, "Excluir fonte…";
//   - the confirmation: it names the source, says what goes with it (the notes made from it, its
//     passages, its parts and the copies the app kept) and what stays (the person's other sources and
//     notes; no topic is deleted now), with Cancel focused first;
//   - "Excluir fonte": the panel closes; the profile's database no longer holds the source, its
//     parts, its text, its passages, its notes or their relations and embeddings; another source and
//     its notes are untouched, the topics are all still there, and that other source still opens.
// BASE-J holds one imported paper with its sections, each a source of its own with notes made from it:
// a section is the source deleted (a section's panel is a source panel, with the same menu), and another
// section, or the paper itself, is the one that must stay as it was.
// A deletion asks for no AI call: the harness fails the launch on any cassette miss, and the profile's own
// records of AI calls (`monitoring_operations`, kind "ai", which every model call writes at its start) are
// counted before and after. What the deletion must not touch is read as global totals minus the deleted
// tree's own rows, so a third source that loses a note, an embedding, a mention, a summary, a job, an asset
// or a task run fails the test, not only the one picked as "kept".
import { createTranslator } from "@app/i18n";
import { expect, test } from "@playwright/test";

import {
  cassetteMisses,
  defaultLocale,
  openClone,
  runCassetteDir,
  waitForDatabase
} from "./support/app.js";
import { openProfileDb, type ProfileDb } from "./support/db.js";
import { journeysRun } from "./support/profile.js";
import { openObject } from "./support/workspace-steps.js";

const t = createTranslator(defaultLocale);

/** A source and what its tree holds (itself and every part under it), as the database counts it. */
type Tree = {
  id: string;
  title: string;
  /** The source's parent, null for a source of the library's top level. */
  parent: string | null;
  /** The source and every part under it. */
  sources: string[];
  notes: number;
  children: number;
};

/** The ids and counts the test compares before and after; every row is read from the profile itself. */
interface Footprint {
  sources: number;
  topics: number;
  knowledgeNotes: number;
  treeNotes: number;
  treeSources: number;
  treeDocuments: number;
  treeChunks: number;
  treeRelations: number;
  treeEmbeddings: number;
  treeRuns: number;
  treeMentions: number;
  treeSummaries: number;
  treeJobs: number;
  treeAssets: number;
  /** Every other row of those tables: the tree's own are taken out of the global totals. */
  otherNotes: number;
  otherEmbeddings: number;
  otherRelations: number;
  otherMentions: number;
  otherSummaries: number;
  otherAssets: number;
  otherTaskRuns: number;
}

/** Every source whose tree holds a current note made from it, the smallest first (the notes are the point). */
async function treesWithNotes(db: ProfileDb): Promise<Tree[]> {
  return db.query<Tree>(
    `with recursive tree(root, id) as (
       select id, id from source_items
       union all
       select tree.root, child.id from source_items child join tree on child.parent_source_item_id = tree.id
     )
     select tree.root::text as id,
            min(root.title) as title,
            min(root.parent_source_item_id::text) as parent,
            array_agg(distinct tree.id::text) as sources,
            count(distinct note.id)::int as notes,
            (select count(*)::int from source_items part where part.parent_source_item_id = tree.root) as children
       from tree
       join source_items root on root.id = tree.root
       join atomic_notes note on note.owning_source_item_id = tree.id and note.ownership <> 'knowledge'
      group by tree.root
     having count(distinct note.id) filter (
              where note.supersession_status = 'current' and note.status <> 'rejected') > 0
      order by count(distinct note.id), min(root.created_at), tree.root`
  );
}

/**
 * The AI task runs the deletion may clear: the ones the tree's own rows name (`source-deletion-service.ts`
 * collects them from `ai_task_run_sources`, summaries, notes and generations, and from the run ids their
 * metadata lists). Read before the deletion: afterwards the rows that name them are gone.
 */
async function taskRunsOf(db: ProfileDb, tree: string[]): Promise<string[]> {
  const rows = await db.query<{ id: string }>(
    `select ai_task_run_id::text as id from ai_task_run_sources where source_item_id = any($1::uuid[])
     union select ai_task_run_id::text from source_summaries
       where source_item_id = any($1::uuid[]) and ai_task_run_id is not null
     union select ai_task_run_id::text from atomic_notes
       where created_from_source_item_id = any($1::uuid[]) and ai_task_run_id is not null
     union select ai_task_run_id::text from knowledge_generations
       where source_item_id = any($1::uuid[]) and ai_task_run_id is not null
     union select execution.id from source_summaries summary
       cross join lateral jsonb_array_elements_text(
         case when jsonb_typeof(summary.metadata->'aiTaskRunIds') = 'array'
           then summary.metadata->'aiTaskRunIds' else '[]'::jsonb end) execution(id)
       where summary.source_item_id = any($1::uuid[])
     union select execution.id from knowledge_generations generation
       cross join lateral jsonb_array_elements_text(
         case when jsonb_typeof(generation.metadata->'aiTaskRunIds') = 'array'
           then generation.metadata->'aiTaskRunIds' else '[]'::jsonb end) execution(id)
       where generation.source_item_id = any($1::uuid[])`,
    [tree]
  );
  return rows.map((row) => row.id).filter((id) => /^[0-9a-f-]{36}$/u.test(id));
}

/**
 * What the database holds of one tree and of the rest; `tree` is a list of source ids and `runs` the
 * task runs the tree's rows name (`taskRunsOf`, read before the deletion).
 */
async function footprint(db: ProfileDb, tree: string[], runs: string[] = []): Promise<Footprint> {
  const [row] = await db.query<Record<string, number>>(
    `with notes as (select id from atomic_notes where owning_source_item_id = any($1::uuid[])),
          documents_of as (select id from documents where source_item_id = any($1::uuid[])),
          chunks_of as (select id from chunks where source_item_id = any($1::uuid[])),
          targets as (
            select unnest($1::uuid[]) as id
            union select id from notes union select id from documents_of union select id from chunks_of
          ),
          tree_relations as (
            select id from atomic_note_relations
             where source_atomic_note_id in (select id from notes)
                or target_atomic_note_id in (select id from notes)
          ),
          tree_embeddings as (
            select (select count(*) from embeddings_256 where target_id in (select id from targets))
                 + (select count(*) from embeddings_768 where target_id in (select id from targets))
                 + (select count(*) from embeddings_1024 where target_id in (select id from targets)) as n
          ),
          tree_jobs as (
            select id from jobs
             where payload->>'sourceItemId' = any($1::text[])
                or id in (select job_id from ingestion_runs
                           where source_item_id = any($1::uuid[]) and job_id is not null)
          ),
          tree_assets as (
            select asset.id from document_assets asset
              left join documents document on document.id = asset.document_id
             where asset.source_item_id = any($1::uuid[]) or document.source_item_id = any($1::uuid[])
          )
     select (select count(*) from source_items)::int as "sources",
            (select count(*) from topics)::int as "topics",
            (select count(*) from atomic_notes where ownership = 'knowledge')::int as "knowledgeNotes",
            (select count(*) from notes)::int as "treeNotes",
            (select count(*) from source_items where id = any($1::uuid[]))::int as "treeSources",
            (select count(*) from documents_of)::int as "treeDocuments",
            (select count(*) from chunks_of)::int as "treeChunks",
            (select count(*) from tree_relations)::int as "treeRelations",
            (select n from tree_embeddings)::int as "treeEmbeddings",
            (select count(*) from ingestion_runs where source_item_id = any($1::uuid[]))::int as "treeRuns",
            (select count(*) from entity_mentions where source_item_id = any($1::uuid[]))::int as "treeMentions",
            (select count(*) from source_summaries where source_item_id = any($1::uuid[]))::int as "treeSummaries",
            (select count(*) from tree_jobs)::int as "treeJobs",
            (select count(*) from tree_assets)::int as "treeAssets",
            ((select count(*) from atomic_notes) - (select count(*) from notes))::int as "otherNotes",
            ((select count(*) from embeddings_256) + (select count(*) from embeddings_768)
               + (select count(*) from embeddings_1024) - (select n from tree_embeddings))::int as "otherEmbeddings",
            ((select count(*) from atomic_note_relations) - (select count(*) from tree_relations))::int as "otherRelations",
            ((select count(*) from entity_mentions)
               - (select count(*) from entity_mentions where source_item_id = any($1::uuid[])))::int as "otherMentions",
            ((select count(*) from source_summaries)
               - (select count(*) from source_summaries where source_item_id = any($1::uuid[])))::int as "otherSummaries",
            ((select count(*) from document_assets) - (select count(*) from tree_assets))::int as "otherAssets",
            (select count(*) from ai_task_runs where id::text <> all($2::text[]))::int as "otherTaskRuns"`,
    [tree, runs]
  );
  return row as unknown as Footprint;
}

/**
 * The jobs outside the tree, by id. The deletion may add one (it queues the topic repair: a job is no AI
 * call), so these are compared by identity: every one of them must still be there afterwards.
 */
async function jobsOutside(db: ProfileDb, tree: string[]): Promise<string[]> {
  const rows = await db.query<{ id: string }>(
    `select id::text as id from jobs
      where not coalesce(payload->>'sourceItemId' = any($1::text[]), false)
        and id not in (select job_id from ingestion_runs
                        where source_item_id = any($2::uuid[]) and job_id is not null)`,
    [tree, tree]
  );
  return rows.map((row) => row.id);
}

/** The profile's own records of AI calls: every model call writes one at its start (`monitoring-service.ts` `start`, kind "ai"). */
async function aiCallRecords(db: ProfileDb): Promise<number> {
  const [row] = await db.query<{ count: number }>(
    `select count(*)::int as count from monitoring_operations where kind = 'ai'`
  );
  return row?.count ?? 0;
}

/** A message with a count in it, as a pattern: "{count} notas feitas a partir dela" with any number. */
function withAnyCount(key: Parameters<typeof t>[0]): RegExp {
  const marker = 987_654_321;
  const text = t(key, { values: { count: marker } });
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(escaped.replace(String(marker), "\\d+"), "u");
}

test("a source is deleted from its panel: what goes goes, what stays stays, and no AI call is made", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "j3-delete-source");
  const { page } = session;
  let db: ProfileDb | null = null;
  const cassetteDir = runCassetteDir(run);
  const missesBefore = await cassetteMisses(cassetteDir);
  try {
    await waitForDatabase(page, 180_000);
    db = await openProfileDb(session.userDataDir);

    // BASE-J holds one imported paper with its sections, each a source of its own with notes made from
    // it. A section goes (the smallest one with notes: it has the notes, passages and connections the
    // confirmation talks about); what stays is another section, or the paper itself.
    const trees = await treesWithNotes(db);
    const parts = trees.filter((tree) => tree.parent !== null);
    const first = (parts.length > 0 ? parts : trees)[0];
    if (!first) throw new Error("The clone holds no source with notes made from it");
    const victim: Tree = first;
    const apart = trees
      .filter((tree) => tree.sources.every((id) => !victim.sources.includes(id)))
      .at(-1);
    let kept: Tree;
    if (apart) kept = apart;
    else {
      expect(victim.parent, "the clone holds nothing but the one source with notes").not.toBeNull();
      const [parent] = await db.query<{ id: string; title: string }>(
        `select id::text as id, title from source_items where id = $1`,
        [victim.parent]
      );
      kept = { ...victim, id: parent!.id, title: parent!.title, sources: [parent!.id] };
    }
    expect(kept.sources.some((id) => victim.sources.includes(id))).toBe(false);

    const victimRuns = await taskRunsOf(db, victim.sources);
    const victimBefore = await footprint(db, victim.sources, victimRuns);
    const keptBefore = await footprint(db, kept.sources);
    const jobsBefore = await jobsOutside(db, victim.sources);
    const aiCallsBefore = await aiCallRecords(db);
    expect(victimBefore.treeNotes).toBeGreaterThan(0);
    expect(victimBefore.treeSources).toBe(victim.sources.length);

    // The source's panel.
    await openObject(session, `memora://source/${victim.id}`);
    const panel = page.locator('[data-surface="source"][data-panel-top]');
    await expect(panel).toHaveAttribute("data-state", "success", { timeout: 60_000 });
    await expect(panel.getByRole("heading", { level: 1 })).toHaveText(victim.title, {
      timeout: 60_000
    });

    // "Mais ações" -> "Excluir fonte…".
    await panel.locator("[data-source-menu]").click();
    const item = page.locator("[data-delete-source]");
    await expect(item).toBeEnabled();
    await item.click();

    // The confirmation names the source and says what goes and what stays.
    const dialog = page.getByRole("dialog", {
      name: t("sourcePage.delete.title", { values: { title: victim.title } })
    });
    await expect(dialog).toBeVisible();
    const frame = dialog.locator('[data-surface="source-delete"]');
    // The parts inside it are counted while it opens; the answer settles it.
    await expect(frame).not.toHaveAttribute("data-state", "loading", { timeout: 60_000 });
    await expect(frame).not.toHaveAttribute("data-state", "error");
    await expect(
      dialog.getByRole("heading", { name: t("sourcePage.delete.goes.heading") })
    ).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: t("sourcePage.delete.stays.heading") })
    ).toBeVisible();
    await expect(dialog).toContainText(
      new RegExp(
        `${withAnyCount("sourcePage.delete.goes.notes").source}|${withAnyCount("sourcePage.delete.goes.notesOne").source}`,
        "u"
      )
    );
    await expect(dialog).toContainText(t("sourcePage.delete.goes.files"));
    await expect(dialog).toContainText(t("sourcePage.delete.stays.others"));
    await expect(dialog).toContainText(t("sourcePage.delete.stays.topics"));
    await expect(dialog).toContainText(t("sourcePage.delete.stays.original"));
    // By structure, not only by words: two groups ("goes" and "stays"), each a list of lines.
    await expect(frame.locator("section")).toHaveCount(2);
    expect(await frame.locator("section").nth(0).locator("ul > li").count()).toBeGreaterThanOrEqual(
      2
    );
    expect(await frame.locator("section").nth(1).locator("ul > li").count()).toBeGreaterThanOrEqual(
      3
    );
    await expect(frame.locator("button")).toHaveCount(2);
    if (victim.children > 0) {
      await expect(dialog).toContainText(
        victim.children === 1
          ? t("sourcePage.delete.goes.partsOne")
          : t("sourcePage.delete.goes.parts", { values: { count: victim.children } })
      );
    }
    // Cancel is the default: the destructive button is never the one Enter reaches first.
    await expect(dialog.getByRole("button", { name: t("shell.actions.cancel") })).toBeFocused();
    // Nothing has been deleted by reading it.
    expect((await footprint(db, victim.sources, victimRuns)).treeSources).toBe(
      victim.sources.length
    );

    // Confirm: one press, the panel closes.
    await dialog.getByRole("button", { name: t("sourcePage.delete.confirm"), exact: true }).click();
    await expect(page.locator('[data-surface="source-delete"]')).toHaveCount(0, {
      timeout: 60_000
    });
    await expect
      .poll(async () => (await footprint(db!, victim.sources)).treeSources, { timeout: 60_000 })
      .toBe(0);

    // In the database: the source, its parts, its text, its passages, its notes and what hangs on
    // them are gone.
    const victimAfter = await footprint(db, victim.sources, victimRuns);
    test.info().annotations.push({
      type: "deleted source",
      description: `${victim.title}: ${victim.sources.length} source(s), ${victimBefore.treeNotes} notes, ${victimBefore.treeDocuments} text(s), ${victimBefore.treeChunks} passages, ${victimBefore.treeRelations} relations, ${victimBefore.treeEmbeddings} embeddings; kept ${kept.title} (${keptBefore.treeNotes} notes, ${keptBefore.treeChunks} passages)`
    });
    expect(victimAfter).toMatchObject({
      treeSources: 0,
      treeDocuments: 0,
      treeChunks: 0,
      treeNotes: 0,
      treeRelations: 0,
      treeEmbeddings: 0,
      treeRuns: 0,
      treeMentions: 0,
      treeSummaries: 0,
      treeJobs: 0,
      treeAssets: 0
    });
    expect(victimAfter.sources).toBe(victimBefore.sources - victim.sources.length);

    // What stays: the other source and its notes as they were, the notes written from the person's
    // questions, and every topic (none is deleted at once; the repair runs later).
    const keptAfter = await footprint(db, kept.sources);
    expect(keptAfter.treeSources).toBe(keptBefore.treeSources);
    expect(keptAfter.treeDocuments).toBe(keptBefore.treeDocuments);
    expect(keptAfter.treeChunks).toBe(keptBefore.treeChunks);
    expect(keptAfter.treeNotes).toBe(keptBefore.treeNotes);
    expect(keptAfter.treeEmbeddings).toBe(keptBefore.treeEmbeddings);
    expect(victimAfter.knowledgeNotes).toBe(victimBefore.knowledgeNotes);
    expect(victimAfter.topics).toBe(victimBefore.topics);
    // And nothing else lost a row: the global totals, with the deleted tree's own rows taken out, are
    // what they were (a third source that lost a note, an embedding, a relation, a mention, a summary,
    // an asset or a task run fails here), and every job outside the tree is still there (the deletion may
    // queue one of its own, the topic repair).
    const [jobsKept] = await db.query<{ count: number }>(
      `select count(*)::int as count from jobs where id::text = any($1::text[])`,
      [jobsBefore]
    );
    expect(jobsKept?.count, "jobs outside the deleted tree that are still there").toBe(
      jobsBefore.length
    );
    for (const key of [
      "otherNotes",
      "otherEmbeddings",
      "otherRelations",
      "otherMentions",
      "otherSummaries",
      "otherAssets",
      "otherTaskRuns"
    ] as const)
      expect(victimAfter[key], `rows of ${key} outside the deleted tree`).toBe(victimBefore[key]);

    // And it still opens, as a person would see it.
    await openObject(session, `memora://source/${kept.id}`);
    await expect(
      page.locator('[data-surface="source"][data-panel-top]').getByRole("heading", { level: 1 })
    ).toHaveText(kept.title, { timeout: 60_000 });

    expect(
      (await cassetteMisses(cassetteDir)).total - missesBefore.total,
      "deleting a source asked for an AI call the cassette does not hold"
    ).toBe(0);
    // No AI call at all: not one new record of a call in the profile's own monitoring table (a call the
    // cassette held would not be a miss, and would still be one).
    expect(await aiCallRecords(db), "deleting a source made an AI call").toBe(aiCallsBefore);
  } catch (error) {
    await page
      .screenshot({ path: `${run.evidenceDir}/j3-delete-source-failure.png` })
      .catch(() => undefined);
    throw error;
  } finally {
    await db?.close();
    await session.close();
  }
});
