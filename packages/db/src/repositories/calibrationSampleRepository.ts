import { currentNoteJoinSql } from "./note-relation-sql.js";
import type { Queryable } from "./types.js";

/**
 * The Inbox's calibration sample (CALSAMP): pairs the generative decider scored below its pass, read
 * straight from `relation_decisions` and stored nowhere until the owner decides one. A pair is
 * eligible when, for the decider key asked:
 *
 * - its verdicts are on the probability scale and both content hashes equal the notes' current
 *   decision hash (`sha256(title || 0x00 || idea_statement)`, `atomicNoteDecisionContentHash`), the
 *   condition under which the matcher reuses them without a call;
 * - the greatest score of the directions that carry a type is below the pass (the matcher bands one
 *   direction, never the mean, so no such pair is one it would suggest), and the pair's score, the
 *   mean of its typed directions as the calibration tool aggregates them, is at or above `lower`;
 * - both notes are current, and no relation row exists for the pair in any state (a removed sample
 *   never comes back; a kept one is an ordinary relation).
 *
 * The eligible pairs fall in slices of `width` on the pair's score; each slice lists at most
 * `perSlice` of them in a stable hash order, so the same data gives the same list.
 */
export interface CalibrationSampleQuery {
  deciderKey: string;
  lower: number;
  pass: number;
  width: number;
  perSlice: number;
  /** The most pairs one read lists. */
  limit: number;
  /** One pair key only (the verdict's re-check), else every eligible pair. */
  pairKey?: string | null;
}

export interface CalibrationSampleRow {
  pairKey: string;
  loId: string;
  hiId: string;
  loTitle: string;
  hiTitle: string;
  /** The pair's score: the mean of its typed directions (or the one typed direction). */
  score: number;
  loToHiScore: number | null;
  hiToLoScore: number | null;
  /** The raw (v9) type of each direction, as the decider answered it. */
  loToHiType: string | null;
  hiToLoType: string | null;
  /** The note the higher-scored typed direction starts from: its type is the pair's. */
  subjectEnd: "lo" | "hi";
  /** The slice index: `floor((score - lower) / width)`. */
  slice: number;
  /** The pair's place in its slice's hash order (1-based) and how many pairs the slice holds. */
  ord: number;
  eligible: number;
  /** An ISO UTC time with microseconds: the latest direction's decision, else the newer note. */
  at: string;
}

/** The order inside a slice is the md5 of this prefix and the pair key: stable across reads. */
export const calibrationSampleHashSeed = "calsamp-v2|";

const typedOf = (alias: string, direction: "lo_to_hi" | "hi_to_lo") =>
  `(${alias}.${direction}_relation_type is not null and ${alias}.${direction}_score is not null)`;

/**
 * The typed-direction rule of a `relation_decisions` row (alias `alias`), for every read that must
 * agree with the sample: `score` (the mean of the typed directions, or the one typed direction),
 * `top_score` (the greatest typed direction) and `subject_end` (the end the higher typed direction
 * starts from: its raw type is the pair's).
 */
export function calibrationSampleDirectionsSql(alias: string): {
  score: string;
  topScore: string;
  subjectEnd: string;
} {
  const lo = typedOf(alias, "lo_to_hi");
  const hi = typedOf(alias, "hi_to_lo");
  return {
    score: `case when ${lo} and ${hi} then (${alias}.lo_to_hi_score + ${alias}.hi_to_lo_score) / 2
              when ${lo} then ${alias}.lo_to_hi_score
              when ${hi} then ${alias}.hi_to_lo_score end`,
    topScore: `greatest(case when ${lo} then ${alias}.lo_to_hi_score end,
                        case when ${hi} then ${alias}.hi_to_lo_score end)`,
    subjectEnd: `case when ${hi} and (not ${lo} or ${alias}.hi_to_lo_score > ${alias}.lo_to_hi_score)
                     then 'hi' else 'lo' end`
  };
}
const rule = calibrationSampleDirectionsSql("d");

/** The SQL form of `atomicNoteDecisionContentHash` (the NUL byte is `decode('00','hex')`). */
export function noteDecisionHashSql(note: string): string {
  return `encode(sha256(convert_to(${note}.title, 'UTF8') || decode('00', 'hex')
    || convert_to(${note}.idea_statement, 'UTF8')), 'hex')`;
}

const lo = currentNoteJoinSql("lo");
const hi = currentNoteJoinSql("hi");

/**
 * $1 decider key, $2 lower, $3 pass, $4 slice width, $5 per slice, $6 one pair key or null, $7 the
 * read's limit. No visibility column of a relation is compared: any relation row excludes the pair.
 *
 * The plan is driven from the decisions: `d` (materialized) keeps only the decider key's rows in the
 * score range, then the two notes join by primary key as real tables (the planner has their
 * statistics: hash joins, never a nested loop over a CTE), current notes only, and the pairs that
 * already have a relation leave; the content hashes, the dearest test, are compared last, on what
 * is left. The window sorts narrow rows, and the titles join the few rows listed. One pair key reads
 * one row through the indexes. The bounds are compared as the matcher compares them (doubles); the
 * slice comes from the same score, clamped to the slices the range holds (a score a hair below the
 * pass, which rounds up to it as a numeric, stays in the last slice).
 */
export const calibrationSampleSql = `
with d as materialized (
  select s.*
    from (select d.pair_key, d.lo_atomic_note_id as lo_id, d.hi_atomic_note_id as hi_id,
                 d.lo_content_hash, d.hi_content_hash,
                 d.lo_to_hi_score, d.hi_to_lo_score,
                 d.lo_to_hi_relation_type, d.hi_to_lo_relation_type,
                 ${rule.score} as score,
                 ${rule.topScore} as top_score,
                 ${rule.subjectEnd} as subject_end,
                 greatest(d.lo_to_hi_decided_at, d.hi_to_lo_decided_at) as decided_at
            from relation_decisions d
           where d.decider_key = $1::text and d.score_scale = 'probability'
             and ($6::text is null or d.pair_key = $6::text)) s
   where s.score >= $2::float8 and s.top_score < $3::float8
),
e as (
  select d.pair_key, d.lo_id, d.hi_id, d.score, d.subject_end,
         d.lo_to_hi_score, d.hi_to_lo_score, d.lo_to_hi_relation_type, d.hi_to_lo_relation_type,
         least(greatest(floor((d.score::numeric - $2::numeric) / $4::numeric), 0),
               greatest(ceil(($3::numeric - $2::numeric) / $4::numeric) - 1, 0))::int as slice,
         coalesce(d.decided_at, greatest(lo.created_at, hi.created_at)) as listed_at
    from d
    join atomic_notes lo on lo.id = d.lo_id
    ${lo.joins}
    join atomic_notes hi on hi.id = d.hi_id
    ${hi.joins}
   where ${lo.current} and ${hi.current}
     and not exists (select 1 from atomic_note_relations existing
                      where existing.source_atomic_note_id = d.lo_id
                        and existing.target_atomic_note_id = d.hi_id)
     and d.lo_content_hash = ${noteDecisionHashSql("lo")}
     and d.hi_content_hash = ${noteDecisionHashSql("hi")}
),
ranked as (
  select e.*,
         row_number() over (partition by e.slice
                            order by md5('${calibrationSampleHashSeed}' || e.pair_key),
                                     e.pair_key collate "C") as ord,
         count(*) over (partition by e.slice) as eligible
    from e
)
select ranked.pair_key as "pairKey", ranked.lo_id::text as "loId", ranked.hi_id::text as "hiId",
       lo.title as "loTitle", hi.title as "hiTitle", ranked.score,
       ranked.lo_to_hi_score as "loToHiScore", ranked.hi_to_lo_score as "hiToLoScore",
       ranked.lo_to_hi_relation_type as "loToHiType", ranked.hi_to_lo_relation_type as "hiToLoType",
       ranked.subject_end as "subjectEnd", ranked.slice, ranked.ord::int as ord,
       ranked.eligible::int as eligible,
       to_char(ranked.listed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
  from ranked
  join atomic_notes lo on lo.id = ranked.lo_id
  join atomic_notes hi on hi.id = ranked.hi_id
 where ranked.ord <= $5::int
 order by ranked.slice, ranked.ord
 limit $7::int`;

interface SampleRow {
  pairKey: string;
  loId: string;
  hiId: string;
  loTitle: string;
  hiTitle: string;
  score: number | string;
  loToHiScore: number | string | null;
  hiToLoScore: number | string | null;
  loToHiType: string | null;
  hiToLoType: string | null;
  subjectEnd: string;
  slice: number;
  ord: number;
  eligible: number;
  at: string;
}

const numberOrNull = (value: number | string | null): number | null =>
  value === null ? null : Number(value);

export function createCalibrationSampleRepository(db: Queryable) {
  return {
    /** The eligible pairs, by slice then hash order; a pair key narrows the read to that pair. */
    async list(query: CalibrationSampleQuery): Promise<CalibrationSampleRow[]> {
      const result = await db.query<SampleRow>(calibrationSampleSql, [
        query.deciderKey,
        query.lower,
        query.pass,
        query.width,
        query.perSlice,
        query.pairKey ?? null,
        query.limit
      ]);
      return result.rows.map((row) => ({
        pairKey: row.pairKey,
        loId: row.loId,
        hiId: row.hiId,
        loTitle: row.loTitle,
        hiTitle: row.hiTitle,
        score: Number(row.score),
        loToHiScore: numberOrNull(row.loToHiScore),
        hiToLoScore: numberOrNull(row.hiToLoScore),
        loToHiType: row.loToHiType,
        hiToLoType: row.hiToLoType,
        subjectEnd: row.subjectEnd === "hi" ? "hi" : "lo",
        slice: row.slice,
        ord: row.ord,
        eligible: row.eligible,
        at: row.at
      }));
    }
  };
}
