import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { promisify } from "node:util";

import { calibrationSampleDirectionsSql, calibrationSampleSql } from "@app/db";
import { relationConfidenceBands, relationsConfig } from "@app/domain";
import pg from "pg";

import { resolveConnection } from "../kpi/connection.js";
import { SchemaInfo, type Db } from "../kpi/db.js";
import {
  labelsSchemaId,
  parseLabels,
  type CalibrationSampleCoverage,
  type ChangeSetLabel,
  type FindingLabel,
  type InboxLabel,
  type LabelDecision,
  type LabelInboxKind,
  type LabelsDocument,
  type NoteRelationLabel
} from "./labels-format.js";

/**
 * The label export of F6's recalibration (D28, spec 3.9): the owner's verdicts, read back from the
 * stores that hold them, as one `memora-labels/v1` document.
 *
 *   npm run labels:export -- --db <connection.json | postgres url> --out <labels.json> [--profile <name>]
 *
 * Every read is read-only SQL on a scratch clone (the session is opened with
 * `default_transaction_read_only`, as `scripts/kpi/kpi.ts` does), because the repository readers J5
 * uses answer one id at a time (`relationEvents(id)`, `changeSetStatus(kind, id)`, `findingStatus(id)`)
 * and the listing readers take a pool and page; an export enumerates. Nothing here writes, and
 * nothing here selects text: a relation's explanation, a note's title or a finding's parameters never
 * leave the database (only the named columns of a relation's `before` image are read).
 *
 * Sources, one section each:
 * - `noteRelations`: `relation_events` of kind `kept` / `removed` (the owner's verdict on a note
 *   relation; the review writer appends one per verdict and a verdict is final) with the pair's
 *   `relation_decisions`;
 * - `changeSets`: the `change_sets` view, `applied` -> applied, `dismissed` -> declined, `undone` ->
 *   reverted; `pending_review` is open and not exported, any other value is excluded with a reason.
 *   A topic change-set the ENGINE rejected (`recordRejectedChangeSet`: stored `dismissed`, its summary
 *   holds `rejected`) is excluded as "engine-rejected rebuild". `ownerVerdict` says who decided: true
 *   for a change-set the owner dismissed and for a relation pass the owner kept (a kept pass undone
 *   later reads `reverted`, still `ownerVerdict: true`), false for everything automatic;
 * - `findings`: `gardener_findings` closed by a dismissal or by the Gardener (`divergence` included);
 * - `inbox.<kind>`: each F4 D29 kind (and `suggestion`, F5 D33) as the Inbox listed it, see below.
 *
 * Inbox sections, by the rule of `resolvedSql` in `inboxRepository.ts`:
 * - `review`: a change-set the owner dismissed, or a relation pass the owner kept;
 * - `quarantined`: a quarantine dismissal, `jobs.payload.inboxDismissedAt` of the job that
 *   quarantined the subject, latest per subject and `durable: false`. A newer quarantine of the
 *   subject supersedes it (counted in `excluded`), and a dismissal on a job that was pruned leaves no
 *   trace at all (the Inbox then releases the quarantine mark instead of stamping it);
 * - `contradiction`: a `contradicts` suggestion the owner kept or removed, and a closed `divergence`;
 * - `suggestion`: a suggestion below the "high" band or with no probability that the owner decided;
 * - `withdrawn`: a withdrawn relation the owner kept or removed;
 * - `duplicate`, `budget`, `backlog`: findings of that kind that were dismissed or resolved;
 * - `obsidian_conflict`: a conflict the vault side closed: an editorial operation that a later
 *   `synced` / `ignored` operation resolved (with the owner's choice), and the last projection
 *   revision in `conflict` / `error` before the `written` revision of the same file that replaced it
 *   (earlier conflicts of that file are superseded, and a file whose `obsidian_sync_files` row was
 *   retired is hidden, as the product does; both are counted in `excluded`). The Inbox itself offers
 *   no verb on them; an open conflict is not exported.
 *
 * Safety: the connection must name a loopback host, a connection file must sit under
 * `.cache/f<N>/scratch/` (`--allow-outside-scratch`), and the session is set read-only by a statement
 * after connecting (a URL's `options` can override the client's). A section that cannot be read (a
 * missing table, a timed-out or failed statement) is a gap: the CLI prints it, writes nothing and exits
 * 1 unless `--allow-gaps`. Order is plain code-unit order, never `localeCompare`.
 */

const execFileAsync = promisify(execFile);

export const exportUsage = `Usage: npx tsx scripts/calibration/export-labels.ts --db <connection.json | postgres url> [options]

  --db <value>        Scratch connection file or a postgres:// URL on a loopback host. Read-only.
  --out <file.json>   Write the memora-labels/v1 document here (default: stdout).
  --profile <name>    Name of the clone in the document (default: the connection file's slug or the database name).
  --commit <sha>      The commit the export was made on (default: git rev-parse HEAD).
  --allow-gaps        A section that could not be read (a missing table, a failed or timed-out statement) is a
                      warning, not a failure (default: it is printed and the exit code is 1; nothing is written).
  --allow-outside-scratch
                      Accept a connection file outside this repository's .cache/f<N>/scratch/, and a server
                      that is not that file's own cluster (default: refused; the data directory the server
                      reports must be the file's dataDir, else postgres-data beside it).
  --help              Show this text.

The document holds ids, scores and hashes only. The password in a connection file or URL is never printed.`;

export interface ExportLabelsOptions {
  /** The scratch clone's name, as the document carries it. */
  readonly profile: string;
  readonly commit: string;
  readonly now?: () => Date;
}

const utc = (column: string) =>
  `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

type Requirement = readonly [table: string, ...columns: string[]];

const inboxSections = (): Record<LabelInboxKind, InboxLabel[]> => ({
  review: [],
  quarantined: [],
  contradiction: [],
  suggestion: [],
  withdrawn: [],
  duplicate: [],
  obsidian_conflict: [],
  budget: [],
  backlog: []
});

/** Plain code-unit order (never `localeCompare`): the same on every machine and locale. */
const codeUnitOrder = (first: string, second: string) =>
  first < second ? -1 : first > second ? 1 : 0;

const byTime = <T extends { at: string }>(first: T, second: T, key: (value: T) => string) =>
  codeUnitOrder(first.at, second.at) || codeUnitOrder(key(first), key(second));

/** The change-set view's status in the export's words; null when the row is not a label. */
export function changeSetVerdict(status: string): ChangeSetLabel["verdict"] | "open" | null {
  switch (status) {
    case "applied":
      return "applied";
    case "dismissed":
      return "declined";
    case "undone":
      return "reverted";
    case "pending_review":
      return "open";
    default:
      return null;
  }
}

/** A finding's status in the export's words; `open` and unknown statuses are not labels. */
export function findingVerdict(status: string): FindingLabel["verdict"] | null {
  if (status === "dismissed") return "declined";
  if (status === "resolved") return "resolved";
  return null;
}

/**
 * The Inbox kind a relation was listed under when the owner decided it, from the stored row before
 * the verdict (the rule of `resolvedSql`): a withdrawal is `withdrawn`; a `suggest` band relation is
 * a `contradiction` when it contradicts, else a `suggestion` when its probability is missing or below
 * the "high" band (D33); a relation shown inline only (above the band, or with no band: a relation
 * from before migration 0056) was never an Inbox item.
 */
export function inboxKindOfVerdict(before: {
  status: string | null;
  band: string | null;
  vetoSource: string | null;
  type: string | null;
  probability: number | null;
}): "suggestion" | "contradiction" | "withdrawn" | null {
  if (before.status !== "pending_review") return null;
  if (before.vetoSource !== null) return "withdrawn";
  if (before.band !== "suggest") return null;
  if (before.type === "contradicts") return "contradiction";
  if (before.probability === null || before.probability < relationConfidenceBands.high)
    return "suggestion";
  return null;
}

/** A sample's stored facts kept to scalars (ids, scores, enum words and times; never text). */
export function sampleFacts(
  value: Record<string, unknown>
): Record<string, string | number | boolean | null> {
  const facts: Record<string, string | number | boolean | null> = {};
  for (const [key, entry] of Object.entries(value))
    if (
      entry === null ||
      typeof entry === "string" ||
      typeof entry === "number" ||
      typeof entry === "boolean"
    )
      facts[key] = entry;
  return facts;
}

/**
 * The calibration sample's coverage of one decider key (CALSAMP): the Inbox's own arm with one row
 * per slice (each row says how many pairs its slice holds), and above the pass the buckets of the
 * highest typed direction with what became of their pairs. The top score and the raw type follow
 * the sample's own typed-direction rule; the typer's row-less vetoes are read once. Read-only.
 */
const above = calibrationSampleDirectionsSql("d");
const coverageAboveSql = `
with vetoed as (
  select distinct e.pair_key from relation_events e
   where e.kind = 'vetoed' and e.relation_id is null
),
d as (
  select d.pair_key, ${above.topScore} as top,
         case when ${above.subjectEnd} = 'hi'
              then d.hi_to_lo_relation_type else d.lo_to_hi_relation_type end as raw_type,
         r.id as relation_id, r.veto_source, v.pair_key is not null as vetoed
    from relation_decisions d
    left join atomic_note_relations r
      on r.source_atomic_note_id = d.lo_atomic_note_id and r.target_atomic_note_id = d.hi_atomic_note_id
    left join vetoed v on v.pair_key = d.pair_key
   where d.decider_key = $1::text and d.score_scale = 'probability'
)
select floor((d.top::numeric - $2::numeric) / $3::numeric)::int as bucket, d.raw_type as "rawType",
       count(*)::int as decisions,
       count(d.relation_id)::int as relations,
       (count(*) filter (where d.veto_source = 'typer')
        + count(*) filter (where d.relation_id is null and d.vetoed))::int as "typerVetoes",
       count(*) filter (where d.relation_id is null)::int as "noRow"
  from d
 where d.top >= $2::float8
 group by 1, 2
 order by 1, d.raw_type collate "C"`;

class Exporter {
  public readonly gaps: string[] = [];
  public readonly excluded = new Map<string, { source: string; reason: string; count: number }>();

  public constructor(
    private readonly db: Db,
    private readonly schema: SchemaInfo
  ) {}

  public exclude(source: string, reason: string, count = 1): void {
    if (count === 0) return;
    const key = `${source}\u0000${reason}`;
    const held = this.excluded.get(key);
    if (held) held.count += count;
    else this.excluded.set(key, { source, reason, count });
  }

  /** Runs a read when its tables and columns exist; records a gap and returns null otherwise. */
  public async read<T>(
    name: string,
    requirements: readonly Requirement[],
    run: () => Promise<T>
  ): Promise<T | null> {
    for (const [table, ...columns] of requirements) {
      const missing = this.schema.missing(table, ...columns);
      if (missing) {
        this.gaps.push(`${name}: ${missing}`);
        return null;
      }
    }
    try {
      return await run();
    } catch (error) {
      // A failed statement (a timeout, a permission, a syntax error) is a failure, never "missing".
      this.gaps.push(`${name}: query failed (${describeError(error)})`);
      return null;
    }
  }

  private query<T>(text: string, values?: readonly unknown[]): Promise<T[]> {
    return this.db.query<T>(text, values).then((result) => result.rows);
  }

  /** The owner's Keep and Remove of note relations, with each pair's decisions. */
  public async noteRelations(
    inbox: Record<LabelInboxKind, InboxLabel[]>
  ): Promise<NoteRelationLabel[]> {
    interface EventRow {
      eventId: string;
      relationId: string | null;
      pairKey: string;
      kind: "kept" | "removed";
      at: string;
      status: string | null;
      band: string | null;
      probability: number | null;
      type: string | null;
      deciderKey: string | null;
      vetoSource: string | null;
      /** The relation's `metadata.calibrationSample` before the verdict (CALSAMP), else null. */
      sample: Record<string, unknown> | null;
    }
    const rows = await this.read(
      "noteRelations",
      [
        [
          "relation_events",
          "id",
          "seq",
          "relation_kind",
          "relation_id",
          "pair_key",
          "kind",
          "before",
          "at"
        ]
      ],
      () =>
        this.query<EventRow>(
          `select e.id::text as "eventId", e.relation_id::text as "relationId", e.pair_key as "pairKey",
                  e.kind, ${utc("e.at")} as at,
                  e.before ->> 'status' as status, e.before ->> 'band' as band,
                  (e.before ->> 'probability')::float8 as probability,
                  e.before ->> 'relation_type' as type, e.before ->> 'decider_key' as "deciderKey",
                  e.before ->> 'veto_source' as "vetoSource",
                  e.before -> 'metadata' -> 'calibrationSample' as sample
             from relation_events e
            where e.relation_kind = 'note' and e.kind in ('kept', 'removed')
            order by e.seq`
        )
    );
    if (!rows) return [];

    // A verdict is final (I-R2): the first event of a relation stands, a repeat is set aside.
    const seen = new Set<string>();
    const kept: (EventRow & { pair: [string, string] })[] = [];
    for (const row of rows) {
      const parts = row.pairKey.split(":");
      if (parts.length !== 2 || !uuidPattern.test(parts[0]!) || !uuidPattern.test(parts[1]!)) {
        this.exclude("relation_events", "the pair key is not two note ids");
        continue;
      }
      const identity = row.relationId ?? `event:${row.eventId}`;
      if (seen.has(identity)) {
        this.exclude("relation_events", "a later verdict event of a relation that already has one");
        continue;
      }
      seen.add(identity);
      kept.push({ ...row, pair: [parts[0]!, parts[1]!] });
    }

    const decisions = new Map<string, LabelDecision[]>();
    if (kept.length > 0) {
      const found = await this.read(
        "noteRelations.decisions",
        [
          [
            "relation_decisions",
            "pair_key",
            "decider_key",
            "score_scale",
            "lo_to_hi_score",
            "hi_to_lo_score",
            "lo_content_hash",
            "hi_content_hash"
          ]
        ],
        () =>
          this.query<{
            pairKey: string;
            deciderKey: string;
            scoreScale: "probability" | "log_odds";
            scoreLoHi: number | null;
            scoreHiLo: number | null;
            loHash: string;
            hiHash: string;
          }>(
            `select d.pair_key as "pairKey", d.decider_key as "deciderKey", d.score_scale as "scoreScale",
                    d.lo_to_hi_score as "scoreLoHi", d.hi_to_lo_score as "scoreHiLo",
                    d.lo_content_hash as "loHash", d.hi_content_hash as "hiHash"
               from relation_decisions d
              where d.pair_key = any($1::text[])
              order by d.pair_key collate "C", d.decider_key collate "C"`,
            [[...new Set(kept.map((row) => row.pairKey))]]
          )
      );
      for (const row of found ?? []) {
        const list = decisions.get(row.pairKey) ?? [];
        list.push({
          deciderKey: row.deciderKey,
          scoreScale: row.scoreScale,
          scoreLoHi: row.scoreLoHi,
          scoreHiLo: row.scoreHiLo,
          loHash: row.loHash,
          hiHash: row.hiHash
        });
        decisions.set(row.pairKey, list);
      }
    }

    const labels: NoteRelationLabel[] = [];
    for (const row of kept) {
      const inboxKind = inboxKindOfVerdict(row);
      const band = row.band === "apply" || row.band === "suggest" ? row.band : null;
      labels.push({
        pair: row.pair,
        relationId: row.relationId,
        verdict: row.kind,
        at: row.at,
        inboxKind,
        before: {
          band,
          probability: row.probability,
          type: row.type,
          deciderKey: row.deciderKey
        },
        decisions: decisions.get(row.pairKey) ?? [],
        ...(row.sample ? { sample: sampleFacts(row.sample) } : {})
      });
      if (inboxKind)
        inbox[inboxKind].push({
          key: `${inboxKind}:${row.relationId ?? row.eventId}`,
          verdict: row.kind,
          at: row.at,
          source: "relation_events",
          durable: true,
          detail: {
            ...(row.relationId ? { relationId: row.relationId } : {}),
            band,
            probability: row.probability,
            type: row.type,
            deciderKey: row.deciderKey,
            ...(inboxKind === "withdrawn" ? { vetoSource: row.vetoSource } : {}),
            // A calibration sample's verdict, marked as `noteRelations` marks it (CALSAMP).
            ...(row.sample ? { sample: true } : {})
          }
        });
    }
    return labels.sort((a, b) => byTime(a, b, (x) => x.relationId ?? x.pair.join(":")));
  }

  /** The calibration sample's coverage for every generative decider key stored (CALSAMP). */
  public async calibrationSample(): Promise<CalibrationSampleCoverage[]> {
    const rule = relationsConfig.calibrationSample;
    const pass = relationsConfig.decide.uncalibratedPass.probability;
    const covered = await this.read(
      "calibrationSample",
      [
        [
          "relation_decisions",
          "pair_key",
          "decider_key",
          "score_scale",
          "lo_to_hi_score",
          "hi_to_lo_score",
          "lo_to_hi_relation_type",
          "hi_to_lo_relation_type"
        ],
        ["relation_events", "kind", "relation_id", "pair_key"]
      ],
      async () => {
        const keys = await this.query<{ key: string }>(
          `select k.key from (select distinct decider_key as key from relation_decisions
                                where score_scale = 'probability') k
            order by k.key collate "C"`
        );
        const lowerOf = (index: number, from: number) =>
          Math.round((from + index * rule.sliceWidth) * 1e6) / 1e6;
        const out: CalibrationSampleCoverage[] = [];
        for (const { key } of keys) {
          // One row per slice (per-slice limit 1): its `eligible` is the slice's size, uncapped. Only
          // the two numbers leave the database (the arm's titles stay in the subquery).
          const slices = await this.query<{ slice: number; eligible: number }>(
            `select x.slice, x.eligible from (${calibrationSampleSql}) x order by x.slice`,
            [key, rule.lowerScore, pass, rule.sliceWidth, 1, null, 1_000_000]
          );
          const above = await this.query<{
            bucket: number;
            rawType: string | null;
            decisions: number;
            relations: number;
            typerVetoes: number;
            noRow: number;
          }>(coverageAboveSql, [key, pass, rule.sliceWidth]);
          const buckets = new Map<number, CalibrationSampleCoverage["abovePass"][number]>();
          for (const row of above) {
            const bucket = buckets.get(row.bucket) ?? {
              bucket: row.bucket,
              lower: lowerOf(row.bucket, pass),
              decisions: 0,
              relations: 0,
              typerVetoes: 0,
              noRow: 0,
              rawTypes: {}
            };
            bucket.decisions += row.decisions;
            bucket.relations += row.relations;
            bucket.typerVetoes += row.typerVetoes;
            bucket.noRow += row.noRow;
            const type = row.rawType ?? "none";
            bucket.rawTypes[type] = (bucket.rawTypes[type] ?? 0) + row.decisions;
            buckets.set(row.bucket, bucket);
          }
          out.push({
            deciderKey: key,
            lower: rule.lowerScore,
            pass,
            sliceWidth: rule.sliceWidth,
            slices: slices.map((row) => ({
              slice: row.slice,
              lower: lowerOf(row.slice, rule.lowerScore),
              eligible: row.eligible
            })),
            abovePass: [...buckets.values()].sort((a, b) => a.bucket - b.bucket)
          });
        }
        return out;
      }
    );
    return covered ?? [];
  }

  /** The change-set view's closed rows, and the `review` Inbox items among them. */
  public async changeSets(inbox: Record<LabelInboxKind, InboxLabel[]>): Promise<ChangeSetLabel[]> {
    interface ViewRow {
      id: string;
      store: string;
      kind: string;
      risk: "low" | "medium" | "high";
      status: string;
      at: string;
      engineRejected: boolean;
    }
    // `summary ? 'rejected'` is read as a boolean only: a topic change-set the ENGINE rejected
    // (`recordRejectedChangeSet`, a rebuild that would leave the tree worse) is stored `dismissed`
    // like an owner's dismissal, and its summary says why. The summary's text is never selected.
    const rows = await this.read(
      "changeSets",
      [
        ["change_sets", "kind", "id", "origin", "risk", "status", "at"],
        ["topic_change_sets", "id", "summary"]
      ],
      () =>
        this.query<ViewRow>(
          `select cs.id::text as id, cs.kind as store, cs.origin as kind, cs.risk::text as risk,
                  cs.status::text as status, ${utc("cs.at")} as at,
                  coalesce(t.summary ? 'rejected', false) as "engineRejected"
             from change_sets cs
             left join topic_change_sets t on cs.kind = 'topic' and t.id = cs.id`
        )
    );
    if (!rows) return [];
    // A relation pass the owner kept reads `applied` in the view: its own column tells the review.
    const keptPasses = new Set(
      (
        await this.read(
          "changeSets.keptPasses",
          [["relation_match_runs", "id", "review_status"]],
          () =>
            this.query<{ id: string }>(
              `select r.id::text as id from relation_match_runs r where r.review_status = 'kept'`
            )
        )
      )?.map((row) => row.id) ?? []
    );
    const labels: ChangeSetLabel[] = [];
    for (const row of rows) {
      const verdict = changeSetVerdict(row.status);
      if (verdict === "open") {
        this.exclude("change_sets", "pending_review: open, not decided");
        continue;
      }
      if (verdict === null) {
        this.exclude(
          "change_sets",
          `status "${row.status}" has no mapping to applied, declined or reverted`
        );
        continue;
      }
      if (row.engineRejected) {
        this.exclude("change_sets", "engine-rejected rebuild");
        continue;
      }
      const ownerVerdict =
        verdict === "declined" || (row.store === "relation" && keptPasses.has(row.id));
      labels.push({
        id: row.id,
        store: row.store,
        kind: row.kind,
        risk: row.risk,
        verdict,
        ownerVerdict,
        at: row.at
      });
      if (ownerVerdict)
        inbox.review.push({
          key: `review:${row.store}:${row.id}`,
          verdict,
          at: row.at,
          source: "change_sets",
          durable: true,
          detail: { store: row.store, kind: row.kind, risk: row.risk }
        });
    }
    return labels.sort((a, b) => byTime(a, b, (x) => `${x.store}:${x.id}`));
  }

  /** The Gardener's findings that were dismissed or stopped holding, and their Inbox kinds. */
  public async findings(inbox: Record<LabelInboxKind, InboxLabel[]>): Promise<FindingLabel[]> {
    const rows = await this.read(
      "findings",
      [["gardener_findings", "id", "kind", "risk", "status", "closed_at"]],
      () =>
        this.query<{
          id: string;
          kind: string;
          risk: "low" | "medium" | "high";
          status: string;
          at: string | null;
        }>(
          `select f.id::text as id, f.kind, f.risk, f.status, ${utc("f.closed_at")} as at
             from gardener_findings f where f.status <> 'open'`
        )
    );
    if (!rows) return [];
    const labels: FindingLabel[] = [];
    for (const row of rows) {
      const verdict = findingVerdict(row.status);
      if (verdict === null || row.at === null) {
        this.exclude("gardener_findings", `status "${row.status}" is not a closed finding`);
        continue;
      }
      const by = row.status === "dismissed" ? ("owner" as const) : null;
      labels.push({ id: row.id, kind: row.kind, risk: row.risk, verdict, by, at: row.at });
      const section: LabelInboxKind | null =
        row.kind === "divergence"
          ? "contradiction"
          : row.kind === "duplicate" || row.kind === "budget" || row.kind === "backlog"
            ? row.kind
            : null;
      if (section)
        inbox[section].push({
          key: row.kind === "divergence" ? `divergence:${row.id}` : `${row.kind}:${row.id}`,
          verdict,
          at: row.at,
          source: "gardener_findings",
          durable: true,
          detail: { findingId: row.id, kind: row.kind, risk: row.risk, by }
        });
    }
    return labels.sort((a, b) => byTime(a, b, (x) => x.id));
  }

  /** A quarantine dismissal that no newer quarantine of its subject has replaced. */
  public async quarantines(inbox: Record<LabelInboxKind, InboxLabel[]>): Promise<void> {
    const rows = await this.read(
      "inbox.quarantined",
      [
        ["gardener_outcomes", "kind", "subject_key", "last_job_id", "quarantined_at"],
        ["jobs", "id", "payload"]
      ],
      () =>
        this.query<{
          taskKind: string;
          subjectKey: string;
          lastJobId: string;
          quarantinedAt: string;
          at: string;
        }>(
          // The Inbox's own predicate (`openItemsSql`, `resolvedSql`): the dismissal is stamped on the
          // job that quarantined the subject and counts while it is not older than the quarantine.
          `select o.kind as "taskKind", o.subject_key as "subjectKey", j.id::text as "lastJobId",
                  ${utc("o.quarantined_at")} as "quarantinedAt",
                  ${utc("(j.payload ->> 'inboxDismissedAt')::timestamptz")} as at
             from gardener_outcomes o join jobs j on j.id = o.last_job_id
            where o.quarantined_at is not null and j.payload ->> 'inboxDismissedAt' is not null
              and (j.payload ->> 'inboxDismissedAt')::timestamptz >= o.quarantined_at`
        )
    );
    // A dismissal on a job that no quarantine points at any more: a newer quarantine of the subject
    // (or a cleared quarantine) superseded it. A dismissal on a job that was pruned leaves no trace.
    const superseded = await this.read(
      "inbox.quarantined.superseded",
      [
        ["gardener_outcomes", "last_job_id", "quarantined_at"],
        ["jobs", "id", "payload"]
      ],
      () =>
        this.query<{ n: number }>(
          `select count(*)::int as n from jobs j
            where j.payload ->> 'inboxDismissedAt' is not null
              and not exists (
                select 1 from gardener_outcomes o
                 where o.last_job_id = j.id and o.quarantined_at is not null
                   and (j.payload ->> 'inboxDismissedAt')::timestamptz >= o.quarantined_at)`
        )
    );
    this.exclude("jobs", "superseded by a newer quarantine", superseded?.[0]?.n ?? 0);
    for (const row of rows ?? [])
      inbox.quarantined.push({
        key: `${row.taskKind}|${row.subjectKey}`,
        verdict: "declined",
        at: row.at,
        source: "jobs",
        durable: false,
        detail: {
          taskKind: row.taskKind,
          lastJobId: row.lastJobId,
          quarantinedAt: row.quarantinedAt
        }
      });
  }

  /** Vault conflicts that were closed, from the two obsidian tables; open ones are counted apart. */
  public async obsidianConflicts(inbox: Record<LabelInboxKind, InboxLabel[]>): Promise<void> {
    const editorialColumns = [
      "obsidian_editorial_operations",
      "id",
      "client_id",
      "binding_hash",
      "target_id",
      "request",
      "receipt",
      "created_at"
    ] as const;
    // The conflict operations (`conflict`, `deleted`) and the earliest later `synced` / `ignored`
    // operation that resolved them (the repository's own match, `supersededConflict`).
    const editorial = await this.read(
      "inbox.obsidian_conflict.editorial",
      [[...editorialColumns]],
      () =>
        this.query<{
          id: string;
          variant: string;
          targetId: string;
          baseHash: string | null;
          resolvedBy: string | null;
          choice: string | null;
          receiptStatus: string | null;
          at: string | null;
        }>(
          `select o.id::text as id, o.receipt ->> 'status' as variant, o.target_id::text as "targetId",
                o.request ->> 'baseHash' as "baseHash", r.id::text as "resolvedBy",
                r.request -> 'resolution' ->> 'choice' as choice, r.receipt ->> 'status' as "receiptStatus",
                ${utc("r.created_at")} as at
           from obsidian_editorial_operations o
           left join lateral (
             select r.* from obsidian_editorial_operations r
              where r.binding_hash = o.binding_hash and r.client_id = o.client_id
                and r.target_id = o.target_id and r.created_at >= o.created_at
                and r.receipt ->> 'status' in ('synced', 'ignored')
                and (r.request -> 'resolution' ->> 'operationId' = o.id::text
                     or r.request -> 'resolution' ->> 'operationId' = o.request -> 'resolution' ->> 'operationId')
              order by r.created_at, r.id limit 1) r on true
          where o.receipt ->> 'status' in ('conflict', 'deleted')`
        )
    );
    for (const row of editorial ?? []) {
      if (row.resolvedBy === null || row.at === null) {
        this.exclude(
          "obsidian_editorial_operations",
          "an open conflict: no resolving operation yet"
        );
        continue;
      }
      inbox.obsidian_conflict.push({
        key: `editorial:${row.id}`,
        verdict: "resolved",
        at: row.at,
        source: "obsidian_editorial_operations",
        durable: true,
        detail: {
          variant: row.variant,
          targetId: row.targetId,
          baseHash: row.baseHash,
          resolvedBy: row.resolvedBy,
          choice: row.choice,
          receiptStatus: row.receiptStatus
        }
      });
    }

    const projection = await this.read(
      "inbox.obsidian_conflict.projection",
      [
        [
          "obsidian_projection_revisions",
          "id",
          "memora_id",
          "binding_hash",
          "status",
          "rendered_hash",
          "editable_hash",
          "created_at"
        ],
        ["obsidian_sync_files", "memora_id", "status"]
      ],
      () =>
        this.query<{
          id: string;
          memoraId: string;
          status: string;
          renderedHash: string;
          editableHash: string;
          resolvedBy: string | null;
          at: string | null;
          superseded: boolean;
          retired: boolean;
        }>(
          // The product lists one conflict per file, the latest revision (`obsidianWikiRepository.
          // conflicts`), and hides the files that were retired. A conflict or error revision is a label
          // when the next conflict or error revision of its file does not come before the `written`
          // revision that closed it: only the last one before each `written` is kept.
          `select r.id::text as id, r.memora_id::text as "memoraId", r.status,
                  r.rendered_hash as "renderedHash", r.editable_hash as "editableHash",
                  n.id::text as "resolvedBy", ${utc("n.created_at")} as at,
                  exists (select 1 from obsidian_projection_revisions m
                           where m.memora_id = r.memora_id and m.binding_hash = r.binding_hash
                             and m.status in ('conflict', 'error')
                             and (m.created_at, m.id) > (r.created_at, r.id)
                             and (n.id is null or (m.created_at, m.id) < (n.created_at, n.id))) as superseded,
                  exists (select 1 from obsidian_sync_files f
                           where f.memora_id = r.memora_id and f.status::text = 'retired') as retired
             from obsidian_projection_revisions r
             left join lateral (
               select n.id, n.created_at from obsidian_projection_revisions n
                where n.memora_id = r.memora_id and n.binding_hash = r.binding_hash
                  and n.status = 'written' and (n.created_at, n.id) > (r.created_at, r.id)
                order by n.created_at, n.id limit 1) n on true
            where r.status in ('conflict', 'error')`
        )
    );
    for (const row of projection ?? []) {
      if (row.retired) {
        this.exclude("obsidian_projection_revisions", "its file was retired");
        continue;
      }
      if (row.superseded) {
        this.exclude(
          "obsidian_projection_revisions",
          "superseded by a later conflict revision of the same file"
        );
        continue;
      }
      if (row.resolvedBy === null || row.at === null) {
        this.exclude(
          "obsidian_projection_revisions",
          "an open conflict: no later written revision"
        );
        continue;
      }
      inbox.obsidian_conflict.push({
        key: `projection:${row.id}`,
        verdict: "resolved",
        at: row.at,
        source: "obsidian_projection_revisions",
        durable: true,
        detail: {
          variant: "projection",
          memoraId: row.memoraId,
          status: row.status,
          renderedHash: row.renderedHash,
          editableHash: row.editableHash,
          resolvedBy: row.resolvedBy
        }
      });
    }
  }
}

/** Exports the labels of one database; `db` is any read-only driver (`pg` client or pool). */
export async function exportLabels(db: Db, options: ExportLabelsOptions): Promise<LabelsDocument> {
  const exporter = new Exporter(db, await SchemaInfo.load(db));
  const inbox = inboxSections();
  const noteRelations = await exporter.noteRelations(inbox);
  const changeSets = await exporter.changeSets(inbox);
  const findings = await exporter.findings(inbox);
  await exporter.quarantines(inbox);
  await exporter.obsidianConflicts(inbox);
  const calibrationSample = await exporter.calibrationSample();
  for (const section of Object.values(inbox)) section.sort((a, b) => byTime(a, b, (x) => x.key));
  return parseLabels({
    schema: labelsSchemaId,
    profile: options.profile,
    exportedAt: (options.now?.() ?? new Date()).toISOString(),
    commit: options.commit,
    noteRelations,
    inbox,
    changeSets,
    findings,
    excluded: [...exporter.excluded.values()].sort((a, b) =>
      codeUnitOrder(`${a.source}\u0000${a.reason}`, `${b.source}\u0000${b.reason}`)
    ),
    gaps: exporter.gaps,
    calibrationSample
  });
}

/**
 * A content-free description of a failure for a gap or an error line: its code and the first line of
 * its message when that is plain text (an `AggregateError`, which a refused connection throws and
 * whose own message is empty, lists the codes of its members). A connection URL is never repeated.
 */
export function describeError(error: unknown): string {
  const parts: string[] = [];
  const add = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const code = "code" in value ? String((value as { code: unknown }).code) : "";
    const raw = "message" in value ? String((value as { message: unknown }).message) : "";
    const line = raw.split("\n")[0] ?? "";
    const message = /^[\w .,:'"()=/-]{1,120}$/u.test(line)
      ? line.replace(/postgres(ql)?:\/\/\S+/giu, "")
      : "";
    const text = [code, message.trim()].filter(Boolean).join(": ");
    if (text && !parts.includes(text)) parts.push(text);
  };
  add(error);
  if (error instanceof AggregateError) for (const member of error.errors) add(member);
  return parts.length > 0 ? parts.join("; ") : "unexpected error";
}

const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Query-string parameters that make `pg` connect somewhere other than the URL's host. */
const redirectingParameters = ["host", "hostaddr", "port", "service"] as const;

/**
 * Refuses a connection that does not name a loopback host: the export reads scratch clones only. The
 * URL's `hostname` is not enough: `pg` also takes `host`, `hostaddr` and `port` from the query string
 * and they win, so a URL that names 127.0.0.1 and `?host=remote.example.com` would connect elsewhere.
 */
export function assertLoopbackConnection(connectionString: string): void {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("The connection string is not a valid postgres:// URL.");
  }
  const host = url.hostname;
  if (!loopbackHosts.has(host))
    throw new Error(`Refusing a database on ${host || "an unnamed host"}: only loopback is read.`);
  for (const name of redirectingParameters)
    if (url.searchParams.has(name))
      throw new Error(
        `Refusing a connection string with a "${name}" parameter: it can send the connection elsewhere.`
      );
}

/** The repository this script runs from: the directory above `scripts/`, with links resolved. */
export const repositoryRoot: string = realpathSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
);

const posix = (path: string): string => path.split("\\").join("/");

/**
 * The clone folder a connection file belongs to, or null: `<repo>/.cache/f<N>/scratch/<name>` for a file
 * inside it, and (the reader only, `flat`) `<repo>/.cache/f<N>/scratch-<name>` for F0's
 * `.cache/f<N>/scratch-<name>.json`. Anchored to `repo` (default: this repository's real root), so
 * `<anywhere>/.cache/f6/scratch/x/c.json` is not a scratch file. `path` should already be resolved.
 */
export function scratchCloneRoot(
  path: string,
  repo: string = repositoryRoot,
  flat = false
): string | null {
  const base = `${posix(repo).replace(/\/+$/u, "")}/.cache/`;
  const normal = posix(path);
  if (!normal.startsWith(base)) return null;
  const rest = normal.slice(base.length);
  const inside = /^(f\d+\/scratch\/[^/]+)\/./u.exec(rest);
  if (inside) return `${base}${inside[1]}`;
  const flatForm = /^(f\d+\/scratch-[^/]+)\.json$/u.exec(rest);
  if (flat && flatForm) return `${base}${flatForm[1]}`;
  return null;
}

/**
 * A connection file is a scratch clone's when it sits under THIS repository's `.cache/f<N>/scratch/`
 * (or is one of F0's `.cache/f<N>/scratch-<name>.json` files, which only a reader opens); anything
 * else may be a real profile. Pass the file's real path where links matter.
 */
export function isScratchConnectionFile(path: string, repo: string = repositoryRoot): boolean {
  return scratchCloneRoot(resolve(path), repo, true) !== null;
}

/** Where a connection file says its cluster's data directory is: its `dataDir`, else `postgres-data` beside it. */
async function declaredDataDir(realFile: string): Promise<string> {
  let declared: unknown;
  try {
    declared = (JSON.parse(await readFile(realFile, "utf8")) as { dataDir?: unknown }).dataDir;
  } catch {
    throw new Error("Cannot read the connection file.");
  }
  return typeof declared === "string" && declared.length > 0
    ? resolve(dirname(realFile), declared)
    : join(dirname(realFile), "postgres-data");
}

/**
 * The server that answers must be the cluster of the connection file's own clone folder, not just a
 * process on a loopback port (a file under scratch can name the port of a live profile, and a stale
 * port may now serve another cluster). Asks the server for its `data_directory` and requires its real
 * path to equal the real path of the file's `dataDir` (else `postgres-data` beside the file) and that
 * to sit inside the file's `.cache/f<N>/scratch/<name>/` folder. Throws, with no connection detail,
 * when it does not or cannot be told.
 */
export async function assertClusterOwnsConnectionFile(
  db: Db,
  file: string,
  repo: string = repositoryRoot
): Promise<void> {
  let real: string;
  try {
    real = await realpath(resolve(file));
  } catch {
    throw new Error("Cannot read the connection file.");
  }
  const clone = scratchCloneRoot(real, repo, true);
  if (!clone)
    throw new Error("Refusing a connection file outside this repository's scratch clones.");
  let expected: string;
  try {
    expected = await realpath(await declaredDataDir(real));
  } catch {
    throw new Error("Refusing: the connection file's data directory does not exist.");
  }
  if (!`${expected}${sep}`.startsWith(`${clone}${sep}`))
    throw new Error("Refusing: the connection file's data directory is outside its clone folder.");
  let actual: string;
  try {
    const { rows } = await db.query<{ dir: string }>(
      "select current_setting('data_directory') as dir"
    );
    actual = await realpath(rows[0]?.dir ?? "");
  } catch {
    throw new Error("Refusing: the server's data directory could not be read to verify it.");
  }
  if (actual !== expected)
    throw new Error(
      "Refusing: the server that answers is not the cluster of the connection file's clone folder."
    );
}

/**
 * Opens a read-only session. A URL's own `options` can override the client's (the connection string
 * wins in `pg`), so the session is also set read-only with a statement, and read back.
 */
export async function openReadOnlyClient(connectionString: string): Promise<pg.Client> {
  assertLoopbackConnection(connectionString);
  const client = new pg.Client({
    connectionString,
    options: "-c default_transaction_read_only=on -c statement_timeout=120000",
    connectionTimeoutMillis: 10_000
  });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(`Could not connect (${describeError(error)})`, { cause: error });
  }
  try {
    await client.query("set default_transaction_read_only = on");
    await client.query("set statement_timeout = 120000");
    const state = await client.query<{ default_transaction_read_only: string }>(
      "show default_transaction_read_only"
    );
    if (state.rows[0]?.default_transaction_read_only !== "on")
      throw new Error("The session could not be made read-only.");
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }
  return client;
}

/** Opens a read-only session on a connection string, exports, and closes it. */
export async function exportLabelsFromConnection(
  connectionString: string,
  options: ExportLabelsOptions
): Promise<LabelsDocument> {
  const client = await openReadOnlyClient(connectionString);
  try {
    return await exportLabels(client, options);
  } finally {
    await client.end();
  }
}

export interface ExportArgs {
  readonly db: string;
  readonly out: string | null;
  readonly profile: string | null;
  readonly commit: string | null;
  readonly allowGaps: boolean;
  readonly allowOutsideScratch: boolean;
}

export function parseExportArgs(
  argv: readonly string[]
): { kind: "help" } | ({ kind: "run" } & ExportArgs) {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      db: { type: "string" },
      out: { type: "string" },
      profile: { type: "string" },
      commit: { type: "string" },
      "allow-gaps": { type: "boolean" },
      "allow-outside-scratch": { type: "boolean" },
      help: { type: "boolean", short: "h" }
    },
    strict: true,
    allowPositionals: false
  });
  if (values.help) return { kind: "help" };
  if (!values.db) throw new Error("--db is required.");
  return {
    kind: "run",
    db: values.db,
    out: values.out ?? null,
    profile: values.profile ?? null,
    commit: values.commit ?? null,
    allowGaps: values["allow-gaps"] === true,
    allowOutsideScratch: values["allow-outside-scratch"] === true
  };
}

/** What a document's gaps mean for the exit code: a gap fails the export unless it is allowed. */
export function gapOutcome(
  gaps: readonly string[],
  allowGaps: boolean
): { exitCode: 0 | 1; lines: string[] } {
  if (gaps.length === 0) return { exitCode: 0, lines: [] };
  const lines = gaps.map((gap) => `[labels] ${allowGaps ? "warning" : "gap"}: ${gap}`);
  if (!allowGaps)
    lines.push("[labels] the export is incomplete and was not written; --allow-gaps accepts it.");
  return { exitCode: allowGaps ? 0 : 1, lines };
}

async function headCommit(): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
      cwd: resolve(dirname(fileURLToPath(import.meta.url)), "..", "..")
    });
    return stdout.trim() || "unknown";
  } catch {
    return "unknown";
  }
}

/** Runs the command line; resolves to the exit code. */
export async function runExportCli(
  argv: readonly string[],
  cli: { readonly repoRoot?: string } = {}
): Promise<number> {
  const repo = cli.repoRoot ?? repositoryRoot;
  const command = parseExportArgs(argv);
  if (command.kind === "help") {
    console.info(exportUsage);
    return 0;
  }
  const isUrl = /^postgres(ql)?:\/\//iu.test(command.db);
  if (!isUrl && !command.allowOutsideScratch) {
    const real = await realpath(resolve(command.db)).catch(() => null);
    if (
      !isScratchConnectionFile(command.db, repo) ||
      (real !== null && !isScratchConnectionFile(real, repo))
    )
      throw new Error(
        "Refusing a connection file outside this repository's .cache/f<N>/scratch/ (it may be a real " +
          "profile); --allow-outside-scratch accepts it."
      );
  }
  const connection = await resolveConnection(command.db);
  assertLoopbackConnection(connection.connectionString);
  const profile = command.profile ?? connection.label ?? connection.info.name;
  console.error(
    `[labels] reading ${connection.info.host}:${connection.info.port ?? "?"}/${connection.info.name}`
  );
  const client = await openReadOnlyClient(connection.connectionString);
  let document: LabelsDocument;
  try {
    // A file's own cluster must be the one that answers; a URL names no file to compare with.
    if (!isUrl) {
      try {
        await assertClusterOwnsConnectionFile(client, command.db, repo);
      } catch (error) {
        if (!command.allowOutsideScratch) throw error;
        console.error(`[labels] warning: ${describeError(error)}`);
      }
    }
    document = await exportLabels(client, {
      profile,
      commit: command.commit ?? (await headCommit())
    });
  } finally {
    await client.end();
  }
  const outcome = gapOutcome(document.gaps, command.allowGaps);
  for (const line of outcome.lines) console.error(line);
  if (outcome.exitCode !== 0) return outcome.exitCode;
  const text = `${JSON.stringify(document, null, 2)}\n`;
  if (command.out) {
    const target = resolve(command.out);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
    console.error(`[labels] wrote ${command.out}`);
  } else {
    console.info(text);
  }
  return 0;
}

if (import.meta.main) {
  runExportCli(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      // Driver errors can echo the connection string; report only a content-free summary.
      console.error(`[labels] ${describeError(error)}`);
      console.error("Run with --help for usage.");
      process.exitCode = 1;
    }
  );
}
