import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { promisify } from "node:util";

import { relationConfidenceBands } from "@app/domain";
import pg from "pg";

import { resolveConnection } from "../kpi/connection.js";
import { SchemaInfo, type Db } from "../kpi/db.js";
import {
  labelsSchemaId,
  parseLabels,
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
 *   reverted; `pending_review` is open and not exported, any other value is excluded with a reason;
 * - `findings`: `gardener_findings` closed by a dismissal or by the Gardener (`divergence` included);
 * - `inbox.<kind>`: each F4 D29 kind (and `suggestion`, F5 D33) as the Inbox listed it, see below.
 *
 * Inbox sections, by the rule of `resolvedSql` in `inboxRepository.ts`:
 * - `review`: a change-set the owner dismissed, or a relation pass the owner kept;
 * - `quarantined`: a quarantine dismissal, `jobs.payload.inboxDismissedAt` of the job that
 *   quarantined the subject, latest per subject and `durable: false` (a newer quarantine of the
 *   subject supersedes it, and a subject whose job was pruned keeps no trace);
 * - `contradiction`: a `contradicts` suggestion the owner kept or removed, and a closed `divergence`;
 * - `suggestion`: a suggestion below the "high" band or with no probability that the owner decided;
 * - `withdrawn`: a withdrawn relation the owner kept or removed;
 * - `duplicate`, `budget`, `backlog`: findings of that kind that were dismissed or resolved;
 * - `obsidian_conflict`: a conflict the vault side closed: an editorial operation that a later
 *   `synced` / `ignored` operation resolved (with the owner's choice), and a projection revision in
 *   `conflict` / `error` that a later `written` revision of the same file replaced. The Inbox itself
 *   offers no verb on them; an open conflict is not exported.
 */

const execFileAsync = promisify(execFile);

export const exportUsage = `Usage: npx tsx scripts/calibration/export-labels.ts --db <connection.json | postgres url> [options]

  --db <value>        Scratch connection file or a postgres:// URL. Read-only.
  --out <file.json>   Write the memora-labels/v1 document here (default: stdout).
  --profile <name>    Name of the clone in the document (default: the connection file's slug or the database name).
  --commit <sha>      The commit the export was made on (default: git rev-parse HEAD).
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

const byTime = <T extends { at: string }>(first: T, second: T, key: (value: T) => string) =>
  first.at < second.at
    ? -1
    : first.at > second.at
      ? 1
      : key(first) < key(second)
        ? -1
        : key(first) > key(second)
          ? 1
          : 0;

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
      const code =
        error && typeof error === "object" && "code" in error
          ? String((error as { code: unknown }).code)
          : "";
      this.gaps.push(`${name}: query failed${code ? ` (${code})` : ""}`);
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
                  e.before ->> 'veto_source' as "vetoSource"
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
              order by d.pair_key, d.decider_key`,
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
        decisions: decisions.get(row.pairKey) ?? []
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
            ...(inboxKind === "withdrawn" ? { vetoSource: row.vetoSource } : {})
          }
        });
    }
    return labels.sort((a, b) => byTime(a, b, (x) => x.relationId ?? x.pair.join(":")));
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
    }
    const rows = await this.read(
      "changeSets",
      [["change_sets", "kind", "id", "origin", "risk", "status", "at"]],
      () =>
        this.query<ViewRow>(
          `select cs.id::text as id, cs.kind as store, cs.origin as kind, cs.risk::text as risk,
                  cs.status::text as status, ${utc("cs.at")} as at
             from change_sets cs`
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
      labels.push({
        id: row.id,
        store: row.store,
        kind: row.kind,
        risk: row.risk,
        verdict,
        at: row.at
      });
      if (verdict === "declined" || (row.store === "relation" && keptPasses.has(row.id)))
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
        ]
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
        }>(
          // A conflict or error revision is closed by the next `written` revision of the same file.
          `select r.id::text as id, r.memora_id::text as "memoraId", r.status,
                  r.rendered_hash as "renderedHash", r.editable_hash as "editableHash",
                  n.id::text as "resolvedBy", ${utc("n.created_at")} as at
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
      `${a.source}\u0000${a.reason}`.localeCompare(`${b.source}\u0000${b.reason}`)
    ),
    gaps: exporter.gaps
  });
}

/** Opens a read-only session on a connection string, exports, and closes it. */
export async function exportLabelsFromConnection(
  connectionString: string,
  options: ExportLabelsOptions
): Promise<LabelsDocument> {
  const client = new pg.Client({
    connectionString,
    options: "-c default_transaction_read_only=on -c statement_timeout=120000",
    connectionTimeoutMillis: 10_000
  });
  await client.connect();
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
    commit: values.commit ?? null
  };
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

export async function runExportCli(argv: readonly string[]): Promise<void> {
  const command = parseExportArgs(argv);
  if (command.kind === "help") {
    console.info(exportUsage);
    return;
  }
  const connection = await resolveConnection(command.db);
  const profile = command.profile ?? connection.label ?? connection.info.name;
  console.error(
    `[labels] reading ${connection.info.host}:${connection.info.port ?? "?"}/${connection.info.name}`
  );
  const document = await exportLabelsFromConnection(connection.connectionString, {
    profile,
    commit: command.commit ?? (await headCommit())
  });
  const text = `${JSON.stringify(document, null, 2)}\n`;
  if (command.out) {
    const target = resolve(command.out);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
    console.error(`[labels] wrote ${command.out}`);
  } else {
    console.info(text);
  }
}

if (import.meta.main) {
  try {
    await runExportCli(process.argv.slice(2));
  } catch (error) {
    // Driver errors can echo the connection string; report only a content-free summary.
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[labels] ${message.replace(/postgres(ql)?:\/\/\S+/giu, "postgres://***")}`);
    console.error("Run with --help for usage.");
    process.exitCode = 1;
  }
}
