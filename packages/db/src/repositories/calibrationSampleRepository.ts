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

const typed = (direction: "lo_to_hi" | "hi_to_lo") =>
  `(d.${direction}_relation_type is not null and d.${direction}_score is not null)`;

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
 */
export const calibrationSampleSql = `
with d as (
  select d.pair_key, d.lo_atomic_note_id as lo_id, d.hi_atomic_note_id as hi_id,
         d.lo_content_hash, d.hi_content_hash,
         d.lo_to_hi_score, d.hi_to_lo_score, d.lo_to_hi_relation_type, d.hi_to_lo_relation_type,
         case when ${typed("lo_to_hi")} and ${typed("hi_to_lo")}
              then (d.lo_to_hi_score + d.hi_to_lo_score) / 2
              when ${typed("lo_to_hi")} then d.lo_to_hi_score
              when ${typed("hi_to_lo")} then d.hi_to_lo_score end as score,
         greatest(case when ${typed("lo_to_hi")} then d.lo_to_hi_score end,
                  case when ${typed("hi_to_lo")} then d.hi_to_lo_score end) as top_score,
         case when ${typed("hi_to_lo")}
               and (not ${typed("lo_to_hi")} or d.hi_to_lo_score > d.lo_to_hi_score)
              then 'hi' else 'lo' end as subject_end,
         greatest(d.lo_to_hi_decided_at, d.hi_to_lo_decided_at) as decided_at
    from relation_decisions d
   where d.decider_key = $1::text and d.score_scale = 'probability'
     and ($6::text is null or d.pair_key = $6::text)
),
e as (
  select d.*, floor((d.score::numeric - $2::numeric) / $4::numeric)::int as slice,
         coalesce(d.decided_at, greatest(lo.created_at, hi.created_at)) as listed_at,
         lo.title as lo_title, hi.title as hi_title
    from d
    join atomic_notes lo on lo.id = d.lo_id
    ${lo.joins}
    join atomic_notes hi on hi.id = d.hi_id
    ${hi.joins}
   where d.score is not null and d.score >= $2::float8 and d.top_score < $3::float8
     and ${lo.current} and ${hi.current}
     and d.lo_content_hash = ${noteDecisionHashSql("lo")}
     and d.hi_content_hash = ${noteDecisionHashSql("hi")}
     and not exists (select 1 from atomic_note_relations existing
                      where existing.source_atomic_note_id = d.lo_id
                        and existing.target_atomic_note_id = d.hi_id)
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
       ranked.lo_title as "loTitle", ranked.hi_title as "hiTitle", ranked.score,
       ranked.lo_to_hi_score as "loToHiScore", ranked.hi_to_lo_score as "hiToLoScore",
       ranked.lo_to_hi_relation_type as "loToHiType", ranked.hi_to_lo_relation_type as "hiToLoType",
       ranked.subject_end as "subjectEnd", ranked.slice, ranked.ord::int as ord,
       ranked.eligible::int as eligible,
       to_char(ranked.listed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
  from ranked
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
